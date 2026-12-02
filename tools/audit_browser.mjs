// 在浏览器里跑真实的识别后端并出报告
import { chromium } from 'playwright';

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 200)));
await page.goto('http://localhost:5173/audit.html', { waitUntil: 'networkidle' });
await page.waitForFunction(() => typeof window.runAudit === 'function', { timeout: 30000 });

const backends = (process.env.BACKENDS ?? 'symbols-onnx').split(',');
const splits = (process.env.SPLITS ?? 'train').split(',');
for (const backend of backends)
for (const split of splits) {
  const r = await page.evaluate(([sp, b]) => window.runAudit(sp, b), [split, backend]);
  console.log(`--- 引擎 ${backend} / 数据 ${split}（${r.count} 条横排四则运算）---`);
  console.log(`  整式逐字符完全正确: ${(r.exactRate * 100).toFixed(1)}%   字符级相似度: ${r.similarity.toFixed(3)}`);
  console.log(`  符号个数正确: ${(r.countMatchRate * 100).toFixed(1)}%   切分划分完全正确: ${(r.partitionMatchRate * 100).toFixed(1)}%`);
  for (const f of r.failures.slice(0, 6)) console.log(`    真 ${f.truth}\n    猜 ${f.got}`);
}
await browser.close();
