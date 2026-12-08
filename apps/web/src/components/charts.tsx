import { useState } from 'react';

/** Minimal dependency-free SVG charts (ECharts evaluated: ~1 MB for three simple line/gantt charts, so not bundled). */
export interface Series { name: string; color: string; points: [number, number][] }
export function LineChart({ title, series, xLabel = 't (s)', yLabel, height = 130, band, testId }: { title: string; series: Series[]; xLabel?: string; yLabel: string; height?: number; band?: { min: number; max: number; label: string }[]; testId?: string }) {
  const W = 420, H = height, L = 38, R = 8, T = 14, B = 22; const pts = series.flatMap((s) => s.points); if (!pts.length) return <div className="lbl">{title}: chưa có dữ liệu</div>;
  let x0 = Math.min(...pts.map((p) => p[0])), x1 = Math.max(...pts.map((p) => p[0])); let y0 = Math.min(...pts.map((p) => p[1])), y1 = Math.max(...pts.map((p) => p[1]));
  for (const b of band ?? []) { y0 = Math.min(y0, b.min); y1 = Math.max(y1, b.max); } if (x1 === x0) x1 = x0 + 1; if (y1 === y0) { y1 += 1; y0 -= 1; }
  const sx = (x: number) => L + ((x - x0) / (x1 - x0)) * (W - L - R), sy = (y: number) => T + (1 - (y - y0) / (y1 - y0)) * (H - T - B);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" data-testid={testId} role="img" aria-label={title}>
      <text x={L} y={10} fontSize="10" fill="currentColor">{title}</text>
      <rect x={L} y={T} width={W - L - R} height={H - T - B} fill="none" stroke="var(--line)" />
      {(band ?? []).map((b, i) => <g key={i}><line x1={L} x2={W - R} y1={sy(b.min)} y2={sy(b.min)} stroke="#c33" strokeDasharray="3 3" /><line x1={L} x2={W - R} y1={sy(b.max)} y2={sy(b.max)} stroke="#c33" strokeDasharray="3 3" /><text x={W - R - 2} y={sy(b.max) - 2} fontSize="8" textAnchor="end" fill="#c33">{b.label}</text></g>)}
      {series.map((s) => <polyline key={s.name} fill="none" stroke={s.color} strokeWidth="1.4" points={s.points.map((p) => `${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join(' ')} />)}
      <text x={4} y={T + 8} fontSize="9" fill="currentColor">{y1.toFixed(0)}</text><text x={4} y={H - B} fontSize="9" fill="currentColor">{y0.toFixed(0)}</text><text x={L} y={H - 6} fontSize="9" fill="currentColor">{x0.toFixed(1)}</text><text x={W - R} y={H - 6} fontSize="9" textAnchor="end" fill="currentColor">{x1.toFixed(1)} {xLabel}</text><text x={L + 4} y={H - 6} fontSize="0">{yLabel}</text>
      {series.map((s, i) => <text key={s.name} x={L + 60 + i * 70} y={10} fontSize="9" fill={s.color}>■ {s.name}</text>)}
    </svg>
  );
}
export interface GanttLane { id: string; name: string; intervals: { start: number; end: number; label: string; kind: string; blockId?: string }[] }
const KIND_COLOR: Record<string, string> = { action: '#3b82f6', running: '#22a06b', wait: '#d97706', task: '#8b5cf6', cond: '#d97706', time: '#a3a3a3' };
export function Gantt({ lanes, total, onPick, testId }: { lanes: GanttLane[]; total: number; onPick?: (iv: GanttLane['intervals'][number], lane: string) => void; testId?: string }) {
  const [hover, setHover] = useState<string | null>(null); const W = 700, LW = 120, RH = 18; const H = lanes.length * RH + 20; const sx = (t: number) => LW + (t / Math.max(total, 1e-6)) * (W - LW - 6);
  return (
    <div className="overflow-x-auto" data-testid={testId}>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[520px]" role="img" aria-label="Timeline hoạt động theo thiết bị">
        {lanes.map((l, i) => <g key={l.id}><text x={2} y={i * RH + 13} fontSize="10" fill="currentColor">{l.name.slice(0, 20)}</text><line x1={LW} x2={W - 6} y1={i * RH + RH - 1} y2={i * RH + RH - 1} stroke="var(--line)" />
          {l.intervals.map((iv, k) => <rect key={k} x={sx(iv.start)} y={i * RH + 2} width={Math.max(1, sx(iv.end) - sx(iv.start))} height={RH - 5} rx={2} fill={KIND_COLOR[iv.kind] ?? '#64748b'} opacity={hover === `${l.id}${k}` ? 1 : 0.8} style={{ cursor: onPick ? 'pointer' : 'default' }} data-testid="gantt-iv" onMouseEnter={() => setHover(`${l.id}${k}`)} onMouseLeave={() => setHover(null)} onClick={() => onPick?.(iv, l.id)}><title>{`${iv.label} · ${iv.start.toFixed(2)}–${iv.end.toFixed(2)} s (${(iv.end - iv.start).toFixed(2)} s)`}</title></rect>)}</g>)}
        <text x={LW} y={H - 4} fontSize="9" fill="currentColor">0 s</text><text x={W - 6} y={H - 4} fontSize="9" textAnchor="end" fill="currentColor">{total.toFixed(1)} s (mô phỏng)</text>
      </svg>
      <div className="lbl flex gap-3"><span style={{ color: KIND_COLOR.action }}>■ hành động thiết bị</span><span style={{ color: KIND_COLOR.running }}>■ băng tải chạy</span><span style={{ color: KIND_COLOR.wait }}>■ chờ</span><span style={{ color: KIND_COLOR.task }}>■ tác vụ</span></div>
    </div>
  );
}
