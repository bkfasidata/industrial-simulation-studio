/**
 * STEP/STP import through occt-import-js (OpenCascade compiled to WASM; library license LGPL-2.1, loaded as a separate wasm file).
 * This module is environment-neutral: the caller injects the module factory (browser: wasm URL; Node tests: default).
 * IGES is NOT enabled: occt-import-js exposes ReadIgesFile, but it was not validated here, so the UI does not offer it.
 */
export type MeshQuality = 'low' | 'medium' | 'high';
export interface CadMesh { name: string; color: [number, number, number] | null; positions: Float32Array; normals: Float32Array | null; indices: Uint32Array }
export interface CadNode { name: string; meshes: number[]; children: CadNode[] }
export interface CadModel { meshes: CadMesh[]; root: CadNode; unit: 'mm'; bbox: { min: [number, number, number]; max: [number, number, number] }; stats: { triangles: number; meshes: number; nodes: number; withColor: number } }
interface OcctResult { success: boolean; root: { name: string; meshes: number[]; children: unknown[] }; meshes: { name: string; color?: [number, number, number]; attributes: { position: { array: number[] | Float32Array }; normal?: { array: number[] | Float32Array } }; index: { array: number[] | Uint32Array } }[] }
export interface OcctModule { ReadStepFile(content: Uint8Array, params: unknown): OcctResult }
export type OcctFactory = (opts?: Record<string, unknown>) => Promise<OcctModule>;

const QUALITY: Record<MeshQuality, { linearDeflectionType: string; linearDeflection: number; angularDeflection: number }> = {
  low: { linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.01, angularDeflection: 0.8 },
  medium: { linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.003, angularDeflection: 0.5 },
  high: { linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.001, angularDeflection: 0.2 },
};
export class CadImportError extends Error { constructor(message: string, public code: 'not-step' | 'parse-failed' | 'empty' | 'too-large') { super(message); } }
export const MAX_STEP_BYTES = 150 * 1024 * 1024;

/** Quick structural check before spending time in the CAD kernel. */
export function looksLikeStep(bytes: Uint8Array): boolean { const head = new TextDecoder().decode(bytes.subarray(0, 200)).toUpperCase(); return head.includes('ISO-10303-21'); }

export async function importStep(bytes: Uint8Array, factory: OcctFactory, o: { quality?: MeshQuality; onPhase?: (p: 'checking' | 'loading-kernel' | 'tessellating' | 'building') => void } = {}): Promise<CadModel> {
  o.onPhase?.('checking');
  if (bytes.byteLength > MAX_STEP_BYTES) throw new CadImportError(`File quá lớn (${(bytes.byteLength / 1048576).toFixed(0)} MB > ${MAX_STEP_BYTES / 1048576} MB)`, 'too-large');
  if (!looksLikeStep(bytes)) throw new CadImportError('File không phải STEP hợp lệ (thiếu tiêu đề ISO-10303-21)', 'not-step');
  o.onPhase?.('loading-kernel'); const occt = await factory();
  o.onPhase?.('tessellating'); let r: OcctResult;
  try { r = occt.ReadStepFile(bytes, { linearUnit: 'millimeter', ...QUALITY[o.quality ?? 'medium'] }); } catch (e) { throw new CadImportError('Lõi CAD không đọc được file: ' + String((e as Error).message ?? e), 'parse-failed'); }
  if (!r?.success) throw new CadImportError('Không đọc được file STEP (file hỏng hoặc dùng cấu trúc chưa được hỗ trợ)', 'parse-failed');
  o.onPhase?.('building');
  const meshes: CadMesh[] = r.meshes.map((m, i) => ({ name: m.name || `Mesh ${i + 1}`, color: m.color ? [m.color[0], m.color[1], m.color[2]] : null, positions: new Float32Array(m.attributes.position.array), normals: m.attributes.normal ? new Float32Array(m.attributes.normal.array) : null, indices: new Uint32Array(m.index.array) }));
  if (!meshes.length || meshes.every((m) => m.indices.length === 0)) throw new CadImportError('File STEP không chứa hình học dạng khối/mặt', 'empty');
  const conv = (n: { name: string; meshes: number[]; children: unknown[] }): CadNode => ({ name: n.name || 'Component', meshes: n.meshes ?? [], children: (n.children as typeof n[]).map(conv) });
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity]; let tri = 0;
  for (const m of meshes) { tri += m.indices.length / 3; for (let i = 0; i < m.positions.length; i += 3) for (let k = 0; k < 3; k++) { const v = m.positions[i + k]!; if (v < min[k]!) min[k] = v; if (v > max[k]!) max[k] = v; } }
  const root = conv(r.root); let nodes = 0; const count = (n: CadNode) => { nodes++; n.children.forEach(count); }; count(root);
  return { meshes, root, unit: 'mm', bbox: { min, max }, stats: { triangles: tri, meshes: meshes.length, nodes, withColor: meshes.filter((m) => m.color).length } };
}
/** Meshes reachable from a node (for "import only this component"). */
export function meshesUnder(node: CadNode): number[] { return [...node.meshes, ...node.children.flatMap(meshesUnder)]; }
export function findNode(root: CadNode, path: number[]): CadNode | undefined { let n: CadNode | undefined = root; for (const i of path) n = n?.children[i]; return n; }
