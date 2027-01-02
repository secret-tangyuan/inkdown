import { describe, expect, it } from 'vitest';
import {
  lineRelation,
  parse,
  parseRelation,
  xLineRelation,
  type Point,
  type Relation,
  type Vec2,
} from '@inkdown/core';
import type { Box } from '@inkdown/ink';
import {
  createGraphModule,
  drawGraphModule,
  graphDistance,
  liesOnRelation,
  relationWorldPoints,
  type GraphDrawOptions,
  type GraphModule,
} from '../src/graph';

function parsedRelation(text: string): Relation {
  const tokens = text.split(' ').filter(Boolean).map((t) => ({ text: t, confidence: 1 }));
  const out = parse(tokens);
  if (!out.ok) throw new Error(out.error.message);
  const rel = parseRelation(out.value);
  if (!rel) throw new Error(`不是解析式: ${text}`);
  return rel;
}

/** 以 origin 为中心、半宽半高都是 half 个单位的模块。 */
function moduleAt(id: string, origin: Point = { x: 0, y: 0 }, unit = 20, half = 5): GraphModule {
  return {
    id,
    box: { x: origin.x - half * unit, y: origin.y - half * unit, w: half * unit * 2, h: half * unit * 2 },
    origin,
    unit,
  };
}

function toWorld(m: GraphModule, p: Vec2): Vec2 {
  return { x: m.origin.x + p.x * m.unit, y: m.origin.y - p.y * m.unit };
}

describe('createGraphModule', () => {
  it('负坐标的十字：模块范围不被钳到 0 以上', () => {
    const m = createGraphModule(
      'g1',
      { a: { x: -300, y: -100 }, b: { x: -100, y: -100 } },
      { a: { x: -200, y: -200 }, b: { x: -200, y: 0 } },
    );
    expect(m.origin).toEqual({ x: -200, y: -100 });
    expect(m.box).toEqual({ x: -310, y: -210, w: 220, h: 220 });
    expect(m.unit).toBe(60);
    // 模块在原点左侧（横坐标全在 0 以下）
    expect(m.box.x + m.box.w).toBeLessThan(0);
    expect(m.box.y).toBeLessThan(0);
  });

  it('正坐标的十字（回归）', () => {
    const m = createGraphModule(
      'g2',
      { a: { x: 100, y: 100 }, b: { x: 300, y: 100 } },
      { a: { x: 200, y: 50 }, b: { x: 200, y: 150 } },
    );
    expect(m.origin).toEqual({ x: 200, y: 100 });
    expect(m.box).toEqual({ x: 90, y: 40, w: 220, h: 120 });
  });
});

describe('graphDistance', () => {
  const m: GraphModule = {
    id: 'dist',
    box: { x: 0, y: 0, w: 100, h: 100 },
    origin: { x: 50, y: 50 },
    unit: 20,
  };

  it('相交、包含、贴边都是 0', () => {
    expect(graphDistance(m, { x: 20, y: 20, w: 30, h: 30 })).toBe(0);
    expect(graphDistance(m, { x: -20, y: -20, w: 200, h: 200 })).toBe(0);
    expect(graphDistance(m, { x: 100, y: 0, w: 20, h: 20 })).toBe(0);
  });

  it('分开的矩形按欧氏距离算', () => {
    expect(graphDistance(m, { x: 130, y: 10, w: 20, h: 20 })).toBe(30);
    expect(graphDistance(m, { x: -40, y: 0, w: 20, h: 20 })).toBe(20);
    expect(graphDistance(m, { x: -30, y: 130, w: 20, h: 20 })).toBeCloseTo(Math.hypot(10, 30), 9);
    expect(graphDistance(m, { x: 130, y: 140, w: 10, h: 10 })).toBeCloseTo(Math.hypot(30, 40), 9);
  });
});

describe('relationWorldPoints', () => {
  it('y 关于 x 的解析式换算成世界坐标', () => {
    const m = moduleAt('rw-y', { x: 100, y: 100 }, 20, 5);
    const runs = relationWorldPoints(m, lineRelation(1, 0).relation);
    expect(runs).toHaveLength(1);
    const pts = runs[0]!;
    expect(pts).toHaveLength(181);
    expect(pts[0]!.x).toBeCloseTo(0, 9);
    expect(pts[0]!.y).toBeCloseTo(200, 9);
    expect(pts[pts.length - 1]!.x).toBeCloseTo(200, 9);
    expect(pts[pts.length - 1]!.y).toBeCloseTo(0, 9);
  });

  it('x 关于 y 的解析式按 y 采样', () => {
    const m = moduleAt('rw-x', { x: 0, y: 0 }, 20, 5);
    const runs = relationWorldPoints(m, xLineRelation(2, 1).relation);
    expect(runs).toHaveLength(1);
    const pts = runs[0]!;
    expect(pts[0]!.y).toBeCloseTo(100, 9); // 数学坐标 y = -5
    expect(pts[0]!.x).toBeCloseTo(-180, 9); // 数学坐标 x = 2(-5)+1 = -9
    expect(pts[pts.length - 1]!.y).toBeCloseTo(-100, 9);
    expect(pts[pts.length - 1]!.x).toBeCloseTo(220, 9);
  });

  it('渐近线处断开成多段', () => {
    const m = moduleAt('rw-pole', { x: 0, y: 0 }, 20, 5);
    const runs = relationWorldPoints(m, parsedRelation('y = 1 / ( x - 0.1 )'));
    expect(runs).toHaveLength(2);
    const leftMax = Math.max(...runs[0]!.map((p) => p.x));
    const rightMin = Math.min(...runs[1]!.map((p) => p.x));
    // 极点数学坐标 x = 0.1，世界坐标 x = 2；左右两段不跨越它
    expect(leftMax).toBeLessThan(2);
    expect(rightMin).toBeGreaterThan(2);
  });

  it('按模块与解析式缓存，模块范围变了重新采样', () => {
    const m = moduleAt('rw-cache', { x: 0, y: 0 }, 20, 5);
    const rel = lineRelation(1, 0).relation;
    const first = relationWorldPoints(m, rel);
    expect(relationWorldPoints(m, rel)).toBe(first);
    const moved: GraphModule = { ...m, box: { ...m.box, x: m.box.x + 40 } };
    const second = relationWorldPoints(moved, rel);
    expect(second).not.toBe(first);
    expect(second[0]![0]!.x).toBeGreaterThan(first[0]![0]!.x);
  });
});

describe('liesOnRelation', () => {
  const m = moduleAt('lie-1', { x: 100, y: 100 }, 20, 5);
  const rel = lineRelation(1, 0).relation; // y = x

  it('沿着曲线画的点算贴着，点太少不算', () => {
    const onCurve = [-2, -1, 0, 1, 2].map((t) => toWorld(m, { x: t, y: t }));
    expect(liesOnRelation(m, rel, onCurve)).toBe(true);
    expect(liesOnRelation(m, rel, onCurve.slice(0, 2))).toBe(false);
  });

  it('容差跟着模块单位走：偏一点算贴着，偏太多不算', () => {
    const near = [-2, -1, 0, 1, 2].map((t) => toWorld(m, { x: t, y: t + 0.2 }));
    expect(liesOnRelation(m, rel, near)).toBe(true);
    const far = [-2, -1, 0, 1, 2].map((t) => toWorld(m, { x: t, y: t + 3 }));
    expect(liesOnRelation(m, rel, far)).toBe(false);
  });

  it('至少 70% 的点在容差内才算贴着', () => {
    const xs = [-4, -3.2, -2.4, -1.6, -0.8, 0, 0.8, 1.6, 2.4, 3.2];
    const sevenOn = xs.map((t, i) => toWorld(m, { x: t, y: i < 7 ? t : t + 3 }));
    expect(liesOnRelation(m, rel, sevenOn)).toBe(true);
    const sixOn = xs.map((t, i) => toWorld(m, { x: t, y: i < 6 ? t : t + 3 }));
    expect(liesOnRelation(m, rel, sixOn)).toBe(false);
  });

  it('x = g(y) 的解析式按 y 定位', () => {
    const vertical = xLineRelation(0, 2).relation; // x = 2
    const onLine = [-2, -1, 0, 1, 2].map((y) => toWorld(m, { x: 2, y }));
    expect(liesOnRelation(m, vertical, onLine)).toBe(true);
    const away = [-2, -1, 0, 1, 2].map((y) => toWorld(m, { x: 4, y }));
    expect(liesOnRelation(m, vertical, away)).toBe(false);
  });
});

interface FakeText {
  text: string;
  x: number;
  y: number;
  fillStyle: string;
  font: string;
}

interface FakeRect {
  x: number;
  y: number;
  w: number;
  h: number;
  strokeStyle: string;
  lineWidth: number;
  dash: number[];
}

/** 记下文字与描边的假画布，不依赖 DOM。 */
function fakeContext(canvasWidth = 400) {
  const texts: FakeText[] = [];
  const rects: FakeRect[] = [];
  const curveMoves: { x: number; y: number }[] = [];
  let dash: number[] = [];
  let clipped = false;
  const stack: boolean[] = [];
  const ctx = {
    canvas: { width: canvasWidth, height: 300, clientWidth: canvasWidth },
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    save() {
      stack.push(clipped);
    },
    restore() {
      const prev = stack.pop();
      if (prev !== undefined) clipped = prev;
    },
    beginPath() {},
    closePath() {},
    moveTo(x: number, y: number) {
      if (clipped) curveMoves.push({ x, y });
    },
    lineTo() {},
    rect() {},
    clip() {
      clipped = true;
    },
    fill() {},
    stroke() {},
    setLineDash(next: number[]) {
      dash = next;
    },
    strokeRect(x: number, y: number, w: number, h: number) {
      rects.push({
        x,
        y,
        w,
        h,
        strokeStyle: this.strokeStyle,
        lineWidth: this.lineWidth,
        dash: [...dash],
      });
    },
    fillText(text: string, x: number, y: number) {
      texts.push({ text, x, y, fillStyle: this.fillStyle, font: this.font });
    },
    measureText(text: string) {
      return { width: text.length * 7 };
    },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, texts, rects, curveMoves };
}

function drawWith(
  m: GraphModule,
  opts: Partial<GraphDrawOptions> = {},
  canvasWidth = 400,
) {
  const fake = fakeContext(canvasWidth);
  drawGraphModule(fake.ctx, m, { axis: '#8a94a3', curve: '#2A4EC4', label: '#17202e', ...opts });
  return fake;
}

describe('drawGraphModule', () => {
  const m: GraphModule = {
    id: 'draw-1',
    box: { x: 0, y: 0, w: 200, h: 200 },
    origin: { x: 100, y: 100 },
    unit: 20,
  };

  it('默认选项：画刻度数字与轴名（不传 view/detailed 也能旧式调用）', () => {
    const { texts } = drawWith(m);
    const all = texts.map((t) => t.text);
    expect(all).toContain('x');
    expect(all).toContain('y');
    // unit = 20 → 步长 2；0 不标
    expect(all).toContain('2');
    expect(all).toContain('-2');
    expect(all).toContain('4');
    expect(all).not.toContain('0');
    expect(all).not.toContain('1');
    const tickFont = texts.find((t) => t.text === '2')!.font;
    expect(tickFont.startsWith('10px')).toBe(true);
  });

  it('detailed: false 不画刻度数字与轴名', () => {
    const { texts } = drawWith(m, { detailed: false });
    expect(texts).toHaveLength(0);
  });

  it('解析式标签按屏幕位置放到模块上方或内部，x 夹在可视范围里', () => {
    const labeled: GraphModule = { ...m, box: { x: 50, y: 40, w: 200, h: 200 }, origin: { x: 150, y: 140 }, label: 'y = x' };
    const above = drawWith(labeled, { detailed: false, view: { x: 0, y: 0 } });
    const labelAbove = above.texts.find((t) => t.text === 'y = x')!;
    expect(labelAbove.y).toBeCloseTo(34, 9); // box.y - 6

    const inside = drawWith(labeled, { detailed: false, view: { x: 0, y: -30 } });
    const labelInside = inside.texts.find((t) => t.text === 'y = x')!;
    expect(labelInside.y).toBeCloseTo(60, 9); // box.y + 20

    // 模块在右边很外面：标签的屏幕 x 夹到画布内（画布宽 300，字宽 35）
    const offRight: GraphModule = { ...labeled, box: { x: 500, y: 40, w: 200, h: 200 } };
    const clamped = drawWith(offRight, { detailed: false, view: { x: 0, y: 0 } }, 300);
    const labelClamped = clamped.texts.find((t) => t.text === 'y = x')!;
    expect(labelClamped.x).toBeCloseTo(300 - 35 - 4, 9);
  });

  it('active 画淡虚线框，selected 用强调色加粗', () => {
    const active = drawWith(m, { detailed: false, active: true });
    expect(active.rects).toHaveLength(1);
    expect(active.rects[0]).toMatchObject({ x: 0, y: 0, w: 200, h: 200, strokeStyle: '#8a94a3', lineWidth: 1.2 });
    expect(active.rects[0]!.dash).toEqual([6, 5]);

    const selected = drawWith(m, { detailed: false, active: true, selected: true });
    expect(selected.rects).toHaveLength(1);
    expect(selected.rects[0]).toMatchObject({ strokeStyle: '#2A4EC4', lineWidth: 2.5 });
    expect(selected.rects[0]!.dash).toEqual([]);

    expect(drawWith(m, { detailed: false }).rects).toHaveLength(0);
  });

  it('解析式曲线按段画：有极点时每段各起一笔', () => {
    const pole: GraphModule = { ...m, id: 'draw-pole', relation: parsedRelation('y = 1 / ( x - 0.1 )') };
    expect(drawWith(pole, { detailed: false }).curveMoves.length).toBeGreaterThanOrEqual(2);

    const line: GraphModule = { ...m, id: 'draw-line', relation: lineRelation(1, 0).relation };
    expect(drawWith(line, { detailed: false }).curveMoves).toHaveLength(1);

    const free: GraphModule = {
      ...m,
      id: 'draw-free',
      freehand: [
        { x: 20, y: 120 },
        { x: 60, y: 80 },
        { x: 100, y: 60 },
      ],
    };
    expect(drawWith(free, { detailed: false }).curveMoves).toHaveLength(1);
  });

  it('own 字段可挂在模块上（类型准备）', () => {
    const own = lineRelation(1, 0);
    const g: GraphModule = {
      ...m,
      id: 'draw-own',
      own: { relation: own.relation, label: own.label, source: 'fit-line' },
    };
    expect(g.own?.source).toBe('fit-line');
  });
});
