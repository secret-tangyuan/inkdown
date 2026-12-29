import { describe, expect, it } from 'vitest';
import { interpret, interpretSystem, parse, type Lexeme } from '../src/index.js';

const lex = (text: string): Lexeme[] =>
  text.split(' ').filter(Boolean).map((t) => ({ text: t, confidence: 1 }));

function parsed(text: string) {
  const out = parse(lex(text));
  if (!out.ok) throw new Error(`解析失败: ${out.error.message}`);
  return out.value;
}

function solve(texts: string[]) {
  const out = interpretSystem(texts.map(parsed));
  if (!out.ok) throw new Error(`解不了: ${out.error.message}`);
  return out.value;
}

describe('多元一次方程组', () => {
  it('两条方程解出两个未知数：x+y=3 与 x−y=1', () => {
    const out = solve(['x + y = 3', 'x - y = 1']);
    expect(out.result).toBe('x=2,y=1');
    expect(out.defines).toEqual({ x: [2], y: [1] });
  });

  it('系数不是 1 也能解：2x+3y=7 与 x−y=1', () => {
    expect(solve(['2 x + 3 y = 7', 'x - y = 1']).result).toBe('x=2,y=1');
  });

  it('分数解按小数写：2x = 1', () => {
    expect(solve(['2 x + y = 3', 'x - y = 0']).result).toBe('x=1,y=1');
    expect(solve(['2 x = 1', 'x + y = 1']).result).toBe('x=0.5,y=0.5');
  });

  it('三个未知数也能解', () => {
    expect(solve(['x + y + z = 6', 'x - y = 0', 'z = 4']).result).toBe('x=1,y=1,z=4');
  });

  it('无解说无解', () => {
    const out = solve(['x + y = 3', 'x + y = 4']);
    expect(out.error).toBe('这个方程组无解');
    expect(out.result).toBe('');
  });

  it('方程不够时是无穷多解', () => {
    expect(solve(['x + y = 3', '2 x + 2 y = 6']).result).toBe('无穷多解');
  });

  it('非线性方程交给普通方程给出说明', () => {
    const out = interpretSystem(['x ^ 2 + y = 3', 'x - y = 0'].map(parsed));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.message).toBe('这一轮只解一次方程组');
  });

  it('单独一条多元方程给出说明，不算错', () => {
    const out = interpret(parsed('x + y = 3'), { vars: {} });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.message).toBe('这个方程有多个未知数，解不出唯一的值');
  });
});
