import { describe, expect, it } from 'vitest';
import {
  describePoints,
  fitLine,
  fitQuadratic,
  lineRelation,
  parse,
  parseRelation,
  quadraticRelation,
  sampleRelation,
  type Lexeme,
} from '../src/index.js';

const lex = (text: string): Lexeme[] =>
  text.split(' ').filter(Boolean).map((t) => ({ text: t, confidence: 1 }));

function parsed(text: string) {
  const out = parse(lex(text));
  if (!out.ok) throw new Error(`解析失败: ${out.error.message}`);
  return out.value;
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
    expect(sampleRelation(rel!, -1, 1, 2).map((p) => p.y)).toEqual([-1, 1, 3]);
  });

  it('x = 2 y 是 x 关于 y 的解析式，采样时 y 是自变量', () => {
    const rel = parseRelation(parsed('x = 2 y'));
    expect(rel?.kind).toBe('x-of-y');
    expect(sampleRelation(rel!, 0, 2, 2).map((p) => p.x)).toEqual([0, 2, 4]);
  });

  it('y = x + y、含两个未知量的式子、算式都不是解析式；x = 2 是竖直线', () => {
    expect(parseRelation(parsed('y = x + y'))).toBeNull();
    expect(parseRelation(parsed('x + y = 3'))).toBeNull();
    expect(parseRelation(parsed('2 + 3'))).toBeNull();
    const vertical = parseRelation(parsed('x = 2'));
    expect(vertical?.kind).toBe('x-of-y');
    expect(sampleRelation(vertical!, -1, 1, 2).map((p) => p.x)).toEqual([2, 2, 2]);
  });
});

describe('采样', () => {
  it('y = x^2 在 [-2, 2] 上取点对称', () => {
    const rel = parseRelation(parsed('y = x ^ 2'))!;
    const pts = sampleRelation(rel, -2, 2, 4);
    expect(pts).toHaveLength(5);
    expect(pts.map((p) => p.x)).toEqual([-2, -1, 0, 1, 2]);
    expect(pts.map((p) => p.y)).toEqual([4, 1, 0, 1, 4]);
  });

  it('算不出的地方（除零）跳过', () => {
    const rel = parseRelation(parsed('y = 1 / x'))!;
    const pts = sampleRelation(rel, -1, 1, 2);
    // x = 0 时 1/0 不是有限数，跳过
    expect(pts.some((p) => p.x === 0)).toBe(false);
    expect(pts.length).toBeGreaterThan(0);
  });
});

describe('拟合', () => {
  it('直线上的点还原成 y = 2x + 1', () => {
    const points = [-2, -1, 0, 1, 2].map((x) => ({ x, y: 2 * x + 1 }));
    const fit = fitLine(points);
    expect(fit).not.toBeNull();
    expect(fit!.a).toBeCloseTo(2, 6);
    expect(fit!.b).toBeCloseTo(1, 6);
    const { relation, label } = lineRelation(fit!.a, fit!.b);
    expect(label).toBe('y = 2x + 1');
    expect(parseRelation({ kind: 'equation', left: { kind: 'variable', name: 'y' }, right: relation.expr })?.kind).toBe('y-of-x');
  });

  it('略带噪声的直线仍拟合得接近', () => {
    const points = [
      { x: 0, y: 0.2 },
      { x: 1, y: 2.1 },
      { x: 2, y: 3.8 },
      { x: 3, y: 6.3 },
      { x: 4, y: 7.9 },
    ];
    const fit = fitLine(points)!;
    expect(fit.a).toBeCloseTo(2, 1);
    expect(fit.b).toBeCloseTo(0.1, 1);
  });

  it('竖直线上没有 y = ax + b 可拟合，返回 null', () => {
    expect(fitLine([{ x: 1, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 2 }])).toBeNull();
  });

  it('抛物线上的点还原成二次函数', () => {
    const points = [-3, -2, -1, 0, 1, 2, 3].map((x) => ({ x, y: 0.5 * x * x - x + 2 }));
    const fit = fitQuadratic(points);
    expect(fit).not.toBeNull();
    expect(fit!.a).toBeCloseTo(0.5, 5);
    expect(fit!.b).toBeCloseTo(-1, 5);
    expect(fit!.c).toBeCloseTo(2, 5);
    const { label } = quadraticRelation(fit!.a, fit!.b, fit!.c);
    expect(label).toBe('y = 0.5x^2 - x + 2');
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

  it('抛物线弧 → quadratic', () => {
    const points = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((x) => ({ x: x * 10, y: x * x * 4 }));
    const out = describePoints(points);
    expect(out.ok ? out.value : out.error.message).toBe('quadratic');
  });

  it('点太少给错误', () => {
    expect(describePoints([{ x: 0, y: 0 }]).ok).toBe(false);
  });
});
