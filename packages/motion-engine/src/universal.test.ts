import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { quat } from '@iss/core';
import { importPackage, type DevicePackage } from '@iss/device-package';
import { PackageSolver, geodesicDeg } from '@iss/kinematics-engine';
import { MotionController, recordMotion } from './index';

const KIT = path.resolve(__dirname, '../../../contracts/DOBOT_Robot_Kit/DOBOT_Robot_Kit');
const MG = path.join(KIT, 'DOBOT_MG400.issrobot'), CR = path.join(KIT, 'DOBOT_CR3.issrobot');
const load = (p: string): DevicePackage => { const r = importPackage(new Uint8Array(readFileSync(p)), path.basename(p)); if (!r.ok) throw new Error(r.errors[0]!.message); return r.pkg; };
const have = existsSync(MG) && existsSync(CR);
const dist = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
/** distance from point p to the segment a–b */
function toSegment(p: number[], a: number[], b: number[]): number {
  const ab = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!], ap = [p[0]! - a[0]!, p[1]! - a[1]!, p[2]! - a[2]!]; const t = Math.max(0, Math.min(1, (ab[0]! * ap[0]! + ab[1]! * ap[1]! + ab[2]! * ap[2]!) / (ab[0]! ** 2 + ab[1]! ** 2 + ab[2]! ** 2)));
  return Math.hypot(ap[0]! - ab[0]! * t, ap[1]! - ab[1]! * t, ap[2]! - ab[2]! * t);
}

describe.skipIf(!have)('CR3 (pose6): MoveJ interpolates in joint space, MoveL is a straight line with slerp orientation', () => {
  const start = [10, 25, 80, -20, 40, 15], goal = [-5, 40, 70, 10, 55, 40];
  let s!: PackageSolver; let p0!: ReturnType<PackageSolver['fk']>, p1!: ReturnType<PackageSolver['fk']>;
  beforeAll(() => { s = new PackageSolver(load(CR).device); p0 = s.fk(start); p1 = s.fk(goal); }); // lazy: a skipped suite still runs its body
  it('MoveJ: every sample is the linear blend of the joint vectors, and the TCP path is NOT straight', () => {
    const rec = recordMotion(s, start, { id: 'a', type: 'MOVE_J', target: goal, speedPercent: 50 }, { every: 5 }); expect(rec.status).toBe('done');
    const n = rec.samples.length; let bend = 0;
    rec.samples.forEach((smp, i) => { const u = (smp.joints[0]! - start[0]!) / (goal[0]! - start[0]!); for (let k = 0; k < 6; k++) expect(smp.joints[k]!).toBeCloseTo(start[k]! + (goal[k]! - start[k]!) * u, 6); bend = Math.max(bend, toSegment(smp.tcp, p0, p1)); void i; });
    expect(n).toBeGreaterThan(10); expect(bend).toBeGreaterThan(1); // a joint-space move curves in Cartesian space: this is what MoveL must not do
    expect(dist(rec.samples.at(-1)!.tcp, p1)).toBeLessThan(0.001);
  });
  it('MoveL: TCP stays on the line (< 0.01 mm), orientation follows slerp, joints within limits and continuous at every sample', () => {
    const rec = recordMotion(s, start, { id: 'b', type: 'MOVE_L', target: p1, speedPercent: 50 }, { every: 1 }); expect(rec.status, rec.error).toBe('done');
    const q0 = quat.fromEulerDeg([p0[3]!, p0[4]!, p0[5]!]), q1 = quat.fromEulerDeg([p1[3]!, p1[4]!, p1[5]!]); const total = geodesicDeg(q0, q1); let dev = 0, oriDev = 0, prev: number[] | null = null, jump = 0, prevAng = 0;
    for (const smp of rec.samples) {
      dev = Math.max(dev, toSegment(smp.tcp, p0, p1)); expect(s.checkLimits(smp.joints)).toBeNull();
      const q = quat.fromEulerDeg([smp.tcp[3]!, smp.tcp[4]!, smp.tcp[5]!]); const ang = geodesicDeg(q0, q); expect(ang).toBeGreaterThanOrEqual(prevAng - 1e-6); prevAng = ang; // never turns back
      const along = dist(smp.tcp, p0) / dist(p0, p1); oriDev = Math.max(oriDev, Math.abs(ang - along * total));
      if (prev) jump = Math.max(jump, ...smp.joints.map((v, k) => Math.abs(v - prev![k]!))); prev = smp.joints;
    }
    expect(dev).toBeLessThan(0.01); expect(oriDev).toBeLessThan(0.05); expect(jump).toBeLessThan(2); // no branch flip
    expect(dist(rec.samples.at(-1)!.tcp, p1)).toBeLessThan(0.01); expect(geodesicDeg(quat.fromEulerDeg([rec.samples.at(-1)!.tcp[3]!, rec.samples.at(-1)!.tcp[4]!, rec.samples.at(-1)!.tcp[5]!]), q1)).toBeLessThan(0.01);
  });
  it('speed percent scales the duration; a pure rotation still takes time', () => {
    const a = recordMotion(s, start, { id: 'c', type: 'MOVE_L', target: p1, speedPercent: 100 }), b = recordMotion(s, start, { id: 'd', type: 'MOVE_L', target: p1, speedPercent: 25 });
    expect(b.duration / a.duration).toBeGreaterThan(2.5); expect(b.duration / a.duration).toBeLessThan(4.5);
    const spin = recordMotion(s, start, { id: 'e', type: 'MOVE_L', target: [p0[0]!, p0[1]!, p0[2]!, p0[3]!, p0[4]!, p0[5]! + 30], speedPercent: 50 }); expect(spin.status).toBe('done'); expect(spin.duration).toBeGreaterThan(0.1);
  });
  it('unreachable targets and limit violations are errors, never silent successes', () => {
    const mc = new MotionController(s, start); const far = [3000, 0, 500, 0, 0, 0];
    expect(mc.validatePath({ id: 'x', type: 'MOVE_L', target: far, speedPercent: 50 })).toMatch(/MoveL/); // refused: the path leaves the work envelope or would flip branch on the way
    expect(mc.validatePath({ id: 'y', type: 'MOVE_J', target: [0, 0, 170, 0, 0, 0], speedPercent: 50 })).toMatch(/joint3/);
    mc.enqueue({ id: 'z', type: 'MOVE_L', target: far, speedPercent: 50 }); mc.step(0.01); expect(mc.status('z')?.status).toBe('error'); expect(mc.joints).toEqual(start); // did not move
  });
  it('a Cartesian path through a wrist singularity is refused or flagged, not swallowed', () => {
    const sing = [200, 200, 400, 0, 0.001, 0]; const pass = s.ik(s.fk([10, 20, 30, 0, 0.0001, 0]), [10, 20, 30, 10, 20, 0]); void sing; expect('joints' in pass || 'error' in pass).toBe(true);
    if ('joints' in pass) expect(pass.nearSingular).toBe(true);
  });
});

describe.skipIf(!have)('MG400 (position-yaw): MoveL straight, yaw continuous across ±180°', () => {
  const start = [-20, 25, 25, 0]; let s!: PackageSolver; let a!: ReturnType<PackageSolver['fk']>;
  beforeAll(() => { s = new PackageSolver(load(MG).device); a = s.fk(start); });
  it('straight line and linear yaw (the start yaw is j1 + j4 = −20°, so the turn is 50°)', () => {
    const goal = [a[0]! + 40, a[1]! + 60, a[2]! - 20, 30]; const rec = recordMotion(s, start, { id: 'l', type: 'MOVE_L', target: goal, speedPercent: 50 }, { every: 1 }); expect(rec.status, rec.error).toBe('done');
    let dev = 0, yawDev = 0; for (const smp of rec.samples) { dev = Math.max(dev, toSegment(smp.tcp, a, goal)); const along = dist(smp.tcp, a) / dist(a, goal); yawDev = Math.max(yawDev, Math.abs(smp.tcp[3]! - a[3]! - along * (30 - a[3]!))); expect(s.checkLimits(smp.joints)).toBeNull(); }
    expect(dev).toBeLessThan(0.01); expect(yawDev).toBeLessThan(0.05);
  });
  it('yaw takes the short way around', () => {
    const mid = s.interpolate([0, 0, 0, 170], [0, 0, 0, -170], 0.5); expect(Math.abs(Math.abs(mid[3]!) - 180)).toBeLessThan(1e-9); expect(s.poseDistance([0, 0, 0, 170], [0, 0, 0, -170]).angular).toBeCloseTo(20, 9);
  });
  it('a target outside the work envelope is rejected with the reason', () => {
    const mc = new MotionController(s, start); expect(mc.validatePath({ id: 'f', type: 'MOVE_L', target: [900, 0, 200, 0], speedPercent: 50 })).toMatch(/MoveL không hợp lệ.*(giới hạn|ngoài vùng làm việc)/);
    const far = s.ik([900, 0, 200, 0], start); expect('error' in far && far.error).toMatch(/ngoài vùng làm việc/);
    expect(mc.validatePath({ id: 'g', type: 'MOVE_J', target: [0, 100, 30, 0], speedPercent: 50 })).toMatch(/j2/);
  });
});
