import type { DeviceDefinition } from './schema';
import { DeviceDefinitionSchema } from './schema';

const box = (size: [number, number, number]) => ({ kind: 'primitive' as const, shape: 'box' as const, size, testResource: true as const });

export interface CylinderOptions { id: string; name?: string; strokeMm?: number; bodyLengthMm?: number; boreMm?: number; speedMmPerS?: number; bodyAssetId?: string; rodAssetId?: string }
/** Pneumatic cylinder: body (fixed) + rod (prismatic along +X). Primitive parts unless asset ids are given. */
export function createCylinderDefinition(o: CylinderOptions): DeviceDefinition {
  const stroke = o.strokeMm ?? 100, len = o.bodyLengthMm ?? 150, bore = o.boreMm ?? 32;
  return DeviceDefinitionSchema.parse({
    id: o.id, name: o.name ?? 'Xi lanh khí nén', type: 'cylinder',
    parts: [
      { id: 'body', name: 'Thân xi lanh', parentId: null, model: o.bodyAssetId ? { kind: 'asset', assetId: o.bodyAssetId } : { kind: 'primitive', shape: 'box', size: [len, bore, bore], testResource: true }, local: { position: [len / 2, 0, 0], rotation: [0, 0, 0, 1] } },
      { id: 'rod', name: 'Cần piston', parentId: 'body', model: o.rodAssetId ? { kind: 'asset', assetId: o.rodAssetId } : { kind: 'primitive', shape: 'box', size: [len * 0.9, bore / 3, bore / 3], testResource: true }, local: { position: [len * 0.45, 0, 0], rotation: [0, 0, 0, 1] } },
    ],
    joints: [{ id: 'slide', name: 'Hành trình piston', type: 'prismatic', parentPartId: 'body', childPartId: 'rod', origin: { position: [len, 0, 0], rotation: [0, 0, 0, 1] }, axis: [1, 0, 0], limits: { min: 0, max: stroke }, maxSpeed: o.speedMmPerS ?? 300, maxAcceleration: 3000 }],
    actions: [
      { id: 'extend', name: 'Extend', kind: 'moveJointTo', jointId: 'slide', target: 'max' },
      { id: 'retract', name: 'Retract', kind: 'moveJointTo', jointId: 'slide', target: 'min' },
    ],
    connectionPoints: [{ id: 'rod_end', name: 'Đầu cần', partId: 'rod', local: { position: [len * 0.45, 0, 0], rotation: [0, 0, 0, 1] } }],
    initialState: { joints: { slide: 0 } },
  });
}

export function createLinearSlideDefinition(id: string, strokeMm = 200): DeviceDefinition {
  return DeviceDefinitionSchema.parse({
    id, name: 'Cơ cấu trượt thẳng', type: 'linear-axis',
    parts: [{ id: 'rail', name: 'Ray', parentId: null, model: box([strokeMm + 60, 40, 20]) }, { id: 'carriage', name: 'Xe trượt', parentId: 'rail', model: box([60, 50, 30]) }],
    joints: [{ id: 'axis', name: 'Trục trượt', type: 'prismatic', parentPartId: 'rail', childPartId: 'carriage', axis: [1, 0, 0], limits: { min: 0, max: strokeMm }, maxSpeed: 200, maxAcceleration: 1000 }],
    actions: [{ id: 'moveTo', name: 'MoveTo', kind: 'moveJointTo', jointId: 'axis', params: [{ name: 'value', type: 'number', default: 0 }, { name: 'speed', type: 'number', default: 100 }] }],
  });
}
export function createRotaryDefinition(id: string): DeviceDefinition {
  return DeviceDefinitionSchema.parse({
    id, name: 'Cơ cấu quay', type: 'rotary-axis',
    parts: [{ id: 'base', name: 'Đế', parentId: null, model: box([60, 60, 20]) }, { id: 'arm', name: 'Cánh tay', parentId: 'base', model: box([100, 15, 10]) }],
    joints: [{ id: 'rot', name: 'Trục quay', type: 'revolute', parentPartId: 'base', childPartId: 'arm', axis: [0, 0, 1], limits: { min: -180, max: 180 }, maxSpeed: 90, maxAcceleration: 360 }],
    actions: [{ id: 'rotateTo', name: 'Rotate', kind: 'moveJointTo', jointId: 'rot', params: [{ name: 'value', type: 'number', default: 0 }] }],
  });
}
export function createGripperDefinition(id: string, openMm = 30): DeviceDefinition {
  return DeviceDefinitionSchema.parse({
    id, name: 'Tay kẹp đơn giản', type: 'gripper',
    parts: [{ id: 'body', name: 'Thân', parentId: null, model: box([40, 60, 30]) }, { id: 'fingerL', name: 'Ngón trái', parentId: 'body', model: box([10, 10, 40]) }, { id: 'fingerR', name: 'Ngón phải', parentId: 'body', model: box([10, 10, 40]) }],
    joints: [
      { id: 'jawL', name: 'Hàm trái', type: 'prismatic', parentPartId: 'body', childPartId: 'fingerL', axis: [0, 1, 0], limits: { min: 0, max: openMm }, maxSpeed: 60, maxAcceleration: 600 },
      { id: 'jawR', name: 'Hàm phải', type: 'mimic', parentPartId: 'body', childPartId: 'fingerR', axis: [0, 1, 0], mimic: { jointId: 'jawL', multiplier: -1, offset: 0 } },
    ],
    actions: [{ id: 'open', name: 'Open', kind: 'moveJointTo', jointId: 'jawL', target: 'max' }, { id: 'close', name: 'Close', kind: 'moveJointTo', jointId: 'jawL', target: 'min' }],
  });
}
