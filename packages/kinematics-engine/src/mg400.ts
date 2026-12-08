import { deg2rad, rad2deg, normalizeAngleRad } from '@iss/core';
import type { CartesianPose, IkResult, IkSolution, Joints4, JointLimits4, LimitViolation, ToolOffset } from './types';
import { ZERO_TOOL } from './types';

/**
 * DOBOT MG400 geometric model.
 * SOURCE: official DOBOT URDF (https://github.com/Dobot-Arm/MG400_ROS, MIT) joint origins, converted m -> mm.
 * Planar (X,Z) chain in the plane rotated by J1 about the J1 axis. Lateral (Y) link offsets cancel
 * (j2: -35.77, j3: +35.77, j4_1: -17, j4: +17) so the TCP lies in the J1 plane.
 *
 * Parallelogram: URDF mimic joints  j2_2=j2, j3_2=-j2, j4_2=j3, j3_1=j3_2, j4_1=-j4_2.
 * Consequence verified in tests against an independent URDF chain evaluation:
 *   - forearm absolute pitch = j3 (parallelogram keeps it independent of j2)
 *   - flange stays horizontal (j4 axis always vertical).
 * UNVERIFIED / NEEDS USER DATA: the controller's real joint limits (URDF limits shown below are
 * the exported URDF values, which differ from the published DOBOT manual) and the TCP/flange
 * offset (URDF has no tool frame; default TCP = J4 axis origin).
 */
export const MG400 = {
  /** J1 axis origin in base frame (mm). */
  j1Origin: [-5.0, 0, 109.0] as const,
  /** J2 axis relative to J1 origin, planar (x, z). */
  j2: [43.5007595118091, 118.995682641123] as const,
  /** Elbow (J3 axis) relative to J2 at q2=0 (x, z). */
  upper: [-1.0512570171516, 175.001164344716] as const,
  /** Forearm vector at q3=0 (x, z): from elbow to forearm end. */
  fore: [174.969784055705, 3.25187137614585] as const,
  /** Wrist J4 axis point relative to forearm end (x, z); parallelogram keeps this offset un-rotated. */
  wrist: [65.9996239003897, 31.000800715573] as const,
};

/** URDF joint limits (rad in file) expressed in degrees. J1 +-3.14 rad, J2 [-0.14, 1.39], J3 [0, 1.39], J4 +-3.14. */
export const MG400_URDF_LIMITS_DEG: JointLimits4 = {
  j1: { min: rad2deg(-3.14), max: rad2deg(3.14) },
  j2: { min: rad2deg(-0.14), max: rad2deg(1.39) },
  j3: { min: rad2deg(0), max: rad2deg(1.39) },
  j4: { min: rad2deg(-3.14), max: rad2deg(3.14) },
};
/** Motion ranges published in the DOBOT MG400 User Guide V1.6 (19 July 2023). */
export const MG400_GUIDE_LIMITS_DEG: JointLimits4 = {
  j1: { min: -160, max: 160 }, j2: { min: -25, max: 85 }, j3: { min: -25, max: 105 }, j4: { min: -360, max: 360 },
};
const both = (k: keyof JointLimits4) => ({ min: Math.max(MG400_URDF_LIMITS_DEG[k].min, MG400_GUIDE_LIMITS_DEG[k].min), max: Math.min(MG400_URDF_LIMITS_DEG[k].max, MG400_GUIDE_LIMITS_DEG[k].max) });
/**
 * Limits actually enforced: the INTERSECTION of the two sources, so neither can widen the other. Still unverified on a controller.
 * No coupled J2/J3 constraint is published in the User Guide; none is modelled (see KINEMATICS_VALIDATION.md).
 */
export const MG400_LIMITS_DEG: JointLimits4 = { j1: both('j1'), j2: both('j2'), j3: both('j3'), j4: both('j4') };

const ry = (x: number, z: number, th: number): [number, number] => [x * Math.cos(th) + z * Math.sin(th), -x * Math.sin(th) + z * Math.cos(th)];

/** Planar wrist (J4 axis) point relative to J1 origin, for given q2,q3 (rad). */
export function planarWrist(q2: number, q3: number): [number, number] {
  const u = ry(MG400.upper[0], MG400.upper[1], q2);
  const f = ry(MG400.fore[0], MG400.fore[1], q3);
  return [MG400.j2[0] + u[0] + f[0] + MG400.wrist[0], MG400.j2[1] + u[1] + f[1] + MG400.wrist[1]];
}

export function forwardKinematics(j: Joints4, tool: ToolOffset = ZERO_TOOL): CartesianPose {
  const q1 = deg2rad(j.j1);
  const [px, pz] = planarWrist(deg2rad(j.j2), deg2rad(j.j3));
  const yaw = q1 + deg2rad(j.j4);
  const cx = MG400.j1Origin[0] + px * Math.cos(q1) + tool.x * Math.cos(yaw) - tool.y * Math.sin(yaw);
  const cy = px * Math.sin(q1) + tool.x * Math.sin(yaw) + tool.y * Math.cos(yaw);
  return { x: cx, y: cy, z: MG400.j1Origin[2] + pz + tool.z, r: rad2deg(normalizeAngleRad(yaw)) };
}

/** All URDF joint values (rad) incl. dependent joints, for rendering with the official URDF. */
export function urdfJointValuesRad(j: Joints4): Record<string, number> {
  const q2 = deg2rad(j.j2), q3 = deg2rad(j.j3);
  const j2_2 = q2, j3_2 = -j2_2, j4_2 = q3;
  return { j1: deg2rad(j.j1), j2: q2, j3: q3, j4: deg2rad(j.j4), j2_2, j3_2, j4_2, j3_1: j3_2, j4_1: -j4_2 };
}

export function validateLimits(j: Joints4, limits: JointLimits4 = MG400_LIMITS_DEG, eps = 1e-9): LimitViolation[] {
  const out: LimitViolation[] = [];
  (Object.keys(j) as (keyof Joints4)[]).forEach((k) => {
    const { min, max } = limits[k];
    if (j[k] < min - eps || j[k] > max + eps) out.push({ joint: k, value: j[k], min, max });
  });
  return out;
}

export interface IkOptions {
  tool?: ToolOffset;
  limits?: JointLimits4;
  /** Pick the in-limit solution with the smallest joint-space distance to this pose. */
  reference?: Joints4;
  /** |cos(elbow)| above this => near-singular (arm fully stretched/folded). */
  singularityCos?: number;
}

const wrapNear = (angDeg: number, refDeg: number): number => {
  let a = angDeg;
  while (a - refDeg > 180) a -= 360;
  while (a - refDeg < -180) a += 360;
  return a;
};

export function inverseKinematics(target: CartesianPose, opts: IkOptions = {}): IkResult {
  const tool = opts.tool ?? ZERO_TOOL;
  const limits = opts.limits ?? MG400_LIMITS_DEG;
  const singCos = opts.singularityCos ?? 0.9995;
  const yaw = deg2rad(target.r);
  // Remove tool offset to get the J4 axis point.
  const wx = target.x - (tool.x * Math.cos(yaw) - tool.y * Math.sin(yaw)) - MG400.j1Origin[0];
  const wy = target.y - (tool.x * Math.sin(yaw) + tool.y * Math.cos(yaw));
  const wz = target.z - tool.z - MG400.j1Origin[2];
  const rho = Math.hypot(wx, wy);

  // Elbow-to-wrist vector T = Upper(q2) + Fore(q3) with wrist/j2 subtracted.
  const l2 = Math.hypot(...MG400.upper), l3 = Math.hypot(...MG400.fore);
  const alpha2 = Math.atan2(MG400.upper[0], MG400.upper[1]); // upper polar angle from +Z at q2=0
  const beta = Math.atan2(MG400.fore[1], MG400.fore[0]); // forearm elevation at q3=0

  const solutions: IkSolution[] = [];
  let failure: 'unreachable-too-far' | 'unreachable-too-close' | 'singular-base-axis' | null = null;
  if (rho < 1e-6) failure = 'singular-base-axis';

  const bases: ('front' | 'back')[] = ['front', 'back'];
  for (const base of bases) {
    if (rho < 1e-6 && base === 'back') continue;
    const r = base === 'front' ? rho : -rho;
    const q1deg = rho < 1e-6 ? 0 : rad2deg(Math.atan2(wy, wx)) + (base === 'back' ? 180 : 0);
    const tx = r - MG400.j2[0] - MG400.wrist[0];
    const tz = wz - MG400.j2[1] - MG400.wrist[1];
    const d = Math.hypot(tx, tz);
    const cosD = (d * d - l2 * l2 - l3 * l3) / (2 * l2 * l3);
    if (cosD > 1 + 1e-9) { failure ??= 'unreachable-too-far'; continue; }
    if (cosD < -1 - 1e-9) { failure ??= 'unreachable-too-close'; continue; }
    const c = Math.max(-1, Math.min(1, cosD));
    for (const sign of [1, -1]) {
      const delta = sign * Math.acos(c); // e3 - e2
      const e2 = Math.atan2(tz, tx) - Math.atan2(l3 * Math.sin(delta), l2 + l3 * Math.cos(delta));
      const e3 = e2 + delta;
      const q2 = Math.PI / 2 - e2 - alpha2;
      const q3 = beta - e3;
      const j1 = opts.reference ? wrapNear(q1deg, opts.reference.j1) : normalizeDeg(q1deg);
      const j4raw = target.r - j1;
      const j4 = opts.reference ? wrapNear(j4raw, opts.reference.j4) : normalizeDeg(j4raw);
      const joints: Joints4 = { j1, j2: rad2deg(normalizeAngleRad(q2)), j3: rad2deg(normalizeAngleRad(q3)), j4 };
      const violations = validateLimits(joints, limits);
      solutions.push({
        joints, base,
        branch: sign > 0 ? 'elbow-down' : 'elbow-up',
        withinLimits: violations.length === 0,
        violations,
        nearSingularity: Math.abs(c) > singCos,
      });
    }
  }

  const valid = solutions.filter((s) => s.withinLimits);
  let best: IkSolution | null = null;
  if (valid.length) {
    const ref = opts.reference;
    best = valid.reduce((a, b) => (dist(b, ref) < dist(a, ref) ? b : a));
  }
  if (!solutions.length) return { solutions, best: null, failure: failure ?? 'unreachable-too-far' };
  return { solutions, best, failure: best ? null : 'no-solution-within-limits' };
}

function dist(s: IkSolution, ref?: Joints4): number {
  if (!ref) return s.base === 'front' ? (s.branch === 'elbow-up' ? 0 : 1) : 2;
  const j = s.joints;
  return Math.hypot(j.j1 - ref.j1, j.j2 - ref.j2, j.j3 - ref.j3, j.j4 - ref.j4);
}
function normalizeDeg(a: number): number {
  return rad2deg(normalizeAngleRad(deg2rad(a)));
}

/** Key points of the planar chain in the ROBOT BASE frame (mm) plus the link direction vectors; used for collision geometry. */
export function linkPoints(j: Joints4): { A: [number, number, number]; B: [number, number, number]; C: [number, number, number]; D: [number, number, number]; q1: number; upper: [number, number]; fore: [number, number] } {
  const q1 = deg2rad(j.j1), q2 = deg2rad(j.j2), q3 = deg2rad(j.j3);
  const P = (x: number, z: number): [number, number, number] => [MG400.j1Origin[0] + x * Math.cos(q1), x * Math.sin(q1), MG400.j1Origin[2] + z];
  const u = ry(MG400.upper[0], MG400.upper[1], q2), f = ry(MG400.fore[0], MG400.fore[1], q3);
  const a: [number, number] = [MG400.j2[0], MG400.j2[1]], b: [number, number] = [a[0] + u[0], a[1] + u[1]], c: [number, number] = [b[0] + f[0], b[1] + f[1]], d: [number, number] = [c[0] + MG400.wrist[0], c[1] + MG400.wrist[1]];
  const un = Math.hypot(...u), fn = Math.hypot(...f);
  return { A: P(...a), B: P(...b), C: P(...c), D: P(...d), q1, upper: [u[0] / un, u[1] / un], fore: [f[0] / fn, f[1] / fn] };
}
/**
 * Three different points:
 *  J4 origin   — the solver's reference point (what you get with a zero tool offset);
 *  flange face — where a tool bolts on: 80 mm below the J4 origin (User Guide fig. 5.1: 357 mm above the base at home). Unverified.
 *  TCP         — J4 origin + the configured tool offset.
 */
export const MG400_FLANGE_BELOW_J4_MM = 80;
/** Lowest point of the official link5.STL mesh below the J4 origin (includes the centring boss): size of the end collider. */
export const MG400_END_ENVELOPE_BELOW_J4_MM = 85;
/** Origin of the controller's base coordinates in this model's base frame: on the J1 axis at J2 height (User Guide fig. 5.5). */
export const MG400_CONTROLLER_ORIGIN_IN_BASE: [number, number, number] = [MG400.j1Origin[0], 0, Math.round(MG400.j1Origin[2] + MG400.j2[1])];
