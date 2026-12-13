import { describe, expect, it } from 'vitest';
import type { Stroke } from '@inkdown/ink';
import { buildScene } from '../src/scene.js';
import { resolveScene } from '../src/resolve.js';
import { cutCost, mergeCost } from '../src/score.js';
import { topK } from '../src/classify.js';

const stroke = (id: string, x0: number, y0: number, x1: number, y1: number): Stroke => ({
  id,
  source: 'pen',
  points: [
    { x: x0, y: y0, p: 0.5, t: 0 },
    { x: x1, y: y1, p: 0.5, t: 10 },
  ],
});

/** 造一个假的分类器：按笔画数与形状返回候选。 */
function fakeClassify(table: Record<string, { label: string; prob: number }[]>) {
  return async (strokes: readonly Stroke[]) => {
    const key = strokes.map((s) => s.id).join('+');
    return table[key] ?? [{ label: '?', prob: 0.5 }];
  };
}

describe('切分先验', () => {
  it('间隙越大越倾向切开', () => {
    expect(cutCost(0.5)).toBeLessThan(cutCost(0.02));
    expect(mergeCost(0.02)).toBeLessThan(mergeCost(0.5));
  });

  it('间隙很小时合上比切开便宜', () => {
    expect(mergeCost(0.01)).toBeLessThan(cutCost(0.01));
  });
});

describe('分类器的候选', () => {
  it('取前 k 个并给出概率', () => {
    const logits = [1, 3, 2, 0];
    const out = topK(logits, ['a', 'b', 'c', 'd'], 2);
    expect(out.map((c) => c.label)).toEqual(['b', 'c']);
    expect(out[0]!.prob).toBeGreaterThan(out[1]!.prob);
    expect(out[0]!.prob + out[1]!.prob).toBeLessThanOrEqual(1.0001);
  });

  it('概率加起来是一', () => {
    const out = topK([1, 3, 2, 0], ['a', 'b', 'c', 'd'], 4);
    expect(out.reduce((sum, c) => sum + c.prob, 0)).toBeCloseTo(1, 5);
  });
});

describe('求解器', () => {
  it('把挨得很近的两个符号分开', async () => {
    // 两条竖线，中间只隔 2 像素（字高 40）
    const strokes = [stroke('a', 100, 100, 100, 140), stroke('b', 102, 100, 102, 140)];
    const scene = buildScene({ id: 'r0', strokes, box: { x: 100, y: 100, w: 2, h: 40 } });
    const resolved = await resolveScene(scene, {
      classify: fakeClassify({
        a: [{ label: '1', prob: 0.9 }],
        b: [{ label: '1', prob: 0.9 }],
        'a+b': [{ label: '?', prob: 0.05 }],
      }),
    });
    expect(resolved.glyphs.map((g) => g.text)).toEqual(['1', '1']);
  });

  it('同一符号的两笔合成一个字形', async () => {
    // 加号：横与竖相交，合起来才是 '+'
    const strokes = [stroke('h', 100, 120, 140, 120), stroke('v', 120, 100, 120, 140)];
    const scene = buildScene({ id: 'r0', strokes, box: { x: 100, y: 100, w: 40, h: 40 } });
    const resolved = await resolveScene(scene, {
      classify: fakeClassify({
        h: [{ label: '-', prob: 0.4 }],
        v: [{ label: '1', prob: 0.4 }],
        'h+v': [{ label: '+', prob: 0.95 }],
      }),
    });
    expect(resolved.glyphs.map((g) => g.text)).toEqual(['+']);
  });

  it('文法接不上的读法分低', async () => {
    const strokes = [stroke('a', 100, 100, 100, 140), stroke('b', 160, 100, 160, 140)];
    const scene = buildScene({ id: 'r0', strokes, box: { x: 100, y: 100, w: 60, h: 40 } });
    const classify = async (s: readonly Stroke[]) => (
      s.length === 1
        ? [{ label: '1', prob: 0.5 }, { label: '+', prob: 0.45 }]
        : [{ label: '1', prob: 0.49 }]
    );
    const resolved = await resolveScene(scene, { classify });
    // 两个数字挨在一起是语法接不上的（"1 1"），求解器得挑更合理的那条
    expect(resolved.glyphs.length).toBeGreaterThan(0);
    expect(resolved.score).toBeLessThan(0);
  });

  it('固定切点两侧不会被合到一起', async () => {
    // 两条竖线，隔了 40 像素（字高 40 → 间隙 1.0，远超固定切点）
    const strokes = [stroke('a', 100, 100, 100, 140), stroke('b', 140, 100, 140, 140)];
    const scene = buildScene({ id: 'r0', strokes, box: { x: 100, y: 100, w: 40, h: 40 } });
    const resolved = await resolveScene(scene, {
      classify: fakeClassify({
        a: [{ label: '1', prob: 0.9 }],
        b: [{ label: '2', prob: 0.9 }],
        'a+b': [{ label: '+', prob: 0.9 }],
      }),
    });
    expect(resolved.glyphs.map((g) => g.text)).toEqual(['1', '2']);
  });

  it('贴着行底的小块按小数点读', async () => {
    // 一行：3 . 2 —— 中间那个贴着底的小点（语料里小数点画成一条短横）
    const strokes = [
      stroke('a', 100, 100, 100, 140),
      stroke('dot', 130, 136, 140, 140),
      stroke('b', 170, 100, 170, 140),
    ];
    const scene = buildScene({ id: 'r0', strokes, box: { x: 100, y: 100, w: 70, h: 40 } });
    const resolved = await resolveScene(scene, {
      classify: fakeClassify({
        a: [{ label: '3', prob: 0.9 }],
        dot: [{ label: '-', prob: 0.9 }, { label: '.', prob: 0.02 }],
        b: [{ label: '2', prob: 0.9 }],
      }),
    });
    // 形状先验：小而贴着底 —— 那是小数点，不是减号
    expect(resolved.glyphs.map((g) => g.text)).toEqual(['3', '.', '2']);
  });

  it('悬在行中间的扁块按减号读', async () => {
    // 一行：3 - 2 —— 中间那条扁块悬在行中间
    const strokes = [
      stroke('a', 100, 100, 100, 140),
      stroke('dash', 130, 118, 160, 120),
      stroke('b', 180, 100, 180, 140),
    ];
    const scene = buildScene({ id: 'r0', strokes, box: { x: 100, y: 100, w: 80, h: 40 } });
    const resolved = await resolveScene(scene, {
      classify: fakeClassify({
        a: [{ label: '3', prob: 0.9 }],
        dash: [{ label: '-', prob: 0.5 }, { label: '.', prob: 0.4 }],
        b: [{ label: '2', prob: 0.9 }],
      }),
    });
    expect(resolved.glyphs.map((g) => g.text)).toEqual(['3', '-', '2']);
  });
});
