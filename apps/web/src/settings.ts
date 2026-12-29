export type RenderMode = 'replace' | 'keep';

/**
 * 工具（块）的标识。
 *
 * 界面上的工具都用同一种结构：图标 + 名称 + 钉子，子设置在下面。
 * 见 docs/ui-spec.md
 */
export type BlockId = 'undo' | 'redo' | 'pen' | 'eraser' | 'select' | 'pan' | 'region' | 'note' | 'graph' | 'geo';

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
   * 笔迹粗细：笔宽占字高的比例。
   *
   * 存比例而不是绝对像素：识别端按包围盒归一化，
   * 只有比例才是各端一致的口径。
   */
  penRatio: number;
  /** 笔迹颜色 */
  penColor: string;
  /** 钉在 dock 左组的块 */
  pinned: BlockId[];
  /**
   * dock 上要不要显示常用工具。
   *
   * 默认不显示：dock 只留置顶的那几个，别的工具从工具柜里拿。
   * 一排挤挤挨挨的图标看着乱，真正天天用的钉上去反而更快。
   */
  dockShowFrequent: boolean;
  /**
   * 运行时资源（模型权重、推理运行库）的下载地址。
   *
   * 小安装包里没有模型，第一次使用时从这里取。
   * 换自己的服务器就改这个地址：那儿要有 resources.json 和清单里的文件。
   */
  resourceUrl: string;
  /**
   * 切分松紧：间隙到这个比例（相对字高）算"多半要切开"。
   *
   * 写得挤就调小（多切几刀），写得散就调大。
   * 默认值是量出来的，一般不用动。
   */
  cutMid: number;
  /** 分类器给几个候选：越多越慢，认错时回旋余地越大。 */
  topK: number;
  /** 复核门槛：这一行的平均分低于它就送复核。调低更稳（复核更多）。 */
  scoreFloor: number;
}

const KEY = 'inkdown.settings.v1';
const USAGE_KEY = 'inkdown.usage.v1';

/** 粗细滑块的取值范围 */
export const PEN_RATIO_MIN = 0.02;
export const PEN_RATIO_MAX = 0.12;
export const PEN_RATIO_STEP = 0.005;

/** 常用笔色，第一个是默认的墨色 */
export const PEN_COLORS: { value: string; label: string }[] = [
  { value: '#17202E', label: '墨黑' },
  { value: '#2A4EC4', label: '蓝' },
  { value: '#B91C1C', label: '红' },
  { value: '#047857', label: '绿' },
];

/**
 * 工具块。
 *
 * 只放**在纸面上真的能做事**的：撤销、笔、橡皮、点选、拖动、框选。
 * 规整与识别详情不是画布上的动作，放设置面板里。
 */
export const BLOCKS: BlockId[] = ['undo', 'redo', 'pen', 'eraser', 'select', 'pan', 'region', 'note', 'graph', 'geo'];

/** 各块的名字 */
export const BLOCK_LABELS: Record<BlockId, string> = {
  undo: '撤销',
  redo: '重做',
  pen: '笔',
  eraser: '橡皮',
  select: '点选',
  pan: '拖动',
  region: '框选',
  note: '注释',
  graph: '函数',
  geo: '几何',
};

/** 默认钉在 dock 上的块 */
export const DEFAULT_PINNED: BlockId[] = ['undo', 'pen', 'eraser'];

/** 未置顶时按什么顺序排（使用率全为零时用这个） */
export const BLOCK_ORDER: BlockId[] = ['undo', 'redo', 'pen', 'eraser', 'select', 'pan', 'region', 'note', 'graph', 'geo'];

/** 粗细档位名，滑块旁显示 */
export function penRatioLabel(ratio: number): '细' | '中' | '粗' {
  if (ratio < 0.035) return '细';
  if (ratio < 0.07) return '中';
  return '粗';
}

/** 把比例夹到滑块范围并对齐到步长 */
export function clampPenRatio(value: number): number {
  if (!Number.isFinite(value)) return 0.05;
  const steps = Math.round((value - PEN_RATIO_MIN) / PEN_RATIO_STEP);
  const clamped = Math.min(PEN_RATIO_MAX, Math.max(PEN_RATIO_MIN, PEN_RATIO_MIN + steps * PEN_RATIO_STEP));
  return Number(clamped.toFixed(4));
}

/**
 * 运行时资源的默认地址。
 *
 * 本仓库的 resources-v1 release：清单与权重都在那儿。
 * 换自己的服务器就改设置里的地址。
 */
export const DEFAULT_RESOURCE_URL = 'https://github.com/secret-tangyuan/inkdown/releases/download/resources-v1';

const DEFAULTS: Settings = {
  renderMode: 'replace',
  backendId: 'symbols-onnx',
  verifyWithVlm: true,
  penRatio: 0.05,
  penColor: PEN_COLORS[0]!.value,
  pinned: [...DEFAULT_PINNED],
  dockShowFrequent: false,
  resourceUrl: DEFAULT_RESOURCE_URL,
  cutMid: 0.05,
  topK: 8,
  scoreFloor: -0.4,
};

// 切分松紧与候选数的范围是识别层的事 —— 范围只留一处，
// 滑块的上下界与识别层夹的值才不会各说各话。
import { CUT_MID_MAX, CUT_MID_MIN, TOP_K_CHOICES } from '@inkdown/recognizer';

export { CUT_MID_MAX, CUT_MID_MIN, TOP_K_CHOICES };

/** 复核门槛的可调范围（复核是应用层的事）。 */
export const SCORE_FLOOR_MIN = -2;
export const SCORE_FLOOR_MAX = 0;

/** 旧版本的粗细档位，换算成比例 */
const LEGACY_RATIO: Record<string, number> = { thin: 0.028, normal: 0.05, bold: 0.085 };

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<Settings> & {
      penWeight?: string;
      dock?: string[];
    };
    const ratio = typeof parsed.penRatio === 'number'
      ? parsed.penRatio
      : LEGACY_RATIO[parsed.penWeight ?? ''] ?? DEFAULTS.penRatio;

    const pinned = Array.isArray(parsed.pinned)
      ? parsed.pinned.filter((id): id is BlockId => BLOCKS.includes(id))
      : Array.isArray(parsed.dock)
        ? parsed.dock.filter((id): id is BlockId => (BLOCKS as string[]).includes(id))
        : DEFAULTS.pinned;

    return {
      renderMode: parsed.renderMode === 'keep' ? 'keep' : 'replace',
      backendId: typeof parsed.backendId === 'string' ? parsed.backendId : DEFAULTS.backendId,
      verifyWithVlm: parsed.verifyWithVlm !== false,
      penRatio: clampPenRatio(ratio),
      penColor: typeof parsed.penColor === 'string' ? parsed.penColor : DEFAULTS.penColor,
      pinned: [...pinned],
      dockShowFrequent: parsed.dockShowFrequent === true,
      resourceUrl:
        typeof parsed.resourceUrl === 'string' && parsed.resourceUrl.trim()
          ? parsed.resourceUrl.trim()
          : DEFAULTS.resourceUrl,
      cutMid: clampNumber(parsed.cutMid, DEFAULTS.cutMid, CUT_MID_MIN, CUT_MID_MAX),
      topK: TOP_K_CHOICES.includes(parsed.topK as (typeof TOP_K_CHOICES)[number])
        ? (parsed.topK as number)
        : DEFAULTS.topK,
      scoreFloor: clampNumber(parsed.scoreFloor, DEFAULTS.scoreFloor, SCORE_FLOOR_MIN, SCORE_FLOOR_MAX),
    };
  } catch {
    return { ...DEFAULTS };
  }
}

/** 夹在范围内的数（不是数就用默认）。 */
function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // 隐私模式下写入会失败，设置仅在本次会话生效
  }
}

/** 各块的使用次数，用于把高频但没置顶的块排到 dock 右侧 */
export type Usage = Partial<Record<BlockId, number>>;

export function loadUsage(): Usage {
  try {
    const raw = localStorage.getItem(USAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, number>;
    const out: Usage = {};
    for (const id of BLOCKS) {
      const n = parsed[id];
      if (typeof n === 'number' && Number.isFinite(n)) out[id] = n;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveUsage(usage: Usage): void {
  try {
    localStorage.setItem(USAGE_KEY, JSON.stringify(usage));
  } catch {
    // 隐私模式下写入会失败，使用统计仅在本次会话生效
  }
}
