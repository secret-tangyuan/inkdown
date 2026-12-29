import type { Stroke } from '@inkdown/ink';
import type { Box } from '@inkdown/ink';
import type { InterpreterId, LayoutNode } from '@inkdown/core';
import type { Row, RowEdit } from './page.js';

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
  /**
   * 这一行的标识。
   *
   * 行的签名就是这一行笔画的 id 串（`page.ts` 的 `signatureOf`）——
   * 界面按它把识别结果对回纸面上的那一行，不用再靠包围盒重叠去猜。
   */
  id: string;
  tokens: RecognizedToken[];
  bbox: Box;
  /**
   * 这一行是竖式的一部分。
   *
   * 竖式跨行：几行右对齐的数才是一道题，
   * 单独看每一行都只是一串数字。
   */
  column?: ColumnInfo;
  /**
   * 这一行的结构树：分式、根号、上下标都靠它。
   *
   * 没有结构时就是一行横排的符号 —— 那是绝大多数情况，
   * 结构树只是给"上下叠着"的那几行多一层描述。
   */
  layout?: LayoutNode;
  /**
   * 这一行该怎么读，由模型挑的。
   *
   * 模型只挑解释器（算式、赋值、恒等式、方程、不等式、解集），
   * 数值一律由 core 算。挑错或没挑时，core 按自己的顺序来。
   */
  kind?: InterpreterId;
  /**
   * 这一行的连续分：越大越可信。
   *
   * 求解器给的（分数是各项概率的对数之和减去各项罚分）。
   * 没有走求解器的行没有这个数 —— 别拿别处的分来填。
   */
  score?: number;
  /**
   * 这一行上的说明。
   *
   * 按行复核时，复核没跑成只影响这一行 —— 说明也只挂在这一行上，
   * 不再是整页一句"复核未生效"。
   */
  note?: string;
}

/** 竖式：几行右对齐的数。 */
export interface ColumnInfo {
  op: '+' | '-' | '×' | '÷';
  /** 上数 */
  top: string;
  /** 下数 */
  bottom: string;
  /** 算出来的结果 */
  result: string;
  /** 这一行是不是竖式的最后一行（答案画在它右边） */
  last: boolean;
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

export interface RecognizeOptions {
  /** 用户手动改分行的操作（并/拆） */
  rowEdits?: readonly RowEdit[];
}

export interface Recognizer {
  /**
   * 读一整页：先分行，再逐行读。
   *
   * 这是薄封装 —— 真正干活的是 `read`。
   * 级联按行复核时走的是 `read`：只有没被接受的行才送备用后端，
   * 别的行根本不碰慢的那条路。
   */
  recognize(strokes: readonly Stroke[], options?: RecognizeOptions): Promise<RecognitionResult>;
  /** 读一行。 */
  read(row: Row): Promise<RecognizedLine>;
}
