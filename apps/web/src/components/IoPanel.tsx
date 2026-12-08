import { useState } from 'react';
import { Link2, Trash2 } from 'lucide-react';
import { actions, useStore } from '../state/store';
import { sim, useSim } from '../state/sim';

/** I/O Mapping: list, rename, wire, monitor, force. Wiring rules live in SignalBus.connect (direction, type, single source). */
export function IoPanel() {
  useSim((s) => s.tick); const conns = useStore((s) => s.connections); const objs = useStore((s) => s.objects);
  const bus = sim.workcell.bus; const [filter, setFilter] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [msg, setMsg] = useState(''); const [fv, setFv] = useState<Record<string, string>>({});
  const sigs = [...bus.signals.values()]; const devs = [...new Set(sigs.map((x) => x.owner))];
  const outs = sigs.filter((x) => x.direction === 'out'), ins = sigs.filter((x) => x.direction === 'in');
  const connect = () => {
    const r = bus.connect(from, to); if (!r.ok) { setMsg('✖ ' + r.error); return; }
    bus.disconnect(r.connection.id); actions.setConnections([...conns, { from, to }]); setMsg('✔ Đã kết nối');
  };
  const name = (id: string) => bus.get(id)?.name ?? id + ' (đã xóa)';
  return (
    <div className="scroll p-2 text-[11px]" data-testid="io-panel">
      <div className="flex gap-1 mb-1 items-center flex-wrap">
        <select className="inp !w-52" data-testid="io-from" value={from} onChange={(e) => setFrom(e.target.value)}><option value="">Đầu ra (nguồn)…</option>{outs.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>→
        <select className="inp !w-52" data-testid="io-to" value={to} onChange={(e) => setTo(e.target.value)}><option value="">Đầu vào (đích)…</option>{ins.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <button className="btn" data-testid="io-connect" disabled={!from || !to} onClick={connect}><Link2 size={12} />Kết nối</button>
        <span data-testid="io-msg" className={msg.startsWith('✖') ? 'text-red-400' : 'text-green-400'}>{msg}</span>
      </div>
      <div className="mb-1"><b>Kết nối ({conns.length})</b>
        {conns.map((c, i) => <div key={i} className="flex items-center gap-1" data-testid="io-conn"><span>{name(c.from)} → {name(c.to)}</span>{!bus.get(c.from) || !bus.get(c.to) ? <span className="text-red-400">⚠ tín hiệu không còn tồn tại</span> : null}<button className="btn" title="Xóa kết nối" onClick={() => actions.setConnections(conns.filter((_, k) => k !== i))}><Trash2 size={10} /></button></div>)}
        {!conns.length && <span className="lbl"> chưa có</span>}</div>
      <div className="flex gap-1 items-center mb-1"><b>Tín hiệu</b><select className="inp !w-48" value={filter} onChange={(e) => setFilter(e.target.value)}><option value="">Tất cả thiết bị</option>{devs.map((d) => <option key={d} value={d}>{objs[d]?.name ?? d}</option>)}</select></div>
      <table className="w-full"><thead><tr className="lbl text-left"><th>Tên</th><th>Hướng</th><th>Kiểu</th><th>Thực</th><th>Hiệu lực</th><th>Điều khiển</th></tr></thead><tbody>
        {sigs.filter((x) => !filter || x.owner === filter).map((g) => (
          <tr key={g.id} data-testid="io-row" data-signal={g.id}>
            <td><input className="inp" defaultValue={g.name} onBlur={(e) => { if (e.target.value && e.target.value !== g.name) actions.renameSignal(g.id, e.target.value); }} /></td>
            <td>{g.direction === 'in' ? 'IN' : 'OUT'}</td><td>{g.type}</td><td data-testid="io-real">{fmt(g.value)}</td>
            <td data-testid="io-eff" className={g.forced !== undefined ? 'text-amber-300' : ''}>{fmt(g.forced ?? g.value)}{g.forced !== undefined ? ' ⚑force' : ''}</td>
            <td className="whitespace-nowrap">
              {g.type === 'bool' ? <><button className="btn" data-testid="io-force-on" onClick={() => bus.force(g.id, true)}>Force ON</button><button className="btn" data-testid="io-force-off" onClick={() => bus.force(g.id, false)}>OFF</button></>
                : <><input className="inp !w-16" type="number" value={fv[g.id] ?? ''} onChange={(e) => setFv({ ...fv, [g.id]: e.target.value })} /><button className="btn" onClick={() => fv[g.id] !== undefined && bus.force(g.id, Number(fv[g.id]))}>Force</button></>}
              <button className="btn" data-testid="io-unforce" onClick={() => bus.unforce(g.id)}>Hủy force</button><button className="btn" onClick={() => bus.resetSignal(g.id)}>Reset</button></td></tr>))}
      </tbody></table>
      <div className="lbl mt-1">Quy tắc: mỗi đầu vào chỉ có một nguồn; đầu ra có thể nối nhiều đầu vào; kiểu dữ liệu phải trùng; giá trị force ghi đè giá trị thực (hiển thị riêng).</div>
    </div>
  );
}
const fmt = (v: unknown): string => (typeof v === 'boolean' ? (v ? 'ON' : 'OFF') : typeof v === 'number' ? String(Number(v.toFixed(3))) : String(v));
