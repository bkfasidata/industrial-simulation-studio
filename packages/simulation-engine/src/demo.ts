import { quat } from '@iss/core';
import type { DeviceDefinition } from '@iss/device-engine';
import type { PackageSnapshot } from '@iss/device-package';
import { PackageSolver } from '@iss/kinematics-engine';
import { ISS, type JWorkspace } from '@iss/program-runtime';
import type { ControllerData, SceneObjectData, TeachingPoint } from '@iss/project-manager';
import { Dsl } from './examples';
import { packageDefinition, robotAdapterId } from './packageDevices';

/** Everything the two-robot acceptance workcell needs. Built from the packages that were IMPORTED — no geometry or port count of any product is written here. */
export interface DemoPackages { mg400: PackageSnapshot; cr3: PackageSnapshot; sensor: PackageSnapshot }
export interface DemoProgram { id: string; name: string; main: boolean; workspace: JWorkspace; breakpoints: string[]; controllerId: string }
export interface DemoProject {
  objects: SceneObjectData[]; controllers: ControllerData[]; points: TeachingPoint[]; programs: DemoProgram[]; connections: { from: string; to: string }[];
  deviceDefs: DeviceDefinition[]; packages: Record<string, PackageSnapshot>; signalNames: Record<string, string>;
}
export const DEMO = {
  table: 'demo_table', platform: 'demo_platform', part: 'demo_part', sensor: 'demo_sensor', mg: 'demo_mg400', cr: 'demo_cr3', crBox: 'demo_cr3_controller', ctlMg: 'ctl_mg400', ctlCr: 'ctl_cr3',
  /** work-piece start (outside the sensor zone) and the place that is inside it, world mm */
  partStart: [-440, 330, 775] as [number, number, number], partInZone: [-440, 230, 775] as [number, number, number], tableTop: 750,
} as const;

const obj = (id: string, name: string, p: Partial<SceneObjectData> & { yawDeg?: number }): SceneObjectData => ({
  id, name, parentId: null, kind: 'primitive', position: [0, 0, 0], rotation: quat.fromEulerDeg([0, 0, p.yawDeg ?? 0]), scale: [1, 1, 1], visible: true, locked: false, ...p,
});

/** A teaching point whose joints are solved with the real IK from a Cartesian pose (throws when unreachable: the demo can never be wrong silently). */
function pointFromPose(s: PackageSolver, id: string, name: string, robot: string, pose: number[], ref: number[]): TeachingPoint {
  const r = s.ik(pose, ref); if ('error' in r) throw new Error(`Điểm ${name} không tới được: ${r.error}`);
  return { id, name, deviceId: robot, joints: r.joints, cartesian: s.fk(r.joints), frameId: null };
}
const pointFromJoints = (s: PackageSolver, id: string, name: string, robot: string, j: number[]): TeachingPoint => ({ id, name, deviceId: robot, joints: j, cartesian: s.fk(j), frameId: null });

export interface HandshakeSpec {
  prefix: string; robotKey: string; robot: string; controller: string; points: { home: string; p1: string; p2: string };
  /** DI the program waits for first, and the signal it waits for after raising DO1 */
  waitIn: { port: string; state: 'ON' | 'OFF' }; second: { signal: string; state: 'ON' | 'OFF' };
}
/** Home → wait → MoveJ P1 → MoveL P2 → DO1 on → wait → DO1 off, written as Blockly JSON (the same blocks a user would drag). */
export function handshakeProgram(s: HandshakeSpec): JWorkspace {
  const d = new Dsl(s.prefix); const mv = (a: 'moveJ' | 'moveL', p: string) => d.action(s.robotKey, a, s.robot, { target: d.point(p) });
  const sig = (port: string) => `${s.controller}.controller.${port}`;
  const doSet = (port: string, on: boolean) => d.b(ISS.DO_SET, { SIGNAL: sig(port), VALUE: on ? 'ON' : 'OFF' });
  const wait = (signal: string, st: 'ON' | 'OFF') => d.b(ISS.WAIT_SIG, { SIGNAL: signal, STATE: st });
  return d.workspace([d.seq(d.b(ISS.START), d.action(s.robotKey, 'home', s.robot), wait(sig(s.waitIn.port), s.waitIn.state), mv('moveJ', s.points.p1), mv('moveL', s.points.p2), doSet('DO1', true), wait(s.second.signal, s.second.state), doSet('DO1', false))], []);
}
/** The same motion without any waiting: used to run two robots at once. */
export function freeRunProgram(s: Pick<HandshakeSpec, 'prefix' | 'robotKey' | 'robot' | 'points'>): JWorkspace {
  const d = new Dsl(s.prefix); const mv = (a: 'moveJ' | 'moveL', p: string) => d.action(s.robotKey, a, s.robot, { target: d.point(p) });
  return d.workspace([d.seq(d.b(ISS.START), d.action(s.robotKey, 'home', s.robot), mv('moveJ', s.points.p1), mv('moveL', s.points.p2), mv('moveJ', s.points.home))], []);
}
export function buildDemo(pk: DemoPackages): DemoProject {
  const mgS = new PackageSolver(pk.mg400.device), crS = new PackageSolver(pk.cr3.device);
  const mgHome = mgS.homeJoints, crHome = crS.homeJoints;
  const mg1 = pointFromJoints(mgS, 'mg_p1', 'P1', DEMO.mg, [30, 45, 45, 0]); const mg1p = mgS.fk(mg1.joints);
  const mg2 = pointFromPose(mgS, 'mg_p2', 'P2', DEMO.mg, [mg1p[0]! - 30, mg1p[1]! + 40, mg1p[2]! - 40, mg1p[3]! + 15], mg1.joints);
  const cr1 = pointFromJoints(crS, 'cr_p1', 'P1', DEMO.cr, [0, 20, 110, 0, 50, 0]); const cr1p = crS.fk(cr1.joints);
  const cr2 = pointFromPose(crS, 'cr_p2', 'P2', DEMO.cr, [cr1p[0]! + 30, cr1p[1]! + 40, cr1p[2]! - 40, ...cr1p.slice(3)], cr1.joints);
  const points = [pointFromJoints(mgS, 'mg_home', 'Home', DEMO.mg, mgHome), mg1, mg2, pointFromJoints(crS, 'cr_home', 'Home', DEMO.cr, crHome), cr1, cr2];

  const mgKey = `${robotAdapterId(pk.mg400)}:robot`, crKey = `${robotAdapterId(pk.cr3)}:robot`;
  const sig = (ctl: string, port: string) => `${ctl}.controller.${port}`;
  const wsMg = handshakeProgram({ prefix: 'mg', robotKey: mgKey, robot: DEMO.mg, controller: DEMO.ctlMg, points: { home: 'mg_home', p1: 'mg_p1', p2: 'mg_p2' }, waitIn: { port: 'DI1', state: 'ON' }, second: { signal: sig(DEMO.ctlMg, 'DI2'), state: 'ON' } });
  const wsCr = handshakeProgram({ prefix: 'cr', robotKey: crKey, robot: DEMO.cr, controller: DEMO.ctlCr, points: { home: 'cr_home', p1: 'cr_p1', p2: 'cr_p2' }, waitIn: { port: 'DI1', state: 'ON' }, second: { signal: sig(DEMO.ctlCr, 'DI1'), state: 'OFF' } });

  const spawn = pk.cr3.device.controller!.spawnOffsetMm ?? [0, 0, 0]; const crPos: [number, number, number] = [400, 0, DEMO.tableTop];
  const objects: SceneObjectData[] = [
    obj(DEMO.table, 'Bàn máy 1200×700×750', { position: [0, 0, 375], primitive: { shape: 'box', size: [1200, 700, 750] }, color: '#d9dde3' }),
    obj(DEMO.platform, 'Bệ phôi', { position: [-440, 280, 755], primitive: { shape: 'box', size: [60, 200, 10] }, color: '#9aa7b5' }),
    obj(DEMO.mg, 'MG400', { kind: 'device', position: [-400, 0, DEMO.tableTop], device: { definitionId: pk.mg400.key, jointValues: {}, robotJoints: mgHome } }),
    obj(DEMO.cr, 'CR3', { kind: 'device', position: crPos, device: { definitionId: pk.cr3.key, jointValues: {}, robotJoints: crHome } }),
    obj(DEMO.crBox, 'Controller CR3', { kind: 'controller', controllerId: DEMO.ctlCr, position: [crPos[0] + spawn[0] + 0, crPos[1] + spawn[1], 0] }),
    obj(DEMO.sensor, 'E3Z-LS61', { kind: 'device', position: [-560, 230, DEMO.tableTop], device: { definitionId: pk.sensor.key, jointValues: {}, params: { rangeMm: 200, activeOn: true, showZone: true } } }),
    obj(DEMO.part, 'Phôi 40×40×30', { position: [...DEMO.partStart], primitive: { shape: 'box', size: [40, 40, 30] }, color: '#d04a3a', product: { graspable: true } }),
  ];
  const programs: DemoProgram[] = [
    { id: 'prog_ctl_mg400', name: 'MG400 — Main', main: true, workspace: wsMg, breakpoints: [], controllerId: DEMO.ctlMg },
    { id: 'prog_ctl_cr3', name: 'CR3 — Main', main: true, workspace: wsCr, breakpoints: [], controllerId: DEMO.ctlCr },
  ];
  const connections = [{ from: `${DEMO.sensor}.out`, to: sig(DEMO.ctlMg, 'DI1') }, { from: sig(DEMO.ctlMg, 'DO1'), to: sig(DEMO.ctlCr, 'DI1') }, { from: sig(DEMO.ctlCr, 'DO1'), to: sig(DEMO.ctlMg, 'DI2') }];
  return {
    objects, programs, connections, points,
    controllers: [{ id: DEMO.ctlMg, name: 'Controller MG400', robotId: DEMO.mg, placement: pk.mg400.device.controller!.placement }, { id: DEMO.ctlCr, name: 'Controller CR3', robotId: DEMO.cr, placement: pk.cr3.device.controller!.placement, objectId: DEMO.crBox }],
    deviceDefs: [packageDefinition(pk.mg400), packageDefinition(pk.cr3), packageDefinition(pk.sensor)],
    packages: { [pk.mg400.key]: pk.mg400, [pk.cr3.key]: pk.cr3, [pk.sensor.key]: pk.sensor }, signalNames: {},
  };
}
