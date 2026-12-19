<div align="center">
  <img src="apps/desktop/src-tauri/icons/128x128.png" alt="墨落笔" width="96" />
  <h1>墨落笔 InkDown</h1>
  <p>手写算式识别计算器。落笔记式，下笔就行。</p>
</div>

<div align="center">

[![stars](https://img.shields.io/github/stars/secret-tangyuan/inkdown?style=social&v=2)](https://github.com/secret-tangyuan/inkdown/stargazers)
[![forks](https://img.shields.io/github/forks/secret-tangyuan/inkdown?style=social&v=2)](https://github.com/secret-tangyuan/inkdown/fork)
[![release](https://img.shields.io/github/v/release/secret-tangyuan/inkdown?include_prereleases&label=release)](https://github.com/secret-tangyuan/inkdown/releases)
[![license](https://img.shields.io/github/license/secret-tangyuan/inkdown?v=2)](./LICENSE)
[![check](https://github.com/secret-tangyuan/inkdown/actions/workflows/check.yml/badge.svg)](https://github.com/secret-tangyuan/inkdown/actions/workflows/check.yml)
[![attribution](https://github.com/secret-tangyuan/inkdown/actions/workflows/attribution.yml/badge.svg)](https://github.com/secret-tangyuan/inkdown/actions/workflows/attribution.yml)

![Windows](https://img.shields.io/badge/Windows-x64-0078D6?logo=windows&logoColor=white)
![Android](https://img.shields.io/badge/Android-arm64-3DDC84?logo=android&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-2021-000000?logo=rust&logoColor=white)
![ONNX](https://img.shields.io/badge/ONNX-local-5c9ee6)

</div>

## 这是什么

在纸上写算式，停笔一秒，结果就落在**原来那个位置** —— 蓝色的式子是机器读到的，
黑色的答案是算出来的。识别与求值全在本机完成：不上云、不上传。

<div align="center">
  <img src="docs/screenshot-phone.png" alt="手机上的墨落笔" width="240" />
  <img src="docs/screenshot-desktop.png" alt="桌面上的墨落笔" width="600" />
</div>

- **写完就出结果** —— 停笔 1 秒自动识别，不用点按钮。
- **模型在你机器上** —— 端侧符号模型 1.2 MB 随包带着，多模态模型 510 MB 第一次使用时取一次。
- **纸面是无限画布** —— 写满了拖走接着写，已有笔迹跟着走。
- **认错了能改** —— 点一下式子里的符号，换成别的、加一个、或者删掉。
- **没有账号、没有云端接口** —— 笔迹不出本机。

这一版把"写算式"扩到了"写题目"：

- **结构按纸面的形状判** —— 分式、根号、上下标、竖式都认，
  判据是几何（横杠上下都有内容、顶盖左端挂着钩、角标小一截又偏上偏下），
  不是靠猜。
- **上下文参与计算** —— 框住要算的那道题，框外的 `x = 3` 给它提供变量的值。
- **代数式能化简能解** —— 展开、合并同类项、约分、通分，
  解一元一次与二次方程。
- **等号不再是"非法"** —— 等式可以解析、可以比较、能读成赋值。

## 下载

[Releases](https://github.com/secret-tangyuan/inkdown/releases) 上每个平台两个包：

| 平台 | 产物 | 大小 | 说明 |
| --- | --- | --- | --- |
| Windows x64 | `InkDown-small-setup.exe` | 约 13 MB | 只有应用本体；模型第一次使用时下载 |
| Windows x64 | `InkDown-small.msi` | 约 13 MB | 同上，MSI 版 |
| Windows x64 | `InkDown-full-setup.exe` | 约 620 MB | 内置推理服务与权重，装完即离线 |
| Windows x64 | `InkDown-full.msi` | 约 620 MB | 同上，MSI 版 |
| Android arm64 | `InkDown-small.apk` | 约 21 MB | 同上，权重靠下载 |
| Android arm64 | `InkDown-full.apk` | 约 626 MB | 同上，权重内置 |

小包装完就能用（端侧符号模型随包），想要多模态复核再去设置里取权重 ——
也可以直接点顶栏的「补齐模型」，下完了自动把推理服务叫起来。

Windows 的安装包是自研的：界面是 WebView2 里画的 HTML，不是系统的原生控件。
升级是覆盖安装，不会先卸载旧版，你改过的模型与运行库会原样保留
（装完会在完成页列出来），没变的文件一个字节都不重写 ——
六百多兆的模型不会每次升级重写一遍。MSI 版按文件逐个比哈希，效果一样。

**Windows 安装包没有代码签名。** 没有代码签名证书，Windows 会提示"未知发布者"，
SmartScreen 还会多拦一道。点「更多信息」→「仍要运行」即可。
安卓的 APK 用固定的 release 密钥签名，已经装过的人升级时不用重装。

**安卓包名是 `com.secret_tangyuan.inkdown`。** 换过一次包名，
旧包名下装的应用要手动卸载才能装新的 —— 两者的应用数据各存各的，
六百多兆的权重不会自己跟过来。

## 它是怎么算的

```mermaid
flowchart LR
  A[笔迹] --> B[packages/ink<br/>采集与渲染]
  B --> C[packages/recognizer<br/>切分与识别]
  C --> D[端侧符号模型<br/>ONNX · 1.2 MB]
  C --> E[本机多模态模型<br/>Qwen3.5-0.8B · 510 MB]
  D --> F[packages/core<br/>词法 → 解析 → 求值]
  E --> F
  F --> G[结果贴回原位]
```

**识别后端只负责把笔迹转写成式子，求值一律由 `packages/core` 用确定性代码完成** ——
所以模型不会"好心算错"。两个后端串成级联：端侧认不成算式时才换多模态复核。

纸面上的分式、根号、上下标、竖式先由识别层的几何判定认成**结构**，
再交给求值层 —— 结构判错就是判错，不让模型圆场；
求值层还会展开、合并同类项、约分、解一元一次与二次方程。

## 识别准确率

数字量在三套评测集上，测的是 2026-12 跑着的这套代码（端侧符号模型 + 横排行走求解器）。
「语义正确」按全口径比：方程比解出来的解，恒等式比是否成立，其余比求值结果。
「兜底触发率」是首选结果不可用、交多模态复核的比例。

| 评测集 | 条数 | 语义正确 | 符号准确 | 结构签名 | 兜底触发率 |
| --- | --- | --- | --- | --- | --- |
| `horiz_train`（横排四则运算） | 484 | **74.0%** | — | — | 12.6% |
| `audit-arith`（算术留出集） | 80 | **65.0%** | — | — | 16.3% |
| 同源分层基准 | 一千六百上下 | 14.3%（可比两百多条） | 54.0% | 14.6% | 67.3% |

端侧符号模型自己的逐符号准确率（近一万条评测集）：**92.26%**。

前两套只含数字的横排四则，第三套含字母、函数、希腊字母，难得多 ——
前两套的数字跟第三套不能直接比，要跟 `horiz_train` 比就取第三套的 `arith` 分层。
第三套的平均耗时是 246 ms/条。

## 本地开发

```bash
npm install
npm run dev            # http://localhost:5173
npm test               # 各工作区的 vitest
npm run typecheck      # 各工作区的 tsc --noEmit
npm run build --workspace @inkdown/desktop   # 桌面（Tauri）
npm run sync  --workspace @inkdown/mobile    # 移动（Capacitor）
```

从源码打包前先摆好推理服务的运行库与权重（不进 Git）：`tools\prepare-inference-resources.ps1`、
`tools\prepare-mobile-inference.ps1`。安卓构建需要 JDK 21 与 Android SDK。

## 目录

| 路径 | 内容 |
| --- | --- |
| `packages/core` | 统一 IR、递归下降解析、确定性求值 |
| `packages/ink` | 指针事件采集、压感笔迹渲染、橡皮 |
| `packages/recognizer` | 符号分割、笔画栅格化、ONNX 与本机多模态后端 |
| `apps/web` | PWA 主体，可安装到桌面与手机 |
| `apps/desktop` | Tauri v2 桌面壳 |
| `apps/mobile` | Capacitor 移动壳 |
| `models` | 数据渲染、训练、导出与评测脚本 |
| `tools` | 下载器、工具链、图标生成、精度评测 |

## 文档

- [PLAN.md](PLAN.md) —— 设计取舍、模型选型与实测数据
- [AGENTS.md](AGENTS.md) —— 项目级规范与真源位置
- [docs/design.md](docs/design.md) —— 设计规范
- [docs/ui-spec.md](docs/ui-spec.md) —— 界面与交互需求
- [docs/structure-model.md](docs/structure-model.md) —— 纸面构造的分类与题区
- [docs/implementation.md](docs/implementation.md) —— 实现说明：几个从代码里看不出来的事
- [CONTRIBUTING.md](CONTRIBUTING.md) —— 参与开发
- [SECURITY.md](SECURITY.md) —— 报安全问题的地方

## 许可证

[Apache License 2.0](LICENSE)。

本仓库的**代码、文档与本项目自训练的端侧符号模型**按 Apache-2.0 发布，
**允许商业使用，也允许再分发**（改动过的版本同样按这份许可发布）。

随应用一起分发的第三方组件各有自己的许可条款，
清单与许可文本都在 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 与
[`licenses/`](licenses/) 里 —— MIT 与 Apache-2.0 都要求再分发时把许可文本一并交给接收方，
所以那些文本会跟着每一种发布包一起走：

| 包 | 带哪些许可文本 |
| --- | --- |
| Windows 自研安装包（`墨落笔_*_x64-setup.exe`） | 安装目录下 `licenses/`：本仓库的标准文本与组件清单、Rust 依赖的许可文本、npm 生产依赖的许可文本 |
| Windows MSI（`InkDown-small.msi` / `InkDown-full.msi`） | 安装目录下 `licenses/`：同上 |
| Android APK | `assets/public/licenses/`：本仓库的标准文本与组件清单、npm 生产依赖的许可文本；推理运行库的许可另在 `assets/licenses/`（APK 里没有 Rust 依赖，桌面端才有那四百多个 crate） |

Rust 依赖与 npm 依赖的清单在**打包时**生成
（`tools/collect_rust_licenses.py` 与 `tools/collect_npm_licenses.py`），
收不齐就让打包失败 —— 发布时宁可失败，也不打一个缺许可文本的包。

| 组件 | 来源 | 许可 |
| --- | --- | --- |
| 端侧符号模型 `symbols.onnx` | 本仓库训练 | Apache-2.0 |
| 多模态权重 `vlm-v2-q4.gguf` | 由 [Qwen3.5-0.8B](https://huggingface.co/Qwen/Qwen3.5-0.8B) 微调 | Apache-2.0（基座条款，无附加限制） |
| 视觉投影器 `mmproj-*.gguf` | 由 Qwen3.5 官方权重经 llama.cpp 转换而来（Qwen 官方未发布 mmproj 文件） | Apache-2.0 |
| 端侧推理运行库 `packages/recognizer/assets/ort/` | onnxruntime-web（Microsoft） | MIT |
| 本机推理服务运行库（随安装包与 `resources-v1` 发布） | llama.cpp（ggml-org） | MIT |
| 界面图标 | Tabler Icons | MIT |

多模态基座模型的 `LICENSE` 是未经改动的 Apache-2.0 全文，
不含商用申请、用户数限制或禁止用途等附加条款。
微调后的权重适用这份许可，是因为 Apache-2.0 本身即授权修改与衍生，
再分发时要履行它的署名与许可副本义务。
