import { describe, expect, it } from 'vitest';
import { toInternalSymbol } from '../src/symbols.js';
import { interpreterTools, readAnswer, rowRaster, tokenize } from '../src/vlm/backend.js';

const texts = (raw: string) => tokenize(raw).map((t) => t.text);

describe('多模态输出的符号切分', () => {
  it('乘号命令要能识别', () => {
    // LaTeX 命令里的 \t 在 JS 里是制表符，键写错会让乘号整条消失
    expect(texts('12 \\times 22')).toEqual(['12', '×', '22']);
  });

  it('除号命令要能识别', () => {
    expect(texts('24 \\div 6')).toEqual(['24', '/', '6']);
  });

  it('三角函数与度号要能识别', () => {
    expect(texts('\\sin 30^\\circ')).toEqual(['sin', '30', '°']);
    expect(texts('\\cos 60\\degree')).toEqual(['cos', '60', '°']);
  });

  it('左右括号不产生多余符号', () => {
    expect(texts('\\left( 1 + 2 \\right)')).toEqual(['(', '1', '+', '2', ')']);
  });

  it('方括号与花括号都算分组用的括号', () => {
    expect(texts('\\{ 1 \\}')).toEqual(['(', '1', ')']);
    expect(texts('[ 1 + 2 ]')).toEqual(['(', '1', '+', '2', ')']);
    expect(texts('(1+2)')).toEqual(['(', '1', '+', '2', ')']);
  });

  it('循环节 \\dot{3} 的写法转成带组合点的数字', () => {
    expect(texts('0.\\dot{3}')).toEqual(['0.3\u0307']);
  });

  it('端侧词表里的标签与多模态用同一张映射表', () => {
    // 端侧模型把方括号"认对了"，但求值层不认方括号，整行就作废了
    expect(toInternalSymbol('[')).toBe('(');
    expect(toInternalSymbol(']')).toBe(')');
    expect(toInternalSymbol('\\{')).toBe('(');
    expect(toInternalSymbol('\\}')).toBe(')');
    expect(toInternalSymbol('\\times')).toBe('×');
    expect(toInternalSymbol('\\div')).toBe('/');
    // 有歧义的写法不收：认出来就该让整行重算，而不是悄悄当成加号
    expect(toInternalSymbol('\\pm')).toBe('\\pm');
    expect(toInternalSymbol('1')).toBe('1');
  });

  it('点乘视作乘号', () => {
    expect(texts('3 \\cdot 4')).toEqual(['3', '×', '4']);
  });

  it('普通符号原样保留', () => {
    expect(texts('1 + 2 = 3')).toEqual(['1', '+', '2', '=', '3']);
    expect(texts('2.5')).toEqual(['2.5']);
  });

  it('不带空格的紧凑写法也要切全', () => {
    // 提示词没要求模型用空格分开符号
    expect(texts('1+2=3')).toEqual(['1', '+', '2', '=', '3']);
    expect(texts('12\\times22')).toEqual(['12', '×', '22']);
    expect(texts('\\left(1+2\\right)')).toEqual(['(', '1', '+', '2', ')']);
  });

  it('去掉代码块标记', () => {
    expect(texts('```latex\n1 + 2\n```')).toEqual(['1', '+', '2']);
  });

  it('无法识别的内容不产生符号', () => {
    expect(texts('\\sqrt')).toEqual([]);
    expect(texts('')).toEqual([]);
  });
});

describe('模型挑解释器', () => {
  it('工具调用的名字就是解释器，参数里带着式子', () => {
    const answer = readAnswer({
      content: '',
      tool_calls: [{
        function: {
          name: 'equation',
          arguments: JSON.stringify({ latex: '2x = 6' }),
        },
      }],
    });
    expect(answer.kind).toBe('equation');
    expect(answer.latex).toBe('2x = 6');
  });

  it('参数是一段文本时也认得出版本', () => {
    const answer = readAnswer({
      content: '',
      tool_calls: [{ function: { name: 'evaluate', arguments: '{latex: "1 + 2"}' } }],
    });
    expect(answer.kind).toBe('evaluate');
    expect(answer.latex).toBe('1 + 2');
  });

  it('不认识的名字不采纳', () => {
    const answer = readAnswer({
      content: '1 + 2',
      tool_calls: [{ function: { name: 'make_coffee', arguments: '{}' } }],
    });
    expect(answer.kind).toBeUndefined();
  });

  it('文字里的标记也能读出来', () => {
    const answer = readAnswer({ content: '<latex>2x = 6</latex> <kind>equation</kind>' });
    expect(answer.kind).toBe('equation');
    expect(answer.latex).toBe('2x = 6');
    // 标记里的字母不能变成符号
    expect(tokenize(answer.content).map((t) => t.text)).toEqual([]);
  });

  it('没有工具也没有标记时只取式子', () => {
    const answer = readAnswer({ content: '1 + 2 = 3' });
    expect(answer.kind).toBeUndefined();
    expect(answer.latex).toBeUndefined();
    expect(tokenize(answer.content).map((t) => t.text)).toEqual(['1', '+', '2', '=', '3']);
  });

  it('工具就是 core 的六个解释器', () => {
    const tools = interpreterTools() as { function: { name: string } }[];
    expect(tools.map((t) => t.function.name).sort()).toEqual(
      ['assignment', 'equation', 'evaluate', 'identity', 'inequality', 'solution-set'],
    );
  });
});

describe('行图的坐标系', () => {
  const stroke = (id: string, points: { x: number; y: number }[]) => ({
    id,
    source: 'pen' as const,
    points: points.map((p, i) => ({ ...p, p: 0.5, t: i })),
  });

  it('默认与训练图一致：y 是翻转的', () => {
    // 现在这份权重是在倒着的图上训的，两边必须一致。
    // 要改成正的：重新渲染训练图 + 重新微调 + 把 LEGACY_FLIP_Y 改成 false，
    // 三处一起改（见 vlm/backend.ts 的说明）。
    const raster = rowRaster(
      [stroke('a', [{ x: 0, y: 0 }, { x: 10, y: 0 }]), stroke('b', [{ x: 0, y: 100 }, { x: 10, y: 100 }])],
      128,
      1024,
    );
    expect(raster.toPixel(0, 100).y).toBeLessThan(raster.toPixel(0, 0).y);
  });

  it('不翻时纸面坐标就是图上坐标：y 向下', () => {
    const raster = rowRaster(
      [stroke('a', [{ x: 0, y: 0 }, { x: 10, y: 0 }]), stroke('b', [{ x: 0, y: 100 }, { x: 10, y: 100 }])],
      128,
      1024,
      false,
    );
    const top = raster.toPixel(0, 0);
    const bottom = raster.toPixel(0, 100);
    expect(top.y).toBeLessThan(bottom.y);
    // 上下颠倒的话这里就反了
    expect(top.y).toBeGreaterThan(0);
    expect(bottom.y).toBeLessThan(raster.height);
  });

  it('整行铺满高度，左右留白对称', () => {
    const raster = rowRaster([stroke('a', [{ x: 0, y: 0 }, { x: 40, y: 100 }])], 128, 1024, false);
    const top = raster.toPixel(0, 0);
    const bottom = raster.toPixel(40, 100);
    expect(top.y).toBeLessThan(bottom.y);
    // 上边距与下边距一致（留白是 height 的 5%）
    const pad = Math.max(1, Math.round(128 * 0.05));
    expect(top.y).toBeCloseTo(pad, 5);
    expect(raster.height - bottom.y).toBeCloseTo(pad, 5);
  });
});
