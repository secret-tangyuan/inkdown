import { hasStructure, lex, parse, parseLayout } from '@inkdown/core';
import { createCascadeRecognizer, type RecognizedLine, type Recognizer } from '@inkdown/recognizer';
import { SCORE_FLOOR_MAX, SCORE_FLOOR_MIN } from './settings';

/** 一串符号文本能不能解析成算式。 */
export function isParsable(texts: readonly string[]): boolean {
  if (texts.length === 0) return false;
  const lexed = lex(texts.map((text) => ({ text, confidence: 1 })));
  if (!lexed.ok) return false;
  return parse(lexed.value).ok;
}

/**
 * 这一行能不能解析成算式。
 *
 * 有上下结构（分式、根号、上下标）时走结构树：
 * 分子分母上下叠着，扁平的那串记号拼不出原意 ——
 * "a n" 是两个变量，不是分数。
 */
function lineParses(line: RecognizedLine): boolean {
  // 竖式：几行是一道题，列检测器已经把它认出来了
  if (line.column) return true;
  if (line.layout && hasStructure(line.layout)) {
    return parseLayout(line.layout).ok;
  }
  return isParsable(line.tokens.map((t) => t.text));
}

/**
 * 复核门槛：平均分低于这个数的行送去复核。
 *
 * 分数是求解器给的：每个字形一项（分类项减掉基准），
 * 再减去边界与文法罚分。平均分 = 总分 ÷ 字形数，
 * 免得长行光靠项数就吃亏。
 *
 * 定这个数靠 dev 集（`tools/score_curve.mjs`）：
 * 门槛 -0.4 时，横排四则集里 18.8% 的行送去复核，
 * 留下的行里 89% 是对的；再放宽到 -1.0，复核率降到 12.2%
 * （那已经全是解析不成的行），留下的行里只有 84% 是对的。
 * 换句话说：多复核 6.6 个点，换来留下的读法准 2 个点 ——
 * 多模态复核慢，这个取舍按复核率算。
 */
export const SCORE_FLOOR = -0.4;

/**
 * 当前的复核门槛。
 *
 * 默认是上面那个数（dev 集上定的 ✓）；界面的「高级」里可以调 ——
 * 写得潦草、多复核几行更稳，就把门槛调低。
 */
let scoreFloor = SCORE_FLOOR;

export function getScoreFloor(): number {
  return scoreFloor;
}

export function setScoreFloor(value: number): void {
  if (!Number.isFinite(value)) return;
  scoreFloor = Math.min(SCORE_FLOOR_MAX, Math.max(SCORE_FLOOR_MIN, value));
}

/**
 * 判断首选后端这一行的结果是否可用。
 *
 * 两条：
 *
 * 1. **解析得成算式** —— 解析不成的行给不出答案，
 *    送去复核才有机会。结构性行（分式、角标）走的是老路，
 *    没有分数，只有这一条。
 * 2. **分数够高** —— 解析得成不等于读对了：
 *    "3 + 5" 读成 "3 - 5" 照样解析得成。
 *    求解器给的连续分就是给这件事用的：
 *    分低说明这一行里有拿不准的符号，送去复核。
 *
 * **按行判**：一页十行里只有一行切错了，就只有那一行去复核。
 */
export function isAcceptableLine(line: RecognizedLine): boolean {
  if (line.tokens.length === 0) return false;
  if (!lineParses(line)) return false;
  if (line.score === undefined) return true;
  return line.score / line.tokens.length >= scoreFloor;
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
