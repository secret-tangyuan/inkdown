/**
 * 竖式的列运算。
 *
 * 竖式不是一行算式，是几行右对齐的数：
 *
 *     47
 *   + 35
 *   ----
 *     82
 *
 * 加法按列对齐、逐位进位，减法按列对齐、逐位借位。
 * 用十进制字符串算，位数再长也不丢精度 ——
 * 竖式里的数就是按列写的，字符串天然按列。
 */

/** 只含数字的字符串才算竖式里的数。 */
function isDigits(text: string): boolean {
  return text.length > 0 && /^[0-9]+$/.test(text);
}

/** 去掉前导零，至少留一位。 */
function trimZeros(text: string): string {
  const trimmed = text.replace(/^0+/, '');
  return trimmed === '' ? '0' : trimmed;
}

/** 比较两个数字串的大小（相等返回 0）。 */
function compareDigits(a: string, b: string): number {
  const x = trimZeros(a);
  const y = trimZeros(b);
  if (x.length !== y.length) return x.length < y.length ? -1 : 1;
  if (x === y) return 0;
  return x < y ? -1 : 1;
}

/** 列对齐相加。 */
export function columnAdd(a: string, b: string): string {
  if (!isDigits(a) || !isDigits(b)) return '';
  const out: string[] = [];
  let carry = 0;
  let i = a.length - 1;
  let j = b.length - 1;
  while (i >= 0 || j >= 0 || carry > 0) {
    const x = i >= 0 ? Number(a[i]) : 0;
    const y = j >= 0 ? Number(b[j]) : 0;
    const sum = x + y + carry;
    out.push(String(sum % 10));
    carry = sum >= 10 ? 1 : 0;
    i--;
    j--;
  }
  return trimZeros(out.reverse().join(''));
}

/** 列对齐相减：不够减时结果带负号。 */
export function columnSubtract(a: string, b: string): string {
  if (!isDigits(a) || !isDigits(b)) return '';
  if (compareDigits(a, b) < 0) {
    const rest = columnSubtract(b, a);
    return rest === '' ? '' : `-${rest}`;
  }

  const out: string[] = [];
  let borrow = 0;
  let i = a.length - 1;
  let j = b.length - 1;
  while (i >= 0) {
    const x = Number(a[i]) - borrow - (j >= 0 ? Number(b[j]) : 0);
    if (x < 0) {
      out.push(String(x + 10));
      borrow = 1;
    } else {
      out.push(String(x));
      borrow = 0;
    }
    i--;
    j--;
  }
  return trimZeros(out.reverse().join(''));
}

/**
 * 竖式：上数、下数与运算符，算出结果。
 *
 * 运算符是加号或减号；算不了时返回空串。
 */
export function columnCompute(op: '+' | '-', top: string, bottom: string): string {
  if (op === '+') return columnAdd(top, bottom);
  return columnSubtract(top, bottom);
}
