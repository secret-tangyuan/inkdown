import { describe, expect, it } from 'vitest';
import { format, parse, simplify, solveEquation, type Lexeme } from '../src/index.js';

const lex = (text: string): Lexeme[] =>
  text.split(' ').filter(Boolean).map((t) => ({ text: t, confidence: 1 }));

function parsed(text: string) {
  const out = parse(lex(text));
  if (!out.ok) throw new Error(`解析失败: ${out.error.message}`);
  return out.value;
}

function simplified(text: string): string {
  return format(simplify(parsed(text)));
}

describe('代数化简', () => {
  it('展开乘法', () => {
    expect(simplified('( x + 1 ) × ( x - 1 )')).toBe('x^2-1');
  });

  it('合并同类项', () => {
    expect(simplified('x + x')).toBe('2×x');
    expect(simplified('x + x + x')).toBe('3×x');
  });

  it('先展开再合并', () => {
    expect(simplified('( x + 1 ) × ( x + 1 )')).toBe('x^2+2×x+1');
  });

  it('通分', () => {
    expect(simplified('x / 2 + x / 3')).toBe('(5×x)/6');
  });

  it('约分', () => {
    expect(simplified('( x ^ 2 - 1 ) / ( x - 1 )')).toBe('x+1');
  });

  it('除不尽就保持原样', () => {
    // (x+1)/(x-1) 除不尽，不该硬凑出一个答案
    const out = simplified('( x + 1 ) / ( x - 1 )');
    expect(out).toContain('÷');
  });

  it('化简不了的原样保留', () => {
    expect(simplified('sqrt ( 2 ) + 1')).toBe('sqrt(2)+1');
  });

  it('数值也能化简', () => {
    expect(simplified('2 + 3 × 4')).toBe('14');
  });
});

describe('解方程', () => {
  it('一元一次', () => {
    const out = solveEquation(parsed('x + 2 = 5'));
    expect(out).toEqual({ ok: true, value: [{ variable: 'x', value: 3 }] });
  });

  it('系数不是 1 的一元一次', () => {
    const out = solveEquation(parsed('2 x = 6'));
    expect(out).toEqual({ ok: true, value: [{ variable: 'x', value: 3 }] });
  });

  it('一元二次有两个根', () => {
    const out = solveEquation(parsed('x ^ 2 - 5 x + 6 = 0'));
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const values = out.value.map((s) => s.value).sort((a, b) => a - b);
    expect(values).toEqual([2, 3]);
  });

  it('一元二次只有一个根', () => {
    const out = solveEquation(parsed('x ^ 2 - 4 x + 4 = 0'));
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.value.map((s) => s.value)).toEqual([2]);
  });

  it('没有实数解时给一句话', () => {
    const out = solveEquation(parsed('x ^ 2 + 1 = 0'));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.message).toContain('没有实数解');
  });

  it('高次方程这轮不解', () => {
    const out = solveEquation(parsed('x ^ 3 - 1 = 0'));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.message).toContain('一元一次与二次');
  });

  it('多个未知量单个方程解不出唯一的值', () => {
    const out = solveEquation(parsed('x + y = 3'));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.message).toContain('多个未知数');
  });

  it('恒等式解不出值', () => {
    const out = solveEquation(parsed('x = x'));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.message).toContain('恒成立');
  });
});
