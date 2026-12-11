import { describe, expect, it } from 'vitest';
import {
  checkEquation,
  evaluate,
  explainSteps,
  format,
  parse,
  readAssignment,
  type Lexeme,
} from '../src/index.js';

const lex = (text: string): Lexeme[] =>
  text.split(' ').filter(Boolean).map((t) => ({ text: t, confidence: 1 }));

function parsed(text: string) {
  const out = parse(lex(text));
  if (!out.ok) throw new Error(`解析失败: ${out.error.message}`);
  return out.value;
}

describe('等式不是非法输入', () => {
  it('带等号的式子能解析', () => {
    const expr = parsed('1 + 2 = 3');
    expect(expr.kind).toBe('equation');
  });

  it('两边都是数时比较相等与否', () => {
    expect(checkEquation(parsed('1 + 2 = 3'))).toEqual({ ok: true, value: true });
    expect(checkEquation(parsed('1 + 2 = 4'))).toEqual({ ok: true, value: false });
  });

  it('代入已知变量后比较', () => {
    const ctx = { vars: { x: 3 }, fns: {} };
    expect(checkEquation(parsed('x + 1 = 4'), ctx)).toEqual({ ok: true, value: true });
    expect(checkEquation(parsed('x + 1 = 5'), ctx)).toEqual({ ok: true, value: false });
  });

  it('变量没给值时报未知变量，而不是非法', () => {
    const out = checkEquation(parsed('x + 1 = 4'));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('unknown-symbol');
  });

  // 变量名是大小写敏感的：X 与 x 是两个变量。
  // 识别层的端侧模型把大小写同形的类合成了一类，手写的大写 X 会落成 x ——
  // 那是识别层的事，求值层这里保持区分。
  it('变量名大小写敏感', () => {
    const ctx = { vars: { x: 1, X: 2 }, fns: {} };
    expect(checkEquation(parsed('x + 1 = 2'), ctx)).toEqual({ ok: true, value: true });
    expect(checkEquation(parsed('X + 1 = 3'), ctx)).toEqual({ ok: true, value: true });
    expect(checkEquation(parsed('x + 1 = 3'), ctx)).toEqual({ ok: true, value: false });
  });

  it('等式求不出数，但给出的是等式而不是语法错', () => {
    const out = evaluate(parsed('1 + 2 = 3'));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('equation');
  });

  it('一行里只能有一个等号', () => {
    const out = parse(lex('1 = 2 = 3'));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('syntax');
  });

  it('回显时保留等号', () => {
    expect(format(parsed('1 + 2 = 3'))).toBe('1+2=3');
  });

  it('讲解里给出两边比较', () => {
    const steps = explainSteps(parsed('1 + 2 = 3'));
    expect(steps[steps.length - 1]).toBe('3 = 3');
  });
});

describe('等式读成赋值', () => {
  it('左边是变量名时是赋值', () => {
    const out = readAssignment(parsed('x = 3'));
    expect(out).toEqual({ ok: true, value: { name: 'x', value: 3 } });
  });

  it('右边能算出数时也是赋值', () => {
    const out = readAssignment(parsed('x = 1 + 2'));
    expect(out).toEqual({ ok: true, value: { name: 'x', value: 3 } });
  });

  it('左边不是变量名时不是赋值', () => {
    const out = readAssignment(parsed('x + 1 = 3'));
    expect(out).toEqual({ ok: true, value: null });
  });

  it('不是等式时不是赋值', () => {
    const out = readAssignment(parsed('1 + 2'));
    expect(out).toEqual({ ok: true, value: null });
  });
});
