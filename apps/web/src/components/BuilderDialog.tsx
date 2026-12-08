import { useState } from 'react';
import { logger } from '@iss/core';
import { createCylinderDefinition, createGripperDefinition, createLinearSlideDefinition, createRotaryDefinition, validateDefinition, type DeviceDefinition } from '@iss/device-engine';
import { newId } from '@iss/core';
import { actions, useStore } from '../state/store';

/** Visual builder (Phase 1): template-driven, produces a validated Device Definition saved in the project library. */
export function BuilderDialog({ onClose }: { onClose: () => void }) {
  const assets = useStore((s) => s.assets);
  const [tpl, setTpl] = useState<'cylinder' | 'linear' | 'rotary' | 'gripper'>('cylinder');
  const [name, setName] = useState('Xi lanh 80mm'); const [stroke, setStroke] = useState(80); const [body, setBody] = useState(''); const [rod, setRod] = useState('');
  const [issues, setIssues] = useState<string[]>([]);
  const save = () => {
    const id = newId('def'); let def: DeviceDefinition;
    if (tpl === 'cylinder') def = createCylinderDefinition({ id, name, strokeMm: stroke, bodyAssetId: body || undefined, rodAssetId: rod || undefined });
    else if (tpl === 'linear') def = { ...createLinearSlideDefinition(id, stroke), name };
    else if (tpl === 'rotary') def = { ...createRotaryDefinition(id), name };
    else def = { ...createGripperDefinition(id, stroke), name };
    const v = validateDefinition(def);
    if (!v.ok) { setIssues(v.issues.map((i) => `${i.path}: ${i.message}`)); return; }
    actions.addDeviceDef(v.def); logger.info('builder', `Đã lưu thiết bị "${name}" vào thư viện`); onClose();
  };
  return (
    <div className="fixed inset-0 bg-black/50 grid place-items-center z-50" data-testid="builder">
      <div className="bg-panel border border-line rounded p-3 w-[420px]">
        <h3 className="font-semibold mb-2">Device Builder</h3>
        <div className="lbl">Template</div>
        <select className="inp mb-2" data-testid="builder-template" value={tpl} onChange={(e) => setTpl(e.target.value as typeof tpl)}><option value="cylinder">Xi lanh khí nén (thân + cần piston)</option><option value="linear">Cơ cấu trượt thẳng</option><option value="rotary">Cơ cấu quay</option><option value="gripper">Tay kẹp đơn giản</option></select>
        <div className="lbl">Tên</div><input className="inp mb-2" data-testid="builder-name" value={name} onChange={(e) => setName(e.target.value)} />
        <div className="lbl">Hành trình / độ mở (mm)</div><input className="inp mb-2" data-testid="builder-stroke" type="number" value={stroke} onChange={(e) => setStroke(Number(e.target.value))} />
        {tpl === 'cylinder' && <>
          <div className="lbl">Model thân (asset) — trống = hình hộp kiểm thử</div><select className="inp mb-2" value={body} onChange={(e) => setBody(e.target.value)}><option value="">(primitive kiểm thử)</option>{assets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
          <div className="lbl">Model cần piston (asset)</div><select className="inp mb-2" value={rod} onChange={(e) => setRod(e.target.value)}><option value="">(primitive kiểm thử)</option>{assets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
          <div className="lbl mb-2">Khớp trượt (prismatic) dọc trục +X của thân, hành trình 0…{stroke} mm; hành động Extend/Retract được tạo tự động. Mô hình thật cần đặt gốc tại mặt đầu thân, trục piston dọc +X (xem DEVICE_BUILDER_GUIDE.md).</div></>}
        {issues.length > 0 && <ul className="text-red-400 mb-2">{issues.map((i) => <li key={i}>{i}</li>)}</ul>}
        <div className="flex justify-end gap-1"><button className="btn" onClick={onClose}>Hủy</button><button className="btn btn-on" data-testid="builder-save" onClick={save}>Lưu vào thư viện</button></div>
      </div></div>
  );
}
