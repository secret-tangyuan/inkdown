import type { Stroke } from '@inkdown/ink';

/**
 * 分类器接口。
 *
 * **分类器给候选，不给答案。**
 * 以前只给 argmax：一个符号要么是 `x` 要么是 `×`，
 * 上下文再合理也没机会翻盘（乘号与字母 x 画得一模一样）。
 * 现在给前 k 个候选与它们的概率，剩下的交给求解器裁决 ——
 * 分类器说"这可能是 x（0.6），也可能是 ×（0.35）"，
 * 求解器看上下文选一个。
 */
export interface Candidate {
  label: string;
  /** 概率 0..1 */
  prob: number;
}

/** 把一组笔画分类成若干候选（按概率从大到小）。 */
export type Classify = (strokes: readonly Stroke[]) => Promise<Candidate[]>;

/**
 * 从 logits 里取前 k 个候选。
 *
 * 温度 T 越大，分布越平（分布更平均），
 * 越小的概率差就越显著 —— 候选之间的差距决定求解器还有多少余地。
 */
export function topK(
  logits: ArrayLike<number>,
  labels: readonly string[],
  k = 3,
  temperature = 1,
): Candidate[] {
  const n = Math.min(logits.length, labels.length);
  if (n === 0) return [];
  let max = -Infinity;
  for (let i = 0; i < n; i++) if (logits[i]! > max) max = logits[i]!;
  const t = Math.max(0.05, temperature);
  const exps: number[] = new Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const v = Math.exp((logits[i]! - max) / t);
    exps[i] = v;
    sum += v;
  }
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => exps[b]! - exps[a]!);
  return order.slice(0, Math.max(1, k)).map((i) => ({
    label: labels[i] ?? '?',
    prob: sum > 0 ? exps[i]! / sum : 0,
  }));
}

/**
 * 候选的概率下限。
 *
 * 前 k 个之外的标签也有可能才是对的（分类器把它们排在后面了）。
 * 给它们一个比第 k 名还小的固定概率，
 * 求解器不会因为"没进前 k"就把这条路彻底否掉 ——
 * 但也永远不会优先选它。
 */
export function candidateFloor(candidates: readonly Candidate[]): number {
  if (!candidates.length) return 1e-6;
  const last = candidates[candidates.length - 1]!;
  return Math.max(1e-6, last.prob * 0.1);
}
