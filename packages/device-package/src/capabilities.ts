import type { DevicePackage, PackageIssue } from './types';

/**
 * Capability registry: the ONLY place that says what this build of the studio can run. A package that requires anything else is
 * rejected with the reason — never accepted and silently degraded. Adding cylinders, grippers or conveyors later means adding
 * their capability ids, solver ids and behavior ids here and registering the engine that implements them.
 */
export const SUPPORTED_CAPABILITIES: readonly string[] = [
  'robot.serial-chain-v1', 'robot.coupled-tree-v1', 'controller.integrated-v1', 'controller.external-v1', 'mechanical.attach-v1', 'io.digital-v1', 'sensor.object-detector-v1',
];
export const SUPPORTED_SOLVERS: Record<string, string> = { 'serial-chain-v1': 'pose6', 'coupled-tree-v1': 'position-yaw' };
export const SUPPORTED_BEHAVIORS: readonly string[] = ['object-detector-v1'];
export const SUPPORTED_SETUP_PROFILES: Record<string, string> = { 'object-detector-v1': 'sensor-one-di-v1' };

/** Why this package cannot run here (empty = runnable). */
export function unsupportedReasons(pkg: Pick<DevicePackage, 'manifest' | 'device'>): PackageIssue[] {
  const out: PackageIssue[] = [];
  for (const c of pkg.manifest.requiredCapabilities) if (!SUPPORTED_CAPABILITIES.includes(c)) out.push({ code: 'CAPABILITY_UNSUPPORTED', message: `Capability "${c}" chưa được phiên bản này hỗ trợ`, path: 'manifest.requiredCapabilities' });
  const k = pkg.device.kinematics;
  if (pkg.manifest.kind === 'robot' && k) {
    if (!(k.solverId in SUPPORTED_SOLVERS)) out.push({ code: 'SOLVER_UNSUPPORTED', message: `Solver "${k.solverId}" chưa được hỗ trợ (đã hỗ trợ: ${Object.keys(SUPPORTED_SOLVERS).join(', ')})`, path: 'device.kinematics.solverId' });
    else if (SUPPORTED_SOLVERS[k.solverId] !== k.taskSpace) out.push({ code: 'TASKSPACE_UNSUPPORTED', message: `Solver "${k.solverId}" chỉ hỗ trợ taskSpace "${SUPPORTED_SOLVERS[k.solverId]}", gói khai báo "${k.taskSpace}"`, path: 'device.kinematics.taskSpace' });
  }
  if (pkg.manifest.kind !== 'robot' && pkg.manifest.kind !== 'sensor') out.push({ code: 'KIND_UNSUPPORTED', message: `Loại thiết bị "${pkg.manifest.kind}" chưa được hỗ trợ trong giai đoạn này (đã hỗ trợ: robot, sensor)`, path: 'manifest.kind' });
  const b = pkg.device.behavior;
  if (b && !SUPPORTED_BEHAVIORS.includes(b.id)) out.push({ code: 'BEHAVIOR_UNSUPPORTED', message: `Behavior "${b.id}" chưa được hỗ trợ`, path: 'device.behavior.id' });
  return out;
}
