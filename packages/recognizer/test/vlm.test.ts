import { describe, expect, it } from 'vitest';
import { toInternalSymbol } from '../src/symbols.js';
import { interpreterTools, readAnswer, tokenize } from '../src/vlm/backend.js';

const texts = (raw: string) => tokenize(raw).map((t) => t.text);

describe('多模态输出的符号切分', () => {
  it('乘号命令要能识别', () => {
    // LaTeX 命令里的 \t 在 JS 里是制表符，键写错会让乘号整条消失
    expect(texts('12 \\times 22')).toEqual(['12', '×', '22']);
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
    expect(toInternalSymbol('\\times')).toBe('×');
    expect(toInternalSymbol('\\div')).toBe('/');
    // 有歧义的写法不收：认出来就该让整行重算，而不是悄悄当成加号
    expect(toInternalSymbol('\\pm')).toBe('\\pm');
    expect(toInternalSymbol('1')).toBe('1');
  });

  it('点乘视作乘号', () => {
    expect(texts('3 \\cdot 4')).toEqual(['3', '×', '4']);
  });

  it('普通符号原样保留', () => {
    expect(texts('1 + 2 = 3')).toEqual(['1', '+', '2', '=', '3']);
    expect(texts('2.5')).toEqual(['2.5']);
  });

  it('不带空格的紧凑写法也要切全', () => {
    // 提示词没要求模型用空格分开符号
    expect(texts('1+2=3')).toEqual(['1', '+', '2', '=', '3']);
    expect(texts('12\\times22')).toEqual(['12', '×', '22']);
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

describe('模型挑解释器', () => {
  it('工具调用的名字就是解释器，参数里带着式子', () => {
    const answer = readAnswer({
      content: '',
      tool_calls: [{
        function: {
          name: 'equation',
          arguments: JSON.stringify({ latex: '2x = 6' }),
        },
      }],
    });
    expect(answer.kind).toBe('equation');
    expect(answer.latex).toBe('2x = 6');
  });

  it('参数是一段文本时也认得出版本', () => {
    const answer = readAnswer({
      content: '',
      tool_calls: [{ function: { name: 'evaluate', arguments: '{latex: "1 + 2"}' } }],
    });
    expect(answer.kind).toBe('evaluate');
    expect(answer.latex).toBe('1 + 2');
  });

  it('不认识的名字不采纳', () => {
    const answer = readAnswer({
      content: '1 + 2',
      tool_calls: [{ function: { name: 'make_coffee', arguments: '{}' } }],
    });
    expect(answer.kind).toBeUndefined();
  });

  it('文字里的标记也能读出来', () => {
    const answer = readAnswer({ content: '<latex>2x = 6</latex> <kind>equation</kind>' });
    expect(answer.kind).toBe('equation');
    expect(answer.latex).toBe('2x = 6');
    // 标记里的字母不能变成符号
    expect(tokenize(answer.content).map((t) => t.text)).toEqual([]);
  });

  it('没有工具也没有标记时只取式子', () => {
    const answer = readAnswer({ content: '1 + 2 = 3' });
    expect(answer.kind).toBeUndefined();
    expect(answer.latex).toBeUndefined();
    expect(tokenize(answer.content).map((t) => t.text)).toEqual(['1', '+', '2', '=', '3']);
  });

  it('工具就是 core 的六个解释器', () => {
    const tools = interpreterTools() as { function: { name: string } }[];
    expect(tools.map((t) => t.function.name).sort()).toEqual(
      ['assignment', 'equation', 'evaluate', 'identity', 'inequality', 'solution-set'],
    );
  });
});
