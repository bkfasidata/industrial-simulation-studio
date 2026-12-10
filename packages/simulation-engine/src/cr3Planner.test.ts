import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { importPackage, type PackageSnapshot } from '@iss/device-package';
import { PackageSolver } from '@iss/kinematics-engine';
import { MotionController } from '@iss/motion-engine';
import { DEMO, PackageRobotDevice, Simulation, buildDemo, initRapier, type DemoProject } from './index';

/** MoveL planning on the REAL DOBOT CR3 package: Home, poses near the wrist singularity, workspace holes, joint limits. Skips (visibly) where the private package is absent. */
const ROOT = path.resolve(__dirname, '../../../contracts');
const FILES = { mg400: path.join(ROOT, 'DOBOT_Robot_Kit/DOBOT_Robot_Kit/DOBOT_MG400.issrobot'), cr3: path.join(ROOT, 'DOBOT_Robot_Kit/DOBOT_Robot_Kit/DOBOT_CR3.issrobot'), sensor: path.join(ROOT, 'OMRON_E3Z_LS61_2M.isssensor') };
const have = Object.values(FILES).every(existsSync);
const DT = 1 / 250;
const snap = (p: string): PackageSnapshot => { const r = importPackage(new Uint8Array(readFileSync(p)), path.basename(p)); if (!r.ok) throw new Error(r.errors[0]!.message); const { files, ...rest } = r.pkg; return { ...rest, filePaths: [...files.keys()] }; };

describe.skipIf(!have)('CR3 MoveL planner (real package)', () => {
  let s: PackageSolver; let demo: DemoProject; const REGULAR = [0, 20, 110, 0, 50, 0];
  beforeAll(async () => { await initRapier(); demo = buildDemo({ mg400: snap(FILES.mg400), cr3: snap(FILES.cr3), sensor: snap(FILES.sensor) }); s = new PackageSolver(snap(FILES.cr3).device); });
  const plan = (q: number[], dx: number[]) => { const mc = new MotionController(s, q); const p = s.fk(q); return mc.planLine(q, p.map((v, i) => v + (dx[i] ?? 0))); };

  it('from Home (joint 5 = 0, a wrist singularity) MoveL is refused: no half motion, a clear message, advice to use MoveJ', () => {
    const r = plan(s.homeJoints, [20, 0, 0]); expect('error' in r).toBe(true); if (!('error' in r)) return;
    expect(r.error).toMatch(/bắt đầu tại điểm kỳ dị/); expect(r.error).toMatch(/J5=0\.0°/); expect(r.error).toMatch(/Robot không chuyển động/); expect(r.error).toMatch(/MoveJ/);
  });

  it('near the singularity: J5 = 0, 0.1, 0.5° are refused, J5 = 5, 10, 30, 50° are planned smoothly (spacing ≤ 2 mm, steps ≤ 5°)', () => {
    for (const j5 of [0, 0.1, 0.5]) expect('error' in plan([0, 20, 110, 0, j5, 0], [20, 0, 0]), `j5=${j5}`).toBe(true);
    for (const j5 of [5, 10, 30, 50]) { const r = plan([0, 20, 110, 0, j5, 0], [20, 0, 0]); expect('error' in r, `j5=${j5}`).toBe(false); if ('error' in r) continue; expect(r.spacingMm).toBeLessThanOrEqual(2); expect(r.maxJointStepDeg).toBeLessThanOrEqual(5); }
  });

  it('a path that ENDS in the singularity is refused at 100 %, naming the joints', () => {
    const mc = new MotionController(s, REGULAR); const r = mc.planLine(REGULAR, s.fk([0, 20, 110, 0, 0, 0])); expect('error' in r).toBe(true);
    if ('error' in r) { expect(r.error).toMatch(/điểm kỳ dị tại 100%/); expect(r.error).toMatch(/J5=-?0\.\d°/); }
  });

  it('two reachable poses on either side of the base: the straight line crosses the dead zone around the base axis → refused at the first unreachable sample', () => {
    const mc = new MotionController(s, REGULAR); const r = mc.planLine(REGULAR, s.fk([180, 20, 110, 0, 50, 0])); expect('error' in r).toBe(true);
    if ('error' in r) { expect(r.error).toMatch(/tại \d+% quỹ đạo/); expect(r.error).toMatch(/ngoài vùng làm việc|đổi nhánh/); expect(r.error).toMatch(/Robot không chuyển động/); }
  });

  it('joint 6 near its limit: a tool turn that needs a continuous angle beyond ±359.8° is refused as a LIMIT problem, never as a 360° flip of the wrist', () => {
    const q = [0, 20, 110, 0, 50, 350]; const mc = new MotionController(s, q); const p = s.fk(q); const r = mc.planLine(q, [...p.slice(0, 5), p[5]! + 25]);
    expect('error' in r).toBe(true); if ('error' in r) { expect(r.error).toMatch(/khớp 6 = 3\d\d\.\d+° .*giới hạn là \[-359\.8\d, 359\.8\d\]/); expect(r.error).toMatch(/MoveJ/); }
  });

  it('a regular line is planned and RUN: ends within 0.01 mm, stays on the straight line within 0.01 mm, every joint step ≤ 5°, joints inside their limits throughout', () => {
    const mc = new MotionController(s, REGULAR); const p0 = s.fk(REGULAR); const goal = [p0[0]! + 40, p0[1]! - 30, p0[2]! - 20, ...p0.slice(3)];
    mc.enqueue({ id: 'L', type: 'MOVE_L', target: goal, speedPercent: 100 }); const d = [40, -30, -20], L = Math.hypot(...d); let dev = 0, maxJump = 0, prev = [...mc.joints], n = 0;
    while (mc.busy && n++ < 5000) { mc.step(DT); const q = mc.joints; maxJump = Math.max(maxJump, ...q.map((v, i) => Math.abs(v - prev[i]!))); prev = [...q]; const t = s.fk(q); const v = [t[0]! - p0[0]!, t[1]! - p0[1]!, t[2]! - p0[2]!]; const u = (v[0]! * d[0]! + v[1]! * d[1]! + v[2]! * d[2]!) / L; dev = Math.max(dev, Math.hypot(v[0]! - (u * d[0]!) / L, v[1]! - (u * d[1]!) / L, v[2]! - (u * d[2]!) / L)); expect(s.checkLimits(q)).toBeNull(); }
    expect(mc.status('L')!.status).toBe('done'); const e = s.fk(mc.joints); expect(Math.hypot(e[0]! - goal[0]!, e[1]! - goal[1]!, e[2]! - goal[2]!)).toBeLessThan(0.01); expect(dev).toBeLessThan(0.01); expect(maxJump).toBeLessThan(1);
  });

  it('through the device: MoveL from Home gives ok:false with the reason, the controller never sees a running motion and the joints stay at Home', () => {
    const sim = new Simulation(() => {}); sim.build({ objects: demo.objects, deviceDefs: demo.deviceDefs, points: demo.points, connections: demo.connections, signalNames: demo.signalNames, packages: demo.packages, controllers: demo.controllers });
    const cr = sim.workcell.devices.get(DEMO.cr) as PackageRobotDevice; const home = [...cr.mc.joints];
    const r = sim.workcell.host.devices.startAction({ task: 'manual', device: DEMO.cr, action: 'moveL', args: { target: { t: 'cart', v: cr.mc.tcp.map((v, i) => (i === 0 ? v + 20 : v)) } } as never });
    expect(r.ok).toBe(false); if (!r.ok) expect(r.error).toMatch(/điểm kỳ dị/); for (let i = 0; i < 50; i++) sim.tick(DT); expect(cr.mc.busy).toBe(false); expect(cr.mc.joints).toEqual(home);
  });
});
