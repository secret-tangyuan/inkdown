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

const xMark = (x: number, y: number): [number, number][][] => [
  [[x, y], [x + 20, y + 30]],
  [[x + 20, y], [x, y + 30]],
];
const yMark = (x: number, y: number): [number, number][][] => [
  [[x, y], [x + 9, y + 14], [x + 19, y]],
  [[x + 19, y], [x + 15, y + 18], [x + 6, y + 32]],
];
const equals = (x: number, y: number): [number, number][][] => [
  [[x, y], [x + 26, y]],
  [[x, y + 14], [x + 26, y + 14]],
];

/** 切到函数模式：没置顶，从工具柜里切过去。 */
async function useGraphMode(page: Page): Promise<void> {
  await page.click('#btn-toolbox');
  await page.click('#toolbox-grid .toolbox-tile[data-block="graph"] .toolbox-open');
  await page.click('.block-window .mode-btn.block-use');
  await page.click('#btn-toolbox-close');
  await expect(page.locator('#status-text')).toContainText('画一个十字');
}

/** 拖一条线（函数手势）。 */
async function drag(page: Page, x0: number, y0: number, x1: number, y1: number): Promise<void> {
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x1, y1, { steps: 8 });
  await page.mouse.up();
}

/** 沿着给定折线拖一笔（画曲线用）。 */
async function trace(page: Page, points: [number, number][]): Promise<void> {
  await page.mouse.move(points[0]![0], points[0]![1]);
  await page.mouse.down();
  for (const [x, y] of points.slice(1)) await page.mouse.move(x, y, { steps: 2 });
  await page.mouse.up();
}

interface GraphInfo {
  label: string;
  source: string;
  relation: boolean;
  freehand: boolean;
}

async function graphs(page: Page): Promise<GraphInfo[]> {
  return page.evaluate(() =>
    JSON.parse(document.querySelector<HTMLElement>('#app')!.dataset.graphs ?? '[]') as GraphInfo[],
  );
}

/** 在画布上画一个十字（世界坐标中心 cx, cy），呼出坐标轴模块。 */
async function drawCross(page: Page, canvas: { x: number; y: number }, cx: number, cy: number): Promise<void> {
  // 先横后竖，交点在 (cx, cy)
  await drag(page, canvas.x + cx - 100, canvas.y + cy, canvas.x + cx + 100, canvas.y + cy);
  await drag(page, canvas.x + cx, canvas.y + cy - 100, canvas.x + cx, canvas.y + cy + 100);
  await expect(page.locator('#status-text')).toContainText('坐标轴放好了');
}

test('画十字呼出坐标轴，旁边写 y = x 后画线自动贴合解析式', async ({ page }) => {
  await page.goto('/');
  const canvas = (await page.locator('#ink').boundingBox())!;
  await useGraphMode(page);
  await drawCross(page, canvas, 200, 270);
  expect((await graphs(page))).toHaveLength(1);
  expect((await graphs(page))[0]!.relation).toBe(false);

  // 用笔在坐标轴上方写 y = x
  await useTool(page, 'pen');
  await write(page, [
    ...yMark(canvas.x + 150, canvas.y + 70),
    ...equals(canvas.x + 190, canvas.y + 85),
    ...xMark(canvas.x + 235, canvas.y + 70),
  ]);
  await waitRecognized(page);
  const labeled = (await graphs(page))[0]!;
  expect(labeled.source).toBe('relation');
  expect(labeled.relation).toBe(true);
  expect(labeled.label).toMatch(/y\s*=\s*x/);

  // 切回函数模式，沿着 y = x 画一笔（世界坐标过原点 (200,270) 的斜线）
  await useGraphMode(page);
  await drag(page, canvas.x + 150, canvas.y + 320, canvas.x + 250, canvas.y + 220);
  await expect(page.locator('#status-text')).toContainText('已贴合解析式');
  const snapped = (await graphs(page))[0]!;
  expect(snapped.source).toBe('relation');
  expect(snapped.relation).toBe(true);
});

test('坐标轴里随手画直线会校准成 y = ax + b', async ({ page }) => {
  await page.goto('/');
  const canvas = (await page.locator('#ink').boundingBox())!;
  await useGraphMode(page);
  await drawCross(page, canvas, 200, 260);
  // 过原点的一条斜线：世界坐标 (140, 310) → (260, 210)，斜率 ≈ 100/120
  await drag(page, canvas.x + 140, canvas.y + 310, canvas.x + 260, canvas.y + 210);
  await expect(page.locator('#status-text')).toContainText('已校准成直线');
  const module = (await graphs(page))[0]!;
  expect(module.source).toBe('fit-line');
  expect(module.relation).toBe(true);
  expect(module.label).toMatch(/^y = -?\d+(\.\d+)?x( [+-] \d+(\.\d+)?)?$/);
});

test('看不懂的曲线让用户选二次函数或其他函数，选完可撤销', async ({ page }) => {
  await page.goto('/');
  const canvas = (await page.locator('#ink').boundingBox())!;
  await useGraphMode(page);
  await drawCross(page, canvas, 200, 260);

  // 画一条开口朝上的抛物线弧（世界坐标，过原点附近）
  const arc: [number, number][] = [];
  for (let i = 0; i <= 20; i++) {
    const x = 140 + i * 6; // 140..260
    const worldY = 300 - ((x - 200) * (x - 200)) / 45;
    arc.push([canvas.x + x, canvas.y + worldY]);
  }
  await trace(page, arc);
  await expect(page.locator('.graph-choice')).toBeVisible();
  const quadraticBtn = page.locator('.graph-choice [data-choice="quadratic"]');
  const otherBtn = page.locator('.graph-choice [data-choice="other"]');
  await expect(quadraticBtn).toBeVisible();
  await quadraticBtn.click();
  await expect(page.locator('#status-text')).toContainText('已校准成二次函数');
  const fitted = (await graphs(page))[0]!;
  expect(fitted.source).toBe('fit-quadratic');
  expect(fitted.relation).toBe(true);
  expect(fitted.label).toMatch(/^y = .*x\^2/);

  // 撤销：回到没有曲线的坐标轴
  await page.click('#dock-pinned [data-block="undo"]');
  const undone = (await graphs(page))[0]!;
  expect(undone.relation).toBe(false);
  expect(undone.label).toBe('');

  // 再画一次，这次选「其他函数」：保留原笔迹
  await trace(page, arc);
  await otherBtn.click();
  const kept = (await graphs(page))[0]!;
  expect(kept.source).toBe('free');
  expect(kept.freehand).toBe(true);
  expect(kept.relation).toBe(false);
});
