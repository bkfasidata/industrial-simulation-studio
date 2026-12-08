import { deg2rad } from '@iss/core';
import { forwardKinematics, MG400_URDF_LIMITS_DEG } from './mg400';
import type { CartesianPose, Joints4, JointLimits4, ToolOffset } from './types';
import { ZERO_TOOL } from './types';

/**
 * COORDINATE SYSTEMS (MG400) — what each source says, and what is still unverified.
 *  controller joints  J1..J4  deg  : what GetAngle()/JointMovJ() use. J3 = ABSOLUTE forearm pitch (see ROS mapping below).
 *  URDF joints (official urdf): j1,j2,j3(+mimics) rad; j3 is applied after j2 and compensated by j3_1 = -j2 (net absolute pitch = j3).
 *  mechanical joints: the real servo angles (J2 = upper arm, J3' = J3 - J2 relative elbow). NOT exposed by any source we have.
 *  dependent joints: parallelogram followers j2_2=j2, j3_2=-j2, j4_2=j3, j4_1=-j3 (URDF mimic, confirmed by ROS Convert::toJointState).
 *  frames: Base (URDF base_link), Flange (J4 axis point, no tool), Tool/TCP (= flange + ToolOffset), User (base + user frame).
 * SOURCE for controller<->URDF: Dobot-Arm/MG400_ROS bringup/include/bringup/convert.h (MIT):
 *   j2_1=j2, j2_2=j2, j3_1=j3-j2, j3_2=-j2, j4_1=-j3, j4_2=j3, j5=j4   (older URDF naming; relative angles of each link).
 */
export interface RosJointState { j1: number; j2_1: number; j2_2: number; j3_1: number; j3_2: number; j4_1: number; j4_2: number; j5: number }
/** Exactly the mapping of the official ROS driver (degrees in, degrees out). */
export function controllerToRosJointState(j: Joints4): RosJointState {
  return { j1: j.j1, j2_1: j.j2, j2_2: j.j2, j3_1: j.j3 - j.j2, j3_2: -j.j2, j4_1: -j.j3, j4_2: j.j3, j5: j.j4 };
}
/** Absolute forearm pitch implied by the ROS mapping (upper arm pitch + relative elbow). Equals controller J3 by construction. */
export const absoluteForearmPitchDeg = (r: RosJointState): number => r.j2_1 + r.j3_1;

export type ValidationStatus = 'Controller Validation Pending' | 'Controller Validated' | 'Controller Validation Failed';
export interface LimitProfile { id: string; label: string; source: string; verified: boolean; limits: JointLimits4 }
/** Limits are NEVER widened to reach more points. Only one profile exists until a controller-verified table is supplied. */
export const MG400_LIMIT_PROFILES: LimitProfile[] = [
  { id: 'urdf-export', label: 'URDF (xuất từ SolidWorks)', source: 'Dobot-Arm/MG400_ROS mg400_description.urdf', verified: false, limits: MG400_URDF_LIMITS_DEG },
];
export const customLimitProfile = (id: string, label: string, limits: JointLimits4, source: string): LimitProfile => ({ id, label, source, verified: false, limits });

/** Pose conventions between controller and the solver's base frame; defaults are IDENTITY and flagged unverified. */
export interface ControllerPoseAdapter { rOffsetDeg: number; rSign: 1 | -1; verified: boolean }
export const IDENTITY_POSE_ADAPTER: ControllerPoseAdapter = { rOffsetDeg: 0, rSign: 1, verified: false };
export const controllerPoseToBase = (p: CartesianPose, a: ControllerPoseAdapter = IDENTITY_POSE_ADAPTER): CartesianPose => ({ ...p, r: a.rSign * p.r + a.rOffsetDeg });
export const basePoseToController = (p: CartesianPose, a: ControllerPoseAdapter = IDENTITY_POSE_ADAPTER): CartesianPose => ({ ...p, r: a.rSign * (p.r - a.rOffsetDeg) });

/** User Frame: rigid frame (translation + yaw) expressed in the robot base frame. Controller User index 0 = base. */
export interface UserFrame { x: number; y: number; z: number; rDeg: number }
export const IDENTITY_USER: UserFrame = { x: 0, y: 0, z: 0, rDeg: 0 };
export function userPoseToBase(p: CartesianPose, u: UserFrame): CartesianPose {
  const a = deg2rad(u.rDeg), c = Math.cos(a), s = Math.sin(a);
  return { x: u.x + c * p.x - s * p.y, y: u.y + s * p.x + c * p.y, z: u.z + p.z, r: p.r + u.rDeg };
}
export function basePoseToUser(p: CartesianPose, u: UserFrame): CartesianPose {
  const a = deg2rad(-u.rDeg), c = Math.cos(a), s = Math.sin(a), dx = p.x - u.x, dy = p.y - u.y;
  return { x: c * dx - s * dy, y: s * dx + c * dy, z: p.z - u.z, r: p.r - u.rDeg };
}

// ---------- validation data from a REAL robot (CSV/JSON import; never sends anything to a robot) ----------
export interface ReferenceRow { j1: number; j2: number; j3: number; j4: number; x: number; y: number; z: number; r: number }
export function parseReferenceData(text: string): { rows: ReferenceRow[]; errors: string[] } {
  const errors: string[] = []; const rows: ReferenceRow[] = []; const t = text.trim();
  const push = (o: Record<string, unknown>, where: string) => {
    const keys: (keyof ReferenceRow)[] = ['j1', 'j2', 'j3', 'j4', 'x', 'y', 'z', 'r']; const row = {} as ReferenceRow;
    for (const k of keys) { const v = Number(o[k]); if (o[k] === undefined || o[k] === '' || !Number.isFinite(v)) { errors.push(`${where}: thiếu hoặc sai cột "${k}"`); return; } row[k] = v; }
    rows.push(row);
  };
  if (t.startsWith('[') || t.startsWith('{')) {
    try { const j = JSON.parse(t); (Array.isArray(j) ? j : j.rows ?? []).forEach((o: Record<string, unknown>, i: number) => push(Object.fromEntries(Object.entries(o).map(([k, v]) => [k.toLowerCase(), v])), `JSON[${i}]`)); }
    catch (e) { errors.push('JSON không hợp lệ: ' + (e as Error).message); }
  } else {
    const lines = t.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#')); const head = (lines.shift() ?? '').split(/[,;\t]/).map((h) => h.trim().toLowerCase());
    lines.forEach((l, i) => { const c = l.split(/[,;\t]/); push(Object.fromEntries(head.map((h, k) => [h, c[k]?.trim()])), `dòng ${i + 2}`); });
  }
  return { rows, errors };
}
export interface DatasetReport { status: ValidationStatus; n: number; maxPosErrMm: number; rmsPosErrMm: number; maxRErrDeg: number; worst?: { index: number; errMm: number }; note: string }
/** Compare FK of the solver with controller-measured (joints → pose) pairs. Tolerances default to 1 mm / 0.5°. */
export function validateAgainstDataset(rows: ReferenceRow[], opts: { tool?: ToolOffset; pose?: ControllerPoseAdapter; tolMm?: number; tolDeg?: number } = {}): DatasetReport {
  if (!rows.length) return { status: 'Controller Validation Pending', n: 0, maxPosErrMm: 0, rmsPosErrMm: 0, maxRErrDeg: 0, note: 'Chưa có dữ liệu đo từ controller thật.' };
  const tolMm = opts.tolMm ?? 1, tolDeg = opts.tolDeg ?? 0.5; let max = 0, sq = 0, maxR = 0; let worst = 0;
  rows.forEach((r, i) => {
    const fk = controllerPoseToBase(forwardKinematics({ j1: r.j1, j2: r.j2, j3: r.j3, j4: r.j4 }, opts.tool ?? ZERO_TOOL), opts.pose);
    const e = Math.hypot(fk.x - r.x, fk.y - r.y, fk.z - r.z); const dr = Math.abs(((fk.r - r.r + 540) % 360) - 180);
    sq += e * e; if (e > max) { max = e; worst = i; } if (dr > maxR) maxR = dr;
  });
  const ok = max <= tolMm && maxR <= tolDeg;
  return { status: ok ? 'Controller Validated' : 'Controller Validation Failed', n: rows.length, maxPosErrMm: max, rmsPosErrMm: Math.sqrt(sq / rows.length), maxRErrDeg: maxR, worst: { index: worst, errMm: max },
    note: ok ? `FK khớp dữ liệu controller trong ${tolMm} mm / ${tolDeg}° (${rows.length} mẫu).` : 'FK lệch so với controller: kiểm tra TCP/Tool, quy ước R, hoặc cần Robot Definition riêng — KHÔNG nới giới hạn khớp.' };
}
