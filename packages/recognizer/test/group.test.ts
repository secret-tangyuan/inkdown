import { describe, expect, it } from 'vitest';
import { groupStrokesByX } from '../src/segment.js';
import { analyzePage } from '../src/page.js';
import type { Stroke } from '@inkdown/ink';

const stroke = (id: string, x0: number, y0: number, x1: number, y1: number): Stroke => ({
  id,
  source: 'pen',
  points: [
    { x: x0, y: y0, p: 0.5, t: 0 },
    { x: x1, y: y1, p: 0.5, t: 10 },
  ],
});

describe('按 x 投影切符号', () => {
  it('间距只有字高 15% 时也要切开', () => {
    // 字高 100，间距 15：这是真实手写常见的紧凑程度
    const groups = groupStrokesByX([
      stroke('a', 0, 0, 10, 100),
      stroke('b', 25, 0, 35, 100),
      stroke('c', 50, 0, 60, 100),
    ]);
    expect(groups).toHaveLength(3);
  });

  it('横向重叠的笔画属于同一个符号', () => {
    // 等号：两条横线在同一段 x 上，中间有空隙也不能被切开
    const groups = groupStrokesByX([
      stroke('top', 0, 0, 40, 0),
      stroke('bottom', 0, 30, 40, 30),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toHaveLength(2);
  });

  it('明显分开的笔画分成不同符号', () => {
    const groups = groupStrokesByX([
      stroke('a', 0, 0, 30, 60),
      stroke('b', 90, 0, 120, 60),
    ]);
    expect(groups).toHaveLength(2);
  });

  it('空隙很窄时视为同一符号', () => {
    const groups = groupStrokesByX([
      stroke('a', 0, 0, 30, 60),
      stroke('b', 33, 0, 63, 60),
    ]);
    expect(groups).toHaveLength(1);
  });
});

describe('按纵向位置分组笔画', () => {
  it('上下分开的笔画分成不同行', () => {
    const rows = analyzePage([stroke('a', 10, 10, 40, 40), stroke('b', 10, 200, 40, 230)]);
    expect(rows).toHaveLength(2);
  });

  it('同一行的笔画归到一行', () => {
    const rows = analyzePage([stroke('a', 10, 10, 40, 40), stroke('b', 80, 12, 120, 42)]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.strokes).toHaveLength(2);
  });
});
