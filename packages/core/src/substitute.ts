import { ok, type Result } from './errors.js';
import { emptyContext, type EvalContext, type Expr } from './ir.js';
import { expand, foldNumericPowers } from './algebra/expand.js';
import { evaluate } from './evaluate.js';
import { format } from './format.js';

/**
 * 题区里的代数。
 *
 * 一道题里可能写着 "a = 1"，下面跟着 "a(a+1)+b"。
 * 这时那行式子里的 a 说的不是"未知量"，而是"上面定下来的那个值"。
 *
 * 处理分三步：
 * 1. **展开**：把式子化到代数形式（a(a+1)+b → a²+a+b）；
 * 2. **代值**：把已知的变量换成它们的值（a²+a+b → 1+1+2）；
 * 3. **求值**：算出结果。
 *
 * 展示的是第 2 步之后的样子 —— 化简过、代过值的式子。
 * 用户看得懂"这个 a 是上面那个 a"，也看得懂代进去是什么。
 */

/** 一条上下文里的赋值。 */
export interface VarBinding {
  name: string;
  value: number;
}

/** 一组上下文里的赋值。 */
export interface Bindings {
  /** 变量名 -> 候选值 */
  vars: Record<string, number[]>;
}

/** 从上下文行里读出赋值。 */
export function bindingsFrom(entries: readonly VarBinding[]): Bindings {
  const vars: Record<string, number[]> = {};
  for (const e of entries) {
    const list = vars[e.name] ?? [];
    list.push(e.value);
    vars[e.name] = list;
  }
  return { vars };
}

/**
 * 把式子展开并代入已知变量。
 *
 * 返回的是**展开后再代入**的式子 —— 展示给用户看的那个。
 * 代不进去的变量留着（它是未知量，求值时会说"未知变量"）。
 * 有多个候选值的变量也留着 —— 它是"可以是 2，也可以是 3"，
 * 求值时逐个试。
 */
export function substitute(expr: Expr, bindings: Bindings): Expr {
  const expanded = expand(expr);
  return foldNumericPowers(substituteExpr(expanded, bindings.vars));
}

/** 递归代入：变量只有一个候选值时换成那个值。 */
export function substituteExpr(expr: Expr, vars: Record<string, number[]>): Expr {
  switch (expr.kind) {
    case 'variable': {
      const set = vars[expr.name];
      // 只在单值时直接替换；多值的留着，由求值层枚举
      if (set && set.length === 1) {
        return { kind: 'number', value: set[0]! };
      }
      return expr;
    }
    case 'binary':
      return {
        ...expr,
        left: substituteExpr(expr.left, vars),
        right: substituteExpr(expr.right, vars),
      };
    case 'unary':
      return { ...expr, operand: substituteExpr(expr.operand, vars) };
    case 'frac':
      return {
        ...expr,
        numerator: substituteExpr(expr.numerator, vars),
        denominator: substituteExpr(expr.denominator, vars),
      };
    case 'root':
      return {
        ...expr,
        radicand: substituteExpr(expr.radicand, vars),
        ...(expr.degree ? { degree: substituteExpr(expr.degree, vars) } : {}),
      };
    case 'script':
      return {
        ...expr,
        base: substituteExpr(expr.base, vars),
        mark: substituteExpr(expr.mark, vars),
      };
    case 'equation':
      return {
        ...expr,
        left: substituteExpr(expr.left, vars),
        right: substituteExpr(expr.right, vars),
      };
    case 'inequality':
      return {
        ...expr,
        left: substituteExpr(expr.left, vars),
        right: substituteExpr(expr.right, vars),
      };
    case 'solutionSet':
      return {
        ...expr,
        candidates: expr.candidates.map((c) => substituteExpr(c, vars)),
      };
    case 'call':
      return { ...expr, args: expr.args.map((a) => substituteExpr(a, vars)) };
    case 'degree':
      return { ...expr, operand: substituteExpr(expr.operand, vars) };
    default:
      return expr;
  }
}

/**
 * 式子里用到的、上下文里没定的变量。
 *
 * 这些是未知量 —— 求值会失败，要解方程。
 */
export function unknownVars(expr: Expr, bindings: Bindings): string[] {
  return varsIn(expr).filter((n) => !(bindings.vars[n]?.length)).sort();
}

/** 式子里用到的所有变量名。 */
export function varsIn(expr: Expr): string[] {
  const found = new Set<string>();
  collectVars(expr, found);
  return [...found].sort();
}

/** 收集式子里所有变量名。 */
function collectVars(expr: Expr, out: Set<string>): void {
  switch (expr.kind) {
    case 'variable':
      out.add(expr.name);
      return;
    case 'binary':
      collectVars(expr.left, out);
      collectVars(expr.right, out);
      return;
    case 'unary':
      collectVars(expr.operand, out);
      return;
    case 'frac':
      collectVars(expr.numerator, out);
      collectVars(expr.denominator, out);
      return;
    case 'root':
      collectVars(expr.radicand, out);
      if (expr.degree) collectVars(expr.degree, out);
      return;
    case 'script':
      collectVars(expr.base, out);
      collectVars(expr.mark, out);
      return;
    case 'equation':
      collectVars(expr.left, out);
      collectVars(expr.right, out);
      return;
    case 'inequality':
      collectVars(expr.left, out);
      collectVars(expr.right, out);
      return;
    case 'solutionSet':
      for (const c of expr.candidates) collectVars(c, out);
      return;
    case 'call':
      for (const a of expr.args) collectVars(a, out);
      return;
    case 'degree':
      collectVars(expr.operand, out);
      return;
    default:
      return;
  }
}

/**
 * 展示用的式子文字。
 *
 * 展开并代过值的式子。分式写成 a/b，
 * 括号只在真的需要时保留（"括号不等于多少多少的舍去"：
 * 1×2 与 2×1 写出来一样，外层多余的括号不留）。
 */
export function displayExpr(expr: Expr): string {
  return format(expr);
}

/**
 * 读一条上下文里的赋值。
 *
 * "a = 1" 是赋值；"a = 2, 3" 是解集 —— a 可以是 2 也可以是 3。
 * 后者要能落到题里的式子上：把 a 的候选值带进去，逐个试。
 *
 * 不是赋值就返回 null（"x + 1 = 3" 要解，"3 = 3" 是恒等式）。
 */
export function readBinding(expr: Expr, ctx: EvalContext = emptyContext): Result<VarBinding[] | null> {
  // 解集：a = 2, 3
  if (expr.kind === 'solutionSet') {
    const out: VarBinding[] = [];
    for (const candidate of expr.candidates) {
      const value = evaluateNumber(candidate, ctx);
      if (value === null) return ok(null);
      out.push({ name: expr.variable, value });
    }
    return ok(out);
  }
  if (expr.kind !== 'equation') return ok(null);
  const { left, right } = expr;
  if (left.kind !== 'variable') return ok(null);
  const value = evaluateNumber(right, ctx);
  if (value === null) return ok(null);
  return ok([{ name: left.name, value }]);
}

/** 求一个式子的值；算不出来就是 null。 */
function evaluateNumber(expr: Expr, ctx: EvalContext): number | null {
  const out = evaluate(expr, ctx);
  return out.ok ? out.value : null;
}
