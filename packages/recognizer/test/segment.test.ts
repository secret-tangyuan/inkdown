import { describe, expect, it } from 'vitest';
import { clusterStrokesByRows, clusterStrokesByX } from '../src/index.js';
import type { Stroke } from '@inkmath/ink';

const stroke = (id: string, x0: number, y0: number, x1: number, y1: number): Stroke => ({
  id,
  source: 'pen',
  points: [
    { x: x0, y: y0, p: 0.5, t: 0 },
    { x: x1, y: y1, p: 0.5, t: 10 },
  ],
});

describe('按 x 投影分符号', () => {
  it('横向分开的笔画是不同符号', () => {
    const clusters = clusterStrokesByX([
      stroke('a', 10, 10, 30, 60),
      stroke('b', 90, 10, 110, 60),
    ]);
    expect(clusters).toHaveLength(2);
  });

  it('横向重叠的笔画属于同一符号', () => {
    const clusters = clusterStrokesByX([
      stroke('a', 10, 10, 40, 20),
      stroke('b', 20, 50, 45, 60),
    ]);
    expect(clusters).toHaveLength(1);
  });
});

describe('按纵向位置分行', () => {
  it('上下分开的笔画是不同行', () => {
    const rows = clusterStrokesByRows([
      stroke('a', 10, 10, 40, 40),
      stroke('b', 10, 200, 40, 230),
    ]);
    expect(rows).toHaveLength(2);
  });

  it('同一行的笔画合并', () => {
    const rows = clusterStrokesByRows([
      stroke('a', 10, 10, 40, 40),
      stroke('b', 80, 12, 120, 42),
    ]);
    expect(rows).toHaveLength(1);
  });
});
