/**
 * 几何求解的 IR 契约。
 *
 * 识别层最终需要把笔迹转成这里描述的图元与约束，求解层负责解约束。
 * 本阶段只固定类型边界，求解器尚未实现。
 */

export type Vec2 = { x: number; y: number };

export type GeoPrimitive =
  | { kind: 'point'; id: string; at: Vec2; label?: string }
  | { kind: 'segment'; id: string; from: string; to: string }
  | { kind: 'circle'; id: string; center: string; radius: number }
  | { kind: 'polyline'; id: string; points: string[] };

export type GeoConstraint =
  | { kind: 'equal-length'; a: string; b: string }
  | { kind: 'parallel'; a: string; b: string }
  | { kind: 'perpendicular'; a: string; b: string }
  | { kind: 'tangent'; line: string; circle: string }
  | { kind: 'incircle'; circle: string; triangle: string[] }
  | { kind: 'angle-value'; at: string; degrees: number }
  | { kind: 'length-value'; of: string; value: number };

export interface GeoScene {
  primitives: GeoPrimitive[];
  constraints: GeoConstraint[];
  /** 题目中给出的文字描述 */
  prompt?: string;
}
