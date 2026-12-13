// 量一量求解器的时间花在哪：分类调用次数、搜索状态数、每行耗时。
//
//   node tools/bench_timing.mjs [基准文件] [条数]
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { mainCheckout } from './main-checkout.mjs';

const file = process.argv[2] ?? 'data/bench/old_horiz_train.json';
const limit = Number(process.argv[3] ?? 20);
const root = mainCheckout();
const samples = JSON.parse(readFileSync(file, 'utf8')).slice(0, limit);

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)));
await page.goto('http://localhost:5173/audit.html', { waitUntil: 'networkidle' });
await page.waitForFunction(() => typeof window.runAudit === 'function', { timeout: 30000 });

const out = await page.evaluate(async ([batch, root]) => {
  const core = await import(`/@fs/${root}/packages/core/src/index.ts`);
  const reg = await import(`/@fs/${root}/packages/recognizer/src/index.ts`);
  const registry = reg.createRegistry();
  const onnx = await registry.get('symbols-onnx').create();

  const rows = [];
  for (const s of batch) {
    const strokes = s.strokes.map((pts, i) => ({
      id: 's' + i,
      source: 'pen',
      points: pts.map((p, j) => ({ x: p.x, y: p.y, p: 0.5, t: j })),
    }));
    const t0 = performance.now();
    let lines = [];
    try {
      lines = (await onnx.recognize(strokes)).lines;
    } catch (e) {
      rows.push({ id: s.id, error: String(e).slice(0, 200), ms: performance.now() - t0 });
      continue;
    }
    rows.push({
      id: s.id,
      ms: performance.now() - t0,
      strokes: strokes.length,
      tokens: lines.flatMap((l) => l.tokens.map((t) => t.text)).join(' '),
      truth: s.symbols.map((x) => x.label).join(' '),
    });
  }
  return rows;
}, [samples, root]);

for (const r of out) {
  console.log(
    `${(r.id ?? '').padEnd(22)} ${String(Math.round(r.ms ?? 0)).padStart(6)} ms  笔画 ${String(r.strokes ?? 0).padStart(3)}` +
    `  ${r.error ? 'ERR ' + r.error : ''}`,
  );
}
const times = out.map((r) => r.ms ?? 0).sort((a, b) => a - b);
console.log(`中位 ${Math.round(times[Math.floor(times.length / 2)] ?? 0)} ms，最大 ${Math.round(times[times.length - 1] ?? 0)} ms`);
await browser.close();
