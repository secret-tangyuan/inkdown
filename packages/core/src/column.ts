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
 *
 * 只支持非负整数（`isDigits`）：负数与小数都没有逐列过程，返回空结果。
 * 减法里被减数小于减数时也不给步骤 —— 竖式上的减法不会写成负的。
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
 * 列对齐相乘：逐位乘再按十进制进位。
 *
 * 用数字数组算，位数再长也不丢精度。
 */
export function columnMultiply(a: string, b: string): string {
  if (!isDigits(a) || !isDigits(b)) return '';
  const x = [...trimZeros(a)].map(Number).reverse();
  const y = [...trimZeros(b)].map(Number).reverse();
  const out = new Array<number>(x.length + y.length).fill(0);
  for (let i = 0; i < x.length; i++) {
    for (let j = 0; j < y.length; j++) out[i + j]! += x[i]! * y[j]!;
  }
  for (let k = 0; k < out.length - 1; k++) {
    out[k + 1]! += Math.floor(out[k]! / 10);
    out[k]! %= 10;
  }
  while (out.length > 1 && out[out.length - 1] === 0) out.pop();
  return trimZeros(out.reverse().join(''));
}

/** 列对齐相除：商与余数（除数是 0 或不是数字时返回 null）。 */
export function columnDivide(a: string, b: string): { quotient: string; remainder: string } | null {
  if (!isDigits(a) || !isDigits(b)) return null;
  const dividend = BigInt(trimZeros(a));
  const divisor = BigInt(trimZeros(b));
  if (divisor === 0n) return null;
  return {
    quotient: (dividend / divisor).toString(),
    remainder: (dividend % divisor).toString(),
  };
}

/**
 * 竖式：上数、下数与运算符，算出结果。
 *
 * 除法除不尽时写成"商 余 余数"；算不了时返回空串。
 */
export function columnCompute(op: '+' | '-' | '×' | '÷', top: string, bottom: string): string {
  if (op === '+') return columnAdd(top, bottom);
  if (op === '-') return columnSubtract(top, bottom);
  if (op === '×') return columnMultiply(top, bottom);
  const divided = columnDivide(top, bottom);
  if (!divided) return '';
  return divided.remainder === '0' ? divided.quotient : `${divided.quotient} 余 ${divided.remainder}`;
}

/**
 * 竖式的逐列过程（详情面板里写出来给用户核对）。
 *
 * 全程用 BigInt 按位算，超过 2^53 的数也不丢精度；不再把整串数转成 Number。
 * 加法：个位起逐列相加，满十进一（999 + 1：9 + 1 = 10，进 1 → 9 + 0 + 1 = 10，进 1
 *       → 9 + 0 + 1 = 10，进 1 → 最高位进 1）。
 * 减法：个位起逐列相减，不够减时向前一位借 1，这一位当 10 用
 *       （1000 − 1：10 − 1 = 9，借 1 → 10 − 1 − 0 = 9，借 1 → 10 − 1 − 0 = 9，借 1 → 1 − 1 − 0 = 0）。
 * 乘法：逐位乘出部分积，再相加（12 × 34：12 × 4 = 48、12 × 30 = 360、48 + 360 = 408）。
 * 除法：从最高位起一位一位除，商的前导 0 不写（736 ÷ 3：7 ÷ 3 = 2 余 1、13 ÷ 3 = 4 余 1、
 *       16 ÷ 3 = 5 余 1）；整条商是 0 时写一条 a ÷ b = 0 余 a。
 * 除数为 0、被减数小于减数、或不是非负整数时没有过程，返回空。
 */
export function columnSteps(op: '+' | '-' | '×' | '÷', top: string, bottom: string): string[] {
  if (!isDigits(top) || !isDigits(bottom)) return [];
  const a = trimZeros(top);
  const b = trimZeros(bottom);
  const digitAt = (s: string, pos: number): bigint => (pos < s.length ? BigInt(s.charAt(s.length - 1 - pos)) : 0n);
  if (op === '+') {
    const lines: string[] = [];
    let carry = 0n;
    const width = Math.max(a.length, b.length);
    for (let pos = 0; pos <= width; pos++) {
      // pos 是右起第几位（0 是个位）；width 那一位只收最后的进位
      if (pos === width) {
        // 最后剩下的进位就是最高位上的那个 1，写成一句话而不是 "0 + 0 + 1 = 1"
        if (carry > 0n) lines.push('最高位进 1');
        break;
      }
      const da = digitAt(a, pos);
      const db = digitAt(b, pos);
      const sum = da + db + carry;
      let line = `${da} + ${db}`;
      if (carry > 0n) line += ` + ${carry}`;
      line += ` = ${sum}`;
      if (sum >= 10n) line += '，进 1';
      lines.push(line);
      carry = sum >= 10n ? 1n : 0n;
    }
    return lines;
  }
  if (op === '-') {
    if (compareDigits(a, b) < 0) return [];
    const lines: string[] = [];
    let borrow = 0n;
    for (let pos = 0; pos < a.length; pos++) {
      const da = digitAt(a, pos);
      const db = digitAt(b, pos);
      const start = da - borrow;
      if (start < db) {
        // 不够减：向高一位借 1，这一位当 10 用
        let line = `${da + 10n}`;
        if (borrow > 0n) line += ` − ${borrow}`;
        line += ` − ${db} = ${start + 10n - db}，借 1`;
        lines.push(line);
        borrow = 1n;
      } else {
        let line = `${da}`;
        if (borrow > 0n) line += ` − ${borrow}`;
        line += ` − ${db} = ${start - db}`;
        lines.push(line);
        borrow = 0n;
      }
    }
    return lines;
  }
  if (op === '×') {
    const digits = [...b];
    const partials: string[] = [];
    const lines: string[] = [];
    for (let i = digits.length - 1; i >= 0; i--) {
      const d = digits[i]!;
      if (d === '0' && digits.length > 1) continue;
      const unit = d + '0'.repeat(digits.length - 1 - i);
      const product = (BigInt(a) * BigInt(unit)).toString();
      partials.push(product);
      lines.push(`${a} × ${unit} = ${product}`);
    }
    if (partials.length > 1) {
      lines.push(`${partials.join(' + ')} = ${(BigInt(a) * BigInt(b)).toString()}`);
    }
    return lines;
  }
  const divisor = BigInt(b);
  if (divisor === 0n) return [];
  const lines: string[] = [];
  let remainder = 0n;
  let started = false;
  for (const ch of a) {
    const current = remainder * 10n + BigInt(ch);
    const q = current / divisor;
    remainder = current % divisor;
    if (!started && q === 0n) continue;
    started = true;
    lines.push(`${current} ÷ ${b} = ${q} 余 ${remainder}`);
  }
  if (!started) lines.push(`${a} ÷ ${b} = 0 余 ${a}`);
  return lines;
}
