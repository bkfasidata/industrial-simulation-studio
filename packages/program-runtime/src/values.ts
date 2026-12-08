import type { BinOp, Expr, FnName, Value, ValueType } from './ir2';

export class RuntimeError extends Error { constructor(message: string, public blockId?: string) { super(message); } }
export const typeOf = (v: unknown): ValueType => {
  if (typeof v === 'number') return 'number'; if (typeof v === 'boolean') return 'boolean'; if (typeof v === 'string') return 'string';
  if (Array.isArray(v)) return 'list';
  if (v && typeof v === 'object') { const t = (v as { t?: string }).t; if (t === 'cart') return 'cart'; if (t === 'joint') return 'joint'; if (t === 'ref') return 'ref'; }
  return 'any';
};
export const fmt = (v: Value | undefined): string => {
  if (v === undefined) return '(chưa gán)'; if (typeof v === 'number') return String(Number(v.toFixed(4))); if (typeof v === 'boolean') return v ? 'ON' : 'OFF'; if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(fmt).join(', ') + ']';
  if (v.t === 'ref') return `@${v.id}`; return `${v.t === 'cart' ? 'XYZR' : 'J'}(${v.v.map((n) => Number(n.toFixed(2))).join(', ')})`;
};
const num = (v: Value | undefined, what: string, b?: string): number => { if (typeof v !== 'number' || Number.isNaN(v)) throw new RuntimeError(`${what} phải là số, nhận ${typeOf(v)} (${fmt(v)})`, b); return v; };
const eq = (a: Value, b: Value): boolean => JSON.stringify(a) === JSON.stringify(b);
const pose = (v: Value | undefined, b?: string): Extract<Value, { t: string }> & { t: 'cart' | 'joint' } => { const t = typeOf(v); if (t !== 'cart' && t !== 'joint') throw new RuntimeError(`Cần giá trị tọa độ (Cartesian/Joint), nhận ${t}`, b); return v as never; };

export interface EvalCtx {
  lookup(name: string): Value | undefined;
  point(id: string): Value | undefined;
  signal(id: string): number | boolean | undefined;
  state(device: string, key: string): Value | undefined;
  timer(name: string): number;
  now(): number;
}
export function evalExpr(e: Expr, cx: EvalCtx): Value {
  const b = e.b;
  switch (e.k) {
    case 'lit': return e.v;
    case 'var': { const v = cx.lookup(e.name); if (v === undefined) throw new RuntimeError(`Biến "${e.name}" chưa được gán giá trị`, b); return v; }
    case 'not': { const a = evalExpr(e.a, cx); if (typeof a !== 'boolean') throw new RuntimeError(`NOT cần giá trị boolean, nhận ${typeOf(a)}`, b); return !a; }
    case 'point': { const v = cx.point(e.id); if (v === undefined) throw new RuntimeError(`Điểm "${e.id}" không tồn tại`, b); return v; }
    case 'signal': { const v = cx.signal(e.id); if (v === undefined) throw new RuntimeError(`Tín hiệu "${e.id}" không tồn tại`, b); return v; }
    case 'state': { const v = cx.state(e.device, e.key); if (v === undefined) throw new RuntimeError(`Thiết bị "${e.device}" không có trạng thái "${e.key}"`, b); return v; }
    case 'timer': return cx.timer(e.name);
    case 'now': return cx.now();
    case 'bin': {
      if (e.op === 'and' || e.op === 'or') { // short-circuit
        const a = evalExpr(e.a, cx); if (typeof a !== 'boolean') throw new RuntimeError(`${e.op.toUpperCase()} cần boolean, nhận ${typeOf(a)}`, b);
        if (e.op === 'and' ? !a : a) return a; const c = evalExpr(e.c, cx); if (typeof c !== 'boolean') throw new RuntimeError(`${e.op.toUpperCase()} cần boolean, nhận ${typeOf(c)}`, b); return c;
      }
      const a = evalExpr(e.a, cx), c = evalExpr(e.c, cx);
      if (e.op === '==') return eq(a, c); if (e.op === '!=') return !eq(a, c);
      const x = num(a, `Toán hạng trái của ${e.op}`, b), y = num(c, `Toán hạng phải của ${e.op}`, b);
      return arith(e.op, x, y, b);
    }
    case 'fn': return callFn(e.fn, e.args.map((a) => evalExpr(a, cx)), b);
  }
}
function arith(op: BinOp, x: number, y: number, b?: string): Value {
  switch (op) {
    case '+': return x + y; case '-': return x - y; case '*': return x * y;
    case '/': if (y === 0) throw new RuntimeError('Chia cho 0', b); return x / y;
    case '%': if (y === 0) throw new RuntimeError('Chia lấy dư cho 0', b); return x % y;
    case '^': return x ** y; case '<': return x < y; case '<=': return x <= y; case '>': return x > y; case '>=': return x >= y;
    default: throw new RuntimeError(`Toán tử không hỗ trợ ${op}`, b);
  }
}
function callFn(fn: FnName, a: Value[], b?: string): Value {
  const n = (i: number) => num(a[i], `Tham số ${i + 1} của ${fn}`, b);
  const D = Math.PI / 180;
  switch (fn) {
    case 'abs': return Math.abs(n(0)); case 'neg': return -n(0); case 'round': return Math.round(n(0)); case 'floor': return Math.floor(n(0)); case 'ceil': return Math.ceil(n(0));
    case 'sqrt': if (n(0) < 0) throw new RuntimeError('Căn bậc hai của số âm', b); return Math.sqrt(n(0));
    case 'ln': if (n(0) <= 0) throw new RuntimeError('ln của số không dương', b); return Math.log(n(0));
    case 'log10': if (n(0) <= 0) throw new RuntimeError('log10 của số không dương', b); return Math.log10(n(0));
    case 'exp': return Math.exp(n(0));
    case 'sin': return Math.sin(n(0) * D); case 'cos': return Math.cos(n(0) * D); case 'tan': return Math.tan(n(0) * D);
    case 'asin': return Math.asin(n(0)) / D; case 'acos': return Math.acos(n(0)) / D; case 'atan': return Math.atan(n(0)) / D; case 'atan2': return Math.atan2(n(0), n(1)) / D;
    case 'min': return Math.min(n(0), n(1)); case 'max': return Math.max(n(0), n(1));
    case 'constrain': return Math.min(Math.max(n(0), n(1)), n(2));
    case 'list': return a;
    case 'len': { const l = a[0]; if (Array.isArray(l)) return l.length; if (typeof l === 'string') return l.length; throw new RuntimeError('len cần danh sách hoặc chuỗi', b); }
    case 'listGet': { const l = a[0]; const i = n(1); if (!Array.isArray(l)) throw new RuntimeError('Cần danh sách', b); if (!Number.isInteger(i) || i < 1 || i > l.length) throw new RuntimeError(`Chỉ số ${i} ngoài danh sách (1..${l.length})`, b); return l[i - 1]!; }
    case 'cart': return { t: 'cart', v: [n(0), n(1), n(2), n(3)] };
    case 'joint': return { t: 'joint', v: [n(0), n(1), n(2), n(3)] };
    case 'posGet': { const p = pose(a[0], b); const i = n(1); if (!Number.isInteger(i) || i < 0 || i >= p.v.length) throw new RuntimeError(`Chỉ số thành phần ${i} không hợp lệ`, b); return p.v[i]!; }
    case 'posSet': { const p = pose(a[0], b); const i = n(1); if (!Number.isInteger(i) || i < 0 || i >= p.v.length) throw new RuntimeError(`Chỉ số thành phần ${i} không hợp lệ`, b); const v = [...p.v]; v[i] = n(2); return { t: p.t, v } as Value; }
    case 'posOffset': { const p = pose(a[0], b); if (p.t !== 'cart') throw new RuntimeError('Offset chỉ áp dụng cho tọa độ Cartesian', b); return { t: 'cart', v: [p.v[0]! + n(1), p.v[1]! + n(2), p.v[2]! + n(3), p.v[3]! + n(4)] }; }
  }
}
/** Human-readable rendering of a wait condition for the debugger ("Đang chờ DI1 = ON"). */
export function describeExpr(e: Expr, label: { signal(id: string): string; device(id: string): string }): string {
  switch (e.k) {
    case 'lit': return fmt(e.v); case 'var': return e.name; case 'point': return `điểm ${e.id}`; case 'timer': return `timer ${e.name}`; case 'now': return 'thời gian mô phỏng';
    case 'signal': return label.signal(e.id); case 'state': return `${label.device(e.device)}.${e.key}`; case 'not': return `NOT ${describeExpr(e.a, label)}`;
    case 'bin': return `${describeExpr(e.a, label)} ${e.op === 'and' ? 'AND' : e.op === 'or' ? 'OR' : e.op} ${describeExpr(e.c, label)}`;
    case 'fn': return `${e.fn}(${e.args.map((x) => describeExpr(x, label)).join(', ')})`;
  }
}
