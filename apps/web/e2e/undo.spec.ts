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

/**
 * 把「重做」钉到 dock 上：它默认不置顶，得从工具柜里拿出来。
 */
async function pinRedo(page: Page): Promise<void> {
  await page.click('#btn-toolbox');
  await page.click('#toolbox-grid .toolbox-tile[data-block="redo"] .pin-btn');
  await page.click('#btn-toolbox-close');
  await expect(page.locator('#dock-pinned .tool[data-block="redo"]')).toBeVisible();
}

const strokesOf = (page: Page) => page.locator('#app').getAttribute('data-strokes');

/** 切到框选模式：没置顶，从工具柜里切过去。 */
async function useRegionMode(page: Page): Promise<void> {
  await page.click('#btn-toolbox');
  await page.click('#toolbox-grid .toolbox-tile[data-block="region"] .toolbox-open');
  await page.click('.block-window .mode-btn.block-use');
  await page.click('#btn-toolbox-close');
  await expect(page.locator('#status-text')).toContainText('拖一个框');
}

test('写一笔、撤销、重做，笔迹数跟着回来', async ({ page }) => {
  await page.goto('/');
  await pinRedo(page);
  const undo = page.locator('#dock-pinned .tool[data-block="undo"]');
  const redo = page.locator('#dock-pinned .tool[data-block="redo"]');

  // 一开始两条路都走不通
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();

  await write(page, [[[60, 180], [70, 240]]]);
  await expect.poll(() => strokesOf(page)).toBe('1');
  await expect(undo).toBeEnabled();
  await expect(redo).toBeDisabled();

  await undo.click();
  await expect.poll(() => strokesOf(page)).toBe('0');
  await expect(undo).toBeDisabled();
  await expect(redo).toBeEnabled();

  await redo.click();
  await expect.poll(() => strokesOf(page)).toBe('1');
  await expect(undo).toBeEnabled();
  await expect(redo).toBeDisabled();
});

test('框一个题区：撤销把框拿掉，重做把框放回来', async ({ page }) => {
  await page.goto('/');
  await pinRedo(page);
  // 左边 x = 1，右下角 x + 1：隔着一段横向空白，是两条竖带
  await write(page, [...xMark(60, 180), ...equals(100, 195), ...one(150, 180)]);
  await write(page, [...xMark(250, 320), ...plus(290, 340), ...one(340, 320)]);
  await waitRecognized(page);

  // 没框时是两条竖带：x + 1 看不到左边的 x = 1
  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel .detail-row').nth(1)).toContainText('无法求值');
  await page.click('#btn-settings-close');

  await useRegionMode(page);
  await page.mouse.move(30, 150);
  await page.mouse.down();
  await page.mouse.move(390, 400, { steps: 8 });
  await page.mouse.up();
  await waitRecognized(page);

  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel .detail-row').nth(1)).toContainText('= 2');
  await page.click('#btn-settings-close');

  // 撤销：框没了，两行又分开
  await page.click('#dock-pinned .tool[data-block="undo"]');
  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel .detail-row').nth(1)).toContainText('无法求值');
  await page.click('#btn-settings-close');

  // 重做：框回来，结果也回来
  await page.click('#dock-pinned .tool[data-block="redo"]');
  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel .detail-row').nth(1)).toContainText('= 2');
});

test('撤销后新写一笔，重做按钮变灰', async ({ page }) => {
  await page.goto('/');
  await pinRedo(page);
  const redo = page.locator('#dock-pinned .tool[data-block="redo"]');

  await write(page, [[[60, 180], [70, 240]]]);
  await expect.poll(() => strokesOf(page)).toBe('1');

  await page.click('#dock-pinned .tool[data-block="undo"]');
  await expect.poll(() => strokesOf(page)).toBe('0');
  await expect(redo).toBeEnabled();

  // 撤回去之后又写了新的：原来那条分叉作废
  await write(page, [[[200, 180], [210, 240]]]);
  await expect.poll(() => strokesOf(page)).toBe('1');
  await expect(redo).toBeDisabled();
});
