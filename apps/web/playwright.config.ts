import { defineConfig, devices } from '@playwright/test';

/**
 * 端口可用环境变量 PORT 指定，默认 5173。
 *
 * 主检出已经起着开发服务器时（比如在 worktree 里跑 E2E），不换端口会直接复用
 * 主检出的服务器，量到的是那边的代码。换个端口：PORT=5199 npx playwright test
 */
const port = Number(process.env.PORT ?? 5173);
const baseURL = `http://localhost:${port}`;

export default defineConfig({
  testDir: './e2e',
  // 端侧模型几十兆，用例并发跑时加载与识别要等更久
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  reporter: [['list']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    // 复用系统已安装的 Chrome，不单独下载 Playwright 浏览器
    channel: 'chrome',
  },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'], channel: 'chrome' } },
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    // strictPort：端口被占就报错退出，不要悄悄换到下一个端口
    command: `npm run dev -- --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
