import { describe, expect, it } from 'vitest';
import { evaluate, formatLayout, formatNumber, hasStructure, parseLayout, type LayoutNode } from '../src/index.js';

const box = (x = 0, y = 0, w = 10, h = 10) => ({ x, y, w, h });

const leaf = (text: string): LayoutNode => ({ kind: 'leaf', text, box: box() });

const row = (children: LayoutNode[]): LayoutNode => ({
  kind: 'row',
  box: box(0, 0, 100, 40),
  children,
});

/** 上下叠着的分式：上、中间的横杠、下。 */
const frac = (numerator: string, denominator: string): LayoutNode => ({
  kind: 'stack',
  box: box(0, 0, 40, 80),
  children: [row([leaf(numerator)]), row([leaf('-')]), row([leaf(denominator)])],
});

const valueOf = (node: LayoutNode): number => {
  const parsed = parseLayout(node);
  if (!parsed.ok) throw new Error(parsed.error.message);
  const evaluated = evaluate(parsed.value);
  if (!evaluated.ok) throw new Error(evaluated.error.message);
  return evaluated.value;
};

describe('结构树求值', () => {
  it('分式按分子除以分母算', () => {
    expect(valueOf(frac('3', '4'))).toBeCloseTo(0.75);
  });

  it('分母是零时算不出来', () => {
    const parsed = parseLayout(frac('1', '0'));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const evaluated = evaluate(parsed.value);
    expect(evaluated.ok).toBe(false);
  });

  it('横排的两个数位并成一个数', () => {
    expect(valueOf(row([leaf('1'), leaf('2')]))).toBe(12);
  });

  it('横排的数位与运算符照常算', () => {
    expect(valueOf(row([leaf('1'), leaf('2'), leaf('+'), leaf('3')]))).toBe(15);
  });

  it('分式与旁边的符号一起算', () => {
    const node: LayoutNode = row([leaf('1'), leaf('+'), frac('1', '2')]);
    expect(valueOf(node)).toBeCloseTo(1.5);
  });

  it('只有横排符号时不算有结构', () => {
    expect(hasStructure(row([leaf('1'), leaf('+'), leaf('2')]))).toBe(false);
  });

  it('有分式时算有结构', () => {
    expect(hasStructure(row([leaf('1'), frac('1', '2')]))).toBe(true);
  });

  it('求值结果照常格式化成小数', () => {
    expect(formatNumber(0.75)).toBe('0.75');
  });

  it('分式写成斜杠，不是减号', () => {
    expect(formatLayout(row([leaf('1'), leaf('+'), frac('3', '4')]))).toBe('1 + 3/4');
  });

  it('横排的式子照常写', () => {
    expect(formatLayout(row([leaf('1'), leaf('2'), leaf('+'), leaf('3')]))).toBe('12 + 3');
  });

  it('根号算成平方根', () => {
    const node: LayoutNode = {
      kind: 'enclose',
      box: box(0, 0, 40, 40),
      body: row([leaf('1'), leaf('6')]),
      mark: 'radical',
    };
    expect(valueOf(node)).toBe(4);
  });

  it('上标当幂', () => {
    const node: LayoutNode = {
      kind: 'script',
      box: box(0, 0, 40, 40),
      base: row([leaf('2')]),
      mark: row([leaf('3')]),
      position: 'sup',
    };
    expect(valueOf(node)).toBe(8);
  });

  it('下标只是标记，不改数值', () => {
    const node: LayoutNode = {
      kind: 'script',
      box: box(0, 0, 40, 40),
      base: row([leaf('7')]),
      mark: row([leaf('1')]),
      position: 'sub',
    };
    expect(valueOf(node)).toBe(7);
  });

  it('根号写出来是根号，不是字母', () => {
    const node: LayoutNode = {
      kind: 'enclose',
      box: box(0, 0, 40, 40),
      body: row([leaf('1'), leaf('6')]),
      mark: 'radical',
    };
    expect(formatLayout(node)).toBe('√16');
  });

  it('上标写出来是幂', () => {
    const node: LayoutNode = {
      kind: 'script',
      box: box(0, 0, 40, 40),
      base: row([leaf('2')]),
      mark: row([leaf('3')]),
      position: 'sup',
    };
    expect(formatLayout(node)).toBe('2^3');
  });

  it('只有一个符号算不出式子', () => {
    const parsed = parseLayout(leaf('3'));
    expect(parsed.ok).toBe(false);
  });
});
