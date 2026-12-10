import { SimulationClock } from '@iss/motion-engine';
import { Interpreter, type InterpreterOptions, type IrProgram, type Callbacks } from '@iss/program-runtime';
import { Workcell, type LogFn, type WorkcellInput } from './workcell';
import type { CollisionHit, CollisionMode } from './collision';
import { analyze, type Metrics, type TraceEvent } from './analytics';
import type { ControllerData } from '@iss/project-manager';
import { RobotDevice } from './devices';

/** One virtual controller's program runtime. Own interpreter, own program, own state; shares only the clock, the I/O bus and the world. */
export interface ControllerRuntime { id: string; name: string; robotId: string; interp: Interpreter; program: IrProgram | null; activeBlocks: string[] }
export type ControllerTraceKind = 'state' | 'action' | 'wait' | 'signal';
/** Execution trace row: what ran, when (simulation seconds since the clock was reset), under which controller and at which block. */
export interface ControllerTraceRow { t: number; controller: string; kind: ControllerTraceKind; text: string; blockId?: string }
const LIVE = ['running', 'waiting', 'paused'];

export interface PathSample { t: number; pos: [number, number, number]; joints: number[] }
export interface CollisionRecord { id: number; time: number; a: { id: string; owner: string; name: string; link: string }; b: { id: string; owner: string; name: string; link: string }; depthMm: number; point: [number, number, number]; motion: string | null; task: string | null; blockId: string | null; mode: CollisionMode; /** detected during a program run (these are what analysis counts) */ inRun: boolean; /** between two pieces of fixed scenery */ fixed?: boolean; poses?: { robot: string; joints: number[] }[] }

/**
 * Workcell + Interpreter + fixed-step clock. One tick order, always the same:
 *   1. devices step (+ pulses)  2. bus propagate  3. interpreter tick  4. bus propagate
 * so a pause inside the interpreter leaves devices and program time consistent.
 */
export class Simulation {
  readonly workcell: Workcell; readonly interp: Interpreter; readonly clock = new SimulationClock(1 / 250, 400);
  time = 0; paused = false;
  /** Trace Collector: every runtime/device/IO/production event, stamped with Simulation time relative to program start. */
  trace: TraceEvent[] = []; tracing = true; private runT0 = 0; private edgeCur = 0; private started = false; readonly traceCap = 200_000;
  /** TCP path recording (world frame) for trajectory display / dry-run preview. */
  recordPaths = false; recordEvery = 5; pathLog = new Map<string, PathSample[]>(); private pathTick = 0;
  private samplePaths(): void { if (!this.recordPaths || ++this.pathTick % this.recordEvery) return; for (const [id, r] of this.workcell.robots) { const w = r.tcpWorld(this.workcell.cx); const arr = this.pathLog.get(id) ?? []; if (arr.length > 200_000) arr.shift(); arr.push({ t: this.time, pos: [...w.pos] as [number, number, number], joints: [...r.mc.joints] }); this.pathLog.set(id, arr); } }
  private push(e: TraceEvent): void { if (!this.tracing) return; if (this.trace.length >= this.traceCap) this.trace.shift(); this.trace.push(e); }
  private rel(): number { return this.time - this.runT0; }
  collisionLog: CollisionRecord[] = []; onCollision?: (r: CollisionRecord) => void; private colSeq = 0; private logFn: LogFn;
  /** Totals (the log itself is capped). `run` always equals `metrics().collisions`. */
  collisionCounts = { run: 0, idle: 0 };
  /** Set when a run starts: contacts that already exist are evaluated before anything moves. */
  private startCheck = false;
  // ----- virtual controllers (package robots): each has its own runtime on the shared clock -----
  readonly controllers = new Map<string, ControllerRuntime>(); ctrlTrace: ControllerTraceRow[] = []; readonly ctrlTraceCap = 50_000; private ctrlEdge = 0;
  /** Simulation time of the Run that the controller trace belongs to: every trace row is relative to it (the Run starts at t = 0). */
  private ctrlT0 = 0; private interpOpts: InterpreterOptions = {};
  /** UI hook: a controller's state or highlighted blocks changed. */
  onControllerChange?: (controllerId: string) => void;
  constructor(log: LogFn = () => {}, cb: Callbacks = {}, opts: InterpreterOptions = {}) {
    this.logFn = log; this.workcell = new Workcell(log);
    const merged: Callbacks = { ...cb,
      onState: (s, e) => { cb.onState?.(s, e); if (s === 'running' && !this.started) { this.clearCollisionLog(); this.started = true; this.startCheck = true; this.runT0 = this.time; this.edgeCur = this.workcell.bus.edgeLog.length; this.trace = []; this.push({ t: 0, type: 'program-start' }); } else if (this.started && (s === 'completed' || s === 'error' || s === 'ready')) { this.started = false; this.push({ t: this.interp.time, type: 'program-end', status: s, detail: e?.message }); } },
      onAction: (r) => { cb.onAction?.(r); const dev = r.device; if (r.status === 'requested') this.push({ t: r.t0, type: 'action-start', device: dev, task: r.task, blockId: r.blockId, action: r.action, handle: r.handle }); else if (r.status === 'completed' || r.status === 'cancelled' || r.status === 'failed') this.push({ t: r.t1 ?? this.interp.time, type: 'action-end', device: dev, task: r.task, blockId: r.blockId, action: r.action, handle: r.handle, status: r.status }); },
      onIteration: (b, d, t) => { cb.onIteration?.(b, d, t); if (d === 0) this.push({ t, type: 'cycle-start', blockId: b }); },
      onLoopEnd: (b, d, t) => { cb.onLoopEnd?.(b, d, t); if (d === 0) this.push({ t, type: 'cycle-end', blockId: b }); },
      onWait: (e) => { cb.onWait?.(e); this.push({ t: e.time, type: e.started ? 'wait-start' : 'wait-end', task: e.task, blockId: e.blockId, device: e.device, kind: e.kind, detail: e.text }); },
      onTask: (e) => { cb.onTask?.(e); this.push({ t: e.time, type: e.event === 'start' ? 'task-start' : 'task-end', task: e.task }); },
    };
    this.interpOpts = opts; this.interp = new Interpreter(this.workcell.host, merged, opts); this.bindWorkcellEvents();
  }
  private bindWorkcellEvents(): void { this.workcell.onEvent = (type, d) => this.push({ t: this.rel(), type, device: d.device, object: d.object }); }
  /** Analysis of the last run (or the run in progress). */
  metrics(): Metrics { return analyze(this.trace, { endTime: this.interp.time, devices: new Map([...this.workcell.devices].map(([id, d]) => [id, { name: d.name, type: d.def.type }])) }); }
  build(input: WorkcellInput): void { this.workcell.build(input); this.bindWorkcellEvents(); this.interp.setHost(this.workcell.host); this.time = 0; this.buildControllers(); }
  load(p: IrProgram): void { this.interp.load(p); }
  /** Back to the initial state of the whole workcell and the program. */
  reset(): void { this.interp.stop(); this.clearCollisionLog(); this.startCheck = false; this.trace = []; this.started = false; this.pathLog.clear(); this.workcell.reset(); this.interp.setHost(this.workcell.host); this.interp.reset(); this.time = 0; this.clock.accumulator = 0; this.clock.simTime = 0; this.ctrlTrace = []; this.ctrlEdge = 0; this.ctrlT0 = 0; this.buildControllers(); }
  /** Switch between Kinematic and Hybrid Physics. Rebuilds the world from the initial state (program must not be running). */
  setMode(m: 'kinematic' | 'physics'): void { if (['running', 'waiting', 'paused'].includes(this.interp.state) || this.anyControllerLive()) throw new Error('Dừng chương trình trước khi đổi chế độ mô phỏng'); this.workcell.mode = m; this.workcell.reset(); this.interp.setHost(this.workcell.host); this.buildControllers(); }
  setCollisionMode(m: CollisionMode): void { this.workcell.collisionMode = m; }
  /** Clears the log and the collision events of the trace together, so log and analysis never disagree. */
  clearCollisionLog(): void { this.collisionLog = []; this.collisionCounts = { run: 0, idle: 0 }; this.trace = this.trace.filter((e) => e.type !== 'collision'); }
  private handleCollisions(): void {
    const hits: CollisionHit[] = this.workcell.takeNewCollisions(); if (!hits.length) return;
    const inRun = this.started || this.anyControllerLive(); // a Stop below ends the run, but the remaining hits of this sample still belong to it
    for (const h of hits) {
      const robotId = [h.a.owner, h.b.owner].find((o) => this.workcell.robots.has(o)) ?? null; const m = robotId ? this.workcell.activeMotion(robotId) : null;
      const owner = robotId ? this.runtimeOfRobot(robotId) : undefined; const interp = owner?.interp ?? this.interp; const taskName = m ? m.task.slice(m.task.indexOf('/') + 1) : null;
      const blockId = m ? (interp.snapshot().tasks.find((t) => t.name === taskName)?.blockId ?? null) : null;
      const nm = (o: string) => this.workcell.host.devices.label(o);
      const rec: CollisionRecord = { id: ++this.colSeq, time: !inRun ? this.time : owner ? owner.interp.time : this.interp.time, a: { ...h.a, name: `${nm(h.a.owner)}${h.a.link !== 'body' ? ' / ' + h.a.name : ''}` }, b: { ...h.b, name: `${nm(h.b.owner)}${h.b.link !== 'body' ? ' / ' + h.b.name : ''}` }, depthMm: h.depthMm, point: h.point, motion: m?.action ?? null, task: taskName, blockId, mode: this.workcell.collisionMode, inRun, fixed: h.fixed, poses: [...this.workcell.robots].map(([id, r]) => ({ robot: id, joints: [...r.mc.joints] })) };
      this.collisionLog.push(rec); this.collisionCounts[inRun ? 'run' : 'idle']++; if (inRun) this.push({ t: this.rel(), type: 'collision', device: rec.a.owner, blockId: rec.blockId ?? undefined, task: rec.task ?? undefined, detail: `${rec.a.name} ↔ ${rec.b.name}` }); if (this.collisionLog.length > 500) this.collisionLog.shift(); this.onCollision?.(rec);
      this.logFn('warn', `VA CHẠM: ${rec.a.name} ↔ ${rec.b.name} (xuyên ${rec.depthMm.toFixed(1)} mm)${rec.motion ? ` khi ${rec.motion}` : ''}${rec.task ? ` — tác vụ ${rec.task}` : ''}`);
      const mode = this.workcell.collisionMode;
      if (h.fixed || (mode !== 'stop' && mode !== 'pause')) continue; // fixed scenery overlapping itself never interrupts a program
      if (inRun) {
        if (mode === 'stop') { (owner ? [this.workcell.robots.get(owner.robotId)!] : [...this.workcell.robots.values()]).forEach((r) => r.cancel()); interp.raiseError(`Va chạm: ${rec.a.name} ↔ ${rec.b.name}`, blockId ?? undefined, rec.task ?? 'main'); }
        else if (['running', 'waiting'].includes(interp.state)) interp.pause();
      } else if (robotId && this.workcell.robots.get(robotId)!.mc.busy) { // manual jog into something
        if (mode === 'stop') this.workcell.robots.get(robotId)!.cancel(); else this.paused = true;
      }
    }
  }
  tick(dt: number): void {
    if (this.startCheck) {
      this.startCheck = false; this.workcell.checkNow(); this.handleCollisions();
      if (this.interp.state === 'paused' || this.interp.state === 'error') return;
    }
    this.workcell.step(dt); this.handleCollisions(); this.workcell.bus.propagate();
    this.interp.tick(dt);
    for (const rt of this.controllers.values()) { const r = this.workcell.devices.get(rt.robotId); if (r instanceof RobotDevice) r.hold = rt.interp.state === 'paused'; rt.interp.tick(dt); }
    this.workcell.bus.propagate(); this.time += dt; this.traceSignals(); this.traceControllerSignals(); this.samplePaths();
  }
  /** Render-driven advance (honours speed multiplier and pause). Returns the number of fixed steps executed. */
  advance(realDt: number): number {
    if (this.paused) return 0;
    this.clock.speed = this.speed;
    return this.clock.advance(realDt, (dt) => { if (this.interp.state === 'paused') return; this.tick(dt); });
  }
  private traceSignals(): void { const log = this.workcell.bus.edgeLog; if (!this.started) { this.edgeCur = log.length; return; } while (this.edgeCur < log.length) { const e = log[this.edgeCur++]!; this.push({ t: e.time - this.runT0, type: 'io', signal: e.signal, value: e.edge === 'rising' }); } }
  speed = 1;

  // ================= virtual controllers =================
  private anyControllerLive(): boolean { for (const rt of this.controllers.values()) if (LIVE.includes(rt.interp.state)) return true; return false; }
  runtimeOfRobot(robotId: string): ControllerRuntime | undefined { for (const rt of this.controllers.values()) if (rt.robotId === robotId) return rt; return undefined; }
  private note(row: ControllerTraceRow): void { if (this.ctrlTrace.length >= this.ctrlTraceCap) this.ctrlTrace.shift(); this.ctrlTrace.push(row); }
  private buildControllers(): void {
    const old = new Map(this.controllers); this.controllers.clear();
    for (const c of this.workcell.controllers.values()) {
      const rt = this.makeRuntime(c); this.controllers.set(c.id, rt);
      const prev = old.get(c.id); if (prev?.program) { rt.program = prev.program; rt.interp.load(prev.program); } // a rebuilt world keeps the programs, not their execution state
    }
    this.ctrlEdge = this.workcell.bus.edgeLog.length;
  }
  private makeRuntime(c: ControllerData): ControllerRuntime {
    const row = (kind: ControllerTraceKind, text: string, blockId?: string) => this.note({ t: this.time - this.ctrlT0, controller: c.id, kind, text, blockId });
    const rt: ControllerRuntime = { id: c.id, name: c.name, robotId: c.robotId, program: null, activeBlocks: [], interp: null as unknown as Interpreter };
    rt.interp = new Interpreter(this.workcell.hostFor(c), {
      onBlocks: (b) => { rt.activeBlocks = b; this.onControllerChange?.(c.id); },
      onState: (s, e) => { row('state', e ? `${s}: ${e.message}` : s, e?.blockId); this.onControllerChange?.(c.id); },
      onAction: (r) => row('action', `${this.workcell.host.devices.label(r.device)}.${r.action} → ${r.status}${r.error ? ` (${r.error})` : ''}`, r.blockId),
      onWait: (e) => row('wait', `${e.started ? 'bắt đầu chờ' : 'hết chờ'}: ${e.text}`, e.blockId),
    }, this.interpOpts);
    return rt;
  }
  /** Signals already ON when a Run begins (e.g. the sensor already sees the work-piece) appear at t = 0, so the trace still explains why the program does not wait. */
  private noteInitialSignals(): void {
    for (const sg of this.workcell.bus.signals.values()) if (sg.value) this.note({ t: 0, controller: '*', kind: 'signal', text: `${sg.name} ↑ ON (đã bật từ trước khi chạy)` });
  }
  private traceControllerSignals(): void {
    const log = this.workcell.bus.edgeLog;
    while (this.ctrlEdge < log.length) { const e = log[this.ctrlEdge++]!; this.note({ t: this.time - this.ctrlT0, controller: '*', kind: 'signal', text: `${this.workcell.bus.get(e.signal)?.name ?? e.signal} ${e.edge === 'rising' ? '↑ ON' : '↓ OFF'}` }); }
  }
  /** Load the compiled program of one controller. Its runtime becomes "ready"; nothing runs yet. */
  loadController(id: string, program: IrProgram): void { const rt = this.controllers.get(id); if (!rt) throw new Error(`Không có controller ${id}`); rt.program = program; rt.interp.load(program); }
  startController(id: string): void {
    const rt = this.controllers.get(id); if (!rt?.program) throw new Error(`Controller ${id} chưa nạp chương trình`);
    // a new Run = no controller is live: the trace starts again at t = 0 (edges of signals that changed before the Run are not part of it)
    if (!this.anyControllerLive()) { this.ctrlT0 = this.time; this.ctrlTrace = []; this.ctrlEdge = this.workcell.bus.edgeLog.length; this.noteInitialSignals(); if (!this.started) { this.clearCollisionLog(); this.startCheck = true; } }
    rt.interp.start();
  }
  /**
   * Stop rule (defined, not incidental): the program ends, every action it started is cancelled, ITS robot stops where it is (joint values kept),
   * digital outputs keep their last value, other controllers are untouched. Reset (whole workcell) is what returns everything to the initial state.
   */
  stopController(id: string): void { const rt = this.controllers.get(id); if (!rt) return; rt.interp.stop(); const r = this.workcell.devices.get(rt.robotId); if (r instanceof RobotDevice) { r.cancel(); r.hold = false; } }
  pauseController(id: string): void { this.controllers.get(id)?.interp.pause(); }
  resumeController(id: string): void { this.controllers.get(id)?.interp.resume(); }
  startAll(): void { for (const rt of this.controllers.values()) if (rt.program && !LIVE.includes(rt.interp.state)) this.startController(rt.id); }
  stopAll(): void { for (const id of this.controllers.keys()) this.stopController(id); }
  pauseAll(): void { for (const rt of this.controllers.values()) if (rt.interp.state === 'running' || rt.interp.state === 'waiting') rt.interp.pause(); }
  resumeAll(): void { for (const rt of this.controllers.values()) if (rt.interp.state === 'paused') rt.interp.resume(); }
  /** True when every controller that has a program has finished (completed / error / stopped before start). */
  allControllersFinished(): boolean { let any = false; for (const rt of this.controllers.values()) if (rt.program) { any = true; if (LIVE.includes(rt.interp.state) || rt.interp.state === 'stopping') return false; } return any; }
  /** Headless: run fixed steps until `done()` or `maxSimSeconds` of simulated time. */
  runUntil(done: () => boolean, maxSimSeconds: number, dt = 1 / 250): { ok: boolean; simTime: number } {
    const t0 = this.time;
    while (!done() && this.time - t0 < maxSimSeconds) { if (this.interp.state === 'paused' && !this.controllers.size) break; this.tick(dt); }
    return { ok: done(), simTime: this.time - t0 };
  }
}
