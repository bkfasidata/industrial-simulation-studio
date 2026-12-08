import { useMemo, useState } from 'react';
import { Download, FileText } from 'lucide-react';
import { MG400_LIMIT_PROFILES } from '@iss/kinematics-engine';
import { buildReport, compareMetrics, ASSUMPTIONS, type Metrics } from '@iss/simulation-engine';
import { useStore } from '../state/store';
import { robots, sim, useSim, mainWorkspace, compileAll } from '../state/sim';
import { cancelScenario, runComparison, useAnalysis } from '../state/analysis';
import { Gantt, type GanttLane } from './charts';

const card = (label: string, value: string, sub?: string, tid?: string) => <div className="border border-line rounded p-2" data-testid={tid}><div className="lbl">{label}</div><div className="text-base font-semibold">{value}</div>{sub && <div className="lbl">{sub}</div>}</div>;
const f = (v: number | null | undefined, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(d));
const download = (name: string, text: string, type: string) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); };

export function AnalysisPanel() {
  const m = useSim((s) => s.metrics); const wall = useSim((s) => s.tickMs); void wall; useSim((s) => s.tick); const scen = useAnalysis((s) => s.scenarios); const reach = useAnalysis((s) => s.pointChecks); const progress = useAnalysis((s) => s.scenarioProgress);
  const meta = useStore((s) => s.meta); const settings = useStore((s) => s.settings); const points = useStore((s) => s.points); const programs = useStore((s) => s.programs);
  const [robotScale, setRobotScale] = useState({ A: 1, B: 0.5 }); const [convScale, setConvScale] = useState({ A: 1, B: 1 }); const [cycles, setCycles] = useState(5);
  const lanes: GanttLane[] = useMemo(() => {
    if (!m) return []; const L: GanttLane[] = m.lanes.map((l) => ({ id: l.device, name: l.name, intervals: l.intervals.map((i) => ({ start: i.start, end: i.end, label: i.label, kind: i.kind, blockId: i.blockId })) }));
    for (const t of m.tasks) L.push({ id: `task:${t.label}`, name: `Tác vụ ${t.label}`, intervals: [{ start: t.start, end: t.end, label: t.label, kind: 'task' }] });
    const tr = sim.trace.filter((e) => e.type === 'wait-start' || e.type === 'wait-end'); const open = new Map<string, number>(); const wl: GanttLane['intervals'] = [];
    for (const e of tr) { if (e.type === 'wait-start') open.set(e.task ?? '', e.t); else if (open.has(e.task ?? '')) { wl.push({ start: open.get(e.task ?? '')!, end: e.t, label: e.detail ?? 'chờ', kind: 'wait', blockId: e.blockId }); open.delete(e.task ?? ''); } }
    if (wl.length) L.push({ id: 'waits', name: 'Chờ (chương trình)', intervals: wl.slice(-400) }); return L;
  }, [m, scen]);
  const pick = (iv: { blockId?: string; label: string }) => { if (iv.blockId) { useStore.setState({ focusBlock: iv.blockId, workspace: 'program' }); } };
  const mk = (metrics?: Metrics | null) => buildReport({ projectName: meta.name, projectVersion: `schema ${meta.updatedAt.slice(0, 10)}`, generatedAt: new Date().toISOString(), appVersion: '0.3.0', mode: sim.workcell.mode, collisionMode: settings.collisionMode, devices: [...sim.workcell.devices.values()].map((d) => ({ id: d.id, name: d.name, type: d.def.type, adapter: d.def.behavior.adapter })),
    robot: robots.size ? { name: [...robots.values()][0]!.name, limitProfile: MG400_LIMIT_PROFILES.find((p) => p.id === settings.robotLimitProfile)?.label ?? settings.robotLimitProfile, limitsVerified: false, controllerValidation: useAnalysis.getState().validation?.status ?? 'Controller Validation Pending', tool: [...robots.values()][0]!.tool, tcpNote: 'TCP mặc định là gốc trục J4; mặt bích vật lý thấp hơn ≈ 80 mm (bản vẽ User Guide V1.6), cần xác minh.' } : undefined,
    teachingPoints: points.length, reach: reach.length ? reach : undefined, collisions: sim.collisionLog, validation: (() => { const c = compileAll(); return { errors: c.diagnostics.filter((d) => d.severity === 'error').length, warnings: c.diagnostics.filter((d) => d.severity === 'warning').length, messages: c.diagnostics.slice(0, 12).map((d) => d.message) }; })(), metrics: metrics ?? undefined, notes: [`Số chương trình: ${programs.length}`] });
  const cmp = scen.A && scen.B ? compareMetrics(scen.A.metrics, scen.B.metrics) : null;
  return (
    <div className="scroll p-2 text-[11px] grid gap-3" data-testid="analysis">
      <div className="lbl">Mọi số liệu là <b>thời gian mô phỏng</b> (Simulation Clock) — không phải thời gian đo trên hệ thống thật. Thời gian chu kỳ là <b>dự đoán theo mô hình</b>.</div>
      {!m ? <div>Chạy chương trình để thu thập dữ liệu (Trace Collector dùng chung với Runtime).</div> : <>
        <div className="grid grid-cols-4 gap-2">
          {card('Chu kỳ TB', m.cycles.avg === null ? '—' : `${f(m.cycles.avg)} s`, `${m.cycles.count} chu kỳ · min ${f(m.cycles.min)} · max ${f(m.cycles.max)}`, 'card-cycle')}
          {card('Tổng thời gian mô phỏng', `${f(m.totalSimTime)} s`, m.ended ? 'đã kết thúc' : 'đang chạy')}
          {card('Sản phẩm', `${m.production.placed}/${m.production.generated}`, `gắp ${m.production.picked} · lỗi ${m.production.rejected}`, 'card-products')}
          {card('Throughput (mô phỏng)', m.production.throughputPerMin === null ? '—' : `${f(m.production.throughputPerMin, 1)} sp/phút`)}
          {card('Robot hoạt động', m.robot ? `${f(m.robot.utilization * 100, 1)}%` : '—', m.robot ? `bận ${f(m.robot.busy)} s · rảnh ${f(m.robot.idle)} s` : undefined, 'card-robot')}
          {card('Thời gian chờ (hợp)', `${f(m.waits.total)} s`, 'không tính trùng khi nhiều tác vụ chờ cùng lúc')}
          {card('Chờ tín hiệu', `${f(m.waits.byKind.cond ?? 0)} s`, `chờ hành động ${f(m.waits.byKind.action ?? 0)} s`)}
          {card('Va chạm', String(m.collisions), `trong lần chạy · chế độ ${settings.collisionMode}`, 'card-collisions')}
        </div>
        <div><b>Timeline hoạt động</b> (bấm một đoạn để tới khối tương ứng)<Gantt lanes={lanes} total={m.totalSimTime} onPick={pick} testId="gantt" /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><b>Mức sử dụng thiết bị</b><table className="w-full"><tbody>{m.lanes.map((l) => <tr key={l.device} data-testid="util-row"><td>{l.name}</td><td className="w-32"><div className="h-2 bg-panel2 rounded"><div className="h-2 rounded bg-accent" style={{ width: `${Math.min(100, l.utilization * 100)}%` }} /></div></td><td>{f(l.utilization * 100, 1)}%</td></tr>)}</tbody></table></div>
          <div><b>Lịch sử chu kỳ</b><div className="flex items-end gap-0.5 h-16" data-testid="cycle-bars">{m.cycles.times.map((t, i) => <div key={i} title={`#${i + 1}: ${t.toFixed(2)} s`} className="bg-accent flex-1" style={{ height: `${(t / Math.max(...m.cycles.times)) * 100}%` }} />)}</div></div>
        </div>
        <div><b>Hành động mất nhiều thời gian nhất</b><table className="w-full"><tbody>{m.longestActions.slice(0, 6).map((a, i) => <tr key={i} className="cursor-pointer hover:bg-panel2" onClick={() => pick(a)}><td>{sim.workcell.host.devices.label(a.device ?? '')}.{a.label}</td><td>{f(a.end - a.start)} s</td><td className="lbl">{a.blockId}</td></tr>)}</tbody></table></div>
        <div data-testid="bottlenecks"><b>Ứng viên điểm nghẽn</b> <span className="lbl">(dựa trên thời gian chương trình phải chờ thiết bị, KHÔNG phải thiết bị bận nhất)</span>
          {m.bottlenecks.length ? m.bottlenecks.slice(0, 4).map((b, i) => <div key={i} className="border border-line rounded p-1 mt-1"><b>{b.target}</b> — chặn {f(b.blockedSeconds)} s ({f(b.fraction * 100, 1)}%)<ul className="list-disc ml-4">{b.why.map((w, k) => <li key={k}>{w}</li>)}</ul></div>) : <div className="lbl">Không có ứng viên rõ ràng.</div>}</div>
        {m.notes.length > 0 && <div className="lbl">{m.notes.join(' ')}</div>}
      </>}
      <div className="border-t border-line pt-2" data-testid="scenario-compare"><b>So sánh kịch bản</b> <span className="lbl">(chạy trên bản sao của dự án, Kinematic Mode, dừng sau N chu kỳ)</span>
        <div className="grid grid-cols-2 gap-2 mt-1">{(['A', 'B'] as const).map((k) => <div key={k} className="border border-line rounded p-1"><b>Kịch bản {k}</b>
          <label className="block">Tốc độ robot ×<input className="inp" type="number" step={0.25} min={0.1} max={2} value={robotScale[k]} data-testid={`sc-${k}-robot`} onChange={(e) => setRobotScale({ ...robotScale, [k]: Number(e.target.value) })} /></label>
          <label className="block">Tốc độ băng tải ×<input className="inp" type="number" step={0.25} min={0.1} max={4} value={convScale[k]} data-testid={`sc-${k}-conv`} onChange={(e) => setConvScale({ ...convScale, [k]: Number(e.target.value) })} /></label>
          <button className="btn mt-1" data-testid={`sc-run-${k}`} disabled={scen.busy || !mainWorkspace()} onClick={() => void runComparison(k, { robot: robotScale[k], conveyor: convScale[k] }, `Kịch bản ${k}`, cycles)}>Chạy {k}</button>
          {scen[k] && <div className="lbl" data-testid={`sc-res-${k}`}>{scen[k]!.state} · chu kỳ TB {f(scen[k]!.metrics.cycles.avg)} s · {scen[k]!.metrics.production.placed} sp · {scen[k]!.wallMs.toFixed(0)} ms thực</div>}</div>)}</div>
        <label className="lbl">Dừng sau <input className="inp !w-16 inline" type="number" min={1} value={cycles} onChange={(e) => setCycles(Number(e.target.value))} /> chu kỳ</label> {scen.busy && <><span data-testid="sc-progress">Đang chạy… {progress}</span> <button className="btn" data-testid="sc-cancel" onClick={cancelScenario}>Hủy</button></>}
        {cmp && <table className="w-full mt-1" data-testid="compare-table"><thead><tr className="lbl text-left"><th>Chỉ số</th><th>A</th><th>B</th><th>Δ</th></tr></thead><tbody>{cmp.rows.map((r) => <tr key={r.label}><td>{r.label}</td><td>{f(r.a)}</td><td>{f(r.b)}</td><td className={r.delta !== null && r.delta !== 0 ? (r.delta > 0 ? 'text-amber-400' : 'text-green-400') : ''}>{r.delta === null ? '—' : `${r.delta > 0 ? '+' : ''}${f(r.delta)}${r.deltaPct !== null ? ` (${r.deltaPct > 0 ? '+' : ''}${f(r.deltaPct, 1)}%)` : ''}`} {r.unit}</td></tr>)}</tbody></table>}</div>
      <div className="border-t border-line pt-2"><b>Báo cáo mô phỏng</b> <span className="lbl">(HTML / JSON / CSV; in PDF qua hộp thoại in của trình duyệt)</span>
        <div className="flex gap-1 mt-1 flex-wrap"><button className="btn" data-testid="report-html" onClick={() => download(`${meta.name}-bao-cao.html`, mk(m).html, 'text/html')}><FileText size={12} />HTML</button><button className="btn" data-testid="report-json" onClick={() => download(`${meta.name}-bao-cao.json`, mk(m).json, 'application/json')}><Download size={12} />JSON</button><button className="btn" data-testid="report-csv" onClick={() => download(`${meta.name}-bao-cao.csv`, mk(m).csv, 'text/csv')}><Download size={12} />CSV</button>
          <button className="btn" data-testid="report-print" onClick={() => { const w = window.open('', '_blank'); if (w) { w.document.write(mk(m).html); w.document.close(); w.focus(); w.print(); } }}>In / PDF</button></div>
        <ul className="lbl list-disc ml-4 mt-1">{ASSUMPTIONS.slice(0, 3).map((a) => <li key={a}>{a}</li>)}</ul></div>
    </div>
  );
}
