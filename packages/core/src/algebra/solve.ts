import { err, ok, type Result } from '../errors.js';
import type { Expr } from '../ir.js';
import { Poly, toUnivariate } from './poly.js';
import { ZERO, ratCmp, ratDiv, ratIsZero, ratMul, ratNeg, ratSub, ratToNumber, rational } from './rational.js';
import { toPoly } from './simplify.js';
import { compare } from '../equation.js';

/**
 * 解方程。
 *
 * 这一轮只解一元一次与一元二次：
 * 移项后按多项式的次数分派，高次方程给个明确的话，
 * 不猜也不硬算。
 */
export interface Solution {
  /** 未知量的名字 */
  variable: string;
  /** 解出来的值 */
  value: number;
}

export function solveEquation(expr: Expr): Result<Solution[]> {
  if (expr.kind !== 'equation') {
    return err({ code: 'syntax', message: '这不是一个方程' });
  }
  const left = toPoly(expr.left);
  const right = toPoly(expr.right);
  if (!left || !right) {
    return err({ code: 'domain', message: '这个方程里还有化简不了的部分' });
  }
  const diff = left.sub(right);
  if (diff.isZero) {
    return err({ code: 'domain', message: '这个等式恒成立，解不出唯一的值' });
  }

  const variables = diff.variables();
  if (variables.length === 0) {
    return err({ code: 'domain', message: '两边不等，这不是方程' });
  }
  if (variables.length > 1) {
    return err({ code: 'domain', message: '这个方程有多个未知数，解不出唯一的值' });
  }

  const name = variables[0]!;
  const degree = diff.degree();
  if (degree === 1) return ok(solveLinear(diff, name));
  if (degree === 2) return solveQuadratic(diff, name);
  return err({ code: 'domain', message: '这一轮只解一元一次与二次方程' });
}

/** ax + b = 0 → x = -b/a。 */
function solveLinear(poly: Poly, name: string): Solution[] {
  const map = toUnivariate(poly, name);
  const a = map?.get(1) ?? ZERO;
  const b = map?.get(0) ?? ZERO;
  if (ratIsZero(a)) return [];
  return [{ variable: name, value: ratToNumber(ratDiv(ratNeg(b), a)) }];
}

/** ax² + bx + c = 0 → 判别式 b²-4ac。 */
function solveQuadratic(poly: Poly, name: string): Result<Solution[]> {
  const map = toUnivariate(poly, name);
  const a = map?.get(2) ?? ZERO;
  const b = map?.get(1) ?? ZERO;
  const c = map?.get(0) ?? ZERO;
  if (ratIsZero(a)) return ok(solveLinear(poly, name));

  const disc = ratSub(ratMul(b, b), ratMul(rational(4n), ratMul(a, c)));
  if (ratCmp(disc, ZERO) < 0) {
    return err({ code: 'domain', message: '这个方程没有实数解' });
  }
  const root = Math.sqrt(ratToNumber(disc));
  const denominator = 2 * ratToNumber(a);
  const bNum = ratToNumber(b);
  const first = (-bNum + root) / denominator;
  const second = (-bNum - root) / denominator;
  const values = Math.abs(first - second) < 1e-12 ? [first] : [first, second];
  return ok(values.map((value) => ({ variable: name, value })));
}

/**
 * 不等式的解。
 *
 * 一个方向加一个边界：x < 3、x ≥ -1、x ≠ 2。
 * 边界两边哪边成立，看左边那个式子随未知量是变大还是变小。
 */
export type RelationAnswer =
  | { kind: 'range'; variable: string; boundary: number; relation: '<' | '≤' | '>' | '≥' | '≠' }
  /** 没有未知量：永远成立，或者永远不成立 */
  | { kind: 'always'; holds: boolean };

/**
 * 解不等式。
 *
 * 这一轮只解一元一次：ax + b 与 0 比大小。
 * 二次的也能解出两个区间，但写出来要一长串，先不做 ——
 * 给一句"这一轮只解一元一次不等式"比给一个看不懂的区间强。
 */
export function solveRelation(expr: Expr): Result<RelationAnswer> {
  if (expr.kind !== 'inequality') {
    return err({ code: 'syntax', message: '这不是一个不等式' });
  }
  const left = toPoly(expr.left);
  const right = toPoly(expr.right);
  if (!left || !right) {
    return err({ code: 'domain', message: '这个不等式里还有化简不了的部分' });
  }
  const diff = left.sub(right);
  const variables = diff.variables();
  if (variables.length === 0) {
    const value = diff.constantValue();
    const number = value ? ratToNumber(value) : 0;
    return ok({ kind: 'always', holds: compare(number, 0, expr.op) });
  }
  if (variables.length > 1) {
    return err({ code: 'domain', message: '这一轮只解一元不等式' });
  }
  const name = variables[0]!;
  if (diff.degree() !== 1) {
    return err({ code: 'domain', message: '这一轮只解一元一次不等式' });
  }
  const map = toUnivariate(diff, name);
  const a = map?.get(1) ?? ZERO;
  const b = map?.get(0) ?? ZERO;
  if (ratIsZero(a)) {
    return err({ code: 'domain', message: '这个不等式里没有未知量' });
  }
  const boundary = ratToNumber(ratDiv(ratNeg(b), a));
  // a 为正时未知量越大左边越大，为负时相反
  const rising = ratCmp(a, ZERO) > 0;
  let relation: '<' | '≤' | '>' | '≥' | '≠';
  switch (expr.op) {
    case '<': relation = rising ? '<' : '>'; break;
    case '<=': relation = rising ? '≤' : '≥'; break;
    case '>': relation = rising ? '>' : '<'; break;
    case '>=': relation = rising ? '≥' : '≤'; break;
    case '!=': relation = '≠'; break;
  }
  return ok({ kind: 'range', variable: name, boundary, relation });
}
