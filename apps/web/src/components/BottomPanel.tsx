import { useEffect, useState } from 'react';
import { logger, type LogEntry } from '@iss/core';
import { robots, devices, useSim, clock } from '../state/sim';
import { useStore } from '../state/store';
import { useMeasure, measureResult } from './measure';

function useLogs(): LogEntry[] { const [, f] = useState(0); useEffect(() => logger.subscribe(() => f((n) => n + 1)), []); return logger.entries; }

export function ConsolePanel({ only }: { only?: 'warn' }) {
  const logs = useLogs().filter((l) => (only ? l.level !== 'info' : true));
  return <div className="scroll font-mono p-1" data-testid={only ? 'warnings' : 'console'}>{logs.slice(-200).map((l, i) => <div key={i} className={l.level === 'error' ? 'text-red-400' : l.level === 'warn' ? 'text-amber-400' : ''}>{new Date(l.t).toLocaleTimeString()} [{l.source}] {l.message}</div>)}{!logs.length && <div className="lbl">Chưa có nhật ký.</div>}</div>;
}
export function StatusPanel() {
  useSim((s) => s.tick); const objs = useStore((s) => s.objects);
  return <div className="scroll p-1" data-testid="status">
    {[...robots].map(([id, r]) => <div key={id}>🤖 {objs[id]?.name}: J=[{r.mc.joints.map((v) => v.toFixed(1)).join(', ')}] · {r.mc.busy ? 'đang chuyển động' : 'rảnh'}</div>)}
    {[...devices].map(([id, d]) => <div key={id}>⚙ {objs[id]?.name}: {Object.entries(d.state.joints).map(([k, v]) => `${k}=${v.toFixed(1)}`).join(', ')} · {d.busy() ? 'đang chạy' : 'rảnh'}</div>)}
    {!robots.size && !devices.size && <div className="lbl">Chưa có thiết bị động.</div>}</div>;
}
export function SimPanel() {
  const { paused, speed, simTime, runtime } = useSim();
  return <div className="p-2 flex flex-wrap items-center gap-2" data-testid="sim-panel">
    <button className="btn" onClick={() => useSim.setState({ paused: !paused })}>{paused ? '▶ Tiếp tục' : '⏸ Tạm dừng'}</button>
    <label className="flex items-center gap-1">Tốc độ mô phỏng <select className="inp !w-20" value={speed} onChange={(e) => { const v = Number(e.target.value); clock.speed = v; useSim.setState({ speed: v }); }}>{[0.25, 0.5, 1, 2, 4].map((v) => <option key={v} value={v}>{v}×</option>)}</select></label>
    <span>Thời gian mô phỏng: <b data-testid="sim-time">{simTime.toFixed(2)}</b> s (bước cố định {Math.round(1 / clock.stepSec)} Hz, độc lập FPS)</span>
    <span>Chương trình: {runtime}</span>
    <span className="lbl w-full">Lưu ý: thời gian chuyển động chưa được hiệu chỉnh với controller DOBOT thật.</span></div>;
}
export function MeasurePanel() {
  const { pts, mode, setMode, clear } = useMeasure(); const res = measureResult(pts, mode);
  return <div className="p-2" data-testid="measure-panel"><div className="flex gap-1 mb-1"><button className={`btn ${mode === 'distance' ? 'btn-on' : ''}`} onClick={() => setMode('distance')}>Khoảng cách</button><button className={`btn ${mode === 'angle' ? 'btn-on' : ''}`} onClick={() => setMode('angle')}>Góc</button><button className="btn" onClick={clear}>Xóa</button></div>
    <div className="lbl">Dùng công cụ Measure rồi click lên đối tượng.</div>
    {res.point && <div>Điểm cuối: {res.point.map((v) => v.toFixed(2)).join(', ')} mm</div>}
    {res.distance !== undefined && <div data-testid="measure-dist">Khoảng cách: {res.distance.toFixed(3)} mm (ΔX {res.d![0]!.toFixed(2)}, ΔY {res.d![1]!.toFixed(2)}, ΔZ {res.d![2]!.toFixed(2)})</div>}
    {res.angle !== undefined && <div>Góc: {res.angle.toFixed(2)}°</div>}</div>;
}
