import { useEffect, useRef, useState } from 'react';
import { DockviewReact, type DockviewApi, type DockviewReadyEvent, type IDockviewPanelProps } from 'dockview';
import { MousePointer2, Move3d, Rotate3d, Scale3d, Ruler, Magnet, Undo2, Redo2, Save, FolderOpen, FilePlus, Download, Upload, Maximize, Home, Sun, Moon, Box as BoxIcon } from 'lucide-react';
import { logger } from '@iss/core';
import { actions, history, snapshotProject, useHistoryVersion, useStore, type Tool } from './state/store';
import { deleteProject, exportPackage, importPackage, listRecent, openExample, openProject, restoreLast, saveAs, saveProject, startAutosave, type RecentEntry } from './state/persist';
import { flushSimToStore } from './state/sim';
import { Viewport } from './components/Viewport';
import { LibraryPanel } from './components/LibraryPanel';
import { SceneTreePanel } from './components/SceneTreePanel';
import { PropertiesPanel } from './components/PropertiesPanel';
import { RobotPanel } from './components/RobotPanel';
import { StudioPanel } from './components/StudioPanel';
import { InspectorPanel } from './components/InspectorPanel';
import { IoPanel } from './components/IoPanel';
import { AnalysisPanel } from './components/AnalysisPanel';
import { CollisionPanel } from './components/CollisionPanel';
import { ReachPanel } from './components/ReachPanel';
import { TrajectoryPanel } from './components/TrajectoryPanel';
import { SimBar } from './components/SimBar';
import { bootEngines } from './state/sim';
import { ALL_EXAMPLES } from '@iss/simulation-engine';
import { ConsolePanel, SimPanel, MeasurePanel } from './components/BottomPanel';
import { BuilderDialog } from './components/BuilderDialog';
import { StepImportDialog, UrdfImportDialog, DobotExportDialog } from './components/Dialogs3';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ControllerPanel } from './components/ControllerPanel';
import { SensorSetupDialog } from './components/SensorSetup';
import { loadLibrary } from './state/packages';
import { fitAll, focusObjects, setView, type ViewName } from './components/viewApi';

const builderOpen = { open: () => {} };
const wrap = (C: () => JSX.Element | null, name: string) => () => <ErrorBoundary name={name}><C /></ErrorBoundary>;
const COMPONENTS: Record<string, React.FunctionComponent<IDockviewPanelProps>> = {
  viewport: wrap(Viewport, 'viewport'), library: wrap(() => <LibraryPanel openBuilder={() => builderOpen.open()} />, 'library'), tree: wrap(SceneTreePanel, 'tree'),
  props: wrap(PropertiesPanel, 'props'), robot: wrap(RobotPanel, 'robot'), studio: wrap(StudioPanel, 'studio'), analysis: wrap(AnalysisPanel, 'analysis'), collision: wrap(CollisionPanel, 'collision'), reach: wrap(ReachPanel, 'reach'), trajectory: wrap(TrajectoryPanel, 'trajectory'), controller: wrap(ControllerPanel, 'controller'), inspector: wrap(InspectorPanel, 'inspector'), io: wrap(IoPanel, 'io'),
  console: wrap(() => <ConsolePanel />, 'console'), warnings: wrap(() => <ConsolePanel only="warn" />, 'warn'), sim: wrap(SimPanel, 'sim'), measure: wrap(MeasurePanel, 'measure'),
};
const TITLES: Record<string, string> = { viewport: 'Không gian 3D', library: 'Thư viện', tree: 'Scene Tree', props: 'Thuộc tính', robot: 'Điều khiển robot', studio: 'Lập trình Blockly', analysis: 'Phân tích', collision: 'Collision', reach: 'Vùng làm việc', trajectory: 'Quỹ đạo', inspector: 'Kiểm tra trạng thái', controller: 'Controller', io: 'I/O Mapping', console: 'Console', warnings: 'Cảnh báo', sim: 'Mô phỏng', measure: 'Đo lường' };

function TB({ icon, label, on, onClick, disabled, id }: { icon: JSX.Element; label: string; on?: boolean; onClick: () => void; disabled?: boolean; id?: string }) {
  return <button className={`btn ${on ? 'btn-on' : ''}`} title={label} aria-label={label} data-testid={id} disabled={disabled} onClick={onClick}>{icon}</button>;
}

function ProjectDialog({ onClose }: { onClose: () => void }) {
  const [recent, setRecent] = useState<RecentEntry[]>([]); const file = useRef<HTMLInputElement>(null);
  useEffect(() => { void listRecent().then(setRecent); }, []);
  return <div className="fixed inset-0 bg-black/50 grid place-items-center z-50" data-testid="project-dialog"><div className="bg-panel border border-line rounded p-3 w-[460px]">
    <h3 className="font-semibold mb-2">Dự án</h3>
    <div className="flex flex-wrap gap-1 mb-2">
      <button className="btn" data-testid="proj-new" onClick={() => { if (!useStore.getState().dirty || confirm('Bỏ thay đổi chưa lưu?')) { actions.newProject(); onClose(); } }}><FilePlus size={12} />Tạo mới</button>
      <button className="btn" onClick={() => { const n = prompt('Tên dự án', useStore.getState().meta.name); if (n) void saveAs(n).then(onClose); }}>Save As…</button>
      <button className="btn" onClick={async () => { const b = await exportPackage(); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `${useStore.getState().meta.name}.issproj`; a.click(); }}><Download size={12} />Export gói</button>
      <button className="btn" onClick={() => file.current?.click()}><Upload size={12} />Import gói</button>
      <input ref={file} type="file" accept=".issproj,.zip" hidden data-testid="import-proj" onChange={async (e) => { const f = e.target.files?.[0]; if (f && await importPackage(f)) onClose(); }} /></div>
    <h4 className="lbl mb-1">Ví dụ có sẵn (mở rồi chỉnh sửa tự do)</h4>
    <div className="mb-2">{ALL_EXAMPLES().map((e) => <button key={e.id} className="btn w-full mb-1 !justify-start" data-testid={`example-${e.id}`} title={e.description} onClick={async () => { if (await openExample(e.id)) onClose(); }}>{e.title}</button>)}</div>
    <h4 className="lbl mb-1">Dự án gần đây</h4>
    <div className="max-h-60 overflow-auto">{recent.map((r) => <div key={r.id} className="flex items-center gap-1 mb-1" data-testid="recent-row"><span className="flex-1 truncate">{r.name} <span className="lbl">{new Date(r.updatedAt).toLocaleString()}</span></span><button className="btn" onClick={async () => { if (await openProject(r.id)) onClose(); }}>Mở</button><button className="btn" onClick={async () => { await deleteProject(r.id); setRecent(await listRecent()); }}>Xóa</button></div>)}{!recent.length && <div className="lbl">Chưa có.</div>}</div>
    <div className="flex justify-end mt-2"><button className="btn" onClick={onClose}>Đóng</button></div></div></div>;
}
function SettingsDialog({ onClose }: { onClose: () => void }) {
  const s = useStore();
  return <div className="fixed inset-0 bg-black/50 grid place-items-center z-50"><div className="bg-panel border border-line rounded p-3 w-[360px]"><h3 className="font-semibold mb-2">Cài đặt</h3>
    <label className="block mb-1">Bước snap lưới (mm) <input className="inp" type="number" value={s.gridSnap} onChange={(e) => actions.setUi({ gridSnap: Math.max(0.1, Number(e.target.value)) })} /></label>
    <label className="block mb-1">Bước snap góc (độ) <input className="inp" type="number" value={s.rotSnap} onChange={(e) => actions.setUi({ rotSnap: Math.max(0.1, Number(e.target.value)) })} /></label>
    <label className="block mb-1"><input type="checkbox" checked={s.showLabels} onChange={(e) => actions.setUi({ showLabels: e.target.checked })} /> Hiển thị nhãn</label>
    <div className="flex justify-end"><button className="btn" onClick={onClose}>Đóng</button></div></div></div>;
}

export function App() {
  const api = useRef<DockviewApi | null>(null);
  const [dialog, setDialog] = useState<null | 'project' | 'settings' | 'builder'>(null);
  const s = useStore(); useHistoryVersion();
  builderOpen.open = () => setDialog('builder');
  useEffect(() => { document.documentElement.classList.toggle('dark', s.dark); }, [s.dark]);
  useEffect(() => {
    void bootEngines().then(() => loadLibrary()).then(() => restoreLast()).then(() => startAutosave());
    const onErr = (e: ErrorEvent) => logger.error('app', e.message); window.addEventListener('error', onErr);
    const onRej = (e: PromiseRejectionEvent) => logger.error('app', String(e.reason)); window.addEventListener('unhandledrejection', onRej);
    const beforeUnload = (e: BeforeUnloadEvent) => { if (useStore.getState().dirty) { flushSimToStore(); void saveProject(); e.preventDefault(); } };
    window.addEventListener('beforeunload', beforeUnload);
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement; if (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.closest('.blocklyWidgetDiv, .blocklyDiv')) return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? history.redo() : history.undo(); }
      else if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); history.redo(); }
      else if ((e.ctrlKey || e.metaKey) && k === 's') { e.preventDefault(); void saveProject(); }
      else if ((e.ctrlKey || e.metaKey) && k === 'd') { e.preventDefault(); actions.duplicateSelected(); }
      else if (k === 'delete' || k === 'backspace') actions.removeSelected();
      else if (k === 'q') actions.setUi({ tool: 'select' }); else if (k === 'w') actions.setUi({ tool: 'move' }); else if (k === 'e') actions.setUi({ tool: 'rotate' }); else if (k === 'r') actions.setUi({ tool: 'scale' }); else if (k === 'm') actions.setUi({ tool: 'measure' });
      else if (k === 'f') { const sel = useStore.getState().selection; sel.length ? focusObjects(sel) : fitAll(); }
    };
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('error', onErr); window.removeEventListener('unhandledrejection', onRej); window.removeEventListener('keydown', key); window.removeEventListener('beforeunload', beforeUnload); };
  }, []);

  const onReady = (e: DockviewReadyEvent) => {
    api.current = e.api;
    e.api.addPanel({ id: 'viewport', component: 'viewport', title: TITLES.viewport!, renderer: 'always' });
    e.api.addPanel({ id: 'library', component: 'library', title: TITLES.library!, position: { referencePanel: 'viewport', direction: 'left' }, initialWidth: 270 });
    e.api.addPanel({ id: 'tree', component: 'tree', title: TITLES.tree!, position: { referencePanel: 'library', direction: 'below' }, initialHeight: 260 });
    e.api.addPanel({ id: 'props', component: 'props', title: TITLES.props!, position: { referencePanel: 'viewport', direction: 'right' }, initialWidth: 340 });
    e.api.addPanel({ id: 'robot', component: 'robot', title: TITLES.robot!, position: { referencePanel: 'props', direction: 'within' } });
    for (const id of ['analysis', 'reach', 'trajectory']) e.api.addPanel({ id, component: id, title: TITLES[id]!, position: { referencePanel: 'props', direction: 'within' } });
    e.api.addPanel({ id: 'studio', component: 'studio', title: TITLES.studio!, position: { referencePanel: 'props', direction: 'within' }, renderer: 'always' });
    e.api.addPanel({ id: 'console', component: 'console', title: TITLES.console!, position: { referencePanel: 'viewport', direction: 'below' }, initialHeight: 190 });
    for (const id of ['warnings', 'inspector', 'controller', 'io', 'collision', 'sim', 'measure']) e.api.addPanel({ id, component: id, title: TITLES[id]!, position: { referencePanel: 'console', direction: 'within' } });
    e.api.getPanel('console')?.api.setActive(); e.api.getPanel('props')?.api.setActive();
    (window as unknown as { __dock: DockviewApi }).__dock = e.api;
  };
  const activate = (id: string) => api.current?.getPanel(id)?.api.setActive();
  const nav = (w: typeof s.workspace) => {
    actions.setUi({ workspace: w });
    if (w === 'project') setDialog('project'); else if (w === 'settings') setDialog('settings');
    else if (w === 'design') { activate('props'); activate('library'); api.current?.getPanel('props')?.group.api.setSize({ width: 340 }); } else if (w === 'program') { activate('studio'); activate('inspector'); api.current?.getPanel('studio')?.group.api.setSize({ width: 620 }); }
    else if (w === 'simulate') { activate('robot'); activate('controller'); } else if (w === 'analyze') { activate('analysis'); activate('collision'); api.current?.getPanel('analysis')?.group.api.setSize({ width: 640 }); } else if (w === 'library') activate('library');
  };
  const tool = (t: Tool, label: string, icon: JSX.Element, id: string) => <TB id={id} icon={icon} label={label} on={s.tool === t} onClick={() => actions.setUi({ tool: t })} />;
  const NAV: [typeof s.workspace, string][] = [['project', 'Dự án'], ['design', 'Thiết kế'], ['program', 'Lập trình'], ['simulate', 'Mô phỏng'], ['analyze', 'Phân tích'], ['library', 'Thư viện thiết bị'], ['settings', 'Cài đặt']];
  const views: ViewName[] = ['front', 'back', 'left', 'right', 'top', 'bottom', 'iso'];
  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-1 px-2 h-8 bg-panel border-b border-line">
        <b className="mr-3">ISS · Industrial Simulation Studio</b><span className="lbl mr-3" data-testid="build-info" title={`Build ${__BUILD_INFO__.version} · commit ${__BUILD_INFO__.commit}${__BUILD_INFO__.dirty ? " (có thay đổi chưa commit)" : ""} · build lúc ${__BUILD_INFO__.builtAt}`}>v{__BUILD_INFO__.version} · <span data-testid="build-commit">{__BUILD_INFO__.commitShort}{__BUILD_INFO__.dirty ? "*" : ""}</span> · <span data-testid="build-time">{new Date(__BUILD_INFO__.builtAt).toLocaleString("vi-VN")}</span></span>
        {NAV.map(([w, l]) => <button key={w} data-testid={`nav-${w}`} className={`px-2 h-8 ${s.workspace === w ? 'border-b-2 border-accent text-accent' : 'text-mute hover:text-ink'}`} onClick={() => nav(w)}>{l}</button>)}
        <span className="ml-auto lbl" data-testid="proj-name">{s.meta.name}{s.dirty ? ' ●' : ''}</span>
      </div>
      <div className="flex items-center gap-1 px-2 py-1 bg-panel border-b border-line flex-wrap">
        <TB icon={<FilePlus size={14} />} label="Tạo dự án" id="tb-new" onClick={() => { if (!s.dirty || confirm('Bỏ thay đổi chưa lưu?')) actions.newProject(); }} />
        <TB icon={<FolderOpen size={14} />} label="Mở dự án" id="tb-open" onClick={() => setDialog('project')} />
        <TB icon={<Save size={14} />} label="Lưu (Ctrl+S)" id="tb-save" onClick={() => void saveProject()} />
        <span className="w-px h-5 bg-line mx-1" />
        <TB icon={<Undo2 size={14} />} label="Undo (Ctrl+Z)" id="tb-undo" disabled={!history.canUndo} onClick={() => history.undo()} />
        <TB icon={<Redo2 size={14} />} label="Redo (Ctrl+Y)" id="tb-redo" disabled={!history.canRedo} onClick={() => history.redo()} />
        <span className="w-px h-5 bg-line mx-1" />
        {tool('select', 'Select (Q)', <MousePointer2 size={14} />, 'tool-select')}{tool('move', 'Move (W)', <Move3d size={14} />, 'tool-move')}{tool('rotate', 'Rotate (E)', <Rotate3d size={14} />, 'tool-rotate')}{tool('scale', 'Scale (R)', <Scale3d size={14} />, 'tool-scale')}{tool('measure', 'Measure (M)', <Ruler size={14} />, 'tool-measure')}
        <TB icon={<Magnet size={14} />} label="Snap" id="tb-snap" on={s.snapOn} onClick={() => actions.setUi({ snapOn: !s.snapOn })} />
        <select className="inp !w-20" title="Không gian transform" value={s.space} onChange={(e) => actions.setUi({ space: e.target.value as 'world' | 'local' })}><option value="world">World</option><option value="local">Local</option></select>
        <span className="w-px h-5 bg-line mx-1" />
        <select className="inp !w-28" data-testid="view-select" title="Camera View" value="" onChange={(e) => e.target.value && setView(e.target.value as ViewName)}><option value="">Góc nhìn…</option>{views.map((v) => <option key={v} value={v}>{v}</option>)}</select>
        <TB icon={<Maximize size={14} />} label="Fit toàn bộ scene (F)" id="tb-fit" onClick={fitAll} />
        <TB icon={<Home size={14} />} label="Reset View" id="tb-resetview" onClick={() => setView('iso')} />
        <TB icon={<BoxIcon size={14} />} label={s.camera.orthographic ? 'Orthographic' : 'Perspective'} id="tb-ortho" on={s.camera.orthographic} onClick={() => actions.setCamera({ ...s.camera, orthographic: !s.camera.orthographic })} />
        <label className="flex items-center gap-1 ml-1"><input type="checkbox" checked={s.wireframe} onChange={(e) => actions.setUi({ wireframe: e.target.checked })} />Wireframe</label>
        <label className="flex items-center gap-1"><input type="checkbox" data-testid="toggle-grid" checked={s.showGrid} onChange={(e) => actions.setUi({ showGrid: e.target.checked })} />Lưới</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={s.showBBox} onChange={(e) => actions.setUi({ showBBox: e.target.checked })} />BBox</label>
        <TB icon={s.dark ? <Sun size={14} /> : <Moon size={14} />} label="Light/Dark" id="tb-theme" onClick={() => actions.setUi({ dark: !s.dark })} />
      </div>
      {(s.workspace === 'program' || s.workspace === 'simulate' || s.workspace === 'analyze') && <SimBar />}
      {s.workspace === 'program' && <div className="flex items-center gap-1 px-2 py-0.5 bg-panel border-b border-line" data-testid="layout-bar"><span className="lbl">Bố cục:</span>
        <button className="btn" data-testid="layout-blockly" onClick={() => { api.current?.exitMaximizedGroup(); api.current?.getPanel('studio')?.api.maximize(); }}>Blockly toàn màn hình</button>
        <button className="btn" data-testid="layout-split" onClick={() => { api.current?.exitMaximizedGroup(); activate('studio'); api.current?.getPanel('studio')?.group.api.setSize({ width: 760 }); }}>Chia đôi Blockly | 3D</button>
        <button className="btn" data-testid="layout-3d" onClick={() => { api.current?.exitMaximizedGroup(); api.current?.getPanel('viewport')?.api.maximize(); }}>3D toàn màn hình</button></div>}
      <div className="flex-1 min-h-0">
        <DockviewReact className={s.dark ? 'dockview-theme-dark' : 'dockview-theme-light'} components={COMPONENTS} onReady={onReady} />
      </div>
      {dialog === 'project' && <ProjectDialog onClose={() => setDialog(null)} />}
      {dialog === 'settings' && <SettingsDialog onClose={() => setDialog(null)} />}
      {dialog === 'builder' && <BuilderDialog onClose={() => setDialog(null)} />}
      {s.dialogReq?.startsWith('sensor:') && <SensorSetupDialog id={s.dialogReq.slice(7)} onClose={() => useStore.setState({ dialogReq: null })} />}
      {s.dialogReq === 'step' && <StepImportDialog onClose={() => useStore.setState({ dialogReq: null })} />}
      {s.dialogReq === 'urdf' && <UrdfImportDialog onClose={() => useStore.setState({ dialogReq: null })} />}
      {s.dialogReq === 'dobot' && <DobotExportDialog onClose={() => useStore.setState({ dialogReq: null })} />}
    </div>
  );
}
void snapshotProject;
