import type { Expr } from '../ir.js';
import {
  ONE,
  ZERO,
  ratAdd,
  ratCmp,
  ratDiv,
  ratIsInteger,
  ratIsZero,
  ratMul,
  ratNeg,
  ratPow,
  ratSub,
  ratToString,
  type Rational,
} from './rational.js';

/**
 * 稀疏多项式。
 *
 * 系数是有理数，单项式是"变量 → 指数"的映射。
 * 变量名固定用小写字母，跟求值层的单字母变量对上。
 */
export interface Monomial {
  readonly vars: ReadonlyMap<string, number>;
}

export interface Term {
  readonly mon: Monomial;
  readonly coeff: Rational;
}

const CONSTANT: Monomial = { vars: new Map() };

function monKey(mon: Monomial): string {
  if (mon.vars.size === 0) return '';
  const parts: string[] = [];
  for (const [name, exp] of [...mon.vars].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    parts.push(exp === 1 ? name : `${name}^${exp}`);
  }
  return parts.join('*');
}

function monMul(a: Monomial, b: Monomial): Monomial {
  const vars = new Map(a.vars);
  for (const [name, exp] of b.vars) {
    const next = (vars.get(name) ?? 0) + exp;
    if (next === 0) vars.delete(name);
    else vars.set(name, next);
  }
  return { vars };
}

function monDegree(mon: Monomial): number {
  let total = 0;
  for (const exp of mon.vars.values()) total += exp;
  return total;
}

/** 多项式：单项式到系数的稀疏表。 */
export class Poly {
  private readonly terms: Map<string, Term>;

  constructor(terms: Map<string, Term> = new Map()) {
    this.terms = terms;
  }

  static constant(value: Rational): Poly {
    if (ratIsZero(value)) return new Poly();
    return new Poly(new Map([['', { mon: CONSTANT, coeff: value }]]));
  }

  static variable(name: string): Poly {
    const mon: Monomial = { vars: new Map([[name, 1]]) };
    return new Poly(new Map([[monKey(mon), { mon, coeff: ONE }]]));
  }

  /** 各项（单项式与系数）。 */
  entries(): Term[] {
    return [...this.terms.values()];
  }

  get isZero(): boolean {
    return this.terms.size === 0;
  }

  get isConstant(): boolean {
    for (const term of this.terms.values()) {
      if (term.mon.vars.size > 0) return false;
    }
    return true;
  }

  /** 常数多项式的值；不是常数则返回 null。 */
  constantValue(): Rational | null {
    if (!this.isConstant) return null;
    for (const term of this.terms.values()) return term.coeff;
    return ZERO;
  }

  /** 出现过的变量名。 */
  variables(): string[] {
    const names = new Set<string>();
    for (const term of this.terms.values()) {
      for (const name of term.mon.vars.keys()) names.add(name);
    }
    return [...names].sort();
  }

  /** 最高次数。常数多项式是 0。 */
  degree(): number {
    let max = 0;
    for (const term of this.terms.values()) max = Math.max(max, monDegree(term.mon));
    return max;
  }

  add(other: Poly): Poly {
    const terms = new Map(this.terms);
    for (const [key, term] of other.terms) {
      const mine = terms.get(key);
      if (!mine) {
        terms.set(key, term);
        continue;
      }
      const coeff = ratAdd(mine.coeff, term.coeff);
      if (ratIsZero(coeff)) terms.delete(key);
      else terms.set(key, { mon: term.mon, coeff });
    }
    return new Poly(terms);
  }

  sub(other: Poly): Poly {
    return this.add(other.neg());
  }

  neg(): Poly {
    const terms = new Map<string, Term>();
    for (const [key, term] of this.terms) terms.set(key, { mon: term.mon, coeff: ratNeg(term.coeff) });
    return new Poly(terms);
  }

  mul(other: Poly): Poly {
    const terms = new Map<string, Term>();
    for (const left of this.terms.values()) {
      for (const right of other.terms.values()) {
        const mon = monMul(left.mon, right.mon);
        const key = monKey(mon);
        const coeff = ratMul(left.coeff, right.coeff);
        const mine = terms.get(key);
        if (!mine) {
          terms.set(key, { mon, coeff });
          continue;
        }
        const sum = ratAdd(mine.coeff, coeff);
        if (ratIsZero(sum)) terms.delete(key);
        else terms.set(key, { mon, coeff: sum });
      }
    }
    return new Poly(terms);
  }

  scale(factor: Rational): Poly {
    if (ratIsZero(factor)) return new Poly();
    const terms = new Map<string, Term>();
    for (const [key, term] of this.terms) terms.set(key, { mon: term.mon, coeff: ratMul(term.coeff, factor) });
    return new Poly(terms);
  }

  /** 整数次幂。 */
  pow(exponent: number): Poly {
    if (exponent === 0) return Poly.constant(ONE);
    if (exponent < 0) throw new Error('负整数次幂不在多项式范围内');
    let result = Poly.constant(ONE);
    let base: Poly = this;
    let n = exponent;
    while (n > 0) {
      if (n & 1) result = result.mul(base);
      base = base.mul(base);
      n >>= 1;
    }
    return result;
  }

  /** 转回求值层的表达式：按次数降序展开，同类项已经合并过。 */
  toExpr(): Expr {
    const sorted = [...this.terms.values()].sort((a, b) => {
      const deg = monDegree(b.mon) - monDegree(a.mon);
      if (deg !== 0) return deg;
      return monKey(a.mon) < monKey(b.mon) ? -1 : 1;
    });
    let sum: Expr | null = null;
    for (const term of sorted) {
      // 负项拼成减法，回显才是 x^2-1 而不是 x^2+-1
      const negative = term.coeff.n < 0n;
      const positive: Term = negative ? { mon: term.mon, coeff: ratNeg(term.coeff) } : term;
      const piece = termToExpr(positive);
      if (!sum) {
        sum = negative ? { kind: 'unary', op: 'neg', operand: piece } : piece;
        continue;
      }
      sum = negative
        ? { kind: 'binary', op: 'sub', left: sum, right: piece }
        : { kind: 'binary', op: 'add', left: sum, right: piece };
    }
    return sum ?? { kind: 'number', value: 0 };
  }
}

/** 一个单项式转成表达式：系数 × 变量部分。 */
function termToExpr(term: Term): Expr {
  // 常数项就是它自己，别写成 14×1
  if (term.mon.vars.size === 0) {
    if (ratIsInteger(term.coeff)) return { kind: 'number', value: Number(term.coeff.n) };
    return {
      kind: 'frac',
      numerator: { kind: 'number', value: Number(term.coeff.n) },
      denominator: { kind: 'number', value: Number(term.coeff.d) },
    };
  }
  const monomial = monomialExpr(term.mon);
  if (ratIsInteger(term.coeff)) {
    const value = Number(term.coeff.n);
    if (value === 1) return monomial;
    if (value === -1) return { kind: 'unary', op: 'neg', operand: monomial };
    return { kind: 'binary', op: 'mul', left: { kind: 'number', value }, right: monomial };
  }
  // 有理系数写成分数：5/6 x
  const magnitude = term.coeff.n < 0n ? ratNeg(term.coeff) : term.coeff;
  const numerator: Expr = { kind: 'number', value: Number(magnitude.n) };
  const num: Expr =
    monomial.kind === 'number' ? numerator : { kind: 'binary', op: 'mul', left: numerator, right: monomial };
  return { kind: 'frac', numerator: num, denominator: { kind: 'number', value: Number(magnitude.d) } };
}

/** 单项式本身：常数、变量或变量的乘积。 */
function monomialExpr(mon: Monomial): Expr {
  const names = [...mon.vars.keys()].sort();
  if (names.length === 0) return { kind: 'number', value: 1 };
  let product: Expr = { kind: 'variable', name: names[0]! };
  const exp = mon.vars.get(names[0]!) ?? 1;
  if (exp > 1) product = { kind: 'binary', op: 'pow', left: product, right: { kind: 'number', value: exp } };
  for (const name of names.slice(1)) {
    product = { kind: 'binary', op: 'mul', left: product, right: { kind: 'variable', name } };
    const e = mon.vars.get(name) ?? 1;
    if (e > 1) {
      product = { kind: 'binary', op: 'pow', left: product, right: { kind: 'number', value: e } };
    }
  }
  return product;
}

/**
 * 单变量多项式的长除法。
 *
 * 只处理一个变量的情形：多变量求最大公因式要一大套代数，
 * 这一轮不做。能整除时返回商，不能整除返回 null。
 */
export function divideExact(a: Poly, b: Poly): Poly | null {
  const variables = [...new Set([...a.variables(), ...b.variables()])];
  if (variables.length > 1) return null;
  const name = variables[0] ?? '';
  const left = toUnivariate(a, name);
  const right = toUnivariate(b, name);
  if (!left || !right) return null;

  const remainder = new Map(left);
  const quotient = new Map<number, Rational>();
  const rightDegree = maxDegree(right);
  if (rightDegree < 0) return null;

  for (;;) {
    const degree = maxDegree(remainder);
    if (degree < rightDegree) break;
    const factor = ratDiv(remainder.get(degree)!, right.get(rightDegree)!);
    quotient.set(degree - rightDegree, factor);
    for (const [d, coeff] of right) {
      const target = degree - rightDegree + d;
      const next = ratSub(remainder.get(target) ?? ZERO, ratMul(factor, coeff));
      if (ratIsZero(next)) remainder.delete(target);
      else remainder.set(target, next);
    }
  }

  if (maxDegree(remainder) >= 0) return null; // 有余数，除不尽
  return fromUnivariate(quotient, name);
}

function maxDegree(map: Map<number, Rational>): number {
  let max = -1;
  for (const degree of map.keys()) max = Math.max(max, degree);
  return max;
}

/** 把多项式看成"次数 → 系数"。不是单变量就返回 null。 */
export function toUnivariate(poly: Poly, name: string): Map<number, Rational> | null {
  const map = new Map<number, Rational>();
  for (const term of poly.entries()) {
    let degree = 0;
    for (const [varName, exp] of term.mon.vars) {
      if (varName !== name) return null;
      degree += exp;
    }
    const current = map.get(degree) ?? ZERO;
    const next = ratAdd(current, term.coeff);
    if (ratIsZero(next)) map.delete(degree);
    else map.set(degree, next);
  }
  return map;
}

function fromUnivariate(map: Map<number, Rational>, name: string): Poly {
  const terms = new Map<string, Term>();
  for (const [degree, coeff] of map) {
    if (ratIsZero(coeff)) continue;
    const mon: Monomial = degree === 0 ? CONSTANT : { vars: new Map([[name, degree]]) };
    terms.set(monKey(mon), { mon, coeff });
  }
  return new Poly(terms);
}

/** 单变量多项式在给定值处的取值。 */
export function evaluateUnivariate(poly: Poly, name: string, value: Rational): Rational {
  const map = toUnivariate(poly, name);
  if (!map) throw new Error('这不是单变量多项式');
  let sum = ZERO;
  for (const [degree, coeff] of map) sum = ratAdd(sum, ratMul(coeff, ratPow(value, degree)));
  return sum;
}

/** 两个多项式是不是同一个（按系数逐项比）。 */
export function polyEquals(a: Poly, b: Poly): boolean {
  const left = a.entries();
  const right = b.entries();
  if (left.length !== right.length) return false;
  for (const term of left) {
    const other = right.find((t) => monKey(t.mon) === monKey(term.mon));
    if (!other) return false;
    if (ratCmp(term.coeff, other.coeff) !== 0) return false;
  }
  return true;
}

/** 供调试与报错信息用。 */
export function polyToString(poly: Poly): string {
  if (poly.isZero) return '0';
  const parts: string[] = [];
  for (const term of poly.entries()) {
    const sign = term.coeff.n < 0n ? '-' : '+';
    const abs = ratNeg(term.coeff).n < 0n ? ratNeg(term.coeff) : term.coeff;
    const body = monomialToString(term.mon);
    const coeff = ratIsInteger(abs) ? `${abs.n}` : ratToString(abs);
    parts.push(`${parts.length === 0 ? (sign === '-' ? '-' : '') : sign} ${coeff === '1' ? body : `${coeff}·${body}`}`.trim());
  }
  return parts.join(' ');
}

function monomialToString(mon: Monomial): string {
  if (mon.vars.size === 0) return '1';
  const parts: string[] = [];
  for (const [name, exp] of [...mon.vars].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    parts.push(exp === 1 ? name : `${name}^${exp}`);
  }
  return parts.join('·');
}
