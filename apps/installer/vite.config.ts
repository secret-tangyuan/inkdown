import { defineConfig } from 'vite';

// 安装器的界面：自己画的 HTML，不套系统的原生控件。
// 构建目标压到 es2020，与应用本体一致（WebView2 老版本也不至于解析不了）。
export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2020',
  },
});
