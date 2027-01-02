import { analyzePage, type Row } from './page.js';
import { attachColumns } from './region.js';
import type { RecognizedLine, Recognizer } from './types.js';

export interface CascadeOptions {
  /** 首选后端 */
  primary: Recognizer;
  /** 备用后端 */
  fallback: Recognizer;
  /**
   * 判断首选后端这一行的结果是否可用。
   *
   * 端侧符号模型很快，但切分在密集手写上会出错；
   * 多模态模型看整行图像，能处理符号互相重叠的情况，
   * 慢一些但更稳。两者互补。
   */
  isAcceptable: (line: RecognizedLine) => boolean;
}

/**
 * 串联两个识别后端，**按行**复核。
 *
 * 首选后端的结果可用就用它，否则这一行交给备用后端。
 * 这样在规整手写上走快路径，在潦草手写上自动退到更稳的路径。
 *
 * **复核是按行的**：一页十行里只有一行切错了，就只有那一行去问多模态。
 * 整页一起复核的话，慢的那条路每次都要跑满 ——
 * 而它慢十几倍。
 *
 * 备用后端不可用时（推理服务没起来、加载中、崩溃），或者它一个符号都没交出来时，
 * 仍然交出首选后端的结果：识别不出完美的式子，
 * 也比一句"识别失败"有用 —— 用户至少能看到写了什么，
 * 再决定要不要改写。但要说明复核没跑成，
 * 否则用户会把没复核过的结果当成最终答案。
 */
export function createCascadeRecognizer(options: CascadeOptions): Recognizer {
  const readRow = async (row: Row): Promise<RecognizedLine> => {
    let primaryLine: RecognizedLine | null = null;
    let primaryError: unknown = null;
    try {
      primaryLine = await options.primary.read(row);
      if (options.isAcceptable(primaryLine)) return primaryLine;
    } catch (error) {
      primaryError = error;
    }

    try {
      const fallbackLine = await options.fallback.read(row);
      // 备用后端一个符号都没交出来（多模态转写不出式子）时，不能把首选结果丢掉：
      // 首选的切分哪怕有错，也比纸面上什么都不显示有用
      if (fallbackLine.tokens.length === 0 && primaryLine && primaryLine.tokens.length > 0) {
        return { ...primaryLine, note: '复核没有给出结果，显示的是首选引擎的识别' };
      }
      return fallbackLine;
    } catch (fallbackError) {
      // 首选后端有结果就交它，别把已经识别出来的东西丢掉
      if (primaryLine) {
        return { ...primaryLine, note: '复核未生效，结果可能不准确' };
      }
      if (primaryError) throw primaryError;
      throw fallbackError;
    }
  };

  return {
    read: readRow,
    async recognize(strokes, options) {
      const lines: RecognizedLine[] = [];
      const notes: string[] = [];
      for (const row of analyzePage(strokes, options?.rowEdits)) {
        if (row.strokes.length === 0) continue;
        try {
          const line = await readRow(row);
          lines.push(line);
          if (line.note) notes.push(line.note);
        } catch {
          // 一行读不出来不影响别的行：这一行就空着
        }
      }
      // 竖式是跨行的构造，得等所有行都读完了才知道
      attachColumns(lines);
      return { lines, ...(notes.length ? { note: notes[0] } : {}) };
    },
  };
}
