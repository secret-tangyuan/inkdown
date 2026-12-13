import { describe, expect, it } from 'vitest';
import { lex, parse, type Lexeme } from '../src/index.js';

const src = (text: string): Lexeme[] =>
  text.split(' ').filter(Boolean).map((t) => ({ text: t, confidence: 1 }));

/** 出错时 span 指回第几个**来源**符号（不是第几个词素组）。 */
function spanOf(text: string): [number, number] | undefined {
  const parsed = parse(src(text));
  if (parsed.ok) return undefined;
  return parsed.error.span;
}

describe('出错的符号', () => {
  it('指回看不懂的那一个符号', () => {
    // 记号：1 + 1 = α   —— α 不是能用的符号
    const tokens = ['1', '+', '1', '=', 'α'];
    const parsed = parse(tokens.map((text) => ({ text, confidence: 1 })));
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.error.message).toContain('看不懂的符号');
    expect(parsed.error.span).toEqual([4, 5]);
  });

  it('数字合并成词素组之后，位置仍然指回来源符号', () => {
    // 词素组是 12 / + / = / 3，出错的是第三组（来源下标 2）
    expect(spanOf('12 + = 3')).toEqual([2, 3]);
  });

  it('缺内容时指着上一个符号', () => {
    // 等号右边没写东西，指着等号
    expect(spanOf('1 + 1 =')).toEqual([3, 4]);
  });

  it('括号不配对时指着那个括号', () => {
    expect(spanOf('1 + 2 )')).toEqual([3, 4]);
  });

  it('一行里两个关系号，指着靠后那个', () => {
    const span = spanOf('1 = 2 = 3');
    expect(span).toBeDefined();
    expect(span![0]).toBeGreaterThan(2);
  });

  it('语法没错的时候没有位置', () => {
    expect(spanOf('1 + 1 = a')).toBeUndefined();
  });

  it('词素组带着来源下标', () => {
    const lexed = lex([
      { text: '1', confidence: 1 },
      { text: '2', confidence: 1 },
      { text: '+', confidence: 1 },
      { text: '3', confidence: 1 },
    ]);
    expect(lexed.ok).toBe(true);
    if (!lexed.ok) return;
    expect(lexed.value.map((g) => g.start)).toEqual([0, 2, 3]);
    expect(lexed.value[0]!.lexemes).toHaveLength(2);
  });
});
