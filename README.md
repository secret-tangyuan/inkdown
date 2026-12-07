# 墨落笔

手写算式识别计算器。**落笔记式，下笔就行。** 


## 下载

试用版（beta）在 [Releases](https://github.com/secret-tangyuan/inkdown/releases) 上：
Windows 安装包（NSIS 与 MSI）与安卓 APK（arm64，Android 9 及以上）。

识别、复核、求值都在本机跑。

## 快速开始

```bash
npm install
npm run dev            # 浏览器打开 http://localhost:5173
```

手机与电脑同一 Wi-Fi 时，用手机访问 `http://<电脑IP>:5173/` 可以直接用手写笔试。

## 界面

| 区域 | 内容 |
| --- | --- |
| 纸面 | 笔迹与规整后的算式；停笔 1 秒自动识别，结果落在原位置 |
| 底部工具条（dock） | 撤销 / 笔 / 橡皮 / 点选 / 拖动（可直接使用）；图标上方的小三角是它们的设置 |
| 工具柜 | dock 最右的按钮，点开是全部工具，每个工具 1:2 长方形、钉子在右边 |
| 设置面板 | 只放工具之外的东西：识别模型、复核、规整、识别详情、关于；从设置按钮上方弹出 |

- 改设置**立即生效**，不用保存、不用关面板。
- 点浮层或面板**外面立刻消失**。
- 笔、橡皮、点选、拖动四种模式**互斥**，图标高亮当前模式；再点一次当前模式回到笔。
- 纸面是**无限画布**：拖动工具平移纸面，已有笔迹跟着走；它的设置里有"回到笔迹"。
- 点选工具点一下规整后的符号，可以**改成别的符号、在前面或后面加一个、或者删掉**；
  手动改过的行在笔迹不变时以修改为准。
- 清空纸面要把滑块**拉到底**才执行，清空后可用撤销恢复。
- 识别详情里有每个符号的置信度与逐步运算过程。**置信度拿不到就不显示**，
  不编百分比。

## 目录

| 路径 | 内容 |
| --- | --- |
| `packages/core` | 统一 IR、递归下降解析、确定性求值；几何与函数的类型契约 |
| `packages/ink` | 指针事件采集、压感笔迹渲染、防掌托、橡皮 |
| `packages/recognizer` | 符号分割、笔画栅格化、ONNX 分类后端、本地多模态后端 |
| `apps/web` | PWA 主体，可安装到桌面与手机 |
| `apps/desktop` | Tauri v2 桌面壳 |
| `apps/mobile` | Capacitor 移动壳 |
| `models` | 数据渲染、训练、导出与评测脚本 |
| `tools` | 下载器、工具链安装、图标生成、推理服务启动、离线精度评测 |
| `docs/ui-spec.md` | **界面与交互需求真源** |

## 识别后端

后端通过 `packages/recognizer/src/backends` 的注册表接入，业务代码只认 `id`：

| id | 说明 | 体积 | 单条耗时 |
| --- | --- | --- | --- |
| `symbols-onnx` | InkML 手写训练的符号分类器，ONNX + onnxruntime-web | 1.2 MB | <10ms |
| `vlm-local` | 本机多模态模型（Qwen3.5-0.8B 微调），只输出式子，答案由 `packages/core` 算 | 510 MB | 约 100ms |

两个后端默认**串成级联**：先用端侧符号模型，它的结果解析不成算式时，
自动换多模态模型复核（设置里的「复核」可以关掉）。

#### 本地推理服务

**桌面端与移动端自带推理服务**：安装包里已经内置了 llama-server 与模型权重，
应用启动时在后台拉起它（不弹窗口、不写开机自启），关闭时确保回收。
端口由系统分配，占用就换一个；桌面端日志写在
`%LOCALAPPDATA%\app.inkmath.desktop\logs\inference\`，安卓端写在应用私有目录的
`files/logs/inference/`。

从源码构建前先摆好推理服务的文件：

```bash
tools\prepare-inference-resources.ps1   # 桌面端：运行库与权重，共约 670 MB
tools\prepare-mobile-inference.ps1      # 移动端：安卓运行库与权重，共约 660 MB
```

安卓版运行库取自 llama.cpp 官方发布包（arm64），随 APK 装进原生库目录，
权重在首次启动时从安装包里拷进应用私有目录，之后不再重拷。
设备上没装模型时，小模型在设置里标成不可选，端侧符号模型照常可用。

**浏览器版需要自己起服务**（浏览器不能拉起本地进程）：

```bash
tools\serve-vlm-v2.cmd      # 微调过的 0.8B（Q4_K_M，510 MB），固定 8099 端口
```

浏览器里 `npm run dev` 会把 `/vlm/*` 转发到 `127.0.0.1:8099`，无需处理跨域。

### 识别与求值的分工

识别后端只负责**把笔迹转写成式子**；求值一律由 `packages/core` 的递归下降解析器完成，
模型不参与计算，因此不会"好心算错"。几何与函数求解沿用同一套分工。

## 识别准确率

评测集是 **横排四则运算**（不含上下标、分式、根号 —— 分式的分数线也标成 `-`，
只看符号标签会把分式误判成减号）。共 484 条。

| 方案 | 整式逐字符正确 | 字符级相似度 | 语义正确（求值相等） | 体积 | 单条耗时 |
| --- | --- | --- | --- | --- | --- |
| 端侧符号模型（ONNX） | **65.3%** | **0.761** | 53.9% | 1.2 MB | <10ms |
| Qwen3.5-0.8B 微调后 | — | — | 31.6% | 510 MB | 约 100ms |
| Qwen3.5-9B 零样本 | — | — | 5% | 6.3 GB | 4.2s |
| **级联（符号模型 + 多模态复核）** | — | — | **54.9%** | 1.2 MB + 510 MB | 按需 |

- **语义正确**指识别结果求值后与真值求值相等 —— 用户关心的是算出来的对不对，
  不是逐字符一致（`86` 与 `8 6` 一样对）。
- 孤立符号的准确率是 **87.5%**（模型没见过的 test 划分）。
- 端到端的主要损失在**符号边界切分**而不是分类。按式子长度分开看：

| 式子长度 | 条数 | 语义正确 |
| --- | --- | --- |
| 1–3 个符号 | 284 | 80.6% |
| 4–6 个符号 | 93 | 30.1% |
| 7–12 个符号 | 46 | 8.7% |
| 13 个以上 | 61 | 0% |

  也就是说：**短算式可靠，长算式不行**。InkML 的长表达式把二十多个符号
  挤在十几个单位宽里，切分几乎没有解，这是当前模型的硬伤，
  不是界面的问题。几何与函数求解要覆盖长式子，得先换分割方案。

评测脚本：

```bash
node tools\audit_browser.mjs       # 浏览器内跑真实链路，按引擎与数据集出报告
node tools\audit_semantic.mjs      # 语义级对比：端侧 / 多模态 / 级联
node tools\audit_dump.mjs          # 导出逐条结果，离线分析用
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

产物位置：

| 端 | 产物 |
| --- | --- |
| Windows | `apps\desktop\src-tauri\target\release\inkmath-desktop.exe` |
| Windows 安装包 | `apps\desktop\src-tauri\target\release\bundle\nsis\墨落笔_0.1.0_x64-setup.exe` |
| Android | `apps\mobile\android\app\build\outputs\apk\debug\app-debug.apk` |

Android 需要 JDK 17 与 Android SDK（platform 34 / build-tools 34.0.0），
路径写在 `apps\mobile\android\local.properties`。

## 文档

- [PLAN.md](./PLAN.md) —— 计划、模型选型、实测数据
- [AGENTS.md](./AGENTS.md) —— 项目级规范与真源位置
- [docs/design.md](./docs/design.md) —— 设计规范
