import { mat4, quat, type Mat4, type Quat, type Vec3 } from '@iss/core';
import type { DeviceData, JointData, PoseData } from '@iss/device-package';

/**
 * Universal kinematics driven by the data of an ISS package (contract 1.0.0 / 1.1.0).
 *   T_world_child = T_world_parent · T_origin · M(axis, u)        u = direction · q + offset
 *   mimic: q_dependent = multiplier · q_source + mimic.offset      (resolved before any pose is evaluated; chains allowed)
 * Units: mm and DEGREES at the boundary, radians only inside. Nothing here knows a product name.
 */
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const poseMat = (p: PoseData): Mat4 => mat4.compose(p.positionMm, p.rotationXYZW);

const jointMotion = (j: JointData, q: number): Mat4 => {
  const u = j.direction * q + j.offset;
  if (j.type === 'revolute' || j.type === 'continuous') return mat4.fromQuat(quat.fromAxisAngleRad(j.axis, u * D2R));
  if (j.type === 'prismatic') return mat4.fromTranslation([j.axis[0] * u, j.axis[1] * u, j.axis[2] * u]);
  return mat4.identity();
};

export class KinematicTree {
  readonly joints = new Map<string, JointData>(); readonly active: string[];
  private readonly byChild = new Map<string, JointData>(); private readonly origin = new Map<string, Mat4>();
  constructor(readonly device: DeviceData) {
    for (const j of device.joints) { this.joints.set(j.id, j); this.byChild.set(j.child, j); this.origin.set(j.id, poseMat(j.origin)); }
    this.active = device.kinematics?.jointOrder ?? device.joints.filter((j) => j.type !== 'fixed' && !j.mimic).map((j) => j.id);
  }
  /** q of every joint, dependent ones resolved through their (possibly chained) mimic sources. */
  resolve(q: number[]): Map<string, number> {
    const given = new Map(this.active.map((id, i) => [id, q[i] ?? 0])); const out = new Map<string, number>();
    const get = (id: string): number => {
      const hit = out.get(id); if (hit !== undefined) return hit;
      const j = this.joints.get(id)!; const v = j.type === 'fixed' ? 0 : j.mimic ? j.mimic.multiplier * get(j.mimic.jointId) + j.mimic.offset : given.get(id) ?? 0;
      out.set(id, v); return v;
    };
    for (const id of this.joints.keys()) get(id); return out;
  }
  /** First violated limit of ANY joint (active or dependent), or null. */
  limitProblem(q: number[], eps = 1e-8): string | null {
    const v = this.resolve(q);
    for (const [id, val] of v) { const j = this.joints.get(id)!; if (j.limits && (val < j.limits.min - eps || val > j.limits.max + eps)) return `${this.active.includes(id) ? 'Khớp' : 'Khớp phụ thuộc'} ${id} = ${val.toFixed(3)} ngoài giới hạn [${j.limits.min.toFixed(2)}, ${j.limits.max.toFixed(2)}]`; }
    return null;
  }
  private world(partId: string, vals: Map<string, number>, cache: Map<string, Mat4>): Mat4 {
    const hit = cache.get(partId); if (hit) return hit;
    const j = this.byChild.get(partId); let m: Mat4;
    if (!j) m = mat4.identity();
    else m = mat4.multiply(mat4.multiply(this.world(j.parent, vals, cache), this.origin.get(j.id)!), jointMotion(j, vals.get(j.id) ?? 0));
    cache.set(partId, m); return m;
  }
  /** Transform of one part in the robot base frame. */
  partWorld(q: number[], partId: string): Mat4 { return this.world(partId, this.resolve(q), new Map()); }
  /** Every part (also the ones without a mesh): what the renderer needs. */
  allParts(q: number[]): Map<string, Mat4> { const v = this.resolve(q), c = new Map<string, Mat4>(); for (const p of this.device.parts) this.world(p.id, v, c); return c; }
  frameWorld(q: number[], frameId: string): Mat4 {
    const f = this.device.frames.find((x) => x.id === frameId); if (!f) throw new Error(`Không có frame ${frameId}`);
    return mat4.multiply(this.partWorld(q, f.partId), poseMat(f.pose));
  }
}

// ---------- pose helpers ----------
export type TaskSpace = 'pose6' | 'position-yaw';
const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
const quatConj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
const quatNorm = (q: Quat): Quat => { const n = Math.hypot(...q) || 1; return [q[0] / n, q[1] / n, q[2] / n, q[3] / n]; };
const quatDot = (a: Quat, b: Quat) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
function slerp(a: Quat, b: Quat, t: number): Quat {
  let d = quatDot(a, b); const bb: Quat = d < 0 ? [-b[0], -b[1], -b[2], -b[3]] : b; d = Math.abs(d);
  if (d > 0.9995) return quatNorm([a[0] + (bb[0] - a[0]) * t, a[1] + (bb[1] - a[1]) * t, a[2] + (bb[2] - a[2]) * t, a[3] + (bb[3] - a[3]) * t]);
  const th = Math.acos(Math.min(1, d)), s = Math.sin(th), w1 = Math.sin((1 - t) * th) / s, w2 = Math.sin(t * th) / s;
  return [a[0] * w1 + bb[0] * w2, a[1] * w1 + bb[1] * w2, a[2] * w1 + bb[2] * w2, a[3] * w1 + bb[3] * w2];
}
/** Rotation vector (axis · angle, radians) of the rotation taking `from` to `to`, expressed in `from`'s frame. */
function rotLog(from: Quat, to: Quat): Vec3 {
  let q = quat.multiply(quatConj(from), to); if (q[3] < 0) q = [-q[0], -q[1], -q[2], -q[3]];
  const s = Math.hypot(q[0], q[1], q[2]); if (s < 1e-12) return [2 * q[0], 2 * q[1], 2 * q[2]];
  const ang = 2 * Math.atan2(s, q[3]); return [(q[0] / s) * ang, (q[1] / s) * ang, (q[2] / s) * ang];
}
export const geodesicDeg = (a: Quat, b: Quat): number => Math.hypot(...rotLog(a, b)) * R2D;
export interface FramePose { position: Vec3; rotation: Quat }
export const matToFramePose = (m: Mat4): FramePose => ({ position: mat4.position(m), rotation: quatNorm(mat4.toQuat(m)) });
export const framePoseToMat = (p: FramePose): Mat4 => mat4.compose(p.position, p.rotation);

// ---------- numerical helpers ----------
function solveLinear(a: number[][], b: number[]): number[] | null {
  const n = b.length, m = a.map((r, i) => [...r, b[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[p]![c]!)) p = r;
    if (Math.abs(m[p]![c]!) < 1e-14) return null; [m[c], m[p]] = [m[p]!, m[c]!];
    for (let r = c + 1; r < n; r++) { const f = m[r]![c]! / m[c]![c]!; for (let k = c; k <= n; k++) m[r]![k]! -= f * m[c]![k]!; }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = m[r]![n]!; for (let k = r + 1; k < n; k++) s -= m[r]![k]! * x[k]!; x[r] = s / m[r]![r]!; }
  return x;
}
/** Smallest singular value of a (rows × n) Jacobian, by inverse iteration on JᵀJ. */
function sigmaMin(J: number[][]): number {
  const n = J[0]!.length; const A = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => J.reduce((s, r) => s + r[i]! * r[j]!, 0)));
  let v = Array.from({ length: n }, (_, i) => 1 + i * 0.1);
  for (let it = 0; it < 12; it++) { const x = solveLinear(A.map((r, i) => r.map((c, j) => c + (i === j ? 1e-18 : 0))), v); if (!x) return 0; const nx = Math.hypot(...x); v = x.map((c) => c / nx); }
  const Av = A.map((r) => r.reduce((s, c, j) => s + c * v[j]!, 0)); return Math.sqrt(Math.max(0, v.reduce((s, c, i) => s + c * Av[i]!, 0)));
}

export interface PackageSolverOptions {
  /** TCP relative to the flange frame: translation mm + rotation Euler (roll,pitch,yaw) degrees. */
  tcp?: { position?: Vec3; rotationDeg?: Vec3 };
  /** acceptance of an IK solution; the contract's reference tolerance is 0.1 mm / 0.05° */
  tolerance?: { positionMm: number; orientationDeg: number };
  seeds?: number[][];
}
export type IkOutcome = { joints: number[]; positionErrorMm: number; orientationErrorDeg: number; nearSingular: boolean } | { error: string };

/**
 * Pose layout:  pose6 → [x,y,z, roll,pitch,yaw] (mm, deg; R = Rz·Ry·Rx)   position-yaw → [x,y,z, yaw]   — all of the TCP in the base frame.
 * Implements the motion engine's RobotSolver contract (fk / ik / checkLimits + optional interpolate / poseDistance).
 */
export class PackageSolver {
  readonly jointCount: number; readonly tree: KinematicTree; readonly taskSpace: TaskSpace; readonly poseSize: number;
  readonly lo: number[]; readonly hi: number[]; readonly home: number[];
  private readonly flangeFrameId: string; private readonly tcpMat: Mat4; private readonly yawRef: Quat; private readonly tol: { positionMm: number; orientationDeg: number }; private readonly extraSeeds: number[][];
  constructor(readonly device: DeviceData, opts: PackageSolverOptions = {}) {
    const k = device.kinematics; if (!k) throw new Error('Gói không có dữ liệu kinematics');
    this.tree = new KinematicTree(device); this.taskSpace = k.taskSpace; this.poseSize = k.taskSpace === 'pose6' ? 6 : 4; this.jointCount = this.tree.active.length; this.flangeFrameId = k.flangeFrameId;
    this.yawRef = k.yawReferenceXYZW ? quatNorm(k.yawReferenceXYZW) : quat.identity();
    this.lo = this.tree.active.map((id) => this.tree.joints.get(id)!.limits!.min); this.hi = this.tree.active.map((id) => this.tree.joints.get(id)!.limits!.max); this.home = this.tree.active.map((id) => this.tree.joints.get(id)!.home);
    const t = opts.tcp; const tq = t?.rotationDeg ? quat.fromEulerDeg(t.rotationDeg) : quat.identity();
    if (this.taskSpace === 'position-yaw' && Math.abs(quatDot(tq, quat.identity())) < 1 - 1e-9) throw new Error('Robot position-yaw không hỗ trợ xoay TCP so với mặt bích (chỉ dịch tâm TCP)');
    this.tcpMat = mat4.compose(t?.position ?? [0, 0, 0], tq); this.tol = opts.tolerance ?? { positionMm: 0.005, orientationDeg: 0.005 }; this.extraSeeds = opts.seeds ?? [];
  }
  get jointIds(): string[] { return this.tree.active; }
  /** Home joint values declared by the package (not a calibrated zero of any real robot). */
  get homeJoints(): number[] { return [...this.home]; }
  /** TCP pose in the base frame as a 4x4 matrix. */
  tcpWorld(q: number[]): Mat4 { return mat4.multiply(this.tree.frameWorld(q, this.flangeFrameId), this.tcpMat); }
  flangeWorld(q: number[]): Mat4 { return this.tree.frameWorld(q, this.flangeFrameId); }
  private yawOf(rot: Quat): number { const m = mat4.fromQuat(quat.multiply(rot, quatConj(this.yawRef))); return Math.atan2(m[1]!, m[0]!) * R2D; }
  matToPose(m: Mat4): number[] {
    const p = mat4.position(m), q = quatNorm(mat4.toQuat(m));
    return this.taskSpace === 'pose6' ? [p[0], p[1], p[2], ...quat.toEulerDeg(q)] : [p[0], p[1], p[2], this.yawOf(q)];
  }
  /** Target orientation of a pose; for position-yaw the manifold orientation Rz(yaw)·R(yawReference). */
  poseToRotation(pose: number[]): Quat { return this.taskSpace === 'pose6' ? quat.fromEulerDeg([pose[3]!, pose[4]!, pose[5]!]) : quat.multiply(quat.fromAxisAngleRad([0, 0, 1], pose[3]! * D2R), this.yawRef); }
  poseToMat(pose: number[]): Mat4 { return mat4.compose([pose[0]!, pose[1]!, pose[2]!], this.poseToRotation(pose)); }
  /** Orientation → pose coordinates (the yaw of a full quaternion for position-yaw robots). */
  poseFromFrame(position: Vec3, rotation: Quat): number[] { return this.matToPose(mat4.compose(position, rotation)); }

  fk(joints: number[]): number[] { return this.matToPose(this.tcpWorld(joints)); }
  checkLimits(joints: number[]): string | null { return this.tree.limitProblem(joints); }

  // ----- RobotSolver extensions used by the motion engine -----
  interpolate(a: number[], b: number[], u: number): number[] {
    const p = [0, 1, 2].map((i) => a[i]! + (b[i]! - a[i]!) * u);
    if (this.taskSpace === 'position-yaw') return [...p, a[3]! + wrap180(b[3]! - a[3]!) * u];
    const q = slerp(this.poseToRotation(a), this.poseToRotation(b), u); return [...p, ...quat.toEulerDeg(q)];
  }
  poseDistance(a: number[], b: number[]): { linear: number; angular: number } {
    const linear = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!);
    return { linear, angular: this.taskSpace === 'position-yaw' ? Math.abs(wrap180(b[3]! - a[3]!)) : geodesicDeg(this.poseToRotation(a), this.poseToRotation(b)) };
  }

  /** residual of a candidate: position (mm/100) then orientation (rad) — only the yaw for position-yaw robots. */
  private residual(q: number[], target: { p: Vec3; rot: Quat; yaw?: number }): number[] {
    const m = this.tcpWorld(q), p = mat4.position(m);
    const e = [(p[0] - target.p[0]) / 100, (p[1] - target.p[1]) / 100, (p[2] - target.p[2]) / 100];
    if (this.taskSpace === 'position-yaw') return [...e, wrap180(this.yawOf(quatNorm(mat4.toQuat(m))) - target.yaw!) * D2R];
    const r = rotLog(target.rot, quatNorm(mat4.toQuat(m))); return [...e, r[0], r[1], r[2]];
  }
  private scale(i: number): number { return this.tree.joints.get(this.tree.active[i]!)!.type === 'prismatic' ? 1 / 100 : D2R; }
  private jacobian(q: number[], r0: number[], target: Parameters<PackageSolver['residual']>[1]): number[][] {
    const n = this.jointCount; const J = r0.map(() => new Array<number>(n).fill(0));
    for (let i = 0; i < n; i++) { const h = 1e-6 / this.scale(i); const qq = [...q]; qq[i]! += h; const r1 = this.residual(qq, target); for (let k = 0; k < r0.length; k++) J[k]![i] = (r1[k]! - r0[k]!) / (h * this.scale(i)); }
    return J;
  }
  /** Levenberg–Marquardt with box bounds (projection). x is scaled so that 1 rad ≈ 100 mm. */
  private lm(seed: number[], target: Parameters<PackageSolver['residual']>[1], lo: number[], hi: number[], iters = 80): { q: number[]; cost: number } {
    let q = seed.map((v, i) => Math.min(hi[i]!, Math.max(lo[i]!, v))); let r = this.residual(q, target); let cost = r.reduce((s, v) => s + v * v, 0); let lambda = 1e-3;
    for (let it = 0; it < iters && cost > 1e-24; it++) {
      const J = this.jacobian(q, r, target); const n = this.jointCount;
      const A = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => J.reduce((s, row) => s + row[i]! * row[j]!, 0) + (i === j ? lambda : 0)));
      const g = Array.from({ length: n }, (_, i) => -J.reduce((s, row, k) => s + row[i]! * r[k]!, 0));
      const d = solveLinear(A, g); if (!d) { lambda *= 10; continue; }
      const q2 = q.map((v, i) => Math.min(hi[i]!, Math.max(lo[i]!, v + d[i]! / this.scale(i)))); const r2 = this.residual(q2, target); const c2 = r2.reduce((s, v) => s + v * v, 0);
      if (c2 < cost) { const step = Math.max(...q2.map((v, i) => Math.abs(v - q[i]!) * this.scale(i))); q = q2; r = r2; const prev = cost; cost = c2; lambda = Math.max(1e-12, lambda / 3); if (step < 1e-13 || prev - c2 < 1e-30) break; }
      else { lambda *= 4; if (lambda > 1e12) break; }
    }
    return { q, cost };
  }
  private errors(q: number[], target: Parameters<PackageSolver['residual']>[1]) {
    const r = this.residual(q, target); const pos = Math.hypot(r[0]!, r[1]!, r[2]!) * 100, ori = Math.hypot(...r.slice(3)) * R2D; return { pos, ori };
  }
  /**
   * Inverse kinematics of the TCP. Starts from `ref` (the current joints) so that a Cartesian path stays on one branch; further
   * seeds are only tried when that fails. Never clamps silently: an answer that violates a limit or misses the pose is an error.
   */
  solve(target: { p: Vec3; rot: Quat; yaw?: number }, ref: number[], extraSeeds: number[][] = []): IkOutcome {
    const mid = this.lo.map((v, i) => (v + this.hi[i]!) / 2); let h = 0x9e3779b9;
    const rnd = () => { h = (Math.imul(h, 1664525) + 1013904223) >>> 0; return h / 0x100000000; };
    const seeds = [ref, ...extraSeeds, ...this.extraSeeds, this.home, mid, ...Array.from({ length: 6 }, () => this.lo.map((v, i) => v + rnd() * (this.hi[i]! - v)))];
    let best: { q: number[]; pos: number; ori: number } | null = null;
    for (const s of seeds) {
      const { q } = this.lm(s, target, this.lo, this.hi); const e = this.errors(q, target);
      if (!best || e.pos + e.ori < best.pos + best.ori) best = { q, ...e };
      if (e.pos <= this.tol.positionMm && e.ori <= this.tol.orientationDeg) {
        // other branches only matter when the first seed (the reference) did not converge; keep the nearest converged solution
        const dep = this.tree.limitProblem(q); if (dep) return { error: `Nghiệm IK vi phạm giới hạn: ${dep}` };
        const J = this.jacobian(q, this.residual(q, target), target); const sm = sigmaMin(J);
        return { joints: q, positionErrorMm: e.pos, orientationErrorDeg: e.ori, nearSingular: sm < 5e-3 };
      }
    }
    // not reachable inside the limits: say whether the pose exists at all
    const wide = this.lo.map((v) => v - 360), widen = this.hi.map((v) => v + 360); const free = this.lm(ref, target, this.lo.map((v, i) => (this.tree.joints.get(this.tree.active[i]!)!.type === 'prismatic' ? v - 1e4 : wide[i]!)), this.hi.map((v, i) => (this.tree.joints.get(this.tree.active[i]!)!.type === 'prismatic' ? v + 1e4 : widen[i]!)), 120);
    const fe = this.errors(free.q, target);
    if (fe.pos <= this.tol.positionMm && fe.ori <= this.tol.orientationDeg) {
      const bad = free.q.map((v, i) => (v < this.lo[i]! - 1e-6 || v > this.hi[i]! + 1e-6 ? `${this.tree.active[i]}=${v.toFixed(1)}` : '')).filter(Boolean).join(', ');
      return { error: `Nghiệm IK nằm ngoài giới hạn khớp (${bad || 'vượt giới hạn'})` };
    }
    return { error: `Điểm nằm ngoài vùng làm việc (sai số tốt nhất ${best!.pos.toFixed(2)} mm / ${best!.ori.toFixed(2)}°)` };
  }
  /** Limits of the active joints and which of them are periodic (revolute / continuous): the planner uses it to choose the equivalent angle q + 360k closest to the previous sample. */
  jointLimits(): { min: number[]; max: number[]; wraps: boolean[] } { return { min: [...this.lo], max: [...this.hi], wraps: this.tree.active.map((id) => { const t = this.tree.joints.get(id)!.type; return t === 'revolute' || t === 'continuous'; }) }; }
  ik(pose: number[], ref: number[]): { joints: number[]; nearSingular?: boolean } | { error: string } {
    if (pose.length < this.poseSize || pose.some((v) => !Number.isFinite(v))) return { error: 'Pose không hợp lệ (thiếu hoặc không hữu hạn)' };
    const rot = this.poseToRotation(pose); const r = this.solve({ p: [pose[0]!, pose[1]!, pose[2]!], rot, yaw: this.taskSpace === 'position-yaw' ? pose[3]! : undefined }, ref);
    return 'error' in r ? r : { joints: r.joints, nearSingular: r.nearSingular };
  }
  /** IK for a target given as a full frame pose (what the contract's validation.json carries). */
  ikFrame(position: Vec3, rotation: Quat, seed: number[]): IkOutcome {
    const rot = quatNorm(rotation); return this.solve({ p: position, rot, yaw: this.taskSpace === 'position-yaw' ? this.yawOf(rot) : undefined }, seed);
  }
  /** Reciprocal condition proxy: smallest singular value of the pose Jacobian (≈ 0 at a singularity). */
  singularity(q: number[]): number { const rot = quatNorm(mat4.toQuat(this.tcpWorld(q))); const t = { p: mat4.position(this.tcpWorld(q)), rot, yaw: this.yawOf(rot) }; return sigmaMin(this.jacobian(q, this.residual(q, t), t)); }
}

export const createPackageSolver = (device: DeviceData, opts?: PackageSolverOptions): PackageSolver => new PackageSolver(device, opts);
