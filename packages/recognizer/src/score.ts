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

/** 形状像点时，点这个候选的概率至少抬到这么高。 */
export const DOT_PRIOR = 0.85;
/** 形状像点时，别的候选的概率压到原来的这个比例。 */
export const DOT_SUPPRESS = 0.15;
/** 形状像减号时，减号这个候选的概率至少抬到这么高。 */
export const DASH_PRIOR = 0.6;

/** 权重。 */
export interface ScoreWeights {
  /** 分类项的温度：越大越平滑 */
  temperature: number;
  /**
   * 分类项的基准概率。
   *
   * **这是修长度偏置用的。**
   * 分类项是 log P(标签)，每个字形都带一项 —— 一个字形就是一项负数，
   * 于是"少几个字形"天然占便宜，求解器会一路往合并上走
   * （实测合并倾向让符号准确率掉了 7 个点）。
   *
   * 减掉一个基准就是把这个便宜抹掉：
   * 一个"正常"符号的概率（约 0.9）记 0 分，
   * 比它差才算亏，比它好算赚。
   * 这样"切几个符号"由几何与文法说了算，不由项数说了算。
   */
  baseline: number;
  /** 文法项的权重 */
  grammar: number;
  /** 边界项的权重 */
  boundary: number;
  /** 收尾项：整行没写完的罚 */
  unfinished: number;
  /** 收尾项：整行走偏了的罚 */
  invalid: number;
  /** 切分先验的中点：间隙到这个比例（相对字高）时，切开与合上一样可能 */
  cutMid: number;
  /** 切分先验的陡度：越小越接近 0/1 */
  cutSlope: number;
  /** 形状像点时，点这个候选的概率至少抬到这么高 */
  dotPrior: number;
  /** 形状像点时，别的候选的概率压到原来的这个比例 */
  dotSuppress: number;
  /** 形状像减号时，减号这个候选的概率至少抬到这么高 */
  dashPrior: number;
  /** 结构候选的几何分（分式、根号）的权重 */
  structure: number;
  /**
   * 固定切点的门槛（相对字高）。
   *
   * 间隙到这个比例以上，两个原子一定不是同一个符号 ——
   * 这是一条**硬约束**（求解器不许跨过去），
   * 门槛定得太小会把一个符号劈成两半（符号准确率掉得最狠的就是这个）。
   */
  fixedCut: number;
}

export const DEFAULT_WEIGHTS: ScoreWeights = {
  temperature: 1,
  baseline: 0.9,
  grammar: 1,
  boundary: 1,
  unfinished: 1.5,
  invalid: 12,
  cutMid: 0.05,
  cutSlope: 0.045,
  dotPrior: DOT_PRIOR,
  dotSuppress: DOT_SUPPRESS,
  dashPrior: DASH_PRIOR,
  structure: 1,
  fixedCut: 0.3,
};

/**
 * 切分的先验。
 *
 * 间隙越大越可能是两个符号 —— 但不是越大越可能：
 * 两个挨得很近的符号照样是两个符号。
 * 用一个 sigmoid 描述"切开"的可能性。
 */
export function cutProbability(gap: number, mid = DEFAULT_WEIGHTS.cutMid, slope = DEFAULT_WEIGHTS.cutSlope): number {
  return 1 / (1 + Math.exp(-(gap - mid) / slope));
}

/** 切开的代价：间隙越小，切开越可疑。 */
export function cutCost(
  gap: number,
  mid = DEFAULT_WEIGHTS.cutMid,
  slope = DEFAULT_WEIGHTS.cutSlope,
): number {
  const p = Math.min(0.999999, Math.max(1e-6, cutProbability(gap, mid, slope)));
  return -Math.log(p);
}

/** 合上的代价：间隙越大，合上越可疑。 */
export function mergeCost(
  gap: number,
  mid = DEFAULT_WEIGHTS.cutMid,
  slope = DEFAULT_WEIGHTS.cutSlope,
): number {
  const p = Math.min(0.999999, Math.max(1e-6, cutProbability(gap, mid, slope)));
  return -Math.log(1 - p);
}

/**
 * 分类项：候选标签的概率取对数，再减掉基准。
 *
 * 减基准是去长度偏置（见 `ScoreWeights.baseline`）：
 * 一个概率正好等于基准的字形记 0 分。
 */
export function labelCost(
  candidate: Candidate,
  floor: number,
  temperature: number,
  baseline = 0.9,
): number {
  const prob = Math.max(floor, candidate.prob);
  return Math.log(prob) / Math.max(0.05, temperature) - Math.log(Math.min(0.999, Math.max(1e-3, baseline)));
}

/**
 * 几何量离理想值有多远：平方罚分。
 *
 * @param value 实测值
 * @param ideal 理想值
 * @param tolerance 容忍度：差多少算"离谱"
 */
export function valuePenalty(value: number, ideal: number, tolerance: number): number {
  const t = Math.max(tolerance, 1e-3);
  const d = (value - ideal) / t;
  return d * d;
}

/**
 * 几何比值的罚分。
 *
 * 比值 1 记 0 分，偏离越远扣得越多（log 尺度上的高斯）——
 * 这样"横杠比内容宽一点"与"宽很多"是连续的，
 * 而不是一个布尔判据。
 *
 * @param ratio 比值（1 是理想值）
 * @param tolerance 容忍度：偏离多少算"离谱"（log 尺度的标准差）
 */
export function ratioPenalty(ratio: number, tolerance: number): number {
  const t = Math.max(tolerance, 1e-3);
  const d = Math.log(Math.max(ratio, 1e-6));
  return (d * d) / (2 * t * t);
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
export function adjustByShape(
  prob: number,
  label: string,
  shape: GlyphShape,
  priors: { dotPrior?: number; dotSuppress?: number; dashPrior?: number } = {},
): number {
  const dotPrior = priors.dotPrior ?? DOT_PRIOR;
  const dotSuppress = priors.dotSuppress ?? DOT_SUPPRESS;
  const dashPrior = priors.dashPrior ?? DASH_PRIOR;
  if (shape === 'dot') {
    return label === '.' ? Math.max(prob, dotPrior) : prob * dotSuppress;
  }
  if (shape === 'dash') {
    return label === '-' ? Math.max(prob, dashPrior) : prob * (1 - dashPrior * 0.5);
  }
  return prob;
}
