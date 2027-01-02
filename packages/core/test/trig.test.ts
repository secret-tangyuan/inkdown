import { describe, expect, it } from 'vitest';
import {
  evaluate,
  format,
  interpret,
  parse,
  type EvalContext,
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

function value(text: string, ctx: Partial<EvalContext> = {}): number {
  const out = evaluate(parsed(text), { vars: {}, fns: {}, ...ctx });
  if (!out.ok) throw new Error(`算不出: ${out.error.message}`);
  return out.value;
}

function read(text: string, ctx: Partial<InterpretContext> = {}) {
  const out = interpret(parsed(text), { vars: {}, ...ctx });
  if (!out.ok) throw new Error(`读不了: ${out.error.message}`);
  return out.value;
}

describe('三角函数：按角度与解固定比值', () => {
  it('明写度号的角永远是角度：sin 30° = 0.5', () => {
    expect(value('sin 30 °')).toBeCloseTo(0.5, 12);
    expect(value('cos 60 °')).toBeCloseTo(0.5, 12);
    expect(value('tan 45 °')).toBeCloseTo(1, 12);
    expect(value('sin ( 30 ° )')).toBeCloseTo(0.5, 12);
    // 度号也可以跟在括号后面、单独的角换成弧度
    expect(value('30 °')).toBeCloseTo(Math.PI / 6, 12);
    expect(value('sin 30 ° + 1')).toBeCloseTo(1.5, 12);
  });

  it('sin 30 不带度号时按 trigUnit 读：弧度制是 sin(30)，角度制是 sin(30°)', () => {
    expect(value('sin 30')).toBeCloseTo(Math.sin(30), 12);
    expect(value('sin 30', { trigUnit: 'deg' })).toBeCloseTo(0.5, 12);
    expect(value('cos 60', { trigUnit: 'deg' })).toBeCloseTo(0.5, 12);
    expect(value('tan 45', { trigUnit: 'deg' })).toBeCloseTo(1, 12);
    // 角度制下明写度号的 30° 不会被再换一次
    expect(value('sin 30 °', { trigUnit: 'deg' })).toBeCloseTo(0.5, 12);
  });

  it('度号的各种写法：\\degree、^\\circ', () => {
    expect(value('sin 30 \\degree')).toBeCloseTo(0.5, 12);
    expect(value('sin 30 ^ \\circ')).toBeCloseTo(0.5, 12);
    expect(value('sin 30 \\circ')).toBeCloseTo(0.5, 12);
  });

  it('解固定比值：弧度制写 π 的分数，角度制写度数', () => {
    expect(read('sin x = 1 / 2').result).toBe('x=π/6');
    expect(read('sin x = 1 / 2', { trigUnit: 'deg' }).result).toBe('x=30°');
    expect(read('cos x = 1 / 2', { trigUnit: 'deg' }).result).toBe('x=60°');
    expect(read('cos x = 1 / 2').result).toBe('x=π/3');
    expect(read('tan x = 1', { trigUnit: 'deg' }).result).toBe('x=45°');
    expect(read('tan x = 1').result).toBe('x=π/4');
    // 返回主值区间里的那个角
    expect(read('sin x = - 1 / 2', { trigUnit: 'deg' }).result).toBe('x=-30°');
    expect(read('sin x = - 1 / 2').result).toBe('x=-π/6');
    expect(read('cos x = - 1 / 2', { trigUnit: 'deg' }).result).toBe('x=120°');
    expect(read('cos x = - 1 / 2').result).toBe('x=2π/3');
    expect(read('sin x = 1', { trigUnit: 'deg' }).result).toBe('x=90°');
    expect(read('sin x = 1').result).toBe('x=π/2');
    expect(read('cos x = 0').result).toBe('x=π/2');
    expect(read('sin x = 0').result).toBe('x=0');
  });

  it('根号写的固定比值也认：cos x = √2/2、tan x = √3/3', () => {
    expect(read('cos x = sqrt ( 2 ) / 2', { trigUnit: 'deg' }).result).toBe('x=45°');
    expect(read('cos x = sqrt ( 2 ) / 2').result).toBe('x=π/4');
    expect(read('tan x = sqrt ( 3 ) / 3', { trigUnit: 'deg' }).result).toBe('x=30°');
    expect(read('tan x = sqrt ( 3 )', { trigUnit: 'deg' }).result).toBe('x=60°');
    expect(read('sin x = 0.5', { trigUnit: 'deg' }).result).toBe('x=30°');
  });

  it('不在固定比值表里的比值给近似角', () => {
    const deg = read('sin x = 0.3', { trigUnit: 'deg' });
    expect(deg.result.startsWith('x≈')).toBe(true);
    expect(deg.result).toContain('17.4576031237°');
    const rad = read('sin x = 0.3');
    expect(rad.result.startsWith('x≈')).toBe(true);
  });

  it('比值超出定义域说清楚', () => {
    const out = interpret(parsed('sin x = 2'), { vars: {} });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.message).toContain('sin 的值要在 -1 到 1 之间');
  });

  it('解出来的角能留给下面一行用：角度制定下的是度数', () => {
    const out = read('sin x = 1 / 2', { trigUnit: 'deg' });
    expect(out.defines).toEqual({ x: [30] });
    const rad = read('sin x = 1 / 2');
    expect(rad.defines?.x?.[0]).toBeCloseTo(Math.PI / 6, 12);
  });

  it('不是三角方程的方程照旧解', () => {
    expect(read('2 x = 6').result).toBe('x=3');
  });

  it('度号的格式化往返', () => {
    expect(format(parsed('sin 30 °'))).toBe('sin(30°)');
  });
});
