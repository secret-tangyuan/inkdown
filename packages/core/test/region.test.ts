import { describe, expect, it } from 'vitest';
import {
  bindingsFrom,
  checkInequality,
  evaluateAll,
  expand,
  explainSteps,
  format,
  parse,
  readBinding,
  solveEquation,
  solveRelation,
  substitute,
  type Lexeme,
} from '../src/index.js';

const lex = (text: string): Lexeme[] =>
  text.split(' ').filter(Boolean).map((t) => ({ text: t, confidence: 1 }));

function parsed(text: string) {
  const out = parse(lex(text));
  if (!out.ok) throw new Error(`解析失败: ${out.error.message}`);
  return out.value;
}

describe('题区里的代数', () => {
  it('字母后跟括号是相乘', () => {
    expect(format(parsed('a ( a + 1 ) + b'))).toBe('a×(a+1)+b');
    expect(format(parsed('2 ( x + 1 )'))).toBe('2×(x+1)');
  });

  it('展开成代数形式', () => {
    expect(format(expand(parsed('a ( a + 1 ) + b')))).toBe('a^2+a+b');
  });

  it('展开后合并同类项', () => {
    expect(format(expand(parsed('2 a + 3 a')))).toBe('5×a');
    expect(format(expand(parsed('a ( a + 1 ) + a')))).toBe('a^2+2×a');
  });

  it('常数项不合：写下的样子留着', () => {
    expect(format(expand(parsed('x + 1 + 2')))).toBe('x+1+2');
  });

  it('纯数字的式子保持用户写下的样子', () => {
    expect(format(expand(parsed('2 + 3 × 4')))).toBe('2+3×4');
  });

  it('代入已知变量', () => {
    const bindings = bindingsFrom([{ name: 'a', value: 1 }, { name: 'b', value: 2 }]);
    expect(format(substitute(parsed('a ( a + 1 ) + b'), bindings))).toBe('1+1+2');
  });

  it('未知变量留着不动', () => {
    const bindings = bindingsFrom([{ name: 'a', value: 1 }]);
    expect(format(substitute(parsed('a ( a + 1 ) + b'), bindings))).toBe('1+1+b');
  });

  it('多值变量不代，留给求值层逐个试', () => {
    const bindings = { vars: { a: [2, 3] } };
    expect(format(substitute(parsed('a ( a + 1 )'), bindings))).toBe('a^2+a');
  });

  it('讲解步骤要带上上下文', () => {
    const steps = explainSteps(parsed('x + 1'), { vars: { x: 1 }, fns: {} });
    expect(steps).toContain('1 + 1 = 2');
  });
});

describe('多值', () => {
  it('x = 2, 3 是一组候选', () => {
    const expr = parsed('x = 2 , 3');
    expect(expr.kind).toBe('solutionSet');
    const read = readBinding(expr);
    expect(read.ok && read.value).toEqual([
      { name: 'x', value: 2 },
      { name: 'x', value: 3 },
    ]);
  });

  it('候选值带进式子里逐个试', () => {
    const out = evaluateAll(parsed('a ( a + 1 )'), { vars: { a: [2, 3] }, fns: {} });
    expect(out.ok && out.value).toEqual([6, 12]);
  });
});

describe('方程与不等式', () => {
  it('解一元一次方程', () => {
    const out = solveEquation(parsed('x + 1 = 3'));
    expect(out.ok && out.value).toEqual([{ variable: 'x', value: 2 }]);
  });

  it('解一元二次方程', () => {
    const out = solveEquation(parsed('x ^ 2 = 4'));
    expect(out.ok && out.value).toEqual([
      { variable: 'x', value: 2 },
      { variable: 'x', value: -2 },
    ]);
  });

  it('解析不等号', () => {
    expect(format(parsed('x ≠ 3'))).toBe('x≠3');
    expect(format(parsed('2 x > 4'))).toBe('2×x>4');
  });

  it('解不等式', () => {
    const out = solveRelation(parsed('2 x > 4'));
    expect(out.ok && out.value).toEqual({ kind: 'range', variable: 'x', boundary: 2, relation: '>' });
  });

  it('判断不等式是否成立', () => {
    const out = checkInequality(parsed('x < 3'), { vars: { x: 2 }, fns: {} });
    expect(out.ok && out.value).toBe(true);
  });
});

describe('分式与括号', () => {
  it('分式的括号只在需要时留', () => {
    expect(format({
      kind: 'frac',
      numerator: { kind: 'variable', name: 'a' },
      denominator: { kind: 'variable', name: 'b' },
    })).toBe('a/b');
    expect(format({
      kind: 'frac',
      numerator: {
        kind: 'binary',
        op: 'add',
        left: { kind: 'variable', name: 'a' },
        right: { kind: 'number', value: 1 },
      },
      denominator: { kind: 'variable', name: 'c' },
    })).toBe('(a+1)/c');
    expect(format({
      kind: 'frac',
      numerator: { kind: 'variable', name: 'a' },
      denominator: {
        kind: 'binary',
        op: 'add',
        left: { kind: 'variable', name: 'b' },
        right: { kind: 'number', value: 1 },
      },
    })).toBe('a/(b+1)');
  });
});

describe('LaTeX 记号', () => {
  it('命令要能对上：单反斜杠在 JavaScript 里会被丢掉', () => {
    expect(format(parsed('2 \\times 3'))).toBe('2×3');
    expect(format(parsed('4 \\div 2'))).toBe('4÷2');
    expect(format(parsed('x \\neq 3'))).toBe('x≠3');
    expect(format(parsed('x \\leq 3'))).toBe('x≤3');
    expect(format(parsed('x \\geq 3'))).toBe('x≥3');
  });
});
