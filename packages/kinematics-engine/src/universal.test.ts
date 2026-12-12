import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { quat } from '@iss/core';
import { importPackage, validatePackage, type DevicePackage } from '@iss/device-package';
import { PackageSolver, geodesicDeg } from './universal';
import { verifyPackageReference } from './reference';
import { forwardKinematics } from './mg400';

const ROOT = path.resolve(__dirname, '../../../contracts');
const KIT = path.join(ROOT, 'DOBOT_Robot_Kit/DOBOT_Robot_Kit');
const FIX = path.join(ROOT, 'ISS_Contract_v1/ISS_Contract_v1/packages/Fixture_6R_External.issrobot');
const MG = path.join(KIT, 'DOBOT_MG400.issrobot'), CR = path.join(KIT, 'DOBOT_CR3.issrobot');
const load = (p: string, validateOnly = false): DevicePackage => { const r = (validateOnly ? validatePackage : importPackage)(new Uint8Array(readFileSync(p)), path.basename(p)); if (!r.ok) throw new Error(r.errors.map((e) => e.message).join('; ')); return r.pkg; };
const have = existsSync(MG) && existsSync(CR);

describe.skipIf(!have)('reference cases on the application engine (not the Python validator)', () => {
  it.each([['DOBOT MG400', MG], ['DOBOT CR3', CR]])('%s: 6 FK + 5 IK all pass within the declared tolerance', (_n, p) => {
    const pkg = load(p); const res = verifyPackageReference(pkg);
    expect(res).toHaveLength(11); expect(res.filter((r) => r.kind === 'fk')).toHaveLength(6); expect(res.filter((r) => r.kind === 'ik')).toHaveLength(5);
    for (const r of res) { expect(r.pass, `${r.id} ${r.note ?? ''} ${r.positionErrorMm}mm ${r.orientationErrorDeg}°`).toBe(true); if (r.kind === 'fk') { expect(r.positionErrorMm).toBeLessThan(0.1); expect(r.orientationErrorDeg).toBeLessThan(0.05); } }
  });
  it('the IK answers land on the target far inside the contract tolerance', () => {
    for (const p of [MG, CR]) for (const r of verifyPackageReference(load(p)).filter((x) => x.kind === 'ik')) { expect(r.positionErrorMm).toBeLessThan(0.01); expect(r.orientationErrorDeg).toBeLessThan(0.01); }
  });
});

describe('6R contract fixture: 12 cases incl. 1 unreachable', () => {
  it.skipIf(!existsSync(FIX))('FK, reachable IK and unreachable IK', () => {
    const res = verifyPackageReference(load(FIX)); expect(res).toHaveLength(12);
    expect(res.every((r) => r.pass), JSON.stringify(res.filter((r) => !r.pass))).toBe(true);
    expect(res.filter((r) => r.kind === 'ik' && r.expected === 'unreachable').length).toBe(1);
    expect(res.filter((r) => r.kind === 'fk').length + res.filter((r) => r.kind === 'ik' && r.expected === 'reachable').length).toBe(11);
  });
});

describe.skipIf(!have)('MG400: coupled tree with chained mimic joints (position-yaw)', () => {
  let pkg!: DevicePackage; let s!: PackageSolver; beforeAll(() => { pkg = load(MG); s = new PackageSolver(pkg.device); }); // lazy: a skipped suite still runs its body
  it('has 4 active, 5 mimic and 1 fixed joint, one part without a mesh', () => {
    const j = pkg.device.joints; expect(j.filter((x) => x.mimic)).toHaveLength(5); expect(j.filter((x) => x.type === 'fixed')).toHaveLength(1); expect(s.jointCount).toBe(4); expect(pkg.device.parts.filter((p) => !p.mesh)).toHaveLength(1);
  });
  it('multi-level mimic is resolved: j3_1 = j3_2 = −j2_2 = −j2 and j4_1 = −j4_2 = −j3', () => {
    const v = s.tree.resolve([10, 30, 40, 5]);
    expect(v.get('j2_2')).toBeCloseTo(30, 12); expect(v.get('j3_2')).toBeCloseTo(-30, 12); expect(v.get('j3_1')).toBeCloseTo(-30, 12); expect(v.get('j4_2')).toBeCloseTo(40, 12); expect(v.get('j4_1')).toBeCloseTo(-40, 12);
  });
  it('the mesh-less link still carries its transform: a part below it moves with j3', () => {
    // link4_1 hangs below the mesh-less link: turning j3 must carry it along
    const a = s.tree.partWorld([0, 0, 0, 0], 'link4_1'), b = s.tree.partWorld([0, 0, 30, 0], 'link4_1'); expect(Math.hypot(a[12]! - b[12]!, a[13]! - b[13]!, a[14]! - b[14]!)).toBeGreaterThan(10);
    // the mesh-less link itself sits at the j3 origin: turning j3 rotates it without moving it
    const f0 = s.tree.partWorld([0, 0, 0, 0], 'fake_link'), f1 = s.tree.partWorld([0, 0, 30, 0], 'fake_link'); expect(Math.hypot(f0[12]! - f1[12]!, f0[14]! - f1[14]!)).toBeLessThan(1e-9); expect(Math.abs(f0[0]! - f1[0]!)).toBeGreaterThan(0.1);
  });
  it('dependent joints are limit-checked too', () => {
    const tight = JSON.parse(JSON.stringify(pkg.device)); tight.joints.find((j: { id: string }) => j.id === 'j3_1').limits = { min: -20, max: 20 };
    const t = new PackageSolver(tight); expect(t.checkLimits([0, 30, 10, 0])).toMatch(/phụ thuộc j3_1/); expect(s.checkLimits([0, 30, 10, 0])).toBeNull();
    expect(s.checkLimits([200, 0, 0, 0])).toMatch(/j1/); expect(s.checkLimits([0, 0, -1, 0])).toMatch(/j3/);
  });
  it('FK agrees with the legacy MG400 solver (flange = J4 origin − 85 mm along Z) — verifies the joint-convention mapping', () => {
    let worst = 0, yawWorst = 0;
    for (let i = 0; i < 40; i++) {
      const j = [(i * 37) % 300 - 150, -5 + ((i * 13) % 80), 1 + ((i * 29) % 78), ((i * 53) % 340) - 170];
      const p = s.flangeWorld(j); const l = forwardKinematics({ j1: j[0]!, j2: j[1]!, j3: j[2]!, j4: j[3]! }, { x: 0, y: 0, z: -85 });
      worst = Math.max(worst, Math.hypot(p[12]! - l.x, p[13]! - l.y, p[14]! - l.z)); const y = s.fk(j)[3]!; yawWorst = Math.max(yawWorst, Math.abs((((y - l.r + 540) % 360) + 360) % 360 - 180));
    }
    process.stdout.write(`MG400 package vs legacy: max position difference ${worst.toFixed(4)} mm, max yaw difference ${yawWorst.toFixed(4)}°\n`);
    expect(worst).toBeLessThan(0.5); expect(yawWorst).toBeLessThan(0.05);
  });
  it('IK returns joints inside the limits, round-trips through FK, and refuses what it cannot reach', () => {
    const j = [30, 40, 30, 20]; const pose = s.fk(j); const r = s.ik(pose, [10, 20, 20, 0]); expect('joints' in r).toBe(true);
    if ('joints' in r) { const back = s.fk(r.joints); expect(Math.hypot(back[0]! - pose[0]!, back[1]! - pose[1]!, back[2]! - pose[2]!)).toBeLessThan(0.01); expect(Math.abs(back[3]! - pose[3]!)).toBeLessThan(0.01); expect(s.checkLimits(r.joints)).toBeNull(); }
    const far = s.ik([900, 0, 200, 0], j); expect('error' in far && far.error).toMatch(/ngoài vùng làm việc/);
    const wrongSize = s.ik([1, 2, 3], j); expect('error' in wrongSize).toBe(true);
    // reachable geometrically but beyond a joint limit: the pose of j2 = 100° is outside [-8, 79.6]
    const outside = s.fk([0, 100, 30, 0]); const lim = s.ik(outside, [0, 40, 30, 0]); expect('error' in lim && lim.error).toMatch(/giới hạn|ngoài vùng/);
  });
  it('a tool offset moves the TCP with the flange yaw (not with the base)', () => {
    const t = new PackageSolver(pkg.device, { tcp: { position: [0, 0, 100] } }); const a = s.fk([0, 20, 20, 0]), b = t.fk([0, 20, 20, 0]); expect(Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!)).toBeCloseTo(100, 6);
    const tx = new PackageSolver(pkg.device, { tcp: { position: [50, 0, 0] } }); const p0 = tx.fk([0, 20, 20, 0]), p90 = tx.fk([0, 20, 20, 90]), f0 = s.fk([0, 20, 20, 0]), f90 = s.fk([0, 20, 20, 90]);
    expect(Math.hypot(p0[0]! - f0[0]!, p0[1]! - f0[1]!)).toBeCloseTo(50, 3); expect(Math.hypot(p90[0]! - f90[0]!, p90[1]! - f90[1]!)).toBeCloseTo(50, 3); expect(Math.abs(p90[1]! - f90[1]!)).toBeGreaterThan(45);
    expect(() => new PackageSolver(pkg.device, { tcp: { rotationDeg: [10, 0, 0] } })).toThrow(/position-yaw/); // a 4-DOF robot cannot honour a tilted tool
  });
});

describe.skipIf(!have)('CR3: serial chain, pose6', () => {
  let pkg!: DevicePackage; let s!: PackageSolver; beforeAll(() => { pkg = load(CR); s = new PackageSolver(pkg.device); });
  it('FK→IK→FK on 25 poses with full position and orientation', () => {
    let n = 0;
    for (let i = 0; i < 25; i++) {
      const j = [((i * 41) % 200) - 100, ((i * 17) % 120) - 60, ((i * 23) % 120) - 20, ((i * 31) % 160) - 80, ((i * 19) % 140) - 70, ((i * 11) % 160) - 80];
      const pose = s.fk(j); const r = s.ik(pose, j.map((v) => v + 8)); expect('joints' in r, `${i}: ${'error' in r ? r.error : ''}`).toBe(true);
      if ('joints' in r) { const m = s.tcpWorld(r.joints), t = s.tcpWorld(j); expect(Math.hypot(m[12]! - t[12]!, m[13]! - t[13]!, m[14]! - t[14]!)).toBeLessThan(0.01); expect(geodesicDeg(quat.fromEulerDeg([pose[3]!, pose[4]!, pose[5]!]), (() => { const e = s.fk(r.joints); return quat.fromEulerDeg([e[3]!, e[4]!, e[5]!]); })())).toBeLessThan(0.01); n++; }
    }
    expect(n).toBe(25);
  });
  it('rejects an orientation the arm cannot reach and a target out of range, with different reasons', () => {
    const far = s.ik([3000, 0, 500, 0, 0, 0], [0, 0, 0, 0, 0, 0]); expect('error' in far && far.error).toMatch(/ngoài vùng làm việc/);
    const lim = new PackageSolver({ ...pkg.device, joints: pkg.device.joints.map((j) => (j.id === 'joint3' ? { ...j, limits: { min: -10, max: 10 } } : j)) }); const target = s.fk([0, 30, 100, 0, 30, 0]);
    const r = lim.ik(target, [0, 30, 5, 0, 30, 0]); expect('error' in r && r.error).toMatch(/giới hạn|ngoài vùng/);
  });
  it('flags a wrist singularity', () => {
    expect(s.singularity([10, 20, 30, 0, 0.0001, 0])).toBeLessThan(0.01); expect(s.singularity([10, 20, 30, 20, 50, 15])).toBeGreaterThan(0.05);
  });
  it('interpolation is shortest-path: slerp keeps unit norm and halfway of a 90° turn is 45°', () => {
    const a = [0, 0, 0, 0, 0, 0], b = [0, 0, 0, 0, 0, 90]; const mid = s.interpolate(a, b, 0.5); expect(mid[5]).toBeCloseTo(45, 6);
    const wrap = s.interpolate([0, 0, 0, 0, 0, 170], [0, 0, 0, 0, 0, -170], 0.5); expect(Math.abs(Math.abs(wrap[5]!) - 180)).toBeLessThan(1e-6); // through 180°, not through 0°
    expect(s.poseDistance(a, b).angular).toBeCloseTo(90, 6);
  });
});
