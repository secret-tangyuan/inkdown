import type { Box, Stroke } from '@inkdown/ink';
import { pointsBox } from '@inkdown/ink';
import { rowMetrics, type RowMetrics } from './metrics.js';
import type { Row } from './page.js';

/**
 * 场景：一行笔画的过分割结果。
 *
 * **故意切得比符号碎**：原子就是一根笔画。
 * 一个符号有几笔就是几个原子（"4" 三笔），两个挨得近的符号
 * 也会被切成好几段 —— 哪些原子该合成一个符号，交给求解器决定。
 *
 * 为什么要这么碎：几何上分不开的情况比想象中多。
 * 语料里 11% 的预测符号盖住了两个以上的真值符号，
 * 其中 89% 在横向上是连着的一段笔画 ——
 * 也就是说只要能按笔画重新分组，就能分开。
 * 按 x 投影切分做不到这件事（两个符号的包围盒本来就重叠），
 * 只有"把笔画重新分组"才做得到。
 *
 * 原子的顺序按**中心 x**排，不按左缘：
 * 一条很长的减号（横跨两个数字）按左缘排会插到别人前面，
 * 按中心排它就待在它该在的位置。
 */

/** 一个原子：一笔。 */
export interface Atom {
  strokes: Stroke[];
  box: Box;
  /** 中心 x —— 排序与算间隙都用它 */
  centre: number;
}

/** 相邻原子之间：能不能合在一起。 */
export interface Boundary {
  /** 间隙（相对字高） */
  gap: number;
  /** 是不是必须切开的固定切点 */
  fixed: boolean;
}

export interface Scene {
  row: Row;
  metrics: RowMetrics;
  atoms: Atom[];
  /** 相邻原子之间的边界，长度是 atoms.length - 1 */
  boundaries: Boundary[];
}

/** 固定切点的门槛：间隙到这个比例以上，两个原子一定不是同一个符号。 */
export const FIXED_CUT_GAP = 0.3;

/** 决策点的门槛：间隙小于这个比例的地方，切开还是合上由求解器定。 */
export const DECISION_GAP = 0.3;

/**
 * 把一行笔画切成原子。
 *
 * 原子 = 一笔，按中心 x 排序。
 */
export function buildScene(row: Row): Scene {
  const metrics = rowMetrics(row.strokes);
  const atoms: Atom[] = row.strokes.map((stroke) => {
    const box = pointsBox(stroke.points);
    return { strokes: [stroke], box, centre: box.x + box.w / 2 };
  });
  atoms.sort((a, b) => a.centre - b.centre);

  const scale = metrics.charHeight > 0 ? metrics.charHeight : 1;
  const boundaries: Boundary[] = [];
  for (let i = 1; i < atoms.length; i++) {
    const prev = atoms[i - 1]!;
    const cur = atoms[i]!;
    // 间隙：前一个原子的右缘到当前原子的左缘（负数就是重叠）
    const gap = (cur.box.x - (prev.box.x + prev.box.w)) / scale;
    boundaries.push({ gap, fixed: gap >= FIXED_CUT_GAP });
  }

  return { row, metrics, atoms, boundaries };
}

/** 原子之间的间隙（相对字高）；没有边界时是 Infinity。 */
export function gapAt(scene: Scene, index: number): number {
  const boundary = scene.boundaries[index - 1];
  return boundary ? boundary.gap : Infinity;
}

/** 这个位置是不是必须切开。 */
export function isFixedCut(scene: Scene, index: number): boolean {
  const boundary = scene.boundaries[index - 1];
  return boundary ? boundary.fixed : true;
}
