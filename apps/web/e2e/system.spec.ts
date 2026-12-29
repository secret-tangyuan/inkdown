import { expect, test, type Page } from '@playwright/test';
import { waitRecognized, withoutGuide, withoutVlm } from './support';

test.beforeEach(async ({ page }) => {
  await withoutVlm(page);
  await withoutGuide(page);
});

/** 手写一条笔画。 */
async function write(page: Page, strokes: [number, number][][]): Promise<void> {
  for (const points of strokes) {
    await page.mouse.move(points[0]![0], points[0]![1]);
    await page.mouse.down();
    for (const [x, y] of points.slice(1)) await page.mouse.move(x, y, { steps: 4 });
    await page.mouse.up();
  }
}

const xMark = (x: number, y: number): [number, number][][] => [
  [[x, y], [x + 20, y + 30]],
  [[x + 20, y], [x, y + 30]],
];
const yMark = (x: number, y: number): [number, number][][] => [
  [[x, y], [x + 9, y + 14], [x + 19, y]],
  [[x + 19, y], [x + 15, y + 18], [x + 6, y + 32]],
];
const plus = (x: number, y: number): [number, number][][] => [
  [[x, y], [x + 22, y]],
  [[x + 11, y - 11], [x + 11, y + 11]],
];
const minus = (x: number, y: number): [number, number][][] => [[[x, y], [x + 24, y]]];
const equals = (x: number, y: number): [number, number][][] => [
  [[x, y], [x + 26, y]],
  [[x, y + 14], [x + 26, y + 14]],
];
const one = (x: number, y: number, h = 60): [number, number][][] => [
  [[x, y], [x + 1, y + h / 2], [x, y + h]],
];
const three = (x: number, y: number, k = 1.5): [number, number][][] => [
  [[x, y + 10 * k], [x + 14 * k, y], [x + 22 * k, y + 8 * k], [x + 14 * k, y + 18 * k]],
  [[x + 14 * k, y + 18 * k], [x + 24 * k, y + 28 * k], [x + 10 * k, y + 40 * k]],
];

/** 框选模式没置顶：从工具柜里切过去。 */
async function useRegionMode(page: Page): Promise<void> {
  await page.click('#btn-toolbox');
  await page.click('#toolbox-grid .toolbox-tile[data-block="region"] .toolbox-open');
  await page.click('.block-window .mode-btn.block-use');
  await page.click('#btn-toolbox-close');
  await expect(page.locator('#status-text')).toContainText('拖一个框');
}

test('框里的两条方程一起解：x + y = 3 与 x − y = 1 解出 x=2,y=1', async ({ page }) => {
  await page.goto('/');
  await write(page, [
    ...xMark(60, 180), ...plus(100, 200), ...yMark(140, 180), ...equals(180, 195), ...three(220, 180),
  ]);
  await write(page, [
    ...xMark(60, 280), ...minus(100, 300), ...yMark(135, 280), ...equals(175, 295), ...one(215, 280),
  ]);
  await waitRecognized(page);

  // 没框时各算各的：单独一条多元方程没有唯一解，给出说明
  await page.click('#btn-settings');
  const titles = page.locator('#settings-panel .detail-title');
  await expect(titles).toHaveCount(2);
  await expect(titles.nth(0)).toContainText('多个未知数');
  await expect(titles.nth(1)).toContainText('多个未知数');
  await page.click('#btn-settings-close');

  // 框住两行：它们是一道方程组
  await useRegionMode(page);
  await page.mouse.move(30, 150);
  await page.mouse.down();
  await page.mouse.move(390, 400, { steps: 8 });
  await page.mouse.up();
  await waitRecognized(page);

  await page.click('#btn-settings');
  await expect(titles.nth(0)).toContainText('x + y = 3');
  await expect(titles.nth(1)).toContainText('x=2,y=1');
});
