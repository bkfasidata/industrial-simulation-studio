import { useState } from 'react';
import { quat } from '@iss/core';
import { actions, useStore } from '../state/store';
import { snapToSurface } from '../state/placement';

/** Smart Snap to the floor / table under the object, and mechanical attachment to a named frame of another object (it follows that frame, also while the parent moves). */
export function AttachPanel({ id }: { id: string }) {
  const o = useStore((s) => s.objects[id]); const objects = useStore((s) => s.objects); const pkgs = useStore((s) => s.packages); const [msg, setMsg] = useState('');
  const att = o?.attachment; const [parent, setParent] = useState(att?.parentId ?? ''); const [pf, setPf] = useState(att?.parentFrameId ?? ''); const [cf, setCf] = useState(att?.childFrameId ?? '');
  const [off, setOff] = useState<number[]>([...(att?.offset.position ?? [0, 0, 0]), quat.toEulerDeg((att?.offset.rotation ?? [0, 0, 0, 1]) as [number, number, number, number])[2]!]);
  if (!o) return null;
  const frames = (objId: string) => { const k = objects[objId]?.device?.definitionId; return (pkgs.find((p) => p.key === k)?.device as unknown as { frames: { id: string; role: string }[] } | undefined)?.frames ?? []; };
  const candidates = Object.values(objects).filter((x) => x.id !== id && x.kind === 'device' && frames(x.id).length > 0);
  const apply = () => {
    if (!parent) return setMsg('Chọn đối tượng cha'); const n = off.map(Number); if (n.some((v) => !Number.isFinite(v))) return setMsg('Offset không hợp lệ');
    // no cycles: the parent must not (indirectly) be attached to this object
    for (let c: string | undefined = parent, g = 0; c && g < 32; g++) { if (c === id) return setMsg('Gắn như vậy tạo vòng lặp cha-con'); c = objects[c]?.attachment?.parentId; }
    actions.patch(id, { parentId: null, attachment: { parentId: parent, ...(pf ? { parentFrameId: pf } : {}), ...(cf ? { childFrameId: cf } : {}), offset: { position: [n[0]!, n[1]!, n[2]!], rotation: quat.fromEulerDeg([0, 0, n[3]!]) } } }, 'Gắn cơ khí'); setMsg('✔ Đã gắn');
  };
  const field = (i: number, label: string) => <label className="lbl">{label}<input className="inp" type="number" data-testid={`att-off-${i}`} value={off[i]} onChange={(e) => { const v = [...off]; v[i] = Number(e.target.value); setOff(v); }} /></label>;
  return (
    <div className="sec" data-testid="attach-panel"><h4>Đặt vị trí thông minh &amp; gắn cơ khí</h4>
      <button className="btn mr-1" data-testid="snap-surface" onClick={() => setMsg(snapToSurface(id))}>Snap xuống sàn / mặt bàn</button>
      {att && <button className="btn" data-testid="att-detach" onClick={() => { actions.patch(id, { attachment: undefined }, 'Gỡ gắn cơ khí'); setMsg('Đã gỡ'); }}>Gỡ gắn</button>}
      <div className="mt-1"><label className="lbl">Gắn vào <select className="inp" data-testid="att-parent" value={parent} onChange={(e) => { setParent(e.target.value); setPf(''); }}><option value="">(không)</option>{candidates.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className="lbl">Frame của cha <select className="inp" data-testid="att-pframe" value={pf} onChange={(e) => setPf(e.target.value)}><option value="">(gốc đối tượng)</option>{frames(parent).map((f) => <option key={f.id} value={f.id}>{f.id} — {f.role}</option>)}</select></label>
        {frames(id).length > 0 && <label className="lbl">Frame của con <select className="inp" data-testid="att-cframe" value={cf} onChange={(e) => setCf(e.target.value)}><option value="">(gốc đối tượng)</option>{frames(id).map((f) => <option key={f.id} value={f.id}>{f.id} — {f.role}</option>)}</select></label>}
        <div className="grid grid-cols-4 gap-1">{field(0, 'X mm')}{field(1, 'Y mm')}{field(2, 'Z mm')}{field(3, 'Yaw °')}</div>
        <button className="btn mt-1" data-testid="att-apply" onClick={apply}>Gắn</button></div>
      {att && <div className="lbl mt-1" data-testid="att-state">Đang gắn vào {objects[att.parentId]?.name ?? att.parentId}{att.parentFrameId ? ` / ${att.parentFrameId}` : ''}. Giới hạn: collider tĩnh của vật được gắn không đi theo (chỉ hiển thị và hệ tọa độ thiết bị).</div>}
      {msg && <div className="lbl" data-testid="att-msg">{msg}</div>}
    </div>
  );
}
