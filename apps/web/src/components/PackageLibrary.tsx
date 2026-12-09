import { useRef, useState } from 'react';
import { Upload, Package, Trash2, Rocket } from 'lucide-react';
import { actions, useStore } from '../state/store';
import { addPackageInstance, importPackageFile, removeFromLibrary, usePackageLib, type ImportReport } from '../state/packages';
import { openDemo, demoReady } from '../state/demo';
import { surfaceZ } from '../state/placement';

export const PKG_DRAG = 'application/x-iss-package';
/** Library of imported device packages: import from a file, see the validation report, add instances to the Space (button or drag & drop). */
export function PackageLibrary() {
  const items = usePackageLib((s) => s.items); const reports = usePackageLib((s) => s.reports); const file = useRef<HTMLInputElement>(null); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState('');
  const used = useStore((s) => s.packages); const demo = demoReady(items);
  const doImport = async (fs: FileList | File[]) => { setBusy(true); for (const f of Array.from(fs)) await importPackageFile(f); setBusy(false); };
  return (
    <div className="sec" data-testid="pkg-library"><h4>Thiết bị theo gói (ISS Package)</h4>
      <button className="btn w-full mb-1" data-testid="pkg-import" disabled={busy} onClick={() => file.current?.click()}><Upload size={14} />Nhập thiết bị… (.issrobot / .isssensor / .zip)</button>
      <input ref={file} type="file" hidden multiple accept=".issrobot,.isssensor,.isstool,.issactuator,.isstransport,.zip" data-testid="pkg-file" onChange={(e) => { if (e.target.files) void doImport(e.target.files); e.target.value = ''; }} />
      {reports.slice(0, 4).map((r, i) => <Report key={i} r={r} />)}
      {items.map((p) => (
        <div key={p.key} className="flex items-center gap-1 mb-1 border border-line rounded p-1" data-testid="pkg-item" data-key={p.key} draggable onDragStart={(e) => { e.dataTransfer.setData(PKG_DRAG, p.key); e.dataTransfer.effectAllowed = 'copy'; }}>
          <Package size={14} /><span className="flex-1 truncate" title={p.key}>{[p.manifest.manufacturer, p.manifest.model].filter(Boolean).join(' ') || p.manifest.packageId} <span className="lbl">{p.manifest.kind} v{p.manifest.packageVersion}</span></span>
          <button className="btn" data-testid="pkg-add" onClick={() => { const at: [number, number, number] = [0, 0, 0]; const n = Object.values(useStore.getState().objects).length; at[0] = n * 120; at[1] = 0; at[2] = surfaceZ(at[0], at[1]).z; setMsg(addPackageInstance(p.key, at) ? '' : 'Không thêm được'); }}>+ Space</button>
          <button className="btn" title="Xóa khỏi thư viện" disabled={used.some((u) => u.key === p.key)} onClick={() => void removeFromLibrary(p.key)}><Trash2 size={11} /></button></div>))}
      {!items.length && <div className="lbl">Chưa có thiết bị nào. Nhập file gói để bắt đầu.</div>}
      <button className="btn w-full mt-1" data-testid="open-demo" disabled={!demo} title={demo ? '' : 'Cần nhập đủ DOBOT MG400, DOBOT CR3 và cảm biến OMRON E3Z-LS61'} onClick={() => { const e = openDemo(items); setMsg(e ?? ''); void actions; }}><Rocket size={14} />Tạo demo 2 robot + cảm biến</button>
      {msg && <div className="text-amber-400 text-[11px]" data-testid="pkg-msg">{msg}</div>}
    </div>
  );
}
function Report({ r }: { r: ImportReport }) {
  return (
    <div className={`border rounded p-1 mb-1 text-[11px] ${r.ok ? 'border-green-700' : 'border-red-700'}`} data-testid={r.ok ? 'pkg-report-ok' : 'pkg-report-fail'}>
      <b>{r.ok ? '✔ ' : '✖ '}{r.fileName}</b>
      {r.summary?.map((s, i) => <div key={i} className="lbl">{s}</div>)}
      {r.errors.map((e, i) => <div key={i} className="text-red-400" data-testid="pkg-error">{e.code}: {e.message}{e.path ? ` (${e.path})` : ''}</div>)}
      {r.warnings.map((e, i) => <div key={i} className="text-amber-400">{e.code}: {e.message}</div>)}
    </div>
  );
}
