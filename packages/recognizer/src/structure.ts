import { pointsBox, type Box, type Stroke } from '@inkdown/ink';

/**
 * 结构判定：认出笔迹在纸面上的形状。
 *
 * 只看几何，不看分类器的输出 ——
 * 分类器是全局平均池化，对位置不敏感，给不出"这是上标"这种信息。
 * 分式更明显：它不是"分数线减号"，是上下两块加一条横杠，
 * 词表里根本没有这个类别，只有几何能说清。
 *
 * 这一层产出的是"形状"，不是"符号"：
 * 每个叶子是一块待分类的笔画，分类器的事留给后端。
 */

/** 一块笔画。 */
export interface Group {
  strokes: Stroke[];
  box: Box;
}

/**
 * 一行里的一个构造。
 *
 * `symbols` 是一串普通符号（横向切分还没做），
 * `fraction` 是一个分式。
 */
export type Shape =
  | { kind: 'symbols'; group: Group }
  | { kind: 'fraction'; numerator: Group; bar: Group; denominator: Group };

/** 分数线的最小长度（相对字高）。比这短的横笔是减号。 */
const BAR_MIN_RATIO = 0.4;
/** 分数线的厚度上限（相对字高）。 */
const BAR_THIN_RATIO = 0.15;
/** 分数线与内容的错开容忍（相对字高）。 */
const BAR_CLEAR_RATIO = 0.12;
/** 内容允许超出横杠的范围（相对横杠长度）。 */
const BAR_CONTENT_SLACK = 0.2;
/** 内容要紧贴横杠：最近的那一笔离横杠不能太远（相对字高）。 */
const BAR_NEAR_RATIO = 0.5;
/** 两段同一条分数线的最大垂直错开（相对字高）。 */
const BAR_MERGE_RATIO = 0.08;
/** 同一条分数线上两段之间的最大断裂（相对字高）。 */
const BAR_GAP_RATIO = 0.3;

/**
 * 把一行笔画拆成横向排开的构造。
 *
 * 顺序按 x 排好，调用方拿到的就是阅读顺序。
 */
export function buildShapes(strokes: readonly Stroke[], charHeight: number): Shape[] {
  if (strokes.length === 0) return [];
  const boxes = strokes.map((s) => pointsBox(s.points));

  if (charHeight <= 0) {
    return [{ kind: 'symbols', group: groupOf(strokes, boxes, strokes.map((_, i) => i)) }];
  }

  const bars = findBarGroups(strokes, boxes, charHeight);
  const used = new Set<number>();
  const fractions: { shape: Shape; x0: number; x1: number }[] = [];

  for (const bar of bars) {
    const numerator: number[] = [];
    const denominator: number[] = [];

    for (let i = 0; i < strokes.length; i++) {
      if (used.has(i)) continue;
      if (bar.indices.includes(i)) continue;
      const b = boxes[i]!;
      // 内容得落在横杠的范围里，且不与横杠相接：
      // 相接说明这根横杠是某个符号的一部分（比如数字的底横），不是分数线
      if (!containedInBar(b, bar.box)) continue;
      if (boxesOverlap(b, bar.box)) continue;
      if (b.y + b.h <= bar.box.y + charHeight * BAR_CLEAR_RATIO) numerator.push(i);
      else if (b.y >= bar.box.y + bar.box.h - charHeight * BAR_CLEAR_RATIO) denominator.push(i);
    }

    // 上下都有内容才算分式；只有一边的话它就是一根减号
    if (numerator.length === 0 || denominator.length === 0) continue;

    // 内容要紧贴横杠：最近的那一笔离横杠太远，说明它们本来就不挨着，
    // 这根横杠只是碰巧上下都有笔画而已
    const nearestAbove = Math.max(...numerator.map((i) => boxes[i]!.y + boxes[i]!.h));
    const nearestBelow = Math.min(...denominator.map((i) => boxes[i]!.y));
    if (nearestAbove < bar.box.y - charHeight * BAR_NEAR_RATIO) continue;
    if (nearestBelow > bar.box.y + bar.box.h + charHeight * BAR_NEAR_RATIO) continue;

    numerator.forEach((i) => used.add(i));
    denominator.forEach((i) => used.add(i));
    bar.indices.forEach((i) => used.add(i));
    fractions.push({
      shape: {
        kind: 'fraction',
        numerator: groupOf(strokes, boxes, numerator),
        bar: groupOf(strokes, boxes, bar.indices),
        denominator: groupOf(strokes, boxes, denominator),
      },
      x0: bar.box.x,
      x1: bar.box.x + bar.box.w,
    });
  }

  // 剩下的笔画按 x 分成几段：分式占掉的那一段不能连着
  const rest = strokes.map((_, i) => i).filter((i) => !used.has(i));
  const slots = new Map<number, number[]>();
  for (const i of rest) {
    const slot = fractions.filter((f) => f.x1 <= boxes[i]!.x).length;
    const list = slots.get(slot) ?? [];
    list.push(i);
    slots.set(slot, list);
  }

  const shapes: { shape: Shape; x: number }[] = [];
  for (const f of fractions) shapes.push({ shape: f.shape, x: f.x0 });
  for (const [, list] of [...slots.entries()].sort((a, b) => a[0] - b[0])) {
    if (list.length === 0) continue;
    const group = groupOf(strokes, boxes, list);
    // 这一段排在第 slot 个分式之后
    shapes.push({ shape: { kind: 'symbols', group }, x: group.box.x });
  }

  shapes.sort((a, b) => a.x - b.x);
  return shapes.map((s) => s.shape);
}

/**
 * 找分数线。
 *
 * 分数线是细长的横笔。有时人分两截画，
 * 所以要把同一水平线上的几截并成一根。
 */
function findBarGroups(
  strokes: readonly Stroke[],
  boxes: readonly Box[],
  charHeight: number,
): { indices: number[]; box: Box }[] {
  const candidates: number[] = [];
  for (let i = 0; i < strokes.length; i++) {
    const b = boxes[i]!;
    if (b.h > charHeight * BAR_THIN_RATIO) continue;
    if (b.w < charHeight * BAR_MIN_RATIO) continue;
    if (b.w < b.h * 2) continue;
    candidates.push(i);
  }
  if (candidates.length === 0) return [];

  const groups: number[][] = [];
  for (const i of candidates) {
    const bi = boxes[i]!;
    let merged = false;
    for (const g of groups) {
      const gb = unionBoxes(g.map((k) => boxes[k]!));
      const sameLine = Math.abs((bi.y + bi.h / 2) - (gb.y + gb.h / 2)) <= charHeight * BAR_MERGE_RATIO;
      const gap = Math.max(bi.x, gb.x + gb.w) - Math.min(bi.x + bi.w, gb.x);
      if (sameLine && gap <= charHeight * BAR_GAP_RATIO) {
        g.push(i);
        merged = true;
        break;
      }
    }
    if (!merged) groups.push([i]);
  }

  return groups.map((g) => ({ indices: g, box: unionBoxes(g.map((k) => boxes[k]!)) }));
}

/**
 * 一块笔画是不是落在横杠的范围里。
 *
 * 用包含而不是重叠：完全竖直的笔画宽度为零，
 * 算重叠永远是零，会被误判成"不在横杠底下"。
 */
function containedInBar(box: Box, bar: Box): boolean {
  const slack = bar.w * BAR_CONTENT_SLACK;
  if (box.x < bar.x - slack) return false;
  if (box.x + box.w > bar.x + bar.w + slack) return false;
  return true;
}

/**
 * 两块笔画是不是挨在一起。
 *
 * 比较时各往外放半像素：完全竖直的笔画宽度为零，
 * 不放这半像素就永远与任何东西不重叠 ——
 * 数字的底横会被当成分数线，上下的竖笔反倒成了"内容"。
 */
const TOUCH_EPSILON = 0.5;
function boxesOverlap(a: Box, b: Box): boolean {
  const ax0 = a.x - TOUCH_EPSILON;
  const ax1 = a.x + a.w + TOUCH_EPSILON;
  const ay0 = a.y - TOUCH_EPSILON;
  const ay1 = a.y + a.h + TOUCH_EPSILON;
  const bx0 = b.x - TOUCH_EPSILON;
  const bx1 = b.x + b.w + TOUCH_EPSILON;
  const by0 = b.y - TOUCH_EPSILON;
  const by1 = b.y + b.h + TOUCH_EPSILON;
  return ax0 < bx1 && bx0 < ax1 && ay0 < by1 && by0 < ay1;
}

function groupOf(strokes: readonly Stroke[], boxes: readonly Box[], indices: readonly number[]): Group {
  const picked = indices.map((i) => strokes[i]!);
  return { strokes: picked, box: unionBoxes(indices.map((i) => boxes[i]!)) };
}

function unionBoxes(boxes: readonly Box[]): Box {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const b of boxes) {
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.w > maxX) maxX = b.x + b.w;
    if (b.y + b.h > maxY) maxY = b.y + b.h;
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}
