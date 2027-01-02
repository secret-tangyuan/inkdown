import { BINARY_SYMBOL, type BinaryOp, type Expr, type InequalityOp } from './ir.js';

const OP_TEXT: Record<BinaryOp, string> = {
  add: '+', sub: '-', mul: '×', div: '÷', pow: '^',
};

const INEQUALITY_TEXT: Record<InequalityOp, string> = {
  '<': '<', '<=': '≤', '>': '>', '>=': '≥', '!=': '≠',
};

export function format(expr: Expr): string {
  switch (expr.kind) {
    case 'number':
      return formatNumber(expr.value);
    case 'constant':
      return expr.name === 'pi' ? 'π' : 'e';
    case 'degree': {
      const inner = format(expr.operand);
      const text = needsParens(expr.operand) ? `(${inner})` : inner;
      return `${text}°`;
    }
    case 'variable':
      return expr.name;
    case 'unary': {
      const inner = format(expr.operand);
      if (expr.op === 'pos') return inner;
      const needsParens = expr.operand.kind === 'binary' || expr.operand.kind === 'unary';
      return `-${needsParens ? `(${inner})` : inner}`;
    }
    case 'binary': {
      const l = format(expr.left);
      const r = format(expr.right);
      const lp = expr.left.kind === 'binary' && precedence(expr.left) < precedence(expr);
      const rp = expr.right.kind === 'binary' && precedence(expr.right) < precedence(expr);
      const op = OP_TEXT[expr.op];
      return `${lp ? `(${l})` : l}${op}${rp ? `(${r})` : r}`;
    }
    case 'call':
      return `${expr.name}(${expr.args.map(format).join(',')})`;
    case 'equation':
      return `${format(expr.left)}=${format(expr.right)}`;
    case 'solutionSet':
      return `${expr.variable}=${expr.candidates.map(format).join(',')}`;
    case 'inequality':
      return `${format(expr.left)}${INEQUALITY_TEXT[expr.op]}${format(expr.right)}`;
    case 'root': {
      const body = format(expr.radicand);
      const inner = expr.radicand.kind === 'binary' || expr.radicand.kind === 'unary' ? `(${body})` : body;
      return `√${inner}`;
    }
    case 'script': {
      const base = format(expr.base);
      const mark = format(expr.mark);
      return expr.position === 'sup' ? `${base}^${mark}` : `${base}_${mark}`;
    }
    case 'frac': {
      // 括号只在真的需要时留：a/b、a/(b+c)、(a+b)/c
      const num = format(expr.numerator);
      const den = format(expr.denominator);
      const numText = needsParens(expr.numerator) ? `(${num})` : num;
      const denText = needsParens(expr.denominator) ? `(${den})` : den;
      return `${numText}/${denText}`;
    }
  }
}

/** 这一块外面要不要加括号。 */
function needsParens(expr: Expr): boolean {
  return expr.kind === 'binary' || expr.kind === 'unary' || expr.kind === 'frac';
}

function precedence(expr: Expr): number {
  if (expr.kind !== 'binary') return 3;
  switch (expr.op) {
    case 'add': case 'sub': return 1;
    case 'mul': case 'div': return 2;
    case 'pow': return 3;
  }
}

/** 结果的展示形式：去掉无意义的小数尾零，保留必要的精度。 */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  if (Number.isInteger(value)) return String(value);
  return String(Number(value.toPrecision(12)));
}

/**
 * 把逐字符的识别结果拼成可读写法。
 * 连续的数位与小数点合并成一个数，运算符之间留空格。
 */
export function formatLexemes(tokens: readonly { text: string }[]): string {
  const parts: string[] = [];
  let buffer = '';
  const flush = () => { if (buffer) { parts.push(buffer); buffer = ''; } };

  for (const t of tokens) {
    const text = t.text;
    const head = text[0] ?? '';
    if (head >= '0' && head <= '9' || head === '.') { buffer += text; continue; }
    flush();
    parts.push(text === '/' ? '\u00f7' : text === '-' ? '\u2212' : text);
  }
  flush();
  return parts.join(' ');
}

export { BINARY_SYMBOL };
