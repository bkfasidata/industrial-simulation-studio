import { describe, it, expect } from 'vitest';
import { absoluteForearmPitchDeg, basePoseToUser, basePoseToController, controllerPoseToBase, controllerToRosJointState, MG400_LIMIT_PROFILES, parseReferenceData, userPoseToBase, validateAgainstDataset } from './adapter';
import { forwardKinematics, urdfJointValuesRad } from './mg400';

describe('controller ↔ URDF joint convention (official ROS driver mapping)', () => {
  it('ROS mapping makes controller J3 the ABSOLUTE forearm pitch and matches our URDF mimic evaluation', () => {
    for (const j of [{ j1: 10, j2: 20, j3: 30, j4: 5 }, { j1: -40, j2: 60, j3: 10, j4: 90 }, { j1: 0, j2: 0, j3: 0, j4: 0 }]) {
      const ros = controllerToRosJointState(j); expect(absoluteForearmPitchDeg(ros)).toBeCloseTo(j.j3, 12);
      const u = urdfJointValuesRad(j); // our URDF: j3 + j3_1 net of the j2 carry
      expect(((j.j2 * Math.PI) / 180) + u.j3! + u.j3_1!).toBeCloseTo((j.j3 * Math.PI) / 180, 12);
      expect(ros.j4_2).toBeCloseTo(j.j3, 12); expect((u.j4_2! * 180) / Math.PI).toBeCloseTo(j.j3, 12); // dependent joints agree
      expect(ros.j3_2).toBeCloseTo(-j.j2, 12); expect((u.j3_2! * 180) / Math.PI).toBeCloseTo(-j.j2, 12);
    }
  });
  it('limit profiles are flagged unverified and the URDF profile is not widened', () => { expect(MG400_LIMIT_PROFILES.every((p) => !p.verified)).toBe(true); expect(MG400_LIMIT_PROFILES[0]!.limits.j3.min).toBeCloseTo(0, 9); });
});
describe('pose adapters', () => {
  it('controller pose ↔ base pose and user frame are exactly reversible', () => {
    const p = { x: 250, y: -40, z: 210, r: 33 }; const a = { rOffsetDeg: 12, rSign: -1 as const, verified: false };
    const q = basePoseToController(controllerPoseToBase(p, a), a); expect(q.r).toBeCloseTo(p.r, 9);
    const u = { x: 100, y: 50, z: -20, rDeg: 90 }; const b = basePoseToUser(userPoseToBase(p, u), u);
    for (const k of ['x', 'y', 'z', 'r'] as const) expect(b[k]).toBeCloseTo(p[k], 9);
    expect(userPoseToBase({ x: 10, y: 0, z: 0, r: 0 }, u).y).toBeCloseTo(60, 9); // 90° user frame: its +X points along base +Y
  });
});
describe('real-robot validation dataset import', () => {
  const csv = (rows: number[][]) => 'j1,j2,j3,j4,x,y,z,r\n' + rows.map((r) => r.join(',')).join('\n');
  it('status is "Controller Validation Pending" without data', () => { expect(validateAgainstDataset([]).status).toBe('Controller Validation Pending'); });
  it('validates a dataset (self-generated stand-in) and flags a deliberately wrong one — does not pretend to be controller data', () => {
    const js = [[0, 20, 20, 0], [30, 40, 10, 15], [-60, 10, 50, -40]]; const good = js.map((j) => { const p = forwardKinematics({ j1: j[0]!, j2: j[1]!, j3: j[2]!, j4: j[3]! }); return [...j, p.x, p.y, p.z, p.r]; });
    const ok = parseReferenceData(csv(good)); expect(ok.errors).toEqual([]); const base = { tool: { x: 0, y: 0, z: 0 }, pose: { rOffsetDeg: 0, rSign: 1 as const, verified: false } };
    expect(validateAgainstDataset(ok.rows, base)).toMatchObject({ status: 'Controller Validation Pending', n: 3 }); // matches, but three poses prove too little
    expect(validateAgainstDataset(ok.rows, base).maxPosErrMm).toBeLessThan(1e-9);
    const bad = parseReferenceData(csv(good.map((r) => [...r.slice(0, 4), r[4]! + 3, r[5]!, r[6]!, r[7]!]))); expect(validateAgainstDataset(bad.rows, base)).toMatchObject({ status: 'Controller Validation Failed', n: 3 });
    expect(validateAgainstDataset(bad.rows, base).maxPosErrMm).toBeCloseTo(3, 6);
  });
  it('reports malformed rows and accepts JSON', () => {
    expect(parseReferenceData('j1,j2,j3,j4,x,y,z,r\n1,2,3,4,5,6,7').errors[0]).toMatch(/"r"/); expect(parseReferenceData('{oops').errors[0]).toMatch(/JSON/);
    expect(parseReferenceData(JSON.stringify([{ j1: 0, j2: 0, j3: 0, j4: 0, x: 1, y: 2, z: 3, r: 4 }])).rows).toHaveLength(1);
  });
});
