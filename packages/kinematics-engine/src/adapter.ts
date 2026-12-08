import { deg2rad } from '@iss/core';
import { forwardKinematics, validateLimits, MG400_LIMITS_DEG, MG400_FLANGE_BELOW_J4_MM, MG400_CONTROLLER_ORIGIN_IN_BASE } from './mg400';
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
  { id: 'urdf-export', label: 'URDF ∩ User Guide V1.6', source: 'Giao của Dobot-Arm/MG400_ROS mg400_description.urdf và MG400 User Guide V1.6', verified: false, limits: MG400_LIMITS_DEG },
];
export const customLimitProfile = (id: string, label: string, limits: JointLimits4, source: string): LimitProfile => ({ id, label, source, verified: false, limits });

/**
 * Conventions between controller coordinates and the solver's base frame.
 *   base.xyz = controller.xyz + originMm
 *   base.r   = rSign * controller.r + rOffsetDeg
 */
export interface ControllerPoseAdapter { rOffsetDeg: number; rSign: 1 | -1; originMm?: [number, number, number]; verified: boolean }
export const IDENTITY_POSE_ADAPTER: ControllerPoseAdapter = { rOffsetDeg: 0, rSign: 1, verified: false };
/** Origin from the User Guide drawing; R convention assumed. Unverified until compared with GetPose() of a real controller. */
export const MG400_GUIDE_POSE_ADAPTER: ControllerPoseAdapter = { rOffsetDeg: 0, rSign: 1, originMm: MG400_CONTROLLER_ORIGIN_IN_BASE, verified: false };
export function controllerPoseToBase(p: CartesianPose, a: ControllerPoseAdapter = MG400_GUIDE_POSE_ADAPTER): CartesianPose {
  const [ox, oy, oz] = a.originMm ?? [0, 0, 0]; return { x: p.x + ox, y: p.y + oy, z: p.z + oz, r: a.rSign * p.r + a.rOffsetDeg };
}
export function basePoseToController(p: CartesianPose, a: ControllerPoseAdapter = MG400_GUIDE_POSE_ADAPTER): CartesianPose {
  const [ox, oy, oz] = a.originMm ?? [0, 0, 0]; return { x: p.x - ox, y: p.y - oy, z: p.z - oz, r: a.rSign * (p.r - a.rOffsetDeg) };
}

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
const KEYS: (keyof ReferenceRow)[] = ['j1', 'j2', 'j3', 'j4', 'x', 'y', 'z', 'r'];
export function parseReferenceData(text: string): { rows: ReferenceRow[]; errors: string[] } {
  const errors: string[] = []; const rows: ReferenceRow[] = []; const t = text.trim();
  const push = (o: unknown, where: string) => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) { errors.push(`${where}: không phải một dòng dữ liệu`); return; }
    const src = Object.fromEntries(Object.entries(o).map(([k, v]) => [k.toLowerCase(), v])); const row = {} as ReferenceRow;
    for (const k of KEYS) {
      const raw = src[k]; // only numbers and numeric text: Number(null), Number(true) and Number(' ') would silently become values
      const v = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
      if (!Number.isFinite(v)) { errors.push(`${where}: thiếu hoặc sai cột "${k}"`); return; }
      row[k] = v;
    }
    rows.push(row);
  };
  if (!t) errors.push('File rỗng');
  else if (t.startsWith('[') || t.startsWith('{')) {
    try {
      const j: unknown = JSON.parse(t); const list = Array.isArray(j) ? j : (j as { rows?: unknown }).rows;
      if (!Array.isArray(list)) errors.push('JSON phải là một mảng hoặc có trường "rows" là mảng'); else list.forEach((o, i) => push(o, `JSON[${i}]`));
    } catch (e) { errors.push('JSON không hợp lệ: ' + (e as Error).message); }
  } else {
    const lines = t.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#')); const head = (lines.shift() ?? '').split(/[,;\t]/).map((h) => h.trim().toLowerCase());
    lines.forEach((l, i) => { const c = l.split(/[,;\t]/); push(Object.fromEntries(head.map((h, k) => [h, c[k]?.trim()])), `dòng ${i + 2}`); });
  }
  if (!rows.length && !errors.length) errors.push('Không có dòng dữ liệu nào');
  return { rows, errors };
}
export interface DatasetReport { status: ValidationStatus; n: number; maxPosErrMm: number; rmsPosErrMm: number; maxRErrDeg: number; worst?: { index: number; errMm: number }; /** mean (controller − model): a large constant value points at the frame or tool definition */ meanOffsetMm?: [number, number, number]; note: string }
/** A match on a handful of similar poses proves little: both are required before "Controller Validated". */
export const VALIDATION_MIN_SAMPLES = 10;
export const VALIDATION_MIN_SPAN_DEG = { j1: 60, j2: 30, j3: 30, j4: 60 } as const;
/**
 * Compare FK of the solver with controller (joints → pose) pairs given in CONTROLLER coordinates with User 0 / Tool 0 (flange).
 * Tolerances default to 1 mm / 0.5°. The application cannot know where the numbers come from: only data read from a real
 * controller (GetAngle/GetPose), independently of this model, means anything.
 */
export function validateAgainstDataset(rows: ReferenceRow[], opts: { tool?: ToolOffset; pose?: ControllerPoseAdapter; tolMm?: number; tolDeg?: number } = {}): DatasetReport {
  if (!rows.length) return { status: 'Controller Validation Pending', n: 0, maxPosErrMm: 0, rmsPosErrMm: 0, maxRErrDeg: 0, note: 'Chưa có dữ liệu đo từ controller thật.' };
  const tolMm = opts.tolMm ?? 1, tolDeg = opts.tolDeg ?? 0.5; let max = 0, sq = 0, maxR = 0, worst = 0, outside = 0; const sum: [number, number, number] = [0, 0, 0];
  rows.forEach((r, i) => {
    const joints = { j1: r.j1, j2: r.j2, j3: r.j3, j4: r.j4 };
    if (validateLimits(joints).length) outside++;
    const model = basePoseToController(forwardKinematics(joints, opts.tool ?? { x: 0, y: 0, z: -MG400_FLANGE_BELOW_J4_MM }), opts.pose ?? MG400_GUIDE_POSE_ADAPTER);
    const e = Math.hypot(model.x - r.x, model.y - r.y, model.z - r.z); const dr = Math.abs(((((model.r - r.r) % 360) + 540) % 360) - 180);
    sum[0] += r.x - model.x; sum[1] += r.y - model.y; sum[2] += r.z - model.z;
    sq += e * e; if (e > max) { max = e; worst = i; } if (dr > maxR) maxR = dr;
  });
  const ok = max <= tolMm && maxR <= tolDeg;
  const thin = rows.length < VALIDATION_MIN_SAMPLES || (['j1', 'j2', 'j3', 'j4'] as const).some((k) => Math.max(...rows.map((r) => r[k])) - Math.min(...rows.map((r) => r[k])) < VALIDATION_MIN_SPAN_DEG[k]);
  const status: ValidationStatus = !ok ? 'Controller Validation Failed' : thin ? 'Controller Validation Pending' : 'Controller Validated';
  const note = (!ok ? 'FK lệch so với dữ liệu: kiểm tra hệ User/Tool, mặt bích, quy ước R — KHÔNG nới giới hạn khớp hay đổi chiều dài link.'
    : thin ? `Khớp trên mẫu đã nhập nhưng chưa đủ để kết luận (cần ≥ ${VALIDATION_MIN_SAMPLES} mẫu trải rộng: J1 ≥ ${VALIDATION_MIN_SPAN_DEG.j1}°, J2/J3 ≥ ${VALIDATION_MIN_SPAN_DEG.j2}°, J4 ≥ ${VALIDATION_MIN_SPAN_DEG.j4}°).`
      : `FK khớp dữ liệu trong ${tolMm} mm / ${tolDeg}° (${rows.length} mẫu). Chỉ có giá trị nếu dữ liệu đo độc lập từ controller thật.`)
    + (outside ? ` ${outside} mẫu có khớp ngoài giới hạn đang dùng.` : '');
  return { status, n: rows.length, maxPosErrMm: max, rmsPosErrMm: Math.sqrt(sq / rows.length), maxRErrDeg: maxR, worst: { index: worst, errMm: max }, meanOffsetMm: sum.map((v) => v / rows.length) as [number, number, number], note };
}
