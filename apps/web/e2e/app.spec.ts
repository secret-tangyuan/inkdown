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

/** 打开设置面板。 */
async function openSettings(page: Page): Promise<void> {
  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel')).toBeVisible();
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

test('设置面板从设置按钮上方的位置弹出', async ({ page }) => {
  await page.goto('/');
  const settings = page.locator('#btn-settings');
  const panel = page.locator('#settings-panel');
  await expect(panel).toBeHidden();
  await settings.click();
  await expect(panel).toBeVisible();
  const button = (await settings.boundingBox())!;
  const box = (await panel.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(button.y + 1);
});

test('设置面板可以切换识别后处理方式', async ({ page }) => {
  await page.goto('/');
  await openSettings(page);
  await page.click('#segment-mode button[data-mode="keep"]');
  await expect(page.locator('#segment-mode button[data-mode="keep"]')).toHaveAttribute('aria-pressed', 'true');
  await page.click('#segment-mode button[data-mode="replace"]');
  await expect(page.locator('#segment-mode button[data-mode="replace"]')).toHaveAttribute('aria-pressed', 'true');
});

test('设置面板里列出引擎与复核开关', async ({ page }) => {
  await page.goto('/');
  await openSettings(page);
  await expect(page.locator('#backend-list .backend-item').first()).toBeVisible();
  await expect(page.locator('#verify-toggle button[data-verify="on"]')).toHaveAttribute('aria-pressed', 'true');
});

test('笔图标展开笔的设置，改粗细会改变画出来的笔迹', async ({ page }) => {
  await page.goto('/');
  await page.click('#btn-pen');
  const pop = page.locator('#pen-pop');
  await expect(pop).toBeVisible();
  await expect(pop.locator('button[data-weight]')).toHaveCount(3);
  await expect(pop.locator('.swatch')).toHaveCount(4);

  const widthOf = async () => page.evaluate(() => {
    const c = document.querySelector('#ink') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 10) n++;
    return n;
  });

  await page.click('#pen-pop button[data-weight="bold"]');
  await drawOne(page, 120, 220);
  const bold = await widthOf();

  await page.click('#btn-undo');
  await page.click('#pen-pop button[data-weight="thin"]');
  await drawOne(page, 120, 220);
  const thin = await widthOf();

  expect(bold).toBeGreaterThan(thin);
});

test('橡皮只擦掉覆盖到的部分，笔画其余部分保留', async ({ page }) => {
  await page.goto('/');
  await drawStroke(page, [[90, 240], [310, 240]]);
  await page.click('#btn-eraser');
  await expect(page.locator('#btn-eraser')).toHaveAttribute('aria-pressed', 'true');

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
    return { left: column(120), middle: column(190), right: column(280) };
  });

  expect(ink.left).toBeGreaterThan(0);
  expect(ink.right).toBeGreaterThan(0);
  expect(ink.middle).toBe(0);
  await expect(page.locator('#hint')).toBeHidden();
});

test('橡皮里合并了清屏，清屏要二次确认并且可以撤销', async ({ page }) => {
  await page.goto('/');
  await drawOne(page, 120, 220);
  await expect(page.locator('#btn-undo')).toBeEnabled();

  await page.click('#btn-eraser');
  await page.click('#btn-eraser');
  await expect(page.locator('#eraser-pop')).toBeVisible();

  await page.click('#btn-clear');
  await expect(page.locator('#btn-clear')).toHaveText('确认清空？');
  await page.waitForTimeout(300);
  await expect(page.locator('#hint')).toBeHidden();

  await page.click('#btn-clear');
  await expect(page.locator('#hint')).toBeVisible();

  await page.click('#btn-undo');
  await expect(page.locator('#hint')).toBeHidden();
});

test('工具条可以自定义，常用的功能留在 dock 上', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#btn-pen')).toBeVisible();
  await expect(page.locator('#btn-more')).toBeHidden();

  await openSettings(page);
  await page.click('#dock-picker .chip:has-text("笔")');
  await expect(page.locator('#btn-pen')).toBeHidden();
  await expect(page.locator('#btn-more')).toBeVisible();

  await page.click('#btn-settings-close');
  await page.click('#btn-more');
  await expect(page.locator('#more-pop')).toContainText('笔');
});

test('完全水平或垂直的笔画也要显示出来', async ({ page }) => {
  await page.goto('/');
  await drawStroke(page, [[90, 240], [310, 240]]);
  await page.waitForTimeout(200);
  const ink = await page.evaluate(() => {
    const c = document.querySelector('#ink') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 10) n++;
    return n;
  });
  expect(ink).toBeGreaterThan(100);
});
