import { describe, it, expect } from 'vitest';
import { compileBlockly, ProgramRuntime, ProgramSchema, validateReferences, BLOCK_TYPES as B, type ActionDispatcher, type BlocklyJson } from './index';
import { MotionController, createMg400Solver } from '@iss/motion-engine';

const sampleWs = (): BlocklyJson => ({ blocks: { blocks: [{ type: B.START, id: 'b0', next: { block: { type: B.MOVE_J, id: 'b1', fields: { DEVICE: 'dev_r', POINT: 'pt_1', SPEED: 80 }, next: { block: { type: B.DELAY, id: 'b2', fields: { MS: 500 }, next: { block: { type: B.MOVE_L, id: 'b3', fields: { DEVICE: 'dev_r', POINT: 'pt_2', SPEED: 50 }, next: { block: { type: B.MOVE_J, id: 'b4', fields: { DEVICE: 'dev_r', POINT: 'pt_home', SPEED: 80 }, next: { block: { type: B.END, id: 'b5' } } } } } } } } } } }] } });

function rig() {
  const solver = createMg400Solver();
  const mc = new MotionController(solver, [0, 0, 0, 0]);
  const pts: Record<string, number[]> = { pt_1: [30, 30, 20, 0], pt_home: [0, 0, 0, 0] };
  pts.pt_2 = solver.fk([35, 30, 20, 0]).map((v, i) => (i === 0 ? v + 20 : v));
  let n = 0;
  const d: ActionDispatcher = {
    dispatch(i) { const t = pts[i.targetId]; if (!t) return { ok: false, error: 'no point' }; const id = `m${++n}`; mc.enqueue({ id, type: i.type, target: t, speedPercent: i.speedPercent }); return { ok: true, handle: id }; },
    poll(h) { const r = mc.status(h)!; return { status: r.status === 'queued' ? 'running' : r.status, error: r.error }; },
    cancel() { mc.cancel(); },
  };
  return { mc, d };
}
const drive = (rt: ProgramRuntime, mc: MotionController, maxSteps = 20000) => { for (let i = 0; i < maxSteps && rt.state === 'running'; i++) { rt.step(0.004); mc.step(0.004); } };

describe('compiler', () => {
  it('compiles to schema-valid IR with block ids', () => {
    const r = compileBlockly(sampleWs()); expect(r.errors).toEqual([]);
    expect(ProgramSchema.safeParse(r.program).success).toBe(true);
    expect(r.program!.instructions.map((i) => i.type)).toEqual(['START', 'MOVE_J', 'DELAY', 'MOVE_L', 'MOVE_J', 'END']);
    expect(r.program!.instructions[1]).toMatchObject({ blockId: 'b1', deviceId: 'dev_r', targetId: 'pt_1', speedPercent: 80 });
  });
  it('reports missing start / unselected point / unsupported block', () => {
    expect(compileBlockly({ blocks: { blocks: [] } }).errors[0]!.message).toMatch(/Start/);
    const w = sampleWs(); (w.blocks!.blocks![0]!.next!.block!.fields as Record<string, unknown>).POINT = '';
    expect(compileBlockly(w).errors.some((e) => e.blockId === 'b1')).toBe(true);
    expect(compileBlockly({ blocks: { blocks: [{ type: B.START, id: 's', next: { block: { type: 'evil_eval', id: 'x' } } }] } }).program).toBeNull();
  });
});
describe('runtime', () => {
  it('runs the sample program in order with highlight events and real motion', () => {
    const { mc, d } = rig(); const hl: (string | null)[] = [];
    const rt = new ProgramRuntime(compileBlockly(sampleWs()).program!, d, { onBlock: (b) => hl.push(b) });
    rt.start(); drive(rt, mc);
    expect(rt.state).toBe('finished');
    expect(rt.executed).toEqual(['b0', 'b1', 'b2', 'b3', 'b4', 'b5']);
    expect(hl.filter(Boolean)).toEqual(['b0', 'b1', 'b2', 'b3', 'b4', 'b5']);
    mc.joints.forEach((v, i) => expect(v).toBeCloseTo([0, 0, 0, 0][i]!, 6)); // ended at Home
  });
  it('delay really waits 500 ms of simulated time', () => {
    const { mc, d } = rig(); const rt = new ProgramRuntime({ schemaVersion: 1, id: 'p', name: 'p', instructions: [{ type: 'START', blockId: 'a' }, { type: 'DELAY', blockId: 'b', ms: 500 }, { type: 'END', blockId: 'c' }] }, d);
    rt.start(); let steps = 0; while (rt.state === 'running') { rt.step(0.004); mc.step(0.004); steps++; }
    expect(steps * 0.004).toBeGreaterThanOrEqual(0.5); expect(steps * 0.004).toBeLessThan(0.52);
  });
  it('stop during motion cancels it; reset allows an identical rerun (x5)', () => {
    const { mc, d } = rig(); const rt = new ProgramRuntime(compileBlockly(sampleWs()).program!, d);
    rt.start(); for (let i = 0; i < 40; i++) { rt.step(0.004); mc.step(0.004); }
    rt.stop(); expect(rt.state).toBe('stopped'); expect(mc.busy).toBe(false);
    const traces: string[][] = [];
    for (let run = 0; run < 5; run++) { mc.setJoints([0, 0, 0, 0]); rt.reset(); rt.start(); drive(rt, mc); expect(rt.state).toBe('finished'); traces.push([...rt.executed]); }
    traces.forEach((t) => expect(t).toEqual(traces[0]));
  });
  it('REPEAT runs body N times; infinite-like loops hit the budget instead of hanging', () => {
    const { mc, d } = rig();
    const prog = { schemaVersion: 1 as const, id: 'p', name: 'p', instructions: [{ type: 'START' as const, blockId: 's' }, { type: 'REPEAT' as const, blockId: 'r', count: 3, body: [{ type: 'DELAY' as const, blockId: 'd', ms: 10 }] }, { type: 'END' as const, blockId: 'e' }] };
    const rt = new ProgramRuntime(prog, d); rt.start(); drive(rt, mc); expect(rt.executed.filter((x) => x === 'd')).toHaveLength(3);
    const huge = { ...prog, instructions: [{ type: 'REPEAT' as const, blockId: 'r', count: 100000, body: [{ type: 'REPEAT' as const, blockId: 'r2', count: 100000, body: [{ type: 'START' as const, blockId: 'z' }] }] }] };
    const rt2 = new ProgramRuntime(huge, d, {}, 1000); rt2.start(); rt2.step(0.004); expect(rt2.state).toBe('error');
  });
  it('detects deleted device/point references and fails at runtime if run anyway', () => {
    const p = compileBlockly(sampleWs()).program!;
    const issues = validateReferences(p.instructions, { deviceIds: new Set(['dev_r']), points: new Map([['pt_1', { deviceId: 'dev_r' }]]) });
    expect(issues.map((i) => i.blockId)).toEqual(['b3', 'b4']);
    const { mc, d } = rig(); delete (d as { dispatch: unknown }).dispatch;
    const rt = new ProgramRuntime(p, { ...d, dispatch: () => ({ ok: false, error: 'Điểm không tồn tại' }) }); rt.start(); drive(rt, mc);
    expect(rt.state).toBe('error'); expect(rt.error).toMatch(/Điểm/);
  });
});
