import { pointsBox, type Box, type Stroke } from '@inkdown/ink';
import { clusterStrokesByConnectivity } from './segment.js';

/**
 * 竖式的骨架：几行右对齐的笔画。
 *
 * 竖式跨行，按垂直间隙分行时它常被并成一行 ——
 * 分子分母上下叠着、竖式的上下两行挨得近，都会这样。
 * 所以这里不看间隙，看的是"同一个竖线上摞着几个符号"。
 *
 * 判据：
 *   - 高个子（接近正文高的）分量，同一个 x 范围上摞着两个以上 —— 竖式的骨架；
 *   - 这些分量按 y 分成两行以上。
 *
 * = 号的两条横线摞在同一个 x 上，但它们扁，不是高个子，认不出来。
 */

/** 竖式的一行：这一行里的笔画。 */
export interface ColumnBand {
  strokes: Stroke[];
  box: Box;
}

/** 竖式的骨架。 */
export interface ColumnLayout {
  bands: ColumnBand[];
  box: Box;
}

/** 竖起来的分量至少这么高才算正文的字（相对字高）。 */
const TALL_RATIO = 0.4;
/** 同一个竖线上的分量，x 范围要重叠到这个比例（取窄的一边）。 */
const STACK_OVERLAP_RATIO = 0.7;
/** 竖式旁边的内容拉开这么远就不算这一列（相对字高）。 */
const COLUMN_MARGIN_RATIO = 1.2;

/**
 * 一组笔画里有没有竖式的骨架。
 *
 * 没有就返回 null，调用方照旧按横排处理。
 */
export function detectColumnLayout(
  strokes: readonly Stroke[],
  charHeight: number,
): ColumnLayout | null {
  if (strokes.length < 2 || charHeight <= 0) return null;

  const components = clusterStrokesByConnectivity(strokes);
  if (components.length < 2) return null;
  const boxes = components.map((c) => pointsBox(c.flatMap((s) => s.points)));

  // 高个子：接近正文高的分量
  const tall = components
    .map((_, i) => i)
    .filter((i) => boxes[i]!.h >= charHeight * TALL_RATIO);
  if (tall.length < 2) return null;

  // 同一个竖线：x 范围高度重叠的高个子
  const parent = new Map<number, number>();
  const find = (x: number): number => {
    const p = parent.get(x) ?? x;
    if (p === x) return x;
    const root = find(p);
    parent.set(x, root);
    return root;
  };
  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };
  for (const i of tall) parent.set(i, i);
  for (let a = 0; a < tall.length; a++) {
    for (let b = a + 1; b < tall.length; b++) {
      const i = tall[a]!;
      const j = tall[b]!;
      if (stackedOnTopOf(boxes[i]!, boxes[j]!)) union(i, j);
    }
  }

  const stacks = new Map<number, number[]>();
  for (const i of tall) {
    const root = find(i);
    const list = stacks.get(root) ?? [];
    list.push(i);
    stacks.set(root, list);
  }

  for (const stack of stacks.values()) {
    if (stack.length < 2) continue;
    // 摞着的分量按 y 重叠分行：上下两行的字高范围不重叠
    const bands = bandByY(stack.map((i) => i), boxes);
    if (bands.length < 2) continue;

    // 这一列的横向范围
    const column = stack.map((i) => boxes[i]!);
    const x0 = Math.min(...column.map((b) => b.x));
    const x1 = Math.max(...column.map((b) => b.x + b.w));
    const y0 = Math.min(...column.map((b) => b.y));
    const y1 = Math.max(...column.map((b) => b.y + b.h));
    const margin = charHeight * COLUMN_MARGIN_RATIO;

    // 把这一列旁边的分量也拉进来：同一行的其他数字、运算符
    const picked: number[] = [];
    for (let i = 0; i < components.length; i++) {
      const b = boxes[i]!;
      if (b.x + b.w < x0 - margin || b.x > x1 + margin) continue;
      if (b.y + b.h < y0 - margin || b.y > y1 + margin) continue;
      picked.push(i);
    }

    const finalBands = bandByY(picked, boxes);
    if (finalBands.length < 2) continue;

    return {
      bands: finalBands.map((indices) => {
        const band = indices.flatMap((i) => components[i]!);
        return { strokes: band, box: pointsBox(band.flatMap((s) => s.points)) };
      }),
      box: {
        x: Math.min(...picked.map((i) => boxes[i]!.x)),
        y: Math.min(...picked.map((i) => boxes[i]!.y)),
        w: Math.max(...picked.map((i) => boxes[i]!.x + boxes[i]!.w))
          - Math.min(...picked.map((i) => boxes[i]!.x)),
        h: Math.max(...picked.map((i) => boxes[i]!.y + boxes[i]!.h))
          - Math.min(...picked.map((i) => boxes[i]!.y)),
      },
    };
  }

  return null;
}

/** 两个分量是不是上下摞在同一个竖线上。 */
function stackedOnTopOf(a: Box, b: Box): boolean {
  const overlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  if (overlap <= 0) return false;
  const narrow = Math.min(a.w, b.w);
  if (narrow <= 0) return false;
  return overlap >= narrow * STACK_OVERLAP_RATIO;
}

/**
 * 把若干分量按 y 分成几行。
 *
 * 行的判据是 y 范围重叠，不是间隙 —— 竖式上下两行挨得近，
 * 按间隙分不开。
 */
function bandByY(indices: readonly number[], boxes: readonly Box[]): number[][] {
  const sorted = [...indices].sort((a, b) => boxes[a]!.y - boxes[b]!.y);
  const bands: number[][] = [];
  let current: number[] = [];
  let top = Infinity;
  let bottom = -Infinity;

  for (const i of sorted) {
    const b = boxes[i]!;
    if (current.length > 0 && (b.y > bottom || b.y + b.h < top)) {
      bands.push(current);
      current = [];
      top = Infinity;
      bottom = -Infinity;
    }
    current.push(i);
    top = Math.min(top, b.y);
    bottom = Math.max(bottom, b.y + b.h);
  }
  if (current.length) bands.push(current);
  return bands;
}
