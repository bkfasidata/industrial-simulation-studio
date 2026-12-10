import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { mat4, type Mat4, type Vec3 } from '@iss/core';
import { importPackage, type PackageSnapshot } from '@iss/device-package';
import { KinematicTree } from '@iss/kinematics-engine';
import type { SceneObjectData } from '@iss/project-manager';
import { BlockRegistry } from '@iss/program-runtime';
import { DEMO, ObjectDetectorDevice, PackageRobotDevice, Simulation, buildCompileContext, buildDemo, compileProgramSet, initRapier, type DemoProject } from './index';

/**
 * Mechanical attachment, tested on the real packages: a sensor bolted to the CR3 flange and a bracket bolted to the sensor's detection frame (two levels).
 * Every consumer of the pose (scene matrix, detection frame, collider of the sensor, collider of the bracket, TCP) is compared with an independent
 * computation of the chain  parent object · parent frame(live joints) · offset · inverse(child frame)  while the robot is jogged, MoveJ-ed and MoveL-ed.
 */
const ROOT = path.resolve(__dirname, '../../../contracts');
const FILES = { mg400: path.join(ROOT, 'DOBOT_Robot_Kit/DOBOT_Robot_Kit/DOBOT_MG400.issrobot'), cr3: path.join(ROOT, 'DOBOT_Robot_Kit/DOBOT_Robot_Kit/DOBOT_CR3.issrobot'), sensor: path.join(ROOT, 'OMRON_E3Z_LS61_2M.isssensor') };
const have = Object.values(FILES).every(existsSync);
const DT = 1 / 250;
const snap = (p: string): PackageSnapshot => { const r = importPackage(new Uint8Array(readFileSync(p)), path.basename(p)); if (!r.ok) throw new Error(r.errors[0]!.message); const { files, ...rest } = r.pkg; return { ...rest, filePaths: [...files.keys()] }; };
const ID: [number, number, number, number] = [0, 0, 0, 1];
const BRACKET = 'att_bracket', OBSTACLE = 'att_obstacle', SENSOR_OFFSET: Vec3 = [0, 0, 10], BRACKET_OFFSET: Vec3 = [40, 0, 0];
const maxDiff = (a: Mat4, b: Mat4) => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)));
const box = (id: string, name: string, position: Vec3, size: Vec3, p: Partial<SceneObjectData> = {}): SceneObjectData => ({ id, name, parentId: null, kind: 'primitive', position, rotation: ID, scale: [1, 1, 1], visible: true, locked: false, primitive: { shape: 'box', size }, ...p });

function build(demo: DemoProject, extra: SceneObjectData[] = []) {
  const objects = demo.objects.map((o): SceneObjectData => (o.id === DEMO.sensor ? { ...o, position: [0, 0, 0], attachment: { parentId: DEMO.cr, parentFrameId: 'flange', childFrameId: 'base_mount', offset: { position: SENSOR_OFFSET, rotation: ID } } } : o));
  objects.push(box(BRACKET, 'Bracket', [0, 0, 0], [30, 30, 30], { attachment: { parentId: DEMO.sensor, parentFrameId: 'detect', offset: { position: BRACKET_OFFSET, rotation: ID } } }), ...extra);
  const d2: DemoProject = { ...demo, objects };
  const sim = new Simulation(() => {}); sim.setCollisionMode('warn');
  sim.build({ objects: d2.objects, deviceDefs: d2.deviceDefs, points: d2.points, connections: d2.connections, signalNames: d2.signalNames, packages: d2.packages, controllers: d2.controllers });
  const registry = new BlockRegistry();
  for (const c of d2.controllers) { const r = compileProgramSet(d2.programs.filter((p) => p.controllerId === c.id), buildCompileContext(sim.workcell, registry, c.id)); sim.loadController(c.id, r.program); }
  return sim;
}

describe.skipIf(!have)('mechanical attachment: sensor on the CR3 flange, bracket on the sensor (two levels)', () => {
  let demo: DemoProject;
  beforeAll(async () => { await initRapier(); demo = buildDemo({ mg400: snap(FILES.mg400), cr3: snap(FILES.cr3), sensor: snap(FILES.sensor) }); });
  const ctx = (sim: Simulation) => {
    const w = sim.workcell, cr = w.devices.get(DEMO.cr) as PackageRobotDevice, det = w.devices.get(DEMO.sensor) as ObjectDetectorDevice, tree = new KinematicTree(det.pkg.device);
    return { w, cr, det, tree, cx: w.cx };
  };
  /** every pose consumer against the independent chain; returns the largest deviation seen (mm / unit-matrix entries) */
  function deviation(sim: Simulation): number {
    const { w, cr, det, tree, cx } = ctx(sim);
    const sensorW = mat4.multiply(mat4.multiply(cr.frameWorld(cx, 'flange'), mat4.compose(SENSOR_OFFSET, ID)), mat4.invertRigid(tree.frameWorld([], 'base_mount')));
    const detectW = mat4.multiply(sensorW, tree.frameWorld([], 'detect'));
    const bracketW = mat4.multiply(detectW, mat4.compose(BRACKET_OFFSET, ID));
    let m = 0;
    m = Math.max(m, maxDiff(w.worldMatrix(DEMO.sensor), sensorW)); // scene matrix = what the renderer draws
    m = Math.max(m, maxDiff(det.detectionWorld(cx), detectW)); // detection frame
    m = Math.max(m, maxDiff(w.worldMatrix(BRACKET), bracketW)); // second level
    const poses = w.collisionPoses();
    m = Math.max(m, maxDiff(poses.get(BRACKET)!, bracketW)); // collider of the bracket
    const body = det.pkg.device.parts.find((p) => p.mesh)!; const b = det.pkg.bounds[body.mesh!.path]!; const centre: Vec3 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
    const bodyW = mat4.multiply(mat4.multiply(mat4.multiply(sensorW, tree.allParts([]).get(body.id)!), mat4.compose(body.mesh!.localPose.positionMm, body.mesh!.localPose.rotationXYZW)), mat4.fromTranslation(centre));
    m = Math.max(m, maxDiff(poses.get(`${DEMO.sensor}#${body.id}`)!, bodyW)); // collider of the sensor housing
    const tcp = cr.mc.tcp, p = mat4.transformPoint(w.worldMatrix(DEMO.cr), [tcp[0]!, tcp[1]!, tcp[2]!]), q = cr.tcpWorld(cx).pos; // TCP
    return Math.max(m, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
  }
  const run = (sim: Simulation, action: 'moveJ' | 'moveL', target: { t: 'joint' | 'cart'; v: number[] }, every = 25) => {
    const { cr } = ctx(sim); const r = sim.workcell.host.devices.startAction({ task: 'manual', device: DEMO.cr, action, args: { target } as never }); expect(r.ok, JSON.stringify(r)).toBe(true);
    let worst = 0, n = 0; while (cr.mc.busy && n < 40000) { sim.tick(DT); if (n++ % every === 0) worst = Math.max(worst, deviation(sim)); } expect(cr.mc.busy).toBe(false); return Math.max(worst, deviation(sim));
  };
  const pt = (id: string) => demo.points.find((p) => p.id === id)!;

  it('at rest the sensor sits on the flange, the bracket on the detection frame, and nothing collides', () => {
    const sim = build(demo); expect(deviation(sim)).toBeLessThan(1e-6);
    sim.tick(DT); sim.tick(DT); sim.tick(DT); sim.tick(DT); expect(sim.collisionLog).toHaveLength(0);
  });

  it('Joint Jog: every pose consumer follows (scene matrix, detection frame, both colliders, TCP)', () => {
    const sim = build(demo); const { cr } = ctx(sim);
    for (const [i, d] of [[0, 25], [1, 15], [2, 20], [4, 30], [5, -40]] as const) { const j = [...cr.mc.joints]; j[i]! += d; cr.mc.setJoints(j); expect(deviation(sim), `jog j${i + 1}`).toBeLessThan(1e-6); }
  });

  it('MoveJ and MoveL: the chain stays exact during the motion, not only at its end', () => {
    const sim = build(demo);
    expect(run(sim, 'moveJ', { t: 'joint', v: pt('cr_p1').joints })).toBeLessThan(1e-6);
    expect(run(sim, 'moveL', { t: 'cart', v: pt('cr_p2').cartesian })).toBeLessThan(1e-6);
  });

  it('the detection frame really moves with the flange (the sensor is not left behind)', () => {
    const sim = build(demo); const { det, cx } = ctx(sim); const before = mat4.position(det.detectionWorld(cx));
    run(sim, 'moveJ', { t: 'joint', v: pt('cr_p1').joints }); const after = mat4.position(det.detectionWorld(cx));
    expect(Math.hypot(after[0] - before[0], after[1] - before[1], after[2] - before[2])).toBeGreaterThan(100);
  });

  it('detection works from the moved frame: a work-piece placed in front of the moved sensor is detected, and is not detected at the old place', () => {
    const sim = build(demo); const { det, cx, w } = ctx(sim); run(sim, 'moveJ', { t: 'joint', v: pt('cr_p1').joints });
    const d = det.detectionWorld(cx); const ahead = mat4.transformPoint(d, [60, 0, 0]);
    w.setObjectPose(DEMO.part, [ahead[0], ahead[1], ahead[2]]); sim.tick(DT); sim.tick(DT); expect(det.detected).toBe(true);
    w.setObjectPose(DEMO.part, [...DEMO.partInZone]); sim.tick(DT); sim.tick(DT); expect(det.detected).toBe(false);
  });

  it('a mounted object may touch the part it is bolted to, nothing else: a small box on the base frame is fine, a tall one reaching the upper links is reported', () => {
    const on = (id: string, size: Vec3, z: number) => box(id, id, [0, 0, 0], size, { attachment: { parentId: DEMO.cr, parentFrameId: 'base_mount', offset: { position: [0, 0, z], rotation: ID } } });
    const small = build(demo, [on('att_small', [40, 40, 20], 25)]); for (let i = 0; i < 8; i++) small.tick(DT);
    expect(small.collisionLog.filter((r) => JSON.stringify(r).includes('att_small'))).toHaveLength(0);
    const tall = build(demo, [on('att_tall', [60, 60, 600], 300)]); for (let i = 0; i < 8; i++) tall.tick(DT);
    expect(tall.collisionLog.filter((r) => JSON.stringify(r).includes('att_tall')).length).toBeGreaterThan(0);
  });
});

describe.skipIf(!have)('collision of attached devices with other objects while the parent moves', () => {
  let demo: DemoProject;
  beforeAll(async () => { await initRapier(); demo = buildDemo({ mg400: snap(FILES.mg400), cr3: snap(FILES.cr3), sensor: snap(FILES.sensor) }); });
  const hitsWith = (sim: Simulation, id: string) => sim.collisionLog.filter((r) => JSON.stringify(r).includes(id));
  const path1 = (sim: Simulation) => { const cr = sim.workcell.devices.get(DEMO.cr) as PackageRobotDevice; const r = sim.workcell.host.devices.startAction({ task: 'manual', device: DEMO.cr, action: 'moveJ', args: { target: { t: 'joint', v: demo.points.find((p) => p.id === 'cr_p1')!.joints } } as never }); expect(r.ok).toBe(true); let n = 0; while (cr.mc.busy && n++ < 40000) sim.tick(DT); };

  it('control: the same MoveJ without an obstacle gives no collision', () => {
    const sim = build(demo); path1(sim); expect(sim.collisionLog.map((r) => JSON.stringify(r).slice(0, 200))).toEqual([]);
  });

  it('an obstacle placed where the BRACKET ends up is hit; the old behaviour (collider left at the start pose) could not see it', () => {
    const probe = build(demo); path1(probe); const end = mat4.position(probe.workcell.worldMatrix(BRACKET));
    const sim = build(demo, [box(OBSTACLE, 'Obstacle', [end[0], end[1], end[2]], [60, 60, 60])]); path1(sim);
    const hits = hitsWith(sim, OBSTACLE); expect(hits.length).toBeGreaterThan(0); expect(hits.some((r) => JSON.stringify(r).includes(BRACKET))).toBe(true);
  });

  it('an obstacle placed where the SENSOR housing ends up is hit by the sensor (device collider of the mounted package)', () => {
    const probe = build(demo); path1(probe); const end = mat4.position(probe.workcell.worldMatrix(DEMO.sensor));
    const sim = build(demo, [box(OBSTACLE, 'Obstacle', [end[0], end[1], end[2]], [20, 20, 20])]); path1(sim);
    expect(hitsWith(sim, OBSTACLE).some((r) => JSON.stringify(r).includes(DEMO.sensor))).toBe(true);
  });

  it('an obstacle far from every path is never hit', () => {
    const sim = build(demo, [box(OBSTACLE, 'Far', [1500, 1500, 1500], [60, 60, 60])]); path1(sim); expect(hitsWith(sim, OBSTACLE)).toHaveLength(0);
  });
});

describe('attachment cycles are refused instead of hanging', () => {
  it('A attached to B and B attached to A: positions resolve without infinite recursion and an error is logged', () => {
    const logs: string[] = []; const sim = new Simulation((l, m) => { if (l === 'error') logs.push(m); });
    const a = box('a', 'A', [0, 0, 0], [10, 10, 10], { attachment: { parentId: 'b', offset: { position: [1, 0, 0], rotation: ID } } });
    const b = box('b', 'B', [0, 0, 0], [10, 10, 10], { attachment: { parentId: 'a', offset: { position: [1, 0, 0], rotation: ID } } });
    sim.build({ objects: [a, b], deviceDefs: [], points: [] });
    expect(() => sim.workcell.worldMatrix('a')).not.toThrow();
    expect(logs.length).toBeGreaterThan(0);
  });
});
