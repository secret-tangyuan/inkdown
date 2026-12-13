import { pointsBox, type Box, type Stroke } from '@inkdown/ink';

/**
 * 直线检测。
 *
 * 结构层要分清"这是横线"与"这是别的东西"：
 * 分数线是横线，减号是横线，等号是**两条**横线。
 *
 * 靠包围盒的比例去猜（"高度不到字高的 0.15、宽度超过 0.4"）不稳：
 * 手抖一笔，高度就超了，一根本该是横线的笔画就认不出来。
 * 线的判据本来该是"这串点几乎在一条直线上"。
 */

/** 一条笔画的骨架拟合。 */
export interface StrokeLine {
  /** 与水平方向的夹角（弧度，0 是水平，正数向上） */
  angle: number;
  /** 点到拟合直线的平均距离 */
  residual: number;
  /** 拟合直线的长度 */
  length: number;
  /** 拟合直线的两端 */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** 与水平的夹角不超过这个数，就算横（差不多 12 度）。 */
const HORIZONTAL_ANGLE = 0.21;
/** 与竖直的夹角不超过这个数，就算竖。 */
const VERTICAL_ANGLE = 0.21;
/** 点到直线的平均距离不超过字高的这个比例，就算直。 */
const STRAIGHT_RESIDUAL_RATIO = 0.06;
/** 短于字高的这个比例的线不算线（一个点、一下笔不算）。 */
const MIN_LINE_RATIO = 0.12;

/**
 * 拟合一条笔画的骨架。
 *
 * 用的是主方向：点集的协方差矩阵的主特征向量。
 * 笔画太短或者退化（只有一个点）时给不出方向，返回 null。
 */
export function fitLine(stroke: Stroke): StrokeLine | null {
  const points = stroke.points;
  if (points.length < 2) return null;

  let sx = 0;
  let sy = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
  }
  const mx = sx / points.length;
  const my = sy / points.length;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of points) {
    const dx = p.x - mx;
    const dy = p.y - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  // 主方向角：协方差矩阵最大特征值对应的方向
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const ux = Math.cos(theta);
  const uy = Math.sin(theta);

  // 残差：点到主轴的垂距
  let residual = 0;
  for (const p of points) {
    const dx = p.x - mx;
    const dy = p.y - my;
    residual += Math.abs(dx * uy - dy * ux);
  }
  residual /= points.length;

  // 沿主轴的跨度
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of points) {
    const t = (p.x - mx) * ux + (p.y - my) * uy;
    if (t < lo) lo = t;
    if (t > hi) hi = t;
  }
  const length = hi - lo;

  // 夹角归到 -90~90 度：横与竖只差方向，符号无所谓
  let angle = theta;
  while (angle > Math.PI / 2) angle -= Math.PI;
  while (angle < -Math.PI / 2) angle += Math.PI;

  return {
    angle,
    residual,
    length,
    x0: mx + ux * lo,
    y0: my + uy * lo,
    x1: mx + ux * hi,
    y1: my + uy * hi,
  };
}

/** 这条笔画是不是一根横线。 */
export function isHorizontalLine(stroke: Stroke, charHeight: number): boolean {
  const fit = fitLine(stroke);
  if (!fit) return false;
  if (Math.abs(fit.angle) > HORIZONTAL_ANGLE) return false;
  if (fit.residual > charHeight * STRAIGHT_RESIDUAL_RATIO) return false;
  return fit.length >= charHeight * MIN_LINE_RATIO;
}

/** 这条笔画是不是一根竖线。 */
export function isVerticalLine(stroke: Stroke, charHeight: number): boolean {
  const fit = fitLine(stroke);
  if (!fit) return false;
  if (Math.abs(Math.abs(fit.angle) - Math.PI / 2) > VERTICAL_ANGLE) return false;
  if (fit.residual > charHeight * STRAIGHT_RESIDUAL_RATIO) return false;
  return fit.length >= charHeight * MIN_LINE_RATIO;
}

/**
 * 一段笔画是不是"几条横线堆在一起"。
 *
 * 等号是两条横线，减号是一条 —— 它们不是角标。
 * 角标是个小字（上标 2、下标 1），有笔画也有拐弯。
 */
export function isFlatMark(strokes: readonly Stroke[], charHeight: number): boolean {
  if (strokes.length === 0) return false;
  return strokes.every((s) => isHorizontalLine(s, charHeight));
}

/** 一组横杠：水平方向上挨着的几根横线。 */
export interface Bar {
  /** 组成这根横杠的笔画 */
  strokes: Stroke[];
  /** 横杠的范围 */
  box: Box;
  /** 里面有几根线 */
  count: number;
}

/**
 * 把横笔归成横杠。
 *
 * 同一根分数线有时分两截画，要并成一根 ——
 * 分成两根，两根都找不到"上下有内容"，分式就认不出来了。
 */
export function horizontalBars(strokes: readonly Stroke[], charHeight: number): Bar[] {
  const lines = strokes.filter((s) => isHorizontalLine(s, charHeight));
  if (lines.length === 0) return [];

  const sorted = [...lines].sort((a, b) => {
    const ba = pointsBox(a.points);
    const bb = pointsBox(b.points);
    return ba.y + ba.h / 2 - (bb.y + bb.h / 2);
  });

  const groups: Stroke[][] = [];
  for (const stroke of sorted) {
    const box = pointsBox(stroke.points);
    const centre = box.y + box.h / 2;
    const last = groups[groups.length - 1];
    if (last) {
      const lastBox = pointsBox(last[last.length - 1]!.points);
      const lastCentre = lastBox.y + lastBox.h / 2;
      const sameLine = Math.abs(centre - lastCentre) <= charHeight * 0.08;
      // 两段之间的空隙：重叠时是负的，量的是"隔开多远"
      const gap = Math.max(box.x, lastBox.x) - Math.min(box.x + box.w, lastBox.x + lastBox.w);
      if (sameLine && gap <= charHeight * 0.3) {
        last.push(stroke);
        continue;
      }
    }
    groups.push([stroke]);
  }

  return groups.map((group) => {
    const boxes = group.map((s) => pointsBox(s.points));
    return {
      strokes: group,
      box: {
        x: Math.min(...boxes.map((b) => b.x)),
        y: Math.min(...boxes.map((b) => b.y)),
        w: Math.max(...boxes.map((b) => b.x + b.w)) - Math.min(...boxes.map((b) => b.x)),
        h: Math.max(...boxes.map((b) => b.y + b.h)) - Math.min(...boxes.map((b) => b.y)),
      },
      count: group.length,
    };
  });
}
