import { MG400_DEFINITION } from '@iss/device-engine';
import { BlockRegistry, compileWorkspace, type CompileContext, type CompileResult2, type Diagnostic, type IrProgram, type JWorkspace } from '@iss/program-runtime';
import type { Workcell } from './workcell';

/** Derive the static-validation context (devices, signals, points) and sync the Block Registry from the live workcell. */
/**
 * With `controllerId` the program can only see what that controller owns: its robot, its ports, its teaching points. Anything else is
 * reported at compile time as "does not exist" — a block can never silently reach another controller's robot or I/O.
 */
export function buildCompileContext(wc: Workcell, registry: BlockRegistry, controllerId?: string): CompileContext {
  registry.syncDevices([MG400_DEFINITION, ...[...wc.devices.values()].map((d) => d.def)]);
  const c = controllerId ? wc.controllers.get(controllerId) : undefined; const mine = (id: string) => !controllerId || (c !== undefined && id === c.robotId);
  return {
    registry,
    devices: new Map([...wc.devices].filter(([id]) => mine(id)).map(([id, d]) => [id, { id, name: d.name, def: d.def }])),
    signals: new Map([...wc.bus.signals].filter(([id]) => !controllerId || id.startsWith(`${controllerId}.`)).map(([id, s]) => [id, { name: s.name, writable: s.writable, direction: s.direction, type: s.type, owner: s.owner, min: s.min, max: s.max }])),
    points: new Map(wc.input.points.filter((p) => mine(p.deviceId)).map((p) => [p.id, { name: p.name, deviceId: p.deviceId }])),
  };
}
export function compileForWorkcell(ws: JWorkspace, wc: Workcell, registry: BlockRegistry, name?: string): CompileResult2 {
  return compileWorkspace(ws, buildCompileContext(wc, registry), 'prog_main', name);
}

export interface SetDiagnostic extends Diagnostic { programId: string }
export interface ProgramSetResult { program: IrProgram; diagnostics: SetDiagnostic[]; hasErrors: boolean }
/**
 * Compile the Main program together with its Subprograms. Subprograms contribute functions, tasks and event handlers
 * (their own Start block is ignored). Single IR, always re-derived from the Blockly sources.
 */
export function compileProgramSet(programs: { id: string; name: string; main: boolean; workspace: unknown }[], cx: CompileContext): ProgramSetResult {
  const main = programs.find((p) => p.main) ?? programs[0];
  const diagnostics: SetDiagnostic[] = [];
  if (!main) return { program: { schemaVersion: 2, id: 'none', name: '', globals: [], main: [], mainBlockId: '', procedures: [], tasks: [], events: [] }, diagnostics: [{ programId: '', blockId: '', severity: 'error', message: 'Dự án chưa có chương trình' }], hasErrors: true };
  const r = compileWorkspace((main.workspace ?? {}) as JWorkspace, cx, main.id, main.name);
  r.diagnostics.forEach((d) => diagnostics.push({ ...d, programId: main.id }));
  const prog = r.program;
  for (const sub of programs.filter((p) => p !== main)) {
    const sr = compileWorkspace((sub.workspace ?? {}) as JWorkspace, cx, sub.id, sub.name);
    // a subprogram has no entry of its own: do not report the missing Start
    sr.diagnostics.filter((d) => !(d.blockId === '' && /Start Program/.test(d.message))).forEach((d) => diagnostics.push({ ...d, programId: sub.id }));
    for (const p of sr.program.procedures) { if (prog.procedures.some((x) => x.name === p.name)) diagnostics.push({ programId: sub.id, blockId: p.blockId, severity: 'error', message: `Trùng tên hàm "${p.name}" giữa các chương trình` }); else prog.procedures.push(p); }
    for (const t of sr.program.tasks) { if (prog.tasks.some((x) => x.name === t.name)) diagnostics.push({ programId: sub.id, blockId: t.blockId, severity: 'error', message: `Trùng tên tác vụ "${t.name}" giữa các chương trình` }); else prog.tasks.push(t); }
    prog.events.push(...sr.program.events); prog.globals = [...new Set([...prog.globals, ...sr.program.globals])];
  }
  // re-run cross-program checks the single-workspace compiler could not see (calls into other programs)
  return { program: prog, diagnostics: diagnostics.filter((d) => !(d.severity === 'error' && /Hàm ".*" không tồn tại|Tác vụ ".*" không tồn tại/.test(d.message) && callResolvable(prog, d.message))), hasErrors: diagnostics.some((d) => d.severity === 'error' && !(/Hàm ".*" không tồn tại|Tác vụ ".*" không tồn tại/.test(d.message) && callResolvable(prog, d.message))) };
}
function callResolvable(p: IrProgram, msg: string): boolean {
  const m = /(Hàm|Tác vụ) "(.*?)" không tồn tại/.exec(msg); if (!m) return false;
  return m[1] === 'Hàm' ? p.procedures.some((x) => x.name === m[2]) : p.tasks.some((x) => x.name === m[2]);
}
