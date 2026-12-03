import { beforeEach, describe, expect, it } from 'vitest';
import { DOCK_ITEMS, PEN_WEIGHTS, loadSettings, saveSettings } from '../src/settings';

const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
      clear: () => { store.clear(); },
    },
  });
});

describe('设置读写', () => {
  it('没有存档时用默认值', () => {
    const settings = loadSettings();
    expect(settings.dock).toEqual([...DOCK_ITEMS]);
    expect(settings.penWeight).toBe('normal');
  });

  it('存进去再读出来是一致的', () => {
    const settings = loadSettings();
    settings.penWeight = 'bold';
    settings.penColor = '#B91C1C';
    settings.dock = ['pen'];
    saveSettings(settings);
    const loaded = loadSettings();
    expect(loaded.penWeight).toBe('bold');
    expect(loaded.penColor).toBe('#B91C1C');
    expect(loaded.dock).toEqual(['pen']);
  });

  it('存档损坏时退回默认值', () => {
    store.set('inkmath.settings.v1', '{ 不是 json');
    expect(loadSettings().dock).toEqual([...DOCK_ITEMS]);
  });

  it('不认识的工具条项会被丢掉', () => {
    store.set('inkmath.settings.v1', JSON.stringify({ dock: ['pen', 'nope'] }));
    expect(loadSettings().dock).toEqual(['pen']);
  });

  it('工具条一项都不选时退回默认', () => {
    store.set('inkmath.settings.v1', JSON.stringify({ dock: [] }));
    expect(loadSettings().dock).toEqual([...DOCK_ITEMS]);
  });

  it('笔宽档位是相对字高的比例', () => {
    for (const ratio of Object.values(PEN_WEIGHTS)) {
      expect(ratio).toBeGreaterThan(0);
      expect(ratio).toBeLessThan(0.2);
    }
  });
});
