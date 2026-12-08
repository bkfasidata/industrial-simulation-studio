import { z } from 'zod';

/** Program IR v1 — see docs/PROGRAM_IR_SPEC.md. Never evaluated as code; interpreted by ProgramRuntime. */
const base = { blockId: z.string().min(1) };
export const InstructionSchema: z.ZodType<Instruction> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('START'), ...base }),
    z.object({ type: z.literal('MOVE_J'), ...base, deviceId: z.string(), targetId: z.string(), speedPercent: z.number().min(1).max(100) }),
    z.object({ type: z.literal('MOVE_L'), ...base, deviceId: z.string(), targetId: z.string(), speedPercent: z.number().min(1).max(100) }),
    z.object({ type: z.literal('DELAY'), ...base, ms: z.number().min(0).max(3_600_000) }),
    z.object({ type: z.literal('REPEAT'), ...base, count: z.number().int().min(0).max(100000), body: z.array(InstructionSchema) }),
    z.object({ type: z.literal('END'), ...base }),
  ]) as z.ZodType<Instruction>);
export type Instruction =
  | { type: 'START'; blockId: string }
  | { type: 'MOVE_J'; blockId: string; deviceId: string; targetId: string; speedPercent: number }
  | { type: 'MOVE_L'; blockId: string; deviceId: string; targetId: string; speedPercent: number }
  | { type: 'DELAY'; blockId: string; ms: number }
  | { type: 'REPEAT'; blockId: string; count: number; body: Instruction[] }
  | { type: 'END'; blockId: string };
export const ProgramSchema = z.object({ schemaVersion: z.literal(1), id: z.string(), name: z.string(), instructions: z.array(InstructionSchema) });
export type Program = z.infer<typeof ProgramSchema>;

export interface ProjectRefs { deviceIds: Set<string>; points: Map<string, { deviceId: string }> }
export interface RefIssue { blockId: string; message: string }
/** Detect dangling device/point references (e.g. device or point deleted after the program was built). */
export function validateReferences(instrs: Instruction[], refs: ProjectRefs, out: RefIssue[] = []): RefIssue[] {
  for (const i of instrs) {
    if (i.type === 'MOVE_J' || i.type === 'MOVE_L') {
      if (!refs.deviceIds.has(i.deviceId)) out.push({ blockId: i.blockId, message: `Thiết bị "${i.deviceId}" không còn tồn tại` });
      const p = refs.points.get(i.targetId);
      if (!p) out.push({ blockId: i.blockId, message: `Điểm "${i.targetId}" không còn tồn tại` });
      else if (p.deviceId !== i.deviceId) out.push({ blockId: i.blockId, message: 'Điểm thuộc robot khác' });
    }
    if (i.type === 'REPEAT') validateReferences(i.body, refs, out);
  }
  return out;
}
