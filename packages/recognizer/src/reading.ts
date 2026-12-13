import type { LayoutNode } from '@inkdown/core';
import type { Box } from '@inkdown/ink';
import type { RecognizedToken } from './types.js';

/**
 * 读法的编辑：改一个符号、插一个、删一个。
 *
 * **两处要一起改**：记号流（`tokens`）与结构树（`layout`）。
 * 以前只改记号流，有结构的行（分式、根号、上下标）走的是结构树 ——
 * 用户点一下改个符号，纸面上纹丝不动。
 *
 * 结构树里的叶子与记号流**同序**：分子、横杠、分母依次，
 * 上标的基座与角标依次。所以"第几个符号"在两边指的是同一个东西，
 * 一份修改计划两边都能用。
 */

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

/** 一份修改计划：原第几个符号改成什么、后面插什么。 */
interface EditPlan {
  /** 原符号下标 → 改成的文本 */
  text: Map<number, string>;
  /** 原符号下标 → 跟在它后面插入的文本（-1 = 插在最前面） */
  inserts: Map<number, string[]>;
}

function buildPlan(edits: TokenEdits): EditPlan {
  const text = new Map<number, string>();
  const inserts = new Map<number, string[]>();
  let lastFrom: number | undefined;
  for (const slot of edits.slots) {
    if (slot.from === undefined) {
      const key = lastFrom ?? -1;
      const list = inserts.get(key) ?? [];
      list.push(slot.text);
      inserts.set(key, list);
      continue;
    }
    text.set(slot.from, slot.text);
    lastFrom = slot.from;
  }
  return { text, inserts };
}

/** 结构树里的叶子，按阅读顺序（与记号流同序）。 */
export function leavesOf(node: LayoutNode): LayoutNode[] {
  const out: LayoutNode[] = [];
  const walk = (current: LayoutNode): void => {
    switch (current.kind) {
      case 'leaf':
        out.push(current);
        return;
      case 'row':
      case 'stack':
        current.children.forEach(walk);
        return;
      case 'script':
        walk(current.base);
        walk(current.mark);
        return;
      case 'enclose':
        walk(current.body);
        return;
      case 'column':
        current.rows.forEach(walk);
    }
  };
  walk(node);
  return out;
}

/** 树里最高的叶子：插入的符号拿它当高度兜底。 */
function fallbackHeight(node: LayoutNode): number {
  let h = 0;
  for (const leaf of leavesOf(node)) {
    if (leaf.kind === 'leaf') h = Math.max(h, leaf.box.h);
  }
  return h;
}

/**
 * 插入的符号摆在哪。
 *
 * 没有原始笔迹就没有位置 —— 摆在它前一个符号的右边，
 * 高度跟那一行的高处齐平（横线本身没有高度，拿整行的高处兜底）。
 */
function insertedBox(anchor: Box | undefined, index: number, height: number): Box {
  if (!anchor) return { ...NO_BOX };
  const h = anchor.h > 0 ? anchor.h : height;
  const w = Math.max(h * 0.6, 4);
  const gap = Math.max(2, h * 0.12);
  return {
    x: anchor.x + anchor.w + gap + index * (w + gap),
    y: anchor.y,
    w,
    h,
  };
}

function unionBoxes(boxes: readonly Box[]): Box {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const b of boxes) {
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }
  if (!boxes.length) return { ...NO_BOX };
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** 把一份修改套到结构树上。 */
function rebuild(node: LayoutNode, plan: EditPlan, ctx: { next: number; height: number }): LayoutNode | null {
  switch (node.kind) {
    case 'leaf': {
      const index = ctx.next++;
      const changed = plan.text.get(index);
      const inserted = plan.inserts.get(index) ?? [];
      const extra = inserted.map((text, i) => ({
        kind: 'leaf' as const,
        text,
        box: insertedBox(node.box, i, ctx.height),
      }));
      if (changed === undefined) {
        // 这个符号被删了：插在它后面的符号顶它的位
        return extra.length ? rowNode(extra) : null;
      }
      const leaf: LayoutNode = { ...node, text: changed, confidence: undefined };
      if (!extra.length) return leaf;
      return rowNode([leaf, ...extra]);
    }
    case 'row': {
      const isRoot = ctx.next === 0;
      const children = node.children.flatMap((child) => {
        const rebuilt = rebuild(child, plan, ctx);
        return rebuilt ? [rebuilt] : [];
      });
      // 空掉的行仍然留着（只是没叶子）：
      // 分子、分母、基座、角标这些位置删空了，行还得在 ——
      // 不然整条分式就没了，纸上别的符号也跟着乱。
      // 叶子没了就是没了，记号流那边也是这么删的，两边对得上。
      // 插在最前面的符号：摆在整行第一个符号的左边
      const front = isRoot ? (plan.inserts.get(-1) ?? []) : [];
      if (!front.length) return { ...node, children };
      if (!children.length) return { ...node, children };
      const anchor = children[0]!.box;
      const extra = front.map((text, i) => ({
        kind: 'leaf' as const,
        text,
        box: { ...insertedBox(anchor, i, ctx.height), x: anchor.x - (front.length - i) * (anchor.w * 0.7) },
      }));
      return { ...node, children: [...extra, ...children] };
    }
    case 'stack': {
      // 分数线的三块是按位置定的：上、横杠、下。
      // 叶子按阅读顺序编号，所以先把上面的块走完，横杠才是下一个叶子。
      // 横杠不能改也不能插 —— 它画出来是一条线，不是可以点的符号。
      const [top, middle, bottom] = node.children;
      if (!top || !middle || !bottom) return null;
      const topNode = rebuild(top, plan, ctx);
      const barIndex = ctx.next;
      ctx.next++;
      // 横杠不是可以点的符号，用户改不到它 ——
      // 但它被删掉或被改过分式就不成立了，整条分式作废。
      const barText = middle.kind === 'leaf' ? middle.text : '';
      if (plan.text.get(barIndex) !== barText || (plan.inserts.get(barIndex)?.length ?? 0) > 0) return null;
      const bottomNode = rebuild(bottom, plan, ctx);
      if (!topNode || !bottomNode) return null;
      return { ...node, children: [topNode, middle, bottomNode] };    }
    case 'script': {
      const base = rebuild(node.base, plan, ctx);
      const mark = rebuild(node.mark, plan, ctx);
      if (!base || !mark) return null;
      return { ...node, base, mark };
    }
    case 'enclose': {
      const body = rebuild(node.body, plan, ctx);
      if (!body) return null;
      return { ...node, body };
    }
    case 'column': {
      const rows = node.rows.flatMap((r) => {
        const rebuilt = rebuild(r, plan, ctx);
        return rebuilt ? [rebuilt] : [];
      });
      if (!rows.length) return null;
      return { ...node, rows };
    }
  }
}

function rowNode(children: LayoutNode[]): LayoutNode {
  return { kind: 'row', box: unionBoxes(children.map((c) => c.box)), children };
}

/**
 * 把修改套回识别结果。
 *
 * 识别结果和 base 对不上（换了引擎、笔迹变了）就不套，
 * 返回未修改的符号，由调用方把这份过期的修改丢掉。
 * 手动改过的符号不再带置信度：那个数字说的是模型怎么想，不是用户怎么改。
 */
export function applyEdits<T extends EditableToken>(
  layout: LayoutNode | undefined,
  tokens: readonly T[],
  edits: TokenEdits | undefined,
): { layout?: LayoutNode; tokens: T[]; edited: boolean } {
  if (!edits) return { layout, tokens: [...tokens], edited: false };
  const same = edits.base.length === tokens.length
    && edits.base.every((text, i) => text === tokens[i]!.text);
  if (!same) return { layout, tokens: [...tokens], edited: false };

  const plan = buildPlan(edits);
  const height = layout ? fallbackHeight(layout) : 0;

  // 记号流：改过的换文本，删掉的去掉，插入的补上
  //
  // 插入的记号没有位置（`NO_BOX`）：界面渲染横排时按前一个符号的右缘
  // 摆它（`resolveBoxes`），那套逻辑算得出间距，比这里猜一个准。
  // 结构树里的插入叶子另有一个位置 —— 树上的叶子是照框画的。
  const out: T[] = [];
  const push = (text: string): void => {
    out.push({ text, bbox: { ...NO_BOX }, confidence: undefined } as T);
  };
  for (const text of plan.inserts.get(-1) ?? []) push(text);
  for (let i = 0; i < tokens.length; i++) {
    const changed = plan.text.get(i);
    const inserted = plan.inserts.get(i) ?? [];
    if (changed === undefined) {
      inserted.forEach((text) => push(text));
      continue;
    }
    const token = tokens[i]!;
    out.push(changed === token.text ? token : { ...token, text: changed, confidence: undefined });
    inserted.forEach((text) => push(text));
  }

  // 结构树：同样的修改，落到叶子上
  let newLayout = layout;
  if (layout) {
    const rebuilt = rebuild(layout, plan, { next: 0, height });
    newLayout = rebuilt ?? undefined;
  }

  return { layout: newLayout, tokens: out, edited: true };
}

/** 一行的读法：记号流与结构树。 */
export interface Reading {
  tokens: RecognizedToken[];
  layout?: LayoutNode;
}
