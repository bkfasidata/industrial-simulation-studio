import { MG400_DEFINITION } from '@iss/device-engine';
import { BlockRegistry, compileWorkspace, type CompileContext, type CompileResult2, type JWorkspace } from '@iss/program-runtime';
import type { Workcell } from './workcell';

/** Derive the static-validation context (devices, signals, points) and sync the Block Registry from the live workcell. */
export function buildCompileContext(wc: Workcell, registry: BlockRegistry): CompileContext {
  registry.syncDevices([MG400_DEFINITION, ...[...wc.devices.values()].map((d) => d.def)]);
  return {
    registry,
    devices: new Map([...wc.devices].map(([id, d]) => [id, { id, name: d.name, def: d.def }])),
    signals: new Map([...wc.bus.signals].map(([id, s]) => [id, { name: s.name, writable: s.writable, direction: s.direction, type: s.type, owner: s.owner, min: s.min, max: s.max }])),
    points: new Map(wc.input.points.map((p) => [p.id, { name: p.name, deviceId: p.deviceId }])),
  };
}
export function compileForWorkcell(ws: JWorkspace, wc: Workcell, registry: BlockRegistry, name?: string): CompileResult2 {
  return compileWorkspace(ws, buildCompileContext(wc, registry), 'prog_main', name);
}
