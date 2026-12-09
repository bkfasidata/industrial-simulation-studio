import { create } from 'zustand';
import { get as idbGet, set as idbSet, del as idbDel } from 'idb-keyval';
import { logger, newId, quat } from '@iss/core';
import { importPackage, type PackageIssue, type PackageSnapshot } from '@iss/device-package';
import { packageDefinition } from '@iss/simulation-engine';
import type { PackageRecord, SceneObjectData } from '@iss/project-manager';
import { actions, useStore } from './store';

/**
 * Device package library. A package is data (manifest/device/validation/sources) plus its model files. Both are copied into the browser's
 * own storage at import time, so a project keeps working when the original file (e.g. in Downloads) is gone.
 */
interface Stored { snapshot: PackageSnapshot; files: Record<string, Uint8Array> }
export interface ImportReport { fileName: string; ok: boolean; key?: string; errors: PackageIssue[]; warnings: PackageIssue[]; summary?: string[] }
export const usePackageLib = create<{ items: PackageSnapshot[]; reports: ImportReport[] }>(() => ({ items: [], reports: [] }));
const LIST = 'pkglib:list'; const fileKey = (key: string) => `pkg:${key}`;
const cache = new Map<string, Stored>();

export const toSnapshot = (r: PackageRecord): PackageSnapshot => r as unknown as PackageSnapshot;
export const toRecord = (s: PackageSnapshot): PackageRecord => ({ key: s.key, fileName: s.fileName, manifest: s.manifest as never, device: s.device as never, validation: s.validation as never, sources: s.sources as never, bounds: s.bounds, filePaths: s.filePaths });

export async function loadLibrary(): Promise<void> {
  const keys = (await idbGet<string[]>(LIST)) ?? []; const items: PackageSnapshot[] = [];
  for (const k of keys) { const st = await idbGet<Stored>(fileKey(k)); if (st) { cache.set(k, st); items.push(st.snapshot); } }
  usePackageLib.setState({ items });
}
export async function packageFile(key: string, path: string): Promise<Uint8Array | undefined> {
  let st = cache.get(key); if (!st) { st = await idbGet<Stored>(fileKey(key)); if (st) cache.set(key, st); }
  return st?.files[path];
}
export const libraryHas = (key: string): boolean => cache.has(key);

function describe(s: PackageSnapshot): string[] {
  const m = s.manifest, d = s.device; const out = [`${m.manufacturer ?? ''} ${m.model ?? m.packageId} — ${m.kind}, hợp đồng ${m.schemaVersion}`, `${d.parts.length} part, ${d.joints.length} khớp, ${d.frames.length} frame`];
  if (d.kinematics) out.push(`solver ${d.kinematics.solverId}, không gian tác vụ ${d.kinematics.taskSpace}, ${d.kinematics.jointOrder.length} khớp chủ động`);
  if (d.controller) out.push(`controller: ${d.controller.placement}, ${d.controller.ports.length} cổng I/O`);
  if (d.behavior) out.push(`hành vi: ${d.behavior.id ?? JSON.stringify(d.behavior).slice(0, 60)}`);
  out.push(`yêu cầu: ${m.requiredCapabilities.join(', ')}`, `giấy phép: ${(s.sources as { license?: string }).license ?? 'xem sources.json'}`);
  return out;
}
/** Validate (schema, versions, SHA-256, file references, capabilities, safe paths) and only then store. Nothing is stored on any failure. */
export async function importPackageFile(file: File): Promise<ImportReport> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let rep: ImportReport;
  try {
    const r = importPackage(bytes, file.name);
    if (!r.ok) rep = { fileName: file.name, ok: false, errors: r.errors, warnings: [] };
    else {
      const { files, ...snap } = r.pkg; const snapshot: PackageSnapshot = { ...snap, filePaths: [...files.keys()] };
      const stored: Stored = { snapshot, files: Object.fromEntries(files) };
      await idbSet(fileKey(snapshot.key), stored);
      const keys = new Set((await idbGet<string[]>(LIST)) ?? []); keys.add(snapshot.key); await idbSet(LIST, [...keys]);
      cache.set(snapshot.key, stored); usePackageLib.setState((s) => ({ items: [...s.items.filter((x) => x.key !== snapshot.key), snapshot] }));
      rep = { fileName: file.name, ok: true, key: snapshot.key, errors: [], warnings: r.warnings, summary: describe(snapshot) };
    }
  } catch (e) { rep = { fileName: file.name, ok: false, errors: [{ code: 'IMPORT_FAILED', message: String((e as Error).message ?? e) } as PackageIssue], warnings: [] }; }
  usePackageLib.setState((s) => ({ reports: [rep, ...s.reports].slice(0, 12) }));
  if (rep.ok) logger.info('package', `Đã nhập ${rep.key}`); else logger.error('package', `Từ chối ${file.name}: ${rep.errors.map((e) => `${e.code}: ${e.message}`).join('; ')}`);
  return rep;
}
export async function removeFromLibrary(key: string): Promise<void> {
  if (useStore.getState().packages.some((p) => p.key === key)) { logger.warn('package', `Gói ${key} đang được dự án sử dụng`); return; }
  await idbDel(fileKey(key)); cache.delete(key); const keys = ((await idbGet<string[]>(LIST)) ?? []).filter((k) => k !== key); await idbSet(LIST, keys);
  usePackageLib.setState((s) => ({ items: s.items.filter((x) => x.key !== key) }));
}

const nextName = (base: string) => { const n = Object.values(useStore.getState().objects).filter((o) => o.name === base || o.name.startsWith(base + ' ')).length; return n ? `${base} ${n + 1}` : base; };
/** Add one instance of a package to the Space. A robot also gets its virtual controller (and a controller object when the package asks for an external one). */
export function addPackageInstance(key: string, at: [number, number, number] = [0, 0, 0]): string | null {
  const snap = usePackageLib.getState().items.find((i) => i.key === key) ?? useStore.getState().packages.map(toSnapshot).find((p) => p.key === key); if (!snap) return null;
  actions.addPackageRecord(toRecord(snap)); actions.addDeviceDef(packageDefinition(snap));
  const m = snap.manifest; const label = [m.manufacturer, m.model].filter(Boolean).join(' ') || m.packageId; const name = nextName(String(label));
  if (m.kind === 'robot') {
    const k = snap.device.kinematics!; const home = k.jointOrder.map((j) => snap.device.joints.find((x) => x.id === j)!.home);
    const id = actions.addObject({ name, kind: 'device', position: at, rotation: quat.identity(), device: { definitionId: key, jointValues: {}, robotJoints: home } });
    const c = snap.device.controller!; const cid = newId('obj').replace('obj', 'ctl'); let objectId: string | undefined;
    if (c.placement === 'external') {
      const o = c.spawnOffsetMm ?? [0, 0, 0]; objectId = actions.addObject({ name: `Controller ${name}`, kind: 'controller', controllerId: cid, position: [at[0] + o[0], at[1] + o[1], 0], rotation: quat.identity() } as Partial<SceneObjectData> & { name: string; kind: SceneObjectData['kind'] });
    }
    const prog = { id: newId('prog'), name: `${name} — Main`, main: true, breakpoints: [], controllerId: cid, workspace: undefined };
    actions.addController({ id: cid, name: `Controller ${name}`, robotId: id, placement: c.placement, ...(objectId ? { objectId } : {}) }, prog);
    actions.select([id]); return id;
  }
  const params: Record<string, number | boolean> = m.kind === 'sensor' ? { rangeMm: 200, activeOn: true, showZone: true } : {};
  const id = actions.addObject({ name, kind: 'device', position: at, rotation: quat.identity(), device: { definitionId: key, jointValues: {}, params } });
  actions.select([id]); return id;
}
