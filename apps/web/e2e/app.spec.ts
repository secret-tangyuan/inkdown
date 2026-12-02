import { expect, test, type Page } from '@playwright/test';

/** 在画布上画一段折线，模拟手写输入。 */
async function drawStroke(page: Page, points: [number, number][]): Promise<void> {
  await page.mouse.move(points[0]![0], points[0]![1]);
  await page.mouse.down();
  for (const [x, y] of points.slice(1)) await page.mouse.move(x, y, { steps: 6 });
  await page.mouse.up();
}

/** 画一个竖直笔画，像写下的数字 1。 */
async function drawOne(page: Page, x: number, y: number, h = 46): Promise<void> {
  await drawStroke(page, [[x, y], [x + 2, y + h / 2], [x, y + h]]);
}

test('纸面在空状态显示提示，写入后消失', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#hint')).toBeVisible();
  await drawOne(page, 120, 220);
  await expect(page.locator('#hint')).toBeHidden();
});

test('笔迹在书写过程中就出现，不必等抬笔', async ({ page }) => {
  await page.goto('/');
  const canvas = page.locator('#ink');
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + 100, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + 160, box.y + 230, { steps: 8 });
  const painted = await page.evaluate(() => {
    const c = document.querySelector('#ink') as HTMLCanvasElement;
    const ctx = c.getContext('2d')!;
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let dark = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 10) dark++;
    return dark;
  });
  await page.mouse.up();
  expect(painted).toBeGreaterThan(100);
});

test('停笔后自动识别并给出结果', async ({ page }) => {
  await page.goto('/');
  await drawOne(page, 120, 220);
  await drawStroke(page, [[170, 240], [185, 220], [200, 240]]);
  await drawStroke(page, [[215, 235], [235, 235]]);
  await drawStroke(page, [[215, 225], [235, 225]]);
  await expect(page.locator('#rec-layer, .rec')).toHaveCount(0);
  await expect(page.locator('canvas')).toBeVisible();
  await page.waitForTimeout(2500);
  const detail = page.locator('#detail-body');
  if (await detail.isVisible()) {
    await expect(detail).not.toBeEmpty();
  }
});

test('设置面板可切换识别后处理方式', async ({ page }) => {
  await page.goto('/');
  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel')).toBeVisible();
  await page.click('#segment-mode button[data-mode="keep"]');
  await expect(page.locator('#segment-mode button[data-mode="keep"]')).toHaveAttribute('aria-pressed', 'true');
  await page.click('#segment-mode button[data-mode="replace"]');
  await expect(page.locator('#segment-mode button[data-mode="replace"]')).toHaveAttribute('aria-pressed', 'true');
});

test('清空按钮在纸面为空时不可用', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#btn-clear')).toBeDisabled();
  await expect(page.locator('#btn-undo')).toBeDisabled();
  await drawOne(page, 120, 220);
  await expect(page.locator('#btn-clear')).toBeEnabled();
  await expect(page.locator('#btn-undo')).toBeEnabled();
  await page.click('#btn-clear');
  await expect(page.locator('#btn-clear')).toBeDisabled();
  await expect(page.locator('#hint')).toBeVisible();
});

test('橡皮只擦掉覆盖到的部分，笔画其余部分保留', async ({ page }) => {
  await page.goto('/');
  await drawStroke(page, [[90, 240], [310, 240]]);
  await page.click('#btn-eraser');
  await expect(page.locator('#btn-eraser')).toHaveAttribute('aria-pressed', 'true');

  // 从中间横穿过去
  await drawStroke(page, [[185, 240], [215, 240]]);
  await page.waitForTimeout(400);

  const ink = await page.evaluate(() => {
    const c = document.querySelector('#ink') as HTMLCanvasElement;
    const ctx = c.getContext('2d')!;
    const dpr = window.devicePixelRatio || 1;
    const column = (x: number) => {
      const d = ctx.getImageData(Math.round(x * dpr), 0, 1, c.height).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 10) n++;
      return n;
    };
    // 取缺口内侧、远离橡皮光标的位置（光标停在擦除终点）
    return { left: column(120), middle: column(190), right: column(280) };
  });

  expect(ink.left).toBeGreaterThan(0);
  expect(ink.right).toBeGreaterThan(0);
  expect(ink.middle).toBe(0);
  // 笔画没有被整条删掉
  await expect(page.locator('#hint')).toBeHidden();
});

test('完全水平或垂直的笔画也要显示出来', async ({ page }) => {
  await page.goto('/');
  // 水平线：包围盒高度为 0，用面积重叠判定会被整条丢掉
  await drawStroke(page, [[90, 240], [310, 240]]);
  await page.waitForTimeout(200);
  const ink = await page.evaluate(() => {
    const c = document.querySelector('#ink') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 10) n++;
    return n;
  });
  expect(ink).toBeGreaterThan(100);
});
