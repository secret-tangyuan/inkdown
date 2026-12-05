import { describe, expect, it } from 'vitest';
import {
  applyEdits,
  insertAt,
  removeAt,
  replaceAt,
  slotsOf,
  textsOf,
  type EditableToken,
} from '../src/edit';

const box = (x: number) => ({ x, y: 0, w: 10, h: 20 });
const token = (text: string, x: number, confidence?: number): EditableToken => ({
  text, bbox: box(x), confidence,
});

describe('符号序列的增删改', () => {
  const slots = slotsOf([{ text: '1' }, { text: '+' }, { text: '2' }]);

  it('识别结果转成序列时记着来源', () => {
    expect(slots).toEqual([{ text: '1', from: 0 }, { text: '+', from: 1 }, { text: '2', from: 2 }]);
  });

  it('改一个符号，来源不变', () => {
    expect(replaceAt(slots, 1, 'x')).toEqual([
      { text: '1', from: 0 }, { text: 'x', from: 1 }, { text: '2', from: 2 },
    ]);
  });

  it('越界的下标不改动', () => {
    expect(replaceAt(slots, 5, 'x')).toEqual(slots);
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
    const { tokens: out, edited } = applyEdits(tokens, undefined);
    expect(out).toEqual(tokens);
    expect(edited).toBe(false);
  });

  it('改过的符号换文本、去掉置信度，没改的保持原样', () => {
    const { tokens: out, edited } = applyEdits(tokens, { base, slots: replaceAt(slotsOf(tokens), 1, '-') });
    expect(edited).toBe(true);
    expect(textsOf(out)).toEqual(['1', '-', '2']);
    expect(out[1]!.confidence).toBeUndefined();
    expect(out[1]!.bbox).toEqual(box(20));
    expect(out[0]).toBe(tokens[0]);
    expect(out[2]).toBe(tokens[2]);
  });

  it('插入的符号没有位置信息，原来的符号位置不动', () => {
    const slots = insertAt(insertAt(slotsOf(tokens), 0, '('), 4, ')');
    const { tokens: out } = applyEdits(tokens, { base, slots });
    expect(textsOf(out)).toEqual(['(', '1', '+', '2', ')']);
    expect(out[0]!.bbox).toEqual({ x: 0, y: 0, w: 0, h: 0 });
    expect(out[4]!.bbox).toEqual({ x: 0, y: 0, w: 0, h: 0 });
    expect(out[1]!.bbox).toEqual(box(0));
    expect(out[2]!.bbox).toEqual(box(20));
    expect(out[3]!.bbox).toEqual(box(40));
  });

  it('删掉的符号不再出现', () => {
    const { tokens: out } = applyEdits(tokens, { base, slots: removeAt(slotsOf(tokens), 1) });
    expect(textsOf(out)).toEqual(['1', '2']);
    expect(out[1]!.bbox).toEqual(box(40));
  });

  it('识别结果变了就不套用', () => {
    const changed = [token('1', 0), token('x', 20), token('2', 40)];
    const { tokens: out, edited } = applyEdits(changed, { base, slots: replaceAt(slotsOf(tokens), 1, '-') });
    expect(edited).toBe(false);
    expect(textsOf(out)).toEqual(['1', 'x', '2']);
  });

  it('符号个数变了也不套用', () => {
    const edits = { base, slots: replaceAt(slotsOf(tokens), 1, '-') };
    const { tokens: out, edited } = applyEdits(tokens.slice(0, 2), edits);
    expect(edited).toBe(false);
    expect(textsOf(out)).toEqual(['1', '+']);
  });
});
