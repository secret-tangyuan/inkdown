import { referenceHeight, type Stroke } from '@inkdown/ink';
import { groupStrokesByRows } from '../segment.js';
import { LATEX_SYMBOLS } from '../symbols.js';
import { interpreters, type InterpreterId } from '@inkdown/core';
import type { RecognizedLine, RecognizedToken, Recognizer } from '../types.js';

export interface VlmBackendOptions {
  /**
   * 本地推理服务地址，例如 http://127.0.0.1:8099/v1/chat/completions。
   *
   * 可以给函数：桌面端的推理服务由应用拉起，端口每次运行都可能不同，
   * 地址要等到真正发请求时才知道。
   */
  endpoint: string | (() => string);
  /** 备用地址：同源转发不可用时直连本机 */
  fallbackEndpoint?: string;
  /** 给模型的指令，只要求转写，不要计算 */
  prompt?: string;
  /** 行图高度 */
  renderHeight?: number;
  /** 行图最大宽度，防止超长行生成超大图片 */
  maxRenderWidth?: number;
  /**
   * 行图的笔画粗细（像素）。
   *
   * 触摸屏手写出来的笔画通常很细，缩放到模型熟悉的尺寸后形状就糊了，
   * 交叉笔画尤其容易认不出来。调粗一档能明显提升识别率。
   */
  strokeWidth?: number;
  /**
   * 让模型用 function calling 挑解释器。
   *
   * 模型只挑"这一行怎么读"（算式 / 赋值 / 恒等式 / 方程 / 不等式 / 解集），
   * 数值一律由 core 算 —— 模型给数就是编数。
   *
   * 实测：llama.cpp 的 Qwen3.5 模板能把工具说明渲染进提示词，
   * 但现在这份多模态权重不会真的调工具（tool_choice=required 也只回散文）。
   * 所以这个开关默认关着 —— 开着只是让提示词多一段说明，
   * 转写质量没变，解释器还是 core 按自己的顺序挑。
   */
  useTools?: boolean;
}

const DEFAULT_PROMPT =
  '把这张手写数学表达式的图像转写成 LaTeX。只输出转写结果，不要计算，不要解释。';

/** 开了工具时的提示词：让模型转写的同时挑一个解释器。 */
const TOOLS_PROMPT =
  '把这张手写数学表达式的图像转写成 LaTeX，并调用工具说明这一行该怎么读。不要计算，不要解释。';

interface ChatResponse {
  choices?: {
    message?: {
      content?: string;
      tool_calls?: { function?: { name?: string; arguments?: string } }[];
    };
  }[];
}

/** 模型这一轮给了什么。 */
interface Answer {
  /** 模型说的原话 */
  content: string;
  /** 转写出来的式子（工具调用或标记里带的） */
  latex?: string;
  /** 模型挑的解释器 */
  kind?: InterpreterId;
}

/** 全部解释器的名字。 */
const KIND_IDS = new Set<string>(interpreters().map((i) => i.id));

/**
 * 给模型的工具：core 的六个解释器。
 *
 * 每个工具的参数是这一行的 LaTeX —— 模型挑工具就是挑解释器，
 * 它给的式子只用来转写，数值一律由 core 算。
 */
export function interpreterTools(): unknown[] {
  return interpreters().map((i) => ({
    type: 'function',
    function: {
      name: i.id,
      description: `${i.label}：${describeKind(i.id)}`,
      parameters: {
        type: 'object',
        properties: {
          latex: { type: 'string', description: '这一行的 LaTeX 转写' },
        },
        required: ['latex'],
      },
    },
  }));
}

/** 解释器的说明，喂给模型挑。 */
function describeKind(id: InterpreterId): string {
  switch (id) {
    case 'evaluate': return '普通算式，算出一个数';
    case 'assignment': return '给变量定值，比如 x = 3';
    case 'identity': return '两边都是数的等式，比如 1+1 = 2';
    case 'equation': return '要解出来的方程，比如 2x = 6';
    case 'inequality': return '不等式，比如 x > 3';
    case 'solution-set': return '几个候选值，比如 x = 2, 3';
  }
}

/**
 * 读模型这一轮的回答。
 *
 * 三条路：
 * 1. 模型调了工具 —— 工具名就是解释器，参数里带着式子；
 * 2. 模型在文字里留了标记 —— `<latex>…</latex> <kind>…</kind>`；
 * 3. 都没有 —— 只有式子，解释器由 core 按自己的顺序挑。
 */
export function readAnswer(message: {
  content?: string;
  tool_calls?: { function?: { name?: string; arguments?: string } }[];
}): Answer {
  const content = message.content ?? '';
  const call = message.tool_calls?.[0]?.function;
  if (call) {
    const args = readArguments(call.arguments);
    const latex = typeof args.latex === 'string' ? args.latex : undefined;
    const byName = call.name && KIND_IDS.has(call.name) ? (call.name as InterpreterId) : undefined;
    const byArg = typeof args.kind === 'string' && KIND_IDS.has(args.kind)
      ? (args.kind as InterpreterId)
      : undefined;
    if (latex || byName || byArg) {
      return { content, latex, kind: byName ?? byArg };
    }
  }
  // 标记兜底
  const latex = /<latex>([\s\S]*?)<\/latex>/i.exec(content)?.[1];
  const kind = /<kind>\s*([a-z-]+)\s*<\/kind>/i.exec(content)?.[1];
  return {
    content: stripMarkers(content),
    latex: latex?.trim() || undefined,
    kind: kind && KIND_IDS.has(kind) ? (kind as InterpreterId) : undefined,
  };
}

/** 工具参数是一段 JSON，坏了就当没有。 */
function readArguments(text: string | undefined): Record<string, unknown> {
  if (!text) return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
  } catch {
    // 参数不是 JSON：有的运行时会原样给一段文本
  }
  const latex = /"?latex"?\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(text);
  return latex ? { latex: JSON.parse(`"${latex[1]}"`) } : {};
}

/** 把标记整块去掉，别让标记里的字母变成符号。 */
function stripMarkers(content: string): string {
  return content
    .replace(/<latex>[\s\S]*?<\/latex>/gi, ' ')
    .replace(/<kind>[\s\S]*?<\/kind>/gi, ' ')
    .replace(/<\/?(?:latex|kind)>/gi, '')
    .trim();
}

/**
 * 本地多模态模型后端。
 *
 * 模型只负责把图像转写成式子，答案由 packages/core 计算。
 * 推理服务跑在本机，全程不联网。
 */
export async function createVlmRecognizer(options: VlmBackendOptions): Promise<Recognizer> {
  const useTools = options.useTools === true;
  const prompt = options.prompt ?? (useTools ? TOOLS_PROMPT : DEFAULT_PROMPT);
  const height = options.renderHeight ?? 128;
  const maxWidth = options.maxRenderWidth ?? 1024;
  const tools = useTools ? interpreterTools() : undefined;

  return {
    async recognize(strokes: readonly Stroke[]): Promise<{ lines: RecognizedLine[] }> {
      const rows = groupStrokesByRows(strokes);
      const lines: RecognizedLine[] = [];

      for (const rowStrokes of rows) {
        if (rowStrokes.length === 0) continue;
        const image = renderRow(rowStrokes, height, maxWidth, options.strokeWidth);
        const answer = await askModel(options, prompt, image, tools);
        const tokens = tokenize(answer.latex ?? answer.content);
        if (tokens.length === 0) continue;
        lines.push({
          id: `row-${lines.length}`,
          tokens,
          bbox: bboxOf(rowStrokes),
          // 模型挑的解释器：挑错也没关系，core 会按自己的顺序兜底
          ...(answer.kind ? { kind: answer.kind } : {}),
        });
      }
      return { lines };
    },
  };
}

async function askModel(
  options: VlmBackendOptions,
  prompt: string,
  imageDataUrl: string,
  tools?: unknown[],
): Promise<Answer> {
  const primary = typeof options.endpoint === 'function' ? options.endpoint() : options.endpoint;
  const endpoints = [primary, options.fallbackEndpoint].filter(Boolean) as string[];
  let lastError: unknown = null;
  for (const endpoint of endpoints) {
    try {
      return await askEndpoint(endpoint, prompt, imageDataUrl, tools);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('本地推理服务不可用');
}

async function askEndpoint(
  endpoint: string,
  prompt: string,
  imageDataUrl: string,
  tools?: unknown[],
): Promise<Answer> {
  const body: Record<string, unknown> = {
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
  };
  if (tools?.length) {
    body.tools = tools;
    body.tool_choice = 'auto';
  }
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    // 服务端的报错信息是定位问题的关键，不能只丢一个状态码
    const detail = await response.text().catch(() => '');
    throw new Error(`推理服务返回 ${response.status}${detail ? `：${detail.slice(0, 200)}` : ''}`);
  }
  const json = (await response.json()) as ChatResponse;
  return readAnswer(json.choices?.[0]?.message ?? {});
}

/**
 * 训练图是倒的：这份权重是在上下颠倒的手写图上微调出来的。
 *
 * 语料是 InkML，本身是屏幕坐标（y 向下）；
 * 训练用的渲染器 `tools/inkml_dataset.py` 又翻转了一次 y，
 * 于是 `data/expr/` 里那 9500 张图全是倒的。
 * 这里跟着翻一次，两边才对得上 —— 现在这份权重只认倒着的字。
 *
 * **要改的话得三处一起改**：重新渲染训练图（不翻）、
 * 重新微调（要 GPU）、这里改成不翻。只改一处会让多模态彻底读不出字。
 * 见计划文件里的「坐标系归一」一节。
 */
const LEGACY_FLIP_Y = true;

export interface RowRaster {
  /** 行图宽高（像素） */
  width: number;
  height: number;
  /** 纸面坐标 → 行图的缩放倍数 */
  scale: number;
  /** 纸面坐标 → 行图像素 */
  toPixel(x: number, y: number): { x: number; y: number };
}

/** 算一行笔迹的行图坐标系。 */
export function rowRaster(
  strokes: readonly Stroke[],
  height: number,
  maxWidth: number,
  flipY: boolean = LEGACY_FLIP_Y,
): RowRaster {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of strokes) {
    for (const p of s.points) {
      minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
    }
  }
  // 退化行（所有笔画在同一点，或只有一个点）没有有效包围盒，
  // 直接按最小尺寸出图，否则缩放系数会趋于无穷大
  const w = Math.max(maxX - minX, 1);
  const h = Math.max(maxY - minY, 1);

  const pad = Math.max(1, Math.round(height * 0.05));
  const scale = (height - 2 * pad) / h;
  const width = Math.max(16, Math.min(maxWidth, Math.round(w * scale) + 2 * pad));

  return {
    width,
    height,
    scale,
    toPixel(x: number, y: number): { x: number; y: number } {
      return {
        x: pad + (x - minX) * ((width - 2 * pad) / w),
        // 纸面坐标是屏幕坐标（y 向下）：不翻时纸面上越靠下，图里越靠下
        y: flipY ? height - pad - (y - minY) * scale : pad + (y - minY) * scale,
      };
    },
  };
}

/**
 * 把一行笔迹渲染成白底黑字的 PNG。
 *
 * 这里的画法必须与训练时完全一致（同样的留白、线宽、按包围盒归一化），
 * 否则微调出来的模型认不出自己见过的笔迹。
 * 训练用的渲染器是 tools/inkml_dataset.py 里的 render()。
 */
export function renderRow(
  strokes: readonly Stroke[],
  height: number,
  maxWidth: number,
  strokeWidth?: number,
): string {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;

  const raster = rowRaster(strokes, height, maxWidth);
  const scale = raster.scale;
  // 参考字高取笔画高度的上界，与画布渲染用同一套口径
  const reference = referenceHeight(strokes);
  // 行图是原笔迹的缩放版，笔宽要跟着缩放，否则粗细关系就丢了
  const fallbackWidth = strokeWidth ?? Math.max(1.6, height * 0.028);

  canvas.width = raster.width;
  canvas.height = raster.height;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, raster.width, raster.height);
  ctx.strokeStyle = '#000000';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const s of strokes) {
    if (s.points.length === 0) continue;
    // 笔画记的是相对字高的比例，换算成行图像素；
    // 没有比例信息就用统一的默认粗细
    const lineWidth = s.r ? Math.max(1.2, reference * s.r * scale) : fallbackWidth;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    s.points.forEach((p, i) => {
      const { x, y } = raster.toPixel(p.x, p.y);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    if (s.points.length === 1) {
      const { x, y } = raster.toPixel(s.points[0]!.x, s.points[0]!.y);
      ctx.arc(x, y, lineWidth / 2, 0, Math.PI * 2);
      ctx.fillStyle = '#000000';
      ctx.fill();
    } else {
      ctx.stroke();
    }
  }

  return canvas.toDataURL('image/png');
}

/**
 * LaTeX 命令到内部记号的映射。
 *
 * 与内部记号等价的写法（乘除号、方括号、花括号）在 `symbols.ts` 里两个后端共用；
 * 这里只补多模态特有的：排版命令直接丢掉，`\pm` 退化成加号。
 *
 * 键里必须写成双反斜杠：单反斜杠的 \t 是制表符、\! 是叹号，
 * 写单反斜杠会让这些命令永远匹配不上模型输出——
 * 乘号就是这样被整条丢掉的。
 */
const SYMBOL_MAP: Record<string, string> = {
  ...LATEX_SYMBOLS,
  '\\pm': '+',
  '\\left': '',
  '\\right': '',
  '\\!': '',
  '\\,': '',
  '\\;': '',
  '\\ ': '',
};

/** 把模型返回的 LaTeX 切成符号序列。 */
export function tokenize(text: string): RecognizedToken[] {
  const cleaned = text
    .replace(/```[a-z]*|```/g, '')
    .replace(/\\\s*/g, '\\')
    .trim();
  const parts = cleaned
    .split(/\s+/)
    // 运算符、括号、LaTeX 命令两边都切开，并把它们本身留下：
    // 提示词没要求模型用空格分开符号，紧凑的 `(1+2)`、`12\times22` 里
    // 只在分隔符前面切会留下 `(1`、`+2` 这种半截，整段被丢掉
    .flatMap((chunk) => chunk.split(/(\\[a-zA-Z]+|\\.|[+\-*/=(),[\]])/))
    .map((s) => s.trim())
    .filter(Boolean);

  const tokens: RecognizedToken[] = [];
  for (const part of parts) {
    const symbol = toSymbol(part);
    if (!symbol) continue;
    // 模型不给置信度，留空比编一个数字诚实
    tokens.push({ text: symbol, bbox: { x: 0, y: 0, w: 0, h: 0 } });
  }
  return tokens;
}

function toSymbol(part: string): string {
  if (SYMBOL_MAP[part] !== undefined) return SYMBOL_MAP[part];
  if (/^[0-9]+$/.test(part)) return part;
  if (/^[0-9]*\.[0-9]+$/.test(part)) return part;
  if ('+-×/=()'.includes(part) && part.length === 1) return part;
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
