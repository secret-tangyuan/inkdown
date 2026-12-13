import {
  grammarCost,
  grammarCostStructure,
  initialGrammar,
  scanSymbols,
  type GrammarState,
} from '@inkdown/core';
import type { Box, Stroke } from '@inkdown/ink';
import { candidateFloor, type Candidate, type Classify } from './classify.js';
import { buildScene, FIXED_CUT_GAP, type Scene } from './scene.js';
import {
  adjustByShape,
  cutCost,
  DEFAULT_WEIGHTS,
  labelCost,
  mergeCost,
  shapeOf,
  valuePenalty,
  type ScoreWeights,
} from './score.js';
import {
  isBaseSize,
  isNumberLabel,
  isScriptMark,
  scriptPosition,
  NUMBER_GAP_RATIO,
  SCRIPT_GAP_RATIO,
  type MarkInfo,
} from './structures.js';
import { detectStructures, type StructureCandidate } from './structures.js';

/**
 * 求解器：把原子分组成符号，给出这一行怎么读。
 *
 * **切分、结构、标签是一起解出来的**，不是分三步：
 *
 * 1. 过分割：笔画切成原子（`scene.ts`）；
 * 2. 候选：每个"连续几个原子"算一个候选字形，
 *    分类器给前 k 个标签与概率（`classify.ts`）；
 *    几何再给一批**结构候选**（`structures.ts`）——
 *    分式与根号不是符号，词表里没有这些类别；
 * 3. 求解：从左到右搜索，每一步决定"下一个字形吃几个原子、是什么标签"，
 *    或者"这一段是个结构"，按连续分排序（`score.ts`）。
 *
 * 文法只是**软约束**（`core` 的 `grammarCost`）：接不上的组合扣分，
 * 但不会把整条路否掉 —— 一个符号认错的时候，
 * 后面还有别的读法可以选。
 *
 * 以前是反过来：整行能不能解析成算式，0/1 裁决，
 * 一个符号认错整行作废，推给多模态。
 */

/** 解出来的一个字形。 */
export interface Glyph {
  text: string;
  /** 分类器的置信度（拿不到就没有） */
  confidence?: number;
  bbox: Box;
  /** 这一字形占了哪几个原子 */
  atoms: number[];
  /**
   * 结构里的槽（分子、分母、被开方式）。
   *
   * 有槽的就是一个结构（分式、根号）——
   * 它在文法里算**一个操作数**，槽里的内容各有各的读法。
   */
  slots?: StructureSlotResult[];
  /** 分数线这类记号：结构的一部分，但不是内容 */
  mark?: { text: string; bbox: Box; atoms: number[] };
}

/** 结构里的一个槽。 */
export interface StructureSlotResult {
  role: 'numerator' | 'denominator' | 'body' | 'base' | 'mark';
  glyphs: Glyph[];
}

export interface ResolveOptions {
  classify: Classify;
  weights?: Partial<ScoreWeights>;
  /** 每个位置保留几条候选 */
  beamWidth?: number;
  /** 一个字形最多吃几个原子 */
  maxAtoms?: number;
  /** 候选标签数 */
  topK?: number;
  /** 要不要考虑结构候选（分式、根号） */
  structures?: boolean;
}

export interface ResolvedRow {
  glyphs: Glyph[];
  /** 这一行的连续分 */
  score: number;
}

/** 搜索过程中的一个状态。 */
interface State {
  /** 下一个要吃的原子下标 */
  atom: number;
  grammar: GrammarState;
  glyphs: Glyph[];
  labels: string[];
  score: number;
}

/** 求解的上下文：分类缓存与旋钮在整棵树里共用。 */
interface Context {
  scene: Scene;
  weights: ScoreWeights;
  beamWidth: number;
  maxAtoms: number;
  cache: Map<string, Candidate[]>;
  classifyRange: (atoms: readonly number[]) => Promise<Candidate[]>;
}

function unionBox(boxes: readonly Box[]): Box {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const b of boxes) {
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }
  if (!boxes.length) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/**
 * 两个原子之间的间隙（相对字高）。
 *
 * 直接按包围盒算，不用场景里的边界表 ——
 * 结构的槽里，原子在全局顺序上不一定挨着
 * （分子的某一位可能被分母的某一位插在中间）。
 */
function gapBetween(scene: Scene, a: number, b: number): number {
  const prev = scene.atoms[a];
  const cur = scene.atoms[b];
  if (!prev || !cur) return Infinity;
  const scale = scene.metrics.charHeight > 0 ? scene.metrics.charHeight : 1;
  return (cur.box.x - (prev.box.x + prev.box.w)) / scale;
}

/** 解一行。 */
export async function resolveScene(scene: Scene, options: ResolveOptions): Promise<ResolvedRow> {
  const weights = { ...DEFAULT_WEIGHTS, ...options.weights };
  const beamWidth = Math.max(1, options.beamWidth ?? 8);
  const maxAtoms = Math.max(1, options.maxAtoms ?? 4);
  const n = scene.atoms.length;
  if (n === 0) return { glyphs: [], score: 0 };

  // 分类结果按原子组合缓存：同一段笔画只问一次
  const cache = new Map<string, Candidate[]>();
  const classifyRange = async (atoms: readonly number[]): Promise<Candidate[]> => {
    const key = atoms.join(',');
    const hit = cache.get(key);
    if (hit) return hit;
    const strokes: Stroke[] = [];
    for (const index of atoms) strokes.push(...scene.atoms[index]!.strokes);
    const candidates = await options.classify(strokes);
    cache.set(key, candidates);
    return candidates;
  };

  const ctx: Context = { scene, weights, beamWidth, maxAtoms, cache, classifyRange };

  const structures = options.structures === false ? [] : detectStructures(scene);
  const all = Array.from({ length: n }, (_, i) => i);
  return solveRange(ctx, all, structures);
}

/**
 * 解一段原子。
 *
 * 顶层是一整行；结构的槽也是走这里 ——
 * 槽里的内容各自是一段独立的表达式，
 * 从初始文法状态开始解。
 */
async function solveRange(
  ctx: Context,
  atoms: readonly number[],
  structures: readonly StructureCandidate[],
  /**
   * 是不是在解一个结构的槽。
   *
   * 槽里不再找结构，也不再找角标 ——
   * 否则会一层套一层地递归下去（槽里再套一个槽……）。
   */
  nested = false,
): Promise<ResolvedRow> {
  const { scene, weights, beamWidth, maxAtoms } = ctx;
  const n = atoms.length;
  if (n === 0) return { glyphs: [], score: 0 };

  // 结构候选按起始位置分组：只有正好从这里开始的才能用
  const structuresAt = new Map<number, StructureCandidate[]>();
  for (const candidate of structures) {
    const list = structuresAt.get(candidate.from) ?? [];
    list.push(candidate);
    structuresAt.set(candidate.from, list);
  }

  // 位置 -> 走到这里的最优几条
  const layers: State[][] = Array.from({ length: n + 1 }, () => []);
  layers[0] = [{ atom: 0, grammar: initialGrammar(), glyphs: [], labels: [], score: 0 }];

  for (let from = 0; from < n; from++) {
    // **先剪枝再展开**：这一层只留最好的几条往下走。
    // 剪枝放在展开之后的话，每一层会把上一层的全部候选再展开一遍，
    // 层数一多就是指数级的增长（实测三个样本就把内存吃光了）。
    layers[from] = layers[from]!.sort((a, b) => b.score - a.score).slice(0, beamWidth);
    const current = layers[from]!;
    if (!current.length) continue;

    // 结构：这一段不是几个符号，是一个构造
    for (const candidate of nested ? [] : structuresAt.get(from) ?? []) {
      // 结构候选的下标是全局原子下标（顶层时与位置一致）
      if (candidate.from !== from) continue;
      const to = candidate.to + 1;
      if (to > n) continue;
      // 结构占的原子必须正好铺满这一段：
      // 中间夹着别的原子，说明这个结构的范围划错了
      if (!coversRange(candidate)) continue;

      const slots: StructureSlotResult[] = [];
      let slotScore = 0;
      for (const slot of candidate.slots) {
        const solved = await solveRange(ctx, slot.atoms, [], true);
        slotScore += solved.score;
        slots.push({ role: slot.role, glyphs: solved.glyphs });
      }

      const token = candidate.kind === 'fraction' ? '\\frac' : '\\radical';
      // 这一刀切在结构之前：跟普通字形一样要付切分的代价
      const boundary = from > 0
        ? cutCost(gapBetween(scene, atoms[from - 1]!, atoms[from]!), weights.cutMid, weights.cutSlope)
          * weights.boundary
        : 0;
      for (const state of current) {
        const step = grammarCostStructure(state.grammar, candidate.kind);
        const score = state.score
          + candidate.score * weights.structure
          + slotScore
          - step.cost * weights.grammar
          - boundary;
        layers[to]!.push({
          atom: to,
          grammar: step.state,
          glyphs: [...state.glyphs, {
            text: candidate.kind === 'fraction' ? '\\frac' : '\\sqrt',
            bbox: candidate.box,
            atoms: atoms.slice(from, to),
            slots,
            mark: {
              text: '-',
              bbox: candidate.markBox,
              atoms: candidate.markAtoms,
            },
          }],
          labels: [...state.labels, token],
          score,
        });
      }
    }

    // 角标：前面那个字形带一个小字（"x²"）
    //
    // 角标的原子范围只跟位置有关，跟状态无关 ——
    // 所以"解这个角标"这一步在外面做一次，
    // 别在每个状态里重解一遍（分类有缓存，搜索没有）。
    //
    // 但要先确认这一行真有可能是角标：
    // 没有基座的时候别去猜 —— 每猜一次就是几次模型调用，
    // 而一行有十几个位置，猜全体就是几十次（实测慢五倍）。
    const scriptBases = current
      .map((state) => scriptBase(state, scene.metrics.charHeight))
      .filter((base): base is NonNullable<typeof base> => base !== null);
    const scriptMarks: {
      to: number;
      markAtoms: number[];
      markBox: Box;
      solved: ResolvedRow;
    }[] = [];
    if (scriptBases.length) {
      for (let len = 1; len <= maxAtoms; len++) {
        if (nested) break;
        const to = from + len;
        if (to > n) break;
        const markAtoms = atoms.slice(from, to);
        const markStrokes: Stroke[] = [];
        for (const i of markAtoms) markStrokes.push(...scene.atoms[i]!.strokes);
        const markBox = unionBox(markAtoms.map((i) => scene.atoms[i]!.box));
        const mark: MarkInfo = { box: markBox, label: '', strokes: markStrokes };
        // 大小要对，还不能是"几条横线堆在一起"（等号、减号）
        if (!isScriptMark(mark, scene.metrics.charHeight)) continue;
        const solved = await solveRange(ctx, markAtoms, [], true);
        if (!solved.glyphs.length) continue;
        scriptMarks.push({ to, markAtoms, markBox, solved });
      }
    }

    for (const mark of scriptMarks) {
      for (const state of current) {
        const base = scriptBase(state, scene.metrics.charHeight);
        if (!base) continue;
        const position = scriptPosition(
          [{ box: mark.markBox, label: '', strokes: [] }],
          base.info,
          scene.metrics,
        );
        if (!position) continue;
        // 角标要紧挨着基座
        const gap = (mark.markBox.x - (base.box.x + base.box.w)) / scene.metrics.charHeight;
        if (gap < -0.1 || gap > SCRIPT_GAP_RATIO) continue;

        // 角标在文法里跟基座是**一个操作数**（"x²" 是一个 x），
        // 所以文法状态照旧 —— 基座那一步已经算过了。
        const token = position === 'sup' ? '\\sup' : '\\sub';
        layers[mark.to]!.push({
          atom: mark.to,
          grammar: state.grammar,
          glyphs: [
            ...state.glyphs.slice(0, base.start),
            {
              text: token,
              bbox: unionBox([base.box, mark.markBox]),
              atoms: [...base.glyphs.flatMap((g) => g.atoms), ...mark.markAtoms],
              slots: [
                { role: 'base', glyphs: base.glyphs },
                { role: 'mark', glyphs: mark.solved.glyphs },
              ],
            },
          ],
          labels: [...state.labels.slice(0, base.start), token],
          score: state.score
            + mark.solved.score
            - scriptOffsetPenalty(position, mark.markBox, base.box, scene.metrics.charHeight)
              * weights.structure,
        });
      }
    }

    for (const state of current) {
      for (let len = 1; len <= maxAtoms; len++) {
        const to = from + len;
        if (to > n) break;
        // 不能跨过固定切点：那里的间隙太大，不可能是同一个符号
        if (len > 1 && gapBetween(scene, atoms[to - 2]!, atoms[to - 1]!) >= FIXED_CUT_GAP) break;

        const range = atoms.slice(from, to);
        const candidates = await ctx.classifyRange(range);
        if (!candidates.length) continue;
        const floor = candidateFloor(candidates);

        // 边界项：这个字形之前的那一刀切在哪、之前合过哪些间隙
        let boundary = 0;
        if (from > 0) {
          boundary += cutCost(gapBetween(scene, atoms[from - 1]!, atoms[from]!), weights.cutMid, weights.cutSlope)
            * weights.boundary;
        }
        for (let i = from + 1; i < to; i++) {
          boundary += mergeCost(gapBetween(scene, atoms[i - 1]!, atoms[i]!), weights.cutMid, weights.cutSlope)
            * weights.boundary;
        }

        const box = unionBox(range.map((i) => scene.atoms[i]!.box));
        // 形状先验：这一块像点还是像减号
        const shape = shapeOf(
          box,
          scene.metrics.charHeight,
          range.length,
          scene.row.box.y + scene.row.box.h,
        );

        for (const candidate of candidates) {
          const step = grammarCost(state.grammar, candidate.label);
          // 形状先验改过的概率才是"这一块有多像这个符号"，
          // 置信度也用它 —— 小数点被先验从 2% 抬到 85%，
          // 报原始概率的话界面会把它标成"没把握"。
          const prob = adjustByShape(candidate.prob, candidate.label, shape, weights);
          // 分数越大越好：分类项是 log 概率（越大越可能），
          // 文法与边界都是罚分（越大越不该），所以要减掉。
          const score = state.score
            + labelCost(
              { label: candidate.label, prob },
              floor,
              weights.temperature,
              weights.baseline,
            )
            - step.cost * weights.grammar
            - boundary;
          layers[to]!.push({
            atom: to,
            grammar: step.state,
            glyphs: [...state.glyphs, {
              text: candidate.label,
              confidence: prob,
              bbox: box,
              atoms: range,
            }],
            labels: [...state.labels, candidate.label],
            score,
          });
        }
      }
    }
  }

  // 收尾：整行写完了没有
  const finals = layers[n]!.map((state) => {
    const scan = scanSymbols(state.labels);
    const penalty = scan.state === 'ok' ? 0
      : scan.state === 'open' ? weights.unfinished
      : weights.invalid;
    return { state, score: state.score - penalty };
  });
  finals.sort((a, b) => b.score - a.score);
  const best = finals[0];
  if (!best) return { glyphs: [], score: 0 };
  return { glyphs: best.state.glyphs, score: best.score };
}

/**
 * 基座：末尾那几个连着的数位（"12²" 的基座是 12，不是一个 2）。
 *
 * 往前吞数位的条件：都是数位，而且挨得够近 ——
 * 隔得远的两个数不是同一个基座（那是两个东西相乘）。
 */
function scriptBase(
  state: State,
  charHeight: number,
): { start: number; glyphs: Glyph[]; box: Box; info: MarkInfo } | null {
  const glyphs = state.glyphs;
  if (!glyphs.length) return null;
  let start = glyphs.length - 1;
  while (start > 0) {
    const prev = glyphs[start - 1]!;
    const cur = glyphs[start]!;
    if (!isNumberLabel(prev.text) || !isNumberLabel(cur.text)) break;
    const gap = cur.bbox.x - (prev.bbox.x + prev.bbox.w);
    if (gap > charHeight * NUMBER_GAP_RATIO) break;
    start--;
  }
  const baseGlyphs = glyphs.slice(start);
  const box = unionBox(baseGlyphs.map((g) => g.bbox));
  // 基座得是个正经字形：小数点那么小的东西当不了基座
  if (!isBaseSize(box, charHeight)) return null;
  return {
    start,
    glyphs: baseGlyphs,
    box,
    info: { box, label: baseGlyphs[baseGlyphs.length - 1]!.text, strokes: [] },
  };
}

/**
 * 角标偏得离理想位置有多远（平方罚分）。
 *
 * 上标理想是抬起来半个字高，下标是沉下去三分之一 ——
 * 偏得越远，越不像角标。
 */
function scriptOffsetPenalty(
  position: 'sup' | 'sub',
  markBox: Box,
  baseBox: Box,
  charHeight: number,
): number {
  if (charHeight <= 0) return 0;
  const offset = (markBox.y + markBox.h / 2) - (baseBox.y + baseBox.h / 2);
  const ideal = position === 'sup' ? -0.4 : 0.3;
  return valuePenalty(offset / charHeight, ideal, 0.35);
}

/**
 * 结构的原子是不是正好铺满它自己的范围。
 *
 * 中间夹着别的原子，说明这个结构的范围划错了 ——
 * 宁可不用这个候选，也不要把别的符号吞进来。
 */
function coversRange(candidate: StructureCandidate): boolean {
  const claimed = new Set<number>();
  for (const slot of candidate.slots) for (const a of slot.atoms) claimed.add(a);
  for (const a of candidate.markAtoms) claimed.add(a);
  for (let i = candidate.from; i <= candidate.to; i++) {
    if (!claimed.has(i)) return false;
  }
  return claimed.size === candidate.to - candidate.from + 1;
}

/** 解一行：现搭一个场景再解。 */
export async function resolveRow(
  row: { id: string; strokes: Stroke[]; box: Box },
  options: ResolveOptions,
): Promise<ResolvedRow> {
  const scene = buildScene({
    id: row.id,
    strokes: row.strokes,
    box: row.box,
  });
  return resolveScene(scene, options);
}
