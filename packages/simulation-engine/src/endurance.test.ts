// 1,000 cycles of the complete workcell on the real engine. Several minutes: opt in with LONG=1 (CI does).
//   $env:LONG='1'; pnpm vitest run packages/simulation-engine/src/endurance
import { describe, it, expect } from 'vitest';
import { BlockRegistry } from '@iss/program-runtime';
import { Simulation, compileForWorkcell, exampleInput, example5, initRapier } from './index';

const DT = 1 / 250;
describe.skipIf(!process.env.LONG)('endurance', () => {
  it('runs 1,000 cycles headless: completes, no errors, every product placed, bounded memory', async () => {
    await initRapier();
    const errors: string[] = []; const sim = new Simulation((l, m) => { if (l === 'error') errors.push(m); });
    const ex = example5(1000); sim.build(exampleInput(ex)); const r = compileForWorkcell(ex.workspace, sim.workcell, new BlockRegistry()); sim.load(r.program); sim.interp.start();
    const heap: number[] = []; let next = 0; const t0 = performance.now();
    sim.runUntil(() => {
      if (sim.time >= next) { next += 673; heap.push(process.memoryUsage().heapUsed / 1048576); } // roughly every 100 cycles
      return sim.interp.state === 'completed' || sim.interp.state === 'error';
    }, 20000, DT);
    expect(sim.interp.state, JSON.stringify(sim.interp.error)).toBe('completed'); expect(errors).toEqual([]);
    const products = [...sim.workcell.objects.objects.values()];
    expect(products).toHaveLength(1000); expect(products.filter((o) => o.owner.kind === 'free' && o.pos[1] > 120)).toHaveLength(1000);
    expect(sim.interp.globals.get('n')).toBe(1000);
    expect(sim.trace.length).toBeLessThanOrEqual(sim.traceCap);
    // note: past ~200k events the trace keeps only the newest ones, so run metrics then cover the tail of the run
    process.stdout.write(`ENDURANCE cycles=1000 simSeconds=${sim.interp.time.toFixed(1)} wallSeconds=${((performance.now() - t0) / 1000).toFixed(1)} traceEvents=${sim.trace.length} heapMB=${heap.map((v) => v.toFixed(0)).join(',')}\n`);
    expect(Math.max(...heap)).toBeLessThan(600);
  }, 1_800_000);
});
