/**
 * 审计页：在浏览器里跑真实的识别后端并出报告。
 *
 * 单独做一个页面是为了不在业务代码里留测试钩子，
 * 而且它只存在于开发服务器，生产构建不会包含。
 */
import { groupStrokesByRows, groupStrokesByX, createRegistry } from '@inkdown/recognizer';
import type { Stroke } from '@inkdown/ink';

interface Sample {
  split: string;
  latex: string;
  groups: string[];
  spans: [number, number][];
  strokes: { x: number; y: number }[][];
}

declare global {
  interface Window {
    runAudit: (split: string, backend: string) => Promise<unknown>;
  }
}

function toStrokes(raw: Sample['strokes']): Stroke[] {
  return raw.map((points, i) => ({
    id: `s${i}`,
    source: 'pen' as const,
    points: points.map((p, j) => ({ x: p.x, y: p.y, p: 0.5, t: j })),
  }));
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a) return b.length;
  if (!b) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur.push(Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    prev = cur;
  }
  return prev[b.length]!;
}

function norm(text: string): string {
  return text
    .trim()
    .replace(/```[a-z]*/g, '')
    .replace(/```/g, '')
    .replace(/\left|\right|\!|\,|\;/g, '')
    .replace(/\\times/g, 'x')
    .replace(/\\div/g, '/')
    .replace(/\\cdot/g, 'x')
    .replace(/\$/g, '')
    .replace(/ /g, '');
}

/** 切分是否与真值分组完全一致（作为集合划分比较）。 */
function samePartition(segs: Stroke[][], spans: [number, number][]): boolean {
  const truthOf = new Map<number, number>();
  spans.forEach(([a, b], gi) => { for (let i = a; i < b; i++) truthOf.set(i, gi); });
  const key = (ids: number[]) => ids.map((i) => truthOf.get(i)).sort((a, b) => a! - b!).join(',');
  const segKeys = segs.map((s) => key(s.map((st) => Number(st.id.slice(1))))).sort();
  const truthKeys = spans.map(([a, b]) => {
    const ids: number[] = [];
    for (let i = a; i < b; i++) ids.push(i);
    return key(ids);
  }).sort();
  return segKeys.length === truthKeys.length && segKeys.every((k, i) => k === truthKeys[i]);
}

const caches: Record<string, Sample[]> = {};

async function loadSamples(split: string): Promise<Sample[]> {
  if (!caches[split]) {
    const file = split === 'arith' ? 'audit-arith.json' : `horiz_${split}.json`;
    const res = await fetch(`/data/${file}`);
    caches[split] = (await res.json()) as Sample[];
  }
  return caches[split]!;
}

window.runAudit = async (split: string, backendId = 'symbols-onnx') => {
  const samples = await loadSamples(split);
  const registry = createRegistry();
  const descriptor = registry.get(backendId);
  if (!descriptor) throw new Error(`没有这个识别引擎：${backendId}`);
  const recognizer = await descriptor.create();

  let exact = 0;
  let sim = 0;
  let countOk = 0;
  let partOk = 0;
  const failures: { truth: string; got: string }[] = [];

  for (const s of samples) {
    const strokes = toStrokes(s.strokes);
    const result = await recognizer.recognize(strokes);
    const lines = result.lines;
    const got = lines.map((l) => l.tokens.map((t) => t.text).join(' ')).join(' ');
    const truth = s.groups.join(' ');
    if (norm(got) === norm(truth)) exact++;
    sim += 1 - levenshtein(norm(got), norm(truth)) / Math.max(norm(got).length, norm(truth).length, 1);
    if (lines.reduce((acc, l) => acc + l.tokens.length, 0) === s.groups.length) countOk++;
    // 切分质量单独看：几何切出的段是否与真值分组完全一致
    const geoSegs = groupStrokesByRows(strokes).flatMap((row) => groupStrokesByX(row));
    if (samePartition(geoSegs, s.spans)) partOk++;
    if (norm(got) !== norm(truth) && failures.length < 20) {
      failures.push({ truth, got });
    }
  }

  const count = samples.length;
  return {
    split,
    backend: backendId,
    count,
    exact,
    exactRate: exact / Math.max(count, 1),
    similarity: sim / Math.max(count, 1),
    countMatchRate: countOk / Math.max(count, 1),
    partitionMatchRate: partOk / Math.max(count, 1),
    failures,
  };
};

document.getElementById('state')!.textContent = '审计接口就绪';

