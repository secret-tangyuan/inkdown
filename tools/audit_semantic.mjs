// semantic audit: compares evaluated values instead of token sequences
import { chromium } from 'playwright';
import { mainCheckout } from './main-checkout.mjs';

const file = process.argv[2] ?? '/data/horiz_train.json';
const want = (process.env.BACKENDS ?? 'onnx,vlm,cascade').split(',');
const root = mainCheckout();

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 200)));
await page.goto('http://localhost:5173/audit.html', { waitUntil: 'networkidle' });
await page.waitForFunction(() => typeof window.runAudit === 'function', { timeout: 30000 });

const out = await page.evaluate(async ([f, want, root]) => {
  const core = await import(`/@fs/${root}/packages/core/src/index.ts`);
  const reg = await import(`/@fs/${root}/packages/recognizer/src/index.ts`);
  const accept = await import(`/@fs/${root}/apps/web/src/accept.ts`);
  const samples = await (await fetch(f)).json();
  const registry = reg.createRegistry();
  const onnx = await registry.get('symbols-onnx').create();
  const vlm = await registry.get('vlm-local').create();
  const cascade = reg.createCascadeRecognizer({ primary: onnx, fallback: vlm, isAcceptable: accept.isAcceptableResult });

  const evalTokens = (tokens) => {
    const lexed = core.lex(tokens.map((t) => ({ text: t, confidence: 1 })));
    if (!lexed.ok) return null;
    const parsed = core.parse(lexed.value);
    if (!parsed.ok) return null;
    const ev = core.evaluate(parsed.value);
    return ev.ok ? ev.value : null;
  };

  const run = async (recognizer) => {
    const res = [];
    const started = performance.now();
    for (const s of samples) {
      const strokes = s.strokes.map((pts, i) => ({ id: 's' + i, source: 'pen', points: pts.map((p, j) => ({ x: p.x, y: p.y, p: 0.5, t: j })) }));
      let got = [];
      let failed = false;
      try {
        const r = await recognizer.recognize(strokes);
        got = r.lines.map((l) => l.tokens.map((t) => t.text));
      } catch { failed = true; }
      const t = evalTokens(s.groups);
      const g = evalTokens(got.flat());
      res.push({
      correct: t !== null && g !== null && Math.abs(t - g) < 1e-9,
      evalFailed: t !== null && g === null,
      skipped: t === null,
      failed,
    });
    }
    return { res, ms: performance.now() - started };
  };

  const stat = (r, ms) => ({
    n: r.length,
    // 真值本身算不出来（不是算式、含未知变量）的样本单独记，
    // 不混进"识别错了"里
    skipped: r.filter((x) => x.skipped).length,
    correct: r.filter((x) => x.correct).length,
    evalFailed: r.filter((x) => x.evalFailed).length,
    crashed: r.filter((x) => x.failed).length,
    seconds: Math.round(ms / 100) / 10,
  });

  const out = {};
  if (want.includes('onnx')) { const a = await run(onnx); out.onnx = stat(a.res, a.ms); }
  if (want.includes('vlm')) { const b = await run(vlm); out.vlm = stat(b.res, b.ms); }
  if (want.includes('cascade')) { const c = await run(cascade); out.cascade = stat(c.res, c.ms); }
  return out;
}, [file, want, root]);

console.log('file ' + file);
for (const [k, v] of Object.entries(out)) console.log('  ' + k + ':', JSON.stringify(v));
await browser.close();
