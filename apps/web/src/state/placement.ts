import { actions, useStore } from './store';

/**
 * Smart Snap: the height of the highest box-shaped object (table, platform …) whose footprint contains (x, y), else the floor (0).
 * Axis-aligned footprints only (rotation about Z is handled for yaw-rotated boxes), enough for tables and benches.
 */
export function surfaceZ(x: number, y: number, excludeId?: string): { z: number; on: string | null } {
  let best = { z: 0, on: null as string | null };
  for (const o of Object.values(useStore.getState().objects)) {
    if (o.id === excludeId || o.kind !== 'primitive' || o.primitive?.shape !== 'box' || o.parentId !== null) continue;
    const [sx, sy, sz] = o.primitive.size as [number, number, number]; const [qx, qy, qz, qw] = o.rotation; const yaw = Math.atan2(2 * (qw * qz + qx * qy), 1 - 2 * (qy * qy + qz * qz));
    const dx = x - o.position[0], dy = y - o.position[1]; const lx = dx * Math.cos(yaw) + dy * Math.sin(yaw), ly = -dx * Math.sin(yaw) + dy * Math.cos(yaw);
    if (Math.abs(lx) <= (sx * o.scale[0]) / 2 && Math.abs(ly) <= (sy * o.scale[1]) / 2) { const top = o.position[2] + (sz * o.scale[2]) / 2; if (top > best.z) best = { z: top, on: o.id }; }
  }
  return best;
}
/** Put a device's base on the surface under it. Robots, sensors and controllers have their origin on their base plane. */
export function snapToSurface(id: string): string {
  const o = useStore.getState().objects[id]; if (!o) return '';
  const s = surfaceZ(o.position[0], o.position[1], id); actions.setTransform(id, { position: [o.position[0], o.position[1], s.z] }, true);
  return s.on ? `Đặt lên mặt "${useStore.getState().objects[s.on]?.name}" (z = ${s.z} mm)` : 'Đặt xuống sàn (z = 0)';
}
