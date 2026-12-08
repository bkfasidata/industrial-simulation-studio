import { Eye, EyeOff, Lock, Unlock, ChevronUp, ChevronDown, Group as GroupIcon, Ungroup, Copy, Trash2 } from 'lucide-react';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { useShallow } from 'zustand/react/shallow';
import { actions, childrenOf, useStore } from '../state/store';
import { objRefs } from './viewApi';

function Row({ id, depth }: { id: string; depth: number }) {
  const o = useStore((s) => s.objects[id]); const sel = useStore((s) => s.selection.includes(id));
  const kids = useStore(useShallow((s) => s.order.filter((c) => s.objects[c]?.parentId === id)));
  if (!o) return null;
  return (<>
    <div className={`flex items-center gap-1 px-1 h-6 ${sel ? 'bg-accent/30' : 'hover:bg-panel'}`} style={{ paddingLeft: 4 + depth * 12 }} data-testid="tree-row" draggable
      onDragStart={(e) => e.dataTransfer.setData('text/obj', id)}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); const src = e.dataTransfer.getData('text/obj'); if (src && src !== id) reparentKeepWorld(src, id); }}
      onClick={(e) => actions.select(e.shiftKey ? [...new Set([...useStore.getState().selection, id])] : [id])}
      onDoubleClick={() => { const n = prompt('Tên mới', o.name); if (n) actions.rename(id, n); }}>
      <span className="truncate flex-1" style={{ opacity: o.visible ? 1 : 0.4 }}>{o.name} <span className="lbl">{o.kind}</span></span>
      <button title="Lên" onClick={(e) => { e.stopPropagation(); actions.moveInOrder(id, -1); }}><ChevronUp size={12} /></button>
      <button title="Xuống" onClick={(e) => { e.stopPropagation(); actions.moveInOrder(id, 1); }}><ChevronDown size={12} /></button>
      <button title="Ẩn/hiện" onClick={(e) => { e.stopPropagation(); actions.toggle(id, 'visible'); }}>{o.visible ? <Eye size={12} /> : <EyeOff size={12} />}</button>
      <button title="Khóa" onClick={(e) => { e.stopPropagation(); actions.toggle(id, 'locked'); }}>{o.locked ? <Lock size={12} /> : <Unlock size={12} />}</button>
    </div>
    {kids.map((k) => <Row key={k} id={k} depth={depth + 1} />)}
  </>);
}

/** Reparent keeping the world transform, computed from live three.js world matrices. */
export function reparentKeepWorld(id: string, parentId: string | null) {
  const o = objRefs.get(id); const p = parentId ? objRefs.get(parentId) : null;
  if (!o) return actions.reparent(id, parentId);
  o.updateWorldMatrix(true, false); p?.updateWorldMatrix(true, false);
  const local = new Matrix4().copy(o.matrixWorld); if (p) local.premultiply(new Matrix4().copy(p.matrixWorld).invert());
  const pos = new Vector3(), q = new Quaternion(), sc = new Vector3(); local.decompose(pos, q, sc);
  actions.reparent(id, parentId, { position: pos.toArray() as [number, number, number], rotation: [q.x, q.y, q.z, q.w], scale: sc.toArray() as [number, number, number] });
}

export function SceneTreePanel() {
  const roots = useStore(useShallow((s) => s.order.filter((i) => s.objects[i]?.parentId === null)));
  const n = useStore((s) => s.selection.length);
  void childrenOf;
  return (
    <div className="flex flex-col h-full" data-testid="scene-tree">
      <div className="flex gap-1 p-1 border-b border-line flex-wrap">
        <button className="btn" title="Group" disabled={n < 2} onClick={actions.group} data-testid="btn-group"><GroupIcon size={12} /></button>
        <button className="btn" title="Ungroup" onClick={actions.ungroup} data-testid="btn-ungroup"><Ungroup size={12} /></button>
        <button className="btn" title="Nhân bản" disabled={!n} onClick={actions.duplicateSelected} data-testid="btn-dup"><Copy size={12} /></button>
        <button className="btn" title="Xóa" disabled={!n} onClick={actions.removeSelected} data-testid="btn-delete"><Trash2 size={12} /></button>
      </div>
      <div className="scroll flex-1" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const src = e.dataTransfer.getData('text/obj'); if (src) reparentKeepWorld(src, null); }}>
        {roots.map((r) => <Row key={r} id={r} depth={0} />)}
        {!roots.length && <div className="p-2 lbl">Scene trống. Thêm đối tượng từ Thư viện. Kéo thả một dòng lên dòng khác để đặt quan hệ cha–con.</div>}
      </div>
    </div>
  );
}
