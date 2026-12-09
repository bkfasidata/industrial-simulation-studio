import { useState } from 'react';
import { create } from 'zustand';
import { Line } from '@react-three/drei';
import { useShallow } from 'zustand/react/shallow';
import { Minus, Plus, Save, Trash2, Play } from 'lucide-react';
import { newId } from '@iss/core';
import type { PackageRobotDevice } from '@iss/simulation-engine';
import { actions, useStore } from '../state/store';
import { startManual, useSim } from '../state/sim';
import { objRefs } from './viewApi';

/** Preview polyline (world mm) of the move the user is about to start. */
export const usePreview = create<{ pts: [number, number, number][] | null; ok: boolean; text: string }>(() => ({ pts: null, ok: true, text: '' }));
export function PreviewLine() {
  const { pts, ok } = usePreview(); if (!pts || pts.length < 2) return null;
  return <Line points={pts} color={ok ? '#18a058' : '#e5484d'} lineWidth={2} dashed dashSize={20} gapSize={10} depthTest={false} />;
}

const AX = ['X', 'Y', 'Z']; const ROT6 = ['Rx', 'Ry', 'Rz'];
/**
 * Generic robot panel: everything comes from the package (joint count and limits, task space, pose size) — nothing here knows MG400 or CR3.
 * Cartesian jog / goto are offered according to the declared task space (pose6: X Y Z Rx Ry Rz, position-yaw: X Y Z R).
 */
export function PkgRobotPanel({ id, r }: { id: string; r: PackageRobotDevice }) {
  useSim((s) => s.tick);
  const solver = r.packageSolver; const dev = r.pkg.device; const order = dev.kinematics!.jointOrder; const n = order.length; const size = solver.poseSize;
  const names = size === 6 ? [...AX, ...ROT6] : [...AX, 'R']; const lim = order.map((j) => dev.joints.find((x) => x.id === j)!.limits!);
  const obj = useStore((s) => s.objects[id]); const points = useStore(useShallow((s) => s.points.filter((p) => p.deviceId === id)));
  const [step, setStep] = useState(5); const [frame, setFrame] = useState<'base' | 'world' | 'user' | 'tool'>('base'); const [msg, setMsg] = useState(''); const [target, setTarget] = useState<string[]>([]); const [speed, setSpeedPct] = useState(50);
  const j = r.mc.joints, tcp = r.mc.tcp, busy = r.mc.busy; const tool = obj?.device?.toolOffset ?? [0, 0, 0]; const P = obj?.device?.params ?? {}; const uf = ['ufX', 'ufY', 'ufZ', 'ufYaw'].map((k) => Number(P[k] ?? 0));
  const owner = useSim((s) => s.controllers); const live = Object.values(owner).some((c) => ['running', 'waiting', 'paused'].includes(c.state));
  const setJoints = (nj: number[]) => { if (busy || live) return setMsg('Robot đang chuyển động hoặc chương trình đang chạy'); const e = solver.checkLimits(nj); if (e) return setMsg('⚠ ' + e); r.mc.setJoints(nj); setMsg(''); };
  const baseToWorld = (v: [number, number, number]): [number, number, number] => { const o = objRefs.get(id); if (!o) return v; o.updateWorldMatrix(true, false); const m = o.matrixWorld.elements; return [m[0]! * v[0] + m[4]! * v[1] + m[8]! * v[2], m[1]! * v[0] + m[5]! * v[1] + m[9]! * v[2], m[2]! * v[0] + m[6]! * v[1] + m[10]! * v[2]]; };
  /** a direction given in the chosen frame → the base frame (the frame the solver works in) */
  const toBase = (v: [number, number, number]): [number, number, number] => {
    if (frame === 'world') { const o = objRefs.get(id); if (!o) return v; o.updateWorldMatrix(true, false); const m = o.matrixWorld.elements; return [m[0]! * v[0] + m[1]! * v[1] + m[2]! * v[2], m[4]! * v[0] + m[5]! * v[1] + m[6]! * v[2], m[8]! * v[0] + m[9]! * v[1] + m[10]! * v[2]]; }
    if (frame === 'user') { const a = (uf[3]! * Math.PI) / 180; return [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a), v[2]]; }
    if (frame === 'tool') { const m = solver.tcpWorld(r.mc.joints); return [m[0]! * v[0] + m[4]! * v[1] + m[8]! * v[2], m[1]! * v[0] + m[5]! * v[1] + m[9]! * v[2], m[2]! * v[0] + m[6]! * v[1] + m[10]! * v[2]]; }
    return v;
  };
  const cartJog = (axis: number, sign: 1 | -1) => {
    if (busy || live) return setMsg('Robot đang chuyển động hoặc chương trình đang chạy'); const p = solver.fk(r.mc.joints); const d = step * sign;
    if (axis < 3) { const v: [number, number, number] = [0, 0, 0]; v[axis] = d; const b = toBase(v); p[0]! += b[0]; p[1]! += b[1]; p[2]! += b[2]; } else p[axis] = p[axis]! + d;
    const res = solver.ik(p, r.mc.joints); if ('error' in res) return setMsg('⚠ Không tới được: ' + res.error); r.mc.setJoints(res.joints); setMsg(res.nearSingular ? '⚠ Gần điểm kỳ dị' : '');
  };
  const targetPose = (): number[] => names.map((_, i) => (target[i] !== undefined && target[i] !== '' ? Number(target[i]) : tcp[i]!));
  /** Trajectory preview: MoveJ = joint-linear sweep, MoveL = straight TCP line with IK at every sample (stops at the first unreachable one). */
  const preview = (kind: 'moveJ' | 'moveL') => {
    const t = targetPose(); const base = objRefs.get(id); base?.updateWorldMatrix(true, false); const M = base?.matrixWorld;
    const world = (p: number[]): [number, number, number] => { const v = baseToWorld([p[0]!, p[1]!, p[2]!]); return [v[0] + (M?.elements[12] ?? 0), v[1] + (M?.elements[13] ?? 0), v[2] + (M?.elements[14] ?? 0)]; };
    const first = solver.ik(t, r.mc.joints); if ('error' in first) { usePreview.setState({ pts: null, ok: false, text: first.error }); return setMsg('⚠ Không tới được: ' + first.error); }
    const pts: [number, number, number][] = []; let q = r.mc.joints; const N = 40; let ok = true; let text = 'Quỹ đạo hợp lệ';
    for (let k = 0; k <= N; k++) {
      const u = k / N; let qk: number[];
      if (kind === 'moveJ') qk = solver.interpolate(r.mc.joints, first.joints, u);
      else { const p = tcp.map((v, i) => v + (t[i]! - v) * u); const s = solver.ik(p, q); if ('error' in s) { ok = false; text = `Không tới được tại ${(u * 100).toFixed(0)}% quỹ đạo: ${s.error}`; break; } qk = s.joints; }
      const lim2 = solver.checkLimits(qk); if (lim2) { ok = false; text = `Vượt giới hạn tại ${(u * 100).toFixed(0)}%: ${lim2}`; break; } q = qk; pts.push(world(solver.fk(qk)));
    }
    usePreview.setState({ pts, ok, text }); setMsg(ok ? '✔ ' + text : '⚠ ' + text);
  };
  const go = (action: 'moveJ' | 'moveL' | 'home', t?: { t: 'cart' | 'joint'; v: number[] }) => { const e = startManual(id, action, t ? ({ target: t } as never) : {}); setMsg(e ? '⚠ ' + e : ''); if (!e) usePreview.setState({ pts: null }); };
  const setTool = (k: number, v: number) => { const nt = [...tool]; nt[k] = v; actions.patch(id, { device: { ...obj!.device!, toolOffset: nt as [number, number, number] } }, 'Đổi Tool Frame'); };
  const setUser = (k: number, v: number) => { actions.patch(id, { device: { ...obj!.device!, params: { ...(obj!.device!.params ?? {}), [['ufX', 'ufY', 'ufZ', 'ufYaw'][k]!]: v } } }, 'Đổi User Frame'); };
  const savePoint = () => { let k = points.length + 1; while (points.some((p) => p.name === `P${k}`)) k++; actions.setPoints('Lưu điểm', [...useStore.getState().points, { id: newId('pt'), name: `P${k}`, deviceId: id, joints: [...r.mc.joints], cartesian: [...tcp], frameId: null }]); };
  return (
    <div className="scroll" data-testid="pkg-robot-panel">
      <div className="sec"><h4>{obj?.name} — Joint Jog <span className="lbl">({dev.kinematics!.solverId}, {n} khớp, {dev.kinematics!.taskSpace})</span></h4>
        <div className="flex items-center gap-1 mb-1"><span className="lbl">Bước</span>{[1, 5, 10].map((s) => <button key={s} className={`btn ${step === s ? 'btn-on' : ''}`} onClick={() => setStep(s)}>{s}</button>)}</div>
        {order.map((jid, i) => (<div key={jid} className="mb-1" data-testid={`pjog-${i + 1}`}>
          <div className="flex items-center gap-1"><b className="w-8">J{i + 1}</b>
            <button className="btn" data-testid={`pj${i + 1}-minus`} onClick={() => { const a = [...j]; a[i] = a[i]! - step; setJoints(a); }}><Minus size={10} /></button>
            <input className="inp" data-testid={`pj${i + 1}-value`} type="number" step={0.1} value={Number(j[i]!.toFixed(3))} onChange={(e) => { const a = [...j]; a[i] = Number(e.target.value); setJoints(a); }} />
            <button className="btn" data-testid={`pj${i + 1}-plus`} onClick={() => { const a = [...j]; a[i] = a[i]! + step; setJoints(a); }}><Plus size={10} /></button></div>
          <input type="range" className="w-full" min={lim[i]!.min} max={lim[i]!.max} step={0.1} value={j[i]!} onChange={(e) => { const a = [...j]; a[i] = Number(e.target.value); setJoints(a); }} />
          <div className="lbl">{jid}: [{lim[i]!.min}°, {lim[i]!.max}°] theo gói</div></div>))}</div>
      <div className="sec"><h4>TCP (hệ Base, mm/độ)</h4>
        <div className="grid grid-cols-6 gap-1 mb-1" data-testid="ptcp">{names.map((a, i) => <div key={a}><div className="lbl">{a}</div><div data-testid={`ptcp-${a}`}>{tcp[i]!.toFixed(2)}</div></div>)}</div>
        <div className="flex gap-1 mb-1 items-center flex-wrap"><span className="lbl">Hệ jog</span>{(['base', 'world', 'user', 'tool'] as const).map((f) => <button key={f} className={`btn ${frame === f ? 'btn-on' : ''}`} data-testid={`pframe-${f}`} onClick={() => setFrame(f)}>{f}</button>)}</div>
        {names.map((a, i) => <div key={a} className="flex items-center gap-1 mb-1"><b className="w-6">{a}</b><button className="btn" data-testid={`pcart-${a}-minus`} onClick={() => cartJog(i, -1)}><Minus size={10} /></button><button className="btn" data-testid={`pcart-${a}-plus`} onClick={() => cartJog(i, 1)}><Plus size={10} /></button></div>)}
        <div className="lbl">Đích Cartesian ({names.join(' ')}), hệ Base:</div>
        <div className={`grid gap-1 mb-1 ${size === 6 ? 'grid-cols-6' : 'grid-cols-4'}`}>{names.map((a, i) => <input key={a} className="inp" type="number" data-testid={`ptarget-${i}`} placeholder={tcp[i]!.toFixed(1)} value={target[i] ?? ''} onChange={(e) => { const t = [...target]; t[i] = e.target.value; setTarget(t); }} />)}</div>
        <div className="flex gap-1 flex-wrap"><button className="btn" data-testid="pgoto-movej" onClick={() => go('moveJ', { t: 'cart', v: targetPose() })}>MoveJ tới</button><button className="btn" data-testid="pgoto-movel" onClick={() => go('moveL', { t: 'cart', v: targetPose() })}>MoveL tới</button><button className="btn" data-testid="pgoto-home" onClick={() => go('home')}>Home</button>
          <button className="btn" data-testid="ppreview-j" onClick={() => preview('moveJ')}>Xem trước J</button><button className="btn" data-testid="ppreview-l" onClick={() => preview('moveL')}>Xem trước L</button><button className="btn" onClick={() => usePreview.setState({ pts: null })}>Xóa xem trước</button></div>
        <label className="flex items-center gap-1 mt-1">Tốc độ % <input className="inp !w-16" type="number" min={1} max={100} value={speed} data-testid="pspeed" onChange={(e) => { const v = Math.max(1, Math.min(100, Number(e.target.value))); setSpeedPct(v); startManual(id, 'setSpeed', { percent: v }); }} /></label>
        {!msg && r.mc.lastError && <div className="mt-1 text-amber-400" data-testid="probot-motion-error">⚠ {r.mc.lastError}</div>}
        {msg && <div className={`mt-1 ${msg.startsWith('✔') ? 'text-green-400' : 'text-amber-400'}`} data-testid="probot-msg">{msg}</div>}
        {busy && <div className="lbl mt-1">Đang chuyển động…</div>}</div>
      <div className="sec"><h4>Tool Frame (TCP offset, mm, trong hệ mặt bích)</h4><div className="grid grid-cols-3 gap-1">{AX.map((a, k) => <label key={a} className="lbl">{a}<input className="inp" type="number" data-testid={`ptool-${a}`} value={tool[k]} onChange={(e) => setTool(k, Number(e.target.value))} /></label>)}</div>
        <div className="lbl">Đổi Tool Frame sẽ dựng lại thế giới mô phỏng (robot giữ tư thế).</div></div>
      <div className="sec"><h4>User Frame (trong hệ Base: X Y Z mm, Yaw °)</h4><div className="grid grid-cols-4 gap-1">{['X', 'Y', 'Z', 'Yaw'].map((a, k) => <label key={a} className="lbl">{a}<input className="inp" type="number" data-testid={`puser-${a}`} value={uf[k]} onChange={(e) => setUser(k, Number(e.target.value))} /></label>)}</div></div>
      <div className="sec"><h4>Teaching Points (controller sở hữu robot này)</h4>
        <button className="btn mb-1" data-testid="psave-point" onClick={savePoint}><Save size={12} />Lưu tư thế hiện tại</button>
        {points.map((p) => (<div key={p.id} className="border border-line rounded p-1 mb-1" data-testid="ppoint-row">
          <div className="flex items-center gap-1"><input className="inp" value={p.name} onChange={(e) => actions.setPoints('Đổi tên điểm', useStore.getState().points.map((x) => (x.id === p.id ? { ...x, name: e.target.value } : x)))} />
            <button className="btn" data-testid="ppt-movej" onClick={() => go('moveJ', { t: 'joint', v: p.joints })}><Play size={10} />J</button><button className="btn" data-testid="ppt-movel" onClick={() => go('moveL', { t: 'cart', v: p.cartesian })}><Play size={10} />L</button>
            <button className="btn" onClick={() => actions.setPoints('Xóa điểm', useStore.getState().points.filter((x) => x.id !== p.id))}><Trash2 size={10} /></button></div>
          <div className="lbl">J: {p.joints.map((v) => v.toFixed(1)).join(', ')} · {names.join('')}: {p.cartesian.map((v) => v.toFixed(1)).join(', ')}</div></div>))}
        {!points.length && <div className="lbl">Chưa có điểm.</div>}</div>
    </div>
  );
}
