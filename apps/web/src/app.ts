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
  DOCK_ITEMS,
  DOCK_LABELS,
  PEN_COLORS,
  PEN_WEIGHTS,
  loadSettings,
  saveSettings,
  type DockItem,
  type RenderMode,
} from './settings';
import { buildRecognizer } from './accept';

import arrowBackUp from '@tabler/icons/outline/arrow-back-up.svg?raw';
import eraserIcon from '@tabler/icons/outline/eraser.svg?raw';
import settingsIcon from '@tabler/icons/outline/settings.svg?raw';
import pencilIcon from '@tabler/icons/outline/pencil.svg?raw';
import appsIcon from '@tabler/icons/outline/apps.svg?raw';
import closeIcon from '@tabler/icons/outline/x.svg?raw';
import listIcon from '@tabler/icons/outline/list-details.svg?raw';
import cpuIcon from '@tabler/icons/outline/cpu.svg?raw';
import brushIcon from '@tabler/icons/outline/brush.svg?raw';

const LOW_CONFIDENCE = 0.6;
const UNKNOWN_CONFIDENCE = 0.45;
/** 停笔多久后开始识别并规整 */
const IDLE_DELAY_MS = 1000;

const INK_COLOR = '#17202e';
const PRINT_COLOR = '#2f63d8';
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

export function mount(root: HTMLElement): void {
  const sheet = root.querySelector<HTMLElement>('.sheet')!;
  const canvas = root.querySelector<HTMLCanvasElement>('#ink')!;
  const hint = root.querySelector<HTMLElement>('#hint')!;
  const statusPill = root.querySelector<HTMLElement>('#status')!;
  const statusText = root.querySelector<HTMLElement>('#status-text')!;
  const badge = root.querySelector<HTMLElement>('#input-badge')!;
  const detailBody = root.querySelector<HTMLElement>('#detail-body')!;
  const detailNote = root.querySelector<HTMLElement>('#detail-note')!;
  const settingsPanel = root.querySelector<HTMLElement>('#settings-panel')!;
  const settingsClose = root.querySelector<HTMLButtonElement>('#btn-settings-close')!;
  const segmentMode = root.querySelector<HTMLElement>('#segment-mode')!;
  const backendList = root.querySelector<HTMLElement>('#backend-list')!;
  const verifyToggle = root.querySelector<HTMLElement>('#verify-toggle')!;
  const undoBtn = root.querySelector<HTMLButtonElement>('#btn-undo')!;
  const eraserBtn = root.querySelector<HTMLButtonElement>('#btn-eraser')!;
  const penBtn = root.querySelector<HTMLButtonElement>('#btn-pen')!;
  const moreBtn = root.querySelector<HTMLButtonElement>('#btn-more')!;
  const settingsBtn = root.querySelector<HTMLButtonElement>('#btn-settings')!;
  const clearBtn = root.querySelector<HTMLButtonElement>('#btn-clear')!;
  const penPop = root.querySelector<HTMLElement>('#pen-pop')!;
  const dockPicker = root.querySelector<HTMLElement>('#dock-picker')!;
  const morePop = root.querySelector<HTMLElement>('#more-pop')!;
  const eraserPop = root.querySelector<HTMLElement>('#eraser-pop')!;
  const weightSlots = [...root.querySelectorAll<HTMLElement>('[data-pen-weights]')];
  const colorSlots = [...root.querySelectorAll<HTMLElement>('[data-pen-colors]')];

  const ctx = canvas.getContext('2d')!;
  const registry = createRegistry();
  const settings = loadSettings();

  let erasing = false;
  let confirmClear = false;
  let strokes: Stroke[] = [];
  let active: Stroke | null = null;
  let frame = 0;
  let timer = 0;
  let recognizer: Recognizer | null = null;
  let recognizing = false;
  let lastElapsed = 0;

  /**
   * 识别结果按"参与识别的笔画集合"缓存。
   * 用户继续写，这一行的笔画集合就变了，缓存自然失效，笔迹重新显示为手写；
   * 只有同一批笔画才复用已有结果，实现"写什么换什么"。
   */
  const outcomeCache = new Map<string, LineOutcome>();

  undoBtn.innerHTML = arrowBackUp;
  eraserBtn.innerHTML = eraserIcon;
  penBtn.innerHTML = pencilIcon;
  moreBtn.innerHTML = appsIcon;
  settingsBtn.innerHTML = settingsIcon;
  settingsClose.innerHTML = closeIcon;
  root.querySelector('#icon-recog')!.innerHTML = cpuIcon;
  root.querySelector('#icon-write')!.innerHTML = brushIcon;
  root.querySelector('#icon-dock')!.innerHTML = appsIcon;
  root.querySelector('#icon-detail')!.innerHTML = listIcon;

  const capture = new InkCapture(canvas, {
    isErasing: () => erasing,
    strokeRatio: () => PEN_WEIGHTS[settings.penWeight],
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
    undoBtn.disabled = !capture.canUndo;
    clearBtn.disabled = strokes.length === 0;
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
      detailBody.replaceChildren();
      setStatus(null);
      draw();
      return;
    }
    if (recognizing) return;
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
      draw();
      renderDetails(computeRows());
      const elapsed = performance.now() - started;
      lastElapsed = elapsed;
      setStatus(`识别完成 · ${formatElapsed(elapsed)}`, 'done');
    } catch (error) {
      const elapsed = performance.now() - started;
      lastElapsed = elapsed;
      setStatus(`识别失败 · ${formatElapsed(elapsed)}`, 'error');
      console.error('识别失败', error);
    } finally {
      recognizing = false;
    }
  }

  let statusTimer = 0;

  function setStatus(text: string | null, state: 'busy' | 'done' | 'error' = 'busy'): void {
    window.clearTimeout(statusTimer);
    if (!text) {
      statusPill.hidden = true;
      return;
    }
    statusPill.hidden = false;
    statusPill.dataset.state = state;
    statusText.textContent = text;
    if (state === 'done') {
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
    detailBody.replaceChildren(frag);
  }

  // ---------- 工具条 ----------

  const dockButtons: Record<DockItem, HTMLElement> = {
    undo: undoBtn,
    eraser: eraserBtn,
    pen: penBtn,
  };

  /** 工具条按用户配置渲染，没放上去的功能收进"更多"。 */
  function renderToolbar(): void {
    const placed = new Set(settings.dock);
    for (const item of DOCK_ITEMS) {
      dockButtons[item].hidden = !placed.has(item);
    }
    const rest = DOCK_ITEMS.filter((item) => !placed.has(item));
    moreBtn.hidden = rest.length === 0;
    moreBtn.setAttribute('aria-expanded', String(!morePop.hidden));
    penBtn.setAttribute('aria-expanded', String(!penPop.hidden));
    eraserBtn.setAttribute('aria-expanded', String(!eraserPop.hidden));
    settingsBtn.setAttribute('aria-expanded', String(!settingsPanel.hidden));
  }

  function dockAction(item: DockItem): () => void {
    switch (item) {
      case 'undo': return () => { capture.undo(); };
      case 'eraser': return () => { setErasing(true); };
      case 'pen': return () => { togglePop(penPop); };
    }
  }

  /** 展开"更多"，里面是用户没放到工具条上的功能。 */
  function renderMorePop(): void {
    morePop.replaceChildren();
    const placed = new Set(settings.dock);
    const rest = DOCK_ITEMS.filter((item) => !placed.has(item));
    if (rest.length === 0) {
      morePop.hidden = true;
      moreBtn.hidden = true;
      return;
    }
    for (const item of rest) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pop-item';
      btn.textContent = DOCK_LABELS[item];
      btn.addEventListener('click', () => {
        closePops();
        dockAction(item)();
      });
      morePop.appendChild(btn);
    }
  }

  /** 笔的面板：粗细三档 + 颜色。 */
  function renderPenControls(): void {
    for (const slot of weightSlots) {
      slot.replaceChildren();
      for (const [key, label] of [['thin', '细'], ['normal', '中'], ['bold', '粗']] as const) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pen-weight';
        btn.title = `笔迹${label}`;
        btn.setAttribute('aria-label', `笔迹${label}`);
        btn.dataset.weight = key;
        btn.setAttribute('aria-pressed', String(settings.penWeight === key));
        const lines = key === 'thin' ? 1 : key === 'normal' ? 2 : 3;
        for (let i = 0; i < lines; i++) {
          const bar = document.createElement('i');
          bar.style.height = `${1 + i * 1.6}px`;
          bar.style.margin = '1.5px 0';
          btn.appendChild(bar);
        }
        btn.addEventListener('click', () => {
          settings.penWeight = key;
          saveSettings(settings);
          renderPenControls();
          restampStrokeWidths();
          draw();
        });
        slot.appendChild(btn);
      }
    }

    for (const slot of colorSlots) {
      slot.replaceChildren();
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
          renderPenControls();
          draw();
        });
        slot.appendChild(swatch);
      }
    }
  }

  /**
   * 换算已有笔画的粗细比例。
   *
   * 笔画记的是相对字高的比例，渲染时才按纸面字高换算成像素，
   * 所以改档位只需要把比例改掉，不必回溯每笔的像素宽。
   */
  function restampStrokeWidths(): void {
    const ratio = PEN_WEIGHTS[settings.penWeight];
    strokes = strokes.map((s) => ({ ...s, r: ratio }));
  }

  function closePops(): void {
    penPop.hidden = true;
    morePop.hidden = true;
    eraserPop.hidden = true;
    renderToolbar();
  }

  function togglePop(pop: HTMLElement): void {
    const open = pop.hidden;
    closePops();
    pop.hidden = !open;
    renderToolbar();
  }

  /** 设置里挑哪些功能常驻工具条。 */
  function renderDockPicker(): void {
    dockPicker.replaceChildren();
    for (const item of DOCK_ITEMS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.textContent = DOCK_LABELS[item];
      btn.setAttribute('aria-pressed', String(settings.dock.includes(item)));
      btn.addEventListener('click', () => {
        const next = settings.dock.includes(item)
          ? settings.dock.filter((d) => d !== item)
          : [...settings.dock, item];
        if (next.length === 0) return;
        settings.dock = next;
        saveSettings(settings);
        renderDockPicker();
        renderToolbar();
        renderMorePop();
      });
      dockPicker.appendChild(btn);
    }
  }

  function renderSettings(): void {
    for (const btn of segmentMode.querySelectorAll<HTMLButtonElement>('button')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.mode === settings.renderMode));
    }
    for (const btn of verifyToggle.querySelectorAll<HTMLButtonElement>('button')) {
      const on = btn.dataset.verify === 'on';
      btn.setAttribute('aria-pressed', String(settings.verifyWithVlm === on));
    }
    renderDockPicker();
    backendList.replaceChildren();
    for (const d of registry.list()) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'backend-item';
      item.setAttribute('aria-pressed', String(d.id === settings.backendId));
      item.disabled = !d.available;

      const name = document.createElement('span');
      name.className = 'backend-name';
      name.textContent = d.label;
      const note = document.createElement('span');
      note.className = 'backend-note';
      note.textContent = d.sizeHint ? `${d.note} · ${d.sizeHint}` : d.note;
      item.append(name, note);

      item.addEventListener('click', () => {
        settings.backendId = d.id;
        recognizer = null;
        outcomeCache.clear();
        saveSettings(settings);
        renderSettings();
        void recognize();
      });
      backendList.appendChild(item);
    }
  }

  segmentMode.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-mode]');
    if (!btn) return;
    settings.renderMode = btn.dataset.mode as RenderMode;
    saveSettings(settings);
    renderSettings();
    draw();
  });

  verifyToggle.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-verify]');
    if (!btn) return;
    settings.verifyWithVlm = btn.dataset.verify === 'on';
    recognizer = null;
    outcomeCache.clear();
    saveSettings(settings);
    renderSettings();
    void recognize();
  });

  settingsClose.addEventListener('click', () => { settingsPanel.hidden = true; renderToolbar(); });

  settingsBtn.addEventListener('click', () => {
    settingsPanel.hidden = !settingsPanel.hidden;
    if (!settingsPanel.hidden) renderSettings();
    renderToolbar();
  });

  undoBtn.addEventListener('click', () => { capture.undo(); });

  function setErasing(on: boolean): void {
    erasing = on;
    eraserBtn.setAttribute('aria-pressed', String(on));
    canvas.style.cursor = on ? 'none' : 'crosshair';
    draw();
  }

  eraserBtn.addEventListener('click', () => {
    if (erasing) {
      setErasing(false);
      togglePop(eraserPop);
      return;
    }
    setErasing(true);
    closePops();
  });

  clearBtn.addEventListener('click', () => {
    if (!confirmClear) {
      confirmClear = true;
      clearBtn.textContent = '确认清空？';
      window.setTimeout(() => {
        confirmClear = false;
        clearBtn.textContent = '清空纸面';
      }, 3000);
      return;
    }
    confirmClear = false;
    clearBtn.textContent = '清空纸面';
    closePops();
    capture.clear();
  });

  penBtn.addEventListener('click', () => { togglePop(penPop); });
  moreBtn.addEventListener('click', () => { renderMorePop(); togglePop(morePop); });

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

  renderSettings();
  renderPenControls();
  renderToolbar();
  renderMorePop();
}

/** 耗时显示：快于 10 毫秒用毫秒，更慢用秒。 */
function formatElapsed(ms: number): string {
  return ms < 10 ? `${ms.toFixed(0)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
