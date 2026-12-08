// Headless engine benchmark. Measurement only; opt in with BENCH=1:
//   $env:BENCH='1'; pnpm vitest run tests/bench
import { describe, it, expect } from 'vitest';
import v8 from 'node:v8';
import vm from 'node:vm';
import { BlockRegistry, type JWorkspace } from '../../packages/program-runtime/src/index';
import { Simulation, compileForWorkcell, exampleInput, example5, example8, example9, initRapier, type ExampleProject, type CollisionMode } from '../../packages/simulation-engine/src/index';

const DT = 1 / 250;
const pct = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))]!;
const stats = (a: number[]) => ({ n: a.length, avg: +(a.reduce((s, v) => s + v, 0) / a.length).toFixed(4), p50: +pct(a, 0.5).toFixed(4), p95: +pct(a, 0.95).toFixed(4), p99: +pct(a, 0.99).toFixed(4), max: +pct(a, 1).toFixed(3) });
const out = (k: string, v: unknown) => process.stdout.write(`BENCH ${k} ${JSON.stringify(v)}\n`);

function setup(ex: ExampleProject, mode: 'kinematic' | 'physics', col: CollisionMode, sim = new Simulation()) {
  sim.workcell.mode = mode; sim.setCollisionMode(col); sim.build(exampleInput(ex));
  const r = compileForWorkcell(ex.workspace as JWorkspace, sim.workcell, new BlockRegistry(), ex.title);
  if (r.hasErrors) throw new Error(JSON.stringify(r.diagnostics));
  sim.load(r.program); sim.interp.start(); return { sim, program: r.program };
}
const finished = (sim: Simulation) => sim.interp.state === 'completed' || sim.interp.state === 'error';
function ticks(sim: Simulation, maxSim: number) {
  const ms: number[] = []; let last = performance.now();
  sim.runUntil(() => { const now = performance.now(); ms.push(now - last); last = now; return finished(sim); }, maxSim, DT);
  ms.shift(); return stats(ms);
}

describe.skipIf(!process.env.BENCH)('engine benchmark', () => {
  it('compile / build / tick time / 100 cycles', async () => {
    await initRapier();
    const compile: number[] = [], build: number[] = [];
    const ex = example5(100);
    for (let i = 0; i < 30; i++) {
      const sim = new Simulation(); let t = performance.now(); sim.build(exampleInput(ex)); build.push(performance.now() - t);
      t = performance.now(); compileForWorkcell(ex.workspace as JWorkspace, sim.workcell, new BlockRegistry(), ex.title); compile.push(performance.now() - t);
    }
    out('compile_ex5_ms', stats(compile)); out('build_ex5_ms', stats(build));

    const walls: number[] = []; let simTime = 0;
    for (let i = 0; i < 3; i++) { const { sim } = setup(example5(100), 'kinematic', 'disabled'); const t = performance.now(); sim.runUntil(() => finished(sim), 5000, DT); walls.push(performance.now() - t); expect(sim.interp.state).toBe('completed'); simTime = sim.interp.time; }
    out('100cycle_kinematic', { simSeconds: +simTime.toFixed(1), wallMs: walls.map(Math.round) });

    for (const [name, e, mode, col] of [['ex9_kin_off', example9(10), 'kinematic', 'disabled'], ['ex9_kin_warn', example9(10), 'kinematic', 'warn'], ['ex8_phys_off', example8(10), 'physics', 'disabled'], ['ex8_phys_warn', example8(10), 'physics', 'warn']] as const) {
      const { sim } = setup(e, mode, col); out(`tick_ms_${name}`, ticks(sim, 1000)); expect(sim.interp.state).toBe('completed');
      if (name === 'ex9_kin_warn') { const ids = [...sim.workcell.objects.objects.keys()].filter((id) => id.includes('#p')); out('kinematic_spawned_products_with_collider', { products: ids.length, withCollider: ids.filter((id) => sim.workcell.collision.has(id)).length }); }
    }

    for (const n of [30, 100, 300, 1000]) {
      const e = example9(1); const base = exampleInput(e);
      const template = exampleInput(example8(1)).objects.find((o) => o.kind !== 'device' && o.primitive?.shape === 'box' && !o.product)!;
      const boxes = Array.from({ length: n }, (_, i) => ({ ...template, id: `bench_box${i}`, name: `B${i}`, parentId: null, position: [-2000 + (i % 40) * 120, 900 + Math.floor(i / 40) * 120, 25] as [number, number, number], scale: [1, 1, 1] as [number, number, number], primitive: { shape: 'box' as const, size: [50, 50, 50] } }));
      const sim = new Simulation(); sim.setCollisionMode('warn'); sim.build({ ...base, objects: [...base.objects, ...boxes] });
      const r = compileForWorkcell(e.workspace as JWorkspace, sim.workcell, new BlockRegistry()); sim.load(r.program); sim.interp.start();
      out(`tick_ms_ex9_warn_plus_${n}_boxes`, ticks(sim, 10));
    }
  }, 600_000);

  it('memory across repeated run / reset (physics + collision)', async () => {
    await initRapier(); v8.setFlagsFromString('--expose-gc'); const gc = vm.runInNewContext('gc') as () => void;
    const sim = new Simulation(); const { program } = setup(example8(3), 'physics', 'warn', sim); sim.recordPaths = true;
    const samples: { iteration: number; heapMB: number; arrayBuffersMB: number; rssMB: number }[] = [];
    for (let i = 1; i <= 200; i++) {
      sim.runUntil(() => finished(sim), 400, DT); expect(sim.interp.state).toBe('completed');
      sim.reset(); sim.load(program); sim.interp.start();
      if (i === 1 || i === 10 || i % 50 === 0) { gc(); gc(); const m = process.memoryUsage(); const mb = (v: number) => +(v / 1048576).toFixed(1); samples.push({ iteration: i, heapMB: mb(m.heapUsed), arrayBuffersMB: mb(m.arrayBuffers), rssMB: mb(m.rss) }); }
    }
    out('memory_ex8_run_reset', samples);
  }, 900_000);
});
