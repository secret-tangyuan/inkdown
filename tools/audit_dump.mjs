// dump per-sample recognition results for offline analysis
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { mainCheckout } from './main-checkout.mjs';

const file = process.argv[2] ?? '/data/horiz_train.json';
const outFile = process.argv[3] ?? 'shots/audit_dump.json';
const root = mainCheckout();

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 200)));
await page.goto('http://localhost:5173/audit.html', { waitUntil: 'networkidle' });
await page.waitForFunction(() => typeof window.runAudit === 'function', { timeout: 30000 });

const rows = await page.evaluate(async ([f, root]) => {
  const core = await import(`/@fs/${root}/packages/core/src/index.ts`);
  const reg = await import(`/@fs/${root}/packages/recognizer/src/index.ts`);
  const samples = await (await fetch(f)).json();
  const registry = reg.createRegistry();
  const onnx = await registry.get('symbols-onnx').create();
  const vlm = await registry.get('vlm-local').create();

  const evalTokens = (tokens) => {
    const lexed = core.lex(tokens.map((t) => ({ text: t, confidence: 1 })));
    if (!lexed.ok) return null;
    const parsed = core.parse(lexed.value);
    if (!parsed.ok) return null;
    const ev = core.evaluate(parsed.value);
    return ev.ok ? ev.value : null;
  };

  const out = [];
  for (const s of samples) {
    const strokes = s.strokes.map((pts, i) => ({ id: 's' + i, source: 'pen', points: pts.map((p, j) => ({ x: p.x, y: p.y, p: 0.5, t: j })) }));
    let onnxLines = [];
    let vlmLines = [];
    try { onnxLines = (await onnx.recognize(strokes)).lines; } catch { /* keep empty */ }
    try { vlmLines = (await vlm.recognize(strokes)).lines; } catch { /* keep empty */ }
    const flat = (lines) => lines.flatMap((l) => l.tokens.map((t) => t.text));
    const confs = (lines) => lines.flatMap((l) => l.tokens.map((t) => t.confidence ?? 1));
    out.push({
      truth: s.groups,
      truthValue: evalTokens(s.groups),
      onnx: flat(onnxLines),
      onnxConf: confs(onnxLines),
      onnxValue: evalTokens(flat(onnxLines)),
      vlm: flat(vlmLines),
      vlmValue: evalTokens(flat(vlmLines)),
      // 逐行的结构树：切分错在哪，只有结构树能看出来
      // （扁平 token 看着都对，形状错了就无从查起）
      onnxLines: onnxLines.map((l) => ({
        tokens: l.tokens.map((t) => t.text),
        conf: l.tokens.map((t) => t.confidence ?? null),
        layout: l.layout ?? null,
      })),
    });
  }
  return out;
}, [file, root]);

writeFileSync(outFile, JSON.stringify(rows));
console.log('rows', rows.length, '->', outFile);
await browser.close();
