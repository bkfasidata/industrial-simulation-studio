import type { Mat4, Vec3 } from '@iss/core';

/** Axis-aligned box as centre + half extents. */
export interface Aabb { c: Vec3; h: Vec3 }
export const overlaps = (a: Aabb, b: Aabb, slack = 0): boolean =>
  Math.abs(a.c[0] - b.c[0]) <= a.h[0] + b.h[0] + slack && Math.abs(a.c[1] - b.c[1]) <= a.h[1] + b.h[1] + slack && Math.abs(a.c[2] - b.c[2]) <= a.h[2] + b.h[2] + slack;
/** World box enclosing a local box placed with a rigid (column-major) matrix. */
export function transformAabb(b: Aabb, m: Mat4): Aabb {
  const c: Vec3 = [0, 0, 0], h: Vec3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    c[i] = m[12 + i]! + m[i]! * b.c[0] + m[4 + i]! * b.c[1] + m[8 + i]! * b.c[2];
    h[i] = Math.abs(m[i]!) * b.h[0] + Math.abs(m[4 + i]!) * b.h[1] + Math.abs(m[8 + i]!) * b.h[2];
  }
  return { c, h };
}
export function unionAabb(list: Aabb[]): Aabb {
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const b of list) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i]!, b.c[i]! - b.h[i]!); hi[i] = Math.max(hi[i]!, b.c[i]! + b.h[i]!); }
  return { c: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2], h: [(hi[0] - lo[0]) / 2, (hi[1] - lo[1]) / 2, (hi[2] - lo[2]) / 2] };
}

interface Node<T> { box: Aabb; items?: { box: Aabb; value: T }[]; left?: Node<T>; right?: Node<T> }
/** Bounding volume hierarchy over things that never move: built once, queried by every moving collider. */
export class StaticTree<T> {
  private root: Node<T> | null;
  constructor(items: { box: Aabb; value: T }[]) { this.root = items.length ? this.build(items) : null; }
  private build(items: { box: Aabb; value: T }[]): Node<T> {
    const box = unionAabb(items.map((i) => i.box));
    if (items.length <= 4) return { box, items };
    const axis = box.h[0] >= box.h[1] && box.h[0] >= box.h[2] ? 0 : box.h[1] >= box.h[2] ? 1 : 2;
    const sorted = [...items].sort((a, b) => a.box.c[axis]! - b.box.c[axis]!); const mid = sorted.length >> 1;
    return { box, left: this.build(sorted.slice(0, mid)), right: this.build(sorted.slice(mid)) };
  }
  query(q: Aabb, slack: number, visit: (value: T) => void): void {
    const walk = (n: Node<T>) => {
      if (!overlaps(n.box, q, slack)) return;
      if (n.items) { for (const i of n.items) if (overlaps(i.box, q, slack)) visit(i.value); return; }
      walk(n.left!); walk(n.right!);
    };
    if (this.root) walk(this.root);
  }
}
