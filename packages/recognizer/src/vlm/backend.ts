import { renderStrokes, type Stroke } from '@inkmath/ink';
import { groupStrokesByRows } from '../segment.js';
import type { RecognizedLine, RecognizedToken, Recognizer } from '../types.js';

export interface VlmBackendOptions {
  /** 本地推理服务地址，例如 http://127.0.0.1:8099/v1/chat/completions */
  endpoint: string;
  /** 备用地址：同源转发不可用时直连本机 */
  fallbackEndpoint?: string;
  /** 给模型的指令，只要求转写，不要计算 */
  prompt?: string;
  /** 行图高度 */
  renderHeight?: number;
}

const DEFAULT_PROMPT =
  '把这张手写数学表达式的图像转写成 LaTeX。只输出转写结果，不要计算，不要解释。';

interface ChatResponse {
  choices?: { message?: { content?: string } }[];
}

/**
 * 本地多模态模型后端。
 *
 * 模型只负责把图像转写成式子，答案由 packages/core 计算。
 * 推理服务跑在本机，全程不联网。
 */
export async function createVlmRecognizer(options: VlmBackendOptions): Promise<Recognizer> {
  const prompt = options.prompt ?? DEFAULT_PROMPT;
  const height = options.renderHeight ?? 128;

  return {
    async recognize(strokes: readonly Stroke[]): Promise<{ lines: RecognizedLine[] }> {
      const rows = groupStrokesByRows(strokes);
      const lines: RecognizedLine[] = [];

      for (const rowStrokes of rows) {
        if (rowStrokes.length === 0) continue;
        const image = renderRow(rowStrokes, height);
        const text = await askModel(options, prompt, image);
        const tokens = tokenize(text);
        if (tokens.length === 0) continue;
        lines.push({ id: `row-${lines.length}`, tokens, bbox: bboxOf(rowStrokes) });
      }
      return { lines };
    },
  };
}

async function askModel(options: VlmBackendOptions, prompt: string, imageDataUrl: string): Promise<string> {
  const endpoints = [options.endpoint, options.fallbackEndpoint].filter(Boolean) as string[];
  let lastError: unknown = null;
  for (const endpoint of endpoints) {
    try {
      return await askEndpoint(endpoint, prompt, imageDataUrl);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('本地推理服务不可用');
}

async function askEndpoint(endpoint: string, prompt: string, imageDataUrl: string): Promise<string> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: imageDataUrl } },
        ],
      }],
      temperature: 0,
      max_tokens: 128,
      // Qwen3.5 默认走思考模式，输出会落进 reasoning 字段，这里关掉
      chat_template_kwargs: { enable_thinking: false },
    }),
  });
  if (!response.ok) throw new Error(`推理服务返回 ${response.status}`);
  const json = (await response.json()) as ChatResponse;
  return json.choices?.[0]?.message?.content ?? '';
}

/** 把一行笔迹渲染成白底黑字的 PNG。 */
function renderRow(strokes: readonly Stroke[], height: number): string {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of strokes) {
    for (const p of s.points) {
      minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
    }
  }
  const w = Math.max(maxX - minX, 1);
  const h = Math.max(maxY - minY, 1);
  const scale = (height - 8) / h;
  const width = Math.max(16, Math.round(w * scale) + 8);

  canvas.width = width;
  canvas.height = height;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.translate(4 - minX * scale, height - 4 + minY * scale);
  ctx.scale(scale, -scale);
  renderStrokes(ctx, strokes, { color: '#000000', width: 2.2 / scale, pressureGain: 0 });

  return canvas.toDataURL('image/png');
}

/** 把模型返回的 LaTeX 切成符号序列。 */
function tokenize(text: string): RecognizedToken[] {
  const cleaned = text
    .replace(/```[a-z]*|```/g, '')
    .replace(/\\\s*/g, '\\')
    .trim();
  const parts = cleaned
    .split(/\s+/)
    .flatMap((chunk) => chunk.split(/(?=\left)|(?=\right)|(?=[+\-*/=(),])/))
    .map((s) => s.trim())
    .filter(Boolean);

  const tokens: RecognizedToken[] = [];
  for (const part of parts) {
    const symbol = toSymbol(part);
    if (!symbol) continue;
    tokens.push({ text: symbol, confidence: 0.9, bbox: { x: 0, y: 0, w: 0, h: 0 } });
  }
  return tokens;
}

const SYMBOL_MAP: Record<string, string> = {
  '\times': 'x', '\div': '/', '\cdot': 'x', '\cdotp': 'x',
  '\left': '', '\right': '', '\!': '', '\,': '', '\;': '', '\ ': '',
  '\{': '(', '\}': ')',
};

function toSymbol(part: string): string {
  if (SYMBOL_MAP[part] !== undefined) return SYMBOL_MAP[part];
  if (/^[0-9]+$/.test(part)) return part;
  if (/^[0-9]*\.[0-9]+$/.test(part)) return part;
  if ('+-x/=()'.includes(part) && part.length === 1) return part;
  if (/^[a-zA-Z]$/.test(part)) return part;
  return '';
}

function bboxOf(strokes: readonly Stroke[]): { x: number; y: number; w: number; h: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of strokes) {
    for (const p of s.points) {
      minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
    }
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}
