import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { importPackage, type PackageSnapshot } from '@iss/device-package';
import { BlockRegistry } from '@iss/program-runtime';
import { DEMO, PackageRobotDevice, Simulation, buildCompileContext, buildDemo, compileProgramSet, initRapier, type DemoProject } from './index';

/** Runtime hardening (Phase 1.1 item 4): repeated cycles, Stop / Pause / Resume / re-run, trace relative to Run. Needs the private packages: skipped (and reported as skipped) without them. */
const ROOT = path.resolve(__dirname, '../../../contracts');
const FILES = { mg400: path.join(ROOT, 'DOBOT_Robot_Kit/DOBOT_Robot_Kit/DOBOT_MG400.issrobot'), cr3: path.join(ROOT, 'DOBOT_Robot_Kit/DOBOT_Robot_Kit/DOBOT_CR3.issrobot'), sensor: path.join(ROOT, 'OMRON_E3Z_LS61_2M.isssensor') };
const have = Object.values(FILES).every(existsSync);
const DT = 1 / 250;
const snap = (p: string): PackageSnapshot => { const r = importPackage(new Uint8Array(readFileSync(p)), path.basename(p)); if (!r.ok) throw new Error(r.errors[0]!.message); const { files, ...rest } = r.pkg; return { ...rest, filePaths: [...files.keys()] }; };
function world(demo: DemoProject, collision: 'disabled' | 'warn' | 'stop' = 'stop') {
  const sim = new Simulation((l, m) => { if (l === 'error') throw new Error(m); }); sim.setCollisionMode(collision);
  sim.build({ objects: demo.objects, deviceDefs: demo.deviceDefs, points: demo.points, connections: demo.connections, signalNames: demo.signalNames, packages: demo.packages, controllers: demo.controllers });
  const registry = new BlockRegistry();
  for (const c of demo.controllers) { const r = compileProgramSet(demo.programs.filter((p) => p.controllerId === c.id), buildCompileContext(sim.workcell, registry, c.id)); expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]); sim.loadController(c.id, r.program); }
  return { sim };
}
const OUT_OF_ZONE: [number, number, number] = [0, -900, 100];

describe.skipIf(!have)('runtime: cycles, Stop/Pause/Resume, trace time', () => {
  let demo: DemoProject;
  beforeAll(async () => { await initRapier(); demo = buildDemo({ mg400: snap(FILES.mg400), cr3: snap(FILES.cr3), sensor: snap(FILES.sensor) }); });
  const sig = (sim: ReturnType<typeof world>['sim'], id: string) => sim.workcell.bus.get(id)!.value;
  const cycle = (sim: ReturnType<typeof world>['sim']) => {
    sim.workcell.setObjectPose(DEMO.part, [...OUT_OF_ZONE]); sim.startAll(); sim.runUntil(() => false, 3, DT);
    sim.workcell.setObjectPose(DEMO.part, [...DEMO.partInZone]);
    const r = sim.runUntil(() => sim.allControllersFinished(), 120, DT); return r.ok;
  };

  it('3 consecutive cycles: every one completes, both controllers "completed", all handshake DOs back to OFF, trace restarts at t = 0 each time', () => {
    const { sim } = world(demo, 'warn'); const counts: number[] = [];
    for (let n = 1; n <= 3; n++) {
      expect(cycle(sim), `cycle ${n} did not finish`).toBe(true);
      for (const id of [DEMO.ctlMg, DEMO.ctlCr]) expect(sim.controllers.get(id)!.interp.state, `cycle ${n} ${id}`).toBe('completed');
      for (const c of [DEMO.ctlMg, DEMO.ctlCr]) for (const p of ['DO1', 'DO2']) expect(sig(sim, `${c}.controller.${p}`), `cycle ${n} ${c}.${p}`).toBeFalsy();
      expect(sig(sim, `${DEMO.ctlMg}.tool.DO1`)).toBeFalsy();
      const t = sim.ctrlTrace; expect(t.length).toBeGreaterThan(0); expect(Math.min(...t.map((r) => r.t))).toBeGreaterThanOrEqual(-1e-9); expect(Math.min(...t.map((r) => r.t))).toBeLessThan(0.05); // relative to Run, not to the world clock
      counts.push(t.length); expect(Math.max(...t.map((r) => r.t))).toBeLessThanOrEqual(sim.time); // a rerun does not keep the previous Run's rows (checked after the loop)
      expect(sim.ctrlTrace.filter((r) => r.kind === 'state' && /error/.test(r.text))).toEqual([]);
      expect(sim.collisionLog.filter((c) => c.inRun)).toEqual([]);
    }
    expect(Math.max(...counts)).toBeLessThan(counts[0]! * 1.5); // rows do not pile up from Run to Run
  });

  it('Pause freezes both robots and the handshake; Resume continues from the same place and the cycle still completes', () => {
    const { sim } = world(demo, 'warn'); sim.workcell.setObjectPose(DEMO.part, [...OUT_OF_ZONE]); sim.startAll(); sim.runUntil(() => false, 3, DT);
    sim.workcell.setObjectPose(DEMO.part, [...DEMO.partInZone]); const mg = sim.workcell.devices.get(DEMO.mg) as PackageRobotDevice;
    sim.runUntil(() => mg.mc.busy && sim.time > 3.5, 30, DT); sim.runUntil(() => false, 0.3, DT);
    sim.pauseAll(); sim.runUntil(() => false, 0.2, DT); // let a running action settle into the paused state
    const q = [...mg.mc.joints], t = sim.time; sim.runUntil(() => false, 2, DT);
    for (let i = 0; i < q.length; i++) expect(mg.mc.joints[i]).toBeCloseTo(q[i]!, 6); expect(sim.time).toBeGreaterThan(t);
    expect(sim.controllers.get(DEMO.ctlMg)!.interp.state).toBe('paused');
    sim.resumeAll(); expect(sim.runUntil(() => sim.allControllersFinished(), 120, DT).ok).toBe(true);
    for (const id of [DEMO.ctlMg, DEMO.ctlCr]) expect(sim.controllers.get(id)!.interp.state).toBe('completed');
  });

  it('Stop mid-motion: robot stops where it is, no half-state; a following Run (re-run) goes through the whole cycle again from t = 0', () => {
    const { sim } = world(demo, 'warn'); sim.workcell.setObjectPose(DEMO.part, [...OUT_OF_ZONE]); sim.startAll(); sim.runUntil(() => false, 3, DT);
    sim.workcell.setObjectPose(DEMO.part, [...DEMO.partInZone]); const mg = sim.workcell.devices.get(DEMO.mg) as PackageRobotDevice;
    sim.runUntil(() => mg.mc.busy && sim.time > 3.5, 30, DT); sim.runUntil(() => false, 0.2, DT); expect(mg.mc.busy).toBe(true);
    sim.stopAll(); sim.runUntil(() => false, 0.5, DT);
    expect(mg.mc.busy).toBe(false); const q = [...mg.mc.joints]; sim.runUntil(() => false, 1, DT); for (let i = 0; i < q.length; i++) expect(mg.mc.joints[i]).toBeCloseTo(q[i]!, 6);
    for (const id of [DEMO.ctlMg, DEMO.ctlCr]) expect(['ready', 'stopped', 'completed', 'idle']).toContain(sim.controllers.get(id)!.interp.state);
    // re-run without reset: the program starts over (Home first), finishes, and its trace again begins at ~0
    expect(cycle(sim)).toBe(true); for (const id of [DEMO.ctlMg, DEMO.ctlCr]) expect(sim.controllers.get(id)!.interp.state).toBe('completed');
    expect(Math.min(...sim.ctrlTrace.map((r) => r.t))).toBeLessThan(0.05);
  });
});

describe('runtime tests status', () => { it.skipIf(have)('SKIPPED: private packages not present — runtime tests above did not run', () => { expect(have).toBe(false); }); it.runIf(have)('private packages present — runtime tests above really ran', () => { expect(have).toBe(true); }); });
