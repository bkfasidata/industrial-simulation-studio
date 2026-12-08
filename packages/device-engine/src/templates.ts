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
      { id: 'extend', name: 'Extend', kind: 'moveJointTo', jointId: 'slide', target: 'max', group: 'pneumatic', description: 'Đẩy cần piston ra hết hành trình' },
      { id: 'retract', name: 'Retract', kind: 'moveJointTo', jointId: 'slide', target: 'min', group: 'pneumatic', description: 'Thu cần piston về' },
      { id: 'setSpeed', name: 'SetSpeed', kind: 'adapter', group: 'pneumatic', params: [{ name: 'speed', label: 'tốc độ', type: 'number', default: o.speedMmPerS ?? 300, min: 1, max: 2000, unit: 'mm/s' }], async: false },
    ],
    connectionPoints: [{ id: 'rod_end', name: 'Đầu cần', partId: 'rod', local: { position: [len * 0.45, 0, 0], rotation: [0, 0, 0, 1] } }],
    initialState: { joints: { slide: 0 } },
    behavior: { adapter: 'cylinder', config: {} },
    states: [{ id: 'extended', name: 'Đã Extend', type: 'boolean' }, { id: 'retracted', name: 'Đã Retract', type: 'boolean' }, { id: 'stroke', name: 'Hành trình hiện tại (mm)', type: 'number' }, { id: 'moving', name: 'Đang chuyển động', type: 'boolean' }],
    inputSignals: [{ id: 'extend_cmd', name: 'Lệnh Extend', type: 'bool', default: false }, { id: 'retract_cmd', name: 'Lệnh Retract', type: 'bool', default: false }],
    outputSignals: [{ id: 'extended', name: 'Extended', type: 'bool', default: false }, { id: 'retracted', name: 'Retracted', type: 'bool', default: true }],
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
    // origin = TCP (flange face). Body sits ABOVE it; fingers hang below and straddle the product when open (closed gap 20 mm, open gap 20+2*openMm).
    parts: [{ id: 'body', name: 'Thân', parentId: null, model: box([40, 60, 30]), local: { position: [0, 0, 15], rotation: [0, 0, 0, 1] } },
      { id: 'fingerL', name: 'Ngón trái', parentId: 'body', model: box([10, 10, 40]), local: { position: [0, 0, -20], rotation: [0, 0, 0, 1] } },
      { id: 'fingerR', name: 'Ngón phải', parentId: 'body', model: box([10, 10, 40]), local: { position: [0, 0, -20], rotation: [0, 0, 0, 1] } }],
    joints: [
      { id: 'jawL', name: 'Hàm trái', type: 'prismatic', parentPartId: 'body', childPartId: 'fingerL', origin: { position: [0, 15, 0], rotation: [0, 0, 0, 1] }, axis: [0, 1, 0], limits: { min: 0, max: openMm }, maxSpeed: 60, maxAcceleration: 600 },
      { id: 'jawR', name: 'Hàm phải', type: 'mimic', parentPartId: 'body', childPartId: 'fingerR', origin: { position: [0, -15, 0], rotation: [0, 0, 0, 1] }, axis: [0, 1, 0], mimic: { jointId: 'jawL', multiplier: -1, offset: 0 } },
    ],
    actions: [{ id: 'open', name: 'Open', kind: 'moveJointTo', jointId: 'jawL', target: 'max' }, { id: 'close', name: 'Close', kind: 'moveJointTo', jointId: 'jawL', target: 'min' }],
  });
}

export interface ConveyorOptions { id: string; name?: string; lengthMm?: number; widthMm?: number; heightMm?: number; speedMmPerS?: number; endStop?: boolean }
/** Conveyor belt: local X = transport direction, origin at belt centre, belt top at z = heightMm. Parameters drive the Object Interaction Engine. */
export function createConveyorDefinition(o: ConveyorOptions): DeviceDefinition {
  const L = o.lengthMm ?? 600, W = o.widthMm ?? 120, H = o.heightMm ?? 80;
  return DeviceDefinitionSchema.parse({
    id: o.id, name: o.name ?? 'Băng tải', type: 'conveyor',
    parts: [{ id: 'belt', name: 'Băng tải', parentId: null, model: box([L, W, H]), local: { position: [0, 0, H / 2], rotation: [0, 0, 0, 1] }, color: '#3a3f47' }],
    parameters: { length: L, width: W, height: H, speed: o.speedMmPerS ?? 100, direction: 1, endStop: o.endStop ?? true },
    actions: [
      { id: 'start', name: 'Start', kind: 'adapter', group: 'conveyor' },
      { id: 'stop', name: 'Stop', kind: 'adapter', group: 'conveyor' },
      { id: 'setSpeed', name: 'SetSpeed', kind: 'adapter', group: 'conveyor', params: [{ name: 'speed', label: 'tốc độ', type: 'number', default: o.speedMmPerS ?? 100, min: 0, max: 1000, unit: 'mm/s' }] },
      { id: 'setDirection', name: 'SetDirection', kind: 'adapter', group: 'conveyor', params: [{ name: 'direction', label: 'chiều (1 hoặc -1)', type: 'number', default: 1, min: -1, max: 1 }] },
    ],
    inputSignals: [{ id: 'start_cmd', name: 'Lệnh chạy', type: 'bool', default: false }],
    outputSignals: [{ id: 'running', name: 'Đang chạy', type: 'bool', default: false }],
    behavior: { adapter: 'conveyor', config: {} },
    states: [{ id: 'running', name: 'Đang chạy', type: 'boolean' }, { id: 'speed', name: 'Tốc độ (mm/s)', type: 'number' }, { id: 'direction', name: 'Chiều', type: 'number' }, { id: 'count', name: 'Số vật trên băng', type: 'number' }],
  });
}
export interface SensorOptions { id: string; name?: string; zoneMm?: [number, number, number]; offsetMm?: [number, number, number]; kind?: 'proximity' | 'photoelectric' | 'limit' }
/** Sensor with a box detection zone (local frame). Detects scene objects by real position — never by timeline. */
export function createSensorDefinition(o: SensorOptions): DeviceDefinition {
  return DeviceDefinitionSchema.parse({
    id: o.id, name: o.name ?? 'Cảm biến', type: 'sensor',
    parts: [{ id: 'body', name: 'Thân cảm biến', parentId: null, model: box([20, 20, 40]), color: '#d0a020' }],
    parameters: { zoneX: o.zoneMm?.[0] ?? 40, zoneY: o.zoneMm?.[1] ?? 40, zoneZ: o.zoneMm?.[2] ?? 40, offsetX: o.offsetMm?.[0] ?? 0, offsetY: o.offsetMm?.[1] ?? 0, offsetZ: o.offsetMm?.[2] ?? 0, kind: o.kind ?? 'photoelectric' },
    outputSignals: [{ id: 'detected', name: 'Phát hiện vật', type: 'bool', default: false }],
    behavior: { adapter: 'sensor', config: {} },
    states: [{ id: 'detected', name: 'Phát hiện vật', type: 'boolean' }],
  });
}
export interface GripperOptions { id: string; name?: string; mountRobot?: string; tipZ?: number; grabRadiusMm?: number; openMm?: number; vacuum?: boolean }
/** Gripper (2-jaw prismatic mimic) or vacuum cup. Grasp rule is kinematic (see simulation-engine). */
export function createWorkcellGripperDefinition(o: GripperOptions): DeviceDefinition {
  const base = o.vacuum ? null : createGripperDefinition(o.id, o.openMm ?? 30);
  const acts = o.vacuum
    ? [{ id: 'vacuumOn', name: 'VacuumOn', kind: 'adapter', group: 'gripper' }, { id: 'vacuumOff', name: 'VacuumOff', kind: 'adapter', group: 'gripper' }]
    : [{ id: 'open', name: 'Open', kind: 'moveJointTo', jointId: 'jawL', target: 'max', group: 'gripper' }, { id: 'close', name: 'Close', kind: 'moveJointTo', jointId: 'jawL', target: 'min', group: 'gripper' }];
  return DeviceDefinitionSchema.parse({
    ...(base ?? { parts: [{ id: 'body', name: 'Giác hút', parentId: null, model: box([30, 30, 30]) }] }),
    id: o.id, name: o.name ?? (o.vacuum ? 'Giác hút chân không' : 'Tay kẹp'), type: 'gripper', actions: acts,
    parameters: { mountRobot: o.mountRobot ?? '', tipZ: o.tipZ ?? -40, grabRadius: o.grabRadiusMm ?? 15, vacuum: !!o.vacuum },
    inputSignals: [], outputSignals: [{ id: 'object_detected', name: 'Có vật', type: 'bool', default: false }, ...(o.vacuum ? [] : [{ id: 'closed', name: 'Đã đóng', type: 'bool', default: false }, { id: 'opened', name: 'Đã mở', type: 'bool', default: true }])],
    behavior: { adapter: 'gripper', config: {} },
    states: [{ id: 'holding', name: 'Đang giữ vật', type: 'boolean' }, { id: 'object', name: 'Vật đang giữ', type: 'string' }, { id: 'closed', name: 'Đã đóng', type: 'boolean' }, { id: 'opened', name: 'Đã mở', type: 'boolean' }, { id: 'moving', name: 'Đang chuyển động', type: 'boolean' }],
  });
}
/** Built-in DOBOT MG400 definition (actions drive the Dynamic Block Registry; behaviour = 'robot-4axis' adapter). */
export const MG400_DEFINITION: DeviceDefinition = DeviceDefinitionSchema.parse({
  id: 'builtin:mg400', name: 'DOBOT MG400', type: 'robot',
  parts: [{ id: 'base', name: 'base_link', parentId: null, model: { kind: 'none' } }],
  actions: [
    { id: 'moveJ', name: 'MoveJ', kind: 'adapter', group: 'motion', params: [{ name: 'target', label: 'đích', type: 'position' }] },
    { id: 'moveL', name: 'MoveL', kind: 'adapter', group: 'motion', params: [{ name: 'target', label: 'đích', type: 'position' }] },
    { id: 'home', name: 'Home', kind: 'adapter', group: 'motion' },
    { id: 'moveRelative', name: 'MoveRelative', kind: 'adapter', group: 'motion', params: [{ name: 'dx', type: 'number', default: 0, unit: 'mm' }, { name: 'dy', type: 'number', default: 0, unit: 'mm' }, { name: 'dz', type: 'number', default: 0, unit: 'mm' }, { name: 'dr', type: 'number', default: 0, unit: '°' }] },
    { id: 'moveJointRelative', name: 'MoveJointRelative', kind: 'adapter', group: 'motion', params: [{ name: 'joint', type: 'number', default: 1, min: 1, max: 4 }, { name: 'delta', type: 'number', default: 0, unit: '°' }] },
    { id: 'setSpeed', name: 'SetSpeed', kind: 'adapter', group: 'motion', params: [{ name: 'percent', type: 'number', default: 50, min: 1, max: 100, unit: '%' }] },
    { id: 'setAcceleration', name: 'SetAcceleration', kind: 'adapter', group: 'motion', params: [{ name: 'percent', type: 'number', default: 100, min: 1, max: 100, unit: '%' }] },
    { id: 'setTool', name: 'SetTool', kind: 'adapter', group: 'motion', params: [{ name: 'x', type: 'number', default: 0, unit: 'mm' }, { name: 'y', type: 'number', default: 0, unit: 'mm' }, { name: 'z', type: 'number', default: 0, unit: 'mm' }] },
  ],
  behavior: { adapter: 'robot-4axis', config: {} },
  states: [{ id: 'busy', name: 'Đang chuyển động', type: 'boolean' }, { id: 'j1', name: 'J1 (°)', type: 'number' }, { id: 'j2', name: 'J2 (°)', type: 'number' }, { id: 'j3', name: 'J3 (°)', type: 'number' }, { id: 'j4', name: 'J4 (°)', type: 'number' }, { id: 'x', name: 'TCP X (mm)', type: 'number' }, { id: 'y', name: 'TCP Y (mm)', type: 'number' }, { id: 'z', name: 'TCP Z (mm)', type: 'number' }, { id: 'r', name: 'TCP R (°)', type: 'number' }],
  inputSignals: [...Array.from({ length: 8 }, (_, i) => ({ id: `DI${i + 1}`, name: `DI${i + 1}`, type: 'bool' as const, default: false })), ...Array.from({ length: 2 }, (_, i) => ({ id: `AI${i + 1}`, name: `AI${i + 1}`, type: 'number' as const, default: 0 }))],
  outputSignals: [...Array.from({ length: 8 }, (_, i) => ({ id: `DO${i + 1}`, name: `DO${i + 1}`, type: 'bool' as const, default: false, programWritable: true })), ...Array.from({ length: 2 }, (_, i) => ({ id: `AO${i + 1}`, name: `AO${i + 1}`, type: 'number' as const, default: 0, programWritable: true }))],
});

/** Product source (feeder): action Spawn creates a graspable product at the object's origin. */
export function createProductSourceDefinition(o: { id: string; name?: string; sizeMm?: [number, number, number] }): DeviceDefinition {
  return DeviceDefinitionSchema.parse({
    id: o.id, name: o.name ?? 'Nguồn sản phẩm', type: 'mechanism',
    parts: [{ id: 'marker', name: 'Điểm sinh', parentId: null, model: box([20, 20, 4]), color: '#7a5' }],
    parameters: { sizeX: o.sizeMm?.[0] ?? 40, sizeY: o.sizeMm?.[1] ?? 40, sizeZ: o.sizeMm?.[2] ?? 30 },
    actions: [{ id: 'spawn', name: 'Spawn', kind: 'adapter', group: 'device', description: 'Tạo một sản phẩm mới tại vị trí nguồn' }],
    states: [{ id: 'spawned', name: 'Số sản phẩm đã tạo', type: 'number' }],
    behavior: { adapter: 'source', config: {} },
  });
}
