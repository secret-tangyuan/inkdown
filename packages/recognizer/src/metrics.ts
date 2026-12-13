import { pointsBox, type Box, type Stroke } from '@inkdown/ink';

/**
 * 一行笔画的度量。
 *
 * 结构层的判据全是"相对字高多少"，
 * 所以字高估错，判据就全歪。
 *
 * **字高不能取笔画高度的中位数。** 一行里短笔画很多：
 * 加号的竖、字母、小数点、等号的两条横线（高度为零），
 * 中位数会被它们拉下去 —— 实测一行 `1+1=a`（数字 100 像素高）
 * 用中位数算出来只有 26，不到真值的四分之一。
 * 拿这个数去比 0.4 字高的分数线、0.3~0.65 字高的角标，
 * 判出来的形状全是错的。
 *
 * 所以字高取**高分位**：正文的笔画占多数时，
 * 高分位落在正文的高度上；短笔画再多也拉不动它。
 */

/** 一行的度量。 */
export interface RowMetrics {
  /** 基线：正文坐的那条水平线 */
  baseline: number;
  /** 字高：正文有多高 */
  charHeight: number;
  /** x 高：矮字（字母、小写数字）的高度 */
  xHeight: number;
  /** 整行的上沿 */
  top: number;
  /** 整行的下沿 */
  bottom: number;
}

/** 高分位取到的下标。 */
function percentileIndex(sorted: readonly number[], ratio: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.round((sorted.length - 1) * ratio);
  return Math.min(sorted.length - 1, Math.max(0, index));
}

/**
 * 一行笔画的度量。
 *
 * 行是空的或全是退化笔画时给出零值，
 * 调用方按"没有度量"处理（整行当成一块）。
 */
export function rowMetrics(strokes: readonly Stroke[]): RowMetrics {
  if (strokes.length === 0) {
    return { baseline: 0, charHeight: 0, xHeight: 0, top: 0, bottom: 0 };
  }
  const boxes = strokes.map((s) => pointsBox(s.points));
  const heights = boxes.map((b) => b.h).filter((h) => h > 0).sort((a, b) => a - b);
  if (heights.length === 0) {
    // 全是横线：没有高度可量，当成一行扁扁的东西
    const ys = boxes.map((b) => b.y);
    const top = Math.min(...ys);
    const bottom = Math.max(...ys);
    return { baseline: bottom, charHeight: 0, xHeight: 0, top, bottom };
  }

  // 字高：高笔画的高度。正文占多数时高分位就落在正文上，
  // 短笔画再多也拉不动。
  const charHeight = heights[percentileIndex(heights, 0.75)]!;

  // 基线：高笔画下沿的中位数。
  // 少数带下伸部的字母（g、y）不会把基线带偏。
  const tall = boxes.filter((b) => b.h >= charHeight * 0.6);
  const bottoms = (tall.length ? tall : boxes).map((b) => b.y + b.h).sort((a, b) => a - b);
  const baseline = bottoms[percentileIndex(bottoms, 0.5)]!;

  // x 高：矮笔画的高度。没有矮字就按字高的一半估。
  const short = heights.filter((h) => h < charHeight * 0.6);
  const xHeight = short.length ? short[percentileIndex(short, 0.5)]! : charHeight * 0.5;

  const top = Math.min(...boxes.map((b) => b.y));
  const bottom = Math.max(...boxes.map((b) => b.y + b.h));
  return { baseline, charHeight, xHeight, top, bottom };
}

/** 一行里最高与最低处之间的跨度。 */
export function rowSpan(boxes: readonly Box[]): number {
  if (boxes.length === 0) return 0;
  const top = Math.min(...boxes.map((b) => b.y));
  const bottom = Math.max(...boxes.map((b) => b.y + b.h));
  return bottom - top;
}
