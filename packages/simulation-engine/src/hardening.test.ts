// Regression tests for the collision findings of the independent audit (see docs/BETA_HARDENING_REPORT.md).
import { beforeAll, describe, expect, it } from 'vitest';
import { quat } from '@iss/core';
import { createWorkcellGripperDefinition } from '@iss/device-engine';
import { forwardKinematics } from '@iss/kinematics-engine';
import { BlockRegistry, type IrProgram, type Stmt, type Expr } from '@iss/program-runtime';
import type { AssetRef, SceneObjectData, TeachingPoint } from '@iss/project-manager';
import { Simulation, initRapier, classifyPose, compileForWorkcell, exampleInput, example8, example9, type WorkcellInput, type CollisionMode } from './index';

beforeAll(async () => { await initRapier(); });
const DT = 1 / 250;
const obj = (id: string, p: Partial<SceneObjectData>): SceneObjectData => ({ id, name: id, parentId: null, kind: 'primitive', position: [0, 0, 0], rotation: quat.identity(), scale: [1, 1, 1], visible: true, locked: false, ...p });
const A = [-35, 30, 30, 0], B = [35, 30, 30, 0], MID = [0, 30, 30, 0];
const TOOL: [number, number, number] = [0, 0, -85];
const robot = (id: string, p: Partial<SceneObjectData> = {}, joints = A, toolOffset?: [number, number, number]) => obj(id, { kind: 'device', device: { definitionId: 'builtin:mg400', jointValues: {}, robotJoints: [...joints], toolOffset }, ...p });
const box = (id: string, position: [number, number, number], size: [number, number, number]) => obj(id, { position, primitive: { shape: 'box', size } });
const fk = (j: number[], toolZ = 0) => forwardKinematics({ j1: j[0]!, j2: j[1]!, j3: j[2]!, j4: j[3]! }, { x: 0, y: 0, z: toolZ });
const pt = (id: string, j: number[]): TeachingPoint => ({ id, name: id, deviceId: 'R', joints: j, cartesian: [0, 0, 0, 0], frameId: null });
const mv = (pid: string): Stmt => ({ id: 'i' + pid, blockId: 'b' + pid, op: 'DEVICE', device: 'R', action: 'moveJ', args: { target: { k: 'point', id: pid } as Expr }, mode: 'sync' }) as Stmt;
const prog = (main: Stmt[]): IrProgram => ({ schemaVersion: 2, id: 'p', name: 'p', globals: [], main, mainBlockId: 'm', procedures: [], tasks: [], events: [] });
const input = (objects: SceneObjectData[], extra: Partial<WorkcellInput> = {}): WorkcellInput => ({ objects, deviceDefs: [], points: [pt('A', A), pt('B', B)], ...extra });
const make = (i: WorkcellInput, mode: CollisionMode) => { const sim = new Simulation(); sim.build(i); sim.setCollisionMode(mode); sim.workcell.collisionEvery = 1; return sim; };
const run = (sim: Simulation, main: Stmt[] = [mv('A'), mv('B')]) => { sim.load(prog(main)); sim.interp.start(); sim.runUntil(() => sim.interp.state === 'completed' || sim.interp.state === 'error', 60, DT); };
const idle = (sim: Simulation, n = 20) => { for (let i = 0; i < n; i++) sim.tick(DT); };
const owners = (h: { a: { owner: string }; b: { owner: string } }) => [h.a.owner, h.b.owner].sort().join('+');

const asset = (p: Partial<AssetRef> = {}): AssetRef => ({ id: 'a1', name: 'cad', format: 'stl', version: 1, category: 'x', sourceUnit: 'mm', upAxis: 'Z', sizeBytes: 1, fileName: 'cad.stl', bbox: { min: [-30, -30, 0], max: [30, 30, 500] }, ...p });
const cadPillar = (p: Partial<SceneObjectData> = {}) => obj('cad', { kind: 'asset', assetId: 'a1', position: [250, 0, 0], ...p });

describe('P0-1: imported models are obstacles', () => {
  it('an imported mesh (bounding box collider) in the path is detected', () => {
    const sim = make(input([robot('R'), cadPillar()], { assets: [asset()] }), 'warn'); run(sim);
    expect(sim.collisionLog.map(owners)).toContain('R+cad');
  });
  it('object scale applies to the collider; "none" disables it', () => {
    const shrunk = make(input([robot('R'), cadPillar({ scale: [1, 1, 0.1] })], { assets: [asset()] }), 'warn'); run(shrunk); expect(shrunk.collisionLog).toEqual([]);
    const off = make(input([robot('R'), cadPillar({ collider: { type: 'none' } })], { assets: [asset()] }), 'warn'); run(off); expect(off.collisionLog).toEqual([]);
  });
  it('convex hull collider follows the shape, not the bounding box', () => {
    // a low wedge: its bounding box reaches 500 mm, its hull only reaches that height 300 mm away from the path
    const hull = [-30, -30, 0, 30, -30, 0, -30, 30, 0, 30, 30, 0, 330, 0, 500, 330, 5, 500, 335, 0, 500];
    const a = asset({ bbox: { min: [-30, -30, 0], max: [335, 30, 500] }, hull });
    const asBox = make(input([robot('R'), cadPillar()], { assets: [a] }), 'warn'); run(asBox); expect(asBox.collisionLog.length).toBeGreaterThan(0);
    const asHull = make(input([robot('R'), cadPillar({ collider: { type: 'hull' } })], { assets: [a] }), 'warn'); run(asHull); expect(asHull.collisionLog).toEqual([]);
  });
});

describe('P0-2: products spawned at run time have colliders in Kinematic Mode', () => {
  it('every spawned product is registered, and Reset releases them', () => {
    const ex = example9(2); const sim = new Simulation(); sim.build(exampleInput(ex)); const before = sim.workcell.collision.list().length;
    const r = compileForWorkcell(ex.workspace, sim.workcell, new BlockRegistry()); sim.load(r.program); sim.interp.start(); sim.runUntil(() => sim.interp.state === 'completed', 100, DT);
    const ids = [...sim.workcell.objects.objects.keys()]; expect(ids).toHaveLength(2);
    expect(ids.filter((id) => sim.workcell.collision.has(id))).toHaveLength(2);
    sim.reset(); expect(sim.workcell.collision.list()).toHaveLength(before);
  });
});

describe('P0-3: only the real attachment is exempt from collision', () => {
  const grip = createWorkcellGripperDefinition({ id: 'gdef', mountRobot: 'R', tipZ: -30 });
  const gripper = obj('G', { kind: 'device', device: { definitionId: 'gdef', jointValues: {}, params: { mountRobot: 'R' } } });
  it('a second robot hitting the gripper of the first one is detected', () => {
    const tcp = fk([0, 0, 0, 0]);
    const other = robot('R2', { position: [2 * tcp.x, 0, 0], rotation: quat.fromAxisAngleRad([0, 0, 1], Math.PI) }, [0, 0, 0, 0]);
    const sim = make(input([robot('R', {}, [0, 0, 0, 0]), gripper, other], { deviceDefs: [grip] }), 'warn'); idle(sim);
    expect(sim.workcell.lastHits.map(owners)).toContain('G+R2');
  });
  it('the gripper is exempt from the flange it is bolted to, not from the rest of its own arm', () => {
    const sim = make(input([robot('R'), gripper], { deviceDefs: [grip] }), 'warn'); const e = sim.workcell.collision; const list = e.list();
    const g = list.find((c) => c.owner === 'G')!, link = (l: string) => list.find((c) => c.id === `R#${l}`)!;
    expect(e.isAllowed(g, link('flange'))).toBe(true);
    expect(e.isAllowed(g, link('forearm'))).toBe(false); expect(e.isAllowed(g, link('base'))).toBe(false);
  });
});

describe('P0-4 / P0-5: contacts that exist before Run are handled, and log and analysis agree', () => {
  const at = fk(A);
  const scene = () => input([robot('R'), box('block', [at.x, at.y, at.z], [60, 60, 60])]);
  it('Stop: the run fails before anything moves', () => {
    const sim = make(scene(), 'stop'); idle(sim); sim.load(prog([mv('B')])); sim.interp.start(); idle(sim, 5);
    expect(sim.interp.state).toBe('error'); expect(sim.interp.error!.message).toMatch(/Va chạm/);
    expect(sim.workcell.robots.get('R')!.mc.joints).toEqual(A);
  });
  it('Pause: the run pauses before anything moves, and can be resumed', () => {
    const sim = make(scene(), 'pause'); idle(sim); sim.paused = false; sim.load(prog([mv('B')])); sim.interp.start(); idle(sim, 5);
    expect(sim.interp.state).toBe('paused'); expect(sim.workcell.robots.get('R')!.mc.joints).toEqual(A);
    sim.interp.resume(); sim.runUntil(() => sim.interp.state === 'completed', 60, DT); expect(sim.interp.state).toBe('completed');
  });
  it('Warning: the collision counted by analysis equals the run entries in the log', () => {
    const sim = make(scene(), 'warn'); idle(sim); run(sim, [mv('B')]); idle(sim);
    const inRun = sim.collisionLog.filter((c) => c.inRun); expect(inRun.length).toBeGreaterThan(0);
    expect(sim.metrics().collisions).toBe(inRun.length);
  });
  it('two fixed obstacles overlapping each other are reported but never stop a program', () => {
    const sim = make(input([robot('R'), box('s1', [-600, 0, 50], [100, 100, 100]), box('s2', [-560, 0, 50], [100, 100, 100])]), 'stop'); idle(sim); run(sim, [mv('B')]);
    expect(sim.interp.state).toBe('completed'); expect(sim.collisionLog.map(owners)).toContain('s1+s2');
  });
});

describe('P0-6: trajectory preview includes the tool and the carried object', () => {
  const grip = createWorkcellGripperDefinition({ id: 'gdef', mountRobot: 'R', tipZ: -30 });
  const gripper = obj('G', { kind: 'device', device: { definitionId: 'gdef', jointValues: {}, params: { mountRobot: 'R' } } });
  const mid = fk(MID, TOOL[2]);
  const plate = (topBelowTcp: number) => box('plate', [mid.x, mid.y, mid.z - topBelowTcp - 3], [20, 20, 6]);
  const preview = (sim: Simulation) => sim.workcell.previewMotion('R', { id: 'p', type: 'MOVE_J', target: B, speedPercent: 50 })!;
  const scene = (extra: SceneObjectData) => input([robot('R', {}, A, TOOL), gripper, extra], { deviceDefs: [grip] });
  it('only the gripper fingers reach the obstacle', () => {
    const sim = make(scene(plate(20)), 'warn'); idle(sim);
    expect(preview(sim).hits.flatMap((h) => h.hits.map(owners))).toContain('G+plate');
  });
  it('only the carried product reaches the obstacle', () => {
    const sim = make(scene(plate(48)), 'warn'); const tip = fk(A, TOOL[2]); const w = sim.workcell;
    const product = w.objects.add({ id: 'prod', name: 'prod', pos: [tip.x, tip.y, tip.z - 30], yaw: 0, size: [20, 20, 60], graspable: true });
    expect(preview(sim).hits).toEqual([]); // not carried yet: it stays where it is
    w.objects.attach(product, 'G', [tip.x, tip.y, tip.z - 30], 0); idle(sim);
    expect(preview(sim).hits.flatMap((h) => h.hits.map(owners))).toContain('plate+prod');
  });
  it('reachability with collisions does not treat the mounted gripper, left at its current pose, as an obstacle', () => {
    const sim = make(input([robot('R', {}, A, TOOL), gripper], { deviceDefs: [grip] }), 'warn'); idle(sim);
    const res = classifyPose(fk(MID, TOOL[2]), { tool: { x: 0, y: 0, z: TOOL[2] }, collision: sim.workcell.reachCollision('R') });
    expect(res.collidesWith).toBeUndefined();
  });
});

describe('shipped Phase 3 workcells are free of contacts', () => {
  it.each([['ex8 physics', () => example8(3), 'physics' as const], ['ex8 kinematic', () => example8(3), 'kinematic' as const], ['ex9', () => example9(10), 'kinematic' as const]])('%s runs to the end in Stop mode', (_n, make8, mode) => {
    const ex = make8(); const sim = new Simulation(); sim.workcell.mode = mode; sim.build(exampleInput(ex)); sim.setCollisionMode('stop');
    const r = compileForWorkcell(ex.workspace, sim.workcell, new BlockRegistry()); sim.load(r.program); sim.interp.start(); sim.runUntil(() => sim.interp.state === 'completed' || sim.interp.state === 'error', 400, DT);
    expect(sim.collisionLog.map((c) => `${c.a.name} ↔ ${c.b.name} ${c.depthMm.toFixed(1)}`)).toEqual([]); expect(sim.interp.state).toBe('completed');
  });
});
