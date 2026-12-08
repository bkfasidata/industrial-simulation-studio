/**
 * Trace + production analysis. All numbers are SIMULATION time (Simulation Clock), never wall-clock, and never measured
 * on a real machine: "predicted cycle time" ≠ "cycle time measured on the real system".
 */
export type TraceType =
  | 'program-start' | 'program-end' | 'cycle-start' | 'cycle-end' | 'action-start' | 'action-end' | 'wait-start' | 'wait-end'
  | 'io' | 'task-start' | 'task-end' | 'product-generated' | 'product-picked' | 'product-placed' | 'product-rejected' | 'collision';
export interface TraceEvent { t: number; type: TraceType; device?: string; task?: string; blockId?: string; action?: string; handle?: string; signal?: string; value?: unknown; detail?: string; kind?: string; object?: string; status?: string }
export interface Interval { start: number; end: number; label: string; kind: string; device?: string; task?: string; blockId?: string; handle?: string }

export const unionLength = (iv: { start: number; end: number }[]): number => {
  const s = [...iv].sort((a, b) => a.start - b.start); let total = 0, cs = -1, ce = -1;
  for (const i of s) { if (i.start > ce) { if (ce > cs) total += ce - cs; cs = i.start; ce = i.end; } else ce = Math.max(ce, i.end); }
  return ce > cs ? total + (ce - cs) : total;
};
export interface DeviceLane { device: string; name: string; type: string; intervals: Interval[]; busy: number; utilization: number }
export interface BottleneckCandidate { target: string; kind: 'device' | 'wait'; blockedSeconds: number; fraction: number; utilization?: number; why: string[] }
export interface Metrics {
  totalSimTime: number; ended: boolean;
  cycles: { count: number; times: number[]; avg: number | null; min: number | null; max: number | null; loopBlock: string | null };
  lanes: DeviceLane[]; tasks: Interval[];
  waits: { total: number; byKind: Record<string, number>; byTask: Record<string, number>; top: { text: string; blockId?: string; seconds: number; count: number }[] };
  robot: { busy: number; idle: number; utilization: number } | null;
  production: { generated: number; picked: number; placed: number; rejected: number; throughputPerMin: number | null };
  longestActions: Interval[]; bottlenecks: BottleneckCandidate[]; collisions: number;
  notes: string[];
}
export interface AnalyzeOpts { endTime?: number; devices: Map<string, { name: string; type: string }> }

export function analyze(trace: TraceEvent[], o: AnalyzeOpts): Metrics {
  const end = o.endTime ?? Math.max(0, ...trace.map((e) => e.t)); const closeAt = end; const notes: string[] = [];
  const hasEnd = trace.some((e) => e.type === 'program-end');
  // --- action intervals (per handle) ---
  const open = new Map<string, TraceEvent>(); const actions: Interval[] = [];
  for (const e of trace) {
    if (e.type === 'action-start' && e.handle) open.set(e.handle, e);
    else if (e.type === 'action-end' && e.handle) { const s = open.get(e.handle); if (s) { actions.push({ start: s.t, end: e.t, label: `${s.action ?? ''}`, kind: 'action', device: s.device, task: s.task, blockId: s.blockId, handle: s.handle }); open.delete(e.handle); } }
  }
  for (const s of open.values()) actions.push({ start: s.t, end: closeAt, label: `${s.action ?? ''} (chưa kết thúc)`, kind: 'action', device: s.device, task: s.task, blockId: s.blockId, handle: s.handle });
  const instant = actions.filter((a) => a.end - a.start < 1e-9).length; if (instant) notes.push(`${instant} hành động tức thời (độ dài 0) không đóng góp vào thời gian bận.`);
  // --- waits ---
  const waits: Interval[] = []; const wopen = new Map<string, TraceEvent>();
  for (const e of trace) {
    if (e.type === 'wait-start') wopen.set(e.task ?? '', e);
    else if (e.type === 'wait-end') { const s = wopen.get(e.task ?? ''); if (s) { waits.push({ start: s.t, end: e.t, label: s.detail ?? '', kind: s.kind ?? 'cond', device: s.device, task: s.task, blockId: s.blockId }); wopen.delete(e.task ?? ''); } }
  }
  for (const s of wopen.values()) waits.push({ start: s.t, end: closeAt, label: s.detail ?? '', kind: s.kind ?? 'cond', device: s.device, task: s.task, blockId: s.blockId });
  // --- tasks ---
  const tasks: Interval[] = []; const topen = new Map<string, number>();
  for (const e of trace) { if (e.type === 'task-start') topen.set(e.task!, e.t); else if (e.type === 'task-end' && topen.has(e.task!)) { tasks.push({ start: topen.get(e.task!)!, end: e.t, label: e.task!, kind: 'task', task: e.task }); topen.delete(e.task!); } }
  for (const [k, v] of topen) tasks.push({ start: v, end: closeAt, label: k, kind: 'task', task: k });
  // --- conveyor-like activity from *.running signal ---
  const runIv: Interval[] = []; const ropen = new Map<string, number>();
  for (const e of trace) { if (e.type !== 'io' || !e.signal?.endsWith('.running')) continue; const d = e.signal.slice(0, -'.running'.length); if (e.value === true) ropen.set(d, e.t); else if (ropen.has(d)) { runIv.push({ start: ropen.get(d)!, end: e.t, label: 'chạy', kind: 'running', device: d }); ropen.delete(d); } }
  for (const [d, s] of ropen) runIv.push({ start: s, end: closeAt, label: 'chạy', kind: 'running', device: d });
  // --- lanes ---
  const lanes: DeviceLane[] = []; const total = Math.max(end, 1e-9);
  for (const [id, info] of o.devices) {
    const iv = [...actions.filter((a) => a.device === id), ...runIv.filter((r) => r.device === id)]; if (!iv.length && info.type !== 'robot') continue;
    const busy = unionLength(iv); lanes.push({ device: id, name: info.name, type: info.type, intervals: iv.sort((a, b) => a.start - b.start), busy, utilization: busy / total });
  }
  // --- cycles (outermost loop = first depth-0 loop seen) ---
  const starts = trace.filter((e) => e.type === 'cycle-start'); const loopBlock = starts[0]?.blockId ?? null;
  const same = starts.filter((e) => e.blockId === loopBlock).map((e) => e.t); const loopEnd = trace.find((e) => e.type === 'cycle-end' && e.blockId === loopBlock)?.t ?? (hasEnd ? end : undefined);
  const times = same.map((s, i) => (i < same.length - 1 ? same[i + 1]! - s : loopEnd !== undefined ? loopEnd - s : NaN)).filter((x) => Number.isFinite(x));
  if (same.length && times.length < same.length) notes.push('Chu kỳ cuối chưa kết thúc nên không được tính.');
  // --- waits aggregation ---
  const wTotal = unionLength(waits); const byKind: Record<string, number> = {}; const byTask: Record<string, number> = {};
  for (const k of new Set(waits.map((w) => w.kind))) byKind[k] = unionLength(waits.filter((w) => w.kind === k));
  for (const t of new Set(waits.map((w) => w.task ?? ''))) byTask[t] = unionLength(waits.filter((w) => (w.task ?? '') === t));
  const grp = new Map<string, { text: string; blockId?: string; seconds: number; count: number }>();
  for (const w of waits) { const k = `${w.blockId}|${w.label}`; const g = grp.get(k) ?? { text: w.label, blockId: w.blockId, seconds: 0, count: 0 }; g.seconds += w.end - w.start; g.count++; grp.set(k, g); }
  const robots = lanes.filter((l) => l.type === 'robot'); const robotBusy = robots.length ? unionLength(robots.flatMap((r) => r.intervals)) : 0;
  // --- production ---
  const cnt = (t: TraceType) => trace.filter((e) => e.type === t).length; const placed = cnt('product-placed');
  // --- bottleneck candidates: who makes OTHERS wait (not who is merely busiest) ---
  const cands: BottleneckCandidate[] = [];
  for (const l of lanes) {
    const blocked = unionLength(waits.filter((w) => w.device === l.device && (w.kind === 'action' || w.kind === 'device' || w.kind === 'conflict')));
    const contention = waits.filter((w) => w.device === l.device && w.kind === 'conflict').length;
    if (blocked <= 0 && contention === 0) continue;
    const why = [`Chương trình chờ ${l.name} tổng cộng ${blocked.toFixed(2)} s (${((100 * blocked) / total).toFixed(1)}% thời gian mô phỏng).`, `Mức sử dụng của ${l.name}: ${(100 * l.utilization).toFixed(1)}%.`];
    if (contention) why.push(`Có ${contention} lần tranh chấp tài nguyên.`);
    const long = actions.filter((a) => a.device === l.device).sort((a, b) => b.end - b.start - (a.end - a.start))[0]; if (long) why.push(`Hành động dài nhất: ${long.label} (${(long.end - long.start).toFixed(2)} s).`);
    cands.push({ target: l.name, kind: 'device', blockedSeconds: blocked, fraction: blocked / total, utilization: l.utilization, why });
  }
  const sigWait = [...grp.values()].filter((g) => waits.find((w) => w.blockId === g.blockId && w.kind === 'cond')).sort((a, b) => b.seconds - a.seconds)[0];
  if (sigWait && sigWait.seconds > 0) cands.push({ target: sigWait.text, kind: 'wait', blockedSeconds: sigWait.seconds, fraction: sigWait.seconds / total, why: [`Chờ điều kiện/tín hiệu ${sigWait.count} lần, tổng ${sigWait.seconds.toFixed(2)} s.`, 'Đây có thể là thời gian quy trình (vận chuyển, cảm biến) chứ không nhất thiết là lỗi thiết kế.'] });
  cands.sort((a, b) => b.blockedSeconds - a.blockedSeconds);
  return {
    totalSimTime: end, ended: hasEnd,
    cycles: { count: times.length, times, avg: times.length ? times.reduce((a, b) => a + b, 0) / times.length : null, min: times.length ? Math.min(...times) : null, max: times.length ? Math.max(...times) : null, loopBlock },
    lanes, tasks, waits: { total: wTotal, byKind, byTask, top: [...grp.values()].sort((a, b) => b.seconds - a.seconds).slice(0, 8) },
    robot: robots.length ? { busy: robotBusy, idle: Math.max(0, total - robotBusy), utilization: robotBusy / total } : null,
    production: { generated: cnt('product-generated'), picked: cnt('product-picked'), placed, rejected: cnt('product-rejected'), throughputPerMin: end > 0 && placed > 0 ? (placed / end) * 60 : null },
    longestActions: [...actions].sort((a, b) => b.end - b.start - (a.end - a.start)).slice(0, 8), bottlenecks: cands, collisions: cnt('collision'), notes,
  };
}
export interface Comparison { rows: { label: string; a: number | null; b: number | null; delta: number | null; deltaPct: number | null; unit: string }[] }
export function compareMetrics(a: Metrics, b: Metrics): Comparison {
  const row = (label: string, x: number | null | undefined, y: number | null | undefined, unit: string) => ({ label, a: x ?? null, b: y ?? null, delta: x != null && y != null ? y - x : null, deltaPct: x != null && y != null && x !== 0 ? ((y - x) / x) * 100 : null, unit });
  return { rows: [row('Thời gian chu kỳ TB', a.cycles.avg, b.cycles.avg, 's'), row('Chu kỳ ngắn nhất', a.cycles.min, b.cycles.min, 's'), row('Chu kỳ dài nhất', a.cycles.max, b.cycles.max, 's'), row('Tổng thời gian mô phỏng', a.totalSimTime, b.totalSimTime, 's'),
    row('Throughput', a.production.throughputPerMin, b.production.throughputPerMin, 'sp/phút (mô phỏng)'), row('Sử dụng robot', a.robot ? a.robot.utilization * 100 : null, b.robot ? b.robot.utilization * 100 : null, '%'), row('Thời gian chờ (hợp)', a.waits.total, b.waits.total, 's'), row('Sản phẩm đã đặt', a.production.placed, b.production.placed, '')] };
}
