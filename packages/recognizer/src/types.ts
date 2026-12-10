import type { Stroke } from '@inkdown/ink';
import type { Box } from '@inkdown/ink';
import type { LayoutNode } from '@inkdown/core';

export interface RecognizedToken {
  text: string;
  /**
   * 识别置信度 0..1。
   *
   * 拿不到时留空，不要填一个假的数：
   * 多模态模型只输出式子、不给置信度，
   * 填一个固定值等于在界面上显示一个编出来的百分比。
   */
  confidence?: number;
  bbox: Box;
}

export interface RecognizedLine {
  id: string;
  tokens: RecognizedToken[];
  bbox: Box;
  /**
   * 这一行的结构树：分式、根号、上下标都靠它。
   *
   * 没有结构时就是一行横排的符号 —— 那是绝大多数情况，
   * 结构树只是给"上下叠着"的那几行多一层描述。
   */
  layout?: LayoutNode;
}

export interface RecognitionResult {
  lines: RecognizedLine[];
  /**
   * 结果不完整时的说明。
   *
   * 级联里首选后端的结果不好用、备用后端又连不上时，
   * 仍然把首选后端的识别结果交出去 —— 但要说明白"复核没跑成"，
   * 不能让用户以为这就是最终答案。
   */
  note?: string;
}

export interface Recognizer {
  recognize(strokes: readonly Stroke[]): Promise<RecognitionResult>;
}
