import { Play, Pause, Square, RotateCcw, ShieldCheck, Layers } from 'lucide-react';
import { useState } from 'react';
import { useStore, actions } from '../state/store';
import { pauseAllControllers, resetAllControllers, resumeAllControllers, runAllControllers, stopAllControllers, pauseProgram, resetProgram, resumeProgram, runProgram, setCollisionMode, setSimMode, setSpeed, stopProgram, useSim } from '../state/sim';
import { cancelDryRun, lastCheck, useAnalysis, validateAllNow } from '../state/analysis';
import type { CollisionMode } from '@iss/simulation-engine';

/** Simulation control bar: run control, Kinematic ↔ Hybrid Physics, collision mode, validation, layer toggles. */
export function SimBar() {
  const s = useSim(); const settings = useStore((x) => x.settings); const layers = useStore((x) => x.layers); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false); const [open, setOpen] = useState(false); useAnalysis((x) => x.dryBusy);
  const multi = useStore((x) => x.controllers.length > 0); const cs = Object.values(s.controllers); const cLive = cs.some((c) => ['running', 'waiting', 'paused'].includes(c.state)); const cPaused = cs.some((c) => c.state === 'paused');
  const live = multi ? cLive : ['running', 'waiting', 'paused'].includes(s.runtime); const B = (id: string, t: string, i: JSX.Element, on: () => void, d?: boolean, c?: string) => <button data-testid={id} className={`btn ${c ?? ''}`} title={t} disabled={d} onClick={on}>{i}{t}</button>;
  const L = (k: keyof typeof layers, t: string) => <label className="flex items-center gap-1 whitespace-nowrap"><input type="checkbox" data-testid={`layer-${k}`} checked={layers[k]} onChange={(e) => actions.setLayers({ [k]: e.target.checked })} />{t}</label>;
  return (
    <div className="flex items-center gap-1 px-2 py-1 bg-panel border-b border-line flex-wrap relative" data-testid="simbar">
      {B('sb-run', 'Run', <Play size={12} />, () => { multi ? runAllControllers() : runProgram(); }, live, '!bg-green-700 text-white')}{B('sb-pause', 'Pause', <Pause size={12} />, multi ? pauseAllControllers : pauseProgram, multi ? !cLive || cPaused : s.runtime === 'paused')}{B('sb-resume', 'Resume', <Play size={12} />, multi ? resumeAllControllers : resumeProgram, multi ? !cPaused : s.runtime !== 'paused' && !s.paused)}{B('sb-stop', 'Stop', <Square size={12} />, multi ? stopAllControllers : stopProgram, !live)}{B('sb-reset', 'Reset', <RotateCcw size={12} />, multi ? resetAllControllers : resetProgram)}
      <label className="flex items-center gap-1 ml-1">Tốc độ <select className="inp !w-16" data-testid="sb-speed" value={s.speed} onChange={(e) => setSpeed(Number(e.target.value))}>{[0.25, 0.5, 1, 2, 5, 10].map((v) => <option key={v} value={v}>{v}×</option>)}</select></label>
      <label className="flex items-center gap-1 ml-1">Chế độ <select className="inp !w-36" data-testid="sb-mode" value={settings.simMode} disabled={live} onChange={(e) => { const r = setSimMode(e.target.value as 'kinematic' | 'physics'); setMsg(r ?? ''); }}><option value="kinematic">Kinematic</option><option value="physics" disabled={!s.engineReady}>Hybrid Physics</option></select></label>
      <label className="flex items-center gap-1 ml-1">Collision <select className="inp !w-32" data-testid="sb-collision" value={settings.collisionMode} disabled={!s.engineReady} onChange={(e) => setCollisionMode(e.target.value as CollisionMode)}><option value="disabled">Disabled</option><option value="warn">Warning</option><option value="pause">Pause</option><option value="stop">Stop</option></select></label>
      <button className="btn ml-1" data-testid="sb-validate" disabled={busy} onClick={async () => { setBusy(true); setMsg(await validateAllNow()); setBusy(false); }}><ShieldCheck size={12} />Kiểm tra chương trình</button>
      {busy && <button className="btn" data-testid="sb-cancel" onClick={cancelDryRun}>Hủy kiểm tra</button>}
      <button className="btn" data-testid="sb-layers" onClick={() => setOpen(!open)}><Layers size={12} />Lớp hiển thị</button>
      {open && <div className="absolute top-full left-2 z-30 bg-panel border border-line rounded p-2 grid gap-1 shadow-lg">{L('trajectory', 'Quỹ đạo TCP')}{L('workspace', 'Vùng làm việc')}{L('colliders', 'Collider')}{L('frames', 'Hệ tọa độ (TCP)')}{L('zones', 'Vùng cảm biến')}</div>}
      <span className="ml-auto flex items-center gap-2 lbl" data-testid="sb-status"><span>{s.runtime}</span><span>t={s.simTime.toFixed(1)}s</span>{s.collisionCounts.run + s.collisionCounts.idle > 0 && <b className="text-red-400" data-testid="sb-collisions">⚠ {s.collisionCounts.run + s.collisionCounts.idle} va chạm</b>}{s.physicsStats && <span title="Physics step">⚙ {s.physicsStats.dynamic} vật · {s.physicsStats.sleeping} ngủ · {s.physicsStats.stepMs.toFixed(2)} ms</span>}</span>
      {(msg || lastCheck.text) && <div className="w-full lbl" data-testid="sb-msg">{msg || lastCheck.text}</div>}
    </div>
  );
}
