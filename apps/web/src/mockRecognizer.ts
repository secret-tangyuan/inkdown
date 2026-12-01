import { clusterStrokesByRows, clusterStrokesByX } from '@inkmath/recognizer';
import type { RecognizedLine, Recognizer, RecognizedToken } from '@inkmath/recognizer';
import type { Stroke } from '@inkmath/ink';

/**
 * UI 验证阶段使用的假识别器。
 *
 * 它不读像素，只按手写团的个数挑一条长度接近的样例算式，
 * 用来检验版面在不同长度与置信度下的表现。
 * MVP 开始前必须整体替换为真实识别器。
 */

interface MockToken {
  text: string;
  confidence: number;
}

const SAMPLES: MockToken[][] = [
  [t('1', 0.97), t('2', 0.95), t('+', 0.99), t('3', 0.94), t('x', 0.87), t('4', 0.96)],
  [t('1', 0.95), t('0', 0.93), t('0', 0.96), t('-', 0.98), t('5', 0.92), t('8', 0.9)],
  [t('7', 0.6), t('/', 0.93), t('2', 0.88)],
  [t('3', 0.97), t('.', 0.9), t('5', 0.95), t('x', 0.85), t('2', 0.93)],
  [t('9', 0.97), t('9', 0.95), t('x', 0.93), t('9', 0.96), t('+', 0.99), t('9', 0.94)],
  [t('2', 0.94), t('+', 0.98), t('8', 0.9), t('/', 0.92), t('4', 0.88)],
];

function t(text: string, confidence: number): MockToken {
  return { text, confidence };
}

export interface MockRecognizer extends Recognizer {
  readonly kind: 'mock';
}

export function createMockRecognizer(): MockRecognizer {
  return {
    kind: 'mock',
    async recognize(strokes: readonly Stroke[]): Promise<{ lines: RecognizedLine[] }> {
      const rows = clusterStrokesByRows(strokes);
      const lines: RecognizedLine[] = [];

      for (const row of rows) {
        const inRow = strokes.filter((s) => {
          const b = clusterStrokesByX([s])[0];
          return b && b.y < row.y + row.h && b.y + b.h > row.y;
        });
        const glyphCount = Math.max(1, clusterStrokesByX(inRow).length);
        const sample = pickSample(glyphCount);
        const tokens: RecognizedToken[] = sample.map((t, i) => ({
          text: t.text,
          confidence: t.confidence,
          bbox: { x: row.x + i * 24, y: row.y, w: 22, h: row.h },
        }));
        lines.push({ id: `row-${lines.length}`, tokens, bbox: row });
      }
      return { lines };
    },
  };
}

function pickSample(glyphCount: number): MockToken[] {
  let best = SAMPLES[0]!;
  let bestDelta = Infinity;
  for (const s of SAMPLES) {
    const delta = Math.abs(s.length - glyphCount);
    if (delta < bestDelta) { bestDelta = delta; best = s; }
  }
  return best;
}
