import { create } from 'zustand';
import { logger } from '@iss/core';
import { MG400_DEFINITION } from '@iss/device-engine';
import { BlockRegistry, type ProgState, type Snapshot, type Value } from '@iss/program-runtime';
import { RobotDevice, Simulation, initRapier, rapierReady, classifyPose, sampleWorkspace, clearWorkspaceCache, runScenario, buildReport, type Metrics, type CollisionRecord, type ScenarioResult, type CollisionMode, MG400_DEF_ID, buildCompileContext, compileProgramSet, type SetDiagnostic, type SimDevice } from '@iss/simulation-engine';
import { MG400_LIMITS_DEG } from '@iss/kinematics-engine';
import type { PackageSnapshot } from '@iss/device-package';
import { useStore, actions } from './store';

export { MG400_DEF_ID, MG400_LIMITS_DEG };
export const registry = new BlockRegistry();

/** UI mirror of simulation state (updated ≈10 Hz; the 3D view reads the engine directly each frame). */
export const useSim = create<{
  tick: number; runtime: ProgState; runtimeError?: string; paused: boolean; speed: number; simTime: number; progTime: number;
  cycleTime: number | null; cycles: number; snapshot: Snapshot | null; registryVersion: number; pausedAt?: string;
  /** per virtual controller: runtime state, error, mirrored ≈10 Hz */
  controllers: Record<string, { state: ProgState; error?: string; blocks: string[] }>;
  collisions: CollisionRecord[]; collisionCounts: { run: number; idle: number }; colliding: string[]; metrics: Metrics | null; engineReady: boolean; physicsStats: { dynamic: number; sleeping: number; stepMs: number } | null; tickMs: number;
}>(() => ({ tick: 0, runtime: 'idle', paused: false, speed: 1, simTime: 0, progTime: 0, cycleTime: null, cycles: 0, snapshot: null, registryVersion: 0, controllers: {}, collisions: [], collisionCounts: { run: 0, idle: 0 }, colliding: [], metrics: null, engineReady: false, physicsStats: null, tickMs: 0 }));

let loopTimes = new Map<string, number>(); let outerBlock: string | null = null;
export const sim: Simulation = new Simulation((l, m) => logger.log(l, 'sim', m), {
  onBlocks: (b) => useStore.setState({ activeBlocks: b }),
  onState: (s, e) => {
    useSim.setState({ runtime: s, runtimeError: e?.message, pausedAt: s === 'paused' ? useSim.getState().pausedAt : undefined });
    if (s === 'completed') logger.info('program', `Chương trình hoàn tất tại ${sim.interp.time.toFixed(2)} s mô phỏng`);
    if (s === 'error' && e) logger.error('program', `Lỗi tại khối ${e.blockId ?? '?'} (tác vụ ${e.task}): ${e.message}`);
    if (s === 'ready' || s === 'idle') useStore.setState({ activeBlocks: [] });
    if (s === 'ready' || s === 'completed' || s === 'error') pendingRebuildIfAny();
  },
  onPause: (reason, blockId, task) => { useSim.setState({ pausedAt: blockId }); logger.info('program', `Tạm dừng (${reason === 'breakpoint' ? 'breakpoint' : reason === 'step' ? 'bước' : 'người dùng'})${blockId ? ` tại khối ${blockId}` : ''}${task ? ` — tác vụ ${task}` : ''}`); },
  onAction: (r) => { if (r.status === 'failed') logger.error('program', `Hành động ${r.action} thất bại: ${r.error}`); },
  onIteration: (blockId, depth, time) => {
    if (depth !== 0) return;
    if (outerBlock === null) outerBlock = blockId;
    if (blockId !== outerBlock) return;
    const prev = loopTimes.get(blockId); loopTimes.set(blockId, time);
    if (prev !== undefined) useSim.setState({ cycleTime: time - prev });
  },
});

// ---------- views compatible with Phase 1 call sites ----------
class DeviceMapView<T extends SimDevice> {
  constructor(private filter: (d: SimDevice) => d is T) {}
  get(id: string): T | undefined { const d = sim.workcell.devices.get(id); return d && this.filter(d) ? d : undefined; }
  has(id: string): boolean { return !!this.get(id); }
  keys(): string[] { return [...sim.workcell.devices].filter(([, d]) => this.filter(d)).map(([k]) => k); }
  values(): T[] { return [...sim.workcell.devices.values()].filter(this.filter); }
  get size(): number { return this.values().length; }
  [Symbol.iterator](): Iterator<[string, T]> { return ([...sim.workcell.devices].filter((e): e is [string, T] => this.filter(e[1])))[Symbol.iterator](); }
}
export const robots = new DeviceMapView((d): d is RobotDevice => d instanceof RobotDevice);
export const devices = new DeviceMapView((d): d is SimDevice => !(d instanceof RobotDevice));
export const allDevices = new DeviceMapView((d): d is SimDevice => true);

// ---------- engine boot, modes ----------
export async function bootEngines(): Promise<void> { await initRapier(); useSim.setState({ engineReady: true }); applyModes(); }
function applyModes(): void {
  const st = useStore.getState().settings; sim.workcell.mode = st.simMode === 'physics' && rapierReady() ? 'physics' : 'kinematic';
  sim.setCollisionMode(rapierReady() ? st.collisionMode : 'disabled');
}
export function setSimMode(m: 'kinematic' | 'physics'): string | null {
  if (m === 'physics' && !rapierReady()) return 'Engine vật lý chưa sẵn sàng';
  if (['running', 'waiting', 'paused'].includes(sim.interp.state)) return 'Dừng chương trình trước khi đổi chế độ mô phỏng';
  actions.setSettings({ simMode: m }); syncSimWithScene(true); logger.info('sim', `Chế độ mô phỏng: ${m === 'physics' ? 'Hybrid Physics' : 'Kinematic'}`); return null;
}
export function setCollisionMode(m: CollisionMode): void { actions.setSettings({ collisionMode: m }); sim.setCollisionMode(rapierReady() ? m : 'disabled'); if (m === 'disabled') sim.clearCollisionLog(); logger.info('sim', `Collision: ${m}`); }

// ---------- keeping the workcell in sync with the project ----------
let pristine = true; let pending = false;
const running = () => ['running', 'waiting', 'paused'].includes(sim.interp.state);
function captureLiveRobots(objects: ReturnType<typeof useStore.getState>['objects']) {
  const out = { ...objects };
  for (const [id, r] of robots) { const o = out[id]; if (o?.device) out[id] = { ...o, device: { ...o.device, robotJoints: [...r.mc.joints] } }; }
  return out;
}
function inputFromStore(live: boolean) {
  const s = useStore.getState();
  return { objects: Object.values(live ? captureLiveRobots(s.objects) : s.objects).sort((a, b) => s.order.indexOf(a.id) - s.order.indexOf(b.id)), deviceDefs: s.deviceDefs, points: s.points, connections: s.connections, signalNames: s.signalNames, assets: s.assets, packages: Object.fromEntries(s.packages.map((p) => [p.key, p as unknown as PackageSnapshot])), controllers: s.controllers };
}
export function syncSimWithScene(force = false): void {
  if ((running() || controllersLive()) && !force) { pending = true; return; }
  sim.interp.stop(); applyModes(); sim.build(inputFromStore(true)); pristine = true; pending = false;
  registry.syncDevices([MG400_DEFINITION, ...[...sim.workcell.devices.values()].map((d) => d.def)]);
  mirrorControllers(); useSim.setState((s) => ({ registryVersion: s.registryVersion + 1 }));
}
// ---------- virtual controllers ----------
const LIVE = ['running', 'waiting', 'paused'];
export function mirrorControllers(): void {
  const out: ReturnType<typeof useSim.getState>['controllers'] = {};
  for (const rt of sim.controllers.values()) out[rt.id] = { state: rt.interp.state, error: rt.interp.error?.message, blocks: rt.activeBlocks };
  useSim.setState({ controllers: out });
  const act = useStore.getState().activeControllerId; const rt = act ? sim.controllers.get(act) : undefined; if (rt) useStore.setState({ activeBlocks: rt.activeBlocks });
}
sim.onControllerChange = (id) => {
  mirrorControllers(); const rt = sim.controllers.get(id); if (!rt) return;
  if (rt.interp.state === 'error' && rt.interp.error) logger.error('controller', `[${rt.name}] lỗi tại khối ${rt.interp.error.blockId ?? '?'}: ${rt.interp.error.message}`);
  if (rt.interp.state === 'completed') logger.info('controller', `[${rt.name}] hoàn tất tại ${sim.time.toFixed(2)} s`);
};
export const controllersLive = (): boolean => [...sim.controllers.values()].some((r) => LIVE.includes(r.interp.state));
/** Compile the programs of every controller with ITS OWN context (own robot, own ports) and load them into the controller runtimes. */
export function compileControllers(only?: string): boolean {
  const st = useStore.getState(); let ok = true; const all: SetDiagnostic[] = [];
  for (const c of st.controllers) {
    if (only && c.id !== only) continue; if (!sim.controllers.has(c.id)) continue;
    const progs = st.programs.filter((p) => p.controllerId === c.id); if (!progs.length) { logger.warn('compiler', `Controller "${c.name}" chưa có chương trình`); continue; }
    const r = compileProgramSet(progs.map((p) => ({ id: p.id, name: p.name, main: p.main, workspace: p.workspace })), buildCompileContext(sim.workcell, registry, c.id));
    all.push(...r.diagnostics); if (r.hasErrors) { ok = false; r.diagnostics.filter((d) => d.severity === 'error').forEach((d) => logger.error('compiler', `[${c.name}] ${d.message}${d.blockId ? ` (khối ${d.blockId})` : ''}`)); continue; }
    sim.loadController(c.id, r.program);
  }
  useStore.setState({ diagnostics: all }); return ok;
}
function prepareControllerRun(): void { if (!pristine || [...sim.controllers.values()].some((r) => ['completed', 'error'].includes(r.interp.state))) { sim.reset(); syncPointsAndIo(); } pristine = false; }
export function runController(id: string): boolean {
  const rt = sim.controllers.get(id); if (!rt) return false; if (LIVE.includes(rt.interp.state)) return false;
  prepareControllerRun(); if (!compileControllers()) { mirrorControllers(); return false; }
  sim.startController(id); logger.info('controller', `Chạy ${rt.name}`); mirrorControllers(); return true;
}
export function runAllControllers(): boolean {
  if (controllersLive()) return false; prepareControllerRun(); if (!compileControllers()) { mirrorControllers(); return false; }
  sim.startAll(); logger.info('controller', 'Chạy tất cả controller'); mirrorControllers(); return true;
}
export const pauseController = (id: string) => { sim.pauseController(id); mirrorControllers(); };
export const resumeController = (id: string) => { sim.resumeController(id); mirrorControllers(); };
export const stopController = (id: string) => { sim.stopController(id); mirrorControllers(); };
export const pauseAllControllers = () => { sim.pauseAll(); mirrorControllers(); };
export const resumeAllControllers = () => { sim.resumeAll(); mirrorControllers(); };
export const stopAllControllers = () => { sim.stopAll(); mirrorControllers(); };
export function resetAllControllers(): void { sim.reset(); syncPointsAndIo(); pristine = true; mirrorControllers(); useStore.setState({ activeBlocks: [] }); }

function pendingRebuildIfAny(): void { if (pending && !running() && !controllersLive()) syncSimWithScene(); }
/** Cheap in-place updates that must not reset the world. */
export function syncPointsAndIo(): void {
  const s = useStore.getState(); sim.workcell.input = { ...sim.workcell.input, points: s.points, connections: s.connections, signalNames: s.signalNames };
  sim.workcell.bus.connections = [];
  for (const c of s.connections) { const r = sim.workcell.bus.connect(c.from, c.to); if (!r.ok) logger.warn('io', `Kết nối ${c.from} → ${c.to}: ${r.error}`); }
  for (const [id, n] of Object.entries(s.signalNames)) sim.workcell.bus.rename(id, n);
}
let subscribed = false; let flushing = false; // flushSimToStore only persists live values; it must never rebuild the world

export function startSceneSync(): void {
  if (subscribed) return; subscribed = true;
  useStore.subscribe((s, p) => {
    if (flushing) return;
    if (s.objects !== p.objects || s.deviceDefs !== p.deviceDefs || s.order !== p.order || s.assets !== p.assets) syncSimWithScene();
    else if (s.points !== p.points || s.connections !== p.connections || s.signalNames !== p.signalNames) syncPointsAndIo();
  });
}
/** Write live simulation values back into project objects (no undo entry) before saving. */
export function flushSimToStore(): void {
  const s = useStore.getState(); const objects = { ...s.objects };
  for (const [id, r] of robots) { const o = objects[id]; if (o?.device) objects[id] = { ...o, device: { ...o.device, robotJoints: [...(pristine ? r.mc.joints : r.initial)] } }; }
  for (const [id, d] of devices) { const o = objects[id]; if (o?.device) objects[id] = { ...o, device: { ...o.device, jointValues: pristine ? { ...d.state.joints } : { ...(o.device.jointValues ?? {}) } } }; }
  flushing = true; try { useStore.setState({ objects }); } finally { flushing = false; }
}

// ---------- manual device control (Properties panel / jog) ----------
export function startManual(deviceId: string, action: string, args: Record<string, Value> = {}): string | null {
  const r = sim.workcell.host.devices.startAction({ task: 'manual', device: deviceId, action, args });
  return r.ok ? null : r.error === 'busy' ? `Thiết bị đang được tác vụ "${r.conflictWith}" điều khiển` : r.error;
}

// ---------- programs ----------
export interface CompileOutcome { ok: boolean; diagnostics: SetDiagnostic[] }
export function compileAll(): CompileOutcome & { program: ReturnType<typeof compileProgramSet>['program'] } {
  const st = useStore.getState(); const cx = buildCompileContext(sim.workcell, registry);
  const r = compileProgramSet(st.programs.map((p) => ({ id: p.id, name: p.name, main: p.main, workspace: p.workspace })), cx);
  useStore.setState({ diagnostics: r.diagnostics }); return { ok: !r.hasErrors, diagnostics: r.diagnostics, program: r.program };
}
function prepareRun(): void {
  if (!pristine || sim.interp.state === 'completed' || sim.interp.state === 'error') { sim.reset(); syncPointsAndIo(); }
  else for (const [, r] of robots) r.setInitial(r.mc.joints); // Reset returns to the pose the run started from
  // robots' initial pose = pose at run start; make later rebuilds use it too
  flushInitialForRebuild();
  pristine = false; loopTimes = new Map(); outerBlock = null; useSim.setState({ cycleTime: null });
}
function flushInitialForRebuild(): void {
  const input = sim.workcell.input; const objects = input.objects.map((o) => { const r = robots.get(o.id); return r && o.device ? { ...o, device: { ...o.device, robotJoints: [...r.initial] } } : o; });
  sim.workcell.input = { ...input, objects };
}
export function runProgram(): boolean {
  if (['running', 'waiting', 'paused'].includes(sim.interp.state)) return false;
  const c = compileAll();
  if (!c.ok) { c.diagnostics.filter((d) => d.severity === 'error').forEach((d) => logger.error('compiler', `${d.message}${d.blockId ? ` (khối ${d.blockId})` : ''}`)); useSim.setState({ runtime: 'error', runtimeError: 'Chương trình có lỗi biên dịch — xem danh sách lỗi' }); return false; }
  c.diagnostics.filter((d) => d.severity === 'warning').forEach((d) => logger.warn('compiler', d.message));
  prepareRun(); sim.load(c.program);
  const bps = new Set(useStore.getState().programs.flatMap((p) => p.breakpoints)); sim.interp.breakpoints.clear(); bps.forEach((b) => sim.interp.breakpoints.add(b));
  sim.interp.start(); logger.info('program', 'Bắt đầu chạy chương trình'); return true;
}
export function pauseProgram(): void { if (running()) sim.interp.pause(); else { sim.paused = !sim.paused; useSim.setState({ paused: sim.paused }); } }
export function resumeProgram(): void { if (sim.interp.state === 'paused') sim.interp.resume(); else { sim.paused = false; useSim.setState({ paused: false }); } }
export function stopProgram(): void { sim.interp.stop(); sim.workcell.robots.forEach((r) => r.cancel()); }
export function resetProgram(): void { sim.reset(); syncPointsAndIo(); pristine = true; loopTimes = new Map(); outerBlock = null; useStore.setState({ activeBlocks: [] }); useSim.setState({ runtime: sim.interp.state, runtimeError: undefined, cycleTime: null, pausedAt: undefined }); }
export function stepProgram(mode: 'into' | 'over'): void {
  if (sim.interp.state === 'ready' || sim.interp.state === 'idle') { const c = compileAll(); if (!c.ok) { logger.error('compiler', 'Chương trình có lỗi biên dịch'); return; } prepareRun(); sim.load(c.program); sim.interp.breakpoints.clear(); }
  mode === 'into' ? sim.interp.stepInto() : sim.interp.stepOver();
}
export function setSpeed(v: number): void { sim.speed = v; useSim.setState({ speed: v }); }
export function setBreakpoint(programId: string, blockId: string, on: boolean): void {
  const p = useStore.getState().programs.find((x) => x.id === programId); if (!p) return;
  const set = new Set(p.breakpoints); on ? set.add(blockId) : set.delete(blockId); actions.setBreakpoints(programId, [...set]);
  if (on) sim.interp.breakpoints.add(blockId); else sim.interp.breakpoints.delete(blockId);
}

let lastUi = 0;
export function frame(realDt: number): void {
  const t0 = performance.now(); sim.advance(realDt); const tickMs = performance.now() - t0;
  const now = performance.now();
  if (now - lastUi > 100) { lastUi = now; useSim.setState((s) => ({ tickMs, tick: s.tick + 1, simTime: sim.time, progTime: sim.interp.time, cycles: sim.interp.cycles, snapshot: running() || sim.interp.state === 'completed' || sim.interp.state === 'error' ? sim.interp.snapshot() : null, collisions: sim.collisionLog.slice(-200), collisionCounts: { ...sim.collisionCounts }, colliding: [...sim.workcell.colliding], physicsStats: sim.workcell.physics ? { dynamic: sim.workcell.physics.stats().dynamic, sleeping: sim.workcell.physics.stats().sleeping, stepMs: sim.workcell.physics.lastStepMs } : null, metrics: running() || sim.interp.state === 'completed' || sim.interp.state === 'error' ? sim.metrics() : s.metrics })); }
}

export const currentInput = () => inputFromStore(false);
export const mainWorkspace = () => { const s = useStore.getState(); return (s.programs.find((p) => p.main) ?? s.programs[0])?.workspace as import('@iss/program-runtime').JWorkspace | undefined; };
sim.recordPaths = true; // TCP path recording (≈50 Hz) powers the "executed trajectory" layer
