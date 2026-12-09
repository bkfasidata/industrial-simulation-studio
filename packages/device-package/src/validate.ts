import Ajv2020 from 'ajv/dist/2020';
import packageSchema from '../schemas/package.schema.json';
import { PackageError, fail, parseStrictJson, require, sha256Hex, validateGlb } from './base';
import { readPackageZip } from './zip';
import { unsupportedReasons } from './capabilities';
import { glbBoundsMm } from './glb';
import { KIND_EXTENSION, packageKey, type DeviceData, type DevicePackage, type FrameData, type ImportResult, type JointData, type ManifestData, type PackageIssue, type PartData, type PoseData } from './types';

const ajv = new Ajv2020({ strict: false, allErrors: false, validateFormats: false });
const validateSchema = ajv.compile(packageSchema);

const CAPS: Record<string, string> = {
  'static-v1': 'tool.static-v1', 'vacuum-v1': 'tool.vacuum-v1', 'parallel-gripper-v1': 'tool.parallel-gripper-v1', 'linear-binary-v1': 'actuator.linear-binary-v1',
  'rotary-binary-v1': 'actuator.rotary-binary-v1', 'object-detector-v1': 'sensor.object-detector-v1', 'linear-transport-v1': 'transport.linear-v1',
};
const PROFILES: Record<string, string> = {
  'static-v1': 'tool-static-v1', 'vacuum-v1': 'tool-one-do-v1', 'parallel-gripper-v1': 'tool-one-do-v1', 'linear-binary-v1': 'actuator-one-do-v1', 'rotary-binary-v1': 'actuator-one-do-v1',
  'object-detector-v1': 'sensor-one-di-v1', 'linear-transport-v1': 'transport-independent-v1',
};

const unique = <T extends { id: string }>(rows: T[], label: string): Map<string, T> => {
  const m = new Map(rows.map((r) => [r.id, r])); require(m.size === rows.length, 'DUPLICATE_ID', `ID ${label} bị trùng`); return m;
};
export const isUnitQuat = (q: number[]): boolean => Math.abs(Math.hypot(q[0]!, q[1]!, q[2]!, q[3]!) - 1) < 1e-6;
const checkPose = (p: PoseData, what: string) => require(isUnitQuat(p.rotationXYZW), 'QUATERNION', `Quaternion của ${what} phải có độ dài 1`);
const finite = (o: unknown): boolean => (typeof o === 'number' ? Number.isFinite(o) : Array.isArray(o) ? o.every(finite) : o && typeof o === 'object' ? Object.values(o).every(finite) : true);

export interface DeviceModel { parts: Map<string, PartData>; joints: Map<string, JointData>; frames: Map<string, FrameData>; parents: Map<string, JointData> }
/** Structure of the part tree: one parent per part, no cycles, valid limits / mimic chains / frames. */
export function checkModel(d: DeviceData): DeviceModel {
  const parts = unique(d.parts, 'part'), joints = unique(d.joints, 'joint'), frames = unique(d.frames, 'frame'); const root = d.rootPartId;
  require(parts.has(root), 'ROOT_PART', `Không có part gốc "${root}"`); const parents = new Map<string, JointData>();
  for (const p of parts.values()) if (p.mesh) checkPose(p.mesh.localPose, `mesh của part ${p.id}`);
  for (const j of joints.values()) {
    require(parts.has(j.parent) && parts.has(j.child) && j.child !== root && !parents.has(j.child), 'JOINT_PARENT', `Khớp "${j.id}": cha/con không hợp lệ hoặc part có nhiều hơn một khớp cha`, `joints.${j.id}`);
    parents.set(j.child, j); checkPose(j.origin, `origin của khớp ${j.id}`);
    require(Math.abs(Math.hypot(...j.axis) - 1) < 1e-6, 'JOINT_AXIS', `Khớp "${j.id}": trục phải là vector đơn vị`, `joints.${j.id}`);
    if (j.type === 'revolute' || j.type === 'prismatic') {
      require(j.limits !== undefined, 'JOINT_LIMITS', `Khớp "${j.id}": thiếu giới hạn`, `joints.${j.id}`);
      const l = j.limits!; require(l.min < l.max && l.min <= j.home && j.home <= l.max, 'JOINT_LIMITS', `Khớp "${j.id}": giới hạn hoặc vị trí home không hợp lệ`, `joints.${j.id}`);
    }
    if (j.type === 'fixed') require(!j.mimic && j.home === 0 && j.offset === 0, 'JOINT_FIXED', `Khớp cố định "${j.id}" không được có chuyển động`, `joints.${j.id}`);
    if (j.mimic) require(joints.has(j.mimic.jointId) && j.mimic.jointId !== j.id, 'MIMIC_REF', `Khớp "${j.id}": tham chiếu mimic không hợp lệ`, `joints.${j.id}`);
  }
  for (const k of parts.keys()) { const seen = new Set<string>(); let v = k; while (v !== root) { require(!seen.has(v) && parents.has(v), 'PART_GRAPH', `Đồ thị part bị hở hoặc có vòng (part "${k}")`); seen.add(v); v = parents.get(v)!.parent; } }
  for (const j of joints.values()) {
    const seen = new Set<string>(); let q = j;
    while (q.mimic) { require(!seen.has(q.id), 'MIMIC_CYCLE', `Vòng lặp mimic tại khớp "${q.id}"`); seen.add(q.id); const m = joints.get(q.mimic.jointId)!; require(q.type === m.type, 'MIMIC_TYPE', `Khớp "${q.id}" và nguồn mimic khác loại`); q = m; }
  }
  for (const f of frames.values()) { require(parts.has(f.partId), 'FRAME_PART', `Frame "${f.id}" tham chiếu part không tồn tại`); checkPose(f.pose, `frame ${f.id}`); }
  return { parts, joints, frames, parents };
}

/** Cross references between the device description, the manifest and the shipped files. Returns the mesh paths in use. */
function checkRefs(d: DeviceData, m: ManifestData, files: Map<string, Uint8Array>): DeviceModel {
  const md = checkModel(d); const { parts, joints, frames } = md;
  const paths = new Set(d.parts.flatMap((p) => (p.mesh ? [p.mesh.path] : [])));
  if (m.schemaVersion === '1.0.0') require(d.parts.every((p) => p.mesh) && !m.requiredCapabilities.includes('robot.coupled-tree-v1'), 'SCHEMA_VERSION', 'Part không có mesh và solver coupled-tree-v1 chỉ hợp lệ từ schema 1.1.0');
  const caps = new Set(m.requiredCapabilities); require(caps.size === m.requiredCapabilities.length, 'CAPABILITY_DUP', 'requiredCapabilities bị trùng');
  const frameRef = (id: string, role?: string) => require(frames.has(id) && (role === undefined || frames.get(id)!.role === role), 'FRAME_REF', `Tham chiếu frame không hợp lệ: ${id}`);
  const hasRole = (role: string) => require([...frames.values()].some((f) => f.role === role), 'FRAME_ROLE', `Thiếu frame vai trò "${role}"`);
  if (m.kind === 'robot') {
    const k = d.kinematics!, c = d.controller!; frameRef(k.flangeFrameId, 'flange-mount'); hasRole('base-mount');
    const active = new Set([...joints.values()].filter((j) => j.type !== 'fixed' && !j.mimic).map((j) => j.id));
    require(k.jointOrder.length === active.size && k.jointOrder.every((x) => active.has(x)), 'JOINT_ORDER', 'jointOrder phải chứa đúng toàn bộ khớp chủ động');
    require(k.jointOrder.every((x) => joints.get(x)!.type === 'revolute' || joints.get(x)!.type === 'prismatic'), 'JOINT_TYPE', 'Chỉ hỗ trợ khớp chủ động quay/tịnh tiến hữu hạn');
    require(k.solverId !== 'scara-v1' || (k.taskSpace === 'position-yaw' && k.jointOrder.map((x) => joints.get(x)!.type).join() === 'revolute,revolute,prismatic,revolute'), 'SOLVER_SHAPE', 'SCARA cần R-R-P-R với position-yaw');
    require(k.solverId !== 'serial-chain-v1' || k.taskSpace === 'pose6', 'SOLVER_SHAPE', 'serial-chain-v1 cần taskSpace pose6');
    if (k.solverId === 'coupled-tree-v1') require(k.taskSpace === 'position-yaw' && active.size === 4, 'SOLVER_SHAPE', 'coupled-tree-v1 cần 4 khớp chủ động và position-yaw');
    if (k.taskSpace === 'position-yaw') checkPose({ positionMm: [0, 0, 0], rotationXYZW: k.yawReferenceXYZW! }, 'yawReference');
    for (const need of [`robot.${k.solverId}`, `controller.${c.placement}-v1`, 'io.digital-v1', 'mechanical.attach-v1']) require(caps.has(need), 'CAPABILITY_MISSING', `Gói thiếu khai báo capability "${need}"`);
    const ports = unique(c.ports, 'cổng'); require(ports.size > 0, 'PORTS', 'Controller không có cổng nào');
    for (const p of ports.values()) require(p.id.startsWith(`${p.scope}.`), 'PORT_SCOPE', `Cổng "${p.id}" không khớp phạm vi "${p.scope}"`);
    if (c.placement === 'external') { paths.add(c.externalModel!.path); checkPose(c.externalModel!.localPose, 'model controller'); }
    else require(c.externalModel === undefined && c.spawnOffsetMm === undefined, 'CONTROLLER_INTEGRATED', 'Controller tích hợp không được khai báo model riêng');
  } else {
    const b = d.behavior!; require(CAPS[b.id] !== undefined && caps.has(CAPS[b.id]!), 'CAPABILITY_MISSING', 'Thiếu capability của behavior');
    require(d.setup.profileId === PROFILES[b.id], 'SETUP_PROFILE', 'setup profile không khớp behavior');
    if (m.kind === 'tool') { hasRole('tool-mount'); hasRole('tcp'); require(caps.has('mechanical.attach-v1'), 'CAPABILITY_MISSING', 'Tool cần mechanical.attach-v1'); }
    if (b.id === 'object-detector-v1') { frameRef(b.frameId as string, 'detection-origin'); require((b.zoneSizeMm as number[]).every((x) => x > 0), 'ZONE', 'Vùng phát hiện không hợp lệ'); }
    if (b.id === 'vacuum-v1') for (const f of b.contactFrameIds as string[]) frameRef(f);
    if (b.id === 'linear-transport-v1') { frameRef(b.frameId as string, 'transport-origin'); hasRole('support-surface'); }
    if (b.id !== 'static-v1' && b.id !== 'linear-transport-v1') require(caps.has('io.digital-v1'), 'CAPABILITY_MISSING', 'Thiếu io.digital-v1');
  }
  for (const p of paths) { require(files.has(p), 'MISSING_MESH', `Thiếu mesh ${p}`, p); validateGlb(files.get(p)!, p); }
  const shipped = [...files.keys()].filter((p) => p.startsWith('models/'));
  require(shipped.length === paths.size && shipped.every((p) => paths.has(p)), 'UNREFERENCED_MESH', 'Có file mesh không được tham chiếu trong device.json');
  return md;
}

/**
 * Atomic import: either a fully valid package comes back, or a list of reasons. Nothing is stored or registered here.
 * Mirrors the reference Python validator (structure, schema, kind/extension, SHA-256, references, GLB, joint graph); the
 * numerical FK/IK reference cases are checked by the kinematics engine (`verifyPackageReference`).
 */
export function validatePackage(bytes: Uint8Array, fileName: string): ImportResult {
  try {
    const files = readPackageZip(bytes);
    for (const n of ['manifest.json', 'device.json', 'validation.json', 'sources.json']) require(files.has(n), 'MISSING_JSON', `Thiếu file bắt buộc ${n}`, n);
    const text = (n: string) => new TextDecoder('utf-8', { fatal: true }).decode(files.get(n)!);
    const payload: Record<string, unknown> = {};
    for (const k of ['manifest', 'device', 'validation', 'sources']) { try { payload[k] = parseStrictJson(text(`${k}.json`), `${k}.json`); } catch (e) { if (e instanceof PackageError) throw e; fail('JSON_INVALID', `${k}.json: không đọc được (${(e as Error).message})`, `${k}.json`); } }
    require(finite(payload), 'JSON_NONFINITE', 'JSON chứa số không hữu hạn');
    if (!validateSchema(payload)) {
      const e = validateSchema.errors![0]!; const at = e.instancePath || '/';
      fail('SCHEMA', `Sai schema tại ${at}: ${e.message}${e.params && 'allowedValues' in e.params ? ` (${(e.params.allowedValues as unknown[]).join(', ')})` : ''}`, at);
    }
    const m = payload.manifest as ManifestData, d = payload.device as DeviceData, v = payload.validation as DevicePackage['validation'], s = payload.sources as DevicePackage['sources'];
    const ext = fileName.split('.').pop()?.toLowerCase();
    require(ext === KIND_EXTENSION[m.kind], 'KIND_EXTENSION', `Phần mở rộng ".${ext}" không khớp loại thiết bị "${m.kind}" (cần .${KIND_EXTENSION[m.kind]})`);
    const declared = Object.keys(m.files), actual = [...files.keys()].filter((n) => n !== 'manifest.json');
    require(declared.length === actual.length && declared.every((n) => files.has(n)), 'FILE_LIST', 'Danh sách file trong manifest khác nội dung ZIP');
    for (const [n, digest] of Object.entries(m.files)) require(sha256Hex(files.get(n)!) === digest, 'SHA256', `Sai SHA-256: ${n}`, n);
    require(m.fixture === (s.status === 'synthetic-fixture'), 'FIXTURE_SOURCE', 'Cờ fixture không khớp trạng thái nguồn');
    checkRefs(d, m, files);
    unique(v.fk, 'FK'); unique(v.ik, 'IK'); unique(v.behaviorCases, 'behavior case');
    const kept = new Map([...files].filter(([n]) => n.startsWith('models/') || n === 'thumbnail.png'));
    const bounds: DevicePackage['bounds'] = {}; for (const [n, b] of kept) if (n.endsWith('.glb')) { const bb = glbBoundsMm(b); if (bb) bounds[n] = bb; }
    const pkg: DevicePackage = { key: packageKey(m), fileName, manifest: m, device: d, validation: v, sources: s, files: kept, bounds };
    const warnings: PackageIssue[] = [];
    if (!m.fixture) warnings.push({ code: 'PROVENANCE', message: `Nguồn: ${s.status}. ${s.license ?? 'Giấy phép không khai báo'} — xem sources.json trước khi phân phối` });
    return { ok: true, pkg, warnings };
  } catch (e) {
    if (e instanceof PackageError) return { ok: false, errors: [{ code: e.code, message: e.message, path: e.path }] };
    return { ok: false, errors: [{ code: 'INTERNAL', message: `Lỗi không xác định khi đọc gói: ${(e as Error).message}` }] };
  }
}

/** validatePackage + capability support. Unsupported packages are rejected with every reason (the structure itself may be valid). */
export function importPackage(bytes: Uint8Array, fileName: string): ImportResult {
  const r = validatePackage(bytes, fileName); if (!r.ok) return r;
  const why = unsupportedReasons(r.pkg); if (why.length) return { ok: false, errors: why };
  return r;
}
