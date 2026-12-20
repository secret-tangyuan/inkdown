import { expect, test, type Page } from '@playwright/test';
import { waitRecognized, waitRecognizing, withoutGuide, withoutVlm } from './support';

test.beforeEach(async ({ page }) => {
  await withoutVlm(page);
  await withoutGuide(page);
});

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

test('写出算式后，识别详情给出式子与结果', async ({ page }) => {
  await page.goto('/');
  // 只写 1+1：端侧模型对合成的等号（两条横线）会读成 z，整行就解析不成算式了
  await write(page, [one(60, 180), plus(110, 210), one(170, 180)]);
  await waitRecognized(page);

  await page.click('#btn-settings');
  const detail = page.locator('#settings-panel .detail-body');
  await expect(detail).toContainText('=');
  await expect(page.locator('#settings-panel .detail-tokens')).toBeVisible();
});

test('带等号的算式：识别详情逐个列出符号', async ({ page }) => {
  await page.goto('/');
  await write(page, [
    one(60, 180),
    plus(110, 210),
    one(170, 180),
    equals(220, 205),
    two(290, 180),
  ]);
  await waitRecognized(page);

  // 不管读得对不对，五个符号都要各自列出来
  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel .detail-token')).toHaveCount(5);
});

test('识别详情里给出运算过程', async ({ page }) => {
  await page.goto('/');
  await write(page, [one(60, 180), plus(110, 210), one(170, 180)]);
  await waitRecognized(page);
  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel .detail-notes')).toBeVisible();
});

test('一条笔直的横线或竖线也能识别出结果', async ({ page }) => {
  await page.goto('/');
  // 完全水平、没有一点抖动：包围盒高度为 0，识别结果也要能对回纸面
  await write(page, [[[80, 240], [200, 240]]]);
  await waitRecognized(page);
  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel .detail-token')).toHaveCount(1);
  await page.mouse.click(60, 120);

  // 再写一条完全垂直的线（宽度为 0）
  await write(page, [[[300, 150], [300, 210]]]);
  await waitRecognizing(page);
  await waitRecognized(page);
  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel .detail-token')).toHaveCount(2);
});

test('识别失败时纸面仍然可以继续写', async ({ page }) => {
  await page.goto('/');
  await write(page, [[[80, 240], [200, 240]]]);
  await waitRecognized(page);
  await expect(page.locator('#ink')).toBeVisible();
  await expect(page.locator('#dock-pinned .tool[data-block="undo"]')).toBeEnabled();
});

test('覆盖原位与保留笔迹两种模式都能渲染', async ({ page }) => {
  await page.goto('/');
  await write(page, [one(60, 180), plus(110, 210), one(170, 180)]);
  await waitRecognized(page);

  await page.click('#btn-settings');
  await page.click('#settings-panel .segmented button[data-mode="keep"]');
  await page.waitForTimeout(600);
  const keepInk = await page.evaluate(() => {
    const c = document.querySelector('#ink') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 10) n++;
    return n;
  });
  expect(keepInk).toBeGreaterThan(50);

  await page.click('#settings-panel .segmented button[data-mode="replace"]');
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

test('设置里能列出识别模型', async ({ page }) => {
  await page.goto('/');
  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel .option-item').first()).toBeVisible();
  await expect(page.locator('#settings-panel .segmented button').first()).toBeVisible();
});

test('某个符号认不准时，整行的答案照样给', async ({ page }) => {
  // 端侧模型对手画的加号常常不自信（置信度很低）——
  // 但那是"这一笔可能认错"，不是"整行算不出来"。
  // 以前这里会用整行最低的置信度判成未知，答案变成「= ?」。
  await page.goto('/');
  await write(page, [one(60, 180), plus(110, 210), one(170, 180)]);
  await waitRecognized(page);

  await page.click('#btn-settings');
  const detail = page.locator('#settings-panel .detail-body');
  await expect(detail).toContainText('2');
  await expect(detail).not.toContainText('= ?');
});
