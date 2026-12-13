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
 * 互为上下文也就没有意义。竖带内再按用户框过的框分组 ——
 * 框是覆盖信号：框里的行就是一道题，框可以套框（见 `computeProblems`）。
 */

/** 行里用到的东西：一个矩形与它自己的签名。 */
export interface RowBox {
  bbox: Box;
  signature: string;
}

/**
 * 题区树上的一个框。
 *
 * 大框套小框：小框是子节点。交叉的框（互相都装不下）当兄弟 ——
 * 谁也不套谁，谁也不给谁提供上下文。
 */
export interface RegionNode {
  box: Box;
  parent?: RegionNode;
  children: RegionNode[];
  /** 在树里的深度：最外层是 0 */
  depth: number;
}

/** 一道题。 */
export interface ProblemView<T extends RowBox = RowBox> {
  /** 这道题包含的行 */
  rows: T[];
  /** 要算的式子：最后一行 */
  expression: T;
  /** 上下文：同一竖带里其余的行 */
  context: T[];
  /** 这一道题在哪个题区里（最里面的那个）；不在框里就没有 */
  region?: RegionNode;
  /** 从外到内的题区路径 */
  path: RegionNode[];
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
 *
 * 框是**覆盖信号**：
 * - 一个框里的行就是一道题，哪怕它们隔着一条空白（横排的式子被切成两半，
 *   框一下就知道这是一个式子）；
 * - 框可以套框：大框是小题区的上下文。
 */
export function computeProblems<T extends RowBox>(
  rows: readonly T[],
  regions: readonly Box[],
  inside: (row: T, region: Box) => boolean,
): ProblemView<T>[] {
  const problems: ProblemView<T>[] = [];
  if (rows.length === 0) return problems;

  const tree = buildRegionTree(regions);
  const nodes = flattenTree(tree);

  // 行归到最里面的那个框
  const regionOf = new Map<T, RegionNode | undefined>();
  for (const row of rows) {
    let best: RegionNode | undefined;
    for (const node of nodes) {
      if (!inside(row, node.box)) continue;
      if (!best || node.depth > best.depth
        || (node.depth === best.depth && area(node.box) < area(best.box))) {
        best = node;
      }
    }
    regionOf.set(row, best);
  }

  const strips = splitStrips(rows);
  const stripOf = new Map<T, T[]>();
  for (const strip of strips) for (const row of strip) stripOf.set(row, strip);

  // 框里的行：一框一道题
  const groups = new Map<RegionNode, T[]>();
  const free: T[] = [];
  for (const row of rows) {
    const region = regionOf.get(row);
    if (!region) {
      free.push(row);
      continue;
    }
    const list = groups.get(region) ?? [];
    list.push(row);
    groups.set(region, list);
  }

  for (const [region, list] of groups) {
    const ordered = [...list].sort(byReadingOrder);
    const expression = ordered[ordered.length - 1]!;
    // 上下文：框里的其余行，加上同竖带里没框的行
    const context = ordered.filter((r) => r !== expression);
    for (const row of free) {
      const strip = stripOf.get(row)!;
      if (strip.some((r) => list.includes(r))) context.push(row);
    }
    problems.push({
      rows: ordered,
      expression,
      context,
      region,
      path: pathOf(region),
    });
  }

  // 没框的行：同一竖带里各自成题，互为上下文
  for (const strip of strips) {
    const stripFree = strip.filter((r) => !regionOf.get(r));
    for (const row of stripFree) {
      problems.push({
        rows: [row],
        expression: row,
        context: stripFree.filter((r) => r !== row),
        path: [],
      });
    }
  }

  return problems;
}

/** 框的面积。 */
export function area(box: Box): number {
  return Math.max(0, box.w) * Math.max(0, box.h);
}

/** 框 a 把框 b 整个装下。 */
function containsBox(outer: Box, inner: Box): boolean {
  const eps = 1e-6;
  return outer.x - eps <= inner.x
    && outer.y - eps <= inner.y
    && outer.x + outer.w + eps >= inner.x + inner.w
    && outer.y + outer.h + eps >= inner.y + inner.h;
}

/**
 * 按包含关系把框排成树。
 *
 * 大框套小框：小框是子节点。
 * 交叉的框（互相都装不下）当兄弟 —— 谁也不套谁。
 */
export function buildRegionTree(regions: readonly Box[]): RegionNode[] {
  const nodes: RegionNode[] = regions.map((box) => ({ box, children: [], depth: 0 }));
  for (const node of nodes) {
    // 父亲是"装得下它、并且最小的那个框"
    let parent: RegionNode | undefined;
    for (const candidate of nodes) {
      if (candidate === node) continue;
      if (!containsBox(candidate.box, node.box)) continue;
      if (parent && area(candidate.box) >= area(parent.box)) continue;
      parent = candidate;
    }
    node.parent = parent;
    if (parent) parent.children.push(node);
  }
  const setDepth = (node: RegionNode, depth: number): void => {
    node.depth = depth;
    for (const child of node.children) setDepth(child, depth + 1);
  };
  for (const node of nodes) if (!node.parent) setDepth(node, 0);
  return nodes.filter((n) => !n.parent);
}

/** 树里所有的框，从外到内。 */
export function flattenTree(tree: readonly RegionNode[]): RegionNode[] {
  const out: RegionNode[] = [];
  const walk = (nodes: readonly RegionNode[]): void => {
    for (const node of nodes) {
      out.push(node);
      walk(node.children);
    }
  };
  walk(tree);
  return out;
}

/** 从外到内的题区路径。 */
export function pathOf(node: RegionNode): RegionNode[] {
  const path: RegionNode[] = [];
  let current: RegionNode | undefined = node;
  while (current) {
    path.unshift(current);
    current = current.parent;
  }
  return path;
}

/** 按阅读顺序：先上后下，同一行里先左后右。 */
function byReadingOrder(a: RowBox, b: RowBox): number {
  if (Math.abs(a.bbox.y - b.bbox.y) > Math.min(a.bbox.h, b.bbox.h) * 0.5) {
    return a.bbox.y - b.bbox.y;
  }
  return a.bbox.x - b.bbox.x;
}

/**
 * 上下两层的同名变量：谁说了算。
 *
 * 用户定的：大题区的数据覆盖到小题区 —— 外层优先。
 * 想改成内层优先（常见的遮蔽），把这里反过来就行。
 */
const OUTER_WINS = true;

/**
 * 把三处来源合并成一行能用的变量。
 *
 * - outer：大题区给定的值（往下传的数据）
 * - own：本题上下文里的赋值
 * - inner：小题区算出来的结果（往上回流的结果）
 *
 * 合并的先后就是优先级：先来的说了算，后来的不覆盖。
 */
export function mergeScope(
  outer: Record<string, number[]>,
  own: Record<string, number[]>,
  inner: Record<string, number[]>,
): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  const parts = OUTER_WINS ? [outer, own, inner] : [own, outer, inner];
  for (const part of parts) mergeVars(out, part);
  return out;
}

/** 把一组变量并进另一组：已有的不覆盖。 */
export function mergeVars(
  into: Record<string, number[]>,
  from: Record<string, number[]>,
): Record<string, number[]> {
  for (const [name, list] of Object.entries(from)) {
    if (!list.length) continue;
    if (into[name]) continue;
    into[name] = [...list];
  }
  return into;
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
