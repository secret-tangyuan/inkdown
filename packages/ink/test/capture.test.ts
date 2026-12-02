import { describe, expect, it } from 'vitest';
import { splitOutsideRadius } from '../src/capture.js';
import type { Point } from '../src/index.js';

const pt = (x: number, y: number): Point => ({ x, y, p: 0.5, t: 0 });

describe('橡皮按覆盖范围切笔画', () => {
  it('橡皮落在笔画中间时只留下两侧', () => {
    const line = [pt(0, 0), pt(100, 0)];
    const parts = splitOutsideRadius(line, pt(50, 0), 14);
    expect(parts).toHaveLength(2);
    expect(parts[0]![0]!.x).toBeLessThan(40);
    expect(parts[1]![0]!.x).toBeGreaterThan(60);
  });

  it('整条笔画都在橡皮范围内时全部擦掉', () => {
    const line = [pt(0, 0), pt(20, 0)];
    expect(splitOutsideRadius(line, pt(10, 0), 14)).toHaveLength(0);
  });

  it('橡皮没碰到笔画时原样保留', () => {
    const line = [pt(0, 0), pt(100, 0)];
    const parts = splitOutsideRadius(line, pt(50, 200), 14);
    expect(parts).toHaveLength(1);
    expect(parts[0]).toHaveLength(2);
  });

  it('采样点稀疏时也能擦到中间', () => {
    // 输入只有两个点，相隔 100 像素，橡皮半径落在两点之间
    const line = [pt(0, 0), pt(100, 0)];
    expect(splitOutsideRadius(line, pt(50, 0), 14)).toHaveLength(2);
  });

  it('擦掉中间一小段时保留的是两段而不是一整条', () => {
    const line = [pt(0, 0), pt(50, 0), pt(100, 0)];
    const parts = splitOutsideRadius(line, pt(50, 0), 8);
    expect(parts).toHaveLength(2);
    expect(parts[0]!.every((p) => p.x < 42)).toBe(true);
    expect(parts[1]!.every((p) => p.x > 58)).toBe(true);
  });

  it('空笔画不产生任何片段', () => {
    expect(splitOutsideRadius([], pt(0, 0), 10)).toEqual([]);
  });

  it('单点笔画被擦到时消失', () => {
    expect(splitOutsideRadius([pt(5, 5)], pt(5, 5), 10)).toEqual([]);
    expect(splitOutsideRadius([pt(50, 50)], pt(5, 5), 10)).toHaveLength(1);
  });
});
