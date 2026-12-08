import type { DeviceDefinition } from '@iss/device-engine';
import type { SceneObjectData } from '@iss/project-manager';
import { ConveyorDevice, CylinderDevice, GripperDevice, JointDevice, RobotDevice, SensorDevice, SourceDevice, type SimDevice } from './devices';

export interface AdapterContext { id: string; name: string; def: DeviceDefinition; obj: SceneObjectData }
export type AdapterFactory = (c: AdapterContext) => SimDevice;
/**
 * Device Adapter Registry: `DeviceDefinition.behavior.adapter` → SimDevice factory.
 * Adding a device type = `register('my-adapter', factory)`; Workcell.build never changes. (In-code registration only: no user-supplied JS is executed.)
 */
export class DeviceAdapterRegistry {
  private map = new Map<string, AdapterFactory>();
  register(id: string, f: AdapterFactory): this { this.map.set(id, f); return this; }
  has(id: string): boolean { return this.map.has(id); }
  create(c: AdapterContext): SimDevice { return (this.map.get(c.def.behavior.adapter) ?? this.map.get('data-driven')!)(c); }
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
    .register('source', (c) => new SourceDevice(c.id, c.name, c.def));
}
export const defaultAdapters = createDefaultAdapters();
