import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // E2E 用 Playwright 跑，不归 vitest 管
    exclude: ['e2e/**', 'node_modules/**', 'dist/**'],
  },
});
