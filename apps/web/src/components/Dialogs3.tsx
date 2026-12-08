import { useEffect, useMemo, useRef, useState } from 'react';
import { BufferAttribute, BufferGeometry, Group, Mesh, MeshStandardMaterial } from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { logger } from '@iss/core';
import { exportDobotPython, type PostOptions, type PostResult } from '@iss/program-runtime';
import { parseUrdf, meshesUnder, type CadModel, type CadNode, type MeshQuality } from '@iss/cad-import';
import { actions, useStore } from '../state/store';
import { addAssetFromBytes } from '../state/assets';
import { compileAll, robots, sim } from '../state/sim';

const Modal = ({ title, onClose, children, testId, wide }: { title: string; onClose: () => void; children: React.ReactNode; testId: string; wide?: boolean }) => (
  <div className="fixed inset-0 bg-black/50 grid place-items-center z-50" data-testid={testId}><div className={`bg-panel border border-line rounded p-3 max-h-[88vh] overflow-auto ${wide ? 'w-[820px]' : 'w-[560px]'} max-w-[96vw]`}><div className="flex justify-between mb-2"><h3 className="font-semibold">{title}</h3><button className="btn" onClick={onClose} data-testid={`${testId}-close`}>Đóng</button></div>{children}</div></div>
);

// =============================== STEP import ===============================
const PHASES: Record<string, string> = { checking: 'Kiểm tra file', 'loading-kernel': 'Nạp lõi CAD (WASM)', tessellating: 'Chia lưới (tessellation)', building: 'Dựng mô hình' };
function buildGroup(model: CadModel, nodes: CadNode, chosen: Set<number>): Group | null {
  const mat = new Map<number, MeshStandardMaterial>();
  const make = (n: CadNode): Group | null => {
    const g = new Group(); g.name = n.name;
    for (const mi of n.meshes) { if (!chosen.has(mi)) continue; const m = model.meshes[mi]!; const geo = new BufferGeometry(); geo.setAttribute('position', new BufferAttribute(m.positions, 3)); if (m.normals) geo.setAttribute('normal', new BufferAttribute(m.normals, 3)); geo.setIndex(new BufferAttribute(m.indices, 1)); if (!m.normals) geo.computeVertexNormals();
      let mt = mat.get(mi); if (!mt) { mt = new MeshStandardMaterial({ color: m.color ? [m.color[0], m.color[1], m.color[2]] as unknown as number : 0x9aa7b5, metalness: 0.2, roughness: 0.6 }); if (m.color) mt.color.setRGB(m.color[0], m.color[1], m.color[2]); mat.set(mi, mt); } const mesh = new Mesh(geo, mt); mesh.name = m.name; g.add(mesh); }
    for (const c of n.children) { const k = make(c); if (k) g.add(k); }
    return g.children.length ? g : null;
  };
  return make(nodes);
}
export function StepImportDialog({ onClose }: { onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null); const [quality, setQuality] = useState<MeshQuality>('medium'); const [phase, setPhase] = useState(''); const [err, setErr] = useState(''); const [model, setModel] = useState<CadModel | null>(null);
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set()); const [split, setSplit] = useState(false); const [place, setPlace] = useState(true); const [name, setName] = useState(''); const [done, setDone] = useState(''); const worker = useRef<Worker | null>(null); const [elapsed, setElapsed] = useState(0);
  useEffect(() => () => worker.current?.terminate(), []);
  useEffect(() => { if (!phase || model || err) return; const t0 = performance.now(); const i = setInterval(() => setElapsed((performance.now() - t0) / 1000), 200); return () => clearInterval(i); }, [phase, model, err]);
  const start = async () => {
    if (!file) return; setErr(''); setModel(null); setDone(''); setPhase('checking'); const bytes = new Uint8Array(await file.arrayBuffer()); const w = new Worker(new URL('../workers/step.worker.ts', import.meta.url), { type: 'module' }); worker.current = w;
    w.onmessage = (e) => { const d = e.data; if (d.type === 'phase') setPhase(d.phase); else if (d.type === 'done') { setModel(d.model); setPhase('done'); w.terminate(); } else if (d.type === 'error') { setErr(d.message); setPhase(''); w.terminate(); } };
    w.onerror = (e) => { setErr('Worker lỗi: ' + e.message); setPhase(''); }; w.postMessage({ bytes, quality }, [bytes.buffer]);
  };
  const cancel = () => { worker.current?.terminate(); worker.current = null; setPhase(''); setErr('Đã hủy nhập CAD'); };
  const path = (p: number[]) => p.join('.'); const isOff = (p: number[]) => p.some((_, i) => unchecked.has(path(p.slice(0, i + 1))));
  const toggle = (p: number[]) => { const n = new Set(unchecked); const k = path(p); n.has(k) ? n.delete(k) : n.add(k); setUnchecked(n); };
  const chosenOf = (node: CadNode, p: number[]): number[] => (isOff(p) ? [] : [...node.meshes, ...node.children.flatMap((c, i) => chosenOf(c, [...p, i]))]);
  const render = (n: CadNode, p: number[], depth = 0): JSX.Element => (<div key={path(p)}><label className="flex items-center gap-1" style={{ paddingLeft: depth * 14 }} data-testid="cad-node"><input type="checkbox" checked={!isOff(p)} onChange={() => toggle(p)} />{n.name} <span className="lbl">({meshesUnder(n).length} mesh)</span></label>{n.children.map((c, i) => render(c, [...p, i], depth + 1))}</div>);
  const doImport = async () => {
    if (!model) return; const base = name || file!.name.replace(/\.[^.]+$/, ''); const parts: { label: string; node: CadNode; p: number[] }[] = split ? (model.root.children.length === 1 ? model.root.children[0]!.children.map((c, i) => ({ label: c.name, node: c, p: [0, i] })) : model.root.children.map((c, i) => ({ label: c.name, node: c, p: [i] }))) : [{ label: base, node: model.root, p: [] }];
    let n = 0; for (const part of parts) {
      const chosen = new Set(chosenOf(part.node, part.p)); if (!chosen.size) continue; const g = buildGroup(model, part.node, chosen); if (!g) continue; g.name = part.label;
      const glb = (await new GLTFExporter().parseAsync(g, { binary: true })) as ArrayBuffer; // STEP data is Z-up mm: registered as GLB with explicit mm/Z units
      const r = await addAssetFromBytes(new Uint8Array(glb), `${part.label}.glb`, 'glb', { sourceUnit: 'mm', upAxis: 'Z', category: `CAD · ${base}`, name: split ? `${base} / ${part.label}` : base });
      if (!r.ok) { setErr(r.error); return; } n++; if (place) actions.addObject({ name: r.asset.name, kind: 'asset', assetId: r.asset.id, position: [n * 150, 300, 0], rotation: [0, 0, 0, 1] });
    }
    setDone(`Đã tạo ${n} asset từ "${file!.name}" (đơn vị mm, giữ tên component và màu).`); logger.info('cad', `Nhập STEP ${file!.name}: ${n} asset`);
  };
  const size = model ? model.bbox.max.map((v, i) => v - model.bbox.min[i]!) : null;
  return (
    <Modal title="Nhập CAD (STEP/STP)" onClose={onClose} testId="step-dialog" wide>
      <div className="lbl mb-2">Dùng occt-import-js (OpenCascade WASM, LGPL-2.1). Chạy trong Web Worker; có thể hủy. IGES chưa được bật (chưa kiểm chứng).</div>
      <div className="flex gap-2 items-end flex-wrap"><input type="file" accept=".step,.stp" data-testid="step-file" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setModel(null); setErr(''); setName(''); }} />
        <label>Chất lượng lưới<select className="inp !w-28" data-testid="step-quality" value={quality} onChange={(e) => setQuality(e.target.value as MeshQuality)}><option value="low">Thấp</option><option value="medium">Vừa</option><option value="high">Cao</option></select></label>
        <button className="btn btn-on" data-testid="step-read" disabled={!file || (!!phase && phase !== 'done')} onClick={() => void start()}>Đọc file</button>{phase && phase !== 'done' && <button className="btn" data-testid="step-cancel" onClick={cancel}>Hủy</button>}</div>
      {phase && phase !== 'done' && <div className="mt-2" data-testid="step-progress"><div className="h-2 bg-panel2 rounded"><div className="h-2 bg-accent rounded" style={{ width: `${(['checking', 'loading-kernel', 'tessellating', 'building'].indexOf(phase) + 1) * 25}%` }} /></div>{PHASES[phase] ?? phase} · {elapsed.toFixed(1)} s</div>}
      {err && <div className="text-red-400 mt-2" data-testid="step-error">✖ {err}</div>}
      {model && size && <div className="mt-2" data-testid="step-result"><div>Kích thước: <b data-testid="step-size">{size.map((v) => v.toFixed(1)).join(' × ')} mm</b> · {model.stats.meshes} mesh · {model.stats.triangles} tam giác · {model.stats.withColor} mesh có màu · {model.stats.nodes} node</div>
        <div className="border border-line rounded p-1 my-1 max-h-48 overflow-auto"><b>Component (bỏ chọn để loại)</b>{render(model.root, [])}</div>
        <div className="flex gap-3 flex-wrap items-center"><label>Tên asset <input className="inp !w-48 inline" value={name} placeholder={file?.name.replace(/\.[^.]+$/, '')} onChange={(e) => setName(e.target.value)} /></label><label><input type="checkbox" data-testid="step-split" checked={split} onChange={(e) => setSplit(e.target.checked)} /> Mỗi component cấp 1 là một asset</label><label><input type="checkbox" checked={place} onChange={(e) => setPlace(e.target.checked)} /> Thêm vào scene</label></div>
        <button className="btn btn-on mt-2" data-testid="step-import" onClick={() => void doImport()}>Nhập vào thư viện</button></div>}
      {done && <div className="text-green-400 mt-2" data-testid="step-done">{done}</div>}
    </Modal>
  );
}

// =============================== URDF import ===============================
export function UrdfImportDialog({ onClose }: { onClose: () => void }) {
  const [urdf, setUrdf] = useState<File | null>(null); const [meshFiles, setMeshFiles] = useState<File[]>([]); const [text, setText] = useState(''); const [done, setDone] = useState(''); const [err, setErr] = useState('');
  useEffect(() => { void urdf?.text().then(setText); }, [urdf]);
  const res = useMemo(() => (text ? parseUrdf(text) : null), [text]); const byBase = useMemo(() => new Map(meshFiles.map((f) => [f.name.toLowerCase(), f])), [meshFiles]);
  const refs = res?.meshes.filter((m) => m.kind === 'visual') ?? []; const baseOf = (p: string) => p.split(/[\\/]/).pop()!.toLowerCase(); const missing = [...new Set(refs.map((r) => baseOf(r.file)))].filter((b) => !byBase.has(b));
  const doImport = async () => {
    if (!res?.definition) return; setErr(''); const def = JSON.parse(JSON.stringify(res.definition)) as typeof res.definition; const idByFile = new Map<string, string>(); const unsupported: string[] = [];
    for (const r of refs) { const b = baseOf(r.file); if (idByFile.has(b) || !byBase.has(b)) continue; const f = byBase.get(b)!; const ext = b.split('.').pop()!; const fmt = ext === 'stl' ? 'stl' : ext === 'obj' ? 'obj' : ext === 'glb' ? 'glb' : null; if (!fmt) { unsupported.push(b); continue; }
      const a = await addAssetFromBytes(new Uint8Array(await f.arrayBuffer()), f.name, fmt, { sourceUnit: 'm', upAxis: fmt === 'glb' ? 'Y' : 'Z', category: `URDF · ${res.name}` }); if (a.ok) idByFile.set(b, a.asset.id); }
    for (const p of def.parts) { if (p.model.kind === 'asset' && p.model.assetId.startsWith('pending:')) { const id = idByFile.get(baseOf(p.model.assetId.slice(8))); p.model = id ? { kind: 'asset', assetId: id } : { kind: 'primitive', shape: 'box', size: [30, 30, 30], testResource: true }; } }
    actions.addDeviceDef(def); actions.addObject({ name: res.name, kind: 'device', position: [0, 400, 0], rotation: [0, 0, 0, 1], device: { definitionId: def.id, jointValues: {} } });
    setDone(`Đã nhập "${res.name}": ${res.stats.links} link, ${res.stats.movable} khớp điều khiển, ${res.stats.mimic} mimic. ${idByFile.size} mesh${missing.length ? `, THIẾU ${missing.length} mesh (thay bằng hộp kiểm thử)` : ''}${unsupported.length ? `, định dạng chưa hỗ trợ: ${unsupported.join(', ')}` : ''}.`);
  };
  return (
    <Modal title="Nhập robot / cơ cấu từ URDF" onClose={onClose} testId="urdf-dialog" wide>
      <div className="lbl mb-2">Hiển thị + Joint Jog. Không có IK/MoveL nếu chưa có solver adapter riêng. Mesh phụ thuộc (STL/OBJ/GLB) cần chọn kèm — đường dẫn <code>package://</code> được so khớp theo tên file.</div>
      <div className="grid gap-2"><label>File URDF <input type="file" accept=".urdf,.xml" data-testid="urdf-file" onChange={(e) => { setUrdf(e.target.files?.[0] ?? null); setDone(''); }} /></label>
        <label>Mesh đi kèm (nhiều file) <input type="file" multiple accept=".stl,.obj,.glb,.dae" data-testid="urdf-meshes" onChange={(e) => setMeshFiles(Array.from(e.target.files ?? []))} /></label></div>
      {res && <div className="mt-2" data-testid="urdf-result">
        {res.ok ? <div>✔ <b>{res.name}</b>: {res.stats.links} link · {res.stats.joints} joint · {res.stats.movable} khớp điều khiển · {res.stats.mimic} mimic · {refs.length} mesh visual</div> : <div className="text-red-400">✖ Không nhập được</div>}
        <ul>{res.issues.map((i, k) => <li key={k} className={i.severity === 'error' ? 'text-red-400' : 'text-amber-400'}>{i.severity === 'error' ? '✖' : '⚠'} {i.message}</li>)}</ul>
        <div className="border border-line rounded p-1 my-1" data-testid="urdf-caps"><b>Khả năng:</b> hiển thị ✔ · Joint Jog {res.capabilities.jointJog ? '✔' : '✖'} · IK ✖ · MoveL ✖ · cơ cấu khép kín ✖ — <span className="lbl">{res.capabilities.note}</span></div>
        {missing.length > 0 && <div className="text-amber-400" data-testid="urdf-missing">Thiếu {missing.length} mesh: {missing.join(', ')}</div>}
        {res.ok && <button className="btn btn-on" data-testid="urdf-import" onClick={() => void doImport()}>Nhập vào dự án</button>}</div>}
      {err && <div className="text-red-400">{err}</div>}{done && <div className="text-green-400 mt-2" data-testid="urdf-done">{done}</div>}
    </Modal>
  );
}

// =============================== DOBOT code export ===============================
export function DobotExportDialog({ onClose }: { onClose: () => void }) {
  const robotIds = [...robots.keys()]; const [robot, setRobot] = useState(robotIds[0] ?? ''); const objs = useStore((s) => s.objects); const points = useStore((s) => s.points); const conns = useStore((s) => s.connections);
  const [map, setMap] = useState<Record<string, { doIndex: number; value: 0 | 1 }>>({}); const [toolIndex, setToolIndex] = useState<string>(''); const [ip, setIp] = useState('192.168.1.6'); const [res, setRes] = useState<PostResult | null>(null);
  const run = () => {
    const c = compileAll(); if (!c.ok) { setRes({ code: '', ok: false, issues: c.diagnostics.filter((d) => d.severity === 'error').map((d) => ({ blockId: d.blockId, message: `Lỗi biên dịch: ${d.message}`, severity: 'error' as const })), lineMap: {}, status: 'unverified', unsupportedBlocks: [] }); return; }
    const pts = new Map(points.map((p) => [p.id, { name: p.name, joints: p.joints, cartesian: p.cartesian, deviceId: p.deviceId }])); const wired = new Set(conns.map((x) => x.to));
    const o: PostOptions = { robotId: robot, points: pts, ip, deviceName: (id) => objs[id]?.name ?? id, actionMap: map, simTool: robots.get(robot)?.tool, toolIndex: toolIndex === '' ? undefined : Number(toolIndex), simWiredSignals: wired }; setRes(exportDobotPython(c.program, o));
  };
  useEffect(() => { if (robot) run(); }, [robot]); // eslint-disable-line react-hooks/exhaustive-deps
  const unmapped = useMemo(() => [...new Set((res?.issues ?? []).map((i) => /Hành động "(\w+)" của "([^"]+)"/.exec(i.message)).filter(Boolean).map((m) => `${m![2]}|${m![1]}`))], [res]);
  const idOfName = (name: string) => Object.values(objs).find((o) => o.name === name)?.id ?? name;
  return (
    <Modal title="Xuất mã robot (DOBOT MG400 — Python/SDK TCP-IP chính thức)" onClose={onClose} testId="dobot-dialog" wide>
      <div className="border border-amber-500 rounded p-2 mb-2 text-amber-300" data-testid="dobot-banner"><b>CHƯA kiểm chứng trên controller thật.</b> Mã xuất ra chỉ để kiểm tra và tham khảo; không được coi là sẵn sàng vận hành máy chỉ vì chạy được trong mô phỏng. Script không tự gọi EnableRobot().</div>
      <div className="flex gap-2 flex-wrap items-end"><label>Robot thật = <select className="inp !w-40" value={robot} onChange={(e) => setRobot(e.target.value)}>{robotIds.map((i) => <option key={i} value={i}>{objs[i]?.name ?? i}</option>)}</select></label><label>IP controller<input className="inp !w-36" value={ip} onChange={(e) => setIp(e.target.value)} /></label><label>Tool index (0–9)<input className="inp !w-16" value={toolIndex} onChange={(e) => setToolIndex(e.target.value)} /></label><button className="btn" data-testid="dobot-export" onClick={run}>Xuất lại</button></div>
      {unmapped.length > 0 && <div className="border border-line rounded p-1 my-2" data-testid="dobot-map"><b>Ánh xạ hành động mô phỏng → DO thực tế</b> <span className="lbl">(bỏ trống = không xuất, báo lỗi)</span>{unmapped.map((k) => { const [dn, act] = k.split('|') as [string, string]; const key = `${idOfName(dn)}.${act}`; const cur = map[key]; return <div key={k} className="flex gap-1 items-center">{dn}.{act} → DO<input className="inp !w-14" type="number" min={1} max={24} value={cur?.doIndex ?? ''} data-testid="dobot-map-do" onChange={(e) => setMap({ ...map, [key]: { doIndex: Number(e.target.value), value: cur?.value ?? 1 } })} /> = <select className="inp !w-16" value={cur?.value ?? 1} onChange={(e) => setMap({ ...map, [key]: { doIndex: cur?.doIndex ?? 1, value: Number(e.target.value) as 0 | 1 } })}><option value={1}>ON</option><option value={0}>OFF</option></select></div>; })}</div>}
      {res && <>
        <div data-testid="dobot-status" className={res.ok ? 'text-green-400' : 'text-red-400'}>{res.ok ? '✔ Chuyển đổi được toàn bộ khối' : `✖ ${res.unsupportedBlocks.length} khối không chuyển đổi được — mã sinh ra chứa NotImplementedError tại các vị trí đó`} · trạng thái: <b>{res.status}</b></div>
        <ul className="max-h-32 overflow-auto" data-testid="dobot-issues">{res.issues.map((i, k) => <li key={k} className={`cursor-pointer ${i.severity === 'error' ? 'text-red-400' : 'text-amber-400'}`} onClick={() => i.blockId && (actions.setUi({ workspace: 'program' }), useStore.setState({ focusBlock: i.blockId }))}>{i.severity === 'error' ? '✖' : '⚠'} {i.message}{i.blockId ? ` (khối ${i.blockId})` : ''}</li>)}</ul>
        <pre className="bg-panel2 rounded p-2 text-[11px] max-h-72 overflow-auto" data-testid="dobot-code">{res.code}</pre>
        <div className="flex gap-1 mt-1"><button className="btn" data-testid="dobot-copy" onClick={() => void navigator.clipboard?.writeText(res.code)}>Sao chép</button><button className="btn" data-testid="dobot-download" onClick={() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([res.code], { type: 'text/x-python' })); a.download = 'dobot_program.py'; a.click(); }}>Tải .py</button></div></>}
      <div className="lbl mt-2">Không xuất: đa tác vụ, Parallel, sự kiện, thiết bị chỉ có trong mô phỏng (băng tải, cảm biến, xi lanh, Spawn), đọc trạng thái robot. Số liệu điểm lấy trực tiếp từ Teaching Points (hệ Base của mô hình — chưa đối chiếu với controller).</div>
    </Modal>
  );
}
void sim;
