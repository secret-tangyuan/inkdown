import { describe, expect, it } from 'vitest';
import { explainSteps, parse } from '../src/index.js';

const stepsOf = (text: string): string[] => {
  const parsed = parse(text.split(' ').map((t) => ({ text: t, confidence: 1 })));
  if (!parsed.ok) throw new Error(parsed.error.message);
  return explainSteps(parsed.value);
};

describe('求值步骤', () => {
  it('单个算式给出一步', () => {
    expect(stepsOf('12 × 22')).toEqual(['12 × 22 = 264']);
  });

  it('先算优先级高的运算', () => {
    expect(stepsOf('1 + 2 × 3')).toEqual(['2 × 3 = 6', '1 + 6 = 7']);
  });

  it('除法按原样写出来', () => {
    expect(stepsOf('24 / 6')).toEqual(['24 ÷ 6 = 4']);
  });

  it('负号单独成步', () => {
    expect(stepsOf('- 5')).toEqual(['5 取负 = -5']);
  });

  it('括号里的先算', () => {
    expect(stepsOf('( 1 + 2 ) × 3')).toEqual(['1 + 2 = 3', '3 × 3 = 9']);
  });
});
