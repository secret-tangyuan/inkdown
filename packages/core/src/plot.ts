import { err, ok, type Result } from './errors.js';
import { evaluate } from './evaluate.js';
import { formatNumber } from './format.js';
import type { Expr } from './ir.js';
import { varsIn } from './substitute.js';

/**
 * 函数图象的数学部分（纯函数，不碰画布）。
 *
 * - 解析式：y = f(x) 或 x = g(y)；
 * - 采样：把解析式变成一串点给界面画曲线；
 * - 拟合：随手画的线校准成直线（最小二乘）或二次函数（三项最小二乘）。
 */

/** 解析式的方向 */
export type RelationKind = 'y-of-x' | 'x-of-y';

/** 一条解析式：自变量 → 因变量 */
export interface Relation {
  kind: RelationKind;
  /** 等号右边的表达式 */
  expr: Expr;
}

export interface Point {
  x: number;
  y: number;
}

/**
 * 从一行式子里认出解析式。
 *
 * y = f(x)（右边只含 x）或 x = g(y)（右边只含 y）。
 * 别的东西（普通方程、算式）返回 null。
 */
export function parseRelation(expr: Expr): Relation | null {
  if (expr.kind !== 'equation' || expr.left.kind !== 'variable') return null;
  const right = expr.right;
  const names = varsIn(right);
  if (expr.left.name === 'y') {
    if (names.includes('y') || names.some((n) => n !== 'x')) return null;
    return { kind: 'y-of-x', expr: right };
  }
  if (expr.left.name === 'x') {
    if (names.includes('x') || names.some((n) => n !== 'y')) return null;
    return { kind: 'x-of-y', expr: right };
  }
  return null;
}

/** 解析式在给定区间上采样成一串点（算不出的地方跳过）。 */
export function sampleRelation(rel: Relation, lo: number, hi: number, n = 160): Point[] {
  const points: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const t = lo + ((hi - lo) * i) / n;
    const value = evaluate(rel.expr, { vars: { [rel.kind === 'y-of-x' ? 'x' : 'y']: t }, fns: {} });
    if (!value.ok || !Number.isFinite(value.value)) continue;
    points.push(rel.kind === 'y-of-x' ? { x: t, y: value.value } : { x: value.value, y: t });
  }
  return points;
}

/** 最小二乘直线：y = a x + b。x 没有变化（竖直线）或点不够时返回 null。 */
export function fitLine(points: readonly Point[]): { a: number; b: number } | null {
  if (points.length < 2) return null;
  let n = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (const p of points) {
    n++;
    sx += p.x;
    sy += p.y;
    sxx += p.x * p.x;
    sxy += p.x * p.y;
  }
  const den = n * sxx - sx * sx;
  if (Math.abs(den) < 1e-9) return null;
  const a = (n * sxy - sx * sy) / den;
  const b = (sy - a * sx) / n;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return { a, b };
}

/** 最小二乘二次函数：y = a x² + b x + c。 */
export function fitQuadratic(points: readonly Point[]): { a: number; b: number; c: number } | null {
  if (points.length < 3) return null;
  let n = 0;
  let sx = 0, sx2 = 0, sx3 = 0, sx4 = 0;
  let sy = 0, sxy = 0, sx2y = 0;
  for (const p of points) {
    const x = p.x;
    const y = p.y;
    const x2 = x * x;
    n++;
    sx += x;
    sx2 += x2;
    sx3 += x2 * x;
    sx4 += x2 * x2;
    sy += y;
    sxy += x * y;
    sx2y += x2 * y;
  }
  const matrix = [
    [sx4, sx3, sx2, sx2y],
    [sx3, sx2, sx, sxy],
    [sx2, sx, n, sy],
  ];
  const solved = solve3(matrix);
  if (!solved) return null;
  const [a, b, c] = solved;
  if (![a, b, c].every(Number.isFinite)) return null;
  return { a: a!, b: b!, c: c! };
}

/** 3×3 线性方程组（高斯消元，列主元）。 */
function solve3(m: number[][]): number[] | null {
  const rows = m.map((r) => [...r]);
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let r = col + 1; r < 3; r++) {
      if (Math.abs(rows[r]![col]!) > Math.abs(rows[pivot]![col]!)) pivot = r;
    }
    if (Math.abs(rows[pivot]![col]!) < 1e-12) return null;
    [rows[col], rows[pivot]] = [rows[pivot]!, rows[col]!];
    const p = rows[col]![col]!;
    for (let c = col; c < 4; c++) rows[col]![c] = rows[col]![c]! / p;
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const f = rows[r]![col]!;
      if (f === 0) continue;
      for (let c = col; c < 4; c++) rows[r]![c] = rows[r]![c]! - f * rows[col]![c]!;
    }
  }
  return rows.map((r) => r[3]!);
}

/** 拟合、采样时用的数：收到 6 位有效数字，免得浮点噪声写进解析式。 */
function tidy(value: number): number {
  if (!Number.isFinite(value) || Math.abs(value) < 1e-9) return 0;
  const rounded = Number(value.toPrecision(6));
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** 构造 y = a x + b 的表达式。 */
function linearExpr(a: number, b: number): Expr {
  const parts: Expr[] = [];
  if (a !== 0) {
    const x: Expr = { kind: 'variable', name: 'x' };
    parts.push(a === 1 ? x : a === -1 ? { kind: 'unary', op: 'neg', operand: x } : { kind: 'binary', op: 'mul', left: { kind: 'number', value: a }, right: x });
  }
  if (b !== 0 || parts.length === 0) parts.push({ kind: 'number', value: b });
  return parts.reduce((sum, p) => (sum ? { kind: 'binary', op: 'add', left: sum, right: p } : p), null as Expr | null)!;
}

/** 构造 y = a x² + b x + c 的表达式。 */
function quadraticExpr(a: number, b: number, c: number): Expr {
  const x: Expr = { kind: 'variable', name: 'x' };
  const x2: Expr = { kind: 'binary', op: 'pow', left: x, right: { kind: 'number', value: 2 } };
  const parts: Expr[] = [];
  const term = (coef: number, body: Expr): Expr | null => {
    if (coef === 0) return null;
    if (coef === 1) return body;
    if (coef === -1) return { kind: 'unary', op: 'neg', operand: body };
    return { kind: 'binary', op: 'mul', left: { kind: 'number', value: coef }, right: body };
  };
  const t2 = term(a, x2);
  const t1 = term(b, x);
  if (t2) parts.push(t2);
  if (t1) parts.push(t1);
  if (c !== 0 || parts.length === 0) parts.push({ kind: 'number', value: c });
  return parts.reduce((sum, p) => (sum ? { kind: 'binary', op: 'add', left: sum, right: p } : p), null as Expr | null)!;
}

/** 直线解析式与文字：y = 2x + 1 */
export function lineRelation(a: number, b: number): { relation: Relation; label: string } {
  const aa = tidy(a);
  const bb = tidy(b);
  return { relation: { kind: 'y-of-x', expr: linearExpr(aa, bb) }, label: linearLabel(aa, bb) };
}

/** 二次函数解析式与文字：y = 0.5x^2 + 1 */
export function quadraticRelation(a: number, b: number, c: number): { relation: Relation; label: string } {
  const aa = tidy(a);
  const bb = tidy(b);
  const cc = tidy(c);
  return { relation: { kind: 'y-of-x', expr: quadraticExpr(aa, bb, cc) }, label: quadraticLabel(aa, bb, cc) };
}

function termText(coef: number, body: string): string {
  if (coef === 1) return body;
  if (coef === -1) return `-${body}`;
  return `${formatNumber(coef)}${body}`;
}

export function linearLabel(a: number, b: number): string {
  const parts: string[] = [];
  if (a !== 0) parts.push(termText(a, 'x'));
  if (b !== 0 || parts.length === 0) parts.push(formatNumber(b));
  return `y = ${joinSigned(parts)}`;
}

export function quadraticLabel(a: number, b: number, c: number): string {
  const parts: string[] = [];
  if (a !== 0) parts.push(termText(a, 'x^2'));
  if (b !== 0) parts.push(termText(b, 'x'));
  if (c !== 0 || parts.length === 0) parts.push(formatNumber(c));
  return `y = ${joinSigned(parts)}`;
}

function joinSigned(parts: readonly string[]): string {
  let out = '';
  for (const part of parts) {
    if (!out) { out = part; continue; }
    if (part.startsWith('-')) out += ` - ${part.slice(1)}`;
    else out += ` + ${part}`;
  }
  return out;
}

/** 给解析式配上文字（用户写的 y = x 等直接显示原样文字）。 */
export function describePoints(points: readonly Point[]): Result<'line' | 'quadratic' | 'curve'> {
  if (points.length < 2) return err({ code: 'domain', message: '这一笔太短了' });
  const line = fitLine(points);
  if (line) {
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 1);
    let residual = 0;
    for (const p of points) {
      const dy = p.y - (line.a * p.x + line.b);
      // 竖直线：按点到直线的垂直距离算
      residual += (dy * dy) / (line.a * line.a + 1);
    }
    const rms = Math.sqrt(residual / points.length);
    if (rms < Math.max(3, span * 0.045)) return ok('line');
  }
  const quad = fitQuadratic(points);
  if (quad) return ok('quadratic');
  return ok('curve');
}

export { formatNumber };
