import type { Stroke } from '@inkmath/ink';
import ortAssetUrl from '../../assets/ort/ort.min.mjs?url';
import wasmAssetUrl from '../../assets/ort/ort-wasm-simd-threaded.wasm?url';
import mjsAssetUrl from '../../assets/ort/ort-wasm-simd-threaded.mjs?url';
import { groupStrokesByRows, groupStrokesByX } from '../segment.js';
import { rasterizeStrokes } from '../raster.js';
import type { RecognizedLine, RecognizedToken, Recognizer } from '../types.js';

export interface OnnxBackendOptions {
  /** 模型文件地址 */
  modelUrl: string;
  /** 词表文件地址 */
  vocabUrl: string;
  /** wasm 运行时所在目录（保留给自定义部署用） */
  wasmPath?: string;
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

  return {
    async recognize(strokes: readonly Stroke[]): Promise<{ lines: RecognizedLine[] }> {
      const lines: RecognizedLine[] = [];
      const rows = groupStrokesByRows(strokes);

      for (const rowStrokes of rows) {
        if (rowStrokes.length === 0) continue;
        const symbols = groupStrokesByX(rowStrokes);
        const tokens: RecognizedToken[] = [];

        for (const symbol of symbols) {
          const points = symbol.map((s) => s.points);
          const data = rasterizeStrokes(points, { size: vocab.size, pad: vocab.pad });
          const tensor = new ort.Tensor('float32', data, [1, 1, vocab.size, vocab.size]);
          const out = await session.run({ input: tensor });
          const logits = out.logits?.data ?? out[Object.keys(out)[0]!]!.data;
          const { label, confidence } = pickLabel(Array.from(logits), vocab.labels);
          tokens.push({ text: label, confidence, bbox: bboxOf(points) });
        }

        if (tokens.length === 0) continue;
        lines.push({ id: `row-${lines.length}`, tokens, bbox: bboxOf(rowStrokes.map((s) => s.points)) });
      }
      return { lines };
    },
  };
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
