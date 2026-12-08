import { BlockRegistry, type JWorkspace, type ProgState } from '@iss/program-runtime';
import { compareMetrics, type Comparison, type Metrics } from './analytics';
import { compileForWorkcell } from './context';
import type { CollisionMode } from './collision';
import { Simulation } from './simulation';
import type { WorkcellInput } from './workcell';

export interface ScenarioSpec { name: string; input: WorkcellInput; workspace: JWorkspace; mode?: 'kinematic' | 'physics'; robotSpeedScale?: number; conveyorSpeedScale?: number; recordPaths?: boolean; maxSimSeconds?: number; stopAfterCycles?: number; collisionMode?: CollisionMode; physicsSubsteps?: number; /** called once per simulated second */ onProgress?: (p: { simSeconds: number; cycles: number; maxSimSeconds: number; stopAfterCycles?: number }) => void }
export interface ScenarioResult { name: string; metrics: Metrics; state: ProgState; error?: string; wallMs: number; simSeconds: number; mode: 'kinematic' | 'physics'; scales: { robot: number; conveyor: number }; compileErrors: string[]; paths?: Record<string, { t: number; pos: [number, number, number]; joints: number[] }[]>; collisions?: import('./simulation').CollisionRecord[] }
/** Headless run of a program on a COPY of the project (never touches the design data). Used for scenario comparison and batch checks. */
export function runScenario(spec: ScenarioSpec): ScenarioResult {
  const t0 = performance.now(); const sim = new Simulation(); sim.workcell.mode = spec.mode ?? 'kinematic'; sim.workcell.scales = { robotSpeed: spec.robotSpeedScale ?? 1, conveyorSpeed: spec.conveyorSpeedScale ?? 1 };
  sim.recordPaths = !!spec.recordPaths; sim.build(spec.input); sim.setCollisionMode(spec.collisionMode ?? 'disabled'); const r = compileForWorkcell(spec.workspace, sim.workcell, new BlockRegistry(), spec.name);
  const errs = r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message);
  if (errs.length) return { name: spec.name, metrics: sim.metrics(), state: 'error', error: 'Lỗi biên dịch', wallMs: performance.now() - t0, simSeconds: 0, mode: sim.workcell.mode, scales: { robot: sim.workcell.scales.robotSpeed, conveyor: sim.workcell.scales.conveyorSpeed }, compileErrors: errs };
  sim.load(r.program); sim.interp.start();
  // counted incrementally: re-filtering the whole trace every step is quadratic on long runs
  let seen = 0, cycles = 0, steps = 0; const max = spec.maxSimSeconds ?? 3600;
  const countCycles = () => { for (; seen < sim.trace.length; seen++) if (sim.trace[seen]!.type === 'cycle-start') cycles++; return cycles; };
  const res = sim.runUntil(() => {
    const n = countCycles();
    if (spec.onProgress && ++steps % 250 === 0) spec.onProgress({ simSeconds: sim.time, cycles: n, maxSimSeconds: max, stopAfterCycles: spec.stopAfterCycles });
    return sim.interp.state === 'completed' || sim.interp.state === 'error' || (spec.stopAfterCycles !== undefined && n > spec.stopAfterCycles);
  }, max);
  if (['running', 'waiting'].includes(sim.interp.state)) sim.interp.stop();
  return { name: spec.name, metrics: sim.metrics(), state: sim.interp.state, error: sim.interp.error?.message, wallMs: performance.now() - t0, simSeconds: res.simTime, mode: sim.workcell.mode, scales: { robot: sim.workcell.scales.robotSpeed, conveyor: sim.workcell.scales.conveyorSpeed }, compileErrors: [], paths: spec.recordPaths ? Object.fromEntries(sim.pathLog) : undefined, collisions: sim.collisionLog };
}
export const compareScenarios = (a: ScenarioResult, b: ScenarioResult): Comparison => compareMetrics(a.metrics, b.metrics);
