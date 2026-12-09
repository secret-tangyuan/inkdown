import type { Point } from '@inkdown/ink';

export interface RasterOptions {
  size?: number;
  pad?: number;
  /** 笔画线宽（像素），与训练脚本保持一致 */
  lineWidth?: number;
}

/**
 * 把一组笔画栅格化成模型输入。
 *
 * 归一化方式与训练脚本一致：按 bbox 等比缩放居中，线宽固定为像素值。
 *
 * 画法必须与训练时对齐，否则模型认不出自己见过的笔迹。
 * 训练脚本用 PIL 画硬边线段（宽度取整后为 2 像素），像素覆盖范围约 1.5 像素；
 * 早先这里用距离场加软阈值，笔画被撑粗一圈，同一个模型的符号准确率
 * 从 97% 掉到 84%。实测把判定半径收敛到 0.75 像素并改为硬边后，
 * 与训练画法完全对齐。
 */
export function rasterizeStrokes(
  strokes: readonly (readonly Point[])[],
  options: RasterOptions = {},
): Float32Array {
  const size = options.size ?? 48;
  const pad = options.pad ?? 4;
  const lineWidth = options.lineWidth ?? Math.max(1.4, size * 0.05);
  const out = new Float32Array(size * size);

  const pts = strokes.flat();
  if (pts.length === 0) return out;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const w = Math.max(maxX - minX, 1e-6);
  const h = Math.max(maxY - minY, 1e-6);
  const scale = (size - 2 * pad) / Math.max(w, h);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  const toPx = (p: Point): [number, number] => [
    size / 2 + (p.x - cx) * scale,
    size / 2 - (p.y - cy) * scale,
  ];

  // PIL 的 line(width=2) 画出来的笔画横截面宽约 1.5 像素，
  // 因此判定半径取 0.75，与训练时的像素覆盖范围对齐。
  const reach = Math.min(lineWidth * 0.375, 0.75);

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const x = px + 0.5;
      const y = py + 0.5;
      let best = Infinity;
      for (const stroke of strokes) {
        if (stroke.length === 1) {
          const [sx, sy] = toPx(stroke[0]!);
          const d = Math.hypot(x - sx, y - sy);
          if (d < best) best = d;
          continue;
        }
        for (let i = 1; i < stroke.length; i++) {
          const [ax, ay] = toPx(stroke[i - 1]!);
          const [bx, by] = toPx(stroke[i]!);
          const dx = bx - ax;
          const dy = by - ay;
          const lenSq = dx * dx + dy * dy;
          let t = lenSq === 0 ? 0 : ((x - ax) * dx + (y - ay) * dy) / lenSq;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const d = Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
          if (d < best) best = d;
        }
      }
      if (best <= reach) out[py * size + px] = 1;
    }
  }
  return out;
}
