// Audit P1 (MG400): limits, frames and the direction of the controller <-> base conversion.
// Reference figures: DOBOT MG400 User Guide V1.6 (19 July 2023), tables and figures 5.1 / 5.5. They are NOT controller measurements.
import { describe, expect, it } from 'vitest';
import { forwardKinematics, inverseKinematics, validateLimits, MG400, MG400_URDF_LIMITS_DEG, MG400_GUIDE_LIMITS_DEG, MG400_LIMITS_DEG, MG400_FLANGE_BELOW_J4_MM } from './mg400';
import { basePoseToController, controllerPoseToBase, parseReferenceData, validateAgainstDataset, MG400_GUIDE_POSE_ADAPTER, type ControllerPoseAdapter, type ReferenceRow } from './adapter';

const J = (a: number[]) => ({ j1: a[0]!, j2: a[1]!, j3: a[2]!, j4: a[3]! });
const flange = { x: 0, y: 0, z: -MG400_FLANGE_BELOW_J4_MM };

describe('joint limits', () => {
  it('effective limits are the intersection of URDF and User Guide: never wider than either', () => {
    for (const k of ['j1', 'j2', 'j3', 'j4'] as const) {
      expect(MG400_LIMITS_DEG[k].min).toBe(Math.max(MG400_URDF_LIMITS_DEG[k].min, MG400_GUIDE_LIMITS_DEG[k].min));
      expect(MG400_LIMITS_DEG[k].max).toBe(Math.min(MG400_URDF_LIMITS_DEG[k].max, MG400_GUIDE_LIMITS_DEG[k].max));
    }
    expect(MG400_LIMITS_DEG.j1).toEqual({ min: -160, max: 160 });
  });
  it('J1 = 170° (inside the URDF, outside the User Guide) is rejected by default and by IK', () => {
    expect(validateLimits(J([170, 20, 20, 0]))).toHaveLength(1);
    const p = forwardKinematics(J([170, 20, 20, 0]));
    expect(inverseKinematics(p).best).toBeNull();
  });
});

describe('J4 origin, flange face and controller frame', () => {
  it('home posture reproduces the User Guide drawing: arm 175 / 175 / 66, flange face 357 mm above the base', () => {
    expect(Math.hypot(...MG400.upper)).toBeCloseTo(175, 0); expect(Math.hypot(...MG400.fore)).toBeCloseTo(175, 0); expect(MG400.wrist[0]).toBeCloseTo(66, 0);
    expect(forwardKinematics(J([0, 0, 0, 0]), flange).z).toBeCloseTo(357, 0);
  });
  it('controller coordinates are measured from the J1 axis at J2 height', () => {
    const c = basePoseToController(forwardKinematics(J([0, 0, 0, 0]), flange), MG400_GUIDE_POSE_ADAPTER);
    // the drawing gives 43.5 + 175 + 66 = 284.5; the official URDF gives 283.4 (its upper arm leans 1.05 mm). Links are NOT adjusted.
    expect(Math.abs(c.x - (43.5 + 175 + 66))).toBeLessThan(1.2); expect(c.y).toBeCloseTo(0, 9); expect(c.z).toBeCloseTo(357 - 228, 0);
    expect(MG400_GUIDE_POSE_ADAPTER.verified).toBe(false);
  });
});

/** Stand-in "controller" rows produced with a KNOWN convention: tests the arithmetic, not the real robot. */
const rowsFor = (a: ControllerPoseAdapter, joints: number[][]): ReferenceRow[] => joints.map((j) => { const c = basePoseToController(forwardKinematics(J(j), flange), a); return { ...J(j), x: c.x, y: c.y, z: c.z, r: c.r }; });
const spread = Array.from({ length: 12 }, (_, i) => [-80 + i * 14, 5 + i * 5, 5 + ((i * 7) % 60), -90 + i * 15]);

describe('validateAgainstDataset applies the conversion in the right direction', () => {
  for (const [name, a] of [
    ['R offset 30°', { ...MG400_GUIDE_POSE_ADAPTER, rOffsetDeg: 30 }],
    ['R sign −1', { ...MG400_GUIDE_POSE_ADAPTER, rSign: -1 as const }],
    ['R sign −1 and offset −45°', { ...MG400_GUIDE_POSE_ADAPTER, rSign: -1 as const, rOffsetDeg: -45 }],
  ] as const) {
    it(`${name}: data in that convention matches, the same data read with another convention does not`, () => {
      const rows = rowsFor(a, spread);
      const ok = validateAgainstDataset(rows, { pose: a });
      expect(ok.maxRErrDeg).toBeLessThan(1e-6); expect(ok.maxPosErrMm).toBeLessThan(1e-6); expect(ok.status).toBe('Controller Validated');
      expect(validateAgainstDataset(rows).status).toBe('Controller Validation Failed');
      for (const r of rows) expect(controllerPoseToBase(basePoseToController(r, a), a).r).toBeCloseTo(r.r, 9);
    });
  }
  it('a constant offset is reported as such (it points at the frame or tool, not at the links)', () => {
    const rows = rowsFor(MG400_GUIDE_POSE_ADAPTER, spread).map((r) => ({ ...r, z: r.z - 7 }));
    const rep = validateAgainstDataset(rows); expect(rep.status).toBe('Controller Validation Failed'); expect(rep.meanOffsetMm![2]).toBeCloseTo(-7, 6);
  });
  it('too few or too similar samples stay "Pending" even when they match', () => {
    expect(validateAgainstDataset(rowsFor(MG400_GUIDE_POSE_ADAPTER, spread.slice(0, 3))).status).toBe('Controller Validation Pending');
    const same = Array.from({ length: 20 }, (_, i) => [i * 0.1, 20, 20, 0]);
    expect(validateAgainstDataset(rowsFor(MG400_GUIDE_POSE_ADAPTER, same)).status).toBe('Controller Validation Pending');
  });
});

describe('invalid input is reported, never silently turned into numbers', () => {
  const row = { j1: 0, j2: 0, j3: 0, j4: 0, x: 1, y: 2, z: 3, r: 4 };
  it.each([
    ['null value', JSON.stringify([{ ...row, z: null }])],
    ['boolean value', JSON.stringify([{ ...row, j2: true }])],
    ['text value', JSON.stringify([{ ...row, x: 'abc' }])],
    ['blank text', JSON.stringify([{ ...row, x: '   ' }])],
    ['row is null', '[null]'],
    ['rows is not a list', '{"rows": 5}'],
    ['empty file', ''],
    ['header only', 'j1,j2,j3,j4,x,y,z,r'],
    ['missing column', 'j1,j2,j3,j4,x,y,z\n0,0,0,0,1,2,3'],
    ['infinite', 'j1,j2,j3,j4,x,y,z,r\n0,0,0,0,Infinity,2,3,4'],
  ])('%s', (_n, text) => {
    const p = parseReferenceData(text); expect(p.rows).toEqual([]); expect(p.errors.length).toBeGreaterThan(0);
  });
  it('one bad row does not discard the good ones', () => {
    const p = parseReferenceData(JSON.stringify([row, null, row])); expect(p.rows).toHaveLength(2); expect(p.errors).toHaveLength(1);
  });
  it('samples outside the joint limits are flagged', () => {
    const rep = validateAgainstDataset(rowsFor(MG400_GUIDE_POSE_ADAPTER, [...spread, [175, 20, 20, 0]]));
    expect(rep.note).toMatch(/ngoài giới hạn/);
  });
});
