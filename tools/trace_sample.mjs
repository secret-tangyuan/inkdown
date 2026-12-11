// 追踪一条样本的切分过程：分行、列切、分类各出了什么。
// 用法：node tools/trace_sample.mjs /data/horiz_train.json 12
import { chromium } from 'playwright';
import { mainCheckout } from './main-checkout.mjs';

const file = process.argv[2] ?? '/data/horiz_train.json';
const index = Number(process.argv[3] ?? 0);
const root = mainCheckout();

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 200)));
await page.goto('http://localhost:5173/audit.html', { waitUntil: 'networkidle' });
await page.waitForFunction(() => typeof window.runAudit === 'function', { timeout: 30000 });

const out = await page.evaluate(async ([f, i, root]) => {
  const reg = await import(`/@fs/${root}/packages/recognizer/src/index.ts`);
  const samples = await (await fetch(f)).json();
  const s = samples[i];
  if (!s) return { error: '样本不存在' };
  const strokes = s.strokes.map((pts, k) => ({
    id: 's' + k,
    source: 'pen',
    points: pts.map((p, j) => ({ x: p.x, y: p.y, p: 0.5, t: j })),
  }));
  const rows = reg.groupStrokesByRows(strokes);
  const registry = reg.createRegistry();
  const onnx = await registry.get('symbols-onnx').create();
  const result = await onnx.recognize(strokes);

  const boxOf = (st) => {
    const xs = st.points.map((p) => p.x);
    const ys = st.points.map((p) => p.y);
    return {
      x: Math.min(...xs), y: Math.min(...ys),
      w: Math.max(...xs) - Math.min(...xs),
      h: Math.max(...ys) - Math.min(...ys),
    };
  };

  return {
    truth: s.groups,
    rowCount: rows.length,
    rows: rows.map((row) => ({
      strokes: row.map((st) => boxOf(st)),
    })),
    lines: result.lines.map((l) => ({
      bbox: l.bbox,
      tokens: l.tokens.map((t) => ({ text: t.text, conf: t.confidence, bbox: t.bbox })),
    })),
  };
}, [file, index, root]);

console.log(JSON.stringify(out, null, 1));
await browser.close();
