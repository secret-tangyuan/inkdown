// 把一行笔迹喂给识别链路，看它读成什么。
//
//   node tools/trace_row.mjs 笔画文件.json
//
// 笔画文件是一段 JSON：[[[x, y], ...], ...]（每个元素一笔）。
// 打印端侧后端与老路径各自的读法、每个符号的置信度与包围盒。
//
// 排查用：某个符号读错了，先看它是被读错了还是被切错了。
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { mainCheckout } from './main-checkout.mjs';

const file = process.argv[2];
if (!file) {
  console.error('用法：node tools/trace_row.mjs 笔画文件.json');
  process.exit(1);
}
const points = JSON.parse(readFileSync(file, 'utf8'));
const root = mainCheckout();

const strokes = points.map((pts, i) => ({
  id: `s${i}`,
  source: 'pen',
  points: pts.map(([x, y], j) => ({ x, y, p: 0.5, t: j })),
}));

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)));
await page.goto('http://localhost:5173/audit.html', { waitUntil: 'networkidle' });

const out = await page.evaluate(async ([root, strokes]) => {
  const onnxMod = await import(`/@fs/${root}/packages/recognizer/src/onnx/backend.ts`);
  const sceneMod = await import(`/@fs/${root}/packages/recognizer/src/scene.ts`);

  const read = async (solver) => {
    const backend = await onnxMod.createOnnxSymbolRecognizer({
      modelUrl: '/models/symbols.onnx',
      vocabUrl: '/models/symbols.vocab.json',
      solver,
    });
    const result = await backend.recognize(strokes);
    return result.lines.map((l) => ({
      tokens: l.tokens.map((t) => ({
        text: t.text,
        confidence: t.confidence ?? null,
        box: [Math.round(t.bbox.x), Math.round(t.bbox.y), Math.round(t.bbox.w), Math.round(t.bbox.h)],
      })),
      score: l.score ?? null,
    }));
  };

  const scene = sceneMod.buildScene({
    id: 'r0',
    strokes,
    box: {
      x: Math.min(...strokes.flatMap((s) => s.points.map((p) => p.x))),
      y: Math.min(...strokes.flatMap((s) => s.points.map((p) => p.y))),
      w: 1,
      h: 1,
    },
  });
  const box = { ...scene.row.box };
  const w = Math.max(...strokes.flatMap((s) => s.points.map((p) => p.x))) - box.x;
  const h = Math.max(...strokes.flatMap((s) => s.points.map((p) => p.y))) - box.y;
  box.w = w;
  box.h = h;

  return {
    solver: await read(true),
    old: await read(false),
    atoms: scene.atoms.map((a) => ({
      centre: Math.round(a.centre),
      box: [Math.round(a.box.x), Math.round(a.box.y), Math.round(a.box.w), Math.round(a.box.h)],
    })),
    gaps: scene.boundaries.map((b) => Math.round(b.gap * 1000) / 1000),
    charHeight: scene.metrics.charHeight,
  };
}, [root, strokes]);

console.log(JSON.stringify(out, null, 2));
await browser.close();
