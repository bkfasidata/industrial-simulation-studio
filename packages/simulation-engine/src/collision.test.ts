import { beforeAll, describe, expect, it } from 'vitest';
import { mat4 } from '@iss/core';
import { allowMg400Adjacency, CollisionEngine, G, mg400ColliderPoses, mg400ColliderSpecs } from './collision';
import { initRapier } from './rapier';

beforeAll(async () => { await initRapier(); });
const box = (id: string, owner: string, size: [number, number, number], group: number = G.STATIC): Parameters<CollisionEngine['add']>[0] => ({ id, owner, link: id, name: id, shape: { kind: 'box', size }, group, mask: 0xffff });
const at = (x: number, y: number, z: number) => mat4.fromTranslation([x, y, z]);

describe('CollisionEngine primitives', () => {
  it('overlap / separation / touching tolerance for every shape kind', () => {
    const e = new CollisionEngine();
    e.add(box('A', 'a', [100, 100, 100])); e.add({ id: 'S', owner: 's', link: 's', name: 's', shape: { kind: 'sphere', r: 30 }, group: G.PRODUCT, mask: 0xffff });
    e.add({ id: 'C', owner: 'c', link: 'c', name: 'c', shape: { kind: 'capsule', r: 10, length: 100 }, group: G.ROBOT, mask: 0xffff }); e.add({ id: 'Y', owner: 'y', link: 'y', name: 'y', shape: { kind: 'cylinder', r: 20, h: 60 }, group: G.DEVICE, mask: 0xffff });
    const poses = new Map([['A', at(0, 0, 0)], ['S', at(70, 0, 0)], ['C', at(300, 0, 0)], ['Y', at(0, 0, 100)]]); // S penetrates A by 10 mm; C far; Y sits on top of A (30 mm into it? top 50, cylinder spans 70..130 → 0 pen)
    const hits = e.check(poses); const names = hits.map((h) => [h.a.id, h.b.id].sort().join('-'));
    expect(names).toEqual(['A-S']); expect(hits[0]!.depthMm).toBeCloseTo(10, 3);
    poses.set('S', at(80.2, 0, 0)); expect(e.check(poses)).toHaveLength(0); // 0.2 mm touching → below touch tolerance
    poses.set('C', at(0, 0, 45)); expect(e.check(poses).map((h) => h.a.id + h.b.id).join()).toMatch(/C/); // capsule now inside A
  });
  it('convex hull, triangle mesh and compound colliders', () => {
    const e = new CollisionEngine(); const cube = [-10, -10, -10, 10, -10, -10, 10, 10, -10, -10, 10, -10, -10, -10, 10, 10, -10, 10, 10, 10, 10, -10, 10, 10];
    e.add({ id: 'H', owner: 'h', link: 'h', name: 'hull', shape: { kind: 'hull', points: cube }, group: G.PRODUCT, mask: 0xffff });
    e.add({ id: 'K', owner: 'k', link: 'k', name: 'comp', shape: { kind: 'compound', parts: [{ shape: { kind: 'box', size: [20, 20, 20] }, local: at(0, 0, 0) }, { shape: { kind: 'box', size: [20, 20, 20] }, local: at(100, 0, 0) }] }, group: G.STATIC, mask: 0xffff });
    expect(e.check(new Map([['H', at(100, 0, 5)], ['K', at(0, 0, 0)]]))).toHaveLength(1); // touches the second part of the compound
    expect(e.check(new Map([['H', at(50, 0, 0)], ['K', at(0, 0, 0)]]))).toHaveLength(0);
    e.add({ id: 'M', owner: 'm', link: 'm', name: 'mesh', shape: { kind: 'mesh', vertices: [-50, -50, 0, 50, -50, 0, 0, 50, 0, 0, 0, 80], indices: [0, 1, 2, 0, 1, 3, 1, 2, 3, 0, 2, 3] }, group: G.STATIC, mask: 0xffff });
    expect(e.check(new Map([['M', at(0, 0, 0)], ['H', at(0, 0, 40)]])).some((h) => h.b.id === 'M' || h.a.id === 'M')).toBe(true);
  });
  it('collision filter and collision matrix exclude legitimate contact', () => {
    const e = new CollisionEngine(); e.add({ ...box('P', 'p', [50, 50, 50], G.PRODUCT), mask: G.STATIC }); e.add({ ...box('T', 't', [200, 200, 20], G.STATIC) }); e.add({ ...box('G', 'g', [50, 50, 50], G.TOOL), mask: G.PRODUCT });
    const poses = new Map([['P', at(0, 0, 10)], ['T', at(0, 0, 0)], ['G', at(0, 0, 10)]]);
    expect(e.check(poses).map((h) => h.a.id + h.b.id)).toEqual(['PT']); // product vs table overlaps; tool filter mask does not include STATIC; product mask excludes TOOL
    e.allowPair('P', 'T'); expect(e.check(poses)).toHaveLength(0); // resting contact declared in the matrix
    e.add({ ...box('Q', 'q', [50, 50, 50], G.PRODUCT) }); e.allowOwners('q', 't'); expect(e.check(new Map([['Q', at(0, 0, 0)], ['T', at(0, 0, 0)]]))).toHaveLength(0);
  });
});

describe('MG400 collision model', () => {
  const M = mat4.identity();
  const rig = (obstacles: ReturnType<typeof box>[] = []) => { const e = new CollisionEngine(); mg400ColliderSpecs('R').forEach((c) => e.add(c)); allowMg400Adjacency(e, 'R'); obstacles.forEach((o) => e.add(o)); return e; };
  const poseFor = (e: CollisionEngine, j: { j1: number; j2: number; j3: number; j4: number }, extra: [string, ReturnType<typeof at>][] = []) => { const m = mg400ColliderPoses('R', j, M); extra.forEach(([k, v]) => m.set(k, v)); void e; return m; };
  it('has no self-collision at typical poses (adjacent links are excluded by the matrix)', () => {
    const e = rig(); for (const j of [{ j1: 0, j2: 0, j3: 0, j4: 0 }, { j1: 45, j2: 40, j3: 30, j4: 90 }, { j1: -120, j2: 70, j3: 60, j4: 0 }, { j1: 10, j2: 75, j3: 5, j4: 0 }]) expect(e.check(poseFor(e, j)), JSON.stringify(j)).toEqual([]);
  });
  it('detects the arm hitting an obstacle ONLY at the poses where it really overlaps', () => {
    const wall = box('wall', 'env', [20, 400, 400]); const e = rig([wall]);
    const place = at(330, 0, 200); // wall in front of the robot
    const hit = (j: { j1: number; j2: number; j3: number; j4: number }) => e.check(poseFor(e, j, [['wall', place]]));
    expect(hit({ j1: 90, j2: 20, j3: 20, j4: 0 })).toEqual([]); // arm swung away
    const h = hit({ j1: 0, j2: 40, j3: 30, j4: 0 }); expect(h.length).toBeGreaterThan(0); expect(h[0]!.depthMm).toBeGreaterThan(0.5);
    expect([h[0]!.a.owner, h[0]!.b.owner].sort()).toEqual(['R', 'env']);
    expect([h[0]!.a.link, h[0]!.b.link].some((l) => ['upper', 'forearm', 'wrist', 'flange'].includes(l))).toBe(true); // reports WHICH link
  });
  it('detects a collision on the path between two valid poses (sampled), not only at the ends', () => {
    const pillar = box('pillar', 'env', [60, 60, 500]); const e = rig([pillar]); const P = at(250, 0, 250);
    const ends = [{ j1: -35, j2: 30, j3: 30, j4: 0 }, { j1: 35, j2: 30, j3: 30, j4: 0 }];
    const hitAt = (j: typeof ends[0]) => e.check(poseFor(e, j, [['pillar', P]])).length > 0;
    expect(ends.map(hitAt)).toEqual([false, false]);
    let first = -1; for (let i = 0; i <= 70; i++) { const j1 = -35 + i; if (hitAt({ ...ends[0]!, j1 })) { first = j1; break; } }
    expect(first).toBeGreaterThan(-35); expect(first).toBeLessThan(35); // swept through the pillar between valid end poses
  });
});
