import { sampleRelation, type Point, type Relation } from '@inkdown/core';
import type { Box } from '@inkdown/ink';

/**
 * 函数图象小模块：一块坐标轴 + 一条曲线。
 *
 * 数学（解析式、采样、拟合）都在 `@inkdown/core` 的 plot.ts；
 * 这里只管模块的状态与画布绘制。
 */
export interface GraphModule {
  id: string;
  /** 模块的范围（世界坐标） */
  box: Box;
  /** 坐标原点（世界坐标） */
  origin: Point;
  /** 一个单位多少像素 */
  unit: number;
  /** 已绑定的解析式（y = f(x) 或 x = g(y)） */
  relation?: Relation;
  /** 解析式文字（手写的原样文字，或者拟合出来的式子） */
  label?: string;
  /** 这条曲线怎么来的 */
  source?: 'relation' | 'fit-line' | 'fit-quadratic' | 'free';
  /** 「其他函数」：保留原笔迹的折线（世界坐标） */
  freehand?: Point[];
  /** 解析式来自哪一行手写：那一行被擦掉后解析式跟着失效 */
  rowSignature?: string;
}

export interface GraphColors {
  axis: string;
  curve: string;
  label: string;
}

/**
 * 用两条交叉的线（一条横、一条竖）生成坐标轴模块。
 *
 * 原点是两条线的交点，模块范围与两条线围出来的范围一致（略放宽一点）。
 */
export function createGraphModule(
  id: string,
  horizontal: { a: Point; b: Point },
  vertical: { a: Point; b: Point },
): GraphModule {
  const hx1 = Math.min(horizontal.a.x, horizontal.b.x);
  const hx2 = Math.max(horizontal.a.x, horizontal.b.x);
  const vy1 = Math.min(vertical.a.y, vertical.b.y);
  const vy2 = Math.max(vertical.a.y, vertical.b.y);
  const ox = (vertical.a.x + vertical.b.x) / 2;
  const oy = (horizontal.a.y + horizontal.b.y) / 2;
  const left = Math.max(0, Math.min(hx1, ox));
  const right = Math.max(hx2, ox);
  const top = Math.max(0, Math.min(vy1, oy));
  const bottom = Math.max(vy2, oy);
  const halfW = Math.max(40, right - left);
  const halfH = Math.max(40, bottom - top);
  const pad = 10;
  const box: Box = {
    x: left - pad,
    y: top - pad,
    w: right - left + pad * 2,
    h: bottom - top + pad * 2,
  };
  const unit = Math.min(60, Math.max(12, Math.min(halfW, halfH) / 3));
  return { id, box, origin: { x: ox, y: oy }, unit };
}

/** 点是否落在模块范围内（带一点外扩） */
export function graphHit(m: GraphModule, p: Point, pad = 0): boolean {
  return p.x >= m.box.x - pad && p.x <= m.box.x + m.box.w + pad && p.y >= m.box.y - pad && p.y <= m.box.y + m.box.h + pad;
}

/** 手指画的点 → 拟合用的坐标（按模块单位当数值，原点在坐标轴交点） */
export function toMathPoints(m: GraphModule, points: readonly Point[]): Point[] {
  return points.map((p) => ({ x: (p.x - m.origin.x) / m.unit, y: (m.origin.y - p.y) / m.unit }));
}

/** 解析式在模块上采样出来的世界坐标点（画图用） */
export function relationWorldPoints(m: GraphModule, rel: Relation, n = 180): Point[] {
  const left = (m.box.x - m.origin.x) / m.unit;
  const right = (m.box.x + m.box.w - m.origin.x) / m.unit;
  const top = (m.origin.y - m.box.y) / m.unit;
  const bottom = (m.origin.y - (m.box.y + m.box.h)) / m.unit;
  const [lo, hi] = rel.kind === 'y-of-x' ? [left, right] : [Math.min(top, bottom), Math.max(top, bottom)];
  return sampleRelation(rel, lo, hi, n).map((p) => ({
    x: m.origin.x + p.x * m.unit,
    y: m.origin.y - p.y * m.unit,
  }));
}

/**
 * 画的线是否贴着解析式的曲线（自动贴合用）。
 *
 * 大部分点落在这条曲线上方/下方一个单元的范围内就算贴合。
 */
export function liesOnRelation(m: GraphModule, rel: Relation, points: readonly Point[]): boolean {
  if (points.length < 3) return false;
  const sampled = relationWorldPoints(m, rel, 240);
  if (sampled.length < 2) return false;
  const tolerance = Math.max(12, m.unit * 0.9);
  let close = 0;
  for (const p of points) {
    let best = Infinity;
    for (const q of sampled) {
      const d = (q.x - p.x) * (q.x - p.x) + (q.y - p.y) * (q.y - p.y);
      if (d < best) best = d;
    }
    if (Math.sqrt(best) <= tolerance) close++;
  }
  return close >= points.length * 0.6;
}

/** 画一个函数图象模块：坐标轴、刻度、曲线、解析式文字。 */
export function drawGraphModule(ctx: CanvasRenderingContext2D, m: GraphModule, colors: GraphColors): void {
  const { box, origin, unit } = m;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 坐标轴
  ctx.strokeStyle = colors.axis;
  ctx.fillStyle = colors.axis;
  ctx.lineWidth = 1.5;
  const left = box.x + 4;
  const right = box.x + box.w - 4;
  const top = box.y + 4;
  const bottom = box.y + box.h - 4;
  ctx.beginPath();
  ctx.moveTo(left, origin.y);
  ctx.lineTo(right, origin.y);
  ctx.moveTo(origin.x, bottom);
  ctx.lineTo(origin.x, top);
  ctx.stroke();
  // 轴箭头：x 向右、y 向上
  const head = 8;
  ctx.beginPath();
  ctx.moveTo(right, origin.y);
  ctx.lineTo(right - head, origin.y - head * 0.5);
  ctx.lineTo(right - head, origin.y + head * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(origin.x, top);
  ctx.lineTo(origin.x - head * 0.5, top + head);
  ctx.lineTo(origin.x + head * 0.5, top + head);
  ctx.closePath();
  ctx.fill();

  // 刻度
  ctx.lineWidth = 1;
  const tick = 4;
  if (unit >= 9) {
    ctx.beginPath();
    for (let k = 1; origin.x + k * unit <= right - 6; k++) {
      const x = origin.x + k * unit;
      ctx.moveTo(x, origin.y - tick / 2);
      ctx.lineTo(x, origin.y + tick / 2);
    }
    for (let k = 1; origin.x - k * unit >= left + 6; k++) {
      const x = origin.x - k * unit;
      ctx.moveTo(x, origin.y - tick / 2);
      ctx.lineTo(x, origin.y + tick / 2);
    }
    for (let k = 1; origin.y - k * unit >= top + 8; k++) {
      const y = origin.y - k * unit;
      ctx.moveTo(origin.x - tick / 2, y);
      ctx.lineTo(origin.x + tick / 2, y);
      if (origin.y + k * unit <= bottom - 6) {
        ctx.moveTo(origin.x - tick / 2, origin.y + k * unit);
        ctx.lineTo(origin.x + tick / 2, origin.y + k * unit);
      }
    }
    ctx.stroke();
  }

  // 曲线（裁在模块范围内）
  const points = m.relation
    ? relationWorldPoints(m, m.relation)
    : m.freehand ?? [];
  if (points.length > 1) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.w, box.h);
    ctx.clip();
    ctx.strokeStyle = colors.curve;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    let prev: Point | null = null;
    for (const p of points) {
      // 渐近线两侧不相连
      const jump = prev && Math.abs(p.y - prev.y) > box.h * 1.4;
      if (!prev || jump) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
      prev = p;
    }
    ctx.stroke();
    ctx.restore();
  }

  // 解析式文字
  if (m.label) {
    ctx.fillStyle = colors.label;
    ctx.font = '600 16px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textBaseline = 'bottom';
    const labelY = box.y - 6 < 4 ? box.y + 20 : box.y - 6;
    ctx.fillText(m.label, box.x + 6, labelY);
  }
  ctx.restore();
}
