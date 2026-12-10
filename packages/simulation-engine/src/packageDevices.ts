import { mat4, quat, type Mat4, type Vec3 } from '@iss/core';
import { DeviceDefinitionSchema, type DeviceDefinition } from '@iss/device-engine';
import type { PackageSnapshot, PoseData } from '@iss/device-package';
import { KinematicTree, PackageSolver } from '@iss/kinematics-engine';
import type { Value } from '@iss/program-runtime';
import { G, type Collider } from './collision';
import { RobotDevice, type SimContext, type SimDevice, type StartResult } from './devices';

const poseMat = (p: PoseData): Mat4 => mat4.compose(p.positionMm, p.rotationXYZW);
const ok = (): StartResult => ({ ok: true, act: { status: 'completed' } });
const fail = (error: string): StartResult => ({ ok: false, error });

/** Adapter ids are derived from the package, never from a product name. */
export const robotAdapterId = (pkg: Pick<PackageSnapshot, 'device'>): string => `package-robot.${pkg.device.kinematics!.solverId}.${pkg.device.kinematics!.jointOrder.length}`;
export const SENSOR_ADAPTER = 'package-sensor';

/** The Device Definition a package instance presents to the rest of the studio (Dynamic Block Registry, library, I/O). */
export function packageDefinition(pkg: PackageSnapshot): DeviceDefinition {
  const m = pkg.manifest, name = [m.manufacturer, m.model].filter(Boolean).join(' ') || m.packageId;
  const base = { id: pkg.key, name, version: m.packageVersion, parts: [{ id: 'root', name: 'root', parentId: null, model: { kind: 'none' as const } }], parameters: { packageKey: pkg.key }, fixedDimensions: true };
  if (m.kind === 'robot') {
    const k = pkg.device.kinematics!, n = k.jointOrder.length, yaw = k.taskSpace === 'position-yaw';
    return DeviceDefinitionSchema.parse({
      ...base, type: 'robot',
      actions: [
        { id: 'moveJ', name: 'MoveJ', kind: 'adapter', group: 'motion', params: [{ name: 'target', label: 'đích', type: 'position' }] },
        { id: 'moveL', name: 'MoveL', kind: 'adapter', group: 'motion', params: [{ name: 'target', label: 'đích', type: 'position' }] },
        { id: 'home', name: 'Home', kind: 'adapter', group: 'motion' },
        { id: 'moveRelative', name: 'MoveRelative', kind: 'adapter', group: 'motion', params: [{ name: 'dx', type: 'number', default: 0, unit: 'mm' }, { name: 'dy', type: 'number', default: 0, unit: 'mm' }, { name: 'dz', type: 'number', default: 0, unit: 'mm' }, { name: 'dyaw', label: 'dYaw', type: 'number', default: 0, unit: '°' }] },
        { id: 'moveJointRelative', name: 'MoveJointRelative', kind: 'adapter', group: 'motion', params: [{ name: 'joint', type: 'number', default: 1, min: 1, max: n }, { name: 'delta', type: 'number', default: 0, unit: '°' }] },
        { id: 'setSpeed', name: 'SetSpeed', kind: 'adapter', group: 'motion', params: [{ name: 'percent', type: 'number', default: 50, min: 1, max: 100, unit: '%' }] },
        { id: 'setAcceleration', name: 'SetAcceleration', kind: 'adapter', group: 'motion', params: [{ name: 'percent', type: 'number', default: 100, min: 1, max: 100, unit: '%' }] },
        { id: 'setTool', name: 'SetTool', kind: 'adapter', group: 'motion', params: [{ name: 'x', type: 'number', default: 0, unit: 'mm' }, { name: 'y', type: 'number', default: 0, unit: 'mm' }, { name: 'z', type: 'number', default: 0, unit: 'mm' }] },
      ],
      states: [{ id: 'busy', name: 'Đang chuyển động', type: 'boolean' }, ...k.jointOrder.map((id, i) => ({ id: `j${i + 1}`, name: `${id} (khớp ${i + 1})`, type: 'number' as const })),
        { id: 'x', name: 'TCP X (mm)', type: 'number' }, { id: 'y', name: 'TCP Y (mm)', type: 'number' }, { id: 'z', name: 'TCP Z (mm)', type: 'number' },
        ...(yaw ? [{ id: 'r', name: 'TCP Yaw (°)', type: 'number' as const }] : [{ id: 'rx', name: 'TCP Rx (°)', type: 'number' as const }, { id: 'ry', name: 'TCP Ry (°)', type: 'number' as const }, { id: 'rz', name: 'TCP Rz (°)', type: 'number' as const }])],
      behavior: { adapter: robotAdapterId(pkg), config: {} },
    });
  }
  return DeviceDefinitionSchema.parse({
    ...base, type: 'sensor', actions: [],
    states: [{ id: 'detected', name: 'Phát hiện vật', type: 'boolean' }, { id: 'output', name: 'Mức ngõ ra (sau polarity)', type: 'boolean' }],
    outputSignals: [{ id: 'out', name: 'Ngõ ra', type: 'bool', default: false }],
    behavior: { adapter: SENSOR_ADAPTER, config: {} },
  });
}

export interface PackageRobotOptions { joints?: number[]; tool?: Vec3 }
/**
 * A robot whose kinematics come from its package. It is a RobotDevice (same motion controller, queue and action protocol) with the
 * solver replaced by the universal PackageSolver — so MoveJ / MoveL, speed, Stop and collision all work unchanged.
 */
export class PackageRobotDevice extends RobotDevice {
  readonly pkg: PackageSnapshot; readonly jointCount: number;
  constructor(id: string, name: string, def: DeviceDefinition, pkg: PackageSnapshot, o: PackageRobotOptions = {}) {
    const home = pkg.device.kinematics!.jointOrder.map((j) => pkg.device.joints.find((x) => x.id === j)!.home);
    super(id, name, def, o.joints && o.joints.length === home.length ? o.joints : home, o.tool, (t) => new PackageSolver(pkg.device, { tcp: { position: t } }));
    this.pkg = pkg; this.jointCount = home.length;
  }
  get packageSolver(): PackageSolver { return this.solver as unknown as PackageSolver; }
  get homeJoints(): number[] { return this.pkg.device.kinematics!.jointOrder.map((j) => this.pkg.device.joints.find((x) => x.id === j)!.home); }
  /** Base-local transform of every part (also mesh-less ones): what the renderer draws. */
  partTransforms(): Map<string, Mat4> { return this.packageSolver.tree.allParts(this.mc.joints); }
  /** Pose of a frame of this robot in the WORLD (flange, base-mount, …). */
  frameWorld(cx: SimContext, frameId: string): Mat4 { return mat4.multiply(cx.worldMatrix(this.id), this.packageSolver.tree.frameWorld(this.mc.joints, frameId)); }
  override tcpWorld(cx: SimContext): { pos: Vec3; yaw: number } {
    const m = mat4.multiply(cx.worldMatrix(this.id), this.packageSolver.tcpWorld(this.mc.joints)); return { pos: mat4.position(m), yaw: Math.atan2(m[1]!, m[0]!) };
  }
  private size(): number { return this.packageSolver.poseSize; }
  override start(action: string, args: Record<string, Value>): StartResult {
    const n = this.jointCount;
    switch (action) {
      case 'home': return this.enqueue('MOVE_J', this.homeJoints);
      case 'moveJ': case 'moveL': {
        const t = args.target;
        if (t && typeof t === 'object' && !Array.isArray(t)) {
          if (t.t === 'joint' && t.v.length !== n) return fail(`Điểm có ${t.v.length} giá trị khớp nhưng robot có ${n} khớp`);
          if (t.t === 'cart' && t.v.length !== this.size() && !(action === 'moveJ' && (t as { j?: number[] }).j?.length === n)) return fail(`Điểm Cartesian có ${t.v.length} giá trị nhưng robot cần ${this.size()} (${this.size() === 6 ? 'X Y Z Rx Ry Rz' : 'X Y Z Yaw'})`);
        }
        return super.start(action, args);
      }
      case 'moveRelative': {
        const d = ['dx', 'dy', 'dz', 'dyaw'].map((k) => args[k]); if (d.some((x) => typeof x !== 'number')) return fail('Offset phải là số');
        const p = this.mc.tcp, t = [...p]; for (let i = 0; i < 3; i++) t[i] = p[i]! + (d[i] as number); t[this.size() - 1] = p[this.size() - 1]! + (d[3] as number) * (this.size() === 6 ? 0 : 1);
        if (this.size() === 6 && (d[3] as number) !== 0) { const q = quat.multiply(quat.fromAxisAngleRad([0, 0, 1], ((d[3] as number) * Math.PI) / 180), quat.fromEulerDeg([p[3]!, p[4]!, p[5]!])); const e = quat.toEulerDeg(q); t[3] = e[0]; t[4] = e[1]; t[5] = e[2]; }
        return this.enqueue('MOVE_L', t);
      }
      case 'moveJointRelative': {
        const j = args.joint, dl = args.delta; if (typeof j !== 'number' || !Number.isInteger(j) || j < 1 || j > n || typeof dl !== 'number') return fail(`Khớp phải là 1–${n} và delta là số`);
        const t = [...this.mc.joints]; t[j - 1] = t[j - 1]! + dl; return this.enqueue('MOVE_J', t);
      }
    }
    return super.start(action, args);
  }
  override getState(key: string): Value | undefined {
    const j = this.mc.joints, p = this.mc.tcp, m = /^j(\d+)$/.exec(key);
    if (m) return j[Number(m[1]) - 1];
    switch (key) { case 'busy': return this.mc.busy; case 'x': return p[0]; case 'y': return p[1]; case 'z': return p[2]; case 'r': return p[3]; case 'rx': return p[3]; case 'ry': return p[4]; case 'rz': return p[5]; }
    return undefined;
  }
  override reset(): void { super.reset(); this.mc.setJoints(this.initial); }
  /** One box per mesh-bearing part (bounds of its GLB, placed by the part transform): conservative, like every collider here. */
  override colliders(): Collider[] {
    const out: Collider[] = [];
    for (const p of this.pkg.device.parts) {
      const b = p.mesh && this.pkg.bounds[p.mesh.path]; if (!b) continue;
      out.push({ id: `${this.id}#${p.id}`, owner: this.id, link: p.id, name: p.id, shape: { kind: 'box', size: [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]] }, group: G.ROBOT, mask: G.STATIC | G.DEVICE | G.PRODUCT | G.ROBOT | G.TOOL });
    }
    return out;
  }
  override colliderPoses(cx: SimContext): Map<string, Mat4> {
    const M = cx.worldMatrix(this.id), parts = this.partTransforms(), out = new Map<string, Mat4>();
    for (const p of this.pkg.device.parts) {
      const b = p.mesh && this.pkg.bounds[p.mesh.path]; if (!b) continue;
      const c: Vec3 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
      out.set(`${this.id}#${p.id}`, mat4.multiply(mat4.multiply(mat4.multiply(M, parts.get(p.id)!), poseMat(p.mesh!.localPose)), mat4.fromTranslation(c)));
    }
    return out;
  }
}

export interface DetectorOptions { rangeMm?: number; activeOn?: boolean }
/**
 * behavior "object-detector-v1": a workpiece is detected when ITS CENTRE, expressed in the detection frame, lies in
 * X ∈ [0, range], |Y| ≤ width/2, |Z| ≤ height/2. A simplified box test — not optics (no reflectance, dead zone or beam).
 * DI = activeOn when detected, otherwise the opposite. Without a connection the output reaches nothing.
 */
export class ObjectDetectorDevice implements SimDevice {
  readonly phase = 2; readonly state = { joints: {} as Record<string, number> };
  detected = false; output = false; objectId = ''; range: number; activeOn: boolean;
  /** Test Sensor: a local override that is NOT written anywhere persistent (null = follow the real scene). */
  testForce: boolean | null = null;
  private readonly zone: Vec3; private readonly frame: Mat4;
  constructor(readonly id: string, readonly name: string, readonly def: DeviceDefinition, readonly pkg: PackageSnapshot, o: DetectorOptions = {}) {
    const b = pkg.device.behavior!; this.zone = b.zoneSizeMm as Vec3; this.frame = poseMat(pkg.device.frames.find((f) => f.id === b.frameId)!.pose);
    this.range = Math.max(0, Math.min(this.zone[0], o.rangeMm ?? this.zone[0])); this.activeOn = o.activeOn ?? (b.activeOn as boolean);
  }
  resolvedJoints() { return {}; }
  private tree?: KinematicTree;
  /** One box per mesh-bearing part (bounds of its GLB): the housing of the sensor is a physical obstacle like any other device. Same rule as the robots. */
  colliders(): Collider[] {
    const out: Collider[] = [];
    for (const p of this.pkg.device.parts) { const b = p.mesh && this.pkg.bounds[p.mesh.path]; if (!b) continue; out.push({ id: `${this.id}#${p.id}`, owner: this.id, link: p.id, name: p.id, shape: { kind: 'box', size: [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]] }, group: G.DEVICE, mask: G.STATIC | G.DEVICE | G.PRODUCT | G.ROBOT | G.TOOL }); }
    return out;
  }
  /** Pose = object world matrix (follows the parent frame live when attached) · part transform · mesh local pose · box centre — the chain the renderer and the detection frame use. */
  colliderPoses(cx: SimContext): Map<string, Mat4> {
    this.tree ??= new KinematicTree(this.pkg.device); const M = cx.worldMatrix(this.id), parts = this.tree.allParts([]), out = new Map<string, Mat4>();
    for (const p of this.pkg.device.parts) { const b = p.mesh && this.pkg.bounds[p.mesh.path]; if (!b) continue; const c: Vec3 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2]; out.set(`${this.id}#${p.id}`, mat4.multiply(mat4.multiply(mat4.multiply(M, parts.get(p.id)!), poseMat(p.mesh!.localPose)), mat4.fromTranslation(c))); }
    return out;
  }
  /** Detection frame in the world. */
  detectionWorld(cx: SimContext): Mat4 { return mat4.multiply(cx.worldMatrix(this.id), this.frame); }
  /** The reference test: a centre in the detection frame → detected? */
  static inZone(c: Vec3, rangeMm: number, zone: Vec3): boolean { return c[0] >= 0 && c[0] <= rangeMm && Math.abs(c[1]) <= zone[1] / 2 && Math.abs(c[2]) <= zone[2] / 2; }
  zoneSize(): Vec3 { return [this.range, this.zone[1], this.zone[2]]; }
  step(_dt: number, cx: SimContext): void {
    const inv = mat4.invertRigid(this.detectionWorld(cx)); let hit = ''; let best = Infinity;
    for (const o of cx.objects.objects.values()) { const c = mat4.transformPoint(inv, o.pos); if (ObjectDetectorDevice.inZone(c, this.range, this.zone) && c[0] < best) { best = c[0]; hit = o.id; } }
    this.detected = this.testForce ?? hit !== ''; this.objectId = this.testForce === null ? hit : this.testForce ? '(test)' : '';
    this.output = this.detected ? this.activeOn : !this.activeOn; cx.bus.setReal(cx.signalId(this.id, 'out'), this.output);
  }
  start(action: string): StartResult { return fail(`Cảm biến không có hành động "${action}" (chỉ đọc trạng thái)`); }
  cancel(): void { /* none */ } isIdle(): boolean { return true; }
  getState(key: string): Value | undefined { return key === 'detected' ? this.detected : key === 'output' ? this.output : key === 'object' ? this.objectId : undefined; }
  reset(): void { this.detected = false; this.output = false; this.objectId = ''; this.testForce = null; }
}
export { ok as okResult };
