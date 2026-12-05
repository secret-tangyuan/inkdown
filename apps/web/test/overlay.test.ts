import { describe, expect, it } from 'vitest';
import {
  MAX_SQUASH,
  MAX_STRETCH,
  REF_SIZE,
  fitInk,
  inkHeight,
  inkWidth,
  isFlat,
  type FitLimits,
  type InkMetrics,
} from '../src/overlay';

/** 参考字号下的数字 8：墨迹宽 55、高 74。 */
const digit: InkMetrics = { left: 5, right: 50, ascent: 72, descent: 2 };
/** 参考字号下的减号：墨迹宽 35、高 6。 */
const minus: InkMetrics = { left: 2, right: 33, ascent: 3, descent: 3 };

const limits: FitLimits = { rowScale: 0.55, minSize: 10, maxSize: 160 };

/** 缩放后墨迹框的宽高。 */
const drawn = (m: InkMetrics, sx: number, sy: number) => ({
  w: inkWidth(m) * sx,
  h: inkHeight(m) * sy,
});

describe('字形分类', () => {
  it('数字不是扁符号，减号是', () => {
    expect(isFlat(digit)).toBe(false);
    expect(isFlat(minus)).toBe(true);
  });
});

describe('贴合到原位', () => {
  it('普通符号的墨迹框正好等于原来的包围盒', () => {
    const { sx, sy } = fitInk(digit, { w: 26, h: 44 }, limits);
    expect(drawn(digit, sx, sy)).toEqual({ w: 26, h: 44 });
  });

  it('写得很窄的 1：高度贴合，宽度收窄但不变形过头', () => {
    const target = { w: 12, h: 44 };
    const { sx, sy } = fitInk(digit, target, limits);
    expect(drawn(digit, sx, sy).h).toBeCloseTo(44, 6);
    // 横向缩放最多缩到纵向缩放的 1 / MAX_SQUASH
    expect(sx).toBeCloseTo(sy / MAX_SQUASH, 6);
    // 收窄有下限：字形比原来写的 1 宽，这是为了不走形做的让步
    expect(drawn(digit, sx, sy).w).toBeGreaterThan(target.w);
  });

  it('写得很宽的 0：高度贴合，宽度放宽但不变形过头', () => {
    const { sx, sy } = fitInk(digit, { w: 70, h: 30 }, limits);
    expect(drawn(digit, sx, sy).h).toBeCloseTo(30, 6);
    expect(sx).toBeCloseTo(sy * MAX_SQUASH, 6);
    expect(drawn(digit, sx, sy).w).toBeLessThan(70);
  });

  it('减号：高度不超过整行字高，宽度盖住原来那么长', () => {
    const { sx, sy } = fitInk(minus, { w: 60, h: 4 }, limits);
    expect(sy).toBe(limits.rowScale);
    expect(drawn(minus, sx, sy).w).toBeCloseTo(60, 6);
  });

  it('歪斜的减号不会被撑成粗杠', () => {
    const { sy } = fitInk(minus, { w: 40, h: 18 }, limits);
    expect(sy).toBe(limits.rowScale);
  });

  it('特别长的减号横向拉伸有上限', () => {
    const { sx, sy } = fitInk(minus, { w: 400, h: 4 }, limits);
    expect(sx).toBeCloseTo(sy * MAX_STRETCH, 6);
  });

  it('只剩笔宽的细横线：长度也要盖住原来那么长', () => {
    // 字形里的减号很矮（高 8、宽 25），横线只有 2 像素粗：
    // 按笔宽算出来的字号太小，横向拉伸的余量不够，长度只剩一半
    const thin: InkMetrics = { left: 0, right: 25, ascent: 4, descent: 4 };
    const { sx, sy } = fitInk(thin, { w: 52, h: 2 }, { ...limits, rowScale: 0.857 });
    expect(drawn(thin, sx, sy).w).toBeCloseTo(52, 6);
    // 也不能因此画成粗杠
    expect(drawn(thin, sx, sy).h).toBeLessThan(4);
  });

  it('字号有上下限，超出时横纵等比收放', () => {
    const big = fitInk(digit, { w: 400, h: 600 }, limits);
    expect(big.sy * REF_SIZE).toBe(limits.maxSize);
    expect(big.sx / big.sy).toBeCloseTo(400 / 600 / (inkWidth(digit) / inkHeight(digit)), 6);

    const small = fitInk(digit, { w: 3, h: 4 }, limits);
    expect(small.sy * REF_SIZE).toBe(limits.minSize);
    expect(small.sx / small.sy).toBeCloseTo((3 / inkWidth(digit)) / (4 / inkHeight(digit)), 6);
  });

  it('退化包围盒退回最小字号', () => {
    expect(fitInk(digit, { w: 0, h: 0 }, limits)).toEqual({ sx: 0.1, sy: 0.1 });
    expect(fitInk({ left: 0, right: 0, ascent: 0, descent: 0 }, { w: 10, h: 10 }, limits)).toEqual({ sx: 0.1, sy: 0.1 });
  });
});
