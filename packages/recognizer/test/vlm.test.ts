import { describe, expect, it } from 'vitest';
import { toInternalSymbol } from '../src/symbols.js';
import { tokenize } from '../src/vlm/backend.js';

const texts = (raw: string) => tokenize(raw).map((t) => t.text);

describe('多模态输出的符号切分', () => {
  it('乘号命令要能识别', () => {
    // LaTeX 命令里的 \t 在 JS 里是制表符，键写错会让乘号整条消失
    expect(texts('12 \\times 22')).toEqual(['12', 'x', '22']);
  });

  it('除号命令要能识别', () => {
    expect(texts('24 \\div 6')).toEqual(['24', '/', '6']);
  });

  it('左右括号不产生多余符号', () => {
    expect(texts('\\left( 1 + 2 \\right)')).toEqual(['(', '1', '+', '2', ')']);
  });

  it('方括号与花括号都算分组用的括号', () => {
    expect(texts('\\{ 1 \\}')).toEqual(['(', '1', ')']);
    expect(texts('[ 1 + 2 ]')).toEqual(['(', '1', '+', '2', ')']);
    expect(texts('(1+2)')).toEqual(['(', '1', '+', '2', ')']);
  });

  it('端侧词表里的标签与多模态用同一张映射表', () => {
    // 端侧模型把方括号"认对了"，但求值层不认方括号，整行就作废了
    expect(toInternalSymbol('[')).toBe('(');
    expect(toInternalSymbol(']')).toBe(')');
    expect(toInternalSymbol('\\{')).toBe('(');
    expect(toInternalSymbol('\\}')).toBe(')');
    expect(toInternalSymbol('\\times')).toBe('x');
    expect(toInternalSymbol('\\div')).toBe('/');
    // 有歧义的写法不收：认出来就该让整行重算，而不是悄悄当成加号
    expect(toInternalSymbol('\\pm')).toBe('\\pm');
    expect(toInternalSymbol('1')).toBe('1');
  });

  it('点乘视作乘号', () => {
    expect(texts('3 \\cdot 4')).toEqual(['3', 'x', '4']);
  });

  it('普通符号原样保留', () => {
    expect(texts('1 + 2 = 3')).toEqual(['1', '+', '2', '=', '3']);
    expect(texts('2.5')).toEqual(['2.5']);
  });

  it('不带空格的紧凑写法也要切全', () => {
    // 提示词没要求模型用空格分开符号
    expect(texts('1+2=3')).toEqual(['1', '+', '2', '=', '3']);
    expect(texts('12\\times22')).toEqual(['12', 'x', '22']);
    expect(texts('\\left(1+2\\right)')).toEqual(['(', '1', '+', '2', ')']);
  });

  it('去掉代码块标记', () => {
    expect(texts('```latex\n1 + 2\n```')).toEqual(['1', '+', '2']);
  });

  it('无法识别的内容不产生符号', () => {
    expect(texts('\\sqrt')).toEqual([]);
    expect(texts('')).toEqual([]);
  });
});
