import { describe, expect, it } from 'vitest';
import { evaluateTokens, scoreSemantic, toExpressionText } from '../src/semantic.js';

describe('表达式求值', () => {
  it('识别结果与真值求值相同就算对', () => {
    // 用户关心的是算出来的对不对，不是逐字符一致
    const score = scoreSemantic(
      [['8', '6', '+', '1']],
      [['8', '6', '+', '1']],
    );
    expect(score.valueCorrect).toBe(1);
    expect(score.total).toBe(1);
  });

  it('数字被拆开但值相同也算对', () => {
    const score = scoreSemantic(
      [['8', '6']],
      [['8', '6']],
    );
    expect(score.valueCorrect).toBe(1);
  });

  it('值不同算错', () => {
    const score = scoreSemantic(
      [['3', '+', '4']],
      [['3', '+', '5']],
    );
    expect(score.valueCorrect).toBe(0);
    expect(score.evalFailed).toBe(1);
  });

  it('真值本身求不出值时跳过', () => {
    const score = scoreSemantic(
      [['(', '1']],
      [['1']],
    );
    expect(score.skipped).toBe(1);
    expect(score.total).toBe(0);
  });

  it('识别结果无法求值算失败', () => {
    const score = scoreSemantic(
      [['2', '+', '3']],
      [['2', 'L', '3']],
    );
    expect(score.valueCorrect).toBe(0);
    expect(score.evalFailed).toBe(1);
  });

  it('空结果无法求值', () => {
    expect(evaluateTokens([]).ok).toBe(false);
  });

  it('浮点结果按容差比较', () => {
    const score = scoreSemantic(
      [['1', '/', '3']],
      [['0.3333333333333333']],
    );
    expect(score.valueCorrect).toBe(1);
  });

  it('表达式文本去掉多余空白', () => {
    expect(toExpressionText(['1', '+', '2'])).toBe('1+2');
  });
});
