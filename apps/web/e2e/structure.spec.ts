import { expect, test, type Page } from '@playwright/test';
import { useTool, waitRecognized, withoutGuide, withoutVlm } from './support';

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

/** 用点选工具点一下纸面上的某个位置。 */
async function tapWithSelect(page: Page, x: number, y: number): Promise<void> {
  await page.mouse.click(x, y);
  await expect(page.locator('#edit-pop')).toBeVisible();
}

/** 数字 3：两段弧。 */
const three = (x: number, y: number): [number, number][][] => [
  [[x, y], [x + 14, y - 3], [x + 24, y + 8], [x + 14, y + 18]],
  [[x + 14, y + 18], [x + 24, y + 28], [x + 10, y + 40]],
];
/** 数字 4：一撇一横一竖。 */
const four = (x: number, y: number): [number, number][][] => [
  [[x + 18, y], [x, y + 28], [x + 28, y + 28]],
  [[x + 20, y], [x + 20, y + 40]],
];

test('分式：上下叠着的数算成分数', async ({ page }) => {
  await page.goto('/');
  //   3
  // ───
  //   4
  await write(page, [
    ...three(150, 120),
    [[140, 166], [190, 166]],
    ...four(150, 172),
  ]);
  await waitRecognized(page);

  await page.click('#btn-settings');
  const detail = page.locator('#settings-panel .detail-body');
  await expect(detail).toContainText('3/4 = 0.75');
});

test('根号：钩加顶盖，被开方式在底下', async ({ page }) => {
  await page.goto('/');
  await write(page, [
    [[150, 195], [163, 235], [180, 195]],
    [[180, 195], [250, 195]],
    ...four(196, 205),
  ]);
  await waitRecognized(page);

  await page.click('#btn-settings');
  const detail = page.locator('#settings-panel .detail-body');
  await expect(detail).toContainText('= 2');
});

test('分式里的符号也改得动：改分子，答案跟着变', async ({ page }) => {
  await page.goto('/');
  //   3
  // ───
  //   4
  await write(page, [
    ...three(150, 120),
    [[140, 166], [190, 166]],
    ...four(150, 172),
  ]);
  await waitRecognized(page);

  // 点分子上的那个 3，把它改成 1
  await useTool(page, 'select');
  await tapWithSelect(page, 162, 135);
  await page.click('#edit-pop .edit-key[data-symbol="1"]');
  await expect(page.locator('#edit-pop')).toBeHidden();

  await page.click('#btn-settings');
  const detail = page.locator('#settings-panel .detail-body');
  await expect(detail).toContainText('1/4 = 0.25');
});
