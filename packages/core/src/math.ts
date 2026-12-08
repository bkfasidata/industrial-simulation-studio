export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number]; // x,y,z,w
/** Column-major 4x4, same layout as three.js Matrix4.elements. */
export type Mat4 = number[];

export const v3 = {
  add: (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  len: (a: Vec3): number => Math.hypot(a[0], a[1], a[2]),
  dist: (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
  lerp: (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
};

export const mat4 = {
  identity: (): Mat4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
  multiply(a: Mat4, b: Mat4): Mat4 {
    const o = new Array<number>(16).fill(0);
    for (let c = 0; c < 4; c++)
      for (let r = 0; r < 4; r++) {
        let s = 0;
        for (let k = 0; k < 4; k++) s += a[k * 4 + r]! * b[c * 4 + k]!;
        o[c * 4 + r] = s;
      }
    return o;
  },
  fromTranslation: (t: Vec3): Mat4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, t[0], t[1], t[2], 1],
  fromQuat(q: Quat): Mat4 {
    const [x, y, z, w] = q;
    return [
      1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
      2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
      2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
      0, 0, 0, 1,
    ];
  },
  compose(t: Vec3, q: Quat): Mat4 {
    const m = mat4.fromQuat(q);
    m[12] = t[0]; m[13] = t[1]; m[14] = t[2];
    return m;
  },
  /** Inverse for rigid (rotation+translation) transforms only. */
  invertRigid(m: Mat4): Mat4 {
    const r = (c: number, rr: number) => m[c * 4 + rr]!;
    const o = mat4.identity();
    for (let c = 0; c < 3; c++) for (let rr = 0; rr < 3; rr++) o[c * 4 + rr] = r(rr, c);
    const t: Vec3 = [m[12]!, m[13]!, m[14]!];
    for (let rr = 0; rr < 3; rr++) o[12 + rr] = -(o[rr]! * t[0] + o[4 + rr]! * t[1] + o[8 + rr]! * t[2]);
    return o;
  },
  transformPoint(m: Mat4, p: Vec3): Vec3 {
    return [
      m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!,
      m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!,
      m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2] + m[14]!,
    ];
  },
  position: (m: Mat4): Vec3 => [m[12]!, m[13]!, m[14]!],
  toQuat(m: Mat4): Quat {
    const m11 = m[0]!, m12 = m[4]!, m13 = m[8]!, m21 = m[1]!, m22 = m[5]!, m23 = m[9]!, m31 = m[2]!, m32 = m[6]!, m33 = m[10]!;
    const tr = m11 + m22 + m33;
    let q: Quat;
    if (tr > 0) { const s = 0.5 / Math.sqrt(tr + 1); q = [(m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25 / s]; }
    else if (m11 > m22 && m11 > m33) { const s = 2 * Math.sqrt(1 + m11 - m22 - m33); q = [0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s]; }
    else if (m22 > m33) { const s = 2 * Math.sqrt(1 + m22 - m11 - m33); q = [(m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s]; }
    else { const s = 2 * Math.sqrt(1 + m33 - m11 - m22); q = [(m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s]; }
    return q;
  },
};

export const quat = {
  identity: (): Quat => [0, 0, 0, 1],
  fromAxisAngleRad(axis: Vec3, rad: number): Quat {
    const l = v3.len(axis) || 1;
    const s = Math.sin(rad / 2) / l;
    return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(rad / 2)];
  },
  multiply(a: Quat, b: Quat): Quat {
    return [
      a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
      a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
      a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ];
  },
  /** Intrinsic ZYX Euler in DEGREES: [roll(X), pitch(Y), yaw(Z)] -> quaternion. R = Rz(yaw)·Ry(pitch)·Rx(roll). */
  fromEulerDeg(rollPitchYaw: Vec3): Quat {
    const [rx, ry, rz] = rollPitchYaw.map((d) => (d * Math.PI) / 360) as Vec3;
    const [cx, sx, cy, sy, cz, sz] = [Math.cos(rx), Math.sin(rx), Math.cos(ry), Math.sin(ry), Math.cos(rz), Math.sin(rz)] as const;
    return [
      sx * cy * cz - cx * sy * sz,
      cx * sy * cz + sx * cy * sz,
      cx * cy * sz - sx * sy * cz,
      cx * cy * cz + sx * sy * sz,
    ];
  },
  toEulerDeg(q: Quat): Vec3 {
    const [x, y, z, w] = q;
    const sinr = 2 * (w * x + y * z), cosr = 1 - 2 * (x * x + y * y);
    const sinp = Math.max(-1, Math.min(1, 2 * (w * y - z * x)));
    const siny = 2 * (w * z + x * y), cosy = 1 - 2 * (y * y + z * z);
    return [(Math.atan2(sinr, cosr) * 180) / Math.PI, (Math.asin(sinp) * 180) / Math.PI, (Math.atan2(siny, cosy) * 180) / Math.PI];
  },
};

export const normalizeAngleRad = (a: number): number => {
  const t = Math.atan2(Math.sin(a), Math.cos(a));
  return t;
};
export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
