import { pointsBox, type Box, type Stroke } from '@inkmath/ink';

/**
 * 按 x 投影把笔画聚成符号。
 *
 * 竖直方向上重叠、横向互相分离的笔画属于不同符号；
 * 同一符号的多笔画（如 4、横线、加号）在 x 上互相重叠，会被合并。
 */
export function clusterStrokesByX(strokes: readonly Stroke[], gapRatio = 0.35): Box[] {
  return groupStrokesByX(strokes, gapRatio).map((g) => pointsBox(g.flatMap((s) => s.points)));
}

/**
 * 与 clusterStrokesByX 相同的分组规则，但返回笔画本身。
 */
export function groupStrokesByX(strokes: readonly Stroke[], gapRatio = 0.35): Stroke[][] {
  if (strokes.length === 0) return [];
  const boxes = strokes.map((s) => ({ s, box: pointsBox(s.points) }));
  const sorted = boxes.slice().sort((a, b) => a.box.x - b.box.x);

  const medianHeight = median(sorted.map((b) => b.box.h));
  const minGap = Math.max(6, medianHeight * gapRatio);

  const groups: Stroke[][] = [];
  let current: Stroke[] = [];
  let currentBox: Box | null = null;

  for (const { s, box } of sorted) {
    if (!currentBox) {
      current = [s];
      currentBox = { ...box };
      continue;
    }
    const currentRight = currentBox.x + currentBox.w;
    if (box.x - currentRight <= minGap) {
      const right = Math.max(currentRight, box.x + box.w);
      const bottom = Math.max(currentBox.y + currentBox.h, box.y + box.h);
      currentBox.x = Math.min(currentBox.x, box.x);
      currentBox.y = Math.min(currentBox.y, box.y);
      currentBox.w = right - currentBox.x;
      currentBox.h = bottom - currentBox.y;
      current.push(s);
    } else {
      groups.push(current);
      current = [s];
      currentBox = { ...box };
    }
  }
  if (current.length) groups.push(current);
  return groups;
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

/** 把笔画分配到行，返回每行的笔画。 */
export function groupStrokesByRows(strokes: readonly Stroke[], toleranceRatio = 0.6): Stroke[][] {
  if (strokes.length === 0) return [];
  const rows = clusterStrokesByRows(strokes, toleranceRatio);
  const groups: Stroke[][] = rows.map(() => []);
  for (const s of strokes) {
    const box = pointsBox(s.points);
    let best = -1;
    let bestOv = 0;
    rows.forEach((row, i) => {
      const ix = Math.max(0, Math.min(box.x + box.w, row.x + row.w) - Math.max(box.x, row.x));
      const iy = Math.max(0, Math.min(box.y + box.h, row.y + row.h) - Math.max(box.y, row.y));
      const inter = ix * iy;
      const smaller = Math.min(box.w * box.h, row.w * row.h);
      const ov = smaller === 0 ? 0 : inter / smaller;
      if (ov > bestOv) { bestOv = ov; best = i; }
    });
    if (best >= 0) groups[best]!.push(s);
  }
  return groups;
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}
