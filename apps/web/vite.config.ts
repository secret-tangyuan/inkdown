import { defineConfig, type Plugin } from 'vite';
import { fileURLToPath, URL } from 'node:url';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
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

      // onnxruntime 运行时随包发布在 packages/recognizer/assets/ort，
      // 这里不再重复拷贝
    },
    closeBundle() {
      // 评测集只服务于 tools/audit_*.mjs（跑的是开发服务器上的 audit.html），
      // 不该跟着进安装包与 APK —— 白占地方。
      rmSync(join(repoRoot, 'apps', 'web', 'dist', 'data'), { recursive: true, force: true });
    },
  };
}

export default defineConfig({
  plugins: [copyAssets()],
  server: {
    host: true,
    port: 5173,
    proxy: {
      // 转发到本机的推理服务，避免浏览器直连时的跨域问题
      '/vlm': {
        target: 'http://127.0.0.1:8099',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/vlm/, '/v1'),
      },
    },
  },
  resolve: {
    alias: {
      '@inkmath/core': r('../../packages/core/src/index.ts'),
      '@inkmath/ink': r('../../packages/ink/src/index.ts'),
      '@inkmath/recognizer': r('../../packages/recognizer/src/index.ts'),
    },
  },
  build: { target: 'es2022' },
});
