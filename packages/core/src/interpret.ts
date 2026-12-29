import { err, ok, type Result } from './errors.js';
import { checkEquation, checkInequality, readAssignment } from './equation.js';
import { evaluate } from './evaluate.js';
import { format, formatNumber } from './format.js';
import type { EvalContext, Expr, TrigUnit } from './ir.js';
import { evaluateAll } from './multi.js';
import { solveLinearSystem, rationalToDisplay } from './algebra/system.js';
import { solveEquation, solveRelation } from './algebra/solve.js';
import { substitute, varsIn } from './substitute.js';
import { angleValue, solveTrigEquation } from './trig.js';

/**
 * 解释器：这一行式子该怎么读。
 *
 * 同一串符号有几种读法，读法决定界面上写什么、算不算答案：
 *
 *   "x = 3"    是给变量定值（赋值）—— 它给别的式子提供 x，自己不出答案
 *   "2x = 6"   是要解出来的方程 —— 出答案
 *   "1+1 = 2"  两边都算得出数，是恒等式 —— 比相等
 *   "x ≠ 3"    说的是"在哪个范围里成立"，不是"等于多少"
 *
 * 解释器只决定**怎么读**。数值一律由 core 算 ——
 * 任何模型都不负责给出答案，模型最多只是"点一个解释器"。
 */

/** 解释器的名字。 */
export type InterpreterId =
  /** 普通算式：算出一个数 */
  | 'evaluate'
  /** 赋值：给变量定值 */
  | 'assignment'
  /** 恒等式：两边都是数，比相等 */
  | 'identity'
  /** 方程：解出来 */
  | 'equation'
  /** 不等式：解出范围 */
  | 'inequality'
  /** 解集：几个候选值 */
  | 'solution-set';

/** 解释器要用的上下文。 */
export interface InterpretContext {
  /** 变量取值，一个变量可以有多个候选 */
  vars: Record<string, number[]>;
  /** 函数绑定 */
  fns?: EvalContext['fns'];
  /** 三角函数按弧度还是角度读，默认弧度 */
  trigUnit?: TrigUnit;
}

/** 读出来的意思。 */
export interface Interpretation {
  /** 用了哪个解释器 */
  id: InterpreterId;
  /**
   * 这个读法的语义内容。
   *
   * 两个读法语义相同，key 就一样 —— 评测与比对都靠它。
   * 赋值 "x = 3" 与方程 "3 = x" 的 key 相同：它们说的是同一件事。
   */
  key: string;
  /** 纸面上写的式子；解释器不改写时是空的 */
  expression?: string;
  /** 答案；没有答案时是空串 */
  result: string;
  /** 要不要出答案 */
  answer: boolean;
  /** 这一行用到的上下文变量（纸面上按值画） */
  uses: Record<string, number[]>;
  /** 这一行定义的变量值（给别的式子用） */
  defines: Record<string, number[]>;
  /**
   * 这个结果是不是「不唯一」的。
   *
   * 方程的解可能不止一个、不等式给的是一个范围、多值变量有多个答案 ——
   * 这些时候值得提醒用户注意。
   * 普通的算式算出来就是一个数，没有这回事。
   *
   * 注意：这不是「符号认错了」的意思 ——
   * 识别得准不准是识别层的事，由界面拿着置信度自己判断。
   */
  unsure?: boolean;
  /** 出了错：为什么算不出来 */
  error?: string;
}

/** 一个解释器。 */
export interface Interpreter {
  id: InterpreterId;
  /** 界面上展示的名字 */
  label: string;
  /** 这个解释器能不能读这串式子 */
  applies(expr: Expr, context: InterpretContext): boolean;
  /** 读成什么 */
  run(expr: Expr, context: InterpretContext): Result<Interpretation>;
}

/** 单值上下文：多值变量取第一个候选。 */
function singleContext(context: InterpretContext): EvalContext {
  const vars: Record<string, number> = {};
  for (const [name, list] of Object.entries(context.vars)) {
    if (list.length) vars[name] = list[0]!;
  }
  return {
    vars,
    fns: context.fns ?? {},
    ...(context.trigUnit ? { trigUnit: context.trigUnit } : {}),
  };
}

/** 候选值写成一串：x=2|x=-2。 */
function solutionKey(name: string, values: readonly number[]): string {
  return values.map((v) => `${name}=${formatNumber(v)}`).join('|');
}

// ---------- 各个解释器 ----------

/** 解集：x = 2, 3 —— x 可以是 2，也可以是 3。 */
const solutionSet: Interpreter = {
  id: 'solution-set',
  label: '解集',
  applies: (expr) => expr.kind === 'solutionSet',
  run: (expr, context) => {
    if (expr.kind !== 'solutionSet') return err({ code: 'syntax', message: '这不是解集' });
    const ctx = singleContext(context);
    const values: number[] = [];
    for (const candidate of expr.candidates) {
      const out = evaluate(candidate, ctx);
      if (!out.ok) return out;
      values.push(out.value);
    }
    return ok({
      id: 'solution-set',
      key: solutionKey(expr.variable, values),
      expression: `${expr.variable} = ${values.map(formatNumber).join(' 或 ')}`,
      result: '',
      answer: false,
      uses: {},
      defines: { [expr.variable]: values },
    });
  },
};

/** 赋值：x = 3 —— 给变量定值，自己不出答案。 */
const assignment: Interpreter = {
  id: 'assignment',
  label: '赋值',
  applies: (expr, context) => {
    if (expr.kind !== 'equation') return false;
    if (expr.left.kind !== 'variable') return false;
    return evaluate(expr.right, singleContext(context)).ok;
  },
  run: (expr, context) => {
    if (expr.kind !== 'equation') return err({ code: 'syntax', message: '这不是等式' });
    const read = readAssignment(expr, singleContext(context));
    if (!read.ok) return read;
    if (!read.value) return err({ code: 'syntax', message: '这不是一条赋值' });
    return ok({
      id: 'assignment',
      key: `${read.value.name}=${formatNumber(read.value.value)}`,
      result: '',
      answer: false,
      uses: {},
      defines: { [read.value.name]: [read.value.value] },
    });
  },
};

/** 恒等式：两边都是数，比相等。 */
const identity: Interpreter = {
  id: 'identity',
  label: '恒等式',
  applies: (expr, context) => {
    if (expr.kind !== 'equation') return false;
    return checkEquation(expr, singleContext(context)).ok;
  },
  run: (expr, context) => {
    if (expr.kind !== 'equation') return err({ code: 'syntax', message: '这不是等式' });
    const checked = checkEquation(expr, singleContext(context));
    if (!checked.ok) return checked;
    if (!checked.value) {
      return ok({
        id: 'identity',
        key: '两边不等',
        result: '',
        answer: true,
        uses: {},
        defines: {},
        error: '两边不相等',
      });
    }
    return ok({
      id: 'identity',
      key: '两边相等',
      result: '两边相等',
      answer: true,
      uses: {},
      defines: {},
    });
  },
};

/** 方程：解出来。 */
const equation: Interpreter = {
  id: 'equation',
  label: '方程',
  applies: (expr) => expr.kind === 'equation',
  run: (expr, context) => {
    if (expr.kind !== 'equation') return err({ code: 'syntax', message: '这不是方程' });
    // 三角方程（sin x = 1/2）先走固定比值表：解出来的角按当前单位写
    const unit = context.trigUnit ?? 'rad';
    const trig = solveTrigEquation(expr, unit);
    if (!trig.ok) return trig;
    if (trig.value) {
      const solved = trig.value;
      return ok({
        id: 'equation',
        key: `${solved.variable}=${solved.text}`,
        result: `${solved.variable}${solved.approximate ? '≈' : '='}${solved.text}`,
        answer: true,
        uses: {},
        // 角度制下定下来的就是度数（sin x = 1/2 定下 x = 30）——
        // 下面一行 sin x 在角度制里直接拿 30 去算
        defines: { [solved.variable]: [angleValue(solved.rad, unit)] },
        unsure: true,
      });
    }
    const solved = solveEquation(expr);
    if (!solved.ok) return solved;
    // 解出来的是"变量 = 值"，与赋值同一种说法
    const key = solved.value.length
      ? solutionKey(solved.value[0]!.variable, solved.value.map((s) => s.value))
      : '无解';
    return ok({
      id: 'equation',
      key,
      // 只有一个解时不编号：a+1=4 的答案是 a=3，不是 a1=3 ——
      // 编号是给多解区分用的（x²=4 解成 x1=2,x2=-2）。
      result: solved.value
        .map((s, i) =>
          solved.value.length > 1 ? `${s.variable}${i + 1}=${formatNumber(s.value)}` : `${s.variable}=${formatNumber(s.value)}`,
        )
        .join(','),
      answer: true,
      uses: {},
      defines: Object.fromEntries(solved.value.map((s) => [s.variable, [s.value]])),
      unsure: true,
    });
  },
};

/** 不等式：先看它在已知取值下成不成立，不成立就解出范围。 */
const inequality: Interpreter = {
  id: 'inequality',
  label: '不等式',
  applies: (expr) => expr.kind === 'inequality',
  run: (expr, context) => {
    if (expr.kind !== 'inequality') return err({ code: 'syntax', message: '这不是不等式' });
    const checked = checkInequality(expr, singleContext(context));
    if (checked.ok) {
      if (checked.value) {
        return ok({
          id: 'inequality',
          key: '成立',
          result: '成立',
          answer: true,
          uses: {},
          defines: {},
        });
      }
      return ok({
        id: 'inequality',
        key: '不成立',
        result: '',
        answer: true,
        uses: {},
        defines: {},
        error: '不成立',
      });
    }
    const solved = solveRelation(expr);
    if (!solved.ok) return solved;
    if (solved.value.kind === 'always') {
      return ok({
        id: 'inequality',
        key: solved.value.holds ? '恒成立' : '恒不成立',
        result: solved.value.holds ? '恒成立' : '恒不成立',
        answer: true,
        uses: {},
        defines: {},
      });
    }
    const range = solved.value;
    const text = `${range.variable}${range.relation}${formatNumber(range.boundary)}`;
    return ok({
      id: 'inequality',
      key: text,
      result: text,
      answer: true,
      uses: {},
      defines: {},
      unsure: true,
    });
  },
};

/** 普通算式：代入上下文里的变量，算出一个数。 */
const evaluateExpr: Interpreter = {
  id: 'evaluate',
  label: '算式',
  applies: () => true,
  run: (expr, context) => {
    const used = varsIn(expr).filter((name) => (context.vars[name]?.length ?? 0) > 0);
    const bound = used.length > 0;
    const bindings: Record<string, number[]> = {};
    for (const name of used) bindings[name] = context.vars[name]!;

    // 有多值变量时逐个组合算：x 可以是 2，也可以是 3
    const multi = used.some((name) => (context.vars[name]?.length ?? 0) > 1);
    if (multi) {
      const all = evaluateAll(expr, {
        vars: context.vars,
        fns: context.fns ?? {},
        ...(context.trigUnit ? { trigUnit: context.trigUnit } : {}),
      });
      if (!all.ok) return all;
      const values = all.value;
      return ok({
        id: 'evaluate',
        key: values.map((v) => formatNumber(v)).join('|'),
        result: values.map(formatNumber).join(' 或 '),
        answer: true,
        uses: bindings,
        defines: {},
        unsure: true,
      });
    }

    const target = bound ? substitute(expr, { vars: bindings }) : expr;
    const evaluated = evaluate(target, singleContext(context));
    if (!evaluated.ok) return evaluated;
    return ok({
      id: 'evaluate',
      key: formatNumber(evaluated.value),
      // 代了值就把代过值的式子摆出来：用户看得懂"那个 1 是哪来的"
      expression: bound ? format(target) : undefined,
      result: formatNumber(evaluated.value),
      answer: true,
      uses: bindings,
      defines: {},
    });
  },
};

/**
 * 读一组方程（框在一起的方程组）。
 *
 * 唯一解写成 `x=2,y=1`；无解、无穷多解都给明确的话，不给数。
 */
export function interpretSystem(equations: readonly Expr[]): Result<Interpretation> {
  const solved = solveLinearSystem(equations);
  if (!solved.ok) return solved;
  const out = solved.value;
  if (out.kind === 'none') {
    return ok({
      id: 'equation',
      key: '无解',
      result: '',
      answer: true,
      uses: {},
      defines: {},
      error: '这个方程组无解',
    });
  }
  if (out.kind === 'infinite') {
    return ok({
      id: 'equation',
      key: '无穷多解',
      result: '无穷多解',
      answer: true,
      uses: {},
      defines: {},
      unsure: true,
    });
  }
  const values = out.values.map(rationalToDisplay);
  const result = out.variables.map((name, i) => `${name}=${formatNumber(values[i]!)}`).join(',');
  return ok({
    id: 'equation',
    key: result,
    result,
    answer: true,
    uses: {},
    defines: Object.fromEntries(out.variables.map((name, i) => [name, [values[i]!]])),
    unsure: true,
  });
}

/** 全部解释器，按优先顺序。 */
const ALL: readonly Interpreter[] = [
  solutionSet,
  assignment,
  identity,
  equation,
  inequality,
  evaluateExpr,
];

/** 全部解释器。 */
export function interpreters(): readonly Interpreter[] {
  return ALL;
}

/** 按 id 找解释器。 */
export function interpreter(id: InterpreterId): Interpreter | undefined {
  return ALL.find((i) => i.id === id);
}

/**
 * 适用的解释器，按优先顺序排好。
 *
 * 返回的是**候选**，不是一个答案 ——
 * 想知道用哪个，看第一个；想全知道，看这个列表。
 */
export function chooseInterpreters(expr: Expr, context: InterpretContext): Interpreter[] {
  return ALL.filter((i) => i.applies(expr, context));
}

/**
 * 读这一行式子。
 *
 * 不给 id 时用第一个适用的解释器，它的失败就是这一行的失败 ——
 * "解不出实数解"要说出来，不能悄悄换成别的读法给个看不懂的数。
 *
 * 给了 id（模型挑的）就不一样：点的那个读不了，回落到下一个能读的 ——
 * 模型点错了解释器，不该让整行作废。
 */
export function interpret(
  expr: Expr,
  context: InterpretContext,
  id?: InterpreterId,
): Result<Interpretation> {
  const candidates = chooseInterpreters(expr, context);
  if (candidates.length === 0) {
    return err({ code: 'syntax', message: '这个式子读不了' });
  }
  if (!id) return candidates[0]!.run(expr, context);

  const named = candidates.find((c) => c.id === id);
  if (!named) return candidates[0]!.run(expr, context);
  const first = named.run(expr, context);
  if (first.ok) return first;
  for (const other of candidates) {
    if (other === named) continue;
    const alt = other.run(expr, context);
    if (alt.ok) return alt;
  }
  return first;
}

/**
 * 两串记号读出来的东西是不是同一个。
 *
 * 评测用：方程比解出来的解，恒等式比是否成立，其余比值。
 */
export function sameOutcome(a: Interpretation, b: Interpretation): boolean {
  return a.key === b.key;
}
