import { describe, expect, it } from 'vitest';
import { detectColumn, partitionProblems } from '../src/index.js';
import type { RecognizedLine } from '../src/index.js';

/** 一行：记号与它们的位置。 */
const line = (id: string, tokens: string[], xs: number[], y: number, h = 40): RecognizedLine => ({
  id,
  bbox: {
    x: Math.min(...xs),
    y,
    w: Math.max(...xs) + 20 - Math.min(...xs),
    h,
  },
  tokens: tokens.map((text, i) => ({
    text,
    confidence: 1,
    bbox: { x: xs[i]!, y, w: 20, h },
  })),
});

describe('竖式的判据', () => {
  it('右对齐的几行数是一道竖式', () => {
    const lines = [
      line('a', ['4', '7'], [100, 120], 0),
      line('b', ['+', '3', '5'], [60, 100, 120], 40),
      line('c', ['8', '2'], [100, 120], 80),
    ];
    const column = detectColumn(lines);
    expect(column).not.toBeNull();
    expect(column!.op).toBe('+');
    expect(column!.top).toBe('47');
    expect(column!.bottom).toBe('35');
    expect(column!.result).toBe('82');
  });

  it('竖式也可以是减法', () => {
    const lines = [
      line('a', ['5', '2'], [100, 120], 0),
      line('b', ['-', '3', '8'], [60, 100, 120], 40),
    ];
    const column = detectColumn(lines);
    expect(column!.op).toBe('-');
    expect(column!.result).toBe('14');
  });

  it('右缘对不齐的不是竖式', () => {
    const lines = [
      line('a', ['4', '7'], [100, 120], 0),
      line('b', ['+', '3', '5'], [60, 100, 140], 40),
    ];
    expect(detectColumn(lines)).toBeNull();
  });

  it('没有运算符的不是竖式', () => {
    const lines = [
      line('a', ['4', '7'], [100, 120], 0),
      line('b', ['3', '5'], [100, 120], 40),
    ];
    expect(detectColumn(lines)).toBeNull();
  });

  it('运算符写在最上面，上数没有了', () => {
    const lines = [
      line('a', ['+', '3', '5'], [60, 100, 120], 0),
      line('b', ['8', '2'], [100, 120], 40),
    ];
    expect(detectColumn(lines)).toBeNull();
  });

  it('一行里有别的符号就不是竖式', () => {
    const lines = [
      line('a', ['4', '7'], [100, 120], 0),
      line('b', ['+', '3', '×'], [60, 100, 120], 40),
    ];
    expect(detectColumn(lines)).toBeNull();
  });
});

describe('题区的划分', () => {
  it('挨得近的几行是一道题', () => {
    const lines = [
      line('a', ['4', '7'], [100, 120], 0),
      line('b', ['+', '3', '5'], [60, 100, 120], 40),
    ];
    expect(partitionProblems(lines)).toHaveLength(1);
  });

  it('离得远的是两道题', () => {
    const lines = [
      line('a', ['1'], [100], 0),
      line('b', ['2'], [100], 300),
    ];
    expect(partitionProblems(lines)).toHaveLength(2);
  });

  it('左右分开的不是一道题', () => {
    const lines = [
      line('a', ['1'], [0], 0),
      line('b', ['2'], [300], 40),
    ];
    expect(partitionProblems(lines)).toHaveLength(2);
  });

  it('空列表没有题', () => {
    expect(partitionProblems([])).toEqual([]);
  });
});
