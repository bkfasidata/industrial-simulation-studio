import { mat4, quat, type Mat4, type Vec3 } from '@iss/core';
import { PhysicsWorld, productProps } from './physics';
import { rapierReady } from './rapier';
import { ConveyorDevice } from './devices';
import { MG400_DEFINITION, type DeviceDefinition } from '@iss/device-engine';
import type { ActionStatus, ProgramHost, Value } from '@iss/program-runtime';
import type { AssetRef, ControllerData, SceneObjectData, TeachingPoint } from '@iss/project-manager';
import type { PackageSnapshot } from '@iss/device-package';
import { PackageRobotDevice } from './packageDevices';
import { KinematicTree } from '@iss/kinematics-engine';
import { GripperDevice, JointDevice, RobotDevice, type ActionState, type SimContext, type SimDevice } from './devices';
import { CollisionEngine, G, allowMg400Adjacency, type Collider, type ColliderShapeSpec, type CollisionHit, type CollisionMode } from './collision';
import { defaultAdapters, type DeviceAdapterRegistry } from './adapters';
import { recordMotion, type MotionCmd, type MotionRecording } from '@iss/motion-engine';
import { mg400ColliderPoses } from './collision';
import { ObjectWorld } from './objects';
import { SignalBus } from './signals';

export const MG400_DEF_ID = 'builtin:mg400';
/** A resting product touches the belt / device it sits on; a carried one must not. */
const FREE_PRODUCT = G.STATIC | G.ROBOT | G.TOOL | G.PRODUCT;
const HELD_PRODUCT = FREE_PRODUCT | G.DEVICE;
const productCollider = (id: string, name: string, size: Vec3): Collider => ({ id, owner: id, link: 'body', name, shape: { kind: 'box', size: [...size] as Vec3 }, group: G.PRODUCT, mask: FREE_PRODUCT });
export interface WorkcellInput {
  objects: SceneObjectData[]; deviceDefs: DeviceDefinition[]; points: TeachingPoint[];
  connections?: { from: string; to: string }[]; signalNames?: Record<string, string>;
  /** Imported models: their bounding box / hull are the colliders of the objects that show them. */
  assets?: AssetRef[];
  /** Device packages (validated data) by key, for the instances that use them. */
  packages?: Record<string, PackageSnapshot>;
  /** One virtual controller per package robot instance. */
  controllers?: ControllerData[];
}
export interface ActionInfo { handle: string; device: string; task: string; act: ActionState; action: string }
export type LogFn = (level: 'info' | 'warn' | 'error', msg: string) => void;

const productSize = (o: SceneObjectData): Vec3 => {
  const s = o.scale; if (o.product?.size) return [o.product.size[0] * s[0], o.product.size[1] * s[1], o.product.size[2] * s[2]];
  const p = o.primitive; if (!p) return [50 * s[0], 50 * s[1], 50 * s[2]]; const z = p.size;
  switch (p.shape) {
    case 'box': return [(z[0] ?? 100) * s[0], (z[1] ?? 100) * s[1], (z[2] ?? 100) * s[2]];
    case 'cylinder': case 'cone': return [2 * (z[0] ?? 50) * s[0], 2 * (z[0] ?? 50) * s[1], (z[1] ?? 100) * s[2]];
    case 'sphere': return [2 * (z[0] ?? 50) * s[0], 2 * (z[0] ?? 50) * s[1], 2 * (z[0] ?? 50) * s[2]];
    default: return [50, 50, 50];
  }
};

/** The simulated workcell: devices, Virtual I/O bus, product objects, command arbitration. Pure TypeScript (runs headless). */
export class Workcell {
  bus = new SignalBus();
  objects = new ObjectWorld();
  devices = new Map<string, SimDevice>();
  input: WorkcellInput = { objects: [], deviceDefs: [], points: [] };
  private mats = new Map<string, Mat4>();
  private acts = new Map<string, ActionInfo>();
  private hn = 0;
  private names = new Map<string, string>();
  /** Device Adapter Registry used by build(); replace to extend without touching this class. */
  adapters: DeviceAdapterRegistry = defaultAdapters;
  /** 'kinematic' = Phase 2 engine (fast, reproducible). 'physics' = kinematic engine + Rapier (gravity, contact, falling products). Change via Simulation.setMode. */
  mode: 'kinematic' | 'physics' = 'kinematic'; physics: PhysicsWorld | null = null;
  // ----- collision -----
  collision = new CollisionEngine(); collisionMode: CollisionMode = 'disabled'; collisionEvery = 4;
  private colTick = 0; private activePairs = new Set<string>(); private newHits: CollisionHit[] = []; private staticPoses = new Map<string, Mat4>();
  /** Scene objects whose pose depends on a mechanical attachment (own or inherited): their collider is NOT static and is re-posed from worldMatrix every check. Value = collider offset from the object origin. */
  private movingBodies = new Map<string, Vec3 | undefined>();
  /** Mesh-model device parts: their box is centred away from the part origin. */
  private partOffsets = new Map<string, Mat4>();
  onEvent?: (type: 'product-generated' | 'product-picked' | 'product-placed', data: { object: string; device: string }) => void;
  scales = { robotSpeed: 1, conveyorSpeed: 1 };
  /** Owners currently in collision (renderer paints them red). */
  colliding = new Set<string>(); lastHits: CollisionHit[] = [];

  // ---------- build ----------
  build(input: WorkcellInput): void {
    this.input = input; this.bus = new SignalBus(); this.objects = new ObjectWorld(); this.devices = new Map(); this.acts.clear(); this.mats.clear(); this.names.clear();
    this.physics?.free(); this.physics = null;
    this.collision = new CollisionEngine(); this.staticPoses = new Map(); this.movingBodies = new Map(); this.activePairs.clear(); this.newHits = []; this.colliding = new Set(); this.lastHits = []; this.colTick = 0; this.partOffsets = new Map();
    const byId = new Map(input.objects.map((o) => [o.id, o]));
    for (const o of input.objects) this.names.set(o.id, o.name);
    const defOf = (id: string): DeviceDefinition | undefined => (id === MG400_DEF_ID ? MG400_DEFINITION : input.deviceDefs.find((d) => d.id === id));
    const assetsById = new Map((input.assets ?? []).map((a) => [a.id, a]));
    for (const o of input.objects) {
      if (o.product) { const M = this.worldMatrix(o.id); const ab = o.kind === 'asset' ? assetsById.get(o.assetId ?? '')?.bbox : undefined; const off: Vec3 | undefined = ab ? ab.max.map((v, i) => ((v + ab.min[i]!) / 2) * o.scale[i]!) as Vec3 : undefined; const pos = mat4.transformPoint(M, off ?? [0, 0, 0]); this.objects.add({ id: o.id, name: o.name, pos, yaw: Math.atan2(M[1]!, M[0]!), size: productSize(o), graspable: o.product.graspable, originOffset: off }); }
      if (o.kind !== 'device' || !o.device) continue;
      const base = defOf(o.device.definitionId);
      if (!base) { this.log('warn', `Thiết bị "${o.name}" thiếu định nghĩa ${o.device.definitionId}`); continue; }
      const def: DeviceDefinition = { ...base, parameters: { ...base.parameters, ...(o.device.params ?? {}) } };
      let d: SimDevice; try { d = this.adapters.create({ id: o.id, name: o.name, def, obj: o, input }); } catch (e) { this.log('error', `Không tạo được thiết bị "${o.name}": ${(e as Error).message}`); continue; }
      this.devices.set(o.id, d);
      for (const [list, dir] of [[def.inputSignals, 'in'], [def.outputSignals, 'out']] as const) for (const s of list) {
        const id = `${o.id}.${s.id}`;
        this.bus.register({ id, name: input.signalNames?.[id] ?? `${o.name}.${s.name}`, owner: o.id, direction: dir, type: s.type, kind: s.kind, default: s.default, writable: dir === 'out' && s.programWritable, min: s.min, max: s.max });
      }
    }
    this.registerControllers(input);
    // auto-mount grippers on a robot when none is configured
    const firstRobot = [...this.devices.values()].find((d) => d instanceof RobotDevice);
    for (const d of this.devices.values()) if (d instanceof GripperDevice && !d.def.parameters.mountRobot && firstRobot) d.setMount(firstRobot.id);
    this.registerColliders(input);
    if (this.mode === 'physics') this.buildPhysics(input);
    // products created at run time (ProductSource) are registered in BOTH modes; Reset rebuilds the engine and so releases them
    this.objects.onAdd = (o) => { this.physics?.addProduct(o, productProps(o.physics)); this.collision.add(productCollider(o.id, o.name, o.size)); };
    for (const c of input.connections ?? []) { const r = this.bus.connect(c.from, c.to); if (!r.ok) this.log('warn', `Bỏ qua kết nối ${c.from} → ${c.to}: ${r.error}`); }
    void byId;
  }
  reset(): void { this.build(this.input); }

  // ---------- controllers ----------
  /** Controller instance → its robot, by ID. Ports come from the robot's package; the namespace is the controller ID. */
  controllers = new Map<string, ControllerData>();
  private registerControllers(input: WorkcellInput): void {
    this.controllers = new Map();
    for (const c of input.controllers ?? []) {
      const robot = this.devices.get(c.robotId);
      if (!(robot instanceof PackageRobotDevice)) { this.log('warn', `Controller "${c.name}": robot ${c.robotId} không tồn tại hoặc không phải robot gói thiết bị`); continue; }
      this.controllers.set(c.id, c);
      for (const p of robot.pkg.device.controller!.ports) this.bus.register({ id: `${c.id}.${p.id}`, name: `${c.name} › ${p.id}`, owner: c.id, direction: p.direction === 'input' ? 'in' : 'out', type: 'bool', kind: 'level', default: p.default, writable: p.direction === 'output' });
    }
  }
  /** Ports of one controller, as declared by the package of its robot. */
  controllerPorts(controllerId: string) { const c = this.controllers.get(controllerId); const r = c && this.devices.get(c.robotId); return r instanceof PackageRobotDevice ? r.pkg.device.controller!.ports : []; }
  /**
   * The ProgramHost of ONE controller: it can drive only its own robot, read/write only its own ports and see only its own teaching
   * points. Tasks are prefixed with the controller ID so two controllers never collide on "main".
   */
  hostFor(c: { id: string; name: string; robotId: string }): ProgramHost {
    const b = this.host; const own = (id: string) => id.startsWith(`${c.id}.`); const deny = (id: string) => `Controller "${c.name}" không được truy cập tín hiệu của controller khác ("${b.signals.label(id)}")`;
    return {
      signals: { ...b.signals, has: (id) => own(id) && b.signals.has(id), read: (id) => (own(id) ? b.signals.read(id) : undefined), write: (id, v) => (own(id) ? b.signals.write(id, v) : deny(id)), pulse: (id, ms) => (own(id) ? b.signals.pulse(id, ms) : deny(id)) },
      devices: {
        ...b.devices, has: (id) => id === c.robotId,
        startAction: (req) => (req.device !== c.robotId ? { ok: false, error: `Controller "${c.name}" chỉ điều khiển robot của nó, không phải "${b.devices.label(req.device)}"` } : b.devices.startAction({ ...req, task: `${c.id}/${req.task}` })),
        getState: (d, k) => (d === c.robotId ? b.devices.getState(d, k) : undefined), isIdle: (d) => (d === c.robotId ? b.devices.isIdle(d) : true), reset: (d) => (d === c.robotId ? b.devices.reset(d) : `Controller "${c.name}" không được reset thiết bị khác`),
      },
      points: { get: (id) => { const p = this.input.points.find((x) => x.id === id); return p && p.deviceId === c.robotId ? b.points.get(id) : undefined; } },
      log: (l, m) => b.log(l, `[${c.name}] ${m}`),
    };
  }

  // ---------- collision ----------
  private registerColliders(input: WorkcellInput): void {
    const e = this.collision; const assets = new Map((input.assets ?? []).map((a) => [a.id, a]));
    for (const d of this.devices.values()) { d.colliders?.().forEach((c) => e.add(c)); if (d instanceof RobotDevice) allowMg400Adjacency(e, d.id); if (d instanceof PackageRobotDevice) e.allowSelf(d.id); /* link boxes of one arm overlap by construction */ if (d instanceof JointDevice) this.registerMeshParts(d, assets); }
    // a mounted gripper is bolted to ITS robot's flange: only those pairs may touch
    for (const g of this.devices.values()) {
      if (!(g instanceof GripperDevice)) continue; const mount = String(g.def.parameters.mountRobot ?? '');
      if (!(this.devices.get(mount) instanceof RobotDevice)) continue;
      for (const c of e.list()) if (c.owner === g.id) for (const link of ['flange', 'wrist']) e.allowPair(c.id, `${mount}#${link}`);
    }
    for (const o of input.objects) {
      if (o.kind === 'device') continue;
      if (o.product) { e.add(productCollider(o.id, o.name, this.objects.objects.get(o.id)?.size ?? [50, 50, 50])); continue; }
      if (o.collider?.type === 'none') continue;
      const made = o.primitive && o.kind !== 'frame' ? this.primitiveShape(o) : o.kind === 'asset' && o.assetId ? this.assetShape(o, assets.get(o.assetId)) : null;
      if (!made) continue;
      const moves = this.followsAttachment(o, input.objects);
      e.add({ id: o.id, owner: o.id, link: 'body', name: o.name, shape: made.shape, group: moves ? G.DEVICE : G.STATIC, mask: 0xffff, static: !moves });
      if (moves) this.movingBodies.set(o.id, made.offset); else this.staticPoses.set(o.id, made.offset ? mat4.multiply(this.worldMatrix(o.id), mat4.fromTranslation(made.offset)) : this.worldMatrix(o.id));
    }
    this.allowMountedContacts(input);
  }
  /** True when the object, or any ancestor in its parent / attachment chain, is attached to a frame of another object (so its pose changes while the simulation runs). */
  private followsAttachment(o: SceneObjectData, all: SceneObjectData[]): boolean {
    const byId = new Map(all.map((x) => [x.id, x])); let cur: SceneObjectData | undefined = o;
    for (let g = 0; cur && g < 64; g++) { if (cur.attachment) return true; cur = cur.parentId ? byId.get(cur.parentId) : undefined; }
    return false;
  }
  /**
   * A mounted object touches the part it is bolted to — nothing else. For an attachment to a package frame that is the part carrying the frame and its kinematic parent
   * (a tool plate overlaps the flange and the wrist); without a frame, the whole parent. Everything else the mounted object meets is a collision.
   */
  private allowMountedContacts(input: WorkcellInput): void {
    const e = this.collision; const byId = new Map(input.objects.map((x) => [x.id, x]));
    for (const o of input.objects) {
      if (o.parentId && byId.has(o.parentId)) e.allowOwners(o.id, o.parentId);
      const a = o.attachment; if (!a) continue;
      const parent = byId.get(a.parentId); const pk = parent?.device ? input.packages?.[parent.device.definitionId] : undefined; const frame = pk && a.parentFrameId ? pk.device.frames.find((f) => f.id === a.parentFrameId) : undefined;
      const carrier = new Set<string>(); if (frame) { carrier.add(frame.partId); const j = pk!.device.joints.find((x) => x.child === frame.partId); if (j) carrier.add(j.parent); }
      const mine = e.list().filter((c) => c.owner === o.id).map((c) => c.id); if (!mine.length) continue;
      if (!frame) { e.allowOwners(o.id, a.parentId); continue; }
      for (const c of e.list()) if (c.owner === a.parentId && carrier.has(c.link)) for (const m of mine) e.allowPair(m, c.id);
    }
  }
  private primitiveShape(o: SceneObjectData): { shape: ColliderShapeSpec; offset?: Vec3 } | null {
    const s = o.scale; const z = o.primitive!.size;
    switch (o.primitive!.shape) {
      case 'box': return { shape: { kind: 'box', size: [(z[0] ?? 100) * s[0], (z[1] ?? 100) * s[1], (z[2] ?? 100) * s[2]] } };
      case 'sphere': return { shape: { kind: 'sphere', r: (z[0] ?? 50) * s[0] } };
      case 'cylinder': return { shape: { kind: 'cylinder', r: (z[0] ?? 50) * s[0], h: (z[1] ?? 100) * s[2] } };
      case 'cone': {
        const r = z[0] ?? 50, h = z[1] ?? 100;
        const ring = Array.from({ length: 16 }, (_, i) => [r * s[0] * Math.cos((i * Math.PI) / 8), r * s[1] * Math.sin((i * Math.PI) / 8), (-h / 2) * s[2]]).flat();
        return { shape: { kind: 'hull', points: [...ring, 0, 0, (h / 2) * s[2]] } };
      }
      default: return null; // planes and lines are drawings, not solids
    }
  }
  /** Imported model: convex hull when asked for and available, otherwise its bounding box. */
  private assetShape(o: SceneObjectData, a: AssetRef | undefined): { shape: ColliderShapeSpec; offset?: Vec3 } | null {
    if (!a?.bbox) { this.log('warn', `"${o.name}": không có kích thước mô hình — KHÔNG tham gia kiểm tra va chạm`); return null; }
    const s = o.scale; const size = a.bbox.max.map((v, i) => Math.abs((v - a.bbox!.min[i]!) * s[i]!)) as Vec3;
    if (o.collider?.type === 'hull') {
      if (a.hull && a.hull.length >= 12 && size.every((v) => v > 0.5)) return { shape: { kind: 'hull', points: a.hull.map((v, i) => v * s[i % 3]!) } };
      this.log('warn', `"${o.name}": chưa có dữ liệu bao lồi (hoặc mô hình phẳng) — dùng hộp bao`);
    }
    return { shape: { kind: 'box', size }, offset: a.bbox.max.map((v, i) => ((v + a.bbox!.min[i]!) / 2) * s[i]!) as Vec3 };
  }
  /** Device parts drawn with an imported mesh (e.g. URDF) get the mesh bounding box. Boxes are coarse, so the device is not checked against itself through them. */
  private registerMeshParts(d: JointDevice, assets: Map<string, AssetRef>): void {
    if (d.def.collision?.length) return;
    const group = d.def.type === 'gripper' ? G.TOOL : G.DEVICE; const added: string[] = [];
    for (const p of d.def.parts) {
      if (p.model.kind !== 'asset') continue; const b = assets.get(p.model.assetId)?.bbox; if (!b) continue; const id = `${d.id}#${p.id}`;
      this.collision.add({ id, owner: d.id, link: p.id, name: p.name, shape: { kind: 'box', size: b.max.map((v, i) => v - b.min[i]!) as Vec3 }, group, mask: G.STATIC | G.ROBOT | G.DEVICE | G.TOOL | G.PRODUCT });
      this.partOffsets.set(id, mat4.fromTranslation(b.max.map((v, i) => (v + b.min[i]!) / 2) as Vec3)); added.push(id);
    }
    for (const id of added) for (const c of this.collision.list()) if (c.owner === d.id && c.id !== id) this.collision.allowPair(id, c.id);
  }
  private buildPhysics(input: WorkcellInput): void {
    if (!rapierReady()) throw new Error('Rapier chưa khởi tạo: gọi await initRapier() trước khi dùng Hybrid Physics Mode');
    const ph = new PhysicsWorld(); this.physics = ph; ph.addFloor(); const poses = this.collisionPoses();
    for (const c of this.collision.list()) {
      if (c.group === G.PRODUCT) continue; const pose = poses.get(c.id); if (!pose) continue; const dev = this.devices.get(c.owner);
      if (!dev || dev instanceof ConveyorDevice) ph.addFixed(c, pose, 0.8); else ph.addKinematic(c, pose, 0.6);
      if (dev instanceof ConveyorDevice && dev.def.parameters.endStop !== false) { // end stop: a wall at the transport-direction end of the belt
        const L = Number(dev.def.parameters.length ?? 600), W = Number(dev.def.parameters.width ?? 120), H = Number(dev.def.parameters.height ?? 80); const s = dev.direction >= 0 ? 1 : -1;
        ph.addFixed({ id: `${dev.id}#stop`, owner: dev.id, link: 'stop', name: 'end stop', shape: { kind: 'box', size: [6, W, 40] }, group: G.STATIC, mask: 0xffff }, mat4.multiply(this.worldMatrix(dev.id), mat4.fromTranslation([s * (L / 2 + 3), 0, H + 20])), 0.3);
      }
    }
    const addProduct = (o: import('./objects').WorldObject) => ph.addProduct(o, productProps(o.physics));
    for (const o of this.objects.objects.values()) { const so = input.objects.find((x) => x.id === o.id); if (so?.product) o.physics = { massKg: so.product.massKg, friction: so.product.friction, restitution: so.product.restitution }; addProduct(o); }
  }
  /** Poses of every collider for the CURRENT state (static + devices + products). */
  collisionPoses(): Map<string, Mat4> {
    const m = new Map(this.staticPoses);
    for (const [id, off] of this.movingBodies) { const W = this.worldMatrix(id); m.set(id, off ? mat4.multiply(W, mat4.fromTranslation(off)) : W); }
    for (const d of this.devices.values()) d.colliderPoses?.(this.cx).forEach((v, k) => m.set(k, this.offset(k, v)));
    for (const o of this.objects.objects.values()) if (this.collision.has(o.id)) m.set(o.id, mat4.compose(o.pos, o.rot ?? quat.fromAxisAngleRad([0, 0, 1], o.yaw)));
    return m;
  }
  private offset(id: string, pose: Mat4): Mat4 { const o = this.partOffsets.get(id); return o ? mat4.multiply(pose, o) : pose; }
  /** Mirror grasp state into the collision engine: a gripper may touch the product it holds or is about to grasp, nothing else. */
  private syncAttachments(): void {
    const target = new Map<string, { gripper: string; held: boolean }>();
    for (const g of this.devices.values()) if (g instanceof GripperDevice) { const t = g.graspTarget(this.cx); if (t) target.set(t.object.id, { gripper: g.id, held: t.held }); }
    for (const o of this.objects.objects.values()) { const t = target.get(o.id); this.collision.setState(o.id, { attachedTo: t?.gripper, held: t?.held ?? false, mask: t?.held ? HELD_PRODUCT : FREE_PRODUCT }); }
  }
  private evaluateCollisions(): void {
    this.syncAttachments();
    const hits = this.collision.check(this.collisionPoses()); const now = new Set<string>(); this.colliding = new Set();
    for (const h of hits) { const k = h.a.id < h.b.id ? `${h.a.id}|${h.b.id}` : `${h.b.id}|${h.a.id}`; now.add(k); this.colliding.add(h.a.owner); this.colliding.add(h.b.owner); if (!this.activePairs.has(k)) this.newHits.push(h); }
    this.activePairs = now; this.lastHits = hits;
  }
  private runCollisionCheck(): void {
    if (this.collisionMode === 'disabled') { if (this.colliding.size) { this.colliding = new Set(); this.lastHits = []; this.activePairs.clear(); } return; }
    if (++this.colTick % this.collisionEvery !== 0) return;
    this.evaluateCollisions();
  }
  /** Report every contact that exists right now, including ones already seen (used when a run starts). */
  checkNow(): void { if (this.collisionMode === 'disabled') return; this.activePairs.clear(); this.newHits = []; this.colTick = 0; this.evaluateCollisions(); }
  takeNewCollisions(): CollisionHit[] { const h = this.newHits; this.newHits = []; return h; }
  /** Which task/action is currently driving this robot (for collision → block mapping). */
  activeMotion(robotId: string): { task: string; action: string; handle: string } | null { for (const a of this.acts.values()) if (a.device === robotId && a.act.status === 'running') return { task: a.task, action: a.action, handle: a.handle }; return null; }
  /**
   * Everything that moves with a robot, for what-if poses: its links, the grippers mounted on it and whatever they carry.
   * Other robots and devices stay where they are now.
   */
  reachCollision(robotId: string): { engine: CollisionEngine; robotId: string; base: Mat4; env: Map<string, Mat4>; moving: (c: Collider) => boolean; posesAt: (joints: number[]) => Map<string, Mat4> } {
    this.syncAttachments();
    const r = this.cx.robot(robotId)!; const base = this.worldMatrix(robotId); const env = this.collisionPoses();
    const grippers = [...this.devices.values()].filter((d): d is GripperDevice => d instanceof GripperDevice && String(d.def.parameters.mountRobot ?? '') === robotId);
    const carried = grippers.flatMap((g) => { const o = this.objects.heldBy(g.id); return o?.held ? [{ g, o, held: o.held }] : []; });
    const owners = new Set([robotId, ...grippers.map((g) => g.id), ...carried.map((c) => c.o.id)]);
    const posesAt = (joints: number[]) => {
      const poses = new Map(env); mg400ColliderPoses(robotId, { j1: joints[0]!, j2: joints[1]!, j3: joints[2]!, j4: joints[3]! }, base).forEach((v, k) => poses.set(k, v));
      const p = r.solver.fk(joints); const tcp = mat4.transformPoint(base, [p[0]!, p[1]!, p[2]!]); const yaw = Math.atan2(base[1]!, base[0]!) + (p[3]! * Math.PI) / 180;
      for (const g of grippers) g.posesFrom(mat4.compose(tcp, quat.fromAxisAngleRad([0, 0, 1], yaw))).forEach((v, k) => poses.set(k, this.offset(k, v)));
      for (const { g, o, held } of carried) {
        const c = Math.cos(yaw), s = Math.sin(yaw), h = held.offset;
        poses.set(o.id, mat4.compose([tcp[0] + h[0] * c - h[1] * s, tcp[1] + h[0] * s + h[1] * c, tcp[2] + g.tipZ + h[2]], quat.fromAxisAngleRad([0, 0, 1], yaw + held.yawOffset)));
      }
      return poses;
    };
    return { engine: this.collision, robotId, base, env, moving: (c) => owners.has(c.owner), posesAt };
  }
  /**
   * Pre-execution check of ONE motion: records the real MotionController trajectory and tests every sample against the current environment.
   * Discrete sampling (≈ every 20 ms of motion): a thin obstacle crossed between two samples can be missed.
   */
  previewMotion(robotId: string, cmd: MotionCmd): { recording: MotionRecording; hits: { sampleIndex: number; t: number; hits: CollisionHit[] }[]; firstHitTime: number | null } | null {
    const r = this.cx.robot(robotId); if (!r) return null; const rec = recordMotion(r.solver, r.mc.joints, cmd, { dt: 0.004, every: 5 });
    const what = this.reachCollision(robotId); const out: { sampleIndex: number; t: number; hits: CollisionHit[] }[] = [];
    rec.samples.forEach((s, i) => { const h = this.collision.check(what.posesAt(s.joints), { only: what.moving }).filter((x) => !x.fixed); if (h.length) out.push({ sampleIndex: i, t: s.t, hits: h }); });
    return { recording: rec, hits: out, firstHitTime: out[0]?.t ?? null };
  }

  // ---------- context ----------
  readonly cx: SimContext;
  constructor(public log: LogFn = () => {}) {
    const w = this;
    this.cx = {
      get bus() { return w.bus; }, get objects() { return w.objects; }, get physics() { return w.physics; },
      worldMatrix: (id) => w.worldMatrix(id),
      robot: (id) => { const d = w.devices.get(id); return d instanceof RobotDevice ? d : undefined; },
      signalId: (d, l) => `${d}.${l}`, log: (l, m) => w.log(l, m), emit: (t, d) => w.onEvent?.(t, d), get scales() { return w.scales; },
    };
  }
  private trees = new Map<string, KinematicTree>();
  private treeOf(pkg: PackageSnapshot): KinematicTree { let t = this.trees.get(pkg.key); if (!t) { t = new KinematicTree(pkg.device); this.trees.set(pkg.key, t); } return t; }
  /**
   * Mechanical attachment: world = parent object · parent frame (at the parent's LIVE joint values) · offset · inverse(child frame).
   * Frames come from the packages; the attachment itself is stored by the instance. Returns null when the parent is missing.
   */
  attachmentMatrix(o: SceneObjectData): Mat4 | null {
    const a = o.attachment; if (!a) return null; const parent = this.input.objects.find((x) => x.id === a.parentId); if (!parent) return null;
    let m = this.worldMatrix(a.parentId); const dev = this.devices.get(a.parentId); const pk = this.input.packages?.[parent.device?.definitionId ?? ''];
    if (a.parentFrameId && pk) { const joints = dev instanceof PackageRobotDevice ? dev.mc.joints : []; m = mat4.multiply(m, this.treeOf(pk).frameWorld(joints, a.parentFrameId)); }
    m = mat4.multiply(m, mat4.compose(a.offset.position, a.offset.rotation));
    const ck = this.input.packages?.[o.device?.definitionId ?? '']; if (a.childFrameId && ck) m = mat4.multiply(m, mat4.invertRigid(this.treeOf(ck).frameWorld([], a.childFrameId)));
    return m;
  }
  /** World matrix (translation+rotation chain; scale is ignored for device frames). An object attached to a frame follows that frame live, so it is never cached. */
  private resolving = new Set<string>();
  worldMatrix(id: string): Mat4 {
    const hit = this.mats.get(id); if (hit) return hit;
    if (this.resolving.has(id)) { if (!this.cycleLogged.has(id)) { this.cycleLogged.add(id); this.log('error', `Vòng lặp cha-con / gắn cơ khí tại "${this.names.get(id) ?? id}": vị trí không xác định được, dùng gốc toạ độ`); } return mat4.identity(); }
    this.resolving.add(id); try { return this.computeWorld(id); } finally { this.resolving.delete(id); }
  }
  private cycleLogged = new Set<string>();
  private computeWorld(id: string): Mat4 {
    const byId = new Map(this.input.objects.map((o) => [o.id, o])); let m = mat4.identity(); let cur: SceneObjectData | undefined = byId.get(id); let guard = 0; let dynamic = false;
    while (cur && guard++ < 64) {
      if (cur.attachment) { const a = this.attachmentMatrix(cur); if (a) { m = mat4.multiply(a, m); dynamic = true; break; } }
      m = mat4.multiply(mat4.compose(cur.position, cur.rotation), m); cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    if (!dynamic) this.mats.set(id, m); return m;
  }
  get robots(): Map<string, RobotDevice> { return new Map([...this.devices].filter((e): e is [string, RobotDevice] => e[1] instanceof RobotDevice)); }
  /** World pose the renderer should apply to this scene object each frame, if the simulation drives it. */
  driven(id: string): { pos: Vec3; yaw: number; rot?: [number, number, number, number] } | null {
    const o = this.objects.objects.get(id);
    if (o?.originOffset) { const c = Math.cos(o.yaw), s = Math.sin(o.yaw), f = o.originOffset; return { pos: [o.pos[0] - (f[0] * c - f[1] * s), o.pos[1] - (f[0] * s + f[1] * c), o.pos[2] - f[2]], yaw: o.yaw, rot: o.rot }; } // scene origin, not centre
    if (o) return { pos: o.pos, yaw: o.yaw, rot: o.rot };
    const d = this.devices.get(id);
    if (d instanceof GripperDevice) { const r = this.cx.robot(String(d.def.parameters.mountRobot ?? '')); if (r) { const w = r.tcpWorld(this.cx); return { pos: w.pos, yaw: w.yaw }; } }
    return null;
  }
  /** Move a work-piece while the simulation runs (feeding a part into a sensor zone). Runtime only: the project is untouched and Reset puts it back. `centre` is the centre of the object. */
  setObjectPose(id: string, centre: Vec3, yaw?: number): boolean { const o = this.objects.objects.get(id); if (!o) return false; o.pos = [...centre]; if (yaw !== undefined) o.yaw = yaw; return true; }
  get spawnedObjects(): { id: string }[] { return [...this.objects.objects.values()].filter((o) => o.id.includes('#p')); }

  // ---------- step ----------
  step(dt: number): void {
    this.bus.step(dt);
    const order = [...this.devices.values()].sort((a, b) => a.phase - b.phase);
    for (const d of this.devices.values()) if (d instanceof RobotDevice) d.scaleSpeed = this.scales.robotSpeed;
    for (const d of order) d.step(dt, this.cx);
    if (this.physics) { const p = this.collisionPoses(); this.physics.setKinematicPoses(p); this.physics.step(dt); }
    this.bus.propagate(); this.runCollisionCheck();
    if (this.acts.size > 600) for (const [h, a] of this.acts) if (a.act.status !== 'running' && a.act.status !== 'accepted') this.acts.delete(h);
  }

  // ---------- host for the Interpreter ----------
  private ownerOf(device: string): string | null { for (const a of this.acts.values()) if (a.device === device && a.act.status === 'running') return a.task; return null; }
  readonly host: ProgramHost = {
    signals: {
      has: (id) => this.bus.has(id), read: (id) => this.bus.effective(id), write: (id, v) => this.bus.programWrite(id, v), pulse: (id, ms) => this.bus.pulse(id, ms),
      label: (id) => this.bus.get(id)?.name ?? id,
      edges: (cursor) => { const last = this.bus.edgeLog.length ? this.bus.edgeLog[this.bus.edgeLog.length - 1]!.seq : 0; if (cursor === Number.MAX_SAFE_INTEGER) return { edges: [], cursor: last }; return { edges: this.bus.edgeLog.filter((e) => e.seq > cursor), cursor: Math.max(cursor, last) }; },
    },
    devices: {
      has: (id) => this.devices.has(id), label: (id) => this.names.get(id) ?? id,
      startAction: (req) => {
        const d = this.devices.get(req.device); if (!d) return { ok: false, error: `Thiết bị "${req.device}" không tồn tại` };
        const adef = d.def.actions.find((a) => a.id === req.action); if (!adef) return { ok: false, error: `${d.name} không hỗ trợ hành động "${req.action}"` };
        const full: Record<string, Value> = {};
        for (const p of adef.params) {
          const v = req.args[p.name] ?? (p.default as Value | undefined);
          if (v === undefined) return { ok: false, error: `Thiếu tham số "${p.label ?? p.name}"` };
          if (p.type === 'number') { if (typeof v !== 'number' || Number.isNaN(v)) return { ok: false, error: `Tham số "${p.label ?? p.name}" phải là số` }; if ((p.min !== undefined && v < p.min) || (p.max !== undefined && v > p.max)) return { ok: false, error: `Tham số "${p.label ?? p.name}" = ${v} ngoài giới hạn [${p.min ?? '-∞'}, ${p.max ?? '∞'}]${p.unit ? ' ' + p.unit : ''}` }; }
          if (p.type === 'boolean' && typeof v !== 'boolean') return { ok: false, error: `Tham số "${p.label ?? p.name}" phải là boolean` };
          if (p.type === 'string' && typeof v !== 'string') return { ok: false, error: `Tham số "${p.label ?? p.name}" phải là chuỗi` };
          full[p.name] = v;
        }
        const owner = this.ownerOf(req.device);
        if (owner && owner !== req.task && d.def.type !== 'sensor') return { ok: false, error: 'busy', conflictWith: owner };
        const r = d.start(req.action, full, this.cx); if (!r.ok) return { ok: false, error: r.error };
        const handle = `act_${++this.hn}`; this.acts.set(handle, { handle, device: req.device, task: req.task, act: r.act, action: req.action });
        return { ok: true, handle };
      },
      poll: (h) => { const a = this.acts.get(h); if (!a) return { status: 'failed', error: 'Không tìm thấy hành động' }; return { status: a.act.status as ActionStatus, error: a.act.error }; },
      cancel: (h) => { const a = this.acts.get(h); if (a && a.act.status === 'running') { this.devices.get(a.device)?.cancel(); a.act.status = 'cancelled'; } },
      isIdle: (id) => this.devices.get(id)?.isIdle() ?? true,
      getState: (id, key) => this.devices.get(id)?.getState(key),
      reset: (id) => { const d = this.devices.get(id); if (!d) return `Thiết bị "${id}" không tồn tại`; d.reset(); return null; },
    },
    points: { get: (id) => { const p = this.input.points.find((x) => x.id === id); return p ? { t: 'cart', v: p.cartesian as [number, number, number, number], j: p.joints } : undefined; } },
    log: (l, m) => this.log(l, m),
  };
}
void quat;
