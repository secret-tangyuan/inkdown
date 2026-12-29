import { pointsBox, type Box, type Stroke } from '@inkdown/ink';

/**
 * 页面分析：笔画 → 行。
 *
 * **分行只有这一处实现。**
 * 以前识别后端按"垂直间隙"分行，界面按"中心点离哪行近"把笔画分给行，
 * 两套判据各算各的，边界上的笔画归属可能不同 ——
 * 识别结果按 bbox 重叠对回纸面，对不上的行就丢了。
 *
 * 现在两边都用 `analyzePage`：同一批笔画、同一套判据、同一批行。
 *
 * 分行按"垂直间隙是否接近一个整字高"判断：
 * 等号的上横线与下横线上下分开，但间隙远小于字高，属于同一行；
 * 减号落在数字的字高中线处，与数字有几十像素间隙，同样属于同一行；
 * 真正的换行，垂直间隙接近一个整字高。
 *
 * 字高只能取有高度的笔画：等号的两条横线高度都是零，
 * 把它们算进字高会得到零，任何间隙都会把行拆开。
 */

/** 标准字高：几何判据都在这个尺度上算。 */
const STANDARD_CHAR_HEIGHT = 100;

/**
 * 一行。
 *
 * id 是这一行笔画的签名（笔画 id 串）—— 界面的结果缓存按它对齐，
 * 笔迹没变就还是同一行。
 */
export interface Row {
  id: string;
  strokes: Stroke[];
  box: Box;
}

/**
 * 把笔画缩放到标准字高。
 *
 * 几何判据里的阈值带着像素单位：切分间隙至少四个像素、
 * 两笔相交的容差两个像素。而墨迹落在纸上多大是没有规律的 ——
 * 一行只有七个单位宽的时候，"间隙至少四个像素"会把整行粘成一个符号，
 * 相交容差会把所有笔画都算成相交的（实测评测语料里四分之一的样本如此）。
 *
 * 所以先归一化再判，判完再把坐标还回去。
 */
export function toStandardScale(strokes: readonly Stroke[]): Stroke[] {
  const heights = strokes
    .map((s) => pointsBox(s.points).h)
    .filter((h) => h > 0)
    .sort((a, b) => a - b);
  const median = heights[Math.floor(heights.length / 2)] ?? 0;
  if (median <= 0) return strokes.slice();
  const scale = STANDARD_CHAR_HEIGHT / median;
  if (scale > 0.99 && scale < 1.01) return strokes.slice();
  return strokes.map((s) => ({
    ...s,
    points: s.points.map((p) => ({ ...p, x: p.x * scale, y: p.y * scale })),
  }));
}

/**
 * 字高：取有高度的笔画里最高的一个。
 *
 * 等号的两条横线高度为零，不能参与字高估计，
 * 否则算出来的字高是零，任何间隙都会把行拆开。
 */
function charHeightOf(boxes: readonly Box[]): number {
  const heights = boxes.map((b) => b.h).filter((h) => h > 0).sort((a, b) => a - b);
  return heights.length ? heights[heights.length >> 1]! : 0;
}

/** 把垂直方向相接的笔画并成一条带。 */
function clusterByVerticalGap(boxes: readonly Box[], tolerance: number): number[][] {
  const n = boxes.length;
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

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      const gap = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h));
      if (gap > tolerance) continue;
      const ra = find(i);
      const rb = find(j);
      if (ra !== rb) parent[rb] = ra;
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

/** 一行笔画的签名：笔画 id 串。 */
export function signatureOf(strokes: readonly Stroke[]): string {
  return strokes.map((s) => s.id).join('|');
}

/**
 * 手动改分行的操作。
 *
 * 自动分行会把相邻的行并成一行，也会把一个式子切成两行 ——
 * 用户框一下、拖一条线来纠正。分行只有 `analyzePage` 这一处实现，
 * 改行的操作也放在这里，界面与识别后端看到的是同一批行。
 */
export type RowEdit =
  | { kind: 'merge'; ids: string[] }
  | { kind: 'split'; id: string; x: number };

function makeRow(strokes: Stroke[]): Row {
  return { id: signatureOf(strokes), strokes, box: boxOf(strokes) };
}

/** 对当前的行套一条改行操作；套不上（引用的行已不存在、线没切到两边）返回 null。 */
function applyOneEdit(rows: Row[], edit: RowEdit): Row[] | null {
  if (edit.kind === 'merge') {
    const ids = new Set(edit.ids);
    const picked = rows.filter((r) => ids.has(r.id));
    if (picked.length < 2) return null;
    const rest = rows.filter((r) => !ids.has(r.id));
    const strokes = picked.flatMap((r) => r.strokes);
    return [...rest, makeRow(strokes)];
  }
  const row = rows.find((r) => r.id === edit.id);
  if (!row) return null;
  const left: Stroke[] = [];
  const right: Stroke[] = [];
  for (const s of row.strokes) {
    const b = pointsBox(s.points);
    const center = b.x + b.w / 2;
    if (center < edit.x) left.push(s);
    else right.push(s);
  }
  // 线没切到两边：什么也不改
  if (left.length === 0 || right.length === 0) return null;
  const rest = rows.filter((r) => r.id !== edit.id);
  return [...rest, makeRow(left), makeRow(right)];
}

/** 把一组手动改分行的操作依次套到行上；引用的行已不存在（笔迹改了）时忽略。 */
export function applyRowEdits(rows: readonly Row[], edits: readonly RowEdit[]): Row[] {
  let current = rows.slice();
  for (const edit of edits) {
    current = applyOneEdit(current, edit) ?? current;
  }
  return current.sort((a, b) => a.box.y - b.box.y);
}

/** 只留下还套得上的改行操作：笔迹变了，引用的行没了就自动作废。 */
export function pruneRowEdits(rows: readonly Row[], edits: readonly RowEdit[]): RowEdit[] {
  let current = rows.slice();
  const kept: RowEdit[] = [];
  for (const edit of edits) {
    const next = applyOneEdit(current, edit);
    if (!next) continue;
    current = next;
    kept.push(edit);
  }
  return kept;
}

/**
 * 把笔画按纵向位置分成行。
 *
 * 行之间按纵向位置排序，保证输出顺序与书写顺序一致。
 */
export function analyzePage(strokes: readonly Stroke[], edits: readonly RowEdit[] = []): Row[] {
  if (strokes.length === 0) return [];
  // 分行的间隙阈值按标准字高算，坐标最后还回去
  const work = toStandardScale(strokes);
  const boxes = work.map((s) => pointsBox(s.points));
  const tolerance = Math.max(6, charHeightOf(boxes) * 0.35);

  const bands = clusterByVerticalGap(boxes, tolerance);

  const order = bands
    .map((band, i) => ({ i, top: Math.min(...band.map((k) => boxes[k]!.y)) }))
    .sort((a, b) => a.top - b.top);

  const rows = order.map((o) => {
    const rowStrokes = bands[o.i]!.map((k) => strokes[k]!);
    return {
      id: signatureOf(rowStrokes),
      strokes: rowStrokes,
      box: boxOf(rowStrokes),
    };
  });
  return edits.length ? applyRowEdits(rows, edits) : rows;
}

/** 一组笔画的包围盒（纸面坐标）。 */
export function boxOf(strokes: readonly Stroke[]): Box {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of strokes) {
    for (const p of s.points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}
