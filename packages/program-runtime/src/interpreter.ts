import type { Expr, IrProgram, ProcDef, Stmt, Value } from './ir2';
import { RuntimeError, describeExpr, evalExpr, fmt, type EvalCtx } from './values';

// ---------- Host interface (implemented by the Workcell in simulation-engine) ----------
export type ActionStatus = 'accepted' | 'running' | 'completed' | 'cancelled' | 'failed';
export interface SignalEdge { signal: string; edge: 'rising' | 'falling'; time: number; seq: number }
export interface ProgramHost {
  signals: {
    has(id: string): boolean; read(id: string): number | boolean | undefined; write(id: string, v: number | boolean): string | null;
    pulse(id: string, ms: number): string | null; label(id: string): string;
    /** Edges recorded after `cursor`; returns the new cursor. */
    edges(cursor: number): { edges: SignalEdge[]; cursor: number };
  };
  devices: {
    has(id: string): boolean; label(id: string): string;
    startAction(req: { task: string; device: string; action: string; args: Record<string, Value> }): { ok: true; handle: string } | { ok: false; error: string; conflictWith?: string };
    poll(handle: string): { status: ActionStatus; error?: string };
    cancel(handle: string): void; isIdle(device: string): boolean;
    getState(device: string, key: string): Value | undefined; reset(device: string): string | null;
  };
  points: { get(id: string): Value | undefined };
  log(level: 'info' | 'warn' | 'error', message: string): void;
}

export type ProgState = 'idle' | 'ready' | 'running' | 'paused' | 'waiting' | 'stopping' | 'completed' | 'error';
export interface InterpreterOptions { instructionBudget?: number; starveLimit?: number; maxCallDepth?: number; conflictPolicy?: 'error' | 'wait'; conflictTimeoutMs?: number }
type Wait =
  | { kind: 'time'; until: number; text: string }
  | { kind: 'cond'; expr: Expr; timeoutAt?: number; onTimeout?: Stmt[]; text: string }
  | { kind: 'action'; handle: string; text: string }
  | { kind: 'device'; device: string; text: string }
  | { kind: 'tasks'; names: string[]; timeoutAt?: number; text: string }
  | { kind: 'conflict'; retry: () => void; timeoutAt: number; text: string };
interface Frame { instrs: Stmt[]; pc: number; kind: 'block' | 'loop' | 'proc'; loop?: LoopState; locals?: Map<string, Value>; proc?: ProcDef; retVar?: string; callBlock?: string }
type LoopState =
  | { type: 'while'; ins: Extract<Stmt, { op: 'WHILE' }> }
  | { type: 'repeat'; remaining: number }
  | { type: 'for'; ins: Extract<Stmt, { op: 'FOR' }>; to: number; by: number }
  | { type: 'foreach'; ins: Extract<Stmt, { op: 'FOREACH' }>; list: Value[]; idx: number };
export type TaskStatus = 'running' | 'waiting' | 'done' | 'error' | 'stopped';
interface Task { name: string; kind: 'main' | 'task' | 'event' | 'branch'; status: TaskStatus; stack: Frame[]; wait: Wait | null; current: Stmt | null; starve: number; handles: Set<string>; parent?: string; skipBreakOnce: string | null; missed: number }
export interface ActionRecord { handle: string; task: string; device: string; action: string; blockId: string; status: ActionStatus | 'requested'; t0: number; t1?: number; error?: string }
export interface RuntimeErrorInfo { blockId?: string; task: string; message: string; time: number }
export interface Callbacks {
  onBlocks?(blocks: string[]): void; onState?(s: ProgState, error?: RuntimeErrorInfo): void; onAction?(r: ActionRecord): void;
  onPause?(reason: 'user' | 'breakpoint' | 'step', blockId?: string, task?: string): void;
  /** A loop body is about to run (first entry or next iteration). depth = number of enclosing loops (0 = outermost). Used for cycle-time measurement. */
  onIteration?(blockId: string, depth: number, time: number): void;
  /** A task started/stopped waiting. `device` is set when the wait is on a device action; `kind` classifies it for analysis. */
  onWait?(e: { task: string; started: boolean; kind: 'time' | 'cond' | 'action' | 'device' | 'tasks' | 'conflict'; text: string; blockId?: string; device?: string; time: number }): void;
  onLoopEnd?(blockId: string, depth: number, time: number): void;
  onTask?(e: { task: string; event: 'start' | 'end' | 'error' | 'stopped'; time: number }): void;
}
export interface Snapshot {
  state: ProgState; time: number; error?: RuntimeErrorInfo;
  tasks: { name: string; status: TaskStatus; blockId?: string; waiting?: string; callStack: { proc: string; blockId?: string }[] }[];
  globals: Record<string, string>; actions: ActionRecord[];
}

/** Extensible tick-driven interpreter: tasks, call stack, expressions, waits, debugger. Time = simulation clock only. */
export class Interpreter {
  state: ProgState = 'idle';
  time = 0; error?: RuntimeErrorInfo; cycles = 0;
  readonly breakpoints = new Set<string>();
  readonly globals = new Map<string, Value>();
  private tasks = new Map<string, Task>();
  private timers = new Map<string, number>();
  private actions: ActionRecord[] = [];
  private actionByHandle = new Map<string, ActionRecord>();
  private edgeCursor = 0;
  private program: IrProgram | null = null;
  private step: { task: string | null; mode: 'into' | 'over'; depth: number } | null = null;
  private pausedAt: { task: string; id: string } | null = null;
  private o: Required<InterpreterOptions>;
  constructor(private host: ProgramHost, private cb: Callbacks = {}, opts: InterpreterOptions = {}) {
    this.o = { instructionBudget: opts.instructionBudget ?? 2000, starveLimit: opts.starveLimit ?? 100, maxCallDepth: opts.maxCallDepth ?? 200, conflictPolicy: opts.conflictPolicy ?? 'error', conflictTimeoutMs: opts.conflictTimeoutMs ?? 30000 };
  }
  setHost(h: ProgramHost): void { this.host = h; }
  load(p: IrProgram): void { this.reset(); this.program = p; this.setState('ready'); }

  // ---------- control ----------
  start(): void {
    if (!this.program) throw new Error('Chưa nạp chương trình');
    if (this.state !== 'ready') this.reset();
    this.time = 0; this.cycles = 0; this.edgeCursor = this.host.signals.edges(Number.MAX_SAFE_INTEGER).cursor;
    this.spawn('main', 'main', this.program.main);
    for (const e of this.program.events) if (e.trigger.type === 'start') this.spawn(`event:${e.id}`, 'event', e.body);
    this.setState('running');
  }
  pause(): void { if (this.state === 'running' || this.state === 'waiting') { this.setState('paused'); this.cb.onPause?.('user'); } }
  resume(): void { if (this.state !== 'paused') return; this.armSkip(); this.step = null; this.setState('running'); }
  stepInto(): void { this.stepWith('into'); }
  stepOver(): void { this.stepWith('over'); }
  private stepWith(mode: 'into' | 'over'): void {
    if (this.state === 'ready') { this.start(); this.setState('paused'); }
    if (this.state !== 'paused') return;
    const task = this.pausedAt?.task ?? null;
    this.armSkip(); this.step = { task, mode, depth: task ? this.callDepth(this.tasks.get(task)!) : 0 }; this.setState('running');
  }
  private armSkip(): void { if (this.pausedAt) { const t = this.tasks.get(this.pausedAt.task); if (t) t.skipBreakOnce = this.pausedAt.id; this.pausedAt = null; } }
  /** User stop: cancels every outstanding device action, then returns to ready (re-runnable). */
  stop(): void {
    if (!['running', 'waiting', 'paused', 'error'].includes(this.state)) return;
    this.setState('stopping'); this.cancelAll();
    this.tasks.forEach((t) => { if (t.status === 'running' || t.status === 'waiting') t.status = 'stopped'; });
    this.pausedAt = null; this.step = null; this.emitBlocks(); this.setState(this.program ? 'ready' : 'idle');
  }
  /** External fault (collision, safety rule…): stops everything and reports the error AT a block, like any runtime error. */
  raiseError(message: string, blockId?: string, task = 'main'): void {
    if (!['running', 'waiting', 'paused'].includes(this.state)) return;
    this.failGeneric(new RuntimeError(message, blockId), this.tasks.get(task));
  }
  /** Back to the initial state of the program (variables, timers, tasks cleared). Device reset is the host's job. */
  reset(): void {
    this.cancelAll(); this.tasks.clear(); this.globals.clear(); this.timers.clear(); this.actions = []; this.actionByHandle.clear();
    this.error = undefined; this.pausedAt = null; this.step = null; this.time = 0; this.cycles = 0; this.emitBlocks();
    this.setState(this.program ? 'ready' : 'idle');
  }
  private cancelAll(): void {
    this.tasks.forEach((t) => {
      t.handles.forEach((h) => { this.host.devices.cancel(h); this.updateAction(h, 'cancelled'); }); t.handles.clear();
      if (t.wait?.kind === 'action') { this.host.devices.cancel(t.wait.handle); this.updateAction(t.wait.handle, 'cancelled'); }
      t.wait = null;
    });
  }

  // ---------- inspection ----------
  activeBlocks(): string[] { return [...this.tasks.values()].filter((t) => (t.status === 'running' || t.status === 'waiting') && t.current).map((t) => t.current!.blockId); }
  waitingOn(): { task: string; text: string }[] { return [...this.tasks.values()].filter((t) => t.status === 'waiting' && t.wait).map((t) => ({ task: t.name, text: t.wait!.text })); }
  snapshot(): Snapshot {
    return {
      state: this.state, time: this.time, error: this.error,
      tasks: [...this.tasks.values()].map((t) => ({ name: t.name, status: t.status, blockId: t.current?.blockId, waiting: t.wait?.text, callStack: t.stack.filter((f) => f.kind === 'proc').map((f) => ({ proc: f.proc!.name, blockId: f.callBlock })) })),
      globals: Object.fromEntries([...this.globals].map(([k, v]) => [k, fmt(v)])), actions: this.actions.slice(-40),
    };
  }
  taskStatus(name: string): TaskStatus | undefined { return this.tasks.get(name)?.status; }
  get missedEvents(): number { return [...this.tasks.values()].reduce((s, t) => s + t.missed, 0); }

  // ---------- tick ----------
  tick(dt: number): void {
    if (this.state !== 'running' && this.state !== 'waiting') return;
    this.time += dt;
    try {
      this.pollEvents();
      for (const t of [...this.tasks.values()]) {
        if (t.status !== 'running' && t.status !== 'waiting') continue;
        this.pollAsync(t); if (this.isEnded()) return;
        this.runTask(t); if (this.isEnded() || this.isPaused()) return;
      }
    } catch (e) { this.failGeneric(e); return; }
    this.finalize();
  }
  private isPaused(): boolean { return (this.state as ProgState) === 'paused'; }
  private isEnded(): boolean { return this.state === 'error' || this.state === 'completed' || this.state === 'ready' || this.state === 'idle'; }
  private finalize(): void {
    const live = [...this.tasks.values()].filter((t) => t.status === 'running' || t.status === 'waiting');
    const main = this.tasks.get('main');
    if (main && main.status === 'done' && live.filter((t) => t.kind !== 'event').length === 0) {
      this.cancelAll(); this.tasks.forEach((t) => { if (t.kind === 'event' && t.status !== 'done') t.status = 'stopped'; });
      this.emitBlocks(); this.cycles++; this.setState('completed'); return;
    }
    this.setState(live.length > 0 && live.every((t) => t.status === 'waiting') ? 'waiting' : 'running');
  }
  private spawn(name: string, kind: Task['kind'], body: Stmt[], parent?: string): Task {
    const t: Task = { name, kind, status: 'running', stack: [{ instrs: body, pc: 0, kind: 'block' }], wait: null, current: null, starve: 0, handles: new Set(), parent, skipBreakOnce: null, missed: 0 };
    this.tasks.set(name, t); this.cb.onTask?.({ task: name, event: 'start', time: this.time }); return t;
  }
  private pollEvents(): void {
    const p = this.program!; const r = this.host.signals.edges(this.edgeCursor); this.edgeCursor = r.cursor;
    for (const ed of r.edges) for (const ev of p.events) {
      const tr = ev.trigger; if (tr.type !== 'signal' || tr.signal !== ed.signal) continue;
      if (tr.edge !== 'change' && tr.edge !== ed.edge) continue;
      const name = `event:${ev.id}`; const old = this.tasks.get(name);
      if (old && (old.status === 'running' || old.status === 'waiting')) { old.missed++; this.host.log('warn', `Sự kiện "${ev.name}" bị bỏ qua vì tác vụ trước chưa kết thúc`); continue; }
      this.spawn(name, 'event', ev.body);
    }
  }
  private pollAsync(t: Task): void {
    for (const h of [...t.handles]) {
      const s = this.host.devices.poll(h); this.updateAction(h, s.status, s.error);
      if (s.status === 'completed' || s.status === 'cancelled') t.handles.delete(h);
      else if (s.status === 'failed') {
        t.handles.delete(h); const rec = this.actionByHandle.get(h);
        this.failGeneric(new RuntimeError(`Hành động bất đồng bộ "${rec?.action}" thất bại: ${s.error ?? 'không rõ'}`, rec?.blockId), t); return;
      }
    }
  }

  private runTask(t: Task): void {
    let n = 0;
    for (;;) {
      if (t.wait) { if (!this.resolveWait(t)) return; }
      if (t.status !== 'running' && t.status !== 'waiting') return;
      t.status = 'running';
      if (++n > this.o.instructionBudget) {
        if (++t.starve > this.o.starveLimit) this.failGeneric(new RuntimeError('Chương trình không nhường quyền thực thi (vòng lặp không có lệnh chờ/Delay) — nghi ngờ vòng lặp vô hạn', t.current?.blockId), t, t.current);
        return;
      }
      const f = t.stack[t.stack.length - 1];
      if (!f) { t.status = 'done'; this.cb.onTask?.({ task: t.name, event: 'end', time: this.time }); this.emitBlocks(); return; }
      if (f.pc >= f.instrs.length) { this.frameEnd(t, f); if (this.isEnded()) return; continue; }
      const ins = f.instrs[f.pc]!;
      if (this.shouldBreak(t, ins)) return;
      f.pc++; t.current = ins; this.emitBlocks();
      try { this.exec(t, ins); } catch (e) { this.failGeneric(e, t, ins); return; }
      if (this.isEnded() || this.isPaused()) return;
    }
  }
  private shouldBreak(t: Task, ins: Stmt): boolean {
    if (t.skipBreakOnce === ins.id) { t.skipBreakOnce = null; return false; }
    let reason: 'breakpoint' | 'step' | null = null;
    if (this.step && (this.step.task === null || this.step.task === t.name) && (this.step.mode === 'into' || this.callDepth(t) <= this.step.depth)) { reason = 'step'; this.step = null; }
    else if (ins.op !== 'NOP' && this.breakpoints.has(ins.blockId)) reason = 'breakpoint';
    if (!reason) return false;
    this.pausedAt = { task: t.name, id: ins.id }; t.current = ins; this.emitBlocks(); this.setState('paused'); this.cb.onPause?.(reason, ins.blockId, t.name);
    return true;
  }
  private iter(t: Task, blockId: string): void { this.cb.onIteration?.(blockId, t.stack.filter((f) => f.kind === 'loop').length - 1, this.time); }
  private callDepth(t: Task): number { return t.stack.filter((f) => f.kind === 'proc').length; }

  // ---------- waits ----------
  private resolveWait(t: Task): boolean {
    const w = t.wait!;
    switch (w.kind) {
      case 'time': if (this.time + 1e-9 < w.until) return false; break;
      case 'action': {
        const s = this.host.devices.poll(w.handle); this.updateAction(w.handle, s.status, s.error);
        if (s.status === 'failed') { t.wait = null; this.failGeneric(new RuntimeError(`Hành động thiết bị thất bại: ${s.error ?? 'không rõ'}`, t.current?.blockId), t); return false; }
        if (s.status === 'cancelled') { t.wait = null; this.failGeneric(new RuntimeError('Hành động thiết bị bị hủy', t.current?.blockId), t); return false; }
        if (s.status !== 'completed') return false; t.handles.delete(w.handle); break;
      }
      case 'device': if (!this.host.devices.isIdle(w.device)) return false; break;
      case 'tasks': {
        const bad = w.names.map((n) => this.tasks.get(n)).find((k) => k?.status === 'error');
        if (bad) { t.wait = null; this.failGeneric(new RuntimeError(`Tác vụ "${bad.name}" gặp lỗi`, t.current?.blockId), t); return false; }
        const done = w.names.every((n) => { const k = this.tasks.get(n); return !k || k.status === 'done' || k.status === 'stopped'; });
        if (!done) {
          if (w.timeoutAt !== undefined && this.time >= w.timeoutAt) { t.wait = null; this.failGeneric(new RuntimeError(`Hết thời gian chờ: ${w.text}`, t.current?.blockId), t); }
          return false;
        }
        break;
      }
      case 'conflict':
        if (this.time >= w.timeoutAt) { t.wait = null; this.failGeneric(new RuntimeError(`Hết thời gian chờ tài nguyên: ${w.text} (nghi ngờ deadlock)`, t.current?.blockId), t); return false; }
        t.wait = null; w.retry(); return t.wait === null;
      case 'cond': {
        let ok: boolean;
        try { const v = evalExpr(w.expr, this.ctx(t)); if (typeof v !== 'boolean') throw new RuntimeError('Điều kiện chờ phải là boolean', t.current?.blockId); ok = v; }
        catch (e) { t.wait = null; this.failGeneric(e, t, t.current); return false; }
        if (ok) break;
        if (w.timeoutAt !== undefined && this.time + 1e-9 >= w.timeoutAt) {
          t.wait = null;
          if (w.onTimeout) { if (w.onTimeout.length) t.stack.push({ instrs: w.onTimeout, pc: 0, kind: 'block' }); t.status = 'running'; return true; }
          this.failGeneric(new RuntimeError(`Hết thời gian chờ: ${w.text}`, t.current?.blockId), t); return false;
        }
        return false;
      }
    }
    this.endWait(t); t.wait = null; t.status = 'running'; return true;
  }
  private waitDevice(w: Wait): string | undefined { if (w.kind === 'action') return this.actionByHandle.get(w.handle)?.device; if (w.kind === 'device') return w.device; return undefined; }
  private setWait(t: Task, w: Wait): void { t.wait = w; t.status = 'waiting'; t.starve = 0; this.cb.onWait?.({ task: t.name, started: true, kind: w.kind, text: w.text, blockId: t.current?.blockId, device: this.waitDevice(w), time: this.time }); }
  private endWait(t: Task): void { const w = t.wait; if (w) this.cb.onWait?.({ task: t.name, started: false, kind: w.kind, text: w.text, blockId: t.current?.blockId, device: this.waitDevice(w), time: this.time }); }

  // ---------- execution ----------
  private exec(t: Task, i: Stmt): void {
    const ev = (e: Expr): Value => evalExpr(e, this.ctx(t));
    const bool = (e: Expr, what: string): boolean => { const v = ev(e); if (typeof v !== 'boolean') throw new RuntimeError(`${what} phải là boolean`, i.blockId); return v; };
    const numv = (e: Expr, what: string): number => { const v = ev(e); if (typeof v !== 'number' || Number.isNaN(v)) throw new RuntimeError(`${what} phải là số`, i.blockId); return v; };
    switch (i.op) {
      case 'NOP': return;
      case 'SET': this.setVar(t, i.name, ev(i.value)); return;
      case 'IF': {
        for (const b of i.branches) if (bool(b.cond, 'Điều kiện If')) { if (b.body.length) t.stack.push({ instrs: b.body, pc: 0, kind: 'block' }); return; }
        if (i.else?.length) t.stack.push({ instrs: i.else, pc: 0, kind: 'block' }); return;
      }
      case 'WHILE': if (bool(i.cond, 'Điều kiện While') && i.body.length) t.stack.push({ instrs: i.body, pc: 0, kind: 'loop', loop: { type: 'while', ins: i }, callBlock: i.blockId }); this.iter(t, i.blockId); return;
      case 'REPEAT': { const n = numv(i.count, 'Số lần lặp'); if (n >= 1 && i.body.length) t.stack.push({ instrs: i.body, pc: 0, kind: 'loop', loop: { type: 'repeat', remaining: Math.floor(n) }, callBlock: i.blockId }); this.iter(t, i.blockId); return; }
      case 'FOR': {
        const from = numv(i.from, 'Giá trị bắt đầu'), to = numv(i.to, 'Giá trị kết thúc'), by = numv(i.by, 'Bước');
        if (by === 0) throw new RuntimeError('Bước vòng For bằng 0', i.blockId);
        this.setVar(t, i.name, from);
        if ((by > 0 ? from <= to : from >= to) && i.body.length) t.stack.push({ instrs: i.body, pc: 0, kind: 'loop', loop: { type: 'for', ins: i, to, by }, callBlock: i.blockId }); this.iter(t, i.blockId);
        return;
      }
      case 'FOREACH': {
        const l = ev(i.list); if (!Array.isArray(l)) throw new RuntimeError('For Each cần danh sách', i.blockId);
        if (l.length && i.body.length) { this.setVar(t, i.name, l[0]!); t.stack.push({ instrs: i.body, pc: 0, kind: 'loop', loop: { type: 'foreach', ins: i, list: l, idx: 0 }, callBlock: i.blockId }); this.iter(t, i.blockId); }
        return;
      }
      case 'BREAK': for (;;) { const f = t.stack.pop(); if (!f || f.kind === 'proc') throw new RuntimeError('Break nằm ngoài vòng lặp', i.blockId); if (f.kind === 'loop') { this.cb.onLoopEnd?.(f.callBlock!, t.stack.filter((x) => x.kind === 'loop').length, this.time); return; } }
      case 'CONTINUE': for (;;) {
        const f = t.stack[t.stack.length - 1]; if (!f || f.kind === 'proc') throw new RuntimeError('Continue nằm ngoài vòng lặp', i.blockId);
        if (f.kind === 'loop') { f.pc = f.instrs.length; return; } t.stack.pop();
      }
      case 'RETURN': {
        const v = i.value ? ev(i.value) : undefined;
        for (;;) {
          const f = t.stack.pop(); if (!f) return;
          if (f.kind === 'proc') { if (f.retVar !== undefined) { if (v === undefined) throw new RuntimeError(`Hàm "${f.proc!.name}" không trả về giá trị`, i.blockId); this.setVar(t, f.retVar, v); } return; }
        }
      }
      case 'CALL': {
        const p = this.program!.procedures.find((x) => x.name === i.proc); if (!p) throw new RuntimeError(`Hàm "${i.proc}" không tồn tại`, i.blockId);
        if (i.args.length !== p.params.length) throw new RuntimeError(`Hàm "${p.name}" cần ${p.params.length} tham số, nhận ${i.args.length}`, i.blockId);
        if (this.callDepth(t) >= this.o.maxCallDepth) throw new RuntimeError('Tràn call stack (đệ quy quá sâu)', i.blockId);
        const locals = new Map<string, Value>(); p.params.forEach((n, k) => locals.set(n, ev(i.args[k]!)));
        t.stack.push({ instrs: p.body, pc: 0, kind: 'proc', proc: p, locals, retVar: i.result, callBlock: i.blockId }); return;
      }
      case 'DELAY': { const ms = numv(i.ms, 'Thời gian Delay'); if (ms < 0) throw new RuntimeError('Delay âm', i.blockId); this.setWait(t, { kind: 'time', until: this.time + ms / 1000, text: `Đang chờ Delay ${ms} ms` }); return; }
      case 'WAIT_UNTIL': {
        const text = `Đang chờ ${describeExpr(i.cond, this.labels())}`; const to = i.timeoutMs ? numv(i.timeoutMs, 'Timeout') : undefined;
        this.setWait(t, { kind: 'cond', expr: i.cond, timeoutAt: to === undefined ? undefined : this.time + to / 1000, onTimeout: i.onTimeout, text: to === undefined ? text : `${text} (timeout ${to} ms)` }); return;
      }
      case 'DEVICE': {
        const args: Record<string, Value> = {}; for (const [k, e] of Object.entries(i.args)) args[k] = ev(e);
        const attempt = (deadline?: number): void => {
          const r = this.host.devices.startAction({ task: t.name, device: i.device, action: i.action, args });
          const label = `${this.host.devices.label(i.device)}.${i.action}`;
          if (!r.ok) {
            if (r.conflictWith !== undefined) {
              const msg = `Xung đột tài nguyên: ${this.host.devices.label(i.device)} đang được tác vụ "${r.conflictWith}" điều khiển`;
              if (this.o.conflictPolicy === 'error') throw new RuntimeError(msg, i.blockId);
              const dl = deadline ?? this.time + this.o.conflictTimeoutMs / 1000;
              this.setWait(t, { kind: 'conflict', retry: () => { try { attempt(dl); } catch (e) { this.failGeneric(e, t, i); } }, timeoutAt: dl, text: `Đang chờ tài nguyên ${this.host.devices.label(i.device)} (đang dùng bởi "${r.conflictWith}")` });
              return;
            }
            throw new RuntimeError(`${label}: ${r.error}`, i.blockId);
          }
          const rec: ActionRecord = { handle: r.handle, task: t.name, device: i.device, action: i.action, blockId: i.blockId, status: 'requested', t0: this.time };
          this.actions.push(rec); if (this.actions.length > 200) this.actions.shift();
          this.actionByHandle.set(r.handle, rec); this.cb.onAction?.({ ...rec });
          const s = this.host.devices.poll(r.handle); this.updateAction(r.handle, s.status, s.error);
          if (s.status === 'failed') throw new RuntimeError(`${label}: ${s.error ?? 'thất bại'}`, i.blockId);
          if (i.mode === 'async') { if (s.status !== 'completed') t.handles.add(r.handle); return; }
          if (s.status !== 'completed') this.setWait(t, { kind: 'action', handle: r.handle, text: `Đang chờ ${label} hoàn thành` });
        };
        attempt(); return;
      }
      case 'WAIT_DEVICE':
        if (!this.host.devices.has(i.device)) throw new RuntimeError(`Thiết bị "${i.device}" không tồn tại`, i.blockId);
        if (!this.host.devices.isIdle(i.device)) this.setWait(t, { kind: 'device', device: i.device, text: `Đang chờ ${this.host.devices.label(i.device)} kết thúc hành động` });
        return;
      case 'DEVICE_RESET': { const e = this.host.devices.reset(i.device); if (e) throw new RuntimeError(e, i.blockId); return; }
      case 'SIGNAL_SET': {
        const v = ev(i.value); if (typeof v !== 'number' && typeof v !== 'boolean') throw new RuntimeError('Giá trị tín hiệu phải là số hoặc boolean', i.blockId);
        const e = this.host.signals.write(i.signal, v); if (e) throw new RuntimeError(e, i.blockId); return;
      }
      case 'SIGNAL_PULSE': {
        const ms = numv(i.ms, 'Độ rộng xung'); if (ms <= 0) throw new RuntimeError('Độ rộng xung phải > 0', i.blockId);
        const e = this.host.signals.pulse(i.signal, ms); if (e) throw new RuntimeError(e, i.blockId); return;
      }
      case 'LOG': { const m = ev(i.message); this.host.log(i.level, typeof m === 'string' ? m : fmt(m)); return; }
      case 'STOP_PROGRAM':
        this.cancelAll(); this.tasks.forEach((k) => { if (k.status === 'running' || k.status === 'waiting') k.status = 'done'; });
        this.emitBlocks(); this.cycles++; this.setState('completed'); return;
      case 'TIMER': this.timers.set(i.name, this.time); return;
      case 'TASK_START': {
        const d = this.program!.tasks.find((x) => x.name === i.name); if (!d) throw new RuntimeError(`Tác vụ "${i.name}" không tồn tại`, i.blockId);
        const old = this.tasks.get(`task:${i.name}`);
        if (old && (old.status === 'running' || old.status === 'waiting')) { this.host.log('warn', `Tác vụ "${i.name}" đang chạy — bỏ qua yêu cầu Start`); return; }
        this.spawn(`task:${i.name}`, 'task', d.body); return;
      }
      case 'TASK_STOP': { const k = this.tasks.get(`task:${i.name}`); if (k) this.killTask(k); return; }
      case 'TASK_WAIT': {
        const n = `task:${i.name}`; if (!this.tasks.has(n)) throw new RuntimeError(`Tác vụ "${i.name}" chưa được Start`, i.blockId);
        const to = i.timeoutMs ? numv(i.timeoutMs, 'Timeout') : undefined;
        this.setWait(t, { kind: 'tasks', names: [n], timeoutAt: to === undefined ? undefined : this.time + to / 1000, text: `Đang chờ tác vụ "${i.name}" hoàn thành` }); return;
      }
      case 'TASK_WAIT_ALL': {
        const names = [...this.tasks.values()].filter((k) => k.kind === 'task' && k !== t).map((k) => k.name);
        this.setWait(t, { kind: 'tasks', names, text: `Đang chờ tất cả tác vụ (${names.length}) hoàn thành` }); return;
      }
      case 'PARALLEL': {
        const names = i.branches.map((b, k) => { const n = `${t.name}#${i.id}.${k}`; this.spawn(n, 'branch', b, t.name); return n; });
        this.setWait(t, { kind: 'tasks', names, text: `Đang chờ ${names.length} nhánh Parallel hoàn thành` }); return;
      }
    }
  }
  private frameEnd(t: Task, f: Frame): void {
    if (f.kind === 'block') { t.stack.pop(); return; }
    if (f.kind === 'proc') {
      t.stack.pop();
      if (f.retVar !== undefined) this.failGeneric(new RuntimeError(`Hàm "${f.proc!.name}" kết thúc mà không trả về giá trị`, f.callBlock), t);
      return;
    }
    const L = f.loop!;
    try {
      let again = false; const ctx = this.ctx(t);
      if (L.type === 'while') { const v = evalExpr(L.ins.cond, ctx); if (typeof v !== 'boolean') throw new RuntimeError('Điều kiện While phải là boolean', L.ins.blockId); again = v; }
      else if (L.type === 'repeat') again = --L.remaining > 0;
      else if (L.type === 'for') { const cur = this.lookup(t, L.ins.name); const nx = (typeof cur === 'number' ? cur : 0) + L.by; this.setVar(t, L.ins.name, nx); again = L.by > 0 ? nx <= L.to : nx >= L.to; }
      else { L.idx++; again = L.idx < L.list.length; if (again) this.setVar(t, L.ins.name, L.list[L.idx]!); }
      if (again) { f.pc = 0; this.iter(t, f.callBlock!); } else { t.stack.pop(); this.cb.onLoopEnd?.(f.callBlock!, t.stack.filter((x) => x.kind === 'loop').length, this.time); }
    } catch (e) { this.failGeneric(e, t, t.current); }
  }
  private killTask(k: Task): void {
    k.handles.forEach((h) => { this.host.devices.cancel(h); this.updateAction(h, 'cancelled'); }); k.handles.clear();
    if (k.wait?.kind === 'action') { this.host.devices.cancel(k.wait.handle); this.updateAction(k.wait.handle, 'cancelled'); }
    k.wait = null; k.status = 'stopped';
    for (const c of this.tasks.values()) if (c.parent === k.name && (c.status === 'running' || c.status === 'waiting')) this.killTask(c);
  }

  // ---------- variables & evaluation ----------
  private procFrame(t: Task): Frame | undefined { for (let i = t.stack.length - 1; i >= 0; i--) if (t.stack[i]!.kind === 'proc') return t.stack[i]; return undefined; }
  private lookup(t: Task, name: string): Value | undefined { const f = this.procFrame(t); if (f?.locals?.has(name)) return f.locals.get(name); return this.globals.get(name); }
  private setVar(t: Task, name: string, v: Value): void { const f = this.procFrame(t); if (f?.locals?.has(name)) f.locals.set(name, v); else this.globals.set(name, v); }
  private ctx(t: Task): EvalCtx {
    return {
      lookup: (n) => this.lookup(t, n), point: (id) => this.host.points.get(id), signal: (id) => this.host.signals.read(id),
      state: (d, k) => this.host.devices.getState(d, k), timer: (n) => (this.timers.has(n) ? this.time - this.timers.get(n)! : 0), now: () => this.time,
    };
  }
  private labels() { return { signal: (id: string) => this.host.signals.label(id), device: (id: string) => this.host.devices.label(id) }; }

  // ---------- bookkeeping ----------
  private updateAction(h: string, s: ActionStatus, err?: string): void {
    const r = this.actionByHandle.get(h); if (!r || r.status === s) return;
    if (r.status === 'completed' || r.status === 'cancelled' || r.status === 'failed') return;
    r.status = s; if (s === 'completed' || s === 'cancelled' || s === 'failed') { r.t1 = this.time; r.error = err; }
    this.cb.onAction?.({ ...r });
  }
  private failGeneric(e: unknown, t?: Task, ins?: Stmt | null): void {
    const err = e instanceof RuntimeError ? e : new RuntimeError(String((e as Error)?.message ?? e));
    const info: RuntimeErrorInfo = { blockId: err.blockId ?? ins?.blockId ?? t?.current?.blockId, task: t?.name ?? 'main', message: err.message, time: this.time };
    if (t) t.status = 'error';
    this.error = info; this.cancelAll(); this.tasks.forEach((k) => { if (k.status === 'running' || k.status === 'waiting') k.status = 'stopped'; });
    this.host.log('error', `Lỗi thực thi${info.blockId ? ` tại khối ${info.blockId}` : ''}: ${info.message}`);
    this.setState('error', info); this.emitBlocks();
  }
  private emitBlocks(): void { this.cb.onBlocks?.(this.state === 'error' && this.error?.blockId ? [this.error.blockId] : this.activeBlocks()); }
  private setState(s: ProgState, err?: RuntimeErrorInfo): void { if (this.state === s && !err) return; this.state = s; this.cb.onState?.(s, err); }
}
