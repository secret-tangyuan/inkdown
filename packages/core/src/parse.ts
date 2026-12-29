import { err, ok, type Result } from './errors.js';
import { COMBINING_DOT, isDigitChar, isOperator, isParen, lex, repeatingDecimal, type Lexeme, type LexemeGroup } from './lex.js';
import { ratToNumber } from './algebra/rational.js';
import type { BinaryOp, Expr, InequalityOp, UnaryOp } from './ir.js';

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
   * 等式与不等式：expression (关系 expression)?
   *
   * 关系的优先级最低，一行里只能有一个。
   *
   * 等号右边可以是逗号隔开的几个值："x = 2, 3" 说的是
   * x 可以是 2 也可以是 3，不是一条赋值。这种写法解析成解集。
   */
  private equation(): Result<Expr> {
    const left = this.expression();
    if (!left.ok) return left;
    const relation = this.readRelation();
    if (!relation) return left;
    const right = this.expression();
    if (!right.ok) return right;

    // 逗号隔开的几个值：x = 2, 3
    // 只有等号有"几个候选"的意思，不等号后面跟逗号是写错了
    const values: Expr[] = [right.value];
    if (relation === 'eq') {
      for (;;) {
        const sep = this.peek();
        if (!sep || textOf(sep) !== ',') break;
        this.pos++;
        const next = this.expression();
        if (!next.ok) return next;
        values.push(next.value);
      }
    }

    const after = this.peek();
    if (after && this.readRelation()) {
      return err({ code: 'syntax', message: '一行里只能有一个关系号', span: [this.pos, this.pos + 1] });
    }

    if (relation !== 'eq') {
      return ok({ kind: 'inequality', op: relation, left: left.value, right: right.value });
    }

    if (values.length > 1) {
      // 左边得是个变量名才有"x 可以是 2 也可以是 3"的意思
      if (left.value.kind !== 'variable') {
        return err({ code: 'syntax', message: '等号左边要是一个变量名才能列多个解', span: [this.pos, this.pos + 1] });
      }
      return ok({ kind: 'solutionSet', variable: left.value.name, candidates: values });
    }
    return ok({ kind: 'equation', left: left.value, right: right.value });
  }

  /**
   * 读一个关系号。
   *
   * 没有关系号就返回 null（不消耗记号）。
   * "小于等于"写成两个记号（< 与 =）时合成一个。
   */
  private readRelation(): 'eq' | InequalityOp | null {
    const g = this.peek();
    if (!g) return null;
    const t = textOf(g);
    if (t === '=') { this.pos++; return 'eq'; }
    if (t === '≠' || t === '≤' || t === '≥') { this.pos++; return t === '≠' ? '!=' : (t === '≤' ? '<=' : '>='); }
    if (t === '<' || t === '>') {
      const next = this.items[this.pos + 1];
      if (next && textOf(next) === '=') {
        this.pos += 2;
        return t === '<' ? '<=' : '>=';
      }
      this.pos++;
      return t === '<' ? '<' : '>';
    }
    return null;
  }

  private peek(): ParseItem | undefined {
    return this.items[this.pos];
  }

  /**
   * 缺内容时的位置：指着上一个符号。
   *
   * "1+1=" 少的是右边那个数，指着等号才说得清；
   * 没有上一个符号时就没有位置可指。
   */
  private missingSpan(): [number, number] | undefined {
    if (this.pos <= 0) return undefined;
    return [this.pos - 1, this.pos];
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
      // 隐式乘法：2x、3xy、2π 里的字母或常数紧跟着前面的因子，它本身就是乘数
      if (/^[a-zA-Z]$/.test(t) || t === 'π') {
        this.pos++;
        const right: Expr = atomOf(t);
        left = { kind: 'binary', op: 'mul', left, right };
        continue;
      }
      // 隐式乘法：2(x+1)、a(b+1) —— 括号紧跟着前面的因子。
      // 单个字母后面跟括号是相乘，不是函数调用：
      // 已知函数名（sqrt、sin 这些）走函数那条路，这里的括号是乘数。
      if (t === '(' && (left.kind === 'number' || left.kind === 'variable')) {
        const paren = this.primary();
        if (!paren.ok) return paren;
        left = { kind: 'binary', op: 'mul', left, right: paren.value };
        continue;
      }
      break;
    }
    return ok(left);
  }

  private unary(): Result<Expr> {
    const g = this.peek();
    if (!g) return err({ code: 'empty', message: '算式不完整', span: this.missingSpan() });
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
    let value: Expr = base.value;
    // 度号是后缀：30°、(a+b)°。求值时换成弧度
    while (textOf(this.peek()) === '°') {
      this.pos++;
      value = { kind: 'degree', operand: value };
    }
    const g = this.peek();
    if (textOf(g) !== '^') return ok(value);
    this.pos++;
    const exponent = this.unary();
    if (!exponent.ok) return exponent;
    return ok({ kind: 'binary', op: 'pow', left: value, right: exponent.value });
  }

  private primary(): Result<Expr> {
    const g = this.peek();
    if (!g) return err({ code: 'empty', message: '算式不完整', span: this.missingSpan() });

    // 结构树里的嵌套构造：形状已经认出来了，直接收下
    if (g.kind === 'expr') {
      this.pos++;
      return ok(g.expr);
    }

    const t = g.text;

    if (isDigitChar(t[0] ?? '')) {
      this.pos++;
      return numberFromText(t);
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
        // 括号可以省：sin 30°、sin x
        const arg = this.power();
        if (!arg.ok) return arg;
        return ok({ kind: 'call', name: t, args: [arg.value] });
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

    if (/^[a-zA-Z]$/.test(t) || t === 'π') {
      this.pos++;
      return ok(atomOf(t));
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

/** 单个字母或常数记号：π 与 e 是常数，其余字母是变量。 */
function atomOf(t: string): Expr {
  if (t === 'π') return { kind: 'constant', name: 'pi' };
  if (t === 'e') return { kind: 'constant', name: 'e' };
  return { kind: 'variable', name: t };
}

/** 数字记号 → number 节点；循环小数（带组合点）另带精确分数。 */
function numberFromText(t: string): Result<Expr> {
  if (t.includes(COMBINING_DOT)) {
    const exact = repeatingDecimal(t);
    if (!exact.ok) return exact;
    return ok({ kind: 'number', value: ratToNumber(exact.value), exact: exact.value });
  }
  return ok({ kind: 'number', value: Number(t) });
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
  const out = new Parser(items).parse();
  if (out.ok) return out;
  return err({ ...out.error, span: sourceSpan(groups, out.error.span) });
}

/**
 * 把错误的位置从"第几个词素组"换算成"第几个来源词素"。
 *
 * 解析器看到的是归一化后的组（"12" 是一组），界面看到的是一个个符号 ——
 * 换算不过去，界面就指不出是哪一个符号看不懂，只能整行作废。
 */
function sourceSpan(groups: readonly LexemeGroup[], span?: [number, number]): [number, number] | undefined {
  if (!span) return undefined;
  const group = groups[Math.min(Math.max(span[0], 0), groups.length - 1)];
  if (!group) return span;
  return [group.start, group.start + group.lexemes.length];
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
