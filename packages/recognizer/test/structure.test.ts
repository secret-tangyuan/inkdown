import { describe, expect, it } from 'vitest';
import { buildShapes } from '../src/index.js';
import type { Stroke } from '@inkdown/ink';

const stroke = (id: string, x0: number, y0: number, x1: number, y1: number): Stroke => ({
  id,
  source: 'pen',
  points: [
    { x: x0, y: y0, p: 0.5, t: 0 },
    { x: x1, y: y1, p: 0.5, t: 10 },
  ],
});

/** 一个方框形的数字笔画，够大够方，能当字高。 */
const digit = (id: string, x: number, y: number): Stroke[] => [
  stroke(`${id}-l`, x, y, x, y + 40),
  stroke(`${id}-t`, x, y, x + 20, y),
  stroke(`${id}-r`, x + 20, y, x + 20, y + 40),
  stroke(`${id}-b`, x, y + 40, x + 20, y + 40),
];

describe('分式的几何判据', () => {
  it('上下叠着加一条横杠是分式', () => {
    const strokes = [...digit('n', 0, 0), stroke('bar', 0, 50, 40, 50), ...digit('d', 0, 60)];
    const shapes = buildShapes(strokes, 40);
    expect(shapes).toHaveLength(1);
    expect(shapes[0]!.kind).toBe('fraction');
    const f = shapes[0] as Extract<(typeof shapes)[number], { kind: 'fraction' }>;
    expect(f.numerator.strokes.length).toBe(4);
    expect(f.bar.strokes).toHaveLength(1);
    expect(f.denominator.strokes.length).toBe(4);
  });

  it('横排的减号不是分式', () => {
    const strokes = [
      stroke('one', 0, 0, 0, 60),
      stroke('minus', 30, 30, 70, 30),
      stroke('two', 100, 0, 100, 60),
    ];
    const shapes = buildShapes(strokes, 60);
    expect(shapes).toHaveLength(1);
    expect(shapes[0]!.kind).toBe('symbols');
  });

  it('等号的上横线不是分式', () => {
    // 两条横线上下叠着，但上面没有内容 —— 只是一条横线加一条横线
    const strokes = [stroke('top', 0, 20, 40, 20), stroke('bottom', 0, 30, 40, 30)];
    const shapes = buildShapes(strokes, 40);
    expect(shapes).toHaveLength(1);
    expect(shapes[0]!.kind).toBe('symbols');
  });

  it('分式旁边的符号单独成一块', () => {
    const strokes = [
      ...digit('n', 0, 0),
      stroke('bar', 0, 50, 40, 50),
      ...digit('d', 0, 60),
      stroke('plus', 60, 80, 80, 80),
      stroke('plus-v', 70, 60, 70, 100),
    ];
    const shapes = buildShapes(strokes, 40);
    expect(shapes).toHaveLength(2);
    expect(shapes[0]!.kind).toBe('fraction');
    expect(shapes[1]!.kind).toBe('symbols');
  });

  it('空笔画列表没有构造', () => {
    expect(buildShapes([], 40)).toEqual([]);
  });

  it('字高为零时整行当成一块', () => {
    const strokes = [stroke('a', 0, 0, 10, 0)];
    const shapes = buildShapes(strokes, 0);
    expect(shapes).toHaveLength(1);
    expect(shapes[0]!.kind).toBe('symbols');
  });
});
