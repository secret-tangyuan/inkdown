import { grammarCost, initialGrammar, scanSymbols, type GrammarState } from '@inkdown/core';
import type { Box, Stroke } from '@inkdown/ink';
import { candidateFloor, type Candidate, type Classify } from './classify.js';
import { buildScene, gapAt, isFixedCut, type Scene } from './scene.js';
import {
  adjustByShape,
  cutCost,
  DEFAULT_WEIGHTS,
  labelCost,
  mergeCost,
  shapeOf,
  type ScoreWeights,
} from './score.js';

/**
 * 求解器：把原子分组成符号，给出这一行怎么读。
 *
 * **切分、结构、标签是一起解出来的**，不是分三步：
 *
 * 1. 过分割：笔画切成原子（`scene.ts`）；
 * 2. 候选：每个"连续几个原子"算一个候选字形，
 *    分类器给前 k 个标签与概率（`classify.ts`）；
 * 3. 求解：从左到右搜索，每一步决定"下一个字形吃几个原子、是什么标签"，
 *    按连续分排序（`score.ts`）。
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
}

export interface ResolvedRow {
  glyphs: Glyph[];
  /** 这一行的连续分 */
  score: number;
}

/** 搜索过程中的一个状态。 */
interface State {
  /** 已经吃掉的原子数 */
  atom: number;
  grammar: GrammarState;
  glyphs: Glyph[];
  labels: string[];
  score: number;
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

/** 解一行。 */
export async function resolveScene(scene: Scene, options: ResolveOptions): Promise<ResolvedRow> {
  const weights = { ...DEFAULT_WEIGHTS, ...options.weights };
  const beamWidth = Math.max(1, options.beamWidth ?? 8);
  const maxAtoms = Math.max(1, options.maxAtoms ?? 4);
  const n = scene.atoms.length;
  if (n === 0) return { glyphs: [], score: 0 };

  // 分类结果按原子区间缓存：同一段笔画只问一次
  const cache = new Map<string, Candidate[]>();
  const classifyRange = async (from: number, to: number): Promise<Candidate[]> => {
    const key = `${from}-${to}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const strokes: Stroke[] = [];
    for (let i = from; i < to; i++) strokes.push(...scene.atoms[i]!.strokes);
    const candidates = await options.classify(strokes);
    cache.set(key, candidates);
    return candidates;
  };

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
    for (const state of current) {
      for (let len = 1; len <= maxAtoms; len++) {
        const to = from + len;
        if (to > n) break;
        // 不能跨过固定切点：那里的间隙太大，不可能是同一个符号
        if (len > 1 && isFixedCut(scene, to - 1)) break;

        const candidates = await classifyRange(from, to);
        if (!candidates.length) continue;
        const floor = candidateFloor(candidates);

        // 边界项：这个字形之前的那一刀切在哪、之前合过哪些间隙
        let boundary = 0;
        if (from > 0) boundary += cutCost(gapAt(scene, from), weights.cutMid, weights.cutSlope) * weights.boundary;
        for (let i = from + 1; i < to; i++) {
          boundary += mergeCost(gapAt(scene, i), weights.cutMid, weights.cutSlope) * weights.boundary;
        }

        const box = unionBox(scene.atoms.slice(from, to).map((a) => a.box));
        // 形状先验：这一块像点还是像减号
        const shape = shapeOf(
          box,
          scene.metrics.charHeight,
          len,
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
              atoms: Array.from({ length: len }, (_, k) => from + k),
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
