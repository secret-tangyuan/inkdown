import { defineConfig, type Plugin } from 'vite';
import { fileURLToPath, URL } from 'node:url';
import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const repoRoot = r('../../');

/** 把识别模型与推理运行时拷进 public，开发与构建共用一套静态资源路径。 */
function copyAssets(): Plugin {
  return {
    name: 'inkmath-copy-assets',
    buildStart() {
      const publicDir = r('./public');

      const modelSrc = join(repoRoot, 'models', 'out');
      const modelDst = join(publicDir, 'models');
      mkdirSync(modelDst, { recursive: true });
      if (existsSync(modelSrc)) {
        for (const name of ['symbols.onnx', 'symbols.vocab.json']) {
          const src = join(modelSrc, name);
          if (existsSync(src)) cpSync(src, join(modelDst, name));
        }
      }

      const ortSrc = join(repoRoot, 'node_modules', 'onnxruntime-web', 'dist');
      const ortDst = join(publicDir, 'ort');
      mkdirSync(ortDst, { recursive: true });
      if (existsSync(ortSrc)) {
        for (const name of readdirSync(ortSrc)) {
          if (name.endsWith('.wasm') || name.endsWith('.mjs')) {
            cpSync(join(ortSrc, name), join(ortDst, name));
          }
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [copyAssets()],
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
