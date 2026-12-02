import type { RecognizedLine, Recognizer } from './types.js';

export interface CascadeOptions {
  /** 首选后端 */
  primary: Recognizer;
  /** 备用后端 */
  fallback: Recognizer;
  /**
   * 判断首选后端的结果是否可用。
   *
   * 端侧符号模型很快，但切分在密集手写上会出错；
   * 多模态模型看整行图像，能处理符号互相重叠的情况，
   * 慢一些但更稳。两者互补。
   */
  isAcceptable: (lines: readonly RecognizedLine[]) => boolean;
}

/**
 * 串联两个识别后端。
 *
 * 首选后端的结果可用就用它，否则用备用后端。
 * 这样在规整手写上走快路径，在潦草手写上自动退到更稳的路径。
 */
export function createCascadeRecognizer(options: CascadeOptions): Recognizer {
  return {
    async recognize(strokes) {
      let primaryError: unknown = null;
      try {
        const result = await options.primary.recognize(strokes);
        if (options.isAcceptable(result.lines)) return result;
      } catch (error) {
        primaryError = error;
      }
      try {
        return await options.fallback.recognize(strokes);
      } catch (error) {
        if (primaryError) throw primaryError;
        throw error;
      }
    },
  };
}

