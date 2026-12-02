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

| id | 说明 | 体积 |
| --- | --- | --- |
| `symbols-onnx` | InkML 手写训练的符号分类器，ONNX + onnxruntime-web | 1.2 MB |
| `vlm-local` | 本机多模态模型（Qwen3.5），只输出式子，答案由 `packages/core` 算 | 510 MB 起 |
| `mock` | 假识别，只用于界面验证 | — |

启动本地推理服务（VLM 后端需要）：

```bash
tools\serve-vlm-ft.cmd      # 微调过的 0.8B（Q4_K_M，510 MB）
tools\serve-vlm-9b.cmd      # 9B（Q4_K_M + mmproj，6.3 GB，部分层走 CPU）
```

浏览器里 `npm run dev` 会把 `/vlm/*` 转发到 `127.0.0.1:8099`，无需处理跨域。

### 识别与求值的分工

识别后端只负责**把笔迹转写成式子**；求值一律由 `packages/core` 的递归下降解析器完成，
模型不参与计算，因此不会"好心算错"。几何与函数求解沿用同一套分工。

## 识别准确率

评测集：算术留出集 80 条（纯数字算式）、InkML 完整测试集 671 条（含分数与上下标）。

| 方案 | 算术·完全正确 | 算术·相似度 | 完整集·完全正确 | 完整集·相似度 | 体积 | 单条耗时 |
| --- | --- | --- | --- | --- | --- | --- |
| 分割 + ONNX 符号分类 | **51.2%** | 0.632 | **5.8%** | 0.355 | 1.2 MB | <10ms |
| Qwen3.5-0.8B 微调后 | 46.3% | **0.701** | 3.6% | **0.483** | 510 MB | 120ms |
| Qwen3.5-9B 零样本 | 0% | — | — | — | 6.3 GB | — |

两个后端各有胜负：**横排短算术用符号分类**（更准、更小、几乎瞬时），
**分数与上下标等复杂结构用多模态**（结构理解更好）。
零样本不可用，手写数学 OCR 必须微调。数据与评测脚本见 `models/`。

推理服务不要加 `--image-min-tokens`：强行放大图像既慢又降低准确率
（自然分辨率 45% / 120ms，1024 只有 20% / 350ms）。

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
