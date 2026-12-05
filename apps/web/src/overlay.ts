/**
 * 覆盖原位的贴合计算。
 *
 * 规整后的符号要盖在用户原来写的位置上：每个符号的墨迹框对齐原来的包围盒，
 * 宽高都跟原来一样。这里只算横纵缩放，画字在 app.ts。
 */

/** 量字形用的参考字号：在这个字号下量一次墨迹框，之后只做缩放。 */
export const REF_SIZE = 100;

/**
 * 字形墨迹框相对落笔点（基线原点）的范围，单位是参考字号下的像素。
 * 浏览器量出来就是这四个数，横纵缩放后墨迹框正好落进目标框。
 */
export interface InkMetrics {
  /** 墨迹左缘离落笔点多远（向左为正） */
  left: number;
  /** 墨迹右缘离落笔点多远 */
  right: number;
  /** 墨迹上缘离基线多远（向上为正） */
  ascent: number;
  /** 墨迹下缘离基线多远（向下为正） */
  descent: number;
}

export const inkWidth = (m: InkMetrics): number => m.left + m.right;
export const inkHeight = (m: InkMetrics): number => m.ascent + m.descent;

/** 宽高比超过这个值的字形算扁符号：减号这类横笔，高度只反映笔画粗细与抖动。 */
export const FLAT_ASPECT = 2.5;
/** 普通符号最多允许的横向变形：手写的 1 窄、0 宽，字形跟着收放，但不能走形。 */
export const MAX_SQUASH = 1.5;
/** 扁符号最多允许的横向拉伸（相对整行字号）：一条长减号要盖住原来那么长。 */
export const MAX_STRETCH = 8;
/** 扁符号的纵向缩放不低于整行字高的这个比例：横线只剩笔宽时不该画成一根头发丝。 */
export const FLAT_MIN_RATIO = 0.3;

export function isFlat(m: InkMetrics): boolean {
  const h = inkHeight(m);
  return h <= 0 || inkWidth(m) / h >= FLAT_ASPECT;
}

export interface FitLimits {
  /** 整行字高对应的纵向缩放（字高 ÷ 数字的墨迹高） */
  rowScale: number;
  /** 字号下限（像素） */
  minSize: number;
  /** 字号上限（像素） */
  maxSize: number;
}

export interface Fit {
  sx: number;
  sy: number;
}

const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));

/**
 * 把字形贴合到目标框，返回横纵缩放。
 *
 * - 普通符号：纵向按目标高度，横向跟随目标宽度，最多变形 MAX_SQUASH 倍。
 *   高度优先：字高决定这一行读起来多大，宽度只在不走形的范围内跟随。
 * - 扁符号：纵向不超过整行字高（一条歪斜的横线不该被撑成粗杠），
 *   也不低于它的 FLAT_MIN_RATIO（横线只剩笔宽时，按笔宽算出来的字号太小，
 *   横向拉伸的余量就没了，长度盖不住原来那么长）。横向最多拉伸 MAX_STRETCH 倍。
 */
export function fitInk(m: InkMetrics, target: { w: number; h: number }, limits: FitLimits): Fit {
  const w = inkWidth(m);
  const h = inkHeight(m);
  if (w <= 0 || h <= 0 || target.w <= 0 || target.h <= 0) {
    const s = limits.minSize / REF_SIZE;
    return { sx: s, sy: s };
  }

  let sx = target.w / w;
  let sy = target.h / h;

  if (isFlat(m)) {
    const top = Math.max(limits.rowScale, limits.minSize / REF_SIZE);
    const floor = Math.min(top, Math.max(limits.rowScale * FLAT_MIN_RATIO, limits.minSize / REF_SIZE));
    sy = Math.max(floor, Math.min(sy, top));
    sx = clamp(sx, sy / MAX_STRETCH, Math.max(sy, top) * MAX_STRETCH);
  } else {
    sx = clamp(sx, sy / MAX_SQUASH, sy * MAX_SQUASH);
  }

  const size = sy * REF_SIZE;
  if (size > limits.maxSize) {
    const k = limits.maxSize / size;
    sx *= k;
    sy *= k;
  } else if (size < limits.minSize) {
    const k = limits.minSize / size;
    sx *= k;
    sy *= k;
  }
  return { sx, sy };
}
