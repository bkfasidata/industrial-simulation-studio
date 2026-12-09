import { trapezoid, type Profile } from './profile';

/** Robot-agnostic solver; joints are degrees, pose is [x,y,z,r] (mm, deg). */
export interface RobotSolver {
  readonly jointCount: number;
  fk(joints: number[]): number[];
  /** Return joints nearest to `ref`, or an error string. Must never silently clamp. */
  ik(pose: number[], ref: number[]): { joints: number[] } | { error: string };
  checkLimits(joints: number[]): string | null;
  /** Optional: pose at fraction u of the straight Cartesian path a→b (default: component-wise lerp). Needed for orientation (slerp, yaw wrap). */
  interpolate?(a: number[], b: number[], u: number): number[];
  /** Optional: Cartesian length (mm) and rotation (deg) between two poses (default: XYZ distance and |ΔR|). */
  poseDistance?(a: number[], b: number[]): { linear: number; angular: number };
}
export interface MotionLimits { jointSpeedDegPerS: number; jointAccDegPerS2: number; linSpeedMmPerS: number; linAccMmPerS2: number }
/** NOT calibrated against a real DOBOT controller. Placeholder defaults, user-adjustable. */
export const DEFAULT_LIMITS: MotionLimits = { jointSpeedDegPerS: 120, jointAccDegPerS2: 400, linSpeedMmPerS: 500, linAccMmPerS2: 2000 };

export type MotionCmd =
  | { id: string; type: 'MOVE_J'; target: number[]; speedPercent: number; accPercent?: number }
  | { id: string; type: 'MOVE_L'; target: number[]; speedPercent: number; accPercent?: number };
export type MotionStatus = 'queued' | 'running' | 'done' | 'cancelled' | 'error';
export interface MotionRecord { id: string; status: MotionStatus; progress: number; error?: string }

interface Active { cmd: MotionCmd; profile: Profile; t: number; startJ: number[]; startP: number[]; endP: number[]; deltaJ: number[]; dist: number }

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
  /** Dry-run a MoveL: returns first error along the path or null. Used for preview and pre-validation. */
  validatePath(cmd: MotionCmd, from: number[] = this.joints, samples = 200): string | null {
    const lim = this.solver.checkLimits(cmd.target);
    if (cmd.type === 'MOVE_J') return lim ?? this.solver.checkLimits(cmd.target);
    const p0 = this.solver.fk(from), p1 = cmd.target;
    let ref = from;
    for (let i = 1; i <= samples; i++) {
      const u = i / samples;
      const r = this.solver.ik(this.lerp(p0, p1, u), ref);
      if ('error' in r) return `MoveL không hợp lệ tại ${(u * 100).toFixed(0)}% quỹ đạo: ${r.error}`;
      if (r.joints.some((v, k) => Math.abs(v - ref[k]!) > 30)) return `MoveL đổi nhánh nghiệm đột ngột tại ${(u * 100).toFixed(0)}% quỹ đạo`;
      ref = r.joints;
    }
    return null;
  }
  /** Sampled trajectory (joint space) for preview. */
  previewTrajectory(cmd: MotionCmd, samples = 60): number[][] | { error: string } {
    const out: number[][] = [];
    const p0 = this.tcp;
    let ref = this.joints;
    for (let i = 0; i <= samples; i++) {
      const u = i / samples;
      if (cmd.type === 'MOVE_J') out.push(this.joints.map((v, k) => v + (cmd.target[k]! - v) * u));
      else {
        const r = this.solver.ik(this.lerp(p0, cmd.target, u), ref);
        if ('error' in r) return { error: r.error };
        ref = r.joints; out.push(r.joints);
      }
    }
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
      const err = this.validatePath(cmd);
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
      this.active = { cmd, profile, t: 0, startJ, startP, endP, deltaJ, dist };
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
      const pose = this.lerp(a.startP, a.endP, u);
      const r = this.solver.ik(pose, this.joints);
      if ('error' in r) { rec.status = 'error'; rec.error = r.error; this.lastError = `Dừng giữa đường (${(u * 100).toFixed(1)}%): ${r.error}`; this.active = null; this.halted(a.cmd.id); return; }
      this.joints = r.joints;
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
    else { const r = this.solver.ik(a.cmd.target, this.joints); if (!('error' in r)) this.joints = r.joints; }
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
