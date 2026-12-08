import { create } from 'zustand';
import { logger, newId } from '@iss/core';
import { MotionController, SimulationClock, createMg400Solver, type RobotSolver } from '@iss/motion-engine';
import { dataDrivenBehavior, type DeviceBehavior } from '@iss/device-engine';
import { ProgramRuntime, compileBlockly, validateReferences, type ActionDispatcher, type BlocklyJson, type RuntimeState } from '@iss/program-runtime';
import { MG400_URDF_LIMITS_DEG } from '@iss/kinematics-engine';
import { useStore } from './store';

export const MG400_DEF_ID = 'builtin:mg400';
export const clock = new SimulationClock();
export interface Robot { mc: MotionController; solver: RobotSolver; initial: number[] }
export const robots = new Map<string, Robot>();
export const devices = new Map<string, DeviceBehavior>();

/** Lightweight UI mirror of simulation state, updated ~10 Hz so React is not re-rendered per frame. */
export const useSim = create<{ tick: number; runtime: RuntimeState; runtimeError?: string; paused: boolean; speed: number; simTime: number }>(() => ({ tick: 0, runtime: 'idle', paused: false, speed: 1, simTime: 0 }));

export function syncSimWithScene(): void {
  const { objects, deviceDefs } = useStore.getState();
  for (const id of [...robots.keys()]) if (!objects[id]) robots.delete(id);
  for (const id of [...devices.keys()]) if (!objects[id]) devices.delete(id);
  for (const o of Object.values(objects)) {
    if (o.kind !== 'device' || !o.device) continue;
    if (o.device.definitionId === MG400_DEF_ID) {
      if (!robots.has(o.id)) {
        const solver = createMg400Solver(o.device.toolOffset ? { x: o.device.toolOffset[0], y: o.device.toolOffset[1], z: o.device.toolOffset[2] } : undefined);
        const initial = o.device.robotJoints ?? [0, 0, 0, 0];
        robots.set(o.id, { mc: new MotionController(solver, initial), solver, initial: [...initial] });
      }
    } else if (!devices.has(o.id)) {
      const def = deviceDefs.find((d) => d.id === o.device!.definitionId);
      if (def) devices.set(o.id, dataDrivenBehavior(def, o.id, { joints: o.device.jointValues }));
      else logger.warn('device', `Thiếu định nghĩa thiết bị ${o.device.definitionId} cho "${o.name}"`);
    }
  }
}
/** Write live sim values back into project objects (no undo entry) before saving. */
export function flushSimToStore(): void {
  const s = useStore.getState(); const objects = { ...s.objects };
  robots.forEach((r, id) => { const o = objects[id]; if (o?.device) objects[id] = { ...o, device: { ...o.device, robotJoints: [...r.mc.joints] } }; });
  devices.forEach((d, id) => { const o = objects[id]; if (o?.device) objects[id] = { ...o, device: { ...o.device, jointValues: { ...d.state.joints } } }; });
  useStore.setState({ objects });
}

let runtime: ProgramRuntime | null = null;
let programInitial = new Map<string, number[]>();
let mid = 0;
const dispatcher: ActionDispatcher = {
  dispatch(i) {
    const r = robots.get(i.deviceId); if (!r) return { ok: false, error: `Robot "${i.deviceId}" không tồn tại` };
    const p = useStore.getState().points.find((x) => x.id === i.targetId); if (!p) return { ok: false, error: `Điểm "${i.targetId}" không tồn tại` };
    const id = `mv_${++mid}`;
    r.mc.enqueue({ id, type: i.type, target: i.type === 'MOVE_J' ? p.joints : p.cartesian, speedPercent: i.speedPercent });
    return { ok: true, handle: `${i.deviceId}|${id}` };
  },
  poll(h) { const [d, id] = h.split('|') as [string, string]; const rec = robots.get(d)?.mc.status(id); if (!rec) return { status: 'error', error: 'Mất lệnh chuyển động' }; return { status: rec.status === 'queued' ? 'running' : rec.status, error: rec.error }; },
  cancel(h) { const [d, id] = h.split('|') as [string, string]; robots.get(d)?.mc.cancel(id); },
};

export function simStep(dt: number): void {
  robots.forEach((r) => r.mc.step(dt)); devices.forEach((d) => d.step(dt)); runtime?.step(dt);
}
export function getRuntime(): ProgramRuntime | null { return runtime; }

export function runProgram(): void {
  const st = useStore.getState();
  if (runtime?.state === 'running') return;
  const comp = compileBlockly((st.program ?? {}) as BlocklyJson, newId('prog'));
  if (!comp.program) { comp.errors.forEach((e) => logger.error('program', e.message + (e.blockId ? ` (khối ${e.blockId})` : ''))); useSim.setState({ runtime: 'error', runtimeError: comp.errors[0]?.message }); if (comp.errors[0]?.blockId) useStore.setState({ highlightBlock: comp.errors[0].blockId }); return; }
  const issues = validateReferences(comp.program.instructions, { deviceIds: new Set(robots.keys()), points: new Map(st.points.map((p) => [p.id, { deviceId: p.deviceId }])) });
  if (issues.length) { issues.forEach((e) => logger.error('program', `${e.message} (khối ${e.blockId})`)); useSim.setState({ runtime: 'error', runtimeError: issues[0]!.message }); useStore.setState({ highlightBlock: issues[0]!.blockId }); return; }
  programInitial = new Map([...robots].map(([id, r]) => [id, [...r.mc.joints]]));
  runtime = new ProgramRuntime(comp.program, dispatcher, {
    onBlock: (b) => useStore.setState({ highlightBlock: b }),
    onState: (s, e) => { useSim.setState({ runtime: s, runtimeError: e }); logger.info('program', `Trạng thái chương trình: ${s}${e ? ' — ' + e : ''}`); },
  });
  runtime.start();
}
export function stopProgram(): void { runtime?.stop(); robots.forEach((r) => r.mc.cancel()); }
export function resetProgram(): void {
  runtime?.reset(); robots.forEach((r, id) => { r.mc.cancel(); const j = programInitial.get(id); if (j) r.mc.setJoints(j); });
  useSim.setState({ runtime: 'idle', runtimeError: undefined }); useStore.setState({ highlightBlock: null });
}

let lastUi = 0;
export function frame(realDt: number): void {
  useSim.getState().paused ? 0 : clock.advance(realDt, simStep);
  const now = performance.now();
  if (now - lastUi > 100) { lastUi = now; useSim.setState((s) => ({ tick: s.tick + 1, simTime: clock.simTime })); }
}
export { MG400_URDF_LIMITS_DEG };
