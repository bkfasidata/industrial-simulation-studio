import * as Blockly from 'blockly';
import 'blockly/blocks';
import * as Vi from 'blockly/msg/vi';
import { deviceKey, GROUP_LABELS, ISS, type ActionBlockSpec, type DeviceBlockSpec, type ParamSpec, type ToolboxGroup } from '@iss/program-runtime';
import { MG400_DEFINITION } from '@iss/device-engine';
import { useStore } from '../state/store';
import { registry, sim } from '../state/sim';

Blockly.setLocale(Vi as unknown as Record<string, string>);
type Opt = [string, string];

/** Dropdown whose options come from live project state; keeps dangling references visible (⚠) instead of replacing them. */
export class LiveDropdown extends Blockly.FieldDropdown {
  private gen: () => Opt[];
  constructor(gen: () => Opt[]) {
    const h: { f?: LiveDropdown } = {};
    super((() => (h.f ? h.f.compute() : [['…', '']])) as unknown as Blockly.MenuGenerator);
    h.f = this; this.gen = gen;
  }
  compute(): Opt[] {
    const list = [...this.gen()]; const cur = this.getValue() as string | null;
    if (cur && !list.some((o) => o[1] === cur)) list.unshift([`⚠ ${cur} (đã xóa)`, cur]);
    return list.length ? list : [['(chưa có)', '']];
  }
  protected override doClassValidation_(v?: string) { return v ?? null; }
  protected override getText_(): string { const cur = this.getValue(); const o = this.compute().find((x) => x[1] === cur); return o ? o[0] : String(cur ?? ''); }
}
const live = (gen: () => Opt[]) => new LiveDropdown(gen) as unknown as Blockly.Field;

// ---------- live option sources ----------
const names = () => useStore.getState().objects;
/** The controller whose program is being edited: its blocks may only reference ITS robot, ITS ports and ITS teaching points. */
const scope = (): { id: string; robotId: string } | null => { const s = useStore.getState(); const c = s.controllers.find((x) => x.id === s.activeControllerId); return c ? { id: c.id, robotId: c.robotId } : null; };
const scopedKey = (): string | null => { const c = scope(); const d = c && sim.workcell.devices.get(c.robotId); return d ? deviceKey(d.def) : null; };
const devOpts = (filter: (key: string, type: string) => boolean = () => true): Opt[] =>
  [...sim.workcell.devices.values()].filter((d) => { const c = scope(); return (!c || d.id === c.robotId) && filter(deviceKey(d.def), d.def.type); }).map((d) => [names()[d.id]?.name ?? d.name, d.id]);
const robotOpts = (): Opt[] => devOpts((_k, t) => t === 'robot');
const pointOpts = (devField: () => string): Opt[] => { const dev = scope()?.robotId ?? devField(); return useStore.getState().points.filter((p) => !dev || p.deviceId === dev).map((p) => [p.name, p.id]); };
type SigFilter = 'all' | 'wbool' | 'wnum';
const sigOpts = (f: SigFilter): Opt[] => [...sim.workcell.bus.signals.values()].filter((s) => { const c = scope(); return !c || s.id.startsWith(`${c.id}.`); }).filter((s) => f === 'all' || (f === 'wbool' ? s.writable && s.type === 'bool' : s.writable && s.type === 'number')).map((s) => [s.name, s.id]);
const edgeSigOpts = (): Opt[] => [...sim.workcell.bus.signals.values()].filter((s) => { const c = scope(); return !c || s.id.startsWith(`${c.id}.`); }).filter((s) => s.type === 'bool').map((s) => [s.name, s.id]);
const taskNames = (): Opt[] => { const ws = Blockly.getMainWorkspace() as Blockly.WorkspaceSvg | null; const out: Opt[] = []; ws?.getBlocksByType(ISS.TASK, false).forEach((b) => { const n = String(b.getFieldValue('NAME') ?? ''); if (n) out.push([n, n]); }); return out; };
const stateOpts = (devField: () => string): Opt[] => { const d = sim.workcell.devices.get(devField()); return (d?.def.states ?? (devField() ? [] : MG400_DEFINITION.states)).map((s) => [s.name, s.id]); };

export const GROUP_COLOUR: Record<ToolboxGroup, number> = { program: 120, motion: 210, position: 160, device: 230, pneumatic: 190, gripper: 20, conveyor: 260, sensor: 50, io: 330, logic: 210, loops: 120, variables: 330, math: 230, time: 45, functions: 290, tasks: 290 };
const POSE = ['CartPose', 'JointPose'];

let defined = false;
/** Define a block. Live dropdowns default to the first real option (robot, point, signal…) so a freshly dragged block is runnable. */
function def(type: string, init: (this: Blockly.Block) => void): void {
  Blockly.Blocks[type] = {
    init(this: Blockly.Block) {
      init.call(this);
      for (const i of this.inputList) for (const f of i.fieldRow) if (f instanceof LiveDropdown && !f.getValue()) { const o = f.compute().find((x) => x[1]); if (o) f.setValue(o[1]); }
    },
  };
}
const stmt = (b: Blockly.Block, colour: number, tip = '') => { b.setPreviousStatement(true, null); b.setNextStatement(true, null); b.setColour(colour); b.setTooltip(tip); };

export function defineStaticBlocks(): void {
  if (defined) return; defined = true;
  const C = GROUP_COLOUR;
  def(ISS.START, function () { this.appendDummyInput().appendField('▶ Start Program'); this.setNextStatement(true, null); this.setColour(C.program); this.setTooltip('Điểm bắt đầu của chương trình chính'); });
  def(ISS.ON_START, function () { this.appendDummyInput().appendField('⚑ On Program Start (chạy song song)'); this.setNextStatement(true, null); this.setColour(C.tasks); });
  def(ISS.TASK, function () { this.appendDummyInput().appendField('⧉ Task').appendField(new Blockly.FieldTextInput('Task1'), 'NAME'); this.setNextStatement(true, null); this.setColour(C.tasks); this.setTooltip('Tác vụ chạy đồng thời; khởi động bằng "Start Task"'); });
  def(ISS.ON_SIGNAL, function () { this.appendDummyInput().appendField('⚡ On Signal').appendField(live(edgeSigOpts), 'SIGNAL').appendField(new Blockly.FieldDropdown([['cạnh lên ↑', 'rising'], ['cạnh xuống ↓', 'falling'], ['thay đổi ↕', 'change']]), 'EDGE'); this.setNextStatement(true, null); this.setColour(C.tasks); });
  def(ISS.STOP, function () { this.appendDummyInput().appendField('■ Stop Program'); this.setPreviousStatement(true, null); this.setColour(0); });
  def(ISS.LOG, function () { this.appendValueInput('MSG').appendField('Print Log').appendField(new Blockly.FieldDropdown([['info', 'info'], ['warn', 'warn'], ['error', 'error']]), 'LEVEL'); stmt(this, C.program); });
  def(ISS.COMMENT, function () { this.appendDummyInput().appendField('//').appendField(new Blockly.FieldTextInput('ghi chú'), 'TEXT'); stmt(this, 0); });
  def(ISS.POINT, function () { this.appendDummyInput().appendField('điểm').appendField(live(() => pointOpts(() => '')), 'POINT'); this.setOutput(true, 'CartPose'); this.setColour(C.position); this.setTooltip('Teaching Point (Cartesian + Joint)'); });
  def(ISS.CART, function () { this.appendDummyInput().appendField('Cartesian'); for (const k of ['X', 'Y', 'Z', 'R']) this.appendValueInput(k).setCheck('Number').setAlign(Blockly.inputs.Align.RIGHT).appendField(k); this.setInputsInline(true); this.setOutput(true, 'CartPose'); this.setColour(C.position); });
  def(ISS.JOINT, function () { this.appendDummyInput().appendField('Joint'); for (const k of ['J1', 'J2', 'J3', 'J4']) this.appendValueInput(k).setCheck('Number').setAlign(Blockly.inputs.Align.RIGHT).appendField(k); this.setInputsInline(true); this.setOutput(true, 'JointPose'); this.setColour(C.position); });
  const comps = [['X', 'X'], ['Y', 'Y'], ['Z', 'Z'], ['R', 'R'], ['J1', 'J1'], ['J2', 'J2'], ['J3', 'J3'], ['J4', 'J4']] as Opt[];
  def(ISS.POS_GET, function () { this.appendValueInput('POSE').setCheck(POSE).appendField('lấy').appendField(new Blockly.FieldDropdown(comps), 'COMP').appendField('của'); this.setInputsInline(true); this.setOutput(true, 'Number'); this.setColour(C.position); });
  def(ISS.POS_SET, function () { this.appendValueInput('POSE').setCheck(POSE).appendField('đặt').appendField(new Blockly.FieldDropdown(comps), 'COMP').appendField('của'); this.appendValueInput('VALUE').setCheck('Number').appendField('thành'); this.setInputsInline(true); this.setOutput(true, POSE); this.setColour(C.position); });
  def(ISS.POS_OFFSET, function () { this.appendValueInput('POSE').setCheck('CartPose').appendField('dịch'); for (const k of ['DX', 'DY', 'DZ', 'DR']) this.appendValueInput(k).setCheck('Number').appendField(k); this.setInputsInline(true); this.setOutput(true, 'CartPose'); this.setColour(C.position); });
  def(ISS.CUR_POS, function () { this.appendDummyInput().appendField('vị trí hiện tại của').appendField(live(robotOpts), 'ROBOT').appendField(new Blockly.FieldDropdown([['Cartesian', 'cart'], ['Joint', 'joint']]), 'KIND'); this.setOutput(true, POSE); this.setColour(C.position); });
  def(ISS.DELAY, function () { this.appendValueInput('MS').setCheck('Number').appendField('Delay'); this.appendDummyInput().appendField('ms'); this.setInputsInline(true); stmt(this, C.time, 'Chờ theo Simulation Clock'); });
  def(ISS.TIMER, function () { this.appendDummyInput().appendField(new Blockly.FieldDropdown([['Start Timer', 'start'], ['Reset Timer', 'reset']]), 'ACTION').appendField(new Blockly.FieldTextInput('T1'), 'NAME'); stmt(this, C.time); });
  def(ISS.TIMER_GET, function () { this.appendDummyInput().appendField('thời gian trôi qua (s) của timer').appendField(new Blockly.FieldTextInput('T1'), 'NAME'); this.setOutput(true, 'Number'); this.setColour(C.time); });
  def(ISS.WAIT_UNTIL, function () { this.appendValueInput('COND').setCheck('Boolean').appendField('Wait Until'); stmt(this, C.time); });
  def(ISS.WAIT_TIMEOUT, function () { this.appendValueInput('COND').setCheck('Boolean').appendField('Wait With Timeout'); this.appendValueInput('MS').setCheck('Number').appendField('timeout'); this.appendDummyInput().appendField('ms'); this.appendStatementInput('ON_TIMEOUT').appendField('nếu hết giờ'); stmt(this, C.time, 'Nếu không có khối xử lý khi hết giờ, chương trình báo lỗi'); });
  def(ISS.SIG_GET, function () { this.appendDummyInput().appendField('đọc tín hiệu').appendField(live(() => sigOpts('all')), 'SIGNAL'); this.setOutput(true, null); this.setColour(C.io); });
  def(ISS.DO_SET, function () { this.appendDummyInput().appendField('Set Output').appendField(live(() => sigOpts('wbool')), 'SIGNAL').appendField(new Blockly.FieldDropdown([['ON', 'ON'], ['OFF', 'OFF']]), 'VALUE'); stmt(this, C.io); });
  def(ISS.AO_SET, function () { this.appendValueInput('VALUE').setCheck('Number').appendField('Set Analog Output').appendField(live(() => sigOpts('wnum')), 'SIGNAL').appendField('='); stmt(this, C.io); });
  def(ISS.DO_PULSE, function () { this.appendValueInput('MS').setCheck('Number').appendField('Pulse Output').appendField(live(() => sigOpts('wbool')), 'SIGNAL').appendField('độ rộng'); this.appendDummyInput().appendField('ms'); this.setInputsInline(true); stmt(this, C.io, 'Không chặn: tín hiệu tự về OFF sau thời gian đã chọn'); });
  def(ISS.WAIT_SIG, function () { this.appendDummyInput().appendField('Wait Signal').appendField(live(() => sigOpts('all')), 'SIGNAL').appendField('=').appendField(new Blockly.FieldDropdown([['ON', 'ON'], ['OFF', 'OFF'], ['thay đổi', 'CHANGE']]), 'STATE'); stmt(this, C.io); });
  def(ISS.TASK_START, function () { this.appendDummyInput().appendField('Start Task').appendField(live(taskNames), 'NAME'); stmt(this, C.tasks); });
  def(ISS.TASK_STOP, function () { this.appendDummyInput().appendField('Stop Task').appendField(live(taskNames), 'NAME'); stmt(this, C.tasks); });
  def(ISS.TASK_WAIT, function () { this.appendDummyInput().appendField('Wait Task').appendField(live(taskNames), 'NAME'); this.appendValueInput('MS').setCheck('Number').appendField('timeout (ms, tùy chọn)'); this.setInputsInline(true); stmt(this, C.tasks); });
  def(ISS.WAIT_ALL, function () { this.appendDummyInput().appendField('Wait All Tasks'); stmt(this, C.tasks); });
  def(ISS.PARALLEL, function () { this.appendDummyInput().appendField('Parallel (chờ cả hai nhánh)'); this.appendStatementInput('B0').appendField('nhánh 1'); this.appendStatementInput('B1').appendField('nhánh 2'); stmt(this, C.tasks); });
  const devField = (b: Blockly.Block) => () => String(b.getFieldValue('DEVICE') ?? '');
  def(ISS.DEV_STATE, function () { this.appendDummyInput().appendField('trạng thái').appendField(live(() => stateOpts(devField(this))), 'STATE').appendField('của').appendField(live(() => devOpts()), 'DEVICE'); this.setOutput(true, null); this.setColour(C.device); });
  def(ISS.DEV_WAIT, function () { this.appendDummyInput().appendField('Wait Device Complete').appendField(live(() => devOpts()), 'DEVICE'); stmt(this, C.device, 'Chờ thiết bị kết thúc mọi hành động (WaitMotionComplete / Wait Cylinder Complete)'); });
  def(ISS.DEV_RESET, function () { this.appendDummyInput().appendField('Reset Device').appendField(live(() => devOpts()), 'DEVICE'); stmt(this, C.device); });
}

// ---------- blocks generated from the Dynamic Block Registry ----------
const checkOf = (p: ParamSpec): string | string[] => (p.type === 'number' ? 'Number' : p.type === 'boolean' ? 'Boolean' : p.type === 'string' ? 'String' : POSE);
export function defineDeviceBlock(spec: DeviceBlockSpec): void {
  const col = GROUP_COLOUR[spec.group];
  const devOf = () => devOpts((k) => k === spec.key);
  if (spec.kind === 'action') {
    def(spec.type, function () {
      this.appendDummyInput().appendField(spec.label).appendField(live(devOf), 'DEVICE');
      for (const p of spec.params) this.appendValueInput(`P_${p.name}`).setCheck(checkOf(p)).setAlign(Blockly.inputs.Align.RIGHT).appendField(p.label + (p.unit ? ` (${p.unit})` : ''));
      this.appendDummyInput().appendField('chờ xong').appendField(new Blockly.FieldCheckbox(!spec.defaultAsync), 'WAIT');
      if (spec.params.length <= 2) this.setInputsInline(true);
      stmt(this, col, spec.tooltip ?? `${spec.label} — mô tả theo Action Schema của thiết bị`);
    });
  } else if (spec.kind === 'state') {
    def(spec.type, function () { this.appendDummyInput().appendField(spec.label + ' —').appendField(live(devOf), 'DEVICE'); this.setOutput(true, spec.valueType === 'boolean' ? 'Boolean' : spec.valueType === 'number' ? 'Number' : 'String'); this.setColour(col); });
  } else {
    def(spec.type, function () { this.appendDummyInput().appendField('Wait').appendField(live(devOf), 'DEVICE').appendField(spec.label).appendField(new Blockly.FieldDropdown([['= ON', 'ON'], ['= OFF', 'OFF']]), 'VALUE'); stmt(this, col); });
  }
}
const definedDevice = new Set<string>();
/** (Re)define every registry block in Blockly. Previously defined blocks are never removed, so saved programs stay loadable. */
export function syncBlocklyWithRegistry(): void {
  defineStaticBlocks();
  for (const s of registry.allDevice()) { defineDeviceBlock(s); definedDevice.add(s.type); }
}
/** Placeholder for block types that exist in a saved program but no longer in the registry (their device type was removed). */
export function defineTombstones(json: unknown): string[] {
  const missing = new Set<string>();
  const walk = (b: { type?: string; inputs?: Record<string, { block?: unknown; shadow?: unknown }>; next?: { block?: unknown } } | undefined) => {
    for (let c = b; c; c = c.next?.block as typeof b) {
      if (c.type && !Blockly.Blocks[c.type]) missing.add(c.type);
      for (const i of Object.values(c.inputs ?? {})) { walk(i.block as typeof b); walk(i.shadow as typeof b); }
    }
  };
  const top = (json as { blocks?: { blocks?: unknown[] } } | undefined)?.blocks?.blocks ?? [];
  top.forEach((t) => walk(t as Parameters<typeof walk>[0]));
  for (const type of missing) def(type, function () { this.appendDummyInput().appendField(`⚠ Khối đã bị gỡ: ${type}`); this.setPreviousStatement(true, null); this.setNextStatement(true, null); this.setOutput(false); this.setColour(0); this.setTooltip('Loại thiết bị của khối này không còn trong dự án'); });
  return [...missing];
}

// ---------- dynamic toolbox ----------
type TB = Record<string, unknown>;
const blk = (type: string, extra: TB = {}): TB => ({ kind: 'block', type, ...extra });
const num = (n: number): TB => ({ shadow: { type: 'math_number', fields: { NUM: n } } });
const shadowText = (t: string): TB => ({ shadow: { type: 'text', fields: { TEXT: t } } });
function deviceBlockTb(s: DeviceBlockSpec): TB {
  if (s.kind !== 'action') return blk(s.type);
  const inputs: Record<string, TB> = {};
  for (const p of (s as ActionBlockSpec).params) {
    if (p.type === 'number') inputs[`P_${p.name}`] = num(Number(p.default ?? 0));
    else if (p.type === 'position') inputs[`P_${p.name}`] = { block: { type: ISS.POINT } };
  }
  return blk(s.type, Object.keys(inputs).length ? { inputs } : {});
}
export function buildToolbox(): Blockly.utils.toolbox.ToolboxInfo {
  const cat = (name: string, colour: number, contents: TB[], extra: TB = {}): TB => ({ kind: 'category', name, colour, contents, ...extra });
  const sk = scopedKey(); const dyn = (g: ToolboxGroup): TB[] => registry.byGroup(g).filter((s) => !scope() || s.key === sk).map(deviceBlockTb);
  const out: TB[] = [];
  out.push(cat(GROUP_LABELS.program, GROUP_COLOUR.program, [blk(ISS.START), blk(ISS.ON_START), blk(ISS.STOP), blk(ISS.LOG, { inputs: { MSG: shadowText('xin chào') } }), blk(ISS.COMMENT)]));
  if (dyn('motion').length) out.push(cat(GROUP_LABELS.motion, GROUP_COLOUR.motion, dyn('motion')));
  out.push(cat(GROUP_LABELS.position, GROUP_COLOUR.position, [blk(ISS.POINT), blk(ISS.CART, { inputs: { X: num(300), Y: num(0), Z: num(200), R: num(0) } }), blk(ISS.JOINT, { inputs: { J1: num(0), J2: num(0), J3: num(0), J4: num(0) } }), blk(ISS.POS_GET), blk(ISS.POS_SET, { inputs: { VALUE: num(0) } }), blk(ISS.POS_OFFSET, { inputs: { DX: num(0), DY: num(0), DZ: num(0), DR: num(0) } }), blk(ISS.CUR_POS)]));
  const devGroups: ToolboxGroup[] = ['device', 'pneumatic', 'gripper', 'conveyor', 'sensor'];
  for (const g of devGroups) {
    const c = dyn(g); if (g === 'device') c.push(blk(ISS.DEV_STATE), blk(ISS.DEV_WAIT), blk(ISS.DEV_RESET));
    if (c.length) out.push(cat(GROUP_LABELS[g], GROUP_COLOUR[g], c));
  }
  out.push(cat(GROUP_LABELS.io, GROUP_COLOUR.io, [blk(ISS.SIG_GET), blk(ISS.DO_SET), blk(ISS.AO_SET, { inputs: { VALUE: num(0) } }), blk(ISS.DO_PULSE, { inputs: { MS: num(100) } }), blk(ISS.WAIT_SIG)]));
  out.push(cat(GROUP_LABELS.logic, GROUP_COLOUR.logic, [blk('controls_if'), blk('controls_if', { extraState: { hasElse: true } }), blk('logic_compare', { inputs: { A: num(0), B: num(0) } }), blk('logic_operation'), blk('logic_negate'), blk('logic_boolean')]));
  out.push(cat(GROUP_LABELS.loops, GROUP_COLOUR.loops, [blk('controls_repeat_ext', { inputs: { TIMES: num(3) } }), blk('controls_whileUntil'), blk('controls_for', { inputs: { FROM: num(1), TO: num(5), BY: num(1) } }), blk('controls_forEach'), blk('controls_flow_statements')]));
  out.push(cat(GROUP_LABELS.variables, GROUP_COLOUR.variables, [], { custom: 'VARIABLE' }));
  out.push(cat('Danh sách', 260, [blk('lists_create_with', { extraState: { itemCount: 3 } }), blk('lists_length')]));
  out.push(cat(GROUP_LABELS.math, GROUP_COLOUR.math, [blk('math_number'), blk('math_arithmetic', { inputs: { A: num(1), B: num(1) } }), blk('math_single', { inputs: { NUM: num(9) } }), blk('math_trig', { inputs: { NUM: num(45) } }), blk('math_constrain', { inputs: { VALUE: num(50), LOW: num(1), HIGH: num(100) } }), blk('math_modulo', { inputs: { DIVIDEND: num(10), DIVISOR: num(3) } }), blk('math_round', { inputs: { NUM: num(3.1) } }), blk('math_constant')]));
  out.push(cat(GROUP_LABELS.time, GROUP_COLOUR.time, [blk(ISS.DELAY, { inputs: { MS: num(500) } }), blk(ISS.TIMER), blk(ISS.TIMER_GET), blk(ISS.WAIT_UNTIL), blk(ISS.WAIT_TIMEOUT, { inputs: { MS: num(2000) } })]));
  out.push(cat(GROUP_LABELS.functions, GROUP_COLOUR.functions, [], { custom: 'PROCEDURE' }));
  out.push(cat(GROUP_LABELS.tasks, GROUP_COLOUR.tasks, [blk(ISS.TASK), blk(ISS.TASK_START), blk(ISS.TASK_STOP), blk(ISS.TASK_WAIT), blk(ISS.WAIT_ALL), blk(ISS.PARALLEL), blk(ISS.ON_SIGNAL)]));
  return { kind: 'categoryToolbox', contents: out } as unknown as Blockly.utils.toolbox.ToolboxInfo;
}
export const toolboxSignature = (): string => JSON.stringify(buildToolbox()) + (scope()?.id ?? '');
