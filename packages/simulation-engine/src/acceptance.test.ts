import { describe, it, expect } from 'vitest';
import { BlockRegistry, type JWorkspace } from '@iss/program-runtime';
import { Simulation, compileForWorkcell, exampleInput, example5, type ExampleProject } from './index';

const DT = 1 / 250;
function setup(ex: ExampleProject) {
  const logs: string[] = []; const sim = new Simulation((l, m) => logs.push(`${l}:${m}`));
  sim.build(exampleInput(ex)); const r = compileForWorkcell(ex.workspace as JWorkspace, sim.workcell, new BlockRegistry(), ex.title);
  if (r.hasErrors) throw new Error(JSON.stringify(r.diagnostics));
  sim.load(r.program); sim.interp.start(); return { sim, logs };
}
const fingerprint = (sim: Simulation, logs: string[]) => JSON.stringify({
  state: sim.interp.state, t: Number(sim.interp.time.toFixed(6)), globals: sim.interp.snapshot().globals,
  objects: [...sim.workcell.objects.objects.values()].map((o) => [o.id, o.pos.map((v) => Number(v.toFixed(4))), o.owner.kind]),
  robot: sim.workcell.robots.get('ex5_robot')!.mc.joints.map((v) => Number(v.toFixed(5))),
  logs: logs.filter((l) => l.includes('đã gắp') || l.includes('đã nhả')).length, signals: [...sim.workcell.bus.signals.values()].filter((s) => s.id.endsWith('.DI2')).map((s) => [s.id, s.value]),
});

describe('Phase 2 acceptance: complete workcell', () => {
  it('runs 100 cycles headless on the real engine: deterministic, no hang, 100 products placed', () => {
    const t0 = Date.now(); const a = setup(example5(100));
    const res = a.sim.runUntil(() => a.sim.interp.state === 'completed' || a.sim.interp.state === 'error', 5000, DT);
    const wall = Date.now() - t0;
    expect(a.sim.interp.state, JSON.stringify(a.sim.interp.error)).toBe('completed'); expect(res.ok).toBe(true);
    const objs = [...a.sim.workcell.objects.objects.values()];
    expect(objs.filter((o) => o.id.includes('#p'))).toHaveLength(100);
    expect(objs.filter((o) => o.id.includes('#p') && o.owner.kind === 'free' && o.pos[1] > 120 && Math.abs(o.pos[2] - 190) < 0.5)).toHaveLength(100); // all 100 sit on the tray
    expect(a.sim.interp.globals.get('n')).toBe(100);
    expect(a.logs.filter((l) => l.includes('đã gắp'))).toHaveLength(100); expect(a.logs.filter((l) => l.includes('đã nhả'))).toHaveLength(100);
    expect(a.logs.some((l) => l.startsWith('error:'))).toBe(false);
    console.log(`PHASE2_100CYCLES simTime=${a.sim.interp.time.toFixed(1)}s cycleTime=${(a.sim.interp.time / 100).toFixed(2)}s wall=${wall}ms steps=${Math.round(res.simTime / DT)}`);
    // determinism: a second independent run gives a byte-identical fingerprint
    const b = setup(example5(100)); b.sim.runUntil(() => b.sim.interp.state === 'completed', 5000, DT);
    expect(fingerprint(b.sim, b.logs)).toBe(fingerprint(a.sim, a.logs));
  }, 180_000);

  it('same program at different render rates and simulation speeds gives identical results', () => {
    const patterns: { name: string; speed: number; frames: number[] }[] = [
      { name: '60fps x1', speed: 1, frames: [1 / 60] }, { name: '144fps x1', speed: 1, frames: [1 / 144] }, { name: 'jitter x1', speed: 1, frames: [0.003, 0.031, 0.012, 0.007] },
      { name: '30fps x5', speed: 5, frames: [1 / 30] }, { name: '60fps x10', speed: 10, frames: [1 / 60] }, { name: 'jitter x0.5', speed: 0.5, frames: [0.016, 0.02, 0.009] },
    ];
    const results = patterns.map((p) => {
      const m = setup(example5(3)); m.sim.speed = p.speed; let i = 0, guard = 0;
      while (m.sim.interp.state !== 'completed' && m.sim.interp.state !== 'error' && guard++ < 2_000_000) m.sim.advance(p.frames[i++ % p.frames.length]!);
      return { name: p.name, fp: fingerprint(m.sim, m.logs), state: m.sim.interp.state };
    });
    for (const r of results) expect(r.state, r.name).toBe('completed');
    for (const r of results) expect(r.fp, r.name).toBe(results[0]!.fp);
  }, 180_000);

  it('pause freezes every subsystem; resume continues; stop+reset restores the workcell; rerun is identical', () => {
    const m = setup(example5(2)); const sim = m.sim;
    sim.runUntil(() => sim.time > 6, 60, DT); expect(['running', 'waiting']).toContain(sim.interp.state);
    const strip = (f: string) => f.replace(/"state":"[a-z]+",/, ''); const before = fingerprint(sim, m.logs); sim.interp.pause(); for (let i = 0; i < 500; i++) sim.advance(1 / 60); // paused: clock keeps being fed, nothing moves
    expect(strip(fingerprint(sim, m.logs))).toBe(strip(before));
    sim.interp.resume(); sim.runUntil(() => sim.interp.state === 'completed', 200, DT); const first = fingerprint(sim, m.logs);
    sim.reset(); expect(sim.workcell.objects.objects.size).toBe(0); expect(sim.workcell.robots.get('ex5_robot')!.mc.joints).toEqual([0, 0, 0, 0]);
    m.logs.length = 0; const comp = compileForWorkcell(example5(2).workspace, sim.workcell, new BlockRegistry()); sim.load(comp.program); sim.interp.start();
    sim.runUntil(() => sim.interp.state === 'completed', 200, DT); expect(fingerprint(sim, m.logs)).toBe(first);
  }, 180_000);

  it('breakpoint on Close Gripper pauses in a consistent state; resume grasps; stop mid-run cancels motion', () => {
    const ex = example5(2); const logs: string[] = []; const sim = new Simulation((l, m) => logs.push(l + ':' + m));
    sim.build(exampleInput(ex)); const r = compileForWorkcell(ex.workspace, sim.workcell, new BlockRegistry()); sim.load(r.program);
    const find = (list: unknown[]): { blockId: string } | undefined => { for (const s of list as { op: string; action?: string; body?: unknown[]; blockId: string }[]) { if (s.op === 'DEVICE' && s.action === 'close') return s; if (s.body) { const f = find(s.body); if (f) return f; } } return undefined; };
    const close = find(r.program.main)!; expect(close).toBeDefined(); sim.interp.breakpoints.add(close.blockId); sim.interp.start();
    sim.runUntil(() => sim.interp.state === 'paused', 120, DT); expect(sim.interp.state).toBe('paused');
    expect(sim.interp.snapshot().tasks[0]!.blockId).toBe(close.blockId);
    const rb = sim.workcell.robots.get('ex5_robot')!; expect(rb.mc.busy).toBe(false); // the preceding MoveL finished: consistent state
    expect(sim.workcell.devices.get('ex5_grip')!.getState('holding')).toBe(false); expect(sim.workcell.devices.get('ex5_grip')!.getState('closed')).toBe(false);
    const tcp = rb.mc.tcp; expect(Math.hypot(tcp[0]! - 330, tcp[1]! + 60, tcp[2]! - 210)).toBeLessThan(1e-3); // exactly at the pick point
    sim.interp.resume(); sim.runUntil(() => sim.interp.state === 'paused' || sim.workcell.devices.get('ex5_grip')!.getState('holding') === true, 20, DT);
    expect(sim.workcell.devices.get('ex5_grip')!.getState('holding')).toBe(true);
    sim.interp.breakpoints.clear(); sim.runUntil(() => rb.mc.busy, 20, DT); sim.interp.stop();
    expect(sim.interp.state).toBe('ready'); expect(rb.mc.busy).toBe(false);
  });
});
