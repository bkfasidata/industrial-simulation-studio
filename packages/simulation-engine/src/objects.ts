import type { Vec3 } from '@iss/core';

export type Owner = { kind: 'free' } | { kind: 'conveyor'; id: string } | { kind: 'gripper'; id: string };
export interface WorldObject {
  id: string; name: string; pos: Vec3; yaw: number; size: Vec3; graspable: boolean; owner: Owner;
  initial: { pos: Vec3; yaw: number };
  /** Centre of the object relative to its scene origin, in the object's own frame (CAD workpieces rarely have the origin at the centre). */
  originOffset?: Vec3;
  /** Set while held: pose of the object in the holder's frame when grasped. */
  held?: { offset: Vec3; yawOffset: number };
  /** Full orientation + velocity: only filled in Hybrid Physics Mode (products can tumble). */
  rot?: [number, number, number, number]; vel?: Vec3; physics?: { massKg?: number; friction?: number; restitution?: number };
}
/**
 * Object Interaction Engine — KINEMATIC rules only (no contact, gravity, friction or grip force).
 * Ownership is exclusive: an object is free, on one conveyor, or held by one gripper.
 */
export class ObjectWorld {
  readonly objects = new Map<string, WorldObject>();
  onAdd?: (o: WorldObject) => void;
  add(o: Omit<WorldObject, 'owner' | 'initial'>): WorldObject { const w: WorldObject = { ...o, owner: { kind: 'free' }, initial: { pos: [...o.pos], yaw: o.yaw } }; this.objects.set(o.id, w); this.onAdd?.(w); return w; }
  reset(): void { for (const o of this.objects.values()) { o.pos = [...o.initial.pos]; o.yaw = o.initial.yaw; o.owner = { kind: 'free' }; delete o.held; } }
  /** Nearest graspable, non-held object whose box (grown by `radius`) contains the tip point. */
  findGraspable(tip: Vec3, radius: number): WorldObject | null {
    let best: WorldObject | null = null; let bd = Infinity;
    for (const o of this.objects.values()) {
      if (!o.graspable || o.owner.kind === 'gripper') continue;
      const d = [Math.abs(tip[0] - o.pos[0]) - (o.size[0] / 2 + radius), Math.abs(tip[1] - o.pos[1]) - (o.size[1] / 2 + radius), Math.abs(tip[2] - o.pos[2]) - (o.size[2] / 2 + radius)];
      if (d[0]! <= 0 && d[1]! <= 0 && d[2]! <= 0) { const dist = Math.hypot(tip[0] - o.pos[0], tip[1] - o.pos[1], tip[2] - o.pos[2]); if (dist < bd) { bd = dist; best = o; } }
    }
    return best;
  }
  attach(o: WorldObject, gripperId: string, tip: Vec3, yaw: number): boolean {
    if (o.owner.kind === 'gripper') return false; // exclusive ownership
    const dx = o.pos[0] - tip[0], dy = o.pos[1] - tip[1], c = Math.cos(-yaw), s = Math.sin(-yaw);
    o.held = { offset: [dx * c - dy * s, dx * s + dy * c, o.pos[2] - tip[2]], yawOffset: o.yaw - yaw };
    o.owner = { kind: 'gripper', id: gripperId }; return true;
  }
  /** Release keeps the exact world transform. */
  detach(o: WorldObject): void { o.owner = { kind: 'free' }; delete o.held; }
  heldBy(gripperId: string): WorldObject | null { for (const o of this.objects.values()) if (o.owner.kind === 'gripper' && o.owner.id === gripperId) return o; return null; }
  followGripper(gripperId: string, tip: Vec3, yaw: number): void {
    const o = this.heldBy(gripperId); if (!o?.held) return; const c = Math.cos(yaw), s = Math.sin(yaw), h = o.held.offset;
    o.pos = [tip[0] + h[0] * c - h[1] * s, tip[1] + h[0] * s + h[1] * c, tip[2] + h[2]]; o.yaw = yaw + o.held.yawOffset;
  }
}
