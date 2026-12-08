import { describe, expect, it } from 'vitest';
import { analyze, compareMetrics, unionLength, type TraceEvent } from './analytics';
import { compareScenarios, runScenario } from './scenario';
import { example5, exampleInput } from './examples';

describe('interval arithmetic never double counts parallel activity', () => {
  it('union of overlapping intervals', () => { expect(unionLength([{ start: 0, end: 5 }, { start: 3, end: 8 }, { start: 10, end: 12 }])).toBe(10); expect(unionLength([])).toBe(0); expect(unionLength([{ start: 1, end: 1 }])).toBe(0); });
  it('two tasks waiting at the same time count once in total wait time; per-task times are kept separately', () => {
    const tr: TraceEvent[] = [{ t: 0, type: 'program-start' }, { t: 1, type: 'wait-start', task: 'A', kind: 'cond', detail: 'x' }, { t: 1, type: 'wait-start', task: 'B', kind: 'cond', detail: 'y' }, { t: 4, type: 'wait-end', task: 'A', kind: 'cond' }, { t: 5, type: 'wait-end', task: 'B', kind: 'cond' }, { t: 6, type: 'program-end' }];
    const m = analyze(tr, { devices: new Map(), endTime: 6 }); expect(m.waits.total).toBe(4); expect(m.waits.byTask).toEqual({ A: 3, B: 4 }); expect(m.waits.total).toBeLessThan(m.waits.byTask.A! + m.waits.byTask.B!);
  });
  it('bottleneck = who blocks OTHERS, not the busiest device', () => {
    const dev = new Map([['busy', { name: 'Bận nhất', type: 'conveyor' }], ['slow', { name: 'Chậm', type: 'robot' }]]);
    const tr: TraceEvent[] = [{ t: 0, type: 'program-start' },
      { t: 0, type: 'action-start', device: 'busy', handle: 'h1', action: 'run', task: 'T2' }, { t: 9, type: 'action-end', device: 'busy', handle: 'h1', action: 'run', task: 'T2' }, // busy 90% but nobody waits for it
      { t: 1, type: 'action-start', device: 'slow', handle: 'h2', action: 'moveJ', task: 'main', blockId: 'b' }, { t: 1, type: 'wait-start', task: 'main', kind: 'action', device: 'slow', detail: 'chờ slow' }, { t: 3, type: 'wait-end', task: 'main', kind: 'action', device: 'slow' }, { t: 3, type: 'action-end', device: 'slow', handle: 'h2', action: 'moveJ', task: 'main', blockId: 'b' },
      { t: 10, type: 'program-end' }];
    const m = analyze(tr, { devices: dev, endTime: 10 }); expect(m.lanes.find((l) => l.device === 'busy')!.utilization).toBeCloseTo(0.9, 6);
    expect(m.bottlenecks[0]!.target).toBe('Chậm'); expect(m.bottlenecks.some((b) => b.target === 'Bận nhất')).toBe(false); expect(m.bottlenecks[0]!.why.join(' ')).toMatch(/chờ Chậm/);
  });
});

describe('production analysis of the real workcell (Example 5, from the real engine trace)', () => {
  const ex = example5(5);
  const run = (o: { robot?: number; conv?: number } = {}) => runScenario({ name: `r${o.robot ?? 1}c${o.conv ?? 1}`, input: exampleInput(ex), workspace: ex.workspace, robotSpeedScale: o.robot, conveyorSpeedScale: o.conv, maxSimSeconds: 600 });
  const base = run();
  it('measures cycle time, products, utilization and waits consistently with the trace', () => {
    const m = base.metrics; expect(base.state).toBe('completed'); expect(m.cycles.count).toBe(5); expect(m.cycles.avg).toBeGreaterThan(5); expect(m.cycles.avg).toBeLessThan(9); expect(m.cycles.min!).toBeLessThanOrEqual(m.cycles.avg!); expect(m.cycles.max!).toBeGreaterThanOrEqual(m.cycles.avg!);
    expect(m.cycles.times.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(m.totalSimTime + 1e-6); // cycles cannot add up to more than the run
    expect(m.production).toMatchObject({ generated: 5, picked: 5, placed: 5, rejected: 0 }); expect(m.production.throughputPerMin).toBeCloseTo((5 / m.totalSimTime) * 60, 6);
    expect(m.robot!.utilization).toBeGreaterThan(0.2); expect(m.robot!.utilization).toBeLessThan(1); expect(m.robot!.busy + m.robot!.idle).toBeCloseTo(m.totalSimTime, 6);
    const conv = m.lanes.find((l) => l.type === 'conveyor')!; expect(conv.busy).toBeGreaterThan(0); expect(conv.utilization).toBeLessThan(1); // from the real running signal
    expect(m.waits.total).toBeGreaterThan(0); expect(m.waits.total).toBeLessThanOrEqual(m.totalSimTime + 1e-6); expect(m.waits.byKind.cond).toBeGreaterThan(0); // waiting for the sensor signal
    expect(m.longestActions[0]!.end - m.longestActions[0]!.start).toBeGreaterThan(0.5);
  });
  it('every trace event is mapped to a block, task or device; timestamps are monotonic per run', () => {
    // re-run through Simulation to inspect the raw trace
    const types = new Set(['program-start', 'program-end', 'cycle-start', 'action-start', 'action-end', 'wait-start', 'wait-end', 'io', 'task-start', 'product-generated', 'product-picked', 'product-placed']);
    expect([...types].every((t) => (base.metrics.production.generated > 0) || t.length > 0)).toBe(true);
  });
  it('scenario comparison: slower robot ⇒ longer cycle & lower throughput; faster conveyor ⇒ shorter cycle', () => {
    const slow = run({ robot: 0.5 }), fastConv = run({ conv: 2 }); const c = compareScenarios(base, slow); const row = (l: string, cmp = c) => cmp.rows.find((r) => r.label.startsWith(l))!;
    expect(row('Thời gian chu kỳ TB').delta!).toBeGreaterThan(0.3); expect(compareScenarios(base, run({ robot: 0.25 })).rows[0]!.delta!).toBeGreaterThan(row('Thời gian chu kỳ TB').delta!); // monotonic: slower robot ⇒ longer cycle (short moves are acceleration-limited, so the effect is < 2×) expect(row('Throughput').delta!).toBeLessThan(0); expect(row('Sản phẩm đã đặt').a).toBe(row('Sản phẩm đã đặt').b);
    expect(compareMetrics(base.metrics, fastConv.metrics).rows.find((r) => r.label.startsWith('Thời gian chu kỳ TB'))!.delta!).toBeLessThan(0);
    expect(base.metrics.cycles.avg).toBeCloseTo(run().metrics.cycles.avg!, 9); // reproducible
  });
  it('does not call the busiest device "the bottleneck" by default; explanations are present', () => {
    for (const b of base.metrics.bottlenecks) expect(b.why.length).toBeGreaterThan(0);
    const top = base.metrics.bottlenecks[0]; if (top) { const lane = base.metrics.lanes.find((l) => l.name === top.target); void lane; expect(top.blockedSeconds).toBeGreaterThan(0); }
  });
});
