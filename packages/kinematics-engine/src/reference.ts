import { mat4, type Quat } from '@iss/core';
import type { DevicePackage, PoseData } from '@iss/device-package';
import { PackageSolver, geodesicDeg, matToFramePose } from './universal';

export interface ReferenceResult { id: string; kind: 'fk' | 'ik'; expected?: 'reachable' | 'unreachable'; matched?: boolean; positionErrorMm: number; orientationErrorDeg: number; pass: boolean; note?: string }

const frameErr = (m: number[], expected: PoseData) => {
  const a = matToFramePose(m), pos = Math.hypot(a.position[0] - expected.positionMm[0], a.position[1] - expected.positionMm[1], a.position[2] - expected.positionMm[2]);
  return { pos, ori: geodesicDeg(a.rotation, expected.rotationXYZW as Quat) };
};

/**
 * Runs the FK and IK reference cases of validation.json on THIS engine (not on the Python validator), with the tolerances the file declares.
 * FK: joint vector → flange pose. IK: target flange pose + seed → must succeed iff the case says "reachable", and the FK of the answer must hit the target.
 */
export function verifyPackageReference(pkg: Pick<DevicePackage, 'device' | 'validation'>): ReferenceResult[] {
  const solver = new PackageSolver(pkg.device); const { positionToleranceMm: pt, orientationToleranceDeg: ot } = pkg.validation; const out: ReferenceResult[] = [];
  for (const c of pkg.validation.fk) {
    const lim = solver.checkLimits(c.joints); const e = frameErr(solver.flangeWorld(c.joints), c.expectedFlange);
    out.push({ id: c.id, kind: 'fk', positionErrorMm: e.pos, orientationErrorDeg: e.ori, pass: !lim && e.pos <= pt && e.ori <= ot, note: lim ?? undefined });
  }
  for (const c of pkg.validation.ik) {
    const r = solver.ikFrame(c.targetFlange.positionMm, c.targetFlange.rotationXYZW as Quat, c.seed);
    if ('error' in r) { out.push({ id: c.id, kind: 'ik', expected: c.expected, matched: false, positionErrorMm: NaN, orientationErrorDeg: NaN, pass: c.expected === 'unreachable', note: r.error }); continue; }
    const e = frameErr(solver.flangeWorld(r.joints), c.targetFlange); const hit = e.pos <= pt && e.ori <= ot;
    out.push({ id: c.id, kind: 'ik', expected: c.expected, matched: hit, positionErrorMm: e.pos, orientationErrorDeg: e.ori, pass: hit === (c.expected === 'reachable') && !solver.checkLimits(r.joints) });
  }
  void mat4; return out;
}
