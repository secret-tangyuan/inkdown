import { describe, expect, it } from 'vitest';
import { isAcceptableResult, isParsable } from '../src/accept';
import type { RecognizedLine } from '@inkdown/recognizer';

const line = (texts: string[]): RecognizedLine => ({
  id: 'row-0',
  tokens: texts.map((text) => ({ text, confidence: 0.9, bbox: { x: 0, y: 0, w: 0, h: 0 } })),
  bbox: { x: 0, y: 0, w: 10, h: 10 },
});

describe('识别结果是否可用', () => {
  it('能拼成算式就算可用', () => {
    expect(isParsable(['1', '+', '2'])).toBe(true);
    expect(isParsable(['3', 'x', '4', '-', '1'])).toBe(true);
    expect(isParsable(['2', '.', '5'])).toBe(true);
  });

  it('拼不成算式就不可用', () => {
    // 括号不配对
    expect(isParsable(['(', '1', ')', ')'])).toBe(false);
    expect(isParsable(['(', '1'])).toBe(false);
    // 未知符号
    expect(isParsable(['*', '1'])).toBe(false);
    // 一元正号是合法的，不能拿来当反例
    expect(isParsable(['+', '1'])).toBe(true);
    // 空
    expect(isParsable([])).toBe(false);
  });

  it('相邻数字会合并成一个数值', () => {
    // 符号层把连续数字视为一个数，8 6 与 86 等价
    expect(isParsable(['8', '6'])).toBe(true);
  });

  it('符号被粘成一坨时判为不可用', () => {
    // 端侧模型切分出错时会吐出这种结果，应当交给多模态复核
    expect(isAcceptableResult([line(['\\sin'])])).toBe(false);
  });

  it('每一行都能解析才算可用', () => {
    expect(isAcceptableResult([line(['1', '+', '2'])])).toBe(true);
    expect(isAcceptableResult([line(['1', '+', '2']), line(['3', 'x', '4'])])).toBe(true);
    expect(isAcceptableResult([line(['1', '+', '2']), line(['\\sin'])])).toBe(false);
  });

  it('没有识别结果时不可用', () => {
    expect(isAcceptableResult([])).toBe(false);
  });
});


