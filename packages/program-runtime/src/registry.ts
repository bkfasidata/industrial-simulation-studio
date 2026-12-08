import type { DeviceDefinition } from '@iss/device-engine';
import type { Expr, Stmt } from './ir2';

export type ToolboxGroup = 'program' | 'motion' | 'position' | 'device' | 'pneumatic' | 'gripper' | 'conveyor' | 'sensor' | 'io' | 'logic' | 'loops' | 'variables' | 'math' | 'time' | 'functions' | 'tasks';
export const GROUP_LABELS: Record<ToolboxGroup, string> = {
  program: 'Chương trình', motion: 'Robot / Chuyển động', position: 'Điểm tọa độ', device: 'Thiết bị', pneumatic: 'Khí nén', gripper: 'Tay kẹp', conveyor: 'Băng tải', sensor: 'Cảm biến', io: 'I/O',
  logic: 'Logic', loops: 'Vòng lặp', variables: 'Biến', math: 'Toán học', time: 'Thời gian', functions: 'Hàm', tasks: 'Sự kiện và tác vụ',
};
export interface ParamSpec { name: string; label: string; type: 'number' | 'boolean' | 'string' | 'position'; default?: number | boolean | string; min?: number; max?: number; unit?: string }

/** Which device instances a generated block applies to: same adapter + device type. */
export const deviceKey = (d: DeviceDefinition): string => `${d.behavior.adapter}:${d.type}`;
const defaultGroup = (d: DeviceDefinition): ToolboxGroup =>
  d.type === 'robot' ? 'motion' : d.type === 'cylinder' ? 'pneumatic' : d.type === 'gripper' ? 'gripper' : d.type === 'conveyor' ? 'conveyor' : d.type === 'sensor' ? 'sensor' : 'device';

export interface ActionBlockSpec { kind: 'action'; type: string; group: ToolboxGroup; key: string; action: string; label: string; params: ParamSpec[]; defaultAsync: boolean; tooltip?: string }
export interface StateBlockSpec { kind: 'state'; type: string; group: ToolboxGroup; key: string; state: string; label: string; valueType: 'boolean' | 'number' | 'string' }
export interface WaitStateBlockSpec { kind: 'waitState'; type: string; group: ToolboxGroup; key: string; state: string; label: string }
export type DeviceBlockSpec = ActionBlockSpec | StateBlockSpec | WaitStateBlockSpec;

/** Helpers handed to manually registered blocks so they can compile themselves without touching the Runtime. */
export interface CompilerHelpers {
  expr(block: unknown, input: string): Expr; stmts(block: unknown, input: string): Stmt[]; field(block: unknown, name: string): unknown;
  mk(blockId: string, p: Record<string, unknown>): Stmt; error(blockId: string, msg: string): void;
}
export interface CustomBlockSpec {
  type: string; group: ToolboxGroup; label: string; kind: 'statement' | 'value';
  /** Return IR statements (statement block) or an expression (value block). */
  compile(block: { id: string; fields?: Record<string, unknown>; inputs?: Record<string, unknown> }, h: CompilerHelpers): Stmt[] | Expr;
}

/**
 * Dynamic Block Registry. Blocks are DERIVED from Device Definitions (actions + states), so adding a device
 * type with new actions yields new blocks without touching the Compiler or Runtime. Complex actions can still
 * be registered by hand via `registerCustom`.
 */
export class BlockRegistry {
  private generated = new Map<string, DeviceBlockSpec>();
  /** Specs of device types that disappeared: still resolvable so saved programs report "device removed" instead of "unknown block". */
  private retained = new Map<string, DeviceBlockSpec>();
  private custom = new Map<string, CustomBlockSpec>();
  version = 0;
  private listeners = new Set<() => void>();

  /** Rebuild generated specs from the current device definitions. Returns true if the set of blocks changed. */
  syncDevices(defs: DeviceDefinition[]): boolean {
    const next = new Map<string, DeviceBlockSpec>();
    for (const d of defs) {
      const key = deviceKey(d);
      for (const a of d.actions) {
        const type = `dev.${key}.${a.id}`; if (next.has(type)) continue;
        next.set(type, { kind: 'action', type, group: a.group === 'robot' ? 'motion' : (a.group ?? defaultGroup(d)) as ToolboxGroup, key, action: a.id, label: a.name, defaultAsync: a.async, tooltip: a.description,
          params: a.params.map((p) => ({ name: p.name, label: p.label ?? p.name, type: p.type, default: p.default, min: p.min, max: p.max, unit: p.unit })) });
      }
      for (const s of d.states) {
        const t = `state.${key}.${s.id}`; if (!next.has(t)) next.set(t, { kind: 'state', type: t, group: defaultGroup(d), key, state: s.id, label: s.name, valueType: s.type });
        if (s.type === 'boolean') { const w = `wait.${key}.${s.id}`; if (!next.has(w)) next.set(w, { kind: 'waitState', type: w, group: defaultGroup(d), key, state: s.id, label: s.name }); }
      }
    }
    const sig = (m: Map<string, DeviceBlockSpec>) => JSON.stringify([...m.entries()].sort());
    const changed = sig(next) !== sig(this.generated);
    for (const [t, sp] of this.generated) if (!next.has(t)) this.retained.set(t, sp);
    for (const t of next.keys()) this.retained.delete(t);
    this.generated = next; if (changed) { this.version++; this.listeners.forEach((l) => l()); }
    return changed;
  }
  registerCustom(spec: CustomBlockSpec): void { this.custom.set(spec.type, spec); this.version++; this.listeners.forEach((l) => l()); }
  getDevice(type: string): DeviceBlockSpec | undefined { return this.generated.get(type) ?? this.retained.get(type); }
  getCustom(type: string): CustomBlockSpec | undefined { return this.custom.get(type); }
  allDevice(): DeviceBlockSpec[] { return [...this.generated.values()]; }
  allCustom(): CustomBlockSpec[] { return [...this.custom.values()]; }
  byGroup(g: ToolboxGroup): DeviceBlockSpec[] { return this.allDevice().filter((s) => s.group === g); }
  subscribe(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
}
