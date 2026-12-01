# InkMath 项目级规范

> 全局规范见工作区根目录的 `AGENTS.md`。本文件只记录**项目专属**内容。

## 项目定位

手写算式识别计算器。核心是可复用的识别引擎 + 多端壳。

## 真源位置

| 内容 | 真源 |
| --- | --- |
| 算式解析 / 求值 | `packages/core` |
| 笔迹采集 | `packages/ink` |
| 识别（分割 + 分类） | `packages/recognizer` |
| 模型训练 / 导出 | `models/` |
| 共享 UI 组件 | `packages/ui` |
| Web / PWA 壳 | `apps/web` |
| 桌面壳（Tauri） | `apps/desktop` |
| 移动壳（Capacitor） | `apps/mobile` |

跨端共用代码一律回真源改，不在壳里手改副本。

## 推理运行时

识别模型统一导出为 **ONNX**，各端统一用 ONNX Runtime：

- Web / 移动 WebView：onnxruntime-web (WASM)
- 桌面：onnxruntime-node (Tauri 侧) 或直接复用 WebView
- 鸿蒙：ArkTS 侧评估可行性，必要时用 NAPI 桥接

## 平台支持现状

见 [PLAN.md](./PLAN.md) 第 5 节。要点：HarmonyOS NEXT 不再兼容 Android APK，
鸿蒙需独立 ArkTS/ArkUI 实现，不能靠套壳解决。

## 测试

- 单元测试：解析器、求值器、分割逻辑
- E2E（Playwright）：手写 → 识别 → 结果 全链路
- 识别精度评测：`tools/` 下的离线评测脚本，跑固定样本集出准确率

## 提交

一次需求一个提交，提交信息格式：`[inkmath] <行为描述>`。
