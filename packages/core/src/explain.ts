import { evaluate } from './evaluate.js';
import { format, formatNumber } from './format.js';
import { emptyContext, type EvalContext, type Expr } from './ir.js';

/**
 * 把算式求值过程讲成一步一步的文字。
 *
 * 详情面板里给的是数字与符号，看不出这一步算的是什么，
 * 这里按运算顺序写出来，方便核对识别是否正确。
 *
 * 上下文（题区里定了值的变量）传进来，算出来的中间值才是真的 ——
 * 不传的话 `x + 1` 的第一步就是 NaN，看着像算错了。
 */
export function explainSteps(expr: Expr, ctx: EvalContext = emptyContext): string[] {
  const steps: string[] = [];
  walk(expr, steps, ctx);
  return steps;
}

/**
 * 深度优先遍历，顺带把每一步的中间结果带回给上一层。
 *
 * 上层要写"这一步算的是什么"，写的是子式的**值**而不是子式的原文，
 * 否则会出现"1 + 2×3 = 7"这种把整条子式抄一遍、看不出中间值的句子。
 */
function walk(expr: Expr, steps: string[], ctx: EvalContext): number {
  switch (expr.kind) {
    case 'number':
      return expr.value;
    case 'constant':
      return expr.name === 'pi' ? Math.PI : Math.E;
    case 'degree': {
      const inner = walk(expr.operand, steps, ctx);
      const value = (inner * Math.PI) / 180;
      steps.push(`${formatNumber(inner)}° = ${formatNumber(value)}（弧度）`);
      return value;
    }
    case 'variable': {
      // 上下文里定了值的变量，中间值就是那个值：不是 NaN
      const v = ctx.vars[expr.name];
      return v === undefined ? Number.NaN : v;
    }
    case 'unary': {
      const inner = walk(expr.operand, steps, ctx);
      const value = expr.op === 'neg' ? -inner : inner;
      steps.push(`${formatNumber(inner)} 取${expr.op === 'neg' ? '负' : '正'} = ${formatNumber(value)}`);
      return value;
    }
    case 'binary': {
      const left = walk(expr.left, steps, ctx);
      const right = walk(expr.right, steps, ctx);
      const result = evaluate(expr, ctx);
      const value = result.ok ? result.value : Number.NaN;
      steps.push(`${formatNumber(left)} ${symbolOf(expr.op)} ${formatNumber(right)} = ${formatNumber(value)}`);
      return value;
    }
    case 'frac': {
      const num = walk(expr.numerator, steps, ctx);
      const den = walk(expr.denominator, steps, ctx);
      const value = den === 0 ? Number.NaN : num / den;
      steps.push(`${formatNumber(num)} ÷ ${formatNumber(den)} = ${formatNumber(value)}`);
      return value;
    }
    case 'root': {
      const body = walk(expr.radicand, steps, ctx);
      const value = body < 0 ? Number.NaN : Math.sqrt(body);
      steps.push(`√${formatNumber(body)} = ${formatNumber(value)}`);
      return value;
    }
    case 'script': {
      const base = walk(expr.base, steps, ctx);
      walk(expr.mark, steps, ctx);
      return base;
    }
    case 'equation': {
      const left = walk(expr.left, steps, ctx);
      const right = walk(expr.right, steps, ctx);
      const same = Math.abs(left - right) < 1e-9;
      steps.push(`${formatNumber(left)} ${same ? '=' : '≠'} ${formatNumber(right)}`);
      return Number.NaN;
    }
    case 'inequality': {
      const left = walk(expr.left, steps, ctx);
      const right = walk(expr.right, steps, ctx);
      steps.push(`${formatNumber(left)} ${symbolOf(expr.op)} ${formatNumber(right)}`);
      return Number.NaN;
    }
    case 'solutionSet': {
      const values: string[] = [];
      for (const candidate of expr.candidates) {
        walk(candidate, steps, ctx);
        values.push(format(candidate));
      }
      steps.push(`${expr.variable} 可以是 ${values.join(' 或 ')}`);
      return Number.NaN;
    }
    case 'call': {
      const values = expr.args.map((a) => walk(a, steps, ctx));
      const result = evaluate(expr, ctx);
      const value = result.ok ? result.value : Number.NaN;
      steps.push(`${expr.name}(${values.map(formatNumber).join(', ')}) = ${formatNumber(value)}`);
      return value;
    }
  }
}

function symbolOf(op: string): string {
  switch (op) {
    case 'add': return '+';
    case 'sub': return '−';
    case 'mul': return '×';
    case 'div': return '÷';
    case 'pow': return '^';
    case '<=': return '≤';
    case '>=': return '≥';
    case '!=': return '≠';
    default: return op;
  }
}
