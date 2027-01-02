import { describe, expect, it, vi } from 'vitest';
import { Timeline, type TimelineEntry } from '../src/undo';

function entry(label: string): TimelineEntry & { undo: ReturnType<typeof vi.fn>; redo: ReturnType<typeof vi.fn> } {
  return { label, undo: vi.fn(), redo: vi.fn() };
}

describe('统一时间线', () => {
  it('一开始既不能撤销也不能重做', () => {
    const t = new Timeline();
    expect(t.canUndo).toBe(false);
    expect(t.canRedo).toBe(false);
    expect(t.undo()).toBeNull();
    expect(t.redo()).toBeNull();
  });

  it('按 push 的逆序撤销，再按相反的顺序重做', () => {
    const t = new Timeline();
    const a = entry('a');
    const b = entry('b');
    t.push(a);
    t.push(b);

    expect(t.undo()).toBe(b);
    expect(t.canRedo).toBe(true);
    expect(t.undo()).toBe(a);
    expect(t.canUndo).toBe(false);

    expect(t.redo()).toBe(a);
    expect(t.redo()).toBe(b);
    expect(t.canRedo).toBe(false);
  });

  it('新 push 清掉重做栈', () => {
    const t = new Timeline();
    t.push(entry('a'));
    t.push(entry('b'));
    t.undo();
    expect(t.canRedo).toBe(true);
    const c = entry('c');
    t.push(c);
    expect(t.canRedo).toBe(false);
    expect(t.redo()).toBeNull();
    expect(t.undo()).toBe(c);
  });

  it('超出 limit 时丢掉最旧的', () => {
    const t = new Timeline(3);
    const entries = ['a', 'b', 'c', 'd'].map(entry);
    for (const e of entries) t.push(e);
    expect(t.undo()).toBe(entries[3]);
    expect(t.undo()).toBe(entries[2]);
    expect(t.undo()).toBe(entries[1]);
    expect(t.undo()).toBeNull();
  });

  it('clear 清空两边', () => {
    const t = new Timeline();
    t.push(entry('a'));
    t.push(entry('b'));
    t.undo();
    expect(t.canUndo).toBe(true);
    expect(t.canRedo).toBe(true);
    t.clear();
    expect(t.canUndo).toBe(false);
    expect(t.canRedo).toBe(false);
  });
});
