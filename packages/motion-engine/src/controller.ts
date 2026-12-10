import { trapezoid, type Profile } from './profile';

/** Robot-agnostic solver; joints are degrees, pose is [x,y,z,r] (mm, deg). */
export interface RobotSolver {
  readonly jointCount: number;
  fk(joints: number[]): number[];
  /** Return joints nearest to `ref`, or an error string. Must never silently clamp. */
  ik(pose: number[], ref: number[]): { joints: number[]; nearSingular?: boolean } | { error: string };
  checkLimits(joints: number[]): string | null;
  /** Optional: pose at fraction u of the straight Cartesian path a→b (default: component-wise lerp). Needed for orientation (slerp, yaw wrap). */
  interpolate?(a: number[], b: number[], u: number): number[];
  /** Optional: Cartesian length (mm) and rotation (deg) between two poses (default: XYZ distance and |ΔR|). */
  poseDistance?(a: number[], b: number[]): { linear: number; angular: number };
  /** Optional: joint limits and which joints are periodic (a revolute joint has equivalent angles q + 360k inside its limits). Lets the planner pick the equivalent angle closest to the previous sample. */
  jointLimits?(): { min: number[]; max: number[]; wraps: boolean[] };
}
export interface MotionLimits { jointSpeedDegPerS: number; jointAccDegPerS2: number; linSpeedMmPerS: number; linAccMmPerS2: number }
/** NOT calibrated against a real DOBOT controller. Placeholder defaults, user-adjustable. */
export const DEFAULT_LIMITS: MotionLimits = { jointSpeedDegPerS: 120, jointAccDegPerS2: 400, linSpeedMmPerS: 500, linAccMmPerS2: 2000 };

export type MotionCmd =
  | { id: string; type: 'MOVE_J'; target: number[]; speedPercent: number; accPercent?: number }
  | { id: string; type: 'MOVE_L'; target: number[]; speedPercent: number; accPercent?: number };
export type MotionStatus = 'queued' | 'running' | 'done' | 'cancelled' | 'error';
export interface MotionRecord { id: string; status: MotionStatus; progress: number; error?: string }

/** Joint-space samples of a MoveL, every one solved and checked BEFORE the motion starts: the run only interpolates between them. */
export interface LinePlan { q: number[][]; spacingMm: number; maxJointStepDeg: number }
interface Active { cmd: MotionCmd; profile: Profile; t: number; startJ: number[]; startP: number[]; endP: number[]; deltaJ: number[]; dist: number; plan?: LinePlan }
/** Largest joint change allowed between two neighbouring samples of a straight line; a bigger one is a branch change or a singularity, never a smooth motion. */
const MAX_STEP_DEG = 5;

/** Deterministic fixed-step motion controller for one robot. Advance only via step(); wall clock is irrelevant. */
export class MotionController {
  joints: number[];
  private queue: MotionCmd[] = [];
  private active: Active | null = null;
  private records = new Map<string, MotionRecord>();
  /** Message of the last motion that stopped on an error (path invalid, IK failed mid-path); cleared when the next motion is queued. */
  lastError: string | null = null;
  constructor(private readonly solver: RobotSolver, initial: number[], private readonly limits: MotionLimits = DEFAULT_LIMITS) {
    this.joints = [...initial];
  }
  get tcp(): number[] { return this.solver.fk(this.joints); }
  get busy(): boolean { return this.active !== null || this.queue.length > 0; }
  status(id: string): MotionRecord | undefined { return this.records.get(id); }
  get currentId(): string | null { return this.active?.cmd.id ?? null; }
  setJoints(j: number[]): void { if (!this.busy) this.joints = [...j]; }

  enqueue(cmd: MotionCmd): void {
    this.lastError = null;
    this.records.set(cmd.id, { id: cmd.id, status: 'queued', progress: 0 });
    this.queue.push(cmd);
  }
  cancel(id?: string): void {
    if (id === undefined || this.active?.cmd.id === id) { if (this.active) this.finish('cancelled'); }
    this.queue = this.queue.filter((c) => {
      const hit = id === undefined || c.id === id;
      if (hit) this.records.set(c.id, { id: c.id, status: 'cancelled', progress: 0 });
      return !hit;
    });
  }
  private lerp(a: number[], b: number[], u: number): number[] { return this.solver.interpolate ? this.solver.interpolate(a, b, u) : a.map((v, k) => v + (b[k]! - v) * u); }
  private distance(a: number[], b: number[]): { linear: number; angular: number } { return this.solver.poseDistance ? this.solver.poseDistance(a, b) : { linear: Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!), angular: Math.abs(b[3]! - a[3]!) }; }
  private plans = new Map<string, { from: number[]; plan: LinePlan | { error: string } }>();
  /**
   * Plans a whole MoveL before anything moves: IK at every sample of the straight line (every ≤ 2 mm / 1°, refined ×2 ×4 when a joint changes more than 5° between samples),
   * continuity from the previous sample, the equivalent angle (q + 360k) closest to it inside the limits, and a refusal of
   *   - an unreachable sample or a joint limit (message gives the % of the path),
   *   - a singular start / sample (smallest singular value of the Jacobian below the solver's threshold),
   *   - a branch change (joint jump that does not shrink with finer sampling).
   * Nothing is clamped and the robot never starts a motion that this function refused.
   */
  planLine(from: number[], target: number[]): LinePlan | { error: string } {
    const p0 = this.solver.fk(from), d = this.distance(p0, target);
    let n = Math.min(1500, Math.max(20, Math.ceil(Math.max(d.linear / 2, d.angular / 1)))); let last: { error: string } = { error: 'MoveL: không lập được quỹ đạo' };
    for (let attempt = 0; attempt < 3; attempt++, n *= 2) {
      const r = this.solveLine(from, p0, target, n, d.linear);
      if ('plan' in r) return r.plan; if ('error' in r) return r;
      last = { error: r.refine };
    }
    return last;
  }
  private solveLine(from: number[], p0: number[], p1: number[], n: number, lengthMm: number): { plan: LinePlan } | { error: string } | { refine: string } {
    const first = this.solver.ik(p0, from); if ('error' in first) return { error: `MoveL: tư thế xuất phát không giải được IK (${first.error})` };
    if (first.nearSingular) return { error: `MoveL bắt đầu tại điểm kỳ dị (${this.fmt(from)}). Robot không chuyển động: dùng MoveJ rời khỏi tư thế này trước` };
    const q: number[][] = [[...from]]; let ref = [...from]; let maxStep = 0;
    for (let i = 1; i <= n; i++) {
      const u = i / n, pct = (u * 100).toFixed(0) + '%'; const r = this.solver.ik(this.lerp(p0, p1, u), ref);
      if ('error' in r) return { error: `MoveL không hợp lệ tại ${pct} quỹ đạo: ${r.error}. Robot không chuyển động` };
      if (r.nearSingular) return { error: `MoveL đi qua điểm kỳ dị tại ${pct} quỹ đạo (${this.fmt(r.joints)}). Robot không chuyển động: dùng MoveJ hoặc chọn đích / tư thế khác` };
      const j = this.unwrap(r.joints, ref); let worst = 0, wi = 0; j.forEach((v, k) => { const dj = Math.abs(v - ref[k]!); if (dj > worst) { worst = dj; wi = k; } });
      if (worst > MAX_STEP_DEG) {
        // the same angle one full turn away: the continuous solution would leave the joint limits, no finer sampling can change that
        const L = this.solver.jointLimits?.(), turns = Math.round(worst / 360);
        if (L?.wraps[wi] && turns >= 1 && Math.abs(worst - 360 * turns) < MAX_STEP_DEG) { const need = j[wi]! + 360 * turns * Math.sign(ref[wi]! - j[wi]!); return { error: `MoveL cần khớp ${wi + 1} = ${need.toFixed(2)}° tại ${pct} quỹ đạo nhưng giới hạn là [${L.min[wi]!.toFixed(2)}, ${L.max[wi]!.toFixed(2)}]° (góc tương đương ${j[wi]!.toFixed(1)}° cách ${ref[wi]!.toFixed(1)}° một vòng). Robot không chuyển động: quay khớp này về giữa dải bằng MoveJ trước` }; }
      }
      if (worst > MAX_STEP_DEG) return { refine: `MoveL đổi nhánh nghiệm IK tại ${pct} quỹ đạo: khớp ${wi + 1} nhảy ${worst.toFixed(1)}° trong một bước ${(lengthMm / n).toFixed(2)} mm (gần kỳ dị hoặc đổi cấu hình). Robot không chuyển động` };
      maxStep = Math.max(maxStep, worst); ref = j; q.push(j);
    }
    return { plan: { q, spacingMm: lengthMm / n, maxJointStepDeg: maxStep } };
  }
  private fmt(j: number[]): string { return j.map((v, i) => `J${i + 1}=${v.toFixed(1)}°`).join(' '); }
  /** The equivalent angle q + 360k closest to the previous sample that is still inside the joint limits. */
  private unwrap(q: number[], ref: number[]): number[] {
    const L = this.solver.jointLimits?.(); if (!L) return q;
    return q.map((v, i) => {
      if (!L.wraps[i]) return v; let best = v;
      for (const k of [-2, -1, 1, 2]) { const c = v + 360 * k; if (c >= L.min[i]! - 1e-9 && c <= L.max[i]! + 1e-9 && Math.abs(c - ref[i]!) < Math.abs(best - ref[i]!)) best = c; }
      return best;
    });
  }
  private planFor(cmd: MotionCmd, from: number[]): LinePlan | { error: string } {
    const hit = this.plans.get(cmd.id); if (hit && hit.from.every((v, i) => Math.abs(v - from[i]!) < 1e-9)) return hit.plan;
    if (this.plans.size > 64) this.plans.clear(); const plan = this.planLine(from, cmd.target); this.plans.set(cmd.id, { from: [...from], plan }); return plan;
  }
  /** Dry-run: the first reason a motion cannot be executed, or null. MoveL = the whole path planned (see planLine); MoveJ = the target inside the limits. */
  validatePath(cmd: MotionCmd, from: number[] = this.joints, _samples = 200): string | null {
    if (cmd.type === 'MOVE_J') return this.solver.checkLimits(cmd.target);
    const p = this.planFor(cmd, from); return 'error' in p ? p.error : null;
  }
  /** Sampled trajectory (joint space) for preview: the SAME plan the motion will run. */
  previewTrajectory(cmd: MotionCmd, samples = 60): number[][] | { error: string } {
    const out: number[][] = [];
    if (cmd.type === 'MOVE_J') { for (let i = 0; i <= samples; i++) out.push(this.joints.map((v, k) => v + (cmd.target[k]! - v) * (i / samples))); return out; }
    const p = this.planFor(cmd, this.joints); if ('error' in p) return { error: p.error };
    const n = p.q.length - 1;
    for (let i = 0; i <= samples; i++) { const x = (i / samples) * n, k = Math.min(n - 1, Math.floor(x)), f = x - k; out.push(p.q[k]!.map((v, j) => v + (p.q[k + 1]![j]! - v) * f)); }
    return out;
  }

  /** Advance simulated time by dt seconds. */
  step(dt: number): void {
    let remaining = dt;
    while (remaining > 1e-12) {
      if (!this.active && !this.startNext()) return;
      const a = this.active!;
      const use = Math.min(remaining, Math.max(a.profile.duration - a.t, 0));
      a.t += use; remaining -= use;
      this.apply(a);
      if (a.t >= a.profile.duration - 1e-12) { if (this.active) this.finish('done'); }
      else if (use === 0) break;
    }
  }
  private startNext(): boolean {
    while (this.queue.length) {
      const cmd = this.queue.shift()!;
      const err = this.validatePath(cmd, this.joints);
      if (err) { this.lastError = err; this.records.set(cmd.id, { id: cmd.id, status: 'error', progress: 0, error: err }); this.halted(cmd.id); return false; }
      const lim = this.limits, k = Math.max(cmd.speedPercent, 1) / 100, ka = Math.max(cmd.accPercent ?? 100, 1) / 100;
      const startJ = [...this.joints], startP = this.solver.fk(startJ);
      let profile: Profile, dist: number, deltaJ: number[] = [], endP: number[] = [];
      if (cmd.type === 'MOVE_J') {
        deltaJ = cmd.target.map((v, i) => v - startJ[i]!);
        dist = Math.max(...deltaJ.map(Math.abs));
        profile = trapezoid(dist, lim.jointSpeedDegPerS * k, lim.jointAccDegPerS2 * ka);
      } else {
        endP = cmd.target;
        const d = this.distance(startP, endP); dist = d.linear; const rot = d.angular;
        // Pure rotation at TCP: use the joint rates so that a zero-length path does not give a zero-length profile.
        const eff = dist > 1e-9 ? dist : rot;
        // a turn while translating must not exceed the angular rate either: slow the translation down to the rotation's pace
        const vLin = dist > 1e-9 ? Math.min(lim.linSpeedMmPerS * k, rot > 1e-9 ? (lim.jointSpeedDegPerS * k * dist) / rot : Infinity) : lim.jointSpeedDegPerS * k;
        profile = trapezoid(eff, vLin, dist > 1e-9 ? lim.linAccMmPerS2 * ka : lim.jointAccDegPerS2 * ka);
        dist = eff;
      }
      const plan = cmd.type === 'MOVE_L' ? (this.planFor(cmd, startJ) as LinePlan) : undefined; this.plans.delete(cmd.id);
      this.active = { cmd, profile, t: 0, startJ, startP, endP, deltaJ, dist, plan };
      this.records.set(cmd.id, { id: cmd.id, status: 'running', progress: 0 });
      if (profile.duration === 0) { this.apply(this.active); this.finish('done'); continue; }
      return true;
    }
    return false;
  }
  /** On error the rest of the queue is flushed so a failed program step cannot be silently skipped. */
  private halted(_id: string): void {
    for (const c of this.queue) this.records.set(c.id, { id: c.id, status: 'cancelled', progress: 0 });
    this.queue = [];
  }
  private apply(a: Active): void {
    const u = a.profile.duration === 0 ? 1 : a.profile.at(a.t) / a.profile.distance;
    const rec = this.records.get(a.cmd.id)!; rec.progress = Math.min(1, u);
    if (a.cmd.type === 'MOVE_J') this.joints = a.startJ.map((v, i) => v + a.deltaJ[i]! * u);
    else {
      const q = a.plan!.q, n = q.length - 1, x = Math.min(1, Math.max(0, u)) * n, k = Math.min(n - 1, Math.floor(x)), f = x - k;
      this.joints = q[k]!.map((v, i) => v + (q[k + 1]![i]! - v) * f);
    }
  }
  private finish(status: 'done' | 'cancelled'): void {
    const a = this.active!; this.active = null;
    const rec = this.records.get(a.cmd.id)!;
    if (rec.status === 'error') return;
    rec.status = status; if (status === 'done') { rec.progress = 1; this.snapEnd(a); }
  }
  private snapEnd(a: Active): void {
    if (a.cmd.type === 'MOVE_J') this.joints = [...a.cmd.target];
    else this.joints = [...a.plan!.q[a.plan!.q.length - 1]!];
  }
}

/** Fixed-step simulation clock, independent of render FPS. */
export class SimulationClock {
  accumulator = 0; simTime = 0; speed = 1; paused = false;
  constructor(public readonly stepSec = 1 / 250, private readonly maxStepsPerFrame = 100) {}
  advance(realDtSec: number, onStep: (dt: number) => void): number {
    if (this.paused) return 0;
    this.accumulator += Math.min(realDtSec, 0.25) * this.speed;
    let n = 0;
    while (this.accumulator >= this.stepSec && n < this.maxStepsPerFrame) {
      onStep(this.stepSec); this.accumulator -= this.stepSec; this.simTime += this.stepSec; n++;
    }
    if (n === this.maxStepsPerFrame) this.accumulator = 0; // drop backlog, never spiral
    return n;
  }
}

export interface MotionSample { t: number; joints: number[]; tcp: number[]; tcpSpeed: number; jointSpeed: number[]; tcpAcc: number }
export interface MotionRecording { samples: MotionSample[]; duration: number; status: MotionStatus; error?: string }
/**
 * Trajectory analysis: run the REAL MotionController on a scratch copy and record the time series.
 * Because it is the same code as live execution, the preview equals what will be executed (same limits, same profile).
 */
export function recordMotion(solver: RobotSolver, start: number[], cmd: MotionCmd, opts: { dt?: number; every?: number; limits?: MotionLimits; maxSeconds?: number } = {}): MotionRecording {
  const dt = opts.dt ?? 0.004, every = opts.every ?? 5; const mc = new MotionController(solver, start, opts.limits ?? DEFAULT_LIMITS);
  mc.enqueue(cmd); const samples: MotionSample[] = []; let prev: MotionSample | null = null; let n = 0; const max = Math.round((opts.maxSeconds ?? 120) / dt);
  const push = (t: number) => {
    const j = [...mc.joints], p = mc.tcp; let tcpSpeed = 0, tcpAcc = 0; let js = j.map(() => 0);
    if (prev) { const h = t - prev.t; if (h > 0) { tcpSpeed = Math.hypot(p[0]! - prev.tcp[0]!, p[1]! - prev.tcp[1]!, p[2]! - prev.tcp[2]!) / h; js = j.map((v, i) => (v - prev!.joints[i]!) / h); tcpAcc = (tcpSpeed - prev.tcpSpeed) / h; } }
    const s: MotionSample = { t, joints: j, tcp: [...p], tcpSpeed, jointSpeed: js, tcpAcc }; samples.push(s); prev = s;
  };
  push(0);
  while (mc.busy && n < max) { mc.step(dt); n++; if (n % every === 0 || !mc.busy) push(n * dt); }
  const rec = mc.status(cmd.id);
  return { samples, duration: n * dt, status: rec?.status ?? 'error', error: rec?.error };
}
