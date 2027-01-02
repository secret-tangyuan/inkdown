import { distanceToRuns, sampleRelation, type Point, type Relation, type Vec2 } from '@inkdown/core';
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
  /**
   * 用户自己手画/拟合出来的那条曲线。
   *
   * 绑定解析式是叠在上面的一层：解析式那一行被擦掉后可以恢复回这一条，
   * 手画的线也就不会被悄悄覆盖掉。
   */
  own?: {
    /** 「其他函数」没有解析式，只有原笔迹折线 */
    relation?: Relation;
    label: string;
    source: 'fit-line' | 'fit-quadratic' | 'free';
    freehand?: Vec2[];
  };
}

export interface GraphColors {
  axis: string;
  curve: string;
  label: string;
}

export interface GraphDrawOptions extends GraphColors {
  /** 画布平移量（screen = world + view），默认 (0, 0) */
  view?: Vec2;
  /** 是否画刻度数字与轴名，默认画 */
  detailed?: boolean;
  /** 函数模式下给模块画一圈淡虚线框 */
  active?: boolean;
  /** 选中的模块：框加粗、用强调色 */
  selected?: boolean;
}

/** 选中框的强调色（与纸面的印刷蓝一致） */
const SELECTED_COLOR = '#2A4EC4';

/**
 * 用两条交叉的线（一条横、一条竖）生成坐标轴模块。
 *
 * 原点是两条线的交点，模块范围就是两条线段围出来的范围（略放宽一点）。
 * 范围不钳在 0 以上：纸面平移到负坐标后照样能画十字。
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
  const left = Math.min(hx1, ox);
  const right = Math.max(hx2, ox);
  const top = Math.min(vy1, oy);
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

/** 模块范围与一个矩形之间的距离（相交或包含为 0） */
export function graphDistance(m: GraphModule, box: Box): number {
  const a = m.box;
  const dx = Math.max(0, a.x - (box.x + box.w), box.x - (a.x + a.w));
  const dy = Math.max(0, a.y - (box.y + box.h), box.y - (a.y + a.h));
  return Math.hypot(dx, dy);
}

/** 采样缓存：键里带模块范围与解析式，换了就自然失效 */
const relationCache = new Map<string, Vec2[][]>();
const RELATION_CACHE_LIMIT = 64;

function relationCacheKey(m: GraphModule, rel: Relation): string {
  const { box } = m;
  return `${m.id}|${box.x},${box.y},${box.w},${box.h}|${JSON.stringify(rel)}`;
}

/**
 * 解析式在模块上采样出来的世界坐标点列（每段已断开，画图用）。
 *
 * 结果按模块与解析式缓存：同一帧重画、贴合判定都复用，不用每次重新求值。
 */
export function relationWorldPoints(m: GraphModule, rel: Relation): Vec2[][] {
  const key = relationCacheKey(m, rel);
  const cached = relationCache.get(key);
  if (cached) return cached;

  const left = (m.box.x - m.origin.x) / m.unit;
  const right = (m.box.x + m.box.w - m.origin.x) / m.unit;
  const top = (m.origin.y - m.box.y) / m.unit;
  const bottom = (m.origin.y - (m.box.y + m.box.h)) / m.unit;
  const [lo, hi] = rel.kind === 'y-of-x' ? [left, right] : [Math.min(top, bottom), Math.max(top, bottom)];
  // 因变量跳变超过模块高度 1.4 倍就当作渐近线断开（单位是数学坐标）
  const maxJump = (m.box.h / m.unit) * 1.4;
  const runs = sampleRelation(rel, lo, hi, 180, maxJump).map((run) =>
    run.map((p) => ({
      x: m.origin.x + p.x * m.unit,
      y: m.origin.y - p.y * m.unit,
    })),
  );
  if (relationCache.size >= RELATION_CACHE_LIMIT) relationCache.clear();
  relationCache.set(key, runs);
  return runs;
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, value));
}

/**
 * 画的线是否贴着解析式的曲线（自动贴合用）。
 *
 * 换成数学坐标后按折线距离算，容差跟着模块单位走（clamp(unit×0.35, 8, 18) 像素）；
 * 至少 3 个点、且 ≥ 70% 的点在容差内才算贴着。
 */
export function liesOnRelation(m: GraphModule, rel: Relation, points: readonly Point[]): boolean {
  if (points.length < 3) return false;
  const worldRuns = relationWorldPoints(m, rel);
  if (!worldRuns.some((run) => run.length > 0)) return false;
  const mathRuns = worldRuns.map((run) =>
    run.map((p) => ({ x: (p.x - m.origin.x) / m.unit, y: (m.origin.y - p.y) / m.unit })),
  );
  const tolerance = clamp(m.unit * 0.35, 8, 18) / m.unit;
  let close = 0;
  for (const p of points) {
    const q = { x: (p.x - m.origin.x) / m.unit, y: (m.origin.y - p.y) / m.unit };
    if (distanceToRuns(mathRuns, q, rel.kind) <= tolerance) close++;
  }
  return close >= points.length * 0.7;
}

/** 画一个函数图象模块：坐标轴、刻度、曲线、解析式文字。 */
export function drawGraphModule(
  ctx: CanvasRenderingContext2D,
  m: GraphModule,
  opts: GraphDrawOptions,
): void {
  const colors = opts;
  const view = opts.view ?? { x: 0, y: 0 };
  const detailed = opts.detailed ?? true;
  const active = opts.active ?? false;
  const selected = opts.selected ?? false;
  const { box, origin, unit } = m;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 函数模式下的淡虚线框 / 选中时的强调框
  if (active || selected) {
    ctx.save();
    ctx.beginPath();
    ctx.setLineDash(selected ? [] : [6, 5]);
    ctx.lineWidth = selected ? 2.5 : 1.2;
    ctx.strokeStyle = selected ? SELECTED_COLOR : colors.axis;
    if (!selected) ctx.globalAlpha = 0.55;
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    ctx.restore();
  }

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

  // 轴名：横轴右端箭头旁写 x，纵轴上端箭头旁写 y
  if (detailed) {
    ctx.save();
    ctx.font = '600 12px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillStyle = colors.axis;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const xNameY = origin.y + 12 <= bottom ? origin.y + 12 : clamp(origin.y - 12, top, bottom);
    ctx.fillText('x', right - 4, xNameY);
    const yNameX = origin.x + 10 <= right ? origin.x + 10 : clamp(origin.x - 10, left, right);
    ctx.fillText('y', yNameX, top + 10);
    ctx.restore();
  }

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

  // 刻度数字（整数刻度才标，0 不标，落在框外的不画）
  if (detailed) drawTickNumbers(ctx, m, colors.axis, left, right, top, bottom);

  // 曲线（裁在模块范围内；解析式采样出来就是断开的多段，不用再靠跳变猜）
  const runs: readonly (readonly Vec2[])[] = m.relation
    ? relationWorldPoints(m, m.relation)
    : m.freehand
      ? [m.freehand]
      : [];
  const drawable = runs.filter((run) => run.length > 1);
  if (drawable.length > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.w, box.h);
    ctx.clip();
    ctx.strokeStyle = colors.curve;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (const run of drawable) {
      ctx.moveTo(run[0]!.x, run[0]!.y);
      for (let i = 1; i < run.length; i++) ctx.lineTo(run[i]!.x, run[i]!.y);
    }
    ctx.stroke();
    ctx.restore();
  }

  // 解析式文字：按屏幕位置决定放上面还是放进模块内部，x 夹在可视范围里
  if (m.label) {
    ctx.fillStyle = colors.label;
    ctx.font = '600 16px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'left';
    const screenTop = box.y + view.y;
    const labelY = screenTop < 28 ? box.y + 20 : box.y - 6;
    const textWidth = ctx.measureText(m.label).width;
    const viewWidth = ctx.canvas ? ctx.canvas.clientWidth || ctx.canvas.width : Infinity;
    let screenX = box.x + view.x + 6;
    if (Number.isFinite(viewWidth)) {
      const maxX = Math.max(4, viewWidth - textWidth - 4);
      screenX = clamp(screenX, 4, maxX);
    }
    ctx.fillText(m.label, screenX - view.x, labelY);
  }
  ctx.restore();
}

/** 刻度数字：步长跟着单位大小走（1 / 2 / 5），0 不标，数字出框就不画 */
function drawTickNumbers(
  ctx: CanvasRenderingContext2D,
  m: GraphModule,
  color: string,
  left: number,
  right: number,
  top: number,
  bottom: number,
): void {
  const { box, origin, unit } = m;
  const step = unit >= 26 ? 1 : unit >= 13 ? 2 : 5;
  ctx.save();
  ctx.font = '10px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillStyle = color;

  const textAt = (text: string, x: number, y: number, align: CanvasTextAlign, baseline: CanvasTextBaseline): void => {
    const w = ctx.measureText(text).width;
    const x0 = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
    const y0 = baseline === 'top' ? y : y - 5;
    if (x0 < box.x + 2 || x0 + w > box.x + box.w - 2) return;
    if (y0 < box.y + 2 || y0 + 10 > box.y + box.h - 2) return;
    ctx.textAlign = align;
    ctx.textBaseline = baseline;
    ctx.fillText(text, x, y);
  };

  // 横轴：数字写在轴下方
  const xY = origin.y + 6;
  for (let k = step; origin.x + k * unit <= right - 6; k += step) {
    textAt(String(k), origin.x + k * unit, xY, 'center', 'top');
  }
  for (let k = step; origin.x - k * unit >= left + 6; k += step) {
    textAt(String(-k), origin.x - k * unit, xY, 'center', 'top');
  }
  // 纵轴：数字写在轴左侧
  const yX = origin.x - 6;
  for (let k = step; origin.y - k * unit >= top + 8; k += step) {
    textAt(String(k), yX, origin.y - k * unit, 'right', 'middle');
  }
  for (let k = step; origin.y + k * unit <= bottom - 6; k += step) {
    textAt(String(-k), yX, origin.y + k * unit, 'right', 'middle');
  }
  ctx.restore();
}
