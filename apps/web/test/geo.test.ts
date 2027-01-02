import { describe, expect, it } from 'vitest';
import { GeoModel, distanceToSegment } from '../src/geo';

describe('标签', () => {
  it('按 A B C … Z AA AB 递增分配', () => {
    const model = new GeoModel();
    const labels = Array.from({ length: 28 }, (_, i) => model.addPoint({ x: i * 10, y: 0 }).label);
    expect(labels.slice(0, 5)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(labels[25]).toBe('Z');
    expect(labels[26]).toBe('AA');
    expect(labels[27]).toBe('AB');
  });

  it('删了点不回收字母', () => {
    const model = new GeoModel();
    const a = model.addPoint({ x: 0, y: 0 });
    const b = model.addPoint({ x: 50, y: 0 });
    model.removePoint(a.id);
    const c = model.addPoint({ x: 100, y: 0 });
    expect(b.label).toBe('B');
    expect(c.label).toBe('C');
  });
});

describe('命中', () => {
  it('pointAt 取半径内最近的点，半径外不算', () => {
    const model = new GeoModel();
    const a = model.addPoint({ x: 0, y: 0 });
    const b = model.addPoint({ x: 100, y: 0 });
    expect(model.pointAt({ x: 10, y: 0 }, 24)?.id).toBe(a.id);
    expect(model.pointAt({ x: 88, y: 0 }, 24)?.id).toBe(b.id);
    expect(model.pointAt({ x: 50, y: 0 }, 24)).toBeUndefined();
    expect(model.pointAt({ x: 24, y: 0 }, 24)?.id).toBe(a.id);
  });

  it('segmentAt 按点到线段的距离找最近的一条', () => {
    const model = new GeoModel();
    const a = model.addPoint({ x: 0, y: 0 });
    const b = model.addPoint({ x: 100, y: 0 });
    const c = model.addPoint({ x: 0, y: 100 });
    const ab = model.connect(a.id, { x: b.x, y: b.y }, 24);
    const ac = model.connect(a.id, { x: c.x, y: c.y }, 24);
    if ('error' in ab || 'error' in ac) throw new Error('连不上');
    expect(model.segmentAt({ x: 50, y: 10 }, 24)?.id).toBe(ab.segment.id);
    expect(model.segmentAt({ x: 10, y: 50 }, 24)?.id).toBe(ac.segment.id);
    expect(model.segmentAt({ x: 50, y: 50 }, 24)).toBeUndefined();
    // 垂足在线段外时取端点距离
    expect(model.segmentAt({ x: -10, y: 0 }, 10)?.id).toBe(ab.segment.id);
  });
});

describe('distanceToSegment', () => {
  it('垂足在线段内取垂距，在线段外取到端点的距离', () => {
    expect(distanceToSegment({ x: 50, y: 10 }, { x: 0, y: 0 }, { x: 100, y: 0 })).toBeCloseTo(10);
    expect(distanceToSegment({ x: 120, y: 0 }, { x: 0, y: 0 }, { x: 100, y: 0 })).toBeCloseTo(20);
    expect(distanceToSegment({ x: 3, y: 4 }, { x: 0, y: 0 }, { x: 0, y: 0 })).toBeCloseTo(5);
  });
});

describe('connect', () => {
  it('半径内有现成的点就直接连上，不补新点', () => {
    const model = new GeoModel();
    const a = model.addPoint({ x: 0, y: 0 });
    const b = model.addPoint({ x: 100, y: 0 });
    const result = model.connect(a.id, { x: 105, y: 3 }, 24);
    expect('error' in result).toBe(false);
    if ('error' in result) return;
    expect(result.segment.from).toBe(a.id);
    expect(result.segment.to).toBe(b.id);
    expect(result.created).toEqual([]);
    expect(model.points).toHaveLength(2);
    expect(model.segments).toHaveLength(1);
  });

  it('拖到空白处先补一个点再连，补出来的点记 createdBy', () => {
    const model = new GeoModel();
    const a = model.addPoint({ x: 0, y: 0 });
    const result = model.connect(a.id, { x: 100, y: 0 }, 24);
    if ('error' in result) throw new Error('连不上');
    expect(result.created).toHaveLength(1);
    expect(result.created[0]).toMatchObject({ x: 100, y: 0, label: 'B', createdBy: result.segment.id });
    expect(model.points).toHaveLength(2);
    expect(result.segment.to).toBe(result.created[0]!.id);
  });

  it('落在起点自己的半径内是 same', () => {
    const model = new GeoModel();
    const a = model.addPoint({ x: 0, y: 0 });
    expect(model.connect(a.id, { x: 10, y: 0 }, 24)).toEqual({ error: 'same' });
    expect(model.points).toHaveLength(1);
    expect(model.segments).toHaveLength(0);
  });

  it('两点之间已有线段是 exists，反方向也算', () => {
    const model = new GeoModel();
    const a = model.addPoint({ x: 0, y: 0 });
    const b = model.addPoint({ x: 100, y: 0 });
    model.connect(a.id, { x: 100, y: 0 }, 24);
    expect(model.connect(a.id, { x: 101, y: 0 }, 24)).toEqual({ error: 'exists' });
    expect(model.connect(b.id, { x: 0, y: 0 }, 24)).toEqual({ error: 'exists' });
    expect(model.points).toHaveLength(2);
    expect(model.segments).toHaveLength(1);
  });

  it('fromId 不存在是 missing', () => {
    const model = new GeoModel();
    model.addPoint({ x: 0, y: 0 });
    expect(model.connect('p-99', { x: 100, y: 0 }, 24)).toEqual({ error: 'missing' });
    expect(model.points).toHaveLength(1);
    expect(model.segments).toHaveLength(0);
  });
});

describe('movePoint', () => {
  it('移动成功返回 true，坐标跟着变', () => {
    const model = new GeoModel();
    const a = model.addPoint({ x: 0, y: 0 });
    model.addPoint({ x: 100, y: 0 });
    expect(model.movePoint(a.id, { x: 20, y: 30 })).toBe(true);
    expect(model.points[0]).toMatchObject({ x: 20, y: 30 });
  });

  it('与另一个点重合（距离 < 1px）时拒绝移动，位置不变', () => {
    const model = new GeoModel();
    const a = model.addPoint({ x: 0, y: 0 });
    const b = model.addPoint({ x: 100, y: 0 });
    expect(model.movePoint(a.id, { x: 100.5, y: 0 })).toBe(false);
    expect(model.points.find((p) => p.id === a.id)).toMatchObject({ x: 0, y: 0 });
    expect(model.points.find((p) => p.id === b.id)).toMatchObject({ x: 100, y: 0 });
    // 刚好 1px 不算重合
    expect(model.movePoint(a.id, { x: 101, y: 0 })).toBe(true);
  });

  it('点不存在时返回 false', () => {
    const model = new GeoModel();
    expect(model.movePoint('p-1', { x: 0, y: 0 })).toBe(false);
  });
});

describe('删除', () => {
  it('removePoint 连带删掉挂在它上面的线段', () => {
    const model = new GeoModel();
    const a = model.addPoint({ x: 0, y: 0 });
    const b = model.addPoint({ x: 100, y: 0 });
    const c = model.addPoint({ x: 0, y: 100 });
    const ab = model.connect(a.id, { x: b.x, y: b.y }, 24);
    model.connect(a.id, { x: c.x, y: c.y }, 24);
    if ('error' in ab) throw new Error('连不上');
    const removed = model.removePoint(a.id);
    expect(removed?.point.id).toBe(a.id);
    expect(removed?.segments).toHaveLength(2);
    expect(model.points.map((p) => p.id)).toEqual([b.id, c.id]);
    expect(model.segments).toHaveLength(0);
    expect(model.removePoint(a.id)).toBeNull();
  });

  it('removeSegment 连带删掉这条线段自己补出来的端点', () => {
    const model = new GeoModel();
    const a = model.addPoint({ x: 0, y: 0 });
    const result = model.connect(a.id, { x: 100, y: 0 }, 24);
    if ('error' in result) throw new Error('连不上');
    const created = result.created[0]!;
    const removed = model.removeSegment(result.segment.id);
    expect(removed?.segment.id).toBe(result.segment.id);
    expect(removed?.removedPoints.map((p) => p.id)).toEqual([created.id]);
    expect(model.points.map((p) => p.id)).toEqual([a.id]);
    expect(model.segments).toHaveLength(0);
  });

  it('补出来的点还被别的线段用到时保留', () => {
    const model = new GeoModel();
    const a = model.addPoint({ x: 0, y: 0 });
    const b = model.addPoint({ x: 100, y: 0 });
    const first = model.connect(a.id, { x: b.x, y: b.y }, 24);
    if ('error' in first) throw new Error('连不上');
    const second = model.connect(b.id, { x: 200, y: 0 }, 24);
    if ('error' in second) throw new Error('连不上');
    const c = second.created[0]!;
    // 再用补出来的 c 连一条，c 就不算只属于 second 了
    model.connect(c.id, { x: 200, y: 100 }, 24);
    const removed = model.removeSegment(second.segment.id);
    expect(removed?.removedPoints).toEqual([]);
    expect(model.points.some((p) => p.id === c.id)).toBe(true);
    expect(model.removeSegment('s-99')).toBeNull();
  });
});

describe('清空、快照与恢复', () => {
  it('clear 返回清掉的内容并清空模型', () => {
    const model = new GeoModel();
    const a = model.addPoint({ x: 0, y: 0 });
    model.connect(a.id, { x: 100, y: 0 }, 24);
    const before = model.clear();
    expect(before.points).toHaveLength(2);
    expect(before.segments).toHaveLength(1);
    expect(model.points).toEqual([]);
    expect(model.segments).toEqual([]);
  });

  it('snapshot 是副本，restore 恢复后与快照一致且互不影响', () => {
    const model = new GeoModel();
    const a = model.addPoint({ x: 0, y: 0 });
    const b = model.addPoint({ x: 100, y: 0 });
    const snap = model.snapshot();
    model.movePoint(a.id, { x: 50, y: 50 });
    expect(snap.points[0]).toMatchObject({ x: 0, y: 0 });
    model.restore(snap);
    expect(model.points).toEqual(snap.points);
    expect(model.segments).toEqual(snap.segments);
    // 改恢复后的模型不会改到快照
    model.movePoint(b.id, { x: 200, y: 0 });
    expect(snap.points[1]).toMatchObject({ x: 100, y: 0 });
  });

  it('清空后恢复再加点，标签与 id 不重号', () => {
    const model = new GeoModel();
    model.addPoint({ x: 0, y: 0 });
    model.addPoint({ x: 100, y: 0 });
    const snap = model.snapshot();
    model.clear();
    model.restore(snap);
    const added = model.addPoint({ x: 200, y: 0 });
    expect(added.label).toBe('C');
    expect(added.id).toBe('p-3');
    const connected = model.connect(added.id, { x: 300, y: 0 }, 24);
    if ('error' in connected) throw new Error('连不上');
    expect(connected.created[0]!.label).toBe('D');
    expect(model.points.map((p) => p.label)).toEqual(['A', 'B', 'C', 'D']);
    expect(new Set(model.points.map((p) => p.id)).size).toBe(4);
  });
});
