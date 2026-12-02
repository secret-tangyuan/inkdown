export type RenderMode = 'replace' | 'keep';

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
}

const KEY = 'inkmath.settings.v1';

const DEFAULTS: Settings = {
  renderMode: 'replace',
  backendId: 'symbols-onnx',
  verifyWithVlm: true,
};

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return {
      renderMode: parsed.renderMode === 'keep' ? 'keep' : 'replace',
      backendId: typeof parsed.backendId === 'string' ? parsed.backendId : DEFAULTS.backendId,
      verifyWithVlm: parsed.verifyWithVlm !== false,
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
