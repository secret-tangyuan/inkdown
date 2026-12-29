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
});
