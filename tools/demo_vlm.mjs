// 用 VLM 后端跑一遍 App，截出识别结果
import { chromium } from 'playwright';
const G = {
  '1': [[[0.5,0.06],[0.3,0.3],[0.48,0.3],[0.48,0.96]]],
  '2': [[[0.16,0.28],[0.32,0.06],[0.6,0.06],[0.66,0.3],[0.18,0.96],[0.7,0.96]]],
  '+': [[[0.08,0.5],[0.92,0.5]],[[0.5,0.08],[0.5,0.92]]],
  '3': [[[0.14,0.14],[0.58,0.05],[0.64,0.24],[0.34,0.46],[0.64,0.6],[0.56,0.94],[0.12,0.88]]],
  'x': [[[0.1,0.12],[0.9,0.88]],[[0.1,0.88],[0.9,0.12]]],
  '4': [[[0.58,0.06],[0.1,0.64],[0.92,0.64]],[[0.58,0.06],[0.58,0.98]]],
};
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' });
await page.click('#btn-settings');
await page.click('.backend-item');
await page.click('#btn-settings');
const box = await page.locator('#ink').boundingBox();
let cursor = 0;
for (const ch of '12+3x4') {
  for (const poly of G[ch]) {
    const pts = poly.map(([x, y]) => [box.x + cursor + x * 40, box.y + 150 + y * 60]);
    await page.mouse.move(pts[0][0], pts[0][1]);
    await page.mouse.down();
    for (const [x, y] of pts.slice(1)) await page.mouse.move(x, y, { steps: 10 });
    await page.mouse.up();
  }
  cursor += 68;
}
await page.waitForTimeout(4000);
await page.screenshot({ path: 'shots/app-vlm.png' });
await page.click('#btn-detail');
await page.waitForTimeout(600);
await page.screenshot({ path: 'shots/app-vlm-detail.png' });
console.log('识别详情:', (await page.locator('#detail-body').innerText()).replace(/\n/g, ' | '));
await browser.close();
