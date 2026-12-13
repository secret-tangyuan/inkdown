import { lex, parse } from '@inkdown/core';
import { createCascadeRecognizer, type RecognizedLine, type Recognizer } from '@inkdown/recognizer';

/** 一串符号文本能不能解析成算式。 */
export function isParsable(texts: readonly string[]): boolean {
  if (texts.length === 0) return false;
  const lexed = lex(texts.map((text) => ({ text, confidence: 1 })));
  if (!lexed.ok) return false;
  return parse(lexed.value).ok;
}

/**
 * 判断首选后端这一行的结果是否可用。
 *
 * 条件是整行都能解析成算式。
 * 端侧符号模型在潦草手写上会把几个符号切成一坨，
 * 这时解析会失败，交给多模态模型复核。
 *
 * **按行判**：一页十行里只有一行切错了，就只有那一行去复核。
 */
export function isAcceptableLine(line: RecognizedLine): boolean {
  if (line.tokens.length === 0) return false;
  return isParsable(line.tokens.map((t) => t.text));
}

/** 整页都可用的判据（级联之外的地方用）。 */
export function isAcceptableResult(lines: readonly RecognizedLine[]): boolean {
  if (lines.length === 0) return false;
  return lines.every((line) => isAcceptableLine(line));
}

export interface BackendChoice {
  /** 识别引擎 id */
  id: string;
  /** 显示名 */
  label: string;
}

/**
 * 组装识别后端。
 *
 * 端侧符号模型快，但切分在潦草手写上会出错；
 * 多模态模型看整行图像，慢一些但更稳。
 * 两者串成一条链：首选引擎的结果解析不成算式时，自动换用另一个复核。
 */
export async function buildRecognizer(
  create: (id: string) => Promise<Recognizer>,
  preferred: BackendChoice,
  verify?: BackendChoice,
): Promise<{ recognizer: Recognizer; note: string }> {
  const primary = await create(preferred.id);
  if (!verify) {
    return { recognizer: primary, note: preferred.label };
  }
  const fallback = await create(verify.id);
  const cascade = createCascadeRecognizer({
    primary,
    fallback,
    isAcceptable: isAcceptableLine,
  });
  return { recognizer: cascade, note: `${preferred.label} / ${verify.label}` };
}
