import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BlockRegistry, exportDobotPython, type IrProgram, type PostOptions, type PostPoint } from '@iss/program-runtime';
import { Simulation, compileForWorkcell, example1, example4, example5, exampleInput, type ExampleProject } from './index';

const FAKE = `
class _Base:
    calls = []
    def __init__(self, ip, port, *a): self.port = port
    def _rec(self, name, *args): _Base.calls.append((name,) + tuple(args)); return "0,{0},%s();" % name
class DobotApiDashboard(_Base):
    def DO(self, i, v): return self._rec("DO", i, v)
    def DI(self, i): return "0,{1},DI(%d);" % i
    def SpeedJ(self, v): return self._rec("SpeedJ", v)
    def SpeedL(self, v): return self._rec("SpeedL", v)
    def AccJ(self, v): return self._rec("AccJ", v)
    def AccL(self, v): return self._rec("AccL", v)
    def Tool(self, v): return self._rec("Tool", v)
class DobotApiMove(_Base):
    def MovJ(self, *a): return self._rec("MovJ", *[round(x, 3) for x in a])
    def MovL(self, *a): return self._rec("MovL", *[round(x, 3) for x in a])
    def JointMovJ(self, *a): return self._rec("JointMovJ", *[round(x, 3) for x in a])
    def RelMovL(self, *a): return self._rec("RelMovL", *a)
    def RelJointMovJ(self, *a): return self._rec("RelJointMovJ", *a)
    def Sync(self): return self._rec("Sync")
`;
const tmp = () => mkdtempSync(join(tmpdir(), 'iss-py-'));
const pyOk = (code: string): { ok: boolean; err?: string } => { const dir = tmp(); const f = join(dir, 'gen.py'); writeFileSync(f, code, 'utf8'); try { execFileSync('python', ['-I', '-X', 'utf8', '-c', 'import ast,sys; ast.parse(open(sys.argv[1], encoding="utf-8").read())', f]); return { ok: true }; } catch (e) { return { ok: false, err: String((e as Error).message) }; } };
/** Run the generated script against a recording fake of the SDK (semantic check; nothing touches a robot). */
function runFake(code: string): (string | number)[][] {
  const dir = tmp(); writeFileSync(join(dir, 'dobot_api.py'), FAKE, 'utf8'); const f = join(dir, 'main.py');
  writeFileSync(f, `import sys; sys.path.insert(0, ${JSON.stringify(dir)})
${code}
import dobot_api, json; print("CALLS=" + json.dumps(dobot_api._Base.calls))`, 'utf8');
  const out = execFileSync('python', ['-I', '-X', 'utf8', f], { encoding: 'utf8' }); return JSON.parse(/CALLS=(.*)/.exec(out)![1]!);
}
function exportOf(ex: ExampleProject, over: Partial<PostOptions> = {}) {
  const sim = new Simulation(); sim.build(exampleInput(ex)); const r = compileForWorkcell(ex.workspace, sim.workcell, new BlockRegistry());
  const robot = [...sim.workcell.robots.keys()][0]!; const points = new Map<string, PostPoint>(ex.points.map((p) => [p.id, { name: p.name, joints: p.joints, cartesian: p.cartesian, deviceId: p.deviceId }]));
  return { r, res: exportDobotPython(r.program, { robotId: robot, points, deviceName: (id) => sim.workcell.host.devices.label(id), ...over }), robot };
}

describe('DOBOT offline postprocessor (Python / official TCP-IP SDK)', () => {
  it('example 1: exports MoveJ/MoveL/Delay/Repeat; syntax valid; calls (against a recording fake SDK) match the program', () => {
    const { res } = exportOf(example1()); expect(res.status).toBe('unverified'); expect(res.ok).toBe(true); expect(pyOk(res.code)).toEqual({ ok: true });
    expect(res.code).toContain('# dashboard.EnableRobot()'); expect(res.code).not.toMatch(/^\s*dashboard\.EnableRobot\(\)/m); // never enables the robot by itself
    expect(res.issues.some((i) => /Home/.test(i.message))).toBe(true); // Home convention is flagged, not hidden
    const calls = runFake(res.code).map((c) => c[0]); expect(calls.filter((c) => c === 'JointMovJ')).toHaveLength(1 + 3 * 2); // Home + (P1 + Home) × 3
    expect(calls.filter((c) => c === 'MovL')).toHaveLength(3); expect(calls.filter((c) => c === 'Sync').length).toBe(1 + 9); // every synchronous motion is followed by Sync
  });
  it('Cartesian moves are converted to controller coordinates (flange, origin at J2 height) and flagged unverified', () => {
    const ex = example1(); const { res } = exportOf(ex); const movl = runFake(res.code).filter((c) => c[0] === 'MovL')[0]!.slice(1) as number[];
    const p = ex.points.find((x) => res.code.includes(`teaching point "${x.name}"`) && x.cartesian.length === 4 && Math.abs(x.cartesian[0]! + 5 - movl[0]!) < 0.01 && Math.abs(x.cartesian[2]! - 80 - 228 - movl[2]!) < 0.01);
    expect(p, JSON.stringify({ movl, points: ex.points.map((x) => x.cartesian) })).toBeDefined(); // zero tool: flange = TCP - 80 mm, then minus the origin [-5, 0, 228]
    expect(res.issues.some((i) => i.severity === 'warning' && /GetPose/.test(i.message))).toBe(true);
    const flangeTool = exportOf(ex, { simTool: [0, 0, -80] }).res; const m2 = runFake(flangeTool.code).filter((c) => c[0] === 'MovL')[0]!.slice(1) as number[];
    expect(m2[2]! - movl[2]!).toBeCloseTo(80, 2); // a TCP already on the flange needs no flange correction
  });
  it('maps lines back to blocks', () => {
    const { res, r } = exportOf(example1()); const ids = new Set(Object.values(res.lineMap)); const blockIds = new Set<string>(); const walk = (l: unknown[]) => (l as { blockId: string; body?: unknown[] }[]).forEach((s) => { blockIds.add(s.blockId); if (s.body) walk(s.body); }); walk(r.program.main);
    expect([...ids].every((i) => blockIds.has(i))).toBe(true); expect(ids.size).toBeGreaterThanOrEqual(5);
  });
  it('simulation-only actions are NEVER silently dropped: they become NotImplementedError + a block-level error', () => {
    const { res } = exportOf(example4()); expect(res.ok).toBe(false); expect(res.unsupportedBlocks.length).toBeGreaterThanOrEqual(3); // gripper open ×2 + close
    expect(res.issues.filter((i) => i.severity === 'error').every((i) => /ánh xạ|chỉ tồn tại/.test(i.message))).toBe(true); expect(res.code.split(String.fromCharCode(10)).filter((l) => l.trim().startsWith('raise NotImplementedError(')).length).toBe(res.unsupportedBlocks.length); expect(pyOk(res.code).ok).toBe(true);
  });
  it('an explicit mapping gripper → DO makes example 4 exportable', () => {
    const base = exportOf(example4()); const g = 'ex4_grip'; const { res } = exportOf(example4(), { actionMap: { [`${g}.open`]: { doIndex: 1, value: 0 }, [`${g}.close`]: { doIndex: 1, value: 1 } } });
    expect(base.res.ok).toBe(false); expect(res.ok).toBe(true); expect(pyOk(res.code).ok).toBe(true); const calls = runFake(res.code); expect(calls.filter((c) => c[0] === 'DO').map((c) => `${c[1]}${c[2]}`)).toEqual(['10', '11', '10']); // open, close, open
  });
  it('example 5 (conveyor, sensor, cylinder, spawn, tasks of the simulator) is reported as not exportable, listing the blocks', () => {
    const { res } = exportOf(example5(2)); expect(res.ok).toBe(false); const msgs = res.issues.map((i) => i.message).join(' | ');
    expect(msgs).toMatch(/Băng tải/); expect(msgs).toMatch(/Nguồn sản phẩm/); expect(msgs).toMatch(/Xi lanh/); const wired = exportOf(example5(2), { simWiredSignals: new Set(['ex5_robot.DI2']) }).res; expect(wired.issues.some((x) => x.message.includes('đang được nối với thiết bị MÔ PHỎNG'))).toBe(true); expect(pyOk(res.code).ok).toBe(true);
  });
  it('control flow, variables, functions, expressions, DO/DI, timeout — executed against the fake SDK', () => {
    const S = (op: string, p: Record<string, unknown>, id = 'b' + Math.random().toString(36).slice(2, 6)): never => ({ id: 'i' + id, blockId: id, op, ...p }) as never;
    const L = (v: unknown) => ({ k: 'lit', v }); const V = (n: string) => ({ k: 'var', name: n }); const B = (op: string, a: unknown, c: unknown) => ({ k: 'bin', op, a, c });
    const ir: IrProgram = { schemaVersion: 2, id: 'p', name: 'p', globals: [], mainBlockId: 'm', tasks: [], events: [], procedures: [{ name: 'dbl', params: ['a'], returns: true, blockId: 'pd', body: [S('RETURN', { value: B('*', V('a'), L(2)) })] }],
      main: [S('SET', { name: 'x', value: L(0) }), S('FOR', { name: 'i', from: L(1), to: L(4), by: L(1), body: [S('IF', { branches: [{ cond: B('==', V('i'), L(3)), body: [S('CONTINUE', {})] }], else: [S('CALL', { proc: 'dbl', args: [V('i')], result: 'y' }), S('SET', { name: 'x', value: B('+', V('x'), V('y')) })] })] }),
        S('SIGNAL_SET', { signal: 'R.DO2', value: B('>', V('x'), L(10)) }), S('WAIT_UNTIL', { cond: { k: 'signal', id: 'R.DI1' }, timeoutMs: L(500), onTimeout: [S('LOG', { level: 'info', message: L('timeout') })] }), S('DEVICE', { device: 'R', action: 'setSpeed', args: { percent: L(40) }, mode: 'sync' }), S('DEVICE', { device: 'R', action: 'moveJointRelative', args: { joint: L(2), delta: L(5) }, mode: 'sync' }), S('LOG', { level: 'info', message: V('x') })] };
    const res = exportDobotPython(ir, { robotId: 'R', points: new Map() }); expect(res.ok, JSON.stringify(res.issues)).toBe(true); expect(pyOk(res.code).ok).toBe(true);
    const calls = runFake(res.code); expect(calls.filter((c) => c[0] === 'DO')).toEqual([['DO', 2, 1]]); // x = 2+4+8 = 14 > 10
    expect(calls.filter((c) => c[0] === 'SpeedJ' || c[0] === 'SpeedL').map((c) => c[1])).toEqual([40, 40]); expect(calls.some((c) => c[0] === 'RelJointMovJ' && c[2] === 5)).toBe(true);
  });
  it('tool offsets need a controller tool index; Parallel/tasks are refused', () => {
    const S = (op: string, p: Record<string, unknown>, id: string): never => ({ id: 'i' + id, blockId: id, op, ...p }) as never;
    const ir: IrProgram = { schemaVersion: 2, id: 'p', name: 'p', globals: [], mainBlockId: 'm', procedures: [], events: [], tasks: [], main: [S('DEVICE', { device: 'R', action: 'setTool', args: { x: { k: 'lit', v: 0 }, y: { k: 'lit', v: 0 }, z: { k: 'lit', v: -85 } }, mode: 'sync' }, 'tool'), S('PARALLEL', { branches: [[], []] }, 'par')] };
    const a = exportDobotPython(ir, { robotId: 'R', points: new Map() }); expect(a.unsupportedBlocks.sort()).toEqual(['par', 'tool']);
    expect(exportDobotPython(ir, { robotId: 'R', points: new Map(), toolIndex: 1 }).unsupportedBlocks).toEqual(['par']);
  });
});
