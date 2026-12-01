# InkMath 项目级规范

> 全局规范见工作区根目录的 `AGENTS.md`。本文件只记录**项目专属**内容。

## 项目定位

手写算式识别计算器。核心是可复用的识别引擎 + 多端壳。

## 真源位置

| 内容 | 真源 |
| --- | --- |
| 算式解析 / 求值 | `packages/core` |
| 笔迹采集 | `packages/ink` |
| 识别后端与分割 | `packages/recognizer` |
| 模型训练 / 导出 | `models/` |
| 共享 UI 组件 | `packages/ui` |
| Web / PWA 壳 | `apps/web` |
| 桌面壳（Tauri） | `apps/desktop` |
| 移动壳（Capacitor） | `apps/mobile` |

跨端共用代码一律回真源改，不在壳里手改副本。

## 识别后端约定

识别后端只做一件事：**把笔迹转写成式子**。求值、几何与函数的求解一律由
`packages/core` 用确定性代码完成，任何模型都不负责给出答案。

后端通过 `packages/recognizer/src/backends` 的注册表接入，模型与运行时由描述文件声明：

| 字段 | 含义 |
| --- | --- |
| `id` | 业务代码唯一引用的标识 |
| `label` / `note` | 界面展示 |
| `sizeHint` | 模型体积 |
| `available` | 当前环境是否可用 |
| `create` | 返回实现 `Recognizer` 的实例 |

**禁止在业务代码、界面代码里出现具体模型路径、文件名或推理框架。**
换模型 = 换注册表条目 + 换权重文件，业务代码不动。

## 推理运行时

基座候选：**Qwen3.5-0.8B**（原生多模态，GGUF `Q4_0` 537MB + `mmproj` `Q8_0` 111MB ≈ 648MB，Apache-2.0）。

- 桌面与移动：llama.cpp（GGUF），Android / iOS / macOS / Linux / Windows 均有官方构建
- 鸿蒙：NAPI 桥接 llama.cpp，或后续评估 ONNX 路线
- 训练：Transformers + PEFT，产出 LoRA，合并后导出 GGUF

备选：Qwen3-VL-2B-Instruct GGUF（Q4_K_M 1056MB + mmproj 424MB，视觉编码器更强，体积大一倍）；
专用手写模型 `handwriting-gguf`（q4 仅 9.8MB，但权重为上游）。

权重放 `models/`，不提交进 Git。

## 平台支持现状

见 [PLAN.md](./PLAN.md) 第 5 节。要点：HarmonyOS NEXT 不再兼容 Android APK，
鸿蒙需独立 ArkTS/ArkUI 实现，不能靠套壳解决。

## 测试

- 单元测试：解析器、求值器、分割逻辑
- E2E（Playwright）：手写 → 识别 → 结果 全链路
- 识别精度评测：`tools/` 下的离线评测脚本，跑固定样本集出准确率

## 提交

一次需求一个提交，提交信息格式：`[inkmath] <行为描述>`。
