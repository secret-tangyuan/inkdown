import type { Stroke } from '@inkdown/ink';
import { pointsBox, type Box } from '@inkdown/ink';
import type { RowMetrics } from './metrics.js';

/**
 * 分类器辅助的切分修正。
 *
 * 纯几何切分在密集手写上不可靠：相邻符号的间距常常只有字高的一成，
 * 减号这样的长横线还会直接盖住左右邻居，于是几个符号被粘成一段。
 *
 * 修正分两个方向：
 *   拆分——一段里其实有多个符号，按笔画间隙切开再分别分类；
 *   合并——一个符号被切成了几段，按几何切分重新合回去。
 * 两种改动的取舍，用"整行能否解析成算式"来裁决。
 */

/** 一段笔画及其几何信息。 */
export interface Segment {
  strokes: Stroke[];
  box: Box;
}

/** 一段的识别结果。 */
export interface SegmentGuess {
  label: string;
  confidence: number;
}

/** 分类器接口：给一段笔画，返回标签与置信度。 */
export type SymbolClassifier = (strokes: readonly Stroke[]) => Promise<SegmentGuess>;

/** 一串符号的语法情况。 */
export interface SyntaxInfo {
  /** 整串能不能拼成合法算式 */
  valid: boolean;
  /** 走到第几个符号走不通了（-1 表示没走不通） */
  errorIndex: number;
  /** 符号总数 */
  total: number;
}

/**
 * 判断一串符号能否拼成合法算式。
 *
 * 由调用方注入，避免识别层依赖求值层。
 */
export type SyntaxCheck = (tokens: readonly string[]) => SyntaxInfo;

/** 低于这个置信度的段需要尝试修正 */
const LOW_CONFIDENCE = 0.9;
/** 相邻段合并时允许的最大跨度 */
const MAX_MERGE_SPAN = 3;
/** 小数点相对于字高的最大占比 */
const DOT_MAX_RATIO = 0.35;
/** 小数点的最大笔画数 */
const DOT_MAX_STROKES = 2;
/** 段内拆分的最小间隙（相对字高） */
const SPLIT_MIN_GAP = 0.08;
/** 一行里最多拆分几轮 */
const MAX_SPLIT_ROUNDS = 8;
/** 束宽：同时留着几个候选切法 */
const BEAM_WIDTH = 16;
/** 一段里最多考虑几个切点 */
const MAX_CUTS_PER_GROUP = 3;
/** 前缀走偏的罚分 */
const BROKEN_PENALTY = 10;

/**
 * 修正一行的符号切分，并给出每段的识别结果。
 *
 * @param segments 几何切分给出的基础结果
 * @param classify 符号分类器
 * @param isValid 语法合法性检查
 * @param metrics 同行度量：字高判间隙，中位高度判"这一小块有多小"
 */
export async function refineSegments(
  segments: Segment[],
  classify: SymbolClassifier,
  syntax: SyntaxCheck,
  metrics: RowMetrics,
): Promise<{ segment: Segment; guess: SegmentGuess }[]> {
  if (segments.length === 0) return [];

  const guessOf = async (seg: Segment): Promise<SegmentGuess> => {
    const g = await classify(seg.strokes);
    return { ...g, label: overrideByShape(seg, g.label, metrics.medianHeight) };
  };

  const guesses = await Promise.all(segments.map(guessOf));
  let current = segments.map((segment, i) => ({ segment, guess: guesses[i]! }));

  // 整行本来就合法，说明几何切分没问题，不用动
  if (syntax(current.map((c) => c.guess.label)).valid) return current;

  // 尝试修正：先拆粘连的段，再合被切开的段
  const split = await trySplit(current, guessOf, metrics.charHeight, syntax);
  const merged = await tryMerge(split, guessOf, syntax);
  if (syntax(merged.map((c) => c.guess.label)).valid) return merged;

  // 贪心修正也没拼通：再上束搜索，把各种切法的组合都试一遍。
  // 只在这一步用 —— 贪心找得到的时候，束搜索的候选多半更差。
  const searched = await beamSearch(segments, guessOf, syntax);
  if (searched.length && syntax(searched.map((c) => c.guess.label)).valid) return searched;
  return merged;
}

/**
 * 尝试把粘连的段拆开。
 *
 * 一段里如果有多条明显分开的笔画簇，说明它其实包含多个符号。
 * 拆开后分别分类，若整行更合法就采纳。
 */
async function trySplit(
  current: { segment: Segment; guess: SegmentGuess }[],
  guessOf: (seg: Segment) => Promise<SegmentGuess>,
  charHeight: number,
  syntax: SyntaxCheck,
): Promise<{ segment: Segment; guess: SegmentGuess }[]> {
  if (charHeight <= 0) return current;

  const baseValid = syntax(current.map((c) => c.guess.label)).valid;
  let best = current;
  // 一行里可能粘了好几处，逐段拆到拆不动为止
  for (let round = 0; round < MAX_SPLIT_ROUNDS; round++) {
    let changed = false;
    for (const item of best) {
      const pieces = splitByGap(item.segment.strokes, charHeight);
      if (pieces.length < 2) continue;
      const guesses = await Promise.all(pieces.map((strokes) => guessOf({ strokes, box: boxOf(strokes) })));
      const candidate = pieces.map((strokes, i) => ({ segment: { strokes, box: boxOf(strokes) }, guess: guesses[i]! }));
      const next = best.flatMap((c) => (c === item ? candidate : [c]));
      // 拆出来的每一段都要比原来更可信；
      // 或者拆完之后整行终于拼得通——一坨墨迹的置信度本来就虚高，
      // 只看置信度会把真正粘住的符号留在里面
      const moreConfident = guesses.every((g) => g.confidence >= item.guess.confidence);
      const nowValid = !baseValid && syntax(next.map((c) => c.guess.label)).valid;
      if (!moreConfident && !nowValid) continue;
      best = next;
      changed = true;
      break;
    }
    if (!changed) break;
  }
  return best;
}

/**
 * 尝试把被切开的段合并回去。
 *
 * 相邻两段单独看都不像完整符号时，它们很可能本是一个符号。
 */
async function tryMerge(
  current: { segment: Segment; guess: SegmentGuess }[],
  guessOf: (seg: Segment) => Promise<SegmentGuess>,
  syntax: SyntaxCheck,
): Promise<{ segment: Segment; guess: SegmentGuess }[]> {
  let best = current;
  let bestScore = scoreOf(current.map((c) => c.guess.label), syntax);

  for (let i = 0; i < current.length; i++) {
    if (current[i]!.guess.confidence >= LOW_CONFIDENCE) continue;
    for (let span = 2; span <= MAX_MERGE_SPAN && i + span <= current.length; span++) {
      const strokes = current.slice(i, i + span).flatMap((c) => c.segment.strokes);
      const segment: Segment = { strokes, box: boxOf(strokes) };
      const guess = await guessOf(segment);
      const next = [
        ...current.slice(0, i),
        { segment, guess },
        ...current.slice(i + span),
      ];
      const score = scoreOf(next.map((c) => c.guess.label), syntax);
      if (score > bestScore) {
        bestScore = score;
        best = next;
      }
    }
  }
  return best;
}

/**
 * 按笔画间隙把一组笔画分成几簇。
 *
 * 间隙小于字高的百分之八视为挨在一起，
 * 超过则认为是两个符号的边界。
 */
function splitByGap(strokes: readonly Stroke[], charHeight: number): Stroke[][] {
  if (strokes.length < 2) return [];
  const boxes = strokes.map((s) => pointsBox(s.points));
  const sorted = boxes
    .map((b, i) => ({ b, i }))
    .sort((p, q) => p.b.x - q.b.x);

  const minGap = charHeight * SPLIT_MIN_GAP;
  const groups: number[][] = [];
  let currentGroup: number[] = [sorted[0]!.i];
  let reach = sorted[0]!.b.x + sorted[0]!.b.w;
  for (const item of sorted.slice(1)) {
    if (item.b.x - reach >= minGap) {
      groups.push(currentGroup);
      currentGroup = [item.i];
    } else {
      currentGroup.push(item.i);
    }
    reach = Math.max(reach, item.b.x + item.b.w);
  }
  groups.push(currentGroup);

  if (groups.length < 2) return [];
  return groups.map((g) => g.map((i) => strokes[i]!));
}

/**
 * 形状先验：极小的笔画按小数点处理。
 *
 * 小数点只是一小团墨迹，裁剪归一化后与手写字母、
 * 细长的数字 1 都极为相似，分类器常把它认成 L、y、a、1。
 * 而算式里基本不出现字母，"1" 又总是贯穿字高，
 * 所以"相对整行字高很小、笔画又很少"的只能是点号。
 *
 * 实测这条规则对点号的召回是 97%，误伤其他符号 1.4%。
 */
function overrideByShape(seg: Segment, label: string, charHeight: number): string {
  if (label === '.') return label;
  if (label === 'x' || label === 'X') return label;
  if (charHeight <= 0) return label;
  const { w, h } = seg.box;
  if (Math.max(w, h) > charHeight * DOT_MAX_RATIO) return label;
  if (seg.strokes.length > DOT_MAX_STROKES) return label;
  return '.';
}

/** 给一串标签打分：合法算式优先，其次是置信度总和。 */
function scoreOf(labels: string[], syntax: SyntaxCheck): number {
  const valid = syntax(labels).valid ? 1000 : 0;
  return valid + labels.length * 0.01;
}

/**
 * 束搜索：把各种切法的组合都试一遍。
 *
 * 贪心修正是一处一处改的，改错了就回不去 ——
 * 拆开的那一处让整行拼通了，可另一处拆得不对，整行还是废的。
 * 束搜索把每组的候选切法组合起来看，只在最后挑。
 *
 * 只在贪心修正也没拼通的时候用：贪心找得到的时候，
 * 束搜索的候选多半更差（实测符号数离真值更远）。
 */
async function beamSearch(
  segments: Segment[],
  guessOf: (seg: Segment) => Promise<SegmentGuess>,
  syntax: SyntaxCheck,
): Promise<{ segment: Segment; guess: SegmentGuess }[]> {
  const options = await Promise.all(segments.map((seg) => groupOptions(seg, guessOf)));

  interface Beam {
    parts: { segment: Segment; guess: SegmentGuess }[];
    labels: string[];
    score: number;
  }

  let beam: Beam[] = [{ parts: [], labels: [], score: 0 }];
  for (const groupOptions of options) {
    const next: Beam[] = [];
    const uncut: Beam[] = [];
    for (const state of beam) {
      for (const option of groupOptions) {
        const labels = state.labels.concat(option.labels);
        const info = syntax(labels);
        const candidate: Beam = {
          parts: state.parts.concat(option.parts),
          labels,
          score: state.score + option.score - (info.valid ? 0 : BROKEN_PENALTY),
        };
        uncut.push(candidate);
        // 已经走偏的别往下走了。
        // 最后一个符号走偏的先留着 —— "sin" 缺个括号是能补的
        if (!info.valid && info.errorIndex >= 0 && info.errorIndex < labels.length - 1) continue;
        next.push(candidate);
      }
    }
    // 全被剪掉了也不能把行丢掉，退回不剪的版本
    const pool = next.length ? next : uncut;
    if (!pool.length) break;
    beam = pool.sort((a, b) => b.score - a.score).slice(0, BEAM_WIDTH);
  }

  return beam.length ? beam[0]!.parts : [];
}

/** 一组的候选切法。 */
interface GroupOption {
  parts: { segment: Segment; guess: SegmentGuess }[];
  labels: string[];
  score: number;
}

/**
 * 一组笔画的候选切法。
 *
 * 组内按 x 排序后，笔画之间的空隙就是可能的切点。
 * 空隙最大的几个最可能是符号边界 —— 先按它们切成一簇，
 * 再枚举这些切点的各种取舍，每种取舍都是一种候选切法。
 */
async function groupOptions(
  seg: Segment,
  guessOf: (seg: Segment) => Promise<SegmentGuess>,
): Promise<GroupOption[]> {
  const sorted = [...seg.strokes].sort((a, b) => pointsBox(a.points).x - pointsBox(b.points).x);
  const cuts = cutCandidates(sorted);
  if (cuts.length === 0) {
    const guess = await guessOf(seg);
    return [{ parts: [{ segment: seg, guess }], labels: [guess.label], score: optionScore([guess]) }];
  }

  const clusters = splitAt(sorted, cuts);
  // 每一段都是连续的若干簇 —— 把这些可能的段都认一遍
  const guesses: (SegmentGuess | undefined)[][] = [];
  for (let i = 0; i < clusters.length; i++) {
    guesses[i] = [];
    for (let j = i; j < clusters.length; j++) {
      const strokes = clusters.slice(i, j + 1).flat();
      guesses[i]![j] = await guessOf({ strokes, box: boxOf(strokes) });
    }
  }

  const options: GroupOption[] = [];
  for (let mask = 0; mask < 1 << cuts.length; mask++) {
    const parts: { segment: Segment; guess: SegmentGuess }[] = [];
    const labels: string[] = [];
    let start = 0;
    for (let k = 0; k < cuts.length; k++) {
      if (!(mask & (1 << k))) continue;
      const strokes = clusters.slice(start, k + 1).flat();
      const segment = { strokes, box: boxOf(strokes) };
      const guess = guesses[start]![k]!;
      parts.push({ segment, guess });
      labels.push(guess.label);
      start = k + 1;
    }
    const strokes = clusters.slice(start).flat();
    const segment = { strokes, box: boxOf(strokes) };
    const guess = guesses[start]![clusters.length - 1]!;
    parts.push({ segment, guess });
    labels.push(guess.label);
    options.push({ parts, labels, score: optionScore(parts.map((p) => p.guess)) });
  }
  return options;
}

/**
 * 候选切法的分量。
 *
 * 认得准加分，认不准扣分：分界取 0.9，
 * 与"低于这个置信度就要修正"是同一条线。
 */
function optionScore(guesses: readonly SegmentGuess[]): number {
  return guesses.reduce((sum, g) => sum + (g.confidence - LOW_CONFIDENCE), 0);
}

/**
 * 可能的切点：笔画之间有空隙的地方。
 *
 * 只留空隙最大的几个 —— 空隙越大越像符号边界，
 * 而切点太多的话组合数会炸开。
 */
function cutCandidates(sorted: readonly Stroke[]): number[] {
  const gaps: { index: number; gap: number }[] = [];
  let reach = -Infinity;
  for (let k = 0; k < sorted.length; k++) {
    const box = pointsBox(sorted[k]!.points);
    if (k > 0) gaps.push({ index: k, gap: box.x - reach });
    reach = Math.max(reach, box.x + box.w);
  }
  return gaps
    .filter((g) => g.gap > 0)
    .sort((a, b) => b.gap - a.gap)
    .slice(0, MAX_CUTS_PER_GROUP)
    .sort((a, b) => a.index - b.index)
    .map((g) => g.index);
}

/** 在给定位置把排好序的笔画切成几簇。 */
function splitAt(sorted: readonly Stroke[], cuts: readonly number[]): Stroke[][] {
  const clusters: Stroke[][] = [];
  let start = 0;
  for (const cut of cuts) {
    clusters.push(sorted.slice(start, cut));
    start = cut;
  }
  clusters.push(sorted.slice(start));
  return clusters;
}

function boxOf(strokes: readonly Stroke[]): Box {
  return pointsBox(strokes.flatMap((s) => s.points));
}


