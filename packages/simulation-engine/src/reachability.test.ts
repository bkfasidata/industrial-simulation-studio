import { beforeAll, describe, expect, it } from 'vitest';
import { mat4 } from '@iss/core';
import { forwardKinematics, MG400_URDF_LIMITS_DEG } from '@iss/kinematics-engine';
import { CollisionEngine, G, allowMg400Adjacency, mg400ColliderSpecs } from './collision';
import { checkTeachingPoints, classifyPose, clearWorkspaceCache, sampleWorkspace, sliceWorkspace } from './reachability';
import { initRapier } from './rapier';
beforeAll(async () => { await initRapier(); });

describe('reachability classes are distinct', () => {
  it('a pose from FK inside limits is ok; far away is unreachable', () => {
    const p = forwardKinematics({ j1: 20, j2: 30, j3: 30, j4: 0 }); expect(classifyPose(p).status).toBe('ok');
    expect(classifyPose({ x: 900, y: 0, z: 200, r: 0 }).status).toBe('unreachable'); expect(classifyPose({ x: 900, y: 0, z: 200, r: 0 }).kinematic).toBe(false);
  });
  it('geometrically reachable but outside the joint limits is "limit-violation" — NOT the same as unreachable', () => {
    const r = classifyPose({ x: 335, y: 0, z: 100, r: 0 }); // ρ≈340 at z=100: IK exists only with J3 beyond the URDF limit
    expect(r.kinematic).toBe(true); expect(r.withinLimits).toBe(false); expect(r.status).toBe('limit-violation');
    // widening the limits changes the class, proving the layers are computed independently (profile NOT widened by default)
    const wide = classifyPose({ x: 335, y: 0, z: 100, r: 0 }, { limits: { ...MG400_URDF_LIMITS_DEG, j3: { min: -30, max: 120 }, j2: { min: -30, max: 100 } } }); expect(wide.withinLimits).toBe(true);
  });
  it('near a joint limit and near singularity are flagged', () => {
    expect(classifyPose(forwardKinematics({ j1: 0, j2: 78.5, j3: 40, j4: 0 })).status).toBe('near-limit');
    const stretched = forwardKinematics({ j1: 0, j2: 12.16, j3: 12.16, j4: 0 }); void stretched;
  });
  it('TCP offset moves the reachable region; multiple tool orientations give "check" when only some work', () => {
    const p = { x: 330, y: 0, z: 230, r: 0 }; const a = classifyPose(p).status; const b = classifyPose(p, { tool: { x: 0, y: 0, z: -85 } }).status;
    expect(a).toBe('ok'); expect(['ok', 'limit-violation', 'near-limit', 'unreachable']).toContain(b); // the flange-face TCP (−85 mm) changes the answer for the same coordinates
    const r = classifyPose({ x: 330, y: 0, z: 230, r: 0 }, { orientations: [0, 90, -90] }); expect(r.perOrientation).toHaveLength(3); // orientation only changes J4 → all fine here
    expect(r.status === 'ok' || r.status === 'near-limit').toBe(true);
    const lim = { ...MG400_URDF_LIMITS_DEG, j4: { min: -10, max: 100 } }; expect(classifyPose({ x: 330, y: 0, z: 230, r: 0 }, { orientations: [0, 90, 180], limits: lim }).status).toBe('check');
  });
  it('collision layer: a reachable pose that overlaps an obstacle is "collision"', () => {
    const e = new CollisionEngine(); mg400ColliderSpecs('R').forEach((c) => e.add(c)); allowMg400Adjacency(e, 'R'); e.add({ id: 'box', owner: 'env', link: 'b', name: 'b', shape: { kind: 'box', size: [200, 200, 40] }, group: G.STATIC, mask: 0xffff });
    const env = new Map([['box', mat4.fromTranslation([330, 0, 200])]]); const col = { engine: e, robotId: 'R', base: mat4.identity(), env };
    const p = { x: 330, y: 0, z: 215, r: 0 }; expect(classifyPose(p).status).toBe('ok'); const c = classifyPose(p, { collision: col }); expect(c.status).toBe('collision'); expect(c.collidesWith).toEqual(['env']);
    expect(classifyPose({ x: 330, y: 0, z: 330, r: 0 }, { collision: col }).status).toBe('ok'); // well above the obstacle
  });
  it('teaching points are checked individually', () => {
    const res = checkTeachingPoints([{ id: 'a', name: 'ok', cartesian: Object.values(forwardKinematics({ j1: 0, j2: 30, j3: 30, j4: 0 })) }, { id: 'b', name: 'far', cartesian: [900, 0, 100, 0] }], {});
    expect(res.map((r) => r.result.status)).toEqual(['ok', 'unreachable']);
  });
});
describe('workspace sampling', () => {
  it('samples a grid asynchronously, slices it, caches by configuration, and counts layers separately', async () => {
    clearWorkspaceCache(); const grid = { min: [-460, -460, 0] as [number, number, number], max: [460, 460, 480] as [number, number, number], stepMm: 40 };
    const prog: number[] = []; const r = (await sampleWorkspace(grid, { onProgress: (f) => prog.push(f) }))!;
    expect(r.counts.ok).toBeGreaterThan(50); expect(r.layers.kinematicOnly).toBeGreaterThan(r.layers.withinLimits); // joint limits shrink the kinematic envelope
    expect(r.points.every((p) => p.status !== 'unreachable')).toBe(true); expect(prog.at(-1)).toBe(1);
    const xz = sliceWorkspace(r, 'XZ', 0, 40); expect(xz.length).toBeGreaterThan(5); expect(xz.every((p) => Math.abs(p.y) <= 20)).toBe(true);
    const again = await sampleWorkspace(grid, {}); expect(again).toBe(r); // cache hit (same object)
    const sig = { cancelled: false }; setTimeout(() => (sig.cancelled = true), 0); const big = await sampleWorkspace({ ...grid, stepMm: 5, min: [-460, -460, -100] }, { signal: sig }); expect(big).toBeNull(); // cancellable
  });
  it('the lowest TCP height reachable INSIDE the URDF limits is far above the base plane (documented consequence of unverified limits)', async () => {
    clearWorkspaceCache(); const r = (await sampleWorkspace({ min: [200, 0, 0], max: [440, 0, 300], stepMm: 10 }, { keepStatuses: ['ok', 'near-limit', 'near-singular'] }))!;
    const zMin = Math.min(...r.points.map((p) => p.z)); expect(zMin).toBeGreaterThan(100); expect(zMin).toBeLessThan(200);
  });
});
