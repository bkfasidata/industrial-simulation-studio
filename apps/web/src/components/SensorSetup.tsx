import { useState } from 'react';
import { ObjectDetectorDevice } from '@iss/simulation-engine';
import { actions, useStore } from '../state/store';
import { sim, useSim } from '../state/sim';

/** Setup of an object-detector sensor (profile sensor-one-di-v1): name, controller and DI port it feeds, range, polarity, zone display, Test Sensor. */
export function SensorSetupDialog({ id, onClose }: { id: string; onClose: () => void }) {
  useSim((s) => s.tick); const o = useStore((s) => s.objects[id]); const controllers = useStore((s) => s.controllers); const conns = useStore((s) => s.connections); const rec = useStore((s) => s.packages.find((p) => p.key === o?.device?.definitionId));
  const out = `${id}.out`; const cur = conns.find((c) => c.from === out);
  const parse = (to?: string) => { const c = controllers.find((x) => to?.startsWith(`${x.id}.`)); return { ctl: c?.id ?? '', port: c && to ? to.slice(c.id.length + 1) : '' }; };
  const init = parse(cur?.to);
  const behavior = (rec?.device as unknown as { behavior?: { zoneSizeMm: number[] } } | undefined)?.behavior; const maxRange = behavior?.zoneSizeMm?.[0] ?? 200;
  const p = o?.device?.params ?? {};
  const [name, setName] = useState(o?.name ?? ''); const [ctl, setCtl] = useState(init.ctl || controllers[0]?.id || ''); const [port, setPort] = useState(init.port);
  const [range, setRange] = useState(Number(p.rangeMm ?? maxRange)); const [activeOn, setActiveOn] = useState(p.activeOn !== false); const [zone, setZone] = useState(p.showZone !== false); const [err, setErr] = useState('');
  const ports = ctl ? sim.workcell.controllerPorts(ctl).filter((x) => x.direction === 'input') : [];
  const dev = sim.workcell.devices.get(id); const det = dev instanceof ObjectDetectorDevice ? dev : null; const di = cur ? sim.workcell.bus.get(cur.to) : undefined;
  if (!o) return null;
  const apply = () => {
    if (!(range >= 0 && range <= maxRange)) return setErr(`Tầm phát hiện phải trong khoảng 0 … ${maxRange} mm (giới hạn của gói)`);
    if (port) {
      const to = `${ctl}.${port}`; const sig = sim.workcell.bus.get(to); if (!sig || sig.direction !== 'in') return setErr('Cổng đích không phải đầu vào DI hợp lệ');
      if (conns.some((c) => c.to === to && c.from !== out)) return setErr(`Cổng ${port} của ${ctl} đã nối với tín hiệu khác`);
    }
    const rest = conns.filter((c) => c.from !== out); actions.setConnections(port ? [...rest, { from: out, to: `${ctl}.${port}` }] : rest);
    actions.patch(id, { name, device: { ...o.device!, params: { ...(o.device!.params ?? {}), rangeMm: range, activeOn, showZone: zone } } }, 'Cấu hình cảm biến'); setErr(''); onClose();
  };
  return (
    <div className="fixed inset-0 bg-black/50 grid place-items-center z-50" data-testid="sensor-setup"><div className="bg-panel border border-line rounded p-3 w-[430px]">
      <h3 className="font-semibold mb-2">Cấu hình cảm biến — {String(rec?.manifest.model ?? o.name)}</h3>
      <label className="block mb-1">Tên <input className="inp" data-testid="ss-name" value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className="block mb-1">Controller <select className="inp" data-testid="ss-controller" value={ctl} onChange={(e) => { setCtl(e.target.value); setPort(''); }}><option value="">(không nối)</option>{controllers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label className="block mb-1">Cổng DI <select className="inp" data-testid="ss-port" value={port} onChange={(e) => setPort(e.target.value)}><option value="">(không nối)</option>{ports.map((x) => <option key={x.id} value={x.id}>{x.id} — {x.label}</option>)}</select></label>
      <label className="block mb-1">Tầm phát hiện (mm, tối đa {maxRange}) <input className="inp" type="number" data-testid="ss-range" min={0} max={maxRange} value={range} onChange={(e) => setRange(Number(e.target.value))} /></label>
      <div className="mb-1">Chế độ ngõ ra: <label className="ml-2"><input type="radio" data-testid="ss-lighton" checked={activeOn} onChange={() => setActiveOn(true)} /> Light-ON (có vật → DI = ON)</label> <label className="ml-2"><input type="radio" data-testid="ss-darkon" checked={!activeOn} onChange={() => setActiveOn(false)} /> Dark-ON (có vật → DI = OFF)</label></div>
      <label className="block mb-1"><input type="checkbox" data-testid="ss-zone" checked={zone} onChange={(e) => setZone(e.target.checked)} /> Hiện vùng phát hiện trong Space</label>
      <div className="border border-line rounded p-1 mb-1" data-testid="ss-test"><b>Test Sensor</b> <span className="lbl">(đọc trạng thái thật của mô phỏng)</span>
        <div>Phát hiện: <b data-testid="ss-detected">{det?.detected ? 'CÓ' : 'KHÔNG'}</b> · Ngõ ra cảm biến: <b>{det?.output ? 'ON' : 'OFF'}</b> · DI controller: <b data-testid="ss-di">{di ? (di.forced ?? di.value ? 'ON' : 'OFF') : '— (chưa nối)'}</b></div>
        <div className="flex gap-1 mt-1"><button className="btn" data-testid="ss-test-on" onClick={() => { if (det) det.testForce = true; }}>Giả lập có vật</button><button className="btn" data-testid="ss-test-off" onClick={() => { if (det) det.testForce = false; }}>Giả lập không vật</button><button className="btn" data-testid="ss-test-real" onClick={() => { if (det) det.testForce = null; }}>Theo cảnh thật</button></div></div>
      {err && <div className="text-red-400 mb-1" data-testid="ss-error">{err}</div>}
      <div className="lbl mb-1">Mô hình đơn giản hóa: tâm phôi trong hộp {behavior?.zoneSizeMm?.join('×')} mm theo trục +X của khung phát hiện; không mô phỏng quang học.</div>
      <div className="flex justify-end gap-1"><button className="btn" onClick={() => { if (det) det.testForce = null; onClose(); }}>Hủy</button><button className="btn btn-on" data-testid="ss-apply" onClick={apply}>Áp dụng</button></div>
    </div></div>
  );
}
