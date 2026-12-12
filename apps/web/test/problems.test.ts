import { describe, expect, it } from 'vitest';
import { computeProblems, contextVars, splitStrips } from '../src/problems.js';
import type { RecognizedLine } from '@inkdown/recognizer';

const row = (signature: string, x: number, y: number, w = 60, h = 40) => ({
  signature,
  bbox: { x, y, w, h },
});

/** 一行识别结果：记号与它们的位置。 */
const line = (id: string, texts: string[]): RecognizedLine => ({
  id,
  bbox: { x: 0, y: 0, w: 60, h: 40 },
  tokens: texts.map((text, i) => ({
    text,
    confidence: 1,
    bbox: { x: i * 20, y: 0, w: 18, h: 40 },
  })),
});

const inside = (r: { bbox: { x: number; y: number; w: number; h: number } }, region: { x: number; y: number; w: number; h: number }): boolean => {
  const overlapX = Math.min(r.bbox.x + r.bbox.w, region.x + region.w) - Math.max(r.bbox.x, region.x);
  const overlapY = Math.min(r.bbox.y + r.bbox.h, region.y + region.h) - Math.max(r.bbox.y, region.y);
  const area = Math.min(r.bbox.w * r.bbox.h, region.w * region.h);
  return area > 0 && (overlapX * overlapY) / area > 0.5;
};

describe('竖带的划分', () => {
  it('上下挨着的行在同一带', () => {
    const strips = splitStrips([row('a', 100, 0), row('b', 100, 60)]);
    expect(strips).toHaveLength(1);
    expect(strips[0]).toHaveLength(2);
  });

  it('左右隔得远的行不在同一带', () => {
    const strips = splitStrips([row('a', 0, 0), row('b', 500, 0)]);
    expect(strips).toHaveLength(2);
  });

  it('空列表没有带', () => {
    expect(splitStrips([])).toEqual([]);
  });
});

describe('题区的分组', () => {
  it('一行自成一题', () => {
    const problems = computeProblems([row('a', 100, 0)], [], inside);
    expect(problems).toHaveLength(1);
    expect(problems[0]!.expression.signature).toBe('a');
    expect(problems[0]!.context).toEqual([]);
  });

  it('没框的行各自成题，互为上下文', () => {
    const problems = computeProblems([row('a', 100, 0), row('b', 100, 60)], [], inside);
    expect(problems).toHaveLength(2);
    expect(problems[0]!.context.map((r) => r.signature)).toEqual(['b']);
    expect(problems[1]!.context.map((r) => r.signature)).toEqual(['a']);
  });

  it('框里的行是一道题，框外同一带里的行是上下文', () => {
    const rows = [row('a', 100, 0), row('b', 100, 60)];
    const problems = computeProblems(rows, [{ x: 90, y: 50, w: 100, h: 60 }], inside);
    expect(problems).toHaveLength(2);
    const boxed = problems.find((p) => p.rows.some((r) => r.signature === 'b'))!;
    expect(boxed.rows.map((r) => r.signature)).toEqual(['b']);
    expect(boxed.context.map((r) => r.signature)).toEqual(['a']);
  });

  it('框住两行时，最后一行是要算的式子', () => {
    const rows = [row('a', 100, 0), row('b', 100, 60)];
    const problems = computeProblems(rows, [{ x: 90, y: -10, w: 100, h: 130 }], inside);
    expect(problems).toHaveLength(1);
    expect(problems[0]!.expression.signature).toBe('b');
    expect(problems[0]!.context.map((r) => r.signature)).toEqual(['a']);
  });

  it('左右分开的行互不搭界', () => {
    const rows = [row('a', 0, 0), row('b', 500, 0)];
    const problems = computeProblems(rows, [], inside);
    expect(problems).toHaveLength(2);
    expect(problems[0]!.context).toEqual([]);
  });
});

describe('上下文里的赋值', () => {
  it('x = 3 给变量赋值', () => {
    expect(contextVars([line('a', ['x', '=', '3'])])).toEqual({ x: [3] });
  });

  it('等式右边有未知变量时不算赋值', () => {
    expect(contextVars([line('a', ['x', '=', 'y', '+', '1'])])).toEqual({});
  });

  it('不是等式的不算赋值', () => {
    expect(contextVars([line('a', ['1', '+', '2'])])).toEqual({});
  });

  it('多行的赋值都收下', () => {
    expect(contextVars([line('a', ['x', '=', '3']), line('b', ['y', '=', '4'])])).toEqual({ x: [3], y: [4] });
  });

  it('x = 2, 3 是两个候选值', () => {
    expect(contextVars([line('a', ['x', '=', '2', ',', '3'])])).toEqual({ x: [2, 3] });
  });

  it('同一个变量写两遍，两个候选都留着', () => {
    expect(contextVars([line('a', ['x', '=', '2']), line('b', ['x', '=', '3'])])).toEqual({ x: [2, 3] });
  });
});
