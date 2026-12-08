import { useEffect, useState } from 'react';
import { logger, type LogEntry } from '@iss/core';
import { setSpeed, useSim, pauseProgram, resumeProgram } from '../state/sim';
import { useMeasure, measureResult } from './measure';

function useLogs(): LogEntry[] { const [, f] = useState(0); useEffect(() => logger.subscribe(() => f((n) => n + 1)), []); return logger.entries; }

export function ConsolePanel({ only }: { only?: 'warn' }) {
  const logs = useLogs().filter((l) => (only ? l.level !== 'info' : true));
  return <div className="scroll font-mono p-1" data-testid={only ? 'warnings' : 'console'}>{logs.slice(-300).map((l, i) => <div key={i} className={l.level === 'error' ? 'text-red-400' : l.level === 'warn' ? 'text-amber-400' : ''}>{new Date(l.t).toLocaleTimeString()} [{l.source}] {l.message}</div>)}{!logs.length && <div className="lbl">Chưa có nhật ký.</div>}</div>;
}
export function SimPanel() {
  const { paused, speed, simTime, runtime, progTime } = useSim();
  return <div className="p-2 flex flex-wrap items-center gap-2" data-testid="sim-panel">
    <button className="btn" onClick={() => (paused || runtime === 'paused' ? resumeProgram() : pauseProgram())}>{paused || runtime === 'paused' ? '▶ Tiếp tục' : '⏸ Tạm dừng'}</button>
    <label className="flex items-center gap-1">Tốc độ mô phỏng <select className="inp !w-20" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>{[0.25, 0.5, 1, 2, 5, 10].map((v) => <option key={v} value={v}>{v}×</option>)}</select></label>
    <span>Thời gian mô phỏng: <b data-testid="sim-time">{simTime.toFixed(2)}</b> s · chương trình {progTime.toFixed(2)} s (bước cố định 250 Hz, độc lập FPS)</span>
    <span>Runtime: {runtime}</span>
    <span className="lbl w-full">Lưu ý: thời gian chuyển động chưa được hiệu chỉnh với controller DOBOT thật. Tương tác vật thể là mô hình động học (không có tiếp xúc, trọng lực, ma sát, lực kẹp).</span></div>;
}
export function MeasurePanel() {
  const { pts, mode, setMode, clear } = useMeasure(); const res = measureResult(pts, mode);
  return <div className="p-2" data-testid="measure-panel"><div className="flex gap-1 mb-1"><button className={`btn ${mode === 'distance' ? 'btn-on' : ''}`} onClick={() => setMode('distance')}>Khoảng cách</button><button className={`btn ${mode === 'angle' ? 'btn-on' : ''}`} onClick={() => setMode('angle')}>Góc</button><button className="btn" onClick={clear}>Xóa</button></div>
    <div className="lbl">Dùng công cụ Measure rồi click lên đối tượng.</div>
    {res.point && <div>Điểm cuối: {res.point.map((v) => v.toFixed(2)).join(', ')} mm</div>}
    {res.distance !== undefined && <div data-testid="measure-dist">Khoảng cách: {res.distance.toFixed(3)} mm (ΔX {res.d![0]!.toFixed(2)}, ΔY {res.d![1]!.toFixed(2)}, ΔZ {res.d![2]!.toFixed(2)})</div>}
    {res.angle !== undefined && <div>Góc: {res.angle.toFixed(2)}°</div>}</div>;
}
