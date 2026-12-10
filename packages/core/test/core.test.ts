import { describe, expect, it } from 'vitest';
import { evaluate, format, formatNumber, parse, type Lexeme } from '../src/index.js';

const lex = (text: string): Lexeme[] =>
  text.split(' ').filter(Boolean).map((t) => ({ text: t, confidence: 1 }));

function calc(text: string): number | null {
  const parsed = parse(lex(text));
  if (!parsed.ok) return null;
  const out = evaluate(parsed.value);
  return out.ok ? out.value : null;
}

function fail(text: string): string {
  const parsed = parse(lex(text));
  if (parsed.ok) return '';
  return parsed.error.code;
}

describe('四则运算求值', () => {
  it('遵守乘法优先', () => {
    expect(calc('12 + 3 × 4')).toBe(24);
    expect(calc('2 + 3 × 4 + 1')).toBe(15);
  });

  it('括号改变优先级', () => {
    expect(calc('( 12 + 3 ) × 4')).toBe(60);
    expect(calc('( ( 2 + 3 ) × 4 )')).toBe(20);
  });

  it('支持小数与除法', () => {
    expect(calc('3 . 5 × 2')).toBe(7);
    expect(calc('10 / 4')).toBe(2.5);
    expect(calc('7 / 2')).toBe(3.5);
  });

  it('支持一元负号', () => {
    expect(calc('- 3 + 5')).toBe(2);
    expect(calc('- 3 × - 4')).toBe(12);
    expect(calc('5 - - 3')).toBe(8);
  });

  it('支持幂运算', () => {
    expect(calc('2 ^ 10')).toBe(1024);
  });

  it('识别符号别名', () => {
    expect(calc('6 * 7')).toBe(42);
    expect(calc('6 ÷ 2')).toBe(3);
  });
});

describe('非法输入', () => {
  it('空内容给出 empty', () => {
    expect(fail('')).toBe('empty');
  });

  it('缺少操作数给出 empty 或 syntax', () => {
    expect(fail('12 +')).toBe('empty');
    expect(fail('x 3')).toBe('syntax');
  });

  it('括号不匹配给出 syntax', () => {
    expect(fail('( 1 + 2')).toBe('syntax');
    expect(fail('1 + 2 )')).toBe('syntax');
  });

  it('除以零给出 domain', () => {
    const parsed = parse(lex('5 / 0'));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const out = evaluate(parsed.value);
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.error.code).toBe('domain');
  });
});

describe('展示形式', () => {
  it('结果去掉浮点噪声与无意义的小数尾零', () => {
    expect(formatNumber(3)).toBe('3');
    expect(formatNumber(3.5)).toBe('3.5');
    expect(formatNumber(0.1 + 0.2)).toBe('0.3');
    expect(formatNumber(1 / 3)).toBe('0.333333333333');
  });

  it('有效数字超出精度时保留原值', () => {
    expect(formatNumber(2.5000000001)).toBe('2.5000000001');
  });

  it('表达式回显使用可读符号', () => {
    const parsed = parse(lex('12 + 3 × 4'));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(format(parsed.value)).toBe('12+3×4');
  });
});
