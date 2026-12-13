import { describe, expect, it } from 'vitest';
import { rowMetrics } from '../src/index.js';
import type { Stroke } from '@inkdown/ink';

let seq = 0;
const stroke = (x0: number, y0: number, x1: number, y1: number): Stroke => ({
  id: `s${seq++}`,
  source: 'pen',
  points: [
    { x: x0, y: y0, p: 0.5, t: 0 },
    { x: x1, y: y1, p: 0.5, t: 10 },
  ],
});

describe('一行的度量', () => {
  it('字高不被短笔画拉低', () => {
    // 一行 "1+1=a"：数字 100 高，加号 22 高，字母 25 高
    // 中位数只有 26，不到真值的四分之一
    const strokes = [
      stroke(0, 0, 0, 100),
      stroke(30, 40, 60, 40),
      stroke(45, 29, 45, 51),
      stroke(80, 0, 80, 100),
      stroke(120, 75, 140, 85),
      stroke(140, 75, 140, 105),
    ];
    const metrics = rowMetrics(strokes);
    expect(metrics.charHeight).toBe(100);
  });

  it('基线是高笔画的下沿', () => {
    const strokes = [stroke(0, 0, 0, 100), stroke(50, 0, 50, 100)];
    const metrics = rowMetrics(strokes);
    expect(metrics.baseline).toBe(100);
  });

  it('x 高是矮笔画的高度', () => {
    const strokes = [
      stroke(0, 0, 0, 100),
      stroke(50, 75, 70, 100),
      stroke(70, 75, 70, 100),
    ];
    const metrics = rowMetrics(strokes);
    expect(metrics.xHeight).toBeLessThan(metrics.charHeight);
  });

  it('空行没有度量', () => {
    const metrics = rowMetrics([]);
    expect(metrics.charHeight).toBe(0);
    expect(metrics.baseline).toBe(0);
  });

  it('全是横线时字高为零，基线在下沿', () => {
    const metrics = rowMetrics([stroke(0, 20, 40, 20), stroke(0, 34, 40, 34)]);
    expect(metrics.charHeight).toBe(0);
    expect(metrics.baseline).toBe(34);
  });
});
