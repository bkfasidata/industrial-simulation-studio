import { quat } from '@iss/core';
import { MG400_DEFINITION, createConveyorDefinition, createCylinderDefinition, createProductSourceDefinition, createSensorDefinition, createWorkcellGripperDefinition, type DeviceDefinition } from '@iss/device-engine';
import { createMg400Solver } from '@iss/motion-engine';
import { ISS, type JBlock, type JWorkspace } from '@iss/program-runtime';
import type { SceneObjectData, TeachingPoint } from '@iss/project-manager';
import { MG400_DEF_ID, type WorkcellInput } from './workcell';

/** Example projects: real scene data + a real, editable Blockly workspace. Nothing here is an animation script. */
export interface ExampleProject {
  id: string; title: string; description: string;
  objects: SceneObjectData[]; deviceDefs: DeviceDefinition[]; points: TeachingPoint[]; connections: { from: string; to: string }[];
  workspace: JWorkspace;
  settings?: { simMode: 'kinematic' | 'physics'; collisionMode: 'disabled' | 'warn' | 'pause' | 'stop' };
  /** Predefined scenarios for the comparison tool (Phase 3). */
  scenarios?: { name: string; robotSpeedScale: number; conveyorSpeedScale: number }[];
}
export const exampleInput = (e: ExampleProject): WorkcellInput => ({ objects: e.objects, deviceDefs: e.deviceDefs, points: e.points, connections: e.connections });

// ---------- tiny Blockly-JSON DSL ----------
export class Dsl {
  private n = 0;
  constructor(private prefix: string) {}
  b(type: string, fields: Record<string, unknown> = {}, inputs: Record<string, JBlock> = {}): JBlock {
    return { type, id: `${this.prefix}_${++this.n}`, fields, inputs: Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, { block: v }])) };
  }
  num = (v: number) => this.b('math_number', { NUM: v });
  str = (s: string) => this.b('text', { TEXT: s });
  v = (name: string) => this.b('variables_get', { VAR: { id: `var_${name}` } });
  set = (name: string, value: JBlock) => this.b('variables_set', { VAR: { id: `var_${name}` } }, { VALUE: value });
  arith = (op: 'ADD' | 'MINUS' | 'MULTIPLY' | 'DIVIDE', a: JBlock, c: JBlock) => this.b('math_arithmetic', { OP: op }, { A: a, B: c });
  seq(...bs: JBlock[]): JBlock { for (let i = 0; i < bs.length - 1; i++) bs[i]!.next = { block: bs[i + 1]! }; return bs[0]!; }
  point = (id: string) => this.b(ISS.POINT, { POINT: id });
  cart = (x: JBlock, y: JBlock, z: JBlock, r: JBlock) => this.b(ISS.CART, {}, { X: x, Y: y, Z: z, R: r });
  action(key: string, action: string, device: string, params: Record<string, JBlock> = {}, wait = true): JBlock {
    return this.b(`dev.${key}.${action}`, { DEVICE: device, WAIT: wait }, Object.fromEntries(Object.entries(params).map(([k, v]) => [`P_${k}`, v])));
  }
  delay = (ms: number) => this.b(ISS.DELAY, {}, { MS: this.num(ms) });
  log = (s: string) => this.b(ISS.LOG, { LEVEL: 'info' }, { MSG: this.str(s) });
  workspace(top: JBlock[], vars: string[]): JWorkspace { return { blocks: { blocks: top }, variables: vars.map((n) => ({ name: n, id: `var_${n}` })) }; }
}
const REF = [0, 40, 30, 0];
const K = { robot: 'robot-4axis:robot', cyl: 'cylinder:cylinder', conv: 'conveyor:conveyor', grip: 'gripper:gripper', src: 'source:mechanism' };

const obj = (id: string, name: string, p: Partial<SceneObjectData> & { yawDeg?: number }): SceneObjectData => ({
  id, name, parentId: null, kind: 'primitive', position: [0, 0, 0], rotation: quat.fromEulerDeg([0, 0, p.yawDeg ?? 0]), scale: [1, 1, 1], visible: true, locked: false, ...p,
});
const deviceObj = (id: string, name: string, defId: string, pos: [number, number, number], yawDeg = 0, params?: Record<string, number | string | boolean>): SceneObjectData =>
  obj(id, name, { kind: 'device', position: pos, yawDeg, device: { definitionId: defId, jointValues: {}, robotJoints: defId === MG400_DEF_ID ? [0, 0, 0, 0] : undefined, params } });
const solver = createMg400Solver();
/** Teaching point from a Cartesian pose: joints are solved with the real IK (throws if unreachable, so examples can never be wrong silently). */
export function teachCart(id: string, name: string, deviceId: string, pose: number[], ref: number[] = [0, 20, 20, 0]): TeachingPoint {
  const r = solver.ik(pose, ref); if ('error' in r) throw new Error(`Điểm ${name} không tới được: ${r.error}`);
  return { id, name, deviceId, joints: r.joints, cartesian: solver.fk(r.joints), frameId: null };
}
const teachJoint = (id: string, name: string, deviceId: string, j: number[]): TeachingPoint => ({ id, name, deviceId, joints: j, cartesian: solver.fk(j), frameId: null });

// ---------- Example 1: robot motion ----------
export function example1(): ExampleProject {
  const d = new Dsl('ex1'); const R = 'ex1_robot';
  const pts = [teachJoint('ex1_home', 'Home', R, [0, 0, 0, 0]), teachCart('ex1_p1', 'P1', R, [330, 60, 260, 0], [0, 40, 30, 0]), teachCart('ex1_p2', 'P2', R, [330, -60, 260, 30], [0, 40, 30, 0])];
  const loop = d.b('controls_repeat_ext', {}, { TIMES: d.num(3), DO: d.seq(d.action(K.robot, 'moveJ', R, { target: d.point('ex1_p1') }), d.delay(300), d.action(K.robot, 'moveL', R, { target: d.point('ex1_p2') }), d.action(K.robot, 'moveJ', R, { target: d.point('ex1_home') })) });
  const main = d.seq(d.b(ISS.START), d.action(K.robot, 'home', R), loop, d.log('Hoàn tất ví dụ 1'));
  return { id: 'ex1', title: '1 — Chuyển động robot', description: 'Home, MoveJ, MoveL, Delay và Repeat.', objects: [deviceObj(R, 'MG400', MG400_DEF_ID, [0, 0, 0])], deviceDefs: [], points: pts, connections: [], workspace: d.workspace([main], []) };
}

// ---------- Example 2: pneumatic automation (Virtual I/O) ----------
export function example2(): ExampleProject {
  const d = new Dsl('ex2'); const R = 'ex2_robot', C = 'ex2_cyl';
  const cyl = createCylinderDefinition({ id: 'ex2_def_cyl', name: 'Xi lanh 80', strokeMm: 80, speedMmPerS: 200 });
  const sig = (dev: string, s: string) => `${dev}.${s}`;
  const doSet = (s: string, on: boolean) => d.b(ISS.DO_SET, { SIGNAL: sig(R, s), VALUE: on ? 'ON' : 'OFF' });
  const wait = (s: string) => d.b(ISS.WAIT_SIG, { SIGNAL: sig(R, s), STATE: 'ON' });
  const loop = d.b('controls_repeat_ext', {}, { TIMES: d.num(3), DO: d.seq(doSet('DO2', false), doSet('DO1', true), wait('DI1'), d.delay(200), doSet('DO1', false), doSet('DO2', true), wait('DI2'), d.b(ISS.LOG, {}, { MSG: d.str('Xi lanh đã thu về') })) });
  return {
    id: 'ex2', title: '2 — Tự động hóa khí nén', description: 'DO1→Extend, Extended→DI1, DO2→Retract, Retracted→DI2 qua Virtual I/O. Lặp 3 lần.',
    objects: [deviceObj(R, 'Bộ điều khiển (MG400)', MG400_DEF_ID, [0, 0, 0]), deviceObj(C, 'Xi lanh', cyl.id, [300, 0, 50])], deviceDefs: [cyl], points: [],
    connections: [{ from: sig(R, 'DO1'), to: sig(C, 'extend_cmd') }, { from: sig(R, 'DO2'), to: sig(C, 'retract_cmd') }, { from: sig(C, 'extended'), to: sig(R, 'DI1') }, { from: sig(C, 'retracted'), to: sig(R, 'DI2') }],
    workspace: d.workspace([d.seq(d.b(ISS.START), loop)], []),
  };
}

// ---------- Examples 3-5 share the workcell layout ----------
/** Reachable-workspace note: with the URDF joint limits the MG400 TCP can reach z >= ~190 mm (above its base) at rho 280-440 mm,
 * so belt/table/tray tops are 175 mm high and the gripper tip is only 20 mm below the flange. */
const PRODUCT_Z = 190; // belt top (175) + half of product height (15)
function workcellParts(prefix: string) {
  const R = `${prefix}_robot`, B = `${prefix}_conv`, S = `${prefix}_sensor`, SRC = `${prefix}_src`, G = `${prefix}_grip`, C = `${prefix}_cyl`, T = `${prefix}_tray`;
  const conv = createConveyorDefinition({ id: `${prefix}_def_conv`, lengthMm: 300, widthMm: 100, heightMm: 175, speedMmPerS: 100, endStop: true });
  const sen = createSensorDefinition({ id: `${prefix}_def_sen`, zoneMm: [20, 20, 30] });
  const src = createProductSourceDefinition({ id: `${prefix}_def_src`, sizeMm: [40, 40, 30] });
  const grip = createWorkcellGripperDefinition({ id: `${prefix}_def_grip`, mountRobot: R, tipZ: -20, grabRadiusMm: 15 });
  const cyl = createCylinderDefinition({ id: `${prefix}_def_cyl`, strokeMm: 60, speedMmPerS: 300 });
  const objects = {
    robot: deviceObj(R, 'MG400', MG400_DEF_ID, [0, 0, 0]),
    conv: deviceObj(B, 'Băng tải', conv.id, [330, -100, 0], 90),
    sensor: deviceObj(S, 'Cảm biến', sen.id, [330, -30, PRODUCT_Z]),
    src: deviceObj(SRC, 'Nguồn sản phẩm', src.id, [330, -230, PRODUCT_Z], 90),
    grip: deviceObj(G, 'Tay kẹp', grip.id, [0, 0, 0], 0, { mountRobot: R }),
    cyl: deviceObj(C, 'Xi lanh', cyl.id, [450, 250, 0]),
    tray: obj(T, 'Khay chứa', { position: [292, 180, 87.5], primitive: { shape: 'box', size: [150, 90, 175] }, color: '#8a7a5a' }),
  };
  return { ids: { R, B, S, SRC, G, C, T }, defs: { conv, sen, src, grip, cyl }, objects };
}

// ---------- Example 3: conveyor & sensor ----------
export function example3(): ExampleProject {
  const d = new Dsl('ex3'); const w = workcellParts('ex3'); const { R, B, S, SRC } = w.ids;
  const main = d.seq(d.b(ISS.START),
    d.action(K.src, 'spawn', SRC), d.action(K.conv, 'start', B),
    d.b(ISS.WAIT_SIG, { SIGNAL: `${R}.DI2`, STATE: 'ON' }),
    d.action(K.conv, 'stop', B), d.log('Cảm biến phát hiện sản phẩm — băng tải đã dừng'));
  return {
    id: 'ex3', title: '3 — Băng tải & cảm biến', description: 'Băng tải vận chuyển sản phẩm; cảm biến (qua DI2) phát hiện và chương trình dừng băng tải.',
    objects: [w.objects.robot, w.objects.conv, w.objects.sensor, w.objects.src], deviceDefs: [w.defs.conv, w.defs.sen, w.defs.src], points: [], connections: [{ from: `${S}.detected`, to: `${R}.DI2` }],
    workspace: d.workspace([main], []),
  };
}

// ---------- Example 4: pick & place ----------
export function example4(): ExampleProject {
  const d = new Dsl('ex4'); const R = 'ex4_robot', G = 'ex4_grip', T = 'ex4_tray', PR = 'ex4_prod';
  const grip = createWorkcellGripperDefinition({ id: 'ex4_def_grip', mountRobot: R, tipZ: -20, grabRadiusMm: 15 });
  const pts = [teachJoint('ex4_home', 'Home', R, [0, 0, 0, 0]), teachCart('ex4_aup', 'A_trên', R, [330, -60, 270, 0], REF), teachCart('ex4_a', 'A_gắp', R, [330, -60, 210, 0], REF), teachCart('ex4_bup', 'B_trên', R, [292, 180, 270, 0], REF), teachCart('ex4_b', 'B_đặt', R, [292, 180, 210, 0], REF)];
  const A = (a: string) => d.point(`ex4_${a}`); const mv = (a: 'moveJ' | 'moveL', p: JBlock) => d.action(K.robot, a, R, { target: p });
  const main = d.seq(d.b(ISS.START), d.action(K.robot, 'setSpeed', R, { percent: d.num(80) }), d.action(K.grip, 'open', G), mv('moveJ', A('aup')), mv('moveL', A('a')), d.action(K.grip, 'close', G), d.delay(100), mv('moveL', A('aup')), mv('moveJ', A('bup')), mv('moveL', A('b')), d.action(K.grip, 'open', G), mv('moveL', A('bup')), mv('moveJ', d.point('ex4_home')), d.log('Pick & Place hoàn tất'));
  return {
    id: 'ex4', title: '4 — Robot Pick & Place', description: 'Robot gắp sản phẩm tại A và đặt xuống khay tại B. Tay kẹp và sản phẩm tương tác thật (quy tắc động học).',
    objects: [deviceObj(R, 'MG400', MG400_DEF_ID, [0, 0, 0]), deviceObj(G, 'Tay kẹp', grip.id, [0, 0, 0], 0, { mountRobot: R }), obj('ex4_tableA', 'Bàn A', { position: [330, -60, 87.5], primitive: { shape: 'box', size: [100, 100, 175] }, color: '#556' }), obj(T, 'Khay B', { position: [292, 180, 87.5], primitive: { shape: 'box', size: [120, 120, 175] }, color: '#8a7a5a' }),
      obj(PR, 'Sản phẩm', { position: [330, -60, PRODUCT_Z], primitive: { shape: 'box', size: [40, 40, 30] }, color: '#d04a3a', product: { graspable: true } })],
    deviceDefs: [grip], points: pts, connections: [], workspace: d.workspace([main], []),
  };
}

// ---------- Example 5: complete workcell ----------
export function example5(cycles = 5): ExampleProject {
  const d = new Dsl('ex5'); const w = workcellParts('ex5'); const { R, B, S, SRC, G, C } = w.ids;
  const pts = [teachJoint('ex5_home', 'Home', R, [0, 0, 0, 0]), teachCart('ex5_aup', 'A_trên', R, [330, -60, 270, 0], REF), teachCart('ex5_a', 'A_gắp', R, [330, -60, 210, 0], REF)];
  const mv = (a: 'moveJ' | 'moveL', p: JBlock) => d.action(K.robot, a, R, { target: p });
  const n = () => d.v('n'); const NUM = d.num;
  const place = (z: number) => d.cart(d.v('bx'), d.v('by'), NUM(z), NUM(0));
  const cycle = d.seq(
    d.action(K.src, 'spawn', SRC),
    d.action(K.conv, 'start', B),
    d.b(ISS.WAIT_SIG, { SIGNAL: `${R}.DI2`, STATE: 'ON' }),
    d.action(K.conv, 'stop', B),
    mv('moveJ', d.point('ex5_aup')), mv('moveL', d.point('ex5_a')), d.action(K.grip, 'close', G), d.delay(100), mv('moveL', d.point('ex5_aup')),
    d.set('bx', d.arith('ADD', NUM(240), d.arith('MULTIPLY', d.b('math_modulo', {}, { DIVIDEND: n(), DIVISOR: NUM(4) }), NUM(35)))),
    d.set('by', d.arith('ADD', NUM(160), d.arith('MULTIPLY', d.b('math_round', { OP: 'ROUNDDOWN' }, { NUM: d.arith('DIVIDE', d.b('math_modulo', {}, { DIVIDEND: n(), DIVISOR: NUM(8) }), NUM(4)) }), NUM(40)))),
    mv('moveJ', place(270)), mv('moveL', place(210)), d.action(K.grip, 'open', G), mv('moveL', place(270)),
    mv('moveJ', d.point('ex5_home')),
    d.action(K.cyl, 'extend', C), d.action(K.cyl, 'retract', C),
    d.b('math_change', { VAR: { id: 'var_n' } }, { DELTA: NUM(1) }),
  );
  const main = d.seq(d.b(ISS.START), d.set('cycles', NUM(cycles)), d.set('n', NUM(0)), d.action(K.robot, 'setSpeed', R, { percent: NUM(100) }), d.action(K.robot, 'setAcceleration', R, { percent: NUM(100) }), d.action(K.grip, 'open', G), mv('moveJ', d.point('ex5_home')),
    d.b('controls_repeat_ext', {}, { TIMES: d.v('cycles'), DO: cycle }), d.b(ISS.LOG, { LEVEL: 'info' }, { MSG: d.str('Hoàn tất tất cả chu kỳ') }));
  return {
    id: 'ex5', title: '5 — Workcell công nghiệp hoàn chỉnh', description: 'MG400 + băng tải + cảm biến + tay kẹp + xi lanh + sản phẩm + khay. Chương trình là các block có thể chỉnh (số chu kỳ, tốc độ, điểm gắp, vị trí đặt).',
    objects: Object.values(w.objects), deviceDefs: [w.defs.conv, w.defs.sen, w.defs.src, w.defs.grip, w.defs.cyl], points: pts, connections: [{ from: `${S}.detected`, to: `${R}.DI2` }],
    workspace: d.workspace([main], ['cycles', 'n', 'bx', 'by']),
  };
}



// =====================================================================================
// PHASE 3 examples. Geometry here is FLANGE-AWARE: the robot's TCP is the flange face (tool offset z = −85 mm, from link5.STL),
// work surfaces are 90 mm high, the gripper tip is 30 mm below the TCP. Everything is reachable inside the URDF joint limits.
// =====================================================================================
const TOOL: [number, number, number] = [0, 0, -85];
const solverT = createMg400Solver({ x: TOOL[0], y: TOOL[1], z: TOOL[2] });
export function teachCartT(id: string, name: string, deviceId: string, pose: number[], ref: number[] = [0, 40, 30, 0]): TeachingPoint {
  const r = solverT.ik(pose, ref); if ('error' in r) throw new Error(`Điểm ${name} không tới được: ${r.error}`);
  return { id, name, deviceId, joints: r.joints, cartesian: solverT.fk(r.joints), frameId: null };
}
const robotObj = (id: string, pos: [number, number, number] = [0, 0, 0]): SceneObjectData => obj(id, 'MG400', { kind: 'device', position: pos, device: { definitionId: MG400_DEF_ID, jointValues: {}, robotJoints: [0, 0, 0, 0], toolOffset: TOOL } });

// ---------- Example 6: collision detection ----------
export function example6(): ExampleProject {
  const d = new Dsl('ex6'); const R = 'ex6_robot';
  const pts = [teachJoint('ex6_home', 'Home', R, [0, 0, 0, 0]), teachJoint('ex6_a', 'A (trái, tự do)', R, [-35, 30, 30, 0]), teachJoint('ex6_b', 'B (phải, tự do)', R, [35, 30, 30, 0]), teachJoint('ex6_c', 'C (chạm hộp)', R, [75, 30, 30, 0])];
  const mj = (p: string) => d.action(K.robot, 'moveJ', R, { target: d.point(p) });
  const main = d.seq(d.b(ISS.START), d.b(ISS.LOG, { LEVEL: 'info' }, { MSG: d.str('Tới A: tư thế hợp lệ') }), mj('ex6_a'), d.b(ISS.LOG, { LEVEL: 'info' }, { MSG: d.str('A → B: hai đầu hợp lệ nhưng quỹ đạo đi qua cột') }), mj('ex6_b'), d.b(ISS.LOG, { LEVEL: 'info' }, { MSG: d.str('Tới C: tư thế cuối chạm hộp') }), mj('ex6_c'), mj('ex6_home'));
  return { id: 'ex6', title: '6 — Phát hiện va chạm', description: 'Cột chặn giữa A và B; hộp chặn tại C. Bật Collision (Warn/Pause/Stop) rồi Run, hoặc dùng Kiểm tra quỹ đạo trước khi chạy.',
    objects: [{ ...robotObj(R), device: { definitionId: MG400_DEF_ID, jointValues: {}, robotJoints: [-35, 30, 30, 0] } }, obj('ex6_pillar', 'Cột chặn', { position: [250, 0, 250], primitive: { shape: 'box', size: [60, 60, 500] }, color: '#a33' }), obj('ex6_box', 'Hộp C', { position: [90, 330, 150], primitive: { shape: 'box', size: [200, 120, 300] }, color: '#a63' })],
    deviceDefs: [], points: pts, connections: [], workspace: d.workspace([main], []), settings: { simMode: 'kinematic', collisionMode: 'warn' } };
}

// ---------- Example 7: workspace analysis ----------
export function example7(): ExampleProject {
  const d = new Dsl('ex7'); const R = 'ex7_robot';
  const mk = (id: string, name: string, c: number[]): TeachingPoint => ({ id, name, deviceId: R, joints: [0, 0, 0, 0], cartesian: c, frameId: null });
  const okPose = solverT.fk([20, 40, 30, 0]), nearLim = solverT.fk([0, 78.5, 40, 0]);
  const pts = [mk('ex7_ok', 'Trong vùng làm việc', okPose), mk('ex7_far', 'Ngoài vùng (xa)', [900, 0, 200, 0]), mk('ex7_lim', 'Gần giới hạn khớp', nearLim), mk('ex7_low', 'Với tới được về hình học nhưng vượt giới hạn khớp', [335, 0, 15, 0]), mk('ex7_blk', 'Tới được nhưng bị vật cản chặn', solverT.fk([-40, 40, 30, 0]))];
  const main = d.seq(d.b(ISS.START), d.b(ISS.LOG, { LEVEL: 'info' }, { MSG: d.str('Ví dụ phân tích vùng làm việc: mở tab Phân tích → Workspace/Reachability') }));
  const blk = solverT.fk([-40, 40, 30, 0]);
  return { id: 'ex7', title: '7 — Phân tích vùng làm việc', description: '5 điểm đại diện: trong vùng, ngoài vùng, gần giới hạn khớp, vượt giới hạn khớp (nhưng với tới được về hình học) và bị vật cản chặn.',
    objects: [robotObj(R), obj('ex7_obst', 'Vật cản', { position: [blk[0]!, blk[1]!, blk[2]! + 40] as [number, number, number], primitive: { shape: 'box', size: [120, 120, 100] }, color: '#a63' })] as SceneObjectData[],
    deviceDefs: [], points: pts, connections: [], workspace: d.workspace([main], []), settings: { simMode: 'kinematic', collisionMode: 'warn' } };
}

// ---------- Examples 8 and 9: Phase-3 workcell (physics / production analysis) ----------
function phase3Workcell(prefix: string, cycles: number, title: string, id: string, description: string, settings: ExampleProject['settings'], scenarios?: ExampleProject['scenarios']): ExampleProject {
  const d = new Dsl(prefix); const R = `${prefix}_robot`, B = `${prefix}_conv`, S = `${prefix}_sensor`, SRC = `${prefix}_src`, G = `${prefix}_grip`, C = `${prefix}_cyl`;
  const conv = createConveyorDefinition({ id: `${prefix}_def_conv`, lengthMm: 300, widthMm: 100, heightMm: 90, speedMmPerS: 100, endStop: true });
  const sen = createSensorDefinition({ id: `${prefix}_def_sen`, zoneMm: [20, 20, 30] }); const src = createProductSourceDefinition({ id: `${prefix}_def_src`, sizeMm: [40, 40, 30] });
  const grip = createWorkcellGripperDefinition({ id: `${prefix}_def_grip`, mountRobot: R, tipZ: -30, grabRadiusMm: 15, openMm: 14 }); const cyl = createCylinderDefinition({ id: `${prefix}_def_cyl`, strokeMm: 60, speedMmPerS: 300 });
  const pts = [teachJoint(`${prefix}_home`, 'Home', R, [0, 0, 0, 0]), teachCartT(`${prefix}_aup`, 'A_trên', R, [330, -60, 200, 0]), teachCartT(`${prefix}_a`, 'A_gắp', R, [330, -60, 135, 0])];
  const mv = (a: 'moveJ' | 'moveL', p: JBlock) => d.action(K.robot, a, R, { target: p }); const NUM = d.num; const n = () => d.v('n'); const place = (z: number) => d.cart(d.v('bx'), d.v('by'), NUM(z), NUM(0));
  const cycle = d.seq(d.action(K.src, 'spawn', SRC), d.action(K.conv, 'start', B), d.b(ISS.WAIT_SIG, { SIGNAL: `${R}.DI2`, STATE: 'ON' }), d.action(K.conv, 'stop', B),
    mv('moveJ', d.point(`${prefix}_aup`)), mv('moveL', d.point(`${prefix}_a`)), d.action(K.grip, 'close', G), d.delay(100), mv('moveL', d.point(`${prefix}_aup`)),
    d.set('bx', d.arith('ADD', NUM(220), d.arith('MULTIPLY', d.b('math_modulo', {}, { DIVIDEND: n(), DIVISOR: NUM(4) }), NUM(45)))),
    d.set('by', d.arith('ADD', NUM(135), d.arith('MULTIPLY', d.b('math_round', { OP: 'ROUNDDOWN' }, { NUM: d.arith('DIVIDE', d.b('math_modulo', {}, { DIVIDEND: n(), DIVISOR: NUM(12) }), NUM(4)) }), NUM(55)))),
    mv('moveJ', place(200)), mv('moveL', place(155)), d.action(K.grip, 'open', G), d.delay(200), mv('moveL', place(200)), mv('moveJ', d.point(`${prefix}_home`)), d.action(K.cyl, 'extend', C), d.action(K.cyl, 'retract', C), d.b('math_change', { VAR: { id: 'var_n' } }, { DELTA: NUM(1) }));
  const main = d.seq(d.b(ISS.START), d.set('cycles', NUM(cycles)), d.set('n', NUM(0)), d.action(K.robot, 'setSpeed', R, { percent: NUM(100) }), d.action(K.robot, 'setAcceleration', R, { percent: NUM(100) }), d.action(K.grip, 'open', G), mv('moveJ', d.point(`${prefix}_home`)), d.b('controls_repeat_ext', {}, { TIMES: d.v('cycles'), DO: cycle }), d.b(ISS.LOG, { LEVEL: 'info' }, { MSG: d.str('Hoàn tất') }));
  const objects: SceneObjectData[] = [obj(`${prefix}_table`, 'Mặt bàn', { position: [300, 100, -10], primitive: { shape: 'box', size: [1000, 800, 20] }, color: '#667' }), robotObj(R), deviceObj(G, 'Tay kẹp', grip.id, [0, 0, 0], 0, { mountRobot: R }),
    deviceObj(B, 'Băng tải', conv.id, [330, -100, 0], 90), deviceObj(S, 'Cảm biến', sen.id, [330, -30, 105]), deviceObj(SRC, 'Nguồn sản phẩm', src.id, [330, -230, 105], 90), deviceObj(C, 'Xi lanh', cyl.id, [450, 250, 20]),
    obj(`${prefix}_tray`, 'Khay chứa', { position: [287.5, 190, 45], primitive: { shape: 'box', size: [180, 160, 90] }, color: '#8a7a5a' })];
  return { id, title, description, objects, deviceDefs: [conv, sen, src, grip, cyl], points: pts, connections: [{ from: `${S}.detected`, to: `${R}.DI2` }], workspace: d.workspace([main], ['cycles', 'n', 'bx', 'by']), settings, scenarios };
}
export const example8 = (cycles = 3): ExampleProject => phase3Workcell('ex8', cycles, '8 — Tương tác vật lý (Hybrid Physics)', 'ex8', 'Băng tải, sản phẩm rơi/nằm trên mặt bàn, tay kẹp gắp, nhả rơi vào khay. Chạy ở chế độ Hybrid Physics; Reset khôi phục toàn bộ.', { simMode: 'physics', collisionMode: 'warn' });
export const example9 = (cycles = 10): ExampleProject => phase3Workcell('ex9', cycles, '9 — Phân tích sản xuất', 'ex9', 'Cùng workcell; so sánh hai cấu hình tốc độ (robot 100% so với 50%) trong tab Phân tích: chu kỳ, throughput, sử dụng, chờ, timeline.', { simMode: 'kinematic', collisionMode: 'warn' }, [{ name: 'Robot 100%', robotSpeedScale: 1, conveyorSpeedScale: 1 }, { name: 'Robot 50%', robotSpeedScale: 0.5, conveyorSpeedScale: 1 }]);
export const ALL_EXAMPLES = (): ExampleProject[] => [example1(), example2(), example3(), example4(), example5(), example6(), example7(), example8(), example9()];
export { MG400_DEFINITION };
