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
| @tabler/icons 3.55 | 界面图标（图标以源码形式内联进 JS 产物） | MIT | `licenses/tabler-icons-LICENSE.txt` |
| llama.cpp | 桌面端与安卓端的本地推理服务运行库 | MIT | `licenses/llama.cpp-LICENSE.txt` |
| Qwen3.5-0.8B / Qwen3.5-9B | 多模态基座；本项目发布的是自己的微调权重 | Apache-2.0 | `licenses/Apache-2.0.txt` |
| cssparser / selectors / cssparser-macros / dtoa-short / option-ext | 静态链接进桌面端二进制的 Rust 依赖 | MPL-2.0 | `licenses/MPL-2.0.txt` |
| icu_normalizer / icu_properties 等 ICU4X 一族 | 静态链接进桌面端二进制的 Rust 依赖 | Unicode-3.0 | `licenses/Unicode-3.0.txt` |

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
