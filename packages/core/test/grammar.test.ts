import { describe, expect, it } from 'vitest';
import { lex, parse, scanSymbols } from '../src/index.js';

/** 一串符号能不能求值层解析成算式。 */
function parses(symbols: readonly string[]): boolean {
  const lexed = lex(symbols.map((text) => ({ text, confidence: 1 })));
  if (!lexed.ok) return false;
  return parse(lexed.value).ok;
}

/**
 * 文法扫描器与求值层要对得上。
 *
 * 扫描器是切分搜索的向导：它说"这里走不通了"，
 * 求值层就真的判这一行作废。两边说法不一致的话，
 * 搜索会被带偏 —— 它照着扫描器走，走出来的东西求值层不认。
 */
describe('符号文法', () => {
  const cases: { symbols: string[]; ok: boolean }[] = [
    { symbols: ['1'], ok: true },
    { symbols: ['1', '+', '1'], ok: true },
    { symbols: ['1', '+', '1', '=', '2'], ok: true },
    { symbols: ['(', '1', '+', '1', ')'], ok: true },
    { symbols: ['1', '.', '5'], ok: true },
    { symbols: ['1', '2'], ok: true },
    { symbols: ['x'], ok: true },
    { symbols: ['x', '=', '3'], ok: true },
    { symbols: ['x', '=', '2', ',', '3'], ok: true },
    { symbols: ['2', 'x'], ok: true },
    { symbols: ['2', '(', 'x', '+', '1', ')'], ok: true },
    { symbols: ['2', '^', '3'], ok: true },
    { symbols: ['-', '5'], ok: true },
    { symbols: ['1', '≠', '3'], ok: true },
    { symbols: ['1', '<', '2'], ok: true },
    { symbols: ['1', '≤', '2'], ok: true },
    { symbols: ['\\sin', '(', 'x', ')'], ok: true },
    { symbols: ['\\times', '2'], ok: false },
    { symbols: ['=', '1'], ok: false },
    { symbols: ['1', '+'], ok: false },
    { symbols: ['1', '+', ')'], ok: false },
    { symbols: [')', '1'], ok: false },
    { symbols: ['1', '2', '3'], ok: true },
    { symbols: ['x', 'y'], ok: false },
    { symbols: ['2', 'x', 'y'], ok: false },
    { symbols: ['2', '^', '3', '^', '2'], ok: true },
    { symbols: ['1', '=', '2', '=', '3'], ok: false },
    { symbols: ['!'], ok: false },
    { symbols: ['\\beta'], ok: false },
  ];

  for (const { symbols, ok } of cases) {
    it(`${symbols.join(' ')} ${ok ? '是合法算式' : '不是合法算式'}`, () => {
      expect(parses(symbols)).toBe(ok);
      expect(scanSymbols(symbols).state === 'ok').toBe(ok);
    });
  }

  it('没写完的式子还能接下去', () => {
    expect(scanSymbols(['1', '+']).state).toBe('open');
    expect(scanSymbols(['(', '1']).state).toBe('open');
    expect(scanSymbols([]).state).toBe('open');
  });

  it('走偏的地方报得出位置', () => {
    const scan = scanSymbols(['1', '+', '2', '*', ')']);
    expect(scan.state).toBe('invalid');
    expect(scan.errorIndex).toBe(4);
  });

  it('字母连起来是一个标识符', () => {
    // 求值层把 s q r t 并成 sqrt，当函数看
    expect(scanSymbols(['s', 'q', 'r', 't', '(', '4', ')']).state).toBe('ok');
    // 但 xy 不是任何函数名
    expect(scanSymbols(['x', 'y']).state).toBe('invalid');
  });

  it('加号是运算符不是上标', () => {
    // 这条是几何层的判据，这里只管语法：加号两边都得有操作数
    expect(scanSymbols(['1', '+', '1']).state).toBe('ok');
    expect(scanSymbols(['+', '1']).state).toBe('ok');
  });
});
