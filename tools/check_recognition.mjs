// 复现用户在内置浏览器里的手写：字高 90、间距 15 的紧凑写法
import { chromium } from 'playwright';

const G = {
  '1': [[[0.55,0.04],[0.30,0.26],[0.50,0.26],[0.50,0.96]]],
  '2': [[[0.14,0.26],[0.34,0.06],[0.62,0.08],[0.64,0.32],[0.16,0.94],[0.72,0.94]]],
  'x': [[[0.08,0.10],[0.92,0.90]],[[0.10,0.88],[0.90,0.12]]],
  '3': [[[0.14,0.12],[0.58,0.06],[0.64,0.24],[0.34,0.46],[0.64,0.60],[0.56,0.94],[0.12,0.88]]],
  '+': [[[0.10,0.50],[0.90,0.50]],[[0.50,0.10],[0.50,0.90]]],
};

const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' });
const box = await page.locator('#ink').boundingBox();

async function draw(text, height, gap) {
  const gw = height * 0.6;
  let cursor = 0;
  for (const ch of text) {
    for (const poly of G[ch]) {
      const pts = poly.map(([x, y]) => [box.x + cursor + x * gw, box.y + 150 + y * height]);
      await page.mouse.move(pts[0][0], pts[0][1]);
      await page.mouse.down();
      for (const [x, y] of pts.slice(1)) await page.mouse.move(x, y, { steps: 12 });
      await page.mouse.up();
    }
    cursor += gw + gap;
  }
}

for (const [label, height, gap] of [['紧凑(间距15)', 90, 15], ['宽松(间距40)', 90, 40]]) {
  const clearBtn = page.locator('#btn-clear');
  if (await clearBtn.isEnabled()) await clearBtn.click();
  await page.waitForTimeout(200);
  await draw('12x2', height, gap);
  await page.waitForTimeout(2200);
  const detail = await page.locator('#detail-body').innerText().catch(() => '');
  const tokens = await page.locator('.detail-token').allInnerTexts().catch(() => []);
  console.log(label, '=> 识别详情:', detail.replace(/\n/g, ' | '));
  console.log('   符号数:', tokens.length, tokens.join(' '));
}
await page.screenshot({ path: 'shots/recognition-tight.png' });
await browser.close();
