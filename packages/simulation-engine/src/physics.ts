import { mat4, quat, type Mat4, type Vec3 } from '@iss/core';
import { G, buildShapes, type Collider } from './collision';
import type { WorldObject } from './objects';
import { getRapier } from './rapier';

/**
 * Hybrid physics (Rapier). Units: mm, s, kg-ish (gravity −9810 mm/s²).
 *  Static    : scene obstacles, floor, conveyor frame, end stops
 *  Kinematic : robot links, gripper, cylinder rods — driven by the KINEMATIC engine every tick (position-based)
 *  Dynamic   : products — gravity, contact, friction, restitution, CCD
 * A product held by a gripper is switched to kinematic (attachment) and returns to dynamic on release.
 * Stepped ONLY by the Simulation clock (fixed dt, optional substeps) — there is no second time loop.
 * Not modelled: grip force, suction pressure, deformation, soft contacts. Fixed constraints are replaced by kinematic attachment.
 */
export interface PhysicsProps { massKg: number; friction: number; restitution: number }
export const DEFAULT_PRODUCT_PROPS: PhysicsProps = { massKg: 0.1, friction: 0.6, restitution: 0.05 };
/** Merge user-set properties over the defaults WITHOUT letting `undefined` values erase them. */
export const productProps = (p?: Partial<PhysicsProps>): PhysicsProps => ({ ...DEFAULT_PRODUCT_PROPS, ...Object.fromEntries(Object.entries(p ?? {}).filter(([, v]) => typeof v === 'number' && Number.isFinite(v))) });
export interface PhysicsStats { bodies: number; dynamic: number; sleeping: number; colliders: number; lastStepMs: number }
type Body = import('@dimforge/rapier3d-compat').RigidBody;
const yawOf = (q: { x: number; y: number; z: number; w: number }) => Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z));
const bits = (membership: number, filter: number) => ((membership & 0xffff) << 16) | (filter & 0xffff);

export class PhysicsWorld {
  readonly R = getRapier(); readonly world: import('@dimforge/rapier3d-compat').World;
  private kin = new Map<string, Body>(); private prod = new Map<string, { body: Body; obj: WorldObject; held: boolean; colliders: import('@dimforge/rapier3d-compat').Collider[] }>();
  private beltVel = new Map<string, Vec3>(); lastStepMs = 0; substeps = 2; ccdSpeed = 3000; /* mm/s above which continuous collision detection is switched on */
  constructor(gravityMmPerS2 = 9810) { this.world = new this.R.World({ x: 0, y: 0, z: -gravityMmPerS2 }); const ip = this.world.integrationParameters; ip.lengthUnit = 1000; /* we work in mm: without this Rapier clamps speeds (≈400 mm/s) and mis-scales contact tolerances */
    ip.normalizedAllowedLinearError = 0.0001; ip.normalizedPredictionDistance = 0.0005; ip.numSolverIterations = 8; /* ≈0.1 mm penetration allowance, 0.5 mm contact prediction */ }

  private addColliders(body: Body, c: Collider, friction: number, restitution = 0, mass?: number, groups?: number) {
    return buildShapes(c.shape).map((b) => {
      const d = new this.R.ColliderDesc(b.shape).setTranslation(b.local[12]!, b.local[13]!, b.local[14]!); const q = mat4.toQuat(b.local); d.setRotation({ x: q[0], y: q[1], z: q[2], w: q[3] });
      d.setFriction(friction).setRestitution(restitution).setCollisionGroups(groups ?? bits(c.group, c.mask)); if (mass) d.setMass(mass / buildShapes(c.shape).length);
      return this.world.createCollider(d, body);
    });
  }
  private bodyDesc(kind: 'fixed' | 'kinematic' | 'dynamic', m: Mat4) {
    const q = mat4.toQuat(m); const D = this.R.RigidBodyDesc; const d = kind === 'fixed' ? D.fixed() : kind === 'kinematic' ? D.kinematicPositionBased() : D.dynamic();
    return d.setTranslation(m[12]!, m[13]!, m[14]!).setRotation({ x: q[0], y: q[1], z: q[2], w: q[3] });
  }
  addFixed(c: Collider, pose: Mat4, friction = 0.8): void { this.addColliders(this.world.createRigidBody(this.bodyDesc('fixed', pose)), c, friction); }
  addKinematic(c: Collider, pose: Mat4, friction = 0.8): void { const b = this.world.createRigidBody(this.bodyDesc('kinematic', pose)); this.addColliders(b, c, friction); this.kin.set(c.id, b); }
  addFloor(): void { this.world.createCollider(this.R.ColliderDesc.cuboid(5000, 5000, 50).setTranslation(0, 0, -50).setFriction(0.8).setCollisionGroups(bits(G.STATIC, 0xffff))); }
  addProduct(o: WorldObject, p: PhysicsProps = productProps(o.physics)): void {
    const d = this.bodyDesc('dynamic', mat4.compose(o.pos, quat.fromAxisAngleRad([0, 0, 1], o.yaw))).setCcdEnabled(false).setLinearDamping(0.02).setAngularDamping(0.5).setCanSleep(true);
    const body = this.world.createRigidBody(d); const col = { id: o.id, owner: o.id, link: 'body', name: o.name, shape: { kind: 'box' as const, size: o.size }, group: G.PRODUCT, mask: G.STATIC | G.ROBOT | G.DEVICE | G.TOOL | G.PRODUCT };
    const colliders = this.addColliders(body, col, p.friction, p.restitution, p.massKg); this.prod.set(o.id, { body, obj: o, held: false, colliders });
  }
  /** Spawned at run time (ProductSource). */
  hasProduct(id: string): boolean { return this.prod.has(id); }
  setKinematicPoses(poses: Map<string, Mat4>): void {
    for (const [id, b] of this.kin) { const m = poses.get(id); if (!m) continue; const q = mat4.toQuat(m); b.setNextKinematicTranslation({ x: m[12]!, y: m[13]!, z: m[14]! }); b.setNextKinematicRotation({ x: q[0], y: q[1], z: q[2], w: q[3] }); }
    for (const p of this.prod.values()) if (p.held) { p.body.setNextKinematicTranslation({ x: p.obj.pos[0], y: p.obj.pos[1], z: p.obj.pos[2] }); const q = quat.fromAxisAngleRad([0, 0, 1], p.obj.yaw); p.body.setNextKinematicRotation({ x: q[0], y: q[1], z: q[2], w: q[3] }); }
  }
  /** Gripper took the product: it stops being simulated as a free body. */
  attach(o: WorldObject): void { const p = this.prod.get(o.id); if (!p || p.held) return; p.held = true; p.body.setBodyType(this.R.RigidBodyType.KinematicPositionBased, true); p.colliders.forEach((c) => c.setCollisionGroups(0)); }
  /** Released: a FRESH dynamic body at the exact pose (re-creating it avoids stale kinematic/contact state in the solver); optional inherited velocity. */
  detach(o: WorldObject, vel: Vec3 = [0, 0, 0]): void {
    const p = this.prod.get(o.id); if (!p || !p.held) return; const props = productProps(o.physics);
    this.world.removeRigidBody(p.body); this.prod.delete(o.id); this.addProduct(o, props);
    const n = this.prod.get(o.id)!; n.body.setLinvel({ x: vel[0], y: vel[1], z: vel[2] }, true); n.body.wakeUp();

  }
  /** Conveyor transport: the belt surface velocity is applied to the products riding on it (kinematic assist; friction-only belts are unstable). */
  driveOnBelt(id: string, v: Vec3): void { this.beltVel.set(id, v); }
  step(dt: number): void {
    // CCD only for fast bodies: permanently-enabled CCD pinned released products against the kinematic gripper fingers (found by the pick/place test)
    for (const p of this.prod.values()) if (!p.held) { const v = p.body.linvel(); p.body.enableCcd(Math.hypot(v.x, v.y, v.z) > this.ccdSpeed); }
    const t0 = performance.now(); const n = this.substeps; this.world.timestep = dt / n;
    for (let s = 0; s < n; s++) {
      for (const [id, v] of this.beltVel) { const p = this.prod.get(id); if (!p || p.held) continue; const lv = p.body.linvel(); p.body.setLinvel({ x: v[0], y: v[1], z: lv.z }, true); }
      this.world.step();
    }
    this.beltVel.clear();
    for (const p of this.prod.values()) { if (p.held) continue; const t = p.body.translation(), r = p.body.rotation(); p.obj.pos = [t.x, t.y, t.z]; p.obj.yaw = yawOf(r); p.obj.rot = [r.x, r.y, r.z, r.w]; const v = p.body.linvel(); p.obj.vel = [v.x, v.y, v.z]; }
    this.lastStepMs = performance.now() - t0;
  }
  velocityOf(id: string): Vec3 { const v = this.prod.get(id)?.body.linvel(); return v ? [v.x, v.y, v.z] : [0, 0, 0]; }
  isSleeping(id: string): boolean { return this.prod.get(id)?.body.isSleeping() ?? false; }
  stats(): PhysicsStats { let dyn = 0, sleep = 0; for (const p of this.prod.values()) if (!p.held) { dyn++; if (p.body.isSleeping()) sleep++; } return { bodies: this.world.bodies.len(), dynamic: dyn, sleeping: sleep, colliders: this.world.colliders.len(), lastStepMs: this.lastStepMs }; }
  free(): void { this.world.free(); }
}
