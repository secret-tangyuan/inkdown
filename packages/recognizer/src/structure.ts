import { pointsBox, type Box, type Stroke } from '@inkdown/ink';
import { isFlatMark } from './lines.js';
import { boxesOverlap, containedInBar, findBarGroups, findRadical, unionBoxes } from './structures.js';
import type { RowMetrics } from './metrics.js';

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
 * `fraction` 是一个分式，`root` 是一个根式。
 */
export type Shape =
  | { kind: 'symbols'; group: Group }
  | { kind: 'fraction'; numerator: Group; bar: Group; denominator: Group }
  | { kind: 'root'; sign: Group; body: Group };

/**
 * 分数线与角标的阈值都在 `structures.ts`（结构候选）与下面（角标判定）。
 * 这一层是老路：几何先定了结构，分类器只能在框里认符号。
 */

/** 分数线与内容的错开容忍（相对字高）。 */
const BAR_CLEAR_RATIO = 0.12;
/** 内容要紧贴横杠：最近的那一笔离横杠不能太远（相对字高）。 */
const BAR_NEAR_RATIO = 0.5;
/** 角标相对基座的偏移（相对字高）：不到这个距离不算偏上或偏下。 */
const SCRIPT_OFFSET_RATIO = 0.2;
/** 基座最小多大（相对字高）：小数点那么小的东西当不了基座。 */
const BASE_MIN_RATIO = 0.45;
/** 上下标的角标大小区间（相对字高）。 */
const SCRIPT_MIN_RATIO = 0.3;
const SCRIPT_MAX_RATIO = 0.65;
/** 下标：角标的下沿要低于基线这个数（相对字高）。 */
const SCRIPT_DROP_RATIO = 0.08;
/** 上标：角标的上沿要高出基线这个数（相对字高）。 */
const SCRIPT_RISE_RATIO = 0.55;
/** 上标：角标的下沿也要高出基线这个数（相对字高）。 */
const SCRIPT_CLEAR_RATIO = 0.12;
/** 角标与基座之间的最大横向距离（相对字高）。 */
const SCRIPT_GAP_RATIO = 0.6;
/** 基座往前吞数位时，允许的最大断裂（相对字高）。 */
const NUMBER_GAP_RATIO = 0.2;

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
  const constructs: { shape: Shape; x0: number; x1: number }[] = [];

  for (const bar of bars) {
    // 分式：横杠上下都有内容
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

    // 内容要紧贴横杠：最近的那一笔离横杠太远，说明它们本来就不挨着，
    // 这根横杠只是碰巧上下都有笔画而已
    const nearAbove = numerator.length
      ? Math.max(...numerator.map((i) => boxes[i]!.y + boxes[i]!.h)) >= bar.box.y - charHeight * BAR_NEAR_RATIO
      : false;
    const nearBelow = denominator.length
      ? Math.min(...denominator.map((i) => boxes[i]!.y)) <= bar.box.y + bar.box.h + charHeight * BAR_NEAR_RATIO
      : false;

    if (numerator.length > 0 && denominator.length > 0 && nearAbove && nearBelow) {
      numerator.forEach((i) => used.add(i));
      denominator.forEach((i) => used.add(i));
      bar.indices.forEach((i) => used.add(i));
      constructs.push({
        shape: {
          kind: 'fraction',
          numerator: groupOf(strokes, boxes, numerator),
          bar: groupOf(strokes, boxes, bar.indices),
          denominator: groupOf(strokes, boxes, denominator),
        },
        x0: bar.box.x,
        x1: bar.box.x + bar.box.w,
      });
      continue;
    }

    // 根式：顶盖的左端挂着钩，钩下面是被开方式
    const radical = findRadical(strokes, boxes, bar, charHeight, used);
    if (!radical) continue;
    radical.sign.forEach((i) => used.add(i));
    radical.body.forEach((i) => used.add(i));
    constructs.push({
      shape: { kind: 'root', sign: groupOf(strokes, boxes, radical.sign), body: groupOf(strokes, boxes, radical.body) },
      x0: bar.box.x,
      x1: bar.box.x + bar.box.w,
    });
  }

  // 剩下的笔画按 x 分成几段：构造占掉的那一段不能连着
  const rest = strokes.map((_, i) => i).filter((i) => !used.has(i));
  const slots = new Map<number, number[]>();
  for (const i of rest) {
    const slot = constructs.filter((f) => f.x1 <= boxes[i]!.x).length;
    const list = slots.get(slot) ?? [];
    list.push(i);
    slots.set(slot, list);
  }

  const shapes: { shape: Shape; x: number }[] = [];
  for (const f of constructs) shapes.push({ shape: f.shape, x: f.x0 });
  for (const [, list] of [...slots.entries()].sort((a, b) => a[0] - b[0])) {
    if (list.length === 0) continue;
    const group = groupOf(strokes, boxes, list);
    shapes.push({ shape: { kind: 'symbols', group }, x: group.box.x });
  }

  shapes.sort((a, b) => a.x - b.x);
  return shapes.map((s) => s.shape);
}

/**
 * 一段里的上下标。
 *
 * 角标比正文小一截，并且偏上或偏下。
 * 小数点也小，但它坐在基线上、而且比角标小得多 ——
 * 大小区间与偏移这两道把它挡住。
 *
 * 位置拿**基线**比，不拿基座的中心比：
 * 基座的中心会随字形变（"1" 的中心偏上，"x" 的居中），
 * 拿它当基准，同一个大小的块一会儿像上标一会儿像下标。
 * 基线是整行共同的，稳。
 */

/** 一个待判上下标的块。 */
export interface MarkInfo {
  /** 这一块的范围 */
  box: Box;
  /** 分类器给的标签 */
  label: string;
  /** 这一块的笔画 */
  strokes: readonly Stroke[];
}

export interface ScriptPair {
  /** 基座是哪些段 */
  base: number[];
  /** 角标是哪些段 */
  mark: number[];
  position: 'sup' | 'sub';
}

export function detectScripts(
  marks: readonly MarkInfo[],
  metrics: RowMetrics,
): ScriptPair[] {
  const { charHeight } = metrics;
  if (charHeight <= 0 || marks.length < 2) return [];
  const pairs: ScriptPair[] = [];
  let i = 0;

  while (i < marks.length) {
    if (!isScriptMark(marks[i]!, charHeight)) {
      i++;
      continue;
    }
    // 连续的角标算一个：x²ⁿ 里的两个小字是一个上标
    let j = i;
    while (j < marks.length && isScriptMark(marks[j]!, charHeight)) j++;
    const run = marks.slice(i, j);
    const baseIndex = i - 1;
    const base = baseIndex >= 0 ? marks[baseIndex]! : undefined;

    if (base && isBaseSize(base.box, charHeight)) {
      const gap = run[0]!.box.x - (base.box.x + base.box.w);
      const position = scriptPosition(run, base, metrics);
      if (position && gap >= -charHeight * 0.1 && gap <= charHeight * SCRIPT_GAP_RATIO) {
        pairs.push({
          base: extendBase(marks, baseIndex, charHeight),
          mark: Array.from({ length: j - i }, (_, k) => i + k),
          position,
        });
      }
    }
    i = j;
  }

  return pairs;
}

/**
 * 这一块能不能当角标的基座。
 *
 * 基座得是个正经字形。小数点那么小的东西当不了基座 ——
 * "0.3" 里的点要是被当成基座，后面的数字就成了它的上标。
 */
function isBaseSize(box: Box, charHeight: number): boolean {
  const size = Math.max(box.w, box.h);
  return size >= charHeight * BASE_MIN_RATIO;
}

/**
 * 这一块是不是角标。
 *
 * 尺寸要对，还要不是"几条横线堆在一起" ——
 * 等号是两条横线，减号是一条，它们都偏宽偏矮，
 * 尺寸上常常落进角标区间，但它们是运算符，不是角标。
 */
function isScriptMark(mark: MarkInfo, charHeight: number): boolean {
  if (!isScriptSize(mark.box, charHeight)) return false;
  return !isFlatMark(mark.strokes, charHeight);
}

/**
 * 角标的位置：相对基座，也相对基线。
 *
 * 只看基线不够：加号画在数学轴上（比基线高出小半个字高），
 * 照基线看它就是个上标。可加号与基座是齐平的 ——
 * 相对基座看才对。
 *
 * 只看基座也不够：基座的中心随字形变（"1" 的中心偏上，"x" 的居中），
 * 同一个大小的块一会儿像上标一会儿像下标。基线是整行共同的，稳。
 *
 * 两条都满足才算角标。
 */
function scriptPosition(
  run: readonly MarkInfo[],
  base: MarkInfo,
  metrics: RowMetrics,
): 'sup' | 'sub' | null {
  const { charHeight, baseline } = metrics;
  const offset = charHeight * SCRIPT_OFFSET_RATIO;
  const runCentre = run.reduce((sum, m) => sum + m.box.y + m.box.h / 2, 0) / run.length;
  const baseCentre = base.box.y + base.box.h / 2;
  const top = Math.min(...run.map((m) => m.box.y));
  const bottom = Math.max(...run.map((m) => m.box.y + m.box.h));

  if (runCentre < baseCentre - offset) {
    // 整个角标都在上半区
    if (top < baseline - charHeight * SCRIPT_RISE_RATIO
      && bottom < baseline - charHeight * SCRIPT_CLEAR_RATIO) return 'sup';
    return null;
  }
  if (runCentre > baseCentre + offset) {
    if (bottom > baseline + charHeight * SCRIPT_DROP_RATIO) return 'sub';
    return null;
  }
  return null;
}

/**
 * 基座往前吞掉紧挨着的数位。
 *
 * "12²" 的基座是 "12" 两个字，不是一个 "2" ——
 * 只取最近的一个符号会把 12³ 算成 1×2³。
 */
function extendBase(
  marks: readonly MarkInfo[],
  baseIndex: number,
  charHeight: number,
): number[] {
  const base = [baseIndex];
  if (!isNumberLabel(marks[baseIndex]!.label)) return base;
  let k = baseIndex - 1;
  while (k >= 0 && isNumberLabel(marks[k]!.label)) {
    const gap = marks[baseIndex]!.box.x - (marks[k]!.box.x + marks[k]!.box.w);
    if (gap > charHeight * NUMBER_GAP_RATIO) break;
    base.unshift(k);
    k--;
  }
  return base;
}

/** 数位或小数点。 */
function isNumberLabel(text: string): boolean {
  const head = text[0] ?? '';
  return (head >= '0' && head <= '9') || head === '.';
}

/** 这一段的大小像不像角标。 */
function isScriptSize(box: Box, charHeight: number): boolean {
  const size = Math.max(box.w, box.h);
  return size >= charHeight * SCRIPT_MIN_RATIO && size <= charHeight * SCRIPT_MAX_RATIO;
}

function groupOf(strokes: readonly Stroke[], boxes: readonly Box[], indices: readonly number[]): Group {
  const picked = indices.map((i) => strokes[i]!);
  return { strokes: picked, box: unionBoxes(indices.map((i) => boxes[i]!)) };
}
