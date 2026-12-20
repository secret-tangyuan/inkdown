import { describe, expect, it } from 'vitest';
import {
  chooseInterpreters,
  interpret,
  interpreters,
  parse,
  type InterpretContext,
  type Lexeme,
} from '../src/index.js';

const lex = (text: string): Lexeme[] =>
  text.split(' ').filter(Boolean).map((t) => ({ text: t, confidence: 1 }));

function parsed(text: string) {
  const out = parse(lex(text));
  if (!out.ok) throw new Error(`解析失败: ${out.error.message}`);
  return out.value;
}

const empty: InterpretContext = { vars: {} };

function read(text: string, context: InterpretContext = empty, id?: string) {
  const out = interpret(parsed(text), context, id as never);
  if (!out.ok) throw new Error(`读不了: ${out.error.message}`);
  return out.value;
}

describe('解释器：同一串符号该怎么读', () => {
  it('普通算式算出��个数', () => {
    const out = read('1 + 2');
    expect(out.id).toBe('evaluate');
    expect(out.result).toBe('3');
    expect(out.answer).toBe(true);
  });

  it('x = 3 是赋值：给变量定值，自己不出答案', () => {
    const out = read('x = 3');
    expect(out.id).toBe('assignment');
    expect(out.result).toBe('');
    expect(out.answer).toBe(false);
    expect(out.defines).toEqual({ x: [3] });
  });

  it('两边都是数时比相等', () => {
    const out = read('1 + 1 = 2');
    expect(out.id).toBe('identity');
    expect(out.result).toBe('两边相等');
  });

  it('两边都是数但不相等，说出来', () => {
    const out = read('1 + 1 = 3');
    expect(out.id).toBe('identity');
    expect(out.error).toBe('两边不相等');
    expect(out.result).toBe('');
  });

  it('两边算不出数时是方程，解出来', () => {
    const out = read('2 x = 6');
    expect(out.id).toBe('equation');
    // 只有一个解时不编号：编号是给多解区分用的
    expect(out.result).toBe('x=3');
  });

  it('1+1=a 解出 a=2', () => {
    // 用户实际写的一行：左边是算式，右边是未知量
    const out = read('1 + 1 = a');
    expect(out.id).toBe('equation');
    expect(out.result).toBe('a=2');
  });

  it('多个解时才编号', () => {
    const out = read('x ^ 2 = 4');
    expect(out.id).toBe('equation');
    expect(out.result).toBe('x1=2,x2=-2');
  });

  it('x = 2, 3 是解集：候选值', () => {
    const out = read('x = 2 , 3');
    expect(out.id).toBe('solution-set');
    expect(out.expression).toBe('x = 2 或 3');
    expect(out.answer).toBe(false);
    expect(out.defines).toEqual({ x: [2, 3] });
  });

  it('不等式解出范围', () => {
    const out = read('x ≠ 3');
    expect(out.id).toBe('inequality');
    expect(out.result).toBe('x≠3');
  });

  it('不等式在已知取值下成立就说成立', () => {
    const out = read('x ≠ 3', { vars: { x: [2] }, fns: {} });
    expect(out.id).toBe('inequality');
    expect(out.result).toBe('成立');
  });
});

describe('解释器：语义相同的读法，key 相同', () => {
  it('x = 3 与 3 = x 是同一件事', () => {
    expect(read('x = 3').key).toBe(read('3 = x').key);
  });

  it('相等与不相等不一样', () => {
    expect(read('1 + 1 = 2').key).not.toBe(read('1 + 1 = 3').key);
  });

  it('解集与赋值不一样', () => {
    expect(read('x = 2 , 3').key).not.toBe(read('x = 2').key);
  });
});

describe('解释器：候选与挑选', () => {
  it('列出适用的解释器，按优先顺序', () => {
    const ids = chooseInterpreters(parsed('x = 3'), empty).map((i) => i.id);
    expect(ids).toEqual(['assignment', 'equation', 'evaluate']);
  });

  it('普通算式只剩算式与方程之外的那一个', () => {
    const ids = chooseInterpreters(parsed('1 + 2'), empty).map((i) => i.id);
    expect(ids).toEqual(['evaluate']);
  });

  it('点名一个不适用���解释器，回落到第一个适用的', () => {
    // 模型点错了，不该让整行作废
    const out = read('1 + 1 = 2', empty, 'equation');
    expect(out.id).toBe('identity');
  });

  it('每个解释器都有名字', () => {
    for (const i of interpreters()) expect(i.label.length).toBeGreaterThan(0);
  });
});

describe('解释器：上下文里的变量', () => {
  it('题区里定了值的变量被代进去', () => {
    const out = read('x + 1', { vars: { x: [3] }, fns: {} });
    expect(out.result).toBe('4');
    expect(out.uses).toEqual({ x: [3] });
  });

  it('多值变量逐个组合算', () => {
    const out = read('x + 1', { vars: { x: [2, 3] }, fns: {} });
    expect(out.result).toBe('3 或 4');
  });
});
