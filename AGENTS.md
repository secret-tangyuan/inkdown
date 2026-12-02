# InkMath 项目级规范

> 全局规范见工作区根目录的 `AGENTS.md`。本文件只记录**项目专属**内容。

## 项目定位

手写算式识别计算器。写完抬手出结果，识别与求值全在本机。

## 真源位置

| 内容 | 真源 |
| --- | --- |
| 算式解析 / 求值 / IR | `packages/core` |
| 笔迹采集与渲染 | `packages/ink` |
| 识别后端与分割 | `packages/recognizer` |
| 模型训练 / 导出 / 评测 | `models/` |
| 共享 UI 组件 | `packages/ui` |
| Web / PWA 壳 | `apps/web` |
| 桌面壳（Tauri） | `apps/desktop` |
| 移动壳（Capacitor） | `apps/mobile` |
| 下载器与工具链脚本 | `tools/` |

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

基座：**Qwen3.5**（原生多模态）。

| 型号 | 量化 | 体积 | 用途 |
| --- | --- | --- | --- |
| Qwen3.5-0.8B | `Q4_0` + mmproj `Q8_0` | 537 + 111 MB | 移动端与默认 |
| Qwen3.5-9B | `Q4_K_M` + mmproj BF16 | 5.4 GB + 0.88 GB | 桌面端高精度 |

- 运行时：llama.cpp（GGUF），Windows / macOS / Linux / Android / iOS 均有官方构建
- 桌面端通过 `llama-server` 提供本地 HTTP 接口，WebView 直接调用
- 鸿蒙：NAPI 桥接 llama.cpp，或后续评估 ONNX 路线
- 训练：Transformers + PEFT（LoRA），合并后由 llama.cpp 的 `convert_hf_to_gguf.py` 导出

备选：`handwriting-gguf`（q4 仅 9.8 MB，专用手写数学，但权重为上游）；
`SmolVLM2-256M` ONNX（约 310 MB，一套权重全端，可作更小基座）。

权重放 `data/raw/models/`，不提交进 Git。

## 工具链

| 工具 | 版本 | 用途 |
| --- | --- | --- |
| Rust | 1.100.1（stable msvc） | Tauri 编译；经 rsproxy 镜像安装 |
| Visual Studio Build Tools | 2022 | MSVC 链接器，Tauri 必需 |
| JDK | 17 | Android 构建 |
| Android SDK | platform 34 / build-tools 34.0.0 | Capacitor Android |
| Node | 24 | 前端与工具 |

下载统一走 `tools/fastdl.py`（并发分段，代理下单连接只有 0.2 MB/s，并发可到 2~7 MB/s）。

## 踩过的坑

- **inkml 的坐标解析**：部分文件把同一组 (X, Y) 点平移复制了三遍，
  一律按 (X, Y) 成对读会把第三份当成坐标，包围盒撑到真实尺寸的百倍，
  渲染出来是实心色块。**这会同时污染训练集和评测集**，
  此前所有模型准确率都因此作废。解析统一走 `tools/inkml_parse.py`，
  它会按"包围盒是否明显收紧"判定重复周期。
- **形状完全相同的类要合并**：InkML 的 '1' 与 '|' 画法一模一样，
  孤立分类只能靠猜。算术域里竖线只能是 1，合并后准确率明显提升。
- **渲染线宽必须固定像素值**：跟着源坐标缩放走，遇到坐标尺度异常的样本会涂满整张图。
- **训练数据要肉眼看一眼**：色块、实心三角、尺寸异常，都是数据出错的信号。
- **peft 导入会触发 bitsandbytes**：装过 bitsandbytes 之后，`peft` 导入它时会执行外部命令
  探测 Gaudi 版本，在部分环境下直接挂死，表现为 `get_peft_model` 无响应。
  显存够用就别装 bitsandbytes；必须用 4bit 时先确认它能正常 import。
- **transformers 5.x 的 `quantization_config=None`**：显式传这个参数会让 `from_pretrained`
  走进另一条分支并卡住，只在真的要量化时才传这个键。
- **多模态模型要带 `mm_token_type_ids`**：处理器返回的是 `[1, seq]`，模型按 `[batch, seq]` 用，
  拼 batch 时要去掉 batch 维，否则 M-RoPE 计算会报形状不匹配。
- **DataLoader 在 Windows 上多进程会崩**：数据集含不可 pickle 的对象时用 `num_workers=0`。
- **代理下单连接只有 0.2 MB/s**：所有大文件下载走 `tools/fastdl.py`（并发分段，可到 2~7 MB/s）。
- **Gradle 走 dl.google.com 会被代理的 TLS 打断**（`bad_record_mac`）：仓库源换阿里云镜像。

## 测试

- 单元测试：`packages/core`、`packages/recognizer`（vitest）
- E2E：Playwright（复用系统 Chrome，不单独下载浏览器）
- 识别精度：`models/eval_pipeline.py`（符号分类）、`models/eval_vlm_latex.py`（多模态转写）

## 提交

一次需求一个提交，提交信息格式：`[inkmath] <行为描述>`。
