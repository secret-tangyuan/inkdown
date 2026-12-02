import { pointsBox, type Box, type Stroke } from '@inkmath/ink';

/**
 * 把笔画切成符号。
 *
 * 做法是看 x 方向的墨迹投影：在完全没有墨的列段处断开。
 * 比起比较包围盒，投影对笔画轻微交叠更稳，
 * 而横向重叠的笔画（等号、分数线、四字）本来就在同一段里，不会被误切。
 */
export function groupStrokesByX(strokes: readonly Stroke[], gapRatio = 0.10): Stroke[][] {
  if (strokes.length === 0) return [];

  const boxes = strokes.map((s) => pointsBox(s.points));
  const heights = boxes.map((b) => b.h).sort((a, b) => a - b);
  const medianHeight = heights[heights.length >> 1] ?? 0;
  const minGap = Math.max(4, medianHeight * gapRatio);

  const minX = Math.min(...boxes.map((b) => b.x));
  const maxX = Math.max(...boxes.map((b) => b.x + b.w));
  const width = Math.max(1, Math.ceil(maxX - minX) + 2);

  const filled = new Uint8Array(width);
  for (const b of boxes) {
    const from = Math.max(0, Math.floor(b.x - minX));
    const to = Math.min(width, Math.ceil(b.x + b.w - minX));
    for (let i = from; i < to; i++) filled[i] = 1;
  }

  const cuts: number[] = [];
  let runStart = -1;
  for (let i = 0; i < width; i++) {
    if (filled[i] === 0) {
      if (runStart < 0) runStart = i;
    } else if (runStart >= 0) {
      if (i - runStart >= minGap) cuts.push(runStart);
      runStart = -1;
    }
  }
  if (runStart >= 0 && width - runStart >= minGap) cuts.push(runStart);

  if (cuts.length === 0) return [strokes.slice()];

  const groups: Stroke[][] = [];
  for (let i = 0; i < strokes.length; i++) {
    const centre = boxes[i]!.x + boxes[i]!.w / 2 - minX;
    let segment = 0;
    while (segment < cuts.length && centre >= cuts[segment]!) segment++;
    (groups[segment] ??= []).push(strokes[i]!);
  }
  return groups.filter((g) => g.length > 0);
}

/** 与 groupStrokesByX 相同的切分，返回每段的包围盒。 */
export function clusterStrokesByX(strokes: readonly Stroke[], gapRatio = 0.10): Box[] {
  return groupStrokesByX(strokes, gapRatio).map((g) => pointsBox(g.flatMap((s) => s.points)));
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
  const boxes = strokes.map((s) => pointsBox(s.points));
  const groups: Stroke[][] = rows.map(() => []);
  const tolerance = Math.max(8, median(boxes.map((b) => b.h)) * toleranceRatio);
  for (const s of strokes) {
    const box = pointsBox(s.points);
    // 按中心点落在哪一行来归属：完全水平或垂直的笔画面积为零，
    // 用面积重叠判定会把它们整条丢掉
    const centreY = box.y + box.h / 2;
    let best = -1;
    let bestDist = Infinity;
    rows.forEach((row, i) => {
      const dist = centreY < row.y
        ? row.y - centreY
        : centreY > row.y + row.h
          ? centreY - (row.y + row.h)
          : 0;
      if (dist <= tolerance && dist < bestDist) { bestDist = dist; best = i; }
    });
    if (best < 0) {
      // 落在所有行之外时，退回到距离最近的一行
      let nearest = 0;
      let nearestDist = Infinity;
      rows.forEach((row, i) => {
        const dist = Math.abs(centreY - (row.y + row.h / 2));
        if (dist < nearestDist) { nearestDist = dist; nearest = i; }
      });
      best = nearest;
    }
    groups[best]!.push(s);
  }
  return groups;
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}
