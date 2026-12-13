// 分析 bench_dump 的结果：结构层认得对不对、切分还是分类、兜底率多少。
//
//   node tools/bench_stats.mjs [dump 文件]
//     默认 shots/bench_dump.json
//
// 口径与 tools/audit_stats.mjs 一致（全口径）：方程比解、恒等式比成立、其余比值。
import { readFileSync } from 'node:fs';

const file = process.argv[2] ?? 'shots/bench_dump.json';
const rows = JSON.parse(readFileSync(file, 'utf8'));

/** 两个矩形的重叠占小的那边的多少。 */
function overlapX(a, b) {
  const ix = Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]));
  const iy = Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
  const inter = ix * iy;
  const small = Math.min(a[2] * a[3], b[2] * b[3]);
  return small <= 0 ? 0 : inter / small;
}

/**
 * 预测的符号与真值的符号对不对得上。
 *
 * 按包围盒重叠配对（不是按顺序）：手写的顺序与真值的顺序可能不同，
 * 但每个符号占的那块地方是对的就算对。
 *
 * `accept[i]` 是第 i 个真值能接受的预测（类合并过的算接受）。
 * 空数组表示模型吐不出这个标签 —— 不算它错，但也不进"可赢"的分母。
 */
function matchSymbols(truthBoxes, truthLabels, gotBoxes, gotLabels, accept) {
  const pairs = [];
  const used = new Set();
  for (let i = 0; i < truthBoxes.length; i++) {
    let best = -1;
    let bestScore = 0;
    for (let j = 0; j < gotBoxes.length; j++) {
      if (used.has(j)) continue;
      const score = overlapX(truthBoxes[i], gotBoxes[j]);
      if (score > bestScore) {
        bestScore = score;
        best = j;
      }
    }
    const ok = accept?.[i] ?? [truthLabels[i]];
    if (best >= 0 && bestScore > 0.2) {
      used.add(best);
      pairs.push({
        truth: truthLabels[i],
        got: gotLabels[best],
        score: bestScore,
        right: ok.includes(gotLabels[best]),
        winnable: ok.length > 0,
      });
    } else {
      pairs.push({ truth: truthLabels[i], got: null, score: 0, right: false, winnable: ok.length > 0 });
    }
  }
  return pairs;
}

/** 结构树里出现的构造。 */
function shapesOf(node, acc = new Set()) {
  if (!node || typeof node !== 'object') return acc;
  if (node.kind && node.kind !== 'leaf' && node.kind !== 'row') acc.add(node.kind);
  for (const child of node.children ?? []) shapesOf(child, acc);
  if (node.base) shapesOf(node.base, acc);
  if (node.mark) shapesOf(node.mark, acc);
  if (node.body) shapesOf(node.body, acc);
  return acc;
}

/** 树里各类构造的个数。 */
function shapeCounts(node, acc = {}) {
  if (!node || typeof node !== 'object') return acc;
  const kind = node.kind;
  if (kind && kind !== 'leaf' && kind !== 'row') acc[kind] = (acc[kind] ?? 0) + 1;
  for (const child of node.children ?? []) shapeCounts(child, acc);
  if (node.base) shapeCounts(node.base, acc);
  if (node.mark) shapeCounts(node.mark, acc);
  if (node.body) shapeCounts(node.body, acc);
  return acc;
}

/** 树里一共几个叶子。 */
function leafCount(node) {
  if (!node || typeof node !== 'object') return 0;
  if (node.kind === 'leaf') return 1;
  let n = 0;
  for (const child of node.children ?? []) n += leafCount(child);
  if (node.base) n += leafCount(node.base);
  if (node.mark) n += leafCount(node.mark);
  if (node.body) n += leafCount(node.body);
  return n;
}

const TAGS = ['plain', 'frac', 'sqrt', 'script', 'long', 'arith'];
const bucket = (name) => ({
  name,
  total: 0,
  comparable: 0,
  outcomeOk: 0,
  symbolOk: 0,
  symbolTotal: 0,
  symbolWinnable: 0,
  symbolOkWinnable: 0,
  splitWrong: 0,
  labelWrong: 0,
  extra: 0,
  missed: 0,
  structOk: 0,
  structTotal: 0,
  fallback: 0,
  ms: 0,
});
const buckets = new Map(TAGS.map((t) => [t, bucket(t)]));
const all = bucket('全部');

/** 认错的符号：真值 → 预测，攒起来看最常混淆的几对。 */
const confusions = new Map();

let count = 0;
let errors = 0;

for (const row of rows) {
  count++;
  if (row.error) errors++;
  const truthOk = row.truthKey !== null && row.onnxKey !== null && row.truthKey === row.onnxKey;

  const pairs = matchSymbols(row.truthBoxes ?? [], row.truth ?? [], row.onnxBoxes ?? [], row.onnx ?? [], row.accept);
  const symbolOk = pairs.filter((p) => p.right).length;
  // 可赢的分母：模型吐得出这个标签的真值符号
  const winnablePairs = pairs.filter((p) => p.winnable);
  const missed = pairs.filter((p) => p.got === null).length;
  const extra = Math.max(0, (row.onnx ?? []).length - (row.truth ?? []).length);
  const wrongLabel = pairs.filter((p) => p.got !== null && !p.right).length;
  for (const p of pairs) {
    if (p.got === null || p.right) continue;
    const key = `${p.truth} → ${p.got}`;
    confusions.set(key, (confusions.get(key) ?? 0) + 1);
  }
  // 个数差 2 以上算切分错，差 1 以内算分类错
  const gap = (row.onnx ?? []).length - (row.truth ?? []).length;

  // 结构签名：LaTeX 里的 frac/sqrt 与树里的 stack/enclose 对不对
  const counts = {};
  for (const line of row.onnxLines ?? []) {
    const c = shapeCounts(line.layout);
    counts.stack = (counts.stack ?? 0) + (c.stack ?? 0);
    counts.enclose = (counts.enclose ?? 0) + (c.enclose ?? 0);
    counts.script = (counts.script ?? 0) + (c.script ?? 0);
  }
  const wantFrac = row.sig?.frac ?? 0;
  const wantSqrt = row.sig?.sqrt ?? 0;
  // 上下标：LaTeX 里每个 ^ 或 _ 对应一个 script 节点
  const wantScript = (row.sig?.pow ?? 0) + (row.sig?.sub ?? 0);
  const structOk = (counts.stack ?? 0) === wantFrac
    && (counts.enclose ?? 0) === wantSqrt
    && (counts.script ?? 0) === wantScript;

  const targets = [all, ...TAGS.filter((t) => (row.tags ?? []).includes(t)).map((t) => buckets.get(t))];
  for (const b of targets) {
    b.total++;
    // 语义只在真值本身能解析时才算：分式、上下标的真值是平铺的记号，
    // 拼不成算式（`a n` 是两个变量），算进去只会虚低。
    if (row.truthParseable) {
      b.comparable++;
      b.outcomeOk += truthOk ? 1 : 0;
    }
    b.symbolOk += symbolOk;
    b.symbolTotal += (row.truth ?? []).length;
    b.symbolOkWinnable += winnablePairs.filter((p) => p.right).length;
    b.symbolWinnable += winnablePairs.length;
    b.missed += missed;
    b.extra += extra;
    b.labelWrong += wrongLabel;
    if (Math.abs(gap) >= 2) b.splitWrong++;
    if ((row.sig?.frac ?? 0) + (row.sig?.sqrt ?? 0) > 0 || (row.sig?.pow ?? 0) + (row.sig?.sub ?? 0) > 0) {
      b.structTotal++;
      b.structOk += structOk ? 1 : 0;
    }
    if (!row.onnxParseable) b.fallback++;
    b.ms += row.onnxMs ?? 0;
  }
}

console.log(`样本 ${count} 条（识别抛错的 ${errors} 条）`);
console.log('');
console.log('★ 全口径语义正确率（方程比解、恒等式比成立、其余比值）');
console.log('  语义只在真值本身能解析成算式时才算；符号与结构对全部样本都算。');
for (const b of [all, ...TAGS.map((t) => buckets.get(t))]) {
  if (!b.total) continue;
  const pct = b.comparable ? (100 * b.outcomeOk / b.comparable).toFixed(1) : '—';
  const sym = (100 * b.symbolOk / Math.max(1, b.symbolTotal)).toFixed(1);
  const symW = b.symbolWinnable ? (100 * b.symbolOkWinnable / b.symbolWinnable).toFixed(1) : '—';
  const st = b.structTotal ? `${(100 * b.structOk / b.structTotal).toFixed(1)}%` : '—';
  const fb = (100 * b.fallback / b.total).toFixed(1);
  console.log(
    `  ${b.name.padEnd(6)} 共 ${String(b.total).padStart(5)} 条  可比 ${String(b.comparable).padStart(5)} 条` +
    `  语义 ${pct.padStart(5)}%  符号 ${sym.padStart(5)}%（可赢 ${symW.padStart(5)}%）  结构 ${st.padStart(6)}` +
    `  多模态兜底 ${fb.padStart(5)}%  平均 ${(b.ms / b.total).toFixed(0)}ms`,
  );
}
console.log('');
console.log('最常混淆的几对（真值 → 预测）：');
const top = [...confusions.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);
if (!top.length) {
  console.log('  （没有认错的符号）');
} else {
  for (const [key, n] of top) {
    console.log(`  ${key.padEnd(20)} ${String(n).padStart(5)} 次`);
  }
}
console.log('');
console.log('切分 vs 分类（端侧）：');
for (const b of [all, ...TAGS.map((t) => buckets.get(t))]) {
  if (!b.total) continue;
  console.log(
    `  ${b.name.padEnd(6)} 切分错 ${String(b.splitWrong).padStart(4)} 条` +
    `  认错 ${String(b.labelWrong).padStart(5)} 个  漏掉 ${String(b.missed).padStart(5)} 个` +
    `  多出 ${String(b.extra).padStart(5)} 个`,
  );
}
console.log('');
console.log('分数与准确率（分数是每个字形的平均分；定复核门槛用）：');
{
  /** 按平均分分桶。 */
  const bucketsOf = new Map();
  for (const row of rows) {
    const scores = (row.onnxScores ?? []).filter((s) => s !== null);
    if (!scores.length) continue;
    const glyphs = (row.onnx ?? []).length;
    const mean = scores.reduce((a, b) => a + b, 0) / scores.length / Math.max(1, glyphs);
    const key = Math.floor(mean * 4) / 4;
    if (!bucketsOf.has(key)) bucketsOf.set(key, { n: 0, parse: 0, ok: 0, comp: 0 });
    const b = bucketsOf.get(key);
    b.n++;
    if (row.onnxParseable) b.parse++;
    if (row.truthParseable) {
      b.comp++;
      if (row.truthKey !== null && row.onnxKey !== null && row.truthKey === row.onnxKey) b.ok++;
    }
  }
  for (const key of [...bucketsOf.keys()].sort((a, b) => b - a)) {
    const b = bucketsOf.get(key);
    const sem = b.comp ? (100 * b.ok / b.comp).toFixed(1) : '—';
    console.log(
      `  平均分 ≥ ${key.toFixed(2).padStart(6)}  ${String(b.n).padStart(5)} 条` +
      `  语义 ${sem.padStart(5)}%  能解析 ${(100 * b.parse / b.n).toFixed(1).padStart(5)}%`,
    );
  }
}
