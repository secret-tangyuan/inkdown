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

const one = (x: number, y: number, h = 60): [number, number][] => [[x, y], [x + 1, y + h / 2], [x, y + h]];
const plus = (x: number, y: number): [number, number][][] => [
  [[x, y], [x + 24, y]],
  [[x + 12, y - 18], [x + 12, y + 18]],
];

/** 切到注释模式：没置顶，从工具柜里切过去。 */
async function useNoteMode(page: Page): Promise<void> {
  await page.click('#btn-toolbox');
  await page.click('#toolbox-grid .toolbox-tile[data-block="note"] .toolbox-open');
  await page.click('.block-window .mode-btn.block-use');
  await page.click('#btn-toolbox-close');
  await expect(page.locator('#status-text')).toContainText('圈或划线');
}

/** 鼠标拖一条线（注释手势）。 */
async function drag(page: Page, x0: number, y0: number, x1: number, y1: number): Promise<void> {
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x1, y1, { steps: 8 });
  await page.mouse.up();
}

test('圈住答案再画箭头：箭头处放一份结果，和旁边的式子一起算', async ({ page }) => {
  await page.goto('/');
  // 1 + 1，结果 2 画在行尾右边
  await write(page, [one(120, 180), ...plus(150, 210), one(200, 180)]);
  await waitRecognized(page);

  // 结果的位置（世界坐标）由应用写在 #app 的 data-results 上；页面坐标要加上画布顶边
  const canvas = (await page.locator('#ink').boundingBox())!;
  const results = await page.evaluate(() =>
    JSON.parse(document.querySelector<HTMLElement>('#app')!.dataset.results ?? '[]') as
      { text: string; x: number; y: number; w: number; h: number }[],
  );
  const result = results.find((r) => r.text === '2');
  expect(result).toBeTruthy();
  const rx = canvas.x + result!.x;
  const ry = canvas.y + result!.y;

  await useNoteMode(page);
  // 圈一下结果
  await drag(page, rx - 12, ry - 10, rx + result!.w + 12, ry + result!.h + 10);
  await expect(page.locator('#status-text')).toContainText('已选中「2」');

  // 画个箭头到下面空白处（世界坐标 110, 340）
  const targetX = canvas.x + 110;
  const targetY = canvas.y + 340;
  await drag(page, canvas.x + 250, canvas.y + 300, targetX, targetY);
  await expect(page.locator('#status-text')).toContainText('已把「2」放到箭头处');

  // 在副本右边写 + 1：副本的 2 和手写的 + 1 一起算成 3
  // （世界坐标 y 340 是副本基线，页面坐标要加画布顶边）
  await useTool(page, 'pen');
  await write(page, [
    ...plus(canvas.x + 165, canvas.y + 330),
    one(canvas.x + 210, canvas.y + 300),
  ]);
  await waitRecognized(page);

  await page.click('#btn-settings');
  const rows = page.locator('#settings-panel .detail-row');
  await expect(rows.nth(1)).toContainText('2 + 1 = 3');
});
