import { describe, expect, it } from 'vitest';
import { hookPath, layoutInstructions, linePath, type LayoutNode } from '../src/index.js';

const box = (x = 0, y = 0, w = 10, h = 10) => ({ x, y, w, h });
const leaf = (text: string): LayoutNode => ({ kind: 'leaf', text, box: box() });
const row = (children: LayoutNode[]): LayoutNode => ({ kind: 'row', box: box(0, 0, 100, 40), children });

describe('结构树的绘制指令', () => {
  it('一行横排的符号按顺序出字形', () => {
    const out = layoutInstructions(row([leaf('1'), leaf('+'), leaf('2')]));
    expect(out.map((i) => i.kind)).toEqual(['glyph', 'glyph', 'glyph']);
    expect(out.map((i) => (i.kind === 'glyph' ? i.text : ''))).toEqual(['1', '+', '2']);
    expect(out.map((i) => (i.kind === 'glyph' ? i.index : -1))).toEqual([0, 1, 2]);
  });

  it('分式的中间画成横杠，不是减号', () => {
    const frac: LayoutNode = {
      kind: 'stack',
      box: box(0, 0, 40, 80),
      children: [row([leaf('3')]), leaf('-'), row([leaf('4')])],
    };
    const out = layoutInstructions(frac);
    expect(out.map((i) => i.kind)).toEqual(['glyph', 'line', 'glyph']);
    expect(out[1]!.kind === 'line' && out[1]!.box).toEqual(box());
  });

  it('上下标：基座在前，角标在后', () => {
    const script: LayoutNode = {
      kind: 'script',
      box: box(0, 0, 40, 40),
      base: row([leaf('2')]),
      mark: row([leaf('3')]),
      position: 'sup',
    };
    const out = layoutInstructions(script);
    expect(out.map((i) => i.kind)).toEqual(['glyph', 'glyph']);
    expect(out.map((i) => (i.kind === 'glyph' ? i.text : ''))).toEqual(['2', '3']);
  });

  it('根号：顶盖与钩都在内容前面', () => {
    const radical: LayoutNode = {
      kind: 'enclose',
      box: box(0, 0, 60, 40),
      body: row([leaf('1'), leaf('6')]),
      mark: 'radical',
      over: box(0, 0, 60, 30),
    };
    const out = layoutInstructions(radical);
    expect(out.map((i) => i.kind)).toEqual(['line', 'hook', 'glyph', 'glyph']);
  });

  it('横线照原框画，不缩放', () => {
    expect(linePath({ x: 10, y: 20, w: 30, h: 0 })).toEqual([[10, 20], [40, 20]]);
  });

  it('根号的钩：下来到底再上去到顶盖', () => {
    const path = hookPath({ x: 0, y: 0, w: 20, h: 30 });
    expect(path).toHaveLength(3);
    expect(path[2]![1]).toBe(0);
    expect(path[1]![1]).toBe(30);
  });
});
