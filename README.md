# InkMath

手写算式识别计算器。在纸上写算式，抬手就出结果。识别与求值全在本机完成。

![草稿纸界面](shots/phone-written.png)

## 快速开始

```bash
npm install
npm run dev            # 浏览器打开 http://localhost:5173
```

手机与电脑同一 Wi-Fi 时，用手机访问 `http://<电脑IP>:5173/` 可以直接用手写笔试。

## 目录

| 路径 | 内容 |
| --- | --- |
| `packages/core` | 统一 IR、递归下降解析、确定性求值；几何与函数的类型契约 |
| `packages/ink` | 指针事件采集、压感笔迹渲染、防掌托、橡皮 |
| `packages/recognizer` | 符号分割、笔画栅格化、ONNX 分类后端、本地多模态后端 |
| `packages/ui` | 跨端共享 UI 组件（预留） |
| `apps/web` | PWA 主体，可安装到桌面与手机 |
| `apps/desktop` | Tauri v2 桌面壳 |
| `apps/mobile` | Capacitor 移动壳 |
| `models` | 数据渲染、训练、导出与评测脚本 |
| `tools` | 下载器、工具链安装、图标、推理服务启动 |

## 识别后端

后端通过 `packages/recognizer/src/backends` 的注册表接入，业务代码只认 `id`：

| id | 说明 |
| --- | --- |
| `vlm-local` | 本机多模态模型（Qwen3.5），只输出式子，答案由 `packages/core` 算 |
| `symbols-onnx` | InkML 手写训练的符号分类器，ONNX + onnxruntime-web，约 1.2 MB |
| `mock` | 假识别，只用于界面验证 |

启动本地推理服务：

```bash
tools\serve-llama.cmd        # 0.8B 模型
```

## 构建

```bash
npm run build                                   # Web
npm run build --workspace @inkmath/desktop      # 桌面（Tauri）
npm run sync  --workspace @inkmath/mobile       # 移动（Capacitor）
```

## 文档

- [PLAN.md](./PLAN.md) —— 计划、模型选型、实测数据
- [AGENTS.md](./AGENTS.md) —— 项目级规范与真源位置
- [docs/design.md](./docs/design.md) —— 设计规范
