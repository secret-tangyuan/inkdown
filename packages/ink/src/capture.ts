import { distanceToSegment, strokesBox } from './geometry.js';
import type { InputSource, Point, Stroke } from './types.js';

export interface InkCaptureOptions {
  onChange?: (strokes: Stroke[]) => void;
  /**
   * 当前笔宽相对字高的比例。
   *
   * 存比例而不是绝对像素：识别端会按包围盒归一化，
   * 只有比例才是各端一致的口径——用绝对像素的话，
   * 同一档在手机上写小字、桌面上写大字，归一化后的粗细会差一截。
   */
  strokeRatio?: () => number;
  /** 正在书写的笔画发生变化时回调，用于实时呈现笔迹 */
  onActiveStroke?: (stroke: Stroke | null) => void;
  onStrokeEnd?: (stroke: Stroke) => void;
  onErase?: (removed: Stroke[]) => void;
  /** 返回 true 时当前输入按橡皮处理 */
  isErasing?: () => boolean;
  /**
   * 返回 false 时不采集。
   *
   * 点选与拖动工具下，画布上的指针事件归界面自己处理，不能再被记成笔画。
   */
  enabled?: () => boolean;
  /**
   * 画布当前的平移量：屏幕坐标 = 世界坐标 + 平移量。
   *
   * 纸面是无限画布，笔迹存的是世界坐标，拖动画布不会改动已有笔迹。
   */
  offset?: () => { x: number; y: number };
  /** 掌托抑制窗口：此窗口内的触摸输入被忽略 */
  palmWindowMs?: number;
}

const DEFAULT_PALM_WINDOW_MS = 900;
/** 橡皮半径（像素） */
const ERASER_RADIUS = 14;

let idSeq = 0;
const nextId = () => `s${++idSeq}`;

/**
 * 基于 Pointer Events 的笔迹采集。
 *
 * pen / touch / mouse 走同一套事件流，差异只体现在压感与掌托抑制上。
 */
export class InkCapture {
  private strokes: Stroke[] = [];
  /**
   * 撤销栈，存的是每次改动前的笔画集合。
   *
   * 只存最后一笔是不够的：擦除会把一笔切成几段，
   * 清空更是抹掉全部笔迹，两者都得能退回去。
   */
  private history: Stroke[][] = [];
  /**
   * 重做栈：撤销下来的"之后的笔迹"。
   *
   * 新的改动一进来就清空 —— 撤回去之后又写了新的，原来那条分叉就作废了。
   */
  private future: Stroke[][] = [];
  private active: Stroke | null = null;
  private activePointerId: number | null = null;
  /**
   * 一次擦除手势只算一步撤销。
   *
   * 手势过程中每移动一点都可能切一次笔画，
   * 每次都进撤销栈的话，撤销一次只退回到上一个采样点。
   */
  private eraseSnapshotTaken = false;
  private lastPenAt = -Infinity;
  private pointerMap = new Map<number, InputSource>();

  constructor(private readonly el: HTMLElement, private readonly opts: InkCaptureOptions = {}) {}

  /**
   * 开始采集。
   *
   * 只把 pointerup 与 pointercancel 当作笔画结束：
   * pointerleave 在设置指针捕获时也会触发，把它当成抬笔会让笔画在半途被截断。
   * 指针捕获本身保证笔画画到画布外也继续跟手。
   */
  attach(): void {
    this.el.addEventListener('pointerdown', this.onDown);
    this.el.addEventListener('pointermove', this.onMove);
    this.el.addEventListener('pointerup', this.onUp);
    this.el.addEventListener('pointercancel', this.onUp);
    this.el.style.touchAction = 'none';
  }

  detach(): void {
    this.el.removeEventListener('pointerdown', this.onDown);
    this.el.removeEventListener('pointermove', this.onMove);
    this.el.removeEventListener('pointerup', this.onUp);
    this.el.removeEventListener('pointercancel', this.onUp);
  }

  getStrokes(): readonly Stroke[] {
    return this.strokes;
  }

  /** 撤销上一步改动，没有可撤销的返回 false。 */
  undo(): boolean {
    const previous = this.history.pop();
    if (!previous) return false;
    this.future.push([...this.strokes]);
    this.strokes = previous;
    this.emitChange();
    return true;
  }

  /** 重做上一次撤销，没有可重做的返回 false。 */
  redo(): boolean {
    const next = this.future.pop();
    if (!next) return false;
    this.history.push([...this.strokes]);
    this.strokes = next;
    this.emitChange();
    return true;
  }

  /** 是否还有可撤销的操作。 */
  get canUndo(): boolean {
    return this.history.length > 0;
  }

  /** 是否还有可重做的操作。 */
  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** 撤销栈里存了几步。界面层的框选、改分行与笔画共用一条撤销路径时，靠它判断最后一步是不是笔画。 */
  get historySize(): number {
    return this.history.length;
  }

  /** 清空纸面。清空本身也可以撤销。 */
  clear(): void {
    if (this.strokes.length === 0) return;
    this.snapshot();
    this.strokes = [];
    this.emitChange();
  }

  private emitChange(): void {
    this.opts.onChange?.([...this.strokes]);
  }

  /** 记录一次改动前的状态，供撤销使用；新的改动让重做栈作废。 */
  private snapshot(): void {
    this.history.push([...this.strokes]);
    this.future = [];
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
    if (this.opts.enabled && !this.opts.enabled()) return;

    const source = this.sourceOf(e);
    const now = e.timeStamp || performance.now();

    if (source === 'pen') {
      this.lastPenAt = now;
    } else if (source === 'touch' && this.suppressedByPalm(now)) {
      return;
    }

    // 上一笔还没抬就有新的落笔：先把上一笔按已有点收尾，不能整笔丢掉
    if (this.active && this.activePointerId !== null && this.activePointerId !== e.pointerId) {
      this.pointerMap.delete(this.activePointerId);
      this.finishActive();
    }

    this.pointerMap.set(e.pointerId, source);

    const erasing = this.opts.isErasing?.() ?? false;
    const ratio = this.penRatio();

    if (erasing) {
      this.active = { id: nextId(), source, points: [this.toPoint(e)], r: ratio };
      this.activePointerId = e.pointerId;
      this.eraseSnapshotTaken = false;
      this.opts.onActiveStroke?.(this.active);
      this.eraseAt(this.active.points[0]!);
      return;
    }

    this.active = { id: nextId(), source, points: [this.toPoint(e)], r: ratio };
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
    this.pointerMap.delete(e.pointerId);
    this.eraseSnapshotTaken = false;
    try { this.el.releasePointerCapture(e.pointerId); } catch { /* 忽略 */ }
    this.finishActive();
  };

  /** 收尾当前笔画：点够两个才成笔，橡皮擦除不算落笔。 */
  private finishActive(): void {
    const finished = this.active;
    this.active = null;
    this.activePointerId = null;
    if (!finished) return;

    this.opts.onActiveStroke?.(null);
    if (finished.points.length < 2) return;
    if (this.opts.isErasing?.()) return;

    this.snapshot();
    this.strokes.push(finished);
    this.emitChange();
    this.opts.onStrokeEnd?.(finished);
  };

  /**
   * 当前笔迹粗细比例。
   *
   * 只记比例，渲染时再按纸面的字高换算成像素：
   * 落笔时还不知道整行有多高，先记比例才不会让同一行粗细不一。
   */
  private penRatio(): number | undefined {
    return this.opts.strokeRatio?.();
  }

  private toPoint(e: PointerEvent): Point {
    const rect = this.el.getBoundingClientRect();
    const offset = this.opts.offset?.() ?? { x: 0, y: 0 };
    const raw = e.pressure;
    const p = e.pointerType === 'pen' && raw > 0 ? raw : 0.5;
    return {
      x: e.clientX - rect.left - offset.x,
      y: e.clientY - rect.top - offset.y,
      p: Math.max(0.05, Math.min(1, p)),
      t: e.timeStamp || performance.now(),
    };
  }

  /**
   * 擦除：只去掉橡皮覆盖到的部分，笔画其余部分保留。
   *
   * 做法是把笔画按到橡皮中心的距离切成若干段，
   * 被覆盖的段丢弃，剩下的段各自成为新笔画。
   */
  private eraseAt(point: Point): void {
    const radius = ERASER_RADIUS;
    const keep: Stroke[] = [];
    let touched = false;

    for (const s of this.strokes) {
      if (!this.strokeTouches(s, point, radius)) {
        keep.push(s);
        continue;
      }
      const parts = splitOutsideRadius(s.points, point, radius);
      if (parts.length === 0) {
        touched = true;
        continue;
      }
      touched = true;
      for (const pts of parts) keep.push({ ...s, id: nextId(), points: pts });
    }

    if (!touched) return;
    if (!this.eraseSnapshotTaken) {
      this.snapshot();
      this.eraseSnapshotTaken = true;
    }
    this.strokes = keep;
    this.emitChange();
  }

  private strokeTouches(stroke: Stroke, point: Point, radius: number): boolean {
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

/**
 * 把笔画按"到橡皮中心的距离"切成若干段，只保留半径之外的连续段。
 *
 * 先沿笔画加密采样：实际输入的采样点可能相隔几十像素，
 * 橡皮半径落在两点之间时按点删除会完全失效。
 * 整段都没被覆盖时原样返回，不做无谓的加密。
 */
export function splitOutsideRadius(
  points: readonly Point[],
  center: Point,
  radius: number,
  spacing = 2,
): Point[][] {
  if (points.length === 0) return [];

  // 整段都在半径之外：没有被擦到，原样返回
  let minDist = Infinity;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    minDist = Math.min(minDist, distanceToSegment(center.x, center.y, a.x, a.y, b.x, b.y));
  }
  if (points.length === 1) {
    minDist = Math.hypot(center.x - points[0]!.x, center.y - points[0]!.y);
  }
  if (minDist > radius) return [[...points]];

  const dense: Point[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    dense.push(a);
    const b = points[i + 1];
    if (!b) continue;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(len / spacing));
    for (let k = 1; k < steps; k++) {
      const t = k / steps;
      dense.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, p: a.p, t: a.t });
    }
  }

  const parts: Point[][] = [];
  let current: Point[] = [];
  for (const p of dense) {
    if (Math.hypot(p.x - center.x, p.y - center.y) <= radius) {
      if (current.length) parts.push(current);
      current = [];
    } else {
      current.push(p);
    }
  }
  if (current.length) parts.push(current);
  return parts;
}
