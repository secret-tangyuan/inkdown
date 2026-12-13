import { pointsBox, type Box, type Point, type Stroke } from '@inkdown/ink';
import { toStandardScale } from './page.js';

/**
 * 符号切分与分行。
 *
 * 分行不在这里了 —— 它搬到 `page.ts` 的 `analyzePage`，
 * 全项目只有那一处分行，界面与识别后端用的是同一批行。
 *
 * 切符号分三步：
 *   1. 按"折线真实相交"聚成连通块；
 *   2. 块内按宽高比分出主体与附属（加号的横笔是附属）；
 *   3. 上下都有内容的长横线（分数线、竖式减法线）单独成符号——
 *      它横跨整列，两端的墨迹会盖住左右邻居，不能参与投影切分。
 */

/** 分隔线的最小长度（相对字高）。 */
const SEPARATOR_MIN_RATIO = 0.4;
/** 分隔线的厚度上限（相对字高）。 */
const SEPARATOR_THIN_RATIO = 0.15;
/** 分隔线与上下内容的最小重叠（相对分隔线长度）。 */
const SEPARATOR_OVERLAP_RATIO = 0.3;

/** 一个连通块切出来的组：主体笔画、附属笔画与它的几何信息。 */
interface ClusterGroup {
  main: number[];
  extra: number[];
  box: Box;
  left: number;
  right: number;
  centre: number;
}

/** 把笔画按 x 投影切成符号。 */
export function groupStrokesByX(strokes: readonly Stroke[], gapRatio = 0.10): Stroke[][] {
  if (strokes.length === 0) return [];

  // 判据在标准字高上算，坐标最后还回去
  const work = toStandardScale(strokes);
  const boxes = work.map((s) => pointsBox(s.points));
  const heights = boxes.map((b) => b.h).sort((a, b) => a - b);
  const medianHeight = heights[heights.length >> 1] ?? 0;
  const minGap = Math.max(4, medianHeight * gapRatio);

  const clusters = clusterByIntersection(work, boxes);

  // 每个连通块里，窄笔画是主体，宽笔画是附属（例如加号的横）
  const groups: ClusterGroup[] = [];
  for (const cluster of clusters) {
    const cboxes = cluster.map((i) => boxes[i]!);
    const groupWidth = Math.max(...cboxes.map((b) => b.w));
    const narrow = cluster.filter((i) => boxes[i]!.w <= groupWidth * 0.6);
    // 组里只有一条笔画时它就是主体，不能同时算作附属笔画
    const wide = narrow.length ? cluster.filter((i) => !narrow.includes(i)) : [];
    const main = narrow.length ? narrow : cluster;
    const mainBoxes = main.map((i) => boxes[i]!);
    groups.push({
      main,
      extra: wide,
      box: unionBoxes(cboxes),
      left: Math.min(...mainBoxes.map((b) => b.x)),
      right: Math.max(...mainBoxes.map((b) => b.x + b.w)),
      centre: mainBoxes.reduce((sum, b) => sum + b.x + b.w / 2, 0) / mainBoxes.length,
    });
  }

  // 分隔线：上下都有内容的长横线，单独成符号
  const bars: typeof groups = [];
  const others: typeof groups = [];
  for (const g of groups) {
    if (isSeparator(g, groups, medianHeight)) bars.push(g);
    else others.push(g);
  }

  const result: { indices: number[]; x: number }[] = [];

  // 其余笔画：按 x 投影找间隙切开
  if (others.length > 0) {
    const minX = Math.min(...others.map((g) => g.left));
    const maxX = Math.max(...others.map((g) => g.right));
    const width = Math.max(1, Math.ceil(maxX - minX) + 2);
    const filled = new Uint8Array(width);
    for (const g of others) {
      const from = Math.max(0, Math.floor(g.left - minX));
      // 完全垂直的笔画宽度为 0，from == to，不占任何列：
      // 投影里没有它，它和邻居之间就分不出间隙，竖线会被并进左边的符号
      const to = Math.max(from + 1, Math.min(width, Math.ceil(g.right - minX)));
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

    const buckets: number[][] = [];
    for (const g of others) {
      const centre = (g.left + g.right) / 2 - minX;
      let seg = 0;
      while (seg < cuts.length && centre >= cuts[seg]!) seg++;
      (buckets[seg] ??= []).push(...g.main, ...g.extra);
    }
    for (const bucket of buckets) {
      if (!bucket || bucket.length === 0) continue;
      result.push({ indices: bucket, x: Math.min(...bucket.map((i) => boxes[i]!.x)) });
    }
  }

  // 横笔：单独成符号，按中心定位
  for (const g of bars) {
    result.push({ indices: [...g.main, ...g.extra], x: g.centre });
  }

  result.sort((a, b) => a.x - b.x);
  return result.map((r) => r.indices.map((i) => strokes[i]!));
}

/**
 * 这一组是不是分隔线。
 *
 * 分数线与竖式的减法线都长这样：一条长横线，上下都有内容。
 * 它横跨整列，两端的墨迹会盖住左右的邻居，
 * 所以不能参与 x 投影，得单独成一个符号。
 *
 * 减号与等号不长这样：它们与左右的符号在同一基线上，上下没有内容，
 * 留在投影里才对。把它们误当成分隔线，整行就散了。
 */
function isSeparator(group: ClusterGroup, groups: readonly ClusterGroup[], charHeight: number): boolean {
  if (charHeight <= 0) return false;
  const { box } = group;
  if (box.h > charHeight * SEPARATOR_THIN_RATIO) return false;
  if (box.w < charHeight * SEPARATOR_MIN_RATIO) return false;

  let above = false;
  let below = false;
  for (const other of groups) {
    if (other === group) continue;
    const overlap = Math.min(box.x + box.w, other.box.x + other.box.w) - Math.max(box.x, other.box.x);
    if (overlap < box.w * SEPARATOR_OVERLAP_RATIO) continue;
    if (other.box.y + other.box.h <= box.y + charHeight * SEPARATOR_THIN_RATIO) above = true;
    else if (other.box.y >= box.y + box.h - charHeight * SEPARATOR_THIN_RATIO) below = true;
  }
  return above && below;
}

function unionBoxes(boxes: readonly Box[]): Box {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const b of boxes) {
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** 把笔画按"折线真实相交"聚成连通组。 */
function clusterByIntersection(strokes: readonly Stroke[], boxes: readonly Box[]): number[][] {
  const n = strokes.length;
  const parent: number[] = Array.from({ length: n }, (_, i) => i);

  const find = (start: number): number => {
    let root = start;
    while (parent[root] !== root) root = parent[root]!;
    let cur = start;
    while (parent[cur] !== root) {
      const next = parent[cur]!;
      parent[cur] = root;
      cur = next;
    }
    return root;
  };

  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (!boxesOverlap(boxes[i]!, boxes[j]!)) continue;
      if (polylinesIntersect(strokes[i]!.points, strokes[j]!.points)) union(i, j);
    }
  }

  const buckets = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    const list = buckets.get(root) ?? [];
    list.push(i);
    buckets.set(root, list);
  }
  return [...buckets.values()];
}

function boxesOverlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** 两条折线是否有交点。 */
function polylinesIntersect(a: readonly Point[], b: readonly Point[]): boolean {
  for (const p of a) {
    for (const q of b) {
      if (Math.hypot(p.x - q.x, p.y - q.y) < 2) return true;
    }
  }
  for (let i = 1; i < a.length; i++) {
    for (let j = 1; j < b.length; j++) {
      if (segmentsIntersect(a[i - 1]!, a[i]!, b[j - 1]!, b[j]!)) return true;
    }
  }
  return false;
}

function segmentsIntersect(p1: Point, p2: Point, p3: Point, p4: Point): boolean {
  const d = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = d(p3, p4, p1);
  const d2 = d(p3, p4, p2);
  const d3 = d(p1, p2, p3);
  const d4 = d(p1, p2, p4);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  return false;
}

/**
 * 按"折线真实相交"把笔画聚成一个个符号。
 *
 * 与按 x 投影切分不同，这里不看位置，只看墨迹有没有连在一起：
 * 加号的两笔、= 号的两条横线、数字的各笔，都是这样聚成一个符号。
 */
export function clusterStrokesByConnectivity(strokes: readonly Stroke[]): Stroke[][] {
  if (strokes.length === 0) return [];
  const work = toStandardScale(strokes);
  const boxes = work.map((s) => pointsBox(s.points));
  const clusters = clusterByIntersection(work, boxes);
  return clusters.map((c) => c.map((i) => strokes[i]!));
}

/** 与 groupStrokesByX 相同的切分，返回每段的包围盒。 */
export function clusterStrokesByX(strokes: readonly Stroke[], gapRatio = 0.10): Box[] {
  return groupStrokesByX(strokes, gapRatio).map((g) => pointsBox(g.flatMap((s) => s.points)));
}

/** 一组数的中位数。 */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

