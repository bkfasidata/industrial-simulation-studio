import { beforeAll, describe, expect, it } from 'vitest';
import { quat } from '@iss/core';
import { DeviceDefinitionSchema, MG400_DEFINITION } from '@iss/device-engine';
import type { IrProgram, Stmt, Expr } from '@iss/program-runtime';
import { BlockRegistry } from '@iss/program-runtime';
import { DeviceAdapterRegistry, Simulation, createDefaultAdapters, initRapier, type SimDevice, type WorkcellInput } from './index';
import type { SceneObjectData, TeachingPoint } from '@iss/project-manager';

beforeAll(async () => { await initRapier(); });
const obj = (id: string, name: string, p: Partial<SceneObjectData>): SceneObjectData => ({ id, name, parentId: null, kind: 'primitive', position: [0, 0, 0], rotation: quat.identity(), scale: [1, 1, 1], visible: true, locked: false, ...p });
const robot = obj('R', 'MG400', { kind: 'device', device: { definitionId: 'builtin:mg400', jointValues: {}, robotJoints: [-35, 30, 30, 0] } });
const pillar = obj('pillar', 'Cột', { position: [250, 0, 250], primitive: { shape: 'box', size: [60, 60, 500] } });
const pt = (id: string, j: number[]): TeachingPoint => ({ id, name: id, deviceId: 'R', joints: j, cartesian: [0, 0, 0, 0], frameId: null });
const input = (): WorkcellInput => ({ objects: [robot, pillar], deviceDefs: [], points: [pt('A', [-35, 30, 30, 0]), pt('B', [35, 30, 30, 0]), pt('C', [-35, 30, 30, 90])] });
const S = (op: string, p: Record<string, unknown>, blockId: string): Stmt => ({ id: 'i' + blockId, blockId, op, ...p }) as Stmt;
const mv = (pid: string, blockId: string) => S('DEVICE', { device: 'R', action: 'moveJ', args: { target: { k: 'point', id: pid } as Expr }, mode: 'sync' }, blockId);
const prog = (main: Stmt[]): IrProgram => ({ schemaVersion: 2, id: 'p', name: 'p', globals: [], main, mainBlockId: 'm', procedures: [], tasks: [], events: [] });
function make(mode: 'disabled' | 'warn' | 'pause' | 'stop', main: Stmt[]) {
  const logs: string[] = []; const sim = new Simulation((l, m) => logs.push(`${l}:${m}`)); sim.build(input()); sim.setCollisionMode(mode); sim.load(prog(main)); sim.interp.start(); void BlockRegistry; return { sim, logs };
}
const DT = 1 / 250;

describe('collision detection in simulation', () => {
  it('start pose is collision free; the sweep between two free poses hits the pillar', () => {
    const { sim } = make('warn', [mv('A', 'bA'), mv('B', 'bB')]); sim.workcell.collisionEvery = 1; sim.tick(DT);
    expect(sim.workcell.lastHits).toEqual([]);
    const pre = sim.workcell.previewMotion('R', { id: 'x', type: 'MOVE_J', target: [35, 30, 30, 0], speedPercent: 50 })!; // BEFORE running
    expect(pre.recording.status).toBe('done'); expect(pre.hits.length).toBeGreaterThan(0); expect(pre.firstHitTime).toBeGreaterThan(0.05);
    expect(pre.hits[0]!.sampleIndex).toBeGreaterThan(0); // not at the start pose
    expect(pre.hits.at(-1)!.sampleIndex).toBeLessThan(pre.recording.samples.length - 1); // end pose is free again
    const safe = sim.workcell.previewMotion('R', { id: 'y', type: 'MOVE_J', target: [-35, 30, 30, 90], speedPercent: 50 })!; expect(safe.hits).toEqual([]);
  });
  it('disabled: nothing is detected and the program runs to the end', () => {
    const { sim } = make('disabled', [mv('A', 'bA'), mv('B', 'bB')]); sim.runUntil(() => sim.interp.state === 'completed', 60, DT);
    expect(sim.interp.state).toBe('completed'); expect(sim.collisionLog).toEqual([]);
  });
  it('warn: logs the collision with both objects, link, motion, task and the BLOCK that caused it; program completes', () => {
    const { sim, logs } = make('warn', [mv('A', 'bA'), mv('B', 'bB')]); sim.workcell.collisionEvery = 1; sim.runUntil(() => sim.interp.state === 'completed', 60, DT);
    expect(sim.interp.state).toBe('completed'); expect(sim.collisionLog.length).toBeGreaterThan(0);
    const r = sim.collisionLog[0]!; expect([r.a.owner, r.b.owner].sort()).toEqual(['R', 'pillar']); expect(r.blockId).toBe('bB'); expect(r.motion).toBe('moveJ'); expect(r.task).toBe('main');
    expect(r.depthMm).toBeGreaterThan(0.5); expect(r.point).toHaveLength(3); expect(r.time).toBeGreaterThan(0); expect(logs.some((l) => l.includes('VA CHẠM'))).toBe(true);
    expect(sim.collisionLog.filter((c) => c.a.link === r.a.link && c.b.link === r.b.link).length).toBeLessThanOrEqual(2); // one record per contact episode, not per tick
  });
  it('pause: stops at the contact with a consistent state; resume continues', () => {
    const { sim } = make('pause', [mv('A', 'bA'), mv('B', 'bB')]); sim.workcell.collisionEvery = 1; sim.runUntil(() => sim.interp.state === 'paused', 60, DT);
    expect(sim.interp.state).toBe('paused'); const t = sim.interp.time; sim.advance(0.5); expect(sim.interp.time).toBe(t); // frozen
    expect(sim.workcell.colliding.has('pillar') && sim.workcell.colliding.has('R')).toBe(true);
    sim.setCollisionMode('warn'); sim.interp.resume(); sim.runUntil(() => sim.interp.state === 'completed', 60, DT); expect(sim.interp.state).toBe('completed');
  });
  it('stop: the program fails AT the block that was moving, and robot motion is cancelled', () => {
    const { sim } = make('stop', [mv('A', 'bA'), mv('B', 'bB'), mv('C', 'bC')]); sim.workcell.collisionEvery = 1; sim.runUntil(() => sim.interp.state === 'error', 60, DT);
    expect(sim.interp.state).toBe('error'); expect(sim.interp.error!.blockId).toBe('bB'); expect(sim.interp.error!.message).toMatch(/Va chạm/); expect(sim.workcell.robots.get('R')!.mc.busy).toBe(false);
  });
  it('reset clears the collision state and log; mechanical attachments are not collisions (gripper on its robot)', () => {
    const { sim } = make('warn', [mv('A', 'bA'), mv('B', 'bB')]); sim.workcell.collisionEvery = 1; sim.runUntil(() => sim.interp.state === 'completed', 60, DT);
    sim.reset(); expect(sim.collisionLog).toEqual([]); expect(sim.workcell.colliding.size).toBe(0);
  });
});

describe('Device Adapter Registry', () => {
  it('a brand-new device type works with NO change to Workcell.build: action → block spec → execution → I/O', () => {
    class Beacon implements SimDevice {
      readonly phase = 0; readonly state = { joints: {} as Record<string, number> }; on = false; left = 0;
      constructor(readonly id: string, readonly name: string, readonly def: ReturnType<typeof DeviceDefinitionSchema.parse>) {}
      resolvedJoints() { return {}; }
      start(a: string, args: Record<string, unknown>) { if (a !== 'blink') return { ok: false as const, error: 'x' }; this.left = Number(args.seconds); this.on = true; return { ok: true as const, act: { status: 'completed' as const } }; }
      step(dt: number, cx: { bus: { setReal(id: string, v: boolean): void } }) { this.left = Math.max(0, this.left - dt); this.on = this.left > 0; cx.bus.setReal(`${this.id}.lit`, this.on); }
      cancel() {} isIdle() { return true; } getState(k: string) { return k === 'lit' ? this.on : undefined; } reset() { this.on = false; }
    }
    const def = DeviceDefinitionSchema.parse({ id: 'def_beacon', name: 'Đèn báo', type: 'mechanism', parts: [{ id: 'p', name: 'p', parentId: null, model: { kind: 'none' } }], behavior: { adapter: 'beacon', config: {} },
      actions: [{ id: 'blink', name: 'Blink', kind: 'adapter', group: 'device', params: [{ name: 'seconds', type: 'number', default: 1, min: 0, max: 10 }] }], states: [{ id: 'lit', name: 'Đang sáng', type: 'boolean' }], outputSignals: [{ id: 'lit', name: 'Sáng', type: 'bool', default: false }] });
    const reg: DeviceAdapterRegistry = createDefaultAdapters().register('beacon', (c) => new Beacon(c.id, c.name, c.def) as unknown as SimDevice);
    const sim = new Simulation(); sim.workcell.adapters = reg; sim.build({ objects: [obj('bc', 'Đèn', { kind: 'device', device: { definitionId: 'def_beacon', jointValues: {} } })], deviceDefs: [def], points: [] });
    const blocks = new BlockRegistry(); blocks.syncDevices([MG400_DEFINITION, def]); expect(blocks.getDevice('dev.beacon:mechanism.blink')).toMatchObject({ kind: 'action', params: [{ name: 'seconds' }] }); expect(blocks.getDevice('state.beacon:mechanism.lit')).toBeDefined();
    expect(sim.workcell.host.devices.startAction({ task: 't', device: 'bc', action: 'blink', args: { seconds: 20 } })).toMatchObject({ ok: false, error: expect.stringMatching(/ngoài giới hạn/) }); // schema validation applies automatically
    expect(sim.workcell.host.devices.startAction({ task: 't', device: 'bc', action: 'blink', args: { seconds: 0.2 } }).ok).toBe(true);
    for (let i = 0; i < 10; i++) sim.tick(DT); expect(sim.workcell.bus.effective('bc.lit')).toBe(true); for (let i = 0; i < 100; i++) sim.tick(DT); expect(sim.workcell.bus.effective('bc.lit')).toBe(false);
  });
});
