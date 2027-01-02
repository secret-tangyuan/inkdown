/**
 * 有理数。
 *
 * 系数用分数而不是浮点数：化简与解方程要的是精确值，
 * 0.1 + 0.2 这种浮点误差在通分时会越滚越大，
 * 最后算出来的根跟正确答案差一点点，看着像算错了。
 *
 * 约定：分母恒为正，约分到最简。
 */
export interface Rational {
  readonly n: bigint;
  readonly d: bigint;
}

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

function toBig(value: bigint | number): bigint {
  return typeof value === 'bigint' ? value : BigInt(Math.round(value));
}

/** 造一个有理数，自动约分并把分母转正。 */
export function rational(n: bigint | number, d: bigint | number = 1): Rational {
  let nn = toBig(n);
  let dd = toBig(d);
  if (dd === 0n) throw new Error('分母不能为 0');
  if (dd < 0n) {
    nn = -nn;
    dd = -dd;
  }
  const g = gcd(nn, dd);
  if (g > 1n) {
    nn /= g;
    dd /= g;
  }
  return { n: nn, d: dd };
}

export const ZERO = rational(0n);
export const ONE = rational(1n);

export function ratAdd(a: Rational, b: Rational): Rational {
  return rational(a.n * b.d + b.n * a.d, a.d * b.d);
}

export function ratSub(a: Rational, b: Rational): Rational {
  return rational(a.n * b.d - b.n * a.d, a.d * b.d);
}

export function ratMul(a: Rational, b: Rational): Rational {
  return rational(a.n * b.n, a.d * b.d);
}

export function ratDiv(a: Rational, b: Rational): Rational {
  if (b.n === 0n) throw new Error('除数不能为 0');
  return rational(a.n * b.d, a.d * b.n);
}

export function ratNeg(a: Rational): Rational {
  return { n: -a.n, d: a.d };
}

/** 整数次幂。指数为负时按倒数算。 */
export function ratPow(a: Rational, exponent: number): Rational {
  if (exponent === 0) return ONE;
  if (exponent < 0) {
    if (a.n === 0n) throw new Error('0 不能取倒数');
    return ratPow({ n: a.d, d: a.n }, -exponent);
  }
  const e = BigInt(exponent);
  return rational(a.n ** e, a.d ** e);
}

export function ratCmp(a: Rational, b: Rational): number {
  const left = a.n * b.d;
  const right = b.n * a.d;
  return left < right ? -1 : left > right ? 1 : 0;
}

export function ratIsZero(a: Rational): boolean {
  return a.n === 0n;
}

export function ratIsInteger(a: Rational): boolean {
  return a.d === 1n;
}

export function ratToNumber(a: Rational): number {
  return Number(a.n) / Number(a.d);
}

export function ratToString(a: Rational): string {
  return a.d === 1n ? `${a.n}` : `${a.n}/${a.d}`;
}

/**
 * 把浮点数按它的十进制写法还原成精确分数（0.5 → 1/2，0.3 → 3/10）。
 *
 * 先按 12 位有效数字收一下：0.1 + 0.2 这种浮点噪声不该变成一长串小数的分数。
 * 不是有限数（Infinity、NaN）返回 null。
 */
export function rationalOfDecimal(value: number): Rational | null {
  if (!Number.isFinite(value)) return null;
  if (Number.isInteger(value)) return rational(value);
  const text = String(Number(value.toPrecision(12)));
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(text);
  if (!m) return null;
  const sign = m[1] === '-' ? -1n : 1n;
  const intPart = m[2] ?? '0';
  const frac = m[3] ?? '';
  const exp = m[4] ? Number(m[4]) : 0;
  let digits = intPart + frac;
  let scale = frac.length - exp;
  if (scale < 0) {
    digits += '0'.repeat(-scale);
    scale = 0;
  }
  return rational(sign * BigInt(digits), 10n ** BigInt(scale));
}
