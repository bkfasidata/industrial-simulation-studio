import { SimulationClock } from '@iss/motion-engine';
import { Interpreter, type InterpreterOptions, type IrProgram, type Callbacks } from '@iss/program-runtime';
import { Workcell, type LogFn, type WorkcellInput } from './workcell';
import type { CollisionHit, CollisionMode } from './collision';

export interface CollisionRecord { id: number; time: number; a: { id: string; owner: string; name: string; link: string }; b: { id: string; owner: string; name: string; link: string }; depthMm: number; point: [number, number, number]; motion: string | null; task: string | null; blockId: string | null; mode: CollisionMode; poses?: { robot: string; joints: number[] }[] }

/**
 * Workcell + Interpreter + fixed-step clock. One tick order, always the same:
 *   1. devices step (+ pulses)  2. bus propagate  3. interpreter tick  4. bus propagate
 * so a pause inside the interpreter leaves devices and program time consistent.
 */
export class Simulation {
  readonly workcell: Workcell; readonly interp: Interpreter; readonly clock = new SimulationClock(1 / 250, 400);
  time = 0; paused = false;
  collisionLog: CollisionRecord[] = []; onCollision?: (r: CollisionRecord) => void; private colSeq = 0; private logFn: LogFn;
  constructor(log: LogFn = () => {}, cb: Callbacks = {}, opts: InterpreterOptions = {}) {
    this.logFn = log; this.workcell = new Workcell(log); this.interp = new Interpreter(this.workcell.host, cb, opts);
  }
  build(input: WorkcellInput): void { this.workcell.build(input); this.interp.setHost(this.workcell.host); this.time = 0; }
  load(p: IrProgram): void { this.interp.load(p); }
  /** Back to the initial state of the whole workcell and the program. */
  reset(): void { this.interp.stop(); this.collisionLog = []; this.workcell.reset(); this.interp.setHost(this.workcell.host); this.interp.reset(); this.time = 0; this.clock.accumulator = 0; this.clock.simTime = 0; }
  /** Switch between Kinematic and Hybrid Physics. Rebuilds the world from the initial state (program must not be running). */
  setMode(m: 'kinematic' | 'physics'): void { if (['running', 'waiting', 'paused'].includes(this.interp.state)) throw new Error('Dừng chương trình trước khi đổi chế độ mô phỏng'); this.workcell.mode = m; this.workcell.reset(); this.interp.setHost(this.workcell.host); }
  setCollisionMode(m: CollisionMode): void { this.workcell.collisionMode = m; }
  clearCollisionLog(): void { this.collisionLog = []; }
  private handleCollisions(): void {
    const hits: CollisionHit[] = this.workcell.takeNewCollisions(); if (!hits.length) return;
    for (const h of hits) {
      const robotId = [h.a.owner, h.b.owner].find((o) => this.workcell.robots.has(o)) ?? null; const m = robotId ? this.workcell.activeMotion(robotId) : null;
      const blockId = m ? (this.interp.snapshot().tasks.find((t) => t.name === m.task)?.blockId ?? null) : null;
      const nm = (o: string) => this.workcell.host.devices.label(o);
      const rec: CollisionRecord = { id: ++this.colSeq, time: this.interp.state === 'idle' || this.interp.state === 'ready' ? this.time : this.interp.time, a: { ...h.a, name: `${nm(h.a.owner)}${h.a.link !== 'body' ? ' / ' + h.a.name : ''}` }, b: { ...h.b, name: `${nm(h.b.owner)}${h.b.link !== 'body' ? ' / ' + h.b.name : ''}` }, depthMm: h.depthMm, point: h.point, motion: m?.action ?? null, task: m?.task ?? null, blockId, mode: this.workcell.collisionMode, poses: [...this.workcell.robots].map(([id, r]) => ({ robot: id, joints: [...r.mc.joints] })) };
      this.collisionLog.push(rec); if (this.collisionLog.length > 500) this.collisionLog.shift(); this.onCollision?.(rec);
      this.logFn('warn', `VA CHẠM: ${rec.a.name} ↔ ${rec.b.name} (xuyên ${rec.depthMm.toFixed(1)} mm)${rec.motion ? ` khi ${rec.motion}` : ''}${rec.task ? ` — tác vụ ${rec.task}` : ''}`);
      const mode = this.workcell.collisionMode;
      if (mode === 'stop') { this.workcell.robots.forEach((r) => r.cancel()); this.interp.raiseError(`Va chạm: ${rec.a.name} ↔ ${rec.b.name}`, blockId ?? undefined, rec.task ?? 'main'); }
      else if (mode === 'pause') { if (['running', 'waiting'].includes(this.interp.state)) this.interp.pause(); else this.paused = true; }
    }
  }
  tick(dt: number): void {
    this.workcell.step(dt); this.handleCollisions(); this.workcell.bus.propagate();
    this.interp.tick(dt); this.workcell.bus.propagate(); this.time += dt;
  }
  /** Render-driven advance (honours speed multiplier and pause). Returns the number of fixed steps executed. */
  advance(realDt: number): number {
    if (this.paused) return 0;
    this.clock.speed = this.speed;
    return this.clock.advance(realDt, (dt) => { if (this.interp.state === 'paused') return; this.tick(dt); });
  }
  speed = 1;
  /** Headless: run fixed steps until `done()` or `maxSimSeconds` of simulated time. */
  runUntil(done: () => boolean, maxSimSeconds: number, dt = 1 / 250): { ok: boolean; simTime: number } {
    const t0 = this.time;
    while (!done() && this.time - t0 < maxSimSeconds) { if (this.interp.state === 'paused') break; this.tick(dt); }
    return { ok: done(), simTime: this.time - t0 };
  }
}
