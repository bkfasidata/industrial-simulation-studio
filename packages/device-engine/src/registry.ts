import { validateDefinition, type DeviceDefinition } from './schema';
import type { DeviceBehaviorFactory } from './controller';

/** Register new device types / behavior adapters without touching the Scene Editor. */
export class DeviceRegistry {
  private defs = new Map<string, DeviceDefinition>();
  private adapters = new Map<string, DeviceBehaviorFactory>();
  registerDefinition(input: unknown): DeviceDefinition {
    const r = validateDefinition(input);
    if (!r.ok) throw new Error('Định nghĩa thiết bị không hợp lệ: ' + r.issues.map((i) => `${i.path}: ${i.message}`).join('; '));
    this.defs.set(r.def.id, r.def); return r.def;
  }
  unregisterDefinition(id: string): void { this.defs.delete(id); }
  getDefinition(id: string): DeviceDefinition | undefined { return this.defs.get(id); }
  listDefinitions(): DeviceDefinition[] { return [...this.defs.values()]; }
  registerAdapter(id: string, f: DeviceBehaviorFactory): void { this.adapters.set(id, f); }
  getAdapter(id: string): DeviceBehaviorFactory | undefined { return this.adapters.get(id); }
}
