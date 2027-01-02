import { describe, expect, it } from 'vitest';
import {
  describePoints,
  distanceToRuns,
  fitLine,
  fitQuadratic,
  lineRelation,
  parse,
  parseRelation,
  quadraticRelation,
  sampleRelation,
  xLineRelation,
  type Lexeme,
} from '../src/index.js';

const lex = (text: string): Lexeme[] =>
  text.split(' ').filter(Boolean).map((t) => ({ text: t, confidence: 1 }));

function parsed(text: string) {
  const out = parse(lex(text));
  if (!out.ok) throw new Error(`解析失败: ${out.error.message}`);
  return out.value;
}

function relationOf(text: string) {
  const rel = parseRelation(parsed(text));
  if (!rel) throw new Error(`不是解析式: ${text}`);
  return rel;
}

describe('解析式识别', () => {
  it('y = x 是 y 关于 x 的解析式', () => {
    const rel = parseRelation(parsed('y = x'));
    expect(rel?.kind).toBe('y-of-x');
  });

  it('x = y 是 x 关于 y 的解析式', () => {
    const rel = parseRelation(parsed('x = y'));
    expect(rel?.kind).toBe('x-of-y');
  });

  it('y = 2 x + 1 是 y 关于 x 的解析式', () => {
    const rel = parseRelation(parsed('y = 2 x + 1'));
    expect(rel?.kind).toBe('y-of-x');
    const runs = sampleRelation(rel!, -1, 1, 2);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.map((p) => p.y)).toEqual([-1, 1, 3]);
  });

  it('x = 2 y 是 x 关于 y 的解析式，采样时 y 是自变量', () => {
    const rel = parseRelation(parsed('x = 2 y'));
    expect(rel?.kind).toBe('x-of-y');
    const runs = sampleRelation(rel!, 0, 2, 2);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.map((p) => p.x)).toEqual([0, 2, 4]);
  });

  it('y = x + y、含两个未知量的式子、算式都不是解析式；x = 2 是竖直线', () => {
    expect(parseRelation(parsed('y = x + y'))).toBeNull();
    expect(parseRelation(parsed('x + y = 3'))).toBeNull();
    expect(parseRelation(parsed('2 + 3'))).toBeNull();
    const vertical = parseRelation(parsed('x = 2'));
    expect(vertical?.kind).toBe('x-of-y');
    const runs = sampleRelation(vertical!, -1, 1, 2);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.map((p) => p.x)).toEqual([2, 2, 2]);
  });
});

describe('采样', () => {
  it('y = x^2 在 [-2, 2] 上取点对称', () => {
    const rel = relationOf('y = x ^ 2');
    const runs = sampleRelation(rel, -2, 2, 4);
    expect(runs).toHaveLength(1);
    const pts = runs[0]!;
    expect(pts).toHaveLength(5);
    expect(pts.map((p) => p.x)).toEqual([-2, -1, 0, 1, 2]);
    expect(pts.map((p) => p.y)).toEqual([4, 1, 0, 1, 4]);
  });

  it('算不出的地方（除零）断开，不把两侧连起来', () => {
    const rel = relationOf('y = 1 / x');
    const runs = sampleRelation(rel, -1, 1, 2);
    // x = 0 时 1/0 不是有限数：左右各成一段，没有 0 那个点
    expect(runs).toHaveLength(2);
    expect(runs.flat().some((p) => p.x === 0)).toBe(false);
    expect(runs.flat().map((p) => p.x)).toEqual([-1, 1]);
  });

  it('网格没踩到极点时按 maxJump 二分判定，极点两侧断开', () => {
    const rel = relationOf('y = 1 / ( x - 0.1 )');
    const runs = sampleRelation(rel, -1, 1, 3, 2);
    expect(runs).toHaveLength(2);
    expect(runs[0]!.map((p) => p.x)).toHaveLength(2);
    expect(runs[0]![0]!.x).toBeCloseTo(-1, 9);
    expect(runs[0]![1]!.x).toBeCloseTo(-1 / 3, 9);
    expect(runs[1]!.map((p) => p.x)).toHaveLength(2);
    expect(runs[1]![0]!.x).toBeCloseTo(1 / 3, 9);
    expect(runs[1]![1]!.x).toBeCloseTo(1, 9);
  });

  it('不传 maxJump 时中点没跑出范围就不当极点', () => {
    const rel = relationOf('y = 1 / ( x - 0.1 )');
    const runs = sampleRelation(rel, -1, 1, 3);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toHaveLength(4);
  });
});

describe('点到折线的距离', () => {
  it('水平直线上的点距离为 0，偏移按垂直距离算', () => {
    const rel = relationOf('y = 3');
    const runs = sampleRelation(rel, -5, 5, 100);
    expect(distanceToRuns(runs, { x: 1, y: 3 })).toBeLessThan(1e-9);
    expect(distanceToRuns(runs, { x: 1, y: 5 })).toBeCloseTo(2, 6);
  });

  it('斜线附近的点按到线段的垂直距离算', () => {
    const rel = relationOf('y = 2 x + 1');
    const runs = sampleRelation(rel, -5, 5, 100);
    expect(distanceToRuns(runs, { x: 1, y: 3 })).toBeLessThan(1e-9);
    expect(distanceToRuns(runs, { x: 1, y: 3.2 })).toBeCloseTo(0.2 / Math.sqrt(5), 3);
  });

  it('x = g(y) 按 y 定位', () => {
    const rel = relationOf('x = 2');
    const runs = sampleRelation(rel, -2, 2, 40);
    expect(distanceToRuns(runs, { x: 2, y: 1 }, 'x-of-y')).toBeLessThan(1e-9);
    expect(distanceToRuns(runs, { x: 3, y: 1 }, 'x-of-y')).toBeCloseTo(1, 6);
  });

  it('多段折线取最近的一段，单点段按点算', () => {
    const rel = relationOf('y = 1 / x');
    const runs = sampleRelation(rel, -1, 1, 20);
    expect(runs.length).toBeGreaterThanOrEqual(2);
    expect(distanceToRuns(runs, { x: -1, y: -1 })).toBeLessThan(1e-6);
    // (0, 5) 靠近右支 x ≈ 0.2 处，距离按相邻线段算出来约 0.2
    const d = distanceToRuns(runs, { x: 0, y: 5 });
    expect(d).toBeGreaterThan(0.1);
    expect(d).toBeLessThan(0.5);
    expect(distanceToRuns([[{ x: 0, y: 0 }]], { x: 3, y: 4 })).toBeCloseTo(5, 9);
  });

  it('区间外的点按端点算', () => {
    const rel = relationOf('y = 0');
    const runs = sampleRelation(rel, -10, 10, 20);
    expect(distanceToRuns(runs, { x: 12, y: 1 })).toBeCloseTo(Math.sqrt(5), 6);
  });
});

describe('拟合', () => {
  it('缓的直线还原成 y = ax + b', () => {
    const points = [-2, -1, 0, 1, 2].map((x) => ({ x, y: 0.5 * x + 1 }));
    const fit = fitLine(points);
    expect(fit).not.toBeNull();
    if (!fit || fit.vertical) throw new Error('应当是 y = ax + b');
    expect(fit.a).toBeCloseTo(0.5, 6);
    expect(fit.b).toBeCloseTo(1, 6);
    expect(fit.rms).toBeCloseTo(0, 9);
    const { relation, label } = lineRelation(fit.a, fit.b);
    expect(label).toBe('y = 0.5x + 1');
    expect(parseRelation({ kind: 'equation', left: { kind: 'variable', name: 'y' }, right: relation.expr })?.kind).toBe('y-of-x');
  });

  it('陡的直线（y = 2x + 1）仍写成 y = ax + b', () => {
    const points = [-2, -1, 0, 1, 2].map((x) => ({ x, y: 2 * x + 1 }));
    const fit = fitLine(points);
    expect(fit).not.toBeNull();
    if (!fit || fit.vertical) throw new Error('斜率 2 还不是竖直线，应当用 y = ax + b');
    expect(fit.a).toBeCloseTo(2, 6);
    expect(fit.b).toBeCloseTo(1, 6);
    expect(fit.rms).toBeCloseTo(0, 9);
    expect(lineRelation(fit.a, fit.b).label).toBe('y = 2x + 1');
  });

  it('略带噪声的陡直线仍拟合得接近', () => {
    const points = [
      { x: 0, y: 0.2 },
      { x: 1, y: 2.1 },
      { x: 2, y: 3.8 },
      { x: 3, y: 6.3 },
      { x: 4, y: 7.9 },
    ];
    const fit = fitLine(points);
    expect(fit).not.toBeNull();
    if (!fit || fit.vertical) throw new Error('斜率约 2，应当用 y = ax + b');
    expect(fit.a).toBeCloseTo(2, 1);
    expect(fit.rms).toBeGreaterThan(0);
    expect(fit.rms).toBeLessThan(0.5);
  });

  it('斜率 5 的线仍写成 y = ax + b（只有近竖直的才换写法）', () => {
    const points = [-1, 0, 1].map((x) => ({ x, y: 5 * x - 3 }));
    const fit = fitLine(points);
    if (!fit || fit.vertical) throw new Error('应当是 y = ax + b');
    expect(fit.a).toBeCloseTo(5, 6);
    expect(fit.b).toBeCloseTo(-3, 6);
  });

  it('手抖的竖直线（偏 2°）当成真正的竖直线：x = c', () => {
    const points = [-10, -5, 0, 5, 10].map((y) => ({ x: 0.03 * y + 5, y }));
    const fit = fitLine(points);
    if (!fit || !fit.vertical) throw new Error('应当是竖直拟合');
    expect(fit.k).toBe(0);
    expect(fit.c).toBeCloseTo(5, 6);
    expect(xLineRelation(fit.k, fit.c).label).toBe('x = 5');
  });

  it('竖直线拟合成 x = k·y + c，而不是返回 null', () => {
    const fit = fitLine([{ x: 3, y: 0 }, { x: 3, y: 1 }, { x: 3, y: 2 }]);
    expect(fit).not.toBeNull();
    if (!fit || !fit.vertical) throw new Error('应当是竖直拟合');
    expect(fit.k).toBeCloseTo(0, 6);
    expect(fit.c).toBeCloseTo(3, 6);
    expect(fit.rms).toBeCloseTo(0, 9);
  });

  it('近竖直的线（x = 0.1y + 5）按正交拟合没有偏', () => {
    const points = [-10, -5, 0, 5, 10].map((y) => ({ x: 0.1 * y + 5, y }));
    const fit = fitLine(points);
    expect(fit).not.toBeNull();
    if (!fit || !fit.vertical) throw new Error('应当是竖直拟合');
    expect(fit.k).toBeCloseTo(0.1, 6);
    expect(fit.c).toBeCloseTo(5, 6);
    expect(fit.rms).toBeCloseTo(0, 9);
  });

  it('rms 是垂直距离的均方根', () => {
    const fit = fitLine([{ x: 0, y: 0 }, { x: 2, y: 1 }, { x: 4, y: 0 }]);
    expect(fit).not.toBeNull();
    if (!fit || fit.vertical) throw new Error('应当是水平拟合');
    expect(fit.a).toBeCloseTo(0, 9);
    expect(fit.b).toBeCloseTo(1 / 3, 9);
    // 三个点的垂直距离是 1/3、2/3、1/3
    expect(fit.rms).toBeCloseTo(Math.sqrt(2) / 3, 9);
  });

  it('点不够或全部重合时返回 null', () => {
    expect(fitLine([{ x: 1, y: 2 }])).toBeNull();
    expect(fitLine([{ x: 1, y: 2 }, { x: 1, y: 2 }, { x: 1, y: 2 }])).toBeNull();
  });

  it('竖直线的解析式与文字：x = c 或 x = ky + c', () => {
    const vertical = xLineRelation(0, 3);
    expect(vertical.label).toBe('x = 3');
    expect(vertical.relation.kind).toBe('x-of-y');
    expect(sampleRelation(vertical.relation, -1, 1, 2)[0]!.map((p) => p.x)).toEqual([3, 3, 3]);
    // 拟合出来的极小斜率当 0：x = 2，不写成 x = 0y + 2
    expect(xLineRelation(1.11e-16, 2).label).toBe('x = 2');
    expect(xLineRelation(2, 1).label).toBe('x = 2y + 1');
    expect(xLineRelation(-1, 0).label).toBe('x = -y');
    expect(xLineRelation(1, -2).label).toBe('x = y - 2');
    expect(sampleRelation(xLineRelation(2, 1).relation, -1, 1, 2)[0]!.map((p) => p.x)).toEqual([-1, 1, 3]);
  });

  it('抛物线上的点还原成二次函数', () => {
    const points = [-3, -2, -1, 0, 1, 2, 3].map((x) => ({ x, y: 0.5 * x * x - x + 2 }));
    const fit = fitQuadratic(points);
    expect(fit).not.toBeNull();
    expect(fit!.a).toBeCloseTo(0.5, 5);
    expect(fit!.b).toBeCloseTo(-1, 5);
    expect(fit!.c).toBeCloseTo(2, 5);
    expect(fit!.rms).toBeCloseTo(0, 6);
    const { label } = quadraticRelation(fit!.a, fit!.b, fit!.c);
    expect(label).toBe('y = 0.5x^2 - x + 2');
  });

  it('x 很大且偏移时中心化后仍然拟合得准', () => {
    const m = 1e6;
    const points = [-3, -2, -1, 0, 1, 2, 3].map((u) => ({ x: m + u, y: 2 * u * u + 3 * u - 4 }));
    const fit = fitQuadratic(points);
    expect(fit).not.toBeNull();
    expect(fit!.a).toBeCloseTo(2, 4);
    expect(fit!.b).toBeCloseTo(3 - 4 * m, -1);
    expect(fit!.c).toBeCloseTo(2 * m * m - 3 * m - 4, -1);
    expect(fit!.rms).toBeLessThan(0.01);
  });

  it('二次拟合给出残差；点不够、x 取值少于 3 个返回 null', () => {
    const noisy = [-2, -1, 0, 1, 2].map((x) => ({ x, y: x * x + (x === 0 ? 1 : 0) }));
    const fit = fitQuadratic(noisy)!;
    expect(fit.rms).toBeGreaterThan(0);
    expect(fit.rms).toBeLessThan(1);
    expect(fitQuadratic([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toBeNull();
    expect(fitQuadratic([{ x: 1, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 2 }])).toBeNull();
    expect(fitQuadratic([{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 2 }])).toBeNull();
    // 一次函数也能用二次拟合接住（二次项为 0）
    const line = fitQuadratic([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }])!;
    expect(line.a).toBeCloseTo(0, 9);
    expect(line.b).toBeCloseTo(1, 9);
    expect(line.c).toBeCloseTo(0, 9);
  });

  it('直线与二次函数的文字写法', () => {
    expect(lineRelation(-1, 0).label).toBe('y = -x');
    expect(lineRelation(0, 3).label).toBe('y = 3');
    // 拟合时截距的浮点噪声（1e-17）当 0，不写成 y = 0.8x - 1.11e-17
    expect(lineRelation(0.8, -1.11022e-17).label).toBe('y = 0.8x');
    expect(quadraticRelation(1, 0, 0).label).toBe('y = x^2');
    expect(quadraticRelation(-1, 2, 0).label).toBe('y = -x^2 + 2x');
  });
});

describe('判断随手画的是直线还是曲线', () => {
  it('直线 → line', () => {
    const points = [0, 1, 2, 3, 4].map((x) => ({ x: x * 10, y: x * 5 + 20 }));
    const out = describePoints(points);
    expect(out.ok ? out.value : out.error.message).toBe('line');
  });

  it('竖直线也算直线', () => {
    const points = [0, 1, 2, 3, 4].map((y) => ({ x: 50, y: y * 10 }));
    const out = describePoints(points);
    expect(out.ok ? out.value : out.error.message).toBe('line');
  });

  it('抛物线弧 → quadratic', () => {
    const points = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((x) => ({ x: x * 10, y: x * x * 4 }));
    const out = describePoints(points);
    expect(out.ok ? out.value : out.error.message).toBe('quadratic');
  });

  it('点太少给错误', () => {
    expect(describePoints([{ x: 0, y: 0 }]).ok).toBe(false);
  });
});
