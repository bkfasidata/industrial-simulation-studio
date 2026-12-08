import { useEffect, useRef } from 'react';
import * as Blockly from 'blockly';
import { Play, Square, RotateCcw, FileCode2 } from 'lucide-react';
import { newId, logger } from '@iss/core';
import { BLOCK_TYPES as B } from '@iss/program-runtime';
import { actions, useStore } from '../state/store';
import { robots, runProgram, stopProgram, resetProgram, useSim } from '../state/sim';

type Opt = [string, string];
/** Dropdown that keeps dangling references visible (⚠) instead of silently replacing them. */
class RefField extends Blockly.FieldDropdown {
  private kind: 'robot' | 'point'; private deviceField?: () => string;
  constructor(kind: 'robot' | 'point', deviceField?: () => string) {
    const holder: { f?: RefField } = {};
    super((() => (holder.f ? holder.f.optionsFor() : [['(chưa có)', '']])) as unknown as Blockly.MenuGenerator);
    holder.f = this; this.kind = kind; this.deviceField = deviceField;
  }
  protected override doClassValidation_(v?: string) { return v ?? null; }
  optionsFor(): Opt[] {
    const s = useStore.getState(); let list: Opt[];
    if (this.kind === 'robot') list = [...robots.keys()].map((id) => [s.objects[id]?.name ?? id, id] as Opt);
    else { const dev = this.deviceField?.() ?? ''; list = s.points.filter((p) => !dev || p.deviceId === dev).map((p) => [p.name, p.id] as Opt); }
    const cur = this.getValue() as string | null;
    if (cur && !list.some((o) => o[1] === cur)) list.unshift([`⚠ ${cur} (đã xóa)`, cur]);
    return list.length ? list : [['(chưa có)', '']];
  }
}
let defined = false;
function defineBlocks() {
  if (defined) return; defined = true;
  const mk = (type: string, init: (this: Blockly.Block) => void) => { Blockly.Blocks[type] = { init }; };
  mk(B.START, function () { this.appendDummyInput().appendField('▶ Start'); this.setNextStatement(true); this.setColour(120); });
  mk(B.END, function () { this.appendDummyInput().appendField('■ End'); this.setPreviousStatement(true); this.setColour(0); });
  const move = (label: string) => function (this: Blockly.Block) {
    this.appendDummyInput().appendField(label).appendField(new RefField('robot') as unknown as Blockly.Field, 'DEVICE').appendField('điểm').appendField(new RefField('point', () => this.getFieldValue('DEVICE') as string) as unknown as Blockly.Field, 'POINT').appendField('tốc độ %').appendField(new Blockly.FieldNumber(50, 1, 100), 'SPEED');
    this.setPreviousStatement(true); this.setNextStatement(true); this.setColour(210);
  };
  mk(B.MOVE_J, move('MoveJ')); mk(B.MOVE_L, move('MoveL'));
  mk(B.DELAY, function () { this.appendDummyInput().appendField('Delay').appendField(new Blockly.FieldNumber(500, 0, 3600000), 'MS').appendField('ms'); this.setPreviousStatement(true); this.setNextStatement(true); this.setColour(45); });
  mk(B.REPEAT, function () { this.appendDummyInput().appendField('Repeat').appendField(new Blockly.FieldNumber(2, 0, 100000, 1), 'TIMES').appendField('lần'); this.appendStatementInput('DO'); this.setPreviousStatement(true); this.setNextStatement(true); this.setColour(300); });
}
const TOOLBOX = { kind: 'flyoutToolbox', contents: [B.START, B.MOVE_J, B.MOVE_L, B.DELAY, B.REPEAT, B.END].map((type) => ({ kind: 'block', type })) };

/** Build the Phase-1 sample program: Start → MoveJ P1 → Delay 500 → MoveL P2 → MoveJ Home → End. Uses real points. */
export function buildSample(): string | null {
  const s = useStore.getState(); const rid = [...robots.keys()][0];
  if (!rid) return 'Cần có robot trong scene trước';
  const byName = (n: string) => s.points.find((p) => p.deviceId === rid && p.name === n);
  const r = robots.get(rid)!;
  const mkPt = (name: string, joints: number[], cart?: number[]) => ({ id: newId('pt'), name, deviceId: rid, joints, cartesian: cart ?? r.solver.fk(joints), frameId: null });
  const add = []; if (!byName('Home')) add.push(mkPt('Home', [0, 0, 0, 0])); if (!byName('P1')) add.push(mkPt('P1', [30, 30, 20, 0]));
  if (!byName('P2')) { const p = r.solver.fk([30, 30, 20, 0]); const ik = r.solver.ik([p[0]! + 40, p[1]! - 20, p[2]!, 20], [30, 30, 20, 0]); add.push(mkPt('P2', 'joints' in ik ? ik.joints : [30, 30, 20, 0])); }
  if (add.length) actions.setPoints('Tạo điểm mẫu', [...useStore.getState().points, ...add]);
  const pts = useStore.getState().points; const id = (n: string) => pts.find((p) => p.deviceId === rid && p.name === n)!.id;
  const blk = (type: string, fields: Record<string, unknown>, next?: unknown) => ({ type, id: newId('blk'), fields, ...(next ? { next: { block: next } } : {}) });
  const end = blk(B.END, {}); const home = blk(B.MOVE_J, { DEVICE: rid, POINT: id('Home'), SPEED: 80 }, end); const l = blk(B.MOVE_L, { DEVICE: rid, POINT: id('P2'), SPEED: 50 }, home);
  const d = blk(B.DELAY, { MS: 500 }, l); const j = blk(B.MOVE_J, { DEVICE: rid, POINT: id('P1'), SPEED: 80 }, d); const start = blk(B.START, {}, j);
  actions.setProgram({ blocks: { languageVersion: 0, blocks: [{ ...start, x: 20, y: 20 }] } });
  return null;
}

export function BlocksPanel() {
  const host = useRef<HTMLDivElement>(null); const ws = useRef<Blockly.WorkspaceSvg | null>(null); const loadedFor = useRef<string>('');
  const runtime = useSim((s) => s.runtime); const err = useSim((s) => s.runtimeError);
  const prog = useStore((s) => s.program); const metaId = useStore((s) => s.meta.id);
  useEffect(() => {
    defineBlocks();
    if (!host.current) return;
    const w = Blockly.inject(host.current, { toolbox: TOOLBOX, trashcan: true, scrollbars: true, grid: { spacing: 20, length: 3, colour: '#8884', snap: true }, theme: Blockly.Themes.Classic });
    ws.current = w;
    w.addChangeListener((e: Blockly.Events.Abstract) => { if (e.isUiEvent || e.type === Blockly.Events.FINISHED_LOADING) return; actions.setProgram(Blockly.serialization.workspaces.save(w)); loadedFor.current = JSON.stringify(useStore.getState().program); });
    const ro = new ResizeObserver(() => Blockly.svgResize(w)); ro.observe(host.current);
    (window as unknown as { __blockly: unknown }).__blockly = w;
    let prev: string | null = null;
    const unsub = useStore.subscribe((s) => { if (s.highlightBlock !== prev) { if (prev) w.highlightBlock(prev, false); if (s.highlightBlock) w.highlightBlock(s.highlightBlock, true); prev = s.highlightBlock; } });
    return () => { unsub(); ro.disconnect(); w.dispose(); ws.current = null; };
  }, []);
  useEffect(() => { // load external program changes (project open, sample)
    const w = ws.current; if (!w) return; const j = JSON.stringify(prog ?? null);
    if (j === loadedFor.current + '' ) return; loadedFor.current = j; w.clear();
    if (prog) { try { Blockly.serialization.workspaces.load(prog as object, w); } catch (e) { logger.error('program', 'Không nạp được chương trình: ' + e); } }
  }, [prog, metaId]);
  return (
    <div className="flex flex-col h-full" data-testid="blocks-panel">
      <div className="flex items-center gap-1 p-1 border-b border-line flex-wrap">
        <button className="btn" data-testid="prog-run" onClick={runProgram}><Play size={12} />Run</button>
        <button className="btn" data-testid="prog-stop" onClick={stopProgram}><Square size={12} />Stop</button>
        <button className="btn" data-testid="prog-reset" onClick={resetProgram}><RotateCcw size={12} />Reset</button>
        <button className="btn" data-testid="prog-sample" onClick={() => { const e = buildSample(); if (e) alert(e); }}><FileCode2 size={12} />Chương trình mẫu</button>
        <span data-testid="prog-state" className="ml-auto lbl">Trạng thái: {runtime}{err ? ` — ${err}` : ''}</span>
      </div>
      <div ref={host} className="flex-1 min-h-0" />
    </div>
  );
}
