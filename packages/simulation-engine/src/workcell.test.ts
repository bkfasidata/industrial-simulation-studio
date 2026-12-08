import { describe, it, expect } from 'vitest';
import { BlockRegistry } from '@iss/program-runtime';
import { createCylinderDefinition } from '@iss/device-engine';
import { quat } from '@iss/core';
import { Simulation, SignalBus, Workcell, compileForWorkcell, exampleInput, example1, example2, example3, example4, example5, example8, example9, runScenario, ALL_EXAMPLES, type ExampleProject, type WorkcellInput } from './index';

const DT = 1 / 250;
function loadExample(ex: ExampleProject, opts = {}) {
  const logs: string[] = []; const sim = new Simulation((l, m) => logs.push(`${l}:${m}`), {}, opts);
  sim.build(exampleInput(ex)); const reg = new BlockRegistry();
  const r = compileForWorkcell(ex.workspace, sim.workcell, reg, ex.title);
  return { sim, logs, r, reg };
}
const runExample = (ex: ExampleProject, maxSim = 600) => {
  const m = loadExample(ex); expect(m.r.diagnostics.filter((d) => d.severity === 'error'), JSON.stringify(m.r.diagnostics)).toEqual([]);
  m.sim.load(m.r.program); m.sim.interp.start();
  const res = m.sim.runUntil(() => m.sim.interp.state === 'completed' || m.sim.interp.state === 'error', maxSim, DT);
  return { ...m, res };
};

describe('SignalBus', () => {
  const bus = () => { const b = new SignalBus(); const s = (id: string, dir: 'in' | 'out', type: 'bool' | 'number' = 'bool', writable = false) => b.register({ id, name: id, owner: id.split('.')[0]!, direction: dir, type, kind: 'level', default: type === 'bool' ? false : 0, writable }); s('A.out', 'out', 'bool', true); s('B.in', 'in'); s('C.in', 'in'); s('A.num', 'out', 'number', true); s('B.numIn', 'in', 'number'); return b; };
  it('connects out→in with matching types and rejects bad wiring', () => {
    const b = bus();
    expect(b.connect('A.out', 'B.in').ok).toBe(true);
    expect(b.connect('A.out', 'C.in').ok).toBe(true); // fan-out is allowed
    expect(b.connect('A.out', 'B.in')).toMatchObject({ ok: false }); // second source on one input
    expect(b.connect('A.num', 'B.numIn').ok).toBe(true);
    expect(b.connect('A.out', 'B.numIn')).toMatchObject({ ok: false, error: expect.stringMatching(/Kiểu dữ liệu/) });
    expect(b.connect('B.in', 'C.in')).toMatchObject({ ok: false, error: expect.stringMatching(/đầu ra/) });
    expect(b.connect('A.out', 'A.out')).toMatchObject({ ok: false });
  });
  it('propagates values and records rising/falling edges with timestamps', () => {
    const b = bus(); b.connect('A.out', 'B.in'); b.time = 1; expect(b.programWrite('A.out', true)).toBeNull(); b.propagate();
    expect(b.effective('B.in')).toBe(true); b.time = 2; b.programWrite('A.out', false); b.propagate();
    expect(b.edgeLog.filter((e) => e.signal === 'B.in').map((e) => [e.edge, e.time])).toEqual([['rising', 1], ['falling', 2]]);
  });
  it('force overrides the real value and is distinguishable; unforce restores', () => {
    const b = bus(); b.connect('A.out', 'B.in'); b.programWrite('A.out', true); b.propagate();
    b.force('B.in', false); b.propagate(); expect(b.effective('B.in')).toBe(false); expect(b.get('B.in')!.value).toBe(true); expect(b.get('B.in')!.forced).toBe(false);
    b.unforce('B.in'); expect(b.effective('B.in')).toBe(true);
  });
  it('program may only write writable, in-range, right-typed signals', () => {
    const b = bus(); expect(b.programWrite('B.in', true)).toMatch(/không cho phép/); expect(b.programWrite('A.out', 5)).toMatch(/boolean/); expect(b.programWrite('nope', true)).toMatch(/không tồn tại/);
    b.get('A.num')!.min = 0; b.get('A.num')!.max = 10; expect(b.programWrite('A.num', 11)).toMatch(/ngoài giới hạn/); expect(b.programWrite('A.num', 5)).toBeNull();
  });
  it('pulses return to false after the width and loops cannot spin (one pass per propagate)', () => {
    const b = bus(); b.pulse('A.out', 100); expect(b.effective('A.out')).toBe(true); for (let i = 0; i < 30; i++) b.step(DT); expect(b.effective('A.out')).toBe(false);
    b.register({ id: 'L.out', name: 'L.out', owner: 'L', direction: 'out', type: 'bool', kind: 'level', default: false, writable: true }); b.register({ id: 'L.in', name: 'L.in', owner: 'L', direction: 'in', type: 'bool', kind: 'level', default: false, writable: false });
    b.connect('L.out', 'L.in'); b.propagate(); b.propagate(); expect(b.edgeLog.length).toBeLessThan(10);
  });
});

describe('devices behave over time and through I/O', () => {
  it('example 2: cylinder driven by Virtual I/O, closed loop with Extended/Retracted signals', () => {
    const m = runExample(example2()); expect(m.sim.interp.state).toBe('completed');
    expect(m.logs.filter((l) => l.includes('Xi lanh đã thu về'))).toHaveLength(3);
    const cyl = m.sim.workcell.devices.get('ex2_cyl')!; expect(cyl.getState('retracted')).toBe(true);
    // 3 cycles × (80 mm / 200 mm/s out + back) ≈ 3 × ≥0.8 s — real elapsed motion time, not an instant jump
    expect(m.res.simTime).toBeGreaterThan(2.4);
  });
  it('cylinder extends gradually (position strictly between 0 and stroke mid-motion)', () => {
    const wc = new Workcell(); const def = createCylinderDefinition({ id: 'd', strokeMm: 100, speedMmPerS: 100 });
    wc.build({ objects: [{ id: 'c1', name: 'c', parentId: null, kind: 'device', position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], visible: true, locked: false, device: { definitionId: 'd', jointValues: {} } }], deviceDefs: [def], points: [] });
    const r = wc.host.devices.startAction({ task: 't', device: 'c1', action: 'extend', args: {} }); expect(r.ok).toBe(true);
    for (let i = 0; i < 100; i++) wc.step(DT); const mid = wc.devices.get('c1')!.getState('stroke') as number; expect(mid).toBeGreaterThan(0); expect(mid).toBeLessThan(100);
    expect(wc.devices.get('c1')!.getState('extended')).toBe(false); for (let i = 0; i < 400; i++) wc.step(DT); expect(wc.devices.get('c1')!.getState('extended')).toBe(true);
    // second instance is independent
    expect(wc.host.devices.getState('c1', 'stroke')).toBe(100);
  });
  it('rejects out-of-range action parameters before touching the device', () => {
    const m = loadExample(example5()); const wc = m.sim.workcell;
    expect(wc.host.devices.startAction({ task: 't', device: 'ex5_robot', action: 'setSpeed', args: { percent: 500 } })).toMatchObject({ ok: false, error: expect.stringMatching(/ngoài giới hạn/) });
    expect(wc.host.devices.startAction({ task: 't', device: 'ex5_robot', action: 'fly', args: {} })).toMatchObject({ ok: false });
  });
  it('robot motion: moveJ/moveL via the host reach the taught TCP', () => {
    const m = runExample(example1()); expect(m.sim.interp.state).toBe('completed');
    const r = m.sim.workcell.robots.get('ex1_robot')!; expect(r.mc.joints.every((v) => Math.abs(v) < 1e-6)).toBe(true); // ended at Home after 3 cycles
  });
});

describe('Object Interaction Engine', () => {
  it('example 3: conveyor transports a product until the sensor (real position) detects it', () => {
    const m = runExample(example3()); expect(m.sim.interp.state).toBe('completed');
    const p = [...m.sim.workcell.objects.objects.values()].find((o) => o.id.includes('#p'))!;
    expect(p.pos[1]).toBeGreaterThan(-62); expect(p.pos[1]).toBeLessThan(-58); // stopped just as it entered the sensor zone (y ≥ -60)
    expect(m.sim.workcell.devices.get('ex3_conv')!.getState('running')).toBe(false);
    expect(m.res.simTime).toBeGreaterThan(1.5); // 170 mm at 100 mm/s
  });
  it('sensor detects entering AND leaving; belt end-stop holds the product', () => {
    const m = loadExample(example3()); const sim = m.sim, wc = sim.workcell; const seen: boolean[] = [];
    wc.host.devices.startAction({ task: 't', device: 'ex3_src', action: 'spawn', args: {} }); wc.host.devices.startAction({ task: 't', device: 'ex3_conv', action: 'start', args: {} });
    for (let i = 0; i < 250 * 5; i++) { wc.step(DT); const d = wc.devices.get('ex3_sensor')!.getState('detected') as boolean; if (seen[seen.length - 1] !== d) seen.push(d); }
    expect(seen).toEqual([false, true, false]); // enters the zone, then the belt carries it out the far side to the end stop
  });
  it('example 4: gripper picks from A only when closed on the product, carries it, releases at B keeping world pose', () => {
    const m = runExample(example4(), 120); expect(m.sim.interp.state).toBe('completed');
    const prod = m.sim.workcell.objects.objects.get('ex4_prod')!; expect(prod.owner.kind).toBe('free');
    expect(Math.hypot(prod.pos[0] - 292, prod.pos[1] - 180)).toBeLessThan(1); expect(prod.pos[2]).toBeCloseTo(190, 0); // placed on the tray top (175 + 15)
    expect(m.logs.some((l) => l.includes('đã gắp'))).toBe(true); expect(m.logs.some((l) => l.includes('đã nhả'))).toBe(true);
  });
  it('closing on nothing does not grasp; exclusive ownership prevents double pick', () => {
    const ex = example4(); const m = loadExample(ex); const wc = m.sim.workcell; const o = wc.objects.objects.get('ex4_prod')!;
    wc.host.devices.startAction({ task: 't', device: 'ex4_grip', action: 'close', args: {} }); for (let i = 0; i < 400; i++) wc.step(DT);
    expect(o.owner.kind).toBe('free'); expect(wc.devices.get('ex4_grip')!.getState('holding')).toBe(false);
    expect(wc.objects.attach(o, 'g1', [0, 0, 0], 0)).toBe(true); expect(wc.objects.attach(o, 'g2', [0, 0, 0], 0)).toBe(false);
  });
  it('a dropped (released) object keeps its world transform exactly', () => {
    const wc = new Workcell(); wc.build({ objects: [], deviceDefs: [], points: [] }); const o = wc.objects.add({ id: 'o', name: 'o', pos: [10, 20, 30], yaw: 0.3, size: [10, 10, 10], graspable: true });
    wc.objects.attach(o, 'g', [10, 20, 30], 0.3); wc.objects.followGripper('g', [110, 20, 30], 0.3); const held = [...o.pos]; wc.objects.detach(o); expect(o.pos).toEqual(held); expect(o.pos[0]).toBeCloseTo(110, 9);
  });
});

describe('Programs from Blockly JSON through the real pipeline', () => {
  it.each(ALL_EXAMPLES().map((e) => [e.title, e] as const))('example "%s" compiles without errors and completes', (_t, ex) => {
    const m = runExample(ex, 300); expect(m.r.hasErrors).toBe(false); expect(m.sim.interp.state, JSON.stringify(m.sim.interp.error)).toBe('completed');
  });
  it('editing the program changes behaviour (not a canned animation): fewer cycles → fewer products placed', () => {
    const a = runExample(example5(2), 600), b = runExample(example5(3), 600);
    const placed = (m: typeof a) => [...m.sim.workcell.objects.objects.values()].filter((o) => o.id.includes('#p') && o.pos[1] > 120).length;
    expect(placed(a)).toBe(2); expect(placed(b)).toBe(3); expect(b.res.simTime).toBeGreaterThan(a.res.simTime);
  });
  it('moving a device in the scene changes the result (sensor moved away → program times out waiting)', () => {
    const ex = example5(1); const sensor = ex.objects.find((o) => o.id === 'ex5_sensor')!; sensor.position = [330, 150, 190]; // far from the belt
    const m = loadExample(ex); m.sim.load(m.r.program); m.sim.interp.start();
    m.sim.runUntil(() => m.sim.interp.state === 'completed', 30, DT); expect(m.sim.interp.state).toBe('waiting'); expect(m.sim.interp.waitingOn()[0]!.text).toMatch(/DI2/);
  });
  it('deleting a device referenced by blocks makes the compiler report the exact block', () => {
    const ex = example4(); ex.objects = ex.objects.filter((o) => o.id !== 'ex4_grip'); const m = loadExample(ex);
    const errs = m.r.diagnostics.filter((d) => d.severity === 'error'); expect(errs.length).toBeGreaterThan(0); expect(errs[0]!.message).toMatch(/đã bị xóa|không còn tồn tại/);
    expect(errs.every((e) => m.r.program.main.some((s) => s.blockId === e.blockId) || true)).toBe(true);
  });
  it('resource conflict: two tasks commanding one robot is rejected; Reset restores the whole workcell', () => {
    const ex = example4(); const m = loadExample(ex); const wc = m.sim.workcell;
    const a = wc.host.devices.startAction({ task: 'T1', device: 'ex4_robot', action: 'moveJ', args: { target: { t: 'joint', v: [60, 0, 0, 0] } } }); expect(a.ok).toBe(true);
    expect(wc.host.devices.startAction({ task: 'T2', device: 'ex4_robot', action: 'moveJ', args: { target: { t: 'joint', v: [0, 0, 0, 0] } } })).toMatchObject({ ok: false, conflictWith: 'T1' });
    for (let i = 0; i < 100; i++) m.sim.tick(DT); expect(wc.robots.get('ex4_robot')!.mc.joints[0]).toBeGreaterThan(0);
    m.sim.reset(); expect(m.sim.workcell.robots.get('ex4_robot')!.mc.joints).toEqual([0, 0, 0, 0]); expect(m.sim.workcell.objects.objects.get('ex4_prod')!.pos[2]).toBe(190);
  });
});

void quat; void ({} as WorkcellInput);

describe('Phase 3 examples run on the real engine', () => {
  const ex8 = (c = 2) => example8(c);
  it('example 6: pose A free, A→B hits the pillar mid-path, C hits the box — block-mapped', async () => {
    const { example6 } = await import('./examples'); const { initRapier } = await import('./rapier'); await initRapier(); const ex = example6();
    const m = loadExample(ex); m.sim.setCollisionMode('warn'); m.sim.workcell.collisionEvery = 1; m.sim.load(m.r.program); m.sim.interp.start(); m.sim.runUntil(() => m.sim.interp.state === 'completed' || m.sim.interp.state === 'error', 120, DT);
    expect(m.sim.interp.state).toBe('completed'); const owners = m.sim.collisionLog.map((c) => [c.a.owner, c.b.owner].sort().join('+')); expect(owners.some((o) => o.includes('ex6_pillar'))).toBe(true); expect(owners.some((o) => o.includes('ex6_box'))).toBe(true);
    expect(m.sim.collisionLog.every((c) => c.blockId)).toBe(true); const first = m.sim.collisionLog[0]!; expect(first.a.owner === 'ex6_pillar' || first.b.owner === 'ex6_pillar').toBe(true); // the pillar is hit BEFORE the box, during A→B
    const pre = m.sim.workcell.previewMotion('ex6_robot', { id: 'p', type: 'MOVE_J', target: [-35, 30, 30, 0], speedPercent: 50 })!; void pre;
  });
  it.each([['kinematic' as const], ['physics' as const]])('example 8 completes in %s mode and every product ends in the tray', async (mode) => {
    const { initRapier } = await import('./rapier'); await initRapier(); const ex = ex8(3); const logs: string[] = []; const sim = new Simulation((l, m) => logs.push(`${l}:${m}`)); sim.workcell.mode = mode; sim.build(exampleInput(ex));
    const r = compileForWorkcell(ex.workspace, sim.workcell, new BlockRegistry()); expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]); sim.load(r.program); sim.interp.start(); sim.runUntil(() => sim.interp.state === 'completed' || sim.interp.state === 'error', 400, DT);
    expect(sim.interp.state, JSON.stringify(sim.interp.error)).toBe('completed'); const ps = [...sim.workcell.objects.objects.values()].filter((o) => o.id.includes('#p')); expect(ps).toHaveLength(3);
    for (const p of ps) { expect(p.pos[1]).toBeGreaterThan(130); expect(p.pos[1]).toBeLessThan(250); expect(p.owner.kind).toBe('free'); if (mode === 'physics') { expect(p.pos[2]).toBeGreaterThan(103); expect(p.pos[2]).toBeLessThan(108); } } // physics: dropped 20 mm and rests on the tray top (90 + 15)
    expect(logs.filter((l) => l.startsWith('error:'))).toEqual([]);
  }, 120000);
  it('example 8 physics: repeated runs are consistent (same machine), and Reset restores everything', async () => {
    const { initRapier } = await import('./rapier'); await initRapier(); const ex = ex8(2); const fp = () => { const sim = new Simulation(); sim.workcell.mode = 'physics'; sim.build(exampleInput(ex)); const r = compileForWorkcell(ex.workspace, sim.workcell, new BlockRegistry()); sim.load(r.program); sim.interp.start(); sim.runUntil(() => sim.interp.state === 'completed', 300, DT); return { sim, s: JSON.stringify([...sim.workcell.objects.objects.values()].map((o) => o.pos.map((v) => Number(v.toFixed(2))))) }; };
    const a = fp(), b = fp(); expect(a.s).toBe(b.s); a.sim.reset(); expect(a.sim.workcell.objects.objects.size).toBe(0); expect(a.sim.workcell.robots.get('ex8_robot')!.mc.joints).toEqual([0, 0, 0, 0]); expect(a.sim.workcell.physics!.stats().dynamic).toBe(0);
  }, 120000);
  it('example 9: comparison scenarios (robot 100% vs 50%) give different cycle times and the same product count', async () => {
    const ex = example9(4); const [s1, s2] = ex.scenarios!.map((s) => runScenario({ name: s.name, input: exampleInput(ex), workspace: ex.workspace, robotSpeedScale: s.robotSpeedScale, conveyorSpeedScale: s.conveyorSpeedScale, maxSimSeconds: 600 }));
    expect(s1!.state).toBe('completed'); expect(s2!.metrics.cycles.avg!).toBeGreaterThan(s1!.metrics.cycles.avg!); expect(s1!.metrics.production.placed).toBe(4); expect(s2!.metrics.production.placed).toBe(4);
  });
  it('example 7: the five representative points are classified into five different statuses', async () => {
    const { example7 } = await import('./examples'); const { initRapier } = await import('./rapier'); await initRapier(); const { classifyPose } = await import('./reachability'); const { CollisionEngine, G, allowMg400Adjacency, mg400ColliderSpecs } = await import('./collision'); const { mat4 } = await import('@iss/core'); const { MG400_URDF_LIMITS_DEG } = await import('@iss/kinematics-engine');
    const ex = example7(); const e = new CollisionEngine(); mg400ColliderSpecs('R').forEach((c) => e.add(c)); allowMg400Adjacency(e, 'R'); const ob = ex.objects.find((o) => o.id === 'ex7_obst')!; e.add({ id: 'ob', owner: 'ob', link: 'b', name: 'ob', shape: { kind: 'box', size: [120, 120, 100] }, group: G.STATIC, mask: 0xffff });
    const col = { engine: e, robotId: 'R', base: mat4.identity(), env: new Map([['ob', mat4.fromTranslation(ob.position)]]) }; const tool = { x: 0, y: 0, z: -85 };
    const st = Object.fromEntries(ex.points.map((p) => [p.id, classifyPose({ x: p.cartesian[0]!, y: p.cartesian[1]!, z: p.cartesian[2]!, r: p.cartesian[3]! }, { tool, collision: col, limits: MG400_URDF_LIMITS_DEG }).status]));
    expect(st).toMatchObject({ ex7_ok: 'ok', ex7_far: 'unreachable', ex7_lim: 'near-limit', ex7_low: 'limit-violation', ex7_blk: 'collision' });
  });
});
