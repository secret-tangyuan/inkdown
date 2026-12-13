import type { Candidate } from './classify.js';

/**
 * 打分：一条读法有多可信。
 *
 * 以前是 0/1：整行能解析成算式就是 1000，不能就是 0。
 * 一个符号认错，整行的分就没了 —— 求解器没有回旋的余地。
 *
 * 现在是连续分，四项相加：
 *
 * ```
 * 分 = Σ 分类项 log P(标签) / T        分类器怎么说（主导项）
 *    + Σ 边界项 切分先验                这个间隙该不该切
 *    + Σ 文法项 文法代价                这一串符号接不接得上
 *    + 收尾项                          整行写完了没有
 * ```
 *
 * 各项的权重集中在 `DEFAULT_WEIGHTS` 一处，
 * 在 dev 集上调，test 集只报不算。
 */

/** 权重。 */
export interface ScoreWeights {
  /** 分类项的温度：越大越平滑 */
  temperature: number;
  /** 文法项的权重 */
  grammar: number;
  /** 边界项的权重 */
  boundary: number;
  /** 跨过固定切点的罚（很大：跨过去几乎不可能对） */
  fixedMerge: number;
  /** 收尾项：整行没写完的罚 */
  unfinished: number;
  /** 收尾项：整行走偏了的罚 */
  invalid: number;
}

export const DEFAULT_WEIGHTS: ScoreWeights = {
  temperature: 1,
  grammar: 1,
  boundary: 1,
  fixedMerge: 20,
  unfinished: 1.5,
  invalid: 12,
};

/**
 * 切分的先验。
 *
 * 间隙越大越可能是两个符号 —— 但不是越大越可能：
 * 两个挨得很近的符号照样是两个符号。
 * 用一个 sigmoid 描述"切开"的可能性。
 */
export function cutProbability(gap: number): number {
  const mid = 0.08;
  const slope = 0.045;
  return 1 / (1 + Math.exp(-(gap - mid) / slope));
}

/** 切开的代价：间隙越小，切开越可疑。 */
export function cutCost(gap: number): number {
  const p = Math.min(0.999999, Math.max(1e-6, cutProbability(gap)));
  return -Math.log(p);
}

/** 合上的代价：间隙越大，合上越可疑。 */
export function mergeCost(gap: number): number {
  const p = Math.min(0.999999, Math.max(1e-6, cutProbability(gap)));
  return -Math.log(1 - p);
}

/** 分类项：候选标签的概率取对数。 */
export function labelCost(candidate: Candidate, floor: number, temperature: number): number {
  const prob = Math.max(floor, candidate.prob);
  return Math.log(prob) / Math.max(0.05, temperature);
}

/**
 * 形状先验：小而方的块多半是点，扁而宽的多半是减号。
 *
 * 这是老路径里 `overrideByShape` 那条硬规则的知识 ——
 * 当时它是"改判"（小就一定是点），现在是**改概率**：
 * 形状像点，就把点这个候选的概率抬上去；不像，就压下去。
 *
 * 为什么改概率而不是另加一项：分数是各项概率的对数之和，
 * 改概率落在同一把尺子上（最多抬到 1，对数差有界）；
 * 另加一项的话，加分的力度会随字形个数累加 ——
 * 拆得越碎加分越多，求解器会拼命拆。
 *
 * 为什么要分两种形状：老规则只看"小不小"，
 * 于是短短的减号也被改判成点（实测 17 次）。
 * 真正的小点有两个特点：**两个方向都小**，而且**贴着行的底**（小数点）；
 * 减号是**扁的**、且**悬在行中间**。
 *
 * 尺寸按字高归一，位置按行底算 —— 语料里小数点画成一条短横
 * （实测宽 17 高 6 像素），光看形状跟减号一模一样，
 * 靠"比行底高多少"才分得开。
 */

/** 形状像点时，点这个候选的概率至少抬到这么高。 */
export const DOT_PRIOR = 0.85;
/** 形状像点时，别的候选的概率压到原来的这个比例。 */
export const DOT_SUPPRESS = 0.15;
/** 形状像减号时，减号这个候选的概率至少抬到这么高。 */
export const DASH_PRIOR = 0.6;

/** 小于这个比例（相对字高）算"小"。 */
const SMALL_RATIO = 0.35;
/** 高度小于这个比例算"扁"。 */
const FLAT_RATIO = 0.2;
/** 记号中心离行底小于这个比例（相对字高）算"贴着底"。 */
const LOW_RATIO = 0.45;

/** 这一块的形状像什么。 */
export type GlyphShape = 'dot' | 'dash' | 'none';

/**
 * 这一块该长什么样。
 *
 * 只对单笔的字形说 —— 两笔以上的是别的符号
 * （等号的两条横线、分数线的横杠），形状先验对它们没话说。
 */
export function shapeOf(
  box: { x: number; y: number; w: number; h: number },
  charHeight: number,
  strokes: number,
  rowBottom: number,
): GlyphShape {
  if (charHeight <= 0 || strokes !== 1) return 'none';
  const small = box.w <= charHeight * SMALL_RATIO && box.h <= charHeight * SMALL_RATIO;
  const flat = box.h <= charHeight * FLAT_RATIO;
  // 记号中心离行底有多远（相对字高）：小数点贴着底，减号悬在中间
  const above = rowBottom - (box.y + box.h / 2);
  const low = above <= charHeight * LOW_RATIO;

  if (small && low) return 'dot';
  if (flat && !low && box.w > charHeight * SMALL_RATIO) return 'dash';
  return 'none';
}

/**
 * 按形状先验调整候选的概率。
 *
 * 几何给的是先验，不是判决：分类器与文法仍然可以推翻它
 * （抬到 0.85 而不是 1，翻盘还是可能的）。
 */
export function adjustByShape(prob: number, label: string, shape: GlyphShape): number {
  if (shape === 'dot') {
    return label === '.' ? Math.max(prob, DOT_PRIOR) : prob * DOT_SUPPRESS;
  }
  if (shape === 'dash') {
    return label === '-' ? Math.max(prob, DASH_PRIOR) : prob * (1 - DASH_PRIOR * 0.5);
  }
  return prob;
}
