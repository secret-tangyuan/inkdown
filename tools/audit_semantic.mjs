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

  // 一串记号读出来的结果。
  //
  // 只比数值是不够的：语料里三分之一样本是方程，
  // `x = 3`、`1 + 1 = 2` 求不出值，却完全可以判对错 ——
  // 解释器把它们读成"x=3"、"两边相等"，这些就是它们的结果。
  const outcomeOf = (tokens) => {
    if (!tokens || tokens.length === 0) return { kind: 'empty' };
    const lexed = core.lex(tokens.map((t) => ({ text: t, confidence: 1 })));
    if (!lexed.ok) return { kind: 'lexfail' };
    const parsed = core.parse(lexed.value);
    if (!parsed.ok) return { kind: 'parsefail' };
    const read = core.interpret(parsed.value, { vars: {}, fns: {} });
    if (!read.ok) return { kind: 'readfail' };
    return { kind: 'read', key: read.value.key };
  };
  const sameOutcome = (a, b) => a.kind === b.kind && (a.kind !== 'read' || a.key === b.key);
  const failedOutcome = (o) => o.kind !== 'read';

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
      const t = outcomeOf(s.groups);
      const g = outcomeOf(got.flat());
      res.push({
        correct: sameOutcome(t, g),
        // 真值本身读不出结果（不是算式、含未知变量）：单独记，
        // 不混进"识别错了"里
        evalFailed: !failedOutcome(t) && failedOutcome(g),
        skipped: failedOutcome(t),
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
