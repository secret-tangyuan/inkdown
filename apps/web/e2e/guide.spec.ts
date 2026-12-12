import { expect, test } from '@playwright/test';
import { withoutVlm } from './support';

test.beforeEach(async ({ page }) => {
  await withoutVlm(page);
});

test('第一次打开会有引导，走一遍能看完', async ({ page }) => {
  await page.goto('/');
  const card = page.locator('.guide-card');
  // 引导要等启动画面走了才出来
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.guide-title')).toContainText('写下来');
  // 被点亮的地方有一圈亮洞，其余压暗
  await expect(page.locator('.guide-hole')).toBeVisible();
  // 左上角有退出
  await expect(page.locator('.guide-exit')).toBeVisible();

  await page.click('.guide-next');
  await expect(page.locator('.guide-counter')).toContainText('第 2 步');

  await page.click('.guide-next');
  await page.click('.guide-next');
  await expect(page.locator('.guide-counter')).toContainText('第 4 步');

  await page.click('.guide-next');
  await expect(card).toBeHidden();
});

test('引导可以从左上角退出，顶栏的问号能再叫回来', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.guide-card')).toBeVisible({ timeout: 30_000 });
  await page.click('.guide-exit');
  await expect(page.locator('.guide-card')).toBeHidden();

  await page.click('#btn-help');
  await expect(page.locator('.guide-card')).toBeVisible();
  await expect(page.locator('.guide-counter')).toContainText('第 1 步');
});

test('看过之后不再自己弹', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.guide-card')).toBeVisible({ timeout: 30_000 });
  await page.click('.guide-exit');
  await page.reload();
  await page.waitForTimeout(1500);
  await expect(page.locator('.guide-card')).toBeHidden();
});
