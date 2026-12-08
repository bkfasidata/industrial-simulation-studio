/** Joint values in DEGREES (J1..J4), Cartesian pose in mm / degrees. */
export interface Joints4 { j1: number; j2: number; j3: number; j4: number }
export interface CartesianPose { x: number; y: number; z: number; r: number }
/** Tool offset in the flange frame (mm). Flange frame yaws with R. */
export interface ToolOffset { x: number; y: number; z: number }
export const ZERO_TOOL: ToolOffset = { x: 0, y: 0, z: 0 };
export interface JointLimit { min: number; max: number }
export type JointLimits4 = Record<keyof Joints4, JointLimit>;
export interface LimitViolation { joint: keyof Joints4; value: number; min: number; max: number }
export interface IkSolution {
  joints: Joints4;
  branch: 'elbow-up' | 'elbow-down';
  base: 'front' | 'back';
  withinLimits: boolean;
  violations: LimitViolation[];
  nearSingularity: boolean;
}
export type IkFailure = 'unreachable-too-far' | 'unreachable-too-close' | 'no-solution-within-limits' | 'singular-base-axis';
export interface IkResult {
  /** All geometrically valid solutions (may violate limits; check `withinLimits`). */
  solutions: IkSolution[];
  /** Best solution within limits, chosen nearest to reference (or first by branch preference). */
  best: IkSolution | null;
  failure: IkFailure | null;
}
