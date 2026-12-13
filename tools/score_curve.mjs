// 复核门槛怎么定：分数门槛与复核率、正确率的关系。
//
//   node tools/score_curve.mjs [dump 文件] [标签]
//     dump 文件 默认 shots/bench_tune_base.json
//     标签 默认 arith（也可以给 plain 或 all）
//
// 门槛高 → 复核多、留下的读法更准；
// 门槛低 → 复核少、错行留在纸上。
// 门槛按目标复核率定，剩下的是取舍。
import { readFileSync } from 'node:fs';

const file = process.argv[2] ?? 'shots/bench_tune_base.json';
const tag = process.argv[3] ?? 'arith';
const rows = JSON.parse(readFileSync(file, 'utf8'));

/** 这一行的平均分与它对不对。 */
function measure(row) {
  const scores = (row.onnxScores ?? []).filter((s) => s !== null);
  if (!scores.length) return null;
  const glyphs = (row.onnx ?? []).length;
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length / Math.max(1, glyphs);
  const ok = row.truthKey !== null && row.onnxKey !== null && row.truthKey === row.onnxKey;
  return { mean, ok, parses: !!row.onnxParseable, comparable: !!row.truthParseable };
}

const picked = rows
  .filter((r) => tag === 'all' || (r.tags ?? []).includes(tag))
  .map(measure)
  .filter(Boolean);

console.log(`样本 ${picked.length} 条（标签 ${tag}，只算有分数的行）`);
console.log('');
console.log('门槛    复核率   留下的行里对的   说明');

for (const floor of [0, -0.1, -0.2, -0.3, -0.4, -0.5, -0.75, -1, -1.5, -2, -3]) {
  let review = 0;
  let kept = 0;
  let keptOk = 0;
  let keptComparable = 0;
  for (const m of picked) {
    const needReview = !m.parses || m.mean < floor;
    if (needReview) {
      review++;
      continue;
    }
    kept++;
    if (m.comparable) {
      keptComparable++;
      if (m.ok) keptOk++;
    }
  }
  const rate = (100 * review / picked.length).toFixed(1);
  const acc = keptComparable ? (100 * keptOk / keptComparable).toFixed(1) : '—';
  console.log(
    `  ${floor.toFixed(2).padStart(5)}   ${rate.padStart(5)}%   ${acc.padStart(9)}%` +
    `   留下 ${kept} 条`,
  );
}
