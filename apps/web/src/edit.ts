/**
 * 手动修改识别结果。
 *
 * 用户点一下规整后的符号，可以把它改成别的符号、在它前面或后面加一个、
 * 或者删掉它。修改按"这一行的笔画集合"记：同一批笔迹再识别一次，
 * 修改照样套回去；笔迹变了，修改自然作废。
 */
import type { Box } from '@inkdown/ink';

/**
 * 修改后的一个符号。
 *
 * from 指向识别结果里的第几个符号：改过的符号仍然贴着原来的笔迹，
 * 插入的符号没有 from，也就没有位置可贴。
 */
export interface Slot {
  text: string;
  from?: number;
}

export interface TokenEdits {
  /** 第一次修改时识别出的符号文本，用来确认后来的识别结果没变 */
  base: string[];
  /** 修改后的符号序列 */
  slots: Slot[];
}

export interface EditableToken {
  text: string;
  bbox: Box;
  confidence?: number;
}

export function textsOf(tokens: readonly { text: string }[]): string[] {
  return tokens.map((t) => t.text);
}

/** 识别结果转成可修改的序列：每个符号都记着自己来自第几个。 */
export function slotsOf(tokens: readonly { text: string }[]): Slot[] {
  return tokens.map((t, i) => ({ text: t.text, from: i }));
}

export function replaceAt(slots: readonly Slot[], index: number, text: string): Slot[] {
  if (index < 0 || index >= slots.length) return [...slots];
  const out = [...slots];
  out[index] = { ...out[index]!, text };
  return out;
}

/** 在 index 处插入一个符号（0 表示插到最前面）。 */
export function insertAt(slots: readonly Slot[], index: number, text: string): Slot[] {
  const at = Math.max(0, Math.min(slots.length, index));
  return [...slots.slice(0, at), { text }, ...slots.slice(at)];
}

export function removeAt(slots: readonly Slot[], index: number): Slot[] {
  if (index < 0 || index >= slots.length) return [...slots];
  return [...slots.slice(0, index), ...slots.slice(index + 1)];
}

const NO_BOX: Box = { x: 0, y: 0, w: 0, h: 0 };

/**
 * 把修改套回识别结果。
 *
 * 识别结果和 base 对不上（换了引擎、笔迹变了）就不套，
 * 返回未修改的符号，由调用方把这份过期的修改丢掉。
 * 手动改过的符号不再带置信度：那个数字说的是模型怎么想，不是用户怎么改。
 */
export function applyEdits<T extends EditableToken>(
  tokens: readonly T[],
  edits: TokenEdits | undefined,
): { tokens: T[]; edited: boolean } {
  if (!edits) return { tokens: [...tokens], edited: false };
  const same = edits.base.length === tokens.length
    && edits.base.every((text, i) => text === tokens[i]!.text);
  if (!same) return { tokens: [...tokens], edited: false };

  const out = edits.slots.map((slot): T => {
    const token = slot.from === undefined ? undefined : tokens[slot.from];
    if (!token) return { text: slot.text, bbox: NO_BOX } as T;
    return slot.text === token.text ? token : { ...token, text: slot.text, confidence: undefined };
  });
  return { tokens: out, edited: true };
}
