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

/** 把模板点集缩放、平移到指定位置。 */
const place = (pts: [number, number][], k: number, dx: number, dy: number): [number, number][] =>
  pts.map(([x, y]) => [dx + x * k, dy + y * k]);

/** 数字 3：两段弧（24×40）。 */
const THREE: [number, number][][] = [
  [[0, 10], [14, 0], [22, 8], [14, 18]],
  [[14, 18], [24, 28], [10, 40]],
];
/** 数字 0：一圈（24×40）。 */
const ZERO: [number, number][][] = [
  [[12, 0], [4, 8], [2, 20], [6, 34], [12, 40], [20, 32], [22, 18], [18, 6], [12, 0]],
];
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

/** 点选手写 30（两个字写得分开，点得到它们），再用修改浮层补上 sin。 */
async function writeSin30(page: Page): Promise<void> {
  await write(page, [
    ...THREE.map((pts) => place(pts, 1.2, 100, 150)),
    ...ZERO.map((pts) => place(pts, 1.2, 150, 150)),
  ]);
  await waitRecognized(page);

  await useTool(page, 'select');
  await page.mouse.click(115, 172);
  await expect(page.locator('#edit-pop')).toBeVisible();
  await page.click('#edit-pop .edit-modes button[data-action="before"]');
  await page.click('#edit-pop .edit-key[data-symbol="sin"]');
  await expect(page.locator('#edit-pop')).toBeHidden();
}

test('三角函数旁的按钮切换弧度与角度：sin 30 弧度制是 -0.988，角度制是 0.5', async ({ page }) => {
  await page.goto('/');
  await writeSin30(page);
  await page.click('#btn-settings');
  const title = page.locator('#settings-panel .detail-title');
  const toggle = page.locator('.trig-toggle');

  // 默认按弧度：sin(30 弧度)
  await expect(toggle).toHaveCount(1);
  await expect(toggle).toHaveText('弧度');
  await expect(title).toContainText('sin 30 = -0.988031624093');

  // 点函数旁的按钮：这一行换成角度制，sin 30° = 0.5
  await toggle.click();
  await expect(toggle).toHaveText('角度');
  await expect(toggle).toHaveAttribute('data-unit', 'deg');
  await expect(title).toContainText('sin 30 = 0.5');

  // 再点一下切回弧度
  await toggle.click();
  await expect(toggle).toHaveText('弧度');
  await expect(title).toContainText('sin 30 = -0.988031624093');
});

test('解三角方程，解出来的角跟着单位走：cos x = 0 是 π/2 或 90°', async ({ page }) => {
  await page.goto('/');
  // x = 0
  await write(page, [
    ...xMark(60, 180),
    ...equals(100, 195),
    ...ZERO.map((pts) => place(pts, 1, 150, 152)),
  ]);
  await waitRecognized(page);

  // 在 x 前面补上 cos：cos x = 0
  await useTool(page, 'select');
  await page.mouse.click(70, 195);
  await expect(page.locator('#edit-pop')).toBeVisible();
  await page.click('#edit-pop .edit-modes button[data-action="before"]');
  await page.click('#edit-pop .edit-key[data-symbol="cos"]');
  await expect(page.locator('#edit-pop')).toBeHidden();

  await page.click('#btn-settings');
  const title = page.locator('#settings-panel .detail-title');
  const toggle = page.locator('.trig-toggle');

  // 弧度制写 π 的分数
  await expect(toggle).toHaveCount(1);
  await expect(title).toContainText('x=π/2');

  // 换角度制：写度数
  await toggle.click();
  await expect(title).toContainText('x=90°');
  await expect(toggle).toHaveText('角度');
});

test('明写度号时永远是角度：sin 30° 切到弧度制也是 0.5', async ({ page }) => {
  await page.goto('/');
  await writeSin30(page);

  // 选中末尾的 0，在它后面补一个度号：sin 30°
  await page.mouse.click(165, 172);
  await expect(page.locator('#edit-pop')).toBeVisible();
  await page.click('#edit-pop .edit-modes button[data-action="after"]');
  await page.click('#edit-pop .edit-key[data-symbol="°"]');
  await expect(page.locator('#edit-pop')).toBeHidden();

  await page.click('#btn-settings');
  const title = page.locator('#settings-panel .detail-title');
  const toggle = page.locator('.trig-toggle');
  await expect(title).toContainText('sin 30 ° = 0.5');

  // 切到角度制也还是 0.5：度号没被再换一次
  await toggle.click();
  await expect(toggle).toHaveText('角度');
  await expect(title).toContainText('sin 30 ° = 0.5');
});
