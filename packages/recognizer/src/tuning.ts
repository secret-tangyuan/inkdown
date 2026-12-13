/**
 * 识别的高级旋钮：界面里一处集中调，底层各处读同一份。
 *
 * 为什么不是每个后端各调各的：
 * 这些旋钮是**识别这一层**的事（切分松紧、候选数），
 * 散在各个后端的参数里，就得每个后端各写一份界面 ——
 * 加一个旋钮要改五个地方。
 *
 * 为什么只留几个：
 * 旋钮一多，界面就成了参数的展台，用户要问"我该调哪个"；
 * 而且默认值是量出来的（dev 集上扫的），
 * 大多数人不需要动。留几个真能救命的：写得挤、写得散，各调一处。
 *
 * 默认值与"什么都不调"完全一样 —— 调了才有区别。
 */

/** 识别的高级设置。 */
export interface RecognitionTuning {
  /**
   * 切分松紧：间隙到这个比例（相对字高）就算"多半要切开"。
   *
   * 写得紧（小间隙）就调小：多切几刀，
   * 免得两个符号被并成一个；写得散就调大。
   */
  cutMid: number;
  /**
   * 分类器给几个候选。
   *
   * 越多越慢，认错时的回旋余地越大。
   */
  topK: number;
  /** 要不要认结构（分式、根号、角标）。 */
  structures: boolean;
}

export const DEFAULT_TUNING: RecognitionTuning = {
  cutMid: 0.05,
  topK: 8,
  structures: true,
};

/** 切分松紧的可调范围（与字高的比例）。 */
export const CUT_MID_MIN = 0.03;
export const CUT_MID_MAX = 0.16;

/** 候选数的可选值。 */
export const TOP_K_CHOICES = [4, 8, 12] as const;

let current: RecognitionTuning = { ...DEFAULT_TUNING };

/** 当前的设置。 */
export function getTuning(): RecognitionTuning {
  return current;
}

/** 改设置（只给要改的字段）。 */
export function setTuning(next: Partial<RecognitionTuning>): void {
  current = {
    cutMid: clamp(next.cutMid ?? current.cutMid, CUT_MID_MIN, CUT_MID_MAX),
    topK: next.topK ?? current.topK,
    structures: next.structures ?? current.structures,
  };
}

/** 恢复默认。 */
export function resetTuning(): void {
  current = { ...DEFAULT_TUNING };
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}
