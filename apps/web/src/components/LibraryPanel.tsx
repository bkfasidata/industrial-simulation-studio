import { useRef, useState } from 'react';
import { Box, Cylinder, Circle, Square, Triangle, Minus, Axis3d, Crosshair, Upload, Bot, Wrench } from 'lucide-react';
import { logger } from '@iss/core';
import { quat } from '@iss/core';
import { actions, useStore } from '../state/store';
import { importAssetFile } from '../state/assets';
import { MG400_DEF_ID } from '../state/sim';
import { PackageLibrary } from './PackageLibrary';
import { createConveyorDefinition, createCylinderDefinition, createProductSourceDefinition, createSensorDefinition, createWorkcellGripperDefinition, type DeviceDefinition } from '@iss/device-engine';
import type { SceneObjectData } from '@iss/project-manager';

type Shape = NonNullable<SceneObjectData['primitive']>['shape'];
const PRIMS: { label: string; shape?: Shape; kind?: 'frame' | 'reference-point'; size: number[]; icon: JSX.Element }[] = [
  { label: 'Box', shape: 'box', size: [100, 100, 100], icon: <Box size={14} /> },
  { label: 'Cylinder', shape: 'cylinder', size: [50, 100], icon: <Cylinder size={14} /> },
  { label: 'Sphere', shape: 'sphere', size: [50], icon: <Circle size={14} /> },
  { label: 'Plane', shape: 'plane', size: [300, 300], icon: <Square size={14} /> },
  { label: 'Cone', shape: 'cone', size: [50, 100], icon: <Triangle size={14} /> },
  { label: 'Line', shape: 'line', size: [300], icon: <Minus size={14} /> },
  { label: 'Coordinate Frame', kind: 'frame', size: [100], icon: <Axis3d size={14} /> },
  { label: 'Reference Point', kind: 'reference-point', size: [5], icon: <Crosshair size={14} /> },
];
const idq = quat.identity();

export function addPrimitive(p: (typeof PRIMS)[number]) {
  const z = p.shape === 'box' ? p.size[2]! / 2 : p.shape === 'cylinder' || p.shape === 'cone' ? p.size[1]! / 2 : p.shape === 'sphere' ? p.size[0]! : 0;
  actions.addObject({ name: p.label, kind: p.kind ?? 'primitive', primitive: p.shape ? { shape: p.shape, size: p.size } : p.kind === 'frame' ? { shape: 'line', size: p.size } : undefined, position: [0, 0, z], rotation: idq });
}
export function addRobot() {
  const n = Object.values(useStore.getState().objects).filter((o) => o.device?.definitionId === MG400_DEF_ID).length;
  actions.addObject({ name: `MG400 ${n + 1}`, kind: 'device', position: [n * 600, 0, 0], device: { definitionId: MG400_DEF_ID, jointValues: {}, robotJoints: [0, 0, 0, 0] } });
}

const TEMPLATES: { id: string; label: string; make: () => DeviceDefinition }[] = [
  { id: 'tpl_conveyor', label: 'Băng tải', make: () => createConveyorDefinition({ id: 'tpl_conveyor', lengthMm: 300, widthMm: 100, heightMm: 175 }) },
  { id: 'tpl_sensor', label: 'Cảm biến (vùng phát hiện)', make: () => createSensorDefinition({ id: 'tpl_sensor', zoneMm: [20, 20, 30] }) },
  { id: 'tpl_gripper', label: 'Tay kẹp (2 ngón)', make: () => createWorkcellGripperDefinition({ id: 'tpl_gripper', tipZ: -20 }) },
  { id: 'tpl_vacuum', label: 'Giác hút chân không', make: () => createWorkcellGripperDefinition({ id: 'tpl_vacuum', vacuum: true, tipZ: -20 }) },
  { id: 'tpl_cylinder', label: 'Xi lanh khí nén 80 mm', make: () => createCylinderDefinition({ id: 'tpl_cylinder', name: 'Xi lanh 80', strokeMm: 80 }) },
  { id: 'tpl_source', label: 'Nguồn sản phẩm (Spawn)', make: () => createProductSourceDefinition({ id: 'tpl_source' }) },
];
export function addTemplateDevice(id: string) {
  const t = TEMPLATES.find((x) => x.id === id)!; const st = useStore.getState(); const def = st.deviceDefs.find((d) => d.id === id) ?? t.make();
  if (!st.deviceDefs.some((d) => d.id === id)) actions.addDeviceDef(def);
  const n = Object.values(useStore.getState().objects).filter((o) => o.device?.definitionId === id).length;
  actions.addObject({ name: `${def.name}${n ? ' ' + (n + 1) : ''}`, kind: 'device', rotation: idq, position: [300 + n * 120, -300, 0], device: { definitionId: id, jointValues: {} } });
}
export function LibraryPanel({ openBuilder }: { openBuilder: () => void }) {
  const [q, setQ] = useState(''); const fileRef = useRef<HTMLInputElement>(null); const [msg, setMsg] = useState('');
  const assets = useStore((s) => s.assets); const defs = useStore((s) => s.deviceDefs);
  const match = (s: string) => s.toLowerCase().includes(q.toLowerCase());
  const doImport = async (files: FileList | File[]) => { for (const f of Array.from(files)) { const r = await importAssetFile(f); setMsg(r.ok ? `Đã nhập ${f.name}` : r.error); } };
  return (
    <div className="scroll" data-testid="library" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void doImport(e.dataTransfer.files); }}>
      <div className="sec"><input className="inp" placeholder="Tìm kiếm thiết bị / tài nguyên…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="sec"><h4>Hình học cơ bản</h4><div className="grid grid-cols-2 gap-1">{PRIMS.filter((p) => match(p.label)).map((p) => <button key={p.label} className="btn" onClick={() => addPrimitive(p)}>{p.icon}{p.label}</button>)}</div></div>
      <PackageLibrary />
      <div className="sec"><h4>Thiết bị</h4>
        {match('robot dobot mg400') && <button className="btn w-full mb-1" data-testid="add-mg400" onClick={addRobot}><Bot size={14} />Robot DOBOT MG400 (URDF chính thức)</button>}
        {defs.filter((d) => match(d.name)).map((d) => <button key={d.id} className="btn w-full mb-1" onClick={() => actions.addObject({ name: d.name, kind: 'device', rotation: idq, position: [0, 0, 0], device: { definitionId: d.id, jointValues: {} } })}><Wrench size={14} />{d.name} <span className="lbl">({d.type})</span></button>)}
        {TEMPLATES.filter((t) => match(t.label)).map((t) => <button key={t.id} className="btn w-full mb-1" data-testid={`add-${t.id}`} onClick={() => addTemplateDevice(t.id)}><Wrench size={14} />{t.label}</button>)}
        <button className="btn w-full mb-1" data-testid="add-product" onClick={() => actions.addObject({ name: 'Sản phẩm', kind: 'primitive', primitive: { shape: 'box', size: [40, 40, 30] }, position: [300, 0, 15], rotation: idq, product: { graspable: true }, color: '#d04a3a' })}><Box size={14} />Sản phẩm (graspable)</button>
        <button className="btn w-full" data-testid="open-builder" onClick={openBuilder}><Wrench size={14} />Device Builder…</button></div>
      <div className="sec"><h4>Tài nguyên (asset)</h4>
        <button className="btn w-full mb-1" onClick={() => fileRef.current?.click()}><Upload size={14} />Nhập model (GLB/GLTF/STL/OBJ)</button>
        <input ref={fileRef} data-testid="asset-file" type="file" accept=".glb,.gltf,.stl,.obj" multiple hidden onChange={(e) => e.target.files && void doImport(e.target.files)} />
        <div className="flex gap-1 mb-1"><button className="btn flex-1" data-testid="open-step" onClick={() => useStore.setState({ dialogReq: 'step' })}>Nhập STEP…</button><button className="btn flex-1" data-testid="open-urdf" onClick={() => useStore.setState({ dialogReq: 'urdf' })}>Nhập URDF…</button></div>
        <div className="lbl mb-1">Hoặc kéo-thả file vào panel này.</div>
        {msg && <div className="text-[11px] mb-1" data-testid="import-msg">{msg}</div>}
        {assets.filter((a) => match(a.name + a.category)).map((a) => (
          <div key={a.id} className="flex items-center justify-between gap-1 mb-1" data-testid="asset-row">
            <span className="truncate" title={a.fileName}>{a.name} <span className="lbl">{a.format.toUpperCase()} v{a.version}</span></span>
            <button className="btn" onClick={() => actions.addObject({ name: a.name, kind: 'asset', assetId: a.id, rotation: idq, position: [0, 0, 0] })}>+ Instance</button>
          </div>))}
        {!assets.length && <div className="lbl">Chưa có asset. Nhập file để bắt đầu.</div>}</div>
      <div className="sec lbl">Đơn vị: mm · độ · giây. Hệ trục: Z hướng lên.</div>
    </div>
  );
}
void logger;
