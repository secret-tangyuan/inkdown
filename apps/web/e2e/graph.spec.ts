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
/** 数字 3：两段弧。 */
const three = (x: number, y: number): [number, number][][] => [
  [[x, y], [x + 14, y - 3], [x + 24, y + 8], [x + 14, y + 18]],
  [[x + 14, y + 18], [x + 24, y + 28], [x + 10, y + 40]],
];

/** 切到函数模式：没置顶，从工具柜里切过去。 */
async function useGraphMode(page: Page): Promise<void> {
  await page.click('#btn-toolbox');
  await page.click('#toolbox-grid .toolbox-tile[data-block="graph"] .toolbox-open');
  await page.click('.block-window .mode-btn.block-use');
  await page.click('#btn-toolbox-close');
  await expect(page.locator('#status-text')).toContainText('画一个十字');
}

/** 把「重做」钉到 dock 上：它默认不置顶，得从工具柜里拿出来。 */
async function pinRedo(page: Page): Promise<void> {
  await page.click('#btn-toolbox');
  await page.click('#toolbox-grid .toolbox-tile[data-block="redo"] .pin-btn');
  await page.click('#btn-toolbox-close');
  await expect(page.locator('#dock-pinned .tool[data-block="redo"]')).toBeVisible();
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
  id: string;
  label: string;
  source: string;
  relation: boolean;
  freehand: boolean;
  x: number;
  y: number;
  bx: number;
  by: number;
  bw: number;
  bh: number;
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
  await expect(page.locator('.action-chip')).toBeVisible();
  const quadraticBtn = page.locator('.action-chip [data-action="quadratic"]');
  const otherBtn = page.locator('.action-chip [data-action="other"]');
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
  await expect(otherBtn).toBeVisible();
  await otherBtn.click();
  const kept = (await graphs(page))[0]!;
  expect(kept.source).toBe('free');
  expect(kept.freehand).toBe(true);
  expect(kept.relation).toBe(false);
});

test('拖动纸面到负坐标后仍能画十字呼出坐标轴', async ({ page }) => {
  await page.goto('/');
  const canvas = (await page.locator('#ink').boundingBox())!;
  // 先用拖动工具把纸面往右下挪：屏幕上的点落到世界坐标的负半轴
  await useTool(page, 'pan');
  await drag(page, canvas.x + 60, canvas.y + 120, canvas.x + 300, canvas.y + 360);
  await useGraphMode(page);
  await drawCross(page, canvas, 200, 250);
  const module = (await graphs(page))[0]!;
  expect(module.bx).toBeLessThan(0);
  expect(module.by).toBeLessThan(0);
  expect(module.x).toBeLessThan(0);
});

test('在坐标轴里画竖直线会校准成 x = ...', async ({ page }) => {
  await page.goto('/');
  const canvas = (await page.locator('#ink').boundingBox())!;
  await useGraphMode(page);
  await drawCross(page, canvas, 200, 260);
  await drag(page, canvas.x + 170, canvas.y + 200, canvas.x + 170, canvas.y + 320);
  await expect(page.locator('#status-text')).toContainText('已校准成直线');
  const module = (await graphs(page))[0]!;
  expect(module.source).toBe('fit-line');
  expect(module.relation).toBe(true);
  expect(module.label).toMatch(/^x = /);
});

test('点一下坐标轴选中，弹出删除；删掉后能撤销、重做', async ({ page }) => {
  await page.goto('/');
  await pinRedo(page);
  const canvas = (await page.locator('#ink').boundingBox())!;
  await useGraphMode(page);
  await drawCross(page, canvas, 200, 260);
  expect(await graphs(page)).toHaveLength(1);

  await page.mouse.click(canvas.x + 200, canvas.y + 260);
  const del = page.locator('.action-chip [data-action="delete"]');
  await expect(del).toBeVisible();
  await del.click();
  await expect.poll(async () => (await graphs(page)).length).toBe(0);

  await page.click('#dock-pinned .tool[data-block="undo"]');
  await expect.poll(async () => (await graphs(page)).length).toBe(1);
  await page.click('#dock-pinned .tool[data-block="redo"]');
  await expect.poll(async () => (await graphs(page)).length).toBe(0);
});

test('解析式绑定后撤掉那一行，手画的线还在', async ({ page }) => {
  await page.goto('/');
  const canvas = (await page.locator('#ink').boundingBox())!;
  await useGraphMode(page);
  await drawCross(page, canvas, 200, 260);
  await drag(page, canvas.x + 140, canvas.y + 310, canvas.x + 260, canvas.y + 210);
  await expect(page.locator('#status-text')).toContainText('已校准成直线');
  const drawn = (await graphs(page))[0]!;
  expect(drawn.source).toBe('fit-line');
  const drawnLabel = drawn.label;

  // 在坐标轴上方写 y = x：解析式绑到模块上，手画的直线存进 own
  await useTool(page, 'pen');
  await write(page, [
    ...yMark(canvas.x + 150, canvas.y + 70),
    ...equals(canvas.x + 190, canvas.y + 85),
    ...xMark(canvas.x + 235, canvas.y + 70),
  ]);
  await waitRecognized(page);
  const bound = (await graphs(page))[0]!;
  expect(bound.source).toBe('relation');
  expect(bound.label).toMatch(/y\s*=\s*x/);

  // 撤销写下的 6 笔（y、=、x 各两笔）：解析式那一行没了，手画的直线回来
  const undo = page.locator('#dock-pinned .tool[data-block="undo"]');
  for (let i = 0; i < 6; i++) await undo.click();
  await expect.poll(() => page.locator('#app').getAttribute('data-strokes')).toBe('0');
  await waitRecognized(page);
  const restored = (await graphs(page))[0]!;
  expect(restored.source).toBe('fit-line');
  expect(restored.relation).toBe(true);
  expect(restored.label).toBe(drawnLabel);
});

test('写在坐标轴旁边的 x = 3 是赋值，不会被当成解析式挂上去', async ({ page }) => {
  await page.goto('/');
  const canvas = (await page.locator('#ink').boundingBox())!;
  await useGraphMode(page);
  await drawCross(page, canvas, 200, 270);

  // 坐标轴上方写 x = 3：这是给变量赋值，不是解析式
  await useTool(page, 'pen');
  await write(page, [
    ...xMark(canvas.x + 150, canvas.y + 70),
    ...equals(canvas.x + 190, canvas.y + 85),
    ...three(canvas.x + 235, canvas.y + 60),
  ]);
  await waitRecognized(page);
  const after = (await graphs(page))[0]!;
  expect(after.source).toBe('');
  expect(after.relation).toBe(false);
  expect(after.label).toBe('');

  // 确认读到的确实是 x = 3 —— 而不是没认出来才没绑上
  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel .detail-title').first()).toContainText(/x\s*=\s*3/);
  await page.click('#btn-settings-close');

  // 下方再写一行 y = x：照常绑到模块上
  await write(page, [
    ...yMark(canvas.x + 150, canvas.y + 400),
    ...equals(canvas.x + 190, canvas.y + 415),
    ...xMark(canvas.x + 235, canvas.y + 400),
  ]);
  await waitRecognized(page);
  const bound = (await graphs(page))[0]!;
  expect(bound.source).toBe('relation');
  expect(bound.label).toMatch(/y\s*=\s*x/);
});
