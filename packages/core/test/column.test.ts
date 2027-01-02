import { describe, expect, it } from 'vitest';
import { columnAdd, columnCompute, columnDivide, columnMultiply, columnSteps, columnSubtract } from '../src/index.js';

describe('竖式的列运算', () => {
  it('相加按列进位', () => {
    expect(columnAdd('47', '35')).toBe('82');
  });

  it('相加有进位', () => {
    expect(columnAdd('99', '1')).toBe('100');
  });

  it('位数不同也能对齐', () => {
    expect(columnAdd('7', '35')).toBe('42');
  });

  it('相减按列借位', () => {
    expect(columnSubtract('52', '38')).toBe('14');
  });

  it('不够减时结果是负数', () => {
    expect(columnSubtract('38', '52')).toBe('-14');
  });

  it('相减正好归零', () => {
    expect(columnSubtract('50', '50')).toBe('0');
  });

  it('前导零去掉', () => {
    expect(columnAdd('007', '1')).toBe('8');
  });

  it('不是数字就不算', () => {
    expect(columnAdd('4a', '1')).toBe('');
    expect(columnSubtract('', '1')).toBe('');
  });

  it('按运算符选加减', () => {
    expect(columnCompute('+', '47', '35')).toBe('82');
    expect(columnCompute('-', '52', '38')).toBe('14');
  });

  it('相乘按位算再进位', () => {
    expect(columnMultiply('12', '3')).toBe('36');
    expect(columnMultiply('12', '34')).toBe('408');
    expect(columnMultiply('0', '99')).toBe('0');
    expect(columnMultiply('123456789', '9')).toBe('1111111101');
  });

  it('相除给出商与余数', () => {
    expect(columnDivide('36', '3')).toEqual({ quotient: '12', remainder: '0' });
    expect(columnDivide('37', '5')).toEqual({ quotient: '7', remainder: '2' });
    expect(columnDivide('1', '0')).toBeNull();
    expect(columnDivide('7', '10')).toEqual({ quotient: '0', remainder: '7' });
  });

  it('按运算符选乘除', () => {
    expect(columnCompute('×', '12', '3')).toBe('36');
    expect(columnCompute('÷', '36', '3')).toBe('12');
    expect(columnCompute('÷', '37', '5')).toBe('7 余 2');
    expect(columnCompute('÷', '37', '0')).toBe('');
  });

  it('乘法竖式的过程：逐位部分积再相加', () => {
    expect(columnSteps('×', '12', '3')).toEqual(['12 × 3 = 36']);
    expect(columnSteps('×', '12', '34')).toEqual([
      '12 × 4 = 48',
      '12 × 30 = 360',
      '48 + 360 = 408',
    ]);
  });

  it('除法竖式的过程：从最高位一位一位除', () => {
    expect(columnSteps('÷', '36', '3')).toEqual([
      '3 ÷ 3 = 1 余 0',
      '6 ÷ 3 = 2 余 0',
    ]);
    expect(columnSteps('÷', '736', '3')).toEqual([
      '7 ÷ 3 = 2 余 1',
      '13 ÷ 3 = 4 余 1',
      '16 ÷ 3 = 5 余 1',
    ]);
  });

  it('加法竖式的过程：个位起逐列相加，满十进一', () => {
    expect(columnSteps('+', '47', '35')).toEqual([
      '7 + 5 = 12，进 1',
      '4 + 3 + 1 = 8',
    ]);
    expect(columnSteps('+', '999', '1')).toEqual([
      '9 + 1 = 10，进 1',
      '9 + 0 + 1 = 10，进 1',
      '9 + 0 + 1 = 10，进 1',
      '最高位进 1',
    ]);
  });

  it('减法竖式的过程：个位起逐列相减，不够减向前一位借 1', () => {
    expect(columnSteps('-', '52', '38')).toEqual([
      '12 − 8 = 4，借 1',
      '5 − 1 − 3 = 1',
    ]);
    expect(columnSteps('-', '1000', '1')).toEqual([
      '10 − 1 = 9，借 1',
      '10 − 1 − 0 = 9，借 1',
      '10 − 1 − 0 = 9，借 1',
      '1 − 1 − 0 = 0',
    ]);
    // 被减数小于减数时不做负数竖式过程
    expect(columnSteps('-', '38', '52')).toEqual([]);
  });

  it('除法竖式的过程：商的前导 0 不写，整条商为 0 时写一条', () => {
    expect(columnSteps('÷', '125', '5')).toEqual([
      '12 ÷ 5 = 2 余 2',
      '25 ÷ 5 = 5 余 0',
    ]);
    expect(columnSteps('÷', '7', '2')).toEqual(['7 ÷ 2 = 3 余 1']);
    expect(columnSteps('÷', '2', '3')).toEqual(['2 ÷ 3 = 0 余 2']);
  });

  it('除数为 0 或不是非负整数时没有过程', () => {
    expect(columnSteps('÷', '36', '0')).toEqual([]);
    expect(columnSteps('+', '-1', '2')).toEqual([]);
    expect(columnSteps('-', '1.5', '1')).toEqual([]);
    expect(columnSteps('×', '1a', '2')).toEqual([]);
  });

  it('超过 2^53 的大数也有逐列过程，不丢精度', () => {
    // 9007199254740993 = 2^53 + 1，转成 Number 会变成 9007199254740992
    expect(columnSteps('+', '9007199254740993', '1')).toEqual([
      '3 + 1 = 4',
      '9 + 0 = 9',
      '9 + 0 = 9',
      '0 + 0 = 0',
      '4 + 0 = 4',
      '7 + 0 = 7',
      '4 + 0 = 4',
      '5 + 0 = 5',
      '2 + 0 = 2',
      '9 + 0 = 9',
      '9 + 0 = 9',
      '1 + 0 = 1',
      '7 + 0 = 7',
      '0 + 0 = 0',
      '0 + 0 = 0',
      '9 + 0 = 9',
    ]);
    expect(columnSteps('-', '9007199254740993', '1')).toEqual([
      '3 − 1 = 2',
      '9 − 0 = 9',
      '9 − 0 = 9',
      '0 − 0 = 0',
      '4 − 0 = 4',
      '7 − 0 = 7',
      '4 − 0 = 4',
      '5 − 0 = 5',
      '2 − 0 = 2',
      '9 − 0 = 9',
      '9 − 0 = 9',
      '1 − 0 = 1',
      '7 − 0 = 7',
      '0 − 0 = 0',
      '0 − 0 = 0',
      '9 − 0 = 9',
    ]);
    expect(columnSteps('×', '9007199254740993', '3')).toEqual([
      '9007199254740993 × 3 = 27021597764222979',
    ]);
    expect(columnSteps('÷', '9007199254740993', '7')).toEqual([
      '9 ÷ 7 = 1 余 2',
      '20 ÷ 7 = 2 余 6',
      '60 ÷ 7 = 8 余 4',
      '47 ÷ 7 = 6 余 5',
      '51 ÷ 7 = 7 余 2',
      '29 ÷ 7 = 4 余 1',
      '19 ÷ 7 = 2 余 5',
      '52 ÷ 7 = 7 余 3',
      '35 ÷ 7 = 5 余 0',
      '4 ÷ 7 = 0 余 4',
      '47 ÷ 7 = 6 余 5',
      '54 ÷ 7 = 7 余 5',
      '50 ÷ 7 = 7 余 1',
      '19 ÷ 7 = 2 余 5',
      '59 ÷ 7 = 8 余 3',
      '33 ÷ 7 = 4 余 5',
    ]);
  });
});
