import { expect, test, type Page } from '@playwright/test';
import { withoutGuide, withoutVlm } from './support';

test.beforeEach(async ({ page }) => {
  await withoutVlm(page);
  await withoutGuide(page);
});

/** 切到几何模式：没置顶，从工具柜里切过去。 */
async function useGeoMode(page: Page): Promise<void> {
  await page.click('#btn-toolbox');
  await page.click('#toolbox-grid .toolbox-tile[data-block="geo"] .toolbox-open');
  await page.click('.block-window .mode-btn.block-use');
  await page.click('#btn-toolbox-close');
  await expect(page.locator('#status-text')).toContainText('点一下放一个点');
}

interface GeoInfo {
  points: number;
  segments: number;
  pointList: [number, number][];
  segmentList: [string, string][];
}

async function geo(page: Page): Promise<GeoInfo> {
  return page.evaluate(() =>
    JSON.parse(document.querySelector<HTMLElement>('#app')!.dataset.geo ?? '{}') as GeoInfo,
  );
}

async function tap(page: Page, x: number, y: number): Promise<void> {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.up();
}

async function drag(page: Page, x0: number, y0: number, x1: number, y1: number): Promise<void> {
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x1, y1, { steps: 8 });
  await page.mouse.up();
}

test('点两个点再拖一条线段；拖到空白处补一个点；撤销撤回上一步', async ({ page }) => {
  await page.goto('/');
  const canvas = (await page.locator('#ink').boundingBox())!;
  await useGeoMode(page);

  // 世界坐标 (120, 200) 与 (260, 200) 各点一下：两个点
  await tap(page, canvas.x + 120, canvas.y + 200);
  await expect(page.locator('#status-text')).toContainText('已放一个点');
  await tap(page, canvas.x + 260, canvas.y + 200);
  let info = await geo(page);
  expect(info.points).toBe(2);
  expect(info.segments).toBe(0);
  expect(info.pointList).toEqual([[120, 200], [260, 200]]);

  // 从第一个点拖到第二个点：连成一条线段
  await drag(page, canvas.x + 120, canvas.y + 200, canvas.x + 260, canvas.y + 200);
  await expect(page.locator('#status-text')).toContainText('已连成线段');
  info = await geo(page);
  expect(info.points).toBe(2);
  expect(info.segments).toBe(1);
  expect(info.segmentList).toEqual([['p-1', 'p-2']]);

  // 从第二个点拖到空白处 (260, 320)：先补一个点，再连一条线段
  await drag(page, canvas.x + 260, canvas.y + 200, canvas.x + 260, canvas.y + 320);
  await expect(page.locator('#status-text')).toContainText('已连成线段');
  info = await geo(page);
  expect(info.points).toBe(3);
  expect(info.segments).toBe(2);
  expect(info.pointList).toContainEqual([260, 320]);

  // 撤销：第二条线段与它补的终点一起撤掉，第一个点和第一条线段还在
  await page.click('#dock-pinned [data-block="undo"]');
  info = await geo(page);
  expect(info.points).toBe(2);
  expect(info.segments).toBe(1);
  expect(info.pointList).toEqual([[120, 200], [260, 200]]);
});

test('同一个点不重复放，两点之间已有的线段不再重复连', async ({ page }) => {
  await page.goto('/');
  const canvas = (await page.locator('#ink').boundingBox())!;
  await useGeoMode(page);

  await tap(page, canvas.x + 150, canvas.y + 220);
  // 点在同一个位置（命中半径内）：不会再放一个点
  await tap(page, canvas.x + 154, canvas.y + 224);
  expect((await geo(page)).points).toBe(1);

  await tap(page, canvas.x + 280, canvas.y + 220);
  expect((await geo(page)).points).toBe(2);
  await drag(page, canvas.x + 150, canvas.y + 220, canvas.x + 280, canvas.y + 220);
  expect((await geo(page)).segments).toBe(1);

  // 反方向再拖一次：已有线段，不重复连
  await drag(page, canvas.x + 280, canvas.y + 220, canvas.x + 150, canvas.y + 220);
  const info = await geo(page);
  expect(info.points).toBe(2);
  expect(info.segments).toBe(1);
  await expect(page.locator('#status-text')).toContainText('已经有线段');
});

test('选中点可以删除；删点连带线段，撤销重做都还回来', async ({ page }) => {
  await page.goto('/');
  const canvas = (await page.locator('#ink').boundingBox())!;
  await useGeoMode(page);
  await tap(page, canvas.x + 120, canvas.y + 200);
  await tap(page, canvas.x + 260, canvas.y + 200);
  await drag(page, canvas.x + 120, canvas.y + 200, canvas.x + 260, canvas.y + 200);
  expect((await geo(page)).segments).toBe(1);

  // 点一下 A：选中并弹出「移动」「删除」
  await tap(page, canvas.x + 120, canvas.y + 200);
  await expect(page.locator('.action-chip')).toBeVisible();
  await expect(page.locator('.action-chip [data-action="move"]')).toBeVisible();
  await page.click('.action-chip [data-action="delete"]');
  let info = await geo(page);
  expect(info.points).toBe(1);
  expect(info.segments).toBe(0);
  expect(info.pointList).toEqual([[260, 200]]);

  // 撤销：点 A 与连在它上面的线段一起回来
  await page.click('#dock-pinned [data-block="undo"]');
  info = await geo(page);
  expect(info.points).toBe(2);
  expect(info.segments).toBe(1);
  expect(info.pointList).toEqual([[120, 200], [260, 200]]);

  // 重做：再删一次
  await page.keyboard.press('Control+y');
  info = await geo(page);
  expect(info.points).toBe(1);
  expect(info.segments).toBe(0);
  expect(info.pointList).toEqual([[260, 200]]);
});

test('移动点后线段跟着走；落点与另一个点重合时退回原位', async ({ page }) => {
  await page.goto('/');
  const canvas = (await page.locator('#ink').boundingBox())!;
  await useGeoMode(page);
  await tap(page, canvas.x + 120, canvas.y + 200);
  await tap(page, canvas.x + 260, canvas.y + 200);
  await drag(page, canvas.x + 120, canvas.y + 200, canvas.x + 260, canvas.y + 200);
  expect((await geo(page)).segments).toBe(1);

  await tap(page, canvas.x + 120, canvas.y + 200);
  await page.click('.action-chip [data-action="move"]');
  await expect(page.locator('.mode-hint')).toContainText('拖动这个点');
  await drag(page, canvas.x + 120, canvas.y + 200, canvas.x + 120, canvas.y + 320);
  let info = await geo(page);
  expect(info.points).toBe(2);
  expect(info.pointList).toEqual([[120, 320], [260, 200]]);
  expect(info.segments).toBe(1);
  expect(info.segmentList).toEqual([['p-1', 'p-2']]);

  // 撤销：点回到原位；重做：回到新位置
  await page.keyboard.press('Control+z');
  expect((await geo(page)).pointList).toEqual([[120, 200], [260, 200]]);
  await page.keyboard.press('Control+y');
  expect((await geo(page)).pointList).toEqual([[120, 320], [260, 200]]);

  // 移动到另一个点上：拒绝并退回原位
  await tap(page, canvas.x + 120, canvas.y + 320);
  await page.click('.action-chip [data-action="move"]');
  await drag(page, canvas.x + 120, canvas.y + 320, canvas.x + 260, canvas.y + 200);
  await expect(page.locator('#status-text')).toContainText('那里已经有另一个点');
  info = await geo(page);
  expect(info.pointList).toEqual([[120, 320], [260, 200]]);
});

test('选中线段可以删除；它补出来的端点一起消失', async ({ page }) => {
  await page.goto('/');
  const canvas = (await page.locator('#ink').boundingBox())!;
  await useGeoMode(page);
  await tap(page, canvas.x + 120, canvas.y + 200);
  await drag(page, canvas.x + 120, canvas.y + 200, canvas.x + 260, canvas.y + 320);
  let info = await geo(page);
  expect(info.points).toBe(2);
  expect(info.segments).toBe(1);

  // 点线段中点：选中线段，只弹「删除」
  await tap(page, canvas.x + 190, canvas.y + 260);
  await expect(page.locator('.action-chip')).toBeVisible();
  await expect(page.locator('.action-chip [data-action="move"]')).toHaveCount(0);
  await page.click('.action-chip [data-action="delete"]');
  info = await geo(page);
  expect(info.points).toBe(1);
  expect(info.segments).toBe(0);
  expect(info.pointList).toEqual([[120, 200]]);

  // 撤销：线段与补出来的端点一起回来
  await page.click('#dock-pinned [data-block="undo"]');
  info = await geo(page);
  expect(info.points).toBe(2);
  expect(info.segments).toBe(1);
  expect(info.pointList).toContainEqual([260, 320]);
});

test('Esc 取消选中、Delete 删选中；清空几何可以撤销', async ({ page }) => {
  await page.goto('/');
  const canvas = (await page.locator('#ink').boundingBox())!;
  await useGeoMode(page);
  await tap(page, canvas.x + 120, canvas.y + 200);
  await tap(page, canvas.x + 260, canvas.y + 200);
  await drag(page, canvas.x + 120, canvas.y + 200, canvas.x + 260, canvas.y + 200);

  // 选中 A 后按 Esc：取消选中，图元留着
  await tap(page, canvas.x + 120, canvas.y + 200);
  await expect(page.locator('.action-chip')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.action-chip')).toBeHidden();
  expect((await geo(page)).points).toBe(2);

  // 再选中 A，按 Delete：删点连带线段
  await tap(page, canvas.x + 120, canvas.y + 200);
  await page.keyboard.press('Delete');
  let info = await geo(page);
  expect(info.points).toBe(1);
  expect(info.segments).toBe(0);

  // 清空几何在几何工具的说明面板里
  await page.click('#btn-toolbox');
  await page.click('#toolbox-grid .toolbox-tile[data-block="geo"] .toolbox-open');
  await page.click('.block-window button:has-text("清空几何")');
  info = await geo(page);
  expect(info.points).toBe(0);
  expect(info.segments).toBe(0);
  await page.click('.block-window button[aria-label="关闭"]');
  await page.click('#btn-toolbox-close');

  // 撤销清空：剩下的点回来
  await page.click('#dock-pinned [data-block="undo"]');
  info = await geo(page);
  expect(info.points).toBe(1);
});
