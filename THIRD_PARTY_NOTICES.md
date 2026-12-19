# 第三方组件

墨落笔（InkDown）本身按 [Apache License 2.0](./LICENSE) 发布。

这份清单列出项目用到、且**随产品一起分发**的第三方组件。
MIT 与 Apache-2.0 都要求再分发时把许可文本一并交给接收方，
所以这些文本都放在 [`licenses/`](./licenses/) 里，
构建时会一并装进安装包与 APK（桌面端在 `licenses/`，安卓端在 `assets/licenses/`）。

## 随应用分发的组件

| 组件 | 用在哪 | 许可 | 许可文本 |
| --- | --- | --- | --- |
| onnxruntime-web 1.31.1 | 端侧符号模型的运行库（`packages/recognizer/assets/ort/`） | MIT | `licenses/onnxruntime-web-LICENSE.txt` |
| @tabler/icons 3.55.0 | 界面图标（图标以源码形式内联进 JS 产物） | MIT | `licenses/tabler-icons-LICENSE.txt` |
| llama.cpp | 桌面端与安卓端的本地推理服务运行库 | MIT | `licenses/llama.cpp-LICENSE.txt` |
| Qwen3.5-0.8B / Qwen3.5-9B | 多模态基座；本项目发布的是自己的微调权重 | Apache-2.0 | `licenses/Apache-2.0.txt` |
| cssparser / selectors / cssparser-macros / dtoa-short / option-ext | 静态链接进桌面端二进制的 Rust 依赖 | MPL-2.0 | `licenses/MPL-2.0.txt` |
| icu_normalizer / icu_properties 等 ICU4X 一族 | 静态链接进桌面端二进制的 Rust 依赖 | Unicode-3.0 | `licenses/Unicode-3.0.txt` |

上表只是**几个有特殊条款的**。MIT、Apache-2.0、Zlib、BSD-3-Clause 那一族
要求再分发时随附许可文本的几百个依赖，清单在打包时生成，见下面两节。

### npm 侧随包分发的依赖

版本与许可取自 `package-lock.json`（生产依赖，即 `dependencies`，不含 `devDependencies`）：

| 包 | 版本 | 许可 | 许可文本 |
| --- | --- | --- | --- |
| @capacitor/core | 9.1.0 | MIT | `licenses/npm/@capacitor/core/LICENSE` |
| @capacitor/android | 9.1.0 | MIT | `licenses/npm/@capacitor/android/LICENSE` |
| @capacitor/ios | 9.1.0 | MIT | `licenses/npm/@capacitor/ios/LICENSE` |
| @tabler/icons | 3.55.0 | MIT | `licenses/npm/@tabler/icons/LICENSE` |
| @tauri-apps/api | 2.13.0 | Apache-2.0 OR MIT | `licenses/npm/@tauri-apps/api/LICENSE-APACHE-2.0`、`LICENSE-MIT` |
| tslib | 2.9.1 | 0BSD | `licenses/npm/tslib/LICENSE.txt` |

onnxruntime-web 1.31.1 不在这张表里 —— 它不是 npm 依赖：
运行库是 npm 包 `onnxruntime-web@1.31` 的 `dist/` 目录，
直接放在 `packages/recognizer/assets/ort/` 下随应用分发
（版本取自该目录里 `ort.min.mjs` 里的版本串），
许可文本是上面表里的 `licenses/onnxruntime-web-LICENSE.txt`。

### 完整的依赖清单在打包时生成

几百个依赖的完整清单与许可文本**在打包时**生成，
不在仓库里 —— 依赖的版本会变，静态写下来的清单跟着过期：

| 清单 | 怎么生成 | 装到哪 |
| --- | --- | --- |
| Rust 依赖（每个 crate 一份许可文本） | `tools/collect_rust_licenses.py`（读两个 `Cargo.lock`，从 cargo 的 crate 缓存里取文本） | 安装目录的 `licenses/rust/` |
| npm 依赖（每个包一份许可文本） | `tools/collect_npm_licenses.py`（读 `package-lock.json` 与 `node_modules/`） | 安装目录的 `licenses/npm/` |

两个脚本都会生成一张表：`THIRD_PARTY_RUST.md` 与 `THIRD_PARTY_NPM.md`，
逐个列出 crate / 包、版本、许可、许可文本文件与来源链接。
**缺任何一个 crate 就报错退出** —— 发布时宁可失败，
也不打出一个缺许可文本的包。

`licenses/` 下的 6 份文本与本清单（`THIRD_PARTY_NOTICES.md`）
随前端产物内嵌进应用（`apps/web/dist/licenses/`），
因此 Tauri、MSI 与安卓 APK 里都有。

### 关于多模态权重

基座模型的许可条款：

- `Qwen/Qwen3.5-0.8B` 与 `Qwen/Qwen3.5-9B` 的 `LICENSE` 都是**未经改动的
  Apache License 2.0 全文**（版权行为 `Copyright 2026 Alibaba Cloud`），
  **不含商用申请、用户数限制或禁止用途等附加条款**。
- 微调后的权重适用 Apache-2.0，是因为该许可本身即授权修改与衍生
  （§1、§2(b)），并要求再分发时履行 §4 的义务：
  附上许可副本、保留上游版权与归属声明、标明做过改动。
- 视觉投影器（`mmproj-*.gguf`）**不是 Qwen 官方发布的文件** ——
  Qwen3.5 没有官方 GGUF 仓库。它是 ggml-org 与 unsloth 用 llama.cpp 的
  `convert_hf_to_gguf.py --mmproj` 从 Qwen 官方权重转换来的，许可条款同为 Apache-2.0。
- 阿里云的**托管服务**（通义千问 API、Model Studio）另有单独的服务条款，
  那不影响在本地跑下载下来的权重。

### 关于 MPL-2.0 的组件

MPL-2.0 要求再分发二进制时，让接收方能拿到这些文件的源码。
这些 crate 未作修改，源码可以从 crates.io 按上表的版本取到：

| crate | 版本 | 源码 |
| --- | --- | --- |
| cssparser | 0.38.0 | <https://crates.io/crates/cssparser/0.38.0> |
| cssparser-macros | 0.7.1 | <https://crates.io/crates/cssparser-macros/0.7.1> |
| selectors | 0.41.0 | <https://crates.io/crates/selectors/0.41.0> |
| dtoa-short | 0.3.5 | <https://crates.io/crates/dtoa-short/0.3.5> |
| option-ext | 0.2.0 | <https://crates.io/crates/option-ext/0.2.0> |

### 关于 Unicode-3.0 的组件

Unicode-3.0 要求保留 Unicode 的版权声明。声明文本在 `licenses/Unicode-3.0.txt`。

## 仓库里带着、但不随应用分发的文件

| 组件 | 位置 | 许可 | 说明 |
| --- | --- | --- | --- |
| Gradle Wrapper | `apps/mobile/android/gradle/wrapper/` | Apache-2.0 | 只在构建安卓包时用到，不进安装包 |

## 不进仓库的东西

- **模型权重**：端侧符号模型与多模态权重从 release 上取，不在仓库里。
- **训练语料**：不在仓库里，由使用者自己准备。

## 加新组件时

新加一个随包分发的第三方组件要做三件事：

1. 在 [`licenses/`](./licenses/) 里放上它的许可文本。
2. 在上面的表里加一行，写清用在哪、什么许可、文本在哪。
3. 确认构建时那份文本会跟着产物走 ——
   桌面的推理资源见 `tools/prepare-inference-resources.ps1`，
   安卓见 `tools/prepare-mobile-inference.ps1`，
   前端产物见 `apps/web/vite.config.ts` 的 `copyAssets` 插件。

npm 与 Rust 依赖的许可文本不用手抄 ——
`tools/collect_npm_licenses.py` 与 `tools/collect_rust_licenses.py`
会按锁文件把每一份都收进去，缺一个就报错。
