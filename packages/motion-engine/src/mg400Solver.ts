import { forwardKinematics, inverseKinematics, validateLimits, type JointLimits4, type Joints4, type ToolOffset, MG400_URDF_LIMITS_DEG } from '@iss/kinematics-engine';
import type { RobotSolver } from './controller';

const toJ = (a: number[]): Joints4 => ({ j1: a[0]!, j2: a[1]!, j3: a[2]!, j4: a[3]! });
const fromJ = (j: Joints4): number[] => [j.j1, j.j2, j.j3, j.j4];

export function createMg400Solver(tool: ToolOffset = { x: 0, y: 0, z: 0 }, limits: JointLimits4 = MG400_URDF_LIMITS_DEG): RobotSolver {
  return {
    jointCount: 4,
    fk: (j) => { const p = forwardKinematics(toJ(j), tool); return [p.x, p.y, p.z, p.r]; },
    ik(pose, ref) {
      const r = inverseKinematics({ x: pose[0]!, y: pose[1]!, z: pose[2]!, r: pose[3]! }, { tool, limits, reference: toJ(ref) });
      if (!r.best) return { error: r.failure === 'no-solution-within-limits' ? 'Nghiệm IK vi phạm giới hạn khớp' : r.failure === 'singular-base-axis' ? 'Điểm nằm trên trục J1 (kỳ dị)' : 'Điểm nằm ngoài vùng làm việc' };
      return { joints: fromJ(r.best.joints) };
    },
    checkLimits(j) {
      const v = validateLimits(toJ(j), limits);
      return v.length ? `Vi phạm giới hạn ${v.map((x) => `${x.joint.toUpperCase()}=${x.value.toFixed(2)}° ∉ [${x.min.toFixed(1)}, ${x.max.toFixed(1)}]`).join(', ')}` : null;
    },
  };
}
