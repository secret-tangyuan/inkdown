import type { Stroke } from '@inkmath/ink';
import type { Box } from '@inkmath/ink';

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
}

export interface RecognitionResult {
  lines: RecognizedLine[];
}

export interface Recognizer {
  recognize(strokes: readonly Stroke[]): Promise<RecognitionResult>;
}
