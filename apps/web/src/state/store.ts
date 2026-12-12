import { create } from 'zustand';
import { CommandManager, newId, logger, quat, type Command, type Quat, type Vec3 } from '@iss/core';
import { emptyProject, CURRENT_SCHEMA_VERSION, type AssetRef, type ControllerData, type PackageRecord, type Project, type ProgramRecord, type SceneObjectData, type TeachingPoint } from '@iss/project-manager';
import type { SetDiagnostic } from '@iss/simulation-engine';
import type { DeviceDefinition } from '@iss/device-engine';

export type Tool = 'select' | 'move' | 'rotate' | 'scale' | 'measure';
export interface SceneState {
  meta: Project['meta'];
  objects: Record<string, SceneObjectData>;
  order: string[]; // global sibling order (ids); children listed by filtering parentId
  selection: string[];
  assets: AssetRef[];
  deviceDefs: DeviceDefinition[];
  /** Device packages used by this project (data only; bytes live in the package store) and the virtual controllers of their robots. */
  packages: PackageRecord[]; controllers: ControllerData[]; activeControllerId: string | null;
  points: TeachingPoint[];
  programs: ProgramRecord[]; activeProgramId: string;
  connections: { from: string; to: string }[]; signalNames: Record<string, string>;
  activeBlocks: string[]; diagnostics: SetDiagnostic[];
  focusBlock: string | null;
  settings: Project['settings']; layers: { trajectory: boolean; workspace: boolean; colliders: boolean; frames: boolean; zones: boolean };
  camera: Project['camera'];
  tool: Tool; space: 'world' | 'local';
  snapOn: boolean; gridSnap: number; rotSnap: number;
  wireframe: boolean; showBBox: boolean; showLabels: boolean; showGrid: boolean; showFloor: boolean;
  dark: boolean; dirty: boolean; rev: number;
  highlightBlock: string | null;
  workspace: 'project' | 'design' | 'program' | 'simulate' | 'analyze' | 'library' | 'settings';
  dialogReq: string | null;
}
const initial = (): SceneState => ({
  meta: emptyProject(newId('proj'), 'Dự án mới').meta, objects: {}, order: [], selection: [], assets: [], deviceDefs: [], packages: [], controllers: [], activeControllerId: null, points: [],
  programs: [{ id: 'prog_main', name: 'Main', main: true, workspace: undefined, breakpoints: [] }], activeProgramId: 'prog_main', connections: [], signalNames: {}, activeBlocks: [], diagnostics: [], focusBlock: null, settings: { simMode: 'kinematic', collisionMode: 'disabled', robotLimitProfile: 'urdf-export' }, layers: { trajectory: true, workspace: false, colliders: false, frames: false, zones: true },
  camera: { position: [900, -900, 700], target: [0, 0, 100], orthographic: false },
  tool: 'select', space: 'world', snapOn: false, gridSnap: 10, rotSnap: 15, wireframe: false, showBBox: false, showLabels: false, showGrid: true, showFloor: true,
  dark: false, dirty: false, rev: 0, highlightBlock: null, workspace: 'design', dialogReq: null,
});
export const useStore = create<SceneState>(() => initial());
const set = useStore.setState, get = useStore.getState;
const touch = (p: Partial<SceneState>) => set((s) => ({ ...p, dirty: true, rev: s.rev + 1 }) as SceneState);

/** Commands mutate the store directly; each stores only its own delta (no scene snapshots). */
type Ctx = null;
const cmds = new CommandManager<Ctx>(null);
export const history = cmds;
export function useHistoryVersion(): number { return useStore((s) => s.rev); }

const descendants = (id: string, objs = get().objects): string[] => {
  const out: string[] = [];
  for (const o of Object.values(objs)) if (o.parentId === id) out.push(o.id, ...descendants(o.id, objs));
  return out;
};
export const childrenOf = (parentId: string | null): SceneObjectData[] => {
  const { objects, order } = get(); return order.map((i) => objects[i]!).filter((o) => o && o.parentId === parentId);
};

class AddObjects implements Command<Ctx> {
  label: string;
  constructor(private objs: SceneObjectData[], private select = true, label?: string) { this.label = label ?? `Thêm ${objs.length} đối tượng`; }
  do() { touch({ objects: { ...get().objects, ...Object.fromEntries(this.objs.map((o) => [o.id, o])) }, order: [...get().order, ...this.objs.map((o) => o.id)], selection: this.select ? this.objs.map((o) => o.id).slice(0, 1) : get().selection }); }
  undo() { const ids = new Set(this.objs.map((o) => o.id)); const objects = { ...get().objects }; ids.forEach((i) => delete objects[i]); touch({ objects, order: get().order.filter((i) => !ids.has(i)), selection: get().selection.filter((i) => !ids.has(i)) }); }
}
class RemoveObjects implements Command<Ctx> {
  label = 'Xóa đối tượng';
  private saved: { objs: SceneObjectData[]; index: number[]; points: TeachingPoint[] } | null = null;
  constructor(private ids: string[]) {}
  do() {
    const all = new Set<string>(); this.ids.forEach((i) => { all.add(i); descendants(i).forEach((d) => all.add(d)); });
    const { objects, order, points } = get();
    this.saved = { objs: [...all].map((i) => objects[i]!).filter(Boolean), index: [...all].map((i) => order.indexOf(i)), points: points.filter((p) => all.has(p.deviceId)) };
    const o2 = { ...objects }; all.forEach((i) => delete o2[i]);
    touch({ objects: o2, order: order.filter((i) => !all.has(i)), selection: get().selection.filter((i) => !all.has(i)), points: points.filter((p) => !all.has(p.deviceId)) });
  }
  undo() {
    const s = this.saved!; const order = [...get().order];
    s.objs.forEach((o, k) => order.splice(Math.min(s.index[k]!, order.length), 0, o.id));
    touch({ objects: { ...get().objects, ...Object.fromEntries(s.objs.map((o) => [o.id, o])) }, order, points: [...get().points, ...s.points] });
  }
}
class Patch implements Command<Ctx> {
  private t = Date.now();
  constructor(public label: string, private id: string, private before: Partial<SceneObjectData>, private after: Partial<SceneObjectData>, private mergeable = false) {}
  private apply(p: Partial<SceneObjectData>) { const o = get().objects[this.id]; if (o) touch({ objects: { ...get().objects, [this.id]: { ...o, ...p } } }); }
  do() { this.apply(this.after); } undo() { this.apply(this.before); }
  mergeWith(n: Command<Ctx>): boolean {
    if (!(n instanceof Patch) || !this.mergeable || !n.mergeable || n.id !== this.id || n.label !== this.label || n.t - this.t > 600) return false;
    this.after = n.after; this.t = n.t; return true;
  }
}
class Reorder implements Command<Ctx> {
  label = 'Sắp xếp Scene Tree';
  constructor(private before: string[], private after: string[]) {}
  do() { touch({ order: this.after }); } undo() { touch({ order: this.before }); }
}
class SetList<K extends 'points' | 'deviceDefs' | 'assets'> implements Command<Ctx> {
  constructor(public label: string, private key: K, private before: SceneState[K], private after: SceneState[K]) {}
  do() { touch({ [this.key]: this.after } as Partial<SceneState>); } undo() { touch({ [this.key]: this.before } as Partial<SceneState>); }
}

export const actions = {
  addObject(o: Omit<SceneObjectData, 'id' | 'visible' | 'locked' | 'parentId' | 'rotation' | 'scale' | 'position'> & Partial<SceneObjectData>): string {
    const full: SceneObjectData = { id: newId('obj'), parentId: null, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], visible: true, locked: false, ...o } as SceneObjectData;
    cmds.execute(new AddObjects([full], true, `Thêm ${full.name}`)); return full.id;
  },
  removeSelected() { const s = get().selection.filter((i) => !get().objects[i]?.locked); if (s.length) cmds.execute(new RemoveObjects(s)); },
  setTransform(id: string, t: { position?: Vec3; rotation?: Quat; scale?: Vec3 }, mergeable = false) {
    const o = get().objects[id]; if (!o) return;
    const before = { position: o.position, rotation: o.rotation, scale: o.scale };
    cmds.execute(new Patch('Biến đổi ' + o.name, id, before, { ...before, ...t }, mergeable));
  },
  patch(id: string, p: Partial<SceneObjectData>, label = 'Sửa thuộc tính') {
    const o = get().objects[id]; if (!o) return;
    const before = Object.fromEntries(Object.keys(p).map((k) => [k, (o as Record<string, unknown>)[k]])) as Partial<SceneObjectData>;
    cmds.execute(new Patch(label, id, before, p));
  },
  rename: (id: string, name: string) => actions.patch(id, { name }, 'Đổi tên'),
  toggle(id: string, key: 'visible' | 'locked') { const o = get().objects[id]; if (o) actions.patch(id, { [key]: !o[key] }, key === 'visible' ? 'Ẩn/hiện' : 'Khóa/mở khóa'); },
  duplicateSelected() {
    const { selection, objects } = get(); if (!selection.length) return;
    const copies: SceneObjectData[] = []; const map = new Map<string, string>();
    const clone = (id: string, parent: string | null, top: boolean) => {
      const o = objects[id]!; const nid = newId('obj'); map.set(id, nid);
      copies.push({ ...o, id: nid, parentId: parent, name: top ? o.name + ' (bản sao)' : o.name, position: top ? [o.position[0] + 50, o.position[1] + 50, o.position[2]] : o.position, device: o.device ? { ...o.device, jointValues: { ...o.device.jointValues } } : undefined });
      get().order.map((c) => objects[c]!).filter((c) => c.parentId === id).forEach((c) => clone(c.id, nid, false));
    };
    selection.forEach((i) => clone(i, objects[i]!.parentId, true));
    cmds.transaction('Nhân bản', () => { cmds.execute(new AddObjects(copies, false)); }); set({ selection: selection.map((i) => map.get(i)!) });
  },
  group() {
    const sel = get().selection; if (sel.length < 2) return;
    const g: SceneObjectData = { id: newId('obj'), name: 'Nhóm', kind: 'group', parentId: get().objects[sel[0]!]!.parentId, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], visible: true, locked: false };
    cmds.transaction('Group', () => { cmds.execute(new AddObjects([g], false)); sel.forEach((i) => cmds.execute(new Patch('Group', i, { parentId: get().objects[i]!.parentId }, { parentId: g.id }))); });
    set({ selection: [g.id] });
  },
  ungroup() {
    const sel = get().selection; const g = get().objects[sel[0] ?? '']; if (!g || g.kind !== 'group') return;
    cmds.transaction('Ungroup', () => { childrenOf(g.id).forEach((c) => cmds.execute(new Patch('Ungroup', c.id, { parentId: g.id }, { parentId: g.parentId }))); cmds.execute(new RemoveObjects([g.id])); });
  },
  /** Reparent preserving world transform is done by caller supplying local transform (computed from live three objects). */
  reparent(id: string, parentId: string | null, local?: { position: Vec3; rotation: Quat; scale: Vec3 }) {
    if (parentId === id || (parentId && descendants(id).includes(parentId))) { logger.warn('scene', 'Không thể đặt đối tượng làm con của chính nó'); return; }
    const o = get().objects[id]!;
    cmds.execute(new Patch('Đổi cha', id, { parentId: o.parentId, position: o.position, rotation: o.rotation, scale: o.scale }, { parentId, ...(local ?? {}) }));
  },
  moveInOrder(id: string, dir: -1 | 1) {
    const o = get().objects[id]; if (!o) return; const sibs = childrenOf(o.parentId).map((s) => s.id); const k = sibs.indexOf(id), j = k + dir;
    if (j < 0 || j >= sibs.length) return;
    const order = [...get().order]; const a = order.indexOf(id), b = order.indexOf(sibs[j]!); [order[a], order[b]] = [order[b]!, order[a]!];
    cmds.execute(new Reorder(get().order, order));
  },
  select(ids: string[]) { set({ selection: ids }); },
  addAsset(a: AssetRef) { cmds.execute(new SetList('Thêm asset', 'assets', get().assets, [...get().assets, a])); },
  addDeviceDef(d: DeviceDefinition) { cmds.execute(new SetList('Thêm định nghĩa thiết bị', 'deviceDefs', get().deviceDefs, [...get().deviceDefs.filter((x) => x.id !== d.id), d])); },
  setPoints(label: string, pts: TeachingPoint[]) { cmds.execute(new SetList(label, 'points', get().points, pts)); },
  setUi(p: Partial<SceneState>) { set(p); },
  // ----- programs (Blockly owns its own undo/redo; these are project-level operations) -----
  setWorkspace(id: string, ws: unknown) { set((s) => ({ programs: s.programs.map((p) => (p.id === id ? { ...p, workspace: ws } : p)), dirty: true, rev: s.rev + 1 })); },
  addProgram(name: string, main = false, workspace?: unknown, controllerId?: string): string { const id = newId('prog'); const cid = controllerId ?? get().activeControllerId ?? undefined; set((s) => ({ programs: [...(main ? s.programs.map((p) => (p.controllerId === cid ? { ...p, main: false } : p)) : s.programs), { id, name, main, workspace, breakpoints: [], ...(cid ? { controllerId: cid } : {}) }], activeProgramId: id, dirty: true, rev: s.rev + 1 })); return id; },
  renameProgram(id: string, name: string) { set((s) => ({ programs: s.programs.map((p) => (p.id === id ? { ...p, name } : p)), dirty: true, rev: s.rev + 1 })); },
  duplicateProgram(id: string): string | null { const p = get().programs.find((x) => x.id === id); if (!p) return null; return actions.addProgram(p.name + ' (bản sao)', false, JSON.parse(JSON.stringify(p.workspace ?? null))); },
  deleteProgram(id: string) { const s = get(); if (s.programs.length <= 1) return; const rest = s.programs.filter((p) => p.id !== id); if (!rest.some((p) => p.main)) rest[0] = { ...rest[0]!, main: true }; set({ programs: rest, activeProgramId: s.activeProgramId === id ? rest[0]!.id : s.activeProgramId, dirty: true, rev: s.rev + 1 }); },
  setMainProgram(id: string) { set((s) => { const c = s.programs.find((p) => p.id === id)?.controllerId; return { programs: s.programs.map((p) => (p.controllerId === c ? { ...p, main: p.id === id } : p)), dirty: true, rev: s.rev + 1 }; }); },
  /** Switch the controller whose programs are edited and run: its own Blockly workspace is restored. */
  setActiveController(id: string | null) { const s = get(); const mine = s.programs.filter((p) => p.controllerId === id); const next = mine.find((p) => p.main) ?? mine[0]; set({ activeControllerId: id, ...(next ? { activeProgramId: next.id } : {}) }); },
  addPackageRecord(r: PackageRecord) { set((s) => ({ packages: [...s.packages.filter((x) => x.key !== r.key), r], dirty: true, rev: s.rev + 1 })); },
  addController(c: ControllerData, program?: ProgramRecord) { set((s) => ({ controllers: [...s.controllers, c], programs: program ? [...s.programs, program] : s.programs, activeControllerId: s.activeControllerId ?? c.id, ...(s.activeControllerId === null && program ? { activeProgramId: program.id } : {}), dirty: true, rev: s.rev + 1 })); }, // the first controller becomes active together with ITS program: Blockly must edit that one, not the legacy Main
  setActiveProgram(id: string) { set({ activeProgramId: id }); },
  setBreakpoints(id: string, bps: string[]) { set((s) => ({ programs: s.programs.map((p) => (p.id === id ? { ...p, breakpoints: bps } : p)), dirty: true })); },
  setConnections(list: { from: string; to: string }[]) { set((s) => ({ connections: list, dirty: true, rev: s.rev + 1 })); },
  renameSignal(id: string, name: string) { set((s) => ({ signalNames: { ...s.signalNames, [id]: name }, dirty: true, rev: s.rev + 1 })); },
  setSettings(p: Partial<Project['settings']>) { set((s) => ({ settings: { ...s.settings, ...p }, dirty: true, rev: s.rev + 1 })); },
  setLayers(p: Partial<SceneState['layers']>) { set((s) => ({ layers: { ...s.layers, ...p } })); },
  setRuntimeView(p: Partial<Pick<SceneState, 'activeBlocks' | 'diagnostics'>>) { set(p); },
  setCamera(c: Project['camera']) { set({ camera: c }); },
  replaceAll(p: Project) {
    cmds.clear();
    set({ ...initial(), dark: get().dark, meta: p.meta, objects: Object.fromEntries(p.objects.map((o) => [o.id, o])), order: p.objects.map((o) => o.id), assets: p.assets, deviceDefs: p.deviceDefinitions, packages: p.packages, controllers: p.controllers, activeControllerId: p.controllers[0]?.id ?? null, points: p.teachingPoints, camera: p.camera, programs: p.programs.length ? p.programs : initial().programs, activeProgramId: ((p.controllers[0] && p.programs.find((x) => x.controllerId === p.controllers[0]!.id && x.main)) || p.programs.find((x) => x.main) || p.programs[0] || initial().programs[0]!).id, connections: p.ioConfig.connections, signalNames: p.ioConfig.signalNames, settings: p.settings, dirty: false });
  },
  newProject(name = 'Dự án mới') { cmds.clear(); set({ ...initial(), dark: get().dark, meta: emptyProject(newId('proj'), name).meta }); },
};

export function snapshotProject(): Project {
  const s = get();
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION, meta: { ...s.meta, updatedAt: new Date().toISOString() },
    objects: s.order.map((i) => s.objects[i]!).filter(Boolean), assets: s.assets, deviceDefinitions: s.deviceDefs, packages: s.packages, controllers: s.controllers, frames: [],
    teachingPoints: s.points, camera: s.camera, programs: s.programs, ioConfig: { connections: s.connections, signalNames: s.signalNames }, settings: s.settings, simulation: { initialJoints: {} },
  };
}
export { quat };
