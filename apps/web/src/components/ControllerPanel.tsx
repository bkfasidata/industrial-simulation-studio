import { useState } from 'react';
import { Play, Pause, Square } from 'lucide-react';
import { actions, useStore } from '../state/store';
import { DEMO_IDS, feedPart } from '../state/demo';
import { mirrorControllers, pauseAllControllers, pauseController, resetAllControllers, resumeAllControllers, resumeController, runAllControllers, runController, sim, stopAllControllers, stopController, useSim } from '../state/sim';

const COLOR: Record<string, string> = { running: 'text-green-400', waiting: 'text-sky-400', paused: 'text-amber-400', error: 'text-red-400', completed: 'text-emerald-300' };
/**
 * Virtual controllers: one per robot instance. Shows its state, its OWN ports (read from the robot's package, namespace = controller ID,
 * controller and tool ports apart), and the execution trace of all controllers on the shared clock.
 */
export function ControllerPanel() {
  useSim((s) => s.tick); const cs = useSim((s) => s.controllers); const controllers = useStore((s) => s.controllers); const active = useStore((s) => s.activeControllerId);
  const objs = useStore((s) => s.objects); const [msg, setMsg] = useState('');
  const bus = sim.workcell.bus; const cur = controllers.find((c) => c.id === active) ?? controllers[0];
  if (!controllers.length) return <div className="p-2 lbl" data-testid="controller-empty">Chưa có controller. Thêm một robot từ gói thiết bị (Thư viện → Thiết bị theo gói): mỗi robot có controller ảo riêng.</div>;
  const ports = cur ? sim.workcell.controllerPorts(cur.id) : [];
  const trace = sim.ctrlTrace.slice(-60).reverse(); const fmt = (v: unknown) => (v ? 'ON' : 'OFF');
  return (
    <div className="scroll p-2 text-[11px]" data-testid="controller-panel">
      <div className="flex gap-1 mb-2 flex-wrap items-center"><b>Tất cả</b>
        <button className="btn !bg-green-700 text-white" data-testid="ctl-run-all" onClick={() => { setMsg(runAllControllers() ? '' : 'Không chạy được (đang chạy hoặc có lỗi biên dịch — xem Console)'); }}><Play size={11} />Run</button>
        <button className="btn" data-testid="ctl-pause-all" onClick={pauseAllControllers}><Pause size={11} />Pause</button><button className="btn" data-testid="ctl-resume-all" onClick={resumeAllControllers}><Play size={11} />Resume</button>
        <button className="btn" data-testid="ctl-stop-all" onClick={stopAllControllers}><Square size={11} />Stop</button><button className="btn" data-testid="ctl-reset" onClick={resetAllControllers}>Reset</button>
        {objs[DEMO_IDS.part] && <button className="btn" data-testid="ctl-feed" title="Đặt phôi vào vùng phát hiện của cảm biến" onClick={() => setMsg(feedPart() ? '' : 'Không có phôi trong thế giới mô phỏng')}>Cấp phôi vào vùng cảm biến</button>}<span className="text-amber-400" data-testid="ctl-msg">{msg}</span><span className="ml-auto lbl">t = {sim.time.toFixed(2)} s</span></div>
      <table className="w-full mb-2"><thead><tr className="lbl text-left"><th>Controller</th><th>Robot</th><th>Kiểu</th><th>Trạng thái</th><th></th></tr></thead><tbody>
        {controllers.map((c) => { const st = cs[c.id]; return (
          <tr key={c.id} data-testid="ctl-row" data-controller={c.id} className={c.id === cur?.id ? 'bg-black/20' : ''}>
            <td><button className="underline" data-testid="ctl-select" onClick={() => { actions.setActiveController(c.id); mirrorControllers(); }}>{c.name}</button> <span className="lbl">({c.id})</span></td>
            <td>{objs[c.robotId]?.name ?? c.robotId}</td><td>{c.placement === 'integrated' ? 'tích hợp' : 'ngoài'}</td>
            <td className={COLOR[st?.state ?? ''] ?? ''} data-testid="ctl-state">{st?.state ?? 'idle'}{st?.error ? ` — ${st.error}` : ''}</td>
            <td className="whitespace-nowrap"><button className="btn" data-testid="ctl-run" onClick={() => runController(c.id)}><Play size={10} /></button><button className="btn" data-testid="ctl-pause" onClick={() => pauseController(c.id)}><Pause size={10} /></button><button className="btn" data-testid="ctl-resume" onClick={() => resumeController(c.id)}>⏵</button><button className="btn" data-testid="ctl-stop" onClick={() => stopController(c.id)}><Square size={10} /></button>
              <button className="btn" data-testid="ctl-open-program" onClick={() => { actions.setActiveController(c.id); actions.setUi({ workspace: 'program' }); document.querySelector<HTMLButtonElement>('[data-testid="nav-program"]')?.click(); }}>Lập trình</button></td></tr>); })}
      </tbody></table>
      {cur && <><b>Cổng I/O của {cur.name}</b> <span className="lbl">(tên cổng lấy từ gói của robot; không gian tên = {cur.id})</span>
        {(['controller', 'tool'] as const).map((scope) => <div key={scope} className="mb-1"><div className="lbl mt-1">{scope === 'controller' ? 'Controller DI/DO' : 'Tool DI/DO (đầu công cụ)'}</div>
          {ports.filter((p) => p.scope === scope).map((p) => { const sig = bus.get(`${cur.id}.${p.id}`); const v = sig ? (sig.forced ?? sig.value) : false;
            return <div key={p.id} className="flex items-center gap-2" data-testid="ctl-port" data-port={`${cur.id}.${p.id}`}><span className={`inline-block w-2 h-2 rounded-full ${v ? 'bg-green-400' : 'bg-zinc-500'}`} /><b className="w-10">{p.id}</b><span className="w-10">{p.direction === 'input' ? 'IN' : 'OUT'}</span><span data-testid="ctl-port-val" className="w-8">{fmt(v)}</span><span className="lbl flex-1">{p.label}</span>
              {p.direction === 'input' && <><button className="btn" data-testid="ctl-force-on" onClick={() => bus.force(`${cur.id}.${p.id}`, true)}>Force ON</button><button className="btn" onClick={() => bus.force(`${cur.id}.${p.id}`, false)}>OFF</button><button className="btn" onClick={() => bus.unforce(`${cur.id}.${p.id}`)}>Hủy</button></>}</div>; })}
          {!ports.some((p) => p.scope === scope) && <div className="lbl">(không có)</div>}</div>)}</>}
      <div className="mt-2"><b>Execution trace</b> <span className="lbl">(mới nhất trước, mọi controller, đồng hồ mô phỏng chung)</span>
        <div className="max-h-56 overflow-auto font-mono" data-testid="ctl-trace">{trace.map((r, i) => <div key={i} data-testid="ctl-trace-row"><span className="lbl">{r.t.toFixed(2)}s</span> <b>{r.controller === '*' ? 'I/O' : (controllers.find((c) => c.id === r.controller)?.name ?? r.controller)}</b> {r.kind}: {r.text}</div>)}</div></div>
    </div>
  );
}
