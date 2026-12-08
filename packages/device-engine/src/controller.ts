import { trapezoid, type Profile } from '@iss/motion-engine';
import type { DeviceAction, DeviceDefinition } from './schema';

export type ActionStatus = 'running' | 'done' | 'cancelled' | 'error';
export interface ActionHandle { id: string; deviceId: string; status: ActionStatus; progress: number; error?: string }
export interface DeviceState { joints: Record<string, number>; signals: Record<string, number | boolean> }

/** Per-instance runtime state is independent: two instances of one definition never share state. */
export interface DeviceBehavior {
  readonly state: DeviceState;
  start(actionId: string, params: Record<string, number | boolean | string>): ActionHandle;
  step(dt: number): void;
  cancel(handleId?: string): void;
  busy(): boolean;
  /** All joint values incl. mimic-resolved ones, for rendering. */
  resolvedJoints(): Record<string, number>;
}
export type DeviceBehaviorFactory = (def: DeviceDefinition, deviceId: string, initial?: Partial<DeviceState>) => DeviceBehavior;

let hid = 0;
interface Run { h: ActionHandle; jointId: string; from: number; to: number; profile: Profile; t: number }

export const dataDrivenBehavior: DeviceBehaviorFactory = (def, deviceId, initial) => {
  const state: DeviceState = {
    joints: { ...Object.fromEntries(def.joints.filter((j) => j.type !== 'mimic').map((j) => [j.id, 0])), ...def.initialState.joints, ...initial?.joints },
    signals: { ...Object.fromEntries([...def.inputSignals, ...def.outputSignals].map((s) => [s.id, s.default])), ...initial?.signals },
  };
  const runs: Run[] = [];
  const jointOf = (id: string) => def.joints.find((j) => j.id === id)!;
  const fail = (h: ActionHandle, msg: string): ActionHandle => { h.status = 'error'; h.error = msg; return h; };
  const resolve = (): Record<string, number> => {
    const out: Record<string, number> = { ...state.joints };
    const get = (id: string): number => {
      if (id in out) return out[id]!;
      const j = jointOf(id); const v = j.mimic ? get(j.mimic.jointId) * j.mimic.multiplier + j.mimic.offset : 0;
      out[id] = v; return v;
    };
    def.joints.forEach((j) => get(j.id)); return out;
  };
  return {
    state,
    resolvedJoints: resolve,
    busy: () => runs.length > 0,
    start(actionId, params) {
      const h: ActionHandle = { id: `act_${++hid}`, deviceId, status: 'running', progress: 0 };
      const a: DeviceAction | undefined = def.actions.find((x) => x.id === actionId);
      if (!a) return fail(h, `Thiết bị không có hành động "${actionId}"`);
      if (a.kind === 'setSignal') { state.signals[a.signal!] = a.value ?? true; h.status = 'done'; h.progress = 1; return h; }
      if (a.kind !== 'moveJointTo' && a.kind !== 'moveJointBy') return fail(h, 'Hành động cần adapter riêng');
      const j = jointOf(a.jointId!);
      if (j.type === 'mimic' || j.type === 'fixed') return fail(h, 'Không thể điều khiển khớp phụ thuộc/cố định');
      if (runs.some((r) => r.jointId === j.id)) return fail(h, `Khớp ${j.name} đang chuyển động`);
      const p = (n: string) => params[n] ?? a.params.find((x) => x.name === n)?.default;
      let to: number;
      if (a.target === 'min') to = j.limits!.min; else if (a.target === 'max') to = j.limits!.max;
      else if (typeof a.target === 'number') to = a.target;
      else { const v = p('value'); if (typeof v !== 'number') return fail(h, 'Thiếu tham số value'); to = v; }
      if (typeof params.to === 'number' && (a.target === 'min' || a.target === 'max')) to = params.to; // adapter override (e.g. gripper stops on the object it is closing on)
      if (a.kind === 'moveJointBy') to = state.joints[j.id]! + to;
      if (j.limits && (to < j.limits.min - 1e-9 || to > j.limits.max + 1e-9)) return fail(h, `Giá trị ${to} ngoài giới hạn [${j.limits.min}, ${j.limits.max}]`);
      const sp = typeof p('speed') === 'number' ? Math.min(p('speed') as number, j.maxSpeed) : j.maxSpeed;
      const from = state.joints[j.id]!;
      const profile = trapezoid(to - from, sp, j.maxAcceleration);
      runs.push({ h, jointId: j.id, from, to, profile, t: 0 });
      if (profile.duration === 0) { h.status = 'done'; h.progress = 1; runs.pop(); }
      return h;
    },
    step(dt) {
      for (let i = runs.length - 1; i >= 0; i--) {
        const r = runs[i]!; r.t += dt;
        const done = r.t >= r.profile.duration;
        state.joints[r.jointId] = done ? r.to : r.from + r.profile.at(r.t);
        r.h.progress = done ? 1 : Math.abs(r.profile.at(r.t)) / (r.profile.distance || 1);
        if (done) { r.h.status = 'done'; runs.splice(i, 1); }
      }
    },
    cancel(id) {
      for (let i = runs.length - 1; i >= 0; i--) if (!id || runs[i]!.h.id === id) { runs[i]!.h.status = 'cancelled'; runs.splice(i, 1); }
    },
  };
};
