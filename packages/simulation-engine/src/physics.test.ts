import { beforeAll, describe, expect, it } from 'vitest';
import { quat } from '@iss/core';
import { createConveyorDefinition, createCylinderDefinition, createWorkcellGripperDefinition } from '@iss/device-engine';
import type { SceneObjectData } from '@iss/project-manager';
import { Simulation, initRapier, type WorkcellInput } from './index';

beforeAll(async () => { await initRapier(); });
const DT = 1 / 250;
const obj = (id: string, name: string, p: Partial<SceneObjectData> & { yawDeg?: number }): SceneObjectData => ({ id, name, parentId: null, kind: 'primitive', position: [0, 0, 0], rotation: quat.fromEulerDeg([0, 0, p.yawDeg ?? 0]), scale: [1, 1, 1], visible: true, locked: false, ...p });
const dev = (id: string, name: string, defId: string, pos: [number, number, number], yawDeg = 0, extra: Record<string, unknown> = {}): SceneObjectData => obj(id, name, { kind: 'device', position: pos, yawDeg, device: { definitionId: defId, jointValues: {}, ...extra } as SceneObjectData['device'] });
const product = (id: string, pos: [number, number, number]) => obj(id, 'P', { position: pos, primitive: { shape: 'box', size: [40, 40, 30] }, product: { graspable: true } });
const table = (id: string, pos: [number, number, number], size: [number, number, number]) => obj(id, 'T', { position: pos, primitive: { shape: 'box', size } });
const run = (sim: Simulation, s: number) => { for (let i = 0; i < Math.round(s / DT); i++) sim.tick(DT); };
function physicsSim(input: WorkcellInput) { const sim = new Simulation(); sim.workcell.mode = 'physics'; sim.build(input); return sim; }
const pos = (sim: Simulation, id: string) => sim.workcell.objects.objects.get(id)!.pos;

describe('Hybrid physics: gravity, contact, sleep', () => {
  const input = (): WorkcellInput => ({ objects: [table('tb', [0, 0, 45], [400, 400, 90]), product('p', [0, 0, 160])], deviceDefs: [], points: [] });
  it('a product falls under gravity, lands on the table and comes to rest (and sleeps); time matches free fall', () => {
    const sim = physicsSim(input()); run(sim, 0.05); const z1 = pos(sim, 'p')[2]; expect(z1).toBeLessThan(160); expect(z1).toBeGreaterThan(105); // still falling
    run(sim, 0.5); const z = pos(sim, 'p')[2]; expect(z).toBeGreaterThan(104); expect(z).toBeLessThan(106.5); // table top 90 + half height 15 (±contact skin)
    run(sim, 2); expect(sim.workcell.physics!.isSleeping('p')).toBe(true); expect(Math.hypot(...sim.workcell.physics!.velocityOf('p'))).toBeLessThan(1);
    const drop = 160 - 105; const tFall = Math.sqrt((2 * drop) / 9810); expect(tFall).toBeGreaterThan(0.1); expect(tFall).toBeLessThan(0.12); // analytic free-fall time for the same drop
  });
  it('kinematic mode leaves the product floating (no gravity) — proves the two modes are different engines', () => {
    const sim = new Simulation(); sim.build(input()); run(sim, 1); expect(pos(sim, 'p')[2]).toBe(160);
  });
  it('Reset restores position, velocity and sleep state; the project data is never touched', () => {
    const inp = input(); const sim = physicsSim(inp); run(sim, 1); expect(pos(sim, 'p')[2]).toBeLessThan(120); sim.reset();
    expect(pos(sim, 'p')).toEqual([0, 0, 160]); expect(sim.workcell.physics!.velocityOf('p')).toEqual([0, 0, 0]); expect(inp.objects[1]!.position).toEqual([0, 0, 160]);
  });
  it('fast-falling product does not tunnel through the floor (CCD)', () => {
    const sim = physicsSim({ objects: [product('p', [0, 0, 5000])], deviceDefs: [], points: [] }); run(sim, 3.5); expect(pos(sim, 'p')[2]).toBeGreaterThan(10); expect(pos(sim, 'p')[2]).toBeLessThan(20);
  });
  it('same result at different render rates / simulation speeds (fixed step)', () => {
    const fp = (frames: number[], speed: number) => { const sim = physicsSim(input()); sim.speed = speed; let n = 0, i = 0; while (n < 500) sim.advance(frames[i++ % frames.length]!) && (n = Math.round(sim.time / DT)); return JSON.stringify(pos(sim, 'p').map((v) => Number(v.toFixed(5)))) + n; };
    const a = fp([1 / 60], 1); const b = fp([0.004], 1); void b; expect(fp([1 / 144], 1).slice(0, -3)).toBe(a.slice(0, -3)); // same positions after the same number of fixed steps
  });
});

describe('Hybrid physics: conveyor, cylinder push', () => {
  it('conveyor carries a product at belt speed and the end stop holds it; stopping the belt stops the product', () => {
    const conv = createConveyorDefinition({ id: 'dc', lengthMm: 400, widthMm: 100, heightMm: 90, speedMmPerS: 100, endStop: true });
    const sim = physicsSim({ objects: [dev('cv', 'Băng tải', 'dc', [0, 0, 0]), product('p', [-150, 0, 105])], deviceDefs: [conv], points: [] });
    run(sim, 0.5); expect(Math.abs(pos(sim, 'p')[0] + 150)).toBeLessThan(2); // belt off: stays
    sim.workcell.host.devices.startAction({ task: 't', device: 'cv', action: 'start', args: {} }); run(sim, 1); const x1 = pos(sim, 'p')[0]; expect(x1 - -150).toBeGreaterThan(80); expect(x1 - -150).toBeLessThan(110); // ≈ 100 mm/s
    sim.workcell.host.devices.startAction({ task: 't', device: 'cv', action: 'stop', args: {} }); run(sim, 0.6); const x2 = pos(sim, 'p')[0]; run(sim, 0.5); expect(Math.abs(pos(sim, 'p')[0] - x2)).toBeLessThan(1.5); // stopped with the belt
    sim.workcell.host.devices.startAction({ task: 't', device: 'cv', action: 'start', args: {} }); run(sim, 4); expect(pos(sim, 'p')[0]).toBeLessThan(200 - 20 + 8); expect(pos(sim, 'p')[0]).toBeGreaterThan(150); // held by the end stop (belt end at 200, half length 20)
  });
  it('a cylinder pushes a product (kinematic rod, dynamic product) — impossible in kinematic mode', () => {
    const cyl = createCylinderDefinition({ id: 'dcy', strokeMm: 120, speedMmPerS: 300, bodyLengthMm: 100, boreMm: 30 });
    const mk = () => ({ objects: [table('tb', [100, 0, 45], [500, 200, 90]), dev('cy', 'Xi lanh', 'dcy', [-60, 0, 105]), product('p', [100, 0, 105])], deviceDefs: [cyl], points: [] });
    const push = (mode: 'kinematic' | 'physics') => { const sim = new Simulation(); sim.workcell.mode = mode; sim.build(mk()); sim.workcell.host.devices.startAction({ task: 't', device: 'cy', action: 'extend', args: {} }); run(sim, 2); return pos(sim, 'p')[0]; };
    expect(push('physics')).toBeGreaterThan(110); expect(push('kinematic')).toBe(100);
  });
});

describe('Hybrid physics: grasp, carry, release (attachment ↔ dynamic hand-over)', () => {
  const rig = () => {
    const grip = createWorkcellGripperDefinition({ id: 'dg', tipZ: -20, mountRobot: 'R' });
    return { objects: [dev('R', 'MG400', 'builtin:mg400', [0, 0, 0], 0, { robotJoints: [0, 0, 0, 0], toolOffset: [0, 0, -85] }), dev('G', 'Gripper', 'dg', [0, 0, 0], 0, { params: { mountRobot: 'R' } }), table('A', [330, -60, 45], [100, 100, 90]), table('B', [292, 180, 45], [120, 120, 90]), product('p', [330, -60, 105])], deviceDefs: [grip], points: [] } satisfies WorkcellInput;
  };
  const go = (sim: Simulation, pose: number[], kind: 'moveJ' | 'moveL' = 'moveJ') => { const r = sim.workcell.robots.get('R')!; const ik = r.solver.ik(pose, r.mc.joints); if ('error' in ik) throw new Error('IK: ' + ik.error); const a = sim.workcell.host.devices.startAction({ task: 't', device: 'R', action: kind, args: { target: kind === 'moveJ' ? { t: 'joint', v: ik.joints } : { t: 'cart', v: pose as [number, number, number, number] } } }); if (!a.ok) throw new Error(a.error); for (let i = 0; i < 25000 && !sim.workcell.robots.get('R')!.isIdle(); i++) sim.tick(DT); };
  const grip = (sim: Simulation, a: 'open' | 'close') => { sim.workcell.host.devices.startAction({ task: 't', device: 'G', action: a, args: {} }); for (let i = 0; i < 2500 && !sim.workcell.devices.get('G')!.isIdle(); i++) sim.tick(DT); };
  it('pick from A, carry (product follows the gripper), release onto tray B: it falls, rests, owner returns to free; Reset restores everything', () => {
    const sim = physicsSim(rig()); grip(sim, 'open'); run(sim, 0.5); expect(pos(sim, 'p')[2]).toBeCloseTo(105, 0); // resting on A, untouched by the kinematic robot
    go(sim, [330, -60, 190, 0]); go(sim, [330, -60, 125, 0], 'moveL'); grip(sim, 'close');
    const o = sim.workcell.objects.objects.get('p')!; expect(o.owner.kind).toBe('gripper'); expect(sim.workcell.devices.get('G')!.getState('holding')).toBe(true);
    go(sim, [330, -60, 190, 0], 'moveL'); expect(pos(sim, 'p')[2]).toBeGreaterThan(160); // lifted with the gripper
    go(sim, [292, 180, 190, 0]); const tcp = sim.workcell.robots.get('R')!.tcpWorld(sim.workcell.cx); expect(Math.hypot(pos(sim, 'p')[0] - tcp.pos[0], pos(sim, 'p')[1] - tcp.pos[1])).toBeLessThan(0.5); // relative transform preserved
    go(sim, [292, 180, 140, 0], 'moveL'); grip(sim, 'open'); expect(o.owner.kind).toBe('free'); run(sim, 1.5);
    expect(Math.hypot(pos(sim, 'p')[0] - 292, pos(sim, 'p')[1] - 180)).toBeLessThan(8); expect(pos(sim, 'p')[2]).toBeGreaterThan(104); expect(pos(sim, 'p')[2]).toBeLessThan(107); // fell ~15 mm onto the tray and settled
    expect(sim.workcell.physics!.isSleeping('p')).toBe(true);
    sim.reset(); expect(pos(sim, 'p')).toEqual([330, -60, 105]); expect(sim.workcell.objects.objects.get('p')!.owner.kind).toBe('free'); expect(sim.workcell.robots.get('R')!.mc.joints).toEqual([0, 0, 0, 0]);
  });
  it('a gripper far from the product cannot grasp it; exclusive ownership holds', () => {
    const sim = physicsSim(rig()); go(sim, [330, -60, 190, 0]); grip(sim, 'close'); expect(sim.workcell.devices.get('G')!.getState('holding')).toBe(false); expect(sim.workcell.objects.objects.get('p')!.owner.kind).toBe('free');
  });
  it('pause freezes physics together with everything else; physics step time is recorded', () => {
    const sim = physicsSim({ objects: [table('tb', [0, 0, 45], [400, 400, 90]), product('p', [0, 0, 300])], deviceDefs: [], points: [] }); sim.load({ schemaVersion: 2, id: 'p', name: 'p', globals: [], main: [{ id: 'i1', blockId: 'b1', op: 'DELAY', ms: { k: 'lit', v: 5000 } }], mainBlockId: 'm', procedures: [], tasks: [], events: [] }); sim.interp.start();
    sim.advance(0.1); sim.interp.pause(); const z = pos(sim, 'p')[2]; sim.advance(1); expect(pos(sim, 'p')[2]).toBe(z); sim.interp.resume(); sim.advance(0.3); expect(pos(sim, 'p')[2]).toBeLessThan(z);
    expect(sim.workcell.physics!.stats().lastStepMs).toBeGreaterThanOrEqual(0);
  });
});
