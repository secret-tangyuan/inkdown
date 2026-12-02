// 同一笔迹，分别用两个后端对比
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
async function drawOnes() {
  await stroke([[box.x + 120, box.y + 200], [box.x + 122, box.y + 280]]);
  await page.waitForTimeout(150);
  await stroke([[box.x + 175, box.y + 240], [box.x + 225, box.y + 241]]);
  await page.waitForTimeout(150);
  await stroke([[box.x + 280, box.y + 205], [box.x + 279, box.y + 275]]);
  await page.waitForTimeout(3000);
}

// 端侧符号模型
await drawOnes();
console.log('[符号模型]', (await page.locator('#detail-body').innerText()).replace(/\n/g, ' | '));

// 切到本地多模态模型
await page.click('#btn-settings');
await page.click('.backend-item');
await page.click('#btn-settings');
await page.waitForTimeout(300);
await drawOnes();
console.log('[多模态模型]', (await page.locator('#detail-body').innerText()).replace(/\n/g, ' | '));
await page.screenshot({ path: 'shots/recognition-vlm-lines.png' });
await browser.close();
