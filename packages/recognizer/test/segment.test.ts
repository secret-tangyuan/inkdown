import { describe, expect, it } from 'vitest';
import { groupStrokesByRows, groupStrokesByX } from '../src/index.js';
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
  it('横向分开的笔画是不同符号', () => {
    const groups = groupStrokesByX([
      stroke('a', 0, 0, 20, 60),
      stroke('b', 90, 0, 110, 60),
    ]);
    expect(groups).toHaveLength(2);
  });

  it('等号的两条横线不会被拆开', () => {
    // 两条横线 x 范围完全相同，只是上下分开
    const groups = groupStrokesByX([
      stroke('top', 0, 0, 40, 0),
      stroke('bottom', 0, 30, 40, 30),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toHaveLength(2);
  });

  it('相交的笔画属于同一个符号', () => {
    // 加号：横竖相交
    const groups = groupStrokesByX([
      stroke('h', 0, 30, 40, 30),
      stroke('v', 20, 0, 20, 60),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toHaveLength(2);
  });

  it('完全垂直的笔画不会被并进左边的符号', () => {
    // 竖线宽度为 0，在 x 投影里不占列：分不出它和邻居之间的间隙，
    // 整个"1 - 1"会被切成"-"和"1"两段
    const groups = groupStrokesByX([
      stroke('one', 0, 0, 0, 60),
      stroke('minus', 30, 30, 70, 30),
      stroke('two', 100, 0, 100, 60),
    ]);
    expect(groups.map((g) => g.map((s) => s.id))).toEqual([['one'], ['minus'], ['two']]);
  });

  it('空笔画列表返回空', () => {
    expect(groupStrokesByX([])).toEqual([]);
  });

  it('只有一个笔画时返回一段', () => {
    const groups = groupStrokesByX([stroke('a', 0, 0, 20, 60)]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toHaveLength(1);
  });

  it('段内按 x 从左到右排列', () => {
    // 笔画传入顺序与 x 顺序相反，结果仍应按 x 排好
    const groups = groupStrokesByX([
      stroke('right', 100, 0, 120, 60),
      stroke('left', 0, 0, 20, 60),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0]![0]!.id).toBe('left');
    expect(groups[1]![0]!.id).toBe('right');
  });

  it('分数线不吞掉上下两边的内容', () => {
    // 分数线上下都有内容，它横跨整列，不能参与 x 投影，
    // 否则分子分母被并进横线那一段
    const groups = groupStrokesByX([
      stroke('num', 30, 0, 40, 20),
      stroke('bar', 25, 30, 45, 30),
      stroke('den', 30, 40, 40, 60),
    ]);
    const ids = groups.map((g) => g.map((s) => s.id));
    expect(ids).toContainEqual(['bar']);
    expect(ids.some((g) => g.includes('bar') && g.length > 1)).toBe(false);
  });

  it('等号的两条横线仍然合为一段', () => {
    // 两条横线都比字高的一半长，但上下对齐成对，是等号不是两根横笔
    const groups = groupStrokesByX([
      stroke('one', 0, 0, 10, 60),
      stroke('eqTop', 30, 20, 80, 20),
      stroke('eqBottom', 30, 36, 80, 36),
      stroke('two', 90, 0, 100, 60),
    ]);
    expect(groups.map((g) => g.map((s) => s.id))).toEqual([
      ['one'],
      ['eqTop', 'eqBottom'],
      ['two'],
    ]);
  });

  it('切分与纸面多大无关', () => {
    // 同一行墨迹放大一千倍，切法必须一样。
    // 判据里的阈值带着像素单位，小尺度的输入会被整行粘成一个符号 ——
    // 实测评测语料里四分之一的样本是这种尺度。
    const ink = [
      stroke('one', 0, 0, 10, 60),
      stroke('two', 90, 0, 100, 60),
      stroke('three', 180, 0, 190, 60),
    ];
    const scaled = ink.map((s) => ({
      ...s,
      points: s.points.map((p) => ({ ...p, x: p.x * 0.001, y: p.y * 0.001 })),
    }));
    expect(groupStrokesByX(scaled).map((g) => g.map((s) => s.id))).toEqual(
      groupStrokesByX(ink).map((g) => g.map((s) => s.id)),
    );
    expect(groupStrokesByX(scaled)).toHaveLength(3);
  });

  it('小尺度的行也切得开', () => {
    // 整行只有七个单位宽，十六个符号挤在里面
    const ink = Array.from({ length: 16 }, (_, i) =>
      stroke(`s${i}`, i * 0.44, 0, i * 0.44 + 0.3, 0.4),
    );
    expect(groupStrokesByX(ink).length).toBeGreaterThan(8);
  });
});

describe('按纵向位置分行', () => {
  it('上下分开的笔画是不同行', () => {
    const rows = groupStrokesByRows([
      stroke('a', 0, 0, 20, 40),
      stroke('b', 0, 200, 20, 240),
    ]);
    expect(rows).toHaveLength(2);
  });

  it('同一行的笔画合并', () => {
    const rows = groupStrokesByRows([
      stroke('a', 0, 0, 20, 40),
      stroke('b', 80, 5, 100, 45),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveLength(2);
  });

  it('等号的两条横线与相邻数字在同一行', () => {
    // 真实算式里等号总与数字同写，字高由数字给出，
    // 等号的两横线虽然在垂直上分开，仍属同一行
    const rows = groupStrokesByRows([
      stroke('one', 0, 0, 8, 100),
      stroke('eqTop', 30, 40, 70, 40),
      stroke('eqBottom', 30, 56, 70, 56),
      stroke('two', 100, 0, 120, 100),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveLength(4);
  });

  it('减号与它左右的数字在同一行', () => {
    // 减号落在数字的字高中线处，垂直上有间隙但仍属同一行
    const rows = groupStrokesByRows([
      stroke('left', 0, 0, 10, 100),
      stroke('minus', 30, 45, 70, 47),
      stroke('right', 90, 0, 100, 100),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveLength(3);
  });

  it('空笔画列表返回空', () => {
    expect(groupStrokesByRows([])).toEqual([]);
  });

  it('单条笔画返回一行', () => {
    const rows = groupStrokesByRows([stroke('a', 0, 0, 20, 40)]);
    expect(rows).toHaveLength(1);
  });

  it('一根高个子笔画不会把整页的行合并放宽', () => {
    // 根号钩子这类笔画高是字高的两倍，拿它当基准会把行合并的门槛抬高一倍，
    // 上下两行数字之间的正常间隙也会被当成同一行
    const rows = groupStrokesByRows([
      stroke('a', 0, 0, 20, 60),
      stroke('b', 0, 85, 20, 145),
      stroke('tall', 500, 200, 520, 320),
    ]);
    expect(rows).toHaveLength(3);
  });
});
