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
