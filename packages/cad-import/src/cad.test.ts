import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { DOMParser } from '@xmldom/xmldom';
import { dataDrivenBehavior } from '@iss/device-engine';
import { CadImportError, findNode, importStep, looksLikeStep, meshesUnder } from './step';
import { parseUrdf } from './urdf';
const require = createRequire(import.meta.url); const occt = require('occt-import-js');
const step = (f: string) => new Uint8Array(readFileSync(`tests/data/step/${f}`));
const size = (m: Awaited<ReturnType<typeof importStep>>) => m.bbox.max.map((v, i) => v - m.bbox.min[i]!);

describe('STEP import (occt-import-js)', () => {
  it('reads a cube: exact size in mm, one component with a name and a colour', async () => {
    const m = await importStep(step('cube.step'), occt); expect(size(m).map((v) => Math.round(v * 100) / 100)).toEqual([10, 10, 10]); expect(m.unit).toBe('mm'); expect(m.stats).toMatchObject({ meshes: 1, triangles: 12, withColor: 1 }); expect(findNode(m.root, [0])!.name).toBe('Cube');
  });
  it('unit conversion: the same 1 m cube authored in mm, m and inch is 1000 mm in all three', async () => {
    for (const f of ['cube-mm.step', 'cube-m.step', 'cube-in.step']) expect(size(await importStep(step(f), occt)).every((v) => Math.abs(v - 1000) < 0.5), f).toBe(true);
  });
  it('keeps the assembly structure, component names and colours; components can be selected', async () => {
    const m = await importStep(step('assembly-as1.stp'), occt); expect(m.stats.meshes).toBe(18); expect(m.stats.withColor).toBe(18);
    const asm = m.root.children[0]!; expect(asm.name).toBe('AS1_PE_ASM'); const names = asm.children.map((c) => c.name); expect(names).toContain('PLATE'); expect(names).toContain('ROD_ASM'); expect(names.filter((n) => n === 'L_BRACKET_ASSEMBLY_ASM')).toHaveLength(2);
    expect(meshesUnder(asm.children[names.indexOf('ROD_ASM')]!).length).toBe(3); expect(new Set(meshesUnder(m.root)).size).toBe(18);
    expect(Math.round(size(m)[0]!)).toBe(5080); // 200 in → mm
  });
  it('mesh quality changes triangle count (low < high)', async () => { const lo = await importStep(step('assembly-as1.stp'), occt, { quality: 'low' }), hi = await importStep(step('assembly-as1.stp'), occt, { quality: 'high' }); expect(lo.stats.triangles).toBeLessThan(hi.stats.triangles); });
  it('reports phases in order and refuses bad input without throwing raw errors', async () => {
    const ph: string[] = []; await importStep(step('cube.step'), occt, { onPhase: (p) => ph.push(p) }); expect(ph).toEqual(['checking', 'loading-kernel', 'tessellating', 'building']);
    await expect(importStep(new TextEncoder().encode('hello'), occt)).rejects.toMatchObject({ code: 'not-step' });
    await expect(importStep(step('cube.step').subarray(0, 2000), occt)).rejects.toBeInstanceOf(CadImportError); // truncated file
    await expect(importStep(new TextEncoder().encode('ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;'), occt)).rejects.toMatchObject({ code: expect.stringMatching(/empty|parse-failed/) });
    expect(looksLikeStep(step('cube.step'))).toBe(true); expect(looksLikeStep(new Uint8Array([1, 2, 3]))).toBe(false);
  });
});

describe('URDF import', () => {
  const xml = readFileSync('assets/robots/mg400/mg400_description.urdf', 'utf8'); const parse = (s: string) => new DOMParser().parseFromString(s, 'text/xml') as unknown as Document;
  const r = parseUrdf(xml, { parse });
  it('imports the official MG400 URDF: links, joints, limits (rad→deg, m→mm), mimic, mesh dependencies', () => {
    expect(r.ok, JSON.stringify(r.issues)).toBe(true); expect(r.stats).toMatchObject({ links: 10, joints: 9, mimic: 5, movable: 4 }) // 9 meshed links + the massless fake_link of the parallelogram;
    const j2 = r.definition!.joints.find((j) => j.id === 'j2')!; expect(j2.limits!.min).toBeCloseTo(-8.02, 1); expect(j2.limits!.max).toBeCloseTo(79.64, 1); expect(j2.origin.position[0]).toBeCloseTo(43.5, 1); // metres → mm
    const j3_1 = r.definition!.joints.find((j) => j.id === 'j3_1')!; expect(j3_1.type).toBe('mimic'); expect(j3_1.mimic).toMatchObject({ jointId: 'j3_2', multiplier: 1 }); expect(r.definition!.joints.find((j) => j.id === 'j4_1')!.mimic!.multiplier).toBe(-1);
    expect(r.meshes.filter((m) => m.kind === 'visual').map((m) => m.file)).toContain('package://mg400_description/meshes/link1.STL'); expect(r.meshes.filter((m) => m.kind === 'visual')).toHaveLength(9);
  });
  it('states honestly what the imported robot can and cannot do', () => { expect(r.capabilities).toMatchObject({ display: true, jointJog: true, inverseKinematics: false, moveL: false, closedLoops: false, mimicJoints: 5 }); expect(r.capabilities.note).toMatch(/KHÔNG có IK/); });
  it('the imported definition really moves: jog a driving joint and the mimic joints follow (data-driven behaviour)', () => {
    const b = dataDrivenBehavior(r.definition!, 'u1'); const h = b.start('jog_j2', { value: 40, speed: 60 }); expect(h.status).toBe('running'); for (let i = 0; i < 2000 && b.busy(); i++) b.step(0.004);
    const v = b.resolvedJoints(); expect(v.j2).toBe(40); expect(v.j2_2).toBe(40); expect(v.j3_2).toBe(-40); // mimic multipliers applied
    expect(b.start('jog_j2', { value: 120 }).status).toBe('error'); // beyond the imported limit: rejected, not clamped
  });
  it('rejects / warns on broken input with specific messages', () => {
    expect(parseUrdf('<not-xml', { parse }).ok).toBe(false); expect(parseUrdf('<foo/>', { parse }).issues[0]!.message).toMatch(/robot/);
    const loop = '<robot name="x"><link name="a"/><link name="b"/><link name="c"/><joint name="j1" type="fixed"><parent link="a"/><child link="c"/></joint><joint name="j2" type="fixed"><parent link="b"/><child link="c"/></joint></robot>';
    expect(parseUrdf(loop, { parse }).issues.some((i) => /khép kín/.test(i.message))).toBe(true);
    const missing = '<robot name="x"><link name="a"/><joint name="j" type="revolute"><parent link="a"/><child link="ghost"/><limit lower="0" upper="1"/></joint></robot>'; expect(parseUrdf(missing, { parse }).issues.some((i) => /không tồn tại/.test(i.message))).toBe(true);
    const nolimit = '<robot name="x"><link name="a"/><link name="b"/><joint name="j" type="revolute"><parent link="a"/><child link="b"/></joint></robot>'; const n = parseUrdf(nolimit, { parse }); expect(n.ok).toBe(true); expect(n.issues.some((i) => /thiếu <limit>/.test(i.message))).toBe(true);
  });
});
