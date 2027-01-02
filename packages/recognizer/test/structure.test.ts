import { describe, expect, it } from 'vitest';
import { buildShapes, detectScripts } from '../src/index.js';
import type { Stroke } from '@inkdown/ink';

const stroke = (id: string, x0: number, y0: number, x1: number, y1: number): Stroke => ({
  id,
  source: 'pen',
  points: [
    { x: x0, y: y0, p: 0.5, t: 0 },
    { x: x1, y: y1, p: 0.5, t: 10 },
  ],
});

/** 一个方框形的数字笔画，够大够方，能当字高。 */
const digit = (id: string, x: number, y: number): Stroke[] => [
  stroke(`${id}-l`, x, y, x, y + 40),
  stroke(`${id}-t`, x, y, x + 20, y),
  stroke(`${id}-r`, x + 20, y, x + 20, y + 40),
  stroke(`${id}-b`, x, y + 40, x + 20, y + 40),
];

describe('上下标的判据', () => {
  const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });

  /** 一个待判的块。 */
  const mark = (
    x: number,
    y: number,
    w: number,
    h: number,
    label = '?',
    strokes: Stroke[] = [],
  ) => ({ box: box(x, y, w, h), label, strokes });

  /** 一行的度量：字高与基线。 */
  const line = (charHeight: number, baseline: number) => ({
    charHeight,
    baseline,
    medianHeight: charHeight,
    xHeight: charHeight,
    top: baseline - charHeight,
    bottom: baseline,
  });

  it('小一号又偏上的块是上标', () => {
    const pairs = detectScripts(
      [mark(0, 0, 20, 40, 'x'), mark(25, 0, 10, 20, '2')],
      line(40, 40),
    );
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.position).toBe('sup');
    expect(pairs[0]!.base).toEqual([0]);
    expect(pairs[0]!.mark).toEqual([1]);
  });

  it('小一号又偏下的块是下标', () => {
    const pairs = detectScripts(
      [mark(0, 0, 20, 40, 'a'), mark(25, 25, 10, 20, '1')],
      line(40, 40),
    );
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.position).toBe('sub');
  });

  it('大小一样只是挨得近，不是上下标', () => {
    const pairs = detectScripts(
      [mark(0, 0, 20, 40, 'x'), mark(25, 0, 20, 40, 'y')],
      line(40, 40),
    );
    expect(pairs).toHaveLength(0);
  });

  it('小数点太小，不是角标', () => {
    const pairs = detectScripts(
      [mark(0, 0, 20, 40, '1'), mark(25, 34, 4, 4, '.')],
      line(40, 40),
    );
    expect(pairs).toHaveLength(0);
  });

  it('等号不是下标', () => {
    // 等号是两条横线：宽而矮，尺寸上落进角标区间，
    // 但它是运算符 —— 两条横线堆在一起，不是一个小字
    const pairs = detectScripts(
      [
        mark(0, 0, 10, 100, '1'),
        mark(20, 40, 30, 16, '=', [
          stroke('eq-top', 20, 40, 50, 40),
          stroke('eq-bottom', 20, 56, 50, 56),
        ]),
      ],
      line(100, 100),
    );
    expect(pairs).toHaveLength(0);
  });

  it('减号不是上标', () => {
    const pairs = detectScripts(
      [
        mark(0, 0, 10, 100, '1'),
        mark(20, 45, 30, 0, '-', [stroke('minus', 20, 45, 50, 45)]),
      ],
      line(100, 100),
    );
    expect(pairs).toHaveLength(0);
  });

  it('上标后面跟普通减号，减号不算进上标', () => {
    // "2³ − 4"：减号跟正文一样高，不是上标的一部分
    const pairs = detectScripts(
      [
        mark(0, 0, 30, 60, '2'),
        mark(34, -5, 18, 26, '3'),
        mark(70, 42, 24, 2, '-', [stroke('minus', 70, 43, 94, 43)]),
        mark(105, 0, 26, 60, '4'),
      ],
      line(60, 60),
    );
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.position).toBe('sup');
    expect(pairs[0]!.base).toEqual([0]);
    expect(pairs[0]!.mark).toEqual([1]);
  });

  it('抬高的减号跟着小数字一起算上标（2⁻¹）', () => {
    const pairs = detectScripts(
      [
        mark(0, 0, 30, 60, '2'),
        mark(36, -2, 16, 2, '-', [stroke('minus', 36, -1, 52, -1)]),
        mark(56, -5, 12, 24, '1'),
      ],
      line(60, 60),
    );
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.position).toBe('sup');
    expect(pairs[0]!.base).toEqual([0]);
    expect(pairs[0]!.mark).toEqual([1, 2]);
  });

  it('基座后面只有一根扁横杠，不是角标', () => {
    const pairs = detectScripts(
      [
        mark(0, 0, 30, 60, '1'),
        mark(36, 42, 24, 2, '-', [stroke('minus', 36, 43, 60, 43)]),
      ],
      line(60, 60),
    );
    expect(pairs).toHaveLength(0);
  });

  it('基座往前吞掉紧挨着的数位', () => {
    // "12³"：基座是 1 与 2 两个数位，不是只有��� 2
    const pairs = detectScripts(
      [
        mark(0, 0, 10, 40, '1'),
        mark(12, 0, 10, 40, '2'),
        mark(28, 0, 10, 20, '3'),
      ],
      line(40, 40),
    );
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.base).toEqual([0, 1]);
    expect(pairs[0]!.mark).toEqual([2]);
  });
});

describe('分式的几何判据', () => {
  it('上下叠着加一条横杠是分式', () => {
    const strokes = [...digit('n', 0, 0), stroke('bar', 0, 50, 40, 50), ...digit('d', 0, 60)];
    const shapes = buildShapes(strokes, 40);
    expect(shapes).toHaveLength(1);
    expect(shapes[0]!.kind).toBe('fraction');
    const f = shapes[0] as Extract<(typeof shapes)[number], { kind: 'fraction' }>;
    expect(f.numerator.strokes.length).toBe(4);
    expect(f.bar.strokes).toHaveLength(1);
    expect(f.denominator.strokes.length).toBe(4);
  });

  it('横排的减号不是分式', () => {
    const strokes = [
      stroke('one', 0, 0, 0, 60),
      stroke('minus', 30, 30, 70, 30),
      stroke('two', 100, 0, 100, 60),
    ];
    const shapes = buildShapes(strokes, 60);
    expect(shapes).toHaveLength(1);
    expect(shapes[0]!.kind).toBe('symbols');
  });

  it('等号的上横线不是分式', () => {
    // 两条横线上下叠着，但上面没有内容 —— 只是一条横线加一条横线
    const strokes = [stroke('top', 0, 20, 40, 20), stroke('bottom', 0, 30, 40, 30)];
    const shapes = buildShapes(strokes, 40);
    expect(shapes).toHaveLength(1);
    expect(shapes[0]!.kind).toBe('symbols');
  });

  it('分式旁边的符号单独成一块', () => {
    const strokes = [
      ...digit('n', 0, 0),
      stroke('bar', 0, 50, 40, 50),
      ...digit('d', 0, 60),
      stroke('plus', 60, 80, 80, 80),
      stroke('plus-v', 70, 60, 70, 100),
    ];
    const shapes = buildShapes(strokes, 40);
    expect(shapes).toHaveLength(2);
    expect(shapes[0]!.kind).toBe('fraction');
    expect(shapes[1]!.kind).toBe('symbols');
  });

  it('顶盖左端挂着钩、下面有内容，是根号', () => {
    // 钩：一笔下去再上来，右端落在顶盖的左端
    const hook: Stroke = {
      id: 'hook',
      source: 'pen',
      points: [
        { x: 0, y: 0, p: 0.5, t: 0 },
        { x: 10, y: 20, p: 0.5, t: 10 },
        { x: 20, y: 0, p: 0.5, t: 20 },
      ],
    };
    const strokes = [
      hook,
      stroke('top', 20, 0, 60, 0),
      stroke('body-l', 30, 10, 30, 50),
      stroke('body-t', 30, 10, 50, 10),
    ];
    const shapes = buildShapes(strokes, 40);
    expect(shapes).toHaveLength(1);
    expect(shapes[0]!.kind).toBe('root');
    const r = shapes[0] as Extract<(typeof shapes)[number], { kind: 'root' }>;
    expect(r.sign.strokes.map((s) => s.id)).toEqual(['hook', 'top']);
    expect(r.body.strokes.map((s) => s.id)).toEqual(['body-l', 'body-t']);
  });

  it('只有一根横线、下面没内容，不是根号', () => {
    const strokes = [stroke('top', 20, 0, 60, 0), stroke('body-l', 30, 10, 30, 50)];
    const shapes = buildShapes(strokes, 40);
    expect(shapes.every((s) => s.kind === 'symbols')).toBe(true);
  });

  it('高个子数字旁边的加号不是根号', () => {
    // 一笔写成的 1 又高又长，加号在它右边：
    // 顶盖左端没有挂着钩，被开方式也没有 —— 只是普通的加号
    const strokes = [
      stroke('one', 0, 0, 20, 260),
      stroke('plus-h', 40, 120, 90, 120),
      stroke('plus-v', 65, 95, 65, 145),
    ];
    const shapes = buildShapes(strokes, 260);
    expect(shapes.every((s) => s.kind === 'symbols')).toBe(true);
  });

  it('穿过顶盖的那一笔不是被开方式', () => {
    // 加号的竖笔穿过横杠：它是被开方式的话，加号就整个被吃掉了
    const strokes = [
      stroke('plus-h', 40, 120, 90, 120),
      stroke('plus-v', 65, 95, 65, 145),
    ];
    const shapes = buildShapes(strokes, 260);
    expect(shapes.every((s) => s.kind === 'symbols')).toBe(true);
  });

  it('空笔画列表没有构造', () => {
    expect(buildShapes([], 40)).toEqual([]);
  });

  it('字高为零时整行当成一块', () => {
    const strokes = [stroke('a', 0, 0, 10, 0)];
    const shapes = buildShapes(strokes, 0);
    expect(shapes).toHaveLength(1);
    expect(shapes[0]!.kind).toBe('symbols');
  });
});
