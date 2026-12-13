// dump per-sample recognition results for offline analysis
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { mainCheckout } from './main-checkout.mjs';

const file = process.argv[2] ?? '/data/horiz_train.json';
const outFile = process.argv[3] ?? 'shots/audit_dump.json';
// 只量端侧时跳过多模态：每条样本都要问一次模型，慢十几倍
const skipVlm = process.env.SKIP_VLM === '1';
const root = mainCheckout();

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 200)));
await page.goto('http://localhost:5173/audit.html', { waitUntil: 'networkidle' });
await page.waitForFunction(() => typeof window.runAudit === 'function', { timeout: 30000 });

const rows = await page.evaluate(async ([f, root, skipVlm]) => {
  const core = await import(`/@fs/${root}/packages/core/src/index.ts`);
  const reg = await import(`/@fs/${root}/packages/recognizer/src/index.ts`);
  const samples = await (await fetch(f)).json();
  const registry = reg.createRegistry();
  const onnx = await registry.get('symbols-onnx').create();
  const vlm = skipVlm ? null : await registry.get('vlm-local').create();

  const evalTokens = (tokens) => {
    const lexed = core.lex(tokens.map((t) => ({ text: t, confidence: 1 })));
    if (!lexed.ok) return null;
    const parsed = core.parse(lexed.value);
    if (!parsed.ok) return null;
    const ev = core.evaluate(parsed.value);
    return ev.ok ? ev.value : null;
  };

  /**
   * 这一串符号读出来是什么。
   *
   * 全口径的比法：方程比解出来的解，恒等式比是否成立，其余比值。
   * 求不出结果的（解析失败）返回 null —— 与真值对不上就是不对。
   *
   * 在页面里算：core 是 TypeScript 源码，Node 直接 import 不了
   * （源码里的 import 写的是 .js，指的却是 .ts 文件）。
   */
  const outcomeKey = (tokens) => {
    const lexed = core.lex(tokens.map((t) => ({ text: t, confidence: 1 })));
    if (!lexed.ok) return null;
    const parsed = core.parse(lexed.value);
    if (!parsed.ok) return null;
    const read = core.interpret(parsed.value, { vars: {}, fns: {} });
    if (!read.ok) return null;
    return read.value.key;
  };

  const out = [];
  for (const s of samples) {
    const strokes = s.strokes.map((pts, i) => ({ id: 's' + i, source: 'pen', points: pts.map((p, j) => ({ x: p.x, y: p.y, p: 0.5, t: j })) }));
    let onnxLines = [];
    let vlmLines = [];
    try { onnxLines = (await onnx.recognize(strokes)).lines; } catch { /* keep empty */ }
    if (vlm) { try { vlmLines = (await vlm.recognize(strokes)).lines; } catch { /* keep empty */ } }
    const flat = (lines) => lines.flatMap((l) => l.tokens.map((t) => t.text));
    const confs = (lines) => lines.flatMap((l) => l.tokens.map((t) => t.confidence ?? 1));
    out.push({
      truth: s.groups,
      truthValue: evalTokens(s.groups),
      truthKey: outcomeKey(s.groups),
      onnx: flat(onnxLines),
      onnxConf: confs(onnxLines),
      onnxValue: evalTokens(flat(onnxLines)),
      onnxKey: outcomeKey(flat(onnxLines)),
      vlm: flat(vlmLines),
      vlmValue: evalTokens(flat(vlmLines)),
      vlmKey: outcomeKey(flat(vlmLines)),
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
}, [file, root, skipVlm]);

writeFileSync(outFile, JSON.stringify(rows));
console.log('rows', rows.length, '->', outFile);
await browser.close();
