import { distanceToSegment, strokesBox } from './geometry.js';
import type { InputSource, Point, Stroke } from './types.js';

export interface InkCaptureOptions {
  onChange?: (strokes: Stroke[]) => void;
  /** 正在书写的笔画发生变化时回调，用于实时呈现笔迹 */
  onActiveStroke?: (stroke: Stroke | null) => void;
  onStrokeEnd?: (stroke: Stroke) => void;
  onErase?: (removed: Stroke[]) => void;
  /** 返回 true 时当前输入按橡皮处理 */
  isErasing?: () => boolean;
  /** 掌托抑制窗口：此窗口内的触摸输入被忽略 */
  palmWindowMs?: number;
}

const DEFAULT_PALM_WINDOW_MS = 900;

let idSeq = 0;
const nextId = () => `s${++idSeq}`;

/**
 * 基于 Pointer Events 的笔迹采集。
 *
 * pen / touch / mouse 走同一套事件流，差异只体现在压感与掌托抑制上。
 */
export class InkCapture {
  private strokes: Stroke[] = [];
  private active: Stroke | null = null;
  private activePointerId: number | null = null;
  private lastPenAt = -Infinity;
  private pointerMap = new Map<number, InputSource>();

  constructor(private readonly el: HTMLElement, private readonly opts: InkCaptureOptions = {}) {}

  attach(): void {
    this.el.addEventListener('pointerdown', this.onDown);
    this.el.addEventListener('pointermove', this.onMove);
    this.el.addEventListener('pointerup', this.onUp);
    this.el.addEventListener('pointercancel', this.onUp);
    this.el.addEventListener('pointerleave', this.onUp);
    this.el.style.touchAction = 'none';
  }

  detach(): void {
    this.el.removeEventListener('pointerdown', this.onDown);
    this.el.removeEventListener('pointermove', this.onMove);
    this.el.removeEventListener('pointerup', this.onUp);
    this.el.removeEventListener('pointercancel', this.onUp);
    this.el.removeEventListener('pointerleave', this.onUp);
  }

  getStrokes(): readonly Stroke[] {
    return this.strokes;
  }

  undo(): boolean {
    if (this.strokes.length === 0) return false;
    this.strokes.pop();
    this.emitChange();
    return true;
  }

  clear(): void {
    this.strokes = [];
    this.emitChange();
  }

  private emitChange(): void {
    this.opts.onChange?.([...this.strokes]);
  }

  private sourceOf(e: PointerEvent): InputSource {
    if (e.pointerType === 'pen') return 'pen';
    if (e.pointerType === 'touch') return 'touch';
    return 'mouse';
  }

  /** 笔刚出现过就忽略触摸，视为手掌搭在屏幕上。 */
  private suppressedByPalm(now: number): boolean {
    const window = this.opts.palmWindowMs ?? DEFAULT_PALM_WINDOW_MS;
    return now - this.lastPenAt < window;
  }

  private onDown = (e: PointerEvent): void => {
    const source = this.sourceOf(e);
    const now = e.timeStamp || performance.now();

    if (source === 'pen') {
      this.lastPenAt = now;
      if (this.active && this.activePointerId !== null) {
        this.pointerMap.delete(this.activePointerId);
        this.active = null;
        this.activePointerId = null;
      }
    } else if (source === 'touch' && this.suppressedByPalm(now)) {
      return;
    }

    this.pointerMap.set(e.pointerId, source);

    const erasing = this.opts.isErasing?.() ?? false;
    if (erasing) {
      this.active = { id: nextId(), source, points: [this.toPoint(e)] };
      this.activePointerId = e.pointerId;
      this.opts.onActiveStroke?.(this.active);
      this.eraseAt(this.active.points[0]!);
      return;
    }

    this.active = { id: nextId(), source, points: [this.toPoint(e)] };
    this.activePointerId = e.pointerId;
    this.opts.onActiveStroke?.(this.active);
    // 捕获可能失败（上一次还没释放），失败不影响笔迹记录
    try { this.el.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
  };

  private onMove = (e: PointerEvent): void => {
    if (!this.active || this.activePointerId !== e.pointerId) return;
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e];
    for (const ev of events.length ? events : [e]) {
      const point = this.toPoint(ev);
      const last = this.active.points[this.active.points.length - 1];
      if (last && Math.hypot(point.x - last.x, point.y - last.y) < 0.6) continue;
      this.active.points.push(point);
      if (this.opts.isErasing?.()) this.eraseAt(point);
    }
    this.opts.onActiveStroke?.(this.active);
  };

  private onUp = (e: PointerEvent): void => {
    if (!this.active || this.activePointerId !== e.pointerId) return;
    const finished = this.active;
    this.active = null;
    this.activePointerId = null;
    this.pointerMap.delete(e.pointerId);
    try { this.el.releasePointerCapture(e.pointerId); } catch { /* 忽略 */ }

    this.opts.onActiveStroke?.(null);
    if (finished.points.length < 2) return;
    if (this.opts.isErasing?.()) return;

    this.strokes.push(finished);
    this.emitChange();
    this.opts.onStrokeEnd?.(finished);
  };

  private toPoint(e: PointerEvent): Point {
    const rect = this.el.getBoundingClientRect();
    const raw = e.pressure;
    const p = e.pointerType === 'pen' && raw > 0 ? raw : 0.5;
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      p: Math.max(0.05, Math.min(1, p)),
      t: e.timeStamp || performance.now(),
    };
  }

  /** 擦除：删掉与橡皮轨迹相交的笔画。 */
  private eraseAt(point: Point): void {
    const radius = 14;
    const keep: Stroke[] = [];
    const removed: Stroke[] = [];
    for (const s of this.strokes) {
      if (this.strokeHits(s, point, radius)) removed.push(s);
      else keep.push(s);
    }
    if (removed.length === 0) return;
    this.strokes = keep;
    this.opts.onErase?.(removed);
    this.emitChange();
  }

  private strokeHits(stroke: Stroke, point: Point, radius: number): boolean {
    for (let i = 1; i < stroke.points.length; i++) {
      const a = stroke.points[i - 1]!;
      const b = stroke.points[i]!;
      if (distanceToSegment(point.x, point.y, a.x, a.y, b.x, b.y) <= radius) return true;
    }
    const first = stroke.points[0];
    return first ? Math.hypot(point.x - first.x, point.y - first.y) <= radius : false;
  }

  /** 供界面判断纸面是否还有内容 */
  get isEmpty(): boolean {
    return this.strokes.length === 0;
  }

  get bounds(): ReturnType<typeof strokesBox> {
    return strokesBox(this.strokes);
  }
}
