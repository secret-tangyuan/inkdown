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
const one = (x: number, y: number, h = 60): [number, number][] => [[x, y], [x + 1, y + h / 2], [x, y + h]];
/** 加号：横 + 竖。 */
const plus = (x: number, y: number): [number, number][][] => [
  [[x, y], [x + 24, y]],
  [[x + 12, y - 18], [x + 12, y + 18]],
];

test('竖式：上下两行右对齐的数算出一道题', async ({ page }) => {
  await page.goto('/');
  //   1
  // + 1
  // 两行右对齐，是一个竖式，不是一行横排的算式
  await write(page, [
    one(200, 160),
    ...plus(150, 250),
    one(200, 240),
  ]);
  await waitRecognized(page);

  await page.click('#btn-settings');
  const detail = page.locator('#settings-panel .detail-body');
  await expect(detail).toContainText('1 + 1 = 2');
});

/** 把归一化字形（0~1 的框）画到纸上：字高 60。 */
const glyph = (pts: [number, number][], x: number, y: number, h = 60): [number, number][] =>
  pts.map(([u, v]) => [x + u * h, y + v * h]);
/** 数字 2 / 3 / 6 的模板（与端上语料同形）。 */
const D2: [number, number][] = [[0.05, 0.2], [0.3, 0], [0.7, 0.05], [0.85, 0.3], [0.6, 0.55], [0.05, 1], [0.95, 1]];
const D3: [number, number][] = [[0.1, 0.1], [0.55, 0], [0.85, 0.2], [0.6, 0.45], [0.85, 0.7], [0.6, 0.95], [0.1, 0.95]];
const D6: [number, number][] = [[0.8, 0], [0.35, 0.15], [0.1, 0.5], [0.15, 0.85], [0.55, 1], [0.85, 0.8], [0.6, 0.55], [0.2, 0.6]];

test('乘法竖式：12 × 3 = 36', async ({ page }) => {
  await page.goto('/');
  //   12
  // ×  3
  await write(page, [
    one(150, 160),
    glyph(D2, 165, 160),
    [[150, 234], [174, 258]],
    [[174, 234], [150, 258]],
    glyph(D3, 180, 232),
  ]);
  await waitRecognized(page);

  await page.click('#btn-settings');
  const detail = page.locator('#settings-panel .detail-body');
  await expect(detail).toContainText('12 × 3 = 36');
});

test('除法竖式：36 ÷ 3 = 12', async ({ page }) => {
  await page.goto('/');
  //   36
  // ÷  3
  await write(page, [
    glyph(D3, 125, 160),
    glyph(D6, 195, 160),
    // 除号：上点、横杠、下点（都落在下面那行的高度范围里）
    [[152, 241], [155, 243], [152, 245]],
    [[140, 248], [168, 248]],
    [[152, 251], [155, 253], [152, 255]],
    glyph(D3, 201, 232),
  ]);
  await waitRecognized(page);

  await page.click('#btn-settings');
  const detail = page.locator('#settings-panel .detail-body');
  await expect(detail).toContainText('36 ÷ 3 = 12');
  // 逐位除的过程写在详情里
  await expect(detail).toContainText('6 ÷ 3 = 2 余 0');
});
