# 墨落笔 InkDown · 设计规范

这份规范描述界面长什么样：色板、字体、圆角、间距、控件尺寸、图标、动效、断点、文案语气与素材规格。
取值全部来自代码里的实际用法（`apps/web/src/styles.css` 与 `apps/web/src/app.ts`），不是设想 ——
改样式时先改这里，再改样式表。

## 已有约束

- 动效从触发点起算，先快后慢缓动到目标位置；往返同曲线同时长
- 不用原生 alert / confirm / prompt
- 页面主体不大面积使用液态玻璃
- 图标用成熟图标集，不手绘 SVG path

## 色板

色板定义在 `apps/web/src/styles.css` 顶部的 `:root` 里，是唯一的取值来源；
组件里不再写第二份颜色。

| 变量 | 值 | 用途 |
| --- | --- | --- |
| `--paper` | `#faf7f0` | 纸面底色，也是工具柜与 PWA 的背景色（`manifest.webmanifest` 的 `background_color` 与 `theme_color` 同值） |
| `--rule` | `rgba(38, 52, 72, 0.055)` | 纸面的横格线 |
| `--ink` | `#17202e` | 墨色：正文、笔迹、规整结果里的黑色部分 |
| `--ink-2` | `#55616f` | 次级文字：说明、标签、图标默认色 |
| `--print` | `#2A4EC4` | 主题靛蓝：规整后的式子、选中的控件、主按钮 |
| `--warn` | `#c2740a` | 提示色：模型还没下载这类「不是故障但要说一句」的状态 |
| `--danger` | `#c0392b` | 危险色：删除、识别失败 |
| `--tool-bg` | `rgba(255, 255, 255, 0.9)` | 浮层、面板、工具条的底 |
| `--tool-line` | `rgba(23, 32, 46, 0.1)` | 浮层与面板的细边框 |
| `--shadow` | `0 1px 2px rgba(23, 32, 46, 0.05), 0 10px 28px rgba(23, 32, 46, 0.09)` | 浮层与工具条的轻阴影，两层：一层贴地、一层散开 |
| `--line-height` | `46px` | 纸面横格的间距 |
| `--font` | 见下节 | 字体栈 |

半透明的强调色底一律由上面几个颜色按比例调出来，不另立变量：

- 靛蓝底：`rgba(42, 78, 196, 0.12)`（选中态按钮）、`0.1`（徽章与词元标签）、`0.08`（按下）
- 墨色底：`rgba(23, 32, 46, 0.05)`（hover）、`0.06`（图标底、分段控件槽）、`0.07`（状态徽章）、`0.08`（分隔线）
- 靛蓝深一档：`#23409f`，主按钮与「检查更新」的 hover

纸面上的笔迹是画在 canvas 上的，不走 CSS，所以颜色另有三个常量，与 CSS 同值 ——
改一处要同时改：`INK_COLOR = '#17202e'`、`PRINT_COLOR = '#2A4EC4'`、
`DANGER_COLOR = '#c0392b'`（`apps/web/src/app.ts`）。

## 字体

`--font` 的字体栈：

```
-apple-system, BlinkMacSystemFont, "Segoe UI Variable", "Segoe UI",
"PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif
```

只用系统字体栈，不引外部字体文件：应用要在完全离线的机器上跑，
引字体就得多几百 KB，还得处理加载与回退，而系统字体在中英文与各平台上都齐。
中文那几项（PingFang SC / Microsoft YaHei / Noto Sans SC）覆盖 macOS、Windows 与 Android 的默认中文字形。

纸面上的式子也画在 canvas 上，字体不取自 CSS，而由 `packages/ink/src/typeset.ts`
的 `typesetFont()` 生成同一套字体栈（少一项 Noto Sans SC），字重 520。

字号：

| 位置 | 字号 / 字重 |
| --- | --- |
| 品牌名 `.brand` | 15px / 620 / letter-spacing 0.04em |
| 面板标题 `.panel-title` | 15px / 600 |
| 纸面提示 `.hint` | 15px / 500 |
| 工具块名 `.block-name` | 13.5px / 600 |
| 字段标签 `.field-label` | 12.5px |
| 字段值 `.field-value` | 12px / 600 |
| 说明 `.field-note` | 11.5px / 行高 1.55 |
| 选项名 / 副标 | 13px / 600 与 11px |
| 识别详情行 | 12px；标题 13px / 600 |
| 引导正文 | 13px / 行高 1.6 |
| 顶栏状态徽章 | 11px / 600 |
| beta 标签 | 10px / 700 / letter-spacing 0.1em |

字重用了 520 / 560 / 620 / 650 这些非百位值：系统字体多数是可变字体，
细一点更耐看；不支持可变字重的回退字体按最近的可用字重渲染，不会掉成方框。

## 圆角

| 元素 | 圆角 |
| --- | --- |
| 工具条、设置面板、工具设置窗口 | 18px |
| 工具浮层、点选浮层、工具柜瓦片 | 16px |
| 工具按钮、模式按钮、色板按钮、滑动条轨道 | 12px |
| 分段控件外槽 | 11px（槽内按钮 8px） |
| 文本按钮、输入框、图标底 | 8px |
| 钉子按钮、面板关闭按钮 | 9px |
| 色板色块 | 9px（内圈小色点 5px） |
| 点选按键、引导按钮、滑动把手 | 10px |
| 词元标签、编辑标记 | 7px |
| 徽章、状态胶囊、进度条 | 999px（胶囊） |
| 底部抽屉（窄屏工具柜） | 20px 20px 0 0 |

## 间距

| 位置 | 值 |
| --- | --- |
| 工具条内边距 / 按钮间隙 | 5px / 2px |
| 工具条离底 | 18px + 安全区 |
| 浮层与面板离底 | 76px + 安全区（工具按钮高 44 + 小三角命中区 20） |
| 浮层内边距 | 12px 13px |
| 面板内边距 | 12px 14px 14px |
| 设置块上下留白 | 12px（首块 2px） |
| 设置块正文左缩进 | 35px（与 26px 图标 + 9px 间隙对齐） |
| 字段间隙 | 6px（字段内）/ 10px（块内） |
| 词元标签间隙 | 5px |

## 控件尺寸

| 元素 | 尺寸 |
| --- | --- |
| 工具按钮 | 44 × 44（图内图标 21 × 21）—— 手指点得准的下限，桌面也照这个来 |
| 顶栏 | 高 50px + 安全区，左右留白 14px |
| 工具块图标底 | 26 × 26（图标 15 × 15） |
| 钉子按钮 | 28 × 28（图标 16 × 16） |
| 面板关闭按钮 | 30 × 30（图标 17 × 17） |
| 工具柜图标 | 24 × 24 |
| 色板色块 | 30 × 30 |
| 点选按键 | 高 44，6 列 × 3 行 |
| 滑动清空轨道 / 把手 | 高 38 / 把手 32 × 32 |
| 设置面板宽 | min(420px, 100vw - 20px) |
| 工具设置窗口宽 | min(360px, 100%) |
| 工具柜网格 | minmax(168px, 1fr)，瓦片 2:1 |

## 图标集

用 Tabler Icons（MIT 许可，`@tabler/icons` ^3.55.0），以 `?raw` 形式内联进 JS bundle：

```ts
import pencilIcon from '@tabler/icons/outline/pencil.svg?raw';
```

内联而不是引成图片或图标字体：一次额外请求都不要，颜色跟着 `currentColor` 走，
也不必另配雪碧图。图标本身不带尺寸，尺寸由 CSS 定（`.tool svg { width: 21px; height: 21px; }`）。

用到的图标（`apps/web/src/app.ts` 的导入）：`arrow-back-up`（撤销）、`pencil`（笔）、
`eraser`（橡皮）、`pointer`（点选）、`hand-move`（拖动）、`border-style`（框选）、
`apps`（工具柜）、`settings`（设置）、`x`（关闭）、`list-details`、`cpu`（识别）、
`cloud-download`（资源）、`refresh`（更新）、`align-left`（规整）、`palette`（色板）、
`pinned` / `pinned-off`（钉子）、`trash`（删除）。

不手绘 SVG path，不画同名图标换风格，不用 emoji，也不用文字代替图标。

## 动效

曲线用 CSS 内置的三种缓动，不自定义 cubic-bezier：

| 场景 | 取值 |
| --- | --- |
| 工具按钮 hover / 选中 | `background 0.16s ease, color 0.16s ease` |
| 分段控件切换 | `background 0.16s ease, color 0.16s ease` |
| 下载进度条 | `width 0.2s ease-out` |
| 开屏遮罩淡出 | `opacity 0.4s ease` |
| 状态胶囊入场 | `statusIn 0.16s ease-out`（自上而下 4px） |
| 状态圆点呼吸 | `statusPulse 1.1s ease-in-out infinite`（透明度 0.25↔1，缩放 0.75↔1） |

所有过渡从触发点起算（入场动画的位移方向就是它出现的位置），
往返用同一条曲线、同一个时长；命中态切换（hover、选中）一律 0.16s。

`@media (prefers-reduced-motion: reduce)` 下把状态胶囊的入场与呼吸都关掉。

## 响应式断点

| 断点 | 变的是什么 |
| --- | --- |
| `max-height: 480px` | 矮视口（横屏手机）：点选浮层整体压扁 —— 间隙 7px、按键高 36px、模式按钮最小高 32px，整层才落在工具条上方，不盖住小三角 |
| `max-width: 640px` | 工具柜从全屏改成底部抽屉（最高 74vh，顶部圆角 20px）：手机上整屏只为几个工具，空得像个没加载出来的页面 |
| `max-width: 400px` | 工具条收紧：内边距 4px、间隙 1px，分隔线留白收成 6px 2px |
| `max-width: 359px` | 极窄屏（320 一类的老机器）：工具按钮统一退到 38 × 38，图标 19 × 19 —— 宁可统一缩小，也不让某个按钮被压扁成 33px |
| `prefers-reduced-motion: reduce` | 关掉状态动画 |

工具条**不能加 `overflow`**：小三角的设置入口往上探出 20px 的命中区，
工具条一旦自己会滚，那块命中区就被裁掉，既看不见也点不到。

## 文案语气

- **说真实状态，不说「加载中」**。模型还没起来就写「正在启动本地推理服务」，
  权重还没下载就写「小模型还没下载」，就绪了才撤掉提示。加载提示不自己消失 ——
  它反映的是当下状态。启动画面上那行字同理（`apps/web/src/splash.ts`）。
- **不用原生 alert / confirm / prompt**。提示走界面里的状态胶囊、面板与说明文字。
- **先说是什么，再说怎么办**。资源面板里写清楚缺哪些、要多少 MB、放在哪，
  而不是只丢一句「下载失败」。
- **说人话，不用内部术语**。界面上出现的是「笔」「橡皮」「点选」「框选」，
  不是「pen 工具」「region block」。
- **提示要具体**：「笔画粗一点更容易被识别」「清空纸面后可以用撤销恢复」，
  不写「设置已更新」这种没有信息量的话。
- **认错了就承认**。只标出看不懂的那一个符号，其余照常显示；
  错误提示指向真实存在的符号，不指向不存在的位置。

## 素材规格

| 素材 | 位置 | 要求 |
| --- | --- | --- |
| 开屏视频 | `apps/web/public/splash.mp4` | 约 5 秒，引子性质（纸飘入、笔落下写出徽章、末帧定格 logo）；静音播放；视频自身压到 72% 不透明度、遮罩 `pointer-events: none`，动画期间也能写；解码失败或自动播放被拦时立刻撤掉遮罩 |
| Web 图标 | `apps/web/public/icons/` | `icon-192.png` / `icon-512.png`（普通）、`maskable-192.png` / `maskable-512.png`（可遮罩） |
| 桌面图标 | `apps/desktop/src-tauri/icons/` | `32x32.png`、`128x128.png`、`256x256.png`、`512x512.png`、`icon.icns`、`icon.ico`、`icon.png` |
| 安卓图标 | `apps/mobile/android/app/src/main/res/` | `mipmap-*/ic_launcher.png`、`ic_launcher_round.png`、`ic_launcher_foreground.png`，以及 `drawable/ic_launcher_background.xml`、`drawable/splash.png` |
