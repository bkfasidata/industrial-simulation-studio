import { useStore } from '../state/store';
import { setCollisionMode, sim, useSim } from '../state/sim';
import { useAnalysis } from '../state/analysis';
import { objRefs } from './viewApi';
import { Box3, Vector3 } from 'three';
import { actions } from '../state/store';
import type { CollisionMode } from '@iss/simulation-engine';

const MODES: [CollisionMode, string][] = [['disabled', 'Disabled — tắt'], ['warn', 'Warning Only — chỉ cảnh báo'], ['pause', 'Pause on Collision'], ['stop', 'Stop on Collision']];
export function CollisionPanel() {
  const log = useSim((s) => s.collisions); const counts = useSim((s) => s.collisionCounts); const mode = useStore((s) => s.settings.collisionMode); const ready = useSim((s) => s.engineReady); const colliding = useSim((s) => s.colliding); const sel = useAnalysis((s) => s.focusCollision);
  const show = (r: (typeof log)[number]) => {
    actions.select([r.a.owner, r.b.owner].filter((o) => useStore.getState().objects[o]));
    if (r.blockId) useStore.setState({ focusBlock: r.blockId });
    useAnalysis.setState({ focusCollision: { point: r.point, id: r.id } });
    const b = new Box3(); [r.a.owner, r.b.owner].forEach((o) => { const g = objRefs.get(o); if (g) b.expandByObject(g); }); void new Vector3();
  };
  return (
    <div className="scroll p-1 text-[11px]" data-testid="collision-panel">
      <div className="flex items-center gap-2 mb-1 flex-wrap"><b>Collision</b>
        <select className="inp !w-56" data-testid="collision-mode" value={mode} disabled={!ready} onChange={(e) => setCollisionMode(e.target.value as CollisionMode)}>{MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <button className="btn" data-testid="collision-clear" onClick={() => { sim.clearCollisionLog(); useAnalysis.setState({ focusCollision: null }); }}>Xóa log</button>
        <span data-testid="collision-count" className={counts.run + counts.idle ? 'text-red-400' : 'lbl'}>{counts.run} va chạm trong lần chạy · {counts.idle} ngoài lần chạy{colliding.length ? ` · đang va chạm: ${colliding.length} đối tượng` : ''}</span></div>
      <div className="lbl mb-1">Kiểm tra rời rạc mỗi {sim.workcell.collisionEvery} bước (16 ms) bằng collider đơn giản. Có thể bỏ lỡ vật mỏng giữa hai mẫu. Không phải hệ thống an toàn được chứng nhận.</div>
      <table className="w-full"><thead><tr className="lbl text-left"><th>t (s)</th><th>Đối tượng A</th><th>Đối tượng B</th><th>Xuyên</th><th>Chuyển động</th><th>Tác vụ</th><th>Khối</th></tr></thead><tbody>
        {[...log].reverse().map((r) => <tr key={r.id} data-testid="collision-row" className={`cursor-pointer hover:bg-panel2 ${sel?.id === r.id ? 'bg-red-900/30' : ''}`} onClick={() => show(r)}><td>{r.time.toFixed(2)}{r.inRun ? '' : ' (chờ)'}{r.fixed ? ' · vật tĩnh' : ''}</td><td>{r.a.name}</td><td>{r.b.name}</td><td>{r.depthMm.toFixed(1)} mm</td><td>{r.motion ?? '—'}</td><td>{r.task ?? '—'}</td><td>{r.blockId ?? '—'}</td></tr>)}</tbody></table>
      {!log.length && <div className="lbl">Chưa ghi nhận va chạm.</div>}
    </div>
  );
}
