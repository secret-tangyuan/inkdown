import { describe, expect, it } from 'vitest';
import { createCascadeRecognizer } from '../src/cascade.js';
import { analyzePage, type Row } from '../src/page.js';
import type { RecognizedLine, Recognizer } from '../src/types.js';
import type { Stroke } from '@inkdown/ink';

function line(text: string, id = 'l0'): RecognizedLine {
  return { id, tokens: [{ text, bbox: { x: 0, y: 0, w: 10, h: 10 } }], bbox: { x: 0, y: 0, w: 10, h: 10 } };
}

function stroke(id: string, y: number): Stroke {
  return {
    id,
    source: 'pen',
    points: [{ x: 0, y, p: 0.5, t: 0 }, { x: 20, y: y + 40, p: 0.5, t: 10 }],
  };
}

/** 一个只会按行读的假后端，顺便记下被叫了几次。 */
function recognizer(result: { lines: RecognizedLine[] }, fail = false): Recognizer & { calls: number } {
  const self = {
    calls: 0,
    async read(row: Row): Promise<RecognizedLine> {
      self.calls++;
      if (fail) throw new Error('连不上');
      return result.lines[0] ?? { id: row.id, tokens: [], bbox: row.box };
    },
    async recognize() {
      if (fail) throw new Error('连不上');
      return result;
    },
  };
  return self;
}

const oneRow = analyzePage([stroke('a', 0)]);
const twoRows = analyzePage([stroke('a', 0), stroke('b', 300)]);

describe('级联后端', () => {
  it('首选后端结果可用时不走备用', async () => {
    const primary = recognizer({ lines: [line('1')] });
    const fallback = recognizer({ lines: [line('2')] });
    const cascade = createCascadeRecognizer({
      primary,
      fallback,
      isAcceptable: () => true,
    });
    const r = await cascade.read(oneRow[0]!);
    expect(r.tokens[0]!.text).toBe('1');
    expect(fallback.calls).toBe(0);
  });

  it('首选结果不可用时改用备用后端', async () => {
    const cascade = createCascadeRecognizer({
      primary: recognizer({ lines: [line('1')] }),
      fallback: recognizer({ lines: [line('2')] }),
      isAcceptable: () => false,
    });
    const r = await cascade.read(oneRow[0]!);
    expect(r.tokens[0]!.text).toBe('2');
    expect(r.note).toBeUndefined();
  });

  it('备用后端连不上时仍交出首选的结果，并说明复核没生效', async () => {
    const cascade = createCascadeRecognizer({
      primary: recognizer({ lines: [line('1')] }),
      fallback: recognizer({ lines: [] }, true),
      isAcceptable: () => false,
    });
    const r = await cascade.read(oneRow[0]!);
    expect(r.tokens[0]!.text).toBe('1');
    expect(r.note).toBe('复核未生效，结果可能不准确');
  });

  it('备用后端一个符号都没交出来时，仍交出首选的结果', async () => {
    const cascade = createCascadeRecognizer({
      primary: recognizer({ lines: [line('1')] }),
      fallback: recognizer({ lines: [] }),
      isAcceptable: () => false,
    });
    const r = await cascade.read(oneRow[0]!);
    expect(r.tokens[0]!.text).toBe('1');
    expect(r.note).toBe('复核没有给出结果，显示的是首选引擎的识别');
  });

  it('两个后端都失败时抛错', async () => {
    const cascade = createCascadeRecognizer({
      primary: recognizer({ lines: [] }, true),
      fallback: recognizer({ lines: [] }, true),
      isAcceptable: () => false,
    });
    await expect(cascade.read(oneRow[0]!)).rejects.toThrow('连不上');
  });

  it('只有没被接受的行才送备用后端', async () => {
    const fallback = recognizer({ lines: [line('2')] });
    let primaryCalls = 0;
    const primary: Recognizer = {
      async read(row: Row): Promise<RecognizedLine> {
        primaryCalls++;
        return line(row.id === twoRows[0]!.id ? '1' : 'x');
      },
      async recognize() { return { lines: [] }; },
    };
    const cascade = createCascadeRecognizer({
      primary,
      fallback,
      isAcceptable: (l) => l.tokens[0]!.text === '1',
    });
    const r = await cascade.recognize([stroke('a', 0), stroke('b', 300)]);
    expect(r.lines).toHaveLength(2);
    expect(r.lines[0]!.tokens[0]!.text).toBe('1');
    expect(r.lines[1]!.tokens[0]!.text).toBe('2');
    // 两行里只有一行走了备用后端
    expect(primaryCalls).toBe(2);
    expect(fallback.calls).toBe(1);
  });
});
