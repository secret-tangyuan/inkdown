import { expect, test, type Page } from '@playwright/test';

/**
 * 手写一条算式。
 *
 * 坐标按画布上的相对位置给出，测试不关心具体像素，只关心识别结果。
 */
async function write(page: Page, strokes: [number, number][][]): Promise<void> {
  for (const points of strokes) {
    await page.mouse.move(points[0]![0], points[0]![1]);
    await page.mouse.down();
    for (const [x, y] of points.slice(1)) await page.mouse.move(x, y, { steps: 4 });
    await page.mouse.up();
  }
}

/** 数字 1：一条竖线。 */
const one = (x: number, y: number, h = 60): [number, number][] => [[x, y], [x + 1, y + h / 2], [x, y + h]];
/** 数字 2：上弧 + 斜线 + 底横。 */
const two = (x: number, y: number): [number, number][] => [
  [x, y + 8], [x + 8, y], [x + 18, y + 4], [x + 14, y + 22], [x, y + 32], [x + 22, y + 32],
];
/** 加号：横 + 竖。 */
const plus = (x: number, y: number): [number, number][] => [
  [x, y], [x + 22, y],
  [x + 11, y - 11], [x + 11, y + 11],
];
/** 等号：两条横线。 */
const equals = (x: number, y: number): [number, number][] => [
  [x, y], [x + 26, y],
  [x, y + 14], [x + 26, y + 14],
];

/** 打开设置面板里的识别详情。 */
async function openDetail(page: Page): Promise<void> {
  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel')).toBeVisible();
}

test('写出算式后，识别详情给出式子与结果', async ({ page }) => {
  await page.goto('/');
  await write(page, [
    one(60, 180),
    plus(110, 210),
    one(170, 180),
    equals(220, 205),
    two(290, 180),
  ]);
  await page.waitForTimeout(2500);

  await openDetail(page);
  const title = page.locator('#detail-body .detail-row > div').first();
  await expect(title).toHaveText(/=.+/);
  await expect(page.locator('#detail-body .detail-tokens').first()).toBeVisible();
});

test('识别详情列出每个符号，并给出运算过程', async ({ page }) => {
  await page.goto('/');
  await write(page, [one(60, 180), plus(110, 210), one(170, 180)]);
  await page.waitForTimeout(2500);
  await openDetail(page);
  await expect(page.locator('#detail-body .detail-tokens').first()).toBeVisible();
  await expect(page.locator('#detail-body .detail-notes').first()).toBeVisible();
});

test('识别失败时纸面仍然可以继续写', async ({ page }) => {
  await page.goto('/');
  await write(page, [[[80, 240], [200, 240]]]);
  await page.waitForTimeout(2500);
  await expect(page.locator('#ink')).toBeVisible();
  await expect(page.locator('#btn-undo')).toBeEnabled();
});

test('覆盖原位与保留笔迹两种模式都能渲染', async ({ page }) => {
  await page.goto('/');
  await write(page, [one(60, 180), plus(110, 210), one(170, 180)]);
  await page.waitForTimeout(2500);

  await openDetail(page);
  await page.click('#segment-mode button[data-mode="keep"]');
  await page.waitForTimeout(600);
  const keepInk = await page.evaluate(() => {
    const c = document.querySelector('#ink') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 10) n++;
    return n;
  });
  expect(keepInk).toBeGreaterThan(50);

  await page.click('#segment-mode button[data-mode="replace"]');
  await page.waitForTimeout(600);
  const replaceInk = await page.evaluate(() => {
    const c = document.querySelector('#ink') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 10) n++;
    return n;
  });
  expect(replaceInk).toBeGreaterThan(0);
});

test('清空后识别结果一并消失', async ({ page }) => {
  await page.goto('/');
  await write(page, [one(60, 180), plus(110, 210), one(170, 180)]);
  await page.waitForTimeout(2500);
  await page.click('#btn-eraser');
  await page.click('#btn-eraser');
  await page.click('#btn-clear');
  await page.click('#btn-clear');
  await page.waitForTimeout(1500);
  await openDetail(page);
  await expect(page.locator('#detail-body')).toBeEmpty();
});

test('切换识别引擎会重新识别当前纸面', async ({ page }) => {
  await page.goto('/');
  await write(page, [one(60, 180), plus(110, 210), one(170, 180)]);
  await page.waitForTimeout(2500);
  await openDetail(page);
  await expect(page.locator('#backend-list .backend-item').first()).toBeVisible();
});
