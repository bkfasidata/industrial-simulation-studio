import { describe, it, expect } from 'vitest';
import { Interpreter, type ProgramHost, type IrProgram, type Stmt, type Expr, type Value, type ActionStatus, type SignalEdge, validateIr } from './index';

const DT = 0.004;
let uid = 0;
const S = (op: string, p: Record<string, unknown> = {}, blockId?: string): Stmt => ({ id: `i${++uid}`, blockId: blockId ?? `b${uid}`, op, ...p }) as Stmt;
const lit = (v: Value): Expr => ({ k: 'lit', v });
const v = (name: string): Expr => ({ k: 'var', name });
const bin = (op: string, a: Expr, c: Expr): Expr => ({ k: 'bin', op, a, c }) as Expr;
const prog = (main: Stmt[], extra: Partial<IrProgram> = {}): IrProgram => ({ schemaVersion: 2, id: 'p', name: 'p', globals: [], main, mainBlockId: 'bm', procedures: [], tasks: [], events: [], ...extra });

/** Mock workcell: devices with timed actions, a signal table with edge log. */
class MockHost implements ProgramHost {
  t = 0; logs: string[] = []; sig = new Map<string, number | boolean>(); edgeLog: SignalEdge[] = [];
  acts = new Map<string, { device: string; until: number; status: ActionStatus; task: string }>(); n = 0; moves: string[] = [];
  owner = new Map<string, string>();
  signals = {
    has: (id: string) => this.sig.has(id), read: (id: string) => this.sig.get(id), label: (id: string) => id,
    write: (id: string, val: number | boolean) => { if (!this.sig.has(id)) return `Tín hiệu ${id} không tồn tại`; this.set(id, val); return null; },
    pulse: () => null,
    edges: (cursor: number) => ({ edges: this.edgeLog.filter((e) => e.seq > cursor), cursor: this.edgeLog.length ? this.edgeLog[this.edgeLog.length - 1]!.seq : cursor === Number.MAX_SAFE_INTEGER ? 0 : cursor }),
  };
  set(id: string, val: number | boolean) { const old = this.sig.get(id); this.sig.set(id, val); if (typeof val === 'boolean' && old !== val) this.edgeLog.push({ signal: id, edge: val ? 'rising' : 'falling', time: this.t, seq: this.edgeLog.length + 1 }); }
  devices = {
    has: (id: string) => id === 'R1' || id === 'R2', label: (id: string) => id,
    startAction: (r: { task: string; device: string; action: string; args: Record<string, Value> }) => {
      const cur = this.owner.get(r.device);
      if (cur && cur !== r.task && [...this.acts.values()].some((a) => a.device === r.device && a.status === 'running')) return { ok: false as const, error: 'busy', conflictWith: cur };
      if (r.action === 'bad') return { ok: false as const, error: 'Hành động không hỗ trợ' };
      const h = `h${++this.n}`; this.owner.set(r.device, r.task); this.moves.push(`${r.device}.${r.action}:${String(r.args.t ?? '')}`);
      this.acts.set(h, { device: r.device, until: this.t + (Number(r.args.t) || 0.1), status: 'running', task: r.task }); return { ok: true as const, handle: h };
    },
    poll: (h: string) => { const a = this.acts.get(h); return a ? { status: a.status } : { status: 'failed' as const, error: 'mất handle' }; },
    cancel: (h: string) => { const a = this.acts.get(h); if (a && a.status === 'running') a.status = 'cancelled'; },
    isIdle: (d: string) => ![...this.acts.values()].some((a) => a.device === d && a.status === 'running'),
    getState: (d: string, k: string) => (k === 'busy' ? !this.devices.isIdle(d) : undefined), reset: () => null,
  };
  points = { get: (id: string): Value | undefined => (id === 'P1' ? { t: 'cart', v: [1, 2, 3, 4] } : undefined) };
  log(_l: string, m: string) { this.logs.push(m); }
  step(dt: number) { this.t += dt; for (const a of this.acts.values()) if (a.status === 'running' && this.t >= a.until - 1e-9) a.status = 'completed'; }
}
function make(p: IrProgram, opts = {}) {
  const h = new MockHost(); h.sig.set('DI1', false); h.sig.set('DO1', false);
  const seen: string[] = []; const states: string[] = [];
  const it = new Interpreter(h, { onBlocks: (b) => seen.push(...b), onState: (s) => states.push(s) }, opts); it.load(p);
  const run = (max = 200000) => { for (let i = 0; i < max && (it.state === 'running' || it.state === 'waiting'); i++) { h.step(DT); it.tick(DT); } };
  return { h, it, run, seen, states };
}

describe('interpreter: sequencing, expressions, control flow', () => {
  it('runs sequential statements and expressions', () => {
    const { it, run } = make(prog([S('SET', { name: 'x', value: bin('+', lit(2), bin('*', lit(3), lit(4))) }), S('SET', { name: 'y', value: { k: 'fn', fn: 'constrain', args: [lit(99), lit(0), lit(10)] } })]));
    it.start(); run(); expect(it.state).toBe('completed'); expect(it.globals.get('x')).toBe(14); expect(it.globals.get('y')).toBe(10);
  });
  it('if / else-if / else', () => {
    const body = (n: number) => [S('SET', { name: 'r', value: lit(n) })];
    for (const [x, want] of [[1, 10], [5, 20], [9, 30]] as const) {
      const { it, run } = make(prog([S('SET', { name: 'x', value: lit(x) }), S('IF', { branches: [{ cond: bin('<', v('x'), lit(3)), body: body(10) }, { cond: bin('<', v('x'), lit(7)), body: body(20) }], else: body(30) })]));
      it.start(); run(); expect(it.globals.get('r')).toBe(want);
    }
  });
  it('nested loops: repeat × for × while, with break/continue', () => {
    const { it, run } = make(prog([
      S('SET', { name: 'sum', value: lit(0) }), S('SET', { name: 'k', value: lit(0) }),
      S('REPEAT', { count: lit(3), body: [
        S('FOR', { name: 'i', from: lit(1), to: lit(5), by: lit(1), body: [
          S('IF', { branches: [{ cond: bin('==', v('i'), lit(2)), body: [S('CONTINUE')] }, { cond: bin('==', v('i'), lit(5)), body: [S('BREAK')] }] }),
          S('SET', { name: 'sum', value: bin('+', v('sum'), v('i')) }),
        ] }),
      ] }),
      S('WHILE', { cond: bin('<', v('k'), lit(4)), body: [S('SET', { name: 'k', value: bin('+', v('k'), lit(1)) })] }),
    ]));
    it.start(); run(); expect(it.state).toBe('completed'); expect(it.globals.get('sum')).toBe(3 * (1 + 3 + 4)); expect(it.globals.get('k')).toBe(4);
  });
  it('for-each over a list', () => {
    const { it, run } = make(prog([S('SET', { name: 's', value: lit(0) }), S('FOREACH', { name: 'e', list: { k: 'fn', fn: 'list', args: [lit(1), lit(2), lit(3)] }, body: [S('SET', { name: 's', value: bin('+', v('s'), v('e')) })] })]));
    it.start(); run(); expect(it.globals.get('s')).toBe(6);
  });
  it('function call with params, local scope, return value and recursion', () => {
    const fact = { name: 'fact', params: ['n'], returns: true, blockId: 'bf', body: [
      S('IF', { branches: [{ cond: bin('<=', v('n'), lit(1)), body: [S('RETURN', { value: lit(1) })] }] }),
      S('CALL', { proc: 'fact', args: [bin('-', v('n'), lit(1))], result: 'sub' }),
      S('RETURN', { value: bin('*', v('n'), v('sub')) }),
    ] };
    const { it, run } = make(prog([S('SET', { name: 'n', value: lit(99) }), S('CALL', { proc: 'fact', args: [lit(5)], result: 'f' })], { procedures: [fact] }));
    it.start(); run(); expect(it.state).toBe('completed'); expect(it.globals.get('f')).toBe(120); expect(it.globals.get('n')).toBe(99); // param n is local
  });
  it('runaway recursion becomes a call-stack error', () => {
    const r = { name: 'r', params: [], returns: false, blockId: 'bf', body: [S('CALL', { proc: 'r', args: [] }, 'bcall')] };
    const { it, run } = make(prog([S('CALL', { proc: 'r', args: [] })], { procedures: [r] })); it.start(); run();
    expect(it.state).toBe('error'); expect(it.error!.message).toMatch(/call stack/); expect(it.error!.blockId).toBe('bcall');
  });
  it('type errors and unset variables report the source block', () => {
    let m = make(prog([S('SET', { name: 'a', value: bin('+', lit(1), lit('x')) }, 'bad1')])); m.it.start(); m.run();
    expect(m.it.state).toBe('error'); expect(m.it.error!.blockId).toBe('bad1');
    m = make(prog([S('SET', { name: 'a', value: v('ghost') }, 'bad2')])); m.it.start(); m.run(); expect(m.it.error!.message).toMatch(/chưa được gán/);
    m = make(prog([S('IF', { branches: [{ cond: lit(1), body: [] }] }, 'bad3')])); m.it.start(); m.run(); expect(m.it.error!.blockId).toBe('bad3');
  });
});

describe('interpreter: time, waits, device lifecycle', () => {
  it('Delay uses simulation time exactly', () => {
    const { it, h, run } = make(prog([S('DELAY', { ms: lit(500) })])); it.start(); run();
    expect(it.state).toBe('completed'); expect(h.t).toBeGreaterThanOrEqual(0.5 - 1e-9); expect(h.t).toBeLessThan(0.51);
  });
  it('sync device action blocks until completion; async does not; WAIT_DEVICE joins', () => {
    const a = make(prog([S('DEVICE', { device: 'R1', action: 'move', args: { t: lit(0.3) }, mode: 'sync' }), S('SET', { name: 'after', value: { k: 'now' } })]));
    a.it.start(); a.run(); expect(Number(a.it.globals.get('after'))).toBeGreaterThanOrEqual(0.3 - 1e-9);
    const b = make(prog([S('DEVICE', { device: 'R1', action: 'move', args: { t: lit(0.3) }, mode: 'async' }), S('SET', { name: 'asyncDone', value: { k: 'now' } }), S('WAIT_DEVICE', { device: 'R1' }), S('SET', { name: 'joined', value: { k: 'now' } })]));
    b.it.start(); b.run(); expect(Number(b.it.globals.get('asyncDone'))).toBeLessThan(0.02); expect(Number(b.it.globals.get('joined'))).toBeGreaterThanOrEqual(0.3 - 1e-9);
  });
  it('unsupported action fails with the block id and cause', () => {
    const m = make(prog([S('DEVICE', { device: 'R1', action: 'bad', args: {}, mode: 'sync' }, 'bdev')])); m.it.start(); m.run();
    expect(m.it.state).toBe('error'); expect(m.it.error).toMatchObject({ blockId: 'bdev' }); expect(m.it.error!.message).toMatch(/không hỗ trợ/);
  });
  it('WAIT_UNTIL on a signal, with readable wait description', () => {
    const m = make(prog([S('WAIT_UNTIL', { cond: bin('==', { k: 'signal', id: 'DI1' }, lit(true)) }), S('SET', { name: 'ok', value: lit(true) })]));
    m.it.start(); for (let i = 0; i < 100; i++) { m.h.step(DT); m.it.tick(DT); }
    expect(m.it.state).toBe('waiting'); expect(m.it.waitingOn()[0]!.text).toBe('Đang chờ DI1 == ON');
    m.h.set('DI1', true); m.run(); expect(m.it.globals.get('ok')).toBe(true);
  });
  it('WAIT_UNTIL timeout: error without handler, handler body with onTimeout', () => {
    let m = make(prog([S('WAIT_UNTIL', { cond: bin('==', { k: 'signal', id: 'DI1' }, lit(true)), timeoutMs: lit(200) }, 'bw')])); m.it.start(); m.run();
    expect(m.it.state).toBe('error'); expect(m.it.error!.blockId).toBe('bw'); expect(m.it.error!.message).toMatch(/Hết thời gian/);
    m = make(prog([S('WAIT_UNTIL', { cond: bin('==', { k: 'signal', id: 'DI1' }, lit(true)), timeoutMs: lit(200), onTimeout: [S('SET', { name: 'to', value: lit(1) })] })])); m.it.start(); m.run();
    expect(m.it.state).toBe('completed'); expect(m.it.globals.get('to')).toBe(1);
  });
  it('timers use simulation time', () => {
    const m = make(prog([S('TIMER', { action: 'start', name: 't1' }), S('DELAY', { ms: lit(250) }), S('SET', { name: 'e', value: { k: 'timer', name: 't1' } })])); m.it.start(); m.run();
    expect(Number(m.it.globals.get('e'))).toBeCloseTo(0.25, 2);
  });
  it('teaching-point and pose expressions', () => {
    const m = make(prog([S('SET', { name: 'p', value: { k: 'fn', fn: 'posOffset', args: [{ k: 'point', id: 'P1' }, lit(10), lit(0), lit(0), lit(0)] } }), S('SET', { name: 'x', value: { k: 'fn', fn: 'posGet', args: [v('p'), lit(0)] } })])); m.it.start(); m.run();
    expect(m.it.globals.get('x')).toBe(11);
    const bad = make(prog([S('SET', { name: 'p', value: { k: 'point', id: 'NOPE' } }, 'bp')])); bad.it.start(); bad.run(); expect(bad.it.error!.blockId).toBe('bp');
  });
});

describe('interpreter: pause/resume/stop/reset, breakpoints, step', () => {
  const longProg = () => prog([S('DEVICE', { device: 'R1', action: 'move', args: { t: lit(1) }, mode: 'sync' }, 'bA'), S('SET', { name: 'a', value: lit(1) }, 'bB'), S('SET', { name: 'b', value: lit(2) }, 'bC')]);
  it('pause freezes time-dependent progress; resume continues exactly', () => {
    const m = make(longProg()); m.it.start(); for (let i = 0; i < 50; i++) { m.h.step(DT); m.it.tick(DT); }
    m.it.pause(); expect(m.it.state).toBe('paused'); const t0 = m.it.time; for (let i = 0; i < 100; i++) { m.it.tick(DT); } expect(m.it.time).toBe(t0);
    m.it.resume(); m.run(); expect(m.it.state).toBe('completed'); expect(m.it.globals.get('b')).toBe(2);
  });
  it('stop cancels the running action; reset clears variables; rerun is identical', () => {
    const m = make(longProg()); m.it.start(); for (let i = 0; i < 50; i++) { m.h.step(DT); m.it.tick(DT); }
    m.it.stop(); expect(m.it.state).toBe('ready'); expect([...m.h.acts.values()].every((a) => a.status !== 'running')).toBe(true);
    m.it.reset(); expect(m.it.globals.size).toBe(0);
    const results: unknown[] = []; for (let k = 0; k < 3; k++) { m.h.acts.clear(); m.h.owner.clear(); m.it.reset(); m.it.start(); m.run(); results.push([m.it.state, m.it.globals.get('b')]); }
    expect(results).toEqual([['completed', 2], ['completed', 2], ['completed', 2]]);
  });
  it('breakpoint pauses BEFORE the block; resume passes it; no re-trigger', () => {
    const m = make(longProg()); m.it.breakpoints.add('bB'); m.it.start(); m.run();
    expect(m.it.state).toBe('paused'); expect(m.it.snapshot().tasks[0]!.blockId).toBe('bB'); expect(m.it.globals.has('a')).toBe(false); // consistent: not yet executed
    m.it.resume(); m.run(); expect(m.it.state).toBe('completed'); expect(m.it.globals.get('a')).toBe(1);
  });
  it('step over / into: a step completes the whole instruction (including waiting for the device)', () => {
    const m = make(longProg()); m.it.stepInto(); m.run(); // Step on a fresh program stops BEFORE the first instruction
    expect(m.it.state).toBe('paused'); expect(m.it.snapshot().tasks[0]!.blockId).toBe('bA'); expect(m.h.t).toBeLessThan(0.01);
    m.it.stepOver(); m.run(); expect(m.it.state).toBe('paused'); // instruction bA (1 s device action) completed, paused before bB
    expect(m.h.t).toBeGreaterThanOrEqual(1 - 1e-9); expect(m.it.snapshot().tasks[0]!.blockId).toBe('bB');
    m.it.stepOver(); m.run(); expect(m.it.state).toBe('paused'); expect(m.it.globals.get('a')).toBe(1); expect(m.it.globals.has('b')).toBe(false);
  });
  it('step over a call skips the callee; step into enters it', () => {
    const f = { name: 'f', params: [], returns: false, blockId: 'bf', body: [S('SET', { name: 'in', value: lit(1) }, 'bIn1'), S('SET', { name: 'in2', value: lit(2) }, 'bIn2')] };
    const p = prog([S('CALL', { proc: 'f', args: [] }, 'bCall'), S('SET', { name: 'z', value: lit(9) }, 'bZ')], { procedures: [f] });
    const over = make(p); over.it.breakpoints.add('bCall'); over.it.start(); over.run(); over.it.stepOver(); over.run();
    expect(over.it.snapshot().tasks[0]!.blockId).toBe('bZ'); expect(over.it.globals.get('in2')).toBe(2);
    const into = make(p); into.it.breakpoints.add('bCall'); into.it.start(); into.run(); into.it.stepInto(); into.run();
    expect(into.it.snapshot().tasks[0]!.blockId).toBe('bIn1'); expect(into.it.snapshot().tasks[0]!.callStack[0]!.proc).toBe('f');
  });
  it('infinite loop without waits is detected and stopped, never hangs', () => {
    const m = make(prog([S('WHILE', { cond: lit(true), body: [S('SET', { name: 'x', value: lit(1) })] }, 'bloop')])); m.it.start();
    const t0 = Date.now(); m.run(5000); expect(Date.now() - t0).toBeLessThan(5000); expect(m.it.state).toBe('error'); expect(m.it.error!.message).toMatch(/không nhường quyền/);
  });
  it('infinite loop WITH a delay yields normally and can be stopped', () => {
    const m = make(prog([S('WHILE', { cond: lit(true), body: [S('DELAY', { ms: lit(10) })] })])); m.it.start(); m.run(2000); expect(['running', 'waiting']).toContain(m.it.state); m.it.stop(); expect(m.it.state).toBe('ready');
  });
});

describe('interpreter: tasks, events, conflicts', () => {
  it('start task, parallel, wait-all run concurrently on one clock', () => {
    const t1 = { name: 'T1', blockId: 'bt1', body: [S('DEVICE', { device: 'R1', action: 'move', args: { t: lit(0.5) }, mode: 'sync' }), S('SET', { name: 'd1', value: { k: 'now' } })] };
    const t2 = { name: 'T2', blockId: 'bt2', body: [S('DEVICE', { device: 'R2', action: 'move', args: { t: lit(0.5) }, mode: 'sync' }), S('SET', { name: 'd2', value: { k: 'now' } })] };
    const m = make(prog([S('TASK_START', { name: 'T1' }), S('TASK_START', { name: 'T2' }), S('TASK_WAIT_ALL'), S('SET', { name: 'all', value: { k: 'now' } })], { tasks: [t1, t2] }));
    m.it.start(); m.run(); expect(m.it.state).toBe('completed');
    expect(Number(m.it.globals.get('all'))).toBeLessThan(0.52); // concurrent: ~0.5 s, not 1.0 s
    expect(Number(m.it.globals.get('d1'))).toBeCloseTo(Number(m.it.globals.get('d2')), 2);
    const par = make(prog([S('PARALLEL', { branches: [[S('DELAY', { ms: lit(300) }), S('SET', { name: 'a', value: lit(1) })], [S('DELAY', { ms: lit(100) }), S('SET', { name: 'b', value: lit(2) })]] }), S('SET', { name: 'after', value: { k: 'now' } })]));
    par.it.start(); par.run(); expect(par.it.state).toBe('completed'); expect(Number(par.it.globals.get('after'))).toBeGreaterThanOrEqual(0.3 - 1e-9); expect(par.it.globals.get('b')).toBe(2);
  });
  it('task scheduling order is reproducible', () => {
    const mk = (n: string) => ({ name: n, blockId: 'b' + n, body: [S('LOG', { level: 'info', message: lit(n + '1') }), S('DELAY', { ms: lit(20) }), S('LOG', { level: 'info', message: lit(n + '2') })] });
    const run1 = () => { const m = make(prog([S('TASK_START', { name: 'A' }), S('TASK_START', { name: 'B' }), S('TASK_WAIT_ALL')], { tasks: [mk('A'), mk('B')] })); m.it.start(); m.run(); return m.h.logs.join(','); };
    expect(run1()).toBe('A1,B1,A2,B2'); expect(run1()).toBe(run1());
  });
  it('two tasks driving one robot: default policy rejects with a clear error', () => {
    const t = { name: 'T', blockId: 'bt', body: [S('DEVICE', { device: 'R1', action: 'move', args: { t: lit(1) }, mode: 'sync' }, 'bT')] };
    const m = make(prog([S('TASK_START', { name: 'T' }), S('DELAY', { ms: lit(50) }), S('DEVICE', { device: 'R1', action: 'move', args: { t: lit(1) }, mode: 'sync' }, 'bMain')], { tasks: [t] }));
    m.it.start(); m.run(); expect(m.it.state).toBe('error'); expect(m.it.error!.blockId).toBe('bMain'); expect(m.it.error!.message).toMatch(/Xung đột tài nguyên/);
  });
  it("'wait' policy queues the second task; deadlock timeout is an error", () => {
    const t = { name: 'T', blockId: 'bt', body: [S('DEVICE', { device: 'R1', action: 'move', args: { t: lit(0.5) }, mode: 'sync' })] };
    const p = prog([S('TASK_START', { name: 'T' }), S('DELAY', { ms: lit(50) }), S('DEVICE', { device: 'R1', action: 'move', args: { t: lit(0.5) }, mode: 'sync' }), S('SET', { name: 'done', value: lit(1) })], { tasks: [t] });
    const m = make(p, { conflictPolicy: 'wait' }); m.it.start(); m.run(); expect(m.it.state).toBe('completed'); expect(m.h.t).toBeGreaterThanOrEqual(1.0 - 0.01);
    const dead = make(prog([S('TASK_START', { name: 'T' }), S('DELAY', { ms: lit(50) }), S('DEVICE', { device: 'R1', action: 'move', args: { t: lit(0.5) }, mode: 'sync' })], { tasks: [{ name: 'T', blockId: 'bt', body: [S('DEVICE', { device: 'R1', action: 'move', args: { t: lit(100) }, mode: 'sync' })] }] }), { conflictPolicy: 'wait', conflictTimeoutMs: 1000 });
    dead.it.start(); dead.run(); expect(dead.it.state).toBe('error'); expect(dead.it.error!.message).toMatch(/deadlock/);
  });
  it('signal-edge event handlers fire on rising edge and are skipped while busy', () => {
    const ev = { id: 'e1', name: 'DI1↑', blockId: 'be', trigger: { type: 'signal' as const, signal: 'DI1', edge: 'rising' as const }, body: [S('SET', { name: 'cnt', value: bin('+', { k: 'fn', fn: 'constrain', args: [v('cnt'), lit(0), lit(1e9)] }, lit(1)) }), S('DELAY', { ms: lit(100) })] };
    const m = make(prog([S('SET', { name: 'cnt', value: lit(0) }), S('DELAY', { ms: lit(1000) })], { events: [ev] }));
    m.it.start(); for (let i = 0; i < 25; i++) { m.h.step(DT); m.it.tick(DT); } m.h.set('DI1', true); for (let i = 0; i < 5; i++) { m.h.step(DT); m.it.tick(DT); }
    m.h.set('DI1', false); m.h.set('DI1', true); for (let i = 0; i < 10; i++) { m.h.step(DT); m.it.tick(DT); } // second edge while handler still running
    expect(m.it.globals.get('cnt')).toBe(1); expect(m.it.missedEvents).toBe(1); m.run(); expect(m.it.state).toBe('completed');
  });
  it('async action failure surfaces at the originating block', () => {
    const m = make(prog([S('DEVICE', { device: 'R1', action: 'move', args: { t: lit(0.3) }, mode: 'async' }, 'bAsync'), S('DELAY', { ms: lit(1000) })]));
    m.it.start(); for (let i = 0; i < 10; i++) { m.h.step(DT); m.it.tick(DT); } [...m.h.acts.values()][0]!.status = 'failed'; m.run();
    expect(m.it.state).toBe('error'); expect(m.it.error!.blockId).toBe('bAsync');
  });
  it('IR structural validation catches unknown opcodes', () => {
    expect(validateIr(prog([S('SET', { name: 'x', value: lit(1) })]))).toEqual([]);
    expect(validateIr(prog([{ id: 'x', blockId: 'b', op: 'EVAL' } as unknown as Stmt]))[0]).toMatch(/opcode lạ/);
    expect(validateIr({ schemaVersion: 1 })[0]).toMatch(/schemaVersion/);
  });
});
