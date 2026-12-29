import { err, ok, type Result } from './errors.js';
import { emptyContext, type EvalContext, type Expr } from './ir.js';

const BUILTIN_FNS: Record<string, (...args: number[]) => number> = {
  sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan,
  log: Math.log10, ln: Math.log, abs: Math.abs,
};

export function evaluate(expr: Expr, context: EvalContext = emptyContext): Result<number> {
  switch (expr.kind) {
    case 'number':
      return ok(expr.value);

    case 'constant':
      return ok(expr.name === 'pi' ? Math.PI : Math.E);

    case 'degree': {
      const inner = evaluate(expr.operand, context);
      if (!inner.ok) return inner;
      return ok((inner.value * Math.PI) / 180);
    }

    case 'variable': {
      const v = context.vars[expr.name];
      if (v === undefined) {
        return err({ code: 'unknown-symbol', message: `未知变量 ${expr.name}` });
      }
      return ok(v);
    }

    case 'unary': {
      const inner = evaluate(expr.operand, context);
      if (!inner.ok) return inner;
      return ok(expr.op === 'neg' ? -inner.value : inner.value);
    }

    case 'binary': {
      const l = evaluate(expr.left, context);
      if (!l.ok) return l;
      const r = evaluate(expr.right, context);
      if (!r.ok) return r;
      switch (expr.op) {
        case 'add': return ok(l.value + r.value);
        case 'sub': return ok(l.value - r.value);
        case 'mul': return ok(l.value * r.value);
        case 'div':
          if (r.value === 0) return err({ code: 'domain', message: '除数不能为 0' });
          return ok(l.value / r.value);
        case 'pow': {
          const p = Math.pow(l.value, r.value);
          if (Number.isNaN(p)) return err({ code: 'domain', message: '幂运算结果无效' });
          return ok(p);
        }
      }
      return err({ code: 'domain', message: '未知运算' });
    }

    case 'frac': {
      const num = evaluate(expr.numerator, context);
      if (!num.ok) return num;
      const den = evaluate(expr.denominator, context);
      if (!den.ok) return den;
      if (den.value === 0) return err({ code: 'domain', message: '除数不能为 0' });
      return ok(num.value / den.value);
    }

    case 'root': {
      const radicand = evaluate(expr.radicand, context);
      if (!radicand.ok) return radicand;
      if (radicand.value < 0) {
        return err({ code: 'domain', message: '根号里不能是负数' });
      }
      if (expr.degree) {
        const degree = evaluate(expr.degree, context);
        if (!degree.ok) return degree;
        if (!Number.isInteger(degree.value) || degree.value < 2) {
          return err({ code: 'domain', message: '根指数只能是大于一的整数' });
        }
        return ok(Math.pow(radicand.value, 1 / degree.value));
      }
      return ok(Math.sqrt(radicand.value));
    }

    case 'script': {
      // 下标只是标记，不改变数值
      return evaluate(expr.base, context);
    }

    case 'equation':
      return err({ code: 'equation', message: '这是一个等式，要解出来才有值' });

    case 'solutionSet':
      return err({ code: 'equation', message: '这是一组解，要选一个才有值' });

    case 'inequality':
      return err({ code: 'equation', message: '这是一个不等式，要看它在哪个范围里成立' });

    case 'call': {
      const fn = context.fns[expr.name] ?? BUILTIN_FNS[expr.name];
      if (!fn) return err({ code: 'unknown-symbol', message: `未知函数 ${expr.name}` });
      // 角度制下 sin/cos/tan 的参数按度数读；明写度号的（30°）已经是弧度，不再换
      const degMode = context.trigUnit === 'deg' && isTrig(expr.name);
      const args: number[] = [];
      for (const a of expr.args) {
        const v = evaluate(a, context);
        if (!v.ok) return v;
        args.push(degMode && !isDegreeMarked(a) ? (v.value * Math.PI) / 180 : v.value);
      }
      const out = fn(...args);
      if (Number.isNaN(out)) return err({ code: 'domain', message: `${expr.name} 无法计算` });
      return ok(out);
    }
  }
}

function isTrig(name: string): boolean {
  return name === 'sin' || name === 'cos' || name === 'tan';
}

/** 这个式子的值是靠度号换成的弧度（30°、-30°、30°+60°）。 */
function isDegreeMarked(expr: Expr): boolean {
  switch (expr.kind) {
    case 'degree':
      return true;
    case 'unary':
      return isDegreeMarked(expr.operand);
    case 'binary':
      return isDegreeMarked(expr.left) && isDegreeMarked(expr.right);
    default:
      return false;
  }
}
