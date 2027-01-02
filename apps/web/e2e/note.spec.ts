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
const minus = (x: number, y: number): [number, number][][] => [[[x, y], [x + 24, y]]];

type NoteDebug = {
  marks: { id: string; kind: string; text: string }[];
  copies: { id: string; markId: string; text: string; x: number; y: number; w: number; h: number; attached: boolean }[];
  pending: boolean;
  selected: { kind: string; id: string } | null;
};

async function notesOf(page: Page): Promise<NoteDebug> {
  return JSON.parse(await page.locator('#app').getAttribute('data-notes') ?? '{}') as NoteDebug;
}

async function resultRect(page: Page, text: string) {
  const results = await page.evaluate(() =>
    JSON.parse(document.querySelector<HTMLElement>('#app')!.dataset.results ?? '[]') as
      { text: string; x: number; y: number; w: number; h: number }[],
  );
  const hit = results.find((r) => r.text === text);
  expect(hit).toBeTruthy();
  return hit!;
}

async function circleResult(page: Page, text: string): Promise<void> {
  const canvas = (await page.locator('#ink').boundingBox())!;
  const r = await resultRect(page, text);
  const rx = canvas.x + r.x;
  const ry = canvas.y + r.y;
  await drag(page, rx - 12, ry - 10, rx + r.w + 12, ry + r.h + 10);
  await expect(page.locator('#status-text')).toContainText(`已选中「${text}」`);
}

async function placeCopy(page: Page, text: string, toX: number, toY: number): Promise<void> {
  const canvas = (await page.locator('#ink').boundingBox())!;
  await circleResult(page, text);
  await drag(page, canvas.x + 250, canvas.y + 300, canvas.x + toX, canvas.y + toY);
  await expect(page.locator('#status-text')).toContainText(`已把「${text}」放到箭头处`);
}

/** 把「重做」钉到 dock 上：它默认不置顶，得从工具柜里拿出来。 */
async function pinRedo(page: Page): Promise<void> {
  await page.click('#btn-toolbox');
  await page.click('#toolbox-grid .toolbox-tile[data-block="redo"] .pin-btn');
  await page.click('#btn-toolbox-close');
}

test('圈分式的结果再画箭头：副本单独画出来，不参与计算也不消失', async ({ page }) => {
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

  await useNoteMode(page);
  await placeCopy(page, '0.75', 110, 360);
  await expect.poll(async () => (await notesOf(page)).copies.length).toBe(1);
  const notes = await notesOf(page);
  expect(notes.copies[0]!.text).toBe('0.75');
  // 有结构的行不挂副本：不参与计算，单独画着
  expect(notes.copies[0]!.attached).toBe(false);

  await page.click('#btn-settings');
  const detail = page.locator('#settings-panel .detail-body');
  await expect(detail).toContainText('3/4 = 0.75');
  // 副本还在，没有消失
  expect((await notesOf(page)).copies.length).toBe(1);
});

test('圈方程组的解再画箭头：副本单独画着，旁边能算的式子不受影响', async ({ page }) => {
  await page.goto('/');
  await write(page, [
    ...xMark(60, 180), ...plus(100, 200), ...yMark(140, 180), ...equals(180, 195), ...three(220, 180),
  ]);
  await write(page, [
    ...xMark(60, 280), ...minus(100, 300), ...yMark(135, 280), ...equals(175, 295), one(215, 280),
  ]);
  await waitRecognized(page);

  await useRegionMode(page);
  await page.mouse.move(30, 150);
  await page.mouse.down();
  await page.mouse.move(390, 400, { steps: 8 });
  await page.mouse.up();
  await waitRecognized(page);

  await useNoteMode(page);
  await placeCopy(page, 'x=2,y=1', 70, 480);
  await expect.poll(async () => (await notesOf(page)).copies.length).toBe(1);
  const notes = await notesOf(page);
  expect(notes.copies[0]!.text).toBe('x=2,y=1');
  // 带等号的解切不成能参与计算的记号：单独画着，不挂到行上
  expect(notes.copies[0]!.attached).toBe(false);

  // 旁边另写一个 1 + 1：照常算成 2，不被副本带坏
  await useTool(page, 'pen');
  await write(page, [one(60, 540), ...plus(100, 560), one(150, 540)]);
  await waitRecognized(page);

  await page.click('#btn-settings');
  const rows = page.locator('#settings-panel .detail-row');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(1)).toContainText('x=2,y=1');
  await expect(rows.nth(2)).toContainText('1 + 1 = 2');
  expect((await notesOf(page)).copies.length).toBe(1);
});

test('把被圈的那一行擦掉：圈和副本都跟着没了', async ({ page }) => {
  await page.goto('/');
  await write(page, [one(120, 180), ...plus(150, 210), one(200, 180)]);
  await waitRecognized(page);

  await useNoteMode(page);
  await placeCopy(page, '2', 110, 340);
  await expect.poll(async () => (await notesOf(page)).copies.length).toBe(1);

  await useTool(page, 'eraser');
  for (const y of [190, 210, 230]) {
    await page.mouse.move(100, y);
    await page.mouse.down();
    await page.mouse.move(230, y, { steps: 8 });
    await page.mouse.up();
  }
  await waitRecognized(page);

  await expect.poll(async () => (await notesOf(page)).marks.length).toBe(0);
  await expect.poll(async () => (await notesOf(page)).copies.length).toBe(0);
});

test('撤销/重做注释：圈与副本按顺序回来、回去', async ({ page }) => {
  await page.goto('/');
  await write(page, [one(120, 180), ...plus(150, 210), one(200, 180)]);
  await waitRecognized(page);
  await pinRedo(page);
  const undo = page.locator('#dock-pinned .tool[data-block="undo"]');
  const redo = page.locator('#dock-pinned .tool[data-block="redo"]');

  await useNoteMode(page);
  await placeCopy(page, '2', 110, 340);
  await expect.poll(async () => (await notesOf(page)).copies.length).toBe(1);

  // 撤销副本、再撤销圈选
  await undo.click();
  await expect.poll(async () => (await notesOf(page)).copies.length).toBe(0);
  await expect.poll(async () => (await notesOf(page)).marks.length).toBe(1);
  await undo.click();
  await expect.poll(async () => (await notesOf(page)).marks.length).toBe(0);

  // 重做圈选、再重做副本
  await redo.click();
  await expect.poll(async () => (await notesOf(page)).marks.length).toBe(1);
  await redo.click();
  await expect.poll(async () => (await notesOf(page)).copies.length).toBe(1);
});

test('点副本弹出删除，删掉后可以撤销', async ({ page }) => {
  await page.goto('/');
  await write(page, [one(120, 180), ...plus(150, 210), one(200, 180)]);
  await waitRecognized(page);
  await pinRedo(page);

  await useNoteMode(page);
  await placeCopy(page, '2', 110, 340);
  await expect.poll(async () => (await notesOf(page)).copies.length).toBe(1);
  const copy = (await notesOf(page)).copies[0]!;

  const canvas = (await page.locator('#ink').boundingBox())!;
  await page.mouse.click(canvas.x + copy.x + copy.w / 2, canvas.y + copy.y + copy.h / 2);
  await expect(page.locator('.action-chip [data-action="delete"]')).toBeVisible();
  expect((await notesOf(page)).selected?.kind).toBe('copy');

  await page.click('.action-chip [data-action="delete"]');
  await expect.poll(async () => (await notesOf(page)).copies.length).toBe(0);
  await expect.poll(async () => (await notesOf(page)).marks.length).toBe(1);

  await page.locator('#dock-pinned .tool[data-block="undo"]').click();
  await expect.poll(async () => (await notesOf(page)).copies.length).toBe(1);
});

test('画箭头前点一下空白：取消选中的结果，不生成副本', async ({ page }) => {
  await page.goto('/');
  await write(page, [one(120, 180), ...plus(150, 210), one(200, 180)]);
  await waitRecognized(page);

  await useNoteMode(page);
  const canvas = (await page.locator('#ink').boundingBox())!;
  await expect(page.locator('.mode-hint')).toContainText('圈住一个结果');
  await circleResult(page, '2');
  expect((await notesOf(page)).pending).toBe(true);
  await expect(page.locator('.mode-hint')).toContainText('在空白处画一条箭头');

  // 点一下空白：取消待画的箭头
  await page.mouse.click(canvas.x + 350, canvas.y + 640);
  await expect.poll(async () => (await notesOf(page)).pending).toBe(false);
  await expect(page.locator('.mode-hint')).toContainText('圈住一个结果');

  // 再拖一条：这是下一次圈选，不是箭头，不该生成副本
  await drag(page, canvas.x + 250, canvas.y + 300, canvas.x + 110, canvas.y + 340);
  expect((await notesOf(page)).copies.length).toBe(0);
});

/** 切到框选模式：没置顶，从工具柜里切过去。 */
async function useRegionMode(page: Page): Promise<void> {
  await page.click('#btn-toolbox');
  await page.click('#toolbox-grid .toolbox-tile[data-block="region"] .toolbox-open');
  await page.click('.block-window .mode-btn.block-use');
  await page.click('#btn-toolbox-close');
  await expect(page.locator('#status-text')).toContainText('拖一个框');
}

test('清空注释：标记与副本一起清掉，可以撤销', async ({ page }) => {
  await page.goto('/');
  await write(page, [one(120, 180), ...plus(150, 210), one(200, 180)]);
  await waitRecognized(page);
  await pinRedo(page);

  await useNoteMode(page);
  await placeCopy(page, '2', 110, 340);
  await expect.poll(async () => (await notesOf(page)).copies.length).toBe(1);

  await page.click('#btn-toolbox');
  await page.click('#toolbox-grid .toolbox-tile[data-block="note"] .toolbox-open');
  await page.click('.block-window .mode-btn:has-text("清空注释")');
  await page.click('.block-window .block-head .pin-btn[aria-label="关闭"]');
  await page.click('#btn-toolbox-close');
  await expect.poll(async () => (await notesOf(page)).marks.length).toBe(0);
  await expect.poll(async () => (await notesOf(page)).copies.length).toBe(0);

  await page.locator('#dock-pinned .tool[data-block="undo"]').click();
  await expect.poll(async () => (await notesOf(page)).marks.length).toBe(1);
  await expect.poll(async () => (await notesOf(page)).copies.length).toBe(1);
});
