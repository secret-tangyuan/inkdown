import { pointsBox, type Box, type Stroke } from '@inkmath/ink';

/**
 * 按 x 投影把笔画聚成符号。
 *
 * 竖直方向上重叠、横向互相分离的笔画属于不同符号；
 * 同一符号的多笔画（如 4、横线、加号）在 x 上互相重叠，会被合并。
 */
export function clusterStrokesByX(strokes: readonly Stroke[], gapRatio = 0.35): Box[] {
  if (strokes.length === 0) return [];
  const boxes = strokes.map((s) => pointsBox(s.points));
  const sorted = boxes.slice().sort((a, b) => a.x - b.x);

  const medianHeight = median(sorted.map((b) => b.h));
  const minGap = Math.max(6, medianHeight * gapRatio);

  const clusters: Box[] = [];
  let current: Box | null = null;
  for (const b of sorted) {
    if (!current) { current = { ...b }; continue; }
    const currentRight = current.x + current.w;
    if (b.x - currentRight <= minGap) {
      const right = Math.max(currentRight, b.x + b.w);
      const bottom = Math.max(current.y + current.h, b.y + b.h);
      current.x = Math.min(current.x, b.x);
      current.y = Math.min(current.y, b.y);
      current.w = right - current.x;
      current.h = bottom - current.y;
    } else {
      clusters.push(current);
      current = { ...b };
    }
  }
  if (current) clusters.push(current);
  return clusters;
}

/**
 * 按纵向位置把笔画聚成行。
 *
 * 草稿纸上的书写是自上而下逐行推进的，识别单元因此是"行"而不是整张纸。
 */
export function clusterStrokesByRows(strokes: readonly Stroke[], toleranceRatio = 0.6): Box[] {
  if (strokes.length === 0) return [];
  const boxes = strokes.map((s) => pointsBox(s.points));
  const heights = boxes.map((b) => b.h);
  const medianHeight = median(heights);
  const tolerance = Math.max(8, medianHeight * toleranceRatio);

  const sorted = boxes.slice().sort((a, b) => a.y - b.y);
  const rows: Box[] = [];
  let current: Box | null = null;
  for (const b of sorted) {
    if (!current) { current = { ...b }; continue; }
    if (b.y <= current.y + current.h + tolerance) {
      const right = Math.max(current.x + current.w, b.x + b.w);
      const bottom = Math.max(current.y + current.h, b.y + b.h);
      current.x = Math.min(current.x, b.x);
      current.y = Math.min(current.y, b.y);
      current.w = right - current.x;
      current.h = bottom - current.y;
    } else {
      rows.push(current);
      current = { ...b };
    }
  }
  if (current) rows.push(current);
  return rows;
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}
