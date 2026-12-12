import { err, ok, type Result } from './errors.js';
import { evaluate } from './evaluate.js';
import { emptyContext, type EvalContext, type Expr, type InequalityOp } from './ir.js';

/**
 * 等式的处理。
 *
 * 写了等号不判定为违法：等式是一种合法的算式形态，
 * 只是它没有唯一的"值"，要分开看是恒等式、方程还是赋值。
 */

/** 两边代入已知变量后是否相等。 */
export function checkEquation(expr: Expr, ctx: EvalContext = emptyContext): Result<boolean> {
  if (expr.kind !== 'equation') {
    return err({ code: 'syntax', message: '这不是一个等式' });
  }
  const left = evaluate(expr.left, ctx);
  if (!left.ok) return left;
  const right = evaluate(expr.right, ctx);
  if (!right.ok) return right;
  return ok(Math.abs(left.value - right.value) < 1e-9);
}

/** 一条赋值：左边是变量名，右边能算出数。 */
export interface Assignment {
  name: string;
  value: number;
}

/**
 * 把等式读成一条赋值。
 *
 * "x = 3" 这样的式子是给变量赋值：左边是变量名，右边能算出数。
 * 不是赋值就返回 null（比如 "x + 1 = 3" 要解，"3 = 3" 是恒等式）。
 */
export function readAssignment(expr: Expr, ctx: EvalContext = emptyContext): Result<Assignment | null> {
  if (expr.kind !== 'equation') return ok(null);
  const { left, right } = expr;
  if (left.kind !== 'variable') return ok(null);
  const value = evaluate(right, ctx);
  if (!value.ok) return value;
  return ok({ name: left.name, value: value.value });
}

/** 不等式在给定取值下是否成立。 */
export function checkInequality(expr: Expr, ctx: EvalContext = emptyContext): Result<boolean> {
  if (expr.kind !== 'inequality') {
    return err({ code: 'syntax', message: '这不是一个不等式' });
  }
  const left = evaluate(expr.left, ctx);
  if (!left.ok) return left;
  const right = evaluate(expr.right, ctx);
  if (!right.ok) return right;
  return ok(compare(left.value, right.value, expr.op));
}

/** 按关系号比较两个数。相等按容差算，浮点算出来的 0.1+0.2 不算不等于 0.3。 */
export function compare(a: number, b: number, op: InequalityOp): boolean {
  switch (op) {
    case '<': return a < b;
    case '<=': return a <= b;
    case '>': return a > b;
    case '>=': return a >= b;
    case '!=': return Math.abs(a - b) > 1e-9;
  }
}

/** 关系号的文字形式。 */
export const INEQUALITY_TEXT: Record<InequalityOp, string> = {
  '<': '<', '<=': '≤', '>': '>', '>=': '≥', '!=': '≠',
};
