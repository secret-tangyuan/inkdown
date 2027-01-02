import type { Expr } from '../ir.js';
import { divideExact, Poly } from './poly.js';
import { ratIsZero, ratToNumber, rationalOfDecimal, rational, type Rational } from './rational.js';

/**
 * 代数化简。
 *
 * 化简做三件事：展开、合并同类项、约分。
 * 能变成多项式的就变成多项式处理，处理不了的原样保留 ——
 * 化简不了不等于错，给一个看不懂的结果更糟。
 */
export function simplify(expr: Expr): Expr {
  const inner = simplifyChildren(expr);
  const poly = toPoly(inner);
  if (poly) return poly.toExpr();

  // 除法与分式是一回事：分母能整除分子就约掉
  const parts = partsOf(inner);
  if (parts) {
    const numerator = toPoly(parts[0]);
    const denominator = toPoly(parts[1]);
    if (numerator && denominator && !denominator.isZero && !denominator.isConstant) {
      const quotient = divideExact(numerator, denominator);
      if (quotient) return quotient.toExpr();
    }
  }
  return inner;
}

/** 取出一个除法的分子分母；不是除法就返回 null。 */
function partsOf(expr: Expr): [Expr, Expr] | null {
  if (expr.kind === 'frac') return [expr.numerator, expr.denominator];
  if (expr.kind === 'binary' && expr.op === 'div') return [expr.left, expr.right];
  return null;
}

/** 先把子式化简了再说。 */
function simplifyChildren(expr: Expr): Expr {
  switch (expr.kind) {
    case 'binary':
      return { ...expr, left: simplify(expr.left), right: simplify(expr.right) };
    case 'unary':
      return { ...expr, operand: simplify(expr.operand) };
    case 'frac':
      return { ...expr, numerator: simplify(expr.numerator), denominator: simplify(expr.denominator) };
    case 'equation':
      return { ...expr, left: simplify(expr.left), right: simplify(expr.right) };
    case 'call':
      return { ...expr, args: expr.args.map(simplify) };
    default:
      return expr;
  }
}

/**
 * 把表达式变成多项式。
 *
 * 变不了就返回 null：函数、根号、方程这些不是多项式。
 */
export function toPoly(expr: Expr): Poly | null {
  switch (expr.kind) {
    case 'number': {
      // 循环小数带着精确分数；普通小数按十进制写法还原（0.5 是 1/2，不能四舍五入成 1）
      const exact = expr.exact ?? rationalOfDecimal(expr.value);
      return exact ? Poly.constant(exact) : null;
    }
    case 'variable':
      return Poly.variable(expr.name);
    case 'unary': {
      const inner = toPoly(expr.operand);
      if (!inner) return null;
      return expr.op === 'neg' ? inner.neg() : inner;
    }
    case 'binary': {
      const left = toPoly(expr.left);
      if (!left) return null;
      const right = toPoly(expr.right);
      if (!right) return null;
      switch (expr.op) {
        case 'add':
          return left.add(right);
        case 'sub':
          return left.sub(right);
        case 'mul':
          return left.mul(right);
        case 'div': {
          const divisor = right.constantValue();
          // 分母不是常数就不是多项式了
          if (!divisor || ratIsZero(divisor)) return null;
          return left.scale(invert(divisor));
        }
        case 'pow': {
          const exponent = right.constantValue();
          if (!exponent || exponent.d !== 1n) return null;
          const n = Number(exponent.n);
          if (n < 0) return null;
          return left.pow(n);
        }
      }
      return null;
    }
    case 'frac': {
      const num = toPoly(expr.numerator);
      if (!num) return null;
      const den = toPoly(expr.denominator);
      if (!den) return null;
      const value = den.constantValue();
      if (!value || ratIsZero(value)) return null;
      return num.scale(invert(value));
    }
    default:
      return null;
  }
}

/** 分式的系数是倒数。 */
function invert(value: Rational): Rational {
  return rational(value.d, value.n);
}

/** 常数项的值；不是常数返回 null。 */
export function constantValue(expr: Expr): number | null {
  const poly = toPoly(expr);
  if (!poly) return null;
  const value = poly.constantValue();
  if (!value) return null;
  return ratToNumber(value);
}

/** 表达式是不是零。 */
export function isZeroExpr(expr: Expr): boolean {
  const poly = toPoly(expr);
  if (!poly) return false;
  return poly.isZero || (poly.constantValue() !== null && ratIsZero(poly.constantValue()!));
}
