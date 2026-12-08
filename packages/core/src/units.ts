/**
 * CONVENTIONS (see docs/ARCHITECTURE.md):
 *  - World: right-handed, Z up, X forward, Y left. Matches URDF/ROS and DOBOT MG400 base frame.
 *  - UI / project file / engine public API: millimetres, degrees, seconds.
 *  - Internal trig helpers are suffixed `Rad`. Conversion happens ONLY via the functions below.
 *  - Rotation is stored as quaternion [x,y,z,w]; Euler angles shown to users are intrinsic ZYX
 *    (yaw about Z, pitch about Y, roll about X), in degrees.
 *  - Positive joint rotation = right-hand rule about the joint axis. Prismatic: mm along axis.
 */
export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;
export const deg2rad = (d: number): number => d * DEG2RAD;
export const rad2deg = (r: number): number => r * RAD2DEG;
export const m2mm = (m: number): number => m * 1000;
export const mm2m = (mm: number): number => mm / 1000;
export const UNIT_SCALE_TO_MM: Record<'mm' | 'cm' | 'm' | 'in', number> = { mm: 1, cm: 10, m: 1000, in: 25.4 };
