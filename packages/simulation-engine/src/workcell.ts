import { mat4, quat, type Mat4, type Vec3 } from '@iss/core';
import { MG400_DEFINITION, type DeviceDefinition } from '@iss/device-engine';
import type { ActionStatus, ProgramHost, Value } from '@iss/program-runtime';
import type { SceneObjectData, TeachingPoint } from '@iss/project-manager';
import { ConveyorDevice, CylinderDevice, GripperDevice, JointDevice, RobotDevice, SensorDevice, SourceDevice, type ActionState, type SimContext, type SimDevice } from './devices';
import { ObjectWorld } from './objects';
import { SignalBus } from './signals';

export const MG400_DEF_ID = 'builtin:mg400';
export interface WorkcellInput {
  objects: SceneObjectData[]; deviceDefs: DeviceDefinition[]; points: TeachingPoint[];
  connections?: { from: string; to: string }[]; signalNames?: Record<string, string>;
}
export interface ActionInfo { handle: string; device: string; task: string; act: ActionState; action: string }
export type LogFn = (level: 'info' | 'warn' | 'error', msg: string) => void;

const productSize = (o: SceneObjectData): Vec3 => {
  const s = o.scale; if (o.product?.size) return [o.product.size[0] * s[0], o.product.size[1] * s[1], o.product.size[2] * s[2]];
  const p = o.primitive; if (!p) return [50 * s[0], 50 * s[1], 50 * s[2]]; const z = p.size;
  switch (p.shape) {
    case 'box': return [(z[0] ?? 100) * s[0], (z[1] ?? 100) * s[1], (z[2] ?? 100) * s[2]];
    case 'cylinder': case 'cone': return [2 * (z[0] ?? 50) * s[0], 2 * (z[0] ?? 50) * s[1], (z[1] ?? 100) * s[2]];
    case 'sphere': return [2 * (z[0] ?? 50) * s[0], 2 * (z[0] ?? 50) * s[1], 2 * (z[0] ?? 50) * s[2]];
    default: return [50, 50, 50];
  }
};

/** The simulated workcell: devices, Virtual I/O bus, product objects, command arbitration. Pure TypeScript (runs headless). */
export class Workcell {
  bus = new SignalBus();
  objects = new ObjectWorld();
  devices = new Map<string, SimDevice>();
  input: WorkcellInput = { objects: [], deviceDefs: [], points: [] };
  private mats = new Map<string, Mat4>();
  private acts = new Map<string, ActionInfo>();
  private hn = 0;
  private names = new Map<string, string>();

  // ---------- build ----------
  build(input: WorkcellInput): void {
    this.input = input; this.bus = new SignalBus(); this.objects = new ObjectWorld(); this.devices = new Map(); this.acts.clear(); this.mats.clear(); this.names.clear();
    const byId = new Map(input.objects.map((o) => [o.id, o]));
    for (const o of input.objects) this.names.set(o.id, o.name);
    const defOf = (id: string): DeviceDefinition | undefined => (id === MG400_DEF_ID ? MG400_DEFINITION : input.deviceDefs.find((d) => d.id === id));
    for (const o of input.objects) {
      if (o.product) { const M = this.worldMatrix(o.id); const pos = mat4.transformPoint(M, [0, 0, 0]); this.objects.add({ id: o.id, name: o.name, pos, yaw: Math.atan2(M[1]!, M[0]!), size: productSize(o), graspable: o.product.graspable }); }
      if (o.kind !== 'device' || !o.device) continue;
      const base = defOf(o.device.definitionId);
      if (!base) { this.log('warn', `Thiết bị "${o.name}" thiếu định nghĩa ${o.device.definitionId}`); continue; }
      const def: DeviceDefinition = { ...base, parameters: { ...base.parameters, ...(o.device.params ?? {}) } };
      const adapter = def.behavior.adapter; let d: SimDevice;
      if (adapter === 'robot-4axis') d = new RobotDevice(o.id, o.name, def, o.device.robotJoints ?? [0, 0, 0, 0]);
      else if (adapter === 'cylinder') d = new CylinderDevice(o.id, o.name, def, o.device.jointValues);
      else if (adapter === 'gripper') d = new GripperDevice(o.id, o.name, def, o.device.jointValues);
      else if (adapter === 'conveyor') d = new ConveyorDevice(o.id, o.name, def);
      else if (adapter === 'sensor') d = new SensorDevice(o.id, o.name, def);
      else if (adapter === 'source') d = new SourceDevice(o.id, o.name, def);
      else d = new JointDevice(o.id, o.name, def, o.device.jointValues);
      this.devices.set(o.id, d);
      for (const [list, dir] of [[def.inputSignals, 'in'], [def.outputSignals, 'out']] as const) for (const s of list) {
        const id = `${o.id}.${s.id}`;
        this.bus.register({ id, name: input.signalNames?.[id] ?? `${o.name}.${s.name}`, owner: o.id, direction: dir, type: s.type, kind: s.kind, default: s.default, writable: dir === 'out' && s.programWritable, min: s.min, max: s.max });
      }
    }
    // auto-mount grippers on a robot when none is configured
    const firstRobot = [...this.devices.values()].find((d) => d instanceof RobotDevice);
    for (const d of this.devices.values()) if (d instanceof GripperDevice && !d.def.parameters.mountRobot && firstRobot) d.setMount(firstRobot.id);
    for (const c of input.connections ?? []) { const r = this.bus.connect(c.from, c.to); if (!r.ok) this.log('warn', `Bỏ qua kết nối ${c.from} → ${c.to}: ${r.error}`); }
    void byId;
  }
  reset(): void { this.build(this.input); }

  // ---------- context ----------
  readonly cx: SimContext;
  constructor(public log: LogFn = () => {}) {
    const w = this;
    this.cx = {
      get bus() { return w.bus; }, get objects() { return w.objects; },
      worldMatrix: (id) => w.worldMatrix(id),
      robot: (id) => { const d = w.devices.get(id); return d instanceof RobotDevice ? d : undefined; },
      signalId: (d, l) => `${d}.${l}`, log: (l, m) => w.log(l, m),
    };
  }
  /** Static world matrix (translation+rotation chain; scale is ignored for device frames). */
  worldMatrix(id: string): Mat4 {
    const hit = this.mats.get(id); if (hit) return hit;
    const byId = new Map(this.input.objects.map((o) => [o.id, o])); let m = mat4.identity(); let cur: SceneObjectData | undefined = byId.get(id); let guard = 0;
    while (cur && guard++ < 64) { m = mat4.multiply(mat4.compose(cur.position, cur.rotation), m); cur = cur.parentId ? byId.get(cur.parentId) : undefined; }
    this.mats.set(id, m); return m;
  }
  get robots(): Map<string, RobotDevice> { return new Map([...this.devices].filter((e): e is [string, RobotDevice] => e[1] instanceof RobotDevice)); }
  /** World pose the renderer should apply to this scene object each frame, if the simulation drives it. */
  driven(id: string): { pos: Vec3; yaw: number } | null {
    const o = this.objects.objects.get(id); if (o) return { pos: o.pos, yaw: o.yaw };
    const d = this.devices.get(id);
    if (d instanceof GripperDevice) { const r = this.cx.robot(String(d.def.parameters.mountRobot ?? '')); if (r) { const w = r.tcpWorld(this.cx); return { pos: w.pos, yaw: w.yaw }; } }
    return null;
  }
  get spawnedObjects(): { id: string }[] { return [...this.objects.objects.values()].filter((o) => o.id.includes('#p')); }

  // ---------- step ----------
  step(dt: number): void {
    this.bus.step(dt);
    const order = [...this.devices.values()].sort((a, b) => a.phase - b.phase);
    for (const d of order) d.step(dt, this.cx);
    this.bus.propagate();
    if (this.acts.size > 600) for (const [h, a] of this.acts) if (a.act.status !== 'running' && a.act.status !== 'accepted') this.acts.delete(h);
  }

  // ---------- host for the Interpreter ----------
  private ownerOf(device: string): string | null { for (const a of this.acts.values()) if (a.device === device && a.act.status === 'running') return a.task; return null; }
  readonly host: ProgramHost = {
    signals: {
      has: (id) => this.bus.has(id), read: (id) => this.bus.effective(id), write: (id, v) => this.bus.programWrite(id, v), pulse: (id, ms) => this.bus.pulse(id, ms),
      label: (id) => this.bus.get(id)?.name ?? id,
      edges: (cursor) => { const last = this.bus.edgeLog.length ? this.bus.edgeLog[this.bus.edgeLog.length - 1]!.seq : 0; if (cursor === Number.MAX_SAFE_INTEGER) return { edges: [], cursor: last }; return { edges: this.bus.edgeLog.filter((e) => e.seq > cursor), cursor: Math.max(cursor, last) }; },
    },
    devices: {
      has: (id) => this.devices.has(id), label: (id) => this.names.get(id) ?? id,
      startAction: (req) => {
        const d = this.devices.get(req.device); if (!d) return { ok: false, error: `Thiết bị "${req.device}" không tồn tại` };
        const adef = d.def.actions.find((a) => a.id === req.action); if (!adef) return { ok: false, error: `${d.name} không hỗ trợ hành động "${req.action}"` };
        const full: Record<string, Value> = {};
        for (const p of adef.params) {
          const v = req.args[p.name] ?? (p.default as Value | undefined);
          if (v === undefined) return { ok: false, error: `Thiếu tham số "${p.label ?? p.name}"` };
          if (p.type === 'number') { if (typeof v !== 'number' || Number.isNaN(v)) return { ok: false, error: `Tham số "${p.label ?? p.name}" phải là số` }; if ((p.min !== undefined && v < p.min) || (p.max !== undefined && v > p.max)) return { ok: false, error: `Tham số "${p.label ?? p.name}" = ${v} ngoài giới hạn [${p.min ?? '-∞'}, ${p.max ?? '∞'}]${p.unit ? ' ' + p.unit : ''}` }; }
          if (p.type === 'boolean' && typeof v !== 'boolean') return { ok: false, error: `Tham số "${p.label ?? p.name}" phải là boolean` };
          if (p.type === 'string' && typeof v !== 'string') return { ok: false, error: `Tham số "${p.label ?? p.name}" phải là chuỗi` };
          full[p.name] = v;
        }
        const owner = this.ownerOf(req.device);
        if (owner && owner !== req.task && d.def.type !== 'sensor') return { ok: false, error: 'busy', conflictWith: owner };
        const r = d.start(req.action, full, this.cx); if (!r.ok) return { ok: false, error: r.error };
        const handle = `act_${++this.hn}`; this.acts.set(handle, { handle, device: req.device, task: req.task, act: r.act, action: req.action });
        return { ok: true, handle };
      },
      poll: (h) => { const a = this.acts.get(h); if (!a) return { status: 'failed', error: 'Không tìm thấy hành động' }; return { status: a.act.status as ActionStatus, error: a.act.error }; },
      cancel: (h) => { const a = this.acts.get(h); if (a && a.act.status === 'running') { this.devices.get(a.device)?.cancel(); a.act.status = 'cancelled'; } },
      isIdle: (id) => this.devices.get(id)?.isIdle() ?? true,
      getState: (id, key) => this.devices.get(id)?.getState(key),
      reset: (id) => { const d = this.devices.get(id); if (!d) return `Thiết bị "${id}" không tồn tại`; d.reset(); return null; },
    },
    points: { get: (id) => { const p = this.input.points.find((x) => x.id === id); return p ? { t: 'cart', v: p.cartesian as [number, number, number, number], j: p.joints } : undefined; } },
    log: (l, m) => this.log(l, m),
  };
}
void quat;
