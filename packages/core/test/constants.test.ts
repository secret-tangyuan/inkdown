import { describe, expect, it } from 'vitest';
import {
  interpret,
  parse,
  ratToString,
  repeatingDecimal,
  solveEquation,
  type Lexeme,
} from '../src/index.js';

const lexemes = (text: string): Lexeme[] =>
  text.split(' ').filter(Boolean).map((t) => ({ text: t, confidence: 1 }));

function parsed(text: string) {
  const out = parse(lexemes(text));
  if (!out.ok) throw new Error(`解析失败: ${out.error.message}`);
  return out.value;
}

function result(text: string): string {
  const out = interpret(parsed(text), { vars: {} });
  if (!out.ok) throw new Error(`读不了: ${out.error.message}`);
  return out.value.result;
}

describe('π 与 e', () => {
  it('常数参与计算', () => {
    expect(result('\\pi')).toBe('3.14159265359');
    expect(result('e')).toBe('2.71828182846');
    // 隐式相乘：2π
    expect(result('2 \\pi')).toBe('6.28318530718');
    expect(result('\\pi + 1')).toBe('4.14159265359');
  });

  it('文法认得 π', () => {
    expect(parse(lexemes('\\pi')).ok).toBe(true);
    expect(parse(lexemes('π')).ok).toBe(true);
  });
});

describe('循环小数', () => {
  const frac = (text: string): string => {
    const r = repeatingDecimal(text);
    if (!r.ok) throw new Error(r.error.message);
    return ratToString(r.value);
  };

  it('循环点 → 精确分数', () => {
    expect(frac('0.3\u0307')).toBe('1/3');
    // 0.1̇23̇：点在循环节首尾，循环节是 123
    expect(frac('0.1\u030723\u0307')).toBe('41/333');
    expect(frac('1.2\u03073\u03074\u0307')).toBe('137/111');
  });

  it('循环小数参与计算', () => {
    // 0.3̇ + 0.6̇ = 1/3 + 2/3 = 1
    expect(result('0.3\u0307 + 0.6\u0307')).toBe('1');
    // 1.2̇4̇ = 1 + 24/99 = 41/33
    expect(result('1.2\u03074\u0307')).toBe('1.24242424242');
  });

  it('方程里有循环小数照样精确求解', () => {
    const solved = solveEquation(parsed('0.3\u0307 x = 1'));
    expect(solved.ok).toBe(true);
    if (solved.ok) expect(solved.value).toEqual([{ variable: 'x', value: 3 }]);
    // 普通小数也不再被四舍五入成整数：0.5x = 1 → x = 2
    const half = solveEquation(parsed('0.5 x = 1'));
    expect(half.ok).toBe(true);
    if (half.ok) expect(half.value).toEqual([{ variable: 'x', value: 2 }]);
  });

  it('写法不对的循环节报错', () => {
    // 点在循环节首尾：最后一个点后面不能再有数字
    expect(repeatingDecimal('0.1\u03072\u03073').ok).toBe(false);
    expect(parse(lexemes('0.3\u0307')).ok).toBe(true);
  });
});
