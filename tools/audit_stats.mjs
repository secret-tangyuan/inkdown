// 分析 audit_dump 的结果：错在哪、错几个、长的是不是更容易错。
//
// 用法：node tools/audit_stats.mjs [dump 文件] [语料文件]
//   dump 默认 shots/audit_dump.json；语料默认 apps/web/public/data/horiz_train.json
//   语料用来按 latex 的形状分类（纯横排 / 带分式 / 带括号 / 带方程），
//   dump 里的行与语料里的样本一一对应，按下标对齐。
import { readFileSync } from 'node:fs';

const file = process.argv[2] ?? 'shots/audit_dump.json';
const corpusFile = process.argv[3] ?? 'apps/web/public/data/horiz_train.json';
const rows = JSON.parse(readFileSync(file, 'utf8'));
const corpus = (() => {
  try {
    return JSON.parse(readFileSync(corpusFile, 'utf8'));
  } catch {
    return [];
  }
})();

// 求值层要用来判断"这一行解析成算式了吗"：
// 解析不了的行会触发多模态兜底，是性能开销的大头。
// core 是 TypeScript 源码，Node 直接 import 不了（源码里的 import 写的是 .js，
// 指的却是 .ts 文件），所以全口径的判据由 audit_dump 在页面里算好带过来。
// 拿不到就跳过这一项。
const core = await import('../packages/core/src/index.ts').catch(() => null);

/**
 * 一串符号的"结果"。
 *
 * 只比数值是不够的：语料里三分之一样本是方程，
 * `x = 3`、`1 + 1 = 2` 求不出值，却完全可以判对错 ——
 * 解释器把它们读成"x=3"、"两边相等"，这些就是它们的结果。
 */
function outcomeOf(tokens) {
  if (!core) return { kind: 'nocore' };
  if (!tokens || tokens.length === 0) return { kind: 'empty' };
  const lexed = core.lex(tokens.map((t) => ({ text: t, confidence: 1 })));
  if (!lexed.ok) return { kind: 'lexfail' };
  const parsed = core.parse(lexed.value);
  if (!parsed.ok) return { kind: 'parsefail' };
  const read = core.interpret(parsed.value, { vars: {}, fns: {} });
  if (!read.ok) return { kind: 'readfail' };
  return { kind: 'read', key: read.value.key };
}

/** 两个结果是不是同一个。 */
function sameOutcome(a, b) {
  // 只有"两边都读出了结果"才谈得上一样。
  // 两边都解析不了不算一致 —— 那是"都没读出来"，不是"读成了一样"。
  // 旧版本把这种情况算成一致，白送 484 条里的 19 条。
  if (a.kind !== 'read' || b.kind !== 'read') return false;
  return a.key === b.key;
}

/**
 * 一条样本的结果对不对。
 *
 * dump 里有页面算好的 key（truthKey / onnxKey）就用它 ——
 * 那是同一套 core、同一个口径算出来的。
 * 没有 key 的旧 dump 才退回本地算。
 */
function rowOutcome(row) {
  if (row.truthKey !== undefined || row.onnxKey !== undefined) {
    const truth = row.truthKey === null ? { kind: 'parsefail' } : { kind: 'read', key: row.truthKey };
    const got = row.onnxKey === null ? { kind: 'parsefail' } : { kind: 'read', key: row.onnxKey };
    return sameOutcome(truth, got);
  }
  return sameOutcome(outcomeOf(row.truth ?? []), outcomeOf(row.onnx ?? []));
}

/** 最长公共子序列的长度：真值与识别结果对上了几个符号。 */
function lcsLength(a, b) {
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1] + 1
        : Math.max(dp[i - 1][j], dp[i][j - 1]);
    }
  }
  return dp[a.length][b.length];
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

const buckets = [
  { name: '1-5', lo: 1, hi: 5 },
  { name: '6-9', lo: 6, hi: 9 },
  { name: '10-13', lo: 10, hi: 13 },
  { name: '14-19', lo: 14, hi: 19 },
  { name: '20+', lo: 20, hi: Infinity },
];

/** 按 latex 的形状分类：一个样本可能同时属于好几类。 */
function shapesOfLatex(latex) {
  const tags = [];
  if (/\\frac|\\dfrac|\\tfrac/.test(latex)) tags.push('分式');
  if (/[()]/.test(latex)) tags.push('括号');
  if (/[=]/.test(latex)) tags.push('等号');
  if (/[<>]/.test(latex)) tags.push('不等号');
  if (/\\sqrt/.test(latex)) tags.push('根号');
  if (tags.length === 0) tags.push('纯横排');
  return tags;
}

const stats = buckets.map((b) => ({ ...b, total: 0, correct: 0, live: 0, liveCorrect: 0 }));
const byShape = new Map();
const missedHist = new Map();
const shapeCount = new Map();
let total = 0;
let correct = 0;
let parseFailed = 0;
let truthNull = 0;
let sameButWrong = 0;
let shapeRows = 0;
let stackRows = 0;
let outcomeCorrect = 0;
let outcomeTotal = 0;

for (const [index, row] of rows.entries()) {
  const truth = row.truth ?? [];
  const got = row.onnx ?? [];
  total++;
  const ok = row.truthValue !== null && row.onnxValue !== null
    && Math.abs(row.truthValue - row.onnxValue) < 1e-9;
  if (ok) correct++;
  else if (row.onnxValue === null) parseFailed++;
  if (row.truthValue === null) truthNull++;

  // 全口径：不管真值能不能求值，都比"结果"
  outcomeTotal++;
  if (rowOutcome(row)) outcomeCorrect++;

  const matched = lcsLength(truth, got);
  const missed = truth.length - matched;
  missedHist.set(missed, (missedHist.get(missed) ?? 0) + 1);
  if (missed === 0 && !ok) sameButWrong++;

  const b = stats.find((s) => truth.length >= s.lo && truth.length <= s.hi);
  if (b) {
    b.total++;
    if (ok) b.correct++;
    if (row.truthValue !== null) {
      b.live++;
      if (ok) b.liveCorrect++;
    }
  }

  const latex = corpus[index]?.latex ?? '';
  for (const tag of shapesOfLatex(latex)) {
    const entry = byShape.get(tag) ?? { total: 0, live: 0, correct: 0, liveCorrect: 0, symbols: 0 };
    entry.total++;
    entry.symbols += truth.length;
    if (ok) entry.correct++;
    // 只在真值能求值时才算得了对
    if (row.truthValue !== null) {
      entry.live++;
      if (ok) entry.liveCorrect++;
    }
    byShape.set(tag, entry);
  }

  for (const line of row.onnxLines ?? []) {
    const shapes = shapesOf(line.layout);
    for (const shape of shapes) {
      shapeCount.set(shape, (shapeCount.get(shape) ?? 0) + 1);
    }
    if (shapes.size > 0) shapeRows++;
    if (shapes.has('stack')) stackRows++;
  }
}

console.log(`样本 ${total}，值正确 ${correct}（${(correct / total * 100).toFixed(1)}%），求值失败 ${parseFailed}`);
console.log(`真值本身求不出值的 ${truthNull} 条（这些永远判不了对）`);
console.log(`符号逐个都对、值却算错的 ${sameButWrong} 条`);
console.log('');
console.log(`★ 全口径（方程比解、恒等式比成立、比值比值）：${outcomeCorrect} / ${outcomeTotal} = ${(outcomeCorrect / outcomeTotal * 100).toFixed(1)}%`);
console.log('');

// 真正能比对的只有真值能求值的那些：方程、分式这类真值本身就求不出数，
// 算进去只会把分母撑大，看着像识别差，其实是口径不对。
const live = rows.filter((r) => r.truthValue !== null);
let liveCorrect = 0;
for (const r of live) {
  if (r.onnxValue !== null && Math.abs(r.truthValue - r.onnxValue) < 1e-9) liveCorrect++;
}
console.log(`能比对的样本 ${live.length} 条，正确 ${liveCorrect} 条，${(liveCorrect / live.length * 100).toFixed(1)}%`);
// 真值求不出值的那批（方程、分式嵌套）没法比值，
// 但可以比符号：识别结果与真值逐符号一致，说明切分与分类都对
let deadTotal = 0;
let deadSame = 0;
for (const r of rows) {
  if (r.truthValue !== null) continue;
  deadTotal++;
  const truth = r.truth ?? [];
  const got = r.onnx ?? [];
  if (lcsLength(truth, got) === truth.length && truth.length > 0) deadSame++;
}
console.log(`求不出值的 ${deadTotal} 条里，符号逐个对上的 ${deadSame} 条（${deadTotal ? (deadSame / deadTotal * 100).toFixed(1) : '—'}%）`);
// 这批样本（方程、长式子）分不清是"切分错"还是"分类错"：
// 个数差得多 = 切分错；个数对得上但内容不同 = 分类错
const countGap = new Map();
let cutWrong = 0;
let labelWrong = 0;
for (const r of rows) {
  if (r.truthValue !== null) continue;
  const truth = r.truth ?? [];
  const got = r.onnx ?? [];
  if (!truth.length) continue;
  const gap = got.length - truth.length;
  countGap.set(gap, (countGap.get(gap) ?? 0) + 1);
  const matched = lcsLength(truth, got);
  if (matched === truth.length) continue;
  if (Math.abs(gap) <= 1) labelWrong++;
  else cutWrong++;
}
console.log(`  其中个数差 1 以内（像分类错）${labelWrong} 条，个数差 2 以上（像切分错）${cutWrong} 条`);
console.log('  识别出的符号数比真值多/少的分布：');
for (const [gap, n] of [...countGap].sort((a, b) => Math.abs(a[0]) - Math.abs(b[0])).slice(0, 12)) {
  console.log(`    ${gap >= 0 ? '+' : ''}${gap}: ${n} 条`);
}
console.log('');
console.log('按真值符号数分桶（只算真值能求值的）：');
for (const s of stats) {
  if (!s.live) continue;
  console.log(
    `  ${s.name.padEnd(6)} 共 ${String(s.total).padStart(4)} 条，能比对 ${String(s.live).padStart(4)} 条，正确 ${String(s.liveCorrect).padStart(4)} 条，${(s.liveCorrect / s.live * 100).toFixed(1)}%`,
  );
}
console.log('');
console.log('按 latex 的形状分（一个样本可属于多类）：');
for (const [tag, e] of [...byShape].sort((a, b) => b[1].live - a[1].live)) {
  const pct = e.live ? (e.liveCorrect / e.live * 100).toFixed(1) : '—';
  console.log(
    `  ${tag.padEnd(6)} 共 ${String(e.total).padStart(4)} 条，能比对 ${String(e.live).padStart(4)} 条，正确 ${String(e.liveCorrect).padStart(4)} 条，${pct}%  平均 ${(e.symbols / e.total).toFixed(1)} 符号`,
  );
}
console.log('');
console.log('真值符号没对上的个数分布（0 = 符号全对，值却算错）：');
const maxMissed = Math.max(...missedHist.keys());
for (let m = 0; m <= Math.min(maxMissed, 12); m++) {
  const n = missedHist.get(m) ?? 0;
  if (!n) continue;
  console.log(`  差 ${String(m).padStart(2)} 个：${String(n).padStart(4)} 条  ${'█'.repeat(Math.round(n / total * 200))}`);
}
if (maxMissed > 12) console.log(`  差 13 个以上：${[...missedHist].filter(([m]) => m > 12).reduce((a, [, n]) => a + n, 0)} 条`);
console.log('');
console.log(`结构树里出现上下结构的行：${shapeRows} / ${rows.reduce((a, r) => a + (r.onnxLines?.length ?? 0), 0)}`);
for (const [shape, n] of [...shapeCount].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${shape}: ${n} 处`);
}
console.log(`其中认出分式（stack）的行：${stackRows}`);

// 解析不了的行会触发多模态兜底 —— 那是性能开销的大头
if (core) {
  let parseable = 0;
  let unparseable = 0;
  let wouldFallback = 0;
  for (const row of rows) {
    const lines = row.onnxLines ?? [];
    let allOk = lines.length > 0;
    for (const line of lines) {
      const lexed = core.lex(line.tokens.map((t) => ({ text: t, confidence: 1 })));
      const ok = lexed.ok && core.parse(lexed.value).ok;
      if (ok) parseable++;
      else unparseable++;
      if (!ok) allOk = false;
    }
    if (!allOk) wouldFallback++;
  }
  console.log('');
  console.log(`端侧结果：行解析成功 ${parseable}，失败 ${unparseable}`);
  console.log(`整页有行解析不了、因此触发多模态兜底的样本：${wouldFallback} / ${rows.length}（${(wouldFallback / rows.length * 100).toFixed(1)}%）`);
}
