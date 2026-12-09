import { mat4, quat, type Mat4, type Vec3 } from '@iss/core';
import { dataDrivenBehavior, type DeviceBehavior, type DeviceDefinition } from '@iss/device-engine';
import { MotionController, createMg400Solver, type RobotSolver } from '@iss/motion-engine';
import type { Value } from '@iss/program-runtime';
import type { ObjectWorld, WorldObject } from './objects';
import type { PhysicsWorld } from './physics';
import { G, mg400ColliderPoses, mg400ColliderSpecs, type Collider } from './collision';
import type { SignalBus } from './signals';

export type ActStatus = 'accepted' | 'running' | 'completed' | 'cancelled' | 'failed';
export interface ActionState { status: ActStatus; error?: string }
export type StartResult = { ok: true; act: ActionState } | { ok: false; error: string };

export interface SimContext {
  bus: SignalBus; objects: ObjectWorld; /** present only in Hybrid Physics Mode */ physics: PhysicsWorld | null;
  /** world matrix of a scene object (static during simulation) */
  worldMatrix(objectId: string): Mat4;
  robot(objectId: string): RobotDevice | undefined;
  signalId(deviceId: string, local: string): string;
  log(level: 'info' | 'warn' | 'error', msg: string): void;
  /** Production events for the trace collector. */
  emit(type: 'product-generated' | 'product-picked' | 'product-placed', data: { object: string; device: string }): void;
  /** Scenario knobs (analysis only): multiply robot speed % / conveyor speed. */
  scales: { robotSpeed: number; conveyorSpeed: number };
}
export interface SimDevice {
  readonly id: string; readonly name: string; readonly def: DeviceDefinition;
  /** step order: 0 = motion devices, 1 = devices depending on robot pose (gripper), 2 = sensors */
  readonly phase: number;
  readonly state: { joints: Record<string, number> };
  step(dt: number, cx: SimContext): void;
  start(action: string, args: Record<string, Value>, cx: SimContext): StartResult;
  cancel(): void;
  isIdle(): boolean;
  getState(key: string): Value | undefined;
  reset(): void;
  resolvedJoints(): Record<string, number>;
  /** Optional collision geometry (explicit simple colliders) and its CURRENT world poses. */
  colliders?(): Collider[];
  colliderPoses?(cx: SimContext): Map<string, Mat4>;
}
const done = (): ActionState => ({ status: 'completed' });
const ok = (act: ActionState): StartResult => ({ ok: true, act });
const fail = (error: string): StartResult => ({ ok: false, error });
const P = (def: DeviceDefinition, k: string, d: number): number => { const v = def.parameters[k]; return typeof v === 'number' ? v : d; };

/** Wraps the Phase 1 data-driven joint behaviour and exposes it through the uniform SimDevice contract. */
export class JointDevice implements SimDevice {
  readonly phase: number = 0;
  protected b: DeviceBehavior;
  protected inflight: { h: ReturnType<DeviceBehavior['start']>; act: ActionState }[] = [];
  constructor(readonly id: string, readonly name: string, readonly def: DeviceDefinition, initialJoints?: Record<string, number>) { this.b = dataDrivenBehavior(def, id, { joints: initialJoints }); }
  get state() { return this.b.state; }
  resolvedJoints() { return this.b.resolvedJoints(); }
  protected startJoint(action: string, params: Record<string, number | boolean | string>): StartResult {
    const h = this.b.start(action, params);
    const act: ActionState = { status: h.status === 'error' ? 'failed' : h.status === 'done' ? 'completed' : 'running', error: h.error };
    if (h.status === 'error') return fail(h.error ?? 'Lỗi hành động');
    if (act.status === 'running') this.inflight.push({ h, act });
    return ok(act);
  }
  start(action: string, args: Record<string, Value>, _cx: SimContext): StartResult {
    const a = this.def.actions.find((x) => x.id === action); if (!a) return fail(`Thiết bị không có hành động "${action}"`);
    if (a.kind === 'setSignal') return ok(done());
    const params: Record<string, number | boolean | string> = {};
    for (const [k, v] of Object.entries(args)) if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') params[k] = v;
    return this.startJoint(action, params);
  }
  step(dt: number, _cx: SimContext): void {
    this.b.step(dt);
    this.inflight = this.inflight.filter(({ h, act }) => { if (h.status === 'done') act.status = 'completed'; else if (h.status === 'cancelled') act.status = 'cancelled'; else if (h.status === 'error') { act.status = 'failed'; act.error = h.error; } return act.status === 'running'; });
  }
  cancel(): void { this.b.cancel(); this.inflight.forEach(({ act }) => { if (act.status === 'running') act.status = 'cancelled'; }); this.inflight = []; }
  isIdle(): boolean { return !this.b.busy(); }
  getState(key: string): Value | undefined { if (key === 'moving') return this.b.busy(); const j = this.b.resolvedJoints()[key]; return j; }
  reset(): void { this.cancel(); for (const k of Object.keys(this.b.state.joints)) this.b.state.joints[k] = this.def.initialState.joints[k] ?? 0; }
  /** Primitive-box parts become box colliders (CAD meshes never do by default). Poses follow the joint chain exactly like the renderer. */
  colliders(): Collider[] {
    const group = this.def.type === 'gripper' ? G.TOOL : G.DEVICE;
    if (this.def.collision?.length) return this.def.collision.filter((c) => c.shape !== 'mesh' && c.size).map((c, i) => ({ id: `${this.id}#c${i}`, owner: this.id, link: c.partId, name: `${c.partId} (collision)`, shape: c.shape === 'box' ? { kind: 'box' as const, size: c.size! } : c.shape === 'sphere' ? { kind: 'sphere' as const, r: c.size![0] } : { kind: 'cylinder' as const, r: c.size![0], h: c.size![2] }, group, mask: G.STATIC | G.ROBOT | G.DEVICE | G.TOOL | G.PRODUCT }));
    return this.def.parts.filter((p) => p.model.kind === 'primitive').map((p) => ({ id: `${this.id}#${p.id}`, owner: this.id, link: p.id, name: p.name, shape: { kind: 'box' as const, size: (p.model as { size: Vec3 }).size }, group, mask: G.STATIC | G.ROBOT | G.DEVICE | G.TOOL | G.PRODUCT }));
  }
  protected rootMatrix(cx: SimContext): Mat4 { return cx.worldMatrix(this.id); }
  colliderPoses(cx: SimContext): Map<string, Mat4> { return this.posesFrom(this.rootMatrix(cx)); }
  /** Collider poses for an arbitrary root frame (current joint values): a preview can move a mounted tool without moving the robot. */
  posesFrom(root: Mat4): Map<string, Mat4> {
    const out = new Map<string, Mat4>(); const vals = this.b.resolvedJoints();
    const jointType = (id: string): string => { const j = this.def.joints.find((x) => x.id === id)!; return j.type === 'mimic' && j.mimic ? jointType(j.mimic.jointId) : j.type; };
    const walk = (partId: string, parent: Mat4) => {
      const p = this.def.parts.find((x) => x.id === partId)!; let m = parent; const j = this.def.joints.find((x) => x.childPartId === partId);
      if (j) { const ax = j.axis; const v = vals[j.id] ?? 0; let t: Vec3 = [...j.origin.position]; const q = j.origin.rotation; const t0 = jointType(j.id);
        let jm = mat4.compose(t, q); if (t0 === 'prismatic') { const l = Math.hypot(...ax) || 1; jm = mat4.multiply(jm, mat4.fromTranslation([ax[0] / l * v, ax[1] / l * v, ax[2] / l * v])); } else if (t0 === 'revolute' || t0 === 'continuous') jm = mat4.multiply(jm, mat4.fromQuat(quat.fromAxisAngleRad(ax, (v * Math.PI) / 180))); m = mat4.multiply(parent, jm); }
      out.set(`${this.id}#${p.id}`, mat4.multiply(m, mat4.compose(p.local.position, p.local.rotation)));
      this.def.collision?.forEach((c, i) => { if (c.partId === p.id && c.shape !== 'mesh' && c.size) out.set(`${this.id}#c${i}`, mat4.multiply(m, c.local ? mat4.compose(c.local.position, c.local.rotation) : mat4.identity())); });
      for (const c of this.def.parts.filter((x) => x.parentId === partId)) walk(c.id, m);
    };
    for (const r of this.def.parts.filter((x) => !x.parentId)) walk(r.id, root);
    return out;
  }
}

export class CylinderDevice extends JointDevice {
  private speed: number; private lastCmd = { extend: false, retract: false };
  constructor(id: string, name: string, def: DeviceDefinition, initial?: Record<string, number>) { super(id, name, def, initial); this.speed = def.joints.find((j) => j.id === 'slide')?.maxSpeed ?? 300; }
  private get stroke(): number { return this.b.state.joints.slide ?? 0; }
  private get max(): number { return this.def.joints.find((j) => j.id === 'slide')!.limits!.max; }
  override start(action: string, args: Record<string, Value>, cx: SimContext): StartResult {
    if (action === 'setSpeed') {
      const v = args.speed; if (typeof v !== 'number' || v <= 0) return fail('Tốc độ phải là số dương');
      this.speed = Math.min(v, 5000); return ok(done());
    }
    if (action === 'extend' || action === 'retract') {
      if (this.b.busy()) this.cancel(); // reversal: the interrupted action is reported as cancelled
      return this.startJoint(action, { speed: this.speed });
    }
    return super.start(action, args, cx);
  }
  override step(dt: number, cx: SimContext): void {
    const g = (k: string) => cx.bus.effective(cx.signalId(this.id, k));
    const ext = g('extend_cmd') === true, ret = g('retract_cmd') === true;
    if (ext && !this.lastCmd.extend) { if (this.b.busy()) this.cancel(); this.startJoint('extend', { speed: this.speed }); }
    else if (ret && !this.lastCmd.retract) { if (this.b.busy()) this.cancel(); this.startJoint('retract', { speed: this.speed }); }
    this.lastCmd = { extend: ext, retract: ret };
    super.step(dt, cx);
    cx.bus.setReal(cx.signalId(this.id, 'extended'), this.stroke >= this.max - 1e-6);
    cx.bus.setReal(cx.signalId(this.id, 'retracted'), this.stroke <= 1e-6);
  }
  override getState(key: string): Value | undefined {
    switch (key) { case 'extended': return this.stroke >= this.max - 1e-6; case 'retracted': return this.stroke <= 1e-6; case 'stroke': return this.stroke; case 'moving': return this.b.busy(); }
    return undefined;
  }
  override reset(): void { super.reset(); this.lastCmd = { extend: false, retract: false }; }
}

export class GripperDevice extends JointDevice {
  override readonly phase = 1;
  private pendingGrasp = false;
  private tipCache: { tip: Vec3; yaw: number } | null = null;
  /** A mounted gripper rides on the robot: its frame is the robot TCP (position + flange yaw), not the static scene transform. */
  protected override rootMatrix(cx: SimContext): Mat4 { const r = cx.robot(this.mountId()); if (!r) return cx.worldMatrix(this.id); const w = r.tcpWorld(cx); return mat4.compose(w.pos, quat.fromAxisAngleRad([0, 0, 1], w.yaw)); }
  private get vacuum(): boolean { return this.def.parameters.vacuum === true; }
  private mountId(): string { return String(this.def.parameters.mountRobot ?? ''); }
  setMount(robotObjectId: string): void { this.def.parameters.mountRobot = robotObjectId; }
  get tipZ(): number { return P(this.def, 'tipZ', -40); }
  /** The product this gripper holds, or the one it would grasp from where it is now. */
  graspTarget(cx: SimContext): { object: WorldObject; held: boolean } | null {
    const held = cx.objects.heldBy(this.id); if (held) return { object: held, held: true };
    const t = this.tip(cx); const o = t ? cx.objects.findGraspable(t.tip, P(this.def, 'grabRadius', 15)) : null; return o ? { object: o, held: false } : null;
  }
  /** Tip point & yaw in world, from the mounted robot's TCP. */
  tip(cx: SimContext): { tip: Vec3; yaw: number } | null {
    const r = cx.robot(this.mountId()); if (!r) return null; const w = r.tcpWorld(cx);
    const tipZ = P(this.def, 'tipZ', -40); return { tip: [w.pos[0], w.pos[1], w.pos[2] + tipZ], yaw: w.yaw };
  }
  private tryGrasp(cx: SimContext): void {
    const t = this.tip(cx); if (!t) { cx.log('warn', `${this.name}: chưa gắn vào robot — không thể gắp`); return; }
    if (cx.objects.heldBy(this.id)) return;
    const o = cx.objects.findGraspable(t.tip, P(this.def, 'grabRadius', 15));
    if (o) { cx.objects.attach(o, this.id, t.tip, t.yaw); cx.physics?.attach(o); cx.emit('product-picked', { object: o.id, device: this.id }); cx.log('info', `${this.name}: đã gắp "${o.name}"`); }
  }
  private release(cx: SimContext): void { const o = cx.objects.heldBy(this.id); if (o) { cx.objects.detach(o); cx.physics?.detach(o); cx.emit('product-placed', { object: o.id, device: this.id }); cx.log('info', `${this.name}: đã nhả "${o.name}"`); } }
  override start(action: string, args: Record<string, Value>, cx: SimContext): StartResult {
    if (this.vacuum) {
      if (action === 'vacuumOn') { this.tryGrasp(cx); return ok(done()); }
      if (action === 'vacuumOff') { this.release(cx); return ok(done()); }
      return fail(`Giác hút không có hành động "${action}"`);
    }
    if (action === 'open') { if (this.b.busy()) this.cancel(); this.pendingGrasp = false; this.release(cx); return this.startJoint('open', {}); }
    if (action === 'close') {
      if (this.b.busy()) this.cancel(); this.pendingGrasp = true;
      // jaws stop ON the object they close on (not inside it): inner face = object half-width along the jaw axis
      const t = this.tip(cx); const cand = t ? cx.objects.findGraspable(t.tip, P(this.def, 'grabRadius', 15)) : null; const jl = this.def.joints.find((j) => j.id === 'jawL'); const fl = this.def.parts.find((p) => p.id === 'fingerL');
      if (cand && t && jl?.limits && fl?.model.kind === 'primitive') { const rel = cand.yaw - t.yaw; const half = (Math.abs(Math.cos(rel)) * cand.size[1] + Math.abs(Math.sin(rel)) * cand.size[0]) / 2; const innerClosed = Math.abs(jl.origin.position[1]) - fl.model.size[1] / 2; const to = Math.min(jl.limits.max, Math.max(jl.limits.min, half - innerClosed)); return this.startJoint('close', { to }); }
      return this.startJoint('close', {});
    }
    return super.start(action, args, cx);
  }
  override step(dt: number, cx: SimContext): void {
    super.step(dt, cx);
    if (this.pendingGrasp && !this.b.busy()) { this.pendingGrasp = false; this.tryGrasp(cx); } // grasp decided when the jaws finish closing
    const t = this.tip(cx); this.tipCache = t; if (t) cx.objects.followGripper(this.id, t.tip, t.yaw);
    this.syncHeld(cx);
    const jaw = this.b.state.joints.jawL ?? 0; const max = this.def.joints.find((j) => j.id === 'jawL')?.limits?.max ?? 0;
    cx.bus.setReal(cx.signalId(this.id, 'object_detected'), !!cx.objects.heldBy(this.id));
    if (!this.vacuum) { cx.bus.setReal(cx.signalId(this.id, 'closed'), jaw <= 1e-6); cx.bus.setReal(cx.signalId(this.id, 'opened'), jaw >= max - 1e-6); }
  }
  override getState(key: string): Value | undefined {
    switch (key) {
      case 'holding': return this.heldCache; case 'object': return this.heldIdCache;
      case 'closed': return this.vacuum ? undefined : (this.b.state.joints.jawL ?? 0) <= 1e-6;
      case 'opened': return this.vacuum ? undefined : (this.b.state.joints.jawL ?? 0) >= (this.def.joints.find((j) => j.id === 'jawL')?.limits?.max ?? 0) - 1e-6;
      case 'moving': return this.b.busy();
    }
    return undefined;
  }
  heldCache = false; heldIdCache = '';
  syncHeld(cx: SimContext): void { const o = cx.objects.heldBy(this.id); this.heldCache = !!o; this.heldIdCache = o?.id ?? ''; }
  override reset(): void { super.reset(); this.pendingGrasp = false; this.heldCache = false; this.heldIdCache = ''; this.tipCache = null; }
  get lastTip() { return this.tipCache; }
}

export class ConveyorDevice implements SimDevice {
  readonly phase = 0; readonly state = { joints: {} as Record<string, number> };
  running = false; speed: number; direction = 1; private lastStartCmd = false; private carried = 0;
  constructor(readonly id: string, readonly name: string, readonly def: DeviceDefinition) { this.speed = P(def, 'speed', 100); this.direction = P(def, 'direction', 1) >= 0 ? 1 : -1; }
  resolvedJoints() { return {}; }
  start(action: string, args: Record<string, Value>): StartResult {
    switch (action) {
      case 'start': this.running = true; return ok(done());
      case 'stop': this.running = false; return ok(done());
      case 'setSpeed': { const v = args.speed; if (typeof v !== 'number' || v < 0) return fail('Tốc độ băng tải phải ≥ 0'); this.speed = v; return ok(done()); }
      case 'setDirection': { const v = args.direction; if (v !== 1 && v !== -1) return fail('Chiều phải là 1 hoặc -1'); this.direction = v; return ok(done()); }
    }
    return fail(`Băng tải không có hành động "${action}"`);
  }
  step(dt: number, cx: SimContext): void {
    const cmd = cx.bus.effective(cx.signalId(this.id, 'start_cmd')) === true;
    if (cmd !== this.lastStartCmd) { this.running = cmd; this.lastStartCmd = cmd; }
    cx.bus.setReal(cx.signalId(this.id, 'running'), this.running);
    const M = cx.worldMatrix(this.id), inv = mat4.invertRigid(M);
    const L = P(this.def, 'length', 600), W = P(this.def, 'width', 120), H = P(this.def, 'height', 80), endStop = this.def.parameters.endStop !== false;
    const fx = M[0]!, fy = M[1]!; this.carried = 0;
    for (const o of cx.objects.objects.values()) {
      if (o.owner.kind === 'gripper') continue;
      const p = mat4.transformPoint(inv, o.pos);
      const bottom = p[2] - o.size[2] / 2;
      const on = Math.abs(p[0]) <= L / 2 + 1e-6 && Math.abs(p[1]) <= W / 2 && Math.abs(bottom - H) <= (cx.physics ? 4 : 2);
      if (!on) { if (o.owner.kind === 'conveyor' && o.owner.id === this.id) o.owner = { kind: 'free' }; continue; }
      if (o.owner.kind === 'free') o.owner = { kind: 'conveyor', id: this.id };
      this.carried++;
      if (cx.physics) { const v = this.running ? this.direction * this.speed * cx.scales.conveyorSpeed : 0; cx.physics.driveOnBelt(o.id, [fx * v, fy * v, 0]); continue; } // physics mode: belt surface velocity, positions come from the physics engine
      if (!this.running || this.speed === 0) continue;
      let dx = this.direction * this.speed * cx.scales.conveyorSpeed * dt;
      if (endStop) { const lim = (L / 2 - o.size[0] / 2) * this.direction; const rem = (lim - p[0]) * this.direction; dx = this.direction * Math.max(0, Math.min(Math.abs(dx), rem)); }
      o.pos = [o.pos[0] + fx * dx, o.pos[1] + fy * dx, o.pos[2]];
    }
  }
  colliders(): Collider[] { return [{ id: `${this.id}#belt`, owner: this.id, link: 'belt', name: 'Băng tải', shape: { kind: 'box', size: [P(this.def, 'length', 600), P(this.def, 'width', 120), P(this.def, 'height', 80)] }, group: G.DEVICE, mask: G.STATIC | G.ROBOT | G.DEVICE | G.TOOL | G.PRODUCT }]; }
  colliderPoses(cx: SimContext): Map<string, Mat4> { return new Map([[`${this.id}#belt`, mat4.multiply(cx.worldMatrix(this.id), mat4.fromTranslation([0, 0, P(this.def, 'height', 80) / 2]))]]); }
  cancel(): void { /* instant actions */ }
  isIdle(): boolean { return true; }
  getState(key: string): Value | undefined { switch (key) { case 'running': return this.running; case 'speed': return this.speed; case 'direction': return this.direction; case 'count': return this.carried; } return undefined; }
  reset(): void { this.running = false; this.speed = P(this.def, 'speed', 100); this.direction = P(this.def, 'direction', 1) >= 0 ? 1 : -1; this.lastStartCmd = false; this.carried = 0; }
}

export class SensorDevice implements SimDevice {
  readonly phase = 2; readonly state = { joints: {} as Record<string, number> };
  detected = false; objectId = '';
  constructor(readonly id: string, readonly name: string, readonly def: DeviceDefinition) {}
  resolvedJoints() { return {}; }
  start(action: string): StartResult { return fail(`Cảm biến không có hành động "${action}" (chỉ đọc trạng thái)`); }
  step(_dt: number, cx: SimContext): void {
    const inv = mat4.invertRigid(cx.worldMatrix(this.id));
    const zone: Vec3 = [P(this.def, 'zoneX', 40), P(this.def, 'zoneY', 40), P(this.def, 'zoneZ', 40)], off: Vec3 = [P(this.def, 'offsetX', 0), P(this.def, 'offsetY', 0), P(this.def, 'offsetZ', 0)];
    let hit = '';
    for (const o of cx.objects.objects.values()) {
      const p = mat4.transformPoint(inv, o.pos);
      if (Math.abs(p[0] - off[0]) <= zone[0] / 2 + o.size[0] / 2 && Math.abs(p[1] - off[1]) <= zone[1] / 2 + o.size[1] / 2 && Math.abs(p[2] - off[2]) <= zone[2] / 2 + o.size[2] / 2) { hit = o.id; break; }
    }
    this.detected = hit !== ''; this.objectId = hit; cx.bus.setReal(cx.signalId(this.id, 'detected'), this.detected);
  }
  cancel(): void { /* none */ }
  isIdle(): boolean { return true; }
  getState(key: string): Value | undefined { if (key === 'detected') return this.detected; if (key === 'object') return this.objectId; return undefined; }
  reset(): void { this.detected = false; this.objectId = ''; }
}

const toJ = (v: Value | undefined): number[] | null => (v && typeof v === 'object' && !Array.isArray(v) && v.t === 'joint' ? v.v : null);
export class RobotDevice implements SimDevice {
  readonly phase = 0; readonly state = { joints: {} as Record<string, number> };
  mc: MotionController; solver: RobotSolver; initial: number[]; speed = 50; acc = 100; tool: Vec3 = [0, 0, 0]; protected seq = 0; protected acts: { id: string; act: ActionState }[] = [];
  /** While a controller is paused only ITS robot freezes; the rest of the workcell keeps running. */
  hold = false;
  constructor(readonly id: string, readonly name: string, readonly def: DeviceDefinition, initial: number[] = [0, 0, 0, 0], tool?: Vec3, protected readonly solverFactory?: (tool: Vec3) => RobotSolver) {
    this.initial = [...initial]; if (tool) this.tool = [...tool]; this.initialTool = [...this.tool]; this.solver = this.makeSolver(); this.mc = new MotionController(this.solver, initial);
  }
  protected initialTool: Vec3 = [0, 0, 0]; scaleSpeed = 1;
  protected makeSolver(): RobotSolver { return this.solverFactory ? this.solverFactory(this.tool) : createMg400Solver({ x: this.tool[0], y: this.tool[1], z: this.tool[2] }); }
  resolvedJoints() { return {}; }
  tcpWorld(cx: SimContext): { pos: Vec3; yaw: number } {
    const M = cx.worldMatrix(this.id), p = this.mc.tcp;
    return { pos: mat4.transformPoint(M, [p[0]!, p[1]!, p[2]!]), yaw: Math.atan2(M[1]!, M[0]!) + (p[3]! * Math.PI) / 180 };
  }
  protected enqueue(type: 'MOVE_J' | 'MOVE_L', target: number[]): StartResult {
    const cmd = { id: `rm_${this.id}_${++this.seq}`, type, target, speedPercent: Math.min(100, Math.max(1, this.speed * this.scaleSpeed)), accPercent: this.acc } as const;
    const err = this.mc.validatePath(cmd); if (err) return fail(err);
    this.mc.enqueue(cmd); const act: ActionState = { status: 'running' }; this.acts.push({ id: cmd.id, act }); return ok(act);
  }
  start(action: string, args: Record<string, Value>): StartResult {
    const cur = this.mc.joints;
    switch (action) {
      case 'moveJ': case 'moveL': {
        const t = args.target; if (!t || typeof t !== 'object' || Array.isArray(t) || (t.t !== 'cart' && t.t !== 'joint')) return fail('Đích phải là tọa độ (điểm dạy, Cartesian hoặc Joint)');
        if (action === 'moveJ') {
          const j = t.t === 'joint' ? t.v : (t as { j?: number[] }).j ?? null;
          if (j) return this.enqueue('MOVE_J', j);
          const r = this.solver.ik(t.v, cur); return 'error' in r ? fail(`Không tới được đích: ${r.error}`) : this.enqueue('MOVE_J', r.joints);
        }
        return this.enqueue('MOVE_L', t.t === 'cart' ? t.v : this.solver.fk(t.v));
      }
      case 'home': return this.enqueue('MOVE_J', [0, 0, 0, 0]);
      case 'moveRelative': {
        const d = ['dx', 'dy', 'dz', 'dr'].map((k) => args[k]); if (d.some((x) => typeof x !== 'number')) return fail('Offset phải là số');
        const p = this.mc.tcp; return this.enqueue('MOVE_L', p.map((v, i) => v + (d[i] as number)));
      }
      case 'moveJointRelative': {
        const j = args.joint, dl = args.delta; if (typeof j !== 'number' || !Number.isInteger(j) || j < 1 || j > 4 || typeof dl !== 'number') return fail('Khớp phải là 1–4 và delta là số');
        const t = [...cur]; t[j - 1] = t[j - 1]! + dl; return this.enqueue('MOVE_J', t);
      }
      case 'setSpeed': { const v = args.percent; if (typeof v !== 'number' || v < 1 || v > 100) return fail('Tốc độ phải trong 1–100%'); this.speed = v; return ok(done()); }
      case 'setAcceleration': { const v = args.percent; if (typeof v !== 'number' || v < 1 || v > 100) return fail('Gia tốc phải trong 1–100%'); this.acc = v; return ok(done()); }
      case 'setTool': {
        const t = [args.x, args.y, args.z]; if (t.some((x) => typeof x !== 'number')) return fail('Tool offset phải là số');
        if (this.mc.busy) return fail('Không đổi Tool khi robot đang chuyển động');
        this.tool = t as Vec3; this.solver = this.makeSolver(); this.mc = new MotionController(this.solver, this.mc.joints); return ok(done());
      }
    }
    return fail(`Robot không có hành động "${action}"`);
  }
  step(dt: number): void {
    if (this.hold) return;
    this.mc.step(dt);
    this.acts = this.acts.filter(({ id, act }) => {
      const r = this.mc.status(id); if (!r) { act.status = 'failed'; act.error = 'Mất lệnh chuyển động'; return false; }
      if (r.status === 'done') act.status = 'completed'; else if (r.status === 'cancelled') act.status = 'cancelled'; else if (r.status === 'error') { act.status = 'failed'; act.error = r.error; }
      return act.status === 'running';
    });
  }
  cancel(): void { this.mc.cancel(); this.acts.forEach(({ act }) => { if (act.status === 'running') act.status = 'cancelled'; }); this.acts = []; }
  isIdle(): boolean { return !this.mc.busy; }
  getState(key: string): Value | undefined {
    const j = this.mc.joints, p = this.mc.tcp;
    switch (key) { case 'busy': return this.mc.busy; case 'j1': return j[0]; case 'j2': return j[1]; case 'j3': return j[2]; case 'j4': return j[3]; case 'x': return p[0]; case 'y': return p[1]; case 'z': return p[2]; case 'r': return p[3]; }
    return undefined;
  }
  reset(): void { this.cancel(); this.tool = [...this.initialTool]; this.solver = this.makeSolver(); this.mc = new MotionController(this.solver, this.initial); this.speed = 50; this.acc = 100; }
  colliders(): Collider[] { return mg400ColliderSpecs(this.id); }
  colliderPoses(cx: SimContext): Map<string, Mat4> { const j = this.mc.joints; return mg400ColliderPoses(this.id, { j1: j[0]!, j2: j[1]!, j3: j[2]!, j4: j[3]! }, cx.worldMatrix(this.id)); }
  setInitial(j: number[]): void { this.initial = [...j]; this.mc.setJoints(j); }
}


/** Product source: action Spawn creates a new graspable product at the source's position (for feeding workcells). */
export class SourceDevice implements SimDevice {
  readonly phase = 0; readonly state = { joints: {} as Record<string, number> };
  spawned = 0;
  constructor(readonly id: string, readonly name: string, readonly def: DeviceDefinition) {}
  resolvedJoints() { return {}; }
  start(action: string, _args: Record<string, Value>, cx: SimContext): StartResult {
    if (action !== 'spawn') return fail(`Nguồn sản phẩm không có hành động "${action}"`);
    const size: Vec3 = [P(this.def, 'sizeX', 40), P(this.def, 'sizeY', 40), P(this.def, 'sizeZ', 30)];
    const M = cx.worldMatrix(this.id), pos = mat4.transformPoint(M, [0, 0, 0]);
    for (const o of cx.objects.objects.values()) if (Math.abs(o.pos[0] - pos[0]) < (o.size[0] + size[0]) / 2 && Math.abs(o.pos[1] - pos[1]) < (o.size[1] + size[1]) / 2 && Math.abs(o.pos[2] - pos[2]) < (o.size[2] + size[2]) / 2) return fail('Vị trí sinh sản phẩm đang bị chiếm');
    this.spawned++; cx.emit('product-generated', { object: `${this.id}#p${this.spawned}`, device: this.id }); cx.objects.add({ id: `${this.id}#p${this.spawned}`, name: `Sản phẩm ${this.spawned}`, pos, yaw: Math.atan2(M[1]!, M[0]!), size, graspable: true });
    return ok(done());
  }
  step(): void { /* passive */ }
  cancel(): void { /* instant */ }
  isIdle(): boolean { return true; }
  getState(key: string): Value | undefined { return key === 'spawned' ? this.spawned : undefined; }
  reset(): void { this.spawned = 0; }
}
