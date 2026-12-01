import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const APP_URL = process.env.APP_URL ?? 'http://localhost:5173/';
const OUT = new URL('../shots/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

/** 粗略的笔迹形状，用于让截图看起来像真的手写输入 */
const GLYPHS = {
  '1': [[[0.55, 0.05], [0.32, 0.28], [0.5, 0.28], [0.5, 1.0]]],
  '2': [[[0.12, 0.28], [0.28, 0.06], [0.55, 0.05], [0.62, 0.28], [0.15, 0.98], [0.68, 0.98]]],
  '3': [[[0.12, 0.14], [0.55, 0.05], [0.62, 0.24], [0.32, 0.46], [0.62, 0.6], [0.55, 0.95], [0.12, 0.9]]],
  '+': [[[0.08, 0.5], [0.92, 0.5]], [[0.5, 0.08], [0.5, 0.92]]],
  'x': [[[0.08, 0.1], [0.92, 0.9]], [[0.08, 0.9], [0.92, 0.1]]],
  '4': [[[0.55, 0.05], [0.12, 0.65], [0.9, 0.65]], [[0.55, 0.05], [0.55, 0.98]]],
};

async function drawText(page, text, origin, size, gap) {
  const [ox, oy] = origin;
  const [gw, gh] = size;
  let cursor = 0;
  for (const ch of text) {
    const glyph = GLYPHS[ch];
    if (!glyph) { cursor += gap; continue; }
    for (const polyline of glyph) {
      const pts = polyline.map(([x, y]) => [ox + cursor + x * gw, oy + y * gh]);
      await page.mouse.move(pts[0][0], pts[0][1]);
      await page.mouse.down();
      for (const [x, y] of pts.slice(1)) {
        await page.mouse.move(x, y, { steps: 8 });
      }
      await page.mouse.up();
    }
    cursor += gw + gap;
  }
}

async function shot(page, name) {
  await page.screenshot({ path: `${OUT}${name}.png` });
  console.log('saved', name);
}

await mkdir(OUT, { recursive: true });
// 复用系统已安装的 Chrome，不再单独下载 Playwright 浏览器
const browser = await chromium.launch({ channel: 'chrome' });

const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const p1 = await phone.newPage();
await p1.goto(APP_URL, { waitUntil: 'networkidle' });
await shot(p1, 'phone-empty');

const canvas = await p1.locator('#ink');
const box = await canvas.boundingBox();
await drawText(p1, '12+3x4', [box.x + 40, box.y + 150], [42, 62], 26);
await p1.waitForTimeout(500);
await shot(p1, 'phone-written');

await p1.click('#btn-detail');
await p1.waitForTimeout(350);
await shot(p1, 'phone-detail');
await p1.click('#btn-detail');
await p1.click('#btn-settings');
await p1.waitForTimeout(350);
await shot(p1, 'phone-settings');

// 切到"保留笔迹"模式再截一次，面板保持打开
await p1.click('#segment-mode button[data-mode="keep"]');
await p1.waitForTimeout(400);
await shot(p1, 'phone-settings-keep');
await p1.click('#btn-settings');
await p1.waitForTimeout(300);
await shot(p1, 'phone-keep');
await phone.close();

const desktop = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
const p2 = await desktop.newPage();
await p2.goto(APP_URL, { waitUntil: 'networkidle' });
const c2 = await p2.locator('#ink');
const b2 = await c2.boundingBox();
await drawText(p2, '9x9+9', [b2.x + 120, b2.y + 200], [52, 76], 32);
await p2.waitForTimeout(500);
await shot(p2, 'desktop-written');

await browser.close();
console.log('done');
