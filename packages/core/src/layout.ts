import { err, ok, type Result } from './errors.js';
import type { Expr } from './ir.js';
import { normalizeLexeme } from './lex.js';
import { parseItems, type ParseItem } from './parse.js';

/**
 * 结构树：笔迹在纸面上的形状。
 *
 * 识别层先认出"这是什么形状"，求值层再把它变成算式。
 * 分式不是"分数线减号"，它是上下两块加一条横杠 ——
 * 这个区别只有几何能给，词表给不了。
 */

/** 纸面上的一个矩形。纯数据，不依赖 ink 包的类型。 */
export interface LayoutBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type LayoutNode =
  /** 一个符号：数字、字母、运算符 */
  | { kind: 'leaf'; text: string; confidence?: number; box: LayoutBox }
  /** 横排序列 */
  | { kind: 'row'; box: LayoutBox; children: LayoutNode[] }
  /** 上下堆叠：分子、横杠、分母 */
  | { kind: 'stack'; box: LayoutBox; children: LayoutNode[] }
  /** 上下标：基座与角标 */
  | { kind: 'script'; box: LayoutBox; base: LayoutNode; mark: LayoutNode; position: 'sup' | 'sub' }
  /** 根号：钩子与被开方式 */
  | { kind: 'enclose'; box: LayoutBox; body: LayoutNode; mark: 'radical'; over?: LayoutBox }
  /** 竖式：多行右对齐 */
  | { kind: 'column'; box: LayoutBox; rows: LayoutNode[][] };

/** 结构树 → 算式。 */
export function parseLayout(node: LayoutNode): Result<Expr> {
  switch (node.kind) {
    case 'leaf':
      return err({ code: 'syntax', message: '只有一个符号，算不出式子' });
    case 'row': {
      const items = rowItems(node.children);
      if (!items.ok) return items;
      return parseItems(items.value);
    }
    case 'stack': {
      // 上下堆叠的三块：上、中间的横杠、下
      const [numerator, , denominator] = node.children;
      if (!numerator || !denominator) {
        return err({ code: 'syntax', message: '分式缺了一块' });
      }
      const top = parseLayout(numerator);
      if (!top.ok) return top;
      const bottom = parseLayout(denominator);
      if (!bottom.ok) return bottom;
      return ok({ kind: 'frac', numerator: top.value, denominator: bottom.value });
    }
    case 'script': {
      const base = parseLayout(node.base);
      if (!base.ok) return base;
      const mark = parseLayout(node.mark);
      if (!mark.ok) return mark;
      if (node.position === 'sup') {
        return ok({ kind: 'binary', op: 'pow', left: base.value, right: mark.value });
      }
      return ok({ kind: 'script', base: base.value, mark: mark.value, position: 'sub' });
    }
    case 'enclose': {
      const body = parseLayout(node.body);
      if (!body.ok) return body;
      return ok({ kind: 'root', radicand: body.value });
    }
    case 'column':
      return err({ code: 'syntax', message: '竖式还没能求值' });
  }
}

/**
 * 结构树 → 一行人能读的式子。
 *
 * 分式写成 `3/4` 而不是 `3−4`：横杠是分数线，不是减号。
 */
export function formatLayout(node: LayoutNode): string {
  switch (node.kind) {
    case 'leaf':
      return node.text;
    case 'row': {
      let out = '';
      for (const child of node.children) {
        const text = formatLayout(child);
        if (!text) continue;
        const last = out[out.length - 1] ?? '';
        // 数位之间不留空格，其余符号之间留一个
        if (out && !(isNumberPart(last) && isNumberPart(text[0] ?? ''))) out += ' ';
        out += text;
      }
      return out;
    }
    case 'stack': {
      const [numerator, , denominator] = node.children;
      if (!numerator || !denominator) return '';
      return `${formatLayout(numerator)}/${formatLayout(denominator)}`;
    }
    case 'script': {
      const base = formatLayout(node.base);
      const mark = formatLayout(node.mark);
      return node.position === 'sup' ? `${base}^${mark}` : `${base}_${mark}`;
    }
    case 'enclose':
      return `√${formatLayout(node.body)}`;
    case 'column':
      return node.rows
        .map((r) => formatLayout({ kind: 'row', box: { x: 0, y: 0, w: 0, h: 0 }, children: r }))
        .join(' ; ');
  }
}

/**
 * 这棵树里有没有上下结构的构造。
 *
 * 只是横排的符号用原来的扁平路径求值更快，
 * 有分式、根号、上下标时才走结构树。
 */
export function hasStructure(node: LayoutNode): boolean {
  switch (node.kind) {
    case 'leaf':
      return false;
    case 'row':
      return node.children.some(hasStructure);
    case 'stack':
    case 'script':
    case 'enclose':
    case 'column':
      return true;
  }
}

/** 一行里的子节点 → 解析器要的记号流。 */
function rowItems(children: readonly LayoutNode[]): Result<ParseItem[]> {
  const items: ParseItem[] = [];
  for (const child of children) {
    if (child.kind === 'leaf') {
      const text = normalizeLexeme(child.text);
      const last = items[items.length - 1];
      // 相邻的数位与小数点合并成一个数：分类器是逐块认的，"12" 到这里是两块
      if (last && last.kind === 'token' && isNumberPart(last.text) && isNumberPart(text)) {
        const merged = mergeNumbers(last.text, text);
        if (!merged.ok) return merged;
        last.text = merged.value;
        continue;
      }
      items.push({ kind: 'token', text, confidence: child.confidence ?? 1 });
      continue;
    }
    const expr = parseLayout(child);
    if (!expr.ok) return expr;
    items.push({ kind: 'expr', expr: expr.value });
  }
  return ok(items);
}

/** 数位或小数点。 */
export function isNumberPart(text: string): boolean {
  const head = text[0] ?? '';
  return (head >= '0' && head <= '9') || head === '.';
}

/** 合并两段数字：小数点只能有一个。 */
function mergeNumbers(a: string, b: string): Result<string> {
  const text = a + b;
  const dots = text.split('.').length - 1;
  if (dots > 1) {
    return err({ code: 'syntax', message: `数字格式不正确: ${text}` });
  }
  return ok(text);
}
