import { DeviceDefinitionSchema, validateDefinition, type DeviceDefinition } from '@iss/device-engine';
import { quat, type Quat, type Vec3 } from '@iss/core';

/**
 * URDF import. What is imported: links, joints (fixed/revolute/continuous/prismatic), origins, axes, limits, mimic, visual & collision geometry.
 * What is NOT implied: a robot imported from URDF can be displayed and its joints jogged. It has NO inverse kinematics, NO MoveL and NO closed-loop
 * mechanism solver unless a dedicated solver adapter exists — the importer says so explicitly in `capabilities`.
 */
export interface UrdfMeshRef { link: string; file: string; kind: 'visual' | 'collision'; scale: Vec3; origin: { position: Vec3; rotation: Quat } }
export interface UrdfCollision { link: string; shape: 'box' | 'sphere' | 'cylinder'; size: Vec3; origin: { position: Vec3; rotation: Quat } }
export interface UrdfResult {
  ok: boolean; name: string; definition: DeviceDefinition | null;
  /** mesh files the user must supply (resolved by the caller: `package://`, relative paths, file:// are all reported as written in the URDF) */
  meshes: UrdfMeshRef[]; collisions: UrdfCollision[];
  issues: { severity: 'error' | 'warning'; message: string }[];
  capabilities: { display: true; jointJog: boolean; inverseKinematics: false; moveL: false; mimicJoints: number; closedLoops: false; note: string };
  stats: { links: number; joints: number; movable: number; mimic: number };
}
const num = (s: string | null | undefined, d = 0) => { const v = Number(s); return s !== null && s !== undefined && s.trim() !== '' && Number.isFinite(v) ? v : d; };
const vec = (s: string | null | undefined, d: Vec3 = [0, 0, 0]): Vec3 => { const p = (s ?? '').trim().split(/\s+/).map(Number); return p.length === 3 && p.every(Number.isFinite) ? [p[0]!, p[1]!, p[2]!] : d; };
const M = 1000, DEG = 180 / Math.PI;

export function parseUrdf(xml: string, o: { parse?: (xml: string) => Document; id?: string } = {}): UrdfResult {
  const issues: UrdfResult['issues'] = []; const fail = (m: string): UrdfResult => ({ ok: false, name: '', definition: null, meshes: [], collisions: [], issues: [...issues, { severity: 'error', message: m }], capabilities: caps(false, 0), stats: { links: 0, joints: 0, movable: 0, mimic: 0 } });
  const parser = o.parse ?? ((x: string) => new DOMParser().parseFromString(x, 'application/xml')); let doc: Document;
  try { doc = parser(xml); } catch (e) { return fail('XML không hợp lệ: ' + (e as Error).message); }
  if (doc.getElementsByTagName('parsererror').length) return fail('XML không hợp lệ (parsererror)');
  const robot = doc.getElementsByTagName('robot')[0]; if (!robot) return fail('Thiếu thẻ <robot>: không phải URDF');
  const name = robot.getAttribute('name') ?? 'robot'; const kids = (el: Element, tag: string) => Array.from(el.children).filter((c) => c.tagName === tag);
  const links = kids(robot, 'link'); const joints = kids(robot, 'joint'); const linkNames = new Set(links.map((l) => l.getAttribute('name')!));
  if (!links.length) return fail('URDF không có <link>');
  const originOf = (el: Element | undefined): { position: Vec3; rotation: Quat } => { const og = el ? kids(el, 'origin')[0] : undefined; const p = vec(og?.getAttribute('xyz')); const r = vec(og?.getAttribute('rpy')); return { position: [p[0] * M, p[1] * M, p[2] * M], rotation: quat.fromEulerDeg([r[0] * DEG, r[1] * DEG, r[2] * DEG]) }; };
  // ---- geometry per link ----
  const meshes: UrdfMeshRef[] = []; const collisions: UrdfCollision[] = []; const parts: Record<string, unknown>[] = [];
  const geom = (g: Element | undefined) => (g ? Array.from(g.children)[0] : undefined);
  for (const l of links) {
    const ln = l.getAttribute('name')!; let model: Record<string, unknown> = { kind: 'none' }; let local = originOf(undefined);
    const vis = kids(l, 'visual')[0]; const gv = geom(vis ? kids(vis, 'geometry')[0] : undefined);
    if (gv) {
      local = originOf(vis); const sc = vec(gv.getAttribute('scale'), [1, 1, 1]);
      if (gv.tagName === 'mesh') { const file = gv.getAttribute('filename') ?? ''; meshes.push({ link: ln, file, kind: 'visual', scale: sc, origin: local }); model = { kind: 'asset', assetId: `pending:${file}` }; }
      else if (gv.tagName === 'box') { const s = vec(gv.getAttribute('size')); model = { kind: 'primitive', shape: 'box', size: [s[0] * M, s[1] * M, s[2] * M], testResource: true }; }
      else if (gv.tagName === 'cylinder') { const r = num(gv.getAttribute('radius')) * M, h = num(gv.getAttribute('length')) * M; model = { kind: 'primitive', shape: 'box', size: [2 * r, 2 * r, h], testResource: true }; issues.push({ severity: 'warning', message: `Link "${ln}": hình trụ được hiển thị tạm bằng hộp bao` }); }
      else if (gv.tagName === 'sphere') { const r = num(gv.getAttribute('radius')) * M; model = { kind: 'primitive', shape: 'sphere', size: [r, r, r], testResource: true }; }
    }
    for (const c of kids(l, 'collision')) {
      const gc = geom(kids(c, 'geometry')[0]); if (!gc) continue; const oc = originOf(c);
      if (gc.tagName === 'box') { const s = vec(gc.getAttribute('size')); collisions.push({ link: ln, shape: 'box', size: [s[0] * M, s[1] * M, s[2] * M], origin: oc }); }
      else if (gc.tagName === 'sphere') { const r = num(gc.getAttribute('radius')) * M; collisions.push({ link: ln, shape: 'sphere', size: [r, r, r], origin: oc }); }
      else if (gc.tagName === 'cylinder') { const r = num(gc.getAttribute('radius')) * M, h = num(gc.getAttribute('length')) * M; collisions.push({ link: ln, shape: 'cylinder', size: [r, r, h], origin: oc }); }
      else if (gc.tagName === 'mesh') { meshes.push({ link: ln, file: gc.getAttribute('filename') ?? '', kind: 'collision', scale: vec(gc.getAttribute('scale'), [1, 1, 1]), origin: oc }); issues.push({ severity: 'warning', message: `Link "${ln}": collision mesh chưa được dùng làm collider (chỉ box/sphere/cylinder đơn giản)` }); }
    }
    parts.push({ id: ln, name: ln, parentId: null as string | null, model, local });
  }
  // ---- joints ----
  const js: Record<string, unknown>[] = []; const childOf = new Map<string, string>(); let movable = 0, mimic = 0; const jointNames = new Set<string>();
  for (const j of joints) {
    const jn = j.getAttribute('name')!; const type = j.getAttribute('type') ?? 'fixed'; const parent = kids(j, 'parent')[0]?.getAttribute('link') ?? ''; const child = kids(j, 'child')[0]?.getAttribute('link') ?? '';
    if (!linkNames.has(parent) || !linkNames.has(child)) { issues.push({ severity: 'error', message: `Joint "${jn}": link cha/con không tồn tại (${parent} → ${child})` }); continue; }
    if (childOf.has(child)) { issues.push({ severity: 'error', message: `Link "${child}" có nhiều hơn một joint cha — cơ cấu khép kín không được hỗ trợ` }); continue; }
    if (!['fixed', 'revolute', 'continuous', 'prismatic'].includes(type)) { issues.push({ severity: 'warning', message: `Joint "${jn}" kiểu "${type}" chưa hỗ trợ: coi như fixed` }); }
    childOf.set(child, parent); jointNames.add(jn); const axis = vec(kids(j, 'axis')[0]?.getAttribute('xyz'), [1, 0, 0]); const lim = kids(j, 'limit')[0]; const mm = kids(j, 'mimic')[0];
    const kind = ['revolute', 'continuous', 'prismatic'].includes(type) ? type : 'fixed'; const rotational = kind === 'revolute' || kind === 'continuous';
    const scale = rotational ? DEG : M; let limits: { min: number; max: number } | undefined;
    if (kind === 'revolute' || kind === 'prismatic') { if (!lim) issues.push({ severity: 'warning', message: `Joint "${jn}" thiếu <limit>: dùng ±180° / ±100 mm tạm — hãy kiểm tra` }); limits = lim ? { min: num(lim.getAttribute('lower')) * scale, max: num(lim.getAttribute('upper')) * scale } : rotational ? { min: -180, max: 180 } : { min: -100, max: 100 }; }
    const vel = lim ? num(lim.getAttribute('velocity')) : 0;
    if (kind !== 'fixed' && !mm) movable++;
    const row: Record<string, unknown> = { id: jn, name: jn, type: mm ? 'mimic' : kind === 'continuous' ? 'continuous' : kind, parentPartId: parent, childPartId: child, origin: originOf(j), axis, ...(limits && !mm ? { limits } : {}), maxSpeed: vel > 0 ? vel * scale : rotational ? 90 : 100, maxAcceleration: rotational ? 360 : 500 };
    if (mm) { mimic++; row.mimic = { jointId: mm.getAttribute('joint'), multiplier: num(mm.getAttribute('multiplier'), 1), offset: num(mm.getAttribute('offset')) * scale }; delete row.limits; }
    if (kind !== 'fixed' && mm && !limits) row.limits = undefined;
    js.push(row);
  }
  for (const p of parts) { (p as { parentId: string | null }).parentId = childOf.get(p.id as string) ?? null; }
  const roots = parts.filter((p) => !(p as { parentId: string | null }).parentId); if (roots.length > 1) issues.push({ severity: 'warning', message: `URDF có ${roots.length} link gốc; chỉ link đầu tiên được coi là thân chính` });
  for (const m of js) if (m.mimic && !jointNames.has((m.mimic as { jointId: string }).jointId)) issues.push({ severity: 'error', message: `Mimic của "${m.id}" tham chiếu joint không tồn tại` });
  // data-driven jog actions (one per driving joint)
  const actions = js.filter((j) => j.type === 'revolute' || j.type === 'prismatic' || j.type === 'continuous').map((j) => ({ id: `jog_${j.id}`, name: `Jog ${j.id}`, kind: 'moveJointTo', jointId: j.id, params: [{ name: 'value', type: 'number', default: 0, unit: j.type === 'prismatic' ? 'mm' : '°' }, { name: 'speed', type: 'number', default: 30 }], group: 'device' }));
  let def: DeviceDefinition | null = null;
  const raw = { id: o.id ?? `def_urdf_${name.replace(/\W/g, '_')}`, name, type: 'mechanism', parts, joints: js, actions, collision: collisions.map((c) => ({ partId: c.link, shape: c.shape, size: c.size, local: c.origin })), behavior: { adapter: 'data-driven', config: { source: 'urdf' } }, fixedDimensions: true };
  if (!issues.some((i) => i.severity === 'error')) { const v = validateDefinition(raw); if (v.ok) def = DeviceDefinitionSchema.parse(v.def); else v.issues.forEach((i) => issues.push({ severity: 'error', message: `${i.path}: ${i.message}` })); }
  return { ok: !!def, name, definition: def, meshes, collisions, issues, capabilities: caps(movable > 0, mimic), stats: { links: links.length, joints: joints.length, movable, mimic } };
}
function caps(jog: boolean, mimic: number): UrdfResult['capabilities'] {
  return { display: true, jointJog: jog, inverseKinematics: false, moveL: false, mimicJoints: mimic, closedLoops: false, note: 'Robot nhập từ URDF: hiển thị và Joint Jog. KHÔNG có IK/MoveL/giải cơ cấu khép kín nếu chưa có solver adapter riêng; mimic được áp dụng tuyến tính (multiplier/offset).' };
}
