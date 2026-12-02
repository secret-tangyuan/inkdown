// 擦除后截图，肉眼确认
import { chromium } from 'playwright';
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' });
const box = await page.locator('#ink').boundingBox();
async function stroke(pts) {
  await page.mouse.move(pts[0][0], pts[0][1]);
  await page.mouse.down();
  for (const [x, y] of pts.slice(1)) await page.mouse.move(x, y, { steps: 6 });
  await page.mouse.up();
}
await stroke([[box.x + 60, box.y + 190], [box.x + 330, box.y + 190]]);
await page.waitForTimeout(300);
await page.click('#btn-eraser');
await stroke([[box.x + 185, box.y + 190], [box.x + 215, box.y + 190]]);
await page.waitForTimeout(300);
await page.screenshot({ path: 'shots/eraser-check.png', clip: { x: 40, y: 200, width: 320, height: 90 } });
console.log('已保存 shots/eraser-check.png');
await browser.close();
