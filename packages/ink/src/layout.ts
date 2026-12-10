import type { Box } from './types.js';

/**
 * 结构树的绘制指令。
 *
 * 结构要画得出来：分式的分数线是一条横杠，根号是钩加顶盖，
 * 上下标的角标要小一截、偏上或偏下。
 * 这一层只算"每块画在哪"，画的动作交给界面 ——
 * 与 ink 包不碰 DOM 的做法一致。
 *
 * 结构树的类型与 core 的 LayoutNode 结构兼容：
 * core 不依赖 ink（core 是零依赖的纯语义层），两边各留一份，
 * apps/web 里有一道编译期检查盯着它们对不对得上。
 */

/** 纸面上的一个矩形。 */
export interface LayoutBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 结构树：与 core 的 LayoutNode 结构兼容。 */
export type LayoutNode =
  | { kind: 'leaf'; text: string; confidence?: number; box: LayoutBox }
  | { kind: 'row'; box: LayoutBox; children: LayoutNode[] }
  | { kind: 'stack'; box: LayoutBox; children: LayoutNode[] }
  | { kind: 'script'; box: LayoutBox; base: LayoutNode; mark: LayoutNode; position: 'sup' | 'sub' }
  | { kind: 'enclose'; box: LayoutBox; body: LayoutNode; mark: 'radical'; over?: LayoutBox }
  | { kind: 'column'; box: LayoutBox; rows: LayoutNode[] };

/** 一条绘制指令。 */
export type DrawInstruction =
  /** 一个字形：按目标框贴合画 */
  | { kind: 'glyph'; text: string; box: LayoutBox; index: number }
  /** 一条横线：分数线、根号的顶盖 */
  | { kind: 'line'; box: LayoutBox; index?: number }
  /** 根号的钩 */
  | { kind: 'hook'; box: LayoutBox };

/** 根号的钩占顶盖宽度的多少。 */
const HOOK_WIDTH_RATIO = 0.28;

/**
 * 结构树 → 绘制指令。
 *
 * 指令的顺序就是阅读顺序；glyph 的 index 是它在记号流里的位置，
 * 界面用它把绘制与点选命中对起来。
 */
export function layoutInstructions(node: LayoutNode): DrawInstruction[] {
  const out: DrawInstruction[] = [];
  let index = 0;

  const walk = (current: LayoutNode): void => {
    switch (current.kind) {
      case 'leaf':
        out.push({ kind: 'glyph', text: current.text, box: current.box, index: index++ });
        return;
      case 'row':
        current.children.forEach(walk);
        return;
      case 'stack': {
        // 上下堆叠的三块：上、中间的横杠、下
        const [top, middle, bottom] = current.children;
        if (top) walk(top);
        if (middle) {
          if (middle.kind === 'leaf') {
            // 分数线：一条横杠，不是减号
            out.push({ kind: 'line', box: middle.box, index: index++ });
          } else {
            walk(middle);
          }
        }
        if (bottom) walk(bottom);
        return;
      }
      case 'script':
        // 上标当幂、下标当标记：角标按自己的框画，天然就小一截
        walk(current.base);
        walk(current.mark);
        return;
      case 'enclose': {
        const over = current.over;
        if (over) {
          out.push({ kind: 'line', box: over });
          out.push({
            kind: 'hook',
            box: { x: over.x, y: over.y, w: over.w * HOOK_WIDTH_RATIO, h: over.h },
          });
        }
        walk(current.body);
        return;
      }
      case 'column':
        current.rows.forEach(walk);
        return;
    }
  };

  walk(node);
  return out;
}

/** 根号钩的折线：从左上下来，到底再上去到顶盖。 */
export function hookPath(box: LayoutBox): [number, number][] {
  const { x, y, w, h } = box;
  return [
    [x + w * 0.12, y + h * 0.28],
    [x + w * 0.42, y + h],
    [x + w, y],
  ];
}

/** 横线两端：分数线与顶盖都照原框画，不缩放。 */
export function linePath(box: Box): [number, number][] {
  return [
    [box.x, box.y + box.h / 2],
    [box.x + box.w, box.y + box.h / 2],
  ];
}
