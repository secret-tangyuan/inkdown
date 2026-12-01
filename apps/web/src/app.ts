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

import arrowBackUp from '@tabler/icons/outline/arrow-back-up.svg?raw';
import eraserIcon from '@tabler/icons/outline/eraser.svg?raw';
import trashIcon from '@tabler/icons/outline/trash.svg?raw';
import settingsIcon from '@tabler/icons/outline/settings.svg?raw';

const LOW_CONFIDENCE = 0.6;
const UNKNOWN_CONFIDENCE = 0.45;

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
  outcome?: LineOutcome;
}

export function mount(root: HTMLElement): void {
  const sheet = root.querySelector<HTMLElement>('.sheet')!;
  const canvas = root.querySelector<HTMLCanvasElement>('#ink')!;
  const hint = root.querySelector<HTMLElement>('#hint')!;
  const badge = root.querySelector<HTMLElement>('#input-badge')!;
  const detailPanel = root.querySelector<HTMLElement>('#detail-panel')!;
  const detailBody = root.querySelector<HTMLElement>('#detail-body')!;
  const detailNote = root.querySelector<HTMLElement>('#detail-note')!;
  const detailBtn = root.querySelector<HTMLButtonElement>('#btn-detail')!;
  const settingsBtn = root.querySelector<HTMLButtonElement>('#btn-settings')!;
  const settingsPanel = root.querySelector<HTMLElement>('#settings-panel')!;
  const segmentMode = root.querySelector<HTMLElement>('#segment-mode')!;
  const backendList = root.querySelector<HTMLElement>('#backend-list')!;
  const undoBtn = root.querySelector<HTMLButtonElement>('#btn-undo')!;
  const eraserBtn = root.querySelector<HTMLButtonElement>('#btn-eraser')!;
  const clearBtn = root.querySelector<HTMLButtonElement>('#btn-clear')!;

  const ctx = canvas.getContext('2d')!;
  const registry = createRegistry();
  const settings = loadSettings();

  let erasing = false;
  let strokes: Stroke[] = [];
  let rows: RowView[] = [];
  let frame = 0;
  let timer = 0;
  let recognizer: Recognizer | null = null;

  undoBtn.innerHTML = arrowBackUp;
  eraserBtn.innerHTML = eraserIcon;
  clearBtn.innerHTML = trashIcon;
  settingsBtn.innerHTML = settingsIcon;

  const capture = new InkCapture(canvas, {
    isErasing: () => erasing,
    onChange: (next) => {
      strokes = next;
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

  // ---------- 绘制 ----------

  function paperWidth(): number {
    return canvas.getBoundingClientRect().width;
  }

  function draw(): void {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
      renderRows();
      if (erasing) drawEraserCursor();
    });
  }

  function renderRows(): void {
    if (settings.renderMode === 'replace') {
      for (const row of rows) {
        if (row.outcome) drawTypesetInPlace(row);
        else renderStrokes(ctx, row.strokes);
      }
      return;
    }
    renderStrokes(ctx, strokes);
    for (const row of rows) {
      if (row.outcome) drawTypesetBelow(row);
    }
  }

  /** 规整后的式子直接落在手写原位，笔迹让位。 */
  function drawTypesetInPlace(row: RowView): void {
    const o = row.outcome!;
    const baseline = row.bbox.y + row.bbox.h;
    const available = paperWidth() - row.bbox.x - 18;
    const preferred = clamp(row.bbox.h * 0.72, 14, Math.min(34, lineHeight() * 0.72));
    const size = fitTypesetSize(ctx, o.expression, preferred, available, { color: PRINT_COLOR });

    let x = row.bbox.x;
    const exprWidth = drawTypeset(ctx, o.expression, x, baseline, size, { color: PRINT_COLOR });
    x += exprWidth + 10;

    const resultText = o.error ? '' : `= ${o.unknown ? '?' : o.result}`;
    const resultSize = Math.min(size * 1.14, lineHeight() * 0.8);
    if (resultText) {
      const need = measureTypeset(ctx, resultText, resultSize, { weight: 700 });
      if (x + need > paperWidth() - 14) {
        // 放不下就落到下一条横线，模拟草稿纸的续行
        const nextBaseline = baseline + lineHeight();
        x = row.bbox.x;
        drawTypeset(ctx, resultText, x, nextBaseline, resultSize, { color: INK_COLOR, weight: 700 });
      } else {
        drawTypeset(ctx, resultText, x, baseline, resultSize, { color: INK_COLOR, weight: 700 });
      }
    }
    if (o.error) {
      drawTypeset(ctx, o.error, x, baseline, size * 0.8, { color: DANGER_COLOR, weight: 500 });
    }
  }

  /** 保留笔迹，识别结果写在下方一行。 */
  function drawTypesetBelow(row: RowView): void {
    const o = row.outcome!;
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

  function lineHeight(): number {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--line-height');
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) ? parsed : 46;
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
    timer = window.setTimeout(() => { void recognize(); }, 220);
  }

  async function recognize(): Promise<void> {
    if (strokes.length === 0) {
      rows = [];
      detailBody.replaceChildren();
      draw();
      return;
    }
    if (!recognizer) recognizer = await createRecognizer();
    const result = await recognizer.recognize(strokes);

    const boxes = clusterStrokesByRows(strokes);
    rows = boxes.map((bbox) => {
      const line = result.lines.find((l) => overlap(l.bbox, bbox) > 0.25);
      const rowStrokes = strokes.filter((s) => {
        const b = strokeBounds(s);
        return b.y < bbox.y + bbox.h && b.y + b.h > bbox.y;
      });
      return { bbox, strokes: rowStrokes, outcome: line ? evaluateLine(line) : undefined };
    });

    draw();
    renderDetails();
  }

  function strokeBounds(s: Stroke): Box {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of s.points) {
      minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
    }
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }

  function overlap(a: Box, b: Box): number {
    const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
    const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    const inter = ix * iy;
    const smaller = Math.min(a.w * a.h, b.w * b.h);
    return smaller === 0 ? 0 : inter / smaller;
  }

  async function createRecognizer(): Promise<Recognizer> {
    const descriptor = registry.get(settings.backendId) ?? registry.list()[0]!;
    detailNote.textContent = descriptor.label;
    return descriptor.create();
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

  function renderDetails(): void {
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
      const active = btn.dataset.mode === settings.renderMode;
      btn.setAttribute('aria-pressed', String(active));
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

  settingsBtn.addEventListener('click', () => {
    const open = settingsPanel.hidden;
    settingsPanel.hidden = !open;
    settingsBtn.setAttribute('aria-pressed', String(open));
    if (open) { renderSettings(); settingsPanel.classList.add('open'); }
    else settingsPanel.classList.remove('open');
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

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
