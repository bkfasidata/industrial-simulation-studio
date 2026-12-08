import { MG400_CONTROLLER_ORIGIN_IN_BASE as ORIGIN, MG400_FLANGE_BELOW_J4_MM as FLANGE } from '@iss/kinematics-engine';
import type { Expr, IrProgram, ProcDef, Stmt, Value } from './ir2';

/**
 * Offline programming — DOBOT MG400 postprocessor.
 * TARGET (single, documented): a Python 3 script using the OFFICIAL TCP/IP SDK `dobot_api.py`
 * (https://github.com/Dobot-Arm/TCP-IP-4Axis-Python, MIT): DobotApiDashboard (port 29999: DO, SpeedJ/SpeedL, AccJ/AccL …)
 * and DobotApiMove (port 30003: MovJ, MovL, JointMovJ, RelMovL, RelJointMovJ, Sync).
 * It is NOT the controller's internal script language and TCP command strings are never mixed into it.
 * FRAMES: simulator Cartesian poses (TCP, base_link) are converted to controller coordinates (User 0, Tool 0 = flange) using the
 * User Guide drawings. That conversion is UNVERIFIED; every export that contains a Cartesian move says so.
 * STATUS: generated offline, NOT verified on a real controller. EnableRobot() is deliberately left commented out.
 */
export interface PostPoint { name: string; joints: number[]; cartesian: number[]; deviceId: string }
export interface PostOptions {
  /** simulation device id that stands for the REAL robot */
  robotId: string; points: Map<string, PostPoint>; ip?: string;
  /** device names for messages */ deviceName?: (id: string) => string;
  /** Map a simulated device action to a real digital output: key `deviceId.action` */
  actionMap?: Record<string, { doIndex: number; value: 0 | 1 }>;
  /** simulated tool offset of the robot (TCP relative to the J4 origin, mm), used to find the flange for Cartesian moves */
  simTool?: [number, number, number];
  /** controller Tool/User index (0–9) to select; tool OFFSETS cannot be exported, they live in the controller */
  toolIndex?: number;
  /** signals fed by SIMULATED devices (sensor → DI…): reading them needs real wiring; reported as a warning */
  simWiredSignals?: Set<string>;
}
export interface PostIssue { blockId: string; message: string; severity: 'error' | 'warning' }
export interface PostResult { code: string; ok: boolean; issues: PostIssue[]; lineMap: Record<number, string>; status: 'unverified'; unsupportedBlocks: string[] }

const ident = (n: string, prefix = 'v_') => { const s = n.replace(/[^A-Za-z0-9_]/g, '_'); return `${prefix}${s}${s === n ? '' : '_' + (Array.from(n).reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 9973)}`; };
const pyStr = (s: string) => JSON.stringify(s);

export function exportDobotPython(ir: IrProgram, o: PostOptions): PostResult {
  const issues: PostIssue[] = []; const lines: { text: string; block?: string }[] = []; const used = { helpers: new Set<string>(), points: new Set<string>() }; let ind = 1;
  const err = (blockId: string, message: string) => issues.push({ blockId, message, severity: 'error' });
  const warn = (blockId: string, message: string) => issues.push({ blockId, message, severity: 'warning' });
  const emit = (text: string, block?: string) => lines.push({ text: '    '.repeat(ind) + text, block });
  const nm = o.deviceName ?? ((id: string) => id);

  const sigIndex = (sig: string, prefix: 'DO' | 'DI'): number | null => { const m = new RegExp(`^${o.robotId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.${prefix}(\\d+)$`).exec(sig); return m ? Number(m[1]) : null; };
  function ex(e: Expr, blk: string): string {
    const b = e.b ?? blk;
    switch (e.k) {
      case 'lit': return lit(e.v);
      case 'var': return ident(e.name);
      case 'not': return `(not ${ex(e.a, b)})`;
      case 'bin': { const op = e.op === '^' ? '**' : e.op; return `(${ex(e.a, b)} ${op} ${ex(e.c, b)})`; }
      case 'point': { const p = o.points.get(e.id); if (!p) { err(b, `Điểm "${e.id}" không tồn tại`); return 'None'; } used.points.add(e.id); return pName(e.id); }
      case 'timer': return `(time.time() - _timers.get(${pyStr(e.name)}, time.time()))`;
      case 'now': return '(time.time() - _t0)';
      case 'signal': { const di = sigIndex(e.id, 'DI'); if (di === null) { err(b, `Không đọc được tín hiệu "${e.id}": chỉ hỗ trợ DI của robot (DO không có lệnh đọc trong SDK)`); return 'None'; } if (o.simWiredSignals?.has(e.id)) warn(b, `DI${di} đang được nối với thiết bị MÔ PHỎNG; cần nối dây thật tương ứng trước khi chạy`); used.helpers.add('di'); return `_di(${di})`; }
      case 'state': err(b, `Không hỗ trợ đọc trạng thái "${e.key}" của "${nm(e.device)}" trên controller (cần GetPose()/GetAngle() với phản hồi chưa được xác minh)`); return 'None';
      case 'fn': return fn(e.fn, e.args.map((a) => ex(a, b)), b);
    }
  }
  const lit = (v: Value): string => (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : String(v)) : typeof v === 'boolean' ? (v ? 'True' : 'False') : typeof v === 'string' ? pyStr(v) : Array.isArray(v) ? `[${v.map(lit).join(', ')}]` : v.t === 'cart' ? `{"t": "cart", "v": [${v.v.join(', ')}]${v.j ? `, "j": [${v.j.join(', ')}]` : ''}}` : v.t === 'joint' ? `{"t": "joint", "v": [${v.v.join(', ')}]}` : 'None');
  const pName = (id: string) => ident(o.points.get(id)?.name ?? id, 'P_');
  function fn(f: string, a: string[], b: string): string {
    const m1 = (n: string) => `math.${n}(${a[0]})`; const D = (n: string) => `math.${n}(math.radians(${a[0]}))`;
    switch (f) {
      case 'abs': return `abs(${a[0]})`; case 'neg': return `(-${a[0]})`; case 'sqrt': return m1('sqrt'); case 'ln': return m1('log'); case 'log10': return m1('log10'); case 'exp': return m1('exp');
      case 'sin': return D('sin'); case 'cos': return D('cos'); case 'tan': return D('tan'); case 'asin': return `math.degrees(math.asin(${a[0]}))`; case 'acos': return `math.degrees(math.acos(${a[0]}))`; case 'atan': return `math.degrees(math.atan(${a[0]}))`; case 'atan2': return `math.degrees(math.atan2(${a[0]}, ${a[1]}))`;
      case 'round': return `round(${a[0]})`; case 'floor': return m1('floor'); case 'ceil': return m1('ceil'); case 'min': return `min(${a[0]}, ${a[1]})`; case 'max': return `max(${a[0]}, ${a[1]})`; case 'constrain': return `max(${a[1]}, min(${a[2]}, ${a[0]}))`;
      case 'len': return `len(${a[0]})`; case 'list': return `[${a.join(', ')}]`; case 'listGet': return `${a[0]}[int(${a[1]}) - 1]`;
      case 'cart': used.helpers.add('pose'); return `_cart(${a.join(', ')})`; case 'joint': used.helpers.add('pose'); return `_joint(${a.join(', ')})`;
      case 'posGet': return `${a[0]}["v"][int(${a[1]})]`; case 'posSet': used.helpers.add('pose'); return `_pos_set(${a.join(', ')})`; case 'posOffset': used.helpers.add('pose'); return `_pos_offset(${a.join(', ')})`;
    }
    err(b, `Hàm "${f}" chưa được hỗ trợ`); return 'None';
  }
  const poseArgs = (e: Expr | undefined, blk: string): string => (e ? ex(e, blk) : 'None');
  const unsupported = (s: Stmt, why: string) => { err(s.blockId, why); emit(`raise NotImplementedError(${pyStr(`[${s.blockId}] ${why}`)})`, s.blockId); };

  function body(list: Stmt[]): void { ind++; const n = lines.length; list.forEach(st); if (lines.length === n) emit('pass'); ind--; }
  function st(s: Stmt): void {
    const B = s.blockId;
    switch (s.op) {
      case 'NOP': emit('pass', B); return;
      case 'SET': emit(`${ident(s.name)} = ${ex(s.value, B)}`, B); return;
      case 'IF': s.branches.forEach((br, i) => { emit(`${i === 0 ? 'if' : 'elif'} ${ex(br.cond, B)}:`, B); body(br.body); }); if (s.else?.length) { emit('else:', B); body(s.else); } return;
      case 'WHILE': emit(`while ${ex(s.cond, B)}:`, B); body(s.body); return;
      case 'REPEAT': emit(`for _ in range(int(${ex(s.count, B)})):`, B); body(s.body); return;
      case 'FOR': used.helpers.add('frange'); emit(`for ${ident(s.name)} in _frange(${ex(s.from, B)}, ${ex(s.to, B)}, ${ex(s.by, B)}):`, B); body(s.body); return;
      case 'FOREACH': emit(`for ${ident(s.name)} in ${ex(s.list, B)}:`, B); body(s.body); return;
      case 'BREAK': emit('break', B); return; case 'CONTINUE': emit('continue', B); return;
      case 'RETURN': emit(s.value ? `return ${ex(s.value, B)}` : 'return', B); return;
      case 'CALL': emit(`${s.result ? ident(s.result) + ' = ' : ''}${ident(s.proc, 'fn_')}(${s.args.map((a) => ex(a, B)).join(', ')})`, B); return;
      case 'DELAY': emit(`time.sleep((${ex(s.ms, B)}) / 1000.0)`, B); return;
      case 'LOG': emit(`print(${ex(s.message, B)})`, B); return;
      case 'STOP_PROGRAM': emit('raise SystemExit(0)', B); return;
      case 'TIMER': emit(`_timers[${pyStr(s.name)}] = time.time()`, B); return;
      case 'WAIT_UNTIL': {
        if (s.timeoutMs) { emit(`_deadline = time.time() + (${ex(s.timeoutMs, B)}) / 1000.0`, B); emit(`while not ${ex(s.cond, B)}:`, B); ind++; emit('if time.time() > _deadline:', B); ind++; if (s.onTimeout?.length) { s.onTimeout.forEach(st); emit('break', B); } else emit(`raise TimeoutError(${pyStr(`[${B}] hết thời gian chờ`)})`, B); ind--; emit('time.sleep(0.01)', B); ind--; }
        else { emit(`while not ${ex(s.cond, B)}:`, B); ind++; emit('time.sleep(0.01)', B); ind--; } return;
      }
      case 'SIGNAL_SET': { const d = sigIndex(s.signal, 'DO'); if (d === null) { unsupported(s, `Tín hiệu "${s.signal}" không phải DO của robot thật — cần ánh xạ thiết bị thực tế`); return; } emit(`dashboard.DO(${d}, 1 if ${ex(s.value, B)} else 0)`, B); return; }
      case 'SIGNAL_PULSE': { const d = sigIndex(s.signal, 'DO'); if (d === null) { unsupported(s, `Tín hiệu "${s.signal}" không phải DO của robot thật`); return; } warn(B, 'Pulse trong mô phỏng không chặn; bản xuất dùng time.sleep (chặn) giữa hai lệnh DO'); emit(`dashboard.DO(${d}, 1)`, B); emit(`time.sleep((${ex(s.ms, B)}) / 1000.0)`, B); emit(`dashboard.DO(${d}, 0)`, B); return; }
      case 'WAIT_DEVICE': if (s.device === o.robotId) emit('move.Sync()', B); else unsupported(s, `Chờ thiết bị "${nm(s.device)}": không có tương ứng trên controller`); return;
      case 'DEVICE_RESET': unsupported(s, `Reset thiết bị "${nm(s.device)}" chỉ có trong mô phỏng`); return;
      case 'DEVICE': device(s); return;
      case 'TASK_START': case 'TASK_STOP': case 'TASK_WAIT': case 'TASK_WAIT_ALL': case 'PARALLEL': unsupported(s, 'Đa tác vụ / Parallel: ngữ nghĩa trên controller chưa được xác minh nên không xuất'); return;
    }
  }
  let noted = false;
  const cartesianNote = (blockId: string) => { if (noted) return; noted = true; warn(blockId, `Toạ độ Descartes được quy đổi sang hệ controller theo bản vẽ (gốc trên trục J1 ở cao độ J2 = [${ORIGIN.join(', ')}] mm, mặt bích ${FLANGE} mm dưới gốc J4, quy ước R giữ nguyên). CHƯA kiểm chứng: phải đối chiếu bằng GetPose() trước khi chạy`); };
  function device(s: Extract<Stmt, { op: 'DEVICE' }>): void {
    const B = s.blockId; const key = `${s.device}.${s.action}`; const mapped = o.actionMap?.[key];
    if (s.device !== o.robotId) {
      if (mapped) { emit(`dashboard.DO(${mapped.doIndex}, ${mapped.value})`, B); if (s.mode === 'sync') warn(B, `${nm(s.device)}.${s.action} → DO${mapped.doIndex}: thời gian hoàn tất thực tế phụ thuộc thiết bị thật (mô phỏng chờ hoàn tất; bản xuất không chờ)`); return; }
      unsupported(s, `Hành động "${s.action}" của "${nm(s.device)}" chỉ tồn tại trong mô phỏng — cần ánh xạ sang thiết bị/DO thực tế`); return;
    }
    const a = s.args; const sync = s.mode === 'sync' ? ['move.Sync()'] : [];
    const targetJ = () => { const t = a.target; if (t?.k === 'point') { const p = o.points.get(t.id); if (p && p.joints.length === 4) { used.points.add(t.id); return `move.JointMovJ(*${pName(t.id)}["j"])`; } } cartesianNote(B); return `_movj(${poseArgs(t, B)}, move)`; };
    switch (s.action) {
      case 'moveJ': used.helpers.add('movj'); emit(targetJ(), B); break;
      case 'moveL': used.helpers.add('movl'); cartesianNote(B); emit(`_movl(${poseArgs(a.target, B)}, move)`, B); break;
      case 'home': warn(B, 'Home = J(0,0,0,0) theo mô hình MG400; kiểm tra tư thế Home thực tế của controller'); emit('move.JointMovJ(0, 0, 0, 0)', B); break;
      case 'moveRelative': emit(`move.RelMovL(${['dx', 'dy', 'dz', 'dr'].map((k) => a[k] ? ex(a[k]!, B) : '0').join(', ')})`, B); warn(B, 'RelMovL: hệ tọa độ offset do controller quyết định (User/Tool hiện hành); chưa đối chiếu với mô phỏng'); break;
      case 'moveJointRelative': { const j = a.joint?.k === 'lit' ? Number(a.joint.v) : NaN; if (!Number.isInteger(j) || j < 1 || j > 4) { unsupported(s, 'MoveJointRelative cần số khớp là hằng 1–4'); return; } const off = [0, 0, 0, 0].map((_, i) => (i === j - 1 && a.delta ? ex(a.delta, B) : '0')); emit(`move.RelJointMovJ(${off.join(', ')})`, B); break; }
      case 'setSpeed': emit(`dashboard.SpeedJ(${a.percent ? ex(a.percent, B) : 50})`, B); emit(`dashboard.SpeedL(${a.percent ? ex(a.percent, B) : 50})`, B); return;
      case 'setAcceleration': emit(`dashboard.AccJ(${a.percent ? ex(a.percent, B) : 100})`, B); emit(`dashboard.AccL(${a.percent ? ex(a.percent, B) : 100})`, B); return;
      case 'setTool': if (o.toolIndex === undefined) { unsupported(s, 'SetTool theo offset không xuất được: controller dùng chỉ số Tool (0–9) đã cấu hình sẵn — hãy cấu hình Tool trên controller và cung cấp toolIndex'); return; } emit(`dashboard.Tool(${o.toolIndex})`, B); used.helpers.add('ctrl'); emit('_tool[:] = [0.0, 0.0, 0.0]  # the controller tool now stands for the simulated TCP', B); warn(B, `Tool index ${o.toolIndex}: phải khớp offset đã mô phỏng`); return;
      default: unsupported(s, `Hành động robot "${s.action}" chưa có ánh xạ`); return;
    }
    sync.forEach((c) => emit(c, B));
  }

  // ---- procedures first, then main ----
  const bodyLines: { text: string; block?: string }[] = [];
  const emitProc = (p: ProcDef) => { lines.length = 0; ind = 0; emit(`def ${ident(p.name, 'fn_')}(${p.params.map((x) => ident(x)).join(', ')}):`, p.blockId); body(p.body); emit(''); bodyLines.push(...lines.splice(0)); };
  ir.procedures.forEach(emitProc);
  lines.length = 0; ind = 1; emit('try:'); ind++; const n0 = lines.length; ir.main.forEach(st); if (lines.length === n0) emit('pass'); ind--; emit('except SystemExit:'); ind++; emit('pass'); ind--; const mainLines = lines.splice(0);
  for (const [k, what] of [['tasks', ir.tasks.length], ['events', ir.events.length]] as const) if (what) err(ir.mainBlockId, `Chương trình có ${what} ${k === 'tasks' ? 'tác vụ' : 'sự kiện'}: không xuất được (đa tác vụ chưa được xác minh trên controller)`);

  const tool = o.simTool ?? [0, 0, 0];
  const ctrlHelper = [
    '# UNVERIFIED frame conversion (User Guide drawings): simulator TCP pose -> controller pose of the flange, User 0 / Tool 0',
    `_origin = [${ORIGIN.join(', ')}]  # controller origin in the simulator base frame, mm`,
    `_tool = [${[tool[0], tool[1], tool[2] + FLANGE].join(', ')}]  # simulated TCP relative to the flange face, mm`,
    'def _ctrl(v):',
    '    x, y, z, r = v',
    '    c, s = math.cos(math.radians(r)), math.sin(math.radians(r))',
    '    return [x - (_tool[0] * c - _tool[1] * s) - _origin[0], y - (_tool[0] * s + _tool[1] * c) - _origin[1], z - _tool[2] - _origin[2], r]',
    '',
  ].join('\n');
  const HELPERS: Record<string, string> = {
    di: 'def _di(n):\n    # SDK returns the raw reply string; format "ErrorID,{value},DI(n);" is ASSUMED — verify on the controller\n    r = dashboard.DI(n)\n    try:\n        return int(r.split("{")[1].split("}")[0]) == 1\n    except Exception:\n        raise RuntimeError("DI reply not understood: %r" % (r,))\n',
    frange: 'def _frange(a, b, s):\n    x = a\n    while (x <= b) if s > 0 else (x >= b):\n        yield x\n        x += s\n',
    pose: 'def _cart(x, y, z, r):\n    return {"t": "cart", "v": [x, y, z, r]}\n\ndef _joint(a, b, c, d):\n    return {"t": "joint", "v": [a, b, c, d]}\n\ndef _pos_set(p, i, v):\n    q = dict(p); q["v"] = list(p["v"]); q["v"][int(i)] = v; q.pop("j", None); return q\n\ndef _pos_offset(p, dx, dy, dz, dr):\n    v = p["v"]; return {"t": "cart", "v": [v[0] + dx, v[1] + dy, v[2] + dz, v[3] + dr]}\n',
    movj: 'def _movj(p, move):\n    if p.get("t") == "joint":\n        move.JointMovJ(*p["v"])\n    elif p.get("j"):\n        move.JointMovJ(*p["j"])\n    else:\n        move.MovJ(*_ctrl(p["v"]))\n',
    movl: 'def _movl(p, move):\n    if p.get("t") == "joint":\n        raise ValueError("MoveL needs a Cartesian pose")\n    move.MovL(*_ctrl(p["v"]))\n',
    ctrl: ctrlHelper,
  };
  if (used.helpers.has('movj') || used.helpers.has('movl')) { used.helpers.add('pose'); used.helpers.add('ctrl'); }
  const head = [
    '# -*- coding: utf-8 -*-',
    '# Generated by Industrial Simulation Studio — OFFLINE EXPORT, NOT VERIFIED ON A REAL CONTROLLER.',
    '# Target: DOBOT MG400 via the official TCP-IP-4Axis-Python SDK (dobot_api.py). Review every line before running on a machine.',
    '# Simulation-only actions are NOT exported silently: they raise NotImplementedError at their position.',
    'import time, math', 'from dobot_api import DobotApiDashboard, DobotApiMove', '',
    `IP = ${pyStr(o.ip ?? '192.168.1.6')}`, 'dashboard = DobotApiDashboard(IP, 29999)', 'move = DobotApiMove(IP, 30003)',
    '# dashboard.EnableRobot()   # intentionally NOT enabled automatically: confirm the workcell is safe, then uncomment', '_t0 = time.time()', '_timers = {}', '',
    ...[...used.helpers].sort((a, b) => Number(b === 'ctrl') - Number(a === 'ctrl')).map((h) => HELPERS[h]!), '',
    ...[...used.points].map((id) => { const p = o.points.get(id)!; return `${pName(id)} = {"t": "cart", "v": [${p.cartesian.map((v) => Number(v.toFixed(4))).join(', ')}], "j": [${p.joints.map((v) => Number(v.toFixed(4))).join(', ')}]}  # teaching point "${p.name}" (simulator frame)`; }), '',
  ];
  const all: { text: string; block?: string }[] = [...head.map((t) => ({ text: t })), ...bodyLines, { text: 'def main():' }, ...mainLines, { text: '' }, { text: 'if __name__ == "__main__":' }, { text: '    main()' }];
  const lineMap: Record<number, string> = {}; all.forEach((l, i) => { if (l.block) lineMap[i + 1] = l.block; });
  const unsupportedBlocks = [...new Set(issues.filter((i) => i.severity === 'error').map((i) => i.blockId))];
  return { code: all.map((l) => l.text).join('\n') + '\n', ok: !issues.some((i) => i.severity === 'error'), issues, lineMap, status: 'unverified', unsupportedBlocks };
}
