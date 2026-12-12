import { expect, test, type Page } from '@playwright/test';
import { waitRecognized, withoutGuide, withoutVlm } from './support';

test.beforeEach(async ({ page }) => {
  await withoutVlm(page);
  await withoutGuide(page);
});

/**
 * 级联：端侧结果解析不成算式时换多模态复核。
 *
 * 多模态一个符号都交不出来时，纸面上不能什么都不显示 ——
 * 端侧的结果哪怕有错，也比空白有用，但要说明这不是复核过的结果。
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

test('多模态交不出任何符号时，仍显示端侧的结果并说明', async ({ page }) => {
  // 后注册的路由优先：多模态服务"活着"，但转写不出任何符号
  await page.route(/chat\/completions/, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ choices: [{ message: { content: '\\sqrt' } }] }),
  }));
  await page.goto('/');

  // 合成的等号会被端侧模型读成 z，整行解析不成算式，于是触发多模态复核
  await write(page, [one(60, 180), plus(110, 210), one(170, 180), equals(220, 205), two(290, 180)]);
  await waitRecognized(page);

  await expect(page.locator('#status')).toHaveAttribute('data-state', 'warn');
  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel .detail-token')).toHaveCount(5);
});
