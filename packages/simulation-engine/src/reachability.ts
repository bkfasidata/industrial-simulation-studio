import { mat4, type Mat4 } from '@iss/core';
import { inverseKinematics, MG400_URDF_LIMITS_DEG, type CartesianPose, type IkSolution, type JointLimits4, type Joints4, type ToolOffset } from '@iss/kinematics-engine';
import type { Collider, CollisionEngine } from './collision';
import { mg400ColliderPoses } from './collision';

/**
 * Reachability classes (kept distinct on purpose):
 *  kinematic  — a geometric IK solution exists, joint limits IGNORED
 *  limits     — an IK solution exists INSIDE the joint limits
 *  orientation— as `limits`, for every requested tool orientation R
 *  collision  — as above and the robot links do not collide with the environment at that pose (pose check only, not the path)
 */
export type ReachStatus = 'ok' | 'near-limit' | 'near-singular' | 'limit-violation' | 'unreachable' | 'collision' | 'check';
export interface ReachOptions { tool?: ToolOffset; limits?: JointLimits4; orientations?: number[]; nearLimitDeg?: number; collision?: { engine: CollisionEngine; robotId: string; base: Mat4; env: Map<string, Mat4>; /** with a mounted tool / carried object: see Workcell.reachCollision */ posesAt?: (joints: number[]) => Map<string, Mat4>; moving?: (c: Collider) => boolean } }
export interface ReachResult { status: ReachStatus; kinematic: boolean; withinLimits: boolean; joints?: Joints4; minLimitMarginDeg?: number; nearSingular?: boolean; perOrientation?: { r: number; status: ReachStatus }[]; collidesWith?: string[] }

const margin = (j: Joints4, lim: JointLimits4): number => Math.min(...(['j1', 'j2', 'j3', 'j4'] as const).map((k) => Math.min(j[k] - lim[k].min, lim[k].max - j[k])));
function one(p: CartesianPose, o: ReachOptions): ReachResult {
  const limits = o.limits ?? MG400_URDF_LIMITS_DEG; const ik = inverseKinematics(p, { tool: o.tool, limits });
  const kin = ik.solutions.length > 0; if (!kin) return { status: 'unreachable', kinematic: false, withinLimits: false };
  const best: IkSolution | null = ik.best; if (!best) return { status: 'limit-violation', kinematic: true, withinLimits: false };
  const mg = margin(best.joints, limits); let status: ReachStatus = 'ok'; if (best.nearSingularity) status = 'near-singular'; else if (mg < (o.nearLimitDeg ?? 3)) status = 'near-limit';
  const res: ReachResult = { status, kinematic: true, withinLimits: true, joints: best.joints, minLimitMarginDeg: mg, nearSingular: best.nearSingularity };
  if (o.collision) {
    const { engine, robotId, base, env } = o.collision; const j = best.joints; let poses = o.collision.posesAt?.([j.j1, j.j2, j.j3, j.j4]);
    if (!poses) { poses = new Map(env); for (const [k, v] of mg400ColliderPoses(robotId, j, base)) poses.set(k, v); }
    const moving = o.collision.moving ?? ((c: Collider) => c.owner === robotId);
    const h = engine.check(poses, { only: moving }).filter((x) => !x.fixed);
    if (h.length) { const owners = new Set(engine.list().filter(moving).map((c) => c.owner)); res.status = 'collision'; res.collidesWith = [...new Set(h.map((x) => (owners.has(x.a.owner) ? x.b.owner : x.a.owner)))]; }
  }
  return res;
}
/** Classify a pose. With several tool orientations the point is `ok` only if ALL work; if only some do it is `check` (needs further verification). */
export function classifyPose(p: CartesianPose, o: ReachOptions = {}): ReachResult {
  const rs = o.orientations?.length ? o.orientations : [p.r]; if (rs.length === 1) return one({ ...p, r: rs[0]! }, o);
  const each = rs.map((r) => ({ r, ...one({ ...p, r }, o) })); const good = each.filter((e) => e.status === 'ok' || e.status === 'near-limit' || e.status === 'near-singular');
  const rank: ReachStatus[] = ['unreachable', 'limit-violation', 'collision', 'near-singular', 'near-limit', 'ok', 'check'];
  const worst = each.reduce((a, b) => (rank.indexOf(b.status) < rank.indexOf(a.status) ? b : a));
  const status: ReachStatus = good.length === each.length ? worst.status : good.length ? 'check' : worst.status;
  return { ...worst, status, perOrientation: each.map((e) => ({ r: e.r, status: e.status })) };
}
export interface WorkspacePoint { x: number; y: number; z: number; status: ReachStatus }
export interface WorkspaceGrid { min: [number, number, number]; max: [number, number, number]; stepMm: number }
export interface WorkspaceResult { points: WorkspacePoint[]; counts: Record<ReachStatus, number>; computeMs: number; cacheKey: string; layers: { kinematicOnly: number; withinLimits: number } }
const cache = new Map<string, WorkspaceResult>();
export const clearWorkspaceCache = () => cache.clear();
/**
 * Sample a regular grid in the ROBOT BASE frame (so moving/rotating the robot needs no recomputation unless collisions are on).
 * Async + chunked: yields to the event loop so the UI never freezes; cancellable through `signal.cancelled`.
 */
export async function sampleWorkspace(grid: WorkspaceGrid, o: ReachOptions & { key?: string; onProgress?: (f: number) => void; signal?: { cancelled: boolean }; keepStatuses?: ReachStatus[] } = {}): Promise<WorkspaceResult | null> {
  const key = JSON.stringify([grid, o.tool, o.limits ? 'custom' : 'urdf', o.orientations, o.nearLimitDeg, o.collision ? o.key ?? 'col' : 'nocol']); const hit = !o.collision || o.key ? cache.get(key) : undefined; if (hit) return hit;
  const t0 = performance.now(); const pts: WorkspacePoint[] = []; const counts: Record<ReachStatus, number> = { ok: 0, 'near-limit': 0, 'near-singular': 0, 'limit-violation': 0, unreachable: 0, collision: 0, check: 0 };
  let kinOnly = 0, within = 0; const nx = Math.floor((grid.max[0] - grid.min[0]) / grid.stepMm) + 1, ny = Math.floor((grid.max[1] - grid.min[1]) / grid.stepMm) + 1, nz = Math.floor((grid.max[2] - grid.min[2]) / grid.stepMm) + 1; const total = nx * ny * nz; let n = 0; let last = performance.now();
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) for (let k = 0; k < nz; k++) {
    const p = { x: grid.min[0] + i * grid.stepMm, y: grid.min[1] + j * grid.stepMm, z: grid.min[2] + k * grid.stepMm, r: o.orientations?.[0] ?? 0 };
    const r = classifyPose(p, o); counts[r.status]++; if (r.kinematic) kinOnly++; if (r.withinLimits) within++;
    if (r.status !== 'unreachable' && (!o.keepStatuses || o.keepStatuses.includes(r.status))) pts.push({ x: p.x, y: p.y, z: p.z, status: r.status });
    if (++n % 400 === 0 && performance.now() - last > 8) { if (o.signal?.cancelled) return null; o.onProgress?.(n / total); await new Promise((res) => setTimeout(res, 0)); last = performance.now(); }
  }
  const res: WorkspaceResult = { points: pts, counts, computeMs: performance.now() - t0, cacheKey: key, layers: { kinematicOnly: kinOnly, withinLimits: within } }; if (!o.collision || o.key) cache.set(key, res); o.onProgress?.(1); return res;
}
/** Slice of an already computed result (|coordinate − offset| ≤ step/2). */
export function sliceWorkspace(r: WorkspaceResult, plane: 'XY' | 'XZ' | 'YZ', offset: number, stepMm: number): WorkspacePoint[] {
  const ax = plane === 'XY' ? 'z' : plane === 'XZ' ? 'y' : 'x'; return r.points.filter((p) => Math.abs(p[ax] - offset) <= stepMm / 2);
}
export interface PointCheck { id: string; name: string; result: ReachResult }
export function checkTeachingPoints(points: { id: string; name: string; cartesian: number[] }[], o: ReachOptions): PointCheck[] {
  return points.map((p) => ({ id: p.id, name: p.name, result: classifyPose({ x: p.cartesian[0]!, y: p.cartesian[1]!, z: p.cartesian[2]!, r: p.cartesian[3]! }, o) }));
}
void mat4;
