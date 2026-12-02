// 用真实手写笔迹跑一遍 App，截出识别结果。
import os from 'node:os';
import { chromium } from 'playwright';

const GLYPHS = {
  '0': [[[0.25,0.12],[0.62,0.08],[0.72,0.5],[0.62,0.92],[0.28,0.94],[0.2,0.5],[0.25,0.12]]],
  '1': [[[0.5,0.06],[0.3,0.3],[0.48,0.3],[0.48,0.96]]],
  '2': [[[0.16,0.28],[0.32,0.06],[0.6,0.06],[0.66,0.3],[0.18,0.96],[0.7,0.96]]],
  '3': [[[0.14,0.14],[0.58,0.05],[0.64,0.24],[0.34,0.46],[0.64,0.6],[0.56,0.94],[0.12,0.88]]],
  '4': [[[0.58,0.06],[0.1,0.64],[0.92,0.64]],[[0.58,0.06],[0.58,0.98]]],
  '5': [[[0.66,0.06],[0.24,0.06],[0.2,0.44],[0.56,0.4],[0.68,0.66],[0.56,0.94],[0.14,0.88]]],
  '6': [[[0.62,0.06],[0.3,0.3],[0.2,0.7],[0.36,0.95],[0.62,0.9],[0.66,0.66],[0.42,0.52],[0.22,0.62]]],
  '7': [[[0.12,0.08],[0.7,0.08],[0.36,0.98]]],
  '8': [[[0.44,0.06],[0.66,0.22],[0.5,0.46],[0.22,0.72],[0.42,0.94],[0.68,0.76],[0.52,0.46],[0.3,0.24],[0.44,0.06]]],
  '9': [[[0.6,0.5],[0.36,0.34],[0.54,0.1],[0.68,0.36],[0.6,0.72],[0.34,0.96]]],
  '+': [[[0.08,0.5],[0.92,0.5]],[[0.5,0.08],[0.5,0.92]]],
  '-': [[[0.1,0.5],[0.9,0.5]]],
  'x': [[[0.1,0.12],[0.9,0.88]],[[0.1,0.88],[0.9,0.12]]],
  '/': [[[0.78,0.06],[0.22,0.94]]],
  '=': [[[0.1,0.34],[0.9,0.34]],[[0.1,0.66],[0.9,0.66]]],
  '.': [[[0.45,0.88],[0.55,0.88]]],
};

async function draw(page, text, ox, oy, gw, gh, gap) {
  let cursor = 0;
  for (const ch of text) {
    const g = GLYPHS[ch];
    if (!g) { cursor += gw + gap; continue; }
    for (const poly of g) {
      const pts = poly.map(([x, y]) => [ox + cursor + x * gw, oy + y * gh]);
      await page.mouse.move(pts[0][0], pts[0][1]);
      await page.mouse.down();
      for (const [x, y] of pts.slice(1)) await page.mouse.move(x, y, { steps: 10 });
      await page.mouse.up();
    }
    cursor += gw + gap;
  }
}

const APP_URL = process.env.APP_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
page.on('console', (m) => console.log('[console]', m.type(), m.text().slice(0, 300)));
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 400)));
page.on('requestfailed', (r) => console.log('[reqfail]', r.url().slice(0, 120), r.failure()?.errorText));
page.on('response', (r) => { if (r.status() >= 400) console.log('[http]', r.status(), r.url().slice(0, 120)); });
await page.goto(APP_URL, { waitUntil: 'networkidle' });
const box = await page.locator('#ink').boundingBox();
await draw(page, '12+3x4', box.x + 30, box.y + 150, 44, 64, 34);
await page.waitForTimeout(2500);
await page.screenshot({ path: 'shots/app-recognition.png' });
const detail = await page.locator('#detail-body').innerText();
console.log('识别详情:', detail.replace(/\n/g, ' | '));
await browser.close();
