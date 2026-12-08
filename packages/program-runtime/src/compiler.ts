import type { Instruction, Program } from './ir';

/** Subset of Blockly's JSON serialization (Blockly.serialization.workspaces.save). No Blockly import needed. */
export interface BlocklyJsonBlock { type: string; id: string; fields?: Record<string, unknown>; inputs?: Record<string, { block?: BlocklyJsonBlock }>; next?: { block?: BlocklyJsonBlock } }
export interface BlocklyJson { blocks?: { blocks?: BlocklyJsonBlock[] } }
export interface CompileResult { program: Program | null; errors: { blockId: string; message: string }[] }

export const BLOCK_TYPES = { START: 'iss_start', MOVE_J: 'iss_move_j', MOVE_L: 'iss_move_l', DELAY: 'iss_delay', REPEAT: 'iss_repeat', END: 'iss_end' } as const;

export function compileBlockly(ws: BlocklyJson, programId = 'prog_main', name = 'Chương trình'): CompileResult {
  const errors: CompileResult['errors'] = [];
  const tops = (ws.blocks?.blocks ?? []).filter((b) => b.type === BLOCK_TYPES.START);
  if (tops.length === 0) return { program: null, errors: [{ blockId: '', message: 'Thiếu khối Start' }] };
  if (tops.length > 1) errors.push({ blockId: tops[1]!.id, message: 'Chỉ được có một khối Start' });
  const num = (v: unknown, d: number) => (typeof v === 'number' ? v : Number(v ?? d));
  const chain = (b: BlocklyJsonBlock | undefined, guard = { n: 0 }): Instruction[] => {
    const out: Instruction[] = [];
    for (let cur = b; cur; cur = cur.next?.block) {
      if (++guard.n > 100000) { errors.push({ blockId: cur.id, message: 'Chương trình quá lớn' }); break; }
      const f = cur.fields ?? {};
      switch (cur.type) {
        case BLOCK_TYPES.START: out.push({ type: 'START', blockId: cur.id }); break;
        case BLOCK_TYPES.END: out.push({ type: 'END', blockId: cur.id }); break;
        case BLOCK_TYPES.MOVE_J: case BLOCK_TYPES.MOVE_L: {
          const deviceId = String(f.DEVICE ?? ''), targetId = String(f.POINT ?? '');
          if (!deviceId) errors.push({ blockId: cur.id, message: 'Chưa chọn robot' });
          if (!targetId) errors.push({ blockId: cur.id, message: 'Chưa chọn điểm' });
          out.push({ type: cur.type === BLOCK_TYPES.MOVE_J ? 'MOVE_J' : 'MOVE_L', blockId: cur.id, deviceId, targetId, speedPercent: num(f.SPEED, 50) });
          break;
        }
        case BLOCK_TYPES.DELAY: out.push({ type: 'DELAY', blockId: cur.id, ms: num(f.MS, 0) }); break;
        case BLOCK_TYPES.REPEAT: out.push({ type: 'REPEAT', blockId: cur.id, count: Math.trunc(num(f.TIMES, 1)), body: chain(cur.inputs?.DO?.block, guard) }); break;
        default: errors.push({ blockId: cur.id, message: `Khối không được hỗ trợ: ${cur.type}` });
      }
    }
    return out;
  };
  const instructions = chain(tops[0]);
  if (errors.length) return { program: null, errors };
  return { program: { schemaVersion: 1, id: programId, name, instructions }, errors };
}
