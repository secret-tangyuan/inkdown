import { describe, expect, it } from 'vitest';
import { columnAdd, columnCompute, columnSubtract } from '../src/index.js';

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
});
