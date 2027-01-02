import { lex, parse, varsIn, type Vec2 } from '@inkdown/core';
import type { Box } from '@inkdown/ink';

export type { Vec2 } from '@inkdown/core';

/** 圈住结果（circle）或划一道下划线（underline）的标记。 */
export interface NoteMark {
  id: string;
  kind: 'circle' | 'underline';
  rect: Box;
  text: string;
  /** 圈住的那个结果原来的位置：笔迹变了之后靠它找回是哪一行 */
  source: Box;
}

/** 从结果抄到空白处的一份副本，带一条指向原结果的箭头。 */
export interface NoteCopy {
  id: string;
  markId: string;
  text: string;
  rect: Box;
  arrow: { from: Vec2; to: Vec2 };
}

/** 数字带小数点、循环点算一个原子，其余非空白字符各算一个。 */
const ATOM_PATTERN = /\d+(?:\.\d*)?\u0307?|\d*\.\d+\u0307?|[^\s]/gu;

/** 副本能参与计算的式子树形：不带关系、不带未知量。 */
const CALCULABLE_KINDS = new Set(['number', 'constant', 'degree', 'unary', 'binary', 'call']);

/** 两个矩形的交集面积；不相交时为 0。 */
function overlapArea(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** 矩形向四周外扩 pad 之后，点是否落在里面。 */
function inPadded(p: Vec2, box: Box, pad: number): boolean {
  return p.x >= box.x - pad && p.x <= box.x + box.w + pad
    && p.y >= box.y - pad && p.y <= box.y + box.h + pad;
}

/** 点到线段的距离。 */
function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * 把结果文本切成记号；切不出来、或不是能参与计算的式子（带变量、带等号/不等号…）返回 null。
 *
 * 副本是作为单个记号塞进行里的，像 "x=2,y=1"、"30°"、"π/2" 这种切不开的文本
 * 会把一行本来能算的式子弄坏，所以这里只放行能独立求值的纯算式。
 */
export function tokenizeCopy(text: string): string[] | null {
  const atoms = text.match(ATOM_PATTERN);
  if (!atoms || atoms.length === 0) return null;
  const lexed = lex(atoms.map((atom) => ({ text: atom, confidence: 1 })));
  if (!lexed.ok) return null;
  const parsed = parse(lexed.value);
  if (!parsed.ok) return null;
  if (!CALCULABLE_KINDS.has(parsed.value.kind)) return null;
  if (varsIn(parsed.value).length > 0) return null;
  return atoms;
}

/** 副本能不能挂到这一行前面（必须在行左侧、水平有间隙、垂直对得上）。 */
export function copyAttaches(copy: Box, row: Box): boolean {
  const vertical = Math.min(copy.y + copy.h, row.y + row.h) - Math.max(copy.y, row.y);
  if (vertical < Math.min(copy.h, row.h) * 0.5) return false;

  // 留一点缝，免得副本末尾与行首的数字连成同一个数
  const gap = row.x - (copy.x + copy.w);
  if (gap < Math.min(8, copy.w * 0.25)) return false;
  if (gap > Math.max(80, row.h * 1.8)) return false;
  return true;
}

/** 一份副本里的几个记号在副本矩形里怎么排：按自然宽度分掉整块宽度。 */
export function layoutCopyTokens(
  tokens: readonly string[],
  rect: Box,
  measure: (text: string) => number,
): Box[] {
  if (tokens.length === 0) return [];
  const natural = tokens.map(measure);
  const total = natural.reduce((sum, w) => sum + w, 0);

  let cursor = rect.x;
  return tokens.map((_, i) => {
    // 量不出宽度（比如全是空白）时平均分，至少不会得到 NaN
    const w = total > 0 ? (natural[i]! * rect.w) / total : rect.w / tokens.length;
    const box: Box = { x: cursor, y: rect.y, w, h: rect.h };
    cursor += w;
    return box;
  });
}

/** 笔迹变了以后，按原来的位置找回是哪一行；找不到返回 -1。 */
export function findSourceRow(source: Box, rows: readonly { box: Box }[]): number {
  const area = source.w * source.h;
  if (area <= 0) return -1;

  let best = -1;
  let bestOverlap = 0;
  for (let i = 0; i < rows.length; i++) {
    const overlap = overlapArea(source, rows[i]!.box);
    // 交集占原来位置不到三成的不算同一行，避免相邻行抢走标记
    if (overlap < area * 0.3) continue;
    if (best < 0 || overlap > bestOverlap) {
      best = i;
      bestOverlap = overlap;
    }
  }
  return best;
}

/** 点到了哪个标记/副本。 */
export function hitNote(
  marks: readonly NoteMark[],
  copies: readonly NoteCopy[],
  p: Vec2,
  radius: number,
): { kind: 'mark' | 'copy'; id: string } | null {
  for (const mark of marks) {
    if (inPadded(p, mark.rect, radius)) return { kind: 'mark', id: mark.id };
  }
  for (const copy of copies) {
    if (
      inPadded(p, copy.rect, radius)
      || distanceToSegment(p, copy.arrow.from, copy.arrow.to) <= radius
    ) {
      return { kind: 'copy', id: copy.id };
    }
  }
  return null;
}
