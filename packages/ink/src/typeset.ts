/**
 * 排版渲染：把识别出的式子画成规整的印刷体。
 *
 * 尺寸由原始笔迹的行高决定，位置沿用原始笔迹的原点，
 * 使规整后的结果与手写笔迹重合而不是另起一行。
 */

export interface TypesetOptions {
  family?: string;
  color?: string;
  weight?: number;
  minSize?: number;
  /** 纵向锚点：默认按字母基线对齐 */
  baseline?: 'alphabetic' | 'top';
}

const DEFAULT_FAMILY = '-apple-system, BlinkMacSystemFont, "Segoe UI Variable", "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';

export function typesetFont(size: number, options: TypesetOptions = {}): string {
  const family = options.family ?? DEFAULT_FAMILY;
  const weight = options.weight ?? 520;
  return `${weight} ${size}px ${family}`;
}

export function measureTypeset(ctx: CanvasRenderingContext2D, text: string, size: number, options: TypesetOptions = {}): number {
  ctx.save();
  ctx.font = typesetFont(size, options);
  const width = ctx.measureText(text).width;
  ctx.restore();
  return width;
}

/** 超出可用宽度时收缩字号，而不是截断内容。 */
export function fitTypesetSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  preferred: number,
  maxWidth: number,
  options: TypesetOptions = {},
): number {
  const min = options.minSize ?? 12;
  const width = measureTypeset(ctx, text, preferred, options);
  if (width <= maxWidth || width === 0) return preferred;
  return Math.max(min, Math.floor(preferred * (maxWidth / width)));
}

/** 在基线上绘制文字，返回实际占用宽度。 */
export function drawTypeset(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  baseline: number,
  size: number,
  options: TypesetOptions = {},
): number {
  ctx.save();
  ctx.font = typesetFont(size, options);
  ctx.fillStyle = options.color ?? '#17202e';
  ctx.textBaseline = options.baseline ?? 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillText(text, x, baseline);
  const width = ctx.measureText(text).width;
  ctx.restore();
  return width;
}
