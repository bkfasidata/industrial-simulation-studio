import { get as idbGet, set as idbSet, del as idbDel, keys as idbKeys } from 'idb-keyval';
import { Box3, BufferGeometry, Group, Mesh, MeshStandardMaterial, Object3D, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { ConvexHull } from 'three/examples/jsm/math/ConvexHull.js';
import { logger, newId, UNIT_SCALE_TO_MM } from '@iss/core';
import type { AssetRef } from '@iss/project-manager';
import { actions, useStore } from './store';

export const assetBytesKey = (id: string) => `asset:${id}`;
export const saveAssetBytes = (id: string, b: Uint8Array) => idbSet(assetBytesKey(id), b);
export const loadAssetBytes = async (id: string): Promise<Uint8Array | undefined> => idbGet(assetBytesKey(id));
export const deleteAssetBytes = (id: string) => idbDel(assetBytesKey(id));
export const listAssetIds = async (): Promise<string[]> => (await idbKeys()).map(String).filter((k) => k.startsWith('asset:')).map((k) => k.slice(6));

const FORMATS: Record<string, AssetRef['format']> = { glb: 'glb', gltf: 'gltf', stl: 'stl', obj: 'obj' };
const templates = new Map<string, Promise<Object3D>>(); // assetId -> normalized template (shared geometry/materials)
export const missing = new Set<string>();

/** Convert to world convention: mm, Z-up. glTF is metres & Y-up by spec; STL/OBJ default mm & Z-up (overridable per asset). */
function normalize(root: Object3D, a: AssetRef): Group {
  const g = new Group(); g.add(root);
  g.scale.setScalar(UNIT_SCALE_TO_MM[a.sourceUnit]);
  if (a.upAxis === 'Y') g.rotation.x = Math.PI / 2;
  g.updateMatrixWorld(true); return g;
}
async function parse(a: AssetRef, bytes: Uint8Array): Promise<Object3D> {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const mat = new MeshStandardMaterial({ color: '#9aa7b5', metalness: 0.2, roughness: 0.6 });
  if (a.format === 'stl') { const geo: BufferGeometry = new STLLoader().parse(buf); geo.computeVertexNormals(); return new Mesh(geo, mat); }
  if (a.format === 'obj') return new OBJLoader().parse(new TextDecoder().decode(bytes));
  const gltf = await new GLTFLoader().parseAsync(a.format === 'gltf' ? new TextDecoder().decode(bytes) : buf, '');
  return gltf.scene;
}
export function getAssetTemplate(a: AssetRef): Promise<Object3D | null> {
  let p = templates.get(a.id);
  if (!p) {
    p = (async () => {
      const bytes = await loadAssetBytes(a.id);
      if (!bytes) { missing.add(a.id); throw new Error(`Thiếu dữ liệu asset "${a.name}"`); }
      return normalize(await parse(a, bytes), a);
    })();
    templates.set(a.id, p);
  }
  return p.then((t) => t, (e) => { logger.error('asset', String(e.message ?? e)); templates.delete(a.id); return null; });
}
export function invalidateTemplate(id: string): void { templates.delete(id); missing.delete(id); }

export function bboxOf(o: Object3D): { min: [number, number, number]; max: [number, number, number] } {
  const b = new Box3().setFromObject(o); const s = new Vector3();
  if (b.isEmpty()) return { min: [0, 0, 0], max: [0, 0, 0] }; b.getSize(s);
  return { min: b.min.toArray() as [number, number, number], max: b.max.toArray() as [number, number, number] };
}

/** Convex hull vertices of an imported model (mm, Z-up), stored on the asset for the 'hull' collider type. */
export async function ensureHull(assetId: string): Promise<boolean> {
  const a = useStore.getState().assets.find((x) => x.id === assetId); if (!a) return false; if (a.hull) return true;
  const root = await getAssetTemplate(a); if (!root) return false;
  root.updateMatrixWorld(true); const points: Vector3[] = [];
  root.traverse((c) => { const pos = (c as Mesh).geometry?.getAttribute('position'); if (!(c as Mesh).isMesh || !pos) return; for (let i = 0; i < pos.count; i++) points.push(new Vector3().fromBufferAttribute(pos, i).applyMatrix4(c.matrixWorld)); });
  if (points.length < 4) return false;
  const used = new Set<Vector3>();
  for (const face of new ConvexHull().setFromPoints(points).faces) { let e = face.edge; do { used.add(e.head().point); e = e.next; } while (e !== face.edge); }
  if (used.size < 4) return false;
  const hull = [...used].flatMap((v) => [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)]);
  useStore.setState((s) => ({ assets: s.assets.map((x) => (x.id === assetId ? { ...x, hull } : x)), dirty: true }));
  return true;
}

export type ImportResult = { ok: true; asset: AssetRef } | { ok: false; error: string };
export interface AssetOverrides { sourceUnit?: AssetRef['sourceUnit']; upAxis?: AssetRef['upAxis']; category?: string; name?: string }
/** Register raw bytes as an asset: validated by actually parsing, so invalid/unsupported data never enters the project. */
export async function addAssetFromBytes(bytes: Uint8Array, fileName: string, format: AssetRef['format'], o: AssetOverrides = {}): Promise<ImportResult> {
  const a: AssetRef = { id: newId('asset'), name: o.name ?? fileName.replace(/.[^.]+$/, ''), format, version: 1, category: o.category ?? 'Tải lên', sourceUnit: o.sourceUnit ?? (format === 'glb' || format === 'gltf' ? 'm' : 'mm'), upAxis: o.upAxis ?? (format === 'glb' || format === 'gltf' ? 'Y' : 'Z'), sizeBytes: bytes.byteLength, fileName };
  try {
    const root = normalize(await parse(a, bytes), a); let meshes = 0; root.traverse((c) => { if ((c as Mesh).isMesh) meshes++; });
    if (!meshes) throw new Error('File không chứa mesh nào');
    a.bbox = bboxOf(root); const size = a.bbox.max.map((v, i) => v - a.bbox!.min[i]!);
    if (size.some((v) => !isFinite(v))) throw new Error('Kích thước mô hình không hợp lệ (NaN)');
    await saveAssetBytes(a.id, bytes); templates.set(a.id, Promise.resolve(root)); actions.addAsset(a);
    logger.info('asset', `Đã nhập "${fileName}" (${format.toUpperCase()}, ${(bytes.byteLength / 1024).toFixed(0)} KB, ${size.map((v) => v.toFixed(1)).join(' × ')} mm)`);
    return { ok: true, asset: a };
  } catch (e) {
    const msg = `Không thể nhập "${fileName}": ${(e as Error).message}${format === 'gltf' ? ' (glTF có tài nguyên ngoài chưa được hỗ trợ — hãy dùng GLB)' : ''}`;
    logger.error('asset', msg); return { ok: false, error: msg };
  }
}
export async function importAssetFile(file: File, category = 'Tải lên', o: AssetOverrides = {}): Promise<ImportResult> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''; const format = FORMATS[ext];
  if (!format) { const e = `Định dạng ".${ext}" chưa được hỗ trợ trực tiếp (GLB, GLTF, STL, OBJ; STEP qua "Nhập CAD…"; URDF qua "Nhập URDF…")`; logger.error('asset', e); return { ok: false, error: e }; }
  return addAssetFromBytes(new Uint8Array(await file.arrayBuffer()), file.name, format, { category, ...o });
}
