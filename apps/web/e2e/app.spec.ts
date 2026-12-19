import { expect, test, type Page } from '@playwright/test';
import { useTool, waitFrame, withoutGuide, withoutVlm } from './support';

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

/** 画布上着墨的像素数。 */
async function inkPixels(page: Page): Promise<number> {
  return page.evaluate(() => {
    const c = document.querySelector('#ink') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 10) n++;
    return n;
  });
}

/** 画布上某一列着墨的像素数，x 是画布内的坐标。 */
async function inkColumn(page: Page, x: number): Promise<number> {
  return page.evaluate((cx) => {
    const c = document.querySelector('#ink') as HTMLCanvasElement;
    const dpr = window.devicePixelRatio || 1;
    const d = c.getContext('2d')!.getImageData(Math.round(cx * dpr), 0, 1, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 10) n++;
    return n;
  }, x);
}

/** 让识别用不了：纸面上只留手写笔迹，测试不去依赖识别结果。 */
async function withoutRecognition(page: Page): Promise<void> {
  await withoutVlm(page);
  await withoutGuide(page);
  await page.route('**/models/symbols.*', (route) => route.abort());
}

/** 引导是初次上手才弹的，E2E 测功能，不测引导。 */
test.beforeEach(async ({ page }) => {
  await withoutGuide(page);
});

/** 拖动画布：从 from 拖到 to（页面坐标）。 */
async function dragCanvas(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  await page.mouse.move(to[0], to[1], { steps: 6 });
  await page.mouse.up();
}

/** 打开某个工具的设置（图标上方的小三角）。 */
async function openToolSettings(page: Page, block: string): Promise<void> {
  await page.click(`#dock-pinned .dock-item:has(.tool[data-block="${block}"]) .tool-mark`);
  await expect(page.locator('#tool-pop')).toBeVisible();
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
  // 笔还没抬：等它画出来再量，量的是"抬笔前就有墨迹"
  await waitFrame(page);
  const painted = await inkPixels(page);
  await page.mouse.up();
  expect(painted).toBeGreaterThan(100);
});

test('工具条上是能直接用的工具', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#dock-pinned .tool[data-block="undo"]')).toBeVisible();
  await expect(page.locator('#dock-pinned .tool[data-block="pen"]')).toBeVisible();
  await expect(page.locator('#dock-pinned .tool[data-block="eraser"]')).toBeVisible();
  await expect(page.locator('#btn-toolbox')).toBeVisible();
  await expect(page.locator('#btn-settings')).toBeVisible();
});

test('点工具图标直接生效，不弹面板', async ({ page }) => {
  await page.goto('/');
  await page.click('#dock-pinned .tool[data-block="eraser"]');
  await expect(page.locator('#tool-pop')).toBeHidden();
  await expect(page.locator('#dock-pinned .tool[data-block="eraser"]')).toHaveAttribute('aria-pressed', 'true');
  await page.click('#dock-pinned .tool[data-block="pen"]');
  await expect(page.locator('#dock-pinned .tool[data-block="eraser"]')).toHaveAttribute('aria-pressed', 'false');
});

test('图标上方的小三角才是设置入口', async ({ page }) => {
  await page.goto('/');
  await openToolSettings(page, 'pen');
  await expect(page.locator('#tool-pop .slider')).toBeVisible();
});

test('点工具设置外面立刻消失', async ({ page }) => {
  await page.goto('/');
  await openToolSettings(page, 'pen');
  await page.mouse.click(60, 300);
  await expect(page.locator('#tool-pop')).toBeHidden();
});

test('设置面板点外面立刻消失', async ({ page }) => {
  await page.goto('/');
  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel')).toBeVisible();
  await page.mouse.click(60, 120);
  await expect(page.locator('#settings-panel')).toBeHidden();
});

test('识别（高级）里只给三个旋钮，改了会记住', async ({ page }) => {
  await page.goto('/');
  await page.click('#btn-settings');
  const block = page.locator('#settings-panel .block', { hasText: '识别（高级）' });
  await expect(block).toBeVisible();
  // 三个旋钮：切分松紧、候选数、复核门槛（两个滑块 + 一排候选数）
  await expect(block.locator('.slider')).toHaveCount(2);
  await expect(block.locator('.segmented button')).toHaveCount(3);

  await block.locator('.segmented button', { hasText: '12' }).click();
  await page.reload();
  await page.click('#btn-settings');
  const again = page.locator('#settings-panel .block', { hasText: '识别（高级）' });
  await expect(again.locator('.segmented button[aria-pressed="true"]')).toHaveText('12');
});

test('粗细滑块改了立刻生效，不用关面板', async ({ page }) => {
  await page.goto('/');
  // 这条只关心笔画的粗细：识别会把笔迹换成规整后的式子，量到的就不是笔画了
  await withoutRecognition(page);
  await openToolSettings(page, 'pen');
  await page.locator('#tool-pop .slider').fill('0.11');
  await page.mouse.click(60, 300);

  await drawOne(page, 120, 220);
  await waitFrame(page);
  const bold = await inkPixels(page);
  await page.click('#dock-pinned .tool[data-block="undo"]');
  await waitFrame(page);

  await openToolSettings(page, 'pen');
  await page.locator('#tool-pop .slider').fill('0.02');
  await page.mouse.click(60, 300);
  await drawOne(page, 120, 220);
  await waitFrame(page);
  const thin = await inkPixels(page);

  expect(bold).toBeGreaterThan(thin);
});

test('调色板改颜色立刻生效', async ({ page }) => {
  await page.goto('/');
  await openToolSettings(page, 'pen');
  await page.click('#tool-pop .palette-btn');
  await page.click('#tool-pop .swatch[aria-label="红"]');
  await page.mouse.click(60, 300);

  await drawOne(page, 120, 220);
  const red = await page.evaluate(() => {
    const c = document.querySelector('#ink') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] > 60 && d[i] > 120 && d[i + 1] < 90) return true;
    }
    return false;
  });
  expect(red).toBe(true);
});

test('橡皮设置里先开橡皮，才出现滑动清空', async ({ page }) => {
  await page.goto('/');
  await openToolSettings(page, 'eraser');
  await expect(page.locator('#tool-pop .slide-track')).toHaveCount(0);
  await page.click('#tool-pop .mode-btn');
  await expect(page.locator('#tool-pop .slide-track')).toBeVisible();
});

test('滑动清空要拉到底，没拉到底不动纸面', async ({ page }) => {
  await page.goto('/');
  await drawOne(page, 120, 220);
  await expect(page.locator('#hint')).toBeHidden();

  await openToolSettings(page, 'eraser');
  await page.click('#tool-pop .mode-btn');
  const knob = page.locator('#tool-pop .slide-knob');
  const box = (await knob.boundingBox())!;
  const track = (await page.locator('#tool-pop .slide-track').boundingBox())!;

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + track.width / 2, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('#hint')).toBeHidden();

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width - 2, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('#hint')).toBeVisible();
});

test('清空之后撤销能恢复', async ({ page }) => {
  await page.goto('/');
  await drawOne(page, 120, 220);
  await openToolSettings(page, 'eraser');
  await page.click('#tool-pop .mode-btn');
  const knob = page.locator('#tool-pop .slide-knob');
  const box = (await knob.boundingBox())!;
  const track = (await page.locator('#tool-pop .slide-track').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width - 2, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('#hint')).toBeVisible();

  await page.click('#dock-pinned .tool[data-block="undo"]');
  await expect(page.locator('#hint')).toBeHidden();
});

test('工具柜里钉一下，dock 上立刻出现；取消钉又收回去', async ({ page }) => {
  await page.goto('/');
  await page.click('#btn-toolbox');
  await expect(page.locator('#toolbox')).toBeVisible();
  await page.click('.toolbox-tile[data-block="pen"] .pin-btn');
  await page.click('#btn-toolbox-close');
  await expect(page.locator('#dock-pinned .tool[data-block="pen"]')).toBeHidden();
  // 笔是当前用的工具，取消钉了也还在右组里 —— 不然没法切回去
  await expect(page.locator('#dock-frequent .tool[data-block="pen"]')).toBeVisible();
});

test('没置顶的工具默认不在 dock 上', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#dock-pinned .dock-item')).toHaveCount(3);
  await expect(page.locator('#dock-frequent .dock-item')).toHaveCount(0);
  // 点选、拖动、框选都没钉，默认藏着
  await expect(page.locator('#toolbar .tool[data-block="region"]')).toHaveCount(0);
  await expect(page.locator('#toolbar .tool[data-block="pan"]')).toHaveCount(0);
});

test('设置里可以把常用工具放回 dock', async ({ page }) => {
  await page.goto('/');
  await page.click('#btn-settings');
  await page.locator('#settings-panel .segmented button', { hasText: '显示' }).first().click();
  await expect(page.locator('#dock-frequent .dock-item').first()).toBeVisible();
});

test('工具柜里点开是完整版设置，带钉子', async ({ page }) => {
  await page.goto('/');
  await page.click('#btn-toolbox');
  await page.click('.toolbox-tile[data-block="pen"] .toolbox-open');
  await expect(page.locator('.block-window')).toBeVisible();
  await expect(page.locator('.block-window .slider')).toBeVisible();
  await expect(page.locator('.block-window .palette-grid')).toBeVisible();
  await expect(page.locator('.block-window .pin-btn').first()).toBeVisible();
});

test('橡皮只擦掉覆盖到的部分，笔画其余部分保留', async ({ page }) => {
  await page.goto('/');
  await drawStroke(page, [[90, 240], [310, 240]]);
  await page.click('#dock-pinned .tool[data-block="eraser"]');
  await page.mouse.click(60, 300);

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

test('完全水平或垂直的笔画也要显示出来', async ({ page }) => {
  await page.goto('/');
  await drawStroke(page, [[90, 240], [310, 240]]);
  await page.waitForTimeout(200);
  expect(await inkPixels(page)).toBeGreaterThan(100);
});

test('笔、橡皮、点选、拖动四种模式互斥，再点一次当前模式回到笔', async ({ page }) => {
  await page.goto('/');
  const tool = (id: string) => page.locator(`.tool[data-block="${id}"]`);

  await useTool(page, 'pan');
  await expect(tool('pan')).toHaveAttribute('aria-pressed', 'true');
  await useTool(page, 'select');
  await expect(tool('select')).toHaveAttribute('aria-pressed', 'true');
  await expect(tool('pan')).toHaveAttribute('aria-pressed', 'false');
  await useTool(page, 'select');
  await expect(tool('select')).toHaveAttribute('aria-pressed', 'false');
  await expect(tool('pen')).toHaveAttribute('aria-pressed', 'true');
});

test('点选工具下点击和拖动都不落墨', async ({ page }) => {
  await page.goto('/');
  await withoutRecognition(page);
  await useTool(page, 'select');
  await drawStroke(page, [[100, 200], [200, 240]]);
  await page.mouse.click(300, 300);
  await page.waitForTimeout(200);
  expect(await inkPixels(page)).toBe(0);
  await expect(page.locator('#edit-pop')).toBeHidden();
});

test('拖动工具平移纸面：笔迹跟着走，新写的落在平移后的位置', async ({ page }) => {
  await page.goto('/');
  await withoutRecognition(page);
  const box = (await page.locator('#ink').boundingBox())!;

  await drawStroke(page, [[box.x + 100, box.y + 150], [box.x + 200, box.y + 150]]);
  await expect.poll(() => inkColumn(page, 150)).toBeGreaterThan(0);

  await useTool(page, 'pan');
  await dragCanvas(page, [box.x + 300, box.y + 300], [box.x + 380, box.y + 360]);
  // 笔迹整体跟着视野走
  await expect.poll(() => inkColumn(page, 150)).toBe(0);
  await expect.poll(() => inkColumn(page, 230)).toBeGreaterThan(0);

  // 回到笔之后接着写：记的是世界坐标，视野移回去时它出现在该在的位置
  await page.click('.tool[data-block="pen"]');
  await drawStroke(page, [[box.x + 300, box.y + 300], [box.x + 360, box.y + 300]]);
  await useTool(page, 'pan');
  await dragCanvas(page, [box.x + 380, box.y + 360], [box.x + 300, box.y + 300]);
  await expect.poll(() => inkColumn(page, 300)).toBe(0);
  await expect.poll(() => inkColumn(page, 220)).toBeGreaterThan(0);
});

test('拖动工具的"回到笔迹"把视野拉回来', async ({ page }) => {
  await page.goto('/');
  await withoutRecognition(page);
  const box = (await page.locator('#ink').boundingBox())!;

  await drawStroke(page, [[box.x + 100, box.y + 150], [box.x + 200, box.y + 150]]);
  await useTool(page, 'pan');
  await dragCanvas(page, [box.x + 20, box.y + 400], [box.x + box.width - 20, box.y + 400]);
  await expect.poll(() => inkPixels(page)).toBe(0);

  await page.click('#dock-pinned .dock-item:has(.tool[data-block="pan"]) .tool-mark');
  await page.click('#tool-pop .mode-btn');
  await expect.poll(() => inkColumn(page, box.width / 2)).toBeGreaterThan(0);
});
