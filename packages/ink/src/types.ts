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
  /**
   * 笔迹粗细相对字高的比例。
   *
   * 记比例而不是绝对像素：识别端按包围盒归一化，
   * 只有比例才是各端一致的口径——
   * 同一档在手机上写小字、桌面上写大字，归一化后的粗细会差一截。
   * 渲染时再按当前纸面的字高换算成像素。
   */
  r?: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
