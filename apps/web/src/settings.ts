export type RenderMode = 'replace' | 'keep';

export interface Settings {
  renderMode: RenderMode;
  backendId: string;
}

const KEY = 'inkmath.settings.v1';

const DEFAULTS: Settings = {
  renderMode: 'replace',
  backendId: 'symbols-onnx',
};

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return {
      renderMode: parsed.renderMode === 'keep' ? 'keep' : 'replace',
      backendId: typeof parsed.backendId === 'string' ? parsed.backendId : DEFAULTS.backendId,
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
