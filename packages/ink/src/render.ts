import type { Stroke } from './types.js';

export interface RenderOptions {
  color?: string;
  /** 笔迹基础宽度；笔画自带比例时以笔画自己的为准 */
  width?: number;
  /** 压感对宽度的影响程度 0..1 */
  pressureGain?: number;
  /** 未落笔的橡皮光标 */
  showEraserCursor?: boolean;
  /**
   * 参考字高（屏幕像素）。
   *
   * 笔宽是相对字高的比例，落笔时还不知道整行有多高，
   * 所以比例先记在笔画上，渲染时再按当前纸面的字高换算成像素。
   */
  referenceHeight?: number;
}

const DEFAULTS: Required<Omit<RenderOptions, 'showEraserCursor' | 'referenceHeight'>> = {
  color: '#17202E',
  width: 3.1,
  pressureGain: 0.55,
};

/**
 * 逐段绘制以实现压感粗细变化。
 * 每段独立 stroke 并使用圆头端点，连接处自然过渡。
 */
export function renderStrokes(
  ctx: CanvasRenderingContext2D,
  strokes: readonly Stroke[],
  options: RenderOptions = {},
): void {
  const color = options.color ?? DEFAULTS.color;
  const baseWidth = options.width ?? DEFAULTS.width;
  const gain = options.pressureGain ?? DEFAULTS.pressureGain;
  const reference = options.referenceHeight ?? 0;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;

  for (const stroke of strokes) {
    const pts = stroke.points;
    if (pts.length === 0) continue;
    // 笔画记的是相对字高的比例，渲染时按当前纸面的字高换算
    const width = stroke.r ? Math.max(1.2, reference * stroke.r) : baseWidth;
    if (pts.length === 1) {
      const p = pts[0]!;
      ctx.beginPath();
      ctx.fillStyle = color;
      ctx.arc(p.x, p.y, (width * (1 - gain * 0.5)) / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      const pressure = (a.p + b.p) / 2;
      ctx.lineWidth = width * (1 - gain + gain * pressure * 2 * 0.5);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
  }
  ctx.restore();
}
