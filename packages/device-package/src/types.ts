// Shapes of the four JSON documents of an ISS package (contract 1.0.0 / 1.1.0). Positions mm, rotations quaternions [x,y,z,w].
export type PackageKind = 'robot' | 'tool' | 'actuator' | 'sensor' | 'transport';
export interface PoseData { positionMm: [number, number, number]; rotationXYZW: [number, number, number, number] }
export interface MeshRef { path: string; localPose: PoseData }
export interface PartData { id: string; mesh?: MeshRef }
export interface JointData {
  id: string; parent: string; child: string; type: 'fixed' | 'revolute' | 'prismatic' | 'continuous';
  origin: PoseData; axis: [number, number, number]; direction: 1 | -1; offset: number; home: number;
  limits?: { min: number; max: number }; mimic?: { jointId: string; multiplier: number; offset: number };
}
export interface FrameData { id: string; partId: string; role: string; interfaceId: string; pose: PoseData }
export interface PortData { id: string; label: string; scope: 'controller' | 'tool'; direction: 'input' | 'output'; signal: 'digital'; default: boolean }
export interface ControllerData { profileId: string; placement: 'integrated' | 'external'; ports: PortData[]; externalModel?: MeshRef; spawnOffsetMm?: [number, number, number] }
export interface KinematicsData { solverId: string; taskSpace: 'pose6' | 'position-yaw'; jointOrder: string[]; flangeFrameId: string; yawReferenceXYZW?: [number, number, number, number] }
export interface DeviceData {
  rootPartId: string; parts: PartData[]; joints: JointData[]; frames: FrameData[];
  kinematics?: KinematicsData; controller?: ControllerData;
  behavior?: { id: string; frameId?: string; zoneSizeMm?: [number, number, number]; activeOn?: boolean; [k: string]: unknown };
  setup: { profileId: string };
}
export interface FkCase { id: string; joints: number[]; expectedFlange: PoseData }
export interface IkCase { id: string; seed: number[]; targetFlange: PoseData; expected: 'reachable' | 'unreachable' }
export interface BehaviorCase { id: string; initial: Record<string, unknown>; event: Record<string, unknown>; expected: Record<string, unknown> }
export interface ValidationData { positionToleranceMm: number; orientationToleranceDeg: number; fk: FkCase[]; ik: IkCase[]; behaviorCases: BehaviorCase[] }
export interface SourcesData { status: string; note?: string; license?: string; references?: string[]; [k: string]: unknown }
export interface ManifestData {
  schemaVersion: '1.0.0' | '1.1.0'; packageId: string; packageVersion: string; kind: PackageKind; manufacturer?: string; model?: string; fixture: boolean;
  description?: string; requiredCapabilities: string[]; files: Record<string, string>;
}

/** A package that passed every structural, semantic and integrity check. Immutable data: it carries no executable code. */
export interface DevicePackage {
  /** stable key used by projects: packageId@packageVersion */
  key: string; fileName: string;
  manifest: ManifestData; device: DeviceData; validation: ValidationData; sources: SourcesData;
  /** models/*.glb and thumbnail.png, exactly as shipped */
  files: Map<string, Uint8Array>;
  /** axis-aligned bounds (mm, Z-up, in the frame of each GLB's own geometry) — enough for colliders and placement without parsing meshes again */
  bounds: Record<string, { min: [number, number, number]; max: [number, number, number] }>;
}
export interface PackageIssue { code: string; message: string; path?: string }
export type ImportResult = { ok: true; pkg: DevicePackage; warnings: PackageIssue[] } | { ok: false; errors: PackageIssue[] };

/** What a project stores about a package: the data without the bytes (bytes live in the resource store, addressed by key + path). */
export type PackageSnapshot = Omit<DevicePackage, 'files'> & { filePaths: string[] };
export const packageKey = (m: Pick<ManifestData, 'packageId' | 'packageVersion'>): string => `${m.packageId}@${m.packageVersion}`;
export const KIND_EXTENSION: Record<PackageKind, string> = { robot: 'issrobot', tool: 'isstool', actuator: 'issactuator', sensor: 'isssensor', transport: 'isstransport' };
