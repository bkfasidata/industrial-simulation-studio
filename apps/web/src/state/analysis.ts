import { create } from 'zustand';
import { mat4, type Mat4 } from '@iss/core';
import { MG400_LIMIT_PROFILES, parseReferenceData, validateAgainstDataset, type DatasetReport } from '@iss/kinematics-engine';
import type { MotionRecording } from '@iss/motion-engine';
import { classifyPose, checkTeachingPoints, sampleWorkspace, type ScenarioSpec, type PointCheck, type ReachOptions, type ReachStatus, type ScenarioResult, type WorkspaceResult, type CollisionHit } from '@iss/simulation-engine';
import { logger } from '@iss/core';
import { currentInput, mainWorkspace, robots, sim } from './sim';
import { actions, useStore } from './store';

export interface ReachParams { robotId: string; step: number; xMax: number; zMin: number; zMax: number; orientations: number[]; withCollision: boolean; nearLimitDeg: number }
export interface TrajPreview { robotId: string; kind: 'MOVE_J' | 'MOVE_L'; recording: MotionRecording; hits: { sampleIndex: number; t: number; hits: CollisionHit[] }[]; world: [number, number, number][]; label: string }
export interface DryRun { paths: Record<string, { t: number; pos: [number, number, number]; joints: number[] }[]>; collisions: ScenarioResult['collisions']; result: ScenarioResult }
interface AnalysisState {
  reach: { result: WorkspaceResult; base: Mat4; robotId: string; params: ReachParams } | null; reachBusy: number | null; reachCancel: { cancelled: boolean } | null; pointChecks: PointCheck[]; sliceView: { plane: 'XY' | 'XZ' | 'YZ'; offset: number } | null; reachFilter: Record<ReachStatus, boolean>;
  traj: TrajPreview | null; dry: DryRun | null; dryBusy: boolean; showExecuted: boolean;
  dryProgress: string; scenarioProgress: string;
  scenarios: { A: ScenarioResult | null; B: ScenarioResult | null; busy: boolean };
  validation: DatasetReport | null; focusCollision: { point: [number, number, number]; id: number } | null;
}
export const useAnalysis = create<AnalysisState>(() => ({ reach: null, reachBusy: null, reachCancel: null, pointChecks: [], sliceView: null, reachFilter: { ok: true, 'near-limit': true, 'near-singular': true, 'limit-violation': true, unreachable: false, collision: true, check: true }, traj: null, dry: null, dryBusy: false, showExecuted: true, dryProgress: '', scenarioProgress: '', scenarios: { A: null, B: null, busy: false }, validation: null, focusCollision: null }));
const set = useAnalysis.setState, get = useAnalysis.getState;

function reachOptions(robotId: string, p: Pick<ReachParams, 'orientations' | 'nearLimitDeg' | 'withCollision'>): ReachOptions {
  const r = robots.get(robotId)!; const o: ReachOptions = { tool: { x: r.tool[0], y: r.tool[1], z: r.tool[2] }, limits: MG400_LIMIT_PROFILES.find((x) => x.id === useStore.getState().settings.robotLimitProfile)?.limits ?? MG400_LIMIT_PROFILES[0]!.limits, orientations: p.orientations.length ? p.orientations : undefined, nearLimitDeg: p.nearLimitDeg };
  if (p.withCollision && sim.workcell.collisionMode !== 'disabled') o.collision = sim.workcell.reachCollision(robotId);
  return o;
}
export async function runReach(p: ReachParams): Promise<void> {
  if (!robots.has(p.robotId)) return; const sig = { cancelled: false }; set({ reachBusy: 0, reachCancel: sig });
  const grid = { min: [0, -p.xMax, p.zMin] as [number, number, number], max: [p.xMax, p.xMax, p.zMax] as [number, number, number], stepMm: p.step }; // half-space x ≥ 0 is enough for a symmetric-in-J1 robot only when J1 limits are symmetric; we sample the full ±y
  grid.min[0] = -p.xMax;
  const o = reachOptions(p.robotId, p); const key = p.withCollision ? `col:${JSON.stringify([sim.workcell.input.objects, sim.workcell.input.deviceDefs, sim.workcell.input.assets])}:${sim.workcell.worldMatrix(p.robotId).join()}` : undefined;
  const res = await sampleWorkspace(grid, { ...o, key, signal: sig, onProgress: (f) => set({ reachBusy: f }), keepStatuses: ['ok', 'near-limit', 'near-singular', 'limit-violation', 'collision', 'check'] });
  if (!res) { set({ reachBusy: null, reachCancel: null }); logger.warn('reach', 'Đã hủy phân tích vùng làm việc'); return; }
  set({ reach: { result: res, base: sim.workcell.worldMatrix(p.robotId), robotId: p.robotId, params: p }, reachBusy: null, reachCancel: null });
  actions.setLayers({ workspace: true }); logger.info('reach', `Vùng làm việc: ${res.counts.ok} OK, ${res.counts['near-limit']} gần giới hạn, ${res.counts['limit-violation']} vượt giới hạn khớp, ${res.layers.kinematicOnly} với tới được về hình học, ${res.layers.withinLimits} trong giới hạn khớp (${res.computeMs.toFixed(0)} ms)`);
}
export const cancelReach = () => get().reachCancel && (get().reachCancel!.cancelled = true);
export function checkPoints(robotId: string, p: Pick<ReachParams, 'orientations' | 'nearLimitDeg' | 'withCollision'>): void {
  const pts = useStore.getState().points.filter((x) => x.deviceId === robotId); set({ pointChecks: checkTeachingPoints(pts, reachOptions(robotId, p)) });
}
export function previewMotion(robotId: string, kind: 'MOVE_J' | 'MOVE_L', pointId: string): string | null {
  const pt = useStore.getState().points.find((x) => x.id === pointId); const r = robots.get(robotId); if (!pt || !r) return 'Thiếu robot hoặc điểm';
  const cmd = { id: 'preview', type: kind, target: kind === 'MOVE_J' ? pt.joints : pt.cartesian, speedPercent: r.speed } as const;
  const err = r.mc.validatePath(cmd); const pv = sim.workcell.previewMotion(robotId, cmd); if (!pv) return 'Không xem trước được';
  const M = sim.workcell.worldMatrix(robotId); const world = pv.recording.samples.map((s) => mat4.transformPoint(M, [s.tcp[0]!, s.tcp[1]!, s.tcp[2]!]));
  set({ traj: { robotId, kind, recording: pv.recording, hits: pv.hits, world, label: `${kind === 'MOVE_J' ? 'MoveJ' : 'MoveL'} → ${pt.name}` } }); actions.setLayers({ trajectory: true }); return err;
}
/** Headless runs happen in a Web Worker so the UI stays responsive; cancelling terminates the worker. */
const jobs: Partial<Record<'dry' | 'scenario', () => void>> = {};
function runInWorker(kind: 'dry' | 'scenario', spec: ScenarioSpec, onProgress: (text: string) => void): Promise<ScenarioResult | null> {
  jobs[kind]?.();
  return new Promise((resolve) => {
    const w = new Worker(new URL('../workers/scenario.worker.ts', import.meta.url), { type: 'module' });
    const finish = (r: ScenarioResult | null) => { w.terminate(); delete jobs[kind]; resolve(r); };
    jobs[kind] = () => finish(null);
    w.onmessage = (e) => {
      const d = e.data;
      if (d.type === 'progress') onProgress(d.stopAfterCycles !== undefined ? `chu kỳ ${Math.min(d.cycles, d.stopAfterCycles)}/${d.stopAfterCycles} · ${d.simSeconds.toFixed(0)} s mô phỏng` : `${d.simSeconds.toFixed(0)} s mô phỏng (tối đa ${d.maxSimSeconds})`);
      else if (d.type === 'done') finish(d.result as ScenarioResult);
      else { logger.error('analysis', `Lỗi chạy nền: ${d.message}`); finish(null); }
    };
    w.onerror = (e) => { logger.error('analysis', `Worker lỗi: ${e.message}`); finish(null); };
    w.postMessage(spec);
  });
}
export const cancelDryRun = () => jobs.dry?.();
export const cancelScenario = () => jobs.scenario?.();
/** Check a whole program BEFORE running: a dry-run on a COPY of the project under the current scenario (no side effects on the live scene). */
export async function dryRun(): Promise<void> {
  const ws = mainWorkspace(); if (!ws) return; set({ dryBusy: true, dryProgress: 'Đang khởi động…' });
  const st = useStore.getState().settings; const result = await runInWorker('dry', { name: 'dry-run', input: currentInput(), workspace: ws, mode: 'kinematic', collisionMode: st.collisionMode === 'disabled' ? 'warn' : st.collisionMode === 'stop' || st.collisionMode === 'pause' ? 'warn' : st.collisionMode, recordPaths: true, maxSimSeconds: 180 }, (text) => set({ dryProgress: text }));
  if (!result) { set({ dryBusy: false, dryProgress: '' }); logger.warn('trajectory', 'Dry-run đã hủy hoặc lỗi'); return; }
  set({ dry: { paths: result.paths ?? {}, collisions: result.collisions, result }, dryBusy: false, dryProgress: '' });
  logger.info('trajectory', result.compileErrors.length ? `Dry-run không chạy được: ${result.compileErrors[0]}` : `Dry-run (kịch bản hiện tại, Kinematic): ${result.state}, ${result.simSeconds.toFixed(1)} s mô phỏng, ${result.collisions?.length ?? 0} va chạm`); actions.setLayers({ trajectory: true });
}
export const clearTrajectories = () => { set({ traj: null, dry: null }); sim.pathLog.clear(); };
export async function runComparison(slot: 'A' | 'B', scales: { robot: number; conveyor: number }, name: string, cycles?: number): Promise<void> {
  const ws = mainWorkspace(); if (!ws) return; set((s) => ({ scenarios: { ...s.scenarios, busy: true }, scenarioProgress: 'Đang khởi động…' }));
  const res = await runInWorker('scenario', { name, input: currentInput(), workspace: ws, robotSpeedScale: scales.robot, conveyorSpeedScale: scales.conveyor, mode: 'kinematic', maxSimSeconds: 900, stopAfterCycles: cycles }, (text) => set({ scenarioProgress: text }));
  set((s) => ({ scenarios: { ...s.scenarios, ...(res ? { [slot]: res } : {}), busy: false }, scenarioProgress: '' }));
}
export function importValidationData(text: string): DatasetReport {
  const { rows, errors } = parseReferenceData(text); const rep = validateAgainstDataset(rows); const out = errors.length ? { ...rep, note: `${rep.note} Lỗi dữ liệu: ${errors.slice(0, 3).join('; ')}` } : rep; set({ validation: out }); return out;
}
void classifyPose;

/** "Kiểm tra chương trình": compile + Teaching Point reachability + dry-run on a copy (collisions), summarised in one line. */
export async function validateAllNow(): Promise<string> {
  const { compileAll } = await import('./sim'); const c = compileAll(); const errs = c.diagnostics.filter((d) => d.severity === 'error').length, warns = c.diagnostics.length - errs;
  for (const id of robots.keys()) checkPoints(id, { orientations: [], nearLimitDeg: 3, withCollision: sim.workcell.collisionMode !== 'disabled' });
  const bad = get().pointChecks.filter((p) => !['ok', 'near-limit', 'near-singular'].includes(p.result.status)).length;
  let col = 0; let ran = false; if (errs === 0) { set({ dry: null }); await dryRun(); ran = !!get().dry; col = get().dry?.collisions?.length ?? 0; }
  const msg = `Kiểm tra: ${errs} lỗi, ${warns} cảnh báo · ${bad}/${get().pointChecks.length} điểm có vấn đề tiếp cận · ${errs ? 'chưa dry-run (còn lỗi biên dịch)' : ran ? `${col} va chạm trong dry-run` : 'dry-run đã hủy'}`;
  logger.info('check', msg); lastCheck.set(msg); return msg;
}
export const lastCheck = { text: '', set(t: string) { this.text = t; useAnalysis.setState({}); } };
