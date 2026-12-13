import type { Box } from '@inkdown/ink';
import { columnCompute } from '@inkdown/core';
import type { RecognizedLine } from './types.js';

/**
 * 题区：纸面上的一道题。
 *
 * 竖式是跨行的构造 —— 几行右对齐的数才是一道题，
 * 单独看每一行都只是一串数字，什么也说明不了。
 */

/** 一个题：若干行。 */
export interface Problem {
  lines: RecognizedLine[];
  bbox: Box;
}

/** 同一道题里相邻两行的最大垂直间隙（相对行高）。 */
const PROBLEM_GAP_RATIO = 0.8;
/** 相邻两行横向重叠的最低要求（相对窄的一边）。 */
const PROBLEM_OVERLAP_RATIO = 0.2;
/** 竖式里各行数字右缘允许的错开（相对字高）。 */
const COLUMN_ALIGN_RATIO = 0.35;

/**
 * 把若干行分成若干道题。
 *
 * 判据只有两条：上下挨得近，横向有重叠。
 * 挨得远或者左右分开的，是两道题。
 */
export function partitionProblems(lines: readonly RecognizedLine[]): Problem[] {
  if (lines.length === 0) return [];
  const sorted = [...lines].sort((a, b) => a.bbox.y - b.bbox.y);
  const scale = medianHeight(sorted);

  const problems: Problem[] = [];
  let current: RecognizedLine[] = [];

  for (const line of sorted) {
    if (current.length === 0) {
      current.push(line);
      continue;
    }
    const prev = current[current.length - 1]!;
    const gap = line.bbox.y - (prev.bbox.y + prev.bbox.h);
    const close = scale <= 0 ? gap <= 0 : gap <= scale * PROBLEM_GAP_RATIO;
    if (close && overlapX(prev.bbox, line.bbox) >= PROBLEM_OVERLAP_RATIO) {
      current.push(line);
      continue;
    }
    problems.push(toProblem(current));
    current = [line];
  }
  if (current.length) problems.push(toProblem(current));
  return problems;
}

/**
 * 竖式：几行右对齐的数，上面一行是上数，带运算符的那行是下数。
 *
 * 判据：每行都得是纯数字，其中一行以加减号开头，
 * 各行数字的右缘要对齐 —— 右对齐是竖式的样子。
 */
export function detectColumn(lines: readonly RecognizedLine[]): ColumnProblem | null {
  if (lines.length < 2) return null;

  const info = lines.map(digitsOf);
  if (info.some((i) => i.digits === '')) return null;

  const opIndex = info.findIndex((i) => i.sign !== null);
  // 运算符上面得有上数，下面得有下数
  if (opIndex < 1) return null;

  const op = info[opIndex]!.sign!;
  const top = info[opIndex - 1]!.digits;
  const bottom = info[opIndex]!.digits;

  // 右对齐：竖式的几行数字，右缘得在同一条竖线上
  const scale = medianHeight(lines);
  const rights = info.map((i) => i.right);
  const spread = Math.max(...rights) - Math.min(...rights);
  if (scale > 0 && spread > scale * COLUMN_ALIGN_RATIO) return null;

  const result = columnCompute(op, top, bottom);
  if (!result) return null;
  return { op, top, bottom, result };
}

/**
 * 给竖式的几行挂上竖式信息。
 *
 * 竖式是跨行的构造：几行右对齐的数才是一道题。
 * 逐行读的时候看不出来 —— 得等所有行都读完了，
 * 才知道哪几行凑成一道竖式。所以这一步放在读完所有行之后。
 */
export function attachColumns(lines: readonly RecognizedLine[]): void {
  for (const problem of partitionProblems(lines)) {
    const column = detectColumn(problem.lines);
    if (!column) continue;
    const last = problem.lines[problem.lines.length - 1];
    for (const line of problem.lines) {
      line.column = { ...column, last: line === last };
    }
  }
}

/** 竖式算出来的东西。 */
export interface ColumnProblem {
  op: '+' | '-';
  top: string;
  bottom: string;
  result: string;
}

/** 一行里的数字、可能带的前导符号，以及数字的右缘。 */
function digitsOf(line: RecognizedLine): { digits: string; sign: '+' | '-' | null; right: number } {
  const parts: string[] = [];
  let sign: '+' | '-' | null = null;
  let right = -Infinity;

  for (const token of line.tokens) {
    const text = token.text;
    if ((text === '+' || text === '-') && parts.length === 0 && sign === null) {
      sign = text;
      continue;
    }
    if (!/^[0-9]+$/.test(text)) return { digits: '', sign: null, right: 0 };
    parts.push(text);
    right = Math.max(right, token.bbox.x + token.bbox.w);
  }

  return { digits: parts.join(''), sign, right: right === -Infinity ? 0 : right };
}

function toProblem(lines: RecognizedLine[]): Problem {
  return { lines, bbox: union(lines.map((l) => l.bbox)) };
}

function union(boxes: readonly Box[]): Box {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const b of boxes) {
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.w > maxX) maxX = b.x + b.w;
    if (b.y + b.h > maxY) maxY = b.y + b.h;
  }
  if (!boxes.length) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** 两个矩形的横向重叠占窄的一边的多少。 */
function overlapX(a: Box, b: Box): number {
  const overlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  if (overlap <= 0) return 0;
  const narrow = Math.min(a.w, b.w);
  return narrow <= 0 ? 0 : overlap / narrow;
}

/** 行高的中位数，用来当"挨得近"的尺度。 */
function medianHeight(lines: readonly RecognizedLine[]): number {
  const heights = lines.map((l) => l.bbox.h).filter((h) => h > 0).sort((a, b) => a - b);
  if (heights.length === 0) return 0;
  return heights[heights.length >> 1]!;
}
