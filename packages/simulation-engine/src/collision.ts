import { mat4, type Mat4, type Vec3 } from '@iss/core';
import { linkPoints, MG400_END_ENVELOPE_BELOW_J4_MM as END, type Joints4 } from '@iss/kinematics-engine';
import { getRapier } from './rapier';
import { StaticTree, overlaps, transformAabb, unionAabb, type Aabb } from './broadphase';

/** Collision groups (bit flags). SENSOR never collides. */
export const G = { STATIC: 1, ROBOT: 2, DEVICE: 4, PRODUCT: 8, TOOL: 16, SENSOR: 32 } as const;
export type ColliderShapeSpec =
  | { kind: 'box'; size: Vec3 }
  | { kind: 'sphere'; r: number }
  | { kind: 'capsule'; r: number; length: number } // axis = local X, `length` = cylindrical part
  | { kind: 'cylinder'; r: number; h: number }      // axis = local Z
  | { kind: 'hull'; points: number[] }              // flat xyz
  | { kind: 'mesh'; vertices: number[]; indices: number[] }
  | { kind: 'compound'; parts: { shape: ColliderShapeSpec; local: Mat4 }[] };
export interface Collider {
  id: string; owner: string; link: string; name: string; shape: ColliderShapeSpec; group: number; mask: number;
  /** Never moves while this engine exists: indexed once, and static–static pairs are evaluated once. */
  static?: boolean;
  /** Owner this collider is rigidly attached to right now (grasped / being grasped): that contact is legitimate. */
  attachedTo?: string;
  /** A product currently carried by a gripper (only then are product–product contacts collisions). */
  held?: boolean;
}
export interface CollisionHit { a: { id: string; owner: string; link: string; name: string }; b: { id: string; owner: string; link: string; name: string }; depthMm: number; point: Vec3; /** both colliders are fixed scenery: reported, but no program can cause or avoid it */ fixed?: boolean }
export type CollisionMode = 'disabled' | 'warn' | 'pause' | 'stop';

type RShape = InstanceType<ReturnType<typeof getRapier>['Shape']>;
export interface Built { shape: RShape; local: Mat4; radius: number }
const rotX90: Mat4 = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1]; // Z-axis shapes -> Rapier's Y-axis shapes
const rotY90: Mat4 = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1]; // X-axis capsule -> Y axis (rotate about Z: x->y)
const rotZ90: Mat4 = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
void rotY90;

/** Build a Rapier shape (+ local correction transform + bounding radius) for a collider spec. */
export function buildShapes(spec: ColliderShapeSpec): Built[] { return build(spec); }
function build(spec: ColliderShapeSpec): Built[] {
  const R = getRapier();
  switch (spec.kind) {
    case 'box': return [{ shape: new R.Cuboid(spec.size[0] / 2, spec.size[1] / 2, spec.size[2] / 2), local: mat4.identity(), radius: Math.hypot(...spec.size) / 2 }];
    case 'sphere': return [{ shape: new R.Ball(spec.r), local: mat4.identity(), radius: spec.r }];
    case 'capsule': return [{ shape: new R.Capsule(spec.length / 2, spec.r), local: rotZ90, radius: spec.length / 2 + spec.r }];
    case 'cylinder': return [{ shape: new R.Cylinder(spec.h / 2, spec.r), local: rotX90, radius: Math.hypot(spec.h / 2, spec.r) }];
    case 'hull': { const s = new R.ConvexPolyhedron(new Float32Array(spec.points), null); let rr = 0; for (let i = 0; i < spec.points.length; i += 3) rr = Math.max(rr, Math.hypot(spec.points[i]!, spec.points[i + 1]!, spec.points[i + 2]!)); return [{ shape: s as RShape, local: mat4.identity(), radius: rr }]; }
    case 'mesh': { let rr = 0; for (let i = 0; i < spec.vertices.length; i += 3) rr = Math.max(rr, Math.hypot(spec.vertices[i]!, spec.vertices[i + 1]!, spec.vertices[i + 2]!)); return [{ shape: new R.TriMesh(new Float32Array(spec.vertices), new Uint32Array(spec.indices)), local: mat4.identity(), radius: rr }]; }
    case 'compound': return spec.parts.flatMap((p) => build(p.shape).map((b) => ({ ...b, local: mat4.multiply(p.local, b.local), radius: b.radius + Math.hypot(p.local[12]!, p.local[13]!, p.local[14]!) })));
  }
}
const asRot = (m: Mat4) => { const q = mat4.toQuat(m); return { x: q[0], y: q[1], z: q[2], w: q[3] }; };
const asVec = (m: Mat4) => ({ x: m[12]!, y: m[13]!, z: m[14]! });

/** Local-frame bounding box of a collider shape. */
export function shapeAabb(spec: ColliderShapeSpec): Aabb {
  switch (spec.kind) {
    case 'box': return { c: [0, 0, 0], h: [spec.size[0] / 2, spec.size[1] / 2, spec.size[2] / 2] };
    case 'sphere': return { c: [0, 0, 0], h: [spec.r, spec.r, spec.r] };
    case 'capsule': return { c: [0, 0, 0], h: [spec.length / 2 + spec.r, spec.r, spec.r] };
    case 'cylinder': return { c: [0, 0, 0], h: [spec.r, spec.r, spec.h / 2] };
    case 'hull': case 'mesh': { const p = spec.kind === 'hull' ? spec.points : spec.vertices; return unionAabb(Array.from({ length: p.length / 3 }, (_, i) => ({ c: [p[3 * i]!, p[3 * i + 1]!, p[3 * i + 2]!] as Vec3, h: [0, 0, 0] as Vec3 }))); }
    case 'compound': return unionAabb(spec.parts.map((x) => transformAabb(shapeAabb(x.shape), x.local)));
  }
}

type Entry = Collider & { seq: number; built?: Built[]; local?: Aabb };
interface Posed { c: Entry; pose: Mat4; box: Aabb }
interface Found { a: number; b: number; hit: CollisionHit }
/**
 * Collision Engine: visual meshes are NEVER used implicitly — only the explicit simple colliders registered here.
 * Broad phase = a tree over static colliders + sort-and-sweep over moving ones; narrow phase = Rapier shape-vs-shape queries.
 * Limits: DISCRETE sampling (no continuous collision detection): thin obstacles can be missed between samples.
 * This is a simulation aid, NOT a certified safety system.
 */
export class CollisionEngine {
  private colliders = new Map<string, Entry>();
  private allowed = new Set<string>(); private allowedOwners = new Set<string>(); private selfAllowed = new Set<string>();
  private seq = 0; private version = 0;
  private fixed: { version: number; poses: Mat4[]; ids: string[]; tree: StaticTree<Posed>; hits: Found[] } | null = null;
  touchToleranceMm = 0.5;
  add(c: Collider): void { this.colliders.set(c.id, { ...c, seq: this.seq++ }); this.version++; }
  remove(id: string): void { if (this.colliders.delete(id)) this.version++; }
  has(id: string): boolean { return this.colliders.has(id); }
  get size(): number { return this.colliders.size; }
  list(): Collider[] { return [...this.colliders.values()]; }
  /** Change the run-time relationship of a MOVING collider (grasp / release). */
  setState(id: string, s: { mask?: number; attachedTo?: string; held?: boolean }): void { const c = this.colliders.get(id); if (c) Object.assign(c, s); }
  private key(a: string, b: string) { return a < b ? `${a}|${b}` : `${b}|${a}`; }
  /** Collision Matrix: this pair of colliders may touch (mechanical joint, resting contact, held product…). */
  allowPair(a: string, b: string): void { this.allowed.add(this.key(a, b)); this.version++; }
  /** Whole owners may touch each other. */
  allowOwners(a: string, b: string): void { this.allowedOwners.add(this.key(a, b)); this.version++; }
  /** Parts of one owner never collide with each other (used for mesh-bound robots, whose link boxes overlap by construction). */
  allowSelf(owner: string): void { this.selfAllowed.add(owner); this.version++; }
  isAllowed(a: Collider, b: Collider): boolean { return (a.owner === b.owner && this.selfAllowed.has(a.owner)) || a.attachedTo === b.owner || b.attachedTo === a.owner || this.allowed.has(this.key(a.id, b.id)) || (a.owner !== b.owner && this.allowedOwners.has(this.key(a.owner, b.owner))); }
  clear(): void { this.colliders.clear(); this.allowed.clear(); this.allowedOwners.clear(); this.version++; this.fixed = null; }

  private built(c: Entry): Built[] { return (c.built ??= build(c.shape)); }
  private posed(c: Entry, pose: Mat4): Posed { return { c, pose, box: transformAabb((c.local ??= shapeAabb(c.shape)), pose) }; }

  /** Filter, matrix and narrow phase for one candidate pair; `a` is the one registered first. */
  private test(x: Posed, y: Posed, margin: number): Found | null {
    const [p, q] = x.c.seq < y.c.seq ? [x, y] : [y, x]; const a = p.c, b = q.c;
    if (a.owner === b.owner && a.link === b.link) return null;
    if (!((a.group & b.mask) && (b.group & a.mask))) return null; // collision filter
    if (a.group === G.PRODUCT && b.group === G.PRODUCT && !a.held && !b.held) return null; // resting / stacked products
    if (this.isAllowed(a, b)) return null; // collision matrix
    let best: { depth: number; point: Vec3 } | null = null;
    for (const s of this.built(a)) for (const t of this.built(b)) {
      const ws = mat4.multiply(p.pose, s.local), wt = mat4.multiply(q.pose, t.local);
      const ct = s.shape.contactShape(asVec(ws), asRot(ws), t.shape, asVec(wt), asRot(wt), margin);
      if (!ct) continue; const depth = -ct.distance;
      if (depth > this.touchToleranceMm && (!best || depth > best.depth)) best = { depth, point: [(ct.point1.x + ct.point2.x) / 2, (ct.point1.y + ct.point2.y) / 2, (ct.point1.z + ct.point2.z) / 2] };
    }
    return best && { a: a.seq, b: b.seq, hit: { a: { id: a.id, owner: a.owner, link: a.link, name: a.name }, b: { id: b.id, owner: b.owner, link: b.link, name: b.name }, depthMm: best.depth, point: best.point } };
  }

  /** (Re)build the static index only when the registry or a static pose changed. */
  private staticIndex(statics: Entry[], poses: Map<string, Mat4>) {
    const f = this.fixed;
    if (f && f.version === this.version && f.ids.length === statics.length && statics.every((c, i) => f.ids[i] === c.id && f.poses[i] === poses.get(c.id))) return f;
    const posed = statics.map((c) => this.posed(c, poses.get(c.id)!));
    const tree = new StaticTree(posed.map((p) => ({ box: p.box, value: p }))); const hits: Found[] = [];
    for (const p of posed) tree.query(p.box, 0, (q) => { if (q.c.seq <= p.c.seq) return; const h = this.test(p, q, 0); if (h) { h.hit.fixed = true; hits.push(h); } });
    return (this.fixed = { version: this.version, poses: statics.map((c) => poses.get(c.id)!), ids: statics.map((c) => c.id), tree, hits });
  }

  /** Check every colliding-eligible pair for the given world poses. Missing poses are skipped. */
  check(poses: Map<string, Mat4>, opts: { only?: (c: Collider) => boolean; marginMm?: number } = {}): CollisionHit[] {
    const margin = opts.marginMm ?? 0; const only = opts.only;
    const statics: Entry[] = []; const moving: Posed[] = [];
    for (const c of this.colliders.values()) { const pose = poses.get(c.id); if (!pose) continue; if (c.static) statics.push(c); else moving.push(this.posed(c, pose)); }
    const index = this.staticIndex(statics, poses); const found: Found[] = [];
    const consider = (x: Posed, y: Posed) => { if (only && !only(x.c) && !only(y.c)) return; const h = this.test(x, y, margin); if (h) found.push(h); };
    for (const m of moving) index.tree.query(m.box, margin, (s) => consider(m, s));
    moving.sort((x, y) => x.box.c[0] - x.box.h[0] - (y.box.c[0] - y.box.h[0]));
    for (let i = 0; i < moving.length; i++) {
      const x = moving[i]!; const end = x.box.c[0] + x.box.h[0] + margin;
      for (let k = i + 1; k < moving.length; k++) { const y = moving[k]!; if (y.box.c[0] - y.box.h[0] > end) break; if (overlaps(x.box, y.box, margin)) consider(x, y); }
    }
    for (const h of index.hits) if (!only || only(this.colliders.get(h.hit.a.id)!) || only(this.colliders.get(h.hit.b.id)!)) found.push(h);
    return found.sort((x, y) => x.a - y.a || x.b - y.b).map((x) => x.hit);
  }
  /** Minimum distance between two colliders (mm); negative = penetration. Searches up to `rangeMm`. */
  distance(poses: Map<string, Mat4>, idA: string, idB: string, rangeMm = 500): number | null {
    const a = this.colliders.get(idA), b = this.colliders.get(idB); if (!a || !b) return null; const pa = poses.get(idA), pb = poses.get(idB); if (!pa || !pb) return null;
    let best: number | null = null;
    for (const x of this.built(a)) for (const y of this.built(b)) { const wx = mat4.multiply(pa, x.local), wy = mat4.multiply(pb, y.local); const ct = x.shape.contactShape(asVec(wx), asRot(wx), y.shape, asVec(wy), asRot(wy), rangeMm); if (ct && (best === null || ct.distance < best)) best = ct.distance; }
    return best;
  }
}

// ---------- MG400 collision model (conservative boxes/cylinders from the official link meshes' bounding boxes) ----------
export const MG400_LINKS = ['base', 'shoulder', 'upper', 'forearm', 'wrist', 'flange'] as const;
const basis = (o: Vec3, x: Vec3, y: Vec3): Mat4 => { const z: Vec3 = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]]; return [x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, o[0], o[1], o[2], 1]; };
/** Collider specs in the robot's own link frames. Sizes from link*.STL bounding boxes (mm): base ⌀190×113, link1 ≈ ⌀150×152, link2_1 ≈ 185×76×40, link3_1 ≈ 233 long, link4_1 ≈ 100×50×86, link5 ⌀40×85. */
export function mg400ColliderSpecs(ownerId: string, group = G.ROBOT): Collider[] {
  const mask = G.STATIC | G.DEVICE | G.PRODUCT | G.ROBOT | G.TOOL;
  const mk = (link: string, name: string, shape: ColliderShapeSpec): Collider => ({ id: `${ownerId}#${link}`, owner: ownerId, link, name, shape, group, mask });
  return [
    mk('base', 'Đế robot', { kind: 'cylinder', r: 95, h: 113 }), mk('shoulder', 'Thân vai (J1)', { kind: 'cylinder', r: 75, h: 152 }),
    mk('upper', 'Tay trên (link2)', { kind: 'box', size: [205, 40, 76] }), mk('forearm', 'Cẳng tay (link3)', { kind: 'box', size: [233, 30, 60] }),
    mk('wrist', 'Cổ tay (link4)', { kind: 'box', size: [100, 50, 86] }), mk('flange', 'Mặt bích (link5)', { kind: 'cylinder', r: 20, h: END }),
  ];
}
/** Adjacent links of the same arm always touch mechanically → excluded from self-collision. */
export function allowMg400Adjacency(engine: CollisionEngine, ownerId: string): void {
  const L = MG400_LINKS; for (let i = 0; i < L.length - 1; i++) engine.allowPair(`${ownerId}#${L[i]}`, `${ownerId}#${L[i + 1]}`);
  engine.allowPair(`${ownerId}#base`, `${ownerId}#upper`); engine.allowPair(`${ownerId}#shoulder`, `${ownerId}#forearm`);
}
/** World poses of the 6 link colliders for given joint angles, robot base matrix `M`. Z-axis cylinders use local Z as axis. */
export function mg400ColliderPoses(ownerId: string, j: Joints4, M: Mat4): Map<string, Mat4> {
  const p = linkPoints(j); const c = Math.cos(p.q1), s = Math.sin(p.q1); const lat: Vec3 = [-s, c, 0];
  const dir = (d: [number, number]): Vec3 => [d[0] * c, d[0] * s, d[1]];
  const mid = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const along = (o: Vec3, d: Vec3, t: number): Vec3 => [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
  const ud = dir(p.upper), fd = dir(p.fore); const out = new Map<string, Mat4>(); const put = (link: string, m: Mat4) => out.set(`${ownerId}#${link}`, mat4.multiply(M, m));
  put('base', mat4.fromTranslation([-5, 0, 113 / 2])); put('shoulder', mat4.fromTranslation([-5, 0, 152 / 2]));
  put('upper', basis(mid(p.A, p.B), ud, lat)); // box length along arm
  put('forearm', basis(along(p.B, fd, (185 - 48) / 2), fd, lat));
  put('wrist', mat4.fromTranslation([p.C[0] + (88 - 11) / 2 * c, p.C[1] + (88 - 11) / 2 * s, p.C[2] + 2]));
  put('flange', mat4.fromTranslation([p.D[0], p.D[1], p.D[2] - END / 2]));
  return out;
}
