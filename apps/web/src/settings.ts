export type RenderMode = 'replace' | 'keep';

/** 工具条上可以摆放的功能 */
export type DockItem = 'undo' | 'eraser' | 'pen';

export interface Settings {
  renderMode: RenderMode;
  /** 首选识别引擎 */
  backendId: string;
  /**
   * 首选引擎结果不可用时是否自动换用本地多模态模型复核。
   *
   * 端侧符号模型快，但切分在潦草手写上会出错；
   * 多模态模型看整行图像，慢一些但更稳。
   */
  verifyWithVlm: boolean;
  /**
   * 笔迹粗细档位。
   *
   * 粗细明显影响识别率，而且两个后端的最优值相反：
   * 端侧符号模型按包围盒归一化后线宽固定在 2 像素左右最好，
   * 太细或太粗都会崩；多模态模型则偏爱更粗的笔画。
   *
   * 存的是**相对字高的比例**而不是绝对像素：
   * 识别端会按包围盒归一化，只有比例才是各端一致的口径。
   */
  penWeight: 'thin' | 'normal' | 'bold';
  /** 笔迹颜色 */
  penColor: string;
  /** 工具条上常驻的功能 */
  dock: DockItem[];
}

const KEY = 'inkmath.settings.v1';

/** 笔迹粗细档位：笔宽占字高的比例 */
export const PEN_WEIGHTS: Record<Settings['penWeight'], number> = {
  thin: 0.028,
  normal: 0.05,
  bold: 0.085,
};

/** 常用笔色，第一个是默认的墨色 */
export const PEN_COLORS: { value: string; label: string }[] = [
  { value: '#17202E', label: '墨黑' },
  { value: '#1D4ED8', label: '蓝' },
  { value: '#B91C1C', label: '红' },
  { value: '#047857', label: '绿' },
];

/** 全部可选的功能，用户挑哪些常驻工具条 */
export const DOCK_ITEMS: DockItem[] = ['undo', 'eraser', 'pen'];

/** 各功能在设置里的名字 */
export const DOCK_LABELS: Record<DockItem, string> = {
  undo: '撤销',
  eraser: '橡皮',
  pen: '笔',
};

const DEFAULTS: Settings = {
  renderMode: 'replace',
  backendId: 'symbols-onnx',
  verifyWithVlm: true,
  penWeight: 'normal',
  penColor: PEN_COLORS[0]!.value,
  dock: [...DOCK_ITEMS],
};

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<Settings>;
    const weight = parsed.penWeight;
    const color = typeof parsed.penColor === 'string' ? parsed.penColor : DEFAULTS.penColor;
    const dock = Array.isArray(parsed.dock)
      ? parsed.dock.filter((d): d is DockItem => DOCK_ITEMS.includes(d))
      : DEFAULTS.dock;
    return {
      renderMode: parsed.renderMode === 'keep' ? 'keep' : 'replace',
      backendId: typeof parsed.backendId === 'string' ? parsed.backendId : DEFAULTS.backendId,
      verifyWithVlm: parsed.verifyWithVlm !== false,
      penWeight: weight === 'thin' || weight === 'bold' ? weight : DEFAULTS.penWeight,
      penColor: color,
      dock: dock.length ? dock : [...DEFAULTS.dock],
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // 隐私模式下写入会失败，设置仅在本次会话生效
  }
}
