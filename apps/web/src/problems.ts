import type { Box } from '@inkdown/ink';
import type { RecognizedLine } from '@inkdown/recognizer';
import { parse, readBinding } from '@inkdown/core';

/**
 * 题区：纸面上的一道题。
 *
 * 一道题由若干行组成，最后一行是要算的式子，其余的行是上下文 ——
 * 上下文里的等式（x = 3）给式子提供变量的值。
 *
 * 纸面先按横向的空白分成几条竖带：隔着一条空白的行挨不着，
 * 互为上下文也就没有意义。竖带内再按用户框过的框分组。
 */

/** 行里用到的东西：一个矩形与它自己的签名。 */
export interface RowBox {
  bbox: Box;
  signature: string;
}

/** 一道题。 */
export interface ProblemView<T extends RowBox = RowBox> {
  /** 这道题包含的行 */
  rows: T[];
  /** 要算的式子：最后一行 */
  expression: T;
  /** 上下文：同一竖带里其余的行 */
  context: T[];
}

/** 竖带之间至少隔着这么宽（相对字高）才算分开。 */
const STRIP_GAP_RATIO = 0.6;
/** 竖带之间的最小间隔（像素）。 */
const STRIP_MIN_GAP = 24;
/** 一行要落在框里多少才算框住了。 */
const IN_REGION_RATIO = 0.5;

/**
 * 把行分成竖带。
 *
 * 横向挨着的行在同一带；隔着一条空白的，是两道题。
 */
export function splitStrips<T extends RowBox>(rows: readonly T[]): T[][] {
  if (rows.length === 0) return [];
  const heights = rows.map((r) => r.bbox.h).filter((h) => h > 0).sort((a, b) => a - b);
  const charHeight = heights.length ? heights[heights.length >> 1]! : 0;
  const gap = Math.max(STRIP_MIN_GAP, charHeight * STRIP_GAP_RATIO);

  const sorted = [...rows].sort((a, b) => a.bbox.x - b.bbox.x);
  const strips: T[][] = [];
  let current: T[] = [];
  let right = -Infinity;
  for (const row of sorted) {
    if (current.length && row.bbox.x - right > gap) {
      strips.push(current);
      current = [];
      right = -Infinity;
    }
    current.push(row);
    right = Math.max(right, row.bbox.x + row.bbox.w);
  }
  if (current.length) strips.push(current);
  return strips;
}

/**
 * 按题区把行分组。
 *
 * 用户框过的行是一道题（框里最后一行是要算的式子，其余是上下文）；
 * 没框的行各自成题，同一带里的其余行是它们的上下文。
 */
export function computeProblems<T extends RowBox>(
  rows: readonly T[],
  regions: readonly Box[],
  inside: (row: T, region: Box) => boolean,
): ProblemView<T>[] {
  const problems: ProblemView<T>[] = [];

  for (const strip of splitStrips(rows)) {
    // 框里的行归到各自的题
    const groups: T[][] = [];
    const boxed = new Set<T>();
    for (const region of regions) {
      const group = strip.filter((r) => !boxed.has(r) && inside(r, region));
      if (group.length === 0) continue;
      group.forEach((r) => boxed.add(r));
      groups.push(group);
    }
    const free = strip.filter((r) => !boxed.has(r));

    for (const group of groups) {
      const expression = group[group.length - 1]!;
      problems.push({
        rows: group,
        expression,
        context: [...free, ...group.filter((r) => r !== expression)],
      });
    }

    for (const row of free) {
      problems.push({
        rows: [row],
        expression: row,
        context: free.filter((r) => r !== row),
      });
    }
  }

  return problems;
}

/**
 * 上下文里的等式给题提供变量的值。
 *
 * "x = 3" 是赋值；"x = 2, 3" 是解集 —— x 可以是 2 也可以是 3。
 * 一个变量可以有多个候选值，下面的式子要把每个组合都算一遍。
 *
 * "x = y + 1" 里有未知变量，那是方程，解不出来就不算赋值。
 */
export function contextVars(lines: readonly RecognizedLine[]): Record<string, number[]> {
  const vars: Record<string, number[]> = {};
  for (const line of lines) {
    const lexemes = line.tokens.map((t) => ({ text: t.text, confidence: t.confidence ?? 1 }));
    const parsed = parse(lexemes);
    if (!parsed.ok) continue;
    const read = readBinding(parsed.value);
    if (!read.ok || !read.value) continue;
    for (const binding of read.value) {
      const list = vars[binding.name] ?? [];
      list.push(binding.value);
      vars[binding.name] = list;
    }
  }
  return vars;
}

/** 把多值变量压成单值：取第一个候选。 */
export function firstValues(vars: Record<string, number[]>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [name, list] of Object.entries(vars)) {
    if (list.length) out[name] = list[0]!;
  }
  return out;
}

/** 一行落在框里多少才算框住了（占整行的比例）。 */
export const IN_REGION_THRESHOLD = IN_REGION_RATIO;
