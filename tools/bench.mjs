// 在浏览器里跑真实识别链路，把逐条结果导出来离线分析。
//
//   node tools/bench.mjs [基准文件] [输出文件]
//     基准文件 默认 data/bench/dev.json（test 用 data/bench/test.json）
//     输出文件 默认 shots/bench_dump.json
//
// 环境变量：
//   SKIP_VLM=1   只量端侧（每条样本都要问一次模型，慢十几倍）
//
// 调参用的旋钮（不设就用产品里的默认值）：
//   BENCH_BASELINE / BENCH_CUTMID / BENCH_CUTSLOPE / BENCH_GRAMMAR /
//   BENCH_BOUNDARY / BENCH_TEMPERATURE / BENCH_TOPK / BENCH_SOLVER_SCRIPTS
//
// 判据都在页面里算：core 是 TypeScript 源码，Node 直接 import 不了。
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'node:fs';
import { mainCheckout } from './main-checkout.mjs';

const file = process.argv[2] ?? 'data/bench/dev.json';
const outFile = process.argv[3] ?? 'shots/bench_dump.json';
const skipVlm = process.env.SKIP_VLM === '1';
const chunkSize = Number(process.env.BENCH_CHUNK ?? 200);
const root = mainCheckout();

/**
 * 真值标签 → 模型能给出的标签。
 *
 * 词表只有 91 个类，且有几个是合并过的：竖线 `|` 并进了 `1`，
 * 大写 `X P S V C Y F` 并进了小写。语料真值写的是原样，
 * 拿真值跟预测逐个比，这些是永远比不上的 ——
 * 算进分母只会虚低，得单列一个"可赢"的口径。
 */
const equiv = JSON.parse(readFileSync('models/out/symbols.equiv.json', 'utf8'));

/** 调参旋钮：环境变量 → 后端选项。 */
const num = (name) => (process.env[name] ? Number(process.env[name]) : undefined);
const weights = {};
const baseline = num('BENCH_BASELINE');
if (baseline !== undefined) weights.baseline = baseline;
const cutMid = num('BENCH_CUTMID');
if (cutMid !== undefined) weights.cutMid = cutMid;
const cutSlope = num('BENCH_CUTSLOPE');
if (cutSlope !== undefined) weights.cutSlope = cutSlope;
const grammar = num('BENCH_GRAMMAR');
if (grammar !== undefined) weights.grammar = grammar;
const boundary = num('BENCH_BOUNDARY');
if (boundary !== undefined) weights.boundary = boundary;
const dotPrior = num('BENCH_DOTPRIOR');
if (dotPrior !== undefined) weights.dotPrior = dotPrior;
const dotSuppress = num('BENCH_DOTSUPPRESS');
if (dotSuppress !== undefined) weights.dotSuppress = dotSuppress;
const dashPrior = num('BENCH_DASHPRIOR');
if (dashPrior !== undefined) weights.dashPrior = dashPrior;
const knobs = {
  weights: Object.keys(weights).length ? weights : undefined,
  temperature: num('BENCH_TEMPERATURE'),
  topK: num('BENCH_TOPK'),
  maxAtoms: num('BENCH_MAXATOMS'),
  beamWidth: num('BENCH_BEAM'),
  solverScripts: process.env.BENCH_SOLVER_SCRIPTS === '1' ? true : undefined,
  // BENCH_SOLVER=0 走老路（几何切分 + 逐段分类），
  // 用来在同一份数据上对比两条路的取舍。
  solver: process.env.BENCH_SOLVER === '0' ? false : undefined,
};
if (Object.values(knobs).some((v) => v !== undefined)) {
  console.log('旋钮：', JSON.stringify(knobs));
}

const samples = JSON.parse(readFileSync(file, 'utf8'));
console.log(`样本 ${samples.length} 条：${file}`);

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 200)));
await page.goto('http://localhost:5173/audit.html', { waitUntil: 'networkidle' });
await page.waitForFunction(() => typeof window.runAudit === 'function', { timeout: 30000 });

const out = [];
for (let start = 0; start < samples.length; start += chunkSize) {
  const chunk = samples.slice(start, start + chunkSize);
  const rows = await page.evaluate(async ([batch, root, skipVlm, equiv, knobs]) => {
    const core = await import(`/@fs/${root}/packages/core/src/index.ts`);
    const reg = await import(`/@fs/${root}/packages/recognizer/src/index.ts`);
    // 直接建端侧后端：调参的旋钮得能递进去，
    // 而注册表里的条目是固定参数（那是产品路径，不该留测试钩子）。
    const onnxMod = await import(`/@fs/${root}/packages/recognizer/src/onnx/backend.ts`);
    const onnx = await onnxMod.createOnnxSymbolRecognizer({
      modelUrl: '/models/symbols.onnx',
      vocabUrl: '/models/symbols.vocab.json',
      ...knobs,
    });
    const vlm = skipVlm ? null : await reg.createRegistry().get('vlm-local').create();

    /**
     * 真值标签归一到内部记号。
     *
     * 语料用的是 LaTeX 标签（\lt、\times、\leq……），
     * 识别结果已经过 `toInternalSymbol`（\times -> ×），
     * 两边要走同一套归一才比得了；再经 core 的 `normalizeLexeme`
     * 把 \lt 变成 <、\leq 变成 ≤。
     */
    const normalize = (text) => core.normalizeLexeme(reg.toInternalSymbol(text));

    /** 每个真值标签能接受哪些预测（空数组 = 模型吐不出来，不算它错）。 */
    const acceptOf = (raw) => (equiv.accept[raw] ?? []).map(normalize);

    /**
     * 这一串符号读出来是什么（全口径）。
     *
     * 方程比解出来的解，恒等式比是否成立，其余比值 —— 与 tools/audit_stats.mjs 同一口径。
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

    const parseable = (tokens) => {
      const lexed = core.lex(tokens.map((t) => ({ text: t, confidence: 1 })));
      return !!(lexed.ok && core.parse(lexed.value).ok);
    };

    const out = [];
    for (const s of batch) {
      const strokes = s.strokes.map((pts, i) => ({
        id: 's' + i,
        source: 'pen',
        points: pts.map((p, j) => ({ x: p.x, y: p.y, p: 0.5, t: j })),
      }));

      const t0 = performance.now();
      let lines = [];
      let error = null;
      try {
        lines = (await onnx.recognize(strokes)).lines;
      } catch (e) {
        error = String(e).slice(0, 200);
      }
      const onnxMs = performance.now() - t0;

      let vlmLines = [];
      let vlmMs = 0;
      if (vlm) {
        const t1 = performance.now();
        try {
          vlmLines = (await vlm.recognize(strokes)).lines;
        } catch {
          vlmLines = [];
        }
        vlmMs = performance.now() - t1;
      }

      const flat = (ls) => ls.flatMap((l) => l.tokens.map((t) => t.text));
      const truthRaw = s.symbols.map((sym) => sym.label);
      const truthTokens = truthRaw.map(normalize);
      // 预测也要走同一套归一：后端只做了 toInternalSymbol（\times -> ×），
      // \neq、\lt 这些还得经 core 的 normalizeLexeme 才与真值同一写法。
      const onnxTokens = flat(lines).map(normalize);

      out.push({
        id: s.id,
        tags: s.tags,
        sig: s.sig,
        truth: truthTokens,
        truthRaw,
        // 每个真值符号能接受哪些预测；空 = 这个真值模型吐不出来
        accept: truthRaw.map((raw) => acceptOf(raw)),
        truthBoxes: s.symbols.map((sym) => sym.box),
        truthKey: outcomeKey(truthTokens),
        truthParseable: parseable(truthTokens),
        onnx: onnxTokens,
        onnxBoxes: lines.flatMap((l) => l.tokens.map((t) => [t.bbox.x, t.bbox.y, t.bbox.w, t.bbox.h])),
        onnxConf: lines.flatMap((l) => l.tokens.map((t) => t.confidence ?? null)),
        // 每行的连续分（求解器给的）；没有走求解器的行是 null
        onnxScores: lines.map((l) => l.score ?? null),
        onnxKey: outcomeKey(onnxTokens),
        onnxParseable: lines.length > 0 && lines.every((l) => parseable(l.tokens.map((t) => t.text))),
        onnxLines: lines.map((l) => ({
          tokens: l.tokens.map((t) => t.text),
          boxes: l.tokens.map((t) => [t.bbox.x, t.bbox.y, t.bbox.w, t.bbox.h]),
          layout: l.layout ?? null,
        })),
        onnxMs: Math.round(onnxMs),
        vlm: flat(vlmLines),
        vlmKey: outcomeKey(flat(vlmLines)),
        vlmMs: Math.round(vlmMs),
        error,
      });
    }
    return out;
  }, [chunk, root, skipVlm, equiv, knobs]);

  out.push(...rows);
  process.stdout.write(`\r${Math.min(start + chunkSize, samples.length)}/${samples.length}`);
}
process.stdout.write('\n');

writeFileSync(outFile, JSON.stringify(out));
console.log(`写到 ${outFile}`);
await browser.close();
