import { describe, expect, it } from 'vitest';
import type { LayoutNode } from '@inkdown/core';
import {
  applyEdits,
  insertAt,
  leavesOf,
  removeAt,
  replaceAt,
  slotsOf,
  textsOf,
  type EditableToken,
} from '../src/reading.js';

const box = (x: number) => ({ x, y: 0, w: 10, h: 20 });
const token = (text: string, x: number, confidence?: number): EditableToken => ({
  text, bbox: box(x), confidence,
});

const leaf = (text: string, x: number): LayoutNode => ({ kind: 'leaf', text, box: box(x) });
describe('符号序列的增删改', () => {
  const slots = slotsOf([{ text: '1' }, { text: '+' }, { text: '2' }]);

  it('识别结果转成序列时记着来源', () => {
    expect(slots).toEqual([{ text: '1', from: 0 }, { text: '+', from: 1 }, { text: '2', from: 2 }]);
  });

  it('改一个符号，来源不变', () => {
    expect(replaceAt(slots, 1, '×')).toEqual([
      { text: '1', from: 0 }, { text: '×', from: 1 }, { text: '2', from: 2 },
    ]);
  });

  it('越界的下标不改动', () => {
    expect(replaceAt(slots, 5, '×')).toEqual(slots);
    expect(removeAt(slots, -1)).toEqual(slots);
  });

  it('插入的符号没有来源', () => {
    expect(insertAt(slots, 0, '(')).toEqual([
      { text: '(' }, { text: '1', from: 0 }, { text: '+', from: 1 }, { text: '2', from: 2 },
    ]);
    expect(insertAt(slots, 3, ')')).toEqual([
      { text: '1', from: 0 }, { text: '+', from: 1 }, { text: '2', from: 2 }, { text: ')' },
    ]);
  });

  it('删掉一个符号，其余来源不变', () => {
    expect(removeAt(slots, 1)).toEqual([{ text: '1', from: 0 }, { text: '2', from: 2 }]);
  });
});

describe('把修改套回识别结果', () => {
  const tokens = [token('1', 0, 0.9), token('+', 20, 0.8), token('2', 40, 0.95)];
  const base = ['1', '+', '2'];

  it('没有修改时原样返回', () => {
    const { tokens: out, edited } = applyEdits(undefined, tokens, undefined);
    expect(out).toEqual(tokens);
    expect(edited).toBe(false);
  });

  it('改过的符号换文本、去掉置信度，没改的保持原样', () => {
    const { tokens: out, edited } = applyEdits(undefined, tokens, { base, slots: replaceAt(slotsOf(tokens), 1, '-') });
    expect(edited).toBe(true);
    expect(textsOf(out)).toEqual(['1', '-', '2']);
    expect(out[1]!.confidence).toBeUndefined();
    expect(out[1]!.bbox).toEqual(box(20));
    expect(out[0]).toBe(tokens[0]);
    expect(out[2]).toBe(tokens[2]);
  });

  it('插入的符号没有位置信息，原来的符号位置不动', () => {
    const slots = insertAt(insertAt(slotsOf(tokens), 0, '('), 4, ')');
    const { tokens: out } = applyEdits(undefined, tokens, { base, slots });
    expect(textsOf(out)).toEqual(['(', '1', '+', '2', ')']);
    expect(out[0]!.bbox).toEqual({ x: 0, y: 0, w: 0, h: 0 });
    expect(out[4]!.bbox).toEqual({ x: 0, y: 0, w: 0, h: 0 });
    expect(out[1]!.bbox).toEqual(box(0));
    expect(out[2]!.bbox).toEqual(box(20));
    expect(out[3]!.bbox).toEqual(box(40));
  });

  it('删掉的符号不再出现', () => {
    const { tokens: out } = applyEdits(undefined, tokens, { base, slots: removeAt(slotsOf(tokens), 1) });
    expect(textsOf(out)).toEqual(['1', '2']);
    expect(out[1]!.bbox).toEqual(box(40));
  });

  it('识别结果变了就不套用', () => {
    const changed = [token('1', 0), token('×', 20), token('2', 40)];
    const { tokens: out, edited } = applyEdits(undefined, changed, { base, slots: replaceAt(slotsOf(tokens), 1, '-') });
    expect(edited).toBe(false);
    expect(textsOf(out)).toEqual(['1', '×', '2']);
  });

  it('符号个数变了也不套用', () => {
    const edits = { base, slots: replaceAt(slotsOf(tokens), 1, '-') };
    const { tokens: out, edited } = applyEdits(undefined, tokens.slice(0, 2), edits);
    expect(edited).toBe(false);
    expect(textsOf(out)).toEqual(['1', '+']);
  });
});

describe('有结构的行：修改落到结构树的叶子上', () => {
  // 一行分式：分子 1、横杠、分母 2
  const layout: LayoutNode = {
    kind: 'row',
    box: { x: 0, y: 0, w: 100, h: 40 },
    children: [{
      kind: 'stack',
      box: { x: 0, y: 0, w: 100, h: 40 },
      children: [
        { kind: 'row', box: box(0), children: [leaf('1', 0)] },
        { kind: 'leaf', text: '-', box: { x: 0, y: 20, w: 100, h: 2 } },
        { kind: 'row', box: box(0), children: [leaf('2', 0)] },
      ],
    }],
  };
  const tokens = [token('1', 0), token('-', 0), token('2', 0)];

  it('叶子与记号同序', () => {
    expect(leavesOf(layout).map((l) => (l.kind === 'leaf' ? l.text : '?'))).toEqual(['1', '-', '2']);
  });

  it('改分子里的符号，结构树跟着改', () => {
    const { layout: out, tokens: outTokens } = applyEdits(layout, tokens, {
      base: ['1', '-', '2'],
      slots: replaceAt(slotsOf(tokens), 0, '3'),
    });
    expect(out).toBeDefined();
    expect(leavesOf(out!).map((l) => (l.kind === 'leaf' ? l.text : '?'))).toEqual(['3', '-', '2']);
    expect(textsOf(outTokens)).toEqual(['3', '-', '2']);
  });

  it('改分母里的符号，结构树跟着改', () => {
    const { layout: out } = applyEdits(layout, tokens, {
      base: ['1', '-', '2'],
      slots: replaceAt(slotsOf(tokens), 2, '5'),
    });
    expect(leavesOf(out!).map((l) => (l.kind === 'leaf' ? l.text : '?'))).toEqual(['1', '-', '5']);
  });

  it('删掉一个符号，树里那个叶子也没了', () => {
    const { layout: out, tokens: outTokens } = applyEdits(layout, tokens, {
      base: ['1', '-', '2'],
      slots: removeAt(slotsOf(tokens), 2),
    });
    expect(leavesOf(out!).map((l) => (l.kind === 'leaf' ? l.text : '?'))).toEqual(['1', '-']);
    expect(textsOf(outTokens)).toEqual(['1', '-']);
  });

  it('插入的符号也进树里，叶子数与记号数一样', () => {
    const { layout: out, tokens: outTokens } = applyEdits(layout, tokens, {
      base: ['1', '-', '2'],
      slots: insertAt(slotsOf(tokens), 1, '+'),
    });
    expect(textsOf(outTokens)).toEqual(['1', '+', '-', '2']);
    expect(leavesOf(out!).map((l) => (l.kind === 'leaf' ? l.text : '?'))).toEqual(['1', '+', '-', '2']);
  });

  it('分数线被改掉时整条分式作废', () => {
    const { layout: out } = applyEdits(layout, tokens, {
      base: ['1', '-', '2'],
      slots: replaceAt(slotsOf(tokens), 1, '='),
    });
    // 分数线不是可以点的符号，真到不了这一步；
    // 真到了，分式就不成立，整条结构作废
    expect(leavesOf(out!)).toHaveLength(0);
  });
});
