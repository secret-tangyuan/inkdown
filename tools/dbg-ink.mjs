// 调试：画完之后画布上到底有什么
import { chromium } from 'playwright';
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' });
const box = await page.locator('#ink').boundingBox();
console.log('canvas box', JSON.stringify(box));

async function stroke(pts) {
  await page.mouse.move(pts[0][0], pts[0][1]);
  await page.mouse.down();
  for (const [x, y] of pts.slice(1)) await page.mouse.move(x, y, { steps: 6 });
  await page.mouse.up();
}
const stats = () => page.evaluate(() => {
  const c = document.querySelector('#ink');
  const ctx = c.getContext('2d');
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  let n = 0, minX = 1e9, maxX = -1, minY = 1e9, maxY = -1;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] > 10) {
      n++;
      const p = i / 4; const x = p % c.width; const y = (p / c.width) | 0;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  }
  const dpr = window.devicePixelRatio || 1;
  return { dark: n, x: [Math.round(minX / dpr), Math.round(maxX / dpr)], y: [Math.round(minY / dpr), Math.round(maxY / dpr)] };
});

await stroke([[box.x + 90, box.y + 190], [box.x + 310, box.y + 190]]);
await page.waitForTimeout(200);
console.log('画完 200ms', JSON.stringify(await stats()));
await page.waitForTimeout(1500);
console.log('画完 1700ms', JSON.stringify(await stats()));
await browser.close();
