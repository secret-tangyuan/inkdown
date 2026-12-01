import { InkCapture, renderStrokes, type Stroke } from '@inkmath/ink';
import { evaluate, formatLexemes, formatNumber, parse } from '@inkmath/core';
import type { RecognizedLine } from '@inkmath/recognizer';
import { createMockRecognizer } from './mockRecognizer';

import arrowBackUp from '@tabler/icons/outline/arrow-back-up.svg?raw';
import eraserIcon from '@tabler/icons/outline/eraser.svg?raw';
import trashIcon from '@tabler/icons/outline/trash.svg?raw';

const LOW_CONFIDENCE = 0.6;
const UNKNOWN_CONFIDENCE = 0.45;

interface LineOutcome {
  line: RecognizedLine;
  expression: string;
  result: string;
  unknown: boolean;
  error?: string;
  minConfidence: number;
}

export function mount(root: HTMLElement): void {
  const sheet = root.querySelector<HTMLElement>('.sheet')!;
  const canvas = root.querySelector<HTMLCanvasElement>('#ink')!;
  const recLayer = root.querySelector<HTMLElement>('#rec-layer')!;
  const hint = root.querySelector<HTMLElement>('#hint')!;
  const badge = root.querySelector<HTMLElement>('#input-badge')!;
  const detailPanel = root.querySelector<HTMLElement>('#detail-panel')!;
  const detailBody = root.querySelector<HTMLElement>('#detail-body')!;
  const detailBtn = root.querySelector<HTMLButtonElement>('#btn-detail')!;
  const undoBtn = root.querySelector<HTMLButtonElement>('#btn-undo')!;
  const eraserBtn = root.querySelector<HTMLButtonElement>('#btn-eraser')!;
  const clearBtn = root.querySelector<HTMLButtonElement>('#btn-clear')!;

  const ctx = canvas.getContext('2d')!;
  const recognizer = createMockRecognizer();

  let erasing = false;
  let strokes: Stroke[] = [];
  let frame = 0;
  let timer = 0;

  undoBtn.innerHTML = arrowBackUp;
  eraserBtn.innerHTML = eraserIcon;
  clearBtn.innerHTML = trashIcon;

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

  function draw(): void {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
      renderStrokes(ctx, strokes);
      if (erasing) drawEraserCursor();
    });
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

  function scheduleRecognize(): void {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => { void recognize(); }, 220);
  }

  async function recognize(): Promise<void> {
    if (strokes.length === 0) {
      recLayer.replaceChildren();
      detailBody.replaceChildren();
      return;
    }
    const result = await recognizer.recognize(strokes);
    const outcomes = result.lines.map(evaluateLine);
    renderOutcomes(outcomes);
    renderDetails(outcomes);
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

  function renderOutcomes(outcomes: LineOutcome[]): void {
    const frag = document.createDocumentFragment();
    for (const o of outcomes) {
      const row = document.createElement('div');
      row.className = 'rec';
      const b = o.line.bbox;
      row.style.left = `${b.x}px`;
      row.style.top = `${b.y + b.h + 8}px`;

      const expr = document.createElement('span');
      expr.className = 'rec-expr';
      o.line.tokens.forEach((t, i) => {
        const span = document.createElement('span');
        span.className = t.confidence < LOW_CONFIDENCE ? 'tok low' : 'tok';
        span.textContent = t.text;
        expr.appendChild(span);
        if (i < o.line.tokens.length - 1) expr.appendChild(document.createTextNode(' '));
      });
      row.appendChild(expr);

      if (o.error) {
        const note = document.createElement('span');
        note.className = 'rec-note';
        note.textContent = o.error;
        row.appendChild(note);
      } else {
        const eq = document.createElement('span');
        eq.className = 'rec-eq';
        eq.textContent = '=';
        row.appendChild(eq);

        const res = document.createElement('span');
        res.className = o.unknown ? 'rec-res unknown' : 'rec-res';
        res.textContent = o.unknown ? '?' : o.result;
        row.appendChild(res);
      }
      frag.appendChild(row);
    }
    recLayer.replaceChildren(frag);
  }

  function renderDetails(outcomes: LineOutcome[]): void {
    const frag = document.createDocumentFragment();
    for (const o of outcomes) {
      const row = document.createElement('div');
      row.className = 'detail-row';

      const title = document.createElement('div');
      title.textContent = o.error ? `无法求值：${o.error}` : `${o.expression} = ${o.unknown ? '?' : o.result}`;
      row.appendChild(title);

      const tokens = document.createElement('div');
      tokens.className = 'detail-tokens';
      for (const t of o.line.tokens) {
        const chip = document.createElement('span');
        chip.className = t.confidence < LOW_CONFIDENCE ? 'detail-token low' : 'detail-token';
        chip.textContent = `${t.text} ${Math.round(t.confidence * 100)}%`;
        tokens.appendChild(chip);
      }
      row.appendChild(tokens);

      const bar = document.createElement('div');
      bar.className = o.minConfidence < LOW_CONFIDENCE ? 'detail-conf low' : 'detail-conf';
      const fill = document.createElement('i');
      fill.style.width = `${Math.round(o.minConfidence * 100)}%`;
      bar.appendChild(fill);
      row.appendChild(bar);

      frag.appendChild(row);
    }
    detailBody.replaceChildren(frag);
  }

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
}
