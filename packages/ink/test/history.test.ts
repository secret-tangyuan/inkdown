import { describe, expect, it } from 'vitest';
import { InkCapture } from '../src/capture.js';

/** 只实现采集用到的接口，够跑指针事件而不需要真 DOM。 */
class FakeCanvas {
  style: Record<string, string> = {};
  private handlers = new Map<string, (event: unknown) => void>();

  addEventListener(type: string, handler: (event: unknown) => void): void {
    this.handlers.set(type, handler);
  }

  removeEventListener(type: string): void {
    this.handlers.delete(type);
  }

  setPointerCapture(): void {}
  releasePointerCapture(): void {}

  getBoundingClientRect() {
    return { left: 0, top: 0, right: 400, bottom: 600, width: 400, height: 600, x: 0, y: 0 };
  }

  emit(type: string, event: unknown): void {
    this.handlers.get(type)?.(event);
  }
}

const pointer = (x: number, y: number, pointerId = 1) => ({
  pointerId,
  pointerType: 'mouse',
  clientX: x,
  clientY: y,
  pressure: 0.5,
  timeStamp: 1,
});

function setup(isErasing: () => boolean = () => false) {
  const el = new FakeCanvas();
  const capture = new InkCapture(el as unknown as HTMLElement, { isErasing });
  capture.attach();
  const write = (points: [number, number][]) => {
    el.emit('pointerdown', pointer(points[0]![0], points[0]![1]));
    for (const [x, y] of points.slice(1)) el.emit('pointermove', pointer(x, y));
    el.emit('pointerup', pointer(points[points.length - 1]![0], points[points.length - 1]![1]));
  };
  const down = (x: number, y: number, pointerId = 1) => el.emit('pointerdown', pointer(x, y, pointerId));
  const move = (x: number, y: number, pointerId = 1) => el.emit('pointermove', pointer(x, y, pointerId));
  const up = (x: number, y: number, pointerId = 1) => el.emit('pointerup', pointer(x, y, pointerId));
  return { el, capture, write };
}

describe('撤销栈', () => {
  it('写完一笔后可以撤销回空纸面', () => {
    const { capture, write } = setup();
    write([[10, 10], [20, 20]]);
    expect(capture.getStrokes()).toHaveLength(1);
    expect(capture.canUndo).toBe(true);
    capture.undo();
    expect(capture.getStrokes()).toHaveLength(0);
    expect(capture.canUndo).toBe(false);
  });

  it('清空纸面之后可以撤销回来', () => {
    const { capture, write } = setup();
    write([[10, 10], [20, 20]]);
    write([[40, 40], [50, 50]]);
    capture.clear();
    expect(capture.getStrokes()).toHaveLength(0);
    capture.undo();
    expect(capture.getStrokes()).toHaveLength(2);
  });

  it('纸面本来就是空的时候清空不产生可撤销记录', () => {
    const { capture } = setup();
    capture.clear();
    expect(capture.canUndo).toBe(false);
  });

  it('擦除也能撤销回原来的笔画', () => {
    let erasing = false;
    const { capture, write } = setup(() => erasing);
    write([[10, 100], [200, 100]]);
    erasing = true;
    write([[100, 100], [120, 100]]);
    expect(capture.getStrokes()).toHaveLength(2);
    capture.undo();
    expect(capture.getStrokes()).toHaveLength(1);
  });

  it('新的落笔到来时上一笔先收尾，不整笔丢掉', () => {
    const el = new FakeCanvas();
    const capture = new InkCapture(el as unknown as HTMLElement);
    capture.attach();
    el.emit('pointerdown', pointer(10, 10));
    el.emit('pointermove', pointer(20, 20));
    // 还没抬笔，第二根手指就落下去了
    el.emit('pointerdown', pointer(60, 60, 2));
    expect(capture.getStrokes()).toHaveLength(1);
    el.emit('pointermove', pointer(70, 70, 2));
    el.emit('pointerup', pointer(70, 70, 2));
    expect(capture.getStrokes()).toHaveLength(2);
  });

  it('笔画记的是相对字高的比例', () => {
    const el = new FakeCanvas();
    const capture = new InkCapture(el as unknown as HTMLElement, { strokeRatio: () => 0.08 });
    capture.attach();
    el.emit('pointerdown', pointer(10, 10));
    el.emit('pointermove', pointer(20, 20));
    el.emit('pointerup', pointer(20, 20));
    expect(capture.getStrokes()[0]!.r).toBe(0.08);
  });
});
