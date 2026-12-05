import { describe, expect, it } from 'vitest';
import { InkCapture, splitOutsideRadius } from '../src/capture.js';
import type { Point } from '../src/index.js';

const pt = (x: number, y: number): Point => ({ x, y, p: 0.5, t: 0 });

/** 一个只记录监听器的假画布：左上角在 (10, 20)。 */
function fakeCanvas() {
  const listeners = new Map<string, (e: unknown) => void>();
  const el = {
    style: {} as Record<string, string>,
    addEventListener: (type: string, fn: (e: unknown) => void) => { listeners.set(type, fn); },
    removeEventListener: () => {},
    getBoundingClientRect: () => ({ left: 10, top: 20 }),
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
  };
  return {
    el: el as unknown as HTMLElement,
    fire: (type: string, e: unknown) => listeners.get(type)?.(e),
  };
}

const pointer = (x: number, y: number) => ({
  pointerId: 1, pointerType: 'pen', clientX: x, clientY: y, pressure: 0.5, timeStamp: 0,
});

/** 落一笔再抬笔。 */
function writeStroke(
  fake: ReturnType<typeof fakeCanvas>,
  from: [number, number],
  to: [number, number],
): void {
  fake.fire('pointerdown', pointer(from[0], from[1]));
  fake.fire('pointermove', pointer(to[0], to[1]));
  fake.fire('pointerup', pointer(to[0], to[1]));
}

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

describe('无限画布下的采集', () => {
  it('没有平移时，笔迹记的是画布内的坐标', () => {
    const fake = fakeCanvas();
    const capture = new InkCapture(fake.el);
    capture.attach();
    writeStroke(fake, [110, 70], [130, 90]);

    const strokes = capture.getStrokes();
    expect(strokes).toHaveLength(1);
    expect(strokes[0]!.points[0]).toMatchObject({ x: 100, y: 50 });
    expect(strokes[0]!.points[1]).toMatchObject({ x: 120, y: 70 });
  });

  it('画布平移后，笔迹记的是世界坐标', () => {
    const fake = fakeCanvas();
    const view = { x: 100, y: 50 };
    const capture = new InkCapture(fake.el, { offset: () => view });
    capture.attach();
    writeStroke(fake, [110, 70], [130, 90]);

    const strokes = capture.getStrokes();
    expect(strokes[0]!.points[0]).toMatchObject({ x: 0, y: 0 });
    expect(strokes[0]!.points[1]).toMatchObject({ x: 20, y: 20 });
  });

  it('采集被关掉时不记笔画，重新打开后照常记', () => {
    const fake = fakeCanvas();
    let enabled = false;
    const capture = new InkCapture(fake.el, { enabled: () => enabled });
    capture.attach();

    writeStroke(fake, [110, 70], [130, 90]);
    expect(capture.getStrokes()).toHaveLength(0);

    enabled = true;
    writeStroke(fake, [110, 70], [130, 90]);
    expect(capture.getStrokes()).toHaveLength(1);
  });
});
