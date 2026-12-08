import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { CURRENT_SCHEMA_VERSION, ProjectSchema, type Project } from './schema';

/** schema N -> N+1 migrations. Add entries when CURRENT_SCHEMA_VERSION increases. */
export const MIGRATIONS: Record<number, (raw: Record<string, unknown>) => Record<string, unknown>> = {
  /** v1 (Phase 1) -> v2 (Phase 2): single `program` workspace becomes programs[0] (Main); I/O config added. */
  1: (raw) => {
    const { program, ...rest } = raw;
    const programs = program ? [{ id: 'prog_main', name: 'Main', main: true, workspace: program, breakpoints: [] }] : [];
    return { ...rest, programs, ioConfig: { connections: [], signalNames: {} } };
  },
};

export type LoadResult =
  | { ok: true; project: Project; migratedFrom?: number }
  | { ok: false; error: string; issues?: string[] };

export function loadProject(raw: unknown): LoadResult {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'File dự án không phải đối tượng JSON' };
  let data = raw as Record<string, unknown>;
  const v = data.schemaVersion;
  if (typeof v !== 'number') return { ok: false, error: 'Thiếu schemaVersion' };
  if (v > CURRENT_SCHEMA_VERSION) return { ok: false, error: `Dự án được tạo bởi phiên bản mới hơn (schema ${v} > ${CURRENT_SCHEMA_VERSION})` };
  let cur = v;
  while (cur < CURRENT_SCHEMA_VERSION) {
    const m = MIGRATIONS[cur]; if (!m) return { ok: false, error: `Không có bộ chuyển đổi schema ${cur} -> ${cur + 1}` };
    data = { ...m(data), schemaVersion: ++cur };
  }
  const r = ProjectSchema.safeParse(data);
  if (!r.success) return { ok: false, error: 'File dự án không hợp lệ', issues: r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
  const issues = integrityIssues(r.data);
  if (issues.fatal.length) return { ok: false, error: 'Dự án lỗi tham chiếu', issues: issues.fatal };
  return { ok: true, project: r.data, migratedFrom: v < CURRENT_SCHEMA_VERSION ? v : undefined };
}

/** Structural integrity (fatal) — missing assets are NOT fatal; see missingAssets(). */
export function integrityIssues(p: Project): { fatal: string[] } {
  const fatal: string[] = []; const ids = new Set<string>();
  for (const o of p.objects) { if (ids.has(o.id)) fatal.push(`ID đối tượng trùng: ${o.id}`); ids.add(o.id); }
  for (const o of p.objects) if (o.parentId && !ids.has(o.parentId)) fatal.push(`Đối tượng ${o.id} có cha không tồn tại`);
  const defs = new Set(p.deviceDefinitions.map((d) => d.id));
  for (const o of p.objects) if (o.device && !defs.has(o.device.definitionId) && !o.device.definitionId.startsWith('builtin:')) fatal.push(`Thiết bị ${o.id} thiếu định nghĩa ${o.device.definitionId}`);
  return { fatal };
}
export function missingAssets(p: Project, available: Iterable<string>): string[] {
  const have = new Set(available);
  return [...new Set(p.objects.filter((o) => o.assetId && !have.has(o.assetId)).map((o) => o.assetId!))];
}

/** Portable package: project.json + assets/<id> (raw bytes). */
export function packProject(project: Project, assets: Map<string, Uint8Array>): Uint8Array {
  const files: Record<string, Uint8Array> = { 'project.json': strToU8(JSON.stringify(project)) };
  for (const a of project.assets) { const b = assets.get(a.id); if (b) files[`assets/${a.id}`] = b; }
  return zipSync(files, { level: 6 });
}
export function unpackProject(bytes: Uint8Array): { result: LoadResult; assets: Map<string, Uint8Array> } {
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(bytes); } catch { return { result: { ok: false, error: 'Không đọc được gói dự án (zip hỏng)' }, assets: new Map() }; }
  const pj = files['project.json'];
  if (!pj) return { result: { ok: false, error: 'Gói thiếu project.json' }, assets: new Map() };
  let raw: unknown; try { raw = JSON.parse(strFromU8(pj)); } catch { return { result: { ok: false, error: 'project.json không phải JSON hợp lệ' }, assets: new Map() }; }
  const assets = new Map<string, Uint8Array>();
  for (const [k, v] of Object.entries(files)) if (k.startsWith('assets/')) assets.set(k.slice(7), v);
  return { result: loadProject(raw), assets };
}
