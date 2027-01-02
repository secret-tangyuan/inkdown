import { err, ok, type Result } from './errors.js';
import { emptyContext, type EvalContext, type Expr } from './ir.js';
import { evaluate } from './evaluate.js';

/**
 * 多值求值。
 *
 * 变量可能不止一个取值："x = 2, 3" 说的是 x 可以是 2 也可以是 3。
 * 这时求值要把所有组合都试一遍，得出**所有**能算通的结果。
 *
 * 上下文里的变量取值是集合：
 * - 单值集合（只有一个候选）就是普通的值；
 * - 多值集合展开成多个组合。
 *
 * 组合太多时不展开（上限见 MAX_COMBINATIONS），
 * 免得几个多值变量凑在一起就把机器拖死 ——
 * 那种情况给一句"组合太多"，比算到一半卡住强。
 */

/** 展开组合的上限。 */
export const MAX_COMBINATIONS = 64;

/** 一个变量的候选值。 */
export type ValueSet = readonly number[];

/** 求值上下文里的变量可以有多值。 */
export interface MultiEvalContext {
  vars: Readonly<Record<string, ValueSet>>;
  fns: EvalContext['fns'];
  trigUnit?: EvalContext['trigUnit'];
}

/** 把单值上下文变成多值上下文：每个变量只有一个候选。 */
export function toMultiContext(ctx: EvalContext): MultiEvalContext {
  const vars: Record<string, ValueSet> = {};
  for (const [name, value] of Object.entries(ctx.vars)) {
    vars[name] = [value];
  }
  return { vars, fns: ctx.fns };
}

/**
 * 枚举所有变量取值的组合。
 *
 * 只有一个变量的多值时，组合就是它的候选值；
 * 多个变量时是笛卡尔积。
 */
export function combinations(
  vars: Readonly<Record<string, ValueSet>>,
): { combos: Record<string, number>[]; overflow: boolean } {
  const names = Object.keys(vars).filter((n) => (vars[n]?.length ?? 0) > 0);
  if (names.length === 0) return { combos: [{}], overflow: false };

  let total = 1;
  for (const n of names) total *= vars[n]!.length;
  if (total > MAX_COMBINATIONS) return { combos: [], overflow: true };

  const combos: Record<string, number>[] = [{}];
  for (const n of names) {
    const set = vars[n]!;
    const next: Record<string, number>[] = [];
    for (const combo of combos) {
      for (const v of set) {
        next.push({ ...combo, [n]: v });
      }
    }
    combos.length = 0;
    combos.push(...next);
  }
  return { combos, overflow: false };
}

/**
 * 求出所有能算通的值。
 *
 * 变量有多个候选时，把每个组合都算一遍；
 * 算不通的组合丢掉，算通的留下来。
 * 全都算不通时给一句人话，说明是哪儿算不通。
 */
export function evaluateAll(
  expr: Expr,
  context: MultiEvalContext,
): Result<number[]> {
  const { combos, overflow } = combinations(context.vars);
  if (overflow) {
    return err({ code: 'domain', message: '变量取值太多，算不完' });
  }

  const results: number[] = [];
  let firstError: string | null = null;
  for (const combo of combos) {
    const single: Record<string, number> = {};
    for (const [name, value] of Object.entries(combo)) single[name] = value;
    const out = evaluate(expr, {
      vars: single,
      fns: context.fns,
      ...(context.trigUnit ? { trigUnit: context.trigUnit } : {}),
    });
    if (!out.ok) {
      if (firstError === null) firstError = out.error.message;
      continue;
    }
    if (!results.some((r) => Math.abs(r - out.value) < 1e-9)) {
      results.push(out.value);
    }
  }

  if (results.length === 0) {
    return err({ code: 'domain', message: firstError ?? '算不出结果' });
  }
  return ok(results);
}

/**
 * 求值并按"每个组合给一个结果"的方式列出来。
 *
 * 解方程时要用：x²=4 在 x=2 与 x=-2 两个组合下都成立，
 * 两个都是解。
 */
export function evaluateCombos(
  expr: Expr,
  context: MultiEvalContext,
): Result<{ combo: Record<string, number>; value: number }[]> {
  const { combos, overflow } = combinations(context.vars);
  if (overflow) {
    return err({ code: 'domain', message: '变量取值太多，算不完' });
  }
  const out: { combo: Record<string, number>; value: number }[] = [];
  for (const combo of combos) {
    const single: Record<string, number> = {};
    for (const [name, value] of Object.entries(combo)) single[name] = value;
    const r = evaluate(expr, {
      vars: single,
      fns: context.fns,
      ...(context.trigUnit ? { trigUnit: context.trigUnit } : {}),
    });
    if (!r.ok) continue;
    out.push({ combo, value: r.value });
  }
  return ok(out);
}

/** 单值上下文下的求值，等于 evaluate 换个说法。 */
export function evaluateSingle(expr: Expr, ctx: EvalContext = emptyContext): Result<number> {
  return evaluate(expr, ctx);
}

/** 变量在这个上下文里有没有值。 */
export function hasValueSet(context: MultiEvalContext, name: string): boolean {
  const set = context.vars[name];
  return !!set && set.length > 0;
}

/** 取一个变量在组合里的值（组合里没有就是 null）。 */
export function valueIn(combo: Record<string, number>, name: string): number | null {
  const v = combo[name];
  return v === undefined ? null : v;
}
