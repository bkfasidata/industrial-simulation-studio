import { describe, expect, it } from 'vitest';
import { MotionController, type RobotSolver } from './index';

/**
 * The MoveL planner on a synthetic solver, so that every refusal category is exercised deterministically (and on public CI, without any vendor package).
 * Kinematics = identity: pose [x, y, z, r] equals joints [q0, q1, q2, q3]; the hooks below inject exactly one failure each.
 */
type Hook = (pose: number[], ref: number[]) => { joints?: number[]; error?: string; nearSingular?: boolean } | undefined;
function solver(hook: Hook = () => undefined, lim = { min: [-400, -400, -400, -400], max: [400, 400, 400, 400] }): RobotSolver {
  return {
    jointCount: 4, fk: (j) => [...j], checkLimits: () => null,
    ik: (pose, ref) => { const h = hook(pose, ref); if (h?.error) return { error: h.error }; return { joints: h?.joints ?? [...pose], nearSingular: h?.nearSingular }; },
    jointLimits: () => ({ ...lim, wraps: [true, true, true, true] }),
  };
}
const cmd = (target: number[], id = 'm1') => ({ id, type: 'MOVE_L' as const, target, speedPercent: 100 });
const run = (mc: MotionController, max = 60) => { let t = 0; while (mc.busy && t < max) { mc.step(1 / 250); t += 1 / 250; } };

describe('MoveL planner: the whole path is planned and checked before the robot moves', () => {
  it('a smooth line is accepted: samples every ≤ 2 mm, continuous, the last sample is the target', () => {
    const mc = new MotionController(solver(), [0, 0, 0, 0]); const p = mc.planLine([0, 0, 0, 0], [100, 40, 0, 0]);
    expect('error' in p).toBe(false); if ('error' in p) return;
    expect(p.q.length - 1).toBeGreaterThanOrEqual(50); expect(p.spacingMm).toBeLessThanOrEqual(2); expect(p.maxJointStepDeg).toBeLessThanOrEqual(5);
    expect(p.q.at(-1)!.map((v, i) => v - [100, 40, 0, 0][i]!).every((d) => Math.abs(d) < 1e-9)).toBe(true);
  });

  it('unreachable sample in the middle: refused with its % and the robot does not move at all (no half motion)', () => {
    const mc = new MotionController(solver((p) => (p[0]! > 60 ? { error: 'Điểm nằm ngoài vùng làm việc' } : undefined)), [0, 0, 0, 0]);
    const err = mc.validatePath(cmd([100, 0, 0, 0])); expect(err).toMatch(/tại \d+% quỹ đạo/); expect(err).toMatch(/Robot không chuyển động/);
    mc.enqueue(cmd([100, 0, 0, 0])); run(mc); expect(mc.joints).toEqual([0, 0, 0, 0]); expect(mc.status('m1')!.status).toBe('error'); expect(mc.lastError).toMatch(/ngoài vùng làm việc/);
  });

  it('a singular sample on the way is refused (not executed up to it)', () => {
    const mc = new MotionController(solver((p) => (Math.abs(p[0]! - 30) < 1 ? { nearSingular: true } : undefined)), [0, 0, 0, 0]);
    expect(mc.validatePath(cmd([100, 0, 0, 0]))).toMatch(/điểm kỳ dị tại \d+% quỹ đạo/);
    mc.enqueue(cmd([100, 0, 0, 0])); run(mc); expect(mc.joints).toEqual([0, 0, 0, 0]);
  });

  it('starting AT a singularity is refused, with the advice to leave it with MoveJ', () => {
    const mc = new MotionController(solver((p) => (Math.abs(p[0]!) < 0.5 ? { nearSingular: true } : undefined)), [0, 0, 0, 0]);
    expect(mc.validatePath(cmd([50, 0, 0, 0]))).toMatch(/bắt đầu tại điểm kỳ dị.*MoveJ/);
  });

  it('a branch change (a joint jumps 90° whatever the sampling) is refused', () => {
    const mc = new MotionController(solver((p) => (p[0]! > 40 ? { joints: [p[0]!, p[1]! + 90, p[2]!, p[3]!] } : undefined)), [0, 0, 0, 0]);
    expect(mc.validatePath(cmd([100, 0, 0, 0]))).toMatch(/đổi nhánh nghiệm IK.*khớp 2 nhảy 90/);
  });

  it('an equivalent angle (q − 360°) is replaced by the one closest to the previous sample when it is inside the limits', () => {
    const mc = new MotionController(solver((p) => (p[0]! > 100 ? { joints: [p[0]! - 360, p[1]!, p[2]!, p[3]!] } : undefined)), [0, 0, 0, 0]);
    const p = mc.planLine([0, 0, 0, 0], [200, 0, 0, 0]); expect('error' in p).toBe(false); if ('error' in p) return;
    expect(p.maxJointStepDeg).toBeLessThanOrEqual(5); expect(p.q.at(-1)![0]).toBeCloseTo(200, 6); // continuous: 200, not −160
  });

  it('when the continuous angle is outside the joint limit the refusal says so (limit, not "branch")', () => {
    const lim = { min: [-150, -400, -400, -400], max: [150, 400, 400, 400] };
    const mc = new MotionController(solver((p) => (p[0]! > 120 ? { joints: [p[0]! - 360, p[1]!, p[2]!, p[3]!] } : undefined), lim), [100, 0, 0, 0]);
    const e = mc.validatePath(cmd([200, 0, 0, 0]), [100, 0, 0, 0]); expect(e).toMatch(/khớp 1 = .*giới hạn là \[-150\.00, 150\.00\]/); expect(e).toMatch(/Robot không chuyển động/);
  });

  it('the executed motion follows the planned samples exactly (no IK at run time) and ends on the target', () => {
    const mc = new MotionController(solver(), [0, 0, 0, 0]); mc.enqueue(cmd([120, 30, 0, 0])); run(mc);
    expect(mc.status('m1')!.status).toBe('done'); expect(mc.joints.map((v, i) => Math.abs(v - [120, 30, 0, 0][i]!)).every((d) => d < 1e-9)).toBe(true);
  });

  it('the preview shows the same plan the motion runs (and the same refusal)', () => {
    const ok = new MotionController(solver(), [0, 0, 0, 0]); const pv = ok.previewTrajectory(cmd([100, 0, 0, 0]), 10); expect(Array.isArray(pv) && pv.length === 11).toBe(true);
    const bad = new MotionController(solver((p) => (p[0]! > 60 ? { error: 'x' } : undefined)), [0, 0, 0, 0]); expect('error' in (bad.previewTrajectory(cmd([100, 0, 0, 0])) as object)).toBe(true);
  });
});
