import { pointsBox, type Box, type Stroke } from '@inkdown/ink';
import type { LayoutNode } from '@inkdown/core';
import {
  isBaseSize,
  isNumberLabel,
  isScriptMark,
  isScriptSize,
  scriptPosition,
  NUMBER_GAP_RATIO,
  SCRIPT_GAP_RATIO,
  SCRIPT_MAX_RATIO,
  type MarkInfo,
  type ScriptPair,
} from './structures.js';
import { boxesOverlap, containedInBar, findBarGroups, findRadical, unionBoxes } from './structures.js';
import { isFlatMark } from './lines.js';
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

export function detectScripts(
  marks: readonly MarkInfo[],
  metrics: RowMetrics,
): ScriptPair[] {
  const { charHeight } = metrics;
  if (charHeight <= 0 || marks.length < 2) return [];
  const pairs: ScriptPair[] = [];
  let i = 0;

  while (i < marks.length) {
    if (!isScriptRunPart(marks[i]!, charHeight)) {
      i++;
      continue;
    }
    // 连续的角标算一个：x²ⁿ 里的两个小字是一个上标；
    // 上标里的负号（2⁻¹ 的 −）很扁，单看它不是角标字，但它是这一串的一部分
    let j = i;
    let scriptCount = 0;
    while (j < marks.length && isScriptRunPart(marks[j]!, charHeight)) {
      if (isScriptMark(marks[j]!, charHeight)) scriptCount++;
      j++;
    }
    // 一整串只有横杠（负号、等号）不是角标：至少得有一个角标字
    // 先按整串判；判不上就从尾部去掉不是角标字的块（普通高度的减号）再判。
    // 上标后面紧跟一个普通减号时（2³ − 4），整串位置判据不成立，
    // 但上标本身不该跟着丢 —— 减号不是这一串的一部分
    let end = j;
    let paired = false;
    while (scriptCount > 0) {
      const run = marks.slice(i, end);
      const baseIndex = i - 1;
      const base = baseIndex >= 0 ? marks[baseIndex]! : undefined;
      if (base && isBaseSize(base.box, charHeight)) {
        const gap = run[0]!.box.x - (base.box.x + base.box.w);
        const position = scriptPosition(run, base, metrics);
        if (position && gap >= -charHeight * 0.1 && gap <= charHeight * SCRIPT_GAP_RATIO) {
          pairs.push({
            base: extendBase(marks, baseIndex, charHeight),
            mark: Array.from({ length: end - i }, (_, k) => i + k),
            position,
          });
          paired = true;
          break;
        }
      }
      if (end <= i + 1 || isScriptMark(marks[end - 1]!, charHeight)) break;
      end--;
    }
    // 配上了就跳过这一段；没配上只前进一块，让后面的角标块还有机会单独成对
    i = paired ? end : i + 1;
  }

  return pairs;
}

/**
 * 角标串里可以出现的一块。
 *
 * 正经的角标字，或者短横杠（上标里的负号）。
 * 横杠只有夹在角标字旁边才成了这一串的一部分 ——
 * 整个串在不在角标位置由 `scriptPosition` 判。
 */
function isScriptRunPart(mark: MarkInfo, charHeight: number): boolean {
  if (isScriptMark(mark, charHeight)) return true;
  return isFlatMark(mark.strokes, charHeight) && mark.box.w <= charHeight * SCRIPT_MAX_RATIO;
}

/**
 * 把"抬起来的小块"折成上标。
 *
 * classifyGroup 只在一串普通符号里认角标；
 * 上标本身是个分式时（2^(1/2)），它在 buildShapes 那一步已经成了结构节点 ——
 * 这里在整行节点之间再找一遍：紧跟着基座、尺寸像角标、位置偏上的那一块折成角标。
 */
export function foldScriptChildren(children: readonly LayoutNode[], metrics: RowMetrics): LayoutNode[] {
  const ch = metrics.charHeight;
  if (ch <= 0) return children.slice();
  const out: LayoutNode[] = [];
  let i = 0;
  while (i < children.length) {
    const base = children[i]!;
    const mark = children[i + 1];
    const position = mark && isBaseSize(base.box, ch) && markLike(mark, ch)
      ? scriptPosition(
        [{ box: mark.box, label: '', strokes: [] }],
        { box: base.box, label: '', strokes: [] },
        metrics,
      )
      : null;
    const gap = mark ? (mark.box.x - (base.box.x + base.box.w)) / ch : Infinity;
    if (mark && position && gap >= -0.1 && gap <= SCRIPT_GAP_RATIO) {
      // 角标的基座与内容都要是"一排"：单块叶子包成一行，与 classifyGroup 造的形状一致
      const asRow = (node: LayoutNode): LayoutNode =>
        node.kind === 'leaf' ? { kind: 'row', box: node.box, children: [node] } : node;
      out.push({
        kind: 'script',
        box: unionBoxes([base.box, mark.box]),
        base: asRow(base),
        mark: asRow(mark),
        position,
      });
      i += 2;
      continue;
    }
    out.push(base);
    i++;
  }
  return out;
}

/** 这一块像不像角标：尺寸在角标区间，且不是一根扁扁的横杠。 */
function markLike(mark: LayoutNode, charHeight: number): boolean {
  if (!isScriptSize(mark.box, charHeight)) return false;
  return !(mark.kind === 'leaf' && mark.box.h <= charHeight * 0.15);
}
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

function groupOf(strokes: readonly Stroke[], boxes: readonly Box[], indices: readonly number[]): Group {
  const picked = indices.map((i) => strokes[i]!);
  return { strokes: picked, box: unionBoxes(indices.map((i) => boxes[i]!)) };
}
