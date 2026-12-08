import { z } from 'zod';
import { DeviceDefinitionSchema } from '@iss/device-engine';

export const CURRENT_SCHEMA_VERSION = 2;
const vec3 = z.tuple([z.number(), z.number(), z.number()]);
const quat = z.tuple([z.number(), z.number(), z.number(), z.number()]);

export const SceneObjectSchema = z.object({
  id: z.string(), name: z.string(), parentId: z.string().nullable(),
  kind: z.enum(['primitive', 'asset', 'device', 'group', 'frame', 'reference-point']),
  position: vec3, rotation: quat, scale: vec3,
  visible: z.boolean().default(true), locked: z.boolean().default(false),
  primitive: z.object({ shape: z.enum(['box', 'cylinder', 'sphere', 'plane', 'cone', 'line']), size: z.array(z.number()) }).optional(),
  assetId: z.string().optional(),
  device: z.object({ definitionId: z.string(), jointValues: z.record(z.number()).default({}), robotJoints: z.array(z.number()).optional(), toolOffset: vec3.optional(), params: z.record(z.union([z.number(), z.string(), z.boolean()])).optional() }).optional(),
  /** Product for the Object Interaction Engine (graspable / transportable by conveyors). */
  product: z.object({ graspable: z.boolean().default(true), size: vec3.optional(), massKg: z.number().positive().optional(), friction: z.number().min(0).optional(), restitution: z.number().min(0).max(1).optional() }).optional(),
  color: z.string().optional(),
  /** Collision shape of an obstacle. Default: bounding box. */
  collider: z.object({ type: z.enum(['box', 'hull', 'none']) }).optional(),
});
export const AssetRefSchema = z.object({
  id: z.string(), name: z.string(), format: z.enum(['glb', 'gltf', 'stl', 'obj', 'urdf']), version: z.number().int().default(1),
  category: z.string().default('uncategorized'), sourceUnit: z.enum(['mm', 'cm', 'm', 'in']).default('mm'), upAxis: z.enum(['Y', 'Z']).default('Z'),
  sizeBytes: z.number(), bbox: z.object({ min: vec3, max: vec3 }).optional(), fileName: z.string(),
  /** Convex hull vertices (flat xyz, mm, Z-up, same frame as bbox) for the 'hull' collider type. */
  hull: z.array(z.number()).optional(),
});
export const TeachingPointSchema = z.object({
  id: z.string(), name: z.string(), deviceId: z.string(),
  joints: z.array(z.number()), cartesian: z.array(z.number()).length(4), frameId: z.string().nullable(),
});
export const ProgramRecordSchema = z.object({
  id: z.string(), name: z.string(), main: z.boolean().default(false),
  /** Blockly serialization (Blockly.serialization.workspaces.save) — the ONLY source of truth; IR is always re-derived. */
  workspace: z.unknown(), breakpoints: z.array(z.string()).default([]),
});
export const IoConfigSchema = z.object({ connections: z.array(z.object({ from: z.string(), to: z.string() })).default([]), signalNames: z.record(z.string()).default({}) });
export const FrameSchema = z.object({ id: z.string(), name: z.string(), parentId: z.string().nullable(), position: vec3, rotation: quat });

export const ProjectSchema = z.object({
  schemaVersion: z.number().int(),
  meta: z.object({ id: z.string(), name: z.string(), createdAt: z.string(), updatedAt: z.string(), appVersion: z.string() }),
  objects: z.array(SceneObjectSchema),
  assets: z.array(AssetRefSchema).default([]),
  deviceDefinitions: z.array(DeviceDefinitionSchema).default([]),
  frames: z.array(FrameSchema).default([]),
  teachingPoints: z.array(TeachingPointSchema).default([]),
  camera: z.object({ position: vec3, target: vec3, orthographic: z.boolean() }).default({ position: [900, -900, 700], target: [0, 0, 100], orthographic: false }),
  /** Phase 2: multiple programs (one Main, others Subprograms whose functions/tasks/events are merged at compile time). */
  programs: z.array(ProgramRecordSchema).default([]),
  ioConfig: IoConfigSchema.default({ connections: [], signalNames: {} }),
  /** Phase 3: simulation mode + collision mode are part of the project (design data), runtime state is not. */
  settings: z.object({ simMode: z.enum(['kinematic', 'physics']).default('kinematic'), collisionMode: z.enum(['disabled', 'warn', 'pause', 'stop']).default('disabled'), robotLimitProfile: z.string().default('urdf-export') }).default({ simMode: 'kinematic', collisionMode: 'disabled', robotLimitProfile: 'urdf-export' }),
  simulation: z.object({ initialJoints: z.record(z.array(z.number())).default({}) }).default({ initialJoints: {} }),
});
export type Project = z.infer<typeof ProjectSchema>;
export type ProgramRecord = z.infer<typeof ProgramRecordSchema>;
export type SceneObjectData = z.infer<typeof SceneObjectSchema>;
export type AssetRef = z.infer<typeof AssetRefSchema>;
export type TeachingPoint = z.infer<typeof TeachingPointSchema>;

export function emptyProject(id: string, name: string): Project {
  const now = new Date().toISOString();
  return ProjectSchema.parse({ schemaVersion: CURRENT_SCHEMA_VERSION, meta: { id, name, createdAt: now, updatedAt: now, appVersion: '0.1.0' }, objects: [] });
}
