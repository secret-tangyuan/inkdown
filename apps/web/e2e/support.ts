import type { Page } from '@playwright/test';

/**
 * 让多模态复核不可用。
 *
 * E2E 不该依赖本机是否起着推理服务：服务在跑时，级联会用多模态的转写覆盖端侧结果；
 * 服务不在时则交出端侧结果并说明"复核未生效"。两种情况结果不同，用例就会时过时挂。
 * 这里统一按"服务不在"来跑，端侧识别链路是确定的。
 *
 * 只拦推理请求，不拦模块本身：拦掉模块会让多模态后端创建失败，连累整条识别链路。
 */
export async function withoutVlm(page: Page): Promise<void> {
  await page.route(/chat\/completions/, (route) => route.abort());
}

/**
 * 跳过初次引导。
 *
 * 第一次打开应用会自己弹出引导，那层幕布盖住纸面，
 * 写不了东西 —— E2E 测的是功能，不是引导。
 * 这里在页面加载前就把"看过"记上，引导不会自己冒出来。
 */
export async function withoutGuide(page: Page): Promise<void> {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('inkdown.guide.v1', '1');
    } catch {
      // 隐私模式下写不了：引导会照常弹出，用例自己看着办
    }
  });
}

/**
 * 切到某个工具。
 *
 * dock 默认只留置顶的工具，没置顶的（点选、拖动、框选）不在上面：
 * 先在工具柜里点一下图钉钉上去，再从 dock 点它。
 * 已经置顶的直接点。
 */
export async function useTool(page: Page, block: string): Promise<void> {
  const inDock = page.locator(`#dock-pinned .tool[data-block="${block}"]`);
  if ((await inDock.count()) === 0) {
    await page.click('#btn-toolbox');
    await page.click(`#toolbox-grid .toolbox-tile[data-block="${block}"] .pin-btn`);
    await page.click('#btn-toolbox-close');
  }
  await inDock.click();
}

/** 等识别开始：状态条进入"识别中"。 */
export async function waitRecognizing(page: Page): Promise<void> {
  await page.waitForFunction(
    () => document.querySelector<HTMLElement>('#status')?.dataset.state === 'busy',
    undefined,
    { timeout: 90_000 },
  );
}

/**
 * 等识别跑完：状态从"识别中"变成完成、失败或带说明的完成。
 *
 * 固定等几秒不可靠：整套用例连跑时端侧模型加载要几秒，
 * 等短了会在识别完成前就去点纸面，那时还没有规整结果。
 */
export async function waitRecognized(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const state = document.querySelector<HTMLElement>('#status')?.dataset.state;
      return !!state && state !== 'busy';
    },
    undefined,
    // 端侧模型几十兆，用例并发跑时加载要等更久
    { timeout: 90_000 },
  );
}
