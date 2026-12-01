export interface Point {
  x: number;
  y: number;
  /** 压力 0..1，无压感设备给 0.5 */
  p: number;
  /** 时间戳（毫秒） */
  t: number;
}

export type InputSource = 'pen' | 'touch' | 'mouse';

export interface Stroke {
  id: string;
  source: InputSource;
  points: Point[];
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
