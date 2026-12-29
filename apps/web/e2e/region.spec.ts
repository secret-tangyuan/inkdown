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

/** 切到框选模式：没置顶，从工具柜里切过去。 */
async function useRegionMode(page: Page): Promise<void> {
  await page.click('#btn-toolbox');
  await page.click('#toolbox-grid .toolbox-tile[data-block="region"] .toolbox-open');
  await page.click('.block-window .mode-btn.block-use');
  await page.click('#btn-toolbox-close');
  await expect(page.locator('#status-text')).toContainText('拖一个框');
}

/** 用鼠标拖出一个框或一条线。 */
async function drag(page: Page, x0: number, y0: number, x1: number, y1: number): Promise<void> {
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x1, y1, { steps: 8 });
  await page.mouse.up();
}

test('分错的行：横着拖一条线把上下两行并成一行', async ({ page }) => {
  await page.goto('/');
  // 上面 x = 1；下面 x + 1 的 1 写得低了一点，自动分行把 x + 和 1 切成了两行
  await write(page, [...xMark(60, 100), ...equals(100, 115), ...one(150, 100)]);
  await write(page, [...xMark(60, 180), ...plus(100, 200), ...one(150, 226)]);
  await waitRecognized(page);
  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel .detail-row')).toHaveCount(3);
  await page.click('#btn-settings-close');

  await useRegionMode(page);
  // x + 和 1 之间横着拖一条线：并成一行 x + 1，用上上面那行的 x = 1
  await drag(page, 40, 212, 240, 222);
  await waitRecognized(page);

  await page.click('#btn-settings');
  const rows = page.locator('#settings-panel .detail-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('= 2');
});

test('并成一行的两个式子：竖着拖一条线拆成两行', async ({ page }) => {
  await page.goto('/');
  // 两个 1 + 1 写在同一行上：自动分行当成一行
  await write(page, [
    ...one(40, 180), ...plus(90, 210), ...one(150, 180),
    ...one(230, 180), ...plus(280, 210), ...one(340, 180),
  ]);
  await waitRecognized(page);
  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel .detail-row')).toHaveCount(1);
  await page.click('#btn-settings-close');

  await useRegionMode(page);
  // 两个式子中间竖着拖一条线：从那条线处拆成两行，各自算出 2
  await drag(page, 182, 150, 197, 260);
  await waitRecognized(page);

  await page.click('#btn-settings');
  const rows = page.locator('#settings-panel .detail-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('= 2');
  await expect(rows.nth(1)).toContainText('= 2');
});

test('点一下框就删掉它，撤销能把框找回来', async ({ page }) => {
  await page.goto('/');
  // 左边 x = 1，右下角 x + 1：隔着一段横向空白，是两条竖带
  await write(page, [...xMark(60, 180), ...equals(100, 195), ...one(150, 180)]);
  await write(page, [...xMark(250, 320), ...plus(290, 340), ...one(340, 320)]);
  await waitRecognized(page);

  // 没框时是两条竖带：x + 1 看不到左边的 x = 1
  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel .detail-row').nth(1)).toContainText('无法求值');
  await page.click('#btn-settings-close');

  // 框住两行：一道题，x + 1 用上框里的 x = 1
  await useRegionMode(page);
  await drag(page, 30, 150, 390, 400);
  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel .detail-row').nth(1)).toContainText('= 2');
  await page.click('#btn-settings-close');

  // 点框里一下：框删掉，两行又分开
  await page.mouse.click(200, 170);
  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel .detail-row').nth(1)).toContainText('无法求值');
  await page.click('#btn-settings-close');

  // 撤销：框回来，结果也回来
  await page.click('#dock-pinned .tool[data-block="undo"]');
  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel .detail-row').nth(1)).toContainText('= 2');
});
