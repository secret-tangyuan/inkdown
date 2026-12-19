# 参与开发

## 环境

| 工具 | 版本 | 用途 |
| --- | --- | --- |
| Node | 24 | 前端与工具 |
| Rust | 1.100.1（stable msvc） | Tauri 编译 |
| JDK | 21 | 安卓构建（AGP 9 不接受 JDK 17） |
| Android SDK | platform 37、build-tools 36/37 | Capacitor 安卓壳 |

```bash
npm install        # 根目录装一次，npm workspaces 带上所有包
npm run dev        # Web 开发服务器，http://localhost:5173
npm test           # 各工作区的 vitest
npm run typecheck  # 各工作区的 tsc --noEmit
```

端到端测试：

```bash
cd apps/web && npx playwright test
cd apps/web && npx playwright test e2e/app.spec.ts --project=phone
```

**主检出已经起着开发服务器时**（比如在 worktree 里跑），
Playwright 会直接复用端口上的服务器，量到的是主检出的代码。
换个端口跑：`PORT=5199 npx playwright test`。

## 代码在哪儿

| 内容 | 位置 |
| --- | --- |
| 算式解析 / 求值 / IR | `packages/core` |
| 笔迹采集与渲染 | `packages/ink` |
| 识别后端、分割与解码 | `packages/recognizer` |
| 模型训练 / 导出 / 评测集 | `models/` |
| Web / PWA 壳 | `apps/web` |
| 桌面壳（Tauri） | `apps/desktop` |
| 移动壳（Capacitor） | `apps/mobile` |
| 下载器与工具链脚本 | `tools/` |

跨端共用代码一律回真源改，不在壳里手改副本。
详细约定见 [AGENTS.md](AGENTS.md)。

## 约定

- 一次需求一个提交，提交信息格式：`[inkdown] <行为描述>`。
- **提交记录里不许有 AI 工具的署名。** 提交信息不写 "Generated with ..."，
  不加 `Co-Authored-By` 尾注，作者与提交者的名字、邮箱也不该是工具的。
  `tools/check_attribution.py` 会把全部历史查一遍，CI 每次推送都跑它。
- **提交前有两道自动的关**（仓库自带 git 钩子）：暂存区里不许有密钥、
  口令、私钥、大文件；提交信息与署名里不许有 AI 工具的署名。
  克隆一次装上：

  ```bash
  git config core.hooksPath .githooks
  ```

  密钥一旦进过历史，删文件也删不掉。推之前可以自己把全部历史查一遍
  （CI 每次推送与 PR 都会跑同一道）：

  ```bash
  python tools/check_sensitive.py --all      # 当前这份树
  python tools/check_sensitive.py --history  # 全部历史里的每一个提交
  ```
- 识别后端只负责把笔迹转写成式子；求值一律由 `packages/core` 用确定性代码完成。
- 业务代码、界面代码里不许出现具体模型路径、文件名或推理框架 ——
  换模型 = 换 `packages/recognizer/src/backends` 的注册表条目 + 换权重文件。
- 训练与推理的栅格化必须逐像素一致：`models/train_symbols.py` 与
  `packages/recognizer/src/raster.ts` 是一对，改一端就要改另一端。

## 认领与沟通

想做什么，开个 issue 写清楚就行 —— 没有维护者审批流程，先做先聊。
