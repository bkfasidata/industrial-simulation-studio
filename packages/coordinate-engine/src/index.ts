import { mat4, quat, type Mat4, type Quat, type Vec3 } from '@iss/core';

/** A frame is a rigid transform relative to its parent (`null` parent = World). Units: mm; rotation quaternion. */
export interface Frame { id: string; name: string; parentId: string | null; position: Vec3; rotation: Quat }
export type FrameKind = 'world' | 'robot-base' | 'tool' | 'user' | 'object-local';

export class FrameGraph {
  private frames = new Map<string, Frame>();
  upsert(f: Frame): void {
    const prev = this.frames.get(f.id);
    this.frames.set(f.id, { ...f });
    try { this.assertAcyclic(f.id); } catch (e) { if (prev) this.frames.set(f.id, prev); else this.frames.delete(f.id); throw e; }
  }
  remove(id: string): void {
    for (const f of this.frames.values()) if (f.parentId === id) throw new Error(`Frame ${id} is the parent of ${f.id}`);
    this.frames.delete(id);
  }
  get(id: string): Frame | undefined { return this.frames.get(id); }
  /** Matrix mapping points in frame `id` to World. `null` = World. */
  toWorld(id: string | null): Mat4 {
    let m = mat4.identity();
    let cur = id; const seen = new Set<string>();
    while (cur) {
      if (seen.has(cur)) throw new Error('Frame cycle');
      seen.add(cur);
      const f = this.frames.get(cur); if (!f) throw new Error(`Unknown frame ${cur}`);
      m = mat4.multiply(mat4.compose(f.position, f.rotation), m);
      cur = f.parentId;
    }
    return m;
  }
  /** Transform a point from frame `from` into frame `to` (reversible). */
  convertPoint(p: Vec3, from: string | null, to: string | null): Vec3 {
    return mat4.transformPoint(mat4.multiply(mat4.invertRigid(this.toWorld(to)), this.toWorld(from)), p);
  }
  /** Transform a rigid pose (matrix) between frames. */
  convertPose(m: Mat4, from: string | null, to: string | null): Mat4 {
    return mat4.multiply(mat4.multiply(mat4.invertRigid(this.toWorld(to)), this.toWorld(from)), m);
  }
  /** Convert a direction/jog increment (no translation). */
  convertVector(v: Vec3, from: string | null, to: string | null): Vec3 {
    const m = mat4.multiply(mat4.invertRigid(this.toWorld(to)), this.toWorld(from));
    return [m[0]! * v[0] + m[4]! * v[1] + m[8]! * v[2], m[1]! * v[0] + m[5]! * v[1] + m[9]! * v[2], m[2]! * v[0] + m[6]! * v[1] + m[10]! * v[2]];
  }
  list(): Frame[] { return [...this.frames.values()]; }
  private assertAcyclic(id: string): void { this.toWorld(id); }
}

export const yawFrame = (id: string, name: string, parentId: string | null, position: Vec3, yawDeg: number): Frame =>
  ({ id, name, parentId, position, rotation: quat.fromEulerDeg([0, 0, yawDeg]) });
