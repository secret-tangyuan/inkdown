import { expect, test, type Page } from '@playwright/test';
import { waitRecognized, withoutGuide, withoutVlm } from './support';

test.beforeEach(async ({ page }) => {
  await withoutVlm(page);
  await withoutGuide(page);
});

/**
 * 带括号的算式。
 *
 * 端侧模型的词表里圆括号、方括号、花括号是六个不同的类，求值层只认圆括号；
 * 这条用例保证"读出了括号"之后真的能算出结果，而不是整行作废。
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
/** 加号：横一笔、竖一笔。
 *
 *  写成一条连笔的话，横与竖之间会多出一段斜线 ——
 *  那是鼠标轨迹的产物，不是人写的加号，
 *  端侧模型会把那种形状认成别的符号（实测认成 \rightarrow）。
 *  别的用例（竖式、题区）也都是两笔画的。
 */
const plus = (x: number, y: number): [number, number][][] => [
  [[x, y], [x + 22, y]],
  [[x + 11, y - 11], [x + 11, y + 11]],
];
/** 左括号：上端在右，往左鼓出去，下端回到右。 */
const open = (x: number, y: number, h = 80): [number, number][] => [
  [x + 12, y], [x + 3, y + h * 0.25], [x, y + h * 0.5], [x + 3, y + h * 0.75], [x + 12, y + h],
];
/** 右括号：与左括号镜像。 */
const close = (x: number, y: number, h = 80): [number, number][] => [
  [x, y], [x + 9, y + h * 0.25], [x + 12, y + h * 0.5], [x + 9, y + h * 0.75], [x, y + h],
];

test('手写括号包住的算式能算出结果', async ({ page }) => {
  await page.goto('/');
  await write(page, [open(40, 140), one(90, 150), ...plus(120, 180), one(170, 150), close(230, 140)]);
  await waitRecognized(page);

  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel .detail-title')).toContainText('( 1 + 1 )');
  await expect(page.locator('#settings-panel .detail-title')).toContainText('= 2');
  await expect(page.locator('#settings-panel .detail-token')).toHaveCount(5);
});
