/**
 * 几何模式的图元模型：点与线段。
 *
 * 纯逻辑，不碰 DOM 与画布；界面只拿它算命中、改图元、拍快照进撤销栈。
 * 点与线段分开放（而不是塞进一个 primitives 数组），因为界面要按点画标签、
 * 按线段连两端，两种查询各有各的命中半径。
 */
import type { Vec2 } from '@inkdown/core';

export interface GeoPoint {
  id: string;
  x: number;
  y: number;
  label: string;
  /** 由哪条线段补出来的（撤销那条线段时顺带删掉它） */
  createdBy?: string;
}

export interface GeoSegment {
  id: string;
  from: string;
  to: string;
}

export interface GeoSnapshot {
  points: GeoPoint[];
  segments: GeoSegment[];
}

export type ConnectResult =
  | { segment: GeoSegment; created: GeoPoint[] }
  | { error: 'same' | 'exists' | 'missing' };

export interface RemovePointResult {
  point: GeoPoint;
  segments: GeoSegment[];
}

export interface RemoveSegmentResult {
  segment: GeoSegment;
  removedPoints: GeoPoint[];
}

/** 点到线段的距离（垂足落在端点之外时取到端点的距离）。 */
export function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** 1 → A、26 → Z、27 → AA、28 → AB…… */
function labelFor(index: number): string {
  let n = index;
  let out = '';
  while (n > 0) {
    n -= 1;
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26);
  }
  return out;
}

/** labelFor 的逆运算，只在恢复快照时用来把计数器推到已有标签之后。 */
function labelIndex(label: string): number {
  if (!/^[A-Z]+$/.test(label)) return 0;
  let n = 0;
  for (let i = 0; i < label.length; i++) n = n * 26 + (label.charCodeAt(i) - 64);
  return n;
}

export class GeoModel {
  points: GeoPoint[] = [];
  segments: GeoSegment[] = [];
  /** 点与线段共用一个序号，与之前的 `p-1` / `s-2` 对得上 */
  private seq = 0;
  /** 标签只往前走，删了点不回收字母 */
  private labelSeq = 0;

  /** 半径内最近的那个点。 */
  pointAt(p: Vec2, radius: number): GeoPoint | undefined {
    let best: GeoPoint | undefined;
    let bestD = Infinity;
    for (const point of this.points) {
      const d = Math.hypot(point.x - p.x, point.y - p.y);
      if (d <= radius && d < bestD) {
        bestD = d;
        best = point;
      }
    }
    return best;
  }

  /** 到线段距离不超过 radius 的最近者。 */
  segmentAt(p: Vec2, radius: number): GeoSegment | undefined {
    let best: GeoSegment | undefined;
    let bestD = Infinity;
    for (const segment of this.segments) {
      const a = this.points.find((point) => point.id === segment.from);
      const b = this.points.find((point) => point.id === segment.to);
      if (!a || !b) continue;
      const d = distanceToSegment(p, a, b);
      if (d <= radius && d < bestD) {
        bestD = d;
        best = segment;
      }
    }
    return best;
  }

  addPoint(p: Vec2): GeoPoint {
    const point: GeoPoint = {
      id: `p-${++this.seq}`,
      x: p.x,
      y: p.y,
      label: labelFor(++this.labelSeq),
    };
    this.points.push(point);
    return point;
  }

  /** 从 from 拖到 to：to 在半径内有现成的点就连上，没有就先补一个点再连。 */
  connect(fromId: string, to: Vec2, radius: number): ConnectResult {
    const from = this.points.find((point) => point.id === fromId);
    if (!from) return { error: 'missing' };
    if (Math.hypot(to.x - from.x, to.y - from.y) <= radius) return { error: 'same' };
    let target = this.pointAt(to, radius);
    let created: GeoPoint | undefined;
    if (!target) {
      target = this.addPoint(to);
      created = target;
    }
    const exists = this.segments.some(
      (s) => (s.from === from.id && s.to === target.id) || (s.from === target.id && s.to === from.id),
    );
    if (exists) {
      // 补出来的点还没连上线，失败时不能留在纸面上
      if (created) {
        const at = this.points.indexOf(created);
        if (at >= 0) this.points.splice(at, 1);
      }
      return { error: 'exists' };
    }
    const segment: GeoSegment = { id: `s-${++this.seq}`, from: from.id, to: target.id };
    this.segments.push(segment);
    if (created) created.createdBy = segment.id;
    return { segment, created: created ? [created] : [] };
  }

  /** 移动点；目标位置与另一个点重合（距离 < 1px）时不移动并返回 false。 */
  movePoint(id: string, to: Vec2): boolean {
    const point = this.points.find((p) => p.id === id);
    if (!point) return false;
    for (const other of this.points) {
      if (other.id === id) continue;
      if (Math.hypot(other.x - to.x, other.y - to.y) < 1) return false;
    }
    point.x = to.x;
    point.y = to.y;
    return true;
  }

  /** 删点，连带删掉挂在它上面的线段。 */
  removePoint(id: string): RemovePointResult | null {
    const at = this.points.findIndex((p) => p.id === id);
    if (at < 0) return null;
    const point = this.points[at]!;
    const removed: GeoSegment[] = [];
    this.segments = this.segments.filter((s) => {
      if (s.from === id || s.to === id) {
        removed.push(s);
        return false;
      }
      return true;
    });
    this.points.splice(at, 1);
    return { point, segments: removed };
  }

  /** 删线段；这条线段自己补出来的、别的线段又没用到的端点一并删掉。 */
  removeSegment(id: string): RemoveSegmentResult | null {
    const at = this.segments.findIndex((s) => s.id === id);
    if (at < 0) return null;
    const segment = this.segments[at]!;
    this.segments.splice(at, 1);
    const removedPoints: GeoPoint[] = [];
    for (const pointId of [segment.from, segment.to]) {
      const point = this.points.find((p) => p.id === pointId);
      if (!point || point.createdBy !== segment.id) continue;
      const used = this.segments.some((s) => s.from === pointId || s.to === pointId);
      if (used) continue;
      const index = this.points.indexOf(point);
      if (index >= 0) {
        this.points.splice(index, 1);
        removedPoints.push(point);
      }
    }
    return { segment, removedPoints };
  }

  clear(): GeoSnapshot {
    const before = this.snapshot();
    this.points = [];
    this.segments = [];
    return before;
  }

  snapshot(): GeoSnapshot {
    return {
      points: this.points.map((p) => ({ ...p })),
      segments: this.segments.map((s) => ({ ...s })),
    };
  }

  restore(s: GeoSnapshot): void {
    this.points = s.points.map((p) => ({ ...p }));
    this.segments = s.segments.map((seg) => ({ ...seg }));
    // 计数器只往前不往后：恢复旧快照后再加点，不能跟已有的 id / 标签撞上
    for (const point of this.points) {
      const id = /^p-(\d+)$/.exec(point.id);
      if (id) this.seq = Math.max(this.seq, Number(id[1]));
      this.labelSeq = Math.max(this.labelSeq, labelIndex(point.label));
    }
    for (const segment of this.segments) {
      const id = /^s-(\d+)$/.exec(segment.id);
      if (id) this.seq = Math.max(this.seq, Number(id[1]));
    }
  }
}
