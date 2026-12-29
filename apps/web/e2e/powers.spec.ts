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

/** 把模板点集缩放、平移到指定位置。 */
const place = (pts: [number, number][], k: number, dx: number, dy: number): [number, number][] =>
  pts.map(([x, y]) => [dx + x * k, dy + y * k]);

/** 数字 2 的模板：22×32。 */
const TWO: [number, number][] = [
  [0, 8], [8, 0], [18, 4], [14, 22], [0, 32], [22, 32],
];

/** 大号 2：约 42×61。 */
const bigTwo = (x: number, y: number): [number, number][][] => [place(TWO, 1.9, x, y)];

test('上标带负号：2 的负一次方', async ({ page }) => {
  await page.goto('/');
  await write(page, [
    ...bigTwo(100, 180),
    // 上标：小减号 + 小 1，抬在基座右上方
    [[152, 180], [168, 180]],
    [[173, 164], [173, 188]],
  ]);
  await waitRecognized(page);

  await page.click('#btn-settings');
  const detail = page.locator('#settings-panel .detail-body');
  await expect(detail).toContainText('0.5');
});

test('上标是分数：2 的二分之一次方（根号 2）', async ({ page }) => {
  await page.goto('/');
  await write(page, [
    ...bigTwo(100, 180),
    // 小分数 1/2 抬在基座右上方（和基座在同一行里）
    place([[0, 0], [0, 10]], 1, 152, 171),
    [[146, 188], [176, 188]],
    place(TWO, 0.55, 150, 191),
  ]);
  await waitRecognized(page);

  await page.click('#btn-settings');
  const detail = page.locator('#settings-panel .detail-body');
  await expect(detail).toContainText('1.41421356237');
});

/** 数字 3 的模板：24×41。 */
const THREE: [number, number][][] = [
  [[0, 0], [14, -3], [24, 8], [14, 18]],
  [[14, 18], [24, 28], [10, 40]],
];
/** 数字 4 的模板：28×40。 */
const FOUR: [number, number][][] = [
  [[18, 0], [0, 28], [28, 28]],
  [[20, 0], [20, 40]],
];

test('上标里负号带分数：4 的负二分之三次方', async ({ page }) => {
  await page.goto('/');
  await write(page, [
    ...FOUR.map((pts) => place(pts, 1.6, 100, 180)),
    // 上标：小分数 (-3)/2
    [[149, 181], [164, 181]], // 负号
    ...THREE.map((pts) => place(pts, 0.22, 165, 175)), // 分子 3
    [[148, 187], [176, 187]], // 分数线
    place(TWO, 0.38, 152, 190), // 分母 2
  ]);
  await waitRecognized(page);

  await page.click('#btn-settings');
  const detail = page.locator('#settings-panel .detail-body');
  // 4^(-3/2) = 1/8
  await expect(detail).toContainText('0.125');
});
