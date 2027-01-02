import { err, ok, type Result } from './errors.js';
import { evaluate } from './evaluate.js';
import { formatNumber } from './format.js';
import type { Vec2 } from './geometry.js';
import type { Expr } from './ir.js';
import { varsIn } from './substitute.js';

/**
 * 函数图象的数学部分（纯函数，不碰画布）。
 *
 * - 解析式：y = f(x) 或 x = g(y)；
 * - 采样：把解析式变成若干段连续的点列给界面画曲线；
 * - 拟合：随手画的线校准成直线（正交最小二乘）或二次函数（中心化后的最小二乘）。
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

/** 直线拟合结果：竖直的线用 x = k·y + c 表示，免得斜率变成无穷大 */
export type LineFit =
  | { vertical: false; a: number; b: number; rms: number }
  | { vertical: true; k: number; c: number; rms: number };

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

/**
 * 解析式在给定区间上采样成若干段连续的点列。
 *
 * 算不出的地方断开；两端异号且中点一路冲出两端范围超过 `maxJump`（因变量单位）的，
 * 判定中间有极点，也断开 —— 否则画出来会是一条穿过渐近线的假竖线。
 */
export function sampleRelation(
  rel: Relation,
  lo: number,
  hi: number,
  n = 180,
  maxJump = Infinity,
): Vec2[][] {
  const variable = rel.kind === 'y-of-x' ? 'x' : 'y';
  const evalAt = (t: number): number => {
    const value = evaluate(rel.expr, { vars: { [variable]: t }, fns: {} });
    return value.ok ? value.value : NaN;
  };
  const toPoint = (t: number, value: number): Vec2 =>
    rel.kind === 'y-of-x' ? { x: t, y: value } : { x: value, y: t };

  const runs: Vec2[][] = [];
  let run: Vec2[] = [];
  const step = n > 0 ? (hi - lo) / n : 0;
  const minWidth = Math.abs(step) / 16;
  let prevT = NaN;
  let prevV = NaN;

  for (let i = 0; i <= n; i++) {
    const t = n > 0 ? lo + step * i : lo;
    const v = evalAt(t);
    if (!Number.isFinite(v)) {
      if (run.length > 0) {
        runs.push(run);
        run = [];
      }
      prevT = NaN;
      continue;
    }
    if (
      Number.isFinite(prevT) &&
      prevV * v < 0 &&
      hasPoleBetween(evalAt, prevT, prevV, t, v, minWidth, maxJump)
    ) {
      if (run.length > 0) {
        runs.push(run);
        run = [];
      }
    }
    run.push(toPoint(t, v));
    prevT = t;
    prevV = v;
  }
  if (run.length > 0) runs.push(run);
  return runs;
}

/**
 * 两个异号的相邻采样点之间有没有极点。
 *
 * 沿着符号变化的那一半反复二分：只要中点落在两端点范围（放宽 maxJump）之内，
 * 就说明是连续地穿过零；一直冲出范围直到缩到最小步长，就是极点。
 */
function hasPoleBetween(
  evalAt: (t: number) => number,
  t0: number,
  v0: number,
  t1: number,
  v1: number,
  minWidth: number,
  maxJump: number,
): boolean {
  let a = t0;
  let va = v0;
  let b = t1;
  let vb = v1;
  while (b - a > minWidth) {
    const mid = (a + b) / 2;
    const vm = evalAt(mid);
    if (!Number.isFinite(vm)) return true;
    const low = Math.min(va, vb) - maxJump;
    const high = Math.max(va, vb) + maxJump;
    if (vm >= low && vm <= high) return false;
    if (vm > 0 === va > 0) {
      a = mid;
      va = vm;
    } else if (vm > 0 === vb > 0) {
      b = mid;
      vb = vm;
    } else {
      // 中点与两端都不同号，说明已经穿过零，不像极点
      return false;
    }
  }
  return true;
}

/**
 * 点到这些折线的最短距离。
 *
 * 折线按自变量均匀采样，用下标直接定位、只看相邻两段，避免一条点一个点地全扫。
 * `kind` 说明哪一个是自变量：y = f(x) 按 x 定位，x = g(y) 按 y 定位。
 */
export function distanceToRuns(
  runs: readonly (readonly Vec2[])[],
  p: Vec2,
  kind: RelationKind = 'y-of-x',
): number {
  let best = Infinity;
  for (const run of runs) {
    if (run.length === 0) continue;
    if (run.length === 1) {
      best = Math.min(best, Math.hypot(p.x - run[0]!.x, p.y - run[0]!.y));
      continue;
    }
    const t0 = kind === 'y-of-x' ? run[0]!.x : run[0]!.y;
    const t1 = kind === 'y-of-x' ? run[1]!.x : run[1]!.y;
    const step = t1 - t0;
    if (!Number.isFinite(step) || Math.abs(step) < 1e-12) {
      for (let i = 0; i + 1 < run.length; i++) {
        best = Math.min(best, pointSegmentDistance(p, run[i]!, run[i + 1]!));
      }
      continue;
    }
    const t = kind === 'y-of-x' ? p.x : p.y;
    const clamped = Math.min(run.length - 1, Math.max(0, (t - t0) / step));
    const idx = Math.floor(clamped);
    const lo = Math.max(0, Math.min(run.length - 2, idx - 1));
    const hi = Math.min(run.length - 2, idx);
    for (let i = lo; i <= hi; i++) {
      best = Math.min(best, pointSegmentDistance(p, run[i]!, run[i + 1]!));
    }
  }
  return best;
}

function pointSegmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const u = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + u * dx), p.y - (a.y + u * dy));
}

/**
 * 正交（总最小二乘 / PCA）直线拟合。
 *
 * 按 x 对 y 做最小二乘时竖直线没有解、近竖直的线会有偏；
 * 用主方向角来定直线。斜率超过 6.7 的才写成 x = k·y + c，
 * 偏角不到 3° 的直接当成竖直线 x = c。
 * `rms` 是各点到直线的垂直距离均方根。点数不足或全部重合返回 null。
 */
/** 主方向比这更靠近 y 轴（|k| < 0.15，即斜率超过 6.7）才写成 x = k·y + c。 */
const VERTICAL_K = 0.15;
/** 再靠近一点（偏角不到 3°）就当真正的竖直线：手画的竖线总会歪一点。 */
const SNAP_K = 0.05;
export function fitLine(points: readonly Vec2[]): LineFit | null {
  if (points.length < 2) return null;
  let mx = 0;
  let my = 0;
  for (const p of points) {
    mx += p.x;
    my += p.y;
  }
  mx /= points.length;
  my /= points.length;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of points) {
    const dx = p.x - mx;
    const dy = p.y - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  if (sxx + syy < 1e-12) return null;
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  // 斜率不到 6.7 的线一律写成 y = ax + b：陡但不是竖直的线，用户想看的是 y = 2x + 1，
  // 不是它的另一种写法 x = 0.5y - 0.5
  if (Math.abs(sin) <= Math.abs(cos) / VERTICAL_K) {
    const a = sin / cos;
    const b = my - a * mx;
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    const norm = Math.hypot(a, 1);
    let sum = 0;
    for (const p of points) {
      const d = (p.y - (a * p.x + b)) / norm;
      sum += d * d;
    }
    return { vertical: false, a, b, rms: Math.sqrt(sum / points.length) };
  }
  let k = cos / sin;
  let c = mx - k * my;
  if (!Number.isFinite(k) || !Number.isFinite(c)) return null;
  // 偏角不到 3° 的当成真正的竖直线：手画的竖线总会歪一点
  if (Math.abs(k) < SNAP_K) {
    k = 0;
    c = mx;
  }
  const norm = Math.hypot(k, 1);
  let sum = 0;
  for (const p of points) {
    const d = (p.x - (k * p.y + c)) / norm;
    sum += d * d;
  }
  return { vertical: true, k, c, rms: Math.sqrt(sum / points.length) };
}

/**
 * 最小二乘二次函数：y = a x² + b x + c。
 *
 * 先中心化缩放到 u = (x − mx) / s 再解 3×3 法方程，x 很大或很小时条件数不再爆掉；
 * 解出来再换算回原坐标。`rms` 是原坐标下的残差均方根。
 */
export function fitQuadratic(points: readonly Vec2[]): { a: number; b: number; c: number; rms: number } | null {
  if (points.length < 3) return null;
  const n = points.length;
  let mx = 0;
  let my = 0;
  for (const p of points) {
    mx += p.x;
    my += p.y;
  }
  mx /= n;
  my /= n;

  // x 的不同取值少于 3 个就定不出二次函数
  const xs = points.map((p) => p.x).sort((x, y) => x - y);
  let distinct = 1;
  for (let i = 1; i < xs.length; i++) {
    const scale = Math.max(1, Math.abs(xs[i]!), Math.abs(xs[i - 1]!));
    if (Math.abs(xs[i]! - xs[i - 1]!) > 1e-9 * scale) distinct++;
  }
  if (distinct < 3) return null;

  let s = 0;
  for (const p of points) {
    const d = p.x - mx;
    s += d * d;
  }
  s = Math.sqrt(s / n);
  if (!(s > 1e-12)) return null;

  let su = 0;
  let su2 = 0;
  let su3 = 0;
  let su4 = 0;
  let sy = 0;
  let suy = 0;
  let su2y = 0;
  for (const p of points) {
    const u = (p.x - mx) / s;
    const u2 = u * u;
    su += u;
    su2 += u2;
    su3 += u2 * u;
    su4 += u2 * u2;
    sy += p.y;
    suy += u * p.y;
    su2y += u2 * p.y;
  }
  const solved = solve3([
    [su4, su3, su2, su2y],
    [su3, su2, su, suy],
    [su2, su, n, sy],
  ]);
  if (!solved) return null;
  const [A, B, C] = solved;
  if (![A, B, C].every(Number.isFinite)) return null;

  const a = A! / (s * s);
  const b = B! / s - (2 * A! * mx) / (s * s);
  const c = C! - (B! * mx) / s + (A! * mx * mx) / (s * s);
  if (![a, b, c].every(Number.isFinite)) return null;

  let residual = 0;
  for (const p of points) {
    const dy = p.y - (a * p.x * p.x + b * p.x + c);
    residual += dy * dy;
  }
  return { a, b, c, rms: Math.sqrt(residual / n) };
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

/** 构造 <变量> = a·<变量> + b 的表达式。 */
function linearExpr(name: string, a: number, b: number): Expr {
  const parts: Expr[] = [];
  if (a !== 0) {
    const v: Expr = { kind: 'variable', name };
    parts.push(a === 1 ? v : a === -1 ? { kind: 'unary', op: 'neg', operand: v } : { kind: 'binary', op: 'mul', left: { kind: 'number', value: a }, right: v });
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
  return { relation: { kind: 'y-of-x', expr: linearExpr('x', aa, bb) }, label: linearLabel(aa, bb) };
}

/** 竖直（或近竖直）直线解析式与文字：x = k·y + c；k 极小时写成 x = c */
export function xLineRelation(k: number, c: number): { relation: Relation; label: string } {
  const kk = tidy(k);
  const cc = tidy(c);
  return { relation: { kind: 'x-of-y', expr: linearExpr('y', kk, cc) }, label: xLinearLabel(kk, cc) };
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

function xLinearLabel(k: number, c: number): string {
  if (k === 0) return `x = ${formatNumber(c)}`;
  const parts: string[] = [termText(k, 'y')];
  if (c !== 0) parts.push(formatNumber(c));
  return `x = ${joinSigned(parts)}`;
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

/** 判断随手画的是直线、二次函数还是认不出的曲线（直线按垂直距离的 rms 判）。 */
export function describePoints(points: readonly Vec2[]): Result<'line' | 'quadratic' | 'curve'> {
  if (points.length < 2) return err({ code: 'domain', message: '这一笔太短了' });
  const line = fitLine(points);
  if (line) {
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 1);
    if (line.rms < Math.max(3, span * 0.045)) return ok('line');
  }
  const quad = fitQuadratic(points);
  if (quad) return ok('quadratic');
  return ok('curve');
}

export { formatNumber };
