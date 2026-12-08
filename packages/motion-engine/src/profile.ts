/** Trapezoidal velocity profile (triangular if the distance is too short to reach vmax). */
export interface Profile { duration: number; at(t: number): number; distance: number }
export function trapezoid(distance: number, vmax: number, amax: number): Profile {
  const D = Math.abs(distance);
  if (D < 1e-12) return { duration: 0, at: () => 0, distance: 0 };
  if (vmax <= 0 || amax <= 0) throw new Error('vmax and amax must be > 0');
  const tAcc = vmax / amax;
  const dAcc = 0.5 * amax * tAcc * tAcc;
  let vPeak = vmax, ta = tAcc, tc = 0;
  if (2 * dAcc >= D) { ta = Math.sqrt(D / amax); vPeak = amax * ta; }
  else tc = (D - 2 * dAcc) / vmax;
  const T = 2 * ta + tc;
  const sign = Math.sign(distance);
  return {
    duration: T, distance: D,
    at(t: number) {
      const x = Math.min(Math.max(t, 0), T);
      let s: number;
      if (x < ta) s = 0.5 * amax * x * x;
      else if (x < ta + tc) s = 0.5 * amax * ta * ta + vPeak * (x - ta);
      else { const r = T - x; s = D - 0.5 * amax * r * r; }
      return sign * s;
    },
  };
}
