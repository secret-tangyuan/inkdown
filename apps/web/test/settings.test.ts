import { describe, expect, it } from 'vitest';
import {
  BLOCKS,
  DEFAULT_PINNED,
  PEN_RATIO_MAX,
  PEN_RATIO_MIN,
  clampPenRatio,
  loadSettings,
  loadUsage,
  penRatioLabel,
  saveSettings,
  saveUsage,
} from '../src/settings';

const store = new Map<string, string>();

Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
    clear: () => { store.clear(); },
  },
});

const reset = () => {
  store.clear();
  localStorage.clear();
};

describe('设置读写', () => {
  it('没有存档时用默认值', () => {
    reset();
    const settings = loadSettings();
    expect(settings.pinned).toEqual([...DEFAULT_PINNED]);
    expect(settings.penRatio).toBe(0.05);
  });

  it('存进去再读出来是一致的', () => {
    reset();
    const settings = loadSettings();
    settings.penRatio = 0.075;
    settings.penColor = '#B91C1C';
    settings.pinned = ['pen'];
    saveSettings(settings);
    const loaded = loadSettings();
    expect(loaded.penRatio).toBe(0.075);
    expect(loaded.penColor).toBe('#B91C1C');
    expect(loaded.pinned).toEqual(['pen']);
  });

  it('存档损坏时退回默认值', () => {
    reset();
    localStorage.setItem('inkdown.settings.v1', '{ 不是 json');
    expect(loadSettings().pinned).toEqual([...DEFAULT_PINNED]);
  });

  it('不认识的块会被丢掉', () => {
    reset();
    localStorage.setItem('inkdown.settings.v1', JSON.stringify({ pinned: ['pen', 'nope'] }));
    expect(loadSettings().pinned).toEqual(['pen']);
  });

  it('旧版本的粗细档位换算成比例', () => {
    reset();
    localStorage.setItem('inkdown.settings.v1', JSON.stringify({ penWeight: 'bold' }));
    expect(loadSettings().penRatio).toBeCloseTo(0.085, 4);
  });

  it('旧版本工具条换算成置顶块', () => {
    reset();
    localStorage.setItem('inkdown.settings.v1', JSON.stringify({ dock: ['pen', 'eraser'] }));
    expect(loadSettings().pinned).toEqual(['pen', 'eraser']);
  });
});

describe('粗细比例', () => {
  it('夹在滑块范围内并对齐步长', () => {
    expect(clampPenRatio(0)).toBe(PEN_RATIO_MIN);
    expect(clampPenRatio(1)).toBe(PEN_RATIO_MAX);
    expect(clampPenRatio(0.0523)).toBeCloseTo(0.05, 4);
    expect(clampPenRatio(-1)).toBe(PEN_RATIO_MIN);
  });

  it('档位名跟着比例走', () => {
    expect(penRatioLabel(0.02)).toBe('细');
    expect(penRatioLabel(0.05)).toBe('中');
    expect(penRatioLabel(0.1)).toBe('粗');
  });
});

describe('使用统计', () => {
  it('存下来再读出来', () => {
    reset();
    saveUsage({ pen: 3, eraser: 1 });
    expect(loadUsage()).toEqual({ pen: 3, eraser: 1 });
  });

  it('坏数据当没有', () => {
    reset();
    localStorage.setItem('inkdown.usage.v1', 'x');
    expect(loadUsage()).toEqual({});
  });
});

describe('工具清单', () => {
  it('只有画布上真能用的工具', () => {
    expect(BLOCKS).toEqual(['undo', 'redo', 'pen', 'eraser', 'select', 'pan', 'region', 'note', 'graph', 'geo']);
  });

  it('新工具不改变默认置顶，落在未置顶组里', () => {
    reset();
    const settings = loadSettings();
    expect(settings.pinned).toEqual(['undo', 'pen', 'eraser']);
    expect(BLOCKS.filter((id) => !settings.pinned.includes(id))).toEqual(['redo', 'select', 'pan', 'region', 'note', 'graph', 'geo']);
  });
});
