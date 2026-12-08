import type { Instruction, Program } from './ir';

export type DispatchResult = { ok: true; handle: string } | { ok: false; error: string };
export interface ActionDispatcher {
  dispatch(i: Extract<Instruction, { type: 'MOVE_J' | 'MOVE_L' }>): DispatchResult;
  poll(handle: string): { status: 'running' | 'done' | 'cancelled' | 'error'; error?: string };
  cancel(handle: string): void;
}
export type RuntimeState = 'idle' | 'running' | 'stopped' | 'finished' | 'error';
export interface RuntimeEvents { onBlock?(blockId: string | null): void; onState?(s: RuntimeState, err?: string): void }

interface Frame { instrs: Instruction[]; pc: number; loopLeft: number; loopOf?: Instruction }

/** Tick-driven interpreter: can never block the UI thread; an instruction budget per tick stops runaway loops. */
export class ProgramRuntime {
  state: RuntimeState = 'idle';
  error: string | undefined;
  currentBlockId: string | null = null;
  executed: string[] = []; // execution trace (blockId per instruction), used by tests/debugger
  private stack: Frame[] = [];
  private waiting: { handle: string } | { delay: number } | null = null;
  constructor(private program: Program, private readonly dispatcher: ActionDispatcher, private readonly events: RuntimeEvents = {}, private readonly budget = 10_000) {}

  start(): void {
    if (this.state === 'running') return;
    this.reset(false);
    this.stack = [{ instrs: this.program.instructions, pc: 0, loopLeft: 1 }];
    this.setState('running');
  }
  stop(): void {
    if (this.state !== 'running') return;
    if (this.waiting && 'handle' in this.waiting) this.dispatcher.cancel(this.waiting.handle);
    this.waiting = null; this.setBlock(null); this.setState('stopped');
  }
  /** Back to initial state. Robot pose reset is the caller's responsibility (scene reset). */
  reset(emit = true): void {
    this.stop(); this.stack = []; this.waiting = null; this.executed = []; this.error = undefined; this.setBlock(null);
    if (emit) this.setState('idle'); else this.state = 'idle';
  }
  setProgram(p: Program): void { this.reset(); this.program = p; }

  step(dt: number): void {
    if (this.state !== 'running') return;
    let n = 0;
    while (this.state === 'running') {
      if (++n > this.budget) return this.fail('Vượt ngưỡng lệnh trong một chu kỳ (nghi ngờ vòng lặp vô hạn)');
      if (this.waiting) {
        if ('delay' in this.waiting) { this.waiting.delay -= dt; dt = 0; if (this.waiting.delay > 1e-9) return; this.waiting = null; continue; }
        const p = this.dispatcher.poll(this.waiting.handle);
        if (p.status === 'running') return;
        this.waiting = null;
        if (p.status === 'error') return this.fail(p.error ?? 'Lỗi chuyển động');
        if (p.status === 'cancelled') return this.fail('Chuyển động bị hủy');
        continue;
      }
      const top = this.stack[this.stack.length - 1];
      if (!top) return this.finish();
      if (top.pc >= top.instrs.length) {
        if (top.loopOf && --top.loopLeft > 0) { top.pc = 0; continue; }
        this.stack.pop(); if (!this.stack.length) return this.finish(); continue;
      }
      const i = top.instrs[top.pc++]!;
      this.setBlock(i.blockId); this.executed.push(i.blockId);
      switch (i.type) {
        case 'START': break;
        case 'END': return this.finish();
        case 'DELAY': this.waiting = { delay: i.ms / 1000 }; break;
        case 'REPEAT': if (i.count > 0 && i.body.length) this.stack.push({ instrs: i.body, pc: 0, loopLeft: i.count, loopOf: i }); break;
        case 'MOVE_J': case 'MOVE_L': {
          const r = this.dispatcher.dispatch(i);
          if (!r.ok) return this.fail(r.error);
          this.waiting = { handle: r.handle }; break;
        }
      }
    }
  }
  private finish(): void { this.setBlock(null); this.setState('finished'); }
  private fail(msg: string): void { this.error = msg; if (this.waiting && 'handle' in this.waiting) this.dispatcher.cancel(this.waiting.handle); this.waiting = null; this.setState('error', msg); }
  private setState(s: RuntimeState, err?: string): void { this.state = s; this.events.onState?.(s, err); }
  private setBlock(id: string | null): void { this.currentBlockId = id; this.events.onBlock?.(id); }
}
