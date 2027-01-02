import { err, ok, type Result } from '../errors.js';
import type { Expr } from '../ir.js';
import { toPoly } from './simplify.js';
import {
  ZERO,
  ratDiv,
  ratIsZero,
  ratMul,
  ratNeg,
  ratSub,
  type Rational,
} from './rational.js';

/**
 * 多元一次方程组。
 *
 * 一个框里写着两条以上方程、未知数不止一个时，它们一起是一道方程组。
 * 系数用有理数，高斯消元全程精确 —— 0.1 + 0.2 那种浮点误差不会把
 * "无解"算成"有解"。
 *
 * 这一轮只解一次方程组（未知量一次方）；高次、非线性的不猜。
 */

/** 方程组解的情况。 */
export type SystemOutcome =
  /** 唯一解：变量名与对应的值（按变量名字母序） */
  | { kind: 'unique'; variables: string[]; values: Rational[] }
  /** 矛盾，无解 */
  | { kind: 'none' }
  /** 方程不够，有无穷多解 */
  | { kind: 'infinite'; variables: string[] };

/** 解一组方程（每个都形如 左边 = 右边）。 */
export function solveLinearSystem(equations: readonly Expr[]): Result<SystemOutcome> {
  if (equations.length === 0) {
    return err({ code: 'domain', message: '没有方程可解' });
  }

  const diffs = [];
  for (const eq of equations) {
    if (eq.kind !== 'equation') {
      return err({ code: 'syntax', message: '方程组里的每一行都应该是等式' });
    }
    const left = toPoly(eq.left);
    const right = toPoly(eq.right);
    if (!left || !right) {
      return err({ code: 'domain', message: '方程组里有化简不了的部分' });
    }
    const diff = left.sub(right);
    // 一次方程：每一项至多一个变量、次数是一
    for (const term of diff.entries()) {
      for (const exp of term.mon.vars.values()) {
        if (exp !== 1 || term.mon.vars.size > 1) {
          return err({ code: 'domain', message: '这一轮只解一次方程组' });
        }
      }
    }
    diffs.push(diff);
  }

  const names = new Set<string>();
  for (const diff of diffs) for (const name of diff.variables()) names.add(name);
  const variables = [...names].sort();
  if (variables.length === 0) {
    return err({ code: 'domain', message: '方程组里没有未知数' });
  }

  // 增广矩阵：每行是系数 + 常数项（移项后的右边）
  const matrix: Rational[][] = diffs.map((diff) => {
    const row: Rational[] = variables.map(() => ZERO);
    let constant = ZERO;
    for (const term of diff.entries()) {
      if (term.mon.vars.size === 0) {
        constant = term.coeff;
        continue;
      }
      const [name] = [...term.mon.vars.keys()];
      const at = variables.indexOf(name!);
      row[at] = term.coeff;
    }
    // left - right = 0 → 系数·x = -constant
    row.push(ratNeg(constant));
    return row;
  });

  const solved = rowReduce(matrix, variables.length);
  if (!solved.ok) return solved;
  const { rows, rank } = solved.value;

  // 全零系数但常数项不为 0：0 = c，矛盾
  for (let r = rank; r < rows.length; r++) {
    const row = rows[r]!;
    if (variables.every((_, c) => ratIsZero(row[c]!)) && !ratIsZero(row[variables.length]!)) {
      return ok({ kind: 'none' });
    }
  }
  if (rank < variables.length) {
    return ok({ kind: 'infinite', variables });
  }

  // 满秩：每一行的主元都是 1，其余位置为 0，最后一列就是解
  const values = rows.map((row) => row[variables.length]!);
  return ok({ kind: 'unique', variables, values });
}

/**
 * 行化简（高斯-若尔当消元）：主元归一，其他行全部消掉。
 *
 * 返回消元后的矩阵与秩。
 */
function rowReduce(matrix: Rational[][], cols: number): Result<{ rows: Rational[][]; rank: number }> {
  const rows = matrix.map((row) => [...row]);
  let rank = 0;
  for (let col = 0; col < cols && rank < rows.length; col++) {
    // 找主元：当前列从 rank 行往下挑第一个非零的
    let pivot = -1;
    for (let r = rank; r < rows.length; r++) {
      if (!ratIsZero(rows[r]![col]!)) { pivot = r; break; }
    }
    if (pivot < 0) continue;
    [rows[rank], rows[pivot]] = [rows[pivot]!, rows[rank]!];
    const pivotValue = rows[rank]![col]!;
    rows[rank] = rows[rank]!.map((v) => ratDiv(v, pivotValue));
    for (let r = 0; r < rows.length; r++) {
      if (r === rank) continue;
      const factor = rows[r]![col]!;
      if (ratIsZero(factor)) continue;
      rows[r] = rows[r]!.map((v, c) => ratSub(v, ratMul(factor, rows[rank]![c]!)));
    }
    rank++;
  }
  return ok({ rows, rank });
}

/** 一个值写回数字：整数就是整数，分数转成小数（与其它结果的写法一致）。 */
export function rationalToDisplay(value: Rational): number {
  return Number(value.n) / Number(value.d);
}
