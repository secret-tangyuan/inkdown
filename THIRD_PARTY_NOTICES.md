# 第三方组件

墨落笔（InkDown）本身按 [Apache License 2.0](./LICENSE) 发布。
仓库里带着下面这些第三方的文件 —— 它们各有自己的许可条款，
再分发时要连许可文本一起带上。

| 组件 | 用在哪 | 许可 | 许可文本 |
| --- | --- | --- | --- |
| onnxruntime-web 1.31 | 端侧符号模型的运行库（`packages/recognizer/assets/ort/`） | MIT | `packages/recognizer/assets/ort/LICENSE` |
| Gradle Wrapper | 安卓工程（`apps/mobile/android/gradle/wrapper/`） | Apache-2.0 | <https://github.com/gradle/gradle> |

**不在仓库里、但随应用分发的**：

| 组件 | 许可 | 说明 |
| --- | --- | --- |
| Qwen3.5（多模态基座） | 见基座仓库 | 本项目用的是自己的微调权重，基座的条款同样适用 |
| llama.cpp | MIT | 桌面端与安卓端的本地推理服务运行库，打包时从官方发布包取 |

模型权重与语料都不进仓库：端侧符号模型与多模态权重从 release 上取，
语料由使用者自己准备。
