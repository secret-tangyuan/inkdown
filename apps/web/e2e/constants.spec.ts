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

/** 数字 1：一条竖线。 */
const one = (x: number, y: number, h = 60): [number, number][][] => [[[x, y], [x + 1, y + h / 2], [x, y + h]]];
/** 加号：横 + 竖。 */
const plus = (x: number, y: number): [number, number][][] => [
  [[x, y], [x + 22, y]],
  [[x + 11, y - 11], [x + 11, y + 11]],
];
/** 圆周率 π：顶上一横，下面两条腿。 */
const pi = (x: number, y: number): [number, number][][] => [
  [[x, y + 6], [x + 20, y], [x + 44, y + 4]],
  [[x + 12, y + 4], [x + 10, y + 26], [x + 8, y + 48]],
  [[x + 32, y + 4], [x + 33, y + 28], [x + 36, y + 50]],
];

test('写出 π + 1：识别出圆周率并算出结果', async ({ page }) => {
  await page.goto('/');
  await write(page, [...pi(60, 180), ...plus(130, 210), ...one(190, 180)]);
  await waitRecognized(page);

  await page.click('#btn-settings');
  const detail = page.locator('#settings-panel .detail-body');
  await expect(detail).toContainText('4.14159265359');
});
