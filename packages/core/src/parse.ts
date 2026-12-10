import { err, ok, type Result } from './errors.js';
import { isDigitChar, isOperator, isParen, lex, type Lexeme, type LexemeGroup } from './lex.js';
import type { BinaryOp, Expr, UnaryOp } from './ir.js';

const BINARY_OPS: Record<string, BinaryOp> = {
  '+': 'add', '-': 'sub', '×': 'mul', '/': 'div', '^': 'pow',
};

const FUNCTIONS = new Set(['sqrt', 'sin', 'cos', 'tan', 'log', 'ln', 'abs']);

/**
 * 解析器吃的东西。
 *
 * 要么是一个记号（数字、运算符、括号、变量），
 * 要么是已经算好的子式 —— 结构树里的分式、根式、上下标就是这么进来的：
 * 几何已经认出了它们的形状，语法层不必再猜。
 */
export type ParseItem =
  | { kind: 'token'; text: string; confidence: number }
  | { kind: 'expr'; expr: Expr };

/**
 * 递归下降解析：
 * expression -> term -> unary -> power -> primary
 * 词素组携带原始下标，错误 span 因此可以指回具体字符。
 */
class Parser {
  private pos = 0;

  constructor(private readonly items: readonly ParseItem[]) {}

  parse(): Result<Expr> {
    const expr = this.equation();
    if (!expr.ok) return expr;
    if (this.pos < this.items.length) {
      return err({ code: 'syntax', message: '多余的符号', span: [this.pos, this.pos + 1] });
    }
    return expr;
  }

  /**
   * 等式：expression (= expression)?
   *
   * 等号的优先级最低，一行里只能有一个。
   */
  private equation(): Result<Expr> {
    const left = this.expression();
    if (!left.ok) return left;
    const g = this.peek();
    if (textOf(g) !== '=') return left;
    this.pos++;
    const right = this.expression();
    if (!right.ok) return right;
    const after = this.peek();
    if (textOf(after) === '=') {
      return err({ code: 'syntax', message: '一行里只能有一个等号', span: [this.pos, this.pos + 1] });
    }
    return ok({ kind: 'equation', left: left.value, right: right.value });
  }

  private peek(): ParseItem | undefined {
    return this.items[this.pos];
  }

  private expression(): Result<Expr> {
    const first = this.term();
    if (!first.ok) return first;
    let left: Expr = first.value;
    for (;;) {
      const g = this.peek();
      if (!g) break;
      const t = textOf(g);
      if (t !== '+' && t !== '-') break;
      this.pos++;
      const right = this.term();
      if (!right.ok) return right;
      left = { kind: 'binary', op: BINARY_OPS[t]!, left, right: right.value };
    }
    return ok(left);
  }

  private term(): Result<Expr> {
    const first = this.unary();
    if (!first.ok) return first;
    let left: Expr = first.value;
    for (;;) {
      const g = this.peek();
      if (!g) break;
      const t = textOf(g);
      if (t === '×' || t === '/') {
        this.pos++;
        const right = this.unary();
        if (!right.ok) return right;
        left = { kind: 'binary', op: BINARY_OPS[t]!, left, right: right.value };
        continue;
      }
      // 隐式乘法：2x、3xy 里的字母紧跟着前面的因子，它本身就是乘数
      if (!/^[a-zA-Z]$/.test(t)) break;
      this.pos++;
      const right: Expr = { kind: 'variable', name: t };
      left = { kind: 'binary', op: 'mul', left, right };
    }
    return ok(left);
  }

  private unary(): Result<Expr> {
    const g = this.peek();
    if (!g) return err({ code: 'empty', message: '算式不完整' });
    const t = textOf(g);
    if (t === '-' || t === '+') {
      this.pos++;
      const operand = this.unary();
      if (!operand.ok) return operand;
      const op: UnaryOp = t === '-' ? 'neg' : 'pos';
      return ok({ kind: 'unary', op, operand: operand.value });
    }
    return this.power();
  }

  private power(): Result<Expr> {
    const base = this.primary();
    if (!base.ok) return base;
    const g = this.peek();
    if (textOf(g) !== '^') return base;
    this.pos++;
    const exponent = this.unary();
    if (!exponent.ok) return exponent;
    return ok({ kind: 'binary', op: 'pow', left: base.value, right: exponent.value });
  }

  private primary(): Result<Expr> {
    const g = this.peek();
    if (!g) return err({ code: 'empty', message: '算式不完整' });

    // 结构树里的嵌套构造：形状已经认出来了，直接收下
    if (g.kind === 'expr') {
      this.pos++;
      return ok(g.expr);
    }

    const t = g.text;

    if (isDigitChar(t[0] ?? '')) {
      this.pos++;
      return ok({ kind: 'number', value: Number(t) });
    }

    if (isParen(t)) {
      if (t === ')') return err({ code: 'syntax', message: '多了一个右括号', span: [this.pos, this.pos + 1] });
      this.pos++;
      const inner = this.expression();
      if (!inner.ok) return inner;
      const close = this.peek();
      if (textOf(close) !== ')') {
        return err({ code: 'syntax', message: '缺少右括号', span: [this.pos, this.pos + 1] });
      }
      this.pos++;
      return inner;
    }

    if (FUNCTIONS.has(t)) {
      this.pos++;
      const close = this.peek();
      if (textOf(close) !== '(') {
        return err({ code: 'syntax', message: `${t} 后面需要括号`, span: [this.pos, this.pos + 1] });
      }
      this.pos++;
      const args: Expr[] = [];
      const afterOpen = this.peek();
      if (textOf(afterOpen) !== '' && textOf(afterOpen) !== ')') {
        for (;;) {
          const arg = this.expression();
          if (!arg.ok) return arg;
          args.push(arg.value);
          const sep = this.peek();
          if (!sep) return err({ code: 'syntax', message: '括号没有闭合', span: [this.pos, this.pos + 1] });
          const sepText = textOf(sep);
          if (sepText === ',') { this.pos++; continue; }
          if (sepText === ')') break;
          return err({ code: 'syntax', message: '参数分隔符不正确', span: [this.pos, this.pos + 1] });
        }
      }
      const close2 = this.peek();
      if (textOf(close2) !== ')') {
        return err({ code: 'syntax', message: '括号没有闭合', span: [this.pos, this.pos + 1] });
      }
      this.pos++;
      return ok({ kind: 'call', name: t, args });
    }

    if (/^[a-zA-Z]$/.test(t)) {
      this.pos++;
      return ok({ kind: 'variable', name: t });
    }

    if (isOperator(t)) {
      return err({ code: 'syntax', message: `符号 ${t} 缺少左边的数`, span: [this.pos, this.pos + 1] });
    }

    return err({ code: 'syntax', message: `看不懂的符号: ${t}`, span: [this.pos, this.pos + 1] });
  }
}

/** 记号的文本；已经是算好的子式没有文本。 */
function textOf(item: ParseItem | undefined): string {
  if (!item || item.kind === 'expr') return '';
  return item.text;
}

/** 解析一串词素（扁平路径）。 */
export function parse(lexemes: Lexeme[]): Result<Expr> {
  const lexed = lex(lexemes);
  if (!lexed.ok) return lexed;
  if (lexed.value.length === 0) return err({ code: 'empty', message: '还没有写下内容' });
  return parseGroups(lexed.value);
}

/** 解析已经归一化好的词素组。 */
export function parseGroups(groups: readonly LexemeGroup[]): Result<Expr> {
  const items: ParseItem[] = groups.map((g) => ({
    kind: 'token',
    text: g.text,
    confidence: g.confidence,
  }));
  return new Parser(items).parse();
}

/**
 * 解析一串"记号或子式"。
 *
 * 结构树（分式、根式、上下标）走这条路：
 * 嵌套的构造已经算成子式，语法层只管把它们和旁边的记号拼起来。
 */
export function parseItems(items: readonly ParseItem[]): Result<Expr> {
  if (items.length === 0) return err({ code: 'empty', message: '还没有写下内容' });
  return new Parser(items).parse();
}
