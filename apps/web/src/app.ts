import {
  InkCapture,
  hookPath,
  layoutInstructions,
  linePath,
  type LayoutNode as InkLayoutNode,
  drawTypeset,
  referenceHeight,
  fitTypesetSize,
  measureTypeset,
  renderStrokes,
  typesetFont,
  type Box,
  type Stroke,
} from '@inkdown/ink';
import {
  columnSteps,
  describePoints,
  explainSteps,
  fitLine,
  fitQuadratic,
  formatLayout,
  formatLexemes,
  formatNumber,
  hasStructure,
  interpret,
  interpretSystem,
  isTrigFn,
  lineRelation,
  xLineRelation,
  normalizeLexeme,
  parse,
  parseLayout,
  parseRelation,
  quadraticRelation,
  readBinding,
  varsIn,
  type Expr,
  type Interpretation,
  type LayoutNode,
  type Relation,
  type TrigUnit,
} from '@inkdown/core';
import { analyzePage, applyEdits, createRegistry, insertAt, pruneRowEdits, removeAt, replaceAt, setTuning, slotsOf, textsOf } from '@inkdown/recognizer';
import type { RecognizedLine, RecognizedToken, Recognizer, RowEdit, TokenEdits } from '@inkdown/recognizer';
import {
  BLOCKS,
  BLOCK_LABELS,
  BLOCK_ORDER,
  PEN_COLORS,
  CUT_MID_MAX,
  CUT_MID_MIN,
  PEN_RATIO_MAX,
  PEN_RATIO_MIN,
  PEN_RATIO_STEP,
  SCORE_FLOOR_MAX,
  SCORE_FLOOR_MIN,
  TOP_K_CHOICES,
  clampPenRatio,
  loadSettings,
  loadUsage,
  penRatioLabel,
  saveSettings,
  saveUsage,
  type BlockId,
  type RenderMode,
  type Usage,
} from './settings';
import { buildRecognizer, setScoreFloor } from './accept';
import { createGuide, guideSeen } from './guide';
import { onSplashDone } from './splash';
import {
  area as boxArea,
  computeProblems as computeProblemsIn,
  contextVars as contextVarsOf,
  firstValues,
  mergeScope,
  mergeVars,
  IN_REGION_THRESHOLD,
  type ProblemView,
  type RegionNode,
} from './problems';
import {
  canHostInference,
  canInstallUpdate,
  inferenceStart,
  inferenceStatus,
  openUrl,
  resourcesDelete,
  resourcesDownload,
  resourcesManifest,
  resourcesStatus,
  startupOptions,
  updateCheck,
  updateInstall,
} from './host';
import { REF_SIZE, fitInk, inkHeight, inkWidth, isFlat, type FitLimits, type InkMetrics } from './overlay';
import { centerOn, toWorld, type Viewport } from './viewport';
import { describePhase as describeInferencePhase } from './inference-state';
import {
  createGraphModule,
  drawGraphModule,
  graphDistance,
  graphHit,
  liesOnRelation,
  toMathPoints,
  type GraphModule,
} from './graph';
import { GeoModel, type GeoSnapshot } from './geo';
import { canInstallInPlace, currentPlatform, formatSize, isNewer, pickDownload } from './update';
import type { InferenceStatus, ResourceStatus, UpdateDownload, UpdateStatus } from './types';
import { Timeline, type TimelineEntry } from './undo';
import { createActionChip } from './popover';
import { createModeHint } from './hint';
import {
  copyAttaches,
  findSourceRow,
  hitNote,
  layoutCopyTokens,
  tokenizeCopy,
  type NoteCopy,
  type NoteMark,
} from './notes';

import arrowBackUp from '@tabler/icons/outline/arrow-back-up.svg?raw';
import arrowForwardUp from '@tabler/icons/outline/arrow-forward-up.svg?raw';
import eraserIcon from '@tabler/icons/outline/eraser.svg?raw';
import settingsIcon from '@tabler/icons/outline/settings.svg?raw';
import pencilIcon from '@tabler/icons/outline/pencil.svg?raw';
import appsIcon from '@tabler/icons/outline/apps.svg?raw';
import closeIcon from '@tabler/icons/outline/x.svg?raw';
import listIcon from '@tabler/icons/outline/list-details.svg?raw';
import cpuIcon from '@tabler/icons/outline/cpu.svg?raw';
import cloudDownloadIcon from '@tabler/icons/outline/cloud-download.svg?raw';
import refreshIcon from '@tabler/icons/outline/refresh.svg?raw';
import alignIcon from '@tabler/icons/outline/align-left.svg?raw';
import paletteIcon from '@tabler/icons/outline/palette.svg?raw';
import pinIcon from '@tabler/icons/outline/pinned.svg?raw';
import pinOffIcon from '@tabler/icons/outline/pinned-off.svg?raw';
import trashIcon from '@tabler/icons/outline/trash.svg?raw';
// 点选用箭头、拖动用手：两个都是手形时，二十一像素下几乎分不出来
import pointerIcon from '@tabler/icons/outline/pointer.svg?raw';
import handMoveIcon from '@tabler/icons/outline/hand-move.svg?raw';
import borderStyleIcon from '@tabler/icons/outline/border-style.svg?raw';
import noteIcon from '@tabler/icons/outline/note.svg?raw';
import chartLineIcon from '@tabler/icons/outline/chart-line.svg?raw';
import rulerIcon from '@tabler/icons/outline/ruler-2.svg?raw';

const LOW_CONFIDENCE = 0.6;
const UNKNOWN_CONFIDENCE = 0.45;
/**
 * 词表里的 LaTeX 标签在详情里怎么显示。
 *
 * 端侧模型的词表是 LaTeX 标签（\sqrt、\times……），
 * 直接摆出来是一串反斜杠，用户看不懂。
 * 这里只映射认得出来的、显示得明白的；其余照原样，
 * 免得把"不知道这是什么"藏起来。
 */
const DISPLAY_SYMBOLS: Record<string, string> = {
  '\\sqrt': '√',
  '\\radicalhook': '√',
  '\\pm': '±',
  '\\leq': '≤',
  '\\geq': '≥',
  '\\neq': '≠',
  '\\lt': '<',
  '\\gt': '>',
  '\\infty': '∞',
  '\\pi': 'π',
  '\\alpha': 'α',
  '\\beta': 'β',
  '\\gamma': 'γ',
  '\\delta': 'δ',
  '\\theta': 'θ',
  '\\lambda': 'λ',
  '\\mu': 'μ',
  '\\sigma': 'σ',
  '\\phi': 'φ',
  '\\Delta': 'Δ',
  '\\prime': '′',
  '\\ldots': '…',
};
/** 停笔多久后开始识别并规整 */
const IDLE_DELAY_MS = 1000;
/** 多久问一次推理服务现在到哪一步了 */
const INFERENCE_POLL_MS = 400;
/** 等推理服务的最长时间：手机上要把六百多兆的权重拷出来，慢的机器要几分钟 */
const INFERENCE_WAIT_MS = 600_000;
/**
 * 未置顶的高频组最多放几个。
 *
 * 工具一共五个：放 4 个才能保证每个工具都够得着，不会因为取消置顶就消失。
 */
const FREQUENT_MAX = 5;
/** 字形比原来写的宽时最多探出多少（一条竖线写成的 1） */
const GLYPH_OVERHANG = 16;
/** 点选工具下，按下到抬起移动不超过这么多像素才算"点一下" */
const TAP_SLOP = 10;
/** 点选的命中区至少这么宽，手指才点得中 */
const TOUCH_MIN = 24;
/** 点选时符号上下各放宽这么多像素：点在符号的顶边或底边不该落空 */
const TAP_MARGIN_Y = 6;
/** 贴合后的字号范围（像素） */
const MIN_GLYPH_SIZE = 10;
const MAX_GLYPH_SIZE = 160;
/** 手动插入的符号与邻居的间距（相对字高） */
const INSERT_GAP_RATIO = 0.12;

const INK_COLOR = '#17202e';
const PRINT_COLOR = '#2A4EC4';
const DANGER_COLOR = '#c0392b';

/** 纸面上的几种模式，互斥 */
type Mode = 'pen' | 'eraser' | 'select' | 'pan' | 'region' | 'note' | 'graph' | 'geo';
type EditAction = 'replace' | 'before' | 'after';

/** 副本拆出来的记号带着副本 id：同一份副本的记号共用一个矩形。 */
interface CopyToken extends RecognizedToken {
  copyId?: string;
}

/** 这一行的记号流：平排的行里可能已经拼进了副本的记号 */
interface NoteLine extends Omit<RecognizedLine, 'tokens'> {
  tokens: CopyToken[];
}

interface LineOutcome {
  /** 套上手动修改之后的符号序列（含借来的副本记号） */
  line: NoteLine;
  /** 识别后端原样给出的结果，改动只发生在 line 上 */
  source: RecognizedLine;
  expression: string;
  result: string;
  /**
   * 真的算不出结果 —— 显示「= ?」。
   *
   * 与「识别得不够自信」是两回事：后者照样给结果，
   * 只是提醒一句可能不准（见 lowConfidence）。
   * 一个符号认错不该把整行的答案吞掉。
   */
  unknown: boolean;
  error?: string;
  /**
   * 出错的那个符号在 token 序列里的下标。
   *
   * 解析不出来时整行不该作废：只有这一个符号看不懂，
   * 其余照常显示，把这一个标出来就够了。
   */
  errorAt?: number;
  /** 拿不到置信度时是空的 */
  minConfidence?: number;
  /**
   * 识别得不够自信：结果照常给，但提示核对一下。
   *
   * 判据是整行最低的那个符号的置信度 —— 但那只是提示，
   * 不是把结果换成「?」的理由。
   */
  lowConfidence?: boolean;
  /** 用户手动改过这一行 */
  edited: boolean;
  /** 结果接在式子右边放不下，落到下一行 */
  resultBelow: boolean;
  /** 保留笔迹模式下式子的字号 */
  keepSize: number;
  /**
   * 这一行不出答案。
   *
   * 竖式里只有最后一行出答案：上面的几行只是这道题的一部分，
   * 每行各出一个数看着像几道题。
   */
  noAnswer?: boolean;
  /**
   * 这一行用到的题区变量。
   *
   * 代值之后式子里看不出原来的变量了，得在这里留个底，
   * 用户才知道那个 1 是哪来的。
   */
  bindings?: Record<string, number[]>;
  /**
   * 这一行定下来的变量值。
   *
   * "x = 3" 定下 x = 3；解出来的方程也定下变量的值 ——
   * 小题区算出来的结果要能往上回流给大题区用。
   */
  defines?: Record<string, number[]>;
}

/** 规整后画在纸面上的一个符号，及其命中区（世界坐标） */
interface Placement {
  signature: string;
  index: number;
  rect: Box;
  text: string;
}

/** 函数图象模块里可回退的部分（撤销一条拟合/解析式用） */
interface GraphSnapshot {
  relation?: Relation;
  label?: string;
  source?: GraphModule['source'];
  freehand?: { x: number; y: number }[];
  rowSignature?: string;
  own?: GraphModule['own'];
}

interface RowView {
  bbox: Box;
  strokes: Stroke[];
  signature: string;
  outcome?: LineOutcome;
}

interface BlockDef {
  id: BlockId;
  title: string;
  icon: string;
  /** 没有子设置的块在 dock 上不显示小三角 */
  hasSettings: boolean;
  /** dock 上的紧凑版子设置 */
  compact: (host: HTMLElement) => void;
  /** 窗口里的完整版子设置 */
  full: (host: HTMLElement) => void;
}

/** 各功能自己登记的键盘动作：Esc 取消、Delete 删除选中。返回 true 表示处理过了。 */
export const escapeHandlers: Array<() => boolean> = [];
export const deleteHandlers: Array<() => boolean> = [];
export function onEscape(fn: () => boolean): void { escapeHandlers.push(fn); }
export function onDelete(fn: () => boolean): void { deleteHandlers.push(fn); }

export function mount(root: HTMLElement): void {
  const sheet = root.querySelector<HTMLElement>('.sheet')!;
  const canvas = root.querySelector<HTMLCanvasElement>('#ink')!;
  const trigLayer = root.querySelector<HTMLElement>('#trig-layer')!;
  const paperHint = root.querySelector<HTMLElement>('#hint')!;
  const statusPill = root.querySelector<HTMLElement>('#status')!;
  const statusText = root.querySelector<HTMLElement>('#status-text')!;
  const badge = root.querySelector<HTMLElement>('#input-badge')!;
  const modelState = root.querySelector<HTMLElement>('#model-state')!;
  const modelFetch = root.querySelector<HTMLButtonElement>('#btn-model-fetch')!;
  const updateState = root.querySelector<HTMLElement>('#update-state')!;
  const splashStatus = document.querySelector<HTMLElement>('#splash-status');
  const settingsPanel = root.querySelector<HTMLElement>('#settings-panel')!;
  const settingsClose = root.querySelector<HTMLButtonElement>('#btn-settings-close')!;
  const settingsBody = root.querySelector<HTMLElement>('#settings-body')!;
  const toolbox = root.querySelector<HTMLElement>('#toolbox')!;
  const toolboxClose = root.querySelector<HTMLButtonElement>('#btn-toolbox-close')!;
  const toolboxGrid = root.querySelector<HTMLElement>('#toolbox-grid')!;
  const toolbar = root.querySelector<HTMLElement>('#toolbar')!;
  const dockPinned = root.querySelector<HTMLElement>('#dock-pinned')!;
  const dockFrequent = document.querySelector<HTMLElement>('#dock-frequent')!;
  const sepPinned = root.querySelector<HTMLElement>('#tool-sep-pinned')!;
  const sepFrequent = root.querySelector<HTMLElement>('#tool-sep-frequent')!;
  const toolboxBtn = root.querySelector<HTMLButtonElement>('#btn-toolbox')!;
  const settingsBtn = root.querySelector<HTMLButtonElement>('#btn-settings')!;
  const helpBtn = root.querySelector<HTMLButtonElement>('#btn-help')!;
  const toolPop = root.querySelector<HTMLElement>('#tool-pop')!;
  const toolPopBody = root.querySelector<HTMLElement>('#tool-pop-body')!;
  /** 初次上手的引导：顶栏的问号随时能再叫回来 */
  const guide = createGuide(root);
  /** 当前模式怎么用的提示条（顶栏下方） */
  const modeHint = createModeHint(sheet);
  /** 选中对象旁的小按钮条（注释、图象模块、几何点/线段用） */
  const chip = createActionChip(sheet);

  const ctx = canvas.getContext('2d')!;
  /**
   * 多模态后端要用的地址。
   *
   * 桌面端的推理服务由应用自己拉起，端口每次运行都可能不同，
   * 所以地址等推理服务起来之后才知道，这里给的是个函数。
   */
  let vlmEndpoint = '/vlm/chat/completions';
  /**
   * 本机推理服务是不是已经就绪。
   *
   * 桌面壳与移动壳都由应用自己拉起服务，起来之前多模态后端用不了，
   * 这时别把它放进识别链路，免得整条链子卡在它身上。
   * 浏览器里不知道本机有没有起服务，先当作有，坏了由级联兜底。
   */
  let vlmReady = !canHostInference();
  /** 这台设备上有没有装小模型。移动端没打包模型时为假。 */
  let vlmModelPresent = true;
  /** 本地推理服务起不来的原因，顶栏放不下，细节放设置里 */
  let inferenceError = '';
  /** 运行时资源（模型权重、推理运行库）的状态 */
  let resourceStatus: ResourceStatus | null = null;
  /** 更新检测的结果 */
  let updateStatus: UpdateStatus | null = null;
  const registry = createRegistry({ vlmEndpoint: () => vlmEndpoint });
  const settings = loadSettings();

  /**
   * 把设置里与识别有关的那几个值推到识别层。
   *
   * 识别层的旋钮集中在 `recognizer` 的 `tuning.ts`（一处 ✓），
   * 复核门槛是应用层的事（`accept.ts` ✓）。
   * 改了要重建识别器：旋钮是在建后端时读进去的。
   */
  function applyRecognitionTuning(): void {
    setTuning({ cutMid: settings.cutMid, topK: settings.topK });
    setScoreFloor(settings.scoreFloor);
  }
  applyRecognitionTuning();
  const usage: Usage = loadUsage();
  const detailNote = document.createElement('p');
  detailNote.className = 'field-note';

  /** 画布当前的平移量：屏幕坐标 = 世界坐标 + view */
  const view: Viewport = { x: 0, y: 0 };
  /** 当前模式：笔、橡皮、点选、拖动四者互斥 */
  let mode: Mode = 'pen';
  /**
   * 用户框出来的题区（世界坐标）。
   *
   * 框里的行是一道题，框外同一竖带里的行是上下文 ——
   * 上下文里的等式（比如 x = 3）给题里的式子提供变量的值。
   * 框、改分行的操作与笔画共用一条时间线（见 `timeline`）。
   */
  const regions: Box[] = [];
  /** 正在拖的框（也可能是并/拆行的拖线手势） */
  let regionDrag: { id: number; x0: number; y0: number; x1: number; y1: number } | null = null;
  /**
   * 手动改分行的操作（并/拆）。
   *
   * 自动分行把两个式子并成一行、或把一个式子切成了两行时，用户在框选模式下拖一条线纠正。
   * 操作本身交给 `analyzePage` 套到自动分行的结果上（分行只有那一处实现）。
   */
  let rowEdits: RowEdit[] = [];
  /** 注释：圈 / 划线标记与箭头副本 */
  const noteMarks: NoteMark[] = [];
  const noteCopies: NoteCopy[] = [];
  /** 圈/划线选中了结果、等着画箭头时的"要复制的文字" */
  let pendingNote: { markId: string; text: string; rect: Box } | null = null;
  /** 注释模式下选中的标记或副本（点一下选中，弹删除按钮） */
  let selectedNote: { kind: 'mark' | 'copy'; id: string } | null = null;
  let noteSeq = 0;
  /** 注释模式下正在拖的手势 */
  let noteDrag: { id: number; points: { x: number; y: number }[] } | null = null;
  /** 上一次画出来的结果文字位置（注释圈选靠它认圈到了什么） */
  let resultRects: { signature: string; text: string; rect: Box }[] = [];
  /** 每一行挂着的副本与拆好的记号，与已挂上的副本 id */
  const rowCopies = new Map<string, { copy: NoteCopy; tokens: string[] }[]>();
  const attachedCopyIds = new Set<string>();
  /** 函数图象模块：坐标轴与曲线 */
  const graphs: GraphModule[] = [];
  let graphSeq = 0;
  /** 函数模式下正在拖的手势 */
  let graphDrag: { id: number; points: { x: number; y: number }[] } | null = null;
  /** 十字的第一笔（等第二笔交叉成坐标轴） */
  let pendingGraphAxis: { a: { x: number; y: number }; b: { x: number; y: number }; horizontal: boolean } | null = null;
  /** 看不懂的曲线，等用户挑「二次函数 / 其他函数」 */
  let pendingGraphChoice: { moduleId: string; points: { x: number; y: number }[] } | null = null;
  /** 选中的坐标轴模块（Delete / 弹出条里的「删除」删它） */
  let selectedGraphId: string | null = null;
  /** 几何图元：点与线段 */
  const geo = new GeoModel();
  /** 选中的点或线段：在旁边弹「移动 / 删除」 */
  let selectedGeo: { kind: 'point' | 'segment'; id: string } | null = null;
  /** 点过「移动」之后，下一次拖动移动的是这个点 */
  let geoMoving: string | null = null;
  /** 几何模式下正在拖的手势（连线或移动点） */
  let geoDrag: {
    id: number;
    fromId: string | null;
    segmentId: string | null;
    start: { x: number; y: number };
    points: { x: number; y: number }[];
    /** 正在移动的点 id；空表示连线手势 */
    moving: string | null;
    /** 移动开始前的快照：落点无效要退回原位 */
    movingBefore?: GeoSnapshot;
    /** 按下的位置相对被移动点的偏移，拖动时点不跳 */
    movingOffset: { x: number; y: number };
  } | null = null;
  let strokes: Stroke[] = [];
  /** 最近一次识别完时的笔迹数：E2E 靠它判断"结果是不是当前的" */
  let recognizedCount = 0;
  /**
   * 调试用的 data-* 只在自动化（Playwright 下 navigator.webdriver 为真）里写。
   *
   * 生产环境里每帧改 DOM 没有意义，还会让页面看起来一直在变。
   */
  function publishDebug(): void {
    if (!navigator.webdriver) return;
    root.dataset.strokes = String(strokes.length);
    root.dataset.recognized = String(recognizedCount);
    // 注释圈选靠它认圈到了哪个结果：E2E 也拿它定位结果文字
    root.dataset.results = JSON.stringify(
      resultRects.map((r) => ({
        text: r.text,
        x: Math.round(r.rect.x),
        y: Math.round(r.rect.y),
        w: Math.round(r.rect.w),
        h: Math.round(r.rect.h),
      })),
    );
    // 注释的标记与副本：E2E 断言副本单独画了、擦掉原行后跟着没了
    root.dataset.notes = JSON.stringify({
      marks: noteMarks.map((m) => ({ id: m.id, kind: m.kind, text: m.text })),
      copies: noteCopies.map((c) => ({
        id: c.id,
        markId: c.markId,
        text: c.text,
        x: Math.round(c.rect.x),
        y: Math.round(c.rect.y),
        w: Math.round(c.rect.w),
        h: Math.round(c.rect.h),
        attached: attachedCopyIds.has(c.id),
      })),
      pending: pendingNote !== null,
      selected: selectedNote,
    });
    root.dataset.graphs = JSON.stringify(
      graphs.map((m) => ({
        id: m.id,
        label: m.label ?? '',
        source: m.source ?? '',
        relation: !!m.relation,
        freehand: !!m.freehand,
        x: Math.round(m.origin.x),
        y: Math.round(m.origin.y),
        bx: Math.round(m.box.x),
        by: Math.round(m.box.y),
        bw: Math.round(m.box.w),
        bh: Math.round(m.box.h),
      })),
    );
    root.dataset.geo = JSON.stringify({
      points: geo.points.length,
      segments: geo.segments.length,
      pointList: geo.points.map((p) => [Math.round(p.x), Math.round(p.y)]),
      segmentList: geo.segments.map((s) => [s.from, s.to]),
    });
  }
  let active: Stroke | null = null;
  let frame = 0;
  let timer = 0;
  let recognizer: Recognizer | null = null;
  /** 最近一次识别结果：题区变了要按新的划分重算，识别本身不用重跑 */
  let lastResult: { lines: RecognizedLine[] } | null = null;
  let recognizing = false;
  /**
   * 还有一次识别没做。
   *
   * 识别是异步的，用户可能在上一次还没算完时又写了新的一笔。
   * 直接丢掉这次请求，纸面上就会留着上一次的结果 —— 看着像算完了，其实是旧的。
   */
  let recognizePending = false;
  let lastElapsed = 0;
  /** 复核没跑成时的说明，没有则为空 */
  let reviewNote: string | null = null;
  /** 当前展开的块（dock 浮层），null 表示没有展开 */
  let openBlock: BlockId | null = null;
  /** 手动修改：行的笔画签名 → 修改内容 */
  const tokenEdits = new Map<string, TokenEdits>();
  /**
   * 三角函数按什么单位算：弧度（默认）或角度。
   *
   * 每行各自记着，按行的笔画签名存 —— 函数旁的小按钮一键切换。
   */
  const trigUnits = new Map<string, TrigUnit>();
  /** 三角函数旁切换单位的按钮（按 行签名:符号下标 复用） */
  const trigButtons = new Map<string, HTMLButtonElement>();
  /** 点选工具当前选中的符号 */
  let selection: { signature: string; index: number } | null = null;
  /** 上一次绘制时各个符号落在纸面上的位置，点选靠它命中 */
  let placements: Placement[] = [];

  /**
   * 识别结果按"参与识别的笔画集合"缓存。
   * 用户继续写，这一行的笔画集合就变了，缓存自然失效，笔迹重新显示为手写；
   * 只有同一批笔画才复用已有结果，实现"写什么换什么"。
   */
  const outcomeCache = new Map<string, LineOutcome>();
  /** 识别详情要显示在哪些地方（dock 紧凑版与窗口版） */
  const detailHosts = new Set<HTMLElement>();
  /** 各块的紧凑版与完整版挂在哪些容器上 */
  const bodyHosts = new Map<BlockId, Set<HTMLElement>>();
  const bodyHostsFull = new Map<BlockId, Set<HTMLElement>>();

  const capture = new InkCapture(canvas, {
    isErasing: () => mode === 'eraser',
    enabled: () => mode === 'pen' || mode === 'eraser',
    offset: () => view,
    strokeRatio: () => settings.penRatio,
    onActiveStroke: (stroke) => {
      active = stroke;
      draw();
    },
    onChange: (next) => {
      strokes = next;
      active = null;
      paperHint.hidden = next.length > 0;
      // 笔迹变了，引用的行可能没了：改分行的操作跟着作废
      rowEdits = pruneRowEdits(analyzePage(strokes), rowEdits);
      // 这一步是新写的/新擦的/清空的就记进时间线；
      // 回放撤销/重做时采集层的变化不算新操作，不然重做会被再记一遍
      if (!stepping && capture.historySize > seenHistory) timeline.push(strokeEntry());
      seenHistory = capture.historySize;
      updateButtons();
      publishDebug();
      draw();
      scheduleRecognize();
    },
    onStrokeEnd: (stroke) => {
      badge.hidden = false;
      badge.textContent = stroke.source === 'pen' ? '手写笔' : stroke.source === 'touch' ? '手指' : '鼠标';
    },
  });
  capture.attach();

  /**
   * 撤销/重做的时间线：笔迹与题区、改分行等界面操作按发生的先后排在一起。
   */
  const timeline = new Timeline();
  /** 采集层撤销栈上一次见到的长度 */
  let seenHistory = capture.historySize;
  /** 正在回放时间线里的一步：采集层此时的变化不算新操作 */
  let stepping = false;
  const strokeEntry = (): TimelineEntry => ({
    label: '笔迹',
    undo: () => { capture.undo(); },
    redo: () => { capture.redo(); },
  });
  publishDebug();

  function updateButtons(): void {
    const undo = toolbar.querySelector<HTMLButtonElement>('[data-block="undo"]');
    if (undo) undo.disabled = !timeline.canUndo;
    const redo = toolbar.querySelector<HTMLButtonElement>('[data-block="redo"]');
    if (redo) redo.disabled = !timeline.canRedo;
  }
  updateButtons();

  /** 各模式的提示条文案：对应的功能落地时自己填。 */
  function noteHint(): string | null {
    return pendingNote
      ? '在空白处画一条箭头，把结果抄过去（点一下空白取消）'
      : '圈住一个结果，再画箭头把结果抄到别处；点标记或副本可以删除';
  }
  function graphHint(): string | null {
    if (pendingGraphAxis) return '再画一条垂直的线，十字的交点就是原点（点一下空白取消）';
    return '画一横一竖两条线呼出坐标轴；在坐标轴里画线会校准成函数；点坐标轴可以删除';
  }
  function geoHint(): string | null {
    if (mode !== 'geo') return null;
    return geoMoving
      ? '拖动这个点到新的位置（Esc 取消）'
      : '点一下空白放一个点；从一个点拖到另一个点连成线段；点一点或线段可以移动、删除';
  }
  function refreshHint(): void {
    modeHint.set(mode === 'note' ? noteHint() : mode === 'graph' ? graphHint() : mode === 'geo' ? geoHint() : null);
  }

  function cancelScheduledRecognize(): void {
    window.clearTimeout(timer);
  }

  /**
   * 回放时间线里的一步。
   *
   * 采集层的撤销/重做也会触发 onChange，那一次不算"新写了一笔" ——
   * 所以回放期间用 stepping 挡住，否则重做会把刚取回来的那一步又记一遍，
   * 重做栈还跟着被清空。
   */
  function replay(entry: TimelineEntry, forward: boolean): void {
    stepping = true;
    try {
      if (forward) entry.redo();
      else entry.undo();
    } finally {
      stepping = false;
    }
    afterStep(entry);
  }

  function stepBack(): void {
    const e = timeline.undo();
    if (!e) return;
    replay(e, false);
  }

  function stepForward(): void {
    const e = timeline.redo();
    if (!e) return;
    replay(e, true);
  }

  function afterStep(e: TimelineEntry): void {
    // 必须同步重画：以前撤销后立刻读界面状态会读到上一帧
    refreshGraphRelations();
    syncGraphChip();
    flushDraw();
    renderDetails(computeRows());
    updateButtons();
    if (e.recognize) {
      cancelScheduledRecognize();
      void recognize();
    }
  }

  // ---------- 行划分 ----------

  /** 副本矩形的高 / 字号：和单独画副本时的度量保持一致 */
  const COPY_HEIGHT_RATIO = 1.15;

  /** 一份副本的字号从它自己的矩形高推出来。 */
  function copyFontSize(rect: Box): number {
    return clamp(rect.h / COPY_HEIGHT_RATIO, 14, 64);
  }

  /** 副本文字的基线：矩形上缘往下一个字高。 */
  function copyBaseline(rect: Box): number {
    return rect.y + copyFontSize(rect);
  }

  /** 按当前副本字号与可用宽度重新量一份副本的矩形（文字变了之后用）。 */
  function layoutCopyRect(text: string, left: number, baseline: number, preferred: number): Box {
    const visibleRight = paperWidth() - view.x - 14;
    const size = fitTypesetSize(ctx, text, preferred, Math.max(48, visibleRight - left), { weight: 700 });
    const w = Math.max(1, measureTypeset(ctx, text, size, { weight: 700 }));
    return { x: left, y: baseline - size, w, h: size * COPY_HEIGHT_RATIO };
  }

  /** 本地坐标下的两条矩形相交面积。 */
  function intersectionArea(a: Box, b: Box): number {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? w * h : 0;
  }

  /** 按行签名找识别结果里的那一行（还没识别时为 undefined）。 */
  function findLine(row: RowView): RecognizedLine | undefined {
    // 行签名就是识别结果的 id —— 对不上再退回按包围盒重叠找
    const byId = lastResult?.lines.find((l) => l.id === row.signature);
    return byId ?? lastResult?.lines.find((l) => overlap(l.bbox, row.bbox) > 0.25);
  }

  /** 函数图象模块的当前状态快照（可回退的部分） */
  function snapshotGraph(m: GraphModule): GraphSnapshot {
    return {
      relation: m.relation,
      label: m.label,
      source: m.source,
      freehand: m.freehand ? m.freehand.slice() : undefined,
      rowSignature: m.rowSignature,
      own: m.own ? { ...m.own, freehand: m.own.freehand?.slice() } : undefined,
    };
  }

  function applyGraphSnapshot(m: GraphModule, snap: GraphSnapshot): void {
    delete m.relation;
    delete m.label;
    delete m.source;
    delete m.freehand;
    delete m.rowSignature;
    delete m.own;
    Object.assign(m, snap);
    if (snap.own) m.own = { ...snap.own, freehand: snap.own.freehand?.slice() };
  }

  function computeRows(): RowView[] {
    // 分行用识别层那一份（`analyzePage`）：界面与后端看到的是同一批行，
    // 结果按行签名对回纸面，不再靠包围盒重叠去猜是哪一行。
    // 用户手动并/拆行的操作也交给它套上。
    const rows = analyzePage(strokes, rowEdits);
    rowCopies.clear();
    attachedCopyIds.clear();
    if (rows.length === 0) {
      const sig = signatureOf(strokes);
      return [{ bbox: strokesBox(), strokes: strokes.slice(), signature: sig, outcome: outcomeCache.get(sig) }];
    }
    // 副本只有当这一行是平排的、文本切得出记号、位置也贴得上时才参与计算；
    // 不满足的照旧单独画，不往式子里塞
    const lines = new Map<string, RecognizedLine>();
    for (const row of rows) {
      const line = findLine({ bbox: row.box, strokes: row.strokes, signature: row.id });
      if (line) lines.set(row.id, line);
    }
    for (const copy of noteCopies) {
      const tokens = tokenizeCopy(copy.text);
      if (!tokens) continue;
      let best: (typeof rows)[number] | undefined;
      let bestOverlap = 0;
      for (const row of rows) {
        if (!copyAttaches(copy.rect, row.box)) continue;
        const line = lines.get(row.id);
        if (!line || (line.layout && hasStructure(line.layout))) continue;
        const overlapY = Math.min(copy.rect.y + copy.rect.h, row.box.y + row.box.h)
          - Math.max(copy.rect.y, row.box.y);
        if (!best || overlapY > bestOverlap) {
          best = row;
          bestOverlap = overlapY;
        }
      }
      if (!best) continue;
      const list = rowCopies.get(best.id) ?? [];
      list.push({ copy, tokens });
      rowCopies.set(best.id, list);
      attachedCopyIds.add(copy.id);
    }
    for (const list of rowCopies.values()) list.sort((a, b) => a.copy.rect.x - b.copy.rect.x);
    return rows.map((row) => {
      const view: RowView = { bbox: row.box, strokes: row.strokes, signature: row.id, outcome: undefined };
      const cached = outcomeCache.get(row.id);
      if (cached && active && overlap(strokeBounds(active), row.box) > 0.05) return view;
      view.outcome = cached;
      return view;
    });
  }

  function signatureOf(list: readonly Stroke[]): string {
    return list.map((s) => s.id).join('|');
  }

  function strokeBounds(s: Stroke): Box {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of s.points) {
      minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
    }
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }

  function strokesBox(): Box {
    if (strokes.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
    const b = strokeBounds(strokes[0]!);
    for (const s of strokes) {
      const o = strokeBounds(s);
      b.x = Math.min(b.x, o.x); b.y = Math.min(b.y, o.y);
      b.w = Math.max(b.x + b.w, o.x + o.w) - b.x;
      b.h = Math.max(b.y + b.h, o.y + o.h) - b.y;
    }
    return b;
  }

  /**
   * 两个包围盒的重叠比例（相对面积较小的那个）。
   *
   * 完全水平或垂直的笔画面积为 0：给退化的那一维垫 1 像素再算，
   * 否则一条笔直的横线或竖线永远判成"和谁都不重叠"，识别结果对不回纸面。
   */
  function overlap(a: Box, b: Box): number {
    const pa = padDegenerate(a);
    const pb = padDegenerate(b);
    const ix = Math.max(0, Math.min(pa.x + pa.w, pb.x + pb.w) - Math.max(pa.x, pb.x));
    const iy = Math.max(0, Math.min(pa.y + pa.h, pb.y + pb.h) - Math.max(pa.y, pb.y));
    const inter = ix * iy;
    const smaller = Math.min(pa.w * pa.h, pb.w * pb.h);
    return smaller === 0 ? 0 : inter / smaller;
  }

  function padDegenerate(box: Box): Box {
    if (box.w > 0 && box.h > 0) return box;
    const dx = box.w > 0 ? 0 : 1;
    const dy = box.h > 0 ? 0 : 1;
    return { x: box.x - dx, y: box.y - dy, w: Math.max(box.w, 2 * dx), h: Math.max(box.h, 2 * dy) };
  }

  // ---------- 绘制 ----------

  function paperWidth(): number {
    return canvas.getBoundingClientRect().width;
  }

  function lineHeight(): number {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--line-height');
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) ? parsed : 46;
  }

  function draw(): void {
    if (frame) return;
    frame = requestAnimationFrame(paint);
  }

  /**
   * 立刻把待画的那一帧画出来。
   *
   * 落位（每个符号在纸面上的矩形）是画的时候才算出来的，
   * 命中判定必须用最新的落位 —— 等下一帧就晚了：
   * 用户刚改完一个符号就点下一个，命中的还是改之前的那个。
   */
  function flushDraw(): void {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    paint();
  }

  function paint(): void {
    frame = 0;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
    // 纸面是无限画布：笔迹存的是世界坐标，画的时候整体平移
    ctx.translate(view.x, view.y);
    placements = [];
    resultRects = [];

    const rows = computeRows();
    const ref = referenceHeight(strokes);
    // 正在画的这一笔：按它落下之后的字高算宽度，
    // 不然抬笔前是一根细线、抬笔后才变粗，看着像粗细滑块没生效
    const activeRef = active ? Math.max(ref, referenceHeight([active])) : ref;
    if (settings.renderMode === 'replace') {
      for (const row of rows) {
        if (row.outcome) drawTypesetInPlace(row, row.outcome);
        else renderStrokes(ctx, row.strokes, { color: settings.penColor, referenceHeight: ref });
      }
    } else {
      renderStrokes(ctx, strokes, { color: settings.penColor, referenceHeight: ref });
      for (const row of rows) {
        if (row.outcome) drawTypesetBelow(row, row.outcome);
      }
    }

    drawRegions();
    drawGraphs();
    drawGeo();
    drawNotes();
    if (active && mode === 'pen') renderStrokes(ctx, [active], { color: settings.penColor, referenceHeight: activeRef });
    if (mode === 'eraser') drawEraserCursor();
    drawSelection();
    syncTrigToggles();
    publishDebug();
  }

  /** 函数层：坐标轴模块、曲线与手势预览。只画，不改状态。 */
  function drawGraphs(): void {
    ctx.save();
    for (const m of graphs) {
      drawGraphModule(ctx, m, {
        axis: '#8a94a3',
        curve: PRINT_COLOR,
        label: PRINT_COLOR,
        view,
        active: mode === 'graph',
        selected: m.id === selectedGraphId,
      });
    }
    ctx.setLineDash([6, 5]);
    ctx.strokeStyle = PRINT_COLOR;
    ctx.lineWidth = 1.5;
    if (pendingGraphAxis) {
      ctx.beginPath();
      ctx.moveTo(pendingGraphAxis.a.x, pendingGraphAxis.a.y);
      ctx.lineTo(pendingGraphAxis.b.x, pendingGraphAxis.b.y);
      ctx.stroke();
    }
    if (graphDrag && graphDrag.points.length > 1) {
      ctx.beginPath();
      graphDrag.points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
    }
    ctx.restore();
  }

  /** 解析式挂到模块上的最大矩形距离 */
  const GRAPH_BIND_DISTANCE = 140;

  /**
   * 把纸面上手写的解析式挂到最近的函数图象模块上。
   *
   * 状态更新只在这里做，不在绘制里：识别结果出来、题区重算、新建模块、
   * 撤销/重做之后调用。解析式与用户自己画的曲线分两层：
   * 绑定解析式时先把当前显示的曲线存进 `own`，那一行没了就恢复 `own`。
   */
  function refreshGraphRelations(): void {
    if (graphs.length === 0) return;
    const rows = computeRows();
    const live = new Set(rows.map((r) => r.signature));
    for (const m of graphs) {
      if (m.source === 'relation' && m.rowSignature && !live.has(m.rowSignature)) restoreOwn(m);
    }
    const relations: { signature: string; rel: Relation; text: string; bbox: Box }[] = [];
    for (const row of rows) {
      const line = findLine(row);
      if (!line) continue;
      const parsed = parsedOfLine(line);
      if (!parsed.ok) continue;
      const rel = parseRelation(parsed.value);
      if (!rel) continue;
      // 右边没有变量的（x = 3、y = 2）更像是给变量赋值，不是解析式：别挂到坐标轴上。
      // 想画竖线 x = 3，手画一条竖线就会校准成 x = c。
      if (varsIn(rel.expr).length === 0) continue;
      const structured = line.layout && hasStructure(line.layout);
      const text = structured ? formatLayout(line.layout!) : formatLexemes(line.tokens);
      relations.push({ signature: row.signature, rel, text, bbox: row.bbox });
    }
    if (relations.length === 0) return;

    // 已经绑着、而且那一行还在的模块：保持绑定，不被别的行抢走
    const boundModules = new Set<GraphModule>();
    const boundRows = new Set<string>();
    for (const m of graphs) {
      if (m.source !== 'relation' || !m.rowSignature) continue;
      const match = relations.find((r) => r.signature === m.rowSignature);
      if (!match) continue;
      bindRelation(m, match.rel, match.text, match.signature);
      boundModules.add(m);
      boundRows.add(match.signature);
    }

    // 其余解析式行：各找最近的空闲模块，多个行争同一个模块时近的那一行胜出
    const candidates: { r: (typeof relations)[number]; m: GraphModule; d: number }[] = [];
    for (const r of relations) {
      if (boundRows.has(r.signature)) continue;
      const m = nearestGraph(r.bbox, boundModules);
      if (!m) continue;
      candidates.push({ r, m, d: graphDistance(m, r.bbox) });
    }
    candidates.sort((a, b) => a.d - b.d);
    for (const { m, r } of candidates) {
      if (boundModules.has(m) || boundRows.has(r.signature)) continue;
      bindRelation(m, r.rel, r.text, r.signature);
      boundModules.add(m);
      boundRows.add(r.signature);
    }
  }

  /** 绑定解析式：当前显示的不是解析式就先存进 `own`，免得手画的曲线被悄悄覆盖 */
  function bindRelation(m: GraphModule, rel: Relation, label: string, rowSignature: string): void {
    if (m.source && m.source !== 'relation' && (m.relation || m.freehand)) {
      m.own = {
        ...(m.relation ? { relation: m.relation } : {}),
        label: m.label ?? '',
        source: m.source,
        ...(m.freehand ? { freehand: m.freehand.slice() } : {}),
      };
    }
    m.relation = rel;
    m.label = label;
    m.source = 'relation';
    m.rowSignature = rowSignature;
    delete m.freehand;
  }

  /** 解析式那一行没了：恢复用户自己的曲线（没有就清空） */
  function restoreOwn(m: GraphModule): void {
    const own = m.own;
    delete m.relation;
    delete m.label;
    delete m.source;
    delete m.freehand;
    delete m.rowSignature;
    delete m.own;
    if (!own) return;
    if (own.relation) m.relation = own.relation;
    m.label = own.label;
    m.source = own.source;
    if (own.freehand) m.freehand = own.freehand.slice();
  }

  /** 离一行最近、且不太远的函数图象模块（矩形距离 ≤ 140）。 */
  function nearestGraph(box: Box, exclude?: ReadonlySet<GraphModule>): GraphModule | undefined {
    let best: GraphModule | undefined;
    let bestDist = GRAPH_BIND_DISTANCE + 1;
    for (const m of graphs) {
      if (exclude?.has(m)) continue;
      const d = graphDistance(m, box);
      if (d <= GRAPH_BIND_DISTANCE && d < bestDist) { bestDist = d; best = m; }
    }
    return best;
  }

  /** 选中模块或待选曲线时，在它旁边弹操作条（选择 / 删除）。 */
  function syncGraphChip(): void {
    if (mode !== 'graph') {
      chip.hide();
      return;
    }
    if (pendingGraphChoice) {
      const m = graphs.find((x) => x.id === pendingGraphChoice!.moduleId);
      if (m) {
        chip.show(
          m.box,
          [
            { id: 'quadratic', label: '二次函数', onClick: () => applyGraphChoice('quadratic') },
            { id: 'other', label: '其他函数', onClick: () => applyGraphChoice('other') },
          ],
          view,
        );
        return;
      }
      pendingGraphChoice = null;
    }
    const selected = selectedGraphId ? graphs.find((m) => m.id === selectedGraphId) : undefined;
    if (selected) {
      chip.show(
        selected.box,
        [{ id: 'delete', label: '删除', danger: true, onClick: () => deleteGraph(selected.id) }],
        view,
      );
      return;
    }
    selectedGraphId = null;
    chip.hide();
  }

  /** 删除一个坐标轴模块（可以撤销）。 */
  function deleteGraph(id: string): void {
    const at = graphs.findIndex((m) => m.id === id);
    if (at < 0) return;
    const module = graphs[at]!;
    graphs.splice(at, 1);
    if (selectedGraphId === id) selectedGraphId = null;
    if (pendingGraphChoice?.moduleId === id) pendingGraphChoice = null;
    timeline.push({
      label: '删除坐标轴',
      undo: () => {
        if (!graphs.includes(module)) graphs.splice(Math.min(at, graphs.length), 0, module);
      },
      redo: () => {
        const i = graphs.indexOf(module);
        if (i >= 0) graphs.splice(i, 1);
        if (selectedGraphId === id) selectedGraphId = null;
        if (pendingGraphChoice?.moduleId === id) pendingGraphChoice = null;
      },
    });
    updateButtons();
    syncGraphChip();
    draw();
    flushDraw();
    setStatus('坐标轴已删除', 'done');
  }

  /** 用户挑了「二次函数」或「其他函数」。 */
  function applyGraphChoice(choice: 'quadratic' | 'other'): void {
    const pending = pendingGraphChoice;
    if (!pending) return;
    const module = graphs.find((m) => m.id === pending.moduleId);
    pendingGraphChoice = null;
    syncGraphChip();
    if (!module) {
      draw();
      flushDraw();
      return;
    }
    const before = snapshotGraph(module);
    let rmsNote = '';
    if (choice === 'quadratic') {
      const math = toMathPoints(module, pending.points);
      const fit = fitQuadratic(math);
      if (!fit) {
        setStatus('这条曲线拟合不出二次函数，换个画法试试', 'warn');
        draw();
        flushDraw();
        return;
      }
      const ys = math.map((p) => p.y);
      const ySpan = Math.max(...ys) - Math.min(...ys);
      if (fit.rms > ySpan * 0.12) rmsNote = '这条曲线不太像二次函数，可以选「其他函数」保留原样';
      const { relation, label } = quadraticRelation(fit.a, fit.b, fit.c);
      module.relation = relation;
      module.label = label;
      module.source = 'fit-quadratic';
      delete module.freehand;
      delete module.rowSignature;
      delete module.own;
    } else {
      module.freehand = pending.points.slice();
      module.label = '其他函数';
      module.source = 'free';
      delete module.relation;
      delete module.rowSignature;
      delete module.own;
    }
    const after = snapshotGraph(module);
    timeline.push({
      label: '校准曲线',
      undo: () => applyGraphSnapshot(module, before),
      redo: () => applyGraphSnapshot(module, after),
    });
    updateButtons();
    draw();
    flushDraw();
    if (choice === 'quadratic') {
      const text = `已校准成二次函数 ${module.label ?? ''}`;
      setStatus(rmsNote ? `${text}（${rmsNote}）` : text, rmsNote ? 'warn' : 'done');
    } else setStatus('已保留这条曲线', 'done');
  }

  /**
   * 几何命中半径：跟着字高走，写大字时不用点得那么准。
   * 没有笔迹时没有字高可依，取 24px。
   */
  function geoRadius(): number {
    if (!strokes.length) return 24;
    return clamp(referenceHeight(strokes) * 0.4, 22, 40);
  }

  /** 选中对象的包围盒（世界坐标）：小按钮条贴在它旁边。 */
  function geoChipAnchor(): Box | null {
    const sel = selectedGeo;
    if (!sel) return null;
    if (sel.kind === 'point') {
      const p = geo.points.find((item) => item.id === sel.id);
      if (!p) return null;
      return { x: p.x - 10, y: p.y - 10, w: 20, h: 20 };
    }
    const seg = geo.segments.find((item) => item.id === sel.id);
    if (!seg) return null;
    const a = geo.points.find((p) => p.id === seg.from);
    const b = geo.points.find((p) => p.id === seg.to);
    if (!a || !b) return null;
    return {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      w: Math.abs(a.x - b.x),
      h: Math.abs(a.y - b.y),
    };
  }

  /** 按当前选中状态显示或收起小按钮条。 */
  function syncGeoChip(): void {
    if (mode !== 'geo' || geoMoving || !selectedGeo) {
      chip.hide();
      return;
    }
    const anchor = geoChipAnchor();
    if (!anchor || !selectedGeo) {
      chip.hide();
      return;
    }
    const sel = selectedGeo;
    if (sel.kind === 'point') {
      chip.show(
        anchor,
        [
          { id: 'move', label: '移动', onClick: () => beginGeoMove(sel.id) },
          { id: 'delete', label: '删除', danger: true, onClick: () => deleteGeoPoint(sel.id) },
        ],
        view,
      );
    } else {
      chip.show(anchor, [{ id: 'delete', label: '删除', danger: true, onClick: () => deleteGeoSegment(sel.id) }], view);
    }
  }

  function clearGeoSelection(): void {
    if (!selectedGeo) return;
    selectedGeo = null;
    chip.hide();
    draw();
  }

  /** 撤销/重做几何操作后，把选中与提示对齐到恢复后的图元。 */
  function reconcileGeoUi(): void {
    if (geoMoving && !geo.points.some((p) => p.id === geoMoving)) geoMoving = null;
    if (selectedGeo) {
      const sel = selectedGeo;
      const stale = sel.kind === 'point'
        ? !geo.points.some((p) => p.id === sel.id)
        : !geo.segments.some((s) => s.id === sel.id);
      if (stale) selectedGeo = null;
    }
    syncGeoChip();
    refreshHint();
  }

  /**
   * 改过几何图元后记一步时间线（快照前后对比），并重画。
   * 增删、移动、清空都走这里，撤销/重做靠整份快照恢复。
   */
  function pushGeoChange(label: string, before: GeoSnapshot): void {
    const after = geo.snapshot();
    timeline.push({
      label,
      undo: () => {
        geo.restore(before);
        reconcileGeoUi();
      },
      redo: () => {
        geo.restore(after);
        reconcileGeoUi();
      },
    });
    updateButtons();
    publishDebug();
    draw();
    flushDraw();
  }

  function beginGeoMove(id: string): void {
    if (!geo.points.some((p) => p.id === id)) return;
    selectedGeo = { kind: 'point', id };
    geoMoving = id;
    chip.hide();
    refreshHint();
    setStatus('拖动这个点到新的位置（Esc 取消）', 'done');
    draw();
  }

  function deleteGeoPoint(id: string): void {
    const point = geo.points.find((p) => p.id === id);
    if (!point) return;
    const label = point.label;
    const before = geo.snapshot();
    geo.removePoint(id);
    if (geoMoving === id) geoMoving = null;
    selectedGeo = null;
    chip.hide();
    pushGeoChange('删除点', before);
    refreshHint();
    setStatus(`已删除点 ${label}`, 'done');
  }

  function deleteGeoSegment(id: string): void {
    if (!geo.segments.some((s) => s.id === id)) return;
    const before = geo.snapshot();
    geo.removeSegment(id);
    selectedGeo = null;
    chip.hide();
    pushGeoChange('删除线段', before);
    refreshHint();
    setStatus('已删除线段', 'done');
  }

  function clearGeo(): void {
    if (!geo.points.length && !geo.segments.length) return;
    const before = geo.snapshot();
    geo.clear();
    geoMoving = null;
    selectedGeo = null;
    chip.hide();
    pushGeoChange('清空几何', before);
    refreshHint();
    setStatus('几何已清空', 'done');
  }

  /** 几何层：点、线段、标签、选中与手势预览。 */
  function drawGeo(): void {
    if (!geo.points.length && !geo.segments.length && !geoDrag) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const seg of geo.segments) {
      const a = geo.points.find((p) => p.id === seg.from);
      const b = geo.points.find((p) => p.id === seg.to);
      if (!a || !b) continue;
      const selected = selectedGeo?.kind === 'segment' && selectedGeo.id === seg.id;
      ctx.strokeStyle = selected ? PRINT_COLOR : INK_COLOR;
      ctx.lineWidth = selected ? 3 : 2;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    for (const point of geo.points) {
      const selected = selectedGeo?.kind === 'point' && selectedGeo.id === point.id;
      ctx.fillStyle = selected ? PRINT_COLOR : INK_COLOR;
      ctx.beginPath();
      ctx.arc(point.x, point.y, selected ? 7 : 5, 0, Math.PI * 2);
      ctx.fill();
      // 点的字母标在右上角，小字灰色，不抢图形的注意力
      ctx.fillStyle = '#8a94a3';
      ctx.font = '12px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(point.label, point.x + 9, point.y - 9);
    }
    // 连线手势：虚线预览；终点吸到现成的点上时画一圈光晕
    if (geoDrag && geoDrag.moving === null && geoDrag.points.length > 1) {
      const current = geoDrag.points[geoDrag.points.length - 1]!;
      const snap = geo.pointAt(current, geoRadius());
      const end = snap ?? current;
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = PRINT_COLOR;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(geoDrag.start.x, geoDrag.start.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
      ctx.setLineDash([]);
      if (snap) {
        ctx.save();
        ctx.globalAlpha = 0.45;
        ctx.strokeStyle = PRINT_COLOR;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(snap.x, snap.y, 11, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.restore();
  }

  /**
   * 几何模式下手势结束。
   *
   * - 移动点：实时预览过，落点有效就记一步移动；与另一个点重合时退回原位并提示。
   * - 点一下：点 → 选中并弹「移动 / 删除」；线段 → 选中并弹「删除」；空白 → 放一个点。
   * - 从点拖出去：连线；拖到空白处先补一个点再连上。
   */
  function commitGeoGesture(drag: {
    fromId: string | null;
    segmentId: string | null;
    start: { x: number; y: number };
    points: readonly { x: number; y: number }[];
    moving: string | null;
    movingBefore?: GeoSnapshot;
    movingOffset: { x: number; y: number };
  }): void {
    const radius = geoRadius();
    const last = drag.points[drag.points.length - 1]!;
    const moved = Math.hypot(last.x - drag.start.x, last.y - drag.start.y);

    if (drag.moving) {
      const id = drag.moving;
      const before = drag.movingBefore ?? geo.snapshot();
      const target = { x: last.x - drag.movingOffset.x, y: last.y - drag.movingOffset.y };
      geo.restore(before);
      const point = geo.points.find((p) => p.id === id);
      if (!point) {
        geoMoving = null;
        syncGeoChip();
        refreshHint();
        draw();
        return;
      }
      if (moved <= TAP_SLOP) {
        // 只是点了一下：位置不变，仍停在移动状态等下一次拖动
        draw();
        return;
      }
      if (!geo.movePoint(id, target)) {
        setStatus('那里已经有另一个点', 'warn');
        refreshHint();
        draw();
        return;
      }
      const label = point.label;
      geoMoving = null;
      selectedGeo = { kind: 'point', id };
      pushGeoChange('移动点', before);
      syncGeoChip();
      refreshHint();
      setStatus(`已移动点 ${label}`, 'done');
      return;
    }

    if (moved <= TAP_SLOP) {
      if (drag.segmentId) {
        selectedGeo = { kind: 'segment', id: drag.segmentId };
        syncGeoChip();
        refreshHint();
        draw();
        flushDraw();
        setStatus('已选中线段：可以删除', 'done');
        return;
      }
      const hit = drag.fromId ? geo.points.find((p) => p.id === drag.fromId) : geo.pointAt(drag.start, radius);
      if (hit) {
        selectedGeo = { kind: 'point', id: hit.id };
        syncGeoChip();
        refreshHint();
        draw();
        flushDraw();
        setStatus(`已选中点 ${hit.label}：可以移动或删除`, 'done');
        return;
      }
      // 点一下空白：放一个点，并取消选中
      const before = geo.snapshot();
      geo.addPoint(drag.start);
      selectedGeo = null;
      chip.hide();
      pushGeoChange('放一个点', before);
      refreshHint();
      setStatus('已放一个点：从一个点拖到另一个点连成线段', 'done');
      return;
    }

    // 从线段上拖出去不做事：线段不能当连线的起点
    if (drag.segmentId) {
      draw();
      return;
    }

    const before = geo.snapshot();
    let from = drag.fromId ? geo.points.find((p) => p.id === drag.fromId) : geo.pointAt(drag.start, radius);
    if (!from) from = geo.addPoint(drag.start);
    const result = geo.connect(from.id, last, radius);
    if ('error' in result) {
      geo.restore(before);
      draw();
      flushDraw();
      if (result.error === 'same') setStatus('起点和终点是同一个点', 'warn');
      else if (result.error === 'exists') setStatus('这两个点之间已经有线段了', 'warn');
      return;
    }
    selectedGeo = null;
    chip.hide();
    pushGeoChange('连成线段', before);
    refreshHint();
    setStatus('已连成线段', 'done');
  }

  onEscape(() => {
    if (mode !== 'geo') return false;
    if (geoMoving) {
      if (geoDrag?.moving) {
        geo.restore(geoDrag.movingBefore ?? geo.snapshot());
        geoDrag = null;
      }
      geoMoving = null;
      syncGeoChip();
      refreshHint();
      draw();
      setStatus('已取消移动', 'done');
      return true;
    }
    if (selectedGeo) {
      clearGeoSelection();
      return true;
    }
    return false;
  });

  onDelete(() => {
    if (mode !== 'geo' || !selectedGeo || geoMoving) return false;
    const sel = selectedGeo;
    if (sel.kind === 'point') deleteGeoPoint(sel.id);
    else deleteGeoSegment(sel.id);
    return true;
  });

  /** 注释层：圈 / 划线的标记、箭头与副本文字，以及注释模式下的可见反馈。 */
  function drawNotes(): void {
    // 注释模式：给每个结果画一圈很淡的虚线框（"这些可以圈"）
    if (mode === 'note') {
      ctx.save();
      ctx.strokeStyle = 'rgba(42, 78, 196, 0.28)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      for (const res of resultRects) {
        const r = res.rect;
        const pad = 4;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(r.x - pad, r.y - pad, r.w + pad * 2, r.h + pad * 2, 5);
        else ctx.rect(r.x - pad, r.y - pad, r.w + pad * 2, r.h + pad * 2);
        ctx.stroke();
      }
      // 等着画箭头的那个结果保持高亮
      if (pendingNote) {
        const r = pendingNote.rect;
        const pad = 6;
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(42, 78, 196, 0.08)';
        ctx.strokeStyle = 'rgba(42, 78, 196, 0.65)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(r.x - pad, r.y - pad, r.w + pad * 2, r.h + pad * 2, 6);
        else ctx.rect(r.x - pad, r.y - pad, r.w + pad * 2, r.h + pad * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    const drag = noteDrag?.points ?? [];
    if (noteMarks.length || noteCopies.length || drag.length) {
      ctx.save();
      ctx.lineWidth = 2;
      ctx.strokeStyle = PRINT_COLOR;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const mark of noteMarks) {
        const active = selectedNote?.kind === 'mark' && selectedNote.id === mark.id;
        ctx.lineWidth = active ? 3.4 : 2;
        ctx.beginPath();
        if (mark.kind === 'circle') {
          const cx = mark.rect.x + mark.rect.w / 2;
          const cy = mark.rect.y + mark.rect.h / 2;
          ctx.ellipse(cx, cy, Math.max(2, mark.rect.w / 2), Math.max(2, mark.rect.h / 2), 0, 0, Math.PI * 2);
        } else {
          const y = mark.rect.y + mark.rect.h;
          ctx.moveTo(mark.rect.x, y);
          ctx.lineTo(mark.rect.x + mark.rect.w, y);
        }
        if (active && mark.kind === 'circle') {
          ctx.fillStyle = 'rgba(42, 78, 196, 0.08)';
          ctx.fill();
        }
        ctx.stroke();
      }
      for (const copy of noteCopies) {
        const active = selectedNote?.kind === 'copy' && selectedNote.id === copy.id;
        ctx.lineWidth = active ? 3.4 : 2;
        ctx.beginPath();
        ctx.moveTo(copy.arrow.from.x, copy.arrow.from.y);
        ctx.lineTo(copy.arrow.to.x, copy.arrow.to.y);
        ctx.stroke();
        const angle = Math.atan2(copy.arrow.to.y - copy.arrow.from.y, copy.arrow.to.x - copy.arrow.from.x);
        const head = 13;
        for (const d of [-0.45, 0.45]) {
          ctx.beginPath();
          ctx.moveTo(copy.arrow.to.x, copy.arrow.to.y);
          ctx.lineTo(
            copy.arrow.to.x - head * Math.cos(angle + d),
            copy.arrow.to.y - head * Math.sin(angle + d),
          );
          ctx.stroke();
        }
        if (active) {
          const pad = 4;
          ctx.save();
          ctx.lineWidth = 1.5;
          ctx.fillStyle = 'rgba(42, 78, 196, 0.08)';
          ctx.beginPath();
          if (ctx.roundRect) {
            ctx.roundRect(copy.rect.x - pad, copy.rect.y - pad, copy.rect.w + pad * 2, copy.rect.h + pad * 2, 6);
          } else {
            ctx.rect(copy.rect.x - pad, copy.rect.y - pad, copy.rect.w + pad * 2, copy.rect.h + pad * 2);
          }
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
        // 挂到行上的副本由那一行规整后的式子画，没挂上的单独画
        if (!attachedCopyIds.has(copy.id)) {
          drawTypeset(
            ctx,
            copy.text,
            copy.rect.x,
            copyBaseline(copy.rect),
            copyFontSize(copy.rect),
            { color: PRINT_COLOR, weight: 700 },
          );
        }
      }
      ctx.restore();
    }
    if (drag.length > 1) {
      ctx.save();
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = PRINT_COLOR;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      drag.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
      ctx.restore();
    }
  }

  /** 这一行三角函数的单位，没设过是弧度 */
  function trigUnitOf(signature: string): TrigUnit {
    return trigUnits.get(signature) ?? 'rad';
  }

  /**
   * 每个三角函数旁一个弧度/角度切换按钮。
   *
   * 按钮贴在函数符号上方，写着当前的单位；点一下换到另一个，整行按新单位重算。
   */
  function syncTrigToggles(): void {
    const wanted = new Map<string, { signature: string; rect: Box }>();
    for (const p of placements) {
      if (!isTrigFn(normalizeLexeme(p.text))) continue;
      wanted.set(`${p.signature}:${p.index}`, { signature: p.signature, rect: p.rect });
    }
    for (const [key, btn] of [...trigButtons]) {
      if (!wanted.has(key)) {
        btn.remove();
        trigButtons.delete(key);
      }
    }
    for (const [key, item] of wanted) {
      let btn = trigButtons.get(key);
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'trig-toggle';
        btn.dataset.signature = item.signature;
        btn.title = '切换弧度 / 角度';
        btn.addEventListener('pointerdown', (e) => e.stopPropagation());
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          toggleTrigUnit(item.signature);
        });
        trigLayer.appendChild(btn);
        trigButtons.set(key, btn);
      }
      const unit = trigUnitOf(item.signature);
      btn.textContent = unit === 'deg' ? '角度' : '弧度';
      btn.dataset.unit = unit;
      btn.setAttribute('aria-label', `三角函数单位：${unit === 'deg' ? '角度' : '弧度'}，点一下切换`);
      const left = item.rect.x + item.rect.w / 2 + view.x;
      const top = item.rect.y + view.y - 2;
      // 太靠上会被纸面裁掉：改放到函数下面（按钮本身 28px 高，再留一点余量）
      const below = top < 32;
      btn.classList.toggle('below', below);
      btn.style.left = `${left}px`;
      btn.style.top = `${below ? item.rect.y + item.rect.h + view.y + 2 : top}px`;
    }
  }

  /** 切换一行的三角单位：删掉旧结果，按新单位重算 */
  function toggleTrigUnit(signature: string): void {
    const next: TrigUnit = trigUnitOf(signature) === 'deg' ? 'rad' : 'deg';
    trigUnits.set(signature, next);
    outcomeCache.delete(signature);
    rebuildOutcomes();
    draw();
    flushDraw();
    renderDetails(computeRows());
    setStatus(next === 'deg' ? '三角函数按角度算' : '三角函数按弧度算', 'done');
  }

  /** 符号的展示写法：内部记号换成印刷体。 */
  function displayText(text: string): string {
    // 减号用真正的减号 U+2212：连字号下，短横看着像连字符而不像减号
    if (text === '/') return '÷';
    if (text === '-') return '−';
    // 词表是 LaTeX 标签，认出来的符号得让人看得懂
    return DISPLAY_SYMBOLS[text] ?? text;
  }

  /**
   * 这个符号纸面上写什么。
   *
   * 题区里定了值的变量，纸面上就写成它的值 ——
   * 上面写着 a = 1，下面那个 a 就是 1，不是"一个还不知道的 a"。
   * 有多个候选值（x 可以是 2，也可以是 3）时还是写变量：写哪个都不对。
   */
  function tokenText(token: { text: string }, o: LineOutcome): string {
    const bound = o.bindings?.[token.text];
    if (bound && bound.length === 1) return formatNumber(bound[0]!);
    return token.text;
  }

  /** 数位与小数点连着写，中间不留空。 */
  function isNumberPart(text: string): boolean {
    const head = text[0] ?? '';
    return (head >= '0' && head <= '9') || head === '.';
  }

  /**
   * 这个符号有没有笔迹位置。
   *
   * 没有位置的符号（多模态后端只给式子、手动插入的符号）包围盒一律是 `{0,0,0,0}`。
   * 完全水平的横线高度为 0、完全垂直的竖线宽度为 0，它们是有位置的，不能漏掉。
   */
  function isLocated(box: Box): boolean {
    return box.w > 0 || box.h > 0;
  }

  /**
   * 量一个字形的墨迹框（参考字号下），结果缓存。
   *
   * 浏览器给的四个数是相对落笔点的：墨迹左缘在 x - left，上缘在 y - ascent。
   */
  const inkCache = new Map<string, InkMetrics>();
  function inkMetrics(text: string, weight?: number): InkMetrics {
    const key = weight === undefined ? text : `w${weight}:${text}`;
    let m = inkCache.get(key);
    if (!m) {
      ctx.save();
      ctx.font = typesetFont(REF_SIZE, weight === undefined ? {} : { weight });
      const t = ctx.measureText(text);
      m = {
        left: t.actualBoundingBoxLeft,
        right: t.actualBoundingBoxRight,
        ascent: t.actualBoundingBoxAscent,
        descent: t.actualBoundingBoxDescent,
      };
      ctx.restore();
      inkCache.set(key, m);
    }
    return m;
  }

  /** 把字形的墨迹框画进目标框：平移到目标框左上角，再横纵缩放。 */
  function drawInk(
    text: string,
    m: InkMetrics,
    box: Box,
    sx: number,
    sy: number,
    color = PRINT_COLOR,
    weight?: number,
  ): void {
    ctx.save();
    ctx.translate(box.x, box.y);
    ctx.scale(sx, sy);
    ctx.font = typesetFont(REF_SIZE, weight === undefined ? {} : { weight });
    ctx.fillStyle = color;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText(text, m.left, m.ascent);
    ctx.restore();
  }

  /**
   * 出错的那个符号下面画一道红线。
   *
   * 整行作废没有意义 —— 只有一个符号看不懂，把它标出来就够了。
   */
  function drawBadMark(rect: Box): void {
    const y = rect.y + rect.h + Math.max(2, rect.h * 0.08);
    ctx.save();
    ctx.strokeStyle = DANGER_COLOR;
    ctx.lineWidth = Math.max(1.5, rect.h * 0.06);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(rect.x, y);
    ctx.lineTo(rect.x + rect.w, y);
    ctx.stroke();
    ctx.restore();
  }

  /** 这一行的字高：取非扁符号包围盒高度的中位数；整行都是横笔时按最宽那一笔的一半估。 */
  function rowCharHeight(
    tokens: readonly { text: string; bbox: Box; copyId?: string }[],
    fallback: number,
  ): number {
    // 副本的记号是借来的，高度跟着副本字号走 —— 别让它把这一行的字高带偏
    const own = tokens.filter((t) => t.copyId === undefined);
    const pool = own.some((t) => isLocated(t.bbox)) ? own : tokens;
    const located = pool.filter((t) => isLocated(t.bbox));
    const heights = located
      .filter((t) => !isFlat(inkMetrics(displayText(t.text))))
      .map((t) => t.bbox.h)
      .sort((a, b) => a - b);
    if (heights.length) return heights[heights.length >> 1]!;
    // 只剩减号、等号这类横笔时没有字高可量（行高只是笔宽），用最宽那一笔估
    const widest = located.reduce((max, t) => Math.max(max, t.bbox.w), 0);
    return Math.max(fallback, widest * 0.5);
  }

  /** 贴合时用的上下限：整行字高换算成纵向缩放，外加字号的上下限。 */
  function fitLimits(char: number): FitLimits {
    return {
      rowScale: char / Math.max(1, inkHeight(inkMetrics('0'))),
      minSize: MIN_GLYPH_SIZE,
      maxSize: MAX_GLYPH_SIZE,
    };
  }

  /** 一个符号按贴合规则画出来会有多大（世界坐标）。 */
  function drawnSize(text: string, box: Box, limits: FitLimits, weight?: number): { w: number; h: number } {
    const m = inkMetrics(text, weight);
    const { sx, sy } = fitInk(m, box, limits);
    return { w: inkWidth(m) * sx, h: inkHeight(m) * sy };
  }

  /**
   * 给每个符号安排落位框（世界坐标）。
   *
   * - 有笔迹位置的符号：就用它自己的包围盒，贴合原位。
   * - 整行都没有位置（多模态后端只给式子）：从行首按字号顺序排。
   * - 个别没有位置（手动插入的符号）：按整行字号量出它的自然宽高，
   *   贴在左边那个符号的墨迹右侧；右边被它压到的符号整体让位。
   *   不能拿邻居的包围盒当它的框 —— 邻居常常是一条竖线写的 1，
   *   框只有几个像素宽，字形画出来就会压到邻居身上。
   */
  function resolveBoxes(tokens: readonly CopyToken[], row: Box): Box[] {
    // 退化的那一维（横线的高、竖线的宽）给 1 像素下限：贴合计算要除以它
    const boxes: (Box | null)[] = tokens.map((t) => (isLocated(t.bbox)
      ? { ...t.bbox, w: Math.max(t.bbox.w, 1), h: Math.max(t.bbox.h, 1) }
      : null));
    // 副本的记号：在同一份副本的矩形里按自然宽度排开
    for (let i = 0; i < tokens.length;) {
      const id = tokens[i]!.copyId;
      if (id === undefined) { i++; continue; }
      let j = i;
      while (j < tokens.length && tokens[j]!.copyId === id) j++;
      const raw = tokens[i]!.bbox;
      const rect: Box = { x: raw.x, y: raw.y, w: Math.max(1, raw.w), h: Math.max(1, raw.h) };
      const size = copyFontSize(rect);
      const texts = tokens.slice(i, j).map((t) => displayText(t.text) || ' ');
      const laid = layoutCopyTokens(texts, rect, (text) => measureTypeset(ctx, text, size, { weight: 700 }));
      laid.forEach((box, k) => { boxes[i + k] = box; });
      i = j;
    }
    if (boxes.every((b) => b === null)) return sequenceBoxes(tokens, row);

    const char = rowCharHeight(tokens, row.h);
    const limits = fitLimits(char);
    const gap = Math.max(2, char * INSERT_GAP_RATIO);
    const scale = char / Math.max(1, inkHeight(inkMetrics('0')));
    const weightOf = (i: number): number | undefined => (tokens[i]?.copyId !== undefined ? 700 : undefined);
    /** 某个符号画出来之后墨迹的左右缘：窄框里的字形会比框宽，按墨迹算才不重叠。 */
    const inkSpan = (i: number): { left: number; right: number } => {
      const b = boxes[i]!;
      const w = drawnSize(displayText(tokens[i]!.text) || '0', b, limits, weightOf(i)).w;
      return { left: b.x + (b.w - w) / 2, right: b.x + (b.w + w) / 2 };
    };

    for (let i = 0; i < boxes.length; i++) {
      if (boxes[i]) continue;
      const prev = i > 0 ? boxes[i - 1] : null;
      let nextIndex = i + 1;
      while (nextIndex < boxes.length && !boxes[nextIndex]) nextIndex++;
      const next = nextIndex < boxes.length ? boxes[nextIndex] : null;
      const anchor = prev ?? next;
      const m = inkMetrics(displayText(tokens[i]!.text) || '0');
      const w = Math.max(4, inkWidth(m) * scale);
      const h = Math.max(anchor?.h ?? char, char);
      const x = prev ? inkSpan(i - 1).right + gap
        : next ? inkSpan(nextIndex).left - gap - w
        : row.x;
      boxes[i] = { x, y: anchor ? anchor.y + (anchor.h - h) / 2 : row.y, w, h };
      // 右边的符号只在会被压到时才让位，一旦不再相撞，后面的保持原位
      let limit = x + w + gap;
      for (let j = i + 1; j < boxes.length; j++) {
        if (!boxes[j]) continue;
        const span = inkSpan(j);
        if (span.left >= limit) break;
        const shift = limit - span.left;
        boxes[j]!.x += shift;
        limit = span.right + shift + gap;
      }
    }
    return boxes as Box[];
  }

  /** 没有位置信息时，从行首按字号顺序排。 */
  function sequenceBoxes(tokens: readonly { text: string; copyId?: string }[], row: Box): Box[] {
    const size = clamp(row.h * 0.72, 14, Math.min(34, lineHeight() * 0.72));
    const k = size / REF_SIZE;
    const baseline = row.y + row.h;
    const space = size * 0.28;
    let cursor = row.x;
    return tokens.map((token, i) => {
      const m = inkMetrics(displayText(token.text) || ' ');
      const w = Math.max(1, inkWidth(m) * k);
      const box: Box = { x: cursor, y: baseline - m.ascent * k, w, h: Math.max(1, inkHeight(m) * k) };
      cursor += w;
      const next = tokens[i + 1];
      if (next && !(isNumberPart(token.text) && isNumberPart(next.text))) cursor += space;
      return box;
    });
  }

  /**
   * 规整后的式子盖在手写原位，笔迹让位。
   *
   * 每个符号各自贴合原来的包围盒：左缘、上缘对齐，宽高都跟原来一样，
   * 位置与大小都跟用户写的一致。减号、等号这类扁符号的纵向只反映
   * 笔画粗细与抖动，高度按整行字高封顶，不会被撑成粗杠。
   */
  function drawTypesetInPlace(row: RowView, o: LineOutcome): void {
    const tokens = o.line.tokens;
    const limits = fitLimits(rowCharHeight(tokens, row.bbox.h));

    let right = row.bbox.x;
    const layout = o.line.layout;

    if (layout && hasStructure(layout)) {
      // 有上下结构的行：分数线画成横杠，根号画成钩加顶盖
      for (const inst of layoutInstructions(toInkLayout(layout))) {
        if (inst.kind === 'glyph') {
          const text = displayText(inst.text);
          if (!text) continue;
          const m = inkMetrics(text);
          const { sx, sy } = fitInk(m, inst.box, limits);
          const { w: width, h: height } = drawnSize(text, inst.box, limits);
          const rect: Box = {
            x: inst.box.x + (inst.box.w - width) / 2,
            y: inst.box.y + (inst.box.h - height) / 2,
            w: width,
            h: height,
          };
          drawInk(text, m, rect, sx, sy);
          right = Math.max(right, rect.x + rect.w);
          placements.push({ signature: row.signature, index: inst.index, rect, text });
          continue;
        }
        if (inst.kind === 'line') {
          const [a, b] = linePath(inst.box);
          drawStroke([a!, b!], strokeWidth(limits));
          right = Math.max(right, b![0]);
          continue;
        }
        drawStroke(hookPath(inst.box), strokeWidth(limits));
      }
    } else {
      const boxes = resolveBoxes(tokens, row.bbox);
      // 借来的副本记号排在最前面，不参与点选（编辑浮层的下标按原始记号算）
      const borrowedCount = tokens.filter((t) => t.copyId !== undefined).length;
      tokens.forEach((token, i) => {
        const copyToken = token.copyId !== undefined;
        const weight = copyToken ? 700 : undefined;
        const text = displayText(tokenText(token, o));
        const box = boxes[i]!;
        if (!text) return;
        const m = inkMetrics(text, weight);
        const { sx, sy } = fitInk(m, box, limits);
        const { w: width, h: height } = drawnSize(text, box, limits, weight);
        // 画出来的墨迹框居中盖在原来的包围盒上：完全贴合时四边重合；
        // 收放有让步时（一条竖线写成的 1），竖笔仍然落在原来那一笔上
        const rect: Box = {
          x: box.x + (box.w - width) / 2,
          y: box.y + (box.h - height) / 2,
          w: width,
          h: height,
        };
        // 看不懂的那一个符号标红：其余照常显示，整行不作废
        const bad = o.errorAt === i;
        drawInk(text, m, rect, sx, sy, bad ? DANGER_COLOR : PRINT_COLOR, weight);
        if (bad) drawBadMark(rect);
        right = Math.max(right, rect.x + rect.w);
        if (!copyToken) placements.push({ signature: row.signature, index: i - borrowedCount, rect, text });
      });
    }

    const baseline = row.bbox.y + row.bbox.h;
    const answer = answerSize(row.bbox, o.line.tokens);
    if (o.error) {
      drawTypeset(ctx, o.error, right + 10, baseline, answer * 0.55, { color: DANGER_COLOR, weight: 500 });
      return;
    }
    // 竖式里上面的几行不出答案：答案只出在最后一行
    if (o.noAnswer) return;
    const resultText = `= ${o.unknown ? '?' : o.result}`;
    const at = o.resultBelow
      ? { x: row.bbox.x, y: baseline + lineHeight() }
      : { x: right + 10, y: baseline };
    // 答案太宽就缩字号，别顶出纸面
    const visibleRight = paperWidth() - view.x - 14;
    const resultSize = fitTypesetSize(ctx, resultText, answer, Math.max(48, visibleRight - at.x), { weight: 700 });
    const width = drawTypeset(ctx, resultText, at.x, at.y, resultSize, { color: INK_COLOR, weight: 700 });
    if (o.result) {
      resultRects.push({
        signature: row.signature,
        text: o.result,
        rect: { x: at.x, y: at.y - resultSize * 0.85, w: width, h: resultSize * 1.1 },
      });
    }
  }

  /** 分数线与根号的钩：照原样画一条线，线宽跟着整行字高走。 */
  function drawStroke(path: readonly [number, number][], width: number): void {
    if (path.length < 2) return;
    ctx.save();
    ctx.strokeStyle = INK_COLOR;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(path[0]![0], path[0]![1]);
    for (const p of path.slice(1)) ctx.lineTo(p[0], p[1]);
    ctx.stroke();
    ctx.restore();
  }

  /** 线的粗细：跟着整行字高走，别画成头发丝。 */
  function strokeWidth(limits: FitLimits): number {
    return Math.max(1.6, limits.rowScale * 3);
  }

  /**
   * core 的结构树交给 ink 的渲染器。
   *
   * 两边各留一份类型（core 是零依赖的纯语义层，不能反过来依赖 ink），
   * 这一行就是编译期的检查：对不上就编不过。
   */
  function toInkLayout(node: LayoutNode): InkLayoutNode {
    return node;
  }

  /** 保留笔迹，识别结果写在下方一行。 */
  function drawTypesetBelow(row: RowView, o: LineOutcome): void {
    const y = row.bbox.y + row.bbox.h + 10;
    const size = o.keepSize;
    const space = size * 0.3;
    let x = row.bbox.x;
    const borrowedCount = o.line.tokens.filter((t) => t.copyId !== undefined).length;
    o.line.tokens.forEach((token, i) => {
      const copyToken = token.copyId !== undefined;
      const text = displayText(tokenText(token, o));
      if (!text) return;
      // 看不懂的那一个符号标红：其余照常显示，整行不作废
      const bad = o.errorAt === i;
      const width = drawTypeset(ctx, text, x, y, size, {
        color: bad ? DANGER_COLOR : PRINT_COLOR,
        ...(copyToken ? { weight: 700 } : {}),
        baseline: 'top',
      });
      const rect: Box = { x, y, w: Math.max(1, width), h: size };
      if (!copyToken) placements.push({ signature: row.signature, index: i - borrowedCount, rect, text });
      if (bad) drawBadMark(rect);
      x += width;
      const next = o.line.tokens[i + 1];
      if (next && !(isNumberPart(token.text) && isNumberPart(next.text))) x += space;
    });

    const at = x + 4;
    if (o.error) {
      drawTypeset(ctx, o.error, at, y, size * 0.85, { color: DANGER_COLOR, weight: 500, baseline: 'top' });
      return;
    }
    if (o.noAnswer) return;
    const resultSize = size * 1.15;
    const text = `= ${o.unknown ? '?' : o.result}`;
    const pos = o.resultBelow ? { x: row.bbox.x, y: y + lineHeight() } : { x: at, y };
    const width = drawTypeset(ctx, text, pos.x, pos.y, resultSize, { color: INK_COLOR, weight: 700, baseline: 'top' });
    if (o.result) {
      resultRects.push({
        signature: row.signature,
        text: o.result,
        rect: { x: pos.x, y: pos.y, w: width, h: resultSize * 1.1 },
      });
    }
  }

  /** 点选工具选中的符号描一圈。 */
  function drawSelection(): void {
    if (!selection) return;
    const hit = placements.find((p) => p.signature === selection!.signature && p.index === selection!.index);
    if (!hit) return;
    const pad = 5;
    ctx.save();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = PRINT_COLOR;
    ctx.fillStyle = 'rgba(42, 78, 196, 0.1)';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(hit.rect.x - pad, hit.rect.y - pad, hit.rect.w + pad * 2, hit.rect.h + pad * 2, 7);
    else ctx.rect(hit.rect.x - pad, hit.rect.y - pad, hit.rect.w + pad * 2, hit.rect.h + pad * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  /**
   * 世界坐标下的命中测试：返回点到的符号。
   *
   * 先找字形本身盖住落点的；没有再退到加宽的命中区（字太小，手指容易点偏）。
   * 不这样做的话，一个很窄的符号的加宽命中区会盖住旁边的符号，点谁就说不清了。
   */
  function hitTest(x: number, y: number): Placement | null {
    const covers = (p: Placement, padded: boolean): boolean => {
      const w = padded ? Math.max(p.rect.w, TOUCH_MIN) : p.rect.w;
      const h = padded ? Math.max(p.rect.h, TOUCH_MIN) + TAP_MARGIN_Y * 2 : p.rect.h;
      const left = p.rect.x + p.rect.w / 2 - w / 2;
      const top = p.rect.y + p.rect.h / 2 - h / 2;
      return x >= left && x <= left + w && y >= top && y <= top + h;
    };
    const smallest = (a: Placement, b: Placement): boolean => a.rect.w * a.rect.h < b.rect.w * b.rect.h;

    let best: Placement | null = null;
    for (const p of placements) {
      if (covers(p, false) && (!best || smallest(p, best))) best = p;
    }
    if (best) return best;
    for (const p of placements) {
      if (covers(p, true) && (!best || smallest(p, best))) best = p;
    }
    return best;
  }

  let eraserPoint: { x: number; y: number } | null = null;
  /** 拖动工具正在进行的拖拽 */
  let panDrag: { id: number; startX: number; startY: number; viewX: number; viewY: number } | null = null;
  /** 点选工具下刚按下，等抬起时判断是不是"点一下" */
  let tapStart: { id: number; x: number; y: number } | null = null;

  /** 指针位置换算成世界坐标 */
  function canvasPoint(e: PointerEvent): { x: number; y: number } {
    const rect = canvas.getBoundingClientRect();
    return toWorld(e.clientX - rect.left, e.clientY - rect.top, view);
  }

  /** 横格线跟着纸面一起走 */
  function syncPaper(): void {
    sheet.style.backgroundPositionY = `${view.y % lineHeight()}px`;
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (mode === 'geo') {
      const point = canvasPoint(e);
      const radius = geoRadius();
      if (geoMoving) {
        const movingPoint = geo.points.find((p) => p.id === geoMoving);
        if (movingPoint) {
          const near = Math.hypot(point.x - movingPoint.x, point.y - movingPoint.y) <= radius;
          geoDrag = {
            id: e.pointerId,
            fromId: null,
            segmentId: null,
            start: point,
            points: [point],
            moving: geoMoving,
            movingBefore: geo.snapshot(),
            movingOffset: near ? { x: point.x - movingPoint.x, y: point.y - movingPoint.y } : { x: 0, y: 0 },
          };
          try { canvas.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
          e.preventDefault();
          return;
        }
        geoMoving = null;
        refreshHint();
      }
      const hit = geo.pointAt(point, radius);
      const seg = hit ? undefined : geo.segmentAt(point, radius);
      geoDrag = {
        id: e.pointerId,
        fromId: hit?.id ?? null,
        segmentId: seg?.id ?? null,
        start: hit ? { x: hit.x, y: hit.y } : point,
        points: [point],
        moving: null,
        movingOffset: { x: 0, y: 0 },
      };
      // 开始新手势先取消选中：点空白放点、或拖出一条新线段时旧选中都不该留着
      if (selectedGeo) {
        selectedGeo = null;
        chip.hide();
        draw();
      }
      try { canvas.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
      e.preventDefault();
      return;
    }
    if (mode === 'graph') {
      const point = canvasPoint(e);
      graphDrag = { id: e.pointerId, points: [point] };
      try { canvas.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
      e.preventDefault();
      return;
    }
    if (mode === 'note') {
      const point = canvasPoint(e);
      noteDrag = { id: e.pointerId, points: [point] };
      try { canvas.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
      e.preventDefault();
      return;
    }
    if (mode === 'region') {
      const point = canvasPoint(e);
      regionDrag = { id: e.pointerId, x0: point.x, y0: point.y, x1: point.x, y1: point.y };
      try { canvas.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
      e.preventDefault();
      return;
    }
    if (mode === 'pan') {
      panDrag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, viewX: view.x, viewY: view.y };
      try { canvas.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
      canvas.style.cursor = 'grabbing';
      e.preventDefault();
      return;
    }
    if (mode === 'select') {
      const point = canvasPoint(e);
      tapStart = { id: e.pointerId, x: point.x, y: point.y };
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (mode === 'eraser') {
      eraserPoint = canvasPoint(e);
      draw();
      return;
    }
    if (noteDrag && e.pointerId === noteDrag.id) {
      noteDrag.points.push(canvasPoint(e));
      draw();
      return;
    }
    if (graphDrag && e.pointerId === graphDrag.id) {
      graphDrag.points.push(canvasPoint(e));
      draw();
      return;
    }
    if (geoDrag && e.pointerId === geoDrag.id) {
      const drag = geoDrag;
      const point = canvasPoint(e);
      drag.points.push(point);
      if (drag.moving) {
        // 实时预览：直接挪，松手再判落点、记时间线
        const target = geo.points.find((p) => p.id === drag.moving);
        if (target) {
          target.x = point.x - drag.movingOffset.x;
          target.y = point.y - drag.movingOffset.y;
        }
      }
      draw();
      return;
    }
    if (regionDrag && e.pointerId === regionDrag.id) {
      const point = canvasPoint(e);
      regionDrag.x1 = point.x;
      regionDrag.y1 = point.y;
      draw();
      return;
    }
    if (panDrag && e.pointerId === panDrag.id) {
      view.x = panDrag.viewX + (e.clientX - panDrag.startX);
      view.y = panDrag.viewY + (e.clientY - panDrag.startY);
      syncPaper();
      draw();
    }
  });

  const endCanvasPointer = (e: PointerEvent): void => {
    if (noteDrag && e.pointerId === noteDrag.id) {
      const drag = noteDrag;
      drag.points.push(canvasPoint(e));
      noteDrag = null;
      try { canvas.releasePointerCapture(e.pointerId); } catch { /* 忽略 */ }
      commitNoteGesture(drag.points);
      return;
    }
    if (graphDrag && e.pointerId === graphDrag.id) {
      const drag = graphDrag;
      drag.points.push(canvasPoint(e));
      graphDrag = null;
      try { canvas.releasePointerCapture(e.pointerId); } catch { /* 忽略 */ }
      commitGraphGesture(drag.points);
      return;
    }
    if (geoDrag && e.pointerId === geoDrag.id) {
      const drag = geoDrag;
      drag.points.push(canvasPoint(e));
      geoDrag = null;
      try { canvas.releasePointerCapture(e.pointerId); } catch { /* 忽略 */ }
      commitGeoGesture(drag);
      return;
    }
    if (regionDrag && e.pointerId === regionDrag.id) {
      const drag = regionDrag;
      regionDrag = null;
      try { canvas.releasePointerCapture(e.pointerId); } catch { /* 忽略 */ }
      commitRegion(drag);
      return;
    }
    if (panDrag && e.pointerId === panDrag.id) {
      panDrag = null;
      try { canvas.releasePointerCapture(e.pointerId); } catch { /* 忽略 */ }
      if (mode === 'pan') canvas.style.cursor = 'grab';
      return;
    }
    if (tapStart && e.pointerId === tapStart.id) {
      const start = tapStart;
      tapStart = null;
      const end = canvasPoint(e);
      if (Math.hypot(end.x - start.x, end.y - start.y) <= TAP_SLOP) tapAt(end);
    }
  };
  canvas.addEventListener('pointerup', endCanvasPointer);
  canvas.addEventListener('pointercancel', endCanvasPointer);
  canvas.addEventListener('pointerleave', () => {
    if (mode !== 'eraser') return;
    eraserPoint = null;
    draw();
  });

  /** 注释命中区跟着行高走（行高未知时按 40）。 */
  function noteRadiusFor(rowHeight: number | undefined): number {
    return clamp((rowHeight ?? 40) * 0.5, 16, 40);
  }

  /** 点附近那一行的字高决定命中区半径。 */
  function noteRadiusAt(point: { x: number; y: number }, rows: readonly RowView[]): number {
    let best = Infinity;
    let height: number | undefined;
    for (const row of rows) {
      const dy = point.y < row.bbox.y
        ? row.bbox.y - point.y
        : point.y > row.bbox.y + row.bbox.h
          ? point.y - (row.bbox.y + row.bbox.h)
          : 0;
      if (dy < best) {
        best = dy;
        height = row.bbox.h;
      }
    }
    return noteRadiusFor(height);
  }

  /** 去掉已经不在的选中/待画引用（失效、删除、撤销之后）。 */
  function dropMissingNoteRefs(): void {
    if (selectedNote) {
      const exists = selectedNote.kind === 'mark'
        ? noteMarks.some((m) => m.id === selectedNote!.id)
        : noteCopies.some((c) => c.id === selectedNote!.id);
      if (!exists) {
        selectedNote = null;
        chip.hide();
      }
    }
    if (pendingNote && !noteMarks.some((m) => m.id === pendingNote!.markId)) pendingNote = null;
  }

  /** 删掉一个标记和它的副本（不进撤销栈；时间线那一步自己管）。 */
  function dropMark(mark: NoteMark): void {
    const at = noteMarks.indexOf(mark);
    if (at >= 0) noteMarks.splice(at, 1);
    for (const copy of noteCopies.filter((c) => c.markId === mark.id)) {
      const ci = noteCopies.indexOf(copy);
      if (ci >= 0) noteCopies.splice(ci, 1);
    }
    if (pendingNote?.markId === mark.id) pendingNote = null;
    dropMissingNoteRefs();
  }

  /**
   * 笔迹变了之后，圈与副本跟着来源行走：
   * 原行没了就删掉，那一行现在没有结果也删掉，结果变了就更文本。
   * 这是笔迹改动的后果，不进撤销栈。
   */
  function reconcileNotes(rows: readonly RowView[]): boolean {
    if (!lastResult) return false;
    const candidates = rows.map((row) => ({ box: row.bbox, row }));
    let changed = false;
    for (const mark of [...noteMarks]) {
      const at = findSourceRow(mark.source, candidates);
      if (at < 0) {
        dropMark(mark);
        changed = true;
        continue;
      }
      const row = candidates[at]!.row;
      const outcome = outcomeCache.get(row.signature);
      if (!outcome || !outcome.result) {
        dropMark(mark);
        changed = true;
        continue;
      }
      mark.source = row.bbox;
      if (mark.text === outcome.result) continue;
      mark.text = outcome.result;
      for (const copy of noteCopies) {
        if (copy.markId !== mark.id) continue;
        copy.text = outcome.result;
        copy.rect = layoutCopyRect(copy.text, copy.rect.x, copyBaseline(copy.rect), copyFontSize(copy.rect));
      }
      if (pendingNote?.markId === mark.id) pendingNote = { ...pendingNote, text: outcome.result };
      changed = true;
    }
    if (changed) {
      dropMissingNoteRefs();
      refreshHint();
    }
    return changed;
  }

  /** 选中一个标记或副本：在它旁边弹出「删除」。 */
  function selectNote(hit: { kind: 'mark' | 'copy'; id: string }): void {
    selectedNote = hit;
    pendingNote = null;
    refreshHint();
    const anchor = hit.kind === 'mark'
      ? noteMarks.find((m) => m.id === hit.id)?.rect
      : noteCopies.find((c) => c.id === hit.id)?.rect;
    if (anchor) {
      chip.show(anchor, [{
        id: 'delete',
        label: '删除',
        danger: true,
        onClick: () => { deleteSelectedNote(); },
      }], view);
    }
    draw();
    publishDebug();
  }

  /** 删掉选中的标记（连带它的副本）或副本。 */
  function deleteSelectedNote(): boolean {
    const sel = selectedNote;
    if (!sel) return false;
    selectedNote = null;
    chip.hide();
    if (sel.kind === 'mark') {
      const mark = noteMarks.find((m) => m.id === sel.id);
      if (!mark) return false;
      const markIndex = noteMarks.indexOf(mark);
      const copies = noteCopies.filter((c) => c.markId === mark.id);
      const slots = copies.map((copy) => ({ copy, index: noteCopies.indexOf(copy) }));
      const remove = (): void => {
        const at = noteMarks.indexOf(mark);
        if (at >= 0) noteMarks.splice(at, 1);
        for (const c of copies) {
          const i = noteCopies.indexOf(c);
          if (i >= 0) noteCopies.splice(i, 1);
        }
        if (pendingNote?.markId === mark.id) pendingNote = null;
      };
      remove();
      timeline.push({
        label: '删除注释',
        undo: () => {
          if (!noteMarks.includes(mark)) noteMarks.splice(Math.min(markIndex, noteMarks.length), 0, mark);
          for (const slot of [...slots].sort((a, b) => a.index - b.index)) {
            if (!noteCopies.includes(slot.copy)) {
              noteCopies.splice(Math.min(slot.index, noteCopies.length), 0, slot.copy);
            }
          }
          rebuildOutcomes();
          refreshHint();
        },
        redo: () => {
          remove();
          dropMissingNoteRefs();
          rebuildOutcomes();
          refreshHint();
        },
      });
    } else {
      const copy = noteCopies.find((c) => c.id === sel.id);
      if (!copy) return false;
      const index = noteCopies.indexOf(copy);
      noteCopies.splice(index, 1);
      timeline.push({
        label: '删除注释',
        undo: () => {
          if (!noteCopies.includes(copy)) noteCopies.splice(Math.min(index, noteCopies.length), 0, copy);
          rebuildOutcomes();
          refreshHint();
        },
        redo: () => {
          const i = noteCopies.indexOf(copy);
          if (i >= 0) noteCopies.splice(i, 1);
          dropMissingNoteRefs();
          rebuildOutcomes();
          refreshHint();
        },
      });
    }
    updateButtons();
    rebuildOutcomes();
    refreshHint();
    draw();
    renderDetails(computeRows());
    return true;
  }

  /**
   * 函数模式下手势结束：画十字呼出坐标轴、点选/删除模块，或在模块里画一条线。
   *
   * 手势包围盒对角线不到 24px 是点按，不是画线：点在模块里选中它，点在外面取消。
   * 第一笔是横线或竖线时先记着，第二笔垂直交叉就生成坐标轴模块；
   * 在模块里画的线：贴着已有解析式就自动贴合，直线校准成 y = ax + b（竖直线 x = k·y + c），
   * 其它曲线让用户挑「二次函数」还是「其他函数」。
   */
  function commitGraphGesture(points: readonly { x: number; y: number }[]): void {
    if (points.length === 0) return;
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const x0 = Math.min(...xs);
    const x1 = Math.max(...xs);
    const y0 = Math.min(...ys);
    const y1 = Math.max(...ys);
    const w = x1 - x0;
    const h = y1 - y0;
    const mid = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
    const first = points[0]!;
    const last = points[points.length - 1]!;

    // 点一下不是画线：对角线太短就按点按算
    if (Math.hypot(w, h) < 24) {
      const hit = graphs.find((m) => graphHit(m, last, 0));
      pendingGraphChoice = null;
      pendingGraphAxis = null;
      if (hit) {
        selectedGraphId = hit.id;
        setStatus('已选中坐标轴，按 Delete 或点「删除」删掉它', 'done');
      } else {
        selectedGraphId = null;
      }
      refreshHint();
      syncGraphChip();
      draw();
      flushDraw();
      return;
    }

    // 一画线就不是点选了
    if (selectedGraphId) {
      selectedGraphId = null;
      syncGraphChip();
    }

    // 落在已有模块里：画的是曲线
    const target = graphs.find(
      (m) => graphHit(m, mid, 8) || graphHit(m, first, 8) || graphHit(m, last, 8),
    );
    if (target) {
      commitGraphCurve(target, points);
      return;
    }
    const horizontal = w >= 24 && h <= Math.max(18, w * 0.4);
    const vertical = h >= 24 && w <= Math.max(18, h * 0.4);
    if (!horizontal && !vertical) {
      setStatus('画一个十字（一横一竖交叉）呼出坐标轴；在坐标轴里画线会校准成函数', 'warn');
      draw();
      return;
    }
    const seg = { a: first, b: last, horizontal };
    if (!pendingGraphAxis) {
      pendingGraphAxis = seg;
      setStatus(horizontal ? '再画一条竖线穿过它，就能呼出坐标轴' : '再画一条横线穿过它，就能呼出坐标轴', 'done');
      refreshHint();
      draw();
      return;
    }
    if (pendingGraphAxis.horizontal === seg.horizontal) {
      pendingGraphAxis = seg;
      refreshHint();
      draw();
      return;
    }
    const hSeg = pendingGraphAxis.horizontal ? pendingGraphAxis : seg;
    const vSeg = pendingGraphAxis.horizontal ? seg : pendingGraphAxis;
    // 两条线要交叉：横线的 y 落在竖线范围内，竖线的 x 落在横线范围内
    const hy = (hSeg.a.y + hSeg.b.y) / 2;
    const hx0 = Math.min(hSeg.a.x, hSeg.b.x);
    const hx1 = Math.max(hSeg.a.x, hSeg.b.x);
    const vx = (vSeg.a.x + vSeg.b.x) / 2;
    const vy0 = Math.min(vSeg.a.y, vSeg.b.y);
    const vy1 = Math.max(vSeg.a.y, vSeg.b.y);
    const tol = 12;
    if (vx < hx0 - tol || vx > hx1 + tol || hy < vy0 - tol || hy > vy1 + tol) {
      pendingGraphAxis = seg;
      setStatus('两条线要交叉才会变成坐标轴', 'warn');
      refreshHint();
      draw();
      return;
    }
    const module = createGraphModule(
      `graph-${++graphSeq}`,
      { a: hSeg.a, b: hSeg.b },
      { a: vSeg.a, b: vSeg.b },
    );
    graphs.push(module);
    pendingGraphAxis = null;
    timeline.push({
      label: '放坐标轴',
      undo: () => {
        const at = graphs.indexOf(module);
        if (at >= 0) graphs.splice(at, 1);
      },
      redo: () => {
        if (!graphs.includes(module)) graphs.push(module);
      },
    });
    updateButtons();
    refreshGraphRelations();
    refreshHint();
    syncGraphChip();
    draw();
    flushDraw();
    setStatus('坐标轴放好了：在轴上随手画线校准，或写个 y = ... 解析式', 'done');
  }

  /** 在已有的坐标轴模块里画了一条线。 */
  function commitGraphCurve(
    module: GraphModule,
    points: readonly { x: number; y: number }[],
  ): void {
    if (points.length < 2) return;
    pendingGraphChoice = null;
    syncGraphChip();
    // 模块已有解析式、又是沿着它画的：自动贴合（重画成解析式曲线）
    if (module.relation && module.source !== 'free' && liesOnRelation(module, module.relation, points)) {
      draw();
      flushDraw();
      setStatus(`已贴合解析式 ${module.label ?? ''}`, 'done');
      return;
    }
    const kind = describePoints(points);
    if (!kind.ok) {
      setStatus('这一笔太短了', 'warn');
      draw();
      return;
    }
    const before = snapshotGraph(module);
    const math = toMathPoints(module, points);
    if (kind.value === 'line') {
      const fit = fitLine(math);
      if (!fit) {
        setStatus('这条线校准不了，画一条不竖直的试试', 'warn');
        draw();
        return;
      }
      const { relation, label } = fit.vertical ? xLineRelation(fit.k, fit.c) : lineRelation(fit.a, fit.b);
      module.relation = relation;
      module.label = label;
      module.source = 'fit-line';
      delete module.freehand;
      delete module.rowSignature;
      delete module.own;
      const after = snapshotGraph(module);
      timeline.push({
        label: '校准成直线',
        undo: () => applyGraphSnapshot(module, before),
        redo: () => applyGraphSnapshot(module, after),
      });
      updateButtons();
      draw();
      flushDraw();
      setStatus(`已校准成直线 ${label}`, 'done');
      return;
    }
    // 认不出的曲线：让用户挑二次函数还是其他函数
    pendingGraphChoice = { moduleId: module.id, points: points.slice() };
    syncGraphChip();
    draw();
    flushDraw();
    setStatus('认不出这条曲线：选「二次函数」校准，或「其他函数」保留原样');
  }

  /**
   * 注释模式下手势结束：点一下选中、圈 / 划线选中结果，或者画箭头放一份副本。
   *
   * 选中结果之后的下一条手势就是箭头：箭头指到哪儿，
   * 哪儿就落一份结果的副本（能参与计算的挂到旁边的式子上，不能的单独画）。
   */
  function commitNoteGesture(points: readonly { x: number; y: number }[]): void {
    if (points.length < 2) return;
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const x0 = Math.min(...xs);
    const y0 = Math.min(...ys);
    const box: Box = { x: x0, y: y0, w: Math.max(...xs) - x0, h: Math.max(...ys) - y0 };
    const from = points[0]!;
    const to = points[points.length - 1]!;

    // 没拖动：点到了标记/副本就选中，点空白取消选中，也取消等着画箭头的那个结果
    if (box.w <= TAP_SLOP && box.h <= TAP_SLOP) {
      flushDraw();
      const rows = computeRows();
      const hit = hitNote(noteMarks, noteCopies, { x: to.x, y: to.y }, noteRadiusAt({ x: to.x, y: to.y }, rows));
      if (hit) {
        selectNote(hit);
        return;
      }
      const hadSelection = selectedNote !== null;
      const hadPending = pendingNote !== null;
      if (hadSelection) {
        selectedNote = null;
        chip.hide();
      }
      if (hadPending) pendingNote = null;
      if (hadSelection || hadPending) {
        refreshHint();
        draw();
        publishDebug();
      }
      return;
    }

    if (pendingNote) {
      const text = pendingNote.text;
      const markId = pendingNote.markId;
      // 副本字号从源结果高度推出来，再收进可用宽度
      const preferred = clamp(pendingNote.rect.h * 0.95, 14, 64);
      const rect = layoutCopyRect(text, to.x, to.y, preferred);
      const copy: NoteCopy = {
        id: `note-${++noteSeq}`,
        markId,
        text,
        rect,
        arrow: { from, to },
      };
      pendingNote = null;
      noteCopies.push(copy);
      selectedNote = null;
      chip.hide();
      refreshHint();
      timeline.push({
        label: '放一份结果副本',
        undo: () => {
          const at = noteCopies.indexOf(copy);
          if (at >= 0) noteCopies.splice(at, 1);
          dropMissingNoteRefs();
          rebuildOutcomes();
          refreshHint();
        },
        redo: () => {
          if (!noteCopies.includes(copy)) noteCopies.push(copy);
          rebuildOutcomes();
          refreshHint();
        },
      });
      updateButtons();
      rebuildOutcomes();
      draw();
      renderDetails(computeRows());
      setStatus(`已把「${text}」放到箭头处`, 'done');
      return;
    }

    // 圈 / 划线：找圈到的结果文字（划线在字下面，容一点距离；pad 跟着行高走）
    const rows = computeRows();
    const rowById = new Map(rows.map((r) => [r.signature, r.bbox]));
    let best: { text: string; rect: Box; source: Box } | null = null;
    let bestScore = 0;
    for (const res of resultRects) {
      const rowBox = rowById.get(res.signature);
      const pad = noteRadiusFor(rowBox?.h);
      const area = { x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2 };
      const inter = intersectionArea(area, res.rect);
      if (inter <= 0) continue;
      const score = inter / Math.max(1, res.rect.w * res.rect.h);
      if (score > bestScore) {
        bestScore = score;
        // 结果画在行右边，和笔迹的包围盒不重叠（findSourceRow 靠重叠找行）——
        // 记下结果所属那一行原来的位置，笔迹变了靠它找回那一行
        best = { text: res.text, rect: res.rect, source: rowBox ?? res.rect };
      }
    }
    if (!best || bestScore < 0.05) {
      setStatus('没有圈到结果：圈一下或划一下右边的答案', 'warn');
      draw();
      return;
    }
    const mark: NoteMark = {
      id: `note-${++noteSeq}`,
      kind: box.h >= best.rect.h * 0.6 ? 'circle' : 'underline',
      rect: box,
      text: best.text,
      source: best.source,
    };
    noteMarks.push(mark);
    pendingNote = { markId: mark.id, text: best.text, rect: best.rect };
    selectedNote = null;
    chip.hide();
    refreshHint();
    const markIndex = noteMarks.indexOf(mark);
    const pending = { markId: mark.id, text: best.text, rect: best.rect };
    timeline.push({
      label: '圈选结果',
      undo: () => {
        const at = noteMarks.indexOf(mark);
        if (at >= 0) noteMarks.splice(at, 1);
        if (pendingNote?.markId === mark.id) pendingNote = null;
        dropMissingNoteRefs();
        refreshHint();
      },
      redo: () => {
        if (!noteMarks.includes(mark)) noteMarks.splice(Math.min(markIndex, noteMarks.length), 0, mark);
        pendingNote = pending;
        refreshHint();
      },
    });
    updateButtons();
    draw();
    publishDebug();
    setStatus(`已选中「${best.text}」：画个箭头把结果放到要用的地方`, 'done');
  }

  /** 点落在哪个框里（最里面的那个：面积最小的）；不在任何框里返回 undefined。 */
  function innermostRegionAt(point: { x: number; y: number }): Box | undefined {
    let best: Box | undefined;
    for (const box of regions) {
      if (point.x < box.x || point.x > box.x + box.w) continue;
      if (point.y < box.y || point.y > box.y + box.h) continue;
      if (!best || boxArea(box) < boxArea(best)) best = box;
    }
    return best;
  }

  /** 记一条改分行的操作并马上按新行重读。 */
  function addRowEdit(edit: RowEdit): void {
    rowEdits.push(edit);
    timeline.push({
      label: edit.kind === 'merge' ? '把两行并成一行' : '把一行拆成两行',
      undo: () => {
        const at = rowEdits.indexOf(edit);
        if (at >= 0) rowEdits.splice(at, 1);
      },
      redo: () => {
        if (!rowEdits.includes(edit)) rowEdits.push(edit);
      },
      // 改过分行，撤销/重做后必须重新识别，否则结果还是按旧分行算的
      recognize: true,
    });
    updateButtons();
    void recognize();
  }

  /**
   * 框选模式下抬手：看拖出来的是什么。
   *
   * - 点一下框里：删掉这个框（最里面的那个）；
   * - 横着拖一条细长的线（在上下两行之间）：把这两行并成一行 ——
   *   自动分行把一个式子切成两半时用它；
   * - 竖着拖一条细长的线（穿过一行）：把这一行从那条线处拆成两行 ——
   *   自动分行把两个式子并成一行时用它；
   * - 其余的是一个框：框里的行是一道题，框外同一竖带里的行是上下文。
   */
  function commitRegion(drag: { x0: number; y0: number; x1: number; y1: number }): void {
    const x = Math.min(drag.x0, drag.x1);
    const y = Math.min(drag.y0, drag.y1);
    const w = Math.abs(drag.x1 - drag.x0);
    const h = Math.abs(drag.y1 - drag.y0);
    const box: Box = { x, y, w, h };

    // 点一下：删掉点中的框
    if (w < 10 && h < 10) {
      const hit = innermostRegionAt({ x: drag.x1, y: drag.y1 });
      if (!hit) {
        draw();
        return;
      }
      const at = regions.indexOf(hit);
      if (at >= 0) regions.splice(at, 1);
      timeline.push({
        label: '删掉题区',
        undo: () => {
          if (!regions.includes(hit)) regions.push(hit);
          rebuildOutcomes();
        },
        redo: () => {
          const i = regions.indexOf(hit);
          if (i >= 0) regions.splice(i, 1);
          rebuildOutcomes();
        },
      });
      updateButtons();
      rebuildOutcomes();
      draw();
      renderDetails(computeRows());
      setStatus('已删除这个框', 'done');
      return;
    }
    // 误触：太小不算
    if (box.w < 10 || box.h < 10) {
      draw();
      return;
    }

    const rows = computeRows();
    // 横着拖一条细长的线：并掉相邻的两行
    if (w >= 3 * h) {
      const rowH = Math.max(24, ...rows.map((r) => r.bbox.h));
      const slack = Math.max(rowH * 1.2, 40);
      const near = rows
        .filter((r) => r.bbox.x < x + w && r.bbox.x + r.bbox.w > x)
        .map((r) => ({
          row: r,
          dy: Math.max(0, Math.max(y - (r.bbox.y + r.bbox.h), r.bbox.y - (y + h))),
        }))
        .filter((r) => r.dy <= slack)
        .sort((a, b) => a.dy - b.dy);
      if (near.length >= 2) {
        const ids = near.slice(0, 2).map((r) => r.row.signature);
        addRowEdit({ kind: 'merge', ids });
        setStatus('两行并成一行', 'done');
        return;
      }
    }
    // 竖着拖一条细长的线：把穿过的那一行拆开
    if (h >= 3 * w) {
      const lineX = x + w / 2;
      const crossed = rows.filter(
        (r) => r.bbox.y < y + h && r.bbox.y + r.bbox.h > y && r.bbox.x < lineX && r.bbox.x + r.bbox.w > lineX,
      );
      if (crossed.length === 1) {
        addRowEdit({ kind: 'split', id: crossed[0]!.signature, x: lineX });
        setStatus('这一行从线处拆成两行', 'done');
        return;
      }
    }

    regions.push(box);
    timeline.push({
      label: '框选题区',
      undo: () => {
        const i = regions.indexOf(box);
        if (i >= 0) regions.splice(i, 1);
        rebuildOutcomes();
      },
      redo: () => {
        if (!regions.includes(box)) regions.push(box);
        rebuildOutcomes();
      },
    });
    updateButtons();
    rebuildOutcomes();
    draw();
    renderDetails(computeRows());
    setStatus('框里的式子是要算的题，框外的等式给它提供变量的值', 'done');
  }

  /** 画框：只有框选模式才画，平时纸面干干净净。 */
  function drawRegions(): void {
    if (mode !== 'region' && !regionDrag) return;
    ctx.save();
    ctx.strokeStyle = 'rgba(47, 99, 216, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    for (const box of regions) {
      ctx.strokeRect(box.x, box.y, box.w, box.h);
    }
    if (regionDrag) {
      const x = Math.min(regionDrag.x0, regionDrag.x1);
      const y = Math.min(regionDrag.y0, regionDrag.y1);
      ctx.strokeRect(x, y, Math.abs(regionDrag.x1 - regionDrag.x0), Math.abs(regionDrag.y1 - regionDrag.y0));
    }
    ctx.restore();
  }

  function drawEraserCursor(): void {
    if (!eraserPoint) return;
    ctx.save();
    ctx.beginPath();
    ctx.arc(eraserPoint.x, eraserPoint.y, 14, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(47, 99, 216, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = 'rgba(47, 99, 216, 0.1)';
    ctx.fill();
    ctx.restore();
  }

  // ---------- 题区 ----------

  /** 每行的上下文变量与是否出答案，由 rebuildOutcomes 填好 */
  const rowVars = new Map<string, Record<string, number[]>>();
  const rowShows = new Map<string, boolean>();

  /**
   * 按题区把行分组。
   *
   * 用户框过的行是一道题（最后一行是要算的式子，其余是上下文）；
   * 没框的行各自成题，同一带里的其余行是它的上下文。
   */
  function computeProblems(rows: readonly RowView[]): ProblemView<RowView>[] {
    return computeProblemsIn(
      rows,
      regions,
      (row, region) => overlap(row.bbox, region) > IN_REGION_THRESHOLD,
    );
  }

  /** 这一行挂着的副本拆成的记号；挂在行最前面，按副本从左到右排。 */
  function borrowedTokensFor(signature: string, line: RecognizedLine): CopyToken[] {
    const attached = rowCopies.get(signature) ?? rowCopies.get(line.id) ?? [];
    const out: CopyToken[] = [];
    for (const { copy, tokens } of attached) {
      for (const text of tokens) {
        out.push({ text, confidence: 1, bbox: copy.rect, copyId: copy.id });
      }
    }
    return out;
  }

  /** 一行套上手动修改之后，再把借来的副本记号拼在最前面。 */
  function lineWithBorrowed(
    line: RecognizedLine,
    tokens: readonly RecognizedToken[],
    layout: LayoutNode | undefined,
    borrowed: readonly CopyToken[],
  ): NoteLine {
    return { ...line, tokens: [...borrowed, ...tokens], layout };
  }

  /** 上下文里的等式给题提供变量的值。 */
  function contextVars(rows: readonly RowView[]): Record<string, number[]> {
    const lines = rows.map((row) => findLine(row)).filter((l): l is RecognizedLine => !!l);
    return contextVarsOf(lines);
  }

  /** 一行（套上手动修改之后）解析出来的式子。 */
  function parsedOfLine(line: RecognizedLine) {
    const lexemes = line.tokens.map((t) => ({ text: t.text, confidence: t.confidence ?? 1 }));
    const structured = line.layout && hasStructure(line.layout);
    return structured ? parseLayout(line.layout!) : parse(lexemes);
  }

  /**
   * 框里的方程组：两条以上不是赋值的方程、未知数不止一个时，把它们一起解。
   *
   * 不满足条件返回 null，照原来的路子一行一行读（单条多元方程会给出说明）。
   */
  function solveRegionSystem(problem: ProblemView<RowView>): Interpretation | null {
    if (!problem.region) return null;
    const eqs: Expr[] = [];
    for (const row of problem.rows) {
      const line = findLine(row);
      if (!line) return null;
      const applied = applyEdits(line.layout, line.tokens, tokenEdits.get(row.signature));
      const borrowed = borrowedTokensFor(row.signature, line);
      const parsed = parsedOfLine({ ...line, tokens: [...borrowed, ...applied.tokens], layout: applied.layout });
      if (!parsed.ok) return null;
      const expr = parsed.value;
      if (expr.kind !== 'equation') return null;
      // 赋值（x = 3）是上下文给定值，不算方程
      const bind = readBinding(expr);
      if (bind.ok && bind.value) continue;
      eqs.push(expr);
    }
    if (eqs.length < 2) return null;
    const names = new Set(eqs.flatMap((e) => varsIn(e)));
    if (names.size < 2) return null;
    const read = interpretSystem(eqs);
    return read.ok ? read.value : null;
  }

  /** 把方程组的解落到框里的行上：最后一行出答案，其余行只显示式子。 */
  function applySystemOutcome(problem: ProblemView<RowView>, read: Interpretation): void {
    for (const row of problem.rows) {
      const line = findLine(row);
      if (!line) continue;
      const applied = applyEdits(line.layout, line.tokens, tokenEdits.get(row.signature));
      const borrowed = borrowedTokensFor(row.signature, line);
      const tokens: CopyToken[] = [...borrowed, ...applied.tokens];
      const layout = applied.layout;
      const structured = layout && hasStructure(layout);
      const expression = structured ? formatLayout(layout!) : formatLexemes(tokens);
      const isExpression = row === problem.expression;
      const outcome: LineOutcome = {
        line: lineWithBorrowed(line, applied.tokens, layout, borrowed),
        source: line,
        expression,
        result: isExpression ? read.result : '',
        unknown: false,
        edited: applied.edited,
        resultBelow: false,
        keepSize: 0,
        ...(isExpression && read.error ? { error: read.error } : {}),
        ...(!isExpression ? { noAnswer: true } : {}),
        ...(isExpression && read.defines && Object.keys(read.defines).length ? { defines: read.defines } : {}),
      };
      measureOutcome(outcome, row.bbox);
      outcomeCache.set(row.signature, outcome);
    }
  }

  /** 重新按题算出每一行的结果。题区变了不用重跑识别，只要重算结果。 */
  function rebuildOutcomes(): void {
    if (!lastResult) return;
    refreshGraphRelations();
    let rows = computeRows();
    buildOutcomesFor(rows);
    // 笔迹改了之后，圈与副本跟着走：原行没了就删掉、结果变了就更文本。
    // 这是笔迹改动的后果，不进撤销栈。
    if (reconcileNotes(rows)) {
      rows = computeRows();
      buildOutcomesFor(rows);
      reconcileNotes(rows);
    }
  }

  function buildOutcomesFor(rows: RowView[]): void {
    const problems = computeProblems(rows);
    rowVars.clear();
    rowShows.clear();

    const build = (row: RowView, vars: Record<string, number[]>, showAnswer: boolean): void => {
      const line = findLine(row);
      if (!line) return;
      // 手动改过的行以用户的修改为准：笔迹没变，就不让识别结果再覆盖它。
      // 但副本增减了要按新的副本重算 —— 借来的记号不进 tokenEdits，重算也不会丢修改。
      const cached = outcomeCache.get(row.signature);
      const hadCopies = cached?.line.tokens.some((t) => t.copyId !== undefined) ?? false;
      const hasCopies = rowCopies.has(row.signature);
      if (tokenEdits.has(row.signature) && cached && !hadCopies && !hasCopies) return;
      outcomeCache.set(row.signature, buildOutcome(line, row.signature, row.bbox, vars, showAnswer));
    };

    // 每道题自己上下文里给定的值（赋值）
    const own = new Map<ProblemView<RowView>, Record<string, number[]>>();
    for (const problem of problems) own.set(problem, contextVars(problem.context));
    const byRegion = new Map<RegionNode, ProblemView<RowView>>();
    for (const problem of problems) if (problem.region) byRegion.set(problem.region, problem);

    // 大题区给定的值往下传：从外到内，外层说了算
    const inherited = new Map<RegionNode, Record<string, number[]>>();
    const depthOf = (p: ProblemView<RowView>): number => p.region?.depth ?? 0;
    for (const problem of [...problems].sort((a, b) => depthOf(a) - depthOf(b))) {
      if (!problem.region) continue;
      const merged: Record<string, number[]> = {};
      for (const ancestor of problem.path) {
        mergeVars(merged, inherited.get(ancestor) ?? {});
        const above = byRegion.get(ancestor);
        if (above) mergeVars(merged, own.get(above) ?? {});
      }
      inherited.set(problem.region, merged);
    }

    // 小题区先算：算出来的结果往上回流
    const results = new Map<RegionNode, Record<string, number[]>>();
    for (const problem of [...problems].sort((a, b) => depthOf(b) - depthOf(a))) {
      const outer = problem.region ? inherited.get(problem.region) ?? {} : {};
      const inner: Record<string, number[]> = {};
      if (problem.region) {
        for (const child of problem.region.children) mergeVars(inner, results.get(child) ?? {});
      }
      const vars = mergeScope(outer, own.get(problem) ?? {}, inner);
      // 框里的方程组：两条以上一次方程一起解
      const system = solveRegionSystem(problem);
      if (system) {
        applySystemOutcome(problem, system);
        for (const row of problem.rows) {
          rowVars.set(row.signature, vars);
          rowShows.set(row.signature, row === problem.expression);
        }
      } else {
        build(problem.expression, vars, true);
        rowVars.set(problem.expression.signature, vars);
        rowShows.set(problem.expression.signature, true);
        // 题里的其他行（框里但不是最后一行）：不单独出答案
        for (const row of problem.rows) {
          if (row === problem.expression) continue;
          build(row, vars, false);
          rowVars.set(row.signature, vars);
          rowShows.set(row.signature, false);
        }
      }
      // 这一层定下来的变量往上回流
      if (problem.region) {
        const defined: Record<string, number[]> = {};
        for (const row of problem.rows) {
          mergeVars(defined, outcomeCache.get(row.signature)?.defines ?? {});
        }
        results.set(problem.region, defined);
      }
    }

    const live = new Set(rows.map((r) => r.signature));
    for (const key of [...outcomeCache.keys()]) {
      if (!live.has(key)) outcomeCache.delete(key);
    }
    for (const key of [...tokenEdits.keys()]) {
      if (!live.has(key)) tokenEdits.delete(key);
    }
    for (const key of [...trigUnits.keys()]) {
      if (!live.has(key)) trigUnits.delete(key);
    }
  }

  // ---------- 识别 ----------

  function scheduleRecognize(): void {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => { void recognize(); }, IDLE_DELAY_MS);
  }

  async function recognize(): Promise<void> {
    if (strokes.length === 0) {
      outcomeCache.clear();
      tokenEdits.clear();
      closeEditor();
      // 纸面擦空了：圈与副本的来源行没了，跟着一起失效
      for (const mark of [...noteMarks]) dropMark(mark);
      rowCopies.clear();
      attachedCopyIds.clear();
      refreshHint();
      refreshGraphRelations();
      renderDetails([]);
      setStatus(null);
      recognizedCount = 0;
      publishDebug();
      draw();
      return;
    }
    if (recognizing) {
      recognizePending = true;
      return;
    }
    recognizing = true;
    const started = performance.now();
    setStatus('识别中');
    let batch: Stroke[] | null = null;
    try {
      if (!recognizer) recognizer = await createRecognizer();
      // 这次识别认的是哪一批笔迹：识别是异步的，算完时用户可能又写了新的一笔
      batch = strokes;
      const result = await recognizer.recognize(batch, { rowEdits });

      // 算的过程中笔迹又变了：这份结果对应的是旧笔迹，不能盖到新笔迹上；
      // 也别报"已识别"（否则等结果的一方会以为算的是最新这笔）。新笔迹的识别随后会跑
      if (strokes !== batch) return;

      lastResult = result;
      refreshGraphRelations();
      rebuildOutcomes();
      const elapsed = performance.now() - started;
      lastElapsed = elapsed;
      reviewNote = result.note ?? null;
      draw();
      renderDetails(computeRows());
      setStatus(`识别完成 · ${formatElapsed(elapsed)}`, result.note ? 'warn' : 'done');
      // 这一批笔迹的结果出来了：E2E 靠它判断结果是不是当前的
      recognizedCount = batch.length;
      publishDebug();
    } catch (error) {
      const elapsed = performance.now() - started;
      lastElapsed = elapsed;
      setStatus(`识别失败 · ${formatElapsed(elapsed)}`, 'error');
      // 失败的若已是旧笔迹，留给新笔迹那一轮去报；失败的正是当前这批才记数
      if (!batch || strokes === batch) recognizedCount = strokes.length;
      publishDebug();
      console.error('识别失败', error);
    } finally {
      recognizing = false;
      if (recognizePending) {
        recognizePending = false;
        void recognize();
      }
    }
  }

  let statusTimer = 0;

  function setStatus(text: string | null, state: 'busy' | 'done' | 'error' | 'warn' = 'busy'): void {
    window.clearTimeout(statusTimer);
    if (!text) {
      statusPill.hidden = true;
      return;
    }
    statusPill.hidden = false;
    statusPill.dataset.state = state;
    statusText.textContent = text;
    if (state === 'done' || state === 'warn') {
      statusTimer = window.setTimeout(() => { statusPill.hidden = true; }, 2200);
    }
  }

  /**
   * 组装识别后端。
   *
   * 端侧符号模型快，但切分在潦草手写上会出错；
   * 多模态模型看整行图像，慢一些但更稳。
   * 默认串成一条链：首选引擎的结果解析不成算式时，自动换用另一个复核。
   */
  async function createRecognizer(): Promise<Recognizer> {
    const backends = registry.list();
    // 服务没就绪或本机没装模型时，多模态后端不参与识别
    const usable = backends.filter(
      (b) => b.available && (b.id !== 'vlm-local' || (vlmReady && vlmModelPresent)),
    );
    const preferred = usable.find((b) => b.id === settings.backendId) ?? usable[0] ?? backends[0]!;
    const verify = settings.verifyWithVlm
      ? usable.find((b) => b.id !== preferred.id && b.id === 'vlm-local')
      : undefined;

    const create = async (id: string): Promise<Recognizer> => {
      const descriptor = registry.get(id);
      if (!descriptor) throw new Error(`没有可用的识别后端：${id}`);
      return descriptor.create();
    };

    try {
      const built = await buildRecognizer(create, preferred, verify);
      detailNote.textContent = built.note;
      return built.recognizer;
    } catch (error) {
      let lastError: unknown = error;
      for (const descriptor of backends) {
        if (descriptor.id === preferred.id) continue;
        try {
          const instance = await descriptor.create();
          detailNote.textContent = `${descriptor.label}（回退）`;
          return instance;
        } catch (e) {
          lastError = e;
        }
      }
      throw lastError instanceof Error ? lastError : new Error('没有可用的识别后端');
    }
  }

  /**
   * 识别结果 → 这一行的结果。
   *
   * 先套上用户的手动修改，再解析求值；修改和识别结果对不上时把修改丢掉。
   * 结果接在哪、式子多大也在此刻按当前可见范围定下来，
   * 这样之后拖动画布不会让已经写好的结果跳来跳去。
   */
  function buildOutcome(
    source: RecognizedLine,
    signature: string,
    row: Box,
    vars: Record<string, number[]>,
    showAnswer: boolean,
  ): LineOutcome {
    const edits = tokenEdits.get(signature);
    // 修改同时套到记号流与结构树上：
    // 有结构的行（分式、根号、上下标）走的是结构树，
    // 只换记号流的话用户点一下改个符号，纸面上纹丝不动。
    const applied = applyEdits(source.layout, source.tokens, edits);
    if (edits && !applied.edited) tokenEdits.delete(signature);
    // 手动修改只作用在原始笔迹的记号上；借来的副本记号最后拼在最前面
    const borrowed = borrowedTokensFor(signature, source);
    const outcome = evaluateLine(
      lineWithBorrowed(source, applied.tokens, applied.layout, borrowed),
      source,
      applied.edited,
      vars,
      showAnswer,
      trigUnitOf(signature),
    );
    measureOutcome(outcome, row);
    return outcome;
  }

  function evaluateLine(
    line: NoteLine,
    source: RecognizedLine,
    edited: boolean,
    vars: Record<string, number[]>,
    showAnswer: boolean,
    trigUnit: TrigUnit,
  ): LineOutcome {
    // 置信度拿不到时是空的，此时不能因为"没有把握"就把结果判成未知
    const known = line.tokens.map((t) => t.confidence).filter((c): c is number => c !== undefined);
    const minConfidence = known.length ? Math.min(...known) : undefined;
    const lexemes = line.tokens.map((t) => ({ text: t.text, confidence: t.confidence ?? 1 }));
    // 有上下结构（分式、根号、上下标）时走结构树：
    // 分子分母上下叠着，扁平的那串记号拼不出原意
    const structured = line.layout && hasStructure(line.layout);
    const expression = structured ? formatLayout(line.layout!) : formatLexemes(line.tokens);
    // 识别得不够自信：结果照常给，只是提醒一句可能不准
    const unsure = minConfidence !== undefined && minConfidence < UNKNOWN_CONFIDENCE;
    const base = { line, source, edited, expression, minConfidence, lowConfidence: unsure, resultBelow: false, keepSize: 0, bindings: {} as Record<string, number[]> };

    // 竖式：几行是一道题，答案只出在最后一行
    if (line.column) {
      if (!line.column.last) {
        return { ...base, result: '', unknown: false, noAnswer: true };
      }
      const { op, top, bottom, result } = line.column;
      return {
        ...base,
        expression: `${top} ${op} ${bottom}`,
        result,
        unknown: false,
      };
    }

    const parsed = structured ? parseLayout(line.layout!) : parse(lexemes);
    if (!parsed.ok) {
      // 出错的位置指回来源词素：只有这一个符号看不懂，整行别作废
      const span = parsed.error.span;
      const at = span
        ? Math.min(Math.max(span[0], 0), Math.max(0, line.tokens.length - 1))
        : undefined;
      return {
        ...base,
        result: '',
        unknown: false,
        error: parsed.error.message,
        ...(at !== undefined && line.tokens.length ? { errorAt: at } : {}),
      };
    }
    // 怎么读这一行，由 core 的解释器说了算：
    // 是算式、是赋值、是方程还是不等式，规则都在 core 里一处。
    // 界面上不再认识 equation / inequality 这些形态。
    // 模型挑了一个解释器就用它挑的；挑错或没挑，core 按自己的顺序兜底。
    const read = interpret(parsed.value, { vars, fns: {}, trigUnit }, line.kind);
    if (!read.ok) {
      return { ...base, result: '', unknown: false, error: read.error.message };
    }
    const out = read.value;
    return {
      ...base,
      expression: out.expression ?? expression,
      result: out.result,
      // 置信度低只提示，不换掉结果：
      // 解析成功就有一个确定的结果，把它换成「?」是倒退 ——
      // 「1+1=2」里的加号认不准，不该让整行的答案消失。
      unknown: false,
      ...(out.error ? { error: out.error } : {}),
      // 这一行是题的一部分（框里但不是最后一行），不单独出答案
      ...(out.answer && showAnswer ? {} : { noAnswer: true }),
      ...(Object.keys(out.uses).length ? { bindings: out.uses } : {}),
      ...(Object.keys(out.defines).length ? { defines: out.defines } : {}),
    };
  }

  /**
   * 答案的字号。
   *
   * 答案跟规整后的式子同一档：写多大，答案就有多大。
   * 原来答案只有式子的一半高，看上去像脚注，不像结论 ——
   * 这个应用的价值就在这一行最后那个数上，它不该是最小的那个字。
   */
  function answerSize(row: Box, tokens: readonly { text: string; bbox: Box }[]): number {
    const char = rowCharHeight(tokens, row.h);
    const scale = char / Math.max(1, inkHeight(inkMetrics('0')));
    return clamp(scale * REF_SIZE * 0.9, 16, 72);
  }

  /** 按当前可见范围定下结果的位置与保留笔迹模式的字号。 */
  function measureOutcome(o: LineOutcome, row: Box): void {
    const visibleRight = paperWidth() - view.x - 14;
    const resultText = `= ${o.unknown ? '?' : o.result}`;
    const right = Math.max(row.x + row.w, ...o.line.tokens.map((t) => t.bbox.x + t.bbox.w));

    o.keepSize = fitTypesetSize(
      ctx,
      o.expression,
      clamp(row.h * 0.55, 13, 20),
      Math.max(60, visibleRight - row.x - 4),
      { color: PRINT_COLOR },
    );
    const need = Math.max(
      measureTypeset(ctx, resultText, answerSize(row, o.line.tokens), { weight: 700 }),
      measureTypeset(ctx, resultText, o.keepSize * 1.15, { weight: 700 }),
    );
    o.resultBelow = right + 14 + GLYPH_OVERHANG + need > visibleRight;
  }

  /** 这一行的文字说明：运算过程与所用引擎。 */
  function explainNotes(o: LineOutcome): string[] {
    const notes: string[] = [];
    if (o.error) {
      notes.push(o.error);
      return notes;
    }
    // 题区里的变量代进去了：式子里看不出原来的变量，底要留在这儿
    const bound = Object.entries(o.bindings ?? {});
    if (bound.length) {
      const parts = bound.map(([name, list]) => `${name}=${list.map(formatNumber).join(' 或 ')}`);
      notes.push(`题区里 ${parts.join('，')}，已代入`);
    }
    // 竖式：写出逐列过程（加减乘除都有）
    if (o.line.column && o.line.column.last) {
      for (const step of columnSteps(o.line.column.op, o.line.column.top, o.line.column.bottom)) {
        notes.push(step);
      }
    }
    const parsed = parse(o.line.tokens.map((t) => ({ text: t.text, confidence: t.confidence ?? 1 })));
    if (parsed.ok) {
      // 讲解也要带上上下文：不带的话 x + 1 的第一步就是 NaN
      const vars = firstValues(o.bindings ?? {});
      const own = readBinding(parsed.value);
      if (own.ok && own.value) {
        for (const b of own.value) {
          if (vars[b.name] === undefined) vars[b.name] = b.value;
        }
      }
      for (const step of explainSteps(parsed.value, { vars, fns: {}, trigUnit: trigUnitOf(o.source.id) })) notes.push(step);
    }
    if (o.unknown) notes.push('这个式子算不出结果');
    else if (o.lowConfidence) notes.push('识别得不够自信，建议核对一下写的内容');
    notes.push(`由${detailNote.textContent || '识别引擎'}读出`);
    return notes;
  }

  function renderDetails(rows: RowView[]): void {
    const frag = document.createDocumentFragment();
    for (const row of rows) {
      const o = row.outcome;
      if (!o) continue;
      const item = document.createElement('div');
      item.className = 'detail-row';

      const title = document.createElement('div');
      title.className = 'detail-title';
      // 看不懂的是哪一个符号：说清楚位置，其余照常显示
      const bad = o.errorAt !== undefined ? o.line.tokens[o.errorAt] : undefined;
      const where = bad ? `（第 ${o.errorAt! + 1} 个符号「${displayText(bad.text)}」）` : '';
      // 题里的其他行不出答案：只写式子，不写 "= "
      title.textContent = o.error
        ? `无法求值：${o.error}${where}`
        : o.noAnswer
          ? o.expression
          : `${o.expression} = ${o.unknown ? '?' : o.result}`;
      item.appendChild(title);

      if (o.edited) {
        const tag = document.createElement('div');
        tag.className = 'detail-edited';
        tag.textContent = '已手动修改';
        item.appendChild(tag);
      }

      const tokens = document.createElement('div');
      tokens.className = 'detail-tokens';
      o.line.tokens.forEach((t, i) => {
        const chip = document.createElement('span');
        const low = t.confidence !== undefined && t.confidence < LOW_CONFIDENCE;
        // 看不懂的那一个符号单独标出来：其余照常，整行不作废
        const bad = o.errorAt === i;
        chip.className = bad ? 'detail-token bad' : low ? 'detail-token low' : 'detail-token';
        chip.textContent = t.confidence === undefined
          ? displayText(t.text)
          : `${displayText(t.text)} ${Math.round(t.confidence * 100)}%`;
        tokens.append(chip);
      });
      item.appendChild(tokens);

      const timing = document.createElement('div');
      timing.className = 'detail-timing';
      timing.textContent = `识别耗时 ${formatElapsed(lastElapsed)} · ${detailNote.textContent || '识别引擎'}`;
      item.appendChild(timing);

      if (reviewNote) {
        const warn = document.createElement('div');
        warn.className = 'detail-warn';
        warn.textContent = reviewNote;
        item.appendChild(warn);
      }

      const notes = explainNotes(o);
      if (notes.length) {
        const list = document.createElement('div');
        list.className = 'detail-notes';
        for (const note of notes) {
          const line = document.createElement('p');
          line.textContent = note;
          list.appendChild(line);
        }
        item.appendChild(list);
      }

      // 拿不到置信度就不画这条进度条，空着比画一条假的强
      if (o.minConfidence !== undefined) {
        const bar = document.createElement('div');
        bar.className = o.minConfidence < LOW_CONFIDENCE ? 'detail-conf low' : 'detail-conf';
        const fill = document.createElement('i');
        fill.style.width = `${Math.round(o.minConfidence * 100)}%`;
        bar.appendChild(fill);
        item.appendChild(bar);
      }

      frag.appendChild(item);
    }
    for (const host of detailHosts) host.replaceChildren(frag.cloneNode(true));
  }

  // ---------- 工具块 ----------

  const blocks: BlockDef[] = [
    {
      id: 'undo',
      title: BLOCK_LABELS.undo,
      icon: arrowBackUp,
      hasSettings: false,
      compact: () => {},
      full: () => {},
    },
    {
      id: 'redo',
      title: BLOCK_LABELS.redo,
      icon: arrowForwardUp,
      hasSettings: false,
      compact: () => {},
      full: () => {},
    },
    {
      id: 'pen',
      title: BLOCK_LABELS.pen,
      icon: pencilIcon,
      hasSettings: true,
      compact: (host) => {
        host.appendChild(penRatioField());
        host.appendChild(paletteButton());
      },
      full: (host) => {
        host.appendChild(penRatioField());
        host.appendChild(paletteField());
        const note = document.createElement('p');
        note.className = 'field-note';
        note.textContent = '笔画粗一点更容易被识别';
        host.appendChild(note);
      },
    },
    {
      id: 'eraser',
      title: BLOCK_LABELS.eraser,
      icon: eraserIcon,
      hasSettings: true,
      compact: (host) => {
        host.appendChild(eraserToggle());
        if (mode === 'eraser') host.appendChild(slideToClear());
      },
      full: (host) => {
        host.appendChild(eraserToggle());
        if (mode === 'eraser') host.appendChild(slideToClear());
        const note = document.createElement('p');
        note.className = 'field-note';
        note.textContent = '清空纸面后可以用撤销恢复';
        host.appendChild(note);
      },
    },
    {
      id: 'select',
      title: BLOCK_LABELS.select,
      icon: pointerIcon,
      hasSettings: false,
      compact: () => {},
      full: (host) => {
        const note = document.createElement('p');
        note.className = 'field-note';
        note.textContent = '点一下规整后的符号：可以改成别的符号，也可以在它前面或后面加一个，或者删掉它';
        host.appendChild(note);
      },
    },
    {
      id: 'region',
      title: BLOCK_LABELS.region,
      icon: borderStyleIcon,
      hasSettings: true,
      compact: (host) => {
        host.appendChild(clearRegionsButton());
      },
      full: (host) => {
        host.appendChild(clearRegionsButton());
        const note = document.createElement('p');
        note.className = 'field-note';
        note.textContent = '拖一个框：框里的式子是要算的题，框外的等式给它提供变量的值。点框里一下删除它；横着拖一条线把上下两行并成一行，竖着拖一条线把一行拆成两行';
        host.appendChild(note);
      },
    },
    {
      id: 'pan',
      title: BLOCK_LABELS.pan,
      icon: handMoveIcon,
      hasSettings: true,
      compact: (host) => {
        host.appendChild(recenterButton());
      },
      full: (host) => {
        host.appendChild(recenterButton());
        const note = document.createElement('p');
        note.className = 'field-note';
        note.textContent = '纸面没有边界：拖到哪里就写到哪里，笔迹不会丢';
        host.appendChild(note);
      },
    },
    {
      id: 'note',
      title: BLOCK_LABELS.note,
      icon: noteIcon,
      hasSettings: true,
      compact: (host) => {
        host.appendChild(clearNotesButton());
      },
      full: (host) => {
        host.appendChild(clearNotesButton());
        const note = document.createElement('p');
        note.className = 'field-note';
        note.textContent = '圈一下或划一下右边的答案，再画个箭头：箭头指的地方会放一份结果，可以和旁边写的式子一起算；点标记或副本可以删除';
        host.appendChild(note);
      },
    },
    {
      id: 'graph',
      title: BLOCK_LABELS.graph,
      icon: chartLineIcon,
      hasSettings: false,
      compact: () => {},
      full: (host) => {
        host.appendChild(clearGraphsButton());
        const note = document.createElement('p');
        note.className = 'field-note';
        note.textContent =
          '在空白处画一横一竖交叉，呼出坐标轴；在坐标轴里画直线会校准成 y = ax + b，画竖线会校准成 x = ...，画曲线会让你选二次函数还是其他函数；旁边写 y = x 这样的解析式会挂到最近的坐标轴上；点一下坐标轴可以删除';
        host.appendChild(note);
      },
    },
    {
      id: 'geo',
      title: BLOCK_LABELS.geo,
      icon: rulerIcon,
      hasSettings: false,
      compact: () => {},
      full: (host) => {
        host.appendChild(clearGeoButton());
        const note = document.createElement('p');
        note.className = 'field-note';
        note.textContent =
          '点一下空白放一个点；从一个点拖到另一个点连成线段，拖到空白处会先放一个点再连上；点一下点或线段可以移动、删除';
        host.appendChild(note);
      },
    },
  ];

  const blockOf = (id: BlockId): BlockDef => blocks.find((b) => b.id === id)!;

  function detailHost(): HTMLElement {
    const host = document.createElement('div');
    host.className = 'detail-body';
    detailHosts.add(host);
    // 这个容器可能是在识别之后才出现的，得把已有结果补进来
    renderDetails(computeRows());
    return host;
  }

  function trackHost(map: Map<BlockId, Set<HTMLElement>>, id: BlockId, host: HTMLElement): void {
    const set = map.get(id) ?? new Set<HTMLElement>();
    set.add(host);
    map.set(id, set);
  }


  /** 设置面板里的一个滑块字段。 */
  function sliderField(options: {
    label: string;
    value: number;
    min: number;
    max: number;
    step: number;
    ariaLabel: string;
    format: (value: number) => string;
    onInput: (value: number) => void;
    onDone: () => void;
  }): HTMLElement {
    const field = document.createElement('div');
    field.className = 'field';
    const head = document.createElement('div');
    head.className = 'field-head';
    const label = document.createElement('span');
    label.className = 'field-label';
    label.textContent = options.label;
    const value = document.createElement('span');
    value.className = 'field-value';
    value.textContent = options.format(options.value);
    head.append(label, value);

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.className = 'slider';
    slider.min = String(options.min);
    slider.max = String(options.max);
    slider.step = String(options.step);
    slider.value = String(options.value);
    slider.setAttribute('aria-label', options.ariaLabel);
    slider.addEventListener('input', () => {
      const v = Number(slider.value);
      options.onInput(v);
      value.textContent = options.format(v);
    });
    slider.addEventListener('change', () => {
      options.onDone();
    });

    field.append(head, slider);
    return field;
  }

  function penRatioField(): HTMLElement {
    return sliderField({
      label: '粗细',
      value: settings.penRatio,
      min: PEN_RATIO_MIN,
      max: PEN_RATIO_MAX,
      step: PEN_RATIO_STEP,
      ariaLabel: '笔迹粗细',
      format: penRatioLabel,
      onInput: (v) => {
        settings.penRatio = clampPenRatio(v);
        restampStrokeWidths();
        draw();
      },
      onDone: () => {
        saveSettings(settings);
      },
    });
  }

  function paletteButton(): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'palette-btn';
    btn.setAttribute('aria-label', '笔迹颜色');
    btn.insertAdjacentHTML('afterbegin', paletteIcon);
    const dot = document.createElement('i');
    dot.className = 'palette-dot';
    dot.style.background = settings.penColor;
    btn.appendChild(dot);
    btn.addEventListener('click', () => {
      const existing = toolPopBody.querySelector('.palette-grid');
      if (existing) {
        existing.remove();
        return;
      }
      toolPopBody.appendChild(paletteGrid());
    });
    return btn;
  }

  function paletteGrid(): HTMLElement {
    const grid = document.createElement('div');
    grid.className = 'palette-grid';
    for (const color of PEN_COLORS) {
      const swatch = document.createElement('button');
      swatch.type = 'button';
      swatch.className = 'swatch';
      swatch.style.background = color.value;
      swatch.title = color.label;
      swatch.setAttribute('aria-label', color.label);
      swatch.setAttribute('aria-pressed', String(settings.penColor === color.value));
      swatch.addEventListener('click', () => {
        settings.penColor = color.value;
        saveSettings(settings);
        draw();
        for (const el of grid.querySelectorAll('.swatch')) {
          el.setAttribute('aria-pressed', String(el === swatch));
        }
        const dot = toolPopBody.querySelector<HTMLElement>('.palette-dot');
        if (dot) dot.style.background = color.value;
      });
      grid.appendChild(swatch);
    }
    return grid;
  }

  function paletteField(): HTMLElement {
    const field = document.createElement('div');
    field.className = 'field';
    const label = document.createElement('div');
    label.className = 'field-label';
    label.textContent = '颜色';
    field.append(label, paletteGrid());
    return field;
  }

  /** 清空图象：清掉所有坐标轴模块，可以撤销。 */
  function clearGraphsButton(): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mode-btn';
    btn.textContent = '清空图象';
    btn.addEventListener('click', () => {
      if (graphs.length) {
        const saved = graphs.slice();
        graphs.length = 0;
        selectedGraphId = null;
        pendingGraphChoice = null;
        pendingGraphAxis = null;
        timeline.push({
          label: '清空图象',
          undo: () => {
            for (const m of saved) if (!graphs.includes(m)) graphs.push(m);
          },
          redo: () => {
            graphs.length = 0;
            selectedGraphId = null;
            pendingGraphChoice = null;
            pendingGraphAxis = null;
          },
        });
      }
      updateButtons();
      refreshHint();
      syncGraphChip();
      draw();
      flushDraw();
      setStatus('图象已清空', 'done');
    });
    return btn;
  }

  // 函数图象的键盘动作：Esc 取消待画十字/选择，Delete 删除选中的模块
  onEscape(() => {
    if (mode !== 'graph') return false;
    if (!pendingGraphAxis && !pendingGraphChoice && !selectedGraphId) return false;
    pendingGraphAxis = null;
    pendingGraphChoice = null;
    selectedGraphId = null;
    refreshHint();
    syncGraphChip();
    draw();
    flushDraw();
    return true;
  });
  onDelete(() => {
    if (mode !== 'graph' || !selectedGraphId) return false;
    deleteGraph(selectedGraphId);
    return true;
  });

  /**
   * 切换纸面模式。
   *
   * 笔、橡皮、点选、拖动四者互斥：同一时刻纸面只做一件事。
   */
  function setMode(next: Mode): void {
    if (mode === next) return;
    mode = next;
    if (next !== 'select') closeEditor();
    eraserPoint = null;
    panDrag = null;
    tapStart = null;
    canvas.style.cursor = next === 'eraser' ? 'none' : next === 'pan' ? 'grab' : next === 'select' ? 'pointer' : 'crosshair';
    regionDrag = null;
    if (next !== 'note') {
      pendingNote = null;
      selectedNote = null;
      noteDrag = null;
    }
    if (next === 'note') {
      canvas.setAttribute('aria-label', '注释模式：圈住一个结果，再画箭头把结果抄到别处；Esc 取消，Delete 删除选中的标记或副本');
    } else {
      canvas.removeAttribute('aria-label');
    }
    graphDrag = null;
    if (geoDrag?.moving) geo.restore(geoDrag.movingBefore ?? geo.snapshot());
    geoDrag = null;
    geoMoving = null;
    selectedGeo = null;
    pendingGraphAxis = null;
    pendingGraphChoice = null;
    selectedGraphId = null;
    draw();
    // 当前工具变了，dock 右组可能要多一个（没置顶时的那个例外）
    renderDock();
    refreshBlockBodies('eraser');
    refreshBlockBodies('pan');
    refreshBlockBodies('region');
    if (next === 'select') setStatus('点一下规整后的符号就能改', 'done');
    if (next === 'pan') setStatus('拖动纸面可以移到任意位置', 'done');
    if (next === 'region') setStatus('拖一个框圈题区；点框删除，横线并行、竖线拆行', 'done');
    if (next === 'note') setStatus('圈或划线选结果，再画个箭头把结果放到箭头处', 'done');
    if (next === 'graph') setStatus('画一个十字（一横一竖交叉）呼出坐标轴，再在轴里画线', 'done');
    if (next === 'geo') setStatus('点一下放一个点，从一个点拖到另一个点连成线段', 'done');
    refreshHint();
    chip.hide();
  }

  /** 清空题区：可以撤销，撤销把清掉的框都还回来。 */
  function clearRegionsButton(): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mode-btn';
    btn.textContent = '清空题区';
    btn.addEventListener('click', () => {
      if (regions.length) {
        const boxes = regions.slice();
        regions.length = 0;
        timeline.push({
          label: '清空题区',
          undo: () => {
            regions.push(...boxes);
            rebuildOutcomes();
          },
          redo: () => {
            regions.length = 0;
            rebuildOutcomes();
          },
        });
      }
      updateButtons();
      rebuildOutcomes();
      draw();
      renderDetails(computeRows());
      setStatus('题区已清空', 'done');
    });
    return btn;
  }

  /** 清空注释：可以撤销，撤销把清掉的标记与副本都还回来。 */
  function clearNotesButton(): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mode-btn';
    btn.textContent = '清空注释';
    btn.addEventListener('click', () => {
      if (noteMarks.length || noteCopies.length || pendingNote) {
        const marks = noteMarks.slice();
        const copies = noteCopies.slice();
        noteMarks.length = 0;
        noteCopies.length = 0;
        pendingNote = null;
        selectedNote = null;
        chip.hide();
        timeline.push({
          label: '清空注释',
          undo: () => {
            noteMarks.push(...marks);
            noteCopies.push(...copies);
            rebuildOutcomes();
            refreshHint();
          },
          redo: () => {
            noteMarks.length = 0;
            noteCopies.length = 0;
            pendingNote = null;
            selectedNote = null;
            chip.hide();
            rebuildOutcomes();
            refreshHint();
          },
        });
        refreshHint();
      }
      updateButtons();
      rebuildOutcomes();
      draw();
      renderDetails(computeRows());
      setStatus('注释已清空', 'done');
    });
    return btn;
  }

  // 注释模式的键盘操作：Esc 取消待画的箭头或选中，Delete 删掉选中的标记/副本
  onEscape(() => {
    if (mode !== 'note') return false;
    if (pendingNote) {
      pendingNote = null;
      refreshHint();
      draw();
      publishDebug();
      return true;
    }
    if (selectedNote) {
      selectedNote = null;
      chip.hide();
      refreshHint();
      draw();
      publishDebug();
      return true;
    }
    return false;
  });
  onDelete(() => {
    if (mode !== 'note') return false;
    return deleteSelectedNote();
  });

  /** 清空几何：可以撤销，撤销把清掉的点与线段都还回来。 */
  function clearGeoButton(): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mode-btn';
    btn.textContent = '清空几何';
    btn.addEventListener('click', () => { clearGeo(); });
    return btn;
  }

  function eraserToggle(): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mode-btn';
    const on = mode === 'eraser';
    btn.setAttribute('aria-pressed', String(on));
    btn.insertAdjacentHTML('afterbegin', eraserIcon);
    const text = document.createElement('span');
    text.textContent = on ? '橡皮已开' : '橡皮';
    btn.appendChild(text);
    btn.addEventListener('click', () => { setMode(on ? 'pen' : 'eraser'); });
    return btn;
  }

  /** 拖动工具的子设置：把视野拉回有笔迹的地方。 */
  function recenterButton(): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mode-btn';
    btn.insertAdjacentHTML('afterbegin', handMoveIcon);
    const text = document.createElement('span');
    text.textContent = '回到笔迹';
    btn.appendChild(text);
    btn.addEventListener('click', () => {
      if (strokes.length === 0) {
        view.x = 0;
        view.y = 0;
      } else {
        const rect = canvas.getBoundingClientRect();
        const next = centerOn(strokesBox(), rect.width, rect.height);
        view.x = next.x;
        view.y = next.y;
      }
      syncPaper();
      draw();
    });
    return btn;
  }

  /**
   * 滑动清空：把滑块拉到底才执行。
   *
   * 一按就清空太危险，拖到尽头是明确的"我确定"的动作，
   * 中途松手则回到原位，什么都不发生。
   */
  function slideToClear(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'slide-wrap';

    const label = document.createElement('span');
    label.className = 'slide-label';
    label.textContent = '清空纸面';

    const track = document.createElement('div');
    track.className = 'slide-track';
    const knob = document.createElement('div');
    knob.className = 'slide-knob';
    knob.innerHTML = trashIcon;
    track.appendChild(knob);

    wrap.append(label, track);

    let ratio = 0;
    let dragging = false;
    let pointerId = -1;

    const setRatio = (value: number) => {
      ratio = Math.max(0, Math.min(1, value));
      // 位移按行程算：左端贴轨道左边，右端贴轨道右边。
      // 用同一个比例去平移，滑块回位时手指下面的位置不会变。
      knob.style.left = `${ratio * 100}%`;
      knob.style.transform = `translateX(-${ratio * 100}%)`;
      track.classList.toggle('done', ratio > 0.98);
      label.textContent = ratio > 0.98 ? '松手清空' : '清空纸面';
    };

    const ratioAt = (clientX: number) => {
      const rect = track.getBoundingClientRect();
      const knobWidth = knob.offsetWidth || 32;
      const travel = rect.width - knobWidth;
      if (travel <= 0) return 0;
      return (clientX - rect.left - knobWidth / 2) / travel;
    };

    knob.addEventListener('pointerdown', (e) => {
      dragging = true;
      pointerId = e.pointerId;
      knob.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    knob.addEventListener('pointermove', (e) => {
      if (!dragging || e.pointerId !== pointerId) return;
      setRatio(ratioAt(e.clientX));
    });
    const finish = (e: PointerEvent) => {
      if (!dragging || e.pointerId !== pointerId) return;
      dragging = false;
      try { knob.releasePointerCapture(e.pointerId); } catch { /* 忽略 */ }
      if (ratio > 0.98) {
        setRatio(1);
        capture.clear();
        setMode('pen');
        updateButtons();
        draw();
        return;
      }
      setRatio(0);
    };
    knob.addEventListener('pointerup', finish);
    knob.addEventListener('pointercancel', finish);
    return wrap;
  }

  function renderModeField(withLabel: boolean): HTMLElement {
    const field = document.createElement('div');
    field.className = 'field';
    if (withLabel) {
      const label = document.createElement('div');
      label.className = 'field-label';
      label.textContent = '规整';
      field.appendChild(label);
    }
    const seg = document.createElement('div');
    seg.className = 'segmented';
    for (const [mode, text] of [['replace', '覆盖原位'], ['keep', '保留笔迹']] as const) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.mode = mode;
      btn.textContent = text;
      btn.setAttribute('aria-pressed', String(settings.renderMode === mode));
      btn.addEventListener('click', () => {
        settings.renderMode = mode as RenderMode;
        saveSettings(settings);
        draw();
        for (const btn of seg.querySelectorAll('button')) {
          btn.setAttribute('aria-pressed', String(btn.dataset.mode === settings.renderMode));
        }
      });
      seg.appendChild(btn);
    }
    field.appendChild(seg);
    return field;
  }

  /**
   * 换算已有笔画的粗细比例。
   *
   * 笔画记的是相对字高的比例，渲染时才按纸面字高换算成像素，
   * 所以改档位只需要把比例改掉，不必回溯每笔的像素宽。
   */
  function restampStrokeWidths(): void {
    strokes = strokes.map((s) => ({ ...s, r: settings.penRatio }));
  }

  /** 块内容会随状态变化，改完要重新渲染各处 */
  function refreshBlockBodies(id: BlockId): void {
    for (const host of bodyHosts.get(id) ?? []) {
      host.replaceChildren();
      blockOf(id).compact(host);
    }
    for (const host of bodyHostsFull.get(id) ?? []) {
      host.replaceChildren();
      blockOf(id).full(host);
    }
  }

  // ---------- dock ----------

  /** 纸面上的四种模式里，能当成工具用的那几个。 */
  const MODE_TOOLS: BlockId[] = ['pen', 'eraser', 'select', 'pan', 'region', 'note', 'graph', 'geo'];

  function pinnedIds(): BlockId[] {
    return settings.pinned.filter((id) => BLOCKS.includes(id));
  }

  /**
   * dock 右组：常用但没置顶的工具。
   *
   * 默认不显示 —— dock 只留置顶的那几个。
   * 当前正在用的那个工具一定要在：不然进了框选模式，
   * 那个按钮不见了，用户连怎么退出来都不知道。
   */
  function frequentIds(): BlockId[] {
    const pinned = new Set(pinnedIds());
    const current = MODE_TOOLS.includes(mode as BlockId) ? (mode as BlockId) : null;
    if (!settings.dockShowFrequent) {
      return current && !pinned.has(current) ? [current] : [];
    }
    const rest = BLOCK_ORDER.filter((id) => !pinned.has(id));
    const score = (id: BlockId) => usage[id] ?? 0;
    const sorted = rest.slice().sort((a, b) => {
      const diff = score(b) - score(a);
      return diff !== 0 ? diff : BLOCK_ORDER.indexOf(a) - BLOCK_ORDER.indexOf(b);
    });
    const out = sorted.slice(0, FREQUENT_MAX);
    if (current && !pinned.has(current) && !out.includes(current)) out.push(current);
    return out;
  }

  /**
   * dock 上的一个工具。
   *
   * 图标本身就是动作：撤销就撤销；笔、橡皮、点选、拖动是四种模式，
   * 点哪个进哪个，再点一次当前模式回到笔 —— 点了就能直接用，不用先展开一层菜单。
   * 图标上方的小三角才是它的设置。
   */
  function makeDockItem(id: BlockId, def: BlockDef): HTMLElement {
    const item = document.createElement('div');
    item.className = 'dock-item';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tool';
    btn.dataset.block = id;
    btn.setAttribute('aria-label', def.title);
    btn.title = def.title;
    btn.innerHTML = def.icon;
    btn.addEventListener('click', () => {
      noteUsage(id);
      if (id === 'undo') {
        stepBack();
        return;
      }
      if (id === 'redo') {
        stepForward();
        return;
      }
      setMode(id === mode ? 'pen' : id);
    });

    item.appendChild(btn);
    dockButtons.set(id, btn);

    if (def.hasSettings) {
      const mark = document.createElement('button');
      mark.type = 'button';
      mark.className = 'tool-mark';
      mark.setAttribute('aria-label', `${def.title}的设置`);
      mark.title = `${def.title}的设置`;
      mark.addEventListener('click', (e) => {
        e.stopPropagation();
        noteUsage(id);
        // 浮层互斥：同时出现两层会让人不知道该关哪个
        closeEditor();
        toggleBlockPop(id, btn);
      });
      item.appendChild(mark);
    }

    return item;
  }

  function noteUsage(id: BlockId): void {
    usage[id] = (usage[id] ?? 0) + 1;
    saveUsage(usage);
  }

  const dockButtons = new Map<BlockId, HTMLElement>();

  /** 让 dock 上的按钮反映当前模式（进了哪个模式，哪个就亮）。 */
  function syncDockState(): void {
    for (const [id, el] of dockButtons) {
      el.setAttribute('aria-pressed', String(id === mode));
    }
  }

  function renderDock(): void {
    dockButtons.clear();
    dockPinned.replaceChildren();
    for (const id of pinnedIds()) dockPinned.appendChild(makeDockItem(id, blockOf(id)));

    dockFrequent.replaceChildren();
    for (const id of frequentIds()) dockFrequent.appendChild(makeDockItem(id, blockOf(id)));

    sepPinned.hidden = dockPinned.childElementCount === 0;
    sepFrequent.hidden = dockFrequent.childElementCount === 0;
    syncDockState();
    updateButtons();
  }

  // ---------- 浮层 ----------

  function toggleBlockPop(id: BlockId, anchor: HTMLElement): void {
    if (openBlock === id) {
      closeBlockPop();
      return;
    }
    // 设置面板、工具柜与工具浮层互斥：同时出现两层会让人不知道该关哪个
    if (!settingsPanel.hidden) settingsPanel.hidden = true;
    if (!toolbox.hidden) toolbox.hidden = true;
    closeBlockPop();
    openBlock = id;
    toolPopBody.replaceChildren();
    const host = document.createElement('div');
    host.className = 'pop-body';
    trackHost(bodyHosts, id, host);
    blockOf(id).compact(host);
    toolPopBody.appendChild(host);
    toolPop.hidden = false;
    positionPop(anchor);
  }

  function closeBlockPop(): void {
    if (!openBlock) return;
    const set = bodyHosts.get(openBlock);
    if (set) for (const host of set) set.delete(host);
    openBlock = null;
    toolPop.hidden = true;
    toolPopBody.replaceChildren();
  }

  /** 浮层贴在触发按钮正上方，居中对齐 */
  function positionPop(anchor: HTMLElement): void {
    const rect = anchor.getBoundingClientRect();
    const popRect = toolPop.getBoundingClientRect();
    const half = popRect.width / 2;
    const left = Math.max(half + 8, Math.min(window.innerWidth - half - 8, rect.left + rect.width / 2));
    toolPop.style.left = `${left}px`;
  }

  // ---------- 全屏工具柜 ----------

  function pinButton(id: BlockId): HTMLButtonElement {
    const def = blockOf(id);
    const pin = document.createElement('button');
    pin.type = 'button';
    pin.className = 'pin-btn';
    pin.setAttribute('aria-pressed', String(settings.pinned.includes(id)));
    pin.setAttribute('aria-label', `${def.title}钉到工具条`);
    pin.title = `${def.title}钉到工具条`;
    pin.innerHTML = settings.pinned.includes(id) ? pinIcon : pinOffIcon;
    pin.addEventListener('click', () => {
      togglePin(id);
      pin.setAttribute('aria-pressed', String(settings.pinned.includes(id)));
      pin.innerHTML = settings.pinned.includes(id) ? pinIcon : pinOffIcon;
    });
    return pin;
  }

  function renderToolbox(): void {
    toolboxGrid.replaceChildren();
    for (const id of BLOCKS) {
      const def = blockOf(id);
      const card = document.createElement('div');
      card.className = 'toolbox-tile';
      card.dataset.block = id;

      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'toolbox-open';
      open.innerHTML = def.icon;
      const label = document.createElement('span');
      label.textContent = def.title;
      open.appendChild(label);
      open.addEventListener('click', () => {
        noteUsage(id);
        openBlockWindow(id);
      });

      card.append(open, pinButton(id));
      toolboxGrid.appendChild(card);
    }
  }

  function togglePin(id: BlockId): void {
    const pinned = settings.pinned.slice();
    const at = pinned.indexOf(id);
    if (at >= 0) pinned.splice(at, 1);
    else pinned.push(id);
    settings.pinned = pinned;
    saveSettings(settings);
    renderDock();
    renderToolbox();
  }

  /** 全屏工具柜里点开某个工具的完整子设置 */
  function openBlockWindow(id: BlockId): void {
    const host = document.createElement('div');
    host.className = 'block';
    const head = document.createElement('header');
    head.className = 'block-head';
    const icon = document.createElement('span');
    icon.className = 'block-icon';
    icon.innerHTML = blockOf(id).icon;
    const name = document.createElement('span');
    name.className = 'block-name';
    name.textContent = blockOf(id).title;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'pin-btn';
    close.setAttribute('aria-label', '关闭');
    close.innerHTML = closeIcon;
    close.addEventListener('click', () => { blockWindow.hidden = true; });
    head.append(icon, name, pinButton(id), close);

    const body = document.createElement('div');
    body.className = 'block-body';
    trackHost(bodyHostsFull, id, body);
    // 没置顶的工具在 dock 上看不见，从工具柜点进来要能直接切过去
    if (MODE_TOOLS.includes(id)) {
      const use = document.createElement('button');
      use.type = 'button';
      use.className = 'mode-btn block-use';
      const active = mode === id;
      use.textContent = active ? '正在用这个工具' : `切到${BLOCK_LABELS[id]}`;
      use.disabled = active;
      use.addEventListener('click', () => {
        setMode(id as Mode);
        blockWindow.hidden = true;
      });
      body.appendChild(use);
    }
    blockOf(id).full(body);

    host.append(head, body);
    blockWindow.replaceChildren(host);
    blockWindow.hidden = false;
  }

  const blockWindow = document.createElement('div');
  blockWindow.className = 'block-window';
  blockWindow.hidden = true;
  blockWindow.addEventListener('pointerdown', (e) => {
    if (e.target === blockWindow) blockWindow.hidden = true;
  });

  // ---------- 设置面板 ----------

  function renderSettingsPanel(): void {
    settingsBody.replaceChildren();

    const engineBlock = document.createElement('div');
    engineBlock.className = 'block';
    const engineHead = document.createElement('header');
    engineHead.className = 'block-head';
    const engineIcon = document.createElement('span');
    engineIcon.className = 'block-icon';
    engineIcon.innerHTML = cpuIcon;
    const engineName = document.createElement('span');
    engineName.className = 'block-name';
    engineName.textContent = '识别模型';
    engineHead.append(engineIcon, engineName);
    const engineBody = document.createElement('div');
    engineBody.className = 'block-body';

    const list = document.createElement('div');
    list.className = 'option-list';
    for (const d of registry.list()) {
      // 本机没装小模型时别把它列成可选，选了只会识别失败
      const missing = d.id === 'vlm-local' && !vlmModelPresent;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'option-item';
      item.setAttribute('aria-pressed', String(d.id === settings.backendId));
      item.disabled = !d.available || missing;
      const name = document.createElement('span');
      name.className = 'option-name';
      name.textContent = d.label;
      const note = document.createElement('span');
      note.className = 'option-note';
      note.textContent = missing
        ? '本机用不了这个模型'
        : d.sizeHint
          ? `${d.note} · ${d.sizeHint}`
          : d.note;
      item.append(name, note);
      item.addEventListener('click', () => {
        settings.backendId = d.id;
        recognizer = null;
        outcomeCache.clear();
        tokenEdits.clear();
        saveSettings(settings);
        renderSettingsPanel();
        void recognize();
      });
      list.appendChild(item);
    }
    engineBody.appendChild(list);

    const verifyField = document.createElement('div');
    verifyField.className = 'field';
    const verifyLabel = document.createElement('div');
    verifyLabel.className = 'field-label';
    verifyLabel.textContent = '复核';
    const seg = document.createElement('div');
    seg.className = 'segmented';
    for (const [on, text] of [[true, '开'], [false, '关']] as const) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = text;
      btn.setAttribute('aria-pressed', String(settings.verifyWithVlm === on));
      btn.addEventListener('click', () => {
        settings.verifyWithVlm = on;
        recognizer = null;
        outcomeCache.clear();
        tokenEdits.clear();
        saveSettings(settings);
        renderSettingsPanel();
        void recognize();
      });
      seg.appendChild(btn);
    }
    verifyField.append(verifyLabel, seg);
    engineBody.appendChild(verifyField);

    const engineNote = document.createElement('p');
    engineNote.className = 'field-note';
    engineNote.textContent = detailNote.textContent;
    engineBody.appendChild(engineNote);

    // 本地模型没起来时，原因放这里：顶栏放不下长句子
    if (inferenceError) {
      const errorNote = document.createElement('p');
      errorNote.className = 'field-note';
      errorNote.textContent = `本地模型没能起来：${inferenceError}`;
      engineBody.appendChild(errorNote);
    }

    engineBlock.append(engineHead, engineBody);
    settingsBody.appendChild(engineBlock);

    // 识别（高级）：识别层底层旋钮集中在这儿，只给三个
    // —— 旋钮一多就成了参数的展台，用户要问"该调哪个"。
    // 默认值都是量出来的，一般不用动；写得特别挤或特别散时才动。
    const advBlock = document.createElement('div');
    advBlock.className = 'block';
    const advHead = document.createElement('header');
    advHead.className = 'block-head';
    const advIcon = document.createElement('span');
    advIcon.className = 'block-icon';
    advIcon.innerHTML = cpuIcon;
    const advName = document.createElement('span');
    advName.className = 'block-name';
    advName.textContent = '识别（高级）';
    advHead.append(advIcon, advName);
    const advBody = document.createElement('div');
    advBody.className = 'block-body';

    advBody.appendChild(sliderField({
      label: '切分松紧',
      value: settings.cutMid,
      min: CUT_MID_MIN,
      max: CUT_MID_MAX,
      step: 0.005,
      ariaLabel: '切分松紧',
      format: (v) => (v < 0.05 ? '紧（多切几刀）' : v > 0.08 ? '松（少切几刀）' : '标准'),
      onInput: (v) => {
        settings.cutMid = v;
      },
      onDone: () => {
        applyRecognitionTuning();
        saveSettings(settings);
        recognizer = null;
        outcomeCache.clear();
        tokenEdits.clear();
        void recognize();
      },
    }));

    const topKField = document.createElement('div');
    topKField.className = 'field';
    const topKLabel = document.createElement('div');
    topKLabel.className = 'field-label';
    topKLabel.textContent = '候选数';
    const topKSeg = document.createElement('div');
    topKSeg.className = 'segmented';
    for (const k of TOP_K_CHOICES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = String(k);
      btn.setAttribute('aria-pressed', String(settings.topK === k));
      btn.addEventListener('click', () => {
        settings.topK = k;
        applyRecognitionTuning();
        saveSettings(settings);
        recognizer = null;
        outcomeCache.clear();
        tokenEdits.clear();
        renderSettingsPanel();
        void recognize();
      });
      topKSeg.appendChild(btn);
    }
    topKField.append(topKLabel, topKSeg);
    advBody.appendChild(topKField);

    advBody.appendChild(sliderField({
      label: '复核门槛',
      value: settings.scoreFloor,
      min: SCORE_FLOOR_MIN,
      max: SCORE_FLOOR_MAX,
      step: 0.1,
      ariaLabel: '复核门槛',
      format: (v) => (v <= -0.9 ? '多复核（更稳）' : v >= -0.1 ? '少复核（更快）' : '标准'),
      onInput: (v) => {
        settings.scoreFloor = v;
      },
      onDone: () => {
        applyRecognitionTuning();
        saveSettings(settings);
        outcomeCache.clear();
        void recognize();
      },
    }));

    const advNote = document.createElement('p');
    advNote.className = 'field-note';
    advNote.textContent = '默认值是量出来的，一般不用动。写得特别挤就调紧切分，写得特别散就调松。';
    advBody.appendChild(advNote);

    advBlock.append(advHead, advBody);
    settingsBody.appendChild(advBlock);


    // 模型资源：小安装包里没有模型，这里能看、能下载、能删
    if (canHostInference()) {
      settingsBody.appendChild(renderResourceBlock());
      settingsBody.appendChild(renderUpdateBlock());
    }

    const layoutBlock = document.createElement('div');
    layoutBlock.className = 'block';
    const layoutHead = document.createElement('header');
    layoutHead.className = 'block-head';
    const layoutIcon = document.createElement('span');
    layoutIcon.className = 'block-icon';
    layoutIcon.innerHTML = alignIcon;
    const layoutName = document.createElement('span');
    layoutName.className = 'block-name';
    layoutName.textContent = '规整';
    layoutHead.append(layoutIcon, layoutName);
    const layoutBody = document.createElement('div');
    layoutBody.className = 'block-body';
    layoutBody.appendChild(renderModeField(false));
    const layoutNote = document.createElement('p');
    layoutNote.className = 'field-note';
    layoutNote.textContent = '覆盖原位时，每个符号贴合你原来写的位置与大小';
    layoutBody.appendChild(layoutNote);
    layoutBlock.append(layoutHead, layoutBody);
    settingsBody.appendChild(layoutBlock);

    // 工具栏：dock 上留哪些工具
    const dockBlock = document.createElement('div');
    dockBlock.className = 'block';
    const dockHead = document.createElement('header');
    dockHead.className = 'block-head';
    const dockIcon = document.createElement('span');
    dockIcon.className = 'block-icon';
    dockIcon.innerHTML = listIcon;
    const dockName = document.createElement('span');
    dockName.className = 'block-name';
    dockName.textContent = '工具栏';
    dockHead.append(dockIcon, dockName);
    const dockBody = document.createElement('div');
    dockBody.className = 'block-body';

    const frequentField = document.createElement('div');
    frequentField.className = 'field';
    const frequentLabel = document.createElement('div');
    frequentLabel.className = 'field-label';
    frequentLabel.textContent = '常用工具';
    const frequentSeg = document.createElement('div');
    frequentSeg.className = 'segmented';
    for (const [on, text] of [[false, '隐藏'], [true, '显示']] as const) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = text;
      btn.setAttribute('aria-pressed', String(settings.dockShowFrequent === on));
      btn.addEventListener('click', () => {
        settings.dockShowFrequent = on;
        saveSettings(settings);
        renderSettingsPanel();
        renderDock();
      });
      frequentSeg.appendChild(btn);
    }
    frequentField.append(frequentLabel, frequentSeg);
    dockBody.appendChild(frequentField);

    const dockNote = document.createElement('p');
    dockNote.className = 'field-note';
    dockNote.textContent = '默认只留置顶的工具，其余的从工具柜里拿；置顶的工具在工具柜里点一下图钉';
    dockBody.appendChild(dockNote);

    dockBlock.append(dockHead, dockBody);
    settingsBody.appendChild(dockBlock);

    const detailBlock = document.createElement('div');
    detailBlock.className = 'block';
    const detailHead = document.createElement('header');
    detailHead.className = 'block-head';
    const detailIcon = document.createElement('span');
    detailIcon.className = 'block-icon';
    detailIcon.innerHTML = listIcon;
    const detailName = document.createElement('span');
    detailName.className = 'block-name';
    detailName.textContent = '识别详情';
    detailHead.append(detailIcon, detailName);
    const detailBody = document.createElement('div');
    detailBody.className = 'block-body';
    detailBody.appendChild(detailHost());
    detailBlock.append(detailHead, detailBody);
    settingsBody.appendChild(detailBlock);

    const about = document.createElement('div');
    about.className = 'block';
    const aboutHead = document.createElement('header');
    aboutHead.className = 'block-head';
    const aboutIcon = document.createElement('span');
    aboutIcon.className = 'block-icon';
    aboutIcon.innerHTML = listIcon;
    const aboutName = document.createElement('span');
    aboutName.className = 'block-name';
    aboutName.textContent = '关于';
    aboutHead.append(aboutIcon, aboutName);
    const aboutBody = document.createElement('div');
    aboutBody.className = 'block-body';
    const aboutText = document.createElement('p');
    aboutText.className = 'field-note';
    aboutText.textContent = '墨落笔 0.1.0 · 识别与求值本地优先，优先在你的设备上完成。';
    aboutBody.appendChild(aboutText);
    about.append(aboutHead, aboutBody);
    settingsBody.appendChild(about);

    syncPanelFade();
  }

  /**
   * 面板里还有内容没露出来时，底部压一道渐隐，提示还能往下拉。
   *
   * 内容不多时就撤掉这层渐隐，免得最后一行平白被冲淡。
   */
  function syncPanelFade(): void {
    const more = settingsBody.scrollHeight - settingsBody.clientHeight - settingsBody.scrollTop > 4;
    settingsPanel.classList.toggle('has-more', more);
  }

  // ---------- 点选修改 ----------

  /** 可选的符号：算术里会出现的全部。 */
  const EDIT_SYMBOLS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '+', '-', '×', '/', '=', '(', ')', 'sin', 'cos', 'tan', '°'];
  let editAction: EditAction = 'replace';

  /** 点选工具的修改浮层 */
  const editPop = document.createElement('div');
  editPop.className = 'edit-pop';
  editPop.id = 'edit-pop';
  editPop.hidden = true;

  /** 点一下纸面：点中规整后的符号就打开修改浮层。 */
  function tapAt(point: { x: number; y: number }): void {
    // 落位是画的时候才算的，先把待画的那一帧画出来：
    // 刚插过一个符号就点下一个的话，落位还是插之前的，点到的符号会错
    flushDraw();
    const hit = hitTest(point.x, point.y);
    if (hit) openEditor(hit);
    else closeEditor();
  }

  function openEditor(hit: Placement): void {
    closeOverlays();
    selection = { signature: hit.signature, index: hit.index };
    editAction = 'replace';
    renderEditor(hit.text);
    editPop.hidden = false;
    positionEditor(hit);
    draw();
  }

  function closeEditor(): void {
    if (!selection && editPop.hidden) return;
    selection = null;
    editPop.hidden = true;
    editPop.replaceChildren();
    draw();
  }

  function renderEditor(symbol: string): void {
    const title = document.createElement('div');
    title.className = 'edit-title';
    title.textContent = editAction === 'replace' ? `把「${symbol}」改成`
      : editAction === 'before' ? `在「${symbol}」前面加`
      : `在「${symbol}」后面加`;

    const modes = document.createElement('div');
    modes.className = 'segmented edit-modes';
    for (const [action, text] of [['replace', '改成'], ['before', '前面加'], ['after', '后面加']] as const) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.action = action;
      btn.textContent = text;
      btn.setAttribute('aria-pressed', String(editAction === action));
      btn.addEventListener('click', () => {
        editAction = action;
        renderEditor(symbol);
      });
      modes.appendChild(btn);
    }

    const grid = document.createElement('div');
    grid.className = 'edit-grid';
    for (const s of EDIT_SYMBOLS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'edit-key';
      btn.dataset.symbol = s;
      btn.textContent = displayText(s);
      btn.setAttribute('aria-label', `符号 ${displayText(s)}`);
      btn.addEventListener('click', () => { applyEdit(editAction, s); });
      grid.appendChild(btn);
    }

    const actions = document.createElement('div');
    actions.className = 'edit-actions';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'mode-btn edit-delete';
    remove.insertAdjacentHTML('afterbegin', trashIcon);
    const removeText = document.createElement('span');
    removeText.textContent = '删除这个符号';
    remove.appendChild(removeText);
    remove.addEventListener('click', () => { applyEdit('delete'); });
    actions.appendChild(remove);

    editPop.replaceChildren(title, modes, grid, actions);
  }

  /**
   * 修改浮层贴着选中的符号：默认在它上方，放不下依次试下方、右侧、左侧；
   * 都放不下（横屏、矮屏）就夹在屏幕内，至少保证每个键都够得着。
   */
  function positionEditor(hit: Placement): void {
    const canvasRect = canvas.getBoundingClientRect();
    const left = canvasRect.left + hit.rect.x + view.x;
    const top = canvasRect.top + hit.rect.y + view.y;
    const pop = editPop.getBoundingClientRect();
    const margin = 8;
    const gap = 12;
    // 上下都按整行的边留位：同一行里更高的符号和右边的结果不会被浮层压住半截
    const row = computeRows().find((r) => r.signature === hit.signature);
    const rowTop = row ? canvasRect.top + row.bbox.y + view.y : top;
    const rowBottom = row ? canvasRect.top + row.bbox.y + row.bbox.h + view.y : top + hit.rect.h;
    // 浮层不能压到工具条上
    const floor = Math.min(window.innerHeight, toolbar.getBoundingClientRect().top) - margin;
    const maxY = Math.max(margin, floor - pop.height);
    const x = (v: number): number => Math.max(margin, Math.min(window.innerWidth - pop.width - margin, v));
    const y = (v: number): number => Math.max(margin, Math.min(maxY, v));
    const centreX = left + hit.rect.w / 2 - pop.width / 2;
    const above = Math.min(top, rowTop) - pop.height - gap;
    const below = Math.max(top + hit.rect.h, rowBottom) + gap;

    if (above >= margin) {
      editPop.style.left = `${x(centreX)}px`;
      editPop.style.top = `${above}px`;
    } else if (below + pop.height <= floor) {
      editPop.style.left = `${x(centreX)}px`;
      editPop.style.top = `${below}px`;
    } else if (left + hit.rect.w + gap + pop.width <= window.innerWidth - margin) {
      editPop.style.left = `${left + hit.rect.w + gap}px`;
      editPop.style.top = `${y(top + hit.rect.h / 2 - pop.height / 2)}px`;
    } else if (left - gap - pop.width >= margin) {
      editPop.style.left = `${left - gap - pop.width}px`;
      editPop.style.top = `${y(top + hit.rect.h / 2 - pop.height / 2)}px`;
    } else {
      editPop.style.left = `${x(centreX)}px`;
      editPop.style.top = `${y(below)}px`;
    }
  }

  /** 落实一次修改：替换、在前面或后面插入、删除。 */
  function applyEdit(action: EditAction | 'delete', symbol?: string): void {
    const sel = selection;
    const outcome = sel ? outcomeCache.get(sel.signature) : undefined;
    if (!sel || !outcome || sel.index >= outcome.line.tokens.length) {
      closeEditor();
      return;
    }

    const current = tokenEdits.get(sel.signature)?.slots ?? slotsOf(outcome.source.tokens);
    const slots = action === 'delete' ? removeAt(current, sel.index)
      : action === 'replace' ? replaceAt(current, sel.index, symbol!)
      : insertAt(current, action === 'before' ? sel.index : sel.index + 1, symbol!);
    tokenEdits.set(sel.signature, { base: textsOf(outcome.source.tokens), slots });
    outcomeCache.set(
      sel.signature,
      buildOutcome(
        outcome.source,
        sel.signature,
        outcome.source.bbox,
        rowVars.get(sel.signature) ?? {},
        rowShows.get(sel.signature) ?? true,
      ),
    );

    closeEditor();
    draw();
    renderDetails(computeRows());
    setStatus('已修改', 'done');
  }

  // 键盘也能改：数字、运算符、括号直接替换，Delete 删除，Esc 关闭
  document.addEventListener('keydown', (e) => {
    if (editPop.hidden || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') {
      closeEditor();
      return;
    }
    if (e.key === 'Backspace' || e.key === 'Delete') {
      applyEdit('delete');
      e.preventDefault();
      return;
    }
    const symbol = normalizeLexeme(e.key);
    if (!EDIT_SYMBOLS.includes(symbol)) return;
    applyEdit(editAction, symbol);
    e.preventDefault();
  });

  // 统一撤销/重做：Ctrl/Cmd+Z 撤销；Ctrl+Y 或 Ctrl+Shift+Z 重做。
  // 焦点在输入框/文本域里时不拦，那是文字输入自己的撤销
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (isTextInput(e.target)) return;
    const key = e.key.toLowerCase();
    if (key === 'z' && !e.shiftKey) {
      e.preventDefault();
      stepBack();
    } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
      e.preventDefault();
      stepForward();
    }
  });

  // 各功能登记的 Esc/Delete：逆序问过去，第一个接住为止
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (isTextInput(e.target)) return;
    // 修改浮层开着时，Esc/Delete 归它自己处理
    if (!editPop.hidden) return;
    const handlers = e.key === 'Escape' ? escapeHandlers : e.key === 'Delete' || e.key === 'Backspace' ? deleteHandlers : null;
    if (!handlers) return;
    for (let i = handlers.length - 1; i >= 0; i--) {
      if (handlers[i]!()) {
        e.preventDefault();
        return;
      }
    }
  });

  // ---------- 本地推理服务 ----------

  /**
   * 本地推理服务：拉起来，等它真的就绪。
   *
   * 启动是慢活：桌面上要把模型读进内存，手机上还要先把六百多兆的权重
   * 从安装包里拷出来。宿主那边是后台慢慢做的，这里轮询状态，
   * 把真实的阶段与进度显示出来 —— 不显示一句"加载中"然后自己消失，
   * 那种提示等于骗人。
   */
  async function startInference(): Promise<void> {
    if (!canHostInference()) return;
    setModelState('loading', '正在启动本地推理服务');
    // 启动是后台做的，不等这个调用返回：等的是状态，不是调用
    void inferenceStart().catch(() => undefined);

    const deadline = Date.now() + INFERENCE_WAIT_MS;
    while (Date.now() < deadline) {
      await sleep(INFERENCE_POLL_MS);
      const status = await inferenceStatus();
      if (!status) break;

      if (status.ready && status.endpoint) {
        vlmEndpoint = `${status.endpoint}/v1/chat/completions`;
        vlmReady = true;
        vlmModelPresent = true;
        inferenceError = '';
        // 端点变了，识别后端要重新组装
        recognizer = null;
        outcomeCache.clear();
        tokenEdits.clear();
        setModelState(null);
        refreshSettings();
        // 模型是加载期间才就绪的：把纸面上已经写的东西用新链路重认一次，
        // 免得用户看到的是"只有端侧结果"的旧样子
        void recognize();
        return;
      }

      // 本机没有这个模型：那不是故障，端侧符号模型照样能用
      if (status.phase === 'missing' || status.modelPresent === false) {
        vlmModelPresent = false;
        vlmReady = false;
        // 说清楚为什么没有：模型没下载，还是这台机器根本用不了
        setModelState(
          resourceStatus && !resourceStatus.installed ? 'hint' : null,
          resourceStatus && !resourceStatus.installed ? '小模型还没下载' : '',
        );
        refreshSettings();
        return;
      }

      if (status.phase === 'failed') {
        vlmReady = false;
        // 顶栏只放一句短话，失败原因可能很长，塞进去会把顶栏挤变形
        inferenceError = status.error ?? '未知原因';
        setModelState('error', '模型加载失败');
        refreshSettings();
        return;
      }

      // 还在进行：把真实阶段说出来
      setModelState('loading', describePhase(status));
    }

    vlmReady = false;
    inferenceError = '推理服务一直没就绪';
    setModelState('error', '模型加载超时');
  }

  /** 把宿主报来的阶段说成人话。宿主给了细节就用它的，没给就按阶段说。 */
  function describePhase(status: InferenceStatus): string {
    return describeInferencePhase(status);
  }

  /** 歇一会儿再问下一轮状态。 */
  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  // ---------- 运行时资源 ----------

  /**
   * 设置面板里的"模型资源"块。
   *
   * 小安装包里没有模型：装完只有应用本体，权重与推理运行库在第一次使用时下载。
   * 这一块说清楚现在是什么状态、缺哪些、要下多少、放在哪，并能一键下载与删除。
   */
  function renderResourceBlock(): HTMLElement {
    const block = document.createElement('div');
    block.className = 'block';
    const head = document.createElement('header');
    head.className = 'block-head';
    const icon = document.createElement('span');
    icon.className = 'block-icon';
    icon.innerHTML = cloudDownloadIcon;
    const name = document.createElement('span');
    name.className = 'block-name';
    name.textContent = '模型资源';
    head.append(icon, name);
    const body = document.createElement('div');
    body.className = 'block-body';

    const status = resourceStatus;
    if (!status) {
      const note = document.createElement('p');
      note.className = 'field-note';
      note.textContent = '正在看本机有哪些资源…';
      body.appendChild(note);
    } else if (status.error) {
      const note = document.createElement('p');
      note.className = 'field-note';
      note.textContent = `取资源清单没成功：${status.error}`;
      body.appendChild(note);
    } else if (status.installed) {
      const note = document.createElement('p');
      note.className = 'field-note';
      // 清单还没拿到时说不出大小：完整安装包自带的那份就是这种情况，
      // 它在安装目录里，不在下载目录里，所以也不报目录
      if (status.files.length) {
        const size = status.files.reduce((sum, f) => sum + f.size, 0);
        note.textContent = `已就绪（${(size / 1048576).toFixed(0)} MB），存在 ${status.dir}`;
      } else {
        note.textContent = '已就绪（随安装包自带，不用下载）';
      }
      body.appendChild(note);
    } else if (status.files.length === 0) {
      // 清单还没拿到：不知道要多少，就不编一个数字出来
      const note = document.createElement('p');
      note.className = 'field-note';
      note.textContent = '还没下载模型资源。点下面的"下载"会先取清单，告诉你缺哪些、要多少。';
      body.appendChild(note);
    } else {
      const total = status.files.reduce((sum, f) => sum + f.size, 0);
      const note = document.createElement('p');
      note.className = 'field-note';
      const missing = status.missing.length ? status.missing.join('、') : '（清单里的文件）';
      note.textContent = `还没下载（要 ${(total / 1048576).toFixed(0)} MB）：${missing}`;
      body.appendChild(note);
    }

    // 下载中：进度条 + 已经下了多少
    if (status?.downloading) {
      const done = status.files.reduce((sum, f) => sum + f.downloaded, 0);
      const total = status.files.reduce((sum, f) => sum + f.size, 0);
      const ratio = total > 0 ? Math.min(1, done / total) : 0;
      const track = document.createElement('div');
      track.className = 'progress';
      const bar = document.createElement('div');
      bar.className = 'progress-bar';
      bar.style.width = `${Math.round(ratio * 100)}%`;
      track.appendChild(bar);
      body.appendChild(track);
      const note = document.createElement('p');
      note.className = 'field-note';
      note.textContent = `正在下载 ${Math.round(ratio * 100)}%（${(done / 1048576).toFixed(0)} / ${(total / 1048576).toFixed(0)} MB）`;
      body.appendChild(note);
    }

    // 下载失败要说清楚原因：地址取不到、文件校验不过，用户都看得见
    if (status?.error) {
      const err = document.createElement('p');
      err.className = 'field-note is-error';
      err.textContent = `下载没成功：${status.error}`;
      body.appendChild(err);
      const hint = document.createElement('p');
      hint.className = 'field-note';
      hint.textContent = '资源地址取不到就换一个：下面的「资源地址」可以填你自己的服务器。';
      body.appendChild(hint);
    }

    // 地址：换自己的服务器就改这里
    const urlField = document.createElement('div');
    urlField.className = 'field';
    const urlLabel = document.createElement('div');
    urlLabel.className = 'field-label';
    urlLabel.textContent = '资源地址';
    const urlInput = document.createElement('input');
    urlInput.type = 'url';
    urlInput.className = 'text-input';
    urlInput.value = settings.resourceUrl;
    urlInput.spellcheck = false;
    urlInput.addEventListener('change', () => {
      settings.resourceUrl = urlInput.value.trim() || settings.resourceUrl;
      saveSettings(settings);
      // 换地址就是换了一份清单，重新取一次
      refreshManifest();
    });
    urlField.append(urlLabel, urlInput);
    body.appendChild(urlField);

    const actions = document.createElement('div');
    actions.className = 'field-actions';
    const download = document.createElement('button');
    download.type = 'button';
    download.className = 'text-button';
    download.textContent = status?.downloading ? '正在下载…' : '下载';
    download.disabled = Boolean(status?.downloading);
    download.addEventListener('click', () => {
      void resourcesDownload(settings.resourceUrl).then((next) => {
        resourceStatus = next;
        updateResourceHint();
        renderSettingsPanel();
        pollResources();
      });
    });
    actions.appendChild(download);

    if (status?.installed) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'text-button';
      remove.textContent = '删除已下载的资源';
      remove.addEventListener('click', () => {
        void resourcesDelete().then((next) => {
          resourceStatus = next;
          updateResourceHint();
          renderSettingsPanel();
        });
      });
      actions.appendChild(remove);
    }
    body.appendChild(actions);

    const note = document.createElement('p');
    note.className = 'field-note';
    note.textContent = '识别与计算本地优先；模型只在下完之后才需要联网。下载完可以删掉腾地方。';
    body.appendChild(note);

    block.append(head, body);
    return block;
  }

  /** 下载期间轮询进度，下完了再叫推理服务起来。 */
  function pollResources(): void {
    if (!resourceStatus?.downloading) return;
    window.setTimeout(() => {
      void resourcesStatus().then((next) => {
        if (!next) return;
        resourceStatus = next;
        updateResourceHint();
        if (!settingsPanel.hidden) renderSettingsPanel();
        if (next.downloading) {
          pollResources();
        } else {
          // 资源齐了，让推理服务再起一次（刚才那次是因为文件不在才没起来）
          void startInference();
        }
      });
    }, 500);
  }

  /** 看看本机有哪些资源。 */
  function refreshResourceStatus(): void {
    void resourcesStatus().then((next) => {
      resourceStatus = next;
      updateResourceHint();
      if (!settingsPanel.hidden) renderSettingsPanel();
      if (next?.downloading) pollResources();
      // 本机一个都没有：先拿清单（几 KB），才知道要下多少、缺哪些
      if (next && !next.installed && next.files.length === 0) refreshManifest();
    });
  }

  /**
   * 顶栏按资源现状给一句实话。
   *
   * 推理服务那边的提示更要紧（正在加载、加载失败），
   * 那两种情况下不插手 —— 只在"还没下载"和"正在下载"这两个状态下说话。
   */
  function updateResourceHint(): void {
    const status = resourceStatus;
    if (!status) return;
    // 按钮跟资源状态走，跟顶栏那句提示互不干扰：
    // 服务在加载或出错时提示优先，按钮照旧按资源状态显示。
    updateModelFetchButton();
    if (modelState.dataset.state === 'error' || modelState.dataset.state === 'loading') return;
    if (status.error) {
      // 下载失败要说出来：不然点一下没反应，用户只当按钮坏了
      setModelState('error', status.error);
      return;
    }
    if (status.downloading) {
      setModelState('hint', '正在下载模型资源');
    } else if (!status.installed) {
      setModelState('hint', '小模型还没下载');
    }
  }

  /**
   * 顶栏的「补齐模型」按钮。
   *
   * 精简安装包不带模型权重，用户手里没有模型时就地给他一个补齐的地方：
   * 点一下就下，下载时按钮变成进度，下完把推理服务叫起来。
   * 已经有模型（完整安装包自带）或者服务正在加载时就不出现。
   */
  function updateModelFetchButton(): void {
    const status = resourceStatus;
    if (!status || status.installed) {
      modelFetch.hidden = true;
      return;
    }
    modelFetch.hidden = false;
    if (status.downloading) {
      const done = status.files.reduce((sum, f) => sum + f.downloaded, 0);
      const total = status.files.reduce((sum, f) => sum + f.size, 0);
      const ratio = total > 0 ? Math.min(1, done / total) : 0;
      modelFetch.textContent = `下载中 ${Math.round(ratio * 100)}%`;
      modelFetch.disabled = true;
      return;
    }
    modelFetch.disabled = false;
    if (status.error) {
      modelFetch.textContent = '重试下载模型';
      return;
    }
    const total = status.files.reduce((sum, f) => sum + f.size, 0);
    modelFetch.textContent = total > 0 ? `补齐模型 · ${Math.round(total / 1048576)} MB` : '补齐模型';
  }

  modelFetch.addEventListener('click', () => {
    void resourcesDownload(settings.resourceUrl).then((next) => {
      if (next) resourceStatus = next;
      updateResourceHint();
      updateModelFetchButton();
      pollResources();
    });
  });

  // ---------- 更新检测 ----------

  /**
   * 查一下有没有新版本。
   *
   * 清单在"资源地址"那个基址下（latest.json），只有几百字节，不拖慢启动。
   * 取不到就当没有 —— 查更新失败不该打扰用户。
   */
  function refreshUpdate(): void {
    void updateCheck(settings.resourceUrl).then((next) => {
      if (!next) return;
      updateStatus = next;
      updateUpdateChip();
      if (!settingsPanel.hidden) renderSettingsPanel();
    });
  }

  /** 顶栏那个"有新版本"的提示。没有新版就藏起来。 */
  function updateUpdateChip(): void {
    const latest = updateStatus?.latest;
    const current = updateStatus?.current ?? '';
    if (!latest || !isNewer(latest.version, current)) {
      updateState.hidden = true;
      updateState.textContent = '';
      return;
    }
    updateState.textContent = `有新版本 ${latest.version}`;
    updateState.hidden = false;
  }

  /**
   * 下安装包并就地装上。
   *
   * 桌面壳下完核对 SHA-256 再拉起安装器；应用随后退出，装完由安装器拉回来。
   * 装不上就退回浏览器下载，别把人卡在这儿。
   */
  async function installUpdate(
    download: UpdateDownload,
    button: HTMLButtonElement,
    note: HTMLElement,
  ): Promise<void> {
    button.disabled = true;
    note.textContent = '正在下载并安装…（装完应用会退出，安装器接手）';
    const result = await updateInstall(download.url, download.sha256);
    if (!result.ok) {
      note.textContent = `没能装上：${result.error ?? '不知道哪儿出了错'}。改用浏览器下载：`;
      button.disabled = false;
      void openUrl(download.url);
    }
  }

  /**
   * 设置面板里的"版本与更新"块。
   *
   * 说清本机版本、最新版本与发行说明；有新版就把各平台的下载项摆出来，
   * 桌面上还能就地装上 —— 应用不自己下载自己，升级交给用户。
   */
  function renderUpdateBlock(): HTMLElement {
    const block = document.createElement('div');
    block.className = 'block';
    const head = document.createElement('header');
    head.className = 'block-head';
    const icon = document.createElement('span');
    icon.className = 'block-icon';
    icon.innerHTML = refreshIcon;
    const name = document.createElement('span');
    name.className = 'block-name';
    name.textContent = '版本与更新';
    head.append(icon, name);
    const body = document.createElement('div');
    body.className = 'block-body';

    const status = updateStatus;
    if (!status) {
      const note = document.createElement('p');
      note.className = 'field-note';
      note.textContent = '正在看有没有新版本…';
      body.appendChild(note);
    } else if (status.error) {
      const note = document.createElement('p');
      note.className = 'field-note';
      note.textContent = `查更新没成功：${status.error}`;
      body.appendChild(note);
    } else {
      const latest = status.latest;
      const newer = latest ? isNewer(latest.version, status.current) : false;
      const note = document.createElement('p');
      note.className = 'field-note';
      if (!latest) {
        note.textContent = `当前版本 ${status.current}`;
      } else if (newer) {
        note.textContent = `当前 ${status.current}，最新 ${latest.version}`;
      } else {
        note.textContent = `当前 ${status.current}，已经是最新`;
      }
      body.appendChild(note);

      if (newer && latest) {
        if (latest.notes) {
          const notes = document.createElement('p');
          notes.className = 'field-note';
          notes.textContent = latest.notes;
          body.appendChild(notes);
        }
        const downloads = latest.downloads ?? [];
        if (downloads.length) {
          // 这台机器该用的那个排前面
          const platform = currentPlatform();
          const preferred = pickDownload(latest, platform);
          const ordered = preferred
            ? [preferred, ...downloads.filter((d) => d !== preferred)]
            : downloads;
          const list = document.createElement('div');
          list.className = 'option-list';
          for (const d of ordered) {
            const item = document.createElement('div');
            item.className = 'option-item update-item';
            const text = document.createElement('div');
            text.className = 'option-text';
            const label = document.createElement('span');
            label.className = 'option-name';
            label.textContent = d.label;
            const size = document.createElement('span');
            size.className = 'option-note';
            size.textContent = d.size ? formatSize(d.size) : '下载';
            text.append(label, size);
            item.appendChild(text);

            const actions = document.createElement('div');
            actions.className = 'update-actions';
            const download = document.createElement('button');
            download.type = 'button';
            download.className = 'text-button';
            download.textContent = '下载';
            download.addEventListener('click', () => {
              void openUrl(d.url);
            });
            actions.appendChild(download);

            // 有哈希才能核对：没有就别装，下载来的东西装坏了更麻烦。
            // 别的平台的包也装不上（Windows 上装不了 apk）—— 只给本机的那个入口。
            if (canInstallUpdate() && d.sha256 && canInstallInPlace(d, platform)) {
              const install = document.createElement('button');
              install.type = 'button';
              install.className = 'text-button';
              install.textContent = '装上';
              install.addEventListener('click', () => {
                void installUpdate(d, install, note);
              });
              actions.appendChild(install);
            }
            item.appendChild(actions);
            list.appendChild(item);
          }
          body.appendChild(list);
        }
      }
    }

    const actions = document.createElement('div');
    actions.className = 'field-actions';
    const check = document.createElement('button');
    check.type = 'button';
    check.className = 'text-button';
    check.textContent = '检查更新';
    check.addEventListener('click', () => {
      void refreshUpdate();
    });
    actions.appendChild(check);
    body.appendChild(actions);

    block.append(head, body);
    return block;
  }

  /**
   * 取资源清单。
   *
   * 清单只有几 KB，比下六百多兆轻得多：先把"要下多少、缺哪些"说清楚，
   * 用户点了下载再真下。
   */
  function refreshManifest(): void {
    void resourcesManifest(settings.resourceUrl).then((next) => {
      if (!next) return;
      resourceStatus = next;
      updateResourceHint();
      if (!settingsPanel.hidden) renderSettingsPanel();
    });
  }

  /** 设置面板开着的时候重画一遍：模型可用性可能刚变。 */
  function refreshSettings(): void {
    if (!settingsPanel.hidden) renderSettingsPanel();
  }

  /**
   * 顶栏显示当前模型状态。传 null 表示一切正常，把提示撤掉。
   *
   * 提示不会自己消失：它反映的是真实状态，
   * 服务就绪或起不来时才换掉 —— 半路自己跑掉等于什么都没说。
   */
  function setModelState(state: 'loading' | 'error' | 'hint' | null, text = ''): void {
    if (state === null) {
      modelState.hidden = true;
      modelState.textContent = '';
      delete modelState.dataset.state;
      if (splashStatus) {
        splashStatus.hidden = true;
        splashStatus.textContent = '';
      }
      return;
    }
    modelState.textContent = text;
    modelState.dataset.state = state;
    modelState.hidden = false;
    // 启动画面还在就同步说同样的话：画面上的字与顶栏一样，都是真的
    if (splashStatus) {
      splashStatus.textContent = text;
      splashStatus.hidden = false;
    }
  }

  // ---------- 事件 ----------

  toolboxBtn.innerHTML = appsIcon;
  settingsBtn.innerHTML = settingsIcon;
  settingsClose.innerHTML = closeIcon;
  toolboxClose.innerHTML = closeIcon;
  root.appendChild(blockWindow);
  root.appendChild(editPop);

  toolboxBtn.addEventListener('click', () => {
    const open = toolbox.hidden;
    closeOverlays();
    toolbox.hidden = !open;
    if (open) renderToolbox();
  });

  settingsBtn.addEventListener('click', () => {
    const open = settingsPanel.hidden;
    closeOverlays();
    settingsPanel.hidden = !open;
    if (open) renderSettingsPanel();
  });

  // 顶栏那个"有新版本"点一下就去设置里看下载项
  updateState.addEventListener('click', () => {
    closeOverlays();
    settingsPanel.hidden = false;
    renderSettingsPanel();
  });

  settingsClose.addEventListener('click', () => { settingsPanel.hidden = true; });
  toolboxClose.addEventListener('click', () => { toolbox.hidden = true; });
  settingsBody.addEventListener('scroll', syncPanelFade);

  // 顶栏的问号：回到引导
  helpBtn.addEventListener('click', () => {
    closeOverlays();
    guide.open();
  });

  // 第一次用：引导自己冒出来。看过之后就不再自动打扰。
  if (!guideSeen()) {
    onSplashDone(() => guide.open());
  }

  document.addEventListener('pointerdown', (e) => {
    const target = e.target as Node;
    // 修改浮层是"点外面就消失"的：工具条的留白、撤销也算外面
    if (!editPop.contains(target)) closeEditor();
    if (toolbox.contains(target) || settingsPanel.contains(target) || blockWindow.contains(target)) return;
    if (toolbar.contains(target) || toolPop.contains(target) || editPop.contains(target)) return;
    closeOverlays();
  });

  function closeOverlays(): void {
    closeBlockPop();
    closeEditor();
    if (!settingsPanel.hidden) settingsPanel.hidden = true;
    if (!toolbox.hidden) toolbox.hidden = true;
    if (!blockWindow.hidden) blockWindow.hidden = true;
  }

  const resize = new ResizeObserver(() => {
    const rect = sheet.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    canvas.style.width = `${rect.width}px`;
    canvas.style.height = `${rect.height}px`;
    draw();
    // 视口变了，修改浮层要跟着符号走，别留在屏幕外
    const current = selection && placements.find((p) => p.signature === selection!.signature && p.index === selection!.index);
    if (current) positionEditor(current);
  });
  resize.observe(sheet);

  canvas.style.cursor = 'crosshair';
  renderDock();
  renderToolbox();

  void startInference();
  // 看看本机有哪些运行时资源（小安装包里没有模型，得看下载状态）
  refreshResourceStatus();
  // 查一下有没有新版本：清单只有几百字节，不拖慢启动
  refreshUpdate();
  // 安装器装完应用时可能让我们顺手把模型补齐
  void startupOptions().then((options) => {
    if (!options.fetchModels) return;
    void resourcesDownload(settings.resourceUrl).then((next) => {
      if (next) resourceStatus = next;
      updateResourceHint();
      pollResources();
    });
  });
}

/** 耗时显示：快于 10 毫秒用毫秒，更慢用秒。 */
function formatElapsed(ms: number): string {
  return ms < 10 ? `${ms.toFixed(0)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/** 焦点是不是在文字输入控件里（输入框、文本域、可编辑区）。 */
function isTextInput(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return true;
  return el.isContentEditable === true;
}
