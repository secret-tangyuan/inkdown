import { describe, expect, it } from 'vitest';
import { detectColumnLayout } from '../src/index.js';
import type { Stroke } from '@inkdown/ink';

const stroke = (id: string, pts: [number, number][]): Stroke => ({
  id,
  source: 'pen',
  points: pts.map((p, j) => ({ x: p[0], y: p[1], p: 0.5, t: j })),
});

/** 数字 1：一条竖线。 */
const one = (id: string, x: number, y: number, h = 60): Stroke =>
  stroke(id, [[x, y], [x + 1, y + h / 2], [x, y + h]]);

/** 加号：横 + 竖。 */
const plus = (id: string, x: number, y: number): Stroke[] => [
  stroke(`${id}-h`, [[x, y], [x + 24, y]]),
  stroke(`${id}-v`, [[x + 12, y - 18], [x + 12, y + 18]]),
];

describe('竖式的骨架', () => {
  it('上下叠着的两个数字是竖式', () => {
    const strokes = [one('top', 100, 0), ...plus('plus', 58, 80), one('bottom', 100, 70)];
    const column = detectColumnLayout(strokes, 60);
    expect(column).not.toBeNull();
    expect(column!.bands).toHaveLength(2);
    expect(column!.bands[0]!.strokes.map((s) => s.id)).toEqual(['top']);
    expect(column!.bands[1]!.strokes.map((s) => s.id)).toEqual(['plus-h', 'plus-v', 'bottom']);
  });

  it('横排的数字不是竖式', () => {
    const strokes = [one('a', 0, 0), one('b', 40, 0)];
    expect(detectColumnLayout(strokes, 60)).toBeNull();
  });

  it('等号的两条横线不是竖式', () => {
    // 两条横线摞在同一个 x 上，但它们扁，不是高个子
    const strokes = [
      stroke('top', [[0, 20], [40, 20]]),
      stroke('bottom', [[0, 34], [40, 34]]),
    ];
    expect(detectColumnLayout(strokes, 60)).toBeNull();
  });

  it('只有一行不是竖式', () => {
    expect(detectColumnLayout([one('a', 0, 0)], 60)).toBeNull();
  });

  it('字高为零时不认', () => {
    const strokes = [one('top', 100, 0), one('bottom', 100, 70)];
    expect(detectColumnLayout(strokes, 0)).toBeNull();
  });
});
