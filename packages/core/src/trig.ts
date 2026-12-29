import { err, ok, type Result } from './errors.js';
import { evaluate } from './evaluate.js';
import { formatNumber } from './format.js';
import type { Expr, TrigUnit } from './ir.js';

/**
 * 三角函数：角度与弧度的换算、固定比值的反解。
 *
 * 数值一律在这里用确定性的表算：sin x = 1/2 解成 x = 30°（角度制）
 * 或 x = π/6（弧度制），主值区间内一个解。
 * 不在固定比值表里的数才退回 asin / acos / atan 的近似值。
 */

export type TrigFn = 'sin' | 'cos' | 'tan';

/** 名字是不是三角函数。 */
export function isTrigFn(name: string): name is TrigFn {
  return name === 'sin' || name === 'cos' || name === 'tan';
}

/** 弧度是 π 的几分之几：n/d · π。 */
export interface PiFraction {
  n: number;
  d: number;
}

/**
 * 固定比值的角，都在主值区间里：
 * sin 在 [-90°, 90°]，cos 在 [0°, 180°]，tan 在 (-90°, 90°)。
 */
interface SpecialAngle extends PiFraction {
  value: number;
}

const HALF = 0.5;
const S2 = Math.SQRT2 / 2;
const S3 = Math.sqrt(3) / 2;
const T3F = Math.sqrt(3) / 3;
const RT3 = Math.sqrt(3);

function negate(list: SpecialAngle[]): SpecialAngle[] {
  return list.map((a) => ({ ...a, value: -a.value, n: -a.n }));
}

const SIN_TABLE: SpecialAngle[] = [
  { value: 0, n: 0, d: 1 },
  { value: HALF, n: 1, d: 6 },
  { value: S2, n: 1, d: 4 },
  { value: S3, n: 1, d: 3 },
  { value: 1, n: 1, d: 2 },
  ...negate([
    { value: HALF, n: 1, d: 6 },
    { value: S2, n: 1, d: 4 },
    { value: S3, n: 1, d: 3 },
    { value: 1, n: 1, d: 2 },
  ]),
];

const COS_TABLE: SpecialAngle[] = [
  { value: 1, n: 0, d: 1 },
  { value: S3, n: 1, d: 6 },
  { value: S2, n: 1, d: 4 },
  { value: HALF, n: 1, d: 3 },
  { value: 0, n: 1, d: 2 },
  { value: -HALF, n: 2, d: 3 },
  { value: -S2, n: 3, d: 4 },
  { value: -S3, n: 5, d: 6 },
  { value: -1, n: 1, d: 1 },
];

const TAN_TABLE: SpecialAngle[] = [
  { value: 0, n: 0, d: 1 },
  { value: T3F, n: 1, d: 6 },
  { value: 1, n: 1, d: 4 },
  { value: RT3, n: 1, d: 3 },
  ...negate([
    { value: T3F, n: 1, d: 6 },
    { value: 1, n: 1, d: 4 },
    { value: RT3, n: 1, d: 3 },
  ]),
];

const TABLES: Record<TrigFn, SpecialAngle[]> = { sin: SIN_TABLE, cos: COS_TABLE, tan: TAN_TABLE };

/** 比值是不是固定比值表里的那个数（浮点误差内）。 */
function specialAngle(fn: TrigFn, value: number): SpecialAngle | null {
  for (const entry of TABLES[fn]) {
    if (Math.abs(value - entry.value) < 1e-9) return entry;
  }
  return null;
}

/** n/d · π 写成文字：π/6、2π/3、-π/4、π、0。 */
export function formatPiFraction(f: PiFraction): string {
  if (f.n === 0) return '0';
  if (f.d === 1) return f.n === 1 ? 'π' : f.n === -1 ? '-π' : `${f.n}π`;
  const numer = f.n === 1 ? '' : f.n === -1 ? '-' : String(f.n);
  return `${numer}π/${f.d}`;
}

/**
 * 一个角的文字写法。
 *
 * 角度制写 `30°`，弧度制是固定比值时写 `π/6`，否则写小数。
 */
export function formatAngle(rad: number, unit: TrigUnit, fraction?: PiFraction): string {
  if (unit === 'deg') return `${formatNumber((rad * 180) / Math.PI)}°`;
  if (fraction) return formatPiFraction(fraction);
  return formatNumber(rad);
}

/** 角度在给定单位下的数值：角度制是 30，弧度制是 π/6。 */
export function angleValue(rad: number, unit: TrigUnit): number {
  if (unit !== 'deg') return rad;
  const deg = (rad * 180) / Math.PI;
  // π/6 换算回来是 29.999999999999996：整数度抹掉浮点尾巴
  const rounded = Math.round(deg);
  return Math.abs(deg - rounded) < 1e-9 ? rounded : deg;
}

/** 方程 readEquation 读出来的三角方程解。 */
export interface TrigSolution {
  variable: string;
  /** 解出的角（弧度），主值区间内 */
  rad: number;
  /** 解是 π 的有理数倍时给出 */
  fraction?: PiFraction;
  /** 角的文字：30° 或 π/6（近似解是小数） */
  text: string;
  /** 是不是近似值（比值不在固定比值表里） */
  approximate: boolean;
}

/** 左边或右边是 sin/cos/tan 的单变量调用。 */
function trigCallOf(expr: Expr): { fn: TrigFn; variable: string } | null {
  if (expr.kind !== 'call' || !isTrigFn(expr.name) || expr.args.length !== 1) return null;
  const arg = expr.args[0]!;
  if (arg.kind !== 'variable') return null;
  return { fn: expr.name, variable: arg.name };
}

/** 不含未知量、能算成一个数的式子。 */
function constantOf(expr: Expr): number | null {
  const out = evaluate(expr, { vars: {}, fns: {} });
  return out.ok ? out.value : null;
}

/**
 * 解三角方程：sin x = 1/2、cos x = √3/2、tan x = 1 这类。
 *
 * 不是三角方程返回 null（交给普通方程去解）；
 * 比值超出定义域（sin x = 2）给明确的话。
 *
 * 只解左边（或右边）是单个 sin/cos/tan(变量) 的方程，
 * 系数、平方、倍角都不在这一轮 —— 解不了返回 null，让普通方程给出说明。
 */
export function solveTrigEquation(expr: Expr, unit: TrigUnit): Result<TrigSolution | null> {
  if (expr.kind !== 'equation') return ok(null);

  const direct = trigCallOf(expr.left);
  const reversed = trigCallOf(expr.right);
  let call: { fn: TrigFn; variable: string } | null = null;
  let value: number | null = null;
  if (direct) {
    call = direct;
    value = constantOf(expr.right);
  } else if (reversed) {
    call = reversed;
    value = constantOf(expr.left);
  }
  if (!call || value === null) return ok(null);

  const { fn, variable } = call;
  const bounded = fn === 'sin' || fn === 'cos';
  if (bounded && Math.abs(value) > 1 + 1e-12) {
    return err({ code: 'domain', message: `${fn} 的值要在 -1 到 1 之间` });
  }
  const v = bounded ? Math.max(-1, Math.min(1, value)) : value;

  const special = specialAngle(fn, v);
  let rad: number;
  let fraction: PiFraction | undefined;
  if (special) {
    rad = (special.n * Math.PI) / special.d;
    fraction = { n: special.n, d: special.d };
  } else if (fn === 'sin') {
    rad = Math.asin(v);
  } else if (fn === 'cos') {
    rad = Math.acos(v);
  } else {
    rad = Math.atan(v);
  }

  const text = formatAngle(rad, unit, fraction);
  return ok({
    variable,
    rad,
    ...(fraction ? { fraction } : {}),
    text,
    approximate: !special,
  });
}
