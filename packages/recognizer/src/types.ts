import type { Box, Stroke } from '@inkmath/ink';

export interface RecognizedToken {
  text: string;
  confidence: number;
  bbox: Box;
}

export interface RecognizedLine {
  id: string;
  tokens: RecognizedToken[];
  bbox: Box;
}

export interface RecognitionResult {
  lines: RecognizedLine[];
}

export interface Recognizer {
  recognize(strokes: readonly Stroke[]): Promise<RecognitionResult>;
}
