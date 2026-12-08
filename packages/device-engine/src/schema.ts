import { z } from 'zod';

const vec3 = z.tuple([z.number(), z.number(), z.number()]);
const quat = z.tuple([z.number(), z.number(), z.number(), z.number()]);
const transform = z.object({ position: vec3.default([0, 0, 0]), rotation: quat.default([0, 0, 0, 1]) });

export const JointTypeSchema = z.enum(['fixed', 'revolute', 'continuous', 'prismatic', 'mimic']);
export const PartSchema = z.object({
  id: z.string().min(1), name: z.string(),
  parentId: z.string().nullable(),
  /** Either a node of an imported asset, or a primitive (test resource). */
  model: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('asset'), assetId: z.string(), nodePath: z.string().optional() }),
    z.object({ kind: z.literal('primitive'), shape: z.enum(['box', 'cylinder', 'sphere']), size: vec3, testResource: z.literal(true).default(true) }),
    z.object({ kind: z.literal('none') }),
  ]),
  local: transform.default({ position: [0, 0, 0], rotation: [0, 0, 0, 1] }),
  color: z.string().optional(),
});
export const JointSchema = z.object({
  id: z.string().min(1), name: z.string(), type: JointTypeSchema,
  parentPartId: z.string(), childPartId: z.string(),
  origin: transform.default({ position: [0, 0, 0], rotation: [0, 0, 0, 1] }),
  axis: vec3.default([0, 0, 1]),
  /** mm for prismatic, degrees for revolute. */
  limits: z.object({ min: z.number(), max: z.number() }).optional(),
  maxSpeed: z.number().positive().default(100),
  maxAcceleration: z.number().positive().default(500),
  mimic: z.object({ jointId: z.string(), multiplier: z.number().default(1), offset: z.number().default(0) }).optional(),
});
export const ActionSchema = z.object({
  id: z.string().min(1), name: z.string(),
  /** Data-driven behaviors. Robot motion (MoveJ/MoveL) is provided by a behavior adapter instead. */
  kind: z.enum(['moveJointTo', 'moveJointBy', 'setSignal', 'adapter']),
  jointId: z.string().optional(),
  target: z.union([z.number(), z.enum(['min', 'max', 'param'])]).optional(),
  params: z.array(z.object({ name: z.string(), label: z.string().optional(), type: z.enum(['number', 'boolean', 'string', 'position']), default: z.union([z.number(), z.boolean(), z.string()]).optional(), min: z.number().optional(), max: z.number().optional(), unit: z.string().optional() })).default([]),
  /** Dynamic Block Registry metadata (Phase 2). */
  group: z.enum(['robot', 'motion', 'pneumatic', 'gripper', 'conveyor', 'sensor', 'device']).optional(),
  async: z.boolean().default(false), // true: block returns immediately (handle tracked), false: waits for completion
  description: z.string().optional(),
  signal: z.string().optional(), value: z.union([z.number(), z.boolean()]).optional(),
  cancellable: z.boolean().default(true),
});
export const SignalSchema = z.object({ id: z.string(), name: z.string(), type: z.enum(['bool', 'number']), default: z.union([z.number(), z.boolean()]).default(false), kind: z.enum(['level', 'event']).default('level'), programWritable: z.boolean().default(false), min: z.number().optional(), max: z.number().optional() });

export const DeviceDefinitionSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  id: z.string().min(1), name: z.string().min(1),
  type: z.enum(['robot', 'cylinder', 'gripper', 'conveyor', 'sensor', 'motor', 'linear-axis', 'rotary-axis', 'mechanism', 'static']),
  version: z.string().default('1.0.0'),
  parts: z.array(PartSchema).min(1),
  joints: z.array(JointSchema).default([]),
  connectionPoints: z.array(z.object({ id: z.string(), name: z.string(), partId: z.string(), local: transform })).default([]),
  tcp: z.object({ partId: z.string(), local: transform }).optional(),
  actions: z.array(ActionSchema).default([]),
  parameters: z.record(z.union([z.number(), z.string(), z.boolean()])).default({}),
  /** Readable device states exposed to blocks (Get Device State / Wait Device State). */
  states: z.array(z.object({ id: z.string(), name: z.string(), type: z.enum(['number', 'boolean', 'string']) })).default([]),
  inputSignals: z.array(SignalSchema).default([]),
  outputSignals: z.array(SignalSchema).default([]),
  initialState: z.object({ joints: z.record(z.number()).default({}) }).default({ joints: {} }),
  /** Behavior adapter id (e.g. 'data-driven', 'mg400'). Resolved via Device Registry. */
  behavior: z.object({ adapter: z.string().default('data-driven'), config: z.record(z.unknown()).default({}) }).default({ adapter: 'data-driven', config: {} }),
  /** Reserved for Phase 2+ collision engine. */
  collision: z.array(z.object({ partId: z.string(), shape: z.enum(['box', 'cylinder', 'sphere', 'mesh']), size: vec3.optional(), local: transform.optional() })).optional(),
  fixedDimensions: z.boolean().default(false), // if true UI warns before scaling
});
export type DeviceDefinition = z.infer<typeof DeviceDefinitionSchema>;
export type DeviceJoint = z.infer<typeof JointSchema>;
export type DeviceAction = z.infer<typeof ActionSchema>;

export interface ValidationIssue { path: string; message: string }
/** Schema + referential integrity (parts/joints/mimic/action targets/limits/cycles). */
export function validateDefinition(input: unknown): { ok: true; def: DeviceDefinition; warnings: string[] } | { ok: false; issues: ValidationIssue[] } {
  const parsed = DeviceDefinitionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) };
  const d = parsed.data; const issues: ValidationIssue[] = []; const warnings: string[] = [];
  const dup = (ids: string[], what: string) => { const s = new Set<string>(); ids.forEach((i) => { if (s.has(i)) issues.push({ path: what, message: `ID trùng: ${i}` }); s.add(i); }); };
  dup(d.parts.map((p) => p.id), 'parts'); dup(d.joints.map((j) => j.id), 'joints');
  const parts = new Set(d.parts.map((p) => p.id)), joints = new Map(d.joints.map((j) => [j.id, j]));
  d.parts.forEach((p, i) => { if (p.parentId && !parts.has(p.parentId)) issues.push({ path: `parts.${i}.parentId`, message: `Không tìm thấy bộ phận cha ${p.parentId}` }); });
  d.joints.forEach((j, i) => {
    if (!parts.has(j.parentPartId)) issues.push({ path: `joints.${i}.parentPartId`, message: 'Bộ phận cha không tồn tại' });
    if (!parts.has(j.childPartId)) issues.push({ path: `joints.${i}.childPartId`, message: 'Bộ phận con không tồn tại' });
    if ((j.type === 'revolute' || j.type === 'prismatic') && !j.limits) issues.push({ path: `joints.${i}.limits`, message: 'Khớp revolute/prismatic cần giới hạn hành trình' });
    if (j.limits && j.limits.min > j.limits.max) issues.push({ path: `joints.${i}.limits`, message: 'min > max' });
    if (j.type === 'mimic' && !j.mimic) issues.push({ path: `joints.${i}.mimic`, message: 'Khớp phụ thuộc cần khai báo mimic' });
    if (j.mimic && !joints.has(j.mimic.jointId)) issues.push({ path: `joints.${i}.mimic.jointId`, message: 'Khớp chủ động không tồn tại' });
    if (Math.hypot(...j.axis) < 1e-9) issues.push({ path: `joints.${i}.axis`, message: 'Trục khớp bằng 0' });
  });
  // mimic cycles
  for (const j of d.joints) { const seen = new Set<string>(); let c: DeviceJoint | undefined = j; while (c?.mimic) { if (seen.has(c.id)) { issues.push({ path: `joints.${j.id}`, message: 'Vòng lặp mimic' }); break; } seen.add(c.id); c = joints.get(c.mimic.jointId); } }
  // part tree cycles
  const pm = new Map(d.parts.map((p) => [p.id, p]));
  for (const p of d.parts) { const seen = new Set<string>(); let c: typeof p | undefined = p; while (c?.parentId) { if (seen.has(c.id)) { issues.push({ path: `parts.${p.id}`, message: 'Vòng lặp cây bộ phận' }); break; } seen.add(c.id); c = pm.get(c.parentId); } }
  d.actions.forEach((a, i) => {
    if ((a.kind === 'moveJointTo' || a.kind === 'moveJointBy') && (!a.jointId || !joints.has(a.jointId))) issues.push({ path: `actions.${i}.jointId`, message: 'Hành động tham chiếu khớp không tồn tại' });
    if ((a.target === 'min' || a.target === 'max') && a.jointId && !joints.get(a.jointId)?.limits) issues.push({ path: `actions.${i}.target`, message: 'Cần giới hạn khớp để dùng min/max' });
    if (a.kind === 'setSignal' && !d.outputSignals.some((s) => s.id === a.signal)) issues.push({ path: `actions.${i}.signal`, message: 'Tín hiệu không tồn tại' });
  });
  for (const [k, v] of Object.entries(d.initialState.joints)) {
    const j = joints.get(k); if (!j) issues.push({ path: `initialState.joints.${k}`, message: 'Khớp không tồn tại' });
    else if (j.limits && (v < j.limits.min || v > j.limits.max)) issues.push({ path: `initialState.joints.${k}`, message: 'Giá trị ban đầu ngoài giới hạn' });
  }
  if (!d.joints.some((j) => j.type !== 'fixed')) warnings.push('Thiết bị không có khớp chuyển động');
  return issues.length ? { ok: false, issues } : { ok: true, def: d, warnings };
}
