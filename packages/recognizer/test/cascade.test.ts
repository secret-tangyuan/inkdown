import { describe, expect, it } from 'vitest';
import { createCascadeRecognizer } from '../src/cascade.js';
import type { RecognizedLine, Recognizer } from '../src/types.js';

function line(text: string): RecognizedLine {
  return { id: 'l0', tokens: [{ text, bbox: { x: 0, y: 0, w: 10, h: 10 } }], bbox: { x: 0, y: 0, w: 10, h: 10 } };
}

function recognizer(result: { lines: RecognizedLine[] }, fail = false): Recognizer {
  return {
    async recognize() {
      if (fail) throw new Error('连不上');
      return result;
    },
  };
}

const strokes: never[] = [];

describe('级联后端', () => {
  it('首选后端结果可用时不走备用', async () => {
    const cascade = createCascadeRecognizer({
      primary: recognizer({ lines: [line('1')] }),
      fallback: recognizer({ lines: [line('2')] }),
      isAcceptable: () => true,
    });
    const r = await cascade.recognize(strokes);
    expect(r.lines[0]!.tokens[0]!.text).toBe('1');
  });

  it('首选结果不可用时改用备用后端', async () => {
    const cascade = createCascadeRecognizer({
      primary: recognizer({ lines: [line('1')] }),
      fallback: recognizer({ lines: [line('2')] }),
      isAcceptable: () => false,
    });
    const r = await cascade.recognize(strokes);
    expect(r.lines[0]!.tokens[0]!.text).toBe('2');
    expect(r.note).toBeUndefined();
  });

  it('备用后端连不上时仍交出首选的结果，并说明复核没生效', async () => {
    const cascade = createCascadeRecognizer({
      primary: recognizer({ lines: [line('1')] }),
      fallback: recognizer({ lines: [] }, true),
      isAcceptable: () => false,
    });
    const r = await cascade.recognize(strokes);
    expect(r.lines[0]!.tokens[0]!.text).toBe('1');
    expect(r.note).toBe('复核未生效，结果可能不准确');
  });

  it('备用后端一个符号都没交出来时，仍交出首选的结果', async () => {
    const cascade = createCascadeRecognizer({
      primary: recognizer({ lines: [line('1')] }),
      fallback: recognizer({ lines: [] }),
      isAcceptable: () => false,
    });
    const r = await cascade.recognize(strokes);
    expect(r.lines[0]!.tokens[0]!.text).toBe('1');
    expect(r.note).toBe('复核没有给出结果，显示的是首选引擎的识别');
  });

  it('两个后端都失败时抛错', async () => {
    const cascade = createCascadeRecognizer({
      primary: recognizer({ lines: [] }, true),
      fallback: recognizer({ lines: [] }, true),
      isAcceptable: () => false,
    });
    await expect(cascade.recognize(strokes)).rejects.toThrow('连不上');
  });
});
