import type { DeviceDefinition } from '@iss/device-engine';
import type { SceneObjectData } from '@iss/project-manager';
import type { WorkcellInput } from './workcell';
import { ObjectDetectorDevice, PackageRobotDevice, SENSOR_ADAPTER } from './packageDevices';
import { ConveyorDevice, CylinderDevice, GripperDevice, JointDevice, RobotDevice, SensorDevice, SourceDevice, type SimDevice } from './devices';

export interface AdapterContext { id: string; name: string; def: DeviceDefinition; obj: SceneObjectData; input: WorkcellInput }
export type AdapterFactory = (c: AdapterContext) => SimDevice;
/**
 * Device Adapter Registry: `DeviceDefinition.behavior.adapter` → SimDevice factory.
 * Adding a device type = `register('my-adapter', factory)`; Workcell.build never changes. (In-code registration only: no user-supplied JS is executed.)
 */
export class DeviceAdapterRegistry {
  private map = new Map<string, AdapterFactory>(); private prefixes: [string, AdapterFactory][] = [];
  register(id: string, f: AdapterFactory): this { this.map.set(id, f); return this; }
  /** Family of adapters sharing a prefix (package robots are named after solver and joint count, never after a product). */
  registerPrefix(prefix: string, f: AdapterFactory): this { this.prefixes.push([prefix, f]); return this; }
  has(id: string): boolean { return this.map.has(id) || this.prefixes.some(([p]) => id.startsWith(p)); }
  create(c: AdapterContext): SimDevice { const a = c.def.behavior.adapter; return (this.map.get(a) ?? this.prefixes.find(([p]) => a.startsWith(p))?.[1] ?? this.map.get('data-driven')!)(c); }
  ids(): string[] { return [...this.map.keys()]; }
}
export function createDefaultAdapters(): DeviceAdapterRegistry {
  return new DeviceAdapterRegistry()
    .register('data-driven', (c) => new JointDevice(c.id, c.name, c.def, c.obj.device?.jointValues))
    .register('robot-4axis', (c) => new RobotDevice(c.id, c.name, c.def, c.obj.device?.robotJoints ?? [0, 0, 0, 0], c.obj.device?.toolOffset))
    .register('cylinder', (c) => new CylinderDevice(c.id, c.name, c.def, c.obj.device?.jointValues))
    .register('gripper', (c) => new GripperDevice(c.id, c.name, c.def, c.obj.device?.jointValues))
    .register('conveyor', (c) => new ConveyorDevice(c.id, c.name, c.def))
    .register('sensor', (c) => new SensorDevice(c.id, c.name, c.def))
    .register('source', (c) => new SourceDevice(c.id, c.name, c.def))
    .registerPrefix('package-robot.', (c) => { const pkg = c.input.packages?.[String(c.def.parameters.packageKey)]; if (!pkg) throw new Error(`Chưa nạp gói thiết bị "${c.def.parameters.packageKey}"`); return new PackageRobotDevice(c.id, c.name, c.def, pkg, { joints: c.obj.device?.robotJoints, tool: c.obj.device?.toolOffset }); })
    .register(SENSOR_ADAPTER, (c) => { const pkg = c.input.packages?.[String(c.def.parameters.packageKey)]; if (!pkg) throw new Error(`Chưa nạp gói thiết bị "${c.def.parameters.packageKey}"`); const p = c.obj.device?.params ?? {}; return new ObjectDetectorDevice(c.id, c.name, c.def, pkg, { rangeMm: typeof p.rangeMm === 'number' ? p.rangeMm : undefined, activeOn: typeof p.activeOn === 'boolean' ? p.activeOn : undefined }); });
}
export const defaultAdapters = createDefaultAdapters();
