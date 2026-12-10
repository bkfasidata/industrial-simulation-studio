import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { mat4 } from '@iss/core';
import { importPackage, type DevicePackage } from '@iss/device-package';
import { KinematicTree } from '@iss/kinematics-engine';

/**
 * The supplied packages against the manufacturers' documents (see docs/UNIVERSAL_DEVICE_PHASE1_1_REPORT.md §3 for sources and how each fact was read).
 * "official" = what the document says. The test pins BOTH sides: where the package agrees it must keep agreeing; where it differs the current (unverified) value is
 * pinned and named, so changing the package without updating the report fails here instead of passing silently. Nothing in the package was edited.
 */
const ROOT = path.resolve(__dirname, '../../../contracts');
const F = { mg: 'DOBOT_Robot_Kit/DOBOT_Robot_Kit/DOBOT_MG400.issrobot', cr: 'DOBOT_Robot_Kit/DOBOT_Robot_Kit/DOBOT_CR3.issrobot', se: 'OMRON_E3Z_LS61_2M.isssensor' };
const have = Object.values(F).every((f) => existsSync(path.join(ROOT, f)));
const load = (f: string): DevicePackage => { const r = importPackage(new Uint8Array(readFileSync(path.join(ROOT, f))), path.basename(f)); if (!r.ok) throw new Error(r.errors[0]!.message); return r.pkg; };
const lim = (p: DevicePackage, id: string) => p.device.joints.find((j) => j.id === id)!.limits!;
const ports = (p: DevicePackage, scope: string, dir: string) => p.device.controller!.ports.filter((x) => x.scope === scope && x.direction === dir).map((x) => x.id.split('.').pop());
const seq = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);

describe.skipIf(!have)('MG400 vs "Dobot MG400 Hardware Guide" V2.3 (2024-12-09)', () => {
  const mg = () => load(F.mg);
  it('I/O agrees: base 16 DI + 16 DO numbered 1–16 (Fig. 6.3), tool 2 DI + 2 DO (Fig. 6.9: DI_1 DI_2 DO_1 DO_2)', () => {
    const p = mg(); expect(ports(p, 'controller', 'input')).toEqual(seq('DI', 16)); expect(ports(p, 'controller', 'output')).toEqual(seq('DO', 16));
    expect(ports(p, 'tool', 'input')).toEqual(['DI1', 'DI2']); expect(ports(p, 'tool', 'output')).toEqual(['DO1', 'DO2']); expect(p.device.controller!.ports).toHaveLength(36);
  });
  it('joint limits: official J1 ±160°, J2 −25…85°, J3 −25…105°, J4 ±360° — the package (URDF) DIFFERS in all four (pinned, not edited)', () => {
    const p = mg();
    expect(lim(p, 'j1').max).toBeCloseTo(179.909, 2); // official 160  → package is 19.9° wider on each side
    expect(lim(p, 'j2')).toMatchObject({ min: expect.closeTo(-8.021, 2), max: expect.closeTo(79.641, 2) }); // official −25…85
    expect(lim(p, 'j3')).toMatchObject({ min: 0, max: expect.closeTo(79.641, 2) }); // official −25…105 (URDF j3 is probably not the controller's J3: convention unverified)
    expect(lim(p, 'j4').max).toBeCloseTo(179.909, 2); // official ±360 (guide revision V1.6 changed the J4 range; older sources say ±180)
  });
  it('end flange: φ40 × 14 mm plate (Fig. 5.3) = the package flange part; flange face at z = −85 below the J4 origin', () => {
    const p = mg(); const b = p.bounds['models/end_flange.glb']!; expect(b.max[0] - b.min[0]).toBeCloseTo(40, 1); expect(b.max[2] - b.min[2]).toBeCloseTo(14, 1); expect(p.device.frames.find((f) => f.id === 'flange')!.pose.positionMm[2]).toBe(-85);
  });
  it('reach at the posture of Fig. 5.1: horizontal agrees within ~1 mm (175 + 66 + shoulder offset); flange-face height differs by 6.25 mm (package 352.25 vs figure 346) — posture of the figure not stated, so NOT attributable', () => {
    const p = mg(); const t = new KinematicTree(p.device); const f = mat4.position(t.frameWorld([0, 0, 0, 0], 'flange'));
    expect(f[0]).toBeCloseTo(278.42, 1); expect(f[2]).toBeCloseTo(352.25, 1); expect(Math.abs(f[0] - (175 + 66 + 38.5))).toBeLessThan(1.5); expect(f[2] - 346).toBeCloseTo(6.25, 1);
  });
});

describe.skipIf(!have)('CR3 vs "Dobot CR3 Hardware User Guide" V1.3 (2021-07-07, Chinese edition)', () => {
  it('joint limits agree: official J1,J2,J4,J5,J6 ±360°, J3 ±155° — package ±359.82° and ±154.92° (URDF 6.28 / 2.7 rad): 0.18° and 0.08° narrower, never wider', () => {
    const p = load(F.cr); for (const j of ['joint1', 'joint2', 'joint4', 'joint5', 'joint6']) { expect(lim(p, j).max).toBeLessThanOrEqual(360); expect(360 - lim(p, j).max).toBeLessThan(0.25); expect(lim(p, j).min).toBe(-lim(p, j).max); }
    expect(lim(load(F.cr), 'joint3').max).toBeLessThanOrEqual(155); expect(155 - lim(load(F.cr), 'joint3').max).toBeLessThan(0.1);
  });
  it('tool I/O agrees (DI_1 DI_2 DO_1 DO_2); controller: package 16 DI + 16 DO. CC162 has DI1–DI16 AND I/O17–I/O32 that are DI17–DI32 OR DO1–DO16 (multiplexed): counts match, the sharing and DI17–32 are not modelled', () => {
    const p = load(F.cr); expect(ports(p, 'tool', 'input')).toEqual(['DI1', 'DI2']); expect(ports(p, 'tool', 'output')).toEqual(['DO1', 'DO2']);
    expect(ports(p, 'controller', 'input')).toEqual(seq('DI', 16)); expect(ports(p, 'controller', 'output')).toEqual(seq('DO', 16)); expect(p.device.controller!.placement).toBe('external');
  });
  it('the guide defines the wrist singularity as J4 ∥ J6 (J5 = 0): Home (all zeros) is such a pose', () => {
    const p = load(F.cr); expect(p.device.joints.filter((j) => j.id.startsWith('joint')).every((j) => j.home === 0)).toBe(true);
  });
});

describe.skipIf(!have)('OMRON E3Z-LS61 vs the OMRON E3Z catalogue CSM_E3Z_DS_E_14_1 (RS Online copy)', () => {
  it('model, 2 m pre-wired cable, range: official BGS setting 20–40 mm (min) … 20–200 mm (max); package zone x ∈ [0, 200] mm — the 0–20 mm DEAD ZONE of the real sensor is not in the package (pinned)', () => {
    const p = load(F.se); expect(p.manifest.model).toBe('E3Z-LS61 2M'); expect(p.device.behavior!.zoneSizeMm![0]).toBe(200);
    const inside = p.validation.behaviorCases.find((c) => c.id === 'inside')!; expect(inside.initial.productCenterInDetectionFrameMm).toEqual([100, 0, 0]); // no case below 20 mm exists
    expect(p.validation.behaviorCases.some((c) => (c.initial.productCenterInDetectionFrameMm as number[])[0]! < 20 && (c.initial.productCenterInDetectionFrameMm as number[])[0]! >= 0)).toBe(false);
  });
  it('detection frame = centre of the front face of the body, +X out of the face, units mm: x = +half the body length', () => {
    const p = load(F.se); const b = p.bounds['models/body.glb']!; const d = p.device.frames.find((f) => f.id === 'detect')!; expect(d.pose.positionMm[0]).toBeCloseTo(b.max[0], 3); expect(d.pose.positionMm[2]).toBeGreaterThan(b.min[2]); expect(d.pose.positionMm[2]).toBeLessThan(b.max[2]);
    expect(d.pose.rotationXYZW).toEqual([0, 0, 0, 1]);
  });
});
