import type { Stroke } from '@inkdown/ink';
import { lex, parse } from '@inkdown/core';
import ortAssetUrl from '../../assets/ort/ort.min.mjs?url';
import wasmAssetUrl from '../../assets/ort/ort-wasm-simd-threaded.wasm?url';
import mjsAssetUrl from '../../assets/ort/ort-wasm-simd-threaded.mjs?url';
import { groupStrokesByRows, groupStrokesByX } from '../segment.js';
import { refineSegments, type Segment, type SymbolClassifier } from '../decode.js';
import { rasterizeStrokes } from '../raster.js';
import { toInternalSymbol } from '../symbols.js';
import type { RecognizedLine, RecognizedToken, Recognizer } from '../types.js';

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

  const classify: SymbolClassifier = async (strokes) => {
    const data = rasterizeStrokes(strokes.map((s) => s.points), { size: vocab.size, pad: vocab.pad });
    const tensor = new ort.Tensor('float32', data, [1, 1, vocab.size, vocab.size]);
    const out = await session.run({ input: tensor });
    const logits = out.logits?.data ?? out[Object.keys(out)[0]!]!.data;
    const guess = pickLabel(Array.from(logits), vocab.labels);
    // 词表是 LaTeX 标签（方括号、\times、\div……），求值层不认：
    // 在分类器出口就对齐，切分修正的语法检查与最终输出才都拿得到合法算式
    return { ...guess, label: toInternalSymbol(guess.label) };
  };

  return {
    async recognize(strokes: readonly Stroke[]): Promise<{ lines: RecognizedLine[] }> {
      const lines: RecognizedLine[] = [];
      const rows = groupStrokesByRows(strokes);

      for (const rowStrokes of rows) {
        if (rowStrokes.length === 0) continue;
        const base = geometricSegments(rowStrokes);
        const results = options.refineSegmentation === false
          ? await Promise.all(base.map(async (segment) => ({ segment, guess: await classify(segment.strokes) })))
          : await refineSegments(base, classify, isValidExpression, charHeightOf(rowStrokes));
        const tokens: RecognizedToken[] = results.map(({ segment, guess }) => ({
          text: guess.label,
          confidence: guess.confidence,
          bbox: segment.box,
        }));

        if (tokens.length === 0) continue;
        lines.push({ id: `row-${lines.length}`, tokens, bbox: bboxOf(rowStrokes.map((s) => s.points)) });
      }
      return { lines };
    },
  };
}

/**
 * 一串符号能否拼成合法算式。
 *
 * 用它给切分候选打分：只有拼得通的切法才是对的，
 * 这一点比单纯的分类置信度可靠得多。
 */
function isValidExpression(tokens: readonly string[]): boolean {
  if (tokens.length === 0) return false;
  const lexed = lex(tokens.map((text) => ({ text, confidence: 1 })));
  if (!lexed.ok) return false;
  return parse(lexed.value).ok;
}

/** 同行正文字高，用中位数抗离群。 */
function charHeightOf(strokes: readonly Stroke[]): number {
  const heights = strokes
    .map((s) => {
      const ys = s.points.map((p) => p.y);
      return ys.length ? Math.max(...ys) - Math.min(...ys) : 0;
    })
    .filter((h) => h > 0)
    .sort((a, b) => a - b);
  if (heights.length === 0) return 0;
  return heights[Math.floor(heights.length / 2)]!;
}

/** 纯几何切分。 */
function geometricSegments(rowStrokes: readonly Stroke[]): Segment[] {
  return groupStrokesByX(rowStrokes).map((strokes) => ({
    strokes,
    box: bboxOf(strokes.map((s) => s.points)),
  }));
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

