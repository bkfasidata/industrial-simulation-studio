import { useState } from 'react';
import { MG400_LIMIT_PROFILES } from '@iss/kinematics-engine';
import { useStore, actions } from '../state/store';
import { robots, useSim } from '../state/sim';
import { cancelReach, checkPoints, importValidationData, runReach, useAnalysis, type ReachParams } from '../state/analysis';
import type { ReachStatus } from '@iss/simulation-engine';

export const REACH_COLORS: Record<ReachStatus, string> = { ok: '#22c55e', 'near-limit': '#eab308', 'near-singular': '#f59e0b', 'limit-violation': '#a855f7', unreachable: '#6b7280', collision: '#ef4444', check: '#38bdf8' };
const LABEL: Record<ReachStatus, string> = { ok: 'Hợp lệ', 'near-limit': 'Gần giới hạn khớp', 'near-singular': 'Gần điểm kỳ dị', 'limit-violation': 'Vi phạm giới hạn khớp (về hình học vẫn tới được)', unreachable: 'Không thể tiếp cận', collision: 'Nguy cơ va chạm', check: 'Cần kiểm tra thêm (một số hướng Tool)' };
export function ReachPanel() {
  useSim((s) => s.tick); const robotIds = [...robots.keys()]; const objs = useStore((s) => s.objects); const points = useStore((s) => s.points); const profile = useStore((s) => s.settings.robotLimitProfile);
  const a = useAnalysis(); const [rid, setRid] = useState(''); const robotId = rid || robotIds[0] || '';
  const [p, setP] = useState({ step: 40, xMax: 460, zMin: 0, zMax: 480, orientations: '0', withCollision: false, nearLimitDeg: 3 }); const [slice, setSlice] = useState<'off' | 'XY' | 'XZ' | 'YZ'>('off'); const [off, setOff] = useState(0);
  const params = (): ReachParams => ({ robotId, step: p.step, xMax: p.xMax, zMin: p.zMin, zMax: p.zMax, orientations: p.orientations.split(',').map(Number).filter((x) => Number.isFinite(x)), withCollision: p.withCollision, nearLimitDeg: p.nearLimitDeg });
  const r = a.reach; const prof = MG400_LIMIT_PROFILES.find((x) => x.id === profile) ?? MG400_LIMIT_PROFILES[0]!;
  const apply = (plane: typeof slice, o = off) => { setSlice(plane); useAnalysis.setState({ sliceView: plane === 'off' ? null : { plane, offset: o } }); };
  if (!robotId) return <div className="p-2 lbl" data-testid="reach-empty">Thêm robot vào scene để phân tích vùng làm việc.</div>;
  return (
    <div className="scroll p-2 text-[11px] grid gap-2" data-testid="reach-panel">
      <div className="lbl">Các lớp được tách riêng: <b>động học thuần</b> (bỏ qua giới hạn khớp) → <b>trong giới hạn khớp</b> → <b>theo hướng Tool</b> → <b>có xét va chạm</b> (kiểm tra tư thế, không phải quỹ đạo). Giới hạn khớp: <b>{prof.label}</b> — {prof.verified ? 'đã xác minh' : 'CHƯA đối chiếu với controller; không được nới để tăng vùng làm việc'}.</div>
      <div className="grid grid-cols-3 gap-1 items-end">
        <label>Robot<select className="inp" value={robotId} onChange={(e) => setRid(e.target.value)}>{robotIds.map((i) => <option key={i} value={i}>{objs[i]?.name ?? i}</option>)}</select></label>
        <label>Bước lưới (mm)<input className="inp" type="number" min={10} value={p.step} data-testid="reach-step" onChange={(e) => setP({ ...p, step: Math.max(10, Number(e.target.value)) })} /></label>
        <label>Bán kính tối đa (mm)<input className="inp" type="number" value={p.xMax} onChange={(e) => setP({ ...p, xMax: Number(e.target.value) })} /></label>
        <label>Z từ (mm)<input className="inp" type="number" value={p.zMin} onChange={(e) => setP({ ...p, zMin: Number(e.target.value) })} /></label>
        <label>Z đến (mm)<input className="inp" type="number" value={p.zMax} onChange={(e) => setP({ ...p, zMax: Number(e.target.value) })} /></label>
        <label>Hướng R (°, cách nhau dấu phẩy)<input className="inp" value={p.orientations} data-testid="reach-orient" onChange={(e) => setP({ ...p, orientations: e.target.value })} /></label>
        <label>Gần giới hạn khi biên &lt; (°)<input className="inp" type="number" value={p.nearLimitDeg} onChange={(e) => setP({ ...p, nearLimitDeg: Number(e.target.value) })} /></label>
        <label className="flex items-center gap-1 col-span-2"><input type="checkbox" checked={p.withCollision} onChange={(e) => setP({ ...p, withCollision: e.target.checked })} />Xét va chạm với môi trường (cần bật Collision)</label></div>
      <div className="flex gap-1 items-center flex-wrap"><button className="btn btn-on" data-testid="reach-run" disabled={a.reachBusy !== null} onClick={() => void runReach(params())}>Phân tích vùng làm việc</button>
        {a.reachBusy !== null && <><span data-testid="reach-progress">{Math.round(a.reachBusy * 100)}%</span><button className="btn" onClick={cancelReach}>Hủy</button></>}
        <button className="btn" data-testid="reach-check-points" onClick={() => checkPoints(robotId, params())}>Kiểm tra Teaching Points ({points.filter((x) => x.deviceId === robotId).length})</button>
        <label className="flex items-center gap-1"><input type="checkbox" data-testid="reach-show" checked={useStore.getState().layers.workspace} onChange={(e) => actions.setLayers({ workspace: e.target.checked })} />Hiện lớp 3D</label></div>
      {r && <div data-testid="reach-result"><div className="grid grid-cols-2 gap-x-3">{(Object.keys(LABEL) as ReachStatus[]).filter((k) => k !== 'unreachable' || true).map((k) => <label key={k} className="flex items-center gap-1" data-testid={`reach-count-${k}`}><input type="checkbox" checked={a.reachFilter[k]} onChange={(e) => useAnalysis.setState({ reachFilter: { ...a.reachFilter, [k]: e.target.checked } })} /><span style={{ color: REACH_COLORS[k] }}>■</span> {LABEL[k]}: <b>{r.result.counts[k]}</b></label>)}</div>
        <div className="mt-1">Với tới được về hình học (bỏ qua giới hạn khớp): <b data-testid="reach-kin">{r.result.layers.kinematicOnly}</b> điểm · trong giới hạn khớp: <b data-testid="reach-lim">{r.result.layers.withinLimits}</b> điểm · {r.result.computeMs.toFixed(0)} ms · cache theo cấu hình robot/TCP/giới hạn (đổi vị trí đặt robot không cần tính lại khi không xét va chạm).</div>
        <div className="flex gap-1 items-center mt-1">Lát cắt: {(['off', 'XY', 'XZ', 'YZ'] as const).map((k) => <button key={k} className={`btn ${slice === k ? 'btn-on' : ''}`} onClick={() => apply(k)}>{k === 'off' ? 'Khối 3D' : k}</button>)}
          {slice !== 'off' && <label>Vị trí (mm)<input className="inp !w-20" type="number" step={p.step} value={off} data-testid="reach-slice-offset" onChange={(e) => { setOff(Number(e.target.value)); apply(slice, Number(e.target.value)); }} /></label>}</div></div>}
      {a.pointChecks.length > 0 && <table className="w-full" data-testid="reach-points"><thead><tr className="lbl text-left"><th>Điểm</th><th>Kết quả</th><th>Biên khớp (°)</th><th>Ghi chú</th></tr></thead><tbody>{a.pointChecks.map((c) => <tr key={c.id} data-testid="reach-point-row"><td>{c.name}</td><td style={{ color: REACH_COLORS[c.result.status] }}>{LABEL[c.result.status]}</td><td>{c.result.minLimitMarginDeg === undefined ? '—' : c.result.minLimitMarginDeg.toFixed(1)}</td><td>{c.result.collidesWith ? `chạm ${c.result.collidesWith.join(', ')}` : c.result.perOrientation ? c.result.perOrientation.map((o) => `R${o.r}:${o.status}`).join(' ') : ''}</td></tr>)}</tbody></table>}
      <div className="border-t border-line pt-2" data-testid="validation"><b>Đối chiếu động học với dữ liệu đo từ controller thật</b>
        <div className="lbl">Nhập CSV/JSON (cột j1,j2,j3,j4,x,y,z,r) đọc từ GetAngle()/GetPose() với User 0, Tool 0. Ứng dụng KHÔNG gửi lệnh nào tới robot và không xác minh được nguồn dữ liệu.</div>
        <input type="file" accept=".csv,.json,.txt" data-testid="validation-file" onChange={async (e) => { const f = e.target.files?.[0]; if (f) importValidationData(await f.text()); }} />
        <div data-testid="validation-status" className={a.validation?.status === 'Controller Validated' ? 'text-green-400' : a.validation?.status === 'Controller Validation Failed' ? 'text-red-400' : 'text-amber-400'}>Trạng thái: <b>{a.validation?.status ?? 'Controller Validation Pending'}</b>{a.validation && ` — ${a.validation.n} mẫu, sai lệch vị trí tối đa ${a.validation.maxPosErrMm.toFixed(3)} mm, R tối đa ${a.validation.maxRErrDeg.toFixed(3)}°${a.validation.meanOffsetMm ? `, lệch trung bình (controller − mô hình) ${a.validation.meanOffsetMm.map((v) => v.toFixed(2)).join(', ')} mm` : ''}. ${a.validation.note}`}</div></div>
    </div>
  );
}
