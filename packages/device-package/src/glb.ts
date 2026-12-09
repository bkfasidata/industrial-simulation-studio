import { mat4, quat, type Mat4, type Quat, type Vec3 } from '@iss/core';
import { parseStrictJson } from './base';

export interface Bounds { min: Vec3; max: Vec3 }
interface GltfNode { mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }
interface Gltf { nodes?: GltfNode[]; scenes?: { nodes?: number[] }[]; scene?: number; meshes?: { primitives: { attributes: { POSITION?: number } }[] }[]; accessors?: { min?: number[]; max?: number[] }[] }

/**
 * Axis-aligned bounds of a GLB in SCENE units: metres/Y-up → mm/Z-up, one conversion, here (x,y,z)_scene = 1000·(x,−z,y)_gltf.
 * Uses the POSITION accessor min/max that glTF 2.0 requires, so no vertex data is read. Node transforms are applied.
 */
export function glbBoundsMm(bytes: Uint8Array): Bounds | null {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); const n = dv.getUint32(12, true);
  const g = parseStrictJson(new TextDecoder().decode(bytes.subarray(20, 20 + n)), 'GLB') as Gltf;
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  const nodes = g.nodes ?? [];
  const local = (nd: GltfNode): Mat4 => nd.matrix ? [...nd.matrix] : mat4.multiply(mat4.compose((nd.translation ?? [0, 0, 0]) as Vec3, (nd.rotation ?? [0, 0, 0, 1]) as Quat), scaleMat((nd.scale ?? [1, 1, 1]) as Vec3));
  const visit = (i: number, parent: Mat4, depth: number) => {
    const nd = nodes[i]; if (!nd || depth > 64) return; const m = mat4.multiply(parent, local(nd));
    if (nd.mesh !== undefined) for (const prim of g.meshes?.[nd.mesh]?.primitives ?? []) {
      const acc = prim.attributes.POSITION !== undefined ? g.accessors?.[prim.attributes.POSITION] : undefined; if (!acc?.min || !acc.max) continue;
      for (let c = 0; c < 8; c++) { const p = mat4.transformPoint(m, [c & 1 ? acc.max[0]! : acc.min[0]!, c & 2 ? acc.max[1]! : acc.min[1]!, c & 4 ? acc.max[2]! : acc.min[2]!]); const s: Vec3 = [1000 * p[0], -1000 * p[2], 1000 * p[1]]; for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, s[k]!); hi[k] = Math.max(hi[k]!, s[k]!); } }
    }
    for (const c of nd.children ?? []) visit(c, m, depth + 1);
  };
  const roots = g.scenes?.[g.scene ?? 0]?.nodes ?? nodes.map((_, i) => i).filter((i) => !nodes.some((x) => x.children?.includes(i)));
  for (const r of roots) visit(r, mat4.identity(), 0);
  return Number.isFinite(lo[0]) ? { min: lo, max: hi } : null;
}
const scaleMat = (s: Vec3): Mat4 => [s[0], 0, 0, 0, 0, s[1], 0, 0, 0, 0, s[2], 0, 0, 0, 0, 1];
void quat;
