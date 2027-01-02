import { describe, expect, it } from 'vitest';
import {
  copyAttaches,
  findSourceRow,
  hitNote,
  layoutCopyTokens,
  tokenizeCopy,
  type NoteCopy,
  type NoteMark,
} from '../src/notes';
import type { Box } from '@inkdown/ink';

const box = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h });

describe('tokenizeCopy', () => {
  it('纯数字与小数切成一个原子', () => {
    expect(tokenizeCopy('2')).toEqual(['2']);
    expect(tokenizeCopy('1.41421356237')).toEqual(['1.41421356237']);
    expect(tokenizeCopy('-0.988')).toEqual(['-', '0.988']);
  });

  it('度号、圆周率与运算符各算一个记号', () => {
    expect(tokenizeCopy('30°')).toEqual(['30', '°']);
    expect(tokenizeCopy('π/2')).toEqual(['π', '/', '2']);
    expect(tokenizeCopy('2+3×4')).toEqual(['2', '+', '3', '×', '4']);
  });

  it('循环小数的组合点跟着数字走', () => {
    expect(tokenizeCopy('0.3\u0307')).toEqual(['0.3\u0307']);
  });

  it('函数调用也算能参与计算的式子', () => {
    expect(tokenizeCopy('sqrt(2)')).toEqual(['s', 'q', 'r', 't', '(', '2', ')']);
  });

  it('带等号、解集、未知量的文本不参与计算', () => {
    expect(tokenizeCopy('x=2,y=1')).toBeNull();
    expect(tokenizeCopy('x1=2,x2=-2')).toBeNull();
    expect(tokenizeCopy('x')).toBeNull();
    expect(tokenizeCopy('x+1')).toBeNull();
  });

  it('看不懂的记号与空文本返回 null', () => {
    expect(tokenizeCopy('2 余 1')).toBeNull();
    expect(tokenizeCopy('∞')).toBeNull();
    expect(tokenizeCopy('')).toBeNull();
    expect(tokenizeCopy('   ')).toBeNull();
  });
});

describe('copyAttaches', () => {
  const row = box(100, 0, 100, 40);

  it('在行左侧、垂直对得上、间隙合适时能挂上去', () => {
    expect(copyAttaches(box(10, 5, 60, 30), row)).toBe(true);
  });

  it('垂直重叠至少占较矮那个的一半', () => {
    // 重叠正好 10 = min(20, 40) / 2
    expect(copyAttaches(box(10, 30, 60, 20), row)).toBe(true);
    // 重叠 9.9，低了一点点
    expect(copyAttaches(box(10, 30.1, 60, 20), row)).toBe(false);
  });

  it('间隙下限跟着副本宽度缩小，上限跟着行高走', () => {
    // width = 100：gap 下限 = min(8, 25) = 8
    expect(copyAttaches(box(-8, 5, 100, 30), row)).toBe(true); // gap = 8
    expect(copyAttaches(box(-7.9, 5, 100, 30), row)).toBe(false); // gap = 7.9

    // width = 20：gap 下限 = min(8, 5) = 5
    expect(copyAttaches(box(75, 5, 20, 30), row)).toBe(true); // gap = 5
    expect(copyAttaches(box(75.1, 5, 20, 30), row)).toBe(false); // gap = 4.9

    // row.h = 40：gap 上限 = max(80, 72) = 80
    expect(copyAttaches(box(20, 5, 0, 30), row)).toBe(true); // gap = 80
    expect(copyAttaches(box(19.9, 5, 0, 30), row)).toBe(false); // gap = 80.1

    // row.h = 100：gap 上限 = max(80, 180) = 180
    const tall = box(200, 0, 100, 100);
    expect(copyAttaches(box(20, 5, 0, 30), tall)).toBe(true); // gap = 180
    expect(copyAttaches(box(19.9, 5, 0, 30), tall)).toBe(false); // gap = 180.1
  });

  it('副本在行右边或与行重叠时不能挂', () => {
    expect(copyAttaches(box(200, 5, 60, 30), row)).toBe(false);
    expect(copyAttaches(box(60, 5, 60, 30), row)).toBe(false); // gap = -20
  });
});

describe('layoutCopyTokens', () => {
  it('按自然宽度把整块宽度分成几个记号', () => {
    const rect = box(100, 20, 90, 30);
    const boxes = layoutCopyTokens(['1', '+', '2'], rect, () => 10);
    expect(boxes).toEqual([box(100, 20, 30, 30), box(130, 20, 30, 30), box(160, 20, 30, 30)]);
  });

  it('宽度按自然宽度等比分配', () => {
    const rect = box(0, 0, 40, 10);
    const widths: Record<string, number> = { a: 5, b: 15 };
    const boxes = layoutCopyTokens(['a', 'b'], rect, (t) => widths[t] ?? 0);
    expect(boxes[0]).toEqual(box(0, 0, 10, 10));
    expect(boxes[1]).toEqual(box(10, 0, 30, 10));
  });

  it('没有记号返回空数组', () => {
    expect(layoutCopyTokens([], box(0, 0, 40, 10), () => 5)).toEqual([]);
  });

  it('量不出宽度时平均分，不产生 NaN', () => {
    const boxes = layoutCopyTokens(['a', 'b', 'c'], box(0, 0, 60, 10), () => 0);
    expect(boxes).toEqual([box(0, 0, 20, 10), box(20, 0, 20, 10), box(40, 0, 20, 10)]);
  });
});

describe('findSourceRow', () => {
  const rows = [
    { box: box(0, 0, 100, 40) },
    { box: box(100, 0, 100, 40) },
    { box: box(0, 60, 100, 40) },
  ];

  it('找回位置重合的那一行', () => {
    expect(findSourceRow(box(0, 0, 100, 40), rows)).toBe(0);
    expect(findSourceRow(box(100, 0, 100, 40), rows)).toBe(1);
    expect(findSourceRow(box(10, 65, 80, 30), rows)).toBe(2);
  });

  it('交集占原来位置不到三成不算同一行', () => {
    // 与第一行重叠 20 × 30 = 600，只占 100 × 30 = 3000 的两成
    expect(findSourceRow(box(80, 30, 100, 30), rows)).toBe(-1);
  });

  it('多行都够三成时取交集最大的', () => {
    // source 100×100：与第一行重叠 4000，与第二行重叠 7000，都过三成的门槛
    const first = box(0, 0, 100, 40);
    const second = box(0, 30, 100, 70);
    expect(findSourceRow(box(0, 0, 100, 100), [{ box: first }, { box: second }])).toBe(1);
    expect(findSourceRow(box(0, 0, 100, 100), [{ box: second }, { box: first }])).toBe(0);
  });

  it('没有行、或原来位置没有面积时返回 -1', () => {
    expect(findSourceRow(box(0, 0, 10, 10), [])).toBe(-1);
    expect(findSourceRow(box(0, 0, 0, 10), rows)).toBe(-1);
  });
});

describe('hitNote', () => {
  const marks: NoteMark[] = [
    { id: 'm1', kind: 'circle', rect: box(100, 100, 80, 40), text: '2', source: box(100, 100, 80, 40) },
  ];
  const copies: NoteCopy[] = [
    {
      id: 'c1',
      markId: 'm1',
      text: '2',
      rect: box(0, 100, 50, 30),
      arrow: { from: { x: 50, y: 115 }, to: { x: 100, y: 120 } },
    },
  ];

  it('点在标记矩形内命中标记', () => {
    expect(hitNote(marks, copies, { x: 140, y: 120 }, 10)).toEqual({ kind: 'mark', id: 'm1' });
  });

  it('点在矩形外但落在命中半径内也算', () => {
    expect(hitNote(marks, copies, { x: 190, y: 150 }, 10)).toEqual({ kind: 'mark', id: 'm1' });
    expect(hitNote(marks, copies, { x: 190.1, y: 150 }, 10)).toBeNull();
  });

  it('点在副本矩形内或箭头上命中副本', () => {
    expect(hitNote(marks, copies, { x: 25, y: 115 }, 5)).toEqual({ kind: 'copy', id: 'c1' });
    // 箭头中点 (75, 117.5)，不在任何矩形里
    expect(hitNote(marks, copies, { x: 75, y: 117.5 }, 0)).toEqual({ kind: 'copy', id: 'c1' });
    expect(hitNote(marks, copies, { x: 75, y: 130 }, 5)).toBeNull();
  });

  it('点空白返回 null', () => {
    expect(hitNote(marks, copies, { x: 500, y: 500 }, 24)).toBeNull();
    expect(hitNote([], [], { x: 0, y: 0 }, 10)).toBeNull();
  });
});
