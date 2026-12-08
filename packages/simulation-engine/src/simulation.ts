import { SimulationClock } from '@iss/motion-engine';
import { Interpreter, type InterpreterOptions, type IrProgram, type Callbacks } from '@iss/program-runtime';
import { Workcell, type LogFn, type WorkcellInput } from './workcell';

/**
 * Workcell + Interpreter + fixed-step clock. One tick order, always the same:
 *   1. devices step (+ pulses)  2. bus propagate  3. interpreter tick  4. bus propagate
 * so a pause inside the interpreter leaves devices and program time consistent.
 */
export class Simulation {
  readonly workcell: Workcell; readonly interp: Interpreter; readonly clock = new SimulationClock(1 / 250, 400);
  time = 0; paused = false;
  constructor(log: LogFn = () => {}, cb: Callbacks = {}, opts: InterpreterOptions = {}) {
    this.workcell = new Workcell(log); this.interp = new Interpreter(this.workcell.host, cb, opts);
  }
  build(input: WorkcellInput): void { this.workcell.build(input); this.interp.setHost(this.workcell.host); this.time = 0; }
  load(p: IrProgram): void { this.interp.load(p); }
  /** Back to the initial state of the whole workcell and the program. */
  reset(): void { this.interp.stop(); this.workcell.reset(); this.interp.setHost(this.workcell.host); this.interp.reset(); this.time = 0; this.clock.accumulator = 0; this.clock.simTime = 0; }
  tick(dt: number): void {
    this.workcell.step(dt); this.workcell.bus.propagate();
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
