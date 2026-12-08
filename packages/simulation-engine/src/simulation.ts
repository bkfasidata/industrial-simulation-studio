import { SimulationClock } from '@iss/motion-engine';
import { Interpreter, type InterpreterOptions, type IrProgram, type Callbacks } from '@iss/program-runtime';
import { Workcell, type LogFn, type WorkcellInput } from './workcell';
import type { CollisionHit, CollisionMode } from './collision';
import { analyze, type Metrics, type TraceEvent } from './analytics';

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
    this.interp = new Interpreter(this.workcell.host, merged, opts); this.bindWorkcellEvents();
  }
  private bindWorkcellEvents(): void { this.workcell.onEvent = (type, d) => this.push({ t: this.rel(), type, device: d.device, object: d.object }); }
  /** Analysis of the last run (or the run in progress). */
  metrics(): Metrics { return analyze(this.trace, { endTime: this.interp.time, devices: new Map([...this.workcell.devices].map(([id, d]) => [id, { name: d.name, type: d.def.type }])) }); }
  build(input: WorkcellInput): void { this.workcell.build(input); this.bindWorkcellEvents(); this.interp.setHost(this.workcell.host); this.time = 0; }
  load(p: IrProgram): void { this.interp.load(p); }
  /** Back to the initial state of the whole workcell and the program. */
  reset(): void { this.interp.stop(); this.clearCollisionLog(); this.startCheck = false; this.trace = []; this.started = false; this.pathLog.clear(); this.workcell.reset(); this.interp.setHost(this.workcell.host); this.interp.reset(); this.time = 0; this.clock.accumulator = 0; this.clock.simTime = 0; }
  /** Switch between Kinematic and Hybrid Physics. Rebuilds the world from the initial state (program must not be running). */
  setMode(m: 'kinematic' | 'physics'): void { if (['running', 'waiting', 'paused'].includes(this.interp.state)) throw new Error('Dừng chương trình trước khi đổi chế độ mô phỏng'); this.workcell.mode = m; this.workcell.reset(); this.interp.setHost(this.workcell.host); }
  setCollisionMode(m: CollisionMode): void { this.workcell.collisionMode = m; }
  /** Clears the log and the collision events of the trace together, so log and analysis never disagree. */
  clearCollisionLog(): void { this.collisionLog = []; this.collisionCounts = { run: 0, idle: 0 }; this.trace = this.trace.filter((e) => e.type !== 'collision'); }
  private handleCollisions(): void {
    const hits: CollisionHit[] = this.workcell.takeNewCollisions(); if (!hits.length) return;
    const inRun = this.started; // a Stop below ends the run, but the remaining hits of this sample still belong to it
    for (const h of hits) {
      const robotId = [h.a.owner, h.b.owner].find((o) => this.workcell.robots.has(o)) ?? null; const m = robotId ? this.workcell.activeMotion(robotId) : null;
      const blockId = m ? (this.interp.snapshot().tasks.find((t) => t.name === m.task)?.blockId ?? null) : null;
      const nm = (o: string) => this.workcell.host.devices.label(o);
      const rec: CollisionRecord = { id: ++this.colSeq, time: this.interp.state === 'idle' || this.interp.state === 'ready' ? this.time : this.interp.time, a: { ...h.a, name: `${nm(h.a.owner)}${h.a.link !== 'body' ? ' / ' + h.a.name : ''}` }, b: { ...h.b, name: `${nm(h.b.owner)}${h.b.link !== 'body' ? ' / ' + h.b.name : ''}` }, depthMm: h.depthMm, point: h.point, motion: m?.action ?? null, task: m?.task ?? null, blockId, mode: this.workcell.collisionMode, inRun, fixed: h.fixed, poses: [...this.workcell.robots].map(([id, r]) => ({ robot: id, joints: [...r.mc.joints] })) };
      this.collisionLog.push(rec); this.collisionCounts[inRun ? 'run' : 'idle']++; if (inRun) this.push({ t: this.rel(), type: 'collision', device: rec.a.owner, blockId: rec.blockId ?? undefined, task: rec.task ?? undefined, detail: `${rec.a.name} ↔ ${rec.b.name}` }); if (this.collisionLog.length > 500) this.collisionLog.shift(); this.onCollision?.(rec);
      this.logFn('warn', `VA CHẠM: ${rec.a.name} ↔ ${rec.b.name} (xuyên ${rec.depthMm.toFixed(1)} mm)${rec.motion ? ` khi ${rec.motion}` : ''}${rec.task ? ` — tác vụ ${rec.task}` : ''}`);
      const mode = this.workcell.collisionMode;
      if (h.fixed || (mode !== 'stop' && mode !== 'pause')) continue; // fixed scenery overlapping itself never interrupts a program
      if (inRun) {
        if (mode === 'stop') { this.workcell.robots.forEach((r) => r.cancel()); this.interp.raiseError(`Va chạm: ${rec.a.name} ↔ ${rec.b.name}`, blockId ?? undefined, rec.task ?? 'main'); }
        else if (['running', 'waiting'].includes(this.interp.state)) this.interp.pause();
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
    this.interp.tick(dt); this.workcell.bus.propagate(); this.time += dt; this.traceSignals(); this.samplePaths();
  }
  /** Render-driven advance (honours speed multiplier and pause). Returns the number of fixed steps executed. */
  advance(realDt: number): number {
    if (this.paused) return 0;
    this.clock.speed = this.speed;
    return this.clock.advance(realDt, (dt) => { if (this.interp.state === 'paused') return; this.tick(dt); });
  }
  private traceSignals(): void { const log = this.workcell.bus.edgeLog; if (!this.started) { this.edgeCur = log.length; return; } while (this.edgeCur < log.length) { const e = log[this.edgeCur++]!; this.push({ t: e.time - this.runT0, type: 'io', signal: e.signal, value: e.edge === 'rising' }); } }
  speed = 1;
  /** Headless: run fixed steps until `done()` or `maxSimSeconds` of simulated time. */
  runUntil(done: () => boolean, maxSimSeconds: number, dt = 1 / 250): { ok: boolean; simTime: number } {
    const t0 = this.time;
    while (!done() && this.time - t0 < maxSimSeconds) { if (this.interp.state === 'paused') break; this.tick(dt); }
    return { ok: done(), simTime: this.time - t0 };
  }
}
