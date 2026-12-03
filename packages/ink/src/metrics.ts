import { pointsBox } from './geometry.js';
import type { Stroke } from './types.js';

/**
 * 纸面的参考字高（屏幕像素）。
 *
 * 取所有笔画高度的上界附近，而不是中位数：
 * 一个算式里数字的高度相近，但等号、减号这类横笔高度为零，
 * 中位数会被这些矮笔画拉低，导致同一行粗细不一。
 *
 * 上界能代表"字有多大"，横笔不影响它。
 */
export function referenceHeight(strokes: readonly Stroke[]): number {
  let max = 0;
  for (const s of strokes) {
    const box = pointsBox(s.points);
    if (box.h > max) max = box.h;
  }
  return max;
}
