// 调试橡皮部分擦除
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

await stroke([[box.x + 90, box.y + 190], [box.x + 310, box.y + 190]]);
await page.waitForTimeout(300);
const probe = () => page.evaluate(() => {
  const c = document.querySelector('#ink');
  const ctx = c.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const col = (x) => {
    const d = ctx.getImageData(Math.round(x * dpr), 0, 1, c.height).data;
    let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 10) n++;
    return n;
  };
  return { l120: col(120), l160: col(160), l200: col(200), l240: col(240), l280: col(280) };
});
console.log('擦除前', JSON.stringify(await probe()));
await page.click('#btn-eraser');
await stroke([[box.x + 185, box.y + 190], [box.x + 215, box.y + 190]]);
await page.waitForTimeout(400);
console.log('擦除后', JSON.stringify(await probe()));
await browser.close();
