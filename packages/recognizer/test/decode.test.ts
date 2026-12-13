import { describe, expect, it } from 'vitest';
import { lex, parse, scanSymbols } from '@inkdown/core';
import { refineSegments, type Segment, type SyntaxInfo } from '../src/index.js';
import type { RowMetrics } from '../src/metrics.js';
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

const metrics: RowMetrics = {
  baseline: 60,
  charHeight: 60,
  medianHeight: 60,
  xHeight: 30,
  top: 0,
  bottom: 60,
};

/** 与 core 对得上：拼得通就是合法算式。 */
function syntaxOf(tokens: readonly string[]): SyntaxInfo {
  const scan = scanSymbols(tokens);
  const lexed = lex(tokens.map((text) => ({ text, confidence: 1 })));
  const parsed = lexed.ok ? parse(lexed.value) : null;
  return { valid: !!parsed?.ok, errorIndex: scan.errorIndex, total: tokens.length };
}

/**
 * 假的分类器：一笔认成 1，两笔粘在一起认不准。
 * 真实模型也是这样 —— 一坨墨迹裁剪归一化之后什么形状都不像。
 */
const classify = async (strokes: readonly Stroke[]) =>
  strokes.length === 1
    ? { label: '1', confidence: 0.95 }
    : { label: 'x', confidence: 0.3 };

const segmentOf = (...strokes: Stroke[]): Segment => ({
  strokes,
  box: {
    x: Math.min(...strokes.map((s) => s.points[0]!.x)),
    y: 0,
    w: Math.max(...strokes.map((s) => s.points[0]!.x)) - Math.min(...strokes.map((s) => s.points[0]!.x)) + 10,
    h: 60,
  },
});

describe('切分修正', () => {
  it('本来就合法的不动', async () => {
    const parts = await refineSegments(
      [segmentOf(stroke(0, 0, 0, 60)), segmentOf(stroke(80, 0, 80, 60))],
      classify,
      syntaxOf,
      metrics,
    );
    expect(parts.map((p) => p.guess.label)).toEqual(['1', '1']);
  });

  it('粘在一起的两笔拆开', async () => {
    // 两笔之间有空隙，本来被当成一个符号；
    // 拆开以后两笔各自都认得准
    const parts = await refineSegments(
      [segmentOf(stroke(0, 0, 0, 60), stroke(40, 0, 40, 60)), segmentOf(stroke(80, 0, 80, 60))],
      classify,
      syntaxOf,
      metrics,
    );
    expect(parts).toHaveLength(3);
    expect(parts.every((p) => p.guess.label === '1')).toBe(true);
  });

  it('拼得通就不动', async () => {
    // 这一坨认成 x —— x 本身就是合法的算式，
    // 没有证据说它该拆开，就别拆
    const parts = await refineSegments(
      [segmentOf(stroke(0, 0, 0, 60), stroke(40, 0, 40, 60))],
      classify,
      syntaxOf,
      metrics,
    );
    expect(parts).toHaveLength(1);
    expect(parts[0]!.guess.label).toBe('x');
  });

  it('拼不成算式就宁可不动', async () => {
    // 拆开也拼不成，就留着原来那一坨
    const parts = await refineSegments(
      [segmentOf(stroke(0, 0, 0, 60), stroke(40, 0, 40, 60))],
      async () => ({ label: 'x', confidence: 0.3 }),
      syntaxOf,
      metrics,
    );
    expect(parts).toHaveLength(1);
  });
});
