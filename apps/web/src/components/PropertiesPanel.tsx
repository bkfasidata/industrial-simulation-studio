import { useState } from 'react';
import { quat, type Vec3 } from '@iss/core';
import { Box3 } from 'three';
import { actions, useStore } from '../state/store';
import { devices, robots, startManual, useSim } from '../state/sim';
import { objRefs, worldBox } from './viewApi';
import { ensureHull } from '../state/assets';

function Num({ v, onChange, step = 1, testid }: { v: number; onChange: (n: number) => void; step?: number; testid?: string }) {
  const [t, setT] = useState<string | null>(null);
  return <input data-testid={testid} className="inp" type="number" step={step} value={t ?? Number(v.toFixed(4))}
    onFocus={() => setT(String(Number(v.toFixed(4))))} onChange={(e) => setT(e.target.value)}
    onBlur={() => { if (t !== null && t !== '' && isFinite(Number(t))) onChange(Number(t)); setT(null); }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />;
}
const Row3 = ({ label, v, set, step, id }: { label: string; v: Vec3; set: (v: Vec3) => void; step?: number; id: string }) => (
  <div className="mb-1"><div className="lbl">{label}</div><div className="grid grid-cols-3 gap-1">{[0, 1, 2].map((i) => <Num key={i} testid={`${id}-${'xyz'[i]}`} v={v[i]!} step={step} onChange={(n) => { const c: Vec3 = [...v]; c[i] = n; set(c); }} />)}</div></div>
);

import { AttachPanel } from './AttachPanel';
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
      <AttachPanel id={o.id} />
      {o.primitive && o.kind === 'primitive' && <div className="sec"><h4>Kích thước ({o.primitive.shape})</h4>
        <div className="grid grid-cols-3 gap-1">{o.primitive.size.map((v, i) => <Num key={i} v={v} onChange={(n) => { if (n <= 0) return; const size = [...o.primitive!.size]; size[i] = n; actions.patch(o.id, { primitive: { ...o.primitive!, size } }, 'Đổi kích thước'); }} />)}</div>
        <div className="lbl mt-1">box: X,Y,Z · cylinder/cone: bán kính, cao · sphere: bán kính · plane: R,D · line: dài</div></div>}
      {o.kind !== 'group' && <div className="sec"><h4>Màu</h4><input type="color" value={o.color ?? '#6d8fc7'} onChange={(e) => actions.patch(o.id, { color: e.target.value }, 'Đổi màu')} /></div>}
      {def && dev && <div className="sec" data-testid="device-panel"><h4>Thiết bị: {def.name}</h4>
        {def.joints.map((j) => <div key={j.id} className="lbl" data-testid={`joint-${j.id}`}>{j.name}: {(dev.resolvedJoints()[j.id] ?? 0).toFixed(2)} {j.type === 'prismatic' || (j.type === 'mimic') ? 'mm' : '°'}{j.limits ? ` [${j.limits.min}, ${j.limits.max}]` : ''}</div>)}
        <div className="flex flex-wrap gap-1 mt-1">{def.actions.map((a) => <button key={a.id} className="btn" data-testid={`action-${a.id}`} onClick={() => { const e = startManual(o.id, a.id); if (e) alert(e); }}>{a.name}</button>)}<button className="btn" onClick={() => dev.cancel()}>Hủy</button></div>
        {def.actions.some((a) => a.params.some((p) => p.name === 'value')) && <ParamAction id={o.id} def={def} />}</div>}
      {o.kind === 'primitive' && <div className="sec"><label><input type="checkbox" data-testid="prop-product" checked={!!o.product} onChange={() => actions.patch(o.id, { product: o.product ? undefined : { graspable: true } }, 'Đánh dấu sản phẩm')} /> Sản phẩm (gắp được / băng tải vận chuyển / cảm biến phát hiện)</label></div>}
      {(o.kind === 'asset' || (o.kind === 'primitive' && !o.product)) && <ColliderSettings id={o.id} />}
      {def && o.device && <DeviceParams objId={o.id} def={def} params={o.device.params} />}
      <div className="sec lbl">{void objRefs}{void Box3}Gizmo: dùng thanh công cụ (Move/Rotate/Scale). Phím tắt: W/E/R, Del, Ctrl+Z/Y, Ctrl+D, F.</div>
    </div>
  );
}
/** Which simple shape stands for this object in collision checks (visual meshes are never used directly). */
function ColliderSettings({ id }: { id: string }) {
  const o = useStore((s) => s.objects[id])!; const show = useStore((s) => s.layers.colliders); const [msg, setMsg] = useState('');
  const choose = async (type: 'box' | 'hull' | 'none') => {
    setMsg('');
    if (type === 'hull' && o.assetId) { setMsg('Đang tính bao lồi…'); if (!(await ensureHull(o.assetId))) { setMsg('Không tính được bao lồi cho mô hình này — giữ hộp bao.'); return; } setMsg(''); }
    actions.patch(id, { collider: { type } }, 'Đổi collider');
  };
  return <div className="sec"><h4>Va chạm</h4>
    <label className="block mb-1">Collider <select className="inp" data-testid="prop-collider" value={o.collider?.type ?? 'box'} onChange={(e) => void choose(e.target.value as 'box' | 'hull' | 'none')}>
      <option value="box">{o.kind === 'asset' ? 'Hộp bao (mặc định)' : 'Theo hình cơ bản (mặc định)'}</option>{o.kind === 'asset' && <option value="hull">Bao lồi (convex hull)</option>}<option value="none">Không tham gia va chạm</option></select></label>
    <label><input type="checkbox" data-testid="prop-show-colliders" checked={show} onChange={(e) => actions.setLayers({ colliders: e.target.checked })} /> Hiện collider trong 3D</label>
    {o.kind === 'asset' && <div className="lbl">Hộp bao / bao lồi bao cả phần rỗng của mô hình. Với cụm lắp ráp, hãy nhập mỗi component thành một asset.</div>}
    {msg && <div className="lbl">{msg}</div>}</div>;
}
function ParamAction({ id, def }: { id: string; def: import('@iss/device-engine').DeviceDefinition }) {
  const [v, setV] = useState(0);
  return <div className="flex gap-1 mt-1"><input className="inp" type="number" value={v} onChange={(e) => setV(Number(e.target.value))} />{def.actions.filter((a) => a.params.some((p) => p.name === 'value')).map((a) => <button key={a.id} className="btn" onClick={() => { const e = startManual(id, a.id, { value: v }); if (e) alert(e); }}>{a.name}</button>)}</div>;
}

/** Per-instance device parameters (override the definition's defaults). Gripper mount = which robot carries it. */
function DeviceParams({ objId, def, params }: { objId: string; def: import('@iss/device-engine').DeviceDefinition; params?: Record<string, number | string | boolean> }) {
  const objs = useStore((s) => s.objects);
  const set = (k: string, v: number | string | boolean) => { const o = useStore.getState().objects[objId]!; actions.patch(objId, { device: { ...o.device!, params: { ...(o.device!.params ?? {}), [k]: v } } }, 'Đổi tham số thiết bị'); };
  const entries = Object.entries(def.parameters).filter(([k]) => k !== 'mountRobot');
  const robotIds = [...robots.keys()];
  return <div className="sec" data-testid="device-params"><h4>Tham số thiết bị</h4>
    {def.type === 'gripper' && <label className="block mb-1">Gắn vào robot <select className="inp" data-testid="param-mount" value={String(params?.mountRobot ?? def.parameters.mountRobot ?? '')} onChange={(e) => set('mountRobot', e.target.value)}><option value="">(tự chọn robot đầu tiên)</option>{robotIds.map((r) => <option key={r} value={r}>{objs[r]?.name ?? r}</option>)}</select></label>}
    {entries.map(([k, dv]) => { const cur = params?.[k] ?? dv; return <label key={k} className="flex items-center gap-1 mb-1"><span className="w-24 truncate" title={k}>{k}</span>{typeof dv === 'boolean' ? <input type="checkbox" checked={!!cur} onChange={(e) => set(k, e.target.checked)} /> : typeof dv === 'number' ? <input className="inp" type="number" value={Number(cur)} onChange={(e) => set(k, Number(e.target.value))} /> : <input className="inp" value={String(cur)} onChange={(e) => set(k, e.target.value)} />}</label>; })}
  </div>;
}
