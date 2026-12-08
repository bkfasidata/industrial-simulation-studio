import { useState } from 'react';
import { quat, type Vec3 } from '@iss/core';
import { Box3 } from 'three';
import { actions, useStore } from '../state/store';
import { devices, useSim } from '../state/sim';
import { objRefs, worldBox } from './viewApi';

function Num({ v, onChange, step = 1, testid }: { v: number; onChange: (n: number) => void; step?: number; testid?: string }) {
  const [t, setT] = useState<string | null>(null);
  return <input data-testid={testid} className="inp" type="number" step={step} value={t ?? Number(v.toFixed(4))}
    onFocus={() => setT(String(Number(v.toFixed(4))))} onChange={(e) => setT(e.target.value)}
    onBlur={() => { if (t !== null && t !== '' && isFinite(Number(t))) onChange(Number(t)); setT(null); }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />;
}
const Row3 = ({ label, v, set, step, id }: { label: string; v: Vec3; set: (v: Vec3) => void; step?: number; id: string }) => (
  <div className="mb-1"><div className="lbl">{label}</div><div className="grid grid-cols-3 gap-1">{[0, 1, 2].map((i) => <Num key={i} testid={`${id}-${'xyz'[i]}`} v={v[i]!} step={step} onChange={(n) => { const c: Vec3 = [...v]; c[i] = n; set(c); }} />)}</div></div>
);

export function PropertiesPanel() {
  const sel = useStore((s) => s.selection); const o = useStore((s) => (s.selection.length === 1 ? s.objects[s.selection[0]!] : undefined));
  const defs = useStore((s) => s.deviceDefs); useSim((s) => s.tick);
  if (sel.length === 0) return <div className="p-2 lbl" data-testid="props-empty">Chọn một đối tượng để xem thuộc tính.</div>;
  if (!o) return <div className="p-2">Đã chọn {sel.length} đối tượng. <button className="btn" onClick={actions.duplicateSelected}>Nhân bản</button> <button className="btn" onClick={actions.group}>Group</button></div>;
  const euler = quat.toEulerDeg(o.rotation); // [roll(X), pitch(Y), yaw(Z)]
  const box = worldBox(o.id); const size = box && !box.isEmpty() ? box.getSize(new (box.min.constructor as new () => import('three').Vector3)()) : null;
  const def = o.device ? defs.find((d) => d.id === o.device!.definitionId) : undefined; const dev = devices.get(o.id);
  const alignFloor = () => { const b = worldBox(o.id); if (!b || b.isEmpty()) return; actions.setTransform(o.id, { position: [o.position[0], o.position[1], o.position[2] - b.min.z] }); };
  return (
    <div className="scroll" data-testid="props">
      <div className="sec"><h4>Đối tượng</h4>
        <input className="inp mb-1" data-testid="prop-name" value={o.name} onChange={(e) => actions.rename(o.id, e.target.value)} />
        <div className="lbl">ID: <span className="select-all">{o.id}</span> · loại: {o.kind}</div>
        <label className="mr-2"><input type="checkbox" checked={o.visible} onChange={() => actions.toggle(o.id, 'visible')} /> Hiện</label>
        <label><input type="checkbox" checked={o.locked} onChange={() => actions.toggle(o.id, 'locked')} /> Khóa</label></div>
      <div className="sec"><h4>Biến đổi ({o.parentId ? 'cục bộ so với cha' : 'World'})</h4>
        <Row3 id="pos" label="Vị trí (mm)" v={o.position} set={(position) => actions.setTransform(o.id, { position })} />
        <Row3 id="rot" label="Góc quay (độ) — Roll X / Pitch Y / Yaw Z" v={euler as Vec3} step={1} set={(e) => actions.setTransform(o.id, { rotation: quat.fromEulerDeg(e) })} />
        <Row3 id="scl" label="Tỉ lệ" v={o.scale} step={0.1} set={(scale) => { if (o.kind === 'device' && !window.confirm('Robot/thiết bị có kích thước kỹ thuật xác định. Thay đổi tỉ lệ sẽ sai lệch so với thực tế. Tiếp tục?')) return; actions.setTransform(o.id, { scale }); }} />
        <div className="flex gap-1 mt-1"><button className="btn" onClick={alignFloor}>Đưa xuống sàn</button><button className="btn" onClick={() => actions.setTransform(o.id, { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] })}>Reset</button></div>
        {size && <div className="lbl mt-1" data-testid="bbox">Bounding box: {size.x.toFixed(1)} × {size.y.toFixed(1)} × {size.z.toFixed(1)} mm</div>}</div>
      {o.primitive && o.kind === 'primitive' && <div className="sec"><h4>Kích thước ({o.primitive.shape})</h4>
        <div className="grid grid-cols-3 gap-1">{o.primitive.size.map((v, i) => <Num key={i} v={v} onChange={(n) => { if (n <= 0) return; const size = [...o.primitive!.size]; size[i] = n; actions.patch(o.id, { primitive: { ...o.primitive!, size } }, 'Đổi kích thước'); }} />)}</div>
        <div className="lbl mt-1">box: X,Y,Z · cylinder/cone: bán kính, cao · sphere: bán kính · plane: R,D · line: dài</div></div>}
      {o.kind !== 'group' && <div className="sec"><h4>Màu</h4><input type="color" value={o.color ?? '#6d8fc7'} onChange={(e) => actions.patch(o.id, { color: e.target.value }, 'Đổi màu')} /></div>}
      {def && dev && <div className="sec" data-testid="device-panel"><h4>Thiết bị: {def.name}</h4>
        {def.joints.map((j) => <div key={j.id} className="lbl" data-testid={`joint-${j.id}`}>{j.name}: {(dev.resolvedJoints()[j.id] ?? 0).toFixed(2)} {j.type === 'prismatic' || (j.type === 'mimic') ? 'mm' : '°'}{j.limits ? ` [${j.limits.min}, ${j.limits.max}]` : ''}</div>)}
        <div className="flex flex-wrap gap-1 mt-1">{def.actions.map((a) => <button key={a.id} className="btn" data-testid={`action-${a.id}`} onClick={() => { const h = dev.start(a.id, {}); if (h.status === 'error') alert(h.error); }}>{a.name}</button>)}<button className="btn" onClick={() => dev.cancel()}>Hủy</button></div>
        {def.actions.some((a) => a.params.some((p) => p.name === 'value')) && <ParamAction dev={dev} def={def} />}</div>}
      <div className="sec lbl">{void objRefs}{void Box3}Gizmo: dùng thanh công cụ (Move/Rotate/Scale). Phím tắt: W/E/R, Del, Ctrl+Z/Y, Ctrl+D, F.</div>
    </div>
  );
}
function ParamAction({ dev, def }: { dev: NonNullable<ReturnType<typeof devices.get>>; def: import('@iss/device-engine').DeviceDefinition }) {
  const [v, setV] = useState(0);
  return <div className="flex gap-1 mt-1"><input className="inp" type="number" value={v} onChange={(e) => setV(Number(e.target.value))} />{def.actions.filter((a) => a.params.some((p) => p.name === 'value')).map((a) => <button key={a.id} className="btn" onClick={() => { const h = dev.start(a.id, { value: v }); if (h.status === 'error') alert(h.error); }}>{a.name}</button>)}</div>;
}
