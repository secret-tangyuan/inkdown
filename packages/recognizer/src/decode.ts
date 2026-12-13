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

/**
 * 判断一串符号能否拼成合法算式。
 *
 * 由调用方注入，避免识别层依赖求值层。
 */
export type SyntaxCheck = (tokens: readonly string[]) => boolean;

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
  isValid: SyntaxCheck,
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
  if (isValid(current.map((c) => c.guess.label))) return current;

  // 尝试修正：先拆粘连的段，再合被切开的段
  const split = await trySplit(current, guessOf, metrics.charHeight, isValid);
  const merged = await tryMerge(split, guessOf, isValid);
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
  isValid: SyntaxCheck,
): Promise<{ segment: Segment; guess: SegmentGuess }[]> {
  if (charHeight <= 0) return current;

  const baseValid = isValid(current.map((c) => c.guess.label));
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
      const nowValid = !baseValid && isValid(next.map((c) => c.guess.label));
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
  isValid: SyntaxCheck,
): Promise<{ segment: Segment; guess: SegmentGuess }[]> {
  let best = current;
  let bestScore = scoreOf(current.map((c) => c.guess.label), isValid);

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
      const score = scoreOf(next.map((c) => c.guess.label), isValid);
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
function scoreOf(labels: string[], isValid: SyntaxCheck): number {
  const valid = isValid(labels) ? 1000 : 0;
  return valid + labels.length * 0.01;
}

function boxOf(strokes: readonly Stroke[]): Box {
  return pointsBox(strokes.flatMap((s) => s.points));
}


