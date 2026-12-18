import { defineConfig, type Plugin } from 'vite';
import { fileURLToPath } from 'node:url';
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const repoRoot = r('../../');

/**
 * 品牌图标：真源在仓库根目录的 logo.png。
 * 这里拷进自己的 public —— 构建产物，不入库，仓库里只有根目录那一份。
 */
function copyLogo(): Plugin {
  return {
    name: 'inkdown-copy-logo',
    buildStart() {
      const src = join(repoRoot, 'logo.png');
      if (!existsSync(src)) return;
      const dir = r('./public');
      mkdirSync(dir, { recursive: true });
      cpSync(src, join(dir, 'logo.png'));
    },
  };
}

// 安装器的界面：自己画的 HTML，不套系统的原生控件。
// 构建目标压到 es2020，与应用本体一致（WebView2 老版本也不至于解析不了）。
export default defineConfig({
  plugins: [copyLogo()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2020',
  },
});
