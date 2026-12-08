import { useStore } from '../state/store';
import { allDevices, robots, sim, useSim } from '../state/sim';

/** "Kiểm tra trạng thái": what the runtime and every device are doing right now, and WHY a program is waiting. */
export function InspectorPanel() {
  const s = useSim(); const objs = useStore((x) => x.objects); const snap = s.snapshot; const wc = sim.workcell;
  const label = (id?: string) => (id ? id : '—');
  return (
    <div className="scroll p-2 text-[11px] grid gap-2" data-testid="inspector">
      <div><b>Runtime:</b> <span data-testid="insp-state">{s.runtime}</span> · mô phỏng <span data-testid="insp-simtime">{s.simTime.toFixed(2)}</span> s · chương trình {s.progTime.toFixed(2)} s · chu kỳ vòng ngoài: <span data-testid="insp-cycle">{s.cycleTime === null ? '—' : s.cycleTime.toFixed(2) + ' s'}</span> · hoàn tất: {s.cycles}</div>
      {snap?.error && <div className="text-red-400" data-testid="insp-error">✖ {snap.error.message} (khối {label(snap.error.blockId)}, tác vụ {snap.error.task}, t={snap.error.time.toFixed(2)} s)</div>}
      <div><b>Tác vụ</b>
        <table className="w-full"><tbody>
          {(snap?.tasks ?? []).map((t) => <tr key={t.name} data-testid="insp-task"><td>{t.name}</td><td>{t.status}</td><td>khối {label(t.blockId)}</td><td className="text-amber-300">{t.waiting ?? ''}</td><td>{t.callStack.map((c) => c.proc).join(' → ')}</td></tr>)}
          {!snap?.tasks.length && <tr><td className="lbl">Chưa chạy.</td></tr>}
        </tbody></table></div>
      <div><b>Biến</b> {snap && Object.keys(snap.globals).length ? Object.entries(snap.globals).map(([k, v]) => <span key={k} className="mr-2" data-testid={`var-${k}`}>{k}={v}</span>) : <span className="lbl">—</span>}</div>
      <div><b>Robot</b>{[...robots].map(([id, r]) => <div key={id} data-testid="insp-robot">{objs[id]?.name}: J=[{r.mc.joints.map((v) => v.toFixed(1)).join(', ')}] · TCP=({r.mc.tcp.map((v) => v.toFixed(1)).join(', ')}) · {r.mc.busy ? 'đang chuyển động' : 'rảnh'} · tốc độ {r.speed}%</div>)}</div>
      <div><b>Thiết bị</b>{[...allDevices].filter(([, d]) => d.def.type !== 'robot').map(([id, d]) => <div key={id} data-testid="insp-device">{d.name}: {d.def.states.map((st) => `${st.name}=${fmt(d.getState(st.id))}`).join(' · ') || '—'}</div>)}</div>
      <div><b>I/O</b> <span className="flex flex-wrap gap-1">{[...wc.bus.signals.values()].filter((g) => g.type === 'bool').map((g) => <span key={g.id} className={`px-1 rounded border border-line ${g.forced !== undefined ? 'border-amber-400' : ''} ${(g.forced ?? g.value) ? 'bg-green-700 text-white' : ''}`} title={g.id}>{g.name}{g.forced !== undefined ? ' (force)' : ''}</span>)}</span></div>
      <div><b>Hành động gần đây</b> {(snap?.actions ?? []).slice(-6).map((a) => <div key={a.handle}>{a.task}: {a.action} → {a.status}{a.error ? ` (${a.error})` : ''}</div>)}</div>
    </div>
  );
}
const fmt = (v: unknown): string => (typeof v === 'number' ? v.toFixed(1) : typeof v === 'boolean' ? (v ? 'ON' : 'OFF') : String(v ?? '—'));
