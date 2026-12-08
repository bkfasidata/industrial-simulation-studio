import { describe, it, expect } from 'vitest';
import { MG400_DEFINITION, createCylinderDefinition, createConveyorDefinition, createSensorDefinition, createWorkcellGripperDefinition } from '@iss/device-engine';
import { BlockRegistry, compileWorkspace, validateIr, ISS, type JBlock, type JWorkspace, type CompileContext, type Value } from './index';

let n = 0;
const B = (type: string, fields: Record<string, unknown> = {}, inputs: Record<string, JBlock | { shadow: JBlock }> = {}, next?: JBlock): JBlock => ({
  type, id: `blk${++n}`, fields,
  inputs: Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, 'shadow' in v ? { shadow: (v as { shadow: JBlock }).shadow } : { block: v as JBlock }])),
  next: next ? { block: next } : undefined,
});
const num = (v: number) => B('math_number', { NUM: v });
const seq = (...bs: JBlock[]): JBlock => { for (let i = 0; i < bs.length - 1; i++) bs[i]!.next = { block: bs[i + 1]! }; return bs[0]!; };
const ws = (...tops: JBlock[]): JWorkspace => ({ blocks: { blocks: tops }, variables: [{ name: 'x', id: 'vx' }, { name: 'i', id: 'vi' }] });

const cyl = createCylinderDefinition({ id: 'def_cyl', strokeMm: 80 });
const conv = createConveyorDefinition({ id: 'def_conv' }), sen = createSensorDefinition({ id: 'def_sen' }), grip = createWorkcellGripperDefinition({ id: 'def_grip' });
const defs = [MG400_DEFINITION, cyl, conv, sen, grip];
const registry = new BlockRegistry(); registry.syncDevices(defs);
const ctx = (over: Partial<CompileContext> = {}): CompileContext => ({
  registry,
  devices: new Map([['R1', { id: 'R1', name: 'Robot 1', def: MG400_DEFINITION }], ['C1', { id: 'C1', name: 'Xi lanh', def: cyl }], ['B1', { id: 'B1', name: 'Băng tải', def: conv }], ['S1', { id: 'S1', name: 'Cảm biến', def: sen }], ['G1', { id: 'G1', name: 'Tay kẹp', def: grip }]]),
  signals: new Map([['R1.DO1', { name: 'Robot 1.DO1', writable: true, direction: 'out', type: 'bool', owner: 'R1' }], ['R1.DI1', { name: 'Robot 1.DI1', writable: false, direction: 'in', type: 'bool', owner: 'R1' }], ['R1.AO1', { name: 'Robot 1.AO1', writable: true, direction: 'out', type: 'number', owner: 'R1', min: 0, max: 10 }]]),
  points: new Map([['P1', { name: 'P1', deviceId: 'R1' }], ['PX', { name: 'PX', deviceId: 'R2' }]]),
  ...over,
});
const compile = (w: JWorkspace, c = ctx()) => compileWorkspace(w, c);
const errs = (r: ReturnType<typeof compile>) => r.diagnostics.filter((d) => d.severity === 'error');

describe('Dynamic Block Registry', () => {
  it('derives blocks from device definitions (actions + states), grouped', () => {
    const t = registry.allDevice().map((s) => s.type);
    expect(t).toEqual(expect.arrayContaining(['dev.robot-4axis:robot.moveJ', 'dev.robot-4axis:robot.moveL', 'dev.cylinder:cylinder.extend', 'dev.cylinder:cylinder.retract', 'dev.cylinder:cylinder.setSpeed', 'dev.conveyor:conveyor.start', 'dev.gripper:gripper.close', 'state.cylinder:cylinder.extended', 'wait.cylinder:cylinder.retracted', 'state.sensor:sensor.detected']));
    expect(registry.byGroup('pneumatic').length).toBeGreaterThan(3); expect(registry.getDevice('dev.cylinder:cylinder.extend')).toMatchObject({ kind: 'action', group: 'pneumatic' });
  });
  it('a vacuum gripper exposes ONLY the actions it supports; adding a new device type adds blocks with no code change', () => {
    const r = new BlockRegistry(); r.syncDevices([createWorkcellGripperDefinition({ id: 'v', vacuum: true })]);
    const acts = r.allDevice().filter((s) => s.kind === 'action').map((s) => (s as { action: string }).action).sort(); expect(acts).toEqual(['vacuumOff', 'vacuumOn']);
    const before = registry.allDevice().length; const r2 = new BlockRegistry(); r2.syncDevices(defs);
    const custom = { ...createConveyorDefinition({ id: 'x' }), id: 'def_new', type: 'mechanism' as const, behavior: { adapter: 'custom', config: {} }, actions: [{ id: 'wobble', name: 'Wobble', kind: 'adapter' as const, params: [{ name: 'amp', type: 'number' as const, default: 1, min: 0, max: 5 }], cancellable: true, async: false }] };
    expect(r2.syncDevices([...defs, custom as never])).toBe(true); expect(r2.getDevice('dev.custom:mechanism.wobble')).toBeDefined(); expect(r2.allDevice().length).toBeGreaterThan(before - 1);
    expect(r2.syncDevices([...defs, custom as never])).toBe(false); // unchanged → no churn
  });
  it('manual custom block registration compiles through the generic path', () => {
    const r = new BlockRegistry(); r.syncDevices(defs);
    r.registerCustom({ type: 'my_beep', group: 'program', label: 'Beep', kind: 'statement', compile: (b, h) => [h.mk(b.id, { op: 'LOG', level: 'info', message: { k: 'lit', v: 'BEEP' } })] });
    const res = compileWorkspace(ws(seq(B(ISS.START), B('my_beep'))), ctx({ registry: r }));
    expect(res.hasErrors).toBe(false); expect(res.program.main[0]).toMatchObject({ op: 'LOG' });
  });
});

describe('Compiler: structure and source mapping', () => {
  it('compiles control flow, variables, math and functions into schema-valid IR with source block ids', () => {
    const forBlk = B('controls_for', { VAR: { id: 'vi' } }, { FROM: num(1), TO: num(3), BY: num(1), DO: B('variables_set', { VAR: { id: 'vx' } }, { VALUE: B('math_arithmetic', { OP: 'ADD' }, { A: B('variables_get', { VAR: { id: 'vx' } }), B: B('variables_get', { VAR: { id: 'vi' } }) }) }) });
    const ifBlk = B('controls_if', {}, { IF0: B('logic_compare', { OP: 'GT' }, { A: B('variables_get', { VAR: { id: 'vx' } }), B: num(3) }), DO0: B('iss_log', { LEVEL: 'info' }, { MSG: B('text', { TEXT: 'big' }) }) });
    const def = B('procedures_defreturn', { NAME: 'dbl' }, { RETURN: B('math_arithmetic', { OP: 'MULTIPLY' }, { A: B('variables_get', { VAR: { id: 'va' } }), B: num(2) }) }); def.extraState = { params: [{ name: 'a', id: 'va' }] };
    const call = B('procedures_callreturn', { NAME: 'dbl' }, { ARG0: num(4) }); call.extraState = { name: 'dbl', params: ['a'] };
    const r = compile({ blocks: { blocks: [seq(B(ISS.START), B('variables_set', { VAR: { id: 'vx' } }, { VALUE: num(0) }), forBlk, ifBlk, B('variables_set', { VAR: { id: 'vx' } }, { VALUE: call })), def] }, variables: [{ name: 'x', id: 'vx' }, { name: 'i', id: 'vi' }, { name: 'a', id: 'va' }] });
    expect(errs(r)).toEqual([]); expect(validateIr(r.program)).toEqual([]);
    expect(r.program.main.map((s) => s.op)).toEqual(['SET', 'FOR', 'IF', 'CALL', 'SET']); // call hoisted before the SET that consumes it
    expect(r.program.procedures[0]).toMatchObject({ name: 'dbl', params: ['a'], returns: true });
    expect(r.program.main[1]!.blockId).toBe(forBlk.id); expect(r.program.main[2]!.blockId).toBe(ifBlk.id);
  });
  it('device blocks compile to DEVICE statements; sync/async from the WAIT checkbox', () => {
    const mv = B('dev.robot-4axis:robot.moveJ', { DEVICE: 'R1', WAIT: true }, { P_target: B(ISS.POINT, { POINT: 'P1' }) });
    const ex = B('dev.cylinder:cylinder.extend', { DEVICE: 'C1', WAIT: false });
    const r = compile(ws(seq(B(ISS.START), mv, ex)));
    expect(errs(r)).toEqual([]); expect(r.program.main).toMatchObject([{ op: 'DEVICE', device: 'R1', action: 'moveJ', mode: 'sync', args: { target: { k: 'point', id: 'P1' } } }, { op: 'DEVICE', device: 'C1', action: 'extend', mode: 'async' }]);
    expect(r.usedDevices.sort()).toEqual(['C1', 'R1']); expect(r.usedPoints).toEqual(['P1']);
  });
  it('tasks, events, parallel, timers and waits compile', () => {
    const w = ws(
      seq(B(ISS.START), B(ISS.TASK_START, { NAME: 'T1' }), B(ISS.PARALLEL, {}, { B0: B(ISS.DELAY, {}, { MS: num(10) }), B1: B(ISS.DELAY, {}, { MS: num(20) }) }), B(ISS.WAIT_ALL), B(ISS.WAIT_SIG, { SIGNAL: 'R1.DI1', STATE: 'CHANGE' }), B(ISS.TIMER, { ACTION: 'start', NAME: 'T1' })),
      seq(B(ISS.TASK, { NAME: 'T1' }), B(ISS.WAIT_TIMEOUT, {}, { COND: B('logic_boolean', { BOOL: 'TRUE' }), MS: num(100), ON_TIMEOUT: B(ISS.LOG, {}, { MSG: B('text', { TEXT: 't/o' }) }) })),
      seq(B(ISS.ON_SIGNAL, { SIGNAL: 'R1.DI1', EDGE: 'rising' }), B(ISS.LOG, {}, { MSG: B('text', { TEXT: 'edge' }) })),
      seq(B(ISS.ON_START), B(ISS.LOG, {}, { MSG: B('text', { TEXT: 'boot' }) })));
    const r = compile(w); expect(errs(r)).toEqual([]);
    expect(r.program.tasks.map((t) => t.name)).toEqual(['T1']); expect(r.program.events.map((e) => e.trigger.type)).toEqual(['signal', 'start']);
    expect(r.program.main.map((s) => s.op)).toEqual(['TASK_START', 'PARALLEL', 'TASK_WAIT_ALL', 'SET', 'WAIT_UNTIL', 'TIMER']); // CHANGE → capture + wait
  });
});

describe('Compiler: static validation', () => {
  const cases: [string, JBlock[], RegExp, 'error' | 'warning'][] = [
    ['missing Start', [B(ISS.LOG)], /Thiếu khối "Start Program"/, 'error'],
    ['missing parameter', [seq(B(ISS.START), B(ISS.DELAY))], /Thiếu tham số/, 'error'],
    ['device deleted', [seq(B(ISS.START), B('dev.cylinder:cylinder.extend', { DEVICE: 'GONE' }))], /không còn tồn tại/, 'error'],
    ['wrong device kind', [seq(B(ISS.START), B('dev.cylinder:cylinder.extend', { DEVICE: 'B1' }))], /không thuộc loại/, 'error'],
    ['point deleted', [seq(B(ISS.START), B('dev.robot-4axis:robot.moveJ', { DEVICE: 'R1' }, { P_target: B(ISS.POINT, { POINT: 'NOPE' }) }))], /Điểm "NOPE" không còn tồn tại/, 'error'],
    ['point of another robot', [seq(B(ISS.START), B('dev.robot-4axis:robot.moveL', { DEVICE: 'R1' }, { P_target: B(ISS.POINT, { POINT: 'PX' }) }))], /thuộc robot khác/, 'error'],
    ['param out of range', [seq(B(ISS.START), B('dev.robot-4axis:robot.setSpeed', { DEVICE: 'R1' }, { P_percent: num(500) }))], /ngoài giới hạn/, 'error'],
    ['wrong param type', [seq(B(ISS.START), B('dev.robot-4axis:robot.setSpeed', { DEVICE: 'R1' }, { P_percent: B('logic_boolean', { BOOL: 'TRUE' }) }))], /Sai kiểu|cần số/, 'error'],
    ['signal missing', [seq(B(ISS.START), B(ISS.DO_SET, { SIGNAL: 'R9.DO1', VALUE: 'ON' }))], /không tồn tại/, 'error'],
    ['write to read-only input', [seq(B(ISS.START), B(ISS.DO_SET, { SIGNAL: 'R1.DI1', VALUE: 'ON' }))], /không cho phép chương trình ghi/, 'error'],
    ['analog out of range', [seq(B(ISS.START), B(ISS.AO_SET, { SIGNAL: 'R1.AO1' }, { VALUE: num(99) }))], /ngoài giới hạn/, 'error'],
    ['if needs boolean', [seq(B(ISS.START), B('controls_if', {}, { IF0: num(1) }))], /cần boolean/, 'error'],
    ['arith type', [seq(B(ISS.START), B('variables_set', { VAR: { id: 'vx' } }, { VALUE: B('math_arithmetic', { OP: 'ADD' }, { A: num(1), B: B('text', { TEXT: 'a' }) }) }))], /cần số/, 'error'],
    ['undefined function', [seq(B(ISS.START), Object.assign(B('procedures_callnoreturn', { NAME: 'nope' }), { extraState: { name: 'nope', params: [] } }))], /không tồn tại/, 'error'],
    ['undefined task', [seq(B(ISS.START), B(ISS.TASK_START, { NAME: 'ghost' }))], /Tác vụ "ghost" không tồn tại/, 'error'],
    ['break outside loop', [seq(B(ISS.START), B('controls_flow_statements', { FLOW: 'BREAK' }))], /trong vòng lặp/, 'error'],
    ['two starts', [B(ISS.START), B(ISS.START)], /Chỉ được có một/, 'error'],
    ['detached block', [B(ISS.START), B(ISS.DELAY, {}, { MS: num(1) })], /bị tách rời/, 'warning'],
    ['read before set', [seq(B(ISS.START), B(ISS.LOG, {}, { MSG: B('variables_get', { VAR: { id: 'vx' } }) }))], /chưa bao giờ được gán/, 'warning'],
    ['unsupported block', [seq(B(ISS.START), B('totally_unknown'))], /không được hỗ trợ/, 'error'],
    ['call-with-value in wait condition', [seq(B(ISS.START), B(ISS.WAIT_UNTIL, {}, { COND: Object.assign(B('procedures_callreturn', { NAME: 'f' }), { extraState: { name: 'f', params: [] } }) }))], /không dùng được trong điều kiện chờ/, 'error'],
  ];
  it.each(cases)('%s', (_n, blocks, re, sev) => {
    const r = compile({ blocks: { blocks }, variables: [{ name: 'x', id: 'vx' }] });
    const hit = r.diagnostics.find((d) => re.test(d.message)); expect(hit, JSON.stringify(r.diagnostics)).toBeDefined(); expect(hit!.severity).toBe(sev);
    if (sev === 'error') expect(r.hasErrors).toBe(true);
  });
  it('errors carry the offending block id (error reported AT the block)', () => {
    const bad = B('dev.cylinder:cylinder.extend', { DEVICE: 'GONE' }); const r = compile(ws(seq(B(ISS.START), bad)));
    expect(errs(r)[0]!.blockId).toBe(bad.id);
  });
  it('disabled blocks are skipped', () => {
    const d = B(ISS.DELAY); d.enabled = false; const r = compile(ws(seq(B(ISS.START), d, B(ISS.LOG, {}, { MSG: B('text', { TEXT: 'ok' }) })))); expect(errs(r)).toEqual([]); expect(r.program.main).toHaveLength(1);
  });
  it('a literal value block types: lit helper sanity', () => { const v: Value = 1; expect(v).toBe(1); });
});
