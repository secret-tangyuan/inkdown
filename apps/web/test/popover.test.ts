import { describe, expect, it } from 'vitest';
import { chipPosition } from '../src/popover';

const layer = { left: 0, top: 0, right: 1000, bottom: 800 };
const size = { width: 100, height: 40 };
const view = { x: 0, y: 0 };

describe('浮层定位', () => {
  it('优先放在 anchor 上方，水平居中', () => {
    const pos = chipPosition(layer, size, { x: 400, y: 300, w: 100, h: 50 }, view);
    expect(pos.left).toBe(400);
    expect(pos.top).toBe(250);
  });

  it('anchor 按画布的平移量换算到屏幕', () => {
    const pos = chipPosition(layer, size, { x: 400, y: 300, w: 100, h: 50 }, { x: 100, y: 50 });
    expect(pos.left).toBe(500);
    expect(pos.top).toBe(300);
  });

  it('上方放不下时放到下方', () => {
    const pos = chipPosition(layer, size, { x: 400, y: 20, w: 100, h: 50 }, view);
    expect(pos.top).toBe(80);
  });

  it('左右夹进 layer 的可见范围（留 8px）', () => {
    expect(chipPosition(layer, size, { x: -500, y: 300, w: 100, h: 50 }, view).left).toBe(8);
    expect(chipPosition(layer, size, { x: 950, y: 300, w: 100, h: 50 }, view).left).toBe(892);
  });

  it('上下夹进 layer 的可见范围（留 8px）', () => {
    // 贴顶且下方也放不下：落到上边界
    const pos = chipPosition({ left: 0, top: 0, right: 1000, bottom: 50 }, size, { x: 400, y: 10, w: 100, h: 50 }, view);
    expect(pos.top).toBe(8);
    // anchor 很靠下：放到上方后仍夹进底边
    const low = chipPosition(layer, size, { x: 400, y: 820, w: 100, h: 20 }, view);
    expect(low.top).toBe(800 - 40 - 8);
  });

  it('layer 比浮层还小时取上/左边界', () => {
    const tiny = { left: 10, top: 20, right: 100, bottom: 80 };
    const pos = chipPosition(tiny, { width: 150, height: 100 }, { x: 20, y: 0, w: 40, h: 20 }, view);
    expect(pos.left).toBe(18);
    expect(pos.top).toBe(28);
  });
});
