import { useEffect, useMemo, useRef, useState } from 'react';
import * as Blockly from 'blockly';
import { WorkspaceSearch } from '@blockly/plugin-workspace-search';
import { Play, Pause, Square, RotateCcw, StepForward, ArrowDownToLine, Undo2, Redo2, CheckCircle2, FileJson, Plus, Copy, Trash2, Star, Upload, Download, Pencil, Bug } from 'lucide-react';
import { logger } from '@iss/core';
import { actions, useStore } from '../state/store';
import { compileAll, mirrorControllers, pauseAllControllers, pauseController, resetAllControllers, resumeAllControllers, resumeController, runAllControllers, runController, stopAllControllers, stopController, pauseProgram, resetProgram, resumeProgram, runProgram, setBreakpoint, setSpeed, sim, stepProgram, stopProgram, useSim, registry } from '../state/sim';
import { buildToolbox, defineStaticBlocks, defineTombstones, syncBlocklyWithRegistry, toolboxSignature, LiveDropdown } from '../blocks/definitions';

let bpRegistered = false;
function registerContextMenu(): void {
  if (bpRegistered) return; bpRegistered = true;
  Blockly.ContextMenuRegistry.registry.register({
    id: 'iss_breakpoint', scopeType: Blockly.ContextMenuRegistry.ScopeType.BLOCK, weight: 200,
    displayText: (s) => { const b = s.block; const id = useStore.getState().activeProgramId; const on = useStore.getState().programs.find((p) => p.id === id)?.breakpoints.includes(b!.id); return on ? 'Gỡ breakpoint' : 'Đặt breakpoint'; },
    preconditionFn: () => 'enabled',
    callback: (s) => { const b = s.block!; const pid = useStore.getState().activeProgramId; const on = useStore.getState().programs.find((p) => p.id === pid)?.breakpoints.includes(b.id); setBreakpoint(pid, b.id, !on); paintBreakpoints(b.workspace as Blockly.WorkspaceSvg); },
  } as Blockly.ContextMenuRegistry.RegistryItem);
}
const cls = (b: Blockly.Block | null | undefined, c: string, on: boolean) => { const el = (b as Blockly.BlockSvg | null)?.getSvgRoot?.(); if (el) el.classList.toggle(c, on); };
function paintBreakpoints(ws: Blockly.WorkspaceSvg): void {
  const st = useStore.getState(); const bps = new Set(st.programs.find((p) => p.id === st.activeProgramId)?.breakpoints ?? []);
  ws.getAllBlocks(false).forEach((b) => cls(b, 'iss-bp', bps.has(b.id)));
}

/** Programming Studio: Blockly workspace + program management + debugger toolbar. */
export function StudioPanel() {
  const host = useRef<HTMLDivElement>(null); const wsRef = useRef<Blockly.WorkspaceSvg | null>(null); const loaded = useRef<{ id: string; json: string }>({ id: '', json: '' });
  const allPrograms = useStore((s) => s.programs); const controllers = useStore((s) => s.controllers); const activeCtl = useStore((s) => s.activeControllerId); const activeId = useStore((s) => s.activeProgramId);
  const programs = useMemo(() => (controllers.length ? allPrograms.filter((p) => p.controllerId === activeCtl) : allPrograms), [allPrograms, controllers.length, activeCtl]);
  const ctl = useSim((s) => (activeCtl ? s.controllers[activeCtl] : undefined)); const multi = controllers.length > 0; const diagnostics = useStore((s) => s.diagnostics);
  const runtime = useSim((s) => s.runtime); const err = useSim((s) => s.runtimeError); const speed = useSim((s) => s.speed); const regV = useSim((s) => s.registryVersion); const paused = useSim((s) => s.paused);
  const active = programs.find((p) => p.id === activeId) ?? programs[0] ?? allPrograms[0]!;
  const [irOpen, setIrOpen] = useState<unknown>(null); const fileRef = useRef<HTMLInputElement>(null);
  const live = multi ? ['running', 'waiting', 'paused'].includes(ctl?.state ?? '') : ['running', 'waiting', 'paused'].includes(runtime);

  // ----- create workspace once -----
  useEffect(() => {
    registerContextMenu(); defineStaticBlocks(); syncBlocklyWithRegistry();
    if (!host.current) return;
    const ws = Blockly.inject(host.current, { toolbox: buildToolbox(), trashcan: true, scrollbars: true, zoom: { controls: true, wheel: true, startScale: 0.85, minScale: 0.3, maxScale: 2 }, move: { scrollbars: true, drag: true, wheel: false }, grid: { spacing: 20, length: 3, colour: '#8884', snap: true }, comments: true, collapse: true, sounds: false });
    wsRef.current = ws; Blockly.common.setMainWorkspace(ws);
    try { const search = new WorkspaceSearch(ws); search.init(); } catch (e) { logger.warn('studio', 'Không khởi tạo được tìm kiếm block: ' + e); }
    ws.addChangeListener((e: Blockly.Events.Abstract) => {
      if (e.isUiEvent || e.type === Blockly.Events.FINISHED_LOADING) return;
      const st = useStore.getState(); const json = Blockly.serialization.workspaces.save(ws);
      loaded.current = { id: st.activeProgramId, json: JSON.stringify(json) }; actions.setWorkspace(st.activeProgramId, json);
    });
    const ro = new ResizeObserver(() => Blockly.svgResize(ws)); ro.observe(host.current);
    (window as unknown as { __blockly: unknown }).__blockly = ws;
    return () => { ro.disconnect(); ws.dispose(); wsRef.current = null; };
  }, []);

  // ----- load the active program's workspace when it (or the project) changes -----
  useEffect(() => {
    const ws = wsRef.current; if (!ws) return; const json = JSON.stringify(active.workspace ?? null);
    if (loaded.current.id === active.id && loaded.current.json === json) return;
    loaded.current = { id: active.id, json };
    syncBlocklyWithRegistry(); // definitions first, so device blocks load as real blocks
    const orphan = defineTombstones(active.workspace); if (orphan.length) { logger.warn('studio', `Chương trình chứa khối của thiết bị đã bị gỡ: ${orphan.join(', ')}`); loaded.current.json = ''; /* retry when the registry changes */ }
    Blockly.Events.disable(); try { ws.clear(); if (active.workspace) Blockly.serialization.workspaces.load(active.workspace as object, ws); } catch (e) { logger.error('studio', 'Không nạp được chương trình: ' + e); } finally { Blockly.Events.enable(); }
    ws.clearUndo(); paintBreakpoints(ws);
  }, [active.id, active.workspace, regV]);

  // ----- dynamic toolbox / block definitions follow devices, points, signals -----
  const lastTb = useRef('');
  useEffect(() => {
    const ws = wsRef.current; if (!ws) return; syncBlocklyWithRegistry();
    const sig = toolboxSignature(); if (sig !== lastTb.current) { lastTb.current = sig; ws.updateToolbox(buildToolbox()); }
    ws.getAllBlocks(false).forEach((b) => b.inputList.forEach((i) => i.fieldRow.forEach((f) => { if (f instanceof LiveDropdown) { f.forceRerender(); } })));
  }, [regV, activeCtl, useStore((s) => s.points), useStore((s) => s.objects)]);

  // ----- execution highlight, error / warning / breakpoint markers -----
  useEffect(() => {
    let prev: string[] = [];
    return useStore.subscribe((s) => {
      const ws = wsRef.current; if (!ws || s.activeBlocks === prev) return;
      prev.forEach((id) => ws.highlightBlock(id, false)); s.activeBlocks.forEach((id) => ws.highlightBlock(id, true)); prev = s.activeBlocks;
    });
  }, []);
  useEffect(() => {
    const ws = wsRef.current; if (!ws) return;
    ws.getAllBlocks(false).forEach((b) => { b.setWarningText(null); cls(b, 'iss-error', false); cls(b, 'iss-warning', false); });
    for (const d of diagnostics.filter((x) => x.programId === active.id && x.blockId)) {
      const b = ws.getBlockById(d.blockId); if (!b) continue; b.setWarningText((d.severity === 'error' ? 'Lỗi: ' : 'Cảnh báo: ') + d.message); cls(b, d.severity === 'error' ? 'iss-error' : 'iss-warning', true);
    }
  }, [diagnostics, active.id]);
  useEffect(() => { if (runtime === 'error' && useSim.getState().runtimeError) { const e = sim.interp.error; const ws = wsRef.current; const b = e?.blockId ? ws?.getBlockById(e.blockId) : null; if (b) { b.setWarningText('Lỗi thực thi: ' + e!.message); cls(b, 'iss-error', true); ws!.centerOnBlock(b.id); } } }, [runtime]);

  const focusBlock = useStore((s) => s.focusBlock);
  useEffect(() => { if (focusBlock) { const ws = wsRef.current; const b = ws?.getBlockById(focusBlock); if (ws && b) { ws.centerOnBlock(focusBlock); (b as Blockly.BlockSvg).select(); } useStore.setState({ focusBlock: null }); } }, [focusBlock]);
  const centerOn = (id: string) => { const ws = wsRef.current; const b = ws?.getBlockById(id); if (ws && b) { ws.centerOnBlock(id); (b as Blockly.BlockSvg).select(); } };
  const validate = () => { const r = compileAll(); logger.info('compiler', r.ok ? `Kiểm tra: không có lỗi (${r.diagnostics.length} cảnh báo)` : `Kiểm tra: ${r.diagnostics.filter((d) => d.severity === 'error').length} lỗi`); };
  const exportProgram = () => { const blob = new Blob([JSON.stringify({ format: 'iss-program', version: 1, name: active.name, workspace: active.workspace })], { type: 'application/json' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${active.name}.issprog`; a.click(); };
  const importProgram = async (f: File) => { try { const j = JSON.parse(await f.text()); if (j.format !== 'iss-program') throw new Error('Không phải file chương trình ISS'); actions.addProgram(String(j.name ?? 'Nhập'), false, j.workspace); } catch (e) { logger.error('studio', 'Không nhập được chương trình: ' + (e as Error).message); } };
  const errCount = diagnostics.filter((d) => d.severity === 'error').length, warnCount = diagnostics.length - errCount;
  const B = ({ id, t, i, on, d, c }: { id: string; t: string; i: JSX.Element; on?: () => void; d?: boolean; c?: string }) => <button data-testid={id} title={t} aria-label={t} className={`btn ${c ?? ''}`} disabled={d} onClick={on}>{i}</button>;
  const irJson = useMemo(() => (irOpen ? JSON.stringify(irOpen, null, 2) : ''), [irOpen]);

  return (
    <div className="flex flex-col h-full" data-testid="studio">
      <div className="flex items-center gap-1 p-1 border-b border-line flex-wrap">
        {multi && <select className="inp !w-44" data-testid="controller-select" title="Controller đang lập trình" value={activeCtl ?? ''} onChange={(e) => { actions.setActiveController(e.target.value); mirrorControllers(); }}>{controllers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
        <select className="inp !w-40" data-testid="program-select" value={active.id} onChange={(e) => actions.setActiveProgram(e.target.value)}>{programs.map((p) => <option key={p.id} value={p.id}>{p.main ? '★ ' : ''}{p.name}</option>)}</select>
        <B id="prog-new" t="Tạo chương trình" i={<Plus size={12} />} on={() => { const n = prompt('Tên chương trình mới', `Chương trình ${programs.length + 1}`); if (n) actions.addProgram(n); }} />
        <B id="prog-rename" t="Đổi tên" i={<Pencil size={12} />} on={() => { const n = prompt('Tên mới', active.name); if (n) actions.renameProgram(active.id, n); }} />
        <B id="prog-dup" t="Nhân bản" i={<Copy size={12} />} on={() => actions.duplicateProgram(active.id)} />
        <B id="prog-main" t={active.main ? 'Đang là Main' : 'Đặt làm Main'} i={<Star size={12} />} c={active.main ? 'btn-on' : ''} on={() => actions.setMainProgram(active.id)} />
        <B id="prog-del" t="Xóa chương trình" i={<Trash2 size={12} />} d={programs.length <= 1} on={() => { if (confirm(`Xóa "${active.name}"?`)) actions.deleteProgram(active.id); }} />
        <B id="prog-export" t="Xuất chương trình" i={<Download size={12} />} on={exportProgram} />
        <B id="prog-dobot" t="Xuất mã DOBOT" i={<Download size={12} />} on={() => useStore.setState({ dialogReq: 'dobot' })} />
        <B id="prog-import" t="Nhập chương trình" i={<Upload size={12} />} on={() => fileRef.current?.click()} />
        <input ref={fileRef} type="file" accept=".issprog,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importProgram(f); e.target.value = ''; }} />
        <span className="w-px h-5 bg-line mx-1" />
        <B id="ws-undo" t="Undo (Blockly)" i={<Undo2 size={12} />} on={() => wsRef.current?.undo(false)} /><B id="ws-redo" t="Redo (Blockly)" i={<Redo2 size={12} />} on={() => wsRef.current?.undo(true)} />
        <span className="w-px h-5 bg-line mx-1" />
        {multi ? <>
          <B id="prog-run" t="Run controller này" i={<Play size={12} />} on={() => { if (activeCtl) runController(activeCtl); }} d={live} c="!bg-green-700 text-white" />
          <B id="prog-pause" t="Pause controller này" i={<Pause size={12} />} on={() => activeCtl && pauseController(activeCtl)} d={ctl?.state !== 'running' && ctl?.state !== 'waiting'} />
          <B id="prog-resume" t="Resume controller này" i={<Play size={12} />} on={() => activeCtl && resumeController(activeCtl)} d={ctl?.state !== 'paused'} />
          <B id="prog-stop" t="Stop controller này" i={<Square size={12} />} on={() => activeCtl && stopController(activeCtl)} d={!live} />
          <span className="w-px h-5 bg-line mx-1" />
          <button className="btn !bg-green-700 text-white" data-testid="run-all" onClick={() => { runAllControllers(); }}>▶ Tất cả</button><button className="btn" data-testid="pause-all" onClick={pauseAllControllers}>⏸ Tất cả</button><button className="btn" data-testid="resume-all" onClick={resumeAllControllers}>⏵ Tất cả</button><button className="btn" data-testid="stop-all" onClick={stopAllControllers}>■ Tất cả</button>
        </> : <>
        <B id="prog-run" t="Run" i={<Play size={12} />} on={() => { runProgram(); }} d={live} c="!bg-green-700 text-white" />
        <B id="prog-pause" t="Pause" i={<Pause size={12} />} on={pauseProgram} d={runtime === 'paused'} />
        <B id="prog-resume" t="Resume" i={<Play size={12} />} on={resumeProgram} d={runtime !== 'paused' && !paused} />
        <B id="prog-stop" t="Stop" i={<Square size={12} />} on={stopProgram} d={!live && runtime !== 'error'} /></>}
        <B id="prog-step-into" t="Step Into" i={<ArrowDownToLine size={12} />} on={() => stepProgram('into')} d={multi || (live && runtime !== 'paused')} />
        <B id="prog-step-over" t="Step Over" i={<StepForward size={12} />} on={() => stepProgram('over')} d={multi || (live && runtime !== 'paused')} />
        <B id="prog-reset" t="Reset" i={<RotateCcw size={12} />} on={multi ? resetAllControllers : resetProgram} />
        <select className="inp !w-20" data-testid="prog-speed" title="Tốc độ mô phỏng" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>{[0.25, 0.5, 1, 2, 5, 10].map((v) => <option key={v} value={v}>{v}×</option>)}</select>
        <B id="prog-validate" t="Kiểm tra chương trình" i={<CheckCircle2 size={12} />} on={validate} />
        <B id="prog-ir" t="Xem Program IR" i={<FileJson size={12} />} on={() => setIrOpen(compileAll().program)} />
        <span data-testid="prog-state" className="ml-auto lbl"><Bug size={11} className="inline" /> {multi ? (ctl?.state ?? 'idle') : runtime}{(multi ? ctl?.error : err) ? ` — ${multi ? ctl?.error : err}` : ''}</span>
      </div>
      <div ref={host} className="flex-1 min-h-0" data-testid="blockly-host" />
      <div className="border-t border-line max-h-28 overflow-auto p-1" data-testid="diagnostics">
        <div className="lbl">Kiểm tra: <b className={errCount ? 'text-red-400' : ''}>{errCount} lỗi</b>, {warnCount} cảnh báo {live && <span>· Registry v{regV}</span>}</div>
        {diagnostics.map((d, i) => <div key={i} className={`cursor-pointer ${d.severity === 'error' ? 'text-red-400' : 'text-amber-400'}`} data-testid="diag-row" onClick={() => d.blockId && centerOn(d.blockId)}>{d.severity === 'error' ? '✖' : '⚠'} {d.message}</div>)}
      </div>
      {irOpen !== null && <div className="fixed inset-0 bg-black/50 z-50 grid place-items-center" data-testid="ir-dialog"><div className="bg-panel border border-line rounded p-3 w-[720px] max-w-[95vw] h-[80vh] flex flex-col"><div className="flex justify-between mb-2"><b>Program IR v2 (JSON)</b><button className="btn" onClick={() => setIrOpen(null)}>Đóng</button></div><pre className="scroll flex-1 text-[11px] bg-panel2 p-2 rounded" data-testid="ir-json">{irJson}</pre></div></div>}
    </div>
  );
}
void registry;
