import { describe, expect, it } from 'vitest';
import type { Stroke } from '@inkdown/ink';
import { buildScene } from '../src/scene.js';
import { detectStructures } from '../src/structures.js';
import { resolveScene } from '../src/resolve.js';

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

const sceneOf = (strokes: Stroke[]) => {
  const box = {
    x: Math.min(...strokes.map((s) => s.points[0]!.x)),
    y: Math.min(...strokes.map((s) => s.points[0]!.y)),
    w: 0,
    h: 0,
  };
  const maxX = Math.max(...strokes.map((s) => s.points[s.points.length - 1]!.x));
  const maxY = Math.max(...strokes.map((s) => s.points[s.points.length - 1]!.y));
  return buildScene({
    id: 'r0',
    strokes,
    box: { ...box, w: maxX - box.x, h: maxY - box.y },
  });
};

describe('结构候选', () => {
  it('认出分式：横杠上下各有内容', () => {
    // 字高 40。分子 '1' 在上，分母 '2' 在下，中间一根横杠。
    const strokes = [
      stroke('num', 100, 60, 100, 90),
      stroke('bar', 80, 100, 140, 100),
      stroke('den', 100, 110, 100, 140),
    ];
    const found = detectStructures(sceneOf(strokes));
    expect(found).toHaveLength(1);
    expect(found[0]!.kind).toBe('fraction');
    const slots = found[0]!.slots;
    expect(slots.map((s) => s.role)).toEqual(['numerator', 'denominator']);
    expect(slots[0]!.atoms).toHaveLength(1);
    expect(slots[1]!.atoms).toHaveLength(1);
  });

  it('除号不是分式：那两个点太小', () => {
    // "÷"：上面一个点、中间一根横、下面一个点 ——
    // 位置跟分式一模一样，靠大小分开。
    const strokes = [
      stroke('top', 105, 60, 110, 64),
      stroke('bar', 90, 100, 130, 100),
      stroke('bottom', 105, 136, 110, 140),
    ];
    expect(detectStructures(sceneOf(strokes))).toHaveLength(0);
  });

  it('减号不是分式', () => {
    const strokes = [stroke('dash', 90, 100, 130, 100)];
    expect(detectStructures(sceneOf(strokes))).toHaveLength(0);
  });

  it('等号不是分式', () => {
    const strokes = [
      stroke('top', 90, 90, 130, 90),
      stroke('bottom', 90, 110, 130, 110),
    ];
    expect(detectStructures(sceneOf(strokes))).toHaveLength(0);
  });

  it('不等号不是分式', () => {
    // "≠"：两根横杠加一根斜杠。斜杠穿过去，容易被当成上下各有内容。
    const strokes = [
      stroke('top', 90, 90, 130, 90),
      stroke('bottom', 90, 110, 130, 110),
      stroke('slash', 95, 120, 125, 80),
    ];
    expect(detectStructures(sceneOf(strokes))).toHaveLength(0);
  });

  it('正负号不是分式', () => {
    // "±"：上面一个十字，下面一根横杠 ——
    // 横杠上下"有内容"的形状跟分式像，靠大小与位置分开。
    const strokes = [
      stroke('h', 90, 90, 130, 90),
      stroke('v', 110, 70, 110, 110),
      stroke('low', 90, 130, 130, 130),
    ];
    expect(detectStructures(sceneOf(strokes))).toHaveLength(0);
  });

  it('冒号不是分式', () => {
    // ":"：两个点，没有横杠。
    const strokes = [
      stroke('top', 105, 80, 110, 84),
      stroke('bottom', 105, 116, 110, 120),
    ];
    expect(detectStructures(sceneOf(strokes))).toHaveLength(0);
  });

  it('加号不是分式', () => {
    const strokes = [
      stroke('h', 90, 100, 130, 100),
      stroke('v', 110, 80, 110, 120),
    ];
    expect(detectStructures(sceneOf(strokes))).toHaveLength(0);
  });
});

describe('求解器里的结构', () => {
  it('分式读成一个结构：分子分母各自成槽', async () => {
    const strokes = [
      stroke('num', 100, 60, 100, 90),
      stroke('bar', 80, 100, 140, 100),
      stroke('den', 100, 110, 100, 140),
    ];
    const resolved = await resolveScene(sceneOf(strokes), {
      classify: fakeClassify({
        num: [{ label: '1', prob: 0.9 }],
        den: [{ label: '2', prob: 0.9 }],
        bar: [{ label: '-', prob: 0.9 }],
      }),
    });
    const glyph = resolved.glyphs[0]!;
    expect(glyph.text).toBe('\\frac');
    expect(glyph.slots?.map((s) => s.role)).toEqual(['numerator', 'denominator']);
    expect(glyph.slots?.[0]!.glyphs.map((g) => g.text)).toEqual(['1']);
    expect(glyph.slots?.[1]!.glyphs.map((g) => g.text)).toEqual(['2']);
  });

  it('并排写的减号不是分式', async () => {
    // "1 - 2"：三个符号在同一行高上，不是上下叠着 ——
    // 几何上就分不出分子分母，求解器只能平铺着读。
    const strokes = [
      stroke('a', 100, 100, 100, 140),
      stroke('dash', 130, 118, 160, 120),
      stroke('b', 180, 100, 180, 140),
    ];
    const resolved = await resolveScene(sceneOf(strokes), {
      classify: fakeClassify({
        a: [{ label: '1', prob: 0.9 }],
        dash: [{ label: '-', prob: 0.9 }],
        b: [{ label: '2', prob: 0.9 }],
      }),
    });
    expect(resolved.glyphs.map((g) => g.text)).toEqual(['1', '-', '2']);
    expect(resolved.glyphs[0]!.slots).toBeUndefined();
  });

  it('右上角的小字是上标', async () => {
    // 基座 'x'（40 高），右上角一个小字（20 高）——
    // 平铺着读是 "x2"（接不上），角标才说得通。
    const strokes = [
      stroke('x1', 100, 100, 120, 140),
      stroke('x2', 120, 100, 100, 140),
      stroke('sup', 130, 100, 140, 120),
    ];
    const resolved = await resolveScene(sceneOf(strokes), {
      classify: fakeClassify({
        x1: [{ label: 'x', prob: 0.3 }],
        x2: [{ label: 'x', prob: 0.3 }],
        'x1+x2': [{ label: 'x', prob: 0.9 }],
        sup: [{ label: '2', prob: 0.8 }],
      }),
    });
    const glyph = resolved.glyphs[0]!;
    expect(glyph.text).toBe('\\sup');
    expect(glyph.slots?.map((s) => s.role)).toEqual(['base', 'mark']);
    expect(glyph.slots?.[0]!.glyphs.map((g) => g.text)).toEqual(['x']);
    expect(glyph.slots?.[1]!.glyphs.map((g) => g.text)).toEqual(['2']);
  });

  it('一样大的块不是角标', async () => {
    const strokes = [
      stroke('x1', 100, 100, 120, 140),
      stroke('x2', 120, 100, 100, 140),
      stroke('y', 130, 100, 150, 140),
    ];
    const resolved = await resolveScene(sceneOf(strokes), {
      classify: fakeClassify({
        x1: [{ label: 'x', prob: 0.3 }],
        x2: [{ label: 'x', prob: 0.3 }],
        'x1+x2': [{ label: 'x', prob: 0.9 }],
        y: [{ label: 'y', prob: 0.8 }],
      }),
    });
    expect(resolved.glyphs.some((g) => g.text === '\\sup')).toBe(false);
  });
});
