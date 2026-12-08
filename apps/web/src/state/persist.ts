import { get as idbGet, set as idbSet, del as idbDel } from 'idb-keyval';
import { logger } from '@iss/core';
import { loadProject, packProject, unpackProject, missingAssets, emptyProject, type Project } from '@iss/project-manager';
import { newId } from '@iss/core';
import { ALL_EXAMPLES } from '@iss/simulation-engine';
import { actions, snapshotProject, useStore } from './store';
import { flushSimToStore, syncSimWithScene } from './sim';
import { listAssetIds, loadAssetBytes, saveAssetBytes, invalidateTemplate, missing } from './assets';

export interface RecentEntry { id: string; name: string; updatedAt: string }
export const listRecent = async (): Promise<RecentEntry[]> => (await idbGet<RecentEntry[]>('recent')) ?? [];

export async function saveProject(): Promise<void> {
  flushSimToStore(); const p = snapshotProject();
  await idbSet(`proj:${p.meta.id}`, p); await idbSet('lastProject', p.meta.id);
  const rec = (await listRecent()).filter((r) => r.id !== p.meta.id);
  await idbSet('recent', [{ id: p.meta.id, name: p.meta.name, updatedAt: p.meta.updatedAt }, ...rec].slice(0, 20));
  useStore.setState({ dirty: false }); logger.info('project', `Đã lưu "${p.meta.name}"`);
}
export async function applyProject(p: Project): Promise<void> {
  actions.replaceAll(p); syncSimWithScene(true);
  const have = await listAssetIds(); p.assets.forEach((a) => invalidateTemplate(a.id));
  const miss = missingAssets(p, have);
  miss.forEach((m) => missing.add(m));
  if (miss.length) logger.warn('project', `Thiếu ${miss.length} asset: ${miss.join(', ')} — đối tượng sẽ hiển thị khung thay thế`);
}
export async function openProject(id: string): Promise<boolean> {
  const raw = await idbGet(`proj:${id}`); const r = loadProject(raw);
  if (!r.ok) { logger.error('project', `${r.error}${r.issues ? ': ' + r.issues.join('; ') : ''}`); return false; }
  await applyProject(r.project); await idbSet('lastProject', id); logger.info('project', `Đã mở "${r.project.meta.name}"`); return true;
}
export async function deleteProject(id: string): Promise<void> { await idbDel(`proj:${id}`); await idbSet('recent', (await listRecent()).filter((r) => r.id !== id)); }
export async function restoreLast(): Promise<void> { const id = await idbGet<string>('lastProject'); if (id) await openProject(id); }
export async function saveAs(name: string): Promise<void> {
  const { newId } = await import('@iss/core');
  useStore.setState((s) => ({ meta: { ...s.meta, id: newId('proj'), name } })); await saveProject();
}
export async function exportPackage(): Promise<Blob> {
  flushSimToStore(); const p = snapshotProject(); const assets = new Map<string, Uint8Array>();
  for (const a of p.assets) { const b = await loadAssetBytes(a.id); if (b) assets.set(a.id, b); else logger.warn('project', `Export: thiếu asset ${a.name}`); }
  return new Blob([packProject(p, assets) as BlobPart], { type: 'application/zip' });
}
export async function importPackage(file: File): Promise<boolean> {
  const { result, assets } = unpackProject(new Uint8Array(await file.arrayBuffer()));
  if (!result.ok) { logger.error('project', `${result.error}${result.issues ? ': ' + result.issues.join('; ') : ''}`); return false; }
  for (const [id, b] of assets) await saveAssetBytes(id, b);
  await applyProject(result.project); logger.info('project', `Đã nhập gói "${result.project.meta.name}" (${assets.size} asset)`); return true;
}
let timer: number | undefined;
export function startAutosave(): void {
  if (timer) return;
  timer = window.setInterval(() => { if (useStore.getState().dirty) saveProject().catch((e) => logger.error('project', 'Autosave lỗi: ' + e)); }, 3000);
}

/** Open one of the built-in example projects (real scene + editable Blockly program). */
export async function openExample(id: string): Promise<boolean> {
  const ex = ALL_EXAMPLES().find((e) => e.id === id); if (!ex) return false;
  const p = emptyProject(newId('proj'), ex.title);
  p.objects = ex.objects; p.deviceDefinitions = ex.deviceDefs; p.teachingPoints = ex.points;
  p.programs = [{ id: 'prog_main', name: 'Main', main: true, workspace: ex.workspace, breakpoints: [] }]; p.ioConfig = { connections: ex.connections, signalNames: {} }; if (ex.settings) p.settings = { ...p.settings, simMode: ex.settings.simMode, collisionMode: ex.settings.collisionMode };
  await applyProject(p); logger.info('project', `Đã mở ví dụ "${ex.title}"`); return true;
}
