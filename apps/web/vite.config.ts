import { defineConfig } from 'vite';
import { fileURLToPath, URL } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  server: { host: true, port: 5173 },
  resolve: {
    alias: {
      '@inkmath/core': r('../../packages/core/src/index.ts'),
      '@inkmath/ink': r('../../packages/ink/src/index.ts'),
      '@inkmath/recognizer': r('../../packages/recognizer/src/index.ts'),
    },
  },
  build: { target: 'es2022' },
});
