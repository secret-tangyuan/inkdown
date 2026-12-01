import { describe, expect, it } from 'vitest';
import { rasterizeStrokes } from '../src/raster.js';

const line = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0, y: y0, p: 0.5, t: 0 },
  { x: x1, y: y1, p: 0.5, t: 10 },
];

describe('笔画栅格化', () => {
  it('输出固定尺寸', () => {
    const out = rasterizeStrokes([line(0, 0, 20, 20)]);
    expect(out.length).toBe(48 * 48);
  });

  it('墨迹落在画布中央', () => {
    const out = rasterizeStrokes([line(-100, -100, -90, -90)]);
    let minX = 48, maxX = -1, minY = 48, maxY = -1;
    for (let y = 0; y < 48; y++) {
      for (let x = 0; x < 48; x++) {
        if (out[y * 48 + x]! > 0) {
          minX = Math.min(minX, x); maxX = Math.max(maxX, x);
          minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        }
      }
    }
    expect(maxX).toBeGreaterThan(minX);
    expect((minX + maxX) / 2).toBeGreaterThan(16);
    expect((minX + maxX) / 2).toBeLessThan(32);
    expect((minY + maxY) / 2).toBeGreaterThan(16);
    expect((minY + maxY) / 2).toBeLessThan(32);
  });

  it('空笔画返回全零', () => {
    const out = rasterizeStrokes([]);
    expect(out.every((v) => v === 0)).toBe(true);
  });

  it('平移不改变结果', () => {
    const a = rasterizeStrokes([line(0, 0, 20, 20)]);
    const b = rasterizeStrokes([line(500, 400, 520, 420)]);
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff += Math.abs(a[i]! - b[i]!);
    expect(diff).toBeLessThan(1);
  });
});
