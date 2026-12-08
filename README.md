# 墨落笔 InkDown

手写算式识别计算器。落笔记式，下笔就行。

识别与求值全在本机完成：不上云、不上传。模型权重第一次使用时下载一次，取完即离线。

## 这是什么

在纸上写算式，停笔一秒，结果就落在**原来那个位置** —— 蓝色的式子是机器读到的，
黑色的答案是算出来的。

- **写完就出结果**：停笔 1 秒自动识别，不需要点"识别"按钮。
- **模型在你机器上**：端侧符号模型 + 本机多模态模型复核，权重下完就不再联网。
- **桌面端和手机端都自带推理服务**：应用在后台拉起 llama-server，退出时确保回收。
- **纸面是无限画布**：写满了拖走接着写，已有笔迹跟着走。
- **认错了能改**：点一下式子里的某个符号，换成别的、加一个、或者删掉。
- **没有账号、没有云端接口**：识别与求值都在本机算。


<div align="center">
  <img src="docs/screenshot-phone.png" alt="手机上的墨落笔" width="260" />
  <img src="docs/screenshot-desktop.png" alt="桌面上的墨落笔" width="620" />
  <img src="docs/screenshot-settings.png" alt="设置面板" width="380" />
</div>

## 下载

试用版（beta）在 [Releases](https://github.com/secret-tangyuan/inkdown/releases) 上，
每个平台两个包：

| 平台 | 产物 | 大小 | 说明 |
| --- | --- | --- | --- |
| Windows x64 | `InkMath-small-setup.exe` | 约 12 MB | 只有应用本体；模型第一次使用时下载 |
| Windows x64 | `InkMath-small.msi` | 约 12 MB | 同上，MSI 版 |
| Windows x64 | `InkMath-full-setup.exe` | 约 620 MB | 内置本地推理服务与模型权重，装完即离线 |
| Windows x64 | `InkMath-full.msi` | 约 620 MB | 同上，MSI 版 |
| Android arm64 | `app-small.apk` | 约 62 MB | 同上，权重靠下载 |
| Android arm64 | `app-debug.apk` | 约 626 MB | 同上，权重内置 |

小包装完就能用 —— 端侧符号模型（1.2 MB）随包带着，写字就能出结果。
想要多模态复核更好认的字，第一次使用时在设置里点「下载」把权重取回来（约 670 MB），
取完就再也不需要网络了。不想下就用完整包。

完整包**模型没变时重装不会重复解压**，只有变了的文件才会重新落盘。

NSIS 与 MSI 都是正式支持的安装器：两者升级时都按文件逐个比，
没变的文件不动，六百多兆的模型不会每次升级都重写一遍。

## 它是怎么算的

```mermaid
flowchart LR
  A[笔迹] --> B[packages/ink<br/>采集与渲染]
  B --> C[packages/recognizer<br/>切分与识别]
  C --> D[端侧符号模型<br/>ONNX · 1.2 MB]
  C --> E[本机多模态模型<br/>Qwen3.5-0.8B · 510 MB]
  D --> F[packages/core<br/>词法 → 解析 → 求值]
  E --> F
  F --> G[结果贴回原位]
```

一句话分工：**识别后端只负责把笔迹转写成式子，求值一律由 `packages/core` 用确定性代码完成**，
所以模型不会"好心算错"；多模态模型读不出来时，端侧模型的结果照样顶上。

两个后端默认**串成级联**：先用端侧符号模型，它的结果解析不成算式时才换多模态模型复核
（设置里的「复核」可以关掉）。

| 后端 | 体积 | 单条耗时 | 作用 |
| --- | --- | --- | --- |
| `symbols-onnx` | 1.2 MB | < 10 ms | InkML 手写训练的符号分类器 |
| `vlm-local` | 510 MB | 约 100 ms | 本机多模态模型，只输出式子，答案仍由 core 算 |

<details>
<summary><b>本地推理服务是怎么起来的</b></summary>

桌面端与移动端都把 llama-server 与模型权重带在应用里，应用启动时在后台拉起它：
不弹窗口、不写开机自启、端口由系统分配（占用就换一个）、退出时确保回收。
小包的权重是从网络取的，取完落在应用私有目录里；完整包的权重随包装好。

- 桌面端日志：`%LOCALAPPDATA%\app.inkmath.desktop\logs\inference\`
- 安卓端日志：应用私有目录的 `files/logs/inference/`
- 设备上没装模型时，小模型在设置里标成不可选，端侧符号模型照常可用。

浏览器版没有拉起本地进程的能力，多模态后端要自己起服务：

```bash
tools\serve-vlm-v2.cmd      # 微调过的 0.8B，固定 8099 端口
```

`npm run dev` 会把 `/vlm/*` 转发到 `127.0.0.1:8099`，不用管跨域。

</details>

## 识别准确率

评测集是 **横排四则运算**（不含上下标、分式、根号 —— 分式的分数线也标成 `-`，
只看符号标签会把分式误判成减号），共 484 条。

| 方案 | 整式逐字符正确 | 字符级相似度 | 语义正确（求值相等） | 体积 | 单条耗时 |
| --- | --- | --- | --- | --- | --- |
| 端侧符号模型（ONNX） | **65.3%** | **0.761** | 53.9% | 1.2 MB | < 10 ms |
| Qwen3.5-0.8B 微调后 | — | — | 31.6% | 510 MB | 约 100 ms |
| Qwen3.5-9B 零样本 | — | — | 5% | 6.3 GB | 4.2 s |
| **级联（符号模型 + 多模态复核）** | — | — | **54.9%** | 1.2 MB + 510 MB | 按需 |

- **语义正确**指识别结果求值后与真值求值相等 —— 用户关心的是算出来的对不对，
  不是逐字符一致（`86` 与 `8 6` 一样对）。
- 孤立符号的准确率是 **87.5%**（模型没见过的 test 划分）。
- 端到端的主要损失在**符号边界切分**而不是分类：

| 式子长度 | 条数 | 语义正确 |
| --- | --- | --- |
| 1–3 个符号 | 284 | 80.6% |
| 4–6 个符号 | 93 | 30.1% |
| 7–12 个符号 | 46 | 8.7% |
| 13 个以上 | 61 | 0% |

  也就是说：**短算式可靠，长算式不行**。InkML 的长表达式把二十多个符号挤在十几个单位宽里，
  切分几乎没有解 —— 这是当前模型的硬伤，不是界面的问题。

## 本地开发

```bash
npm install
npm run dev            # 浏览器打开 http://localhost:5173
```

手机与电脑同一 Wi-Fi 时，用手机访问 `http://<电脑IP>:5173/` 可以直接用手写笔试。

```bash
npm test              # 各工作区的 vitest
npm run typecheck     # 各工作区的 tsc --noEmit
npm run build         # Web
npm run build --workspace @inkmath/desktop   # 桌面（Tauri）
npm run sync  --workspace @inkmath/mobile    # 移动（Capacitor）
cd apps/web && npx playwright test            # E2E
```

从源码打包桌面端 / 安卓端之前，先把推理服务的运行库与权重摆好（不进 Git）：

```bash
tools\prepare-inference-resources.ps1   # 桌面端：运行库与权重，约 670 MB
tools\prepare-mobile-inference.ps1      # 移动端：安卓运行库与权重，约 660 MB
```

只想打小包（权重靠下载）时：

```bash
npm run build:small --workspace @inkmath/desktop   # 桌面小包，不带模型
tools\prepare-mobile-inference.ps1 -SkipWeights    # 安卓只摆运行库
```

安卓构建需要 **JDK 21** 与 Android SDK（platform 37 / build-tools 36、37），
路径写在 `apps\mobile\android\local.properties`。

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

## 发版

打 tag 就自动构建并挂到 Release：

```bash
git tag v0.1.0-beta.1
git push origin master --tags
```

`.github/workflows/release.yml` 出四个产物：Windows 与安卓各有小包与完整包。
模型权重不在 Git 里，CI 从本仓库的 `models-v1` release 取（换模型后重传一次即可）；
小包要下的东西发布在 `resources-v1` release 上，客户端按清单取。

## 文档

- [PLAN.md](PLAN.md) —— 计划、模型选型、实测数据
- [AGENTS.md](AGENTS.md) —— 项目级规范与真源位置
- [docs/design.md](docs/design.md) —— 设计规范
- [docs/ui-spec.md](docs/ui-spec.md) —— 界面与交互需求

## 许可证

[Apache License 2.0](LICENSE)。

模型权重是基于 Qwen3.5 微调而来，基座模型的许可条款同样适用于那些权重。
