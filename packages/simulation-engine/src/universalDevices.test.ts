import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { mat4 } from '@iss/core';
import { importPackage, type PackageSnapshot } from '@iss/device-package';
import { BlockRegistry } from '@iss/program-runtime';
import { DEMO, ObjectDetectorDevice, PackageRobotDevice, Simulation, buildCompileContext, buildDemo, compileProgramSet, freeRunProgram, handshakeProgram, initRapier, robotAdapterId, type ControllerTraceRow, type DemoProject } from './index';

const ROOT = path.resolve(__dirname, '../../../contracts');
const FILES = { mg400: path.join(ROOT, 'DOBOT_Robot_Kit/DOBOT_Robot_Kit/DOBOT_MG400.issrobot'), cr3: path.join(ROOT, 'DOBOT_Robot_Kit/DOBOT_Robot_Kit/DOBOT_CR3.issrobot'), sensor: path.join(ROOT, 'OMRON_E3Z_LS61_2M.isssensor') };
const have = Object.values(FILES).every(existsSync);
const DT = 1 / 250;
const snap = (p: string): PackageSnapshot => { const r = importPackage(new Uint8Array(readFileSync(p)), path.basename(p)); if (!r.ok) throw new Error(r.errors[0]!.message); const { files, ...rest } = r.pkg; return { ...rest, filePaths: [...files.keys()] }; };

export function world(demo: DemoProject, collision: 'disabled' | 'warn' | 'stop' = 'stop', strict = true) {
  const sim = new Simulation((l, m) => { if (l === 'error' && strict) throw new Error(m); }); sim.setCollisionMode(collision);
  sim.build({ objects: demo.objects, deviceDefs: demo.deviceDefs, points: demo.points, connections: demo.connections, signalNames: demo.signalNames, packages: demo.packages, controllers: demo.controllers });
  const registry = new BlockRegistry(); const diag: string[] = [];
  for (const c of demo.controllers) {
    const r = compileProgramSet(demo.programs.filter((p) => p.controllerId === c.id), buildCompileContext(sim.workcell, registry, c.id));
    r.diagnostics.filter((d) => d.severity === 'error').forEach((d) => diag.push(`${c.id}: ${d.message}`)); sim.loadController(c.id, r.program);
  }
  return { sim, diag };
}
const times = (trace: ControllerTraceRow[], controller: string, re: RegExp) => trace.filter((r) => (controller === '*' || r.controller === controller) && re.test(r.text)).map((r) => r.t);

describe.skipIf(!have)('the two-robot acceptance workcell on the real engine', () => {
  let demo: DemoProject;
  beforeAll(async () => { await initRapier(); demo = buildDemo({ mg400: snap(FILES.mg400), cr3: snap(FILES.cr3), sensor: snap(FILES.sensor) }); });

  it('builds from the imported packages: 2 controllers with 36 ports each (read from the packages), no integrated controller box for the MG400', () => {
    const { sim, diag } = world(demo); expect(diag).toEqual([]);
    expect(sim.controllers.size).toBe(2); expect([...sim.workcell.bus.signals.keys()].filter((id) => id.startsWith('ctl_mg400.'))).toHaveLength(36); expect([...sim.workcell.bus.signals.keys()].filter((id) => id.startsWith('ctl_cr3.'))).toHaveLength(36);
    expect(demo.controllers.find((c) => c.id === DEMO.ctlMg)!.objectId).toBeUndefined(); expect(demo.objects.filter((o) => o.kind === 'controller')).toHaveLength(1);
    expect(sim.workcell.bus.get('ctl_mg400.tool.DO1')!.direction).toBe('out'); expect(sim.workcell.bus.get('ctl_mg400.controller.DI1')!.direction).toBe('in'); expect(sim.workcell.bus.get('ctl_mg400.controller.DO1')!.id).not.toBe(sim.workcell.bus.get('ctl_cr3.controller.DO1')!.id);
  });

  it('SENSOR → MG400 → CR3 → MG400: both programs run independently and hand signals to each other', () => {
    const { sim } = world(demo, 'warn'); sim.startAll();
    sim.runUntil(() => false, 3, DT); // both robots go home; MG400 and CR3 are waiting on DI1
    const t0 = sim.time; expect(sim.controllers.get(DEMO.ctlMg)!.interp.state).toBe('waiting'); expect(sim.controllers.get(DEMO.ctlCr)!.interp.state).toBe('waiting');
    sim.workcell.setObjectPose(DEMO.part, [...DEMO.partInZone]); // the work-piece enters the sensor zone
    const res = sim.runUntil(() => sim.allControllersFinished(), 120, DT); expect(res.ok).toBe(true);
    for (const id of [DEMO.ctlMg, DEMO.ctlCr]) expect(sim.controllers.get(id)!.interp.state, `${id}: ${JSON.stringify(sim.controllers.get(id)!.interp.error)}`).toBe('completed');
    const tr = sim.ctrlTrace; const rise = (name: string) => times(tr, '*', new RegExp(`${name}.*↑ ON`)); const fall = (name: string) => times(tr, '*', new RegExp(`${name}.*↓ OFF`));
    const sensorOn = rise('E3Z-LS61 › ?.*|Ngõ ra')[0] ?? Infinity; void sensorOn;
    const mgDI1 = rise('Controller MG400 › controller.DI1')[0]!, mgDO1 = rise('Controller MG400 › controller.DO1')[0]!, crDI1 = rise('Controller CR3 › controller.DI1')[0]!, crDO1 = rise('Controller CR3 › controller.DO1')[0]!, mgDI2 = rise('Controller MG400 › controller.DI2')[0]!;
    expect(mgDI1).toBeGreaterThanOrEqual(t0); expect(mgDO1).toBeGreaterThan(mgDI1); expect(crDI1).toBeGreaterThan(mgDO1 - 1e-9); expect(crDO1).toBeGreaterThan(crDI1); expect(mgDI2).toBeGreaterThanOrEqual(crDO1); // same tick: the DO is written by the program, the linked DI is updated by the propagation at the end of that tick
    expect(fall('Controller MG400 › controller.DO1')[0]!).toBeGreaterThan(mgDI2 - 1e-9); expect(fall('Controller CR3 › controller.DI1')[0]!).toBeGreaterThan(mgDO1); expect(fall('Controller CR3 › controller.DO1')[0]).toBeGreaterThan(crDO1);
    // the robots moved to their taught points (and are not where they started)
    const mg = sim.workcell.devices.get(DEMO.mg) as PackageRobotDevice, cr = sim.workcell.devices.get(DEMO.cr) as PackageRobotDevice;
    const p2 = (id: string) => demo.points.find((p) => p.id === id)!; for (let i = 0; i < 4; i++) expect(mg.mc.joints[i]).toBeCloseTo(p2('mg_p2').joints[i]!, 3); for (let i = 0; i < 6; i++) expect(cr.mc.joints[i]).toBeCloseTo(p2('cr_p2').joints[i]!, 3);
    process.stdout.write('COLL ' + JSON.stringify([...new Map(sim.collisionLog.map((c) => [`${c.a.name}|${c.b.name}`, `${c.a.name} <-> ${c.b.name} depth ${c.depthMm.toFixed(1)} t=${c.time.toFixed(2)} fixed=${c.fixed} inRun=${c.inRun}`])).values()]) + String.fromCharCode(10));
    expect(sim.collisionLog.filter((c) => c.inRun)).toEqual([]); // collision-free in this scene
    process.stdout.write(`COORD finished at t=${sim.time.toFixed(2)} s, ${tr.length} trace rows\n`);
  });

  // ======================= more scenarios =======================
  const find = (id: string) => demo.objects.find((o) => o.id === id)!;
  const robotOf = (sim: Simulation, id: string) => sim.workcell.devices.get(id) as PackageRobotDevice;
  const finishAll = (sim: Simulation, max = 120) => sim.runUntil(() => sim.allControllersFinished(), max, DT);

  it('two robots move AT THE SAME TIME on one clock', () => {
    // both start away from Home, so that Home is a real move, and run free (no hand-shake): their motions overlap in time
    const start = (id: string, p: string) => demo.points.find((x) => x.id === p)!.joints; const key = (pk: PackageSnapshot) => `${robotAdapterId(pk)}:robot`;
    const d2: DemoProject = { ...demo, objects: demo.objects.map((o) => (o.id === DEMO.mg ? { ...o, device: { ...o.device!, robotJoints: start(o.id, 'mg_p2') } } : o.id === DEMO.cr ? { ...o, device: { ...o.device!, robotJoints: start(o.id, 'cr_p2') } } : o)),
      programs: [{ ...demo.programs[0]!, workspace: freeRunProgram({ prefix: 'fm', robotKey: key(demo.packages[demo.deviceDefs[0]!.id]!), robot: DEMO.mg, points: { home: 'mg_home', p1: 'mg_p1', p2: 'mg_p2' } }) }, { ...demo.programs[1]!, workspace: freeRunProgram({ prefix: 'fc', robotKey: key(demo.packages[demo.deviceDefs[1]!.id]!), robot: DEMO.cr, points: { home: 'cr_home', p1: 'cr_p1', p2: 'cr_p2' } }) }] };
    const { sim } = world(d2, 'warn'); sim.startAll(); let both = 0, onlyOne = 0;
    sim.runUntil(() => { const a = robotOf(sim, DEMO.mg).mc.busy, b = robotOf(sim, DEMO.cr).mc.busy; if (a && b) both += DT; else if (a || b) onlyOne += DT; return sim.allControllersFinished(); }, 60, DT);
    expect(both).toBeGreaterThan(1); expect(both).toBeGreaterThan(onlyOne * 0.2); expect([...sim.controllers.values()].every((r) => r.interp.state === 'completed')).toBe(true);
    process.stdout.write('CONC ' + JSON.stringify([...new Set(sim.collisionLog.map((c) => `${c.a.name} <-> ${c.b.name} ${c.depthMm.toFixed(1)}mm t=${c.time.toFixed(2)}`))]) + String.fromCharCode(10));
    expect(sim.collisionLog.filter((c) => c.inRun)).toEqual([]);
  });

  describe('E3Z-LS61: the 5 behaviorCases of validation.json on the real runtime', () => {
    const cases = () => (importPackage(new Uint8Array(readFileSync(FILES.sensor)), 'x.isssensor') as unknown as { ok: true; pkg: { validation: { behaviorCases: { id: string; initial: { productCenterInDetectionFrameMm: number[]; activeOn?: boolean; bound: boolean }; expected: { detected: boolean; di: boolean } }[] } } }).pkg.validation.behaviorCases;
    it.each([['inside'], ['beyond_range'], ['side_miss'], ['behind'], ['reverse_polarity']])('%s — on a sensor that is moved AND rotated', (name) => {
      const c = cases().find((x) => x.id === name)!;
      const d2: DemoProject = { ...demo, objects: demo.objects.map((o) => (o.id === DEMO.sensor ? { ...o, position: [-300, 140, 800] as [number, number, number], rotation: [0, 0, Math.sin(0.5), Math.cos(0.5)] as [number, number, number, number], device: { ...o.device!, params: { ...o.device!.params, ...(c.initial.activeOn === false ? { activeOn: false } : {}) } } } : o)) };
      const { sim } = world(d2); const det = sim.workcell.devices.get(DEMO.sensor) as ObjectDetectorDevice;
      const M = det.detectionWorld(sim.workcell.cx); const w = [0, 1, 2].map((r) => M[r]! * c.initial.productCenterInDetectionFrameMm[0]! + M[4 + r]! * c.initial.productCenterInDetectionFrameMm[1]! + M[8 + r]! * c.initial.productCenterInDetectionFrameMm[2]! + M[12 + r]!);
      sim.workcell.setObjectPose(DEMO.part, [w[0]!, w[1]!, w[2]!]); sim.tick(DT); sim.tick(DT);
      expect(det.detected).toBe(c.expected.detected); expect(det.output).toBe(c.expected.di);
      expect(sim.workcell.bus.effective('ctl_mg400.controller.DI1')).toBe(c.expected.di); // reached the controller through the I/O connection
    });
    it('the zone follows the sensor: after moving it the same part is no longer seen, and an unbound sensor reaches no port', () => {
      const { sim } = world(demo); const det = sim.workcell.devices.get(DEMO.sensor) as ObjectDetectorDevice; sim.workcell.setObjectPose(DEMO.part, [...DEMO.partInZone]); sim.tick(DT); sim.tick(DT); expect(det.detected).toBe(true);
      const moved = world({ ...demo, objects: demo.objects.map((o) => (o.id === DEMO.sensor ? { ...o, position: [-560, 600, 750] as [number, number, number] } : o)) }).sim; moved.workcell.setObjectPose(DEMO.part, [...DEMO.partInZone]); moved.tick(DT); moved.tick(DT);
      expect((moved.workcell.devices.get(DEMO.sensor) as ObjectDetectorDevice).detected).toBe(false);
      const free = world({ ...demo, connections: demo.connections.filter((c) => !c.from.startsWith(DEMO.sensor)) }).sim; free.workcell.setObjectPose(DEMO.part, [...DEMO.partInZone]); free.tick(DT); free.tick(DT);
      expect((free.workcell.devices.get(DEMO.sensor) as ObjectDetectorDevice).detected).toBe(true); expect(free.workcell.bus.effective('ctl_mg400.controller.DI1')).toBe(false); // unbound: nothing is written to any port
    });
    it('range (0..200) is honoured and Test Sensor overrides only locally', () => {
      const { sim } = world({ ...demo, objects: demo.objects.map((o) => (o.id === DEMO.sensor ? { ...o, device: { ...o.device!, params: { rangeMm: 50 } } } : o)) }); const det = sim.workcell.devices.get(DEMO.sensor) as ObjectDetectorDevice;
      sim.workcell.setObjectPose(DEMO.part, [...DEMO.partInZone]); sim.tick(DT); expect(det.detected).toBe(false); // the part is ~100 mm in front of the sensor: out of the shortened range
      det.testForce = true; sim.tick(DT); expect(det.detected).toBe(true); expect(sim.workcell.bus.effective('ctl_mg400.controller.DI1')).toBe(true); det.testForce = null; sim.tick(DT); expect(det.detected).toBe(false);
    });
  });

  it('a Wait DI that never comes blocks only its own controller', () => {
    const { sim } = world(demo, 'warn'); sim.startAll(); sim.runUntil(() => false, 4, DT); // nobody feeds the part: MG400 waits forever for the sensor
    expect(sim.controllers.get(DEMO.ctlMg)!.interp.state).toBe('waiting'); expect(sim.controllers.get(DEMO.ctlCr)!.interp.state).toBe('waiting');
    // drive CR3's DI1 directly: it must run to the end while the MG400 is still waiting
    sim.workcell.bus.force('ctl_cr3.controller.DI1', true); sim.runUntil(() => sim.controllers.get(DEMO.ctlCr)!.interp.state === 'waiting' && sim.workcell.bus.effective('ctl_cr3.controller.DO1') === true, 30, DT);
    expect(sim.workcell.bus.effective('ctl_cr3.controller.DO1')).toBe(true); expect(sim.controllers.get(DEMO.ctlMg)!.interp.state).toBe('waiting'); expect(sim.workcell.bus.effective('ctl_mg400.controller.DO1')).toBe(false);
  });

  it('two MG400 of the same model have separate controllers, programs, ports and state', () => {
    const mgKey = `${robotAdapterId(demo.packages[demo.deviceDefs[0]!.id]!)}:robot`; const second = { ...find(DEMO.mg), id: 'mg_b', name: 'MG400 B', position: [-400, -250, 750] as [number, number, number] };
    const pointsB = demo.points.filter((p) => p.deviceId === DEMO.mg).map((p) => ({ ...p, id: p.id.replace('mg_', 'mgb_'), deviceId: 'mg_b' }));
    const d2: DemoProject = { ...demo, objects: [...demo.objects, second], controllers: [...demo.controllers, { id: 'ctl_b', name: 'Controller MG400 B', robotId: 'mg_b', placement: 'integrated' }], points: [...demo.points, ...pointsB],
      programs: [...demo.programs, { id: 'prog_b', name: 'MG400 B — Main', main: true, breakpoints: [], controllerId: 'ctl_b', workspace: handshakeProgram({ prefix: 'mb', robotKey: mgKey, robot: 'mg_b', controller: 'ctl_b', points: { home: 'mgb_home', p1: 'mgb_p1', p2: 'mgb_p2' }, waitIn: { port: 'DI1', state: 'ON' }, second: { signal: 'ctl_b.controller.DI2', state: 'ON' } }) }] };
    const { sim, diag } = world(d2, 'warn'); expect(diag).toEqual([]); expect(sim.controllers.size).toBe(3);
    expect(sim.workcell.bus.get('ctl_b.controller.DO1')).toBeDefined(); expect(sim.workcell.bus.get('ctl_b.controller.DO1')).not.toBe(sim.workcell.bus.get('ctl_mg400.controller.DO1'));
    sim.workcell.bus.force('ctl_b.controller.DI1', true); sim.startController('ctl_b'); sim.runUntil(() => sim.workcell.bus.effective('ctl_b.controller.DO1') === true, 12, DT);
    expect(sim.workcell.bus.effective('ctl_b.controller.DO1')).toBe(true); expect(sim.workcell.bus.effective('ctl_mg400.controller.DO1')).toBe(false); // the other MG400 is untouched
    expect(robotOf(sim, DEMO.mg).mc.joints).toEqual(robotOf(sim, DEMO.mg).homeJoints); expect(robotOf(sim, 'mg_b').mc.joints).not.toEqual(robotOf(sim, 'mg_b').homeJoints); expect(sim.controllers.get(DEMO.ctlMg)!.interp.state).toBe('ready');
  });

  it('a controller cannot command another controller\'s robot or touch its ports (rejected at compile time and at run time)', () => {
    const mgProg = demo.programs.find((p) => p.controllerId === DEMO.ctlMg)!;
    const stolen = { ...mgProg, controllerId: DEMO.ctlCr }; const d2 = { ...demo, programs: [demo.programs.find((p) => p.controllerId === DEMO.ctlCr)!, stolen] };
    const { sim } = world(d2); const r = compileProgramSet([stolen], buildCompileContext(sim.workcell, new BlockRegistry(), DEMO.ctlCr));
    expect(r.hasErrors).toBe(true); expect(r.diagnostics.map((d) => d.message).join(' | ')).toMatch(/không tồn tại|không hợp lệ|không có/i);
    const host = sim.workcell.hostFor({ id: DEMO.ctlCr, name: 'Controller CR3', robotId: DEMO.cr });
    expect(host.devices.startAction({ task: 'main', device: DEMO.mg, action: 'home', args: {} })).toMatchObject({ ok: false });
    expect(host.signals.write('ctl_mg400.controller.DO1', true)).toMatch(/controller khác/); expect(host.signals.has('ctl_mg400.controller.DO1')).toBe(false);
  });

  it('Pause / Resume / Stop: one controller at a time, then everything', () => {
    const { sim } = world(demo, 'warn'); sim.workcell.setObjectPose(DEMO.part, [...DEMO.partInZone]); sim.startAll(); const mg = robotOf(sim, DEMO.mg), cr = robotOf(sim, DEMO.cr);
    sim.runUntil(() => mg.mc.busy && sim.time > 0.05, 30, DT); // MG400 is in the middle of its first move
    sim.pauseController(DEMO.ctlMg); sim.runUntil(() => false, 0.2, DT); const frozen = [...mg.mc.joints]; const crBefore = [...cr.mc.joints]; sim.runUntil(() => false, 0.6, DT);
    expect(sim.controllers.get(DEMO.ctlMg)!.interp.state).toBe('paused'); expect(mg.mc.joints).toEqual(frozen); // the paused controller's robot does not move…
    expect(cr.mc.joints.some((v, i) => Math.abs(v - crBefore[i]!) > 1e-6) || sim.controllers.get(DEMO.ctlCr)!.interp.state !== 'running').toBe(true); // …the other one is unaffected
    sim.resumeController(DEMO.ctlMg); expect(finishAll(sim).ok).toBe(true); expect(sim.controllers.get(DEMO.ctlMg)!.interp.state).toBe('completed');
    // stop in the middle of a move
    const w2 = world(demo, 'warn').sim; w2.workcell.setObjectPose(DEMO.part, [...DEMO.partInZone]); w2.startAll(); const m = robotOf(w2, DEMO.mg); w2.runUntil(() => m.mc.busy && w2.time > 0.05, 30, DT); w2.runUntil(() => false, 0.1, DT); expect(m.mc.busy).toBe(true); w2.stopController(DEMO.ctlMg); // stopped in the middle of a MoveJ
    expect(w2.controllers.get(DEMO.ctlMg)!.interp.state).toBe('ready'); expect(m.mc.busy).toBe(false); const at = [...m.mc.joints]; w2.runUntil(() => false, 0.5, DT); expect(m.mc.joints).toEqual(at); expect(m.packageSolver.checkLimits(at)).toBeNull();
    expect(w2.controllers.get(DEMO.ctlCr)!.interp.state).not.toBe('ready'); // the other controller keeps its own state
    w2.pauseAll(); expect([...w2.controllers.values()].every((r) => r.interp.state !== 'running')).toBe(true); w2.resumeAll(); w2.stopAll(); expect([...w2.controllers.values()].every((r) => r.interp.state === 'ready')).toBe(true);
    // the program can be started again after a Stop
    w2.startController(DEMO.ctlMg); expect(w2.controllers.get(DEMO.ctlMg)!.interp.state).toMatch(/running|waiting/);
    // Reset returns the world to the initial state and keeps the programs
    w2.reset(); expect(robotOf(w2, DEMO.mg).mc.joints).toEqual(robotOf(w2, DEMO.mg).homeJoints); expect(w2.controllers.get(DEMO.ctlMg)!.interp.state).toBe('ready'); expect(w2.workcell.bus.effective('ctl_mg400.controller.DO1')).toBe(false);
  });

  it('an unreachable MoveL target is a runtime error at the block; the robot does not move', () => {
    const bad = JSON.parse(JSON.stringify(demo)) as DemoProject; const p = bad.points.find((x) => x.id === 'mg_p2')!; p.cartesian = [5000, 0, 800, 0]; p.joints = []; // a pose nobody can reach
    const { sim, diag } = world(bad, 'warn', false); expect(diag).toEqual([]); sim.workcell.setObjectPose(DEMO.part, [...DEMO.partInZone]); sim.startAll(); sim.runUntil(() => ['error', 'completed'].includes(sim.controllers.get(DEMO.ctlMg)!.interp.state), 60, DT);
    const rt = sim.controllers.get(DEMO.ctlMg)!; expect(rt.interp.state).toBe('error'); expect(rt.interp.error?.message).toMatch(/không|ngoài|vùng|giới hạn/i); expect(rt.interp.error?.blockId).toBeTruthy();
    expect(sim.controllers.get(DEMO.ctlCr)!.interp.state).not.toBe('error'); // CR3 is not affected by the MG400's fault
  });

  it('a sensor attached to the CR3 flange frame follows the flange live (parent-child), and detects from there', () => {
    const cr = demo.packages[demo.deviceDefs[1]!.id]!; const flange = cr.device.kinematics!.flangeFrameId;
    const att = { ...demo, objects: demo.objects.map((o) => (o.id === DEMO.sensor ? { ...o, attachment: { parentId: DEMO.cr, parentFrameId: flange, offset: { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number] } } } : o)) };
    const { sim } = world(att, 'disabled'); const r = robotOf(sim, DEMO.cr); const tree = r.packageSolver.tree; const base = sim.workcell.worldMatrix(DEMO.cr);
    const want = (q: number[]) => mat4.multiply(base, tree.frameWorld(q, flange));
    const near = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i]!))) < 1e-6;
    expect(near(sim.workcell.worldMatrix(DEMO.sensor), want(r.mc.joints))).toBe(true);
    const q2 = [20, 30, 100, 10, 40, 15]; r.mc.setJoints(q2); expect(near(sim.workcell.worldMatrix(DEMO.sensor), want(q2))).toBe(true); // moved with the robot
    expect(near(sim.workcell.worldMatrix(DEMO.sensor), want(r.homeJoints))).toBe(false);
    // a missing parent falls back to the object's own pose (no crash)
    const orphan = { ...demo, objects: demo.objects.map((o) => (o.id === DEMO.sensor ? { ...o, attachment: { parentId: 'nope', offset: { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number] } } } : o)) };
    expect(near(world(orphan, 'disabled').sim.workcell.worldMatrix(DEMO.sensor), mat4.compose(demo.objects.find((o) => o.id === DEMO.sensor)!.position, [0, 0, 0, 1]))).toBe(true);
  });
});
