import { useState } from 'react';
import { MG400_URDF_LIMITS_DEG } from '@iss/kinematics-engine';
import { useStore, actions } from '../state/store';
import { robots, useSim, sim } from '../state/sim';
import { cancelDryRun, clearTrajectories, dryRun, previewMotion, useAnalysis } from '../state/analysis';
import { LineChart } from './charts';

export function TrajectoryPanel() {
  useSim((s) => s.tick); const robotIds = [...robots.keys()]; const objs = useStore((s) => s.objects); const points = useStore((s) => s.points); const layers = useStore((s) => s.layers); const a = useAnalysis();
  const [rid, setRid] = useState(''); const robotId = rid || robotIds[0] || ''; const mine = points.filter((p) => p.deviceId === robotId); const [pid, setPid] = useState(''); const [msg, setMsg] = useState('');
  const t = a.traj; const j = ['j1', 'j2', 'j3', 'j4'] as const; const colors = ['#ef4444', '#22c55e', '#3b82f6', '#eab308'];
  if (!robotId) return <div className="p-2 lbl">Thêm robot để xem quỹ đạo.</div>;
  const samples = t?.recording.samples ?? [];
  const hitT = new Set(t?.hits.map((h) => h.sampleIndex));
  return (
    <div className="scroll p-2 text-[11px] grid gap-2" data-testid="traj-panel">
      <div className="flex gap-1 flex-wrap items-end">
        <label>Robot<select className="inp !w-32" value={robotId} onChange={(e) => setRid(e.target.value)}>{robotIds.map((i) => <option key={i} value={i}>{objs[i]?.name ?? i}</option>)}</select></label>
        <label>Điểm đích<select className="inp !w-40" data-testid="traj-point" value={pid || mine[0]?.id || ''} onChange={(e) => setPid(e.target.value)}>{mine.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <button className="btn" data-testid="traj-movej" onClick={() => setMsg(previewMotion(robotId, 'MOVE_J', pid || mine[0]?.id || '') ?? '')}>Xem trước MoveJ</button>
        <button className="btn" data-testid="traj-movel" onClick={() => setMsg(previewMotion(robotId, 'MOVE_L', pid || mine[0]?.id || '') ?? '')}>Xem trước MoveL</button>
        <button className="btn btn-on" data-testid="traj-dry" disabled={a.dryBusy} onClick={() => void dryRun()}>{a.dryBusy ? 'Đang kiểm tra…' : 'Kiểm tra chương trình (dry-run)'}</button>
        <button className="btn" data-testid="traj-clear" onClick={clearTrajectories}>Xóa quỹ đạo</button>
        {a.dryBusy && <><span className="lbl" data-testid="dry-progress">{a.dryProgress}</span><button className="btn" data-testid="dry-cancel" onClick={cancelDryRun}>Hủy dry-run</button></>}</div>
      <div className="flex gap-3 flex-wrap"><label><input type="checkbox" checked={layers.trajectory} data-testid="traj-layer" onChange={(e) => actions.setLayers({ trajectory: e.target.checked })} /> Hiện lớp quỹ đạo 3D</label><label><input type="checkbox" checked={a.showExecuted} onChange={(e) => useAnalysis.setState({ showExecuted: e.target.checked })} /> Quỹ đạo đã chạy</label><span className="lbl">Xanh dương = MoveJ · cam = MoveL · tím = dry-run · lục = đã chạy · đỏ = có nguy cơ va chạm</span></div>
      {msg && <div className="text-amber-400" data-testid="traj-msg">⚠ {msg}</div>}
      {t && <div data-testid="traj-result"><b>{t.label}</b> — {t.recording.status === 'done' ? 'hợp lệ' : `LỖI: ${t.recording.error ?? t.recording.status}`} · thời gian dự kiến {t.recording.duration.toFixed(2)} s (mô hình, chưa hiệu chỉnh) · {t.hits.length ? <b className="text-red-400" data-testid="traj-hits">{t.hits.length} mẫu có va chạm (đầu tiên tại t={t.hits[0]!.t.toFixed(2)} s)</b> : <span data-testid="traj-hits" className="text-green-400">không phát hiện va chạm ở các mẫu</span>}
        <div className="lbl">Lấy mẫu rời rạc (20 ms): vật mỏng có thể lọt giữa hai mẫu.</div>
        <LineChart testId="chart-joint" title="Góc khớp – thời gian" yLabel="°" series={j.map((k, i) => ({ name: k.toUpperCase(), color: colors[i]!, points: samples.map((s) => [s.t, s.joints[i]!] as [number, number]) }))} band={[{ min: MG400_URDF_LIMITS_DEG.j2.min, max: MG400_URDF_LIMITS_DEG.j2.max, label: 'giới hạn J2' }]} />
        <LineChart testId="chart-tcpspeed" title="Tốc độ TCP – thời gian" yLabel="mm/s" series={[{ name: 'TCP', color: '#3b82f6', points: samples.map((s) => [s.t, s.tcpSpeed] as [number, number]) }]} />
        <LineChart testId="chart-jspeed" title="Tốc độ khớp – thời gian" yLabel="°/s" series={j.map((k, i) => ({ name: k.toUpperCase(), color: colors[i]!, points: samples.map((s) => [s.t, s.jointSpeed[i]!] as [number, number]) }))} />
        <LineChart testId="chart-acc" title="Gia tốc TCP – thời gian" yLabel="mm/s²" series={[{ name: 'a', color: '#a855f7', points: samples.map((s) => [s.t, s.tcpAcc] as [number, number]) }]} />
        <div className="lbl">{hitT.size ? 'Các mẫu va chạm được tô đỏ trên đường đi 3D.' : ''}</div></div>}
      {a.dry && <div data-testid="dry-result" className="border border-line rounded p-1"><b>Dry-run trên bản sao (kịch bản hiện tại)</b>: {a.dry.result.compileErrors.length ? <span className="text-red-400">không chạy được — {a.dry.result.compileErrors[0]}</span> : <>{a.dry.result.state} · {a.dry.result.simSeconds.toFixed(1)} s mô phỏng · <b className={a.dry.collisions?.length ? 'text-red-400' : 'text-green-400'} data-testid="dry-collisions">{a.dry.collisions?.length ?? 0} va chạm</b>{a.dry.collisions?.[0] && <> (đầu tiên: {a.dry.collisions[0].a.name} ↔ {a.dry.collisions[0].b.name} tại khối {a.dry.collisions[0].blockId ?? '?'})</>}</>}
        <div className="lbl">Chỉ đại diện cho MỘT kịch bản (trạng thái đầu vào hiện tại). Chương trình có điều kiện/cảm biến/vòng lặp có thể đi đường khác khi trạng thái khác.</div></div>}
      <div className="lbl">Đã ghi {[...sim.pathLog.values()].reduce((s, a2) => s + a2.length, 0)} mẫu TCP của lần chạy hiện tại (≈ 50 Hz).</div>
    </div>
  );
}
