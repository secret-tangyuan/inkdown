import {
  InkCapture,
  drawTypeset,
  referenceHeight,
  fitTypesetSize,
  measureTypeset,
  renderStrokes,
  type Box,
  type Stroke,
} from '@inkmath/ink';
import { evaluate, explainSteps, formatLexemes, formatNumber, parse } from '@inkmath/core';
import { clusterStrokesByRows, createRegistry } from '@inkmath/recognizer';
import type { RecognizedLine, Recognizer } from '@inkmath/recognizer';
import {
  BLOCKS,
  BLOCK_LABELS,
  BLOCK_ORDER,
  PEN_COLORS,
  PEN_RATIO_MAX,
  PEN_RATIO_MIN,
  PEN_RATIO_STEP,
  clampPenRatio,
  loadSettings,
  loadUsage,
  penRatioLabel,
  saveSettings,
  saveUsage,
  type BlockId,
  type RenderMode,
  type Usage,
} from './settings';
import { buildRecognizer } from './accept';
import { inferenceStart, isDesktop } from './desktop';

import arrowBackUp from '@tabler/icons/outline/arrow-back-up.svg?raw';
import eraserIcon from '@tabler/icons/outline/eraser.svg?raw';
import settingsIcon from '@tabler/icons/outline/settings.svg?raw';
import pencilIcon from '@tabler/icons/outline/pencil.svg?raw';
import appsIcon from '@tabler/icons/outline/apps.svg?raw';
import closeIcon from '@tabler/icons/outline/x.svg?raw';
import listIcon from '@tabler/icons/outline/list-details.svg?raw';
import cpuIcon from '@tabler/icons/outline/cpu.svg?raw';
import alignIcon from '@tabler/icons/outline/align-left.svg?raw';
import paletteIcon from '@tabler/icons/outline/palette.svg?raw';
import pinIcon from '@tabler/icons/outline/pinned.svg?raw';
import pinOffIcon from '@tabler/icons/outline/pinned-off.svg?raw';
import trashIcon from '@tabler/icons/outline/trash.svg?raw';

const LOW_CONFIDENCE = 0.6;
const UNKNOWN_CONFIDENCE = 0.45;
/** 停笔多久后开始识别并规整 */
const IDLE_DELAY_MS = 1000;
/** 未置顶的高频组最多放几个 */
const FREQUENT_MAX = 3;

const INK_COLOR = '#17202e';
const PRINT_COLOR = '#2A4EC4';
const DANGER_COLOR = '#c0392b';

interface LineOutcome {
  line: RecognizedLine;
  expression: string;
  result: string;
  unknown: boolean;
  error?: string;
  /** 拿不到置信度时是空的 */
  minConfidence?: number;
}

interface RowView {
  bbox: Box;
  strokes: Stroke[];
  signature: string;
  outcome?: LineOutcome;
}

interface BlockDef {
  id: BlockId;
  title: string;
  icon: string;
  /** 没有子设置的块在 dock 上不显示小三角 */
  hasSettings: boolean;
  /** dock 上的紧凑版子设置 */
  compact: (host: HTMLElement) => void;
  /** 窗口里的完整版子设置 */
  full: (host: HTMLElement) => void;
}

export function mount(root: HTMLElement): void {
  const sheet = root.querySelector<HTMLElement>('.sheet')!;
  const canvas = root.querySelector<HTMLCanvasElement>('#ink')!;
  const hint = root.querySelector<HTMLElement>('#hint')!;
  const statusPill = root.querySelector<HTMLElement>('#status')!;
  const statusText = root.querySelector<HTMLElement>('#status-text')!;
  const badge = root.querySelector<HTMLElement>('#input-badge')!;
  const modelState = root.querySelector<HTMLElement>('#model-state')!;
  const settingsPanel = root.querySelector<HTMLElement>('#settings-panel')!;
  const settingsClose = root.querySelector<HTMLButtonElement>('#btn-settings-close')!;
  const settingsBody = root.querySelector<HTMLElement>('#settings-body')!;
  const toolbox = root.querySelector<HTMLElement>('#toolbox')!;
  const toolboxClose = root.querySelector<HTMLButtonElement>('#btn-toolbox-close')!;
  const toolboxGrid = root.querySelector<HTMLElement>('#toolbox-grid')!;
  const toolbar = root.querySelector<HTMLElement>('#toolbar')!;
  const dockPinned = root.querySelector<HTMLElement>('#dock-pinned')!;
  const dockFrequent = document.querySelector<HTMLElement>('#dock-frequent')!;
  const sepPinned = root.querySelector<HTMLElement>('#tool-sep-pinned')!;
  const sepFrequent = root.querySelector<HTMLElement>('#tool-sep-frequent')!;
  const toolboxBtn = root.querySelector<HTMLButtonElement>('#btn-toolbox')!;
  const settingsBtn = root.querySelector<HTMLButtonElement>('#btn-settings')!;
  const toolPop = root.querySelector<HTMLElement>('#tool-pop')!;
  const toolPopBody = root.querySelector<HTMLElement>('#tool-pop-body')!;

  const ctx = canvas.getContext('2d')!;
  /**
   * 多模态后端要用的地址。
   *
   * 桌面端的推理服务由应用自己拉起，端口每次运行都可能不同，
   * 所以地址等推理服务起来之后才知道，这里给的是个函数。
   */
  let vlmEndpoint = '/vlm/chat/completions';
  const registry = createRegistry({ vlmEndpoint: () => vlmEndpoint });
  const settings = loadSettings();
  const usage: Usage = loadUsage();
  const detailNote = document.createElement('p');
  detailNote.className = 'field-note';

  let erasing = false;
  let strokes: Stroke[] = [];
  let active: Stroke | null = null;
  let frame = 0;
  let timer = 0;
  let recognizer: Recognizer | null = null;
  let recognizing = false;
  /**
   * 还有一次识别没做。
   *
   * 识别是异步的，用户可能在上一次还没算完时又写了新的一笔。
   * 直接丢掉这次请求，纸面上就会留着上一次的结果 —— 看着像算完了，其实是旧的。
   */
  let recognizePending = false;
  let lastElapsed = 0;
  /** 复核没跑成时的说明，没有则为空 */
  let reviewNote: string | null = null;
  /** 当前展开的块（dock 浮层），null 表示没有展开 */
  let openBlock: BlockId | null = null;

  /**
   * 识别结果按"参与识别的笔画集合"缓存。
   * 用户继续写，这一行的笔画集合就变了，缓存自然失效，笔迹重新显示为手写；
   * 只有同一批笔画才复用已有结果，实现"写什么换什么"。
   */
  const outcomeCache = new Map<string, LineOutcome>();
  /** 识别详情要显示在哪些地方（dock 紧凑版与窗口版） */
  const detailHosts = new Set<HTMLElement>();
  /** 各块的紧凑版与完整版挂在哪些容器上 */
  const bodyHosts = new Map<BlockId, Set<HTMLElement>>();
  const bodyHostsFull = new Map<BlockId, Set<HTMLElement>>();

  const capture = new InkCapture(canvas, {
    isErasing: () => erasing,
    strokeRatio: () => settings.penRatio,
    onActiveStroke: (stroke) => {
      active = stroke;
      draw();
    },
    onChange: (next) => {
      strokes = next;
      active = null;
      hint.hidden = next.length > 0;
      updateButtons();
      draw();
      scheduleRecognize();
    },
    onStrokeEnd: (stroke) => {
      badge.hidden = false;
      badge.textContent = stroke.source === 'pen' ? '手写笔' : stroke.source === 'touch' ? '手指' : '鼠标';
    },
  });
  capture.attach();

  function updateButtons(): void {
    const undo = toolbar.querySelector<HTMLButtonElement>('[data-block="undo"]');
    if (undo) undo.disabled = !capture.canUndo;
  }
  updateButtons();

  // ---------- 行划分 ----------

  function computeRows(): RowView[] {
    const boxes = clusterStrokesByRows(strokes);
    if (boxes.length === 0) {
      return [{ bbox: strokesBox(), strokes: strokes.slice(), signature: signatureOf(strokes), outcome: outcomeCache.get(signatureOf(strokes)) }];
    }
    const rows: RowView[] = boxes.map((bbox) => ({ bbox, strokes: [], signature: '', outcome: undefined }));
    for (const s of strokes) {
      const b = strokeBounds(s);
      // 归属按中心点的纵向位置算：完全水平或垂直的笔画面积为零，
      // 用面积重叠判定会让它们整条消失
      const centreY = b.y + b.h / 2;
      let best = -1;
      let bestDist = Infinity;
      rows.forEach((row, i) => {
        const top = row.bbox.y;
        const bottom = row.bbox.y + row.bbox.h;
        const dist = centreY < top ? top - centreY : centreY > bottom ? centreY - bottom : 0;
        if (dist < bestDist) { bestDist = dist; best = i; }
      });
      if (best >= 0) rows[best]!.strokes.push(s);
    }
    for (const row of rows) {
      row.signature = signatureOf(row.strokes);
      const cached = outcomeCache.get(row.signature);
      if (cached && active && overlap(strokeBounds(active), row.bbox) > 0.05) continue;
      row.outcome = cached;
    }
    return rows;
  }

  function signatureOf(list: readonly Stroke[]): string {
    return list.map((s) => s.id).join('|');
  }

  function strokeBounds(s: Stroke): Box {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of s.points) {
      minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
    }
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }

  function strokesBox(): Box {
    if (strokes.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
    const b = strokeBounds(strokes[0]!);
    for (const s of strokes) {
      const o = strokeBounds(s);
      b.x = Math.min(b.x, o.x); b.y = Math.min(b.y, o.y);
      b.w = Math.max(b.x + b.w, o.x + o.w) - b.x;
      b.h = Math.max(b.y + b.h, o.y + o.h) - b.y;
    }
    return b;
  }

  function overlap(a: Box, b: Box): number {
    const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
    const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    const inter = ix * iy;
    const smaller = Math.min(a.w * a.h, b.w * b.h);
    return smaller === 0 ? 0 : inter / smaller;
  }

  // ---------- 绘制 ----------

  function paperWidth(): number {
    return canvas.getBoundingClientRect().width;
  }

  function lineHeight(): number {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--line-height');
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) ? parsed : 46;
  }

  function draw(): void {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);

      const rows = computeRows();
      const ref = referenceHeight(strokes);
      if (settings.renderMode === 'replace') {
        for (const row of rows) {
          if (row.outcome) drawTypesetInPlace(row, row.outcome);
          else renderStrokes(ctx, row.strokes, { color: settings.penColor, referenceHeight: ref });
        }
      } else {
        renderStrokes(ctx, strokes, { color: settings.penColor, referenceHeight: ref });
        for (const row of rows) {
          if (row.outcome) drawTypesetBelow(row, row.outcome);
        }
      }

      if (active && !erasing) renderStrokes(ctx, [active], { color: settings.penColor });
      if (erasing) drawEraserCursor();
    });
  }

  /**
   * 规整后的式子落在手写原位，笔迹让位。
   *
   * 横坐标取每个符号自己原来的位置，字号与基线跟整行走：
   * 等号、减号这类符号在原纸面上高度本来就小，
   * 按各自高度定字号会显得又小又浮；
   * 而横坐标若统一排布，用户写得多松散，规整后就会挤成一团。
   */
  function drawTypesetInPlace(row: RowView, o: LineOutcome): void {
    const baseline = row.bbox.y + row.bbox.h;
    const available = paperWidth() - row.bbox.x - 18;
    const preferred = clamp(row.bbox.h * 0.72, 14, Math.min(34, lineHeight() * 0.72));
    const size = fitTypesetSize(ctx, o.expression, preferred, available, { color: PRINT_COLOR });

    const x = placeTokensInPlace(row, o, baseline, size);

    if (o.error) {
      drawTypeset(ctx, o.error, x, baseline, size * 0.8, { color: DANGER_COLOR, weight: 500 });
      return;
    }
    const resultText = `= ${o.unknown ? '?' : o.result}`;
    const resultSize = Math.min(size * 1.14, lineHeight() * 0.8);
    const need = measureTypeset(ctx, resultText, resultSize, { weight: 700 });
    if (x + need > paperWidth() - 14) {
      drawTypeset(ctx, resultText, row.bbox.x, baseline + lineHeight(), resultSize, {
        color: INK_COLOR, weight: 700,
      });
    } else {
      drawTypeset(ctx, resultText, x, baseline, resultSize, { color: INK_COLOR, weight: 700 });
    }
  }

  /**
   * 逐个符号落在各自原来的横坐标上，返回最右侧的落笔位置。
   *
   * 符号没有位置信息时（多模态后端给不出包围盒），
   * 就退回整行统一排布。
   */
  function placeTokensInPlace(row: RowView, o: LineOutcome, baseline: number, size: number): number {
    const tokens = o.line.tokens;
    const located = tokens.length > 0 && tokens.every((t) => t.bbox.w > 0 && t.bbox.h > 0);
    if (!located) {
      const width = drawTypeset(ctx, o.expression, row.bbox.x, baseline, size, { color: PRINT_COLOR });
      return row.bbox.x + width + 10;
    }

    let right = row.bbox.x;
    for (const group of groupNumberTokens(tokens)) {
      const text = group.text === 'x' ? '×' : group.text === '/' ? '÷' : group.text;
      if (!text) continue;
      // 组内间距按字体自然字距走，只在整组确实超出原来的范围时才缩
      const room = Math.max(group.span.w, size * text.length * 0.7);
      const fit = fitTypesetSize(ctx, text, size, room, { color: PRINT_COLOR });
      const width = drawTypeset(ctx, text, group.x, baseline, fit, { color: PRINT_COLOR });
      right = Math.max(right, group.x + width);
    }
    return right + 10;
  }

  /**
   * 把连续的数字与小数点并成一组。
   *
   * 数字要连成一个数才像算式，整组落在原来第一个数字的位置，
   * 这样既读得通，又跟用户写的位置对得上。
   */
  function groupNumberTokens(tokens: readonly { text: string; bbox: Box }[]): {
    text: string; x: number; span: Box;
  }[] {
    const groups: { text: string; x: number; span: Box }[] = [];
    let buffer: { text: string; bbox: Box }[] = [];

    const flush = () => {
      if (buffer.length === 0) return;
      const first = buffer[0]!;
      groups.push({
        text: buffer.map((t) => t.text).join(''),
        x: first.bbox.x,
        span: {
          x: first.bbox.x,
          y: Math.min(...buffer.map((t) => t.bbox.y)),
          w: Math.max(...buffer.map((t) => t.bbox.x + t.bbox.w)) - first.bbox.x,
          h: Math.max(...buffer.map((t) => t.bbox.y + t.bbox.h)) - Math.min(...buffer.map((t) => t.bbox.y)),
        },
      });
      buffer = [];
    };

    for (const token of tokens) {
      const head = token.text[0] ?? '';
      const isNumber = (head >= '0' && head <= '9') || head === '.';
      if (isNumber) {
        buffer.push(token);
        continue;
      }
      flush();
      groups.push({ text: token.text, x: token.bbox.x, span: token.bbox });
    }
    flush();
    return groups;
  }

  /** 保留笔迹，识别结果写在下方一行。 */
  function drawTypesetBelow(row: RowView, o: LineOutcome): void {
    const y = row.bbox.y + row.bbox.h + 10;
    const size = clamp(row.bbox.h * 0.55, 13, 20);
    const available = paperWidth() - row.bbox.x - 18;
    const exprSize = fitTypesetSize(ctx, o.expression, size, available, { color: PRINT_COLOR });
    const exprWidth = drawTypeset(ctx, o.expression, row.bbox.x, y, exprSize, {
      color: PRINT_COLOR, baseline: 'top',
    });

    let x = row.bbox.x + exprWidth + 9;
    if (o.error) {
      drawTypeset(ctx, o.error, x, y, exprSize * 0.85, { color: DANGER_COLOR, weight: 500, baseline: 'top' });
      return;
    }
    const resultSize = exprSize * 1.15;
    const text = `= ${o.unknown ? '?' : o.result}`;
    const need = measureTypeset(ctx, text, resultSize, { weight: 700 });
    if (x + need > paperWidth() - 14) {
      drawTypeset(ctx, text, row.bbox.x, y + lineHeight(), resultSize, {
        color: INK_COLOR, weight: 700, baseline: 'top',
      });
    } else {
      drawTypeset(ctx, text, x, y, resultSize, { color: INK_COLOR, weight: 700, baseline: 'top' });
    }
  }

  let eraserPoint: { x: number; y: number } | null = null;

  canvas.addEventListener('pointermove', (e) => {
    if (!erasing) return;
    const rect = canvas.getBoundingClientRect();
    eraserPoint = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    draw();
  });
  canvas.addEventListener('pointerleave', () => { eraserPoint = null; draw(); });

  function drawEraserCursor(): void {
    if (!eraserPoint) return;
    ctx.save();
    ctx.beginPath();
    ctx.arc(eraserPoint.x, eraserPoint.y, 14, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(47, 99, 216, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = 'rgba(47, 99, 216, 0.1)';
    ctx.fill();
    ctx.restore();
  }

  // ---------- 识别 ----------

  function scheduleRecognize(): void {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => { void recognize(); }, IDLE_DELAY_MS);
  }

  async function recognize(): Promise<void> {
    if (strokes.length === 0) {
      outcomeCache.clear();
      renderDetails([]);
      setStatus(null);
      draw();
      return;
    }
    if (recognizing) {
      recognizePending = true;
      return;
    }
    recognizing = true;
    const started = performance.now();
    setStatus('识别中');
    try {
      if (!recognizer) recognizer = await createRecognizer();
      const result = await recognizer.recognize(strokes);

      const rows = computeRows();
      for (const row of rows) {
        const line = result.lines.find((l) => overlap(l.bbox, row.bbox) > 0.25);
        if (line) outcomeCache.set(row.signature, evaluateLine(line));
      }
      const live = new Set(rows.map((r) => r.signature));
      for (const key of [...outcomeCache.keys()]) {
        if (!live.has(key)) outcomeCache.delete(key);
      }
      const elapsed = performance.now() - started;
      lastElapsed = elapsed;
      reviewNote = result.note ?? null;
      draw();
      renderDetails(computeRows());
      setStatus(`识别完成 · ${formatElapsed(elapsed)}`, result.note ? 'warn' : 'done');
    } catch (error) {
      const elapsed = performance.now() - started;
      lastElapsed = elapsed;
      setStatus(`识别失败 · ${formatElapsed(elapsed)}`, 'error');
      console.error('识别失败', error);
    } finally {
      recognizing = false;
      if (recognizePending) {
        recognizePending = false;
        void recognize();
      }
    }
  }

  let statusTimer = 0;

  function setStatus(text: string | null, state: 'busy' | 'done' | 'error' | 'warn' = 'busy'): void {
    window.clearTimeout(statusTimer);
    if (!text) {
      statusPill.hidden = true;
      return;
    }
    statusPill.hidden = false;
    statusPill.dataset.state = state;
    statusText.textContent = text;
    if (state === 'done' || state === 'warn') {
      statusTimer = window.setTimeout(() => { statusPill.hidden = true; }, 2200);
    }
  }

  /**
   * 组装识别后端。
   *
   * 端侧符号模型快，但切分在潦草手写上会出错；
   * 多模态模型看整行图像，慢一些但更稳。
   * 默认串成一条链：首选引擎的结果解析不成算式时，自动换用另一个复核。
   */
  async function createRecognizer(): Promise<Recognizer> {
    const backends = registry.list();
    const preferred = registry.get(settings.backendId) ?? backends[0]!;
    const verify = settings.verifyWithVlm
      ? backends.find((b) => b.id !== preferred.id && b.id === 'vlm-local')
      : undefined;

    const create = async (id: string): Promise<Recognizer> => {
      const descriptor = registry.get(id);
      if (!descriptor) throw new Error(`没有可用的识别后端：${id}`);
      return descriptor.create();
    };

    try {
      const built = await buildRecognizer(create, preferred, verify);
      detailNote.textContent = built.note;
      return built.recognizer;
    } catch (error) {
      let lastError: unknown = error;
      for (const descriptor of backends) {
        if (descriptor.id === preferred.id) continue;
        try {
          const instance = await descriptor.create();
          detailNote.textContent = `${descriptor.label}（回退）`;
          return instance;
        } catch (e) {
          lastError = e;
        }
      }
      throw lastError instanceof Error ? lastError : new Error('没有可用的识别后端');
    }
  }

  function evaluateLine(line: RecognizedLine): LineOutcome {
    // 置信度拿不到时是空的，此时不能因为"没有把握"就把结果判成未知
    const known = line.tokens.map((t) => t.confidence).filter((c): c is number => c !== undefined);
    const minConfidence = known.length ? Math.min(...known) : undefined;
    const lexemes = line.tokens.map((t) => ({ text: t.text, confidence: t.confidence ?? 1 }));
    const expression = formatLexemes(line.tokens);

    const parsed = parse(lexemes);
    if (!parsed.ok) {
      return { line, expression, result: '', unknown: false, error: parsed.error.message, minConfidence };
    }
    const evaluated = evaluate(parsed.value);
    if (!evaluated.ok) {
      return { line, expression, result: '', unknown: false, error: evaluated.error.message, minConfidence };
    }
    return {
      line,
      expression,
      result: formatNumber(evaluated.value),
      unknown: minConfidence !== undefined && minConfidence < UNKNOWN_CONFIDENCE,
      minConfidence,
    };
  }

  /** 这一行的文字说明：运算过程与所用引擎。 */
  function explainNotes(o: LineOutcome): string[] {
    const notes: string[] = [];
    if (o.error) {
      notes.push(o.error);
      return notes;
    }
    const parsed = parse(o.line.tokens.map((t) => ({ text: t.text, confidence: t.confidence ?? 1 })));
    if (parsed.ok) {
      for (const step of explainSteps(parsed.value)) notes.push(step);
    }
    if (o.unknown) notes.push('把握不大，建议核对一下写的内容');
    notes.push(`由${detailNote.textContent || '识别引擎'}读出`);
    return notes;
  }

  function renderDetails(rows: RowView[]): void {
    const frag = document.createDocumentFragment();
    for (const row of rows) {
      const o = row.outcome;
      if (!o) continue;
      const item = document.createElement('div');
      item.className = 'detail-row';

      const title = document.createElement('div');
      title.className = 'detail-title';
      title.textContent = o.error ? `无法求值：${o.error}` : `${o.expression} = ${o.unknown ? '?' : o.result}`;
      item.appendChild(title);

      const tokens = document.createElement('div');
      tokens.className = 'detail-tokens';
      for (const t of o.line.tokens) {
        const chip = document.createElement('span');
        const low = t.confidence !== undefined && t.confidence < LOW_CONFIDENCE;
        chip.className = low ? 'detail-token low' : 'detail-token';
        chip.textContent = t.confidence === undefined
          ? t.text
          : `${t.text} ${Math.round(t.confidence * 100)}%`;
        tokens.append(chip);
      }
      item.appendChild(tokens);

      const timing = document.createElement('div');
      timing.className = 'detail-timing';
      timing.textContent = `识别耗时 ${formatElapsed(lastElapsed)} · ${detailNote.textContent || '识别引擎'}`;
      item.appendChild(timing);

      if (reviewNote) {
        const warn = document.createElement('div');
        warn.className = 'detail-warn';
        warn.textContent = reviewNote;
        item.appendChild(warn);
      }

      const notes = explainNotes(o);
      if (notes.length) {
        const list = document.createElement('div');
        list.className = 'detail-notes';
        for (const note of notes) {
          const line = document.createElement('p');
          line.textContent = note;
          list.appendChild(line);
        }
        item.appendChild(list);
      }

      // 拿不到置信度就不画这条进度条，空着比画一条假的强
      if (o.minConfidence !== undefined) {
        const bar = document.createElement('div');
        bar.className = o.minConfidence < LOW_CONFIDENCE ? 'detail-conf low' : 'detail-conf';
        const fill = document.createElement('i');
        fill.style.width = `${Math.round(o.minConfidence * 100)}%`;
        bar.appendChild(fill);
        item.appendChild(bar);
      }

      frag.appendChild(item);
    }
    for (const host of detailHosts) host.replaceChildren(frag.cloneNode(true));
  }

  // ---------- 工具块 ----------

  const blocks: BlockDef[] = [
    {
      id: 'undo',
      title: BLOCK_LABELS.undo,
      icon: arrowBackUp,
      hasSettings: false,
      compact: () => {},
      full: () => {},
    },
    {
      id: 'pen',
      title: BLOCK_LABELS.pen,
      icon: pencilIcon,
      hasSettings: true,
      compact: (host) => {
        host.appendChild(penRatioField());
        host.appendChild(paletteButton());
      },
      full: (host) => {
        host.appendChild(penRatioField());
        host.appendChild(paletteField());
        const note = document.createElement('p');
        note.className = 'field-note';
        note.textContent = '笔画粗一点更容易被识别';
        host.appendChild(note);
      },
    },
    {
      id: 'eraser',
      title: BLOCK_LABELS.eraser,
      icon: eraserIcon,
      hasSettings: true,
      compact: (host) => {
        host.appendChild(eraserToggle());
        if (erasing) host.appendChild(slideToClear());
      },
      full: (host) => {
        host.appendChild(eraserToggle());
        if (erasing) host.appendChild(slideToClear());
        const note = document.createElement('p');
        note.className = 'field-note';
        note.textContent = '清空纸面后可以用撤销恢复';
        host.appendChild(note);
      },
    },
  ];

  const blockOf = (id: BlockId): BlockDef => blocks.find((b) => b.id === id)!;

  function detailHost(): HTMLElement {
    const host = document.createElement('div');
    host.className = 'detail-body';
    detailHosts.add(host);
    // 这个容器可能是在识别之后才出现的，得把已有结果补进来
    renderDetails(computeRows());
    return host;
  }

  function trackHost(map: Map<BlockId, Set<HTMLElement>>, id: BlockId, host: HTMLElement): void {
    const set = map.get(id) ?? new Set<HTMLElement>();
    set.add(host);
    map.set(id, set);
  }

  function penRatioField(): HTMLElement {
    const field = document.createElement('div');
    field.className = 'field';

    const head = document.createElement('div');
    head.className = 'field-head';
    const label = document.createElement('span');
    label.className = 'field-label';
    label.textContent = '粗细';
    const value = document.createElement('span');
    value.className = 'field-value';
    value.textContent = penRatioLabel(settings.penRatio);
    head.append(label, value);

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.className = 'slider';
    slider.min = String(PEN_RATIO_MIN);
    slider.max = String(PEN_RATIO_MAX);
    slider.step = String(PEN_RATIO_STEP);
    slider.value = String(settings.penRatio);
    slider.setAttribute('aria-label', '笔迹粗细');
    slider.addEventListener('input', () => {
      settings.penRatio = clampPenRatio(Number(slider.value));
      value.textContent = penRatioLabel(settings.penRatio);
      saveSettings(settings);
      restampStrokeWidths();
      draw();
    });

    field.append(head, slider);
    return field;
  }

  function paletteButton(): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'palette-btn';
    btn.setAttribute('aria-label', '笔迹颜色');
    btn.insertAdjacentHTML('afterbegin', paletteIcon);
    const dot = document.createElement('i');
    dot.className = 'palette-dot';
    dot.style.background = settings.penColor;
    btn.appendChild(dot);
    btn.addEventListener('click', () => {
      const existing = toolPopBody.querySelector('.palette-grid');
      if (existing) {
        existing.remove();
        return;
      }
      toolPopBody.appendChild(paletteGrid());
    });
    return btn;
  }

  function paletteGrid(): HTMLElement {
    const grid = document.createElement('div');
    grid.className = 'palette-grid';
    for (const color of PEN_COLORS) {
      const swatch = document.createElement('button');
      swatch.type = 'button';
      swatch.className = 'swatch';
      swatch.style.background = color.value;
      swatch.title = color.label;
      swatch.setAttribute('aria-label', color.label);
      swatch.setAttribute('aria-pressed', String(settings.penColor === color.value));
      swatch.addEventListener('click', () => {
        settings.penColor = color.value;
        saveSettings(settings);
        draw();
        for (const el of grid.querySelectorAll('.swatch')) {
          el.setAttribute('aria-pressed', String(el === swatch));
        }
        const dot = toolPopBody.querySelector<HTMLElement>('.palette-dot');
        if (dot) dot.style.background = color.value;
      });
      grid.appendChild(swatch);
    }
    return grid;
  }

  function paletteField(): HTMLElement {
    const field = document.createElement('div');
    field.className = 'field';
    const label = document.createElement('div');
    label.className = 'field-label';
    label.textContent = '颜色';
    field.append(label, paletteGrid());
    return field;
  }

  /** 进/出橡皮模式。 */
  function setErasing(on: boolean): void {
    erasing = on;
    canvas.style.cursor = on ? 'none' : 'crosshair';
    draw();
    syncDockState();
    refreshBlockBodies('eraser');
  }

  function eraserToggle(): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mode-btn';
    btn.setAttribute('aria-pressed', String(erasing));
    btn.insertAdjacentHTML('afterbegin', eraserIcon);
    const text = document.createElement('span');
    text.textContent = erasing ? '橡皮已开' : '橡皮';
    btn.appendChild(text);
    btn.addEventListener('click', () => { setErasing(!erasing); });
    return btn;
  }

  /**
   * 滑动清空：把滑块拉到底才执行。
   *
   * 一按就清空太危险，拖到尽头是明确的"我确定"的动作，
   * 中途松手则回到原位，什么都不发生。
   */
  function slideToClear(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'slide-wrap';

    const label = document.createElement('span');
    label.className = 'slide-label';
    label.textContent = '清空纸面';

    const track = document.createElement('div');
    track.className = 'slide-track';
    const knob = document.createElement('div');
    knob.className = 'slide-knob';
    knob.innerHTML = trashIcon;
    track.appendChild(knob);

    wrap.append(label, track);

    let ratio = 0;
    let dragging = false;
    let pointerId = -1;

    const setRatio = (value: number) => {
      ratio = Math.max(0, Math.min(1, value));
      // 位移按行程算：左端贴轨道左边，右端贴轨道右边。
      // 用同一个比例去平移，滑块回位时手指下面的位置不会变。
      knob.style.left = `${ratio * 100}%`;
      knob.style.transform = `translateX(-${ratio * 100}%)`;
      track.classList.toggle('done', ratio > 0.98);
      label.textContent = ratio > 0.98 ? '松手清空' : '清空纸面';
    };

    const ratioAt = (clientX: number) => {
      const rect = track.getBoundingClientRect();
      const knobWidth = knob.offsetWidth || 32;
      const travel = rect.width - knobWidth;
      if (travel <= 0) return 0;
      return (clientX - rect.left - knobWidth / 2) / travel;
    };

    knob.addEventListener('pointerdown', (e) => {
      dragging = true;
      pointerId = e.pointerId;
      knob.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    knob.addEventListener('pointermove', (e) => {
      if (!dragging || e.pointerId !== pointerId) return;
      setRatio(ratioAt(e.clientX));
    });
    const finish = (e: PointerEvent) => {
      if (!dragging || e.pointerId !== pointerId) return;
      dragging = false;
      try { knob.releasePointerCapture(e.pointerId); } catch { /* 忽略 */ }
      if (ratio > 0.98) {
        setRatio(1);
        capture.clear();
        setErasing(false);
        updateButtons();
        draw();
        return;
      }
      setRatio(0);
    };
    knob.addEventListener('pointerup', finish);
    knob.addEventListener('pointercancel', finish);
    return wrap;
  }

  function renderModeField(withLabel: boolean): HTMLElement {
    const field = document.createElement('div');
    field.className = 'field';
    if (withLabel) {
      const label = document.createElement('div');
      label.className = 'field-label';
      label.textContent = '规整';
      field.appendChild(label);
    }
    const seg = document.createElement('div');
    seg.className = 'segmented';
    for (const [mode, text] of [['replace', '覆盖原位'], ['keep', '保留笔迹']] as const) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.mode = mode;
      btn.textContent = text;
      btn.setAttribute('aria-pressed', String(settings.renderMode === mode));
      btn.addEventListener('click', () => {
        settings.renderMode = mode as RenderMode;
        saveSettings(settings);
        draw();
        for (const btn of seg.querySelectorAll('button')) {
          btn.setAttribute('aria-pressed', String(btn.dataset.mode === settings.renderMode));
        }
      });
      seg.appendChild(btn);
    }
    field.appendChild(seg);
    return field;
  }

  /**
   * 换算已有笔画的粗细比例。
   *
   * 笔画记的是相对字高的比例，渲染时才按纸面字高换算成像素，
   * 所以改档位只需要把比例改掉，不必回溯每笔的像素宽。
   */
  function restampStrokeWidths(): void {
    strokes = strokes.map((s) => ({ ...s, r: settings.penRatio }));
  }

  /** 块内容会随状态变化，改完要重新渲染各处 */
  function refreshBlockBodies(id: BlockId): void {
    for (const host of bodyHosts.get(id) ?? []) {
      host.replaceChildren();
      blockOf(id).compact(host);
    }
    for (const host of bodyHostsFull.get(id) ?? []) {
      host.replaceChildren();
      blockOf(id).full(host);
    }
  }

  // ---------- dock ----------

  function pinnedIds(): BlockId[] {
    return settings.pinned.filter((id) => BLOCKS.includes(id));
  }

  function frequentIds(): BlockId[] {
    const pinned = new Set(pinnedIds());
    const rest = BLOCK_ORDER.filter((id) => !pinned.has(id));
    const score = (id: BlockId) => usage[id] ?? 0;
    const sorted = rest.slice().sort((a, b) => {
      const diff = score(b) - score(a);
      return diff !== 0 ? diff : BLOCK_ORDER.indexOf(a) - BLOCK_ORDER.indexOf(b);
    });
    return sorted.slice(0, FREQUENT_MAX);
  }

  /**
   * dock 上的一个工具。
   *
   * 图标本身就是动作：撤销就撤销，橡皮就进橡皮模式，笔就回到写字状态 ——
   * 点了就能直接用，不用先展开一层菜单。
   * 图标上方的小三角才是它的设置。
   */
  function makeDockItem(id: BlockId, def: BlockDef): HTMLElement {
    const item = document.createElement('div');
    item.className = 'dock-item';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tool';
    btn.dataset.block = id;
    btn.setAttribute('aria-label', def.title);
    btn.title = def.title;
    btn.innerHTML = def.icon;
    btn.addEventListener('click', () => {
      noteUsage(id);
      if (id === 'undo') {
        capture.undo();
        updateButtons();
        return;
      }
      if (id === 'eraser') {
        setErasing(!erasing);
        return;
      }
      // 笔：退出橡皮模式，接着就能写
      setErasing(false);
    });

    item.appendChild(btn);
    dockButtons.set(id, btn);

    if (def.hasSettings) {
      const mark = document.createElement('button');
      mark.type = 'button';
      mark.className = 'tool-mark';
      mark.setAttribute('aria-label', `${def.title}的设置`);
      mark.title = `${def.title}的设置`;
      mark.addEventListener('click', (e) => {
        e.stopPropagation();
        noteUsage(id);
        toggleBlockPop(id, btn);
      });
      item.appendChild(mark);
    }

    return item;
  }

  function noteUsage(id: BlockId): void {
    usage[id] = (usage[id] ?? 0) + 1;
    saveUsage(usage);
  }

  const dockButtons = new Map<BlockId, HTMLElement>();

  /** 让 dock 上的按钮反映当前状态（橡皮开了要亮出来）。 */
  function syncDockState(): void {
    for (const [id, el] of dockButtons) {
      const pressed = id === 'eraser' ? erasing : false;
      el.setAttribute('aria-pressed', String(pressed));
    }
  }

  function renderDock(): void {
    dockButtons.clear();
    dockPinned.replaceChildren();
    for (const id of pinnedIds()) dockPinned.appendChild(makeDockItem(id, blockOf(id)));

    dockFrequent.replaceChildren();
    for (const id of frequentIds()) dockFrequent.appendChild(makeDockItem(id, blockOf(id)));

    sepPinned.hidden = dockPinned.childElementCount === 0;
    sepFrequent.hidden = dockFrequent.childElementCount === 0;
    syncDockState();
    updateButtons();
  }

  // ---------- 浮层 ----------

  function toggleBlockPop(id: BlockId, anchor: HTMLElement): void {
    if (openBlock === id) {
      closeBlockPop();
      return;
    }
    // 设置面板、工具柜与工具浮层互斥：同时出现两层会让人不知道该关哪个
    if (!settingsPanel.hidden) settingsPanel.hidden = true;
    if (!toolbox.hidden) toolbox.hidden = true;
    closeBlockPop();
    openBlock = id;
    toolPopBody.replaceChildren();
    const host = document.createElement('div');
    host.className = 'pop-body';
    trackHost(bodyHosts, id, host);
    blockOf(id).compact(host);
    toolPopBody.appendChild(host);
    toolPop.hidden = false;
    positionPop(anchor);
  }

  function closeBlockPop(): void {
    if (!openBlock) return;
    const set = bodyHosts.get(openBlock);
    if (set) for (const host of set) set.delete(host);
    openBlock = null;
    toolPop.hidden = true;
    toolPopBody.replaceChildren();
  }

  /** 浮层贴在触发按钮正上方，居中对齐 */
  function positionPop(anchor: HTMLElement): void {
    const rect = anchor.getBoundingClientRect();
    const popRect = toolPop.getBoundingClientRect();
    const half = popRect.width / 2;
    const left = Math.max(half + 8, Math.min(window.innerWidth - half - 8, rect.left + rect.width / 2));
    toolPop.style.left = `${left}px`;
  }

  // ---------- 全屏工具柜 ----------

  function pinButton(id: BlockId): HTMLButtonElement {
    const def = blockOf(id);
    const pin = document.createElement('button');
    pin.type = 'button';
    pin.className = 'pin-btn';
    pin.setAttribute('aria-pressed', String(settings.pinned.includes(id)));
    pin.setAttribute('aria-label', `${def.title}钉到工具条`);
    pin.innerHTML = settings.pinned.includes(id) ? pinIcon : pinOffIcon;
    pin.addEventListener('click', () => {
      togglePin(id);
      pin.setAttribute('aria-pressed', String(settings.pinned.includes(id)));
      pin.innerHTML = settings.pinned.includes(id) ? pinIcon : pinOffIcon;
    });
    return pin;
  }

  function renderToolbox(): void {
    toolboxGrid.replaceChildren();
    for (const id of BLOCKS) {
      const def = blockOf(id);
      const card = document.createElement('div');
      card.className = 'toolbox-tile';
      card.dataset.block = id;

      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'toolbox-open';
      open.innerHTML = def.icon;
      const label = document.createElement('span');
      label.textContent = def.title;
      open.appendChild(label);
      open.addEventListener('click', () => {
        noteUsage(id);
        openBlockWindow(id);
      });

      card.append(open, pinButton(id));
      toolboxGrid.appendChild(card);
    }
  }

  function togglePin(id: BlockId): void {
    const pinned = settings.pinned.slice();
    const at = pinned.indexOf(id);
    if (at >= 0) pinned.splice(at, 1);
    else pinned.push(id);
    settings.pinned = pinned;
    saveSettings(settings);
    renderDock();
    renderToolbox();
  }

  /** 全屏工具柜里点开某个工具的完整子设置 */
  function openBlockWindow(id: BlockId): void {
    const host = document.createElement('div');
    host.className = 'block';
    const head = document.createElement('header');
    head.className = 'block-head';
    const icon = document.createElement('span');
    icon.className = 'block-icon';
    icon.innerHTML = blockOf(id).icon;
    const name = document.createElement('span');
    name.className = 'block-name';
    name.textContent = blockOf(id).title;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'pin-btn';
    close.setAttribute('aria-label', '关闭');
    close.innerHTML = closeIcon;
    close.addEventListener('click', () => { blockWindow.hidden = true; });
    head.append(icon, name, pinButton(id), close);

    const body = document.createElement('div');
    body.className = 'block-body';
    trackHost(bodyHostsFull, id, body);
    blockOf(id).full(body);

    host.append(head, body);
    blockWindow.replaceChildren(host);
    blockWindow.hidden = false;
  }

  const blockWindow = document.createElement('div');
  blockWindow.className = 'block-window';
  blockWindow.hidden = true;
  blockWindow.addEventListener('pointerdown', (e) => {
    if (e.target === blockWindow) blockWindow.hidden = true;
  });

  // ---------- 设置面板 ----------

  function renderSettingsPanel(): void {
    settingsBody.replaceChildren();

    const engineBlock = document.createElement('div');
    engineBlock.className = 'block';
    const engineHead = document.createElement('header');
    engineHead.className = 'block-head';
    const engineIcon = document.createElement('span');
    engineIcon.className = 'block-icon';
    engineIcon.innerHTML = cpuIcon;
    const engineName = document.createElement('span');
    engineName.className = 'block-name';
    engineName.textContent = '识别模型';
    engineHead.append(engineIcon, engineName);
    const engineBody = document.createElement('div');
    engineBody.className = 'block-body';

    const list = document.createElement('div');
    list.className = 'option-list';
    for (const d of registry.list()) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'option-item';
      item.setAttribute('aria-pressed', String(d.id === settings.backendId));
      item.disabled = !d.available;
      const name = document.createElement('span');
      name.className = 'option-name';
      name.textContent = d.label;
      const note = document.createElement('span');
      note.className = 'option-note';
      note.textContent = d.sizeHint ? `${d.note} · ${d.sizeHint}` : d.note;
      item.append(name, note);
      item.addEventListener('click', () => {
        settings.backendId = d.id;
        recognizer = null;
        outcomeCache.clear();
        saveSettings(settings);
        renderSettingsPanel();
        void recognize();
      });
      list.appendChild(item);
    }
    engineBody.appendChild(list);

    const verifyField = document.createElement('div');
    verifyField.className = 'field';
    const verifyLabel = document.createElement('div');
    verifyLabel.className = 'field-label';
    verifyLabel.textContent = '复核';
    const seg = document.createElement('div');
    seg.className = 'segmented';
    for (const [on, text] of [[true, '开'], [false, '关']] as const) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = text;
      btn.setAttribute('aria-pressed', String(settings.verifyWithVlm === on));
      btn.addEventListener('click', () => {
        settings.verifyWithVlm = on;
        recognizer = null;
        outcomeCache.clear();
        saveSettings(settings);
        renderSettingsPanel();
        void recognize();
      });
      seg.appendChild(btn);
    }
    verifyField.append(verifyLabel, seg);
    engineBody.appendChild(verifyField);

    const engineNote = document.createElement('p');
    engineNote.className = 'field-note';
    engineNote.textContent = detailNote.textContent;
    engineBody.appendChild(engineNote);

    engineBlock.append(engineHead, engineBody);
    settingsBody.appendChild(engineBlock);

    const layoutBlock = document.createElement('div');
    layoutBlock.className = 'block';
    const layoutHead = document.createElement('header');
    layoutHead.className = 'block-head';
    const layoutIcon = document.createElement('span');
    layoutIcon.className = 'block-icon';
    layoutIcon.innerHTML = alignIcon;
    const layoutName = document.createElement('span');
    layoutName.className = 'block-name';
    layoutName.textContent = '规整';
    layoutHead.append(layoutIcon, layoutName);
    const layoutBody = document.createElement('div');
    layoutBody.className = 'block-body';
    layoutBody.appendChild(renderModeField(false));
    const layoutNote = document.createElement('p');
    layoutNote.className = 'field-note';
    layoutNote.textContent = '覆盖原位时，规整后的式子按你写的位置逐个符号落回原处';
    layoutBody.appendChild(layoutNote);
    layoutBlock.append(layoutHead, layoutBody);
    settingsBody.appendChild(layoutBlock);

    const detailBlock = document.createElement('div');
    detailBlock.className = 'block';
    const detailHead = document.createElement('header');
    detailHead.className = 'block-head';
    const detailIcon = document.createElement('span');
    detailIcon.className = 'block-icon';
    detailIcon.innerHTML = listIcon;
    const detailName = document.createElement('span');
    detailName.className = 'block-name';
    detailName.textContent = '识别详情';
    detailHead.append(detailIcon, detailName);
    const detailBody = document.createElement('div');
    detailBody.className = 'block-body';
    detailBody.appendChild(detailHost());
    detailBlock.append(detailHead, detailBody);
    settingsBody.appendChild(detailBlock);

    const about = document.createElement('div');
    about.className = 'block';
    const aboutHead = document.createElement('header');
    aboutHead.className = 'block-head';
    const aboutIcon = document.createElement('span');
    aboutIcon.className = 'block-icon';
    aboutIcon.innerHTML = listIcon;
    const aboutName = document.createElement('span');
    aboutName.className = 'block-name';
    aboutName.textContent = '关于';
    aboutHead.append(aboutIcon, aboutName);
    const aboutBody = document.createElement('div');
    aboutBody.className = 'block-body';
    const aboutText = document.createElement('p');
    aboutText.className = 'field-note';
    aboutText.textContent = '墨落笔 0.1.0 · 笔迹识别与求值都在本机完成，不上传、不调云端接口。';
    aboutBody.appendChild(aboutText);
    about.append(aboutHead, aboutBody);
    settingsBody.appendChild(about);
  }

  // ---------- 本地推理服务 ----------

  /**
   * 桌面端把推理服务拉起来，浏览器里没有这个能力。
   *
   * 拉起过程要几秒（模型有几百 MB），期间界面照常用 ——
   * 端侧符号模型已经能识别，多模态只是复核时用得上。
   */
  async function startInference(): Promise<void> {
    if (!isDesktop()) return;
    setModelState('loading', '正在加载模型');
    const status = await inferenceStart();
    if (!status) return;
    if (status.ready && status.endpoint) {
      vlmEndpoint = `${status.endpoint}/v1/chat/completions`;
      // 端点变了，识别后端要重新组装
      recognizer = null;
      outcomeCache.clear();
      setModelState(null);
      return;
    }
    setModelState('error', status.error ?? '模型加载失败');
  }

  /** 顶栏显示当前模型状态。传 null 表示一切正常，把提示撤掉。 */
  function setModelState(state: 'loading' | 'error' | null, text = ''): void {
    if (state === null) {
      modelState.hidden = true;
      modelState.textContent = '';
      delete modelState.dataset.state;
      return;
    }
    modelState.textContent = text;
    modelState.dataset.state = state;
    modelState.hidden = false;
    if (state === 'loading') {
      window.setTimeout(() => {
        if (modelState.dataset.state === 'loading') modelState.hidden = true;
      }, 60000);
    }
  }

  // ---------- 事件 ----------

  toolboxBtn.innerHTML = appsIcon;
  settingsBtn.innerHTML = settingsIcon;
  settingsClose.innerHTML = closeIcon;
  toolboxClose.innerHTML = closeIcon;
  root.appendChild(blockWindow);

  toolboxBtn.addEventListener('click', () => {
    const open = toolbox.hidden;
    closeOverlays();
    toolbox.hidden = !open;
    if (open) renderToolbox();
  });

  settingsBtn.addEventListener('click', () => {
    const open = settingsPanel.hidden;
    closeOverlays();
    settingsPanel.hidden = !open;
    if (open) renderSettingsPanel();
  });

  settingsClose.addEventListener('click', () => { settingsPanel.hidden = true; });
  toolboxClose.addEventListener('click', () => { toolbox.hidden = true; });

  document.addEventListener('pointerdown', (e) => {
    const target = e.target as Node;
    if (toolbox.contains(target) || settingsPanel.contains(target) || blockWindow.contains(target)) return;
    if (toolbar.contains(target) || toolPop.contains(target)) return;
    closeOverlays();
  });

  function closeOverlays(): void {
    closeBlockPop();
    if (!settingsPanel.hidden) settingsPanel.hidden = true;
    if (!toolbox.hidden) toolbox.hidden = true;
    if (!blockWindow.hidden) blockWindow.hidden = true;
  }

  const resize = new ResizeObserver(() => {
    const rect = sheet.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    canvas.style.width = `${rect.width}px`;
    canvas.style.height = `${rect.height}px`;
    draw();
  });
  resize.observe(sheet);

  renderDock();
  renderToolbox();

  void startInference();
}

/** 耗时显示：快于 10 毫秒用毫秒，更慢用秒。 */
function formatElapsed(ms: number): string {
  return ms < 10 ? `${ms.toFixed(0)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
