import type { SignalEdge } from '@iss/program-runtime';

export type SigValue = number | boolean;
export interface Signal {
  id: string; name: string; owner: string; direction: 'in' | 'out'; type: 'bool' | 'number'; kind: 'level' | 'event';
  value: SigValue; default: SigValue; timestamp: number; forced?: SigValue; writable: boolean; min?: number; max?: number;
}
export interface Connection { id: string; from: string; to: string; meta?: { note?: string } }
export type ConnectResult = { ok: true; connection: Connection } | { ok: false; error: string };

/**
 * Virtual I/O Bus. Policies (documented in PHASE_2_FINAL_REPORT.md):
 *  - an INPUT accepts at most one connection (single source), outputs fan out freely;
 *  - connections must go out -> in with identical data type;
 *  - propagation is ONE pass per call (no iteration), so signal loops can never spin;
 *  - a forced value overrides the real value everywhere it is read; the real value is kept separately.
 */
export class SignalBus {
  readonly signals = new Map<string, Signal>();
  connections: Connection[] = [];
  edgeLog: SignalEdge[] = [];
  time = 0;
  private seq = 0; private n = 0;
  private pulses: { id: string; until: number; restore: SigValue }[] = [];

  register(s: Omit<Signal, 'timestamp' | 'value'> & { value?: SigValue }): Signal {
    const sig: Signal = { ...s, value: s.value ?? s.default, timestamp: this.time };
    this.signals.set(sig.id, sig); return sig;
  }
  has(id: string): boolean { return this.signals.has(id); }
  get(id: string): Signal | undefined { return this.signals.get(id); }
  effective(id: string): SigValue | undefined { const s = this.signals.get(id); return s ? (s.forced !== undefined ? s.forced : s.value) : undefined; }
  rename(id: string, name: string): void { const s = this.signals.get(id); if (s) s.name = name; }

  /** Low-level write of the REAL value (devices, connections). Records edges on the effective value. */
  setReal(id: string, v: SigValue): void {
    const s = this.signals.get(id); if (!s) return;
    const before = this.effective(id); s.value = this.coerce(s, v); s.timestamp = this.time; this.noteEdge(s, before);
  }
  /** Write by the user program: only to programWritable outputs, range-checked. */
  programWrite(id: string, v: SigValue): string | null {
    const s = this.signals.get(id); if (!s) return `Tín hiệu "${id}" không tồn tại`;
    if (!s.writable) return `Tín hiệu "${s.name}" không cho phép chương trình ghi (chỉ đọc hoặc do thiết bị điều khiển)`;
    if (s.type === 'bool' && typeof v !== 'boolean') return `Tín hiệu "${s.name}" là boolean`;
    if (s.type === 'number') { if (typeof v !== 'number') return `Tín hiệu "${s.name}" là số`; if ((s.min !== undefined && v < s.min) || (s.max !== undefined && v > s.max)) return `Giá trị ${v} ngoài giới hạn [${s.min ?? '-∞'}, ${s.max ?? '∞'}] của "${s.name}"`; }
    this.setReal(id, v); return null;
  }
  pulse(id: string, ms: number): string | null {
    const s = this.signals.get(id); if (!s) return `Tín hiệu "${id}" không tồn tại`;
    if (s.type !== 'bool') return 'Pulse chỉ áp dụng cho tín hiệu boolean';
    const e = this.programWrite(id, true); if (e) return e;
    this.pulses.push({ id, until: this.time + ms / 1000, restore: false }); return null;
  }
  private coerce(s: Signal, v: SigValue): SigValue { return s.type === 'bool' ? !!v : Number(v); }
  private noteEdge(s: Signal, before: SigValue | undefined): void {
    const after = this.effective(s.id);
    if (s.type === 'bool' && before !== undefined && before !== after) this.edgeLog.push({ signal: s.id, edge: after ? 'rising' : 'falling', time: this.time, seq: ++this.seq });
  }
  force(id: string, v: SigValue): string | null { const s = this.signals.get(id); if (!s) return 'Tín hiệu không tồn tại'; const b = this.effective(id); s.forced = this.coerce(s, v); s.timestamp = this.time; this.noteEdge(s, b); return null; }
  unforce(id: string): void { const s = this.signals.get(id); if (!s || s.forced === undefined) return; const b = this.effective(id); delete s.forced; this.noteEdge(s, b); }
  resetSignal(id: string): void { const s = this.signals.get(id); if (!s) return; const b = this.effective(id); delete s.forced; s.value = s.default; s.timestamp = this.time; this.noteEdge(s, b); }

  connect(from: string, to: string, meta?: Connection['meta']): ConnectResult {
    const a = this.signals.get(from), b = this.signals.get(to);
    if (!a || !b) return { ok: false, error: 'Tín hiệu không tồn tại' };
    if (a.direction !== 'out') return { ok: false, error: `"${a.name}" không phải tín hiệu đầu ra` };
    if (b.direction !== 'in') return { ok: false, error: `"${b.name}" không phải tín hiệu đầu vào` };
    if (a.type !== b.type) return { ok: false, error: `Kiểu dữ liệu không tương thích: ${a.type} → ${b.type}` };
    if (this.connections.some((c) => c.to === to)) return { ok: false, error: `"${b.name}" đã có nguồn điều khiển (mỗi đầu vào chỉ nhận một nguồn)` };
    const c: Connection = { id: `conn_${++this.n}`, from, to, meta }; this.connections.push(c); return { ok: true, connection: c };
  }
  disconnect(connId: string): void { this.connections = this.connections.filter((c) => c.id !== connId); }
  /** One propagation pass: every connected input takes its source's effective value. */
  propagate(): void { for (const c of this.connections) { const v = this.effective(c.from); if (v !== undefined) this.setReal(c.to, v); } }
  step(dt: number): void {
    this.time += dt;
    this.pulses = this.pulses.filter((p) => { if (this.time + 1e-9 >= p.until) { this.setReal(p.id, p.restore); return false; } return true; });
  }
  /** Reset to initial values, keep wiring. */
  resetAll(): void { this.pulses = []; this.edgeLog = []; this.seq = 0; this.time = 0; for (const s of this.signals.values()) { s.value = s.default; delete s.forced; s.timestamp = 0; } }
}
