import { describe, expect, it } from 'vitest';
import { rasterizeStrokes } from '../src/raster.js';

const line = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0, y: y0, p: 0.5, t: 0 },
  { x: x1, y: y1, p: 0.5, t: 10 },
];

describe('笔画栅格化', () => {
  it('输出固定尺寸', () => {
    expect(rasterizeStrokes([line(0, 0, 20, 20)]).length).toBe(48 * 48);
  });

  it('空笔画返回全零', () => {
    expect(rasterizeStrokes([]).every((v) => v === 0)).toBe(true);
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

  it('平移不改变结果', () => {
    const a = rasterizeStrokes([line(0, 0, 20, 20)]);
    const b = rasterizeStrokes([line(500, 400, 520, 420)]);
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff += Math.abs(a[i]! - b[i]!);
    expect(diff).toBeLessThan(1);
  });

  it('笔画粗细与训练时一致，不会被撑粗', () => {
    // 判定半径 0.75 像素：一条直线只覆盖两列左右
    const out = rasterizeStrokes([line(0, 0, 40, 40)]);
    let ink = 0;
    for (const v of out) if (v > 0) ink++;
    // 40 像素对角线，线宽约 1.5 像素，墨迹量应在 100 上下
    expect(ink).toBeGreaterThan(40);
    expect(ink).toBeLessThan(200);
  });

  it('是二值图，与训练的硬边笔画一致', () => {
    const out = rasterizeStrokes([line(0, 0, 40, 40)]);
    for (const v of out) expect(v === 0 || v === 1).toBe(true);
  });

  it('单点笔画也能画出墨迹', () => {
    const out = rasterizeStrokes([[{ x: 10, y: 10, p: 0.5, t: 0 }]]);
    let ink = 0;
    for (const v of out) if (v > 0) ink++;
    expect(ink).toBeGreaterThan(0);
  });

  it('比例不同的笔画归一化后落在同一位置', () => {
    // 小数点与数字都要落在画布中央，尺寸差异不该改变位置
    const dot = rasterizeStrokes([[{ x: 0, y: 0, p: 0.5, t: 0 }]]);
    let cx = 0, cy = 0, n = 0;
    for (let y = 0; y < 48; y++) {
      for (let x = 0; x < 48; x++) {
        if (dot[y * 48 + x]! > 0) { cx += x; cy += y; n++; }
      }
    }
    expect(n).toBeGreaterThan(0);
    expect(cx / n).toBeGreaterThan(16);
    expect(cx / n).toBeLessThan(32);
    expect(cy / n).toBeGreaterThan(16);
    expect(cy / n).toBeLessThan(32);
  });
});
