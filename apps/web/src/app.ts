import {
  InkCapture,
  drawTypeset,
  fitTypesetSize,
  measureTypeset,
  renderStrokes,
  type Box,
  type Stroke,
} from '@inkmath/ink';
import { evaluate, formatLexemes, formatNumber, parse } from '@inkmath/core';
import { clusterStrokesByRows, createRegistry } from '@inkmath/recognizer';
import type { RecognizedLine, Recognizer } from '@inkmath/recognizer';
import { loadSettings, saveSettings, type RenderMode } from './settings';
import { buildRecognizer } from './accept';

import arrowBackUp from '@tabler/icons/outline/arrow-back-up.svg?raw';
import eraserIcon from '@tabler/icons/outline/eraser.svg?raw';
import trashIcon from '@tabler/icons/outline/trash.svg?raw';
import settingsIcon from '@tabler/icons/outline/settings.svg?raw';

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
  minConfidence: number;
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
  const detailPanel = root.querySelector<HTMLElement>('#detail-panel')!;
  const detailBody = root.querySelector<HTMLElement>('#detail-body')!;
  const detailNote = root.querySelector<HTMLElement>('#detail-note')!;
  const detailBtn = root.querySelector<HTMLButtonElement>('#btn-detail')!;
  const settingsBtn = root.querySelector<HTMLButtonElement>('#btn-settings')!;
  const settingsPanel = root.querySelector<HTMLElement>('#settings-panel')!;
  const segmentMode = root.querySelector<HTMLElement>('#segment-mode')!;
  const backendList = root.querySelector<HTMLElement>('#backend-list')!;
  const verifyToggle = root.querySelector<HTMLElement>('#verify-toggle')!;
  const undoBtn = root.querySelector<HTMLButtonElement>('#btn-undo')!;
  const eraserBtn = root.querySelector<HTMLButtonElement>('#btn-eraser')!;
  const clearBtn = root.querySelector<HTMLButtonElement>('#btn-clear')!;

  const ctx = canvas.getContext('2d')!;
  const registry = createRegistry();
  const settings = loadSettings();

  let erasing = false;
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
  clearBtn.innerHTML = trashIcon;
  settingsBtn.innerHTML = settingsIcon;

  const capture = new InkCapture(canvas, {
    isErasing: () => erasing,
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
    undoBtn.disabled = strokes.length === 0;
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
      // 按中心点的纵向位置归属：完全水平或垂直的笔画面积为零，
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
      // 正在书写的笔画压在这一行上时，先把规整结果收起来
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
      if (settings.renderMode === 'replace') {
        for (const row of rows) {
          if (row.outcome) drawTypesetInPlace(row, row.outcome);
          else renderStrokes(ctx, row.strokes);
        }
      } else {
        renderStrokes(ctx, strokes);
        for (const row of rows) {
          if (row.outcome) drawTypesetBelow(row, row.outcome);
        }
      }

      // 橡皮手势本身不落墨，只显示橡皮光标
      if (active && !erasing) renderStrokes(ctx, [active]);
      if (erasing) drawEraserCursor();
    });
  }

  /** 规整后的式子直接落在手写原位，笔迹让位。 */
  function drawTypesetInPlace(row: RowView, o: LineOutcome): void {
    const baseline = row.bbox.y + row.bbox.h;
    const available = paperWidth() - row.bbox.x - 18;
    const preferred = clamp(row.bbox.h * 0.72, 14, Math.min(34, lineHeight() * 0.72));
    const size = fitTypesetSize(ctx, o.expression, preferred, available, { color: PRINT_COLOR });

    let x = row.bbox.x;
    const exprWidth = drawTypeset(ctx, o.expression, x, baseline, size, { color: PRINT_COLOR });
    x += exprWidth + 10;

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
      // 结果写进缓存后要重新取一次行视图，否则拿到的还是没有结果的那份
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
      // 完成提示保留一小会儿再淡出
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
      // 首选引擎起不来时，退回任何一个能用的后端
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
    const lexemes = line.tokens.map((t) => ({ text: t.text, confidence: t.confidence }));
    const minConfidence = Math.min(...line.tokens.map((t) => t.confidence));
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
      unknown: minConfidence < UNKNOWN_CONFIDENCE,
      minConfidence,
    };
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
        chip.className = t.confidence < LOW_CONFIDENCE ? 'detail-token low' : 'detail-token';
        chip.textContent = `${t.text} ${Math.round(t.confidence * 100)}%`;
        tokens.appendChild(chip);
      }
      item.appendChild(tokens);

      const timing = document.createElement('div');
      timing.className = 'detail-timing';
      timing.textContent = `识别耗时 ${formatElapsed(lastElapsed)} · ${detailNote.textContent || '识别引擎'}`;
      item.appendChild(timing);

      const bar = document.createElement('div');
      bar.className = o.minConfidence < LOW_CONFIDENCE ? 'detail-conf low' : 'detail-conf';
      const fill = document.createElement('i');
      fill.style.width = `${Math.round(o.minConfidence * 100)}%`;
      bar.appendChild(fill);
      item.appendChild(bar);

      frag.appendChild(item);
    }
    detailBody.replaceChildren(frag);
  }

  // ---------- 设置 ----------

  function renderSettings(): void {
    for (const btn of segmentMode.querySelectorAll<HTMLButtonElement>('button')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.mode === settings.renderMode));
    }
    for (const btn of verifyToggle.querySelectorAll<HTMLButtonElement>('button')) {
      const on = btn.dataset.verify === 'on';
      btn.setAttribute('aria-pressed', String(settings.verifyWithVlm === on));
    }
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

  segmentMode.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-mode]');
    if (!btn) return;
    settings.renderMode = btn.dataset.mode as RenderMode;
    saveSettings(settings);
    renderSettings();
    draw();
  });

  settingsBtn.addEventListener('click', () => {
    const open = settingsPanel.hidden;
    settingsPanel.hidden = !open;
    settingsBtn.setAttribute('aria-pressed', String(open));
    if (open) renderSettings();
  });

  undoBtn.addEventListener('click', () => { capture.undo(); });
  clearBtn.addEventListener('click', () => { capture.clear(); });
  eraserBtn.addEventListener('click', () => {
    erasing = !erasing;
    eraserBtn.setAttribute('aria-pressed', String(erasing));
    canvas.style.cursor = erasing ? 'none' : 'crosshair';
    draw();
  });
  detailBtn.addEventListener('click', () => {
    const open = detailPanel.hidden;
    detailPanel.hidden = !open;
    detailBtn.setAttribute('aria-pressed', String(open));
  });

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
}

/** 耗时显示：快于 10 毫秒用毫秒，更慢用秒。 */
function formatElapsed(ms: number): string {
  return ms < 10 ? `${ms.toFixed(0)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}




