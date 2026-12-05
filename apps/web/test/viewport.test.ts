import { describe, expect, it } from 'vitest';
import { centerOn, toWorld } from '../src/viewport';

describe('视口换算', () => {
  it('屏幕坐标减去平移量就是世界坐标', () => {
    expect(toWorld(120, 80, { x: 100, y: 50 })).toEqual({ x: 20, y: 30 });
    expect(toWorld(120, 80, { x: 0, y: 0 })).toEqual({ x: 120, y: 80 });
    expect(toWorld(20, 10, { x: -100, y: -40 })).toEqual({ x: 120, y: 50 });
  });
});

describe('回到笔迹', () => {
  it('把包围盒放到纸面中央', () => {
    const view = centerOn({ x: 1000, y: 500, w: 200, h: 100 }, 400, 300);
    expect(view).toEqual({ x: 200 - 1100, y: 150 - 550 });
    // 换算回去，包围盒的中心正好在纸面中心
    expect(toWorld(200, 150, view)).toEqual({ x: 1100, y: 550 });
  });

  it('内容比纸面还高时只把顶边放进来', () => {
    const view = centerOn({ x: 0, y: 1000, w: 100, h: 900 }, 400, 300);
    expect(view.y).toBe(24 - 1000);
  });

  it('内容比纸面还宽时仍然居中', () => {
    const view = centerOn({ x: 0, y: 0, w: 900, h: 100 }, 400, 300);
    expect(view.x).toBe(200 - 450);
  });
});
