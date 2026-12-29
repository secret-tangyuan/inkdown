import type { Expr } from '../ir.js';

/**
 * 符号展开。
 *
 * 化简要做两件事：把乘法分配到加法上（a(a+1) → a²+a），
 * 把同类项并起来（2a+3a → 5a）。
 *
 * 但**数字之间的加法不折叠**：1+1+2 还是 1+1+2。
 * 用户写下的样子比折成一个数更有用 —— 折了之后看不出原来算的是什么，
 * 也就没法核对。乘法与幂照常折叠：2×3 就是 6，1² 就是 1
 * （后者是变量代值之后留下的痕迹，不折掉会写成 1²+1）。
 *
 * 没有未知量的式子原样保留：2+3×4 不必变成 2+12，
 * 除非式子里还有别的要一起化简。
 */

/** 一项：系数与各变量的指数。 */
interface Monomial {
  coeff: number;
  vars: Map<string, number>;
}

/** 一行里的一项，带正负号。 */
interface Term {
  expr: Expr;
  sign: number;
}

/**
 * 展开一个式子。
 *
 * 只在式子里有未知量时才动手 —— 纯数字的式子保持用户写下的样子。
 */
export function expand(expr: Expr): Expr {
  if (!hasVariable(expr)) return expr;
  return combineTerms(expandSum(expr));
}

/**
 * 把数值幂折掉。
 *
 * 变量代值之后会留下 1²、2³ 这样的痕迹，折掉它才看得懂。
 * 只折底数与指数都是整数的，别的原样留着。
 */
export function foldNumericPowers(expr: Expr): Expr {
  switch (expr.kind) {
    case 'binary': {
      if (expr.op === 'pow'
        && expr.left.kind === 'number'
        && expr.right.kind === 'number'
        && Number.isInteger(expr.right.value)
        && expr.right.value >= 0) {
        return { kind: 'number', value: Math.pow(expr.left.value, expr.right.value) };
      }
      return { ...expr, left: foldNumericPowers(expr.left), right: foldNumericPowers(expr.right) };
    }
    case 'unary':
      return { ...expr, operand: foldNumericPowers(expr.operand) };
    case 'frac':
      return {
        ...expr,
        numerator: foldNumericPowers(expr.numerator),
        denominator: foldNumericPowers(expr.denominator),
      };
    case 'root':
      return {
        ...expr,
        radicand: foldNumericPowers(expr.radicand),
        ...(expr.degree ? { degree: foldNumericPowers(expr.degree) } : {}),
      };
    case 'script':
      return { ...expr, base: foldNumericPowers(expr.base) };
    case 'call':
      return { ...expr, args: expr.args.map(foldNumericPowers) };
    case 'degree':
      return { ...expr, operand: foldNumericPowers(expr.operand) };
    default:
      return expr;
  }
}

/** 式子里有没有未知量。 */
export function hasVariable(expr: Expr): boolean {
  switch (expr.kind) {
    case 'variable':
      return true;
    case 'number':
    case 'constant':
      return false;
    case 'binary':
      return hasVariable(expr.left) || hasVariable(expr.right);
    case 'unary':
      return hasVariable(expr.operand);
    case 'degree':
      return hasVariable(expr.operand);
    case 'frac':
      return hasVariable(expr.numerator) || hasVariable(expr.denominator);
    case 'root':
      return hasVariable(expr.radicand) || (expr.degree ? hasVariable(expr.degree) : false);
    case 'script':
      return hasVariable(expr.base);
    case 'call':
      return expr.args.some(hasVariable);
    case 'equation':
      return hasVariable(expr.left) || hasVariable(expr.right);
    case 'solutionSet':
      return expr.candidates.some(hasVariable);
    case 'inequality':
      return hasVariable(expr.left) || hasVariable(expr.right);
  }
}

/**
 * 展开成一个和。
 *
 * 乘法分配到加法上，减法拆成加负项。
 */
function expandSum(expr: Expr): Term[] {
  switch (expr.kind) {
    case 'binary':
      if (expr.op === 'add') {
        return [...expandSum(expr.left), ...expandSum(expr.right)];
      }
      if (expr.op === 'sub') {
        return [...expandSum(expr.left), ...expandSum(expr.right).map((t) => ({ ...t, sign: -t.sign }))];
      }
      if (expr.op === 'mul') {
        return expandProduct(expandSum(expr.left), expandSum(expr.right));
      }
      if (expr.op === 'div') {
        // 除法不分配到分母上，但分子分母各自展开
        return [{
          expr: {
            kind: 'binary',
            op: 'div',
            left: sumOf(expandSum(expr.left)),
            right: sumOf(expandSum(expr.right)),
          },
          sign: 1,
        }];
      }
      return [{ expr: expandPow(expr.left, expr.right), sign: 1 }];
    case 'unary': {
      if (expr.op === 'neg') {
        return expandSum(expr.operand).map((t) => ({ ...t, sign: -t.sign }));
      }
      return expandSum(expr.operand);
    }
    case 'frac':
      return [{
        expr: {
          kind: 'frac',
          numerator: sumOf(expandSum(expr.numerator)),
          denominator: sumOf(expandSum(expr.denominator)),
        },
        sign: 1,
      }];
    case 'root':
      return [{ expr: { ...expr, radicand: sumOf(expandSum(expr.radicand)) }, sign: 1 }];
    case 'script':
      return [{ expr: { ...expr, base: sumOf(expandSum(expr.base)) }, sign: 1 }];
    case 'call':
      return [{ expr: { ...expr, args: expr.args.map((a) => sumOf(expandSum(a))) }, sign: 1 }];
    case 'degree':
      return [{ expr: { ...expr, operand: sumOf(expandSum(expr.operand)) }, sign: 1 }];
    default:
      return [{ expr, sign: 1 }];
  }
}

/** 乘法分配：左右都是和时逐项相乘。 */
function expandProduct(left: Term[], right: Term[]): Term[] {
  const out: Term[] = [];
  for (const l of left) {
    for (const r of right) {
      out.push({ expr: multiply(l.expr, r.expr), sign: l.sign * r.sign });
    }
  }
  return out;
}

/** 两个式子相乘：能并成一项就并，否则留成一个乘式。 */
function multiply(left: Expr, right: Expr): Expr {
  const a = asMonomial(left);
  const b = asMonomial(right);
  if (a && b) return scaledMonomial(combineMonomials(a, b));
  if (isOne(left)) return right;
  if (isOne(right)) return left;
  return { kind: 'binary', op: 'mul', left, right };
}

/** 幂：底数与指数都是数就折掉，否则原样留着。 */
function expandPow(base: Expr, exponent: Expr): Expr {
  if (exponent.kind === 'number' && Number.isInteger(exponent.value) && exponent.value >= 0) {
    const n = exponent.value;
    if (n === 0) return { kind: 'number', value: 1 };
    if (n === 1) return base;
    if (base.kind === 'number') {
      return { kind: 'number', value: Math.pow(base.value, n) };
    }
  }
  return { kind: 'binary', op: 'pow', left: base, right: exponent };
}

/** 把一组项重新拼成一个式子。 */
function sumOf(terms: Term[]): Expr {
  if (terms.length === 0) return { kind: 'number', value: 0 };
  let out = terms[0]!.expr;
  for (const t of terms.slice(1)) {
    out = { kind: 'binary', op: 'add', left: out, right: t.expr };
  }
  return out;
}

/**
 * 合并同类项。
 *
 * 同类的项系数相加；常数项各自留着，不折成一个数
 * （1+1+2 就是要看得见 1+1+2）。
 * 系数抵消到 0 的项丢掉（a−a 就是 0）。
 */
function combineTerms(terms: Term[]): Expr {
  interface Group {
    mon: Monomial | null;
    expr: Expr;
    sign: number;
  }
  const groups: Group[] = [];
  const index = new Map<string, number>();

  for (const term of terms) {
    const mon = asMonomial(term.expr);
    if (!mon) {
      groups.push({ mon: null, expr: term.expr, sign: term.sign });
      continue;
    }
    const key = monKey(mon);
    // 常数项不合：1+1+2 要看得见 1+1+2，不折成一个 4
    if (mon.vars.size === 0) {
      groups.push({ mon: { coeff: mon.coeff * term.sign, vars: new Map() }, expr: term.expr, sign: 1 });
      continue;
    }
    const at = index.get(key);
    if (at === undefined) {
      groups.push({
        mon: { coeff: mon.coeff * term.sign, vars: new Map(mon.vars) },
        expr: term.expr,
        sign: 1,
      });
      index.set(key, groups.length - 1);
      continue;
    }
    const group = groups[at]!;
    if (!group.mon) continue;
    group.mon.coeff += term.sign * mon.coeff;
  }

  const out: Expr[] = [];
  for (const group of groups) {
    if (!group.mon) {
      out.push(group.sign < 0 ? { kind: 'unary', op: 'neg', operand: group.expr } : group.expr);
      continue;
    }
    if (group.mon.coeff === 0) continue; // 抵消掉了
    if (group.mon.vars.size === 0) {
      // 常数项：留着原样，不与别的常数相加
      out.push({ kind: 'number', value: group.mon.coeff });
      continue;
    }
    out.push(scaledMonomial(group.mon));  }

  if (out.length === 0) return { kind: 'number', value: 0 };
  let sum = out[0]!;
  for (const piece of out.slice(1)) {
    sum = { kind: 'binary', op: 'add', left: sum, right: piece };
  }
  return sum;
}

/** 单项式带上系数：2×a、−a。 */
function scaledMonomial(mon: Monomial): Expr {
  const body = monomialBody(mon.vars);
  if (mon.coeff === 1) return body;
  const magnitude = Math.abs(mon.coeff);
  const scaled = magnitude === 1 ? body : { kind: 'binary', op: 'mul', left: { kind: 'number', value: magnitude }, right: body } as Expr;
  return mon.coeff < 0 ? { kind: 'unary', op: 'neg', operand: scaled } : scaled;
}

/** 单项式的键：变量与指数排好序，同一个键就是同一项。 */
function monKey(mon: Monomial): string {
  const parts: string[] = [];
  for (const [name, exp] of [...mon.vars].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    parts.push(exp === 1 ? name : `${name}^${exp}`);
  }
  return parts.join('*');
}

/** 两个单项相乘。 */
function combineMonomials(a: Monomial, b: Monomial): Monomial {
  const vars = new Map(a.vars);
  for (const [name, exp] of b.vars) {
    const next = (vars.get(name) ?? 0) + exp;
    if (next === 0) vars.delete(name);
    else vars.set(name, next);
  }
  return { coeff: a.coeff * b.coeff, vars };
}

/**
 * 把式子看成单项式。
 *
 * 不是单项式就返回 null（函数、根号、分式不是）。
 */
function asMonomial(expr: Expr): Monomial | null {
  switch (expr.kind) {
    case 'number':
      return { coeff: expr.value, vars: new Map() };
    case 'variable':
      return { coeff: 1, vars: new Map([[expr.name, 1]]) };
    case 'unary': {
      if (expr.op !== 'neg') return null;
      const inner = asMonomial(expr.operand);
      if (!inner) return null;
      return { coeff: -inner.coeff, vars: inner.vars };
    }
    case 'binary': {
      if (expr.op === 'mul') {
        const left = asMonomial(expr.left);
        const right = asMonomial(expr.right);
        if (!left || !right) return null;
        return combineMonomials(left, right);
      }
      if (expr.op === 'div') {
        const left = asMonomial(expr.left);
        const right = asMonomial(expr.right);
        if (!left || !right || right.coeff === 0) return null;
        return { coeff: left.coeff / right.coeff, vars: left.vars };
      }
      if (expr.op === 'pow') {
        const base = asMonomial(expr.left);
        if (!base) return null;
        if (expr.right.kind !== 'number' || !Number.isInteger(expr.right.value) || expr.right.value < 0) return null;
        const n = expr.right.value;
        const vars = new Map<string, number>();
        for (const [name, exp] of base.vars) vars.set(name, exp * n);
        return { coeff: Math.pow(base.coeff, n), vars };
      }
      return null;
    }
    default:
      return null;
  }
}

/** 单项式的变量部分：a、a²、a×b。 */
function monomialBody(vars: Map<string, number>): Expr {
  const names = [...vars.keys()].sort();
  let product: Expr | null = null;
  for (const name of names) {
    const exp = vars.get(name)!;
    const piece: Expr = exp === 1
      ? { kind: 'variable', name }
      : { kind: 'binary', op: 'pow', left: { kind: 'variable', name }, right: { kind: 'number', value: exp } };
    product = product ? { kind: 'binary', op: 'mul', left: product, right: piece } : piece;
  }
  return product ?? { kind: 'number', value: 1 };
}

/** 是不是数字 1。 */
function isOne(expr: Expr): boolean {
  return expr.kind === 'number' && expr.value === 1;
}
