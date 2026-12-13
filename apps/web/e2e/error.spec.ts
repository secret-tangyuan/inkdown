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

test('一个符号看不懂时，只标出那一个', async ({ page }) => {
  await page.goto('/');
  // 1 + 1 =   —— 等号右边没写东西
  await write(page, [...one(60, 200), ...plus(100, 220), ...one(150, 200), ...equals(200, 215)]);
  await waitRecognized(page);

  await page.click('#btn-settings');
  const rows = page.locator('#settings-panel .detail-row');
  await expect(rows.nth(0)).toContainText('无法求值');
  // 其余符号照常显示，只有看不懂的那一个被标出来
  await expect(page.locator('#settings-panel .detail-token')).not.toHaveCount(0);
  await expect(page.locator('#settings-panel .detail-token.bad')).toHaveCount(1);
});
