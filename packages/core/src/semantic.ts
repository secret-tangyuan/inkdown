/**
 * 语义评估：把识别结果与真值都解析成表达式，比较求值结果。
 *
 * 逐字符匹配不反映实际用途——用户要的是"算出来的对不对"，
 * 识别成 86 还是 8 6，只要值相同就是对的。
 */
import { evaluate, lex, parse } from '@inkmath/core';

export interface SemanticScore {
  total: number;
  /** 真值与识别都能求值，且数值相等 */
  valueCorrect: number;
  /** 真值能求值，识别不能求值 */
  evalFailed: number;
  /** 真值本身不能求值，跳过 */
  skipped: number;
}

/** 真值字符串（空格分隔的符号）转成可解析的表达式文本。 */
export function toExpressionText(tokens: readonly string[]): string {
  return tokens.join(' ').replace(/\s+/g, '').replace(/\bplus\b/g, '+');
}

export function evaluateTokens(tokens: readonly string[]): { ok: boolean; value?: number } {
  const text = toExpressionText(tokens);
  if (!text) return { ok: false };
  const lexed = lex(tokens.map((t) => ({ text: t, confidence: 1 })));
  if (!lexed.ok) return { ok: false };
  const parsed = parse(lexed.value);
  if (!parsed.ok) return { ok: false };
  const result = evaluate(parsed.value);
  if (!result.ok) return { ok: false };
  return { ok: true, value: result.value };
}

/** 比较一组真值与一组识别结果，返回语义指标。 */
export function scoreSemantic(
  truth: readonly string[][],
  got: readonly string[][],
): SemanticScore {
  let total = 0;
  let valueCorrect = 0;
  let evalFailed = 0;
  let skipped = 0;
  for (let i = 0; i < truth.length; i++) {
    const t = evaluateTokens(truth[i]!);
    if (!t.ok) { skipped++; continue; }
    total++;
    const g = evaluateTokens(got[i] ?? []);
    if (g.ok && Math.abs(g.value! - t.value!) < 1e-9) valueCorrect++;
    else evalFailed++;
  }
  return { total, valueCorrect, evalFailed, skipped };
}
