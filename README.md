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

| id | 说明 | 体积 | 单条耗时 |
| --- | --- | --- | --- |
| `symbols-onnx` | InkML 手写训练的符号分类器，ONNX + onnxruntime-web | 1.2 MB | <10ms |
| `vlm-local` | 本机多模态模型（Qwen3.5），只输出式子，答案由 `packages/core` 算 | 510 MB | 120ms |

两个后端默认**串成级联**：先用端侧符号模型，它的结果解析不成算式时，
自动换多模态模型复核（设置里的「本地模型复核」可以关掉）。
端侧模型快且准，潦草手写切不开的时候多模态看整行图像更稳。

启动本地推理服务（多模态后端需要）：

```bash
tools\serve-vlm-v2.cmd      # 微调过的 0.8B（Q4_K_M，510 MB）
```

浏览器里 `npm run dev` 会把 `/vlm/*` 转发到 `127.0.0.1:8099`，无需处理跨域。

### 识别与求值的分工

识别后端只负责**把笔迹转写成式子**；求值一律由 `packages/core` 的递归下降解析器完成，
模型不参与计算，因此不会"好心算错"。几何与函数求解沿用同一套分工。

## 识别准确率

评测集是 **横排四则运算**（不含上下标、分式、根号 —— 分式的分数线也标成 `-`，
只看符号标签会把分式误判成减号）。

| 方案 | 隔离符号准确率 | 整式逐字符正确 | 语义正确（求值相等） | 体积 | 单条耗时 |
| --- | --- | --- | --- | --- | --- |
| 端侧符号模型（ONNX） | **87.5%** | **60.5%** | 53.1% | 1.2 MB | <10ms |
| Qwen3.5-0.8B 微调后 | — | 46.3% | — | 510 MB | 120ms |
| Qwen3.5-9B 零样本 | — | 5% | — | 6.3 GB | 4.2s |
| **级联（符号模型 + 多模态复核）** | — | — | **54.0%** | 1.2 MB + 510 MB | 按需 |

- 隔离符号准确率在 **test 划分**上测（模型未见过），跑的是真实推理链路。
- **语义正确**指识别结果求值后与真值求值相等 —— 用户关心的是算出来的对不对，
  不是逐字符一致（`86` 与 `8 6` 一样对）。
- 端到端的主要损失在**符号边界切分**而不是分类：孤立符号已有 87.5%，
  整式只有 60.5%。密集表达式里相邻符号的 x 间隙常常是 0，投影切分无解，
  这类样本靠级联里的多模态复核兜住。

评测脚本：

```bash
node tools\audit_browser.mjs       # 浏览器内跑真实链路，按引擎与数据集出报告
node tools\audit_cascade.mjs       # 对比"仅符号模型"与"级联"
```

数据由 `models/export_eval_data.py` 从 InkML 导出，
端侧模型的准确率与推理端的栅格化必须一致，否则数字没有可比性。

推理服务不要加 `--image-min-tokens`：强行放大图像既慢又降低准确率。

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
