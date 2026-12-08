import { describe, it, expect } from 'vitest';
import { emptyProject, loadProject, packProject, unpackProject, missingAssets, type Project } from './index';

const mk = (): Project => {
  const p = emptyProject('proj_1', 'Test');
  p.assets.push({ id: 'asset_1', name: 'm', format: 'stl', version: 1, category: 'x', sourceUnit: 'mm', upAxis: 'Z', sizeBytes: 4, fileName: 'm.stl' });
  p.objects.push({ id: 'obj_1', name: 'A', parentId: null, kind: 'asset', position: [1, 2, 3], rotation: [0, 0, 0, 1], scale: [1, 1, 1], visible: true, locked: false, assetId: 'asset_1' });
  p.objects.push({ id: 'obj_2', name: 'B', parentId: 'obj_1', kind: 'asset', position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], visible: true, locked: false, assetId: 'asset_1' });
  return p;
};
describe('project io', () => {
  it('migrates a Phase 1 (schema 1) project: old program becomes the Main program, nothing else lost', () => {
    const v1 = { ...JSON.parse(JSON.stringify(mk())), schemaVersion: 1, program: { blocks: { blocks: [{ type: 'iss_start', id: 'b0' }] } } }; delete v1.programs; delete v1.ioConfig;
    const r = loadProject(v1); expect(r.ok).toBe(true); if (!r.ok) return;
    expect(r.migratedFrom).toBe(1); expect(r.project.schemaVersion).toBe(2); expect(r.project.programs).toHaveLength(1); expect(r.project.programs[0]).toMatchObject({ id: 'prog_main', main: true });
    expect(r.project.objects).toHaveLength(2); expect(r.project.ioConfig.connections).toEqual([]);
  });
  it('JSON round trip is lossless', () => { const p = mk(); const r = loadProject(JSON.parse(JSON.stringify(p))); expect(r.ok && r.project).toEqual(p); });
  it('package round trip keeps asset bytes and multiple instances of one asset', () => {
    const p = mk(); const bytes = new Uint8Array([1, 2, 3, 4]);
    const u = unpackProject(packProject(p, new Map([['asset_1', bytes]])));
    expect(u.result.ok).toBe(true); expect([...u.assets.get('asset_1')!]).toEqual([1, 2, 3, 4]);
    expect(u.result.ok && u.result.project.objects.filter((o) => o.assetId === 'asset_1')).toHaveLength(2);
  });
  it('rejects garbage, newer schema, broken refs; reports missing assets without failing', () => {
    expect(loadProject('x').ok).toBe(false);
    expect(loadProject({ ...mk(), schemaVersion: 99 }).ok).toBe(false);
    const bad = mk(); bad.objects[1]!.parentId = 'nope'; expect(loadProject(bad).ok).toBe(false);
    expect(loadProject({ schemaVersion: 1, meta: {} }).ok).toBe(false);
    expect(missingAssets(mk(), [])).toEqual(['asset_1']);
    expect(unpackProject(new Uint8Array([1, 2, 3])).result.ok).toBe(false);
  });
});
