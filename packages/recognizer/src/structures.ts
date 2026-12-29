import type { Box, Stroke } from '@inkdown/ink';
import { pointsBox } from '@inkdown/ink';
import { isFlatMark, isHorizontalLine } from './lines.js';
import { valuePenalty } from './score.js';
import type { Scene } from './scene.js';
import type { RowMetrics } from './metrics.js';

/**
 * 结构候选：这一行里"上下叠着"的那几块。
 *
 * 分式与根号不是符号，是**构造**：
 * 分数线是横杠，根号是钩加顶盖 —— 词表里根本没有这些类别，
 * 只有几何能说清（分类器是全局池化，对位置不敏感）。
 *
 * 与老路的区别：这里输出的是**带分数的候选**，不是判定的结果。
 * "这根横杠是分数线"与"这根横杠是行内的减号"是同一个候选集里的两种选择，
 * 由求解器按总分裁决 —— 老路是几何先定了结构，分类器只能在框里认符号。
 *
 * 阈值与老路一致（`structure.ts` 的那些常数），
 * 变的只是输出：判据从布尔变成分数。
 */

/** 一个槽：结构里待求解的一块（分子、分母、被开方式）。 */
export interface StructureSlot {
  role: 'numerator' | 'denominator' | 'body';
  /** 这一槽占的原子（全局下标） */
  atoms: number[];
  box: Box;
}

/** 一个结构候选。 */
export interface StructureCandidate {
  kind: 'fraction' | 'root';
  /** 记号占的原子：分数线，或钩与顶盖 */
  markAtoms: number[];
  /** 记号的范围（分数线、钩与顶盖） */
  markBox: Box;
  slots: StructureSlot[];
  /** 这个结构占的原子范围（全局下标，闭区间） */
  from: number;
  to: number;
  /**
   * 几何先验分：越大越像这个结构。
   *
   * 是罚分的相反数（0 是"不扣分"），量级与分类项可比 ——
   * 分类项是 log 概率，几何项也该是同一个量纲。
   */
  score: number;
  box: Box;
}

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
/** 根号的钩：右端要落在顶盖左端附近（相对字高）。 */
const HOOK_END_RATIO = 0.2;
/** 根号的钩要往下扎多深（相对字高）。 */
const HOOK_DEPTH_RATIO = 0.12;
/** 根号的钩至少这么宽（相对字高）：一根竖线不是钩。 */
const HOOK_WIDTH_RATIO = 0.05;
/** 根号的钩最高只能这么高（相对字高）：钩从顶盖的高度扎到底，就是一个整字高。 */
const HOOK_HEIGHT_RATIO = 1.3;
/** 钩的上端不能高出顶盖太多（相对字高）：钩是挂在顶盖上的，不是从上面伸下来的。 */
const HOOK_ABOVE_RATIO = 0.15;

/** 分子分母的最小高度（相对字高）：比这还小的是点，不是内容。 */
const CONTENT_MIN_RATIO = 0.3;

/**
 * 几何比值的容忍度（log 尺度的标准差）。
 *
 * 比值离 1 越远，扣分越多；这些是"多离谱还算正常"的经验值。
 */
const TOLERANCE = {
  /** 分子离横杠的理想距离（相对字高） */
  gap: { ideal: 0.08, tolerance: 0.25 },
  /** 内容与横杠的中心偏移（相对横杠长度） */
  centre: { ideal: 0, tolerance: 0.3 },
  /** 钩扎下去的深度（相对字高） */
  hookDepth: { ideal: 0.25, tolerance: 0.25 },
  /** 被开方式盖住顶盖的比例 */
  coverage: { ideal: 0.5, tolerance: 0.35 },
};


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

/** 角标相对基座的偏移（相对字高）：不到这个距离不算偏上或偏下。 */
const SCRIPT_OFFSET_RATIO = 0.2;
/** 基座最小多大（相对字高）：小数点那么小的东西当不了基座。 */
const BASE_MIN_RATIO = 0.45;
/** 上下标的角标大小区间（相对字高）。 */
const SCRIPT_MIN_RATIO = 0.3;
export const SCRIPT_MAX_RATIO = 0.65;
/** 下标：角标的下沿要低于基线这个数（相对字高）。 */
const SCRIPT_DROP_RATIO = 0.08;
/** 上标：角标的上沿要高出基线这个数（相对字高）。 */
const SCRIPT_RISE_RATIO = 0.55;
/** 上标：角标的下沿也要高出基线这个数（相对字高）。 */
const SCRIPT_CLEAR_RATIO = 0.12;
/** 基座往前吞数位时，允许的最大断裂（相对字高）。 */
export const NUMBER_GAP_RATIO = 0.2;
/** 数位或小数点。 */
export function isNumberLabel(text: string): boolean {
  const head = text[0] ?? '';
  return (head >= '0' && head <= '9') || head === '.';
}
/** 角标与基座之间的最大横向距离（相对字高）。 */
export const SCRIPT_GAP_RATIO = 0.6;
/**
 * 这一块能不能当角标的基座。
 *
 * 基座得是个正经字形。小数点那么小的东西当不了基座 ——
 * "0.3" 里的点要是被当成基座，后面的数字就成了它的上标。
 */
export function isBaseSize(box: Box, charHeight: number): boolean {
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
export function isScriptMark(mark: MarkInfo, charHeight: number): boolean {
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
export function scriptPosition(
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

/**
 * 找出一行里的结构候选。
 *
 * 候选之间可以重叠 —— 求解器自己去挑互不重叠的那几个。
 */
export function detectStructures(scene: Scene): StructureCandidate[] {
  const strokes = scene.row.strokes;
  if (strokes.length === 0) return [];
  const charHeight = scene.metrics.charHeight;
  if (charHeight <= 0) return [];

  const boxes = strokes.map((s) => pointsBox(s.points));
  // 原子与笔画的对应：一个原子就是一笔
  const atomOf = new Map<Stroke, number>();
  scene.atoms.forEach((atom, index) => {
    const stroke = atom.strokes[0];
    if (stroke) atomOf.set(stroke, index);
  });

  const out: StructureCandidate[] = [];
  const used = new Set<number>();
  const bars = findBarGroups(strokes, boxes, charHeight);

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
      const candidate = fractionCandidate(
        strokes, atomOf, boxes, bar, numerator, denominator, charHeight,
      );
      if (candidate) out.push(candidate);
      continue;
    }

    // 根式：顶盖的左端挂着钩，钩下面是被开方式
    const radical = findRadical(strokes, boxes, bar, charHeight, used);
    if (!radical) continue;
    radical.sign.forEach((i) => used.add(i));
    radical.body.forEach((i) => used.add(i));
    const candidate = rootCandidate(strokes, atomOf, boxes, bar, radical, charHeight);
    if (candidate) out.push(candidate);
  }

  return out;
}

/** 分式候选：分子、横杠、分母。 */
function fractionCandidate(
  strokes: readonly Stroke[],
  atomOf: Map<Stroke, number>,
  boxes: readonly Box[],
  bar: { indices: number[]; box: Box },
  numerator: number[],
  denominator: number[],
  charHeight: number,
): StructureCandidate | null {
  const numBox = unionBoxes(numerator.map((i) => boxes[i]!));
  const denBox = unionBoxes(denominator.map((i) => boxes[i]!));
  const content = unionBoxes([numBox, denBox]);

  // 分子分母得是正经内容，不是两个小点 ——
  // 除号 "÷" 就是"点、横杠、点"，按位置看跟分式一模一样。
  // 靠大小分开：分式的分子是一个字高量级的东西，点只有十分之一。
  const minContent = charHeight * CONTENT_MIN_RATIO;
  if (numBox.h < minContent || denBox.h < minContent) return null;

  // 横杠要比内容宽一点（或者一样宽）——
  // 横杠比内容还短，多半是某个符号的一部分，不是分数线
  const widthRatio = bar.box.w / Math.max(content.w, 1e-6);
  if (widthRatio < 0.75) return null;

  // 内容要紧贴横杠：离得越远越不像分式
  const gapAbove = (bar.box.y - (numBox.y + numBox.h)) / charHeight;
  const gapBelow = (denBox.y - (bar.box.y + bar.box.h)) / charHeight;
  const gap = Math.max(gapAbove, gapBelow);
  if (gap > BAR_NEAR_RATIO) return null;

  // 内容大致在横杠中间
  const centreOffset = Math.abs(
    (content.x + content.w / 2) - (bar.box.x + bar.box.w / 2),
  ) / Math.max(bar.box.w, 1e-6);

  const score = -(
    valuePenalty(gap, TOLERANCE.gap.ideal, TOLERANCE.gap.tolerance)
    + valuePenalty(centreOffset, TOLERANCE.centre.ideal, TOLERANCE.centre.tolerance)
    // 内容比横杠还宽，多半不是分式：横杠得托得住内容
    + valuePenalty(Math.max(content.w / Math.max(bar.box.w, 1e-6), 1), 1, 0.3)
  );

  const mark = bar.indices.map((i) => atomOf.get(strokes[i]!)!).filter((a) => a !== undefined);
  const numAtoms = numerator.map((i) => atomOf.get(strokes[i]!)!).filter((a) => a !== undefined);
  const denAtoms = denominator.map((i) => atomOf.get(strokes[i]!)!).filter((a) => a !== undefined);
  const all = [...mark, ...numAtoms, ...denAtoms];
  if (!all.length) return null;

  return {
    kind: 'fraction',
    markAtoms: mark,
    markBox: bar.box,
    slots: [
      { role: 'numerator', atoms: numAtoms, box: numBox },
      { role: 'denominator', atoms: denAtoms, box: denBox },
    ],
    from: Math.min(...all),
    to: Math.max(...all),
    score,
    box: unionBoxes([bar.box, content]),
  };
}

/** 根式候选：钩加顶盖是被开方式。 */
function rootCandidate(
  strokes: readonly Stroke[],
  atomOf: Map<Stroke, number>,
  boxes: readonly Box[],
  bar: { indices: number[]; box: Box },
  radical: { sign: number[]; body: number[] },
  charHeight: number,
): StructureCandidate | null {
  const bodyBox = unionBoxes(radical.body.map((i) => boxes[i]!));
  const hookBox = unionBoxes(radical.sign.map((i) => boxes[i]!));
  // 钩要扎进顶盖以下：深度相对字高
  const depth = (bar.box.y + bar.box.h - hookBox.y) / charHeight;
  if (depth <= 0) return null;
  // 被开方式要盖住顶盖的一段：太短就只是一根横线
  const coverage = Math.min(
    bodyBox.x + bodyBox.w, bar.box.x + bar.box.w,
  ) - Math.max(bodyBox.x, bar.box.x);
  const coverageRatio = coverage / Math.max(bar.box.w, 1e-6);
  if (coverageRatio < 0.2) return null;

  const score = -(
    valuePenalty(depth, TOLERANCE.hookDepth.ideal, TOLERANCE.hookDepth.tolerance)
    + valuePenalty(coverageRatio, TOLERANCE.coverage.ideal, TOLERANCE.coverage.tolerance)
  );

  const mark = radical.sign.map((i) => atomOf.get(strokes[i]!)!).filter((a) => a !== undefined);
  const body = radical.body.map((i) => atomOf.get(strokes[i]!)!).filter((a) => a !== undefined);
  const all = [...mark, ...body];
  if (!all.length) return null;
  return {
    kind: 'root',
    markAtoms: mark,
    markBox: unionBoxes([bar.box, hookBox]),
    slots: [{ role: 'body', atoms: body, box: bodyBox }],
    from: Math.min(...all),
    to: Math.max(...all),
    score,
    box: unionBoxes([bar.box, hookBox, bodyBox]),
  };
}

/**
 * 根号：顶盖左端挂着一个钩，钩下面是被开方式。
 *
 * 钩是判据的关键 —— 顶盖本身只是一根横线，
 * 光有横线认不出根号（分数线也是横线，减号也是横线）。
 */
export function findRadical(
  strokes: readonly Stroke[],
  boxes: readonly Box[],
  bar: { indices: number[]; box: Box },
  charHeight: number,
  used: ReadonlySet<number>,
): { sign: number[]; body: number[] } | null {
  // 钩：顶盖左端挂着它，右端落在顶盖的左端，并且往下扎了一段。
  // 钩的左端要在顶盖左边 —— 根号是甩出去的，
  // 顶盖正下方竖着的那一笔是别的符号的一部分，不是钩。
  let hookIndex = -1;
  let best = Infinity;
  for (let i = 0; i < strokes.length; i++) {
    if (used.has(i)) continue;
    if (bar.indices.includes(i)) continue;
    const b = boxes[i]!;
    if (b.x >= bar.box.x - charHeight * 0.02) continue;
    if (b.w < charHeight * HOOK_WIDTH_RATIO) continue;
    // 钩是个记号，不是正文：太高太长的笔画是数字，不是勾
    if (b.h > charHeight * HOOK_HEIGHT_RATIO) continue;
    // 钩挂在顶盖上：它的上端不会高出顶盖太多
    if (b.y < bar.box.y - charHeight * HOOK_ABOVE_RATIO) continue;
    const distance = Math.abs(b.x + b.w - bar.box.x);
    if (distance > charHeight * HOOK_END_RATIO) continue;
    if (b.y + b.h < bar.box.y + charHeight * HOOK_DEPTH_RATIO) continue;
    if (distance >= best) continue;
    best = distance;
    hookIndex = i;
  }
  if (hookIndex < 0) return null;

  // 根号这个记号由钩与顶盖组成：钩常是两笔，下去的那一笔与上来的那一笔在拐角处相交
  const sign = [hookIndex, ...bar.indices];
  const hookBox = boxes[hookIndex]!;
  for (let i = 0; i < strokes.length; i++) {
    if (used.has(i)) continue;
    if (sign.includes(i)) continue;
    if (bar.indices.includes(i)) continue;
    if (boxesOverlap(boxes[i]!, hookBox)) sign.push(i);
  }

  // 被开方式：顶盖下面、落在顶盖范围内的内容。
  // 内容不能与顶盖相接 —— 穿过顶盖的那一笔是加号的竖笔，不是被开方式。
  const body: number[] = [];
  for (let i = 0; i < strokes.length; i++) {
    if (used.has(i)) continue;
    if (sign.includes(i)) continue;
    if (bar.indices.includes(i)) continue;
    const b = boxes[i]!;
    if (!containedInBar(b, bar.box)) continue;
    if (boxesOverlap(b, bar.box)) continue;
    if (b.y < bar.box.y + bar.box.h - charHeight * BAR_CLEAR_RATIO) continue;
    body.push(i);
  }
  if (body.length === 0) return null;

  // 内容要紧贴顶盖
  const nearest = Math.min(...body.map((i) => boxes[i]!.y));
  if (nearest > bar.box.y + bar.box.h + charHeight * BAR_NEAR_RATIO) return null;

  return { sign, body };
}

/**
 * 找分数线。
 *
 * 分数线是细长的横笔。有时人分两截画，
 * 所以要把同一水平线上的几截并成一根。
 */
export function findBarGroups(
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
    // 真的像一根线才当横杠：手抖一笔的横线高度会超，
    // 但它还是横线 —— 拟合一次就知道点几乎在一条直线上
    if (!isHorizontalLine(strokes[i]!, charHeight)) continue;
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
      // 两段之间的空隙：重叠时是负的，量的是"隔开多远"
      const gap = Math.max(bi.x, gb.x) - Math.min(bi.x + bi.w, gb.x + gb.w);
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
export function containedInBar(box: Box, bar: Box): boolean {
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
export function boxesOverlap(a: Box, b: Box): boolean {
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

export function unionBoxes(boxes: readonly Box[]): Box {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const b of boxes) {
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.w > maxX) maxX = b.x + b.w;
    if (b.y + b.h > maxY) maxY = b.y + b.h;
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}


/** 这一段的大小像不像角标。 */
export function isScriptSize(box: Box, charHeight: number): boolean {
  const size = Math.max(box.w, box.h);
  return size >= charHeight * SCRIPT_MIN_RATIO && size <= charHeight * SCRIPT_MAX_RATIO;
}
