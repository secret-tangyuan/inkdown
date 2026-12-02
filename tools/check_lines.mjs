// 用真实手写风格的纯竖线验证 '1' 的分类
import { chromium } from 'playwright';
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' });
const box = await page.locator('#ink').boundingBox();

async function stroke(pts, steps = 8) {
  await page.mouse.move(pts[0][0], pts[0][1]);
  await page.mouse.down();
  for (const [x, y] of pts.slice(1)) await page.mouse.move(x, y, { steps });
  await page.mouse.up();
}

// 一条竖线（真实手写的 1），一条横线（减号），再加一条竖线
await stroke([[box.x + 120, box.y + 200], [box.x + 122, box.y + 280]]);
await page.waitForTimeout(150);
await stroke([[box.x + 175, box.y + 240], [box.x + 225, box.y + 241]]);
await page.waitForTimeout(150);
await stroke([[box.x + 280, box.y + 205], [box.x + 279, box.y + 275]]);
await page.waitForTimeout(2200);
console.log('竖线 + 横线 + 竖线 =>', (await page.locator('#detail-body').innerText()).replace(/\n/g, ' | '));
await page.screenshot({ path: 'shots/recognition-lines.png' });
await browser.close();
