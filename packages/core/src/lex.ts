import { err, ok, type Result } from './errors.js';
import { rational, type Rational } from './algebra/rational.js';

/** 识别层交给核心层的最小单位：一个符号及其置信度。 */
export interface Lexeme {
  text: string;
  confidence: number;
}

/** 归一化后的词素分组。text 是统一记号，lexemes 保留来源以便回溯。 */
export interface LexemeGroup {
  lexemes: Lexeme[];
  text: string;
  confidence: number;
  /**
   * 这一组第一个来源词素的下标。
   *
   * 解析报错的 span 指回来源词素，界面才能指出**哪一个**符号看不懂，
   * 而不是整行作废。
   */
  start: number;
}

const OPERATORS = '+-×*/^';
const PARENS = '()';

/** 循环点：贴在数字上方的组合点（U+0307），如 0.3̇。 */
export const COMBINING_DOT = '\u0307';

export const isDigitChar = (c: string) => c >= '0' && c <= '9';
export const isOperator = (c: string) => OPERATORS.includes(c);
export const isParen = (c: string) => PARENS.includes(c);

/**
 * 把常见的符号别名归一到内部使用的记号。
 *
 * LaTeX 命令要写成双反斜杠：`'\times'` 在 JavaScript 里是 "times"（反斜杠被丢掉），
 * 永远匹配不上 `\\times`。单反斜杠的 `\t` 是制表符，更要紧。
 */
export function normalizeLexeme(text: string): string {
  if (text === '*') return '×';
  if (text === '×' || text === '·' || text === '⋅') return '×';
  if (text === '\\times' || text === '\\cdot' || text === '\\cdotp' || text === '\\ast') return '×';
  if (text === '÷' || text === ':' || text === '\\div') return '/';
  if (text === '−' || text === '—') return '-';
  // 函数名：词表里是 LaTeX 写法，求值层认的是裸名字。
  // 不归一的话，"sin(x)" 会被判成看不懂的符号，整行作废。
  if (text === '\\sqrt') return 'sqrt';
  if (text === '\\sin') return 'sin';
  if (text === '\\cos') return 'cos';
  if (text === '\\tan') return 'tan';
  if (text === '\\log') return 'log';
  if (text === '\\ln') return 'ln';
  // 圆周率：词表里的标签与直接写的符号归到同一个记号
  if (text === '\\pi' || text === 'π') return 'π';
  // 度号：°、\degree、\circ 归到同一个记号
  if (text === '°' || text === '\\degree' || text === '\\circ') return '°';
  // 循环节：\dot{3} 写成带组合点的数字 3̇
  const dot = /^\\dot\s*\{?\s*([0-9])\s*\}?$/.exec(text);
  if (dot) return `${dot[1]}${COMBINING_DOT}`;
  // 不等号：写法有五六种，都归到同一个记号上
  if (text === '!=' || text === '\\neq' || text === '\\ne') return '≠';
  if (text === '\\le' || text === '\\leq' || text === '<=') return '≤';
  if (text === '\\ge' || text === '\\geq' || text === '>=') return '≥';
  if (text === '\\lt') return '<';
  if (text === '\\gt') return '>';
  return text;
}

/**
 * 把词素流切成数值 / 运算符 / 括号 / 变量四类记号。
 *
 * 连续的数字与小数点合并为单个数值记号；
 * 归一化后的记号写进 group.text，后续解析只认这一份真源。
 */
export function lex(lexemes: Lexeme[]): Result<LexemeGroup[]> {
  const out: LexemeGroup[] = [];
  let i = 0;

  while (i < lexemes.length) {
    const raw = lexemes[i]!;
    const text = normalizeLexeme(raw.text);
    if (!text) { i++; continue; }

    if (isDigitChar(text[0] ?? '') || text[0] === '.') {
      const consumed: Lexeme[] = [];
      let num = '';
      let dots = 0;
      let start = -1;

      while (i < lexemes.length) {
        const lexeme = lexemes[i]!;
        const t = normalizeLexeme(lexeme.text);
        if (t === '') { i++; continue; }

        let took = false;
        for (const ch of t) {
          if (isDigitChar(ch)) { num += ch; took = true; continue; }
          if (ch === '.' && dots === 0) { num += '.'; dots += 1; took = true; continue; }
          // 循环点贴在刚读进来的那个数字上
          if (ch === COMBINING_DOT && num.length > 0 && isDigitChar(num[num.length - 1] ?? '')) {
            num += ch;
            took = true;
            continue;
          }
          break;
        }
        if (!took) break;
        if (start < 0) start = i;
        consumed.push(lexeme);
        i++;
      }

      if (num.endsWith('.')) num = num.slice(0, -1);
      if (num === '' || num === '.') {
        return err({ code: 'syntax', message: '数字不完整', span: [i - 1, i] });
      }
      if (dots > 0 && !/\.\d/.test(num)) {
        return err({ code: 'syntax', message: `数字格式不正确: ${num}`, span: [i - 1, i] });
      }
      out.push({
        lexemes: consumed,
        text: num,
        confidence: Math.min(...consumed.map((l) => l.confidence)),
        start: start < 0 ? i : start,
      });
      continue;
    }

    // 字母连成标识符：sqrt、sin 这类函数名要当成一个词，
    // 否则 "sqrt" 会被切成四个变量
    if (/^[a-zA-Z]$/.test(text)) {
      const consumed: Lexeme[] = [];
      let name = '';
      const start = i;
      while (i < lexemes.length) {
        const t = normalizeLexeme(lexemes[i]!.text);
        if (!/^[a-zA-Z]$/.test(t)) break;
        name += t;
        consumed.push(lexemes[i]!);
        i++;
      }
      out.push({
        lexemes: consumed,
        text: name,
        confidence: Math.min(...consumed.map((l) => l.confidence)),
        start,
      });
      continue;
    }

    // 30^\circ 里的 ^ 也是度号的一部分：并进 ° 里
    if (text === '°' && out[out.length - 1]?.text === '^') out.pop();
    out.push({ lexemes: [raw], text, confidence: raw.confidence, start: i });
    i++;
  }
  return ok(out);
}

/**
 * 循环小数 → 精确分数。
 *
 * 文字里标了组合点的数字是循环节：0.3̇ = 3/9，0.1̇23̇ = 123/999（点在循环节首尾）。
 * 点只标在小数部分的数字上；最后一个点之后不能再有数字。
 */
export function repeatingDecimal(text: string): Result<Rational> {
  const dotAt = text.indexOf('.');
  if (dotAt < 0) {
    return err({ code: 'syntax', message: `循环小数的点要标在小数部分: ${text}` });
  }
  const intPart = text.slice(0, dotAt) || '0';
  if (intPart.includes(COMBINING_DOT)) {
    return err({ code: 'syntax', message: `循环小数的点要标在小数部分: ${text}` });
  }
  let digits = '';
  const dotted: number[] = [];
  for (const ch of text.slice(dotAt + 1)) {
    if (ch === COMBINING_DOT) {
      if (digits.length === 0) return err({ code: 'syntax', message: `循环点前面没有数字: ${text}` });
      dotted.push(digits.length - 1);
      continue;
    }
    digits += ch;
  }
  if (dotted.length === 0) return err({ code: 'syntax', message: `这不是循环小数: ${text}` });
  const first = dotted[0]!;
  const last = dotted[dotted.length - 1]!;
  if (last < digits.length - 1) {
    return err({ code: 'syntax', message: `循环小数的点要标在循环节的首尾: ${text}` });
  }
  const nonrep = digits.slice(0, first);
  const rep = digits.slice(first, last + 1);
  const tenM = 10n ** BigInt(nonrep.length);
  const nineL = 10n ** BigInt(rep.length) - 1n;
  const denom = tenM * nineL;
  const numer = BigInt(intPart) * denom + (nonrep ? BigInt(nonrep) : 0n) * nineL + BigInt(rep);
  return ok(rational(numer, denom));
}
