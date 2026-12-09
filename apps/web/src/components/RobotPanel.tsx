import { useState } from 'react';
import { Plus, Minus, Play, Square, Copy, Trash2, Save } from 'lucide-react';
import { newId, logger } from '@iss/core';
import { FrameGraph } from '@iss/coordinate-engine';
import { Quaternion, Vector3 } from 'three';
import { useShallow } from 'zustand/react/shallow';
import { MG400_LIMITS_DEG, MG400_FLANGE_BELOW_J4_MM, forwardKinematics, basePoseToController } from '@iss/kinematics-engine';
import { actions, useStore } from '../state/store';
import { robots, useSim } from '../state/sim';
import { objRefs } from './viewApi';
import { PackageRobotDevice } from '@iss/simulation-engine';
import { PkgRobotPanel } from './PkgRobotPanel';

const JN = ['j1', 'j2', 'j3', 'j4'] as const;
type FrameSel = 'base' | 'world' | 'tool';

function useRobotId(): string | null {
  return useStore((s) => { const sel = s.selection.find((i) => robots.has(i)); return sel ?? [...robots.keys()][0] ?? null; });
}
/** The three points that are easy to confuse, all in the model's base frame. */
function FramePoints({ joints, tcp, toolZ }: { joints: number[]; tcp: number[]; toolZ: number }) {
  const j4 = forwardKinematics({ j1: joints[0]!, j2: joints[1]!, j3: joints[2]!, j4: joints[3]! });
  const flange = { ...j4, z: j4.z - MG400_FLANGE_BELOW_J4_MM }; const ctrl = basePoseToController(flange);
  const xyz = (p: { x: number; y: number; z: number }) => `${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}`;
  return <div className="sec" data-testid="frame-points"><h4>Điểm tham chiếu (mm)</h4>
    <div className="lbl">Gốc J4 (điểm tính của solver): <b data-testid="pt-j4">{xyz(j4)}</b></div>
    <div className="lbl">Mặt bích (≈ {MG400_FLANGE_BELOW_J4_MM} mm dưới J4, theo bản vẽ): <b data-testid="pt-flange">{xyz(flange)}</b></div>
    <div className="lbl">TCP (J4 + Tool offset): <b data-testid="pt-tcp">{tcp.slice(0, 3).map((v) => v.toFixed(1)).join(', ')}</b></div>
    <div className="lbl">Mặt bích theo hệ controller (ước lượng, chưa đối chiếu): {xyz(ctrl)}</div>
    {toolZ > -MG400_FLANGE_BELOW_J4_MM + 0.5 && <div className="text-amber-400">⚠ TCP đang nằm phía trên mặt bích (Tool Z = {toolZ} mm). Công cụ thật luôn ở dưới mặt bích: đặt Tool Z ≤ −{MG400_FLANGE_BELOW_J4_MM}.</div>}
  </div>;
}

export function RobotPanel() {
  const id = useRobotId(); useSim((s) => s.tick);
  const [step, setStep] = useState(5); const [frame, setFrame] = useState<FrameSel>('base'); const [msg, setMsg] = useState('');
  const [target, setTarget] = useState<number[] | null>(null);
  const points = useStore(useShallow((s) => s.points.filter((p) => p.deviceId === id)));
  const name = useStore((s) => (id ? s.objects[id]?.name : ''));
  if (!id) return <div className="p-2 lbl" data-testid="robot-empty">Chưa có robot trong scene. Thêm “Robot DOBOT MG400” từ Thư viện.</div>;
  const r = robots.get(id); if (!r) return null;
  if (r instanceof PackageRobotDevice) return <PkgRobotPanel id={id} r={r} />;
  const j = r.mc.joints, tcp = r.mc.tcp, busy = r.mc.busy;
  const setJoints = (nj: number[]) => {
    if (busy) return setMsg('Robot đang chuyển động — dừng trước khi jog');
    const err = r.solver.checkLimits(nj); if (err) return setMsg('⚠ ' + err);
    r.mc.setJoints(nj); setMsg('');
  };
  const worldToBase = (v: [number, number, number]): [number, number, number] => {
    const o = objRefs.get(id); const g = new FrameGraph();
    if (o) { o.updateWorldMatrix(true, false); const p = new Vector3(), q = new Quaternion(); o.getWorldPosition(p); o.getWorldQuaternion(q); g.upsert({ id: 'base', name: 'base', parentId: null, position: p.toArray() as [number, number, number], rotation: [q.x, q.y, q.z, q.w] }); }
    else g.upsert({ id: 'base', name: 'base', parentId: null, position: [0, 0, 0], rotation: [0, 0, 0, 1] });
    return g.convertVector(v, null, 'base');
  };
  const cartJog = (axis: 0 | 1 | 2 | 3, sign: 1 | -1) => {
    if (busy) return setMsg('Robot đang chuyển động');
    const p = [...r.mc.tcp]; const d = step * sign;
    if (axis === 3) p[3] = p[3]! + d;
    else {
      let v: [number, number, number] = [0, 0, 0]; v[axis] = d;
      if (frame === 'world') v = worldToBase(v);
      if (frame === 'tool') { const a = (p[3]! * Math.PI) / 180; v = [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a), v[2]]; }
      p[0]! += v[0]; p[1]! += v[1]; p[2]! += v[2];
    }
    const res = r.solver.ik(p, r.mc.joints); if ('error' in res) return setMsg('⚠ Không thể tiếp cận: ' + res.error);
    r.mc.setJoints(res.joints); setMsg('');
  };
  const nextName = () => { let n = points.length + 1; while (points.some((p) => p.name === `P${n}`)) n++; return `P${n}`; };
  const savePoint = () => actions.setPoints('Lưu điểm', [...useStore.getState().points, { id: newId('pt'), name: nextName(), deviceId: id, joints: [...r.mc.joints], cartesian: [...r.mc.tcp], frameId: null }]);
  const go = (pid: string, type: 'MOVE_J' | 'MOVE_L') => {
    const p = useStore.getState().points.find((x) => x.id === pid)!; const cmd = { id: newId('cmd'), type, target: type === 'MOVE_J' ? p.joints : p.cartesian, speedPercent: 50 } as const;
    const err = r.mc.validatePath(cmd); if (err) { setMsg('⚠ ' + err); logger.error('robot', err); return; }
    r.mc.enqueue(cmd); setMsg('');
  };
  const goPose = (type: 'MOVE_J' | 'MOVE_L') => {
    const t = target ?? r.mc.tcp; const res = r.solver.ik(t, r.mc.joints); if ('error' in res) return setMsg('⚠ Không thể tiếp cận: ' + res.error);
    const cmd = { id: newId('cmd'), type, target: type === 'MOVE_J' ? res.joints : t, speedPercent: 50 } as const;
    const err = r.mc.validatePath(cmd); if (err) return setMsg('⚠ ' + err); r.mc.enqueue(cmd); setMsg('');
  };
  const rec = r.mc.currentId ? r.mc.status(r.mc.currentId) : undefined;
  return (
    <div className="scroll" data-testid="robot-panel">
      <div className="sec"><h4>{name} — Joint Jog</h4>
        <div className="flex items-center gap-1 mb-1"><span className="lbl">Bước</span>{[1, 5, 10].map((s) => <button key={s} className={`btn ${step === s ? 'btn-on' : ''}`} onClick={() => setStep(s)}>{s}</button>)}</div>
        {JN.map((k, i) => { const lim = MG400_LIMITS_DEG[k]; return (
          <div key={k} className="mb-1" data-testid={`jog-${k}`}>
            <div className="flex items-center gap-1"><b className="w-6">{k.toUpperCase()}</b>
              <button className="btn" onClick={() => { const n = [...r.mc.joints]; n[i] = n[i]! - step; setJoints(n); }} data-testid={`${k}-minus`}><Minus size={10} /></button>
              <input className="inp" data-testid={`${k}-value`} type="number" step={0.1} value={Number(j[i]!.toFixed(3))} onChange={(e) => { const n = [...r.mc.joints]; n[i] = Number(e.target.value); setJoints(n); }} />
              <button className="btn" onClick={() => { const n = [...r.mc.joints]; n[i] = n[i]! + step; setJoints(n); }} data-testid={`${k}-plus`}><Plus size={10} /></button></div>
            <input type="range" className="w-full" min={lim.min} max={lim.max} step={0.1} value={j[i]!} onChange={(e) => { const n = [...r.mc.joints]; n[i] = Number(e.target.value); setJoints(n); }} />
            <div className="lbl">[{lim.min.toFixed(1)}°, {lim.max.toFixed(1)}°] (giao của URDF và User Guide V1.6 — chưa đối chiếu controller)</div></div>); })}</div>
      <FramePoints joints={j} tcp={tcp} toolZ={r.tool[2]} />
      <div className="sec"><h4>TCP (hệ Base, mm/độ)</h4>
        <div className="grid grid-cols-4 gap-1 mb-1" data-testid="tcp">{['X', 'Y', 'Z', 'R'].map((a, i) => <div key={a}><div className="lbl">{a}</div><div data-testid={`tcp-${a}`}>{tcp[i]!.toFixed(2)}</div></div>)}</div>
        <div className="flex gap-1 mb-1 items-center"><span className="lbl">Hệ jog</span>{(['base', 'world', 'tool'] as const).map((f) => <button key={f} className={`btn ${frame === f ? 'btn-on' : ''}`} onClick={() => setFrame(f)}>{f}</button>)}</div>
        {['X', 'Y', 'Z', 'R'].map((a, i) => <div key={a} className="flex items-center gap-1 mb-1"><b className="w-4">{a}</b><button className="btn" data-testid={`cart-${a}-minus`} onClick={() => cartJog(i as 0, -1)}><Minus size={10} /></button><button className="btn" data-testid={`cart-${a}-plus`} onClick={() => cartJog(i as 0, 1)}><Plus size={10} /></button></div>)}
        <div className="lbl">Đích Cartesian (X Y Z R):</div>
        <div className="grid grid-cols-4 gap-1 mb-1">{[0, 1, 2, 3].map((i) => <input key={i} className="inp" type="number" data-testid={`target-${i}`} placeholder={tcp[i]!.toFixed(1)} value={target?.[i] ?? ''} onChange={(e) => { const t = [...(target ?? tcp)]; t[i] = Number(e.target.value); setTarget(t); }} />)}</div>
        <div className="flex gap-1"><button className="btn" data-testid="goto-movej" onClick={() => goPose('MOVE_J')}>MoveJ tới</button><button className="btn" data-testid="goto-movel" onClick={() => goPose('MOVE_L')}>MoveL tới</button><button className="btn" onClick={() => { r.mc.cancel(); }}><Square size={10} />Dừng</button></div>
        {msg && <div className="text-amber-400 mt-1" data-testid="robot-msg">{msg}</div>}
        {busy && <div className="lbl mt-1">Đang chạy: {rec?.status} {(100 * (rec?.progress ?? 0)).toFixed(0)}%</div>}</div>
      <div className="sec"><h4>Teaching Points</h4>
        <button className="btn mb-1" data-testid="save-point" onClick={savePoint}><Save size={12} />Lưu tư thế hiện tại</button>
        {points.map((p) => (<div key={p.id} className="border border-line rounded p-1 mb-1" data-testid="point-row">
          <div className="flex items-center gap-1"><input className="inp" value={p.name} onChange={(e) => actions.setPoints('Đổi tên điểm', useStore.getState().points.map((x) => (x.id === p.id ? { ...x, name: e.target.value } : x)))} />
            <button className="btn" title="MoveJ" data-testid="pt-movej" onClick={() => go(p.id, 'MOVE_J')}><Play size={10} />J</button><button className="btn" title="MoveL" data-testid="pt-movel" onClick={() => go(p.id, 'MOVE_L')}><Play size={10} />L</button>
            <button className="btn" title="Nhân bản" onClick={() => actions.setPoints('Nhân bản điểm', [...useStore.getState().points, { ...p, id: newId('pt'), name: p.name + '_copy' }])}><Copy size={10} /></button>
            <button className="btn" title="Xóa" data-testid="pt-delete" onClick={() => actions.setPoints('Xóa điểm', useStore.getState().points.filter((x) => x.id !== p.id))}><Trash2 size={10} /></button></div>
          <div className="lbl">J: {p.joints.map((v) => v.toFixed(1)).join(', ')} · XYZR: {p.cartesian.map((v) => v.toFixed(1)).join(', ')} · hệ Base</div></div>))}
        {!points.length && <div className="lbl">Chưa có điểm.</div>}</div>
    </div>
  );
}
