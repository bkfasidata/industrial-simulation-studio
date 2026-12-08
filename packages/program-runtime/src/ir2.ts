/**
 * Program IR v2 (Phase 2). Tree-structured, typed by opcode, every node carries its source Blockly block id.
 * Never evaluated as code: interpreted by `Interpreter`. See docs/PHASE_2_FINAL_REPORT.md.
 */
/** `j` (optional) carries the taught joint configuration of a Teaching Point, so MoveJ is exact; derived poses drop it. */
export type PoseValue = { t: 'cart'; v: [number, number, number, number]; j?: number[] } | { t: 'joint'; v: number[] };
export type RefValue = { t: 'ref'; id: string };
export type Value = number | boolean | string | PoseValue | RefValue | Value[];
export type ValueType = 'number' | 'boolean' | 'string' | 'cart' | 'joint' | 'ref' | 'list' | 'any';

export type BinOp = '+' | '-' | '*' | '/' | '%' | '^' | '==' | '!=' | '<' | '<=' | '>' | '>=' | 'and' | 'or';
export type FnName =
  | 'abs' | 'neg' | 'sqrt' | 'sin' | 'cos' | 'tan' | 'asin' | 'acos' | 'atan' | 'atan2' | 'round' | 'floor' | 'ceil' | 'ln' | 'log10' | 'exp'
  | 'min' | 'max' | 'constrain' | 'len' | 'list' | 'listGet'
  | 'cart' | 'joint' | 'posGet' | 'posSet' | 'posOffset';
export type Expr = { b?: string } & (
  | { k: 'lit'; v: Value }
  | { k: 'var'; name: string }
  | { k: 'bin'; op: BinOp; a: Expr; c: Expr }
  | { k: 'not'; a: Expr }
  | { k: 'fn'; fn: FnName; args: Expr[] }
  | { k: 'point'; id: string }
  | { k: 'signal'; id: string }
  | { k: 'state'; device: string; key: string }
  | { k: 'timer'; name: string }
  | { k: 'now' }
);

interface Base { id: string; blockId: string }
export type Stmt = Base & (
  | { op: 'NOP' }
  | { op: 'SET'; name: string; value: Expr }
  | { op: 'IF'; branches: { cond: Expr; body: Stmt[] }[]; else?: Stmt[] }
  | { op: 'WHILE'; cond: Expr; body: Stmt[] }
  | { op: 'REPEAT'; count: Expr; body: Stmt[] }
  | { op: 'FOR'; name: string; from: Expr; to: Expr; by: Expr; body: Stmt[] }
  | { op: 'FOREACH'; name: string; list: Expr; body: Stmt[] }
  | { op: 'BREAK' } | { op: 'CONTINUE' }
  | { op: 'RETURN'; value?: Expr }
  | { op: 'CALL'; proc: string; args: Expr[]; result?: string }
  | { op: 'DELAY'; ms: Expr }
  | { op: 'WAIT_UNTIL'; cond: Expr; timeoutMs?: Expr; onTimeout?: Stmt[] }
  | { op: 'DEVICE'; device: string; action: string; args: Record<string, Expr>; mode: 'sync' | 'async' }
  | { op: 'WAIT_DEVICE'; device: string }
  | { op: 'DEVICE_RESET'; device: string }
  | { op: 'SIGNAL_SET'; signal: string; value: Expr }
  | { op: 'SIGNAL_PULSE'; signal: string; ms: Expr }
  | { op: 'LOG'; level: 'info' | 'warn' | 'error'; message: Expr }
  | { op: 'STOP_PROGRAM' }
  | { op: 'TIMER'; action: 'start' | 'reset'; name: string }
  | { op: 'TASK_START'; name: string } | { op: 'TASK_STOP'; name: string }
  | { op: 'TASK_WAIT'; name: string; timeoutMs?: Expr } | { op: 'TASK_WAIT_ALL' }
  | { op: 'PARALLEL'; branches: Stmt[][] }
);
export interface ProcDef { name: string; params: string[]; returns: boolean; body: Stmt[]; blockId: string }
export type EventTrigger = { type: 'start' } | { type: 'signal'; signal: string; edge: 'rising' | 'falling' | 'change' };
export interface IrProgram {
  schemaVersion: 2; id: string; name: string;
  globals: string[]; main: Stmt[]; mainBlockId: string;
  procedures: ProcDef[];
  tasks: { name: string; blockId: string; body: Stmt[] }[];
  events: { id: string; name: string; blockId: string; trigger: EventTrigger; body: Stmt[] }[];
}
const OPS = new Set(['NOP', 'SET', 'IF', 'WHILE', 'REPEAT', 'FOR', 'FOREACH', 'BREAK', 'CONTINUE', 'RETURN', 'CALL', 'DELAY', 'WAIT_UNTIL', 'DEVICE', 'WAIT_DEVICE', 'DEVICE_RESET', 'SIGNAL_SET', 'SIGNAL_PULSE', 'LOG', 'STOP_PROGRAM', 'TIMER', 'TASK_START', 'TASK_STOP', 'TASK_WAIT', 'TASK_WAIT_ALL', 'PARALLEL']);
/** Structural validation of an IR document (e.g. imported JSON). Returns problems; empty = valid. */
export function validateIr(p: unknown): string[] {
  const errs: string[] = []; const prog = p as Partial<IrProgram>;
  if (!prog || prog.schemaVersion !== 2) return ['schemaVersion phải bằng 2'];
  const walk = (list: unknown, path: string) => {
    if (!Array.isArray(list)) { errs.push(`${path}: phải là mảng`); return; }
    list.forEach((s: Stmt, i) => {
      const at = `${path}[${i}]`;
      if (!s || typeof s.id !== 'string' || typeof s.blockId !== 'string') errs.push(`${at}: thiếu id/blockId`);
      else if (!OPS.has(s.op)) errs.push(`${at}: opcode lạ "${s.op}"`);
      else {
        if ('body' in s) walk(s.body, at + '.body');
        if (s.op === 'IF') { s.branches.forEach((b, k) => walk(b.body, `${at}.branches[${k}]`)); if (s.else) walk(s.else, at + '.else'); }
        if (s.op === 'PARALLEL') s.branches.forEach((b, k) => walk(b, `${at}.branches[${k}]`));
        if (s.op === 'WAIT_UNTIL' && s.onTimeout) walk(s.onTimeout, at + '.onTimeout');
      }
    });
  };
  walk(prog.main, 'main'); (prog.procedures ?? []).forEach((pr, i) => walk(pr.body, `procedures[${i}]`)); (prog.tasks ?? []).forEach((t, i) => walk(t.body, `tasks[${i}]`)); (prog.events ?? []).forEach((e, i) => walk(e.body, `events[${i}]`));
  return errs;
}
