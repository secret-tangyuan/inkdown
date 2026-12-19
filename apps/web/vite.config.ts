import { defineConfig, type Plugin } from 'vite';
import { fileURLToPath, URL } from 'node:url';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const repoRoot = r('../../');

/**
 * 跑一个 Python 脚本。Windows 上是 python，别处可能是 python3。
 * 返回是否成功。
 */
function runPython(script: string): boolean {
  for (const exe of ['python', 'python3']) {
    const res = spawnSync(exe, [script], {
      cwd: repoRoot,
      stdio: 'inherit',
      windowsHide: true,
    });
    if (res.error) continue;
    return res.status === 0;
  }
  return false;
}

/** 把识别模型与推理运行时拷进 public，开发与构建共用一套静态资源路径。 */
function copyAssets(): Plugin {
  let isBuild = false;
  return {
    name: 'inkdown-copy-assets',
    configResolved(config) {
      isBuild = config.command === 'build';
    },
    buildStart() {
      const publicDir = r('./public');

      // 品牌图标：真源在仓库根的 assets/logo.png，
      // 这里拷进 public，顶栏与 PWA 都从 public 取。
      const logoSrc = join(repoRoot, 'logo.png');
      if (existsSync(logoSrc)) {
        mkdirSync(join(publicDir, 'icons'), { recursive: true });
        cpSync(logoSrc, join(publicDir, 'icons', 'logo.png'));
      }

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

      if (isBuild) {
        // 打包时生成 npm 生产依赖的许可清单。
        // 安卓 APK 里有 Capacitor 的原生代码，前端产物里内联了图标 ——
        // 它们的许可文本都要随包走（MIT / Apache-2.0 都要求再分发时随附）。
        //
        // Rust 依赖的清单不在这里生成：它要读 cargo 的 crate 缓存，
        // 缺 crate 时还得先 cargo fetch（要联网、要下几百兆）。
        // 那条路走 tools/make_installer_payload.py —— 收不齐就让打包失败。
        if (!runPython(join(repoRoot, 'tools', 'collect_npm_licenses.py'))) {
          console.warn(
            '[copy-assets] tools/collect_npm_licenses.py 没跑成功，依赖的许可文本可能不全（构建继续）',
          );
        }
      }
    },
    closeBundle() {
      // 评测集只服务于 tools/audit_*.mjs（跑的是开发服务器上的 audit.html），
      // 不该跟着进安装包与 APK —— 白占地方。
      rmSync(join(repoRoot, 'apps', 'web', 'dist', 'data'), { recursive: true, force: true });

      // 第三方组件的许可文本随应用一起分发：MIT 与 Apache-2.0 都要求
      // 再分发时把许可文本一并交给接收方。放进 dist/licenses，
      // 桌面安装包与安卓 APK 都会带着它。
      const licensesSrc = join(repoRoot, 'licenses');
      const noticesSrc = join(repoRoot, 'THIRD_PARTY_NOTICES.md');
      const licensesDst = join(repoRoot, 'apps', 'web', 'dist', 'licenses');
      rmSync(licensesDst, { recursive: true, force: true });
      mkdirSync(licensesDst, { recursive: true });
      if (existsSync(licensesSrc)) {
        cpSync(licensesSrc, licensesDst, { recursive: true });
      }
      if (existsSync(noticesSrc)) {
        cpSync(noticesSrc, join(licensesDst, 'THIRD_PARTY_NOTICES.md'));
      }

      // npm 生产依赖的许可文本（打包时由 tools/collect_npm_licenses.py 生成）。
      // 它们的代码进安卓 APK（Capacitor 的原生代码）与前端产物，
      // 所以这份清单得跟着前端产物走。
      // Rust 依赖的清单不进这里 —— 它要读 cargo 的 crate 缓存，
      // 缺 crate 时还得先 cargo fetch（要联网、要下几百兆）。
      // 那条路走 tools/make_installer_payload.py —— 收不齐就让打包失败。
      const npmLicenses = join(repoRoot, 'dist', 'licenses-npm');
      if (existsSync(npmLicenses)) {
        cpSync(npmLicenses, join(licensesDst, 'npm'), { recursive: true });
      }
    },
  };
}

export default defineConfig({
  plugins: [copyAssets()],
  server: {
    // 只监听本机：开发服务器会代理到本机的推理服务，
    // 监听所有网卡等于把它暴露给局域网里的其它机器。
    // 要在真机上调试，用 `npm run dev -- --host` 临时放开。
    host: 'localhost',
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
      '@inkdown/core': r('../../packages/core/src/index.ts'),
      '@inkdown/ink': r('../../packages/ink/src/index.ts'),
      '@inkdown/recognizer': r('../../packages/recognizer/src/index.ts'),
    },
  },
  // 构建目标压到 es2020：安卓那边跑的是系统 WebView，
  // 没有 Play 服务的机器（国内不少）WebView 停在旧版 ——
  // Android 11 自带的是 Chromium 83，解析不了逻辑赋值（`||=` 是 Chrome 85 才有的），
  // 报 "Unexpected token '='"，应用就永远停在启动页。
  // es2020 是下限：BigInt 字面量（`0n`）没法再往下压，
  // 而 BigInt 与可选链（Chrome 80）都远早于逻辑赋值（Chrome 85）。
  build: { target: 'es2020' },
});
