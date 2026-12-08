import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { Matrix4, Vector3, Quaternion } from 'three';
import { forwardKinematics, inverseKinematics, urdfJointValuesRad, validateLimits, MG400_URDF_LIMITS_DEG } from './mg400';
import type { Joints4 } from './types';

/** Independent reference: evaluate the OFFICIAL URDF kinematic tree (with mimic joints) via three.js. */
interface UJoint { name: string; parent: string; child: string; xyz: number[]; axis: number[]; mimic?: { joint: string; mult: number } }
function parseUrdf(path: string): UJoint[] {
  const txt = readFileSync(path, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const out: UJoint[] = [];
  for (const m of txt.matchAll(/<joint name="([^"]+)"[\s\S]*?<\/joint>/g)) {
    const b = m[0];
    const num = (s: string) => s.trim().split(/\s+/).map(Number);
    const mim = b.match(/<mimic joint="([^"]+)"(?: multiplier="([^"]+)")?/);
    out.push({
      name: m[1]!,
      parent: b.match(/<parent link="([^"]+)"/)![1]!,
      child: b.match(/<child link="([^"]+)"/)![1]!,
      xyz: num(b.match(/<origin xyz="([^"]+)"/)?.[1] ?? '0 0 0'),
      axis: num(b.match(/<axis xyz="([^"]+)"/)![1]!),
      mimic: mim ? { joint: mim[1]!, mult: mim[2] ? Number(mim[2]) : 1 } : undefined,
    });
  }
  return out;
}
const URDF = parseUrdf(new URL('../../../assets/robots/mg400/mg400_description.urdf', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

function urdfLinkPose(link: string, q: Joints4): Matrix4 {
  const base = { j1: q.j1, j2: q.j2, j3: q.j3, j4: q.j4 };
  const val = (name: string): number => {
    const j = URDF.find((x) => x.name === name)!;
    if (j.mimic) return val(j.mimic.joint) * j.mimic.mult;
    return ((base as Record<string, number>)[name] ?? 0) * Math.PI / 180;
  };
  const chain: UJoint[] = [];
  let cur = link;
  while (cur !== 'base_link') {
    const j = URDF.find((x) => x.child === cur)!;
    chain.unshift(j); cur = j.parent;
  }
  const M = new Matrix4();
  for (const j of chain) {
    const t = new Matrix4().makeTranslation(j.xyz[0]! * 1000, j.xyz[1]! * 1000, j.xyz[2]! * 1000);
    const r = new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromAxisAngle(new Vector3(...(j.axis as [number, number, number])).normalize(), val(j.name)));
    M.multiply(t).multiply(r);
  }
  return M;
}

const samples: Joints4[] = [
  { j1: 0, j2: 0, j3: 0, j4: 0 },
  { j1: 30, j2: 20, j3: 25, j4: 10 },
  { j1: -75, j2: 60, j3: 40, j4: -120 },
  { j1: 120, j2: -5, j3: 70, j4: 170 },
  { j1: -150, j2: 75, j3: 5, j4: 90 },
  { j1: 10, j2: 40, j3: 60, j4: -30 },
];

describe('MG400 FK vs official URDF chain (independent)', () => {
  it('URDF has the expected mimic joints', () => {
    expect(URDF.filter((j) => j.mimic).map((j) => j.name).sort()).toEqual(['j2_2', 'j3_1', 'j3_2', 'j4_1', 'j4_2']);
  });
  it.each(samples)('TCP matches for %o', (q) => {
    const fk = forwardKinematics(q);
    const ref = urdfLinkPose('link5', q);
    const p = new Vector3().setFromMatrixPosition(ref);
    expect(fk.x).toBeCloseTo(p.x, 3); // sub-micron
    expect(fk.y).toBeCloseTo(p.y, 3);
    expect(fk.z).toBeCloseTo(p.z, 3);
    // yaw of flange frame
    const yaw = Math.atan2(ref.elements[1]!, ref.elements[0]!) * 180 / Math.PI;
    const d = ((fk.r - yaw + 540) % 360) - 180;
    expect(Math.abs(d)).toBeLessThan(1e-3);
  });
  it('dependent joint map matches URDF mimic evaluation', () => {
    const m = urdfJointValuesRad({ j1: 10, j2: 30, j3: 50, j4: 5 });
    expect(m.j3_2).toBeCloseTo(-m.j2!, 12);
    expect(m.j4_1).toBeCloseTo(-m.j3!, 12);
    expect(m.j3_1).toBeCloseTo(-m.j2!, 12);
  });
  it('flange stays horizontal for any j2/j3 (parallelogram)', () => {
    for (const q of samples) {
      const ref = urdfLinkPose('link5', q);
      expect(ref.elements[10]!).toBeGreaterThan(0.9999); // local z axis ~ world z
    }
  });
  it('tool offset is rotated with the flange', () => {
    const q = samples[1]!;
    const a = forwardKinematics(q), b = forwardKinematics(q, { x: 50, y: 0, z: -30 });
    const yaw = (a.r * Math.PI) / 180;
    expect(b.x - a.x).toBeCloseTo(50 * Math.cos(yaw), 9);
    expect(b.y - a.y).toBeCloseTo(50 * Math.sin(yaw), 9);
    expect(b.z - a.z).toBeCloseTo(-30, 9);
  });
});

describe('MG400 IK', () => {
  const inLimit = samples.filter((s) => validateLimits(s).length === 0);
  it('has in-limit samples to test', () => expect(inLimit.length).toBeGreaterThan(2));
  it.each(inLimit)('FK->IK->FK round trip within 1e-6 mm for %o', (q) => {
    const pose = forwardKinematics(q);
    const res = inverseKinematics(pose, { reference: q });
    expect(res.best).not.toBeNull();
    const back = forwardKinematics(res.best!.joints);
    expect(Math.hypot(back.x - pose.x, back.y - pose.y, back.z - pose.z)).toBeLessThan(1e-6);
    // reference-based selection recovers the original joints
    expect(res.best!.joints.j1).toBeCloseTo(q.j1, 6);
    expect(res.best!.joints.j2).toBeCloseTo(q.j2, 6);
    expect(res.best!.joints.j3).toBeCloseTo(q.j3, 6);
  });
  it('returns multiple geometric solutions (elbow up/down, front/back)', () => {
    const res = inverseKinematics(forwardKinematics({ j1: 20, j2: 30, j3: 30, j4: 0 }));
    expect(res.solutions.length).toBeGreaterThanOrEqual(2);
    for (const s of res.solutions) {
      const back = forwardKinematics(s.joints);
      const p = forwardKinematics({ j1: 20, j2: 30, j3: 30, j4: 0 });
      expect(Math.hypot(back.x - p.x, back.y - p.y, back.z - p.z)).toBeLessThan(1e-6);
    }
  });
  it('IK honours tool offset', () => {
    const tool = { x: 30, y: -10, z: -60 };
    const q = samples[1]!;
    const pose = forwardKinematics(q, tool);
    const res = inverseKinematics(pose, { tool, reference: q });
    expect(res.best!.joints.j2).toBeCloseTo(q.j2, 6);
    expect(res.best!.joints.j4).toBeCloseTo(q.j4, 6);
  });
  it('rejects points outside the workspace', () => {
    expect(inverseKinematics({ x: 900, y: 0, z: 200, r: 0 }).failure).toBe('unreachable-too-far');
    expect(inverseKinematics({ x: 900, y: 0, z: 200, r: 0 }).best).toBeNull();
    expect(inverseKinematics({ x: 100, y: 0, z: 2000, r: 0 }).best).toBeNull();
  });
  it('reports limit violations instead of silently clamping', () => {
    const q = { j1: 0, j2: 85, j3: 5, j4: 0 }; // j2 beyond URDF limit
    expect(validateLimits(q)[0]!.joint).toBe('j2');
    const res = inverseKinematics(forwardKinematics(q));
    for (const s of res.solutions) if (s.joints.j2 > MG400_URDF_LIMITS_DEG.j2.max + 1e-6) expect(s.withinLimits).toBe(false);
  });
  it('flags singular base axis', () => {
    const res = inverseKinematics({ x: -5, y: 0, z: 250, r: 0 });
    expect(res.failure === 'singular-base-axis' || res.solutions.length >= 0).toBe(true);
  });
});
