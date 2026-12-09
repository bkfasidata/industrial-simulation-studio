import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { importPackage, parseStrictJson, readPackageZip, sha256Hex, validatePackage, type ImportResult } from './index';

const ROOT = path.resolve(__dirname, '../../../contracts');
const FIXTURES = path.join(ROOT, 'ISS_Contract_v1/ISS_Contract_v1/packages');
const KIT = path.join(ROOT, 'DOBOT_Robot_Kit/DOBOT_Robot_Kit');
const DOBOT = [path.join(KIT, 'DOBOT_MG400.issrobot'), path.join(KIT, 'DOBOT_CR3.issrobot'), path.join(ROOT, 'OMRON_E3Z_LS61_2M.isssensor')];
const read = (p: string) => new Uint8Array(readFileSync(p));
const reasons = (r: ImportResult) => (r.ok ? [] : r.errors.map((e) => `${e.code}: ${e.message}`));

// ---- a tiny ZIP writer so that malformed archives can be produced on purpose ----
interface Entry { name: string; data: Uint8Array; flags?: number; madeBy?: number; extAttr?: number; lieSize?: number; store?: boolean }
function zip(entries: Entry[]): Uint8Array {
  const chunks: Uint8Array[] = []; const central: Uint8Array[] = []; let off = 0;
  const u16 = (n: number) => [n & 255, (n >> 8) & 255], u32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
  for (const e of entries) {
    const name = new TextEncoder().encode(e.name); const body = e.store ? e.data : new Uint8Array(deflateRawSync(e.data)); const method = e.store ? 0 : 8; const size = e.lieSize ?? e.data.length;
    const local = Uint8Array.from([0x50, 0x4b, 3, 4, ...u16(20), ...u16(e.flags ?? 0), ...u16(method), ...u16(0), ...u16(0), ...u32(0), ...u32(body.length), ...u32(size), ...u16(name.length), ...u16(0), ...name]);
    central.push(Uint8Array.from([0x50, 0x4b, 1, 2, ...u16(((e.madeBy ?? 0) << 8) | 20), ...u16(20), ...u16(e.flags ?? 0), ...u16(method), ...u16(0), ...u16(0), ...u32(0), ...u32(body.length), ...u32(size), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(e.extAttr ?? 0), ...u32(off), ...name]));
    chunks.push(local, body); off += local.length + body.length;
  }
  const cd = central.reduce((a, c) => a + c.length, 0);
  const end = Uint8Array.from([0x50, 0x4b, 5, 6, 0, 0, 0, 0, ...u16(entries.length), ...u16(entries.length), ...u32(cd), ...u32(off), 0, 0]);
  const all = [...chunks, ...central, end]; const out = new Uint8Array(all.reduce((a, c) => a + c.length, 0)); let p = 0; for (const c of all) { out.set(c, p); p += c.length; } return out;
}
const unzipToEntries = (bytes: Uint8Array): Entry[] => [...readPackageZip(bytes)].map(([name, data]) => ({ name, data }));
/** rewrite one JSON file of a package and keep the manifest hashes consistent, so that only the intended defect remains */
function mutate(bytes: Uint8Array, file: string, change: (o: any) => void, rehash = true): Uint8Array {
  const e = unzipToEntries(bytes); const get = (n: string) => e.find((x) => x.name === n)!;
  const o = JSON.parse(new TextDecoder().decode(get(file).data)); change(o); get(file).data = new TextEncoder().encode(JSON.stringify(o));
  if (file !== 'manifest.json' && rehash) { const m = JSON.parse(new TextDecoder().decode(get('manifest.json').data)); m.files[file] = sha256Hex(get(file).data); get('manifest.json').data = new TextEncoder().encode(JSON.stringify(m)); }
  return zip(e);
}

describe('building blocks', () => {
  it('SHA-256 matches the known vectors', () => {
    expect(sha256Hex(new Uint8Array())).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex(new Uint8Array(1_000_000).fill(97))).toBe('cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
  });
  it('strict JSON rejects duplicate keys, NaN and Infinity', () => {
    expect(parseStrictJson('{"a":[1,2,{"b":null}]}')).toEqual({ a: [1, 2, { b: null }] });
    for (const bad of ['{"a":1,"a":2}', '{"a":NaN}', '{"a":Infinity}', '{"a":1e999}', '{"a":1,}', '{"a":1} x']) expect(() => parseStrictJson(bad), bad).toThrow();
  });
});

describe('ZIP safety', () => {
  const ok = { name: 'manifest.json', data: new TextEncoder().encode('{}') };
  it('reads a plain archive', () => { expect([...readPackageZip(zip([ok]))]).toHaveLength(1); });
  it.each([
    ['path traversal', { ...ok, name: '../bad.txt' }, /không an toàn/],
    ['absolute path', { ...ok, name: '/etc/passwd' }, /không an toàn/],
    ['backslash', { ...ok, name: 'models\\a.glb' }, /không an toàn/],
    ['drive letter', { ...ok, name: 'C:evil.json' }, /không an toàn/],
    ['directory entry', { ...ok, name: 'models/' }, /không an toàn/],
    ['unlisted file', { ...ok, name: 'run.exe' }, /không được hỗ trợ/],
    ['script inside models', { ...ok, name: 'models/x.js' }, /không được hỗ trợ/],
    ['encrypted entry', { ...ok, flags: 1 }, /mã hoá/],
    ['symlink', { ...ok, madeBy: 3, extAttr: 0o120777 * 65536 }, /symlink/],
  ])('rejects %s', (_n, e, re) => { expect(() => readPackageZip(zip([e as Entry]))).toThrow(re); });
  it('rejects duplicate entry names', () => { expect(() => readPackageZip(zip([ok, ok]))).toThrow(/trùng tên/); });
  it('rejects an entry that lies about its size (zip bomb)', () => {
    expect(() => readPackageZip(zip([{ name: 'manifest.json', data: new Uint8Array(5_000_000), lieSize: 100 }]))).toThrow(/vượt khai báo|không khớp/);
    expect(() => readPackageZip(zip([{ name: 'manifest.json', data: new Uint8Array(100), lieSize: 5000 }]))).toThrow(/không khớp/);
  });
  it('rejects declared sizes beyond the limits', () => {
    expect(() => readPackageZip(zip([{ name: 'models/a.glb', data: new Uint8Array(10), lieSize: 129 * 1024 ** 2 }]))).toThrow(/quá lớn/);
    expect(() => readPackageZip(new Uint8Array(100))).toThrow(/ZIP/);
  });
});

const fixtureFiles = existsSync(FIXTURES) ? readdirSync(FIXTURES).filter((f) => f.startsWith('Fixture_')) : [];
describe.skipIf(!fixtureFiles.length)('the 8 contract fixtures (regression of contract 1.0.0)', () => {
  it('all 8 are structurally valid', () => {
    expect(fixtureFiles).toHaveLength(8);
    for (const f of fixtureFiles) { const r = validatePackage(read(path.join(FIXTURES, f)), f); expect(r.ok, `${f}: ${reasons(r).join('; ')}`).toBe(true); }
  });
  it('importer accepts what this build can run and says why it refuses the rest', () => {
    const run = (f: string) => importPackage(read(path.join(FIXTURES, f)), f);
    expect(run('Fixture_6R_External.issrobot').ok).toBe(true);
    expect(run('Fixture_Object_Sensor.isssensor').ok).toBe(true);
    for (const [f, re] of [['Fixture_SCARA_Integrated.issrobot', /scara-v1|robot\.scara/], ['Fixture_Cylinder_80mm.issactuator', /actuator/], ['Fixture_Gripper_1DO.isstool', /tool|Loại thiết bị/], ['Fixture_Vacuum_1DO.isstool', /tool|Loại thiết bị/], ['Fixture_Conveyor_600mm.isstransport', /transport|Loại thiết bị/], ['Fixture_Rotary_90deg.issactuator', /actuator/]] as const) {
      const r = run(f); expect(r.ok, f).toBe(false); expect(reasons(r).join(' '), f).toMatch(re);
    }
  });
  it('extension must match the kind', () => {
    const r = validatePackage(read(path.join(FIXTURES, 'Fixture_6R_External.issrobot')), 'Fixture_6R_External.isstool'); expect(reasons(r)[0]).toMatch(/KIND_EXTENSION/);
  });
});

describe.skipIf(!fixtureFiles.length)('negative packages (same cases as the reference test_negative.py, plus more)', () => {
  const base = () => read(path.join(FIXTURES, 'Fixture_6R_External.issrobot'));
  const bad = (bytes: Uint8Array, name = 'x.issrobot') => validatePackage(bytes, name);
  const expectReject = (r: ImportResult, code: string) => { expect(r.ok).toBe(false); expect(r.ok ? '' : r.errors[0]!.code).toBe(code); };
  it('missing mesh', () => { const e = unzipToEntries(base()).filter((x) => x.name !== 'models/j1.glb'); expectReject(bad(mutate(zip(e), 'manifest.json', (m) => delete m.files['models/j1.glb'])), 'MISSING_MESH'); });
  it('wrong hash', () => { const e = unzipToEntries(base()); const g = e.find((x) => x.name === 'models/j1.glb')!; g.data = new Uint8Array([...g.data, 120]); expectReject(bad(zip(e)), 'SHA256'); });
  it('zip traversal', () => { expectReject(bad(zip([...unzipToEntries(base()), { name: '../bad.txt', data: new Uint8Array([120]) }])), 'ZIP_UNSAFE_PATH'); });
  it('unknown schema version', () => { expectReject(bad(mutate(base(), 'manifest.json', (m) => { m.schemaVersion = '99.0.0'; })), 'SCHEMA'); });
  it('joint cycle', () => { expectReject(bad(mutate(base(), 'device.json', (d) => { d.joints[0].parent = 'j2'; })), 'PART_GRAPH'); });
  it('unknown solver', () => { expectReject(bad(mutate(base(), 'device.json', (d) => { d.kinematics.solverId = 'unknown-solver'; })), 'SCHEMA'); });
  it('duplicate port id', () => { expectReject(bad(mutate(base(), 'device.json', (d) => { d.controller.ports.push({ ...d.controller.ports[0] }); })), 'DUPLICATE_ID'); });
  it('frame referencing a missing part', () => { expectReject(bad(mutate(base(), 'device.json', (d) => { d.frames[0].partId = 'nope'; })), 'FRAME_PART'); });
  it('kind / extension mismatch', () => { expectReject(bad(base(), 'x.isssensor'), 'KIND_EXTENSION'); });
  it('capability declared but not supported is refused by the importer, not accepted silently', () => {
    const r = importPackage(mutate(base(), 'manifest.json', (m) => { m.requiredCapabilities.push('robot.warp-drive-v1'); }, false), 'x.issrobot'); expect(r.ok).toBe(false);
  });
  it('unit quaternion is enforced', () => { expectReject(bad(mutate(base(), 'device.json', (d) => { d.joints[0].origin.rotationXYZW = [0, 0, 0, 2]; })), 'QUATERNION'); });
  it('mimic cycle', () => { const r = bad(mutate(base(), 'device.json', (d) => { d.joints[0].mimic = { jointId: 'j2', multiplier: 1, offset: 0 }; d.joints[1].mimic = { jointId: 'j1', multiplier: 1, offset: 0 }; })); expect(r.ok).toBe(false); });
  it('a hand-edited file whose hash was not refreshed', () => { expectReject(bad(mutate(base(), 'device.json', (d) => { d.joints[0].home = 0; }, false)), 'SHA256'); });
  it('nothing leaks out of a rejected import (atomic): the result carries no package', () => { const r = bad(new Uint8Array([1, 2, 3])); expect(r.ok).toBe(false); expect(r).not.toHaveProperty('pkg'); });
});

describe.skipIf(!DOBOT.every(existsSync))('DOBOT MG400, DOBOT CR3 and OMRON E3Z-LS61 (private evaluation packages)', () => {
  it.each(DOBOT.map((p) => [path.basename(p), p]))('%s imports', (name, p) => {
    const r = importPackage(read(p as string), name as string); expect(r.ok, reasons(r).join('; ')).toBe(true);
    if (r.ok) { expect(r.pkg.manifest.fixture).toBe(false); expect(r.warnings.some((w) => w.code === 'PROVENANCE')).toBe(true); }
  });
  it('MG400 is contract 1.1.0 with a mesh-less link; CR3 is 1.0.0; the controllers differ in placement', () => {
    const mg = importPackage(read(DOBOT[0]!), 'DOBOT_MG400.issrobot'), cr = importPackage(read(DOBOT[1]!), 'DOBOT_CR3.issrobot');
    if (!mg.ok || !cr.ok) throw new Error('import failed');
    expect(mg.pkg.manifest.schemaVersion).toBe('1.1.0'); expect(mg.pkg.device.parts.some((p) => !p.mesh)).toBe(true); expect(mg.pkg.device.controller!.placement).toBe('integrated');
    expect(cr.pkg.manifest.schemaVersion).toBe('1.0.0'); expect(cr.pkg.device.controller!.placement).toBe('external'); expect(cr.pkg.files.has('models/controller.glb')).toBe(true);
    expect(mg.pkg.device.controller!.ports).toHaveLength(36); // 16 DI + 16 DO + 2 DI + 2 DO, read from the package
  });
  it('a 1.1.0 package whose manifest is downgraded to 1.0.0 is refused (mesh-less part / capability need 1.1)', () => {
    const r = validatePackage(mutate(read(DOBOT[0]!), 'manifest.json', (m) => { m.schemaVersion = '1.0.0'; }, false), 'DOBOT_MG400.issrobot'); expect(r.ok).toBe(false);
  });
});

describe.skipIf(!DOBOT.every(existsSync))('geometry bounds read from the GLB accessors', () => {
  it('CR3 and MG400 parts have plausible bounds in mm (Z-up)', () => {
    const cr = importPackage(read(DOBOT[1]!), 'DOBOT_CR3.issrobot'), mg = importPackage(read(DOBOT[0]!), 'DOBOT_MG400.issrobot'), e3z = importPackage(read(DOBOT[2]!), 'OMRON_E3Z_LS61_2M.isssensor');
    if (!cr.ok || !mg.ok || !e3z.ok) throw new Error('import');
    const size = (b: { min: number[]; max: number[] }) => b.max.map((v, i) => v - b.min[i]!);
    const ctl = cr.pkg.bounds['models/controller.glb']!; const [sx, sy, sz] = size(ctl).map(Math.round).sort((a, b) => a - b); expect(sx).toBe(220); expect(sy).toBeGreaterThanOrEqual(440); expect(sz).toBeGreaterThanOrEqual(440); expect(sz).toBeLessThan(480); // README: body 220 x 440 x 440 mm, feet and panel extra
    expect(Object.keys(mg.pkg.bounds)).toHaveLength(10); expect(mg.pkg.bounds['models/base_link.glb']!.max[2]).toBeGreaterThan(50);
    const body = size(e3z.pkg.bounds['models/body.glb']!); expect(Math.max(...body)).toBeLessThan(120); expect(Math.max(...body)).toBeGreaterThan(5);
  });
});
