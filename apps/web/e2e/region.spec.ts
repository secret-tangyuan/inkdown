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

/** 字母 x：两笔交叉。 */
const xMark = (x: number, y: number): [number, number][][] => [
  [[x, y], [x + 20, y + 30]],
  [[x + 20, y], [x, y + 30]],
];
/** 等号：两条横线。 */
const equals = (x: number, y: number): [number, number][][] => [
  [[x, y], [x + 26, y]],
  [[x, y + 14], [x + 26, y + 14]],
];
/** 加号：横 + 竖。 */
const plus = (x: number, y: number): [number, number][][] => [
  [[x, y], [x + 22, y]],
  [[x + 11, y - 11], [x + 11, y + 11]],
];
/** 数字 1：一条竖线。 */
const one = (x: number, y: number, h = 60): [number, number][][] => [
  [[x, y], [x + 1, y + h / 2], [x, y + h]],
];

test('同一竖带里的等式给别的行提供变量的值', async ({ page }) => {
  await page.goto('/');
  // x = 1
  await write(page, [...xMark(60, 180), ...equals(100, 195), ...one(150, 180)]);
  // x + 1
  await write(page, [...xMark(60, 280), ...plus(100, 300), ...one(150, 280)]);
  await waitRecognized(page);

  await page.click('#btn-settings');
  const rows = page.locator('#settings-panel .detail-row');
  // 第二行用上了上面那行的 x = 1
  await expect(rows.nth(1)).toContainText('= 2');
});

test('框选：框里的式子是要算的题', async ({ page }) => {
  await page.goto('/');
  await write(page, [...xMark(60, 180), ...equals(100, 195), ...one(150, 180)]);
  await write(page, [...xMark(60, 280), ...plus(100, 300), ...one(150, 280)]);
  await waitRecognized(page);

  // 框选没置顶，dock 上看不见：从工具柜里切过去
  await page.click('#btn-toolbox');
  await page.click('#toolbox-grid .toolbox-tile[data-block="region"] .toolbox-open');
  await page.click('.block-window .mode-btn.block-use');
  await page.click('#btn-toolbox-close');
  // 进了框选模式才拖：不然这一拖会画成一道笔迹
  await expect(page.locator('#status-text')).toContainText('拖一个框');
  await page.mouse.move(40, 160);
  await page.mouse.down();
  await page.mouse.move(230, 340, { steps: 8 });
  await page.mouse.up();
  await waitRecognized(page);

  await page.click('#btn-settings');
  const rows = page.locator('#settings-panel .detail-row');
  // 框里是一道题：上面那行不再单独出答案，下面那行用上了 x = 1
  await expect(rows.nth(0)).not.toContainText('无法求值');
  await expect(rows.nth(0)).toContainText('x = 1');
  await expect(rows.nth(1)).toContainText('= 2');
});
