import { describe, expect, it } from 'vitest';
import { fitLine, horizontalBars, isFlatMark, isHorizontalLine, isVerticalLine } from '../src/index.js';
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

describe('直线拟合', () => {
  it('横笔拟合出水平方向', () => {
    const fit = fitLine(stroke(0, 20, 40, 20))!;
    expect(Math.abs(fit.angle)).toBeLessThan(0.01);
    expect(fit.residual).toBeLessThan(0.01);
    expect(fit.length).toBeCloseTo(40, 5);
  });

  it('竖笔拟合出竖直方向', () => {
    const fit = fitLine(stroke(20, 0, 20, 40))!;
    expect(Math.abs(Math.abs(fit.angle) - Math.PI / 2)).toBeLessThan(0.01);
  });

  it('一个点给不出方向', () => {
    const dot: Stroke = {
      id: 'dot',
      source: 'pen',
      points: [{ x: 3, y: 4, p: 0.5, t: 0 }],
    };
    expect(fitLine(dot)).toBeNull();
  });

  it('横笔是横线，竖笔不是', () => {
    expect(isHorizontalLine(stroke(0, 20, 40, 20), 40)).toBe(true);
    expect(isHorizontalLine(stroke(20, 0, 20, 40), 40)).toBe(false);
    expect(isVerticalLine(stroke(20, 0, 20, 40), 40)).toBe(true);
  });

  it('抖了一点的横线仍然是横线', () => {
    // 笔画高度 3 像素，按包围盒的比例会判成"不是线"
    const shaky: Stroke = {
      id: 'shaky',
      source: 'pen',
      points: [
        { x: 0, y: 20, p: 0.5, t: 0 },
        { x: 20, y: 21.5, p: 0.5, t: 5 },
        { x: 40, y: 20, p: 0.5, t: 10 },
      ],
    };
    expect(isHorizontalLine(shaky, 40)).toBe(true);
  });
});

describe('横线堆', () => {
  it('等号是两条横线堆在一起', () => {
    const strokes = [stroke(0, 10, 30, 10), stroke(0, 24, 30, 24)];
    expect(isFlatMark(strokes, 40)).toBe(true);
  });

  it('减号也是横线堆', () => {
    expect(isFlatMark([stroke(0, 10, 30, 10)], 40)).toBe(true);
  });

  it('字母不是横线堆', () => {
    const strokes = [
      stroke(0, 10, 10, 0),
      stroke(10, 0, 20, 10),
      stroke(20, 10, 20, 30),
    ];
    expect(isFlatMark(strokes, 40)).toBe(false);
  });

  it('同一根线分两截画，并成一根横杠', () => {
    const bars = horizontalBars([stroke(0, 20, 20, 20), stroke(22, 20, 40, 20)], 40);
    expect(bars).toHaveLength(1);
    expect(bars[0]!.count).toBe(2);
  });

  it('上下两行是两根横杠', () => {
    const bars = horizontalBars([stroke(0, 20, 30, 20), stroke(0, 40, 30, 40)], 40);
    expect(bars).toHaveLength(2);
  });
});
