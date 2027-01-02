import type { Stroke } from '@inkdown/ink';
import { columnCompute, lex, parse, scanSymbols, type LayoutNode } from '@inkdown/core';
import ortAssetUrl from '../../assets/ort/ort.min.mjs?url';
import wasmAssetUrl from '../../assets/ort/ort-wasm-simd-threaded.wasm?url';
import mjsAssetUrl from '../../assets/ort/ort-wasm-simd-threaded.mjs?url';
import { groupStrokesByX } from '../segment.js';
import { analyzePage, type Row } from '../page.js';
import { topK, type Classify } from '../classify.js';
import { buildScene } from '../scene.js';
import type { ScoreWeights } from '../score.js';
import { resolveScene, type Glyph } from '../resolve.js';
import { getTuning } from '../tuning.js';
import { rowMetrics, type RowMetrics } from '../metrics.js';
import { buildShapes, detectScripts, foldScriptChildren, type Group } from '../structure.js';
import { isFlatMark } from '../lines.js';
import { detectColumnLayout, type ColumnLayout } from '../column.js';
import { attachColumns } from '../region.js';
import { refineSegments, type Segment, type SymbolClassifier, type SyntaxInfo } from '../decode.js';
import { rasterizeStrokes } from '../raster.js';
import { toInternalSymbol } from '../symbols.js';
import type { ColumnInfo, RecognizedLine, RecognizedToken, Recognizer, RecognizeOptions } from '../types.js';

export interface OnnxBackendOptions {
  /** 模型文件地址 */
  modelUrl: string;
  /** 词表文件地址 */
  vocabUrl: string;
  /** wasm 运行时所在目录（保留给自定义部署用） */
  wasmPath?: string;
  /**
   * 是否用分类器辅助切分。
   *
   * 纯几何切分在密集手写上会出错：同一个符号的各笔画可能相距很远
   * （乘号的两笔），而相邻的符号也可能挨得很近。
   * 打开后由分类器在候选切分之间做选择，准确率明显更高。
   */
  refineSegmentation?: boolean;
  /**
   * 横排行是否走求解器。
   *
   * 关掉就退回老路（几何切分 + 束搜索修正），用来对比。
   */
  solver?: boolean;
  /** 分类器给几个候选 */
  topK?: number;
  /** 分类项的温度 */
  temperature?: number;
  /** 求解器：一个字形最多吃几个原子（默认 4） */
  maxAtoms?: number;
  /** 求解器：每个位置留几条候选（默认 8） */
  beamWidth?: number;
  /**
   * 打分权重（求解器用）。
   *
   * 调参用：dev 集上定，test 集只报不算。
   */
  weights?: Partial<ScoreWeights>;
}

interface Vocab {
  size: number;
  pad: number;
  labels: string[];
}

interface OrtTensor {
  data: ArrayLike<number>;
  dims: readonly number[];
}

interface OrtSession {
  run(feeds: Record<string, unknown>): Promise<Record<string, OrtTensor>>;
}

interface OrtModule {
  InferenceSession: {
    create(path: string, options?: Record<string, unknown>): Promise<OrtSession>;
  };
  Tensor: new (type: string, data: Float32Array, dims: number[]) => unknown;
  env: { wasm: { wasmPaths?: string | { wasm: string; mjs: string }; numThreads?: number } };
}

/**
 * 端侧符号分类后端。
 *
 * 流程：横排笔画先按纵向分行，行内按 x 投影聚成符号，
 * 每个符号裁剪归一化后送入 ONNX 模型，输出类别与置信度。
 * 模型只负责"这是什么符号"，求值由 packages/core 完成。
 */
export async function createOnnxSymbolRecognizer(options: OnnxBackendOptions): Promise<Recognizer> {
  // 运行时与 wasm 都走静态资源：放进 public 的 js 不允许被源码 import
  const ort = (await import(/* @vite-ignore */ ortAssetUrl)) as unknown as OrtModule;
  ort.env.wasm.wasmPaths = { wasm: wasmAssetUrl, mjs: mjsAssetUrl };
  ort.env.wasm.numThreads = 1;

  const vocab = await fetch(options.vocabUrl).then((r) => r.json() as Promise<Vocab>);
  const session = await ort.InferenceSession.create(options.modelUrl);

  /** 跑一次模型，拿到 logits。 */
  const logitsOf = async (strokes: readonly Stroke[]): Promise<number[]> => {
    const data = rasterizeStrokes(strokes.map((s) => s.points), { size: vocab.size, pad: vocab.pad });
    const tensor = new ort.Tensor('float32', data, [1, 1, vocab.size, vocab.size]);
    const out = await session.run({ input: tensor });
    return Array.from(out.logits?.data ?? out[Object.keys(out)[0]!]!.data);
  };

  const classify: SymbolClassifier = async (strokes) => {
    const guess = pickLabel(await logitsOf(strokes), vocab.labels);
    // 词表是 LaTeX 标签（方括号、\times、\div……），求值层不认：
    // 在分类器出口就对齐，切分修正的语法检查与最终输出才都拿得到合法算式
    return { ...guess, label: toInternalSymbol(guess.label) };
  };

  // 求解器要的是候选，不是答案：前 k 个标签与概率。
  //
  // 候选数与切分松紧来自集中设置（`tuning.ts`）——
  // 界面上调一处，底下各处读同一份。
  const tuning = getTuning();
  const topKCount = options.topK ?? tuning.topK;
  const classifyCandidates: Classify = async (strokes) => {
    const candidates = topK(await logitsOf(strokes), vocab.labels, topKCount, options.temperature ?? 1);
    return candidates.map((c) => ({ ...c, label: toInternalSymbol(c.label) }));
  };

  const readRow = async (row: Row): Promise<RecognizedLine> => {
    const metrics = rowMetrics(row.strokes);

    // 先认形状，再认符号：
    // 分式的分子分母上下叠着，x 投影切不开，
    // 等切完再认形状就晚了 —— 它们已经被并成一块墨迹。
    const shapes = buildShapes(row.strokes, metrics.charHeight);

    // 纯横排的行走求解器：切分与标签一起解。
    //
    // 分式与根号已经进求解器了（`structures.ts`）——
    // 它们是候选，与行内符号一起争总分，不是几何先定的结果。
    //
    // 角标（上下标）还留在老路：量过了（dev 集 300 条），
    // 角标进求解器语义 +1.5 个点（全量）、script 层 +10 个点，
    // 但符号 −1.0、结构签名 −2.9 —— 结构签名退步，划不来。
    // 求解器自己也会认角标（几何没认出来的那种行），只是带角标的行不走它。
    const scripted = hasScript(row.strokes, metrics);
    // 竖式：几行右对齐、上下叠着，x 投影切不开。
    // 直接按检测出的行分块识别 —— 不经过 buildShapes：
    // 除号的横杠夹着上下两点，先认形状会被当成分数线。
    // 只是"上下摞着"而没有运算符的（比如分式）不算竖式，照旧往下走 buildLayout，
    // 不经过下面的求解器（列检测器判成竖式骨架的行整行交回老路）。
    const column = scripted ? null : detectColumnLayout(row.strokes, metrics.charHeight);
    if (column) {
      const built = await buildColumn(column, metrics, classify, options.refineSegmentation === false);
      if (built.column) {
        return {
          id: row.id,
          tokens: built.tokens,
          bbox: row.box,
          layout: built.node,
          column: built.column,
        };
      }
    }
    if (!column && !scripted && options.solver !== false) {
      const scene = buildScene(row);
      const resolved = await resolveScene(scene, {
        classify: classifyCandidates,
        weights: {
          // 切分松紧：没显式给就听集中设置的
          ...(options.weights ?? {}),
          ...(options.weights?.cutMid === undefined ? { cutMid: tuning.cutMid } : {}),
        },
        structures: tuning.structures,
        ...(options.maxAtoms !== undefined ? { maxAtoms: options.maxAtoms } : {}),
        ...(options.beamWidth !== undefined ? { beamWidth: options.beamWidth } : {}),
      });
      if (resolved.glyphs.length) {
        const built = layoutOf(resolved.glyphs);
        // 几何说有结构、求解器却没用它：说明这个结构的范围划不出来，
        // 老路更稳妥 —— 用老路的结果。
        const usedStructure = resolved.glyphs.some((g) => g.slots);
        const hadStructure = shapes.some((s) => s.kind !== 'symbols');
        if (usedStructure || !hadStructure) {
          return {
            id: row.id,
            tokens: built.tokens,
            bbox: row.box,
            score: resolved.score,
            layout: built.node,
          };
        }
      }
    }

    const built = await buildLayout(row.strokes, metrics, classify, options.refineSegmentation === false);

    return {
      id: row.id,
      tokens: built.tokens,
      bbox: row.box,
      layout: built.node,
      ...(built.column ? { column: built.column } : {}),
    };
  };

  return {
    read: readRow,
    async recognize(strokes: readonly Stroke[], options?: RecognizeOptions): Promise<{ lines: RecognizedLine[] }> {
      const lines: RecognizedLine[] = [];

      for (const row of analyzePage(strokes, options?.rowEdits)) {
        if (row.strokes.length === 0) continue;
        const line = await readRow(row);
        if (line.tokens.length === 0) continue;
        lines.push(line);
      }
      // 竖式是跨行的构造：几行右对齐的数才是一道题
      attachColumns(lines);

      return { lines };
    },
  };
}

/**
 * 求解器的字形树 → 结构树与扁平记号。
 *
 * 字形树里带槽的是结构（分式、根号）：
 * 分式是"上下堆叠"（分子、横杠、分母），根号是"包住"（钩与顶盖 + 内容）——
 * 与 `buildLayout` 造出来的树是同一种形状，
 * 所以求值层（`parseLayout`）分不出是哪条路来的。
 */
function layoutOf(glyphs: readonly Glyph[]): { node: LayoutNode; tokens: RecognizedToken[] } {
  const children: LayoutNode[] = [];
  const tokens: RecognizedToken[] = [];

  for (const glyph of glyphs) {
    const numerator = glyph.slots?.find((s) => s.role === 'numerator');
    const denominator = glyph.slots?.find((s) => s.role === 'denominator');
    const body = glyph.slots?.find((s) => s.role === 'body');
    const baseSlot = glyph.slots?.find((s) => s.role === 'base');
    const markSlot = glyph.slots?.find((s) => s.role === 'mark');

    if ((glyph.text === '\\sup' || glyph.text === '\\sub') && baseSlot && markSlot) {
      const base = layoutOf(baseSlot.glyphs);
      const mark = layoutOf(markSlot.glyphs);
      children.push({
        kind: 'script',
        box: unionBoxes([base.node.box, mark.node.box]),
        base: base.node,
        mark: mark.node,
        position: glyph.text === '\\sup' ? 'sup' : 'sub',
      });
      tokens.push(...base.tokens, ...mark.tokens);
      continue;
    }

    if (glyph.text === '\\frac' && numerator && denominator) {
      const top = layoutOf(numerator.glyphs);
      const bottom = layoutOf(denominator.glyphs);
      // 分数线自己也是一个叶子：渲染时要在那个位置画一条横杠
      const barBox = glyph.mark?.bbox ?? glyph.bbox;
      const barNode: LayoutNode = { kind: 'leaf', text: '-', box: barBox };
      children.push({
        kind: 'stack',
        box: unionBoxes([top.node.box, barNode.box, bottom.node.box]),
        children: [top.node, barNode, bottom.node],
      });
      tokens.push(...top.tokens, { text: '-', bbox: barBox }, ...bottom.tokens);
      continue;
    }

    if (glyph.text === '\\sqrt' && body) {
      const inner = layoutOf(body.glyphs);
      children.push({
        kind: 'enclose',
        box: glyph.bbox,
        body: inner.node,
        mark: 'radical',
        ...(glyph.mark ? { over: glyph.mark.bbox } : {}),
      });
      tokens.push(...inner.tokens);
      continue;
    }

    children.push({
      kind: 'leaf',
      text: glyph.text,
      confidence: glyph.confidence,
      box: glyph.bbox,
    });
    tokens.push({ text: glyph.text, confidence: glyph.confidence, bbox: glyph.bbox });
  }

  return {
    node: { kind: 'row', box: unionBoxes(children.map((c) => c.box)), children },
    tokens,
  };
}

/**
 * 一行笔画 → 结构树与扁平记号。
 *
 * 结构树是"这是什么形状"，扁平记号是"这串符号是什么"，
 * 两者一起给：结构树供求值，扁平记号供界面显示与回溯。
 */
async function buildLayout(
  strokes: readonly Stroke[],
  metrics: RowMetrics,
  classify: SymbolClassifier,
  skipRefine: boolean,
): Promise<{ node: LayoutNode; tokens: RecognizedToken[]; column?: ColumnInfo }> {
  const charHeight = metrics.charHeight;
  const shapes = buildShapes(strokes, charHeight);
  const children: LayoutNode[] = [];
  const tokens: RecognizedToken[] = [];
  let column0: ColumnInfo | undefined;

  for (const shape of shapes) {
    if (shape.kind === 'symbols') {
      // 竖式的几行右对齐、上下叠着，x 投影切不开 —— 先认出它的骨架
      const column = detectColumnLayout(shape.group.strokes, charHeight);
      if (column) {
        const built = await buildColumn(column, metrics, classify, skipRefine);
        children.push(built.node);
        tokens.push(...built.tokens);
        if (built.column) column0 = built.column;
        continue;
      }
      const built = await classifyGroup(shape.group, metrics, classify, skipRefine);
      children.push(...built.nodes);
      tokens.push(...built.tokens);
      continue;
    }

    if (shape.kind === 'fraction') {
      const top = await buildLayout(shape.numerator.strokes, metrics, classify, skipRefine);
      const bottom = await buildLayout(shape.denominator.strokes, metrics, classify, skipRefine);
      const bar = await classifyGroup(shape.bar, metrics, classify, skipRefine);
      // 分数线自己也是一个叶子：渲染时要在那个位置画一条横杠
      const barNode: LayoutNode = bar.nodes[0] ?? {
        kind: 'leaf',
        text: '-',
        box: { x: shape.bar.box.x, y: shape.bar.box.y, w: shape.bar.box.w, h: shape.bar.box.h },
      };
      children.push({
        kind: 'stack',
        box: unionBoxes([top.node.box, barNode.box, bottom.node.box]),
        children: [top.node, barNode, bottom.node],
      });
      tokens.push(...top.tokens, ...bar.tokens, ...bottom.tokens);
      continue;
    }

    // 根号：钩与顶盖是根号的一部分，被开方式才是内容
    const body = await buildLayout(shape.body.strokes, metrics, classify, skipRefine);
    children.push({
      kind: 'enclose',
      box: unionBoxes([shape.sign.box, body.node.box]),
      body: body.node,
      mark: 'radical',
      over: { x: shape.sign.box.x, y: shape.sign.box.y, w: shape.sign.box.w, h: shape.sign.box.h },
    });
    tokens.push(...body.tokens);
  }

  // 上标是个结构（2 的 2 分之 1 次方）时，classifyGroup 只认普通符号里的角标 ——
  // 在整行节点之间再折一遍：抬起来的小块折成角标
  const folded = foldScriptChildren(children, metrics);
  const box = unionBoxes(folded.map((c) => c.box));
  return { node: { kind: 'row', box, children: folded }, tokens, column: column0 };
}

/**
 * 竖式：几行右对齐的数。
 *
 * 每一行单独切分、分类，然后找出带运算符的那一行 ——
 * 上面一行是上数，带运算符的那行是下数。
 */
async function buildColumn(
  column: ColumnLayout,
  metrics: RowMetrics,
  classify: SymbolClassifier,
  skipRefine: boolean,
): Promise<{ node: LayoutNode; tokens: RecognizedToken[]; column?: ColumnInfo }> {
  const rows: LayoutNode[] = [];
  const tokens: RecognizedToken[] = [];
  const texts: string[][] = [];

  for (const band of column.bands) {
    const built = await classifyGroup({ strokes: band.strokes, box: band.box }, metrics, classify, skipRefine);
    rows.push({ kind: 'row', box: band.box, children: built.nodes });
    tokens.push(...built.tokens);
    texts.push(built.tokens.map((t) => t.text));
  }

  const opIndex = texts.findIndex(
    (row) => row[0] === '+' || row[0] === '-' || row[0] === '×' || row[0] === '/' || row[0] === '÷',
  );
  if (opIndex < 1) {
    return { node: { kind: 'column', box: column.box, rows }, tokens };
  }

  // 词表里的除号是 \div，到内部记号成了 '/'；竖式里它就是除法
  const rawOp = texts[opIndex]![0]!;
  const op = (rawOp === '/' ? '÷' : rawOp) as '+' | '-' | '×' | '÷';
  const top = texts[opIndex - 1]!.join('');
  const bottom = texts[opIndex]!.slice(1).join('');
  const result = columnCompute(op, top, bottom);
  if (!result) return { node: { kind: 'column', box: column.box, rows }, tokens };

  return {
    node: { kind: 'column', box: column.box, rows },
    tokens,
    column: { op, top, bottom, result, last: true },
  };
}

/** 一组笔画：切分、分类，产出叶子节点与记号。 */
async function classifyGroup(
  group: Group,
  metrics: RowMetrics,
  classify: SymbolClassifier,
  skipRefine: boolean,
): Promise<{ nodes: LayoutNode[]; tokens: RecognizedToken[] }> {
  const base = geometricSegments(group.strokes);
  if (base.length === 0) return { nodes: [], tokens: [] };

  const results = skipRefine
    ? await Promise.all(base.map(async (segment) => ({ segment, guess: await classify(segment.strokes) })))
    : await refineSegments(base, classify, syntaxOf, metrics);

  const leafOf = (i: number): LayoutNode => {
    const { segment, guess } = results[i]!;
    return {
      kind: 'leaf',
      text: guess.label,
      confidence: guess.confidence,
      box: { x: segment.box.x, y: segment.box.y, w: segment.box.w, h: segment.box.h },
    };
  };

  // 上下标：角标比正文小一截，又偏上或偏下
  const scripts = detectScripts(
    results.map((r) => ({
      box: r.segment.box,
      label: r.guess.label,
      strokes: r.segment.strokes,
    })),
    metrics,
  );

  const nodes: LayoutNode[] = [];
  const tokens: RecognizedToken[] = [];
  let i = 0;
  while (i < results.length) {
    const pair = scripts.find((p) => p.base[0] === i);
    if (!pair) {
      const { segment, guess } = results[i]!;
      nodes.push(leafOf(i));
      tokens.push({ text: guess.label, confidence: guess.confidence, bbox: segment.box });
      i++;
      continue;
    }

    const baseLeaves = pair.base.map(leafOf);
    // 角标里的扁横线是负号：孤立的一根小横线常被认成点，几何上它就是减号
    const markLabelOf = (k: number): string =>
      isFlatMark(results[k]!.segment.strokes, metrics.charHeight) ? '-' : results[k]!.guess.label;
    const markLeaves = pair.mark.map((k) => ({ ...leafOf(k), text: markLabelOf(k) }));
    const baseNode: LayoutNode = {
      kind: 'row',
      box: unionBoxes(baseLeaves.map((n) => n.box)),
      children: baseLeaves,
    };
    const markNode: LayoutNode = {
      kind: 'row',
      box: unionBoxes(markLeaves.map((n) => n.box)),
      children: markLeaves,
    };
    nodes.push({
      kind: 'script',
      box: unionBoxes([baseNode.box, markNode.box]),
      base: baseNode,
      mark: markNode,
      position: pair.position,
    });
    for (const k of [...pair.base, ...pair.mark]) {
      const { segment, guess } = results[k]!;
      const text = pair.mark.includes(k) ? markLabelOf(k) : guess.label;
      tokens.push({ text, confidence: guess.confidence, bbox: segment.box });
    }
    i = pair.mark[pair.mark.length - 1]! + 1;
  }
  return { nodes, tokens };
}

function unionBoxes(boxes: readonly { x: number; y: number; w: number; h: number }[]): {
  x: number; y: number; w: number; h: number;
} {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const b of boxes) {
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.w > maxX) maxX = b.x + b.w;
    if (b.y + b.h > maxY) maxY = b.y + b.h;
  }
  if (!boxes.length) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/**
 * 一串符号的语法情况。
 *
 * 用它给切分候选打分：只有拼得通的切法才是对的，
 * 这一点比单纯的分类置信度可靠得多。
 */
function syntaxOf(tokens: readonly string[]): SyntaxInfo {
  const scan = scanSymbols(tokens);
  const lexed = lex(tokens.map((text) => ({ text, confidence: 1 })));
  const parsed = lexed.ok ? parse(lexed.value) : null;
  return {
    valid: !!parsed?.ok,
    errorIndex: scan.errorIndex,
    total: tokens.length,
  };
}

/** 纯几何切分。 */
function geometricSegments(rowStrokes: readonly Stroke[]): Segment[] {
  return groupStrokesByX(rowStrokes).map((strokes) => ({
    strokes,
    box: bboxOf(strokes.map((s) => s.points)),
  }));
}

/**
 * 这一行里有没有上下标。
 *
 * 角标比正文小一截，又偏上或偏下 —— 判据只看尺寸与笔画，
 * 不看标签，所以不必先分类一遍。
 *
 * 切分用的是几何的那几段（老路的底稿）：角标多半是单独一段，
 * 用它来分流够用；求解器自己认角标是阶段 3 的事。
 */
function hasScript(strokes: readonly Stroke[], metrics: RowMetrics): boolean {
  const segments = geometricSegments(strokes);
  if (segments.length < 2) return false;
  const marks = segments.map((s) => ({ box: s.box, label: '', strokes: s.strokes }));
  return detectScripts(marks, metrics).length > 0;
}

function pickLabel(logits: number[], labels: string[]): { label: string; confidence: number } {
  let best = 0;
  for (let i = 1; i < logits.length; i++) if (logits[i]! > logits[best]!) best = i;
  const max = logits[best]!;
  let sum = 0;
  for (const v of logits) sum += Math.exp(v - max);
  const confidence = 1 / sum;
  return { label: labels[best] ?? '?', confidence };
}

function bboxOf(strokes: readonly (readonly { x: number; y: number }[])[]): { x: number; y: number; w: number; h: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const stroke of strokes) {
    for (const p of stroke) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

