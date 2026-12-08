import type { DeviceDefinition } from '@iss/device-engine';
import type { BinOp, Expr, FnName, IrProgram, ProcDef, Stmt, Value, ValueType } from './ir2';
import { BlockRegistry, deviceKey, type ActionBlockSpec, type CompilerHelpers } from './registry';

export interface JBlock { type: string; id: string; fields?: Record<string, unknown>; inputs?: Record<string, { block?: JBlock; shadow?: JBlock }>; next?: { block?: JBlock }; extraState?: Record<string, unknown>; enabled?: boolean; collapsed?: boolean }
export interface JWorkspace { blocks?: { blocks?: JBlock[] }; variables?: { name: string; id: string; type?: string }[] }
export interface Diagnostic { blockId: string; severity: 'error' | 'warning'; message: string }
export interface DeviceInfo { id: string; name: string; def: DeviceDefinition }
export interface SignalInfo { name: string; writable: boolean; direction: 'in' | 'out'; type: 'bool' | 'number'; owner: string; min?: number; max?: number }
export interface CompileContext {
  devices: Map<string, DeviceInfo>; signals: Map<string, SignalInfo>; points: Map<string, { name: string; deviceId: string }>; registry: BlockRegistry;
}
export interface CompileResult2 { program: IrProgram; diagnostics: Diagnostic[]; hasErrors: boolean; usedDevices: string[]; usedPoints: string[]; usedSignals: string[] }

export const ISS = {
  START: 'iss_start', ON_START: 'iss_on_start', TASK: 'iss_task', ON_SIGNAL: 'iss_on_signal', STOP: 'iss_stop', LOG: 'iss_log', COMMENT: 'iss_comment',
  POINT: 'iss_point', CART: 'iss_cart', JOINT: 'iss_joint', POS_GET: 'iss_pos_get', POS_SET: 'iss_pos_set', POS_OFFSET: 'iss_pos_offset', CUR_POS: 'iss_cur_pos',
  DELAY: 'iss_delay', TIMER: 'iss_timer', TIMER_GET: 'iss_timer_get', WAIT_UNTIL: 'iss_wait_until', WAIT_TIMEOUT: 'iss_wait_timeout',
  SIG_GET: 'iss_sig_get', DO_SET: 'iss_do_set', AO_SET: 'iss_ao_set', DO_PULSE: 'iss_do_pulse', WAIT_SIG: 'iss_wait_sig',
  TASK_START: 'iss_task_start', TASK_STOP: 'iss_task_stop', TASK_WAIT: 'iss_task_wait', WAIT_ALL: 'iss_wait_all', PARALLEL: 'iss_parallel',
  DEV_STATE: 'iss_dev_state', DEV_WAIT: 'iss_dev_wait', DEV_RESET: 'iss_dev_reset',
} as const;
const HATS: string[] = [ISS.START, ISS.ON_START, ISS.TASK, ISS.ON_SIGNAL, 'procedures_defnoreturn', 'procedures_defreturn'];
type T = ValueType | 'position';
type DOmit<U, K extends string> = U extends unknown ? Omit<U, K> : never;
interface E { e: Expr; t: T }

const fv = (b: JBlock, n: string): unknown => { const f = b.fields?.[n]; return f && typeof f === 'object' && 'id' in (f as object) ? (f as { id: string }).id : f; };
const lit = (v: Value, blockId?: string): Expr => ({ k: 'lit', v, b: blockId });

export function compileWorkspace(ws: JWorkspace, cx: CompileContext, programId = 'prog_main', name = 'Chương trình'): CompileResult2 {
  const diags: Diagnostic[] = []; let n = 0; const nid = () => `i${++n}`;
  const varName = new Map((ws.variables ?? []).map((v) => [v.id, v.name])); const assigned = new Set<string>(); const read = new Map<string, string>();
  const usedDevices = new Set<string>(), usedPoints = new Set<string>(), usedSignals = new Set<string>();
  const err = (blockId: string, message: string) => diags.push({ blockId, severity: 'error', message });
  const warn = (blockId: string, message: string) => diags.push({ blockId, severity: 'warning', message });
  let pending: Stmt[] = []; let noHoist = ''; let loopDepth = 0; let tmp = 0; let paramScope: string[] = [];
  const mk = (blockId: string, p: Record<string, unknown>): Stmt => ({ id: nid(), blockId, ...p }) as Stmt;

  const vname = (b: JBlock, f = 'VAR'): string => { const raw = b.fields?.[f]; const id = raw && typeof raw === 'object' ? (raw as { id: string }).id : String(raw ?? ''); return varName.get(id) ?? id; };
  const inp = (b: JBlock, name: string): JBlock | undefined => { const i = b.inputs?.[name]; return i?.block ?? i?.shadow; };
  const compat = (have: T, want: T): boolean => have === 'any' || want === 'any' || have === want || (want === 'position' && (have === 'cart' || have === 'joint')) || (have === 'position' && (want === 'cart' || want === 'joint'));
  const tn = (t: T) => ({ number: 'số', boolean: 'boolean', string: 'chuỗi', cart: 'tọa độ Cartesian', joint: 'tọa độ Joint', ref: 'tham chiếu', list: 'danh sách', any: 'bất kỳ', position: 'tọa độ' })[t];

  const need = (b: JBlock, input: string, want: T, what?: string): Expr => {
    const blk = inp(b, input);
    if (!blk) { err(b.id, `Thiếu tham số "${what ?? input}"`); return lit(0, b.id); }
    const r = expr(blk); if (!compat(r.t, want)) err(blk.id, `Sai kiểu dữ liệu: cần ${tn(want)}, nhận ${tn(r.t)}`);
    return r.e;
  };
  const opt = (b: JBlock, input: string, want: T): Expr | undefined => { const blk = inp(b, input); if (!blk) return undefined; const r = expr(blk); if (!compat(r.t, want)) err(blk.id, `Sai kiểu dữ liệu: cần ${tn(want)}, nhận ${tn(r.t)}`); return r.e; };

  // ---------- expressions ----------
  function expr(b: JBlock): E {
    const id = b.id; const m = (e: DOmit<Expr, 'b'>, t: T): E => ({ e: { ...e, b: id } as Expr, t });
    const f = (k: string) => fv(b, k);
    switch (b.type) {
      case 'math_number': return m({ k: 'lit', v: Number(f('NUM')) }, 'number');
      case 'text': return m({ k: 'lit', v: String(f('TEXT') ?? '') }, 'string');
      case 'logic_boolean': return m({ k: 'lit', v: f('BOOL') === 'TRUE' || f('BOOL') === true }, 'boolean');
      case 'math_constant': return m({ k: 'lit', v: f('CONSTANT') === 'E' ? Math.E : Math.PI }, 'number');
      case 'logic_negate': return m({ k: 'not', a: need(b, 'BOOL', 'boolean', 'NOT') }, 'boolean');
      case 'logic_compare': {
        const op = ({ EQ: '==', NEQ: '!=', LT: '<', LTE: '<=', GT: '>', GTE: '>=' } as Record<string, BinOp>)[String(f('OP'))] ?? '==';
        const A = inp(b, 'A'), B = inp(b, 'B'); if (!A || !B) { err(id, 'Thiếu toán hạng so sánh'); return m({ k: 'lit', v: false }, 'boolean'); }
        const a = expr(A), c = expr(B);
        if (op !== '==' && op !== '!=') { if (!compat(a.t, 'number')) err(A.id, `So sánh thứ tự cần số, nhận ${tn(a.t)}`); if (!compat(c.t, 'number')) err(B.id, `So sánh thứ tự cần số, nhận ${tn(c.t)}`); }
        else if (!compat(a.t, c.t) && !(a.t === 'position' || c.t === 'position')) err(id, `So sánh hai kiểu khác nhau: ${tn(a.t)} và ${tn(c.t)}`);
        return m({ k: 'bin', op, a: a.e, c: c.e }, 'boolean');
      }
      case 'logic_operation': return m({ k: 'bin', op: f('OP') === 'OR' ? 'or' : 'and', a: need(b, 'A', 'boolean', 'A'), c: need(b, 'B', 'boolean', 'B') }, 'boolean');
      case 'math_arithmetic': return m({ k: 'bin', op: ({ ADD: '+', MINUS: '-', MULTIPLY: '*', DIVIDE: '/', POWER: '^' } as Record<string, BinOp>)[String(f('OP'))] ?? '+', a: need(b, 'A', 'number', 'A'), c: need(b, 'B', 'number', 'B') }, 'number');
      case 'math_single': { const op = String(f('OP')); const a = need(b, 'NUM', 'number'); if (op === 'POW10') return m({ k: 'bin', op: '^', a: lit(10), c: a }, 'number'); return m({ k: 'fn', fn: ({ ROOT: 'sqrt', ABS: 'abs', NEG: 'neg', LN: 'ln', LOG10: 'log10', EXP: 'exp' } as Record<string, FnName>)[op] ?? 'abs', args: [a] }, 'number'); }
      case 'math_trig': return m({ k: 'fn', fn: ({ SIN: 'sin', COS: 'cos', TAN: 'tan', ASIN: 'asin', ACOS: 'acos', ATAN: 'atan' } as Record<string, FnName>)[String(f('OP'))] ?? 'sin', args: [need(b, 'NUM', 'number')] }, 'number');
      case 'math_round': return m({ k: 'fn', fn: ({ ROUND: 'round', ROUNDUP: 'ceil', ROUNDDOWN: 'floor' } as Record<string, FnName>)[String(f('OP'))] ?? 'round', args: [need(b, 'NUM', 'number')] }, 'number');
      case 'math_constrain': return m({ k: 'fn', fn: 'constrain', args: [need(b, 'VALUE', 'number'), need(b, 'LOW', 'number'), need(b, 'HIGH', 'number')] }, 'number');
      case 'math_modulo': return m({ k: 'bin', op: '%', a: need(b, 'DIVIDEND', 'number'), c: need(b, 'DIVISOR', 'number') }, 'number');
      case 'variables_get': { const nm = vname(b); read.set(nm, id); return m({ k: 'var', name: nm }, 'any'); }
      case 'lists_create_with': { const cnt = Number((b.extraState as { itemCount?: number } | undefined)?.itemCount ?? Object.keys(b.inputs ?? {}).length); const items: Expr[] = []; for (let i = 0; i < cnt; i++) items.push(need(b, `ADD${i}`, 'any', `phần tử ${i + 1}`)); return m({ k: 'fn', fn: 'list', args: items }, 'list'); }
      case 'lists_length': return m({ k: 'fn', fn: 'len', args: [need(b, 'VALUE', 'any')] }, 'number');
      case 'procedures_callreturn': {
        if (noHoist) { err(id, `Hàm có giá trị trả về không dùng được trong ${noHoist}; hãy gán kết quả vào biến trước`); return m({ k: 'lit', v: 0 }, 'any'); }
        const tmpName = `__ret${++tmp}`; pending.push(callStmt(b, tmpName)); return m({ k: 'var', name: tmpName }, 'any');
      }
      case ISS.POINT: {
        const pid = String(f('POINT') ?? ''); usedPoints.add(pid);
        if (!pid) { err(id, 'Chưa chọn điểm tọa độ'); return m({ k: 'lit', v: 0 }, 'cart'); }
        if (!cx.points.has(pid)) err(id, `Điểm "${pid}" không còn tồn tại (đã bị xóa?)`);
        return m({ k: 'point', id: pid }, 'cart');
      }
      case ISS.CART: return m({ k: 'fn', fn: 'cart', args: ['X', 'Y', 'Z', 'R'].map((k) => need(b, k, 'number', k)) }, 'cart');
      case ISS.JOINT: return m({ k: 'fn', fn: 'joint', args: ['J1', 'J2', 'J3', 'J4'].map((k) => need(b, k, 'number', k)) }, 'joint');
      case ISS.POS_GET: { const comp = String(f('COMP')); return m({ k: 'fn', fn: 'posGet', args: [need(b, 'POSE', 'position', 'tọa độ'), lit(compIndex(comp))] }, 'number'); }
      case ISS.POS_SET: return m({ k: 'fn', fn: 'posSet', args: [need(b, 'POSE', 'position', 'tọa độ'), lit(compIndex(String(f('COMP')))), need(b, 'VALUE', 'number', 'giá trị')] }, 'position');
      case ISS.POS_OFFSET: return m({ k: 'fn', fn: 'posOffset', args: [need(b, 'POSE', 'cart', 'tọa độ'), ...['DX', 'DY', 'DZ', 'DR'].map((k) => need(b, k, 'number', k))] }, 'cart');
      case ISS.CUR_POS: {
        const dev = devRef(b, 'ROBOT'); const kind = String(f('KIND')) === 'joint';
        const keys = kind ? ['j1', 'j2', 'j3', 'j4'] : ['x', 'y', 'z', 'r'];
        return m({ k: 'fn', fn: kind ? 'joint' : 'cart', args: keys.map((k) => ({ k: 'state', device: dev, key: k, b: id }) as Expr) }, kind ? 'joint' : 'cart');
      }
      case ISS.TIMER_GET: return m({ k: 'timer', name: String(f('NAME') ?? 'T1') }, 'number');
      case ISS.SIG_GET: { const sid = String(f('SIGNAL') ?? ''); const s = sigRef(b, sid); return m({ k: 'signal', id: sid }, s ? (s.type === 'bool' ? 'boolean' : 'number') : 'any'); }
      case ISS.DEV_STATE: { const dev = devRef(b, 'DEVICE'); const key = String(f('STATE') ?? ''); const sd = cx.devices.get(dev)?.def.states.find((s) => s.id === key); if (cx.devices.has(dev) && !sd) err(id, `Thiết bị không có trạng thái "${key}"`); return m({ k: 'state', device: dev, key }, sd ? sd.type : 'any'); }
      default: {
        const g = cx.registry.getDevice(b.type);
        if (g?.kind === 'state') { const dev = devRef(b, 'DEVICE'); checkKey(b, dev, g.key); return m({ k: 'state', device: dev, key: g.state }, g.valueType); }
        const c = cx.registry.getCustom(b.type);
        if (c && c.kind === 'value') { const r = c.compile(b, helpers); return Array.isArray(r) ? m({ k: 'lit', v: 0 }, 'any') : { e: { ...r, b: id }, t: 'any' }; }
        err(id, isDevBlock(b.type) ? `Khối thiết bị "${b.type}" không còn thiết bị tương ứng (thiết bị đã bị xóa hoặc đổi loại) — block không được chuyển sang thiết bị khác` : `Khối "${b.type}" không được hỗ trợ trong biểu thức`); return m({ k: 'lit', v: 0 }, 'any');
      }
    }
  }
  const isDevBlock = (t: string) => /^(dev|state|wait)./.test(t);
  const compIndex = (c: string): number => (c.startsWith('J') ? Number(c.slice(1)) - 1 : ['X', 'Y', 'Z', 'R'].indexOf(c));
  function devRef(b: JBlock, field: string): string {
    const id = String(fv(b, field) ?? '');
    if (!id) { err(b.id, 'Chưa chọn thiết bị'); return ''; }
    usedDevices.add(id); if (!cx.devices.has(id)) err(b.id, `Thiết bị "${id}" không còn tồn tại (đã bị xóa?) — block không được chuyển sang thiết bị khác`);
    return id;
  }
  function sigRef(b: JBlock, sid: string): SignalInfo | undefined {
    if (!sid) { err(b.id, 'Chưa chọn tín hiệu'); return undefined; }
    usedSignals.add(sid); const s = cx.signals.get(sid); if (!s) err(b.id, `Tín hiệu "${sid}" không tồn tại (thiết bị đã bị xóa hoặc đổi cấu hình)`); return s;
  }
  function checkKey(b: JBlock, dev: string, key: string): void { const d = cx.devices.get(dev); if (d && deviceKey(d.def) !== key) err(b.id, `Thiết bị "${d.name}" không thuộc loại phù hợp với khối này`); }

  // ---------- statements ----------
  function chain(first: JBlock | undefined): Stmt[] {
    const out: Stmt[] = [];
    for (let cur = first, guard = 0; cur && guard < 100000; cur = cur.next?.block, guard++) {
      if (cur.enabled === false) continue;
      pending = []; const s = stmt(cur); out.push(...pending, ...s); pending = [];
    }
    return out;
  }
  const body = (b: JBlock, input: string): Stmt[] => { const sv = pending; const r = chain(inp(b, input)); pending = sv; return r; };
  function callStmt(b: JBlock, result?: string): Stmt {
    const es = b.extraState as { name?: string; params?: string[] } | undefined; const pname = String(es?.name ?? fv(b, 'NAME') ?? '');
    const args: Expr[] = []; const count = es?.params?.length ?? 0; for (let i = 0; i < count; i++) args.push(need(b, `ARG${i}`, 'any', `đối số ${i + 1}`));
    return mk(b.id, { op: 'CALL', proc: pname, args, result });
  }
  function stmt(b: JBlock): Stmt[] {
    const id = b.id; const f = (k: string) => fv(b, k); const one = (p: Record<string, unknown>) => [mk(id, p)];
    switch (b.type) {
      case ISS.COMMENT: return one({ op: 'NOP' });
      case 'variables_set': { const nm = vname(b); assigned.add(nm); return one({ op: 'SET', name: nm, value: need(b, 'VALUE', 'any', 'giá trị') }); }
      case 'math_change': { const nm = vname(b); assigned.add(nm); read.set(nm, id); return one({ op: 'SET', name: nm, value: { k: 'bin', op: '+', a: { k: 'var', name: nm, b: id }, c: need(b, 'DELTA', 'number', 'giá trị'), b: id } }); }
      case 'controls_if': {
        const es = b.extraState as { elseIfCount?: number; hasElse?: boolean } | undefined; const branches: { cond: Expr; body: Stmt[] }[] = [];
        for (let i = 0; i <= (es?.elseIfCount ?? 0); i++) { const c = need(b, `IF${i}`, 'boolean', 'điều kiện'); branches.push({ cond: c, body: body(b, `DO${i}`) }); }
        return one({ op: 'IF', branches, else: es?.hasElse || b.inputs?.ELSE ? body(b, 'ELSE') : undefined });
      }
      case 'controls_repeat_ext': { const c = need(b, 'TIMES', 'number', 'số lần'); loopDepth++; const bd = body(b, 'DO'); loopDepth--; return one({ op: 'REPEAT', count: c, body: bd }); }
      case 'controls_whileUntil': {
        const sv = noHoist; noHoist = 'điều kiện vòng lặp'; let c = need(b, 'BOOL', 'boolean', 'điều kiện'); noHoist = sv; if (f('MODE') === 'UNTIL') c = { k: 'not', a: c, b: id };
        loopDepth++; const bd = body(b, 'DO'); loopDepth--; return one({ op: 'WHILE', cond: c, body: bd });
      }
      case 'controls_for': { const nm = vname(b); assigned.add(nm); const from = need(b, 'FROM', 'number', 'từ'), to = need(b, 'TO', 'number', 'đến'), by = need(b, 'BY', 'number', 'bước'); loopDepth++; const bd = body(b, 'DO'); loopDepth--; return one({ op: 'FOR', name: nm, from, to, by, body: bd }); }
      case 'controls_forEach': { const nm = vname(b); assigned.add(nm); const l = need(b, 'LIST', 'list', 'danh sách'); loopDepth++; const bd = body(b, 'DO'); loopDepth--; return one({ op: 'FOREACH', name: nm, list: l, body: bd }); }
      case 'controls_flow_statements': if (!loopDepth) err(id, 'Break/Continue phải nằm trong vòng lặp'); return one({ op: f('FLOW') === 'CONTINUE' ? 'CONTINUE' : 'BREAK' });
      case 'procedures_callnoreturn': return [callStmt(b)];
      case 'procedures_callreturn': { pending.push(callStmt(b, `__ret${++tmp}`)); return []; }
      case 'procedures_ifreturn': { const c = need(b, 'CONDITION', 'boolean', 'điều kiện'); const v = opt(b, 'VALUE', 'any'); return one({ op: 'IF', branches: [{ cond: c, body: [mk(id, { op: 'RETURN', value: v })] }] }); }
      case 'text_print': return one({ op: 'LOG', level: 'info', message: need(b, 'TEXT', 'any', 'nội dung') });
      case ISS.LOG: return one({ op: 'LOG', level: (['info', 'warn', 'error'].includes(String(f('LEVEL'))) ? f('LEVEL') : 'info') as 'info', message: need(b, 'MSG', 'any', 'nội dung') });
      case ISS.STOP: return one({ op: 'STOP_PROGRAM' });
      case ISS.DELAY: return one({ op: 'DELAY', ms: need(b, 'MS', 'number', 'thời gian (ms)') });
      case ISS.TIMER: return one({ op: 'TIMER', action: f('ACTION') === 'reset' ? 'reset' : 'start', name: String(f('NAME') ?? 'T1') });
      case ISS.WAIT_UNTIL: { const sv = noHoist; noHoist = 'điều kiện chờ'; const c = need(b, 'COND', 'boolean', 'điều kiện'); noHoist = sv; return one({ op: 'WAIT_UNTIL', cond: c }); }
      case ISS.WAIT_TIMEOUT: { const sv = noHoist; noHoist = 'điều kiện chờ'; const c = need(b, 'COND', 'boolean', 'điều kiện'); noHoist = sv; const ms = need(b, 'MS', 'number', 'timeout (ms)'); return one({ op: 'WAIT_UNTIL', cond: c, timeoutMs: ms, onTimeout: body(b, 'ON_TIMEOUT') }); }
      case ISS.DO_SET: case ISS.AO_SET: {
        const sid = String(f('SIGNAL') ?? ''); const s = sigRef(b, sid); const isAnalog = b.type === ISS.AO_SET;
        if (s && !s.writable) err(id, `Tín hiệu "${s.name}" không cho phép chương trình ghi`);
        if (s && isAnalog && s.type !== 'number') err(id, `"${s.name}" không phải tín hiệu analog`); if (s && !isAnalog && s.type !== 'bool') err(id, `"${s.name}" không phải tín hiệu digital`);
        const v: Expr = isAnalog ? need(b, 'VALUE', 'number', 'giá trị') : (b.inputs?.VALUE ? need(b, 'VALUE', 'boolean', 'giá trị') : lit(f('VALUE') === 'ON' || f('VALUE') === 'TRUE', id));
        if (s && isAnalog && v.k === 'lit' && typeof v.v === 'number' && ((s.min !== undefined && v.v < s.min) || (s.max !== undefined && v.v > s.max))) err(id, `Giá trị ${v.v} ngoài giới hạn [${s.min ?? '-∞'}, ${s.max ?? '∞'}] của "${s.name}"`);
        return one({ op: 'SIGNAL_SET', signal: sid, value: v });
      }
      case ISS.DO_PULSE: { const sid = String(f('SIGNAL') ?? ''); const s = sigRef(b, sid); if (s && !s.writable) err(id, `Tín hiệu "${s.name}" không cho phép chương trình ghi`); return one({ op: 'SIGNAL_PULSE', signal: sid, ms: need(b, 'MS', 'number', 'độ rộng xung (ms)') }); }
      case ISS.WAIT_SIG: {
        const sid = String(f('SIGNAL') ?? ''); const s = sigRef(b, sid); const mode = String(f('STATE'));
        if (mode === 'CHANGE') { const t = `__wc${++tmp}`; assigned.add(t); return [mk(id, { op: 'SET', name: t, value: { k: 'signal', id: sid, b: id } }), mk(id, { op: 'WAIT_UNTIL', cond: { k: 'bin', op: '!=', a: { k: 'signal', id: sid, b: id }, c: { k: 'var', name: t, b: id }, b: id } })]; }
        const want: Value = s?.type === 'number' ? Number(f('VALUE') ?? 1) : mode === 'ON';
        return one({ op: 'WAIT_UNTIL', cond: { k: 'bin', op: '==', a: { k: 'signal', id: sid, b: id }, c: lit(want, id), b: id } });
      }
      case ISS.TASK_START: return one({ op: 'TASK_START', name: String(f('NAME') ?? '') });
      case ISS.TASK_STOP: return one({ op: 'TASK_STOP', name: String(f('NAME') ?? '') });
      case ISS.TASK_WAIT: { const to = opt(b, 'MS', 'number'); return one({ op: 'TASK_WAIT', name: String(f('NAME') ?? ''), timeoutMs: to }); }
      case ISS.WAIT_ALL: return one({ op: 'TASK_WAIT_ALL' });
      case ISS.PARALLEL: return one({ op: 'PARALLEL', branches: [body(b, 'B0'), body(b, 'B1')] });
      case ISS.DEV_WAIT: return one({ op: 'WAIT_DEVICE', device: devRef(b, 'DEVICE') });
      case ISS.DEV_RESET: return one({ op: 'DEVICE_RESET', device: devRef(b, 'DEVICE') });
      default: {
        const g = cx.registry.getDevice(b.type);
        if (g?.kind === 'action') return one(deviceAction(b, g));
        if (g?.kind === 'waitState') {
          const dev = devRef(b, 'DEVICE'); checkKey(b, dev, g.key); const want = f('VALUE') !== 'OFF';
          return one({ op: 'WAIT_UNTIL', cond: { k: 'bin', op: '==', a: { k: 'state', device: dev, key: g.state, b: id }, c: lit(want, id), b: id } });
        }
        const c = cx.registry.getCustom(b.type);
        if (c && c.kind === 'statement') { const r = c.compile(b, helpers); return Array.isArray(r) ? r : []; }
        if (HATS.includes(b.type)) { err(id, 'Khối mở đầu chỉ được đặt ở cấp cao nhất'); return []; }
        err(id, isDevBlock(b.type) ? `Khối thiết bị "${b.type}" không còn thiết bị tương ứng (thiết bị đã bị xóa hoặc đổi loại) — block không được chuyển sang thiết bị khác` : `Khối "${b.type}" không được hỗ trợ`); return [];
      }
    }
  }
  function deviceAction(b: JBlock, g: ActionBlockSpec): Record<string, unknown> {
    const id = b.id; const dev = devRef(b, 'DEVICE'); const info = cx.devices.get(dev);
    const args: Record<string, Expr> = {};
    if (info) {
      checkKey(b, dev, g.key);
      if (!info.def.actions.some((a) => a.id === g.action)) err(id, `Thiết bị "${info.name}" không hỗ trợ hành động "${g.action}"`);
    }
    for (const p of g.params) {
      const blk = inp(b, `P_${p.name}`);
      if (!blk) { if (p.default === undefined) err(id, `Thiếu tham số "${p.label}"`); else args[p.name] = lit(p.default, id); continue; }
      const r = expr(blk); const want: T = p.type === 'position' ? 'position' : p.type;
      if (!compat(r.t, want)) err(blk.id, `Tham số "${p.label}" cần ${tn(want)}, nhận ${tn(r.t)}`);
      if (p.type === 'number' && r.e.k === 'lit' && typeof r.e.v === 'number' && ((p.min !== undefined && r.e.v < p.min) || (p.max !== undefined && r.e.v > p.max))) err(blk.id, `Tham số "${p.label}" = ${r.e.v} ngoài giới hạn [${p.min ?? '-∞'}, ${p.max ?? '∞'}]${p.unit ? ' ' + p.unit : ''}`);
      if (p.type === 'position' && r.e.k === 'point') { const pt = cx.points.get(r.e.id); if (pt && pt.deviceId !== dev) err(blk.id, `Điểm "${pt.name}" thuộc robot khác`); }
      args[p.name] = r.e;
    }
    const waitField = fv(b, 'WAIT'); const sync = waitField === undefined ? !g.defaultAsync : waitField === true || waitField === 'TRUE';
    return { op: 'DEVICE', device: dev, action: g.action, args, mode: sync ? 'sync' : 'async' };
  }
  const helpers: CompilerHelpers = {
    expr: (b, i) => { const blk = inp(b as JBlock, i); return blk ? expr(blk).e : lit(0); }, stmts: (b, i) => body(b as JBlock, i), field: (b, nme) => fv(b as JBlock, nme),
    mk: (id, p) => mk(id, p), error: (id, m) => err(id, m),
  };

  // ---------- top level ----------
  const tops = (ws.blocks?.blocks ?? []).filter((b) => b.enabled !== false);
  const prog: IrProgram = { schemaVersion: 2, id: programId, name, globals: [], main: [], mainBlockId: '', procedures: [], tasks: [], events: [] };
  const starts = tops.filter((b) => b.type === ISS.START);
  if (starts.length === 0) err('', 'Thiếu khối "Start Program" (điểm bắt đầu của chương trình)');
  if (starts.length > 1) starts.slice(1).forEach((b) => err(b.id, 'Chỉ được có một khối Start Program'));
  const taskNames = new Set<string>(); const procNames = new Set<string>();
  for (const b of tops) {
    switch (b.type) {
      case ISS.START: if (b === starts[0]) { prog.mainBlockId = b.id; prog.main = chain(b.next?.block); } break;
      case ISS.ON_START: prog.events.push({ id: b.id, name: 'On Program Start', blockId: b.id, trigger: { type: 'start' }, body: chain(b.next?.block) }); break;
      case ISS.TASK: { const nm = String(fv(b, 'NAME') ?? ''); if (!nm) err(b.id, 'Tác vụ chưa có tên'); if (taskNames.has(nm)) err(b.id, `Trùng tên tác vụ "${nm}"`); taskNames.add(nm); prog.tasks.push({ name: nm, blockId: b.id, body: chain(b.next?.block) }); break; }
      case ISS.ON_SIGNAL: {
        const sid = String(fv(b, 'SIGNAL') ?? ''); const s = sigRef(b, sid); const edge = String(fv(b, 'EDGE') ?? 'rising') as 'rising' | 'falling' | 'change';
        if (s && s.type !== 'bool') err(b.id, `Sự kiện cạnh chỉ áp dụng cho tín hiệu boolean ("${s.name}")`);
        prog.events.push({ id: b.id, name: `${s?.name ?? sid} ${edge === 'rising' ? '↑' : edge === 'falling' ? '↓' : '↕'}`, blockId: b.id, trigger: { type: 'signal', signal: sid, edge }, body: chain(b.next?.block) }); break;
      }
      case 'procedures_defnoreturn': case 'procedures_defreturn': {
        const es = b.extraState as { params?: { name: string }[] } | undefined; const nm = String(fv(b, 'NAME') ?? ''); const params = (es?.params ?? []).map((p) => p.name);
        if (procNames.has(nm)) err(b.id, `Trùng tên hàm "${nm}"`); procNames.add(nm);
        paramScope = params; params.forEach((p) => assigned.add(p));
        const returns = b.type === 'procedures_defreturn'; const stmts = body(b, 'STACK');
        if (returns) { pending = []; const rv = need(b, 'RETURN', 'any', 'giá trị trả về'); stmts.push(...pending, mk(b.id, { op: 'RETURN', value: rv })); pending = []; }
        const pd: ProcDef = { name: nm, params, returns, body: stmts, blockId: b.id }; prog.procedures.push(pd); paramScope = []; break;
      }
      case ISS.COMMENT: break;
      default: warn(b.id, 'Khối không nằm trong chương trình nào (bị tách rời khỏi điểm bắt đầu) — sẽ không được thực thi');
    }
  }
  void paramScope;
  // cross checks that need the full program
  const walkStmts = (list: Stmt[], fn: (s: Stmt) => void) => { for (const s of list) { fn(s); if ('body' in s) walkStmts(s.body, fn); if (s.op === 'IF') { s.branches.forEach((br) => walkStmts(br.body, fn)); if (s.else) walkStmts(s.else, fn); } if (s.op === 'PARALLEL') s.branches.forEach((br) => walkStmts(br, fn)); if (s.op === 'WAIT_UNTIL' && s.onTimeout) walkStmts(s.onTimeout, fn); } };
  const all: Stmt[][] = [prog.main, ...prog.procedures.map((p) => p.body), ...prog.tasks.map((t) => t.body), ...prog.events.map((e) => e.body)];
  for (const l of all) walkStmts(l, (s) => {
    if (s.op === 'CALL') { const p = prog.procedures.find((x) => x.name === s.proc); if (!p) err(s.blockId, `Hàm "${s.proc}" không tồn tại`); else if (p.params.length !== s.args.length) err(s.blockId, `Hàm "${s.proc}" cần ${p.params.length} tham số`); else if (s.result && !p.returns) err(s.blockId, `Hàm "${s.proc}" không trả về giá trị`); }
    if (s.op === 'TASK_START' || s.op === 'TASK_STOP' || s.op === 'TASK_WAIT') { if (!prog.tasks.some((t) => t.name === s.name)) err(s.blockId, `Tác vụ "${s.name}" không tồn tại (cần khối "Task" có cùng tên)`); }
  });
  for (const [nm, bid] of read) if (!assigned.has(nm) && !nm.startsWith('__ret')) warn(bid, `Biến "${nm}" được đọc nhưng chưa bao giờ được gán giá trị`);
  prog.globals = [...assigned].filter((v) => !prog.procedures.some((p) => p.params.includes(v)));
  return { program: prog, diagnostics: diags, hasErrors: diags.some((d) => d.severity === 'error'), usedDevices: [...usedDevices], usedPoints: [...usedPoints], usedSignals: [...usedSignals] };
}
