import { expect, test, type Page } from '@playwright/test';
import { useTool, waitFrame, waitRecognized, waitRecognizing, withoutGuide, withoutVlm } from './support';

test.beforeEach(async ({ page }) => {
  await withoutVlm(page);
  await withoutGuide(page);
});

/**
 * 点选工具：点一下规整后的符号就能改。
 *
 * 这些用例依赖真实的端侧识别（`models/out` 里有模型时才会通过）。
 */

/** 数字 1：一条竖线。 */
const one = (x: number, y: number, h = 60): [number, number][] => [[x, y], [x + 1, y + h / 2], [x, y + h]];
/** 加号：横 + 竖，中心在 (x + 11, y)。 */
const plus = (x: number, y: number): [number, number][] => [
  [x, y], [x + 22, y],
  [x + 11, y - 11], [x + 11, y + 11],
];

async function write(page: Page, strokes: [number, number][][]): Promise<void> {
  for (const points of strokes) {
    await page.mouse.move(points[0]![0], points[0]![1]);
    await page.mouse.down();
    for (const [x, y] of points.slice(1)) await page.mouse.move(x, y, { steps: 4 });
    await page.mouse.up();
  }
}

/** 写完等识别完成，打开设置面板看识别详情。 */
async function details(page: Page): Promise<void> {
  await page.click('#btn-settings');
  await expect(page.locator('#settings-panel')).toBeVisible();
}

/** 用点选工具点一下纸面上的某个位置，再关掉可能挡住的设置面板。 */
async function tapWithSelect(page: Page, x: number, y: number): Promise<void> {
  await page.mouse.click(x, y);
  await expect(page.locator('#edit-pop')).toBeVisible();
}

/**
 * 画布上一段范围里，墨迹分成几段（每段给起止 x，画布内坐标）。
 *
 * 用来判断两个符号有没有粘在一起：各自分段就是没重叠。
 */
async function inkRuns(page: Page, x0: number, x1: number, y0: number, y1: number): Promise<[number, number][]> {
  return page.evaluate(([x0, x1, y0, y1]) => {
    const c = document.querySelector('#ink') as HTMLCanvasElement;
    const dpr = window.devicePixelRatio || 1;
    const top = Math.round(y0 * dpr);
    const bottom = Math.min(c.height, Math.round(y1 * dpr));
    const from = Math.max(0, Math.round(x0 * dpr));
    const to = Math.min(c.width, Math.round(x1 * dpr));
    const d = c.getContext('2d')!.getImageData(0, top, c.width, bottom - top).data;
    const runs: [number, number][] = [];
    let start = -1;
    for (let x = from; x < to; x++) {
      let ink = false;
      for (let y = 0; y < bottom - top; y++) {
        if (d[(y * c.width + x) * 4 + 3]! > 10) { ink = true; break; }
      }
      if (ink && start < 0) start = x;
      if (!ink && start >= 0) { runs.push([start / dpr, (x - 1) / dpr]); start = -1; }
    }
    if (start >= 0) runs.push([start / dpr, (to - 1) / dpr]);
    return runs;
  }, [x0, x1, y0, y1]);
}

test('点一下规整后的符号，把它改成别的符号', async ({ page }) => {
  await page.goto('/');
  await write(page, [one(60, 180), plus(110, 210), one(170, 180)]);
  await waitRecognized(page);

  await useTool(page, 'select');
  await tapWithSelect(page, 121, 210);
  await expect(page.locator('#edit-pop .edit-key')).toHaveCount(22);

  await page.click('#edit-pop .edit-key[data-symbol="×"]');
  await expect(page.locator('#edit-pop')).toBeHidden();

  await details(page);
  await expect(page.locator('#settings-panel .detail-title')).toContainText('1 × 1');
  await expect(page.locator('#settings-panel .detail-edited')).toBeVisible();
});

test('删掉一个识别错的符号', async ({ page }) => {
  await page.goto('/');
  await write(page, [one(60, 180), plus(110, 210), one(170, 180)]);
  await waitRecognized(page);

  await useTool(page, 'select');
  await tapWithSelect(page, 121, 210);
  await page.click('#edit-pop .edit-delete');
  await expect(page.locator('#edit-pop')).toBeHidden();

  await details(page);
  await expect(page.locator('#settings-panel .detail-title')).toContainText('11');
});

test('给漏掉的括号补上：前面加一个、后面加一个', async ({ page }) => {
  await page.goto('/');
  await write(page, [one(100, 180)]);
  await waitRecognized(page);

  await useTool(page, 'select');
  await tapWithSelect(page, 100, 210);
  await page.click('#edit-pop .edit-modes button[data-action="before"]');
  await page.click('#edit-pop .edit-key[data-symbol="("]');
  await expect(page.locator('#edit-pop')).toBeHidden();

  // 插入的符号排在左边，原来的 1 位置不动
  await tapWithSelect(page, 100, 210);
  await page.click('#edit-pop .edit-modes button[data-action="after"]');
  await page.click('#edit-pop .edit-key[data-symbol=")"]');

  await details(page);
  await expect(page.locator('#settings-panel .detail-title')).toContainText('( 1 )');

  // 三个符号各自成段：插入的括号按整行字号画在 1 的两侧，不能粘在 1 身上。
  // 画布顶边在页面 y=50 处（顶栏占位），量墨迹要用画布内坐标。
  const runs = await inkRuns(page, 40, 146, 120, 200);
  expect(runs).toHaveLength(3);
  for (let i = 1; i < runs.length; i++) {
    expect(runs[i]![0] - runs[i - 1]![1]).toBeGreaterThanOrEqual(2);
  }
});

test('修改浮层与工具浮层互斥：同时最多一层', async ({ page }) => {
  await page.goto('/');
  await write(page, [one(60, 180), plus(110, 210), one(170, 180)]);
  await waitRecognized(page);

  await useTool(page, 'select');
  await tapWithSelect(page, 121, 210);

  // 修改浮层开着时点工具的小三角：工具浮层出来，修改浮层要让位
  await page.click('#dock-pinned .dock-item:has(.tool[data-block="pen"]) .tool-mark');
  await expect(page.locator('#tool-pop')).toBeVisible();
  await expect(page.locator('#edit-pop')).toBeHidden();

  // 反过来：工具浮层开着时点符号，工具浮层要让位
  await tapWithSelect(page, 121, 210);
  await expect(page.locator('#tool-pop')).toBeHidden();
});

test('点工具条的留白或撤销，修改浮层也消失', async ({ page }) => {
  await page.goto('/');
  await write(page, [one(60, 180), plus(110, 210), one(170, 180)]);
  await waitRecognized(page);

  await useTool(page, 'select');
  await tapWithSelect(page, 121, 210);

  const bar = (await page.locator('#toolbar').boundingBox())!;
  await page.mouse.click(bar.x + 2, bar.y + bar.height / 2);
  await expect(page.locator('#edit-pop')).toBeHidden();

  // 撤销会改掉这一行的笔迹，浮层里的标题不能留着过期
  await tapWithSelect(page, 121, 210);
  await page.click('#dock-pinned .tool[data-block="undo"]');
  await expect(page.locator('#edit-pop')).toBeHidden();
});

test('长减号规整后盖住原来那么长', async ({ page }) => {
  await page.goto('/');
  await write(page, [one(60, 180), [[110, 210], [170, 210]], one(190, 180)]);
  await waitRecognized(page);

  // 减号写在页面 y=210（画布内 y=160），x 110–170
  // 扫描区右边界取 176：减号原墨迹到 170、规整后的字形墨迹不超出 172，
  // 而第二个「1」的字形左缘最坏约 180.6（贴着 182 偶尔会扫进来变成 2 段），
  // 两边各留一点余量
  const runs = await inkRuns(page, 100, 176, 145, 175);
  expect(runs).toHaveLength(1);
  expect(runs[0]![1] - runs[0]![0]).toBeGreaterThanOrEqual(54);
});

test('浮层放到上方时也不盖住同一行更高的符号', async ({ page }) => {
  await page.goto('/');
  // 写在纸面下半部分：浮层只能放到上方。1 比加号高，浮层底边要在整行顶边之上
  await write(page, [one(60, 500), plus(110, 530), one(170, 500)]);
  await waitRecognized(page);

  await useTool(page, 'select');
  await tapWithSelect(page, 121, 530);

  const pop = (await page.locator('#edit-pop').boundingBox())!;
  expect(pop.y + pop.height).toBeLessThanOrEqual(500);
});

test('横屏矮视口下修改浮层完整留在屏幕内', async ({ page }) => {
  await page.setViewportSize({ width: 740, height: 360 });
  await page.goto('/');
  await write(page, [one(60, 100), plus(110, 130), one(170, 100)]);
  await waitRecognized(page);

  await useTool(page, 'select');
  await tapWithSelect(page, 121, 130);

  const pop = (await page.locator('#edit-pop').boundingBox())!;
  const bar = (await page.locator('#toolbar').boundingBox())!;
  expect(pop.x).toBeGreaterThanOrEqual(0);
  expect(pop.y).toBeGreaterThanOrEqual(0);
  expect(pop.x + pop.width).toBeLessThanOrEqual(740);
  // 整层都在工具条上方：工具的小三角不能被盖住
  expect(pop.y + pop.height).toBeLessThanOrEqual(bar.y);
  await expect(page.locator('#edit-pop .edit-key')).toHaveCount(22);
});

test('小屏上修改浮层不压到工具条，按键够大', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  await write(page, [one(60, 330), plus(110, 360), one(170, 330)]);
  await waitRecognized(page);

  await useTool(page, 'select');
  await tapWithSelect(page, 121, 360);

  const pop = (await page.locator('#edit-pop').boundingBox())!;
  const bar = (await page.locator('#toolbar').boundingBox())!;
  expect(pop.x).toBeGreaterThanOrEqual(0);
  expect(pop.x + pop.width).toBeLessThanOrEqual(320);
  expect(pop.y + pop.height).toBeLessThanOrEqual(bar.y);

  const key = (await page.locator('#edit-pop .edit-key').first().boundingBox())!;
  expect(key.width).toBeGreaterThanOrEqual(40);
  expect(key.height).toBeGreaterThanOrEqual(44);
});

test('手动修改在重新识别之后仍然保留', async ({ page }) => {
  await page.goto('/');
  await write(page, [one(60, 180), plus(110, 210), one(170, 180)]);
  await waitRecognized(page);

  await useTool(page, 'select');
  await tapWithSelect(page, 121, 210);
  await page.click('#edit-pop .edit-key[data-symbol="×"]');

  // 在下面另起一行写一笔：整页重新识别，第一行的修改要还在
  await page.click('.tool[data-block="pen"]');
  await write(page, [[[80, 420], [160, 420]]]);
  await waitRecognizing(page);
  await waitRecognized(page);

  await details(page);
  await expect(page.locator('#settings-panel .detail-title').first()).toContainText('1 × 1');
});

test('点修改浮层外面，浮层立刻消失', async ({ page }) => {
  await page.goto('/');
  await write(page, [one(60, 180), plus(110, 210), one(170, 180)]);
  await waitRecognized(page);

  await useTool(page, 'select');
  await tapWithSelect(page, 121, 210);
  await page.mouse.click(40, 120);
  await expect(page.locator('#edit-pop')).toBeHidden();
});

test('覆盖原位：规整后的符号贴合原来写的位置', async ({ page }) => {
  await page.goto('/');
  await write(page, [one(60, 180), plus(110, 210), one(170, 180)]);
  await waitRecognized(page);
  // 纸面是下一帧才画的：等这一帧画完再量，不然量到的是识别前的旧画面
  await waitFrame(page);

  // 只看式子这一段（结果"= 2"接在右边），量规整后墨迹的包围盒
  const ink = await page.evaluate(() => {
    const c = document.querySelector('#ink') as HTMLCanvasElement;
    const dpr = window.devicePixelRatio || 1;
    const maxX = Math.round(192 * dpr);
    const d = c.getContext('2d')!.getImageData(0, 0, maxX, c.height).data;
    let left = Infinity, top = Infinity, right = -1, bottom = -1;
    for (let y = 0; y < c.height; y++) {
      for (let x = 0; x < maxX; x++) {
        if (d[(y * maxX + x) * 4 + 3]! <= 10) continue;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
    return { left: left / dpr, top: top / dpr, right: right / dpr, bottom: bottom / dpr };
  });

  // 手写笔迹的范围（画布内坐标）：x 60–171，y 130–190。
  // 规整后的墨迹要盖住它；字形比竖线宽时可以探出，但不超过 16 像素。
  expect(ink.left).toBeLessThanOrEqual(63);
  expect(ink.left).toBeGreaterThanOrEqual(44);
  expect(ink.top).toBeGreaterThanOrEqual(128);
  expect(ink.top).toBeLessThanOrEqual(133);
  expect(ink.right).toBeGreaterThanOrEqual(168);
  expect(ink.right).toBeLessThanOrEqual(187);
  expect(ink.bottom).toBeGreaterThanOrEqual(187);
  expect(ink.bottom).toBeLessThanOrEqual(193);
});
