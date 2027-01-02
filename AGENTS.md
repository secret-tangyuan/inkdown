# InkDown 项目级规范

本文件记录**项目专属**的内容：真源位置、架构约定、踩过的坑。
通用规范（提交格式、提交前的检查）见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 项目定位

手写算式识别计算器。写完抬手出结果，识别与求值本地优先。

## 动手之前：复述 → 查证 → 再动手

用户提要求之后，**先按自己的理解把指令快速复述一遍**（一两句，说清要解决什么），
再动手查证，然后**指出查证结果**，最后才动手改。

| 环节 | 要做的 |
| --- | --- |
| 复述 | 用自己的话说一遍需求，点明关键点（要改哪个、期望是什么）。复述错了当场纠正比改完再返工便宜 |
| 查证 | 真的去看代码、跑命令、查现状。**不要凭印象回答**：说"下不到"之前先 curl 一下；说"这段没实现"之前先 grep |
| 指出 | 把查证结果说清楚：是确认的 bug、是环境限制、还是原本就那样。已经发现的 bug 可以不再查，直接说结论 |
| 动手 | 查证完了再改。改完把实际做了什么说清楚 |

可以跳过的查证：**已经发现的 bug**（不用再确认一遍）、
**明显的意图**（用户已经说清要什么）、**纯偏好类要求**（样式、文案）。

反过来：**"我以为是这样"不算查证**。涉及"能不能、会不会、有没有"的判断，
要么拿出命令输出，要么明说这是推测。

## 真源位置

| 内容 | 真源 |
| --- | --- |
| 算式解析 / 求值 / IR | `packages/core` |
| 笔迹采集与渲染 | `packages/ink` |
| 识别后端、分割与解码 | `packages/recognizer` |
| 模型训练 / 导出 / 评测集 | `models/` |
| Web / PWA 壳 | `apps/web` |
| 桌面壳（Tauri） | `apps/desktop` |
| Windows 安装器（自研，界面是 WebView2 里画的 HTML） | `apps/installer` |
| 移动壳（Capacitor） | `apps/mobile` |
| 下载器与工具链脚本 | `tools/` |

跨端共用代码一律回真源改，不在壳里手改副本。

## 架构：一条笔迹怎么变成结果

```
packages/ink   InkCapture 采集指针事件 → Stroke[]（点带 x/y/p/t；r 是笔宽占字高的比例）
      │
apps/web/src/app.ts   停笔 1 秒（IDLE_DELAY_MS）触发 recognize()
      │
packages/recognizer
  ├─ page.ts       analyzePage：按垂直间隙分行 → Row[]（唯一的分行真源）
  ├─ scene.ts      一行 → 原子（按笔画过分割）+ 相邻间隙
  ├─ classify.ts   分类器给前 k 个候选与概率（不给 argmax）
  ├─ resolve.ts    束搜索：切分与标签一起解，每行给一个连续分
  ├─ score.ts      打分项与权重（分类、边界、文法、形状先验）
  ├─ onnx 后端     纯横排的行走求解器；带分式/根号/角标/竖式的行仍走老路
  │                （几何切分 → decode.ts 的 refineSegments 局部拆/合
  │                → raster.ts 栅格化 → ONNX 分类 → 带置信度的 token）
  ├─ vlm 后端      每行渲染成 PNG → llama-server 转写 LaTeX → tokenize（不给置信度）
  └─ cascade.ts    按行复核：首选结果这一行不可用（apps/web/src/accept.ts），
                   才把这一行送备用后端；备用后端失败时仍交出首选结果，
                   并附 note 说明复核没跑成
      │
packages/core   lex → parse（递归下降）→ evaluate → formatNumber / explainSteps
```

只有读多个文件才看得出来的事实：

- **包之间没有构建步骤**：`@inkdown/core|ink|recognizer` 的 `main` 直接指向 `src/index.ts`，
  Vite（`apps/web/vite.config.ts`）与 tsconfig 用别名指到源码。改包立即生效，不用先 build。
- **依赖方向**：`core` 零 DOM、零依赖；`recognizer` 依赖 `ink`（类型与 `referenceHeight`）
  和 `core`（只拿 `lex` / `parse` 做语法合法性检查）；`apps/web` 依赖三者。
  `decode.ts` 的 `SyntaxCheck` 由调用方注入，识别层不反向依赖界面层。
- **置信度是可选字段**：ONNX 后端给 `confidence`，多模态后端留空。
  界面拿不到就不显示，`evaluateLine` 里没有置信度时也不会把结果判成"未知"。
- **置信度低不等于结果未知**：整行**最低**的那个符号置信度低，
  只说明"这一笔可能认错"——手写的加号常被端侧模型认到置信度 4%，
  但 `1+1=2` 这个结果照样是对的。
  以前界面拿这个数把答案换成「= ?」，最基础的算术就没答案了。
  现在置信度只提示（「识别得不够自信，建议核对一下写的内容」），结果照常给。
  判成未知的只有真的算不出结果的时候。
- **笔宽存的是比例**：`Stroke.r` 相对字高，渲染与行图再按 `referenceHeight` 换算成像素，
  所以同一档粗细在手机小字与桌面大字上归一化后一致。
- **纸面是无限画布**：笔迹存的是世界坐标，画布只是窗口（`screen = world + view`，
  见 `apps/web/src/viewport.ts`）。`InkCapture` 用 `offset()` 把屏幕坐标换回世界坐标，
  用 `enabled()` 在点选/拖动模式下不收笔画；拖动只改视野，不改已有笔迹。
  笔、橡皮、点选、拖动四种模式互斥，再点一次当前模式回到笔。
- **撤销/重做是一条统一时间线**：笔迹与题区/注释/图象/几何的操作按发生顺序排
  （`apps/web/src/undo.ts` 的 `Timeline`），重做只在重做栈非空时可用；
  采集层的撤销栈只负责恢复笔迹，什么时候算一步由界面层定。
  调试用的 `data-*`（`strokes` / `recognized` 等）只在自动化
  （`navigator.webdriver` 为真）下写，生产环境不每帧改 DOM。
- **分行只有一处**：`packages/recognizer/src/page.ts` 的 `analyzePage` 把笔画分成行，
  界面（`apps/web/src/app.ts` 的 `computeRows`）与识别后端用的是同一批行 ——
  以前两边各分一次，靠 bbox 重叠对回来，边界笔画可能归错行。
- **点选手动能改识别结果**：`packages/recognizer/src/reading.ts` 把一行的修改记成
  `{ base, slots }`，按行的笔画签名缓存；笔迹没变时以手动修改为准，不会被重新识别覆盖。
  修改作用到结构树的叶子上（有分式的行也改得动），插入的符号没有原始包围盒，
  渲染时排在它前一个符号的右边。
- **覆盖原位是逐符号贴合**：每个字形的墨迹盒（`apps/web/src/overlay.ts` 的 `fitInk`）
  映射到该符号原来的包围盒，而不是整行按统一字号排版。
  `app.ts` 里的 `Placement`（规整后每个符号的矩形）是点选命中与贴合渲染共用的依据。
- **识别结果按行对回纸面**：`app.ts` 用 `analyzePage` 算各行包围盒，
  按 bbox 重叠把 `result.lines` 对回各行；结果按行的笔画签名缓存，
  `renderMode` 决定规整后是替换原笔迹（`replace`）还是保留（`keep`）。
- **桌面壳只做两件事**：创建窗口、托管推理服务（`inference.rs` 暴露
  `inference_status` / `inference_start` / `inference_stop`）。前端产物直接用
  `apps/web/dist`（`frontendDist`）；前端经 `apps/web/src/desktop.ts` 调
  `__TAURI_INTERNALS__.invoke`，并在桌面端反注册 Service Worker。
- **移动壳也托管推理服务**：`InferencePlugin` 在安卓应用内起 llama-server，
  前端经 `apps/web/src/mobile.ts` 调 Capacitor 插件；`apps/web/src/host.ts`
  按宿主把两边的调用收成一套。推理服务没就绪时，多模态后端不进识别链路。
- **生成物不入库**（见 `.gitignore`）：`models/out/`、`data/raw/`、
  `apps/web/public/{models,data,ort}/`、`apps/desktop/src-tauri/resources/`。
  其中 `public/models` 由 Vite 的 `copyAssets` 插件在 dev/build 启动时从 `models/out` 拷入
  （`symbols.onnx`、`symbols.vocab.json`）；onnxruntime 运行库放在
  `packages/recognizer/assets/ort/`，由后端用 `?url` 引入；
  `public/data` 由 `models/export_eval_data.py` 写入。

## 题区与代数

题区是纸面上的一道题：框里的式子是要算的，框外的等式给它提供变量的值。

代值的顺序是**先展开、再代入**：`a(a+1)+b` 先展开成 `a²+a+b`，
再把题区里的 `a=1` 代进去成 `1+1+2`。详情面板展示的是代过值的那一版。

**纸面上写的是符号级的代值**：上面写着 `a = 1`，下面那个 `a` 就画成 `1`，
不是画成"一个还不知道的 a"。逐符号贴合的渲染模型照旧成立，
点选修改也照旧能改那个符号（改的还是原来的那个变量）。
有多个候选值（`x` 可以是 2，也可以是 3）时还是画变量：画哪个都不对。

| 环节 | 真源 |
| --- | --- |
| 展开、合并同类项 | `packages/core/src/algebra/expand.ts` |
| 代入、代值后的展示 | `packages/core/src/substitute.ts` |
| 多值变量（`x = 2, 3`）的逐组合求值 | `packages/core/src/multi.ts` |
| 解方程、解不等式 | `packages/core/src/algebra/solve.ts` |
| 题区分组与上下文的变量 | `apps/web/src/problems.ts` |

### 题区树与作用域

题区（框）是**覆盖信号**，不是唯一的分块方式：

- 纸面先按横向的空白分成竖带；没框的行各自成题，同一带里其余行是它们的上下文。
- 框里的行就是一道题，哪怕它们隔着一条空白 ——
  一个横排的式子被切成两半，框一下就知道这是一个式子。
- 框可以套框：大框是小题区的上下文（`buildRegionTree` 按包含关系排树，
  交叉的框当兄弟，谁也不套谁）。

变量在题区之间按两条规矩流：

| 方向 | 是什么 | 同名时谁说了算 |
| --- | --- | --- |
| 往下 | 大题区定下的值进到小题区 | 大题区（外层优先） |
| 往上 | 小题区算出来的结果回流给大题区 | 大题区自己定过同名变量时不覆盖 |

合并的顺序集中在 `problems.ts` 的 `mergeScope` 一处（`OUTER_WINS`），
要改成内层优先只改那一个常量。

几条定下来的规矩：

- **数字之间的加法不折叠**：1+1+2 还是 1+1+2。
  用户写下的样子比折成一个数更有用 —— 折了之后看不出原来算的是什么。
  乘法与幂照常折：2×3 就是 6，1² 就是 1
  （后者是变量代值之后留下的痕迹，不折掉会写成 1²+1）。
- **没有未知量的式子不展开**：2+3×4 保持原样。
- **一个字母后面跟括号是相乘**（`a(b+1)`），不是函数调用。
  已知函数名（sqrt、sin 这些）走函数那条路。
- **`x = 2, 3` 是一组候选值，不是一条赋值**：解析成 `solutionSet` 节点，
  左边得是变量名才有这个意思。下面用到 x 的式子会把每个组合都算一遍。
- **等式分三种**：两边都是数时比相等；一边是变量名、右边能算出来时是赋值
  （`x = 3`，不给答案）；两边算不出数时是方程，解出来按 `x1=2,x2=-2` 写 ——
  编号是给多解区分用的，只有一个解时不编号（`a+1=4` 解成 `a=3`，不是 `a1=3`）。
- **不等式先判真假，再解范围**：`x ≠ 3` 在已知取值下成立就说成立，
  不成立就解出 `x≠3` 这样的边界。
- **分式的括号只在需要时留**：a/b、a/(b+c)、(a+b)/c。
- **讲解步骤要带上下文**：`explainSteps(expr, ctx)` 不带上下文的话，
  `x + 1` 的第一步就是 NaN，看着像算错了。上下文里定了值的变量，
  中间值就是那个值。

### dock 与引导

- **dock 默认只留置顶的工具**（`settings.dockShowFrequent` 默认关）。
  一排挤挤挨挨的图标看着乱，真正天天用的钉上去反而更快。
  例外是**当前正在用的那个工具**：它没置顶也留在右组里 ——
  不然用户进了框选模式，那个按钮不见了，连怎么退出来都不知道。
  没置顶的工具从工具柜（dock 右边的按钮）里拿，工具柜里点一下图钉就钉上去；
  模式类工具从工具柜点开后有「切到 XX」按钮。
- **初次启动有引导**（`apps/web/src/guide.ts`）：聚焦一步、点「完成」走下一步，
  左上角能退出。看过之后记在 `localStorage` 的 `inkdown.guide.v1` 里，
  不再自动弹；顶栏的问号（`#btn-help`）随时能再叫回来。
  引导要等启动画面撤了才出现（`splash.ts` 的 `onSplashDone`），
  两层遮罩叠在一起会看不清。
  E2E 里用 `e2e/support.ts` 的 `withoutGuide` 跳过它 ——
  那层幕布盖住纸面，写不了东西。

## 函数图象小模块

函数模块是一块坐标轴加一条曲线：画布状态在 `apps/web/src/graph.ts`（`GraphModule`），
解析式识别、采样与拟合在 `packages/core/src/plot.ts`（纯函数）。

- **十字呼出坐标轴**：函数模式（`graph`）下画一横一竖两条线，交点就是原点，
  两条线的范围就是模块范围；一个单位多少像素跟着模块大小走。范围是两条线段的并集，
  纸面平移到负坐标后也照常建模块。
- **解析式与手画曲线分两层**：旁边手写的 `y = f(x)` 或 `x = g(y)` 挂到矩形距离最近的模块上
  （≤ 140px），显示的是解析式；用户自己画的那条存在 `own` 里，解析式那一行擦掉后恢复。
  绑定只在识别之后、新建模块之后、撤销/重做之后做，不在绘制里改状态。
  画线时贴着已有解析式就自动贴合（按解析式重新采样），不覆盖用户写的式子。
  **右边没有变量的式子不挂**：`x = 3`、`y = 2` 是在给变量赋值，不是解析式 ——
  挂上去会把旁边的模块画成一条竖线/水平线。要画竖线 `x = 3`，手画一条竖线就会校准成 `x = c`。
- **拟合只是校准**：直线用正交（PCA）拟合，斜率超过 6.7 的写成 `x = k·y + c`，
  偏角不到 3° 的直接当竖直线 `x = c`；看不懂的曲线不擅自定函数，
  弹「二次函数 / 其他函数」让用户选 —— 二次函数拟合 `y = ax² + bx + c`（中心化缩放后解，
  残差太大时提示不太像），其他函数保留原笔迹折线。
- **采样与贴合**：采样返回若干段连续的点，渐近线处断开，不画假的竖线；
  贴合判定按点到折线的距离（容差 `clamp(unit × 0.35, 8, 18)` 像素，七成以上的点在容差内）。
- **点按与删除**：手势对角线不到 24px 是点按 —— 点在模块里选中它并弹「删除」，
  点在外面取消；工具面板里能「清空图象」。模块的增、改、删都进统一时间线。
- 坐标轴带整数刻度数字与轴名；解析式标签按屏幕位置放（模块顶边太靠上就放模块里面）。
- 坐标轴模块只画图，不参与识别与求值。

## 几何线段

几何模式（`geo`）只画图元：点与线段。模型在 `apps/web/src/geo.ts`（`GeoModel`，
纯逻辑、不碰 DOM），本轮没有几何求解或证明。

- 点一下空白放一个点；从一个点拖到另一个点连成线段；
  拖到空白处会先在终点补一个点再连上。
- 命中半径跟着字高走（`referenceHeight × 0.4`，夹在 22–40px，没有笔迹时 24px）：
  半径内的点吸附到现成的点上，同一个位置不会重复放点，两点之间已有的线段不会重复连；
  拖动时终点吸上去了，会在那个点外面画一圈光晕。
- 点一下现成的点或线段就选中，旁边弹「移动 / 删除」；点过「移动」之后拖动就是移动这个点，
  落点与另一个点重合时退回原位。Esc 取消，Delete 删除，工具面板里能「清空几何」。
- 点按创建顺序标字母（A、B、C…），删了点不回收字母。
- 画出来的点与线段存在界面状态里，不进笔迹；增删改都进统一时间线
  （撤销一条线段时，只把这条线段顺带补出来的、别的线段没用到的点一起撤掉）。
  `#app` 的 `data-geo` 暴露点数、线段数与坐标供 E2E 断言（只在自动化里写）。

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

**模型可以挑解释器，但绝不给数。** 六个解释器（算式、赋值、恒等式、方程、
不等式、解集）在 `packages/core/src/interpret.ts` 一处注册，
界面只调 `interpret(...)`，不再认识 equation / inequality 这些形态。
多模态后端可以带 function calling 让模型挑一个
（`packages/recognizer/src/vlm/backend.ts` 的 `interpreterTools`）：
模型挑错或没挑，core 按自己的顺序兜底，数值一律 core 算。

实测（2026-12）：llama.cpp 的 Qwen3.5 模板能把工具说明渲染进提示词，
但现在这份多模态权重不会真的调工具 —— `tool_choice: 'auto'` 与
`'required'` 都只回散文（`required` 那次还自己算了一遍数）。
所以 `useTools` 默认关着：开着只是让提示词多一段说明，
转写质量没变，解释器还是 core 挑。

## 横排求解器

纯横排的一行现在走求解器：**切分与标签一起解出来**，不是先切好再分类。
分式、根号、角标也在求解器里（作为带分数的候选参与竞争），
竖式还走老路（列检测器认得出骨架，求解器不会）。

```
Row ──scene.ts──→ 原子（笔画级）+ 相邻间隙
                      │
                 classify.ts  每个候选区间的前 k 个标签与概率
                      │
                 structures.ts 分式、根号、角标的带分数候选（几何先验）
                      │
                 resolve.ts  束搜索：下一个字形吃几个原子、是什么标签，
                 │          或者这一段是个结构（槽各自递归求解）
                 │
                 score.ts    分 = Σ 分类项 − Σ 边界项 − Σ 文法项 − 收尾项
```

四条不变式：

1. **标签只来自分类器的 top-k**（默认 8 个）。别的层只能重排候选，不能凭空给标签。
2. **几何只给候选与先验，且都带分数**：原子、间隙、形状先验（点、减号）、结构候选。
3. **文法是软约束**：`packages/core/src/grammar.ts` 的 `grammarCost` 只贡献代价，
   不做 0/1 裁决。非法接法扣大分（8），可疑的接法扣小分（0.2~0.4）。
4. **每行输出一个连续分**，复核与否由分数与"能否解析"一起定（`apps/web/src/accept.ts`）。

**结构是候选，不是判决**（阶段 3）：分式与根号在 `structures.ts` 里是
带分数的候选，与行内符号在同一条路上争总分 ——
"这根横杠是分数线"与"这根横杠是行内的减号"由总分裁决，
而不是几何先定了结构、分类器只能在框里认符号。
结构在文法里是**一个操作数**（`core` 的 `grammarCostStructure`），
分子分母各有各的读法（求解器递归下去解）。
求解器解出的字形树与老路造出来的结构树是同一种形状，
求值层分不出来源 ✓。

**角标（上下标）求解器也会读，但产品路径不走它**：基座带一个小字 ✓，
文法上算**一个操作数**（"x²" 是一个 x ✓）——
平铺着读是 "x2"（接不上 ✓，文法扣 8 分 ✓），角标才说得通 ✓。
角标的几何判据（大小区间、相对基座与基线的偏移 ✓）是老路那套 ✓，
搬到了 `structures.ts`（老路与求解器共用一份 ✓）。
量过了（dev 集 300 条，2026-12）：带角标的行走求解器，
语义 +1.5 个点（全量）、script 层 +10 个点，
但符号 −1.0、结构签名 −2.9 ——
**结构签名退步，划不来**（结构签名一致率是阶段的门禁，不许退步），
所以带角标的行还是走老路。求解器里认角标的分支留着
（几何没认出来的那种行，求解器自己会认），但产品的路由只有一个。

**几何说有结构、求解器却没用它**（结构的范围划不出来）时，走老路 ——
老路是这个新架构的兜底，不是另一套架构 ✓。

怎么调：

```bash
# 扫几组权重（dev 集，test 集只报不算）
node tools/bench_sweep.mjs                      # 配置清单在 tools/bench_sweep.json
BENCH_BASELINE=0.75 node tools/bench.mjs data/bench/dev_tune.json shots/x.json
```

旋钮在 `packages/recognizer/src/score.ts` 的 `ScoreWeights`：
`baseline`（分类项的基准概率）、`cutMid` / `cutSlope`（切分先验）、
`grammar` / `boundary`（两项的权重）、`dotPrior` / `dotSuppress` / `dashPrior`（形状先验）。
后端选项里还有 `topK` 与 `temperature`。
切分先验的中点现在取 **0.05**（dev 集 300 条上量的：比 0.08 符号 +0.9、
结构 +1.2、语义不变 —— 合并是主要的错，切得紧一点就多切出几刀）。

**给用户开的旋钮只有三个**，集中在设置面板的「识别（高级）」里：
切分松紧（`cutMid`）、候选数（`topK`）、复核门槛（`accept.ts` 的 `scoreFloor`）。
旋钮散在各处就成了参数的展台，用户要问"该调哪个"；集中在一处、只给几个，
默认值都是量出来的，一般不用动。
值的传递：`apps/web/src/settings.ts` → `recognizer/src/tuning.ts` 的集中状态
（`setTuning`）→ 后端读；复核门槛走 `apps/web/src/accept.ts` 的 `setScoreFloor`。

测量：

```bash
node tools/bench_stats.mjs shots/xxx.json       # 语义/符号/结构/兜底/耗时
node tools/score_curve.mjs shots/xxx.json arith  # 复核门槛与正确率的关系
```

**旋钮已经到头了，剩下那段差在模型上**（2026-12，dev 集 300 条，六组各扫一遍）：
语义与符号的变化全在 ±1 个点里 —— `cutMid` 0.05 最好（符号 +0.9、语义不变），
其余（边界权重、基准概率、语法权重、固定切点）要么平要么负。
**"分数项调不动"本身就是一个结论**：合并是**模型**的事 ——
两个符号被并成一个框时，模型给的是一个高置信度的错标签，
而分类项按字形累加（一个字形一项负数），合并天然占便宜，
分数项拆不开它。要动就得动模型（重训、补端上笔迹的语料）。

## 端侧符号模型

`models/train_symbols.py` 训出 `models/out/symbols.onnx` 与词表，
端侧在 `packages/recognizer/src/onnx/backend.ts` 里加载。

模型只认**孤立的符号**：每个符号按自己的包围盒裁剪归一化后送进 48×48 的图。
所以它给不出"这是上标""这是分数线"这类位置信息 ——
分式、根号、上下标、竖式全靠 `packages/recognizer/src/structure.ts`
与 `column.ts` 的几何判定，分类器只负责说"这一块是什么符号"。

这个归一化也带来一条硬限制：**孤立地看，分数线与减号长得一模一样**
（都被拉成整幅宽的一条细线），根号的顶盖与分数线也一样。
所以词表里没有"分数线"这一类，硬要加也学不出来。
靠大小才能分开的符号（点号、逗号）靠几何先验兜底
（`decode.ts` 的 `overrideByShape`）；
乘号与字母 x 连大小都一样（宽高比、笔画数全都对不上），谁也分不开。

训练配方（`python models/train_symbols.py` 的开关）：

| 开关 | 作用 |
| --- | --- |
| `--merge-case` | 大小写同形的类合成一个（大写 X 与小写 x 画得一模一样） |
| `--radical-hook` | 根号的钩单列一类（`models/radical_split.py` 把钩从整组里拆出来） |
| `--balanced --balance-alpha` | 平衡 softmax：把类别先验从 logits 里减掉，力度由 alpha 定 |
| `--width` / `--epochs` | 网络宽度与轮数 |

**先验可以压，但压过头会把数字也压没了**：旧评测语料里字母 x 有五千多样本、乘号只有五百多，
不平先验的话模型多学的是"哪个类常见"。
全平衡（alpha=1）走过头：数字 0 被认成字母 o、1 被认成撇号，整行作废。
试过的几个值（audit-arith / horiz_train 的语义正确条数）：

| alpha | audit-arith | horiz_train |
| --- | --- | --- |
| 0（不压） | 36 | 262 |
| 0.25 | **38** | **267** |
| 1（全平衡） | 24 | 188 |

（重训前的旧模型是 37 / 262。这几组数是在旧评测语料上量的，
换语料之后要重新量一遍，结论未必一样。）

**但 0 与 0.25 的差别在噪声里**：独立复核把两个模型端到端配对比较过，
audit-arith 上 0 比 1 条、horiz_train 上 8 比 13 条，McNemar 精确 p = 1.0 / 0.38 ——
分不出来。alpha=1 明显更差（24 / 188）才是真结论。

**平衡 softmax 没有解决"乘号被认成 x"**：两个模型都是 35 次，乘号本身都是 2/37 认对，
去掉 `--balanced` 只差 2 条。那是标注本身的歧义，不是先验的问题（见「踩过的坑」）。

量模型的准确率用 `python models/eval_symbols.py`（按类列出准确率与混淆），
量端到端用 `bash tools/audit_model.sh 模型目录`。
**两个模型要比同一套标签**：旧模型在自己的 97 类上是 86.6%，
新模型在合并后的 91 类上是 90.3% —— 看着涨了四个点，其实是两把尺子；
同一套标签下量是 90.1% → 90.3%，只涨 0.2 个点。

### 语料从哪来

训练语料由使用者自己准备，不入库。各类语料在本地是什么形状、怎么准备，
见 `tools/symbol_corpus.py` 里各语料类的文档字符串与 `tools/prepare_corpus.py`。

**符号级准确率换语料后并没有变好**（2026-12 实测）：
在只含单个符号的语料上测，符号级准确率从 88.4% 涨到 91.9%（配对检验 p < 0.0001），
但那是因为测试集也跟着换成了新语料为主的分布；
在原来的 InkML 测试集上反而略降（90.2% → 89.7%），
端到端的语义正确条数也没动（audit-arith 38 → 37，horiz_train 267 → 263）。
原因是新语料把 `×` 与 `x` 的先验从 8.5:1 拉到了 2.5:1，
而这两个形状根本分不开 —— 边界挪了，错误没少。
**所以发布的权重是 `models/out/` 那份**（八九万样本那批训出来的，
符号级 90.27%），换语料的管线留着（要用的时候 `--dataset all` 就能训）。

**2026-12-13 换过一次**：把端上笔迹的语料加进去重训（见下面「把端上语料加进去重训」），
词表钉死在 91 类 —— 端上语料上的准确率 97.89% → **99.95%**（`+` 65.8% → 100%），
主语料同一份测试集上 92.04% → **92.15%**（没退步），
端到端：`horiz_train` 73.6% → **74.0%**、`audit-arith` 63.7% → **65.0%**，
E2E 从 106 过 2 挂变成 **108 条全绿**（那 2 挂就是鼠标画的加号认成 `\pm`）。

**加噪副本是并列的，不是替代**：手写会抖，同一个符号写两遍不会落在同一个像素上。
只拿工整的样本训，模型见着抖一点的写法就认不出。
`--noise` 给语料套一层加噪副本（每个点按笔画范围的比例抖一点，
笔画数量与顺序不变），原样与加噪两份一起喂给模型。
**原数据一个字节都不动** —— 加噪要么训练时现算，要么用
`tools/make_noisy_corpus.py` 落一份到并列目录。

**端上笔迹是另一份语料**（`tools/make_app_corpus.py`）：
模型是拿钢笔手写训的，端上画的是鼠标画的 —— 横平竖直、笔画粗细一样。
一个干净的十字加号，模型认成 `\pm`（65%）而不是 `+`（15%），
抖 ±0.75 像素就认对。钢笔语料里没有这么干净的加号，
所以评测集（也是钢笔手写）看不见这个坑，掉的全是端上画的。
那份语料是模板参数化生成的（大小、斜度、抖动），
落成通用 jsonl（`data/raw/app-synth/`），训练时用
`--dataset all,jsonl=data/raw/app-synth` 加进去。

**模板的宽高比就是那个符号的天然比例，不能随机拉宽**：
栅格化是按包围盒等比缩放居中（`tools/symbol_render.py`），
比例是模型看得见的特征。生成器一开始把宽度在 0.45~1.15 倍字高之间随机 ——
十字被拉扁或拉长就正好成了 `\pm`（那是加号的近邻形状），
括号被拉宽就看着像 `<`。按模板自己的框保持比例（只抖 ±10%）之后，
同一份语料上现模型的准确率从 **63.4% 涨到 92.8%**：
数字 0~9、'-'、'='、`\div`、括号全对，加号 70%；
剩下的差就是"现模型还不认识这种画法"的那部分 —— 正是要补的那部分。

**这份语料加进去重训之后，加号那一格补上了**：
端上语料上 `+` 从 65.8% 到 **100%**（其余各类 99% 以上）——
鼠标画的那个干净的十字，终于不再被认成 `\pm` 了。
（重训要**钉住词表**，理由见下面「重训会把词表撑到 913 类」。）

**重训会把词表撑到 913 类**：2026-12 实测 ——
`--dataset all` 现在把语料里的 LaTeX 标签全带进来了
（连冷门 LaTeX 命令也带进来），词表从 91 类变成 913 类。
**后果不是"多认得几个符号"，是两件别的事**：

- **置信度的量纲变了**：softmax 摊到 913 个类上，
  同一个认对的加号，置信度掉到 0.45 以下 ——
  界面因此判成"把握不大"，整行给 `= ?`（实测：认对了却给不出答案）。
  端侧词表只有 91 类时，置信度是"在认得的几类里有多确定"；
  摊到 913 类上是"在一堆用不上的 LaTeX 命令里有多确定"。
- **评测集也跟着变**：`models/eval_symbols.py` 按**模型的词表**选样本
  （真值不在词表里的丢掉），所以 91 类的模型与 913 类的模型
  量到的两个总数不能直接比（旧模型 92.04% 是 10,326 条，
  新模型 77.35% 是 27,333 条 —— 两把尺子）。
  要比就得固定同一份测试集。

所以**词表要钉死**：`--vocab-from models/out/symbols.vocab.json`
（类数与顺序不变才接得上 `--init-from` 的权重），只把新语料加进去，别的都不动。

**把端上语料加进去重训**（2026-12 定的流程）：

```bash
python tools/make_app_corpus.py --out data/raw/app-synth --per-symbol 1200 --seed 7
# 词表要钉死（理由见下面「重训会把词表撑到 913 类」）：
# 类数与顺序不变，才接得上旧模型的权重，也才量得到可比的数
python models/train_symbols.py --dataset all,jsonl=data/raw/app-synth \
    --merge-case --radical-hook --balanced --balance-alpha 0.25 \
    --vocab-from models/out/symbols.vocab.json --init-from models/out/symbols.pt \
    --workers 8 --out models/out-app
```

两处都要量，缺一不可：
**端上语料**（`+` 那一格是重点）与**主语料**（不许退步）——
```bash
python models/eval_symbols.py --model models/out-app/symbols.pt --split test \
    --dataset jsonl=data/raw/app-synth --merge-case --radical-hook --workers 8
python models/eval_symbols.py --model models/out-app/symbols.pt --split test \
    --dataset all --merge-case --radical-hook --workers 8
```

量过再决定换不换 `models/out/`。换了要重跑 E2E ——
端上画的加号认对了，E2E 里那条括号用例才会过。

两件语料教不了的事：

- **小数点**：孤立地看，一个点就是一个实心圆，与一个极小的 "0" 分不开
  （实测全被认成 0）。端上的点靠几何先验认（相对整行字高很小、笔画又很少）。
- **'x' 与 '\times'**：形状一模一样，不是分布问题，是信息问题。

`tools/symbol_corpus.py` 是统一的入口：各类语料与通用 jsonl，
都收成同一种东西（一个标签 + 一组笔画），
训练与评测都不再关心语料是哪来的。
`tools/build_corpus.py` 把任意语料转成通用格式。

**解析结果有缓存**：有的语料每一行都是一段 JSON，行数很多；有的是几千个
InkML 文件。解析一遍要半分钟，每轮训练与评测都要重来一遍。
`CachedCorpus` 把解析好的笔画平铺存到 `data/corpus-cache/`，
键是源文件的路径、大小与修改时间 —— 源动了缓存自动作废。
点是 float64 存的：float32 会截断几个 ulp，少数样本的像素正好卡在判定半径上，
缓存出来的训练集与不缓存的不是同一份。
想绕过它：`make_corpus(..., cache=False)`，或删掉 `data/corpus-cache/`。

两套语料对同一个记号的写法不一样时（`\sqrt{}` 与 `\sqrt`、`\dots` 与 `\ldots`…），
在 `models/train_symbols.py` 的 `LABEL_ALIAS` 里归一 ——
不归一就会把同一个形状拆成两个类。

```bash
python tools/prepare_corpus.py --archive <压缩包路径> --kind symbols-a  # 准备一份符号语料
python tools/build_corpus.py --dataset symbols-a --out data/corpus
python models/train_symbols.py --dataset all --out models/out
# 词表钉死 + 接着已有的微调权重往下训（类数与顺序不变才接得上）
python models/train_symbols.py --dataset all \
    --vocab-from models/out/symbols.vocab.json \
    --init-from models/out/symbols.pt --out models/out-2
```

**渲染是整条流水线最慢的一段**（逐段算距离场，纯 Python 循环）。
`--workers N` 开 N 个进程并行渲染：每个样本按序号定种子，
画出来的图与单进程一模一样，跑几个进程都一样。
Windows 上 spawn 出来的子进程要把主模块重新 import 一遍，
所以主模块别在模块层 import torch —— 渲染函数单独放在 `tools/symbol_render.py`。

语料放在哪儿：命令行 `--data-dir`、环境变量 `INKDOWN_INKML_ROOT`、
默认的 `data/raw/inkml`，都找不到就自己到 `data/raw/` 底下找 ——
目录里有 `train` / `test` 这样的子目录就算数。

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

备选：更小的多模态基座（全端一套权重，约 310 MB）。
那个方向能省不少体积，但准确率要重新量。

权重放 `data/raw/models/`，不提交进 Git。

## 工具链

| 工具 | 版本 | 用途 |
| --- | --- | --- |
| Rust | 1.100.1（stable msvc） | Tauri 编译；官方 rustup 安装 |
| Visual Studio Build Tools | 2022 | MSVC 链接器，Tauri 必需 |
| JDK | 21 | Android 构建（AGP 9 拒绝 JDK 17） |
| Android SDK | platform 37 / build-tools 36、37 | Capacitor Android（`apps/mobile/android/variables.gradle`） |
| Node | 24 | 前端与工具 |

下载统一走 `tools/fastdl.py`（并发分段，代理下单连接只有 0.2 MB/s，并发可到 2~7 MB/s）。

## 命令

```bash
npm install        # 根目录装一次，npm workspaces 带上所有包
npm run dev        # Web 开发服务器，http://localhost:5173
npm run build      # 各工作区按需构建（Web 是 tsc --noEmit && vite build）
npm test           # 各工作区的 vitest
npm run typecheck  # 各工作区的 tsc --noEmit
```

只跑一部分：

```bash
npm test --workspace @inkdown/core                         # 一个包
npm test --workspace @inkdown/core -- test/core.test.ts    # 一个文件
npm test --workspace @inkdown/core -- -t "用例名"           # 一个用例
cd apps/web && npx playwright test                         # E2E：phone 与 desktop 两个 project
cd apps/web && npx playwright test e2e/app.spec.ts --project=phone
PORT=5199 npx playwright test                              # 5173 已被占用（如主检出起着 dev）时换端口
```

E2E 的 `reuseExistingServer` 会直接复用端口上已有的服务器：在 worktree 里跑而不换端口，
量到的是主检出的代码。跑之前先确认端口对的是哪份代码（`curl localhost:<端口>/src/settings.ts`）。
用例里的 `e2e/support.ts` 会拦掉多模态复核，识别结果不依赖本机是否起着推理服务。

桌面与移动：

```bash
tools\prepare-inference-resources.ps1            # 摆好推理服务的运行库与权重（约 670 MB）
npm run build --workspace @inkdown/desktop       # tauri build
npm run sync  --workspace @inkdown/mobile        # 先构建 Web 再 cap sync
tools\prepare-mobile-inference.ps1               # 摆安卓版的运行库与权重（约 660 MB）
```

安卓版运行库来自 llama.cpp 官方发布包 `llama-b12898-bin-android-arm64.tar.gz`
（GitHub releases，下载走 `tools/fastdl.py`）。发布包里带调试信息有二百多兆，
`prepare-mobile-inference.ps1` 会剥掉（找 `llvm-strip`，找不到就用 Rust 工具链里的
`rust-objcopy --strip-debug`），剥完约 40 MB。

精度评测（三个脚本都要求 `npm run dev` 正在跑，它们打开的是开发服务器上的 `audit.html`；
生产构建只有 `index.html` 一个入口，`vite preview` 跑不了评测）：

```bash
node tools/audit_browser.mjs     # 环境变量 BACKENDS（默认 symbols-onnx）、SPLITS（train,test,arith）
node tools/audit_semantic.mjs    # 参数是数据文件（默认 /data/horiz_train.json），BACKENDS=onnx,vlm,cascade
node tools/audit_dump.mjs        # 参数：数据文件、输出文件（默认 shots/audit_dump.json）
node tools/trace_sample.mjs      # 参数：数据文件、样本序号 —— 看一条样本的分行、切分与分类
bash tools/audit_model.sh 模型目录  # 换一个模型（models/out-exp/xxx）跑一遍端到端审计
```

**同源分层基准**（新，`data/bench/` 不入库）：语料是 InkML 格式
（一万三千条标注上下，目录自己往下找，脚本不用写死路径），
图与真值来自**同一遍解析**，所以图与标注不可能对不上。
旧语料（`data/expr/`）的图与标注是两次解析做的，
`data/expr/test.*` 的图片路径还全指向 train 目录（几百条对几百条）—— 量结构的基线不能用它。

```bash
python tools/build_benchmark.py       # 建基准：dev 八千多 / test 一千六百，按结构分层
MSYS_NO_PATHCONV=1 node tools/bench.mjs data/bench/test.json shots/bench_test.json
node tools/bench_stats.mjs shots/bench_test.json
```

`bench_stats.mjs` 出的几个数：

- **全口径语义正确率**（方程比解、恒等式比成立、其余比值），
  分母是"真值本身能解析成算式"的样本（真值解析不了的不算错，也不进分母）。
- **符号准确率**分两栏：全部真值符号，以及"可赢"的那部分 ——
  词表只有 91 个类，竖线 `|` 并进了 `1`，大写 `X P S V C Y F` 并进了小写，
  语料真值写的是原样，拿真值跟预测逐个比，这些永远比不上。
  `tools/symbol_equiv.py` 从 `models/train_symbols.py` 里导出别名与合并规则
  （不重抄一份），写成 `models/out/symbols.equiv.json`。
- **结构签名一致率**：LaTeX 里的 `\frac`/`\sqrt`/`^`/`_` 个数，对比识别树里
  `stack`/`enclose`/`script` 的个数。
- **切分错 vs 认错**：按包围盒重叠把预测与真值配对，数差 ≥ 2 算切分错。

**旧基准与新基准的数字不可直接比**：旧的 72.7%（`horiz_train`，484 条）
是"只含数字的横排四则"（`horizontal()` 且 `is_arith()`），
新基准含字母、函数、希腊字母，难得多。要跟旧数字比就取新基准的 `arith` 分层。
另外旧工具 `tools/audit_stats.mjs` 把"真值与预测都解析不了"算作一致，
白送 19 条（484 条里）—— 这一条已经改掉，别再拿那个口径的数字做基准。

**Git Bash 下要带 `MSYS_NO_PATHCONV=1`**：`/data/horiz_train.json` 这种参数
会被 MSYS 改写成 Windows 路径，页面里的 `fetch` 就找不到文件了
（报 "Failed to fetch"，看着像服务没起）。`audit_model.sh` 里已经带了，
手敲这几个脚本时也要带。

符号模型自己的准确率与混淆单独量（不经过浏览器，直接跑模型）：

```bash
python models/eval_symbols.py --model models/out/symbols.pt --split test
```

它按类列出准确率与最容易混的几对 —— 端到端掉了要看这里，
才知道是分类不行还是切分不行。

评测的前提：`apps/web/public/data/` 里有 `models/export_eval_data.py` 导出的数据，
`models/out/` 里有 `symbols.onnx` 与 `symbols.vocab.json`（dev 启动时自动拷进 `public/models`），
用到多模态时另有 `tools\serve-vlm-v2.cmd` 在 8099 端口提供推理服务。

`audit_semantic.mjs`、`audit_dump.mjs` 与 `audit_cascade.mjs` 在 git worktree 里跑时，
导入的是**主检出**那份 `packages/core`、`packages/recognizer` 与 `apps/web/src/accept.ts`
（主检出的路径由 `tools/main-checkout.mjs` 从 git 问出来，不写死，改了文件夹名也不会坏），
量出来的不是 worktree 里的代码 —— 要么回主检出跑，要么让脚本量 worktree 自己。

# 重资源操作先报备

下面这些操作在执行前必须先把**完整命令与参数**贴给用户，等用户**手动回复批准**才能跑：

- GPU 训练
- 大文件下载（几百兆以上）
- 长时间构建或打包
- 生成式素材的调用（图像、视频、语音）

审批内容必须写清：完整命令、每个参数的值、预计消耗（时长 / 分辨率 / 张数 / 费用）、
本次要达成什么效果、产物落在哪个路径。

只贴命令不算完成审批：**必须停下来**，等用户回话。用户没有回复就是没批准。
一次批准只覆盖当次那一条命令 —— 要跑第二条、换参数重试、或者换模型，
都要重新贴参数重新等批准。未获批准前只允许只读准备与试运行。

## 踩过的坑

- **私有仓库的 release 资产匿名下不到**：小包用户是匿名下载（应用里没有 token 机制），
  仓库是私有时 `releases/download/...` 对谁都回 404 —— 清单、模型、更新清单全都下不到。
  发布流程里有一道匿名检查（`release.yml` 的「检查小包用户能不能匿名下到」），
  仓库私有时直接失败；只想内部测试就在仓库变量里加 `ALLOW_PRIVATE_RESOURCES=1` 跳过。
  **资源地址写在 `apps/web/src/settings.ts` 的 `DEFAULT_RESOURCE_URL`**，
  用户也能在设置里改（换自己的服务器）。
- **下载失败的原因要显示出来**：资源状态里本来就有 `error` 字段，
  但前端从来没人读它 —— 点「补齐模型」没反应，用户只当按钮坏了。
  现在 `updateResourceHint` 会把原因放到顶栏，设置面板里也写清楚，并提示可以换地址。
  **测小包时别只测"能装上"**：完整包自带模型，走不到下载那一步，
  下载链路的问题只有在小包上才现形。
- **inkml 的坐标解析**：部分文件把同一组 (X, Y) 点平移复制了三遍，
  一律按 (X, Y) 成对读会把第三份当成坐标，包围盒撑到真实尺寸的百倍，
  渲染出来是实心色块。**这会同时污染训练集和评测集**，
  此前所有模型准确率都因此作废。解析统一走 `tools/inkml_parse.py`，
  它会按"包围盒是否明显收紧"判定重复周期。
- **inkml 的通道数不都是两个**：大部分文件每个 trace 是 (X, Y)，
  少数是 (X, Y, 时间戳)，时间戳数值很大、整条 trace 单调递增。
  按两通道成对读，第三个数会被当成 Y 坐标 —— 笔画被撑到几千像素宽，
  包围盒乱掉，**按横坐标排出来的阅读顺序也跟着乱**：
  `x - 3 = 2` 的真值会变成 `3 x - = 2`。
  解析按通道数读（`inkml_parse.py` 的 `_third_is_timestamp` 判第三通道，
  文件里混着通道的按每条 trace 判 + 多数意见）。
  改了解析要把 `tools/symbol_corpus.py` 的 `_CACHE_FORMAT` 加一 ——
  缓存键只看源文件与格式版本，不加一就会读到旧笔画。
  **这一条同时污染训练集**：语料里有一部分样本来自坏笔画，
  重训前先把缓存清掉。
- **形状完全相同的类要合并**：'1' 与 '|' 画法一模一样，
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
- **Gradle 不配代理，仓库用官方源**（`google()` / `mavenCentral()`）：
  Java 走本机那个代理解析依赖会一直卡在"Resolve dependencies of classpath"，
  可 curl 走同一个代理却正常 —— 所以别给 Gradle 配代理，也别换镜像，
  官方源直连就通。真要换镜像就放本机 `~/.gradle/init.d/` 下的 init 脚本，不进仓库。
- **下载脚本才走代理**（`tools/fetch*.py`、`tools/fetch-models.ps1`）：
  从环境变量取，`INK_PROXY` 优先，其次标准的 `HTTPS_PROXY`，都没有就直连。
- **训练与推理的栅格化必须逐像素一致**：训练用 PIL 画硬边线段，
  推理改用距离场加软阈值后笔画被撑粗一圈，同一个模型的符号准确率从 97.0% 掉到 84.2%。
  现在两边都用同一套距离场画法（判定半径 0.75 像素、硬边），
  改一端就要改另一端，`models/train_symbols.py` 与
  `packages/recognizer/src/raster.ts` 是一对。
- **分行不能按基线聚类**：等号的上横线与下横线基线相差近一个行高，
  按基线会把它们拆到两行，整式随之切碎。改按"垂直间隙是否接近一个整字高"。
- **零高度行会让渲染出的图像尺寸爆炸**：一行里只有水平笔画时高度为 0，
  缩放系数趋于无穷，PNG 宽度能到几十亿像素，服务端直接返回 400。
  渲染前必须对退化包围盒取下限。
- **小数点要靠几何判定，不能只靠分类器**：点号裁剪归一化后与手写字母、
  细长的 1 都很像，分类器常认错。用"相对整行字高很小、笔画又很少"判定，
  实测召回 97%、误伤 1.4%。
- **切分顺序只有一种**：先按垂直间隙分行，再在行内按 x 投影切符号。
  反过来（先切符号再分行）会把上下两行里 x 范围相同的符号并成一个；
  先按 x 切再分行则会把等号的两横线拆开。
- **LaTeX 命令里的 `\t` 是制表符**：多模态输出的 `\times` 要写成 `\\times` 才能匹配上。
  写成单反斜杠时乘号会整条消失，模型看起来"读得出来"却什么都没读到。

- **inkml 里 traceGroup 的排列顺序不是阅读顺序**：同一份标注里 `=` 可能排在 `78` 前面。
  评测真值要按横坐标重新排序，否则长表达式整条判错，语义准确率会被低估十几个点。

- **加载提示不能说谎**：以前顶栏一句"正在加载模型"60 秒后自己消失，
  而桌面端要等 120 秒、安卓要等 600 秒 —— 提示没了、服务还没起来，看着像加载完了。
  现在宿主报真实阶段（starting / preparing / loading / ready / missing / failed），
  顶栏与开屏上那行字都照着说，**就绪或失败时才换掉提示**。
  安卓最慢的一段是把六百多兆的权重从安装包里拷出来，那段有真进度（按字节算）
- **llama-server 的 `/health` 在模型读进去之前回 503**（`{"error":{"message":"Loading model"}}`），
  就绪才是 200（`{"status":"ok"}`）—— 桌面端据此区分"还在加载"和"连不上"
- **桌面端的 `inference_start` 是后台线程**：调用立刻返回，界面轮询 `inference_status` 看进度。
  子进程要等就绪才写回，中途再调一次会起第二个服务 —— 用 `starting` 标记挡住

- **一次橡皮手势只算一步撤销**：擦除过程中每移动一点都可能切一次笔画，
  每次都进撤销栈的话，用户撤销一次只退回到上一个采样点。

- **`hidden` 属性会被组件自己的 `display` 覆盖**：`.tool { display: grid }` 优先级高于 UA 的
  `[hidden] { display: none }`，要显式写一条 `[hidden] { display: none !important }`。

- **指针捕获会触发 pointerleave**：把 pointerleave 当抬笔会把笔画截断，
  只认 pointerup 与 pointercancel。
- **连笔时不能顶掉上一笔**：新的 pointerdown 到来而上一笔还没抬，
  要先把上一笔按已有点收尾提交，否则会静默丢一笔（多模态复核会拿到缺笔的图）。
- **浮层锚点会跑**：滑块回位时如果用固定的 translateX，
  手指下面的位置就变了，下一次拖动会落空；位移要按行程比例算。
- **切分的阈值要跟着字高走**：间隙用绝对像素下限（`Math.max(4, ...)`）时，
  小尺度输入会把整行粘成一个符号，大尺度输入又会把符号切碎。
- **全局 DP 解码切分行会组合爆炸**：一行二十多个笔画单位时，
  枚举所有切分组合实测要 73 秒一条。只能做局部修正：
  几何切分打底，只对把握不大的段尝试合并或拆分。
- **宽度为 0 的笔画在 x 投影里不占列**：`groupStrokesByX` 按列填投影，
  完全垂直的笔画 `from == to`，不占任何列就和左邻分不出间隙 ——
  `1 - 1` 会被切成 `- 1`。不足 1 像素宽的笔画也要占一列。
  同理，完全水平的笔画包围盒高度为 0，界面按面积算重叠时会判成"和谁都不重叠"，
  识别结果对不回纸面。
- **`RowEdit` 拆行时，竖线穿过的那一笔整笔归到一侧**：按笔画中心在线的哪边分左右，
  不会按交点把一笔切开 —— 拆完可能一边多一笔、另一边少一笔（已知限制）。
- **端侧词表里的方括号、花括号求值层不认**：模型的词表是 LaTeX 标签，
  `[ ] \{ \} \times \div` 都被"认对了"，但 `packages/core` 只认 `(` `)` `x` `/`，
  于是整行作废并触发多模态复核。标签在分类器出口就要对齐
  （`packages/recognizer/src/symbols.ts`），切分修正的语法检查才用得上。
- **一个符号认错不要整行作废**：解析出错时错误自带 span，
  但 span 原来指的是"第几个词素组"（`12` 是一组），界面按组算就指不到
  具体的符号上 —— 只能整行写成"看不懂的符号"。
  `packages/core/src/parse.ts` 现在把位置换算回**来源词素**
  （`lex.ts` 的词素组带着 `start`），界面把 span 映回那个符号，
  纸面上只把它标红画一道下线，其余照常显示。缺内容时报错指着上一个符号
  （"1+1=" 指着那个等号），不是指着一个不存在的位置。
- **多模态输出紧凑 LaTeX 时不能只在分隔符前面切**：提示词没要求模型用空格分开符号，
  `(1+2)`、`12\times22` 只在分隔符前切会留下 `(1`、`+2` 这种半截，整段被丢掉，
  括号自然也没了。要在分隔符两边切，并把 LaTeX 命令也当分隔符。
- **级联不能把首选结果丢在空结果上**：备用后端连不上时本来就交首选结果，
  但它"活着却一个符号都交不出来"时也要交首选结果并附说明，否则纸面空白。
- **答案不能比式子小**：规整后的式子按原笔迹贴合，字号跟着行高走；
  答案要是另算一套字号（曾经按 34px 封顶），写大字时答案就成了脚注，
  视线落在"机器读到的式子"上而不是结果上。答案的字号要从行高推出来。
- **工具条的小三角不能压到图标上**：设置入口的命中区往图标上方探，
  探到 20px 高。压到按钮上的话，点图标上缘会变成打开设置，而不是切模式 ——
  手指点图标总是偏上一点，这个误触天天发生。
- **工具条不能加 overflow**：小三角的命中区探在工具条外面，
  工具条一旦自己会滚（哪怕只写 `overflow-x: auto`，纵向也会跟着变成 auto），
  那块区域就被裁掉，既看不见也点不到。
- **窄屏上宁可统一缩小，不要压扁**：七个 44px 的按钮在 390px 宽的屏上刚好放下；
  320px 上放不下就让它们统一退到 38px，别让 flex 把其中一个压成 33px ——
  一大一小参差不齐，比统一的小更难看。
- **Windows 上打印中文会炸构建**：Python 的标准输出默认是 cp1252，
  `print` 一个中文就抛 `UnicodeEncodeError`。中文 Windows 的默认编码是 UTF-8，
  所以本机怎么跑都没事，CI（英文 Windows）上才炸 ——
  2026-12-20 连续三次发布都栽在这类地方。
  脚本里用 `tools/console.py` 的 `use_utf8()`（或工作流里设 `PYTHONIOENCODING=utf-8`），
  新增会打印中文的脚本要一并处理。
- **cargo 缓存空的时候要自己去 fetch**：许可文本收集脚本从本机 cargo 缓存里找 crate，
  干净环境（CI）里缓存是空的 —— 以前直接报错退出，CI 上第一次跑就撞上。
  现在空缓存会先 `cargo fetch` 再收（`collect_rust_licenses.py`）。
- **`GITHUB_PATH` 只在下一个步骤生效**：CI 里装完工具（NSIS 那种），
  把路径写进 `GITHUB_PATH` 只对后面的步骤有效；当前步骤自己要用它，
  得同时改 `$env:PATH`。
- **Gradle 会把输出目录里的陈旧产物清掉**：一个 job 里先编小包、再编完整包，
  第二次 `assembleDebug` 会把上一次留下的 `InkDown-small.apk` 当成陈旧文件删掉 ——
  上传那一步就报 "no matches found for InkDown-small.apk"，看着像路径写错了。
  编完立刻把产物拷到构建目录外面（CI 里是 `dist/`），后面都用那份副本。
  桌面的 Tauri bundle 目录同理。
- **安卓运行库要剥调试信息**：llama.cpp 官方发布包里的 `.so` 带调试信息，
  七个库加起来二百八十兆，剥完只剩四十兆 —— 打进 APK 时差别很大。
  `strip`（GNU）不认 aarch64，用 `llvm-strip` 或 Rust 工具链里的
  `rust-objcopy --strip-debug`。
- **安卓上不能在私有目录里执行文件**：Android 10 起，targetSdk 29+ 的应用
  exec 私有目录里的文件会被 sepolicy 拦掉（W^X 限制），`chmod +x` 也没用。
  唯一能执行的地方是应用自己的原生库目录，所以运行库要装进 `jniLibs`，
  配 `packaging { jniLibs { useLegacyPackaging = true } }` 让系统解压出来，
  再从 `ApplicationInfo.nativeLibraryDir` 启动。可执行文件本身也得改名成
  `lib*.so`，jniLibs 只收这种名字。
- **ggml 的 CPU 后端是动态加载的**：`libggml.so` 起来时扫自己所在目录，
  找 `libggml-` 开头的库 dlopen。那些 `libggml-cpu-android_armv*.so`
  必须和 `libggml.so` 放在同一个目录，缺一个就等于没有 CPU 后端。
- **安卓上权重得先拷出 assets**：llama-server 要的是文件路径，
  不能直接喂 assets 里的流。首次启动拷进应用私有目录，
  用 `manifest.json` 里记的字节数判断要不要重拷。
- **页面走 https、本机服务走 http**：不放开混合内容与明文流量，
  WebView 里的请求根本发不出去（`allowMixedContent` + `usesCleartextTraffic`）。
- **`platforms;android-37` 装不上**：官方仓库把 API 37 的平台包改名成 `platforms;android-37.0` 了，旧的 `platforms;android-37` 已经下架，
  `sdkmanager` 会报 "Failed to find package"。装完新名字再复制一份成
  `platforms/android-37`（`package.xml` 里的 path 也要一起改）——
  AGP 是按 hash string `android-37` 找平台的。
- **安卓运行库要求 API 28 起**：llama.cpp 的安卓发布包是按 API 28 编译的，
  本项目 minSdk 26，Android 8.0/8.1 上跑不起来 —— 插件会直接报"系统版本太低"，
  端侧符号模型照常可用。
- **带 beta 的版本打不了 MSI**：Tauri 说 "optional pre-release identifier in app
  version must be numeric-only" —— WiX 的版本号里放不了 `beta.1`。
  预发布版本要出 MSI，就把预发布号写成纯数字：`0.1.0-1` 能打MSI
  （MSI 的 ProductVersion 变成 0.1.0.1），`0.1.0-beta.1` 不行。
  NSIS 与 MSI 都是正式支持的安装器，命令见「发布」一节。
- **MSI 里版本里的数字部分每次发布都要变**：WiX v3 的 File 元素没有 Version 属性，
  文件的版本只能从 PE 版本资源里读；带版本的文件也不吃哈希校验，
  换不换由 REINSTALLMODE 的 `v` 决定 —— 数字部分不变（`0.1.0-1` → `0.1.0-2`），
  升级时旧 exe 会留在那儿。预发布号只当标记用，数字部分才是发布序号。
- **Tauri 自己打的资源组件过不了 ICE38**：Tauri 为 `bundle.resources` 里的每个文件
  生成一个组件，KeyPath 是文件本身（`Component/@KeyPath="yes"`）——
  装在用户目录（LocalAppData）下的组件必须拿 HKCU 下的注册表值当 KeyPath，
  否则 ICE38 报错，light 直接失败，一个组件一条。
  所以 MSI 不走 Tauri 的资源打包：`bundle.resources` 留空，
  资源由 `prepare-bundle.mjs --msi` 生成的片段带（KeyPath 是注册表值，跨版本不变）。
  顺带一提：WiX v3 没有 `SuppressIces` 元素，Tauri 也不给 light 传 `-sice` 参数，
  这条检查关不掉，只能照它的要求写。
- **KeyPath 是注册表值的组件，文件变了也不会重装**：Windows Installer 靠 KeyPath
  判组件状态，KeyPath 是文件就比版本，是注册表值就只看它在不在 ——
  内容变了、版本变了都当"装过了"。注册表值本身又没有版本可比。
  差异化要靠组件 GUID 稳定 + `Checksum="yes"`（哈希写进 MsiFileHash 表）+ 
  `MajorUpgrade Schedule="afterInstallExecute"`。
- **别在安装包里写 `REINSTALL=ALL`**：升级时新产品的 ProductCode 是新的，
  产品还没装过，Windows Installer 就把整件事当成卸载（REMOVE=ALL）——
  安装"成功"了（返回码 0），可是一个文件也没装上，日志里每个组件都是 `Action: Null`。
- **`WordFind` 数不准长列表**：24 条、两千多字符的清单用 `E#` 只数出 11 条，第 11 条还被截断，
  结果只跳过前 10 个资源。清单改成按序号逐条 `!define`（`INKDOWN_RESOURCE_HASH_0` …），
  模板用 `{{@index}}` 对应。
- **`certutil -hashfile` 的首行是本地化的**：中文系统输出"SHA256 的 … 哈希:"，
  按文字找哈希行会失效，只能按形状找——唯一长度正好 64 的那一行（行尾的 `\r` 要先去掉）。
- **固实压缩会把跳过的资源也解压一遍**：资源全部跳过时，NSIS 仍要先把整个固实数据流解到
  卸载器才能继续，100 MB 样例的重复安装从 0.6 秒变成 5.7 秒。资源以模型权重为主，
  本来就压不动，改成逐文件压缩只让安装包大 0.7%。
- **`SetCompressor` 只能写在脚本最开头**：放进 Section，或写在改过头部的命令之后，
  makensis 报"can't change compressor after data already got compressed or header already changed!"。
- **NSIS 脚本不带 BOM 时必须是纯 ASCII**：模板里写中文注释会报"Bad text encoding"。
  中文文案放另一个带 BOM 的 `.nsh` 里，用 `!include` 引进来。
- **NSIS 的 `${Silent}` 与 `IfSilent` 都是编译期的**：脚本里写了
  `SilentInstall silent`，这两个就恒为真 —— 拿它判断「用户有没有要静默」，
  会让用户双击安装包时也静默装完，界面根本不出现。要看运行时的命令行，
  NSIS 没有内置的办法（`!plugindir` 也不存在，插件得跟 exe 同级）。
  绕开的办法是**让子程序自己判断**（环境变量）。
- **NSIS 的 `ExecWait` 之后 `Pop` 拿不到退出码**：实测 `cmd /C exit 7`
  之后弹出的是空；在真实脚本里弹出的是之前 `ReadRegStr` 留在同一个寄存器里的值。
  拿它判成败会误报（装成功了却报失败）。让被调的程序自己写结果文件。
- **NSIS 的 `File` 保留源文件名**：`File "${INSTALLER}"` 解包出来还是
  `inkdown-installer.exe`，不是 `installer.exe` —— 用 `File /oname=` 改名。
- **推理资源目录差一级，完整包的模型就用不上**：`resource_dir()` 是「exe 所在目录」，
  而自研安装器的布局是 `安装目录/app/inkdown-desktop.exe` + `安装目录/inference/` ——
  差了一级，`inference/llama-server.exe` 找不到。`resources::packaged_dir()`
  统一找，MSI 布局（资源与 exe 同级）与自研安装器布局都认。
  **兜底那条路（`CARGO_MANIFEST_DIR`）在开发机上会掩盖这个 bug** ——
  那台机器的源码目录里正好摆着推理资源，换台机器才露馅。
- **完整包的用户不该被催着下载**：`resources.json` 清单里运行库是压缩包
  （`llama-win-x64.zip`），完整包给的是解开的，判「在不在」时压缩包看的是
  「解开了没有的标记文件」→ 判成缺 → 顶栏冒出「补齐模型」。
  判定要接上 `bundled_ready()`。
- **GUI 程序起控制台子进程会闪黑框**：`powershell.exe`（建快捷方式）、
  `cmd.exe`（卸载时删自己）都是控制台程序，从 GUI 程序里启动它们要带
  `CREATE_NO_WINDOW`（`0x0800_0000`，`std::os::windows::process::CommandExt`
  自带这个方法，不需要 windows-sys）。
- **Tauri v2 的 ACL 默认不放行 core 插件命令**：前端的 `listen` 会报
  `plugin:event|listen not allowed by ACL`，要写
  `src-tauri/capabilities/default.json` 授权 `core:event:allow-listen`。
  监听事件的调用要放在 `try` 里面 —— 放在外面的话错误没人接，
  界面会永远停在「准备中…」。
- **NSIS 静默模式下不调用自定义页的回调**：重装页（`Page custom`）在 `/S` 下不会执行，
  静默安装会直接覆盖安装目录并改写卸载项，不会先卸载旧版。
  自研安装器没有重装页，升级一律是覆盖安装。
- **符号模型的先验压过头，整行就作废**：alpha=1 压得太狠，数字 0 被认成字母 o、
  数字 1 被认成撇号，整行解析不成算式。实测 audit-arith 从 37 条掉到 24 条。
  alpha=0.25 压着先验但不压过头，是稳妥的取值 —— 不过它与不压先验（alpha=0）
  的差别在噪声里，配对检验分不出来，别把 0.25 说成"唯一正确"。
  **先验也不是乘号被认成 x 的原因**：两个模型都是 35 次，去掉平衡 softmax 也不变。
- **端到端掉的分，一大半是"合并"，不是"认错"**：在 `horiz_train` 上量，
  117 条错例里 **66 条是切分**（预测比真值短 = 把两个符号合成了一个），
  51 条才是同样长度的认错。调参时先看 `bench_stats` 里的
  **"漏掉"与"多出"** 两个数：漏掉远多于多出，就是在合并。
  合并的成因是打分按字形累加 —— 少几个字形天然占便宜，
  所以有基准概率（`ScoreWeights.baseline`）与切分先验这两个旋钮。
- **求解器按项数算分，会一路往合并上走**：分类项是 log P(标签)，一个字形一项 ——
  一个字形就是一项负数，于是"少几个字形"天然占便宜。
  实测合并倾向让符号准确率掉了 7 个点（58.1% → 50.7%）。
  解法是给分类项减一个基准（`ScoreWeights.baseline`，默认 0.9）：
  一个"正常"符号的概率记 0 分，比它差才算亏 —— 切几个符号由几何与文法说了算。
- **文法的"一元号"判据要看走完那一步之后的状态**：前头是变量时（`x + 1`），
  标识符还没收完，那时的"在等操作数"还是旧状态 ——
  拿它当一元号的判据，二元加号也会被扣分，
  求解器就会宁可读成 `x ≠ 1` 也不读成 `x + 1`（E2E 的题区用例就是这么红的）。
  判据应该是"这一步是不是被当成一元号吃的"（文法里的 `unary` 标记只在一元时置位）。
- **求解器接管横排之后，竖式不能跟着走**：竖式靠列检测器认骨架 —— 求解器不会。
  带竖式的行走老路（`detectColumnLayout`），否则竖式整道题算不出来。
  角标已经进求解器了（阶段 3）：基座带小字，文法上算一个操作数。
- **结构候选的槽里不能再找结构**：求解器解槽时会递归调自己，
  槽里再找结构就成了一层层套下去 —— 实测直接爆栈。
  嵌套那一层要把"找结构"与"找角标"都关掉。
- **几何说有结构、求解器却没用它时，走老路**：结构的原子范围要正好铺满
  中间夹着别的原子就说明范围划错了 —— 宁可退回老路，也不要把别的符号吞进来。
- **语料指标看不见端上的笔迹**：模型是拿钢笔手写训的，
  语料里的加号是斜的、竖的两头出头；端上画的是鼠标画的，
  横平竖直。**一个干干净净的十字加号，模型认成 `\pm`（65%）而不是 `+`（15%）** ——
  同一个形状抖上一点（±0.75 像素）就认对了（`+` 0.94）。
  语料里加号那一类的准确率是好的，掉的全是线上画的十字，
  所以评测集（也是钢笔手写）看不见这个坑。
  补语料用 `tools/make_app_corpus.py`（模板参数化：大小、斜度、抖动）。
- **模板的宽度不能随机**：栅格化按包围盒**等比**缩放居中，
  所以字形的宽高比是模型看得见的特征 —— 加号被拉扁或拉长就成了 `\pm`
  （近邻形状），括号被拉宽就成了 `<`。
  生成器一开始把宽度在 0.45~1.15 倍字高之间随机，
  结果同一份语料上现模型只有 63.4% 准确；
  改成按模板自己的框保持比例（只抖 ±10%）后是 92.8%。
  **造语料时先量一遍现模型在它上面的准确率** ——
  明显偏低的类要么是模板画错了，要么正是要补的分布差。
- **大小写同形的类分不开，别让模型硬分**：大写 X 与小写 x 画得一模一样，
  分不开的类各占一份容量，全花在不可能的任务上。合成一个类，
  变量名也统一了 —— 这是有语义后果的：识别层只认得出 `x` 这一种写法，
  手写的 `X` 与 `x` 落进同一个变量里（求值层对变量名是大小写敏感的，
  见 `packages/core/test/equation.test.ts` 里的用例）。
  **但两个模型要比同一套标签**：旧模型在自己的 97 类上是 86.6%，
  新模型在合并后的 91 类上是 90.3%，看着涨了四个点，其实是两把尺子；
  同一套标签下量是 90.1% → 90.3%，只涨 0.2 个点。
- **分数线与减号在孤立渲染下是同一个东西**：每个符号按自己的包围盒裁剪归一化，
  分数线与减号都被拉成整幅宽的一条细线，一个像素都不差。
  想靠加一类"分数线"来区分是学不出来的 —— 除非改成按整行字高缩放，
  那会让整条流水线的归一化口径全变。
- **乘号与字母 x 是同一个写法**：宽高比、笔画数、相对字高全都对不上，
  标注说它是乘号，形状就是字母 x。端侧模型分不出来，别指望调模型能解决。
- **安卓的 WebView 可能很老，打包目标要压下来**：安卓跑的是系统 WebView，
  没有 Play 服务的机器（国内不少）WebView 会停在旧版 ——
  Android 11 自带的是 Chromium 83。打包目标是 es2022 时，
  逻辑赋值（`||=` 是 Chrome 85 才有的）解析不了，报 "Unexpected token '='"，
  应用永远停在启动页。现在压到 es2020（BigInt 字面量没法再往下压），
  入口处还补了 `replaceChildren`（Chrome 86 才有的 DOM API）。
  **但端侧符号模型仍然要求 Chrome 87+**：ORT 的 wasm 导入的是
  「共享且带上限」的内存（limits flags = 0x03），老 V8 直接报
  "invalid memory limits flags"，整个模块编译不过。
  这种设备上端侧后端起不来，只能靠多模态后端兜着。
- **JDK 21 在 Windows 上建 NIO Selector 要一个能放套接字文件的短路径**：
  Selector 的唤醒管道走 AF_UNIX，管道文件放在用户的临时目录里时
  connect 报 "Invalid argument"（套接字放不放得进去跟目录有关），
  Gradle 连不上自己的守护进程，报的是 "Could not connect to the Gradle daemon"。
  指一个短路径就行：`JAVA_TOOL_OPTIONS="-Djdk.net.unixdomain.tmpdir=C:/temp"`。
  放在 `~/.gradle/gradle.properties` 的 `org.gradle.jvmargs` 里没用 ——
  仓库那份 `apps/mobile/android/gradle.properties` 会盖过它。
- **模拟器在这台机器上要关掉 Vulkan**：默认的 lavapipe 会卡在初始化
  （`externalMemoryMode` 之后不动了）。用
  `emulator -avd <名字> -no-snapshot -no-boot-anim -no-window -gpu swiftshader_indirect -feature -Vulkan -feature -GLDirectMem`，
  30 秒能起来。强杀模拟器会留下 `hardware-qemu.ini.lock`（是个目录），
  下次启动会失败 —— 删掉那个目录再起。
  没有窗口时用 `adb shell input motionevent` 模拟触摸（一笔可以有多点，
  `input swipe` 只能画直线），`adb exec-out screencap -p` 截图。

## 本地推理服务

桌面端与移动端都把 llama-server 与模型权重带在应用里，应用自己托管这个进程。
浏览器里没有这个能力，多模态后端只在开发服务器上通过同源转发连本机 8099 端口。

小安装包里没有权重：第一次使用时从网络取（见「发布」一节），
完整安装包里权重与运行库都在。两种包的推理服务托管方式完全一样。

| 约定 | 说明 |
| --- | --- |
| 不弹窗口 | Windows 上用 `CREATE_NO_WINDOW` 创建，不出现控制台 |
| 不开机自启 | 不写注册表、Run 键、计划任务 |
| 端口不写死 | 向系统要空闲端口（绑 `127.0.0.1:0`），被占就换下一个重试 |
| 退出必回收 | 正常退出时 kill 并 wait；异常退出由 Windows Job Object 兜底 |
| 日志落盘 | `--log-file` 加上自己接管 stdout/stderr，写到 `%LOCALAPPDATA%\com.secret-tangyuan.inkdown.desktop\logs\inference\` |

**权重不入库**（约 670 MB）。构建前先跑 `tools/prepare-inference-resources.ps1`
把运行库与权重摆到 `apps/desktop/src-tauri/resources/inference/`。
那目录只进**完整包**（`tauri.full.conf.json` 里映射成安装目录下的 `inference/`）；
小包不带它，权重与运行库靠下载。

**release 版必须带 `custom-protocol` feature**：`cargo build --release` 默认不带它，
`generate_context!` 就用 `tauri.conf.json` 里的 devUrl（`http://localhost:5173`），
打出来的程序在用户机器上是一片「localhost 拒绝连接」。
所以 `apps/desktop/src-tauri/Cargo.toml` 里写死：

```toml
[features]
default = ["custom-protocol"]
custom-protocol = ["tauri/custom-protocol"]
```

（`tauri build` 会自己加这一段，但打包脚本走的是 `cargo build --release`，
所以得自己写。装完必须真机跑一次看看是不是还去连开发服务器。）

### 移动端（Capacitor）

安卓壳用原生插件做同一件事：`InferencePlugin`（`apps/mobile/android/app/src/main/java/com/secret_tangyuan/inkdown/`）
在 `MainActivity.onCreate` 里登记，暴露 `status` / `start` / `stop` 三个方法。

安卓的应用包名是 `com.secret_tangyuan.inkdown`（桌面是 `com.secret-tangyuan.inkdown.desktop`，
带中横线 —— 那是官网 `secret-tangyuan.com` 的域名形态）。
**安卓的包名不能带连字符**：aapt2 与 javac 都拒绝，编译不过。
改了包名就是换了新应用 —— 旧包名下装的应用要手动卸载，
六百多兆的权重不会自己跟过去。

| 环节 | 做法 |
| --- | --- |
| 运行库 | 摆在 `android/app/src/main/jniLibs/arm64-v8a/`，由 `tools/prepare-mobile-inference.ps1` 摆好（不入库） |
| 权重 | 摆在 `android/app/src/main/assets/llama/`，同一脚本摆好；`-SkipWeights` 就跳过（安卓小包走下载） |
| 首次启动 | 把 assets 里的权重拷进应用私有目录；`manifest.json` 记着每个文件的字节数，对得上就跳过，不重拷六百多兆 |
| 跑起来 | 从 `ApplicationInfo.nativeLibraryDir` 启动 `libllama-server-bin.so`，`LD_LIBRARY_PATH` 指向同一目录，`-ngl 0 -c 4096 --no-webui`，轮询 `/health` 等它就绪 |
| 回收 | `handleOnDestroy` 里 kill 进程 |
| 页面到服务 | 页面本身走 https，本机服务走 http，要放开混合内容（`capacitor.config.ts` 的 `allowMixedContent`）与明文流量（清单里的 `usesCleartextTraffic`） |
| 没打包模型 | 插件报 `modelPresent: false`，界面把小模型标成不可选，不当成故障 |
| 下载来的权重 | 落在应用私有目录的 `resources/`，`InferencePlugin` 优先用它；两个权重都在才算数 |

前端侧，桌面壳（Tauri）与移动壳（Capacitor）的调用方式不同，
`apps/web/src/host.ts` 按宿主分发，界面只认 `inferenceStart` / `inferenceStatus`。

**Windows 安装包是自研的**（`apps/installer/`）：一个 Tauri 应用当安装器，
界面是 WebView2 里画的 HTML，不是系统的原生控件；外面套一层 NSIS 外壳
（`apps/installer/nsis/setup.nsi`），它只负责把安装器与安装内容解出来、把安装器拉起来。

这么做的两个理由：

1. **升级不能卸载**。Tauri CLI 内置的 NSIS 模板在检测到已安装时，
   会问「要不要先卸载旧版」并默认选中 —— 卸载会把整个安装目录删掉，
   六百多兆的模型权重要重新下载、重新解压，
   而这个应用的分销方式恰恰是「模型随完整包装好」。
2. **界面要自己画**。原生向导页是系统控件，跟商业软件差得远；
   而且六百多兆的模型要显示进度、显示哪些文件被跳过、哪些被保留，
   原生页放不下这些信息。

安装器做的事：

| 环节 | 做法 |
| --- | --- |
| 升级 | **覆盖安装，不卸载**：已装的模型、设置、日志都留着 |
| 程序文件 | `app/` 与 `licenses/` 下的直接换成新版的 —— 不换就升不了级 |
| 模型与运行库 | 三态判定，见下 |
| 安装范围 | 只装当前用户（`HKCU`，装到 `%LOCALAPPDATA%\Programs\墨落笔`），不用管理员 |
| WebView2 | 运行时在 Windows 10/11 上都有；真没有时，NSIS 外壳退回原生提示，说清缺什么 |
| 快捷方式 | 用 WScript.Shell 建 .lnk，不引 COM 那一套 |
| 卸载 | 删程序文件与注册表；应用数据默认保留，`uninstall-inkdown.exe /DELETE_DATA` 才删 |

**模型与运行库按三态处理**（用户可能自己换过量化版本或 llama 构建）：

| 磁盘上的 | 判定 | 动作 |
| --- | --- | --- |
| 与包里一样 | 没变 | 跳过 |
| 与上次安装时一样 | 用户没改过 | 换成新版的 |
| 与上次安装时不一样 | 用户改过 | **保留**，装完在完成页列出来 |

「上次安装时的哈希」记在安装清单里
（`%LOCALAPPDATA%\com.secret-tangyuan.inkdown.desktop\install-manifest.json`）。
没有清单（从旧版安装器升上来的）就按「改过」处理 —— 宁可不动，也别把用户的东西冲掉。

打包一条命令：

```bash
powershell -ExecutionPolicy Bypass -File tools/build_installer.ps1            # 精简包
powershell -ExecutionPolicy Bypass -File tools/build_installer.ps1 -WithModels # 完整包
```

它依次编前端、桌面应用、安装器，用 `tools/make_installer_payload.py`
把要装的东西打成 `payload.zip`（带清单与逐文件哈希），
最后用 makensis 编译外壳，产物是 `dist/墨落笔_<版本>_x64-setup.exe`
（`-OutName` 可以另起名字，CI 用它把两个包区分开）。
**cargo 编译失败必须停下来** —— 不检查退出码的话，
脚本会拿旧的可执行文件继续打出一个「看着正常」的包。

**外壳只做三件事**：解包（安装器与 payload）、把安装器拉起来等它结束、清临时目录。
它**不判断静默、不判断成败**：

- **静默由安装器自己看**（`INKDOWN_INSTALLER_SILENT=1` 环境变量，或直接跑
  安装器时的 `--silent`）。NSIS 的 `${Silent}` 与 `IfSilent` 都是**编译期**的，
  脚本里写了 `SilentInstall silent` 就恒为真 —— 用它判断会让用户双击安装包时
  也静默装完，界面根本不出现。
- **成败由安装器写标记文件**（`%TEMP%\inkdown-install-error.txt`）：
  NSIS 的 `ExecWait` 之后 `Pop` 拿到的不是退出码（实测是空，或者是之前
  `ReadRegStr` 留下的值），不能拿它判断。

外壳用 `File /oname=installer.exe` 给解包出来的文件改名 ——
`File` 默认保留源文件名（`inkdown-installer.exe`），不改名的话外壳找不到它。

安装器是 Tauri 应用，**监听安装进度事件需要授权**：
`apps/installer/src-tauri/capabilities/default.json` 里要写
`core:event:allow-listen`（Tauri v2 的 ACL 默认不放行 core 插件命令）。
少了它，点「安装」会停在「准备中…」—— 监听事件的调用被拒，
而错误在 `try` 块外面就没人接。前端的监听要放在 `try` 里面，
出错直接显示原因。

安装目录里的 `uninstall-inkdown.exe` 是安装器自己的副本，
**按文件名认出自己是卸载器**（Windows 的「应用和功能」调它时不带参数）。
卸载时它把自己复制到临时目录再删安装目录，并且**要重试** ——
主进程还在运行，文件删不掉。

**精简安装包的用户手里没有模型**：应用首页顶栏有一个「补齐模型」按钮
（`apps/web/src/app.ts` 的 `updateModelFetchButton`），点了就下，
下载时按钮变成进度。安装器里也有「装完顺手把模型补齐」这个选项，
做法是装完用 `--fetch-models` 把应用拉起来，应用看到它就开始下载
（桌面端 `startup_options` 命令把这件事告诉前端）。

NSIS 脚本与安装器主脚本都保持纯 ASCII（makensis 读到不带 BOM 的非 ASCII 脚本会报
"Bad text encoding"），中文文案放在带 UTF-8 BOM 的 `.nsh` 里用 `!include` 引进来。

**MSI 用自己的模板** `src-tauri/wix/main.wxs`（从 CLI 内置模板改来），四处不同：
`InstallScope="perUser"`（不用管理员权限）、`REINSTALLMODE="muscv"`、
`MajorUpgrade Schedule="afterInstallExecute"`（先装新的再卸旧的，没变的文件不动）、
exe 的 File 上加 `Checksum="yes"`。
MSI 的资源由 `prepare-bundle.mjs --msi` 生成片段 `src-tauri/wix/resources.wxs`：
每个文件一个组件，组件 GUID 跟着目标路径走（跨版本不变），
File 上带 `Checksum="yes"`（light 会把哈希写进 MsiFileHash 表），
升级时按哈希比对，没变的不重写 —— 与 NSIS 的资源哈希清单是一回事。
目录还要写进 RemoveFile 表（ICE64），卸载时才不留空壳。
**MSI 不走 Tauri 的资源打包**（`bundle.resources` 留空）：
Tauri 生成的资源组件 KeyPath 是文件本身，过不了 ICE38（见「踩过的坑」）。

`REINSTALLMODE` 的五个字母各管一件事：`m` 缺了就装、`u` 注册表重写、`s` 快捷方式重建、
`c` 哈希变了才换文件（只管没有版本的文件：模型权重走这条）、
`v` 版本变了才换文件（只管带版本的文件：exe 与 llama 运行库走这条）。
Tauri 默认的 `amus` 里那个 `a` 是"全都重装"，会把这两条检查都绕过去。

**组件的 KeyPath 用 HKCU 下的注册表值**：装在用户目录下的组件必须这样（ICE38）。
WiX v3 没有 `SuppressIces` 元素，Tauri 也不给 light 传 `-sice` 参数，
所以这条检查关不掉，只能照它的要求写。
两种包（带资源的完整包与不带资源的小包）的 KeyPath 是同一个注册表值，
组件也就还是同一个组件：完整包装着的用户换成小包时，
组件的归属转到新安装包名下，旧安装包卸载时不会把六百多兆的模型删掉。

**注册表 KeyPath 的组件不会因为文件变了就重装**：Windows Installer 靠 KeyPath 判组件的状态，
KeyPath 是文件就比版本，是注册表值就只看它在不在 ——
文件内容变了、版本变了，组件都当"装过了"，不重装。
注册表值又没有版本可比，所以这条路走不通。
真正的差异化靠三样：
组件 GUID 跨版本不变（组件是两个版本共有的，旧的卸载时不会把文件删掉）、
File 上带 `Checksum="yes"`（light 把哈希写进 MsiFileHash 表，
升级时按哈希比，没变的不动，坏了的换新的）、
`MajorUpgrade` 用 `afterInstallExecute`（装新的的时候旧文件还在，比得过）。

**别在安装包里写 `REINSTALL=ALL`**：`REINSTALL` 说的是"重装这个已经装过的产品"。
升级时新产品的 ProductCode 是新的 —— 产品还没装过，
Windows Installer 就把整件事当成卸载（REMOVE=ALL）：
安装"成功"了（返回码 0），可是一个文件也没装上。
实测踩过：装完目录里空空如也，日志里每个组件都是 `Action: Null`。

**MSI 升级要先装新的再卸旧的**：WiX 默认的 `MajorUpgrade Schedule="afterInstallInitialize"`
是先卸载旧版再装新版 —— 卸完了磁盘上什么都没有，
六百多兆的资源每次都要重新落盘。改成 `afterInstallExecute`，
装的时候旧文件还在，才能按哈希与版本逐个比，没变的不动。

实测（完整包 621 MB，0.0.3-1 升 0.0.4-1）：升级完只有 exe 与开始菜单快捷方式被动过，
534 MB 的模型权重与 115 MB 的投影文件时间戳一动没动；
故意改坏一个字节的 DLL 被修好了 ——
Windows Installer 拿 MsiFileHash 里的哈希跟磁盘上的文件比，对不上就换新的。

**MSI 的 Manufacturer 与组件身份跟着 `bundle.publisher` 走**：
`bundle.publisher` 没写时，Tauri 取标识符的第二段 —— 标识符改了它就跟着变。
`prepare-bundle.mjs` 用的是同一个算法，两边因此永远一致。
KeyPath 的注册表路径（`Software\{publisher}\{产品名}\Resources\...`）跟着它走 ——
中途改了值，MSI 就不再认得旧组件，六百多兆的模型会被重写一遍。
所以 `bundle.publisher` 要显式写死（现在是 `inkdown`），别让它随标识符漂。
改标识符还会改 MSI 的组件 GUID（`uuid_v5(标识符)`），已装的会被当成另一个应用。

## 安卓签名

安卓的 APK 用固定的 release 密钥签名。**这把钥匙丢了就永远发不了更新** ——
安卓要求同一签名才能覆盖已装的应用。

| 环节 | 做法 |
| --- | --- |
| 密钥 | `apps/mobile/android/keystore/inkdown-release.jks`，PKCS12、alias `inkdown`、RSA 4096、有效期 10950 天；**不入库**（`.gitignore` 挡着） |
| 口令 | `apps/mobile/android/keystore.properties`，同样不入库 |
| CI | 四个 GitHub Secrets：`ANDROID_KEYSTORE_BASE64`（密钥的 base64）、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`；工作流解出 `keystore.properties` 再构建 |
| 构建 | `assembleRelease`（不是 `assembleDebug`）。`build.gradle` 里没有钥匙就直接抛异常，不让未签名的包流出去 |
| 验签 | CI 跑 `apksigner verify --print-certs`；本机用 `data/raw/android-sdk/build-tools/*/apksigner` |

**以前发的是 `assembleDebug`** —— debug 签名的包只在同一个钥匙下才能覆盖，
CI 的 debug 钥匙跟用户手上的不一样，升级链路是断的。

## 发布

仓库在 GitHub 上叫 **inkdown**（墨落笔的英文名），本地文件夹同名。

许可证：**Apache License 2.0**（`LICENSE`）。代码、模型权重与文档都在这一份许可下，
允许商业使用与再分发。
多模态权重是基于 Qwen3.5 微调的，基座模型的许可条款同样适用于权重。
README 与文档里不要用 emoji。

发版流程：改版本号 → 打 tag → 推 tag，GitHub Actions 自己构建并挂到 Release。

```bash
# 版本号在三处（桌面端两处要一致）：tauri.conf.json 与 Cargo.toml 的 version，
# 安卓在 build.gradle 的 versionName / versionCode（versionCode 要递增）
# apps/desktop/src-tauri/tauri.conf.json  "version": "0.1.0-1"
# apps/desktop/src-tauri/Cargo.toml       version = "0.1.0-1"
# apps/mobile/android/app/build.gradle   versionName / versionCode
# 数字部分（0.1.0 后的那个数）每次发布都要加一：0.1.0-1 → 0.1.0-2，
# 破折号前的 0.1.0 没许可不能改 —— 见「踩过的坑」

git tag v0.1.0-1
git push origin master --tags
```

`.github/workflows/release.yml` 出六个产物，最后挂到对应 tag 的 Release
（打 tag 的那次就是预发布）。手动跑也行（Actions 页面 → Run workflow），
但手动跑只构建，不发 Release（建 Release 与上传产物的步骤只在 tag 上跑）。

**产物不走 Actions 的产物存储**：两个构建 job 直接把安装包挂到 Release 上，
哈希另算一份小 JSON 传下去，发布完再删掉。
Actions 的存储配额扛不住这次发布 ——
上传阶段会报 "Artifact storage quota has been hit"，
最小的那个包都传不上去，构建看着是好的，日志里却像失败。

| 产物 | 命令 | 模型从哪来 |
| --- | --- | --- |
| 桌面小包（自研安装器） | `npm run build:small --workspace @inkdown/desktop` | 第一次使用时下载 |
| 桌面小包（MSI） | `npm run build:msi:small --workspace @inkdown/desktop` | 第一次使用时下载 |
| 桌面完整包（自研安装器） | `npm run build --workspace @inkdown/desktop` | 随包安装 |
| 桌面完整包（MSI） | `npm run build:msi --workspace @inkdown/desktop` | 随包安装 |
| 安卓小包 | `tools/prepare-mobile-inference.ps1 -SkipWeights` + `assembleRelease` | 第一次使用时下载 |
| 安卓完整包 | `tools/prepare-mobile-inference.ps1` + `assembleRelease` | 随包安装 |

**桌面上限是 80 MB**（`SMALL_PACKAGE_MAX_MB`）：超了说明有东西不该进包，
比如模型权重被误打进小包。

自研的安装器（Windows）与 MSI 都是正式支持的安装器。两者都按文件逐个比：
没变的文件不动（自研安装器靠逐文件哈希清单，MSI 靠 MsiFileHash 表），
六百多兆的模型不会每次升级都重写一遍。

小包与完整包的区别只在**模型权重与运行库进不进包**：

- 桌面的两份配置分开：`tauri.conf.json`（小包，不带资源）与
  `tauri.full.conf.json`（完整包，用 `--config` 合并进去）。
  资源哈希清单按 `--full` 算：按小包算会得到空清单，安装时资源每次都重解压。
- 安卓靠 `tools/prepare-mobile-inference.ps1 -SkipWeights`：只摆运行库，不摆权重。
  运行库必须内置（见「本地推理服务」里 Android 的 W^X 限制），
  权重改成下载 —— 这就是安卓小包不带权重的原因。
- CI 里有一道体积断言：小包超过 80 MB 就构建失败（有东西不该进包）。

**小包要下的东西**发布在 `resources-v1` 这个 release 上：`resources.json`（清单）
加上清单里列的每个文件。清单由 `tools/pack_resources.py` 生成：

```bash
python tools/pack_resources.py --out dist/resources
python tools/pack_resources.py --out dist/resources --upload resources-v1
```

清单的形状（两端共用）：

```json
{ "version": "resources-v1",
  "files": [
    { "name": "llama-win-x64.zip", "size": 19590972, "sha256": "…",
      "unzip": true, "platforms": ["desktop"], "bundled": "llama-server.exe" },
    { "name": "vlm-v2-q4.gguf", "size": 534701792, "sha256": "…",
      "bundled": "vlm-v2-q4.gguf" } ] }
```

- `unzip`：这是压缩包，下完就地解开（解完压缩包删掉，留标记文件）。
- `platforms`：哪些平台要。安卓的运行库在 APK 里，用不上桌面端的运行库压缩包。
- `bundled`：完整安装包里已经有这个文件（值是它在安装目录里的文件名）——
  完整包的用户不用下载，界面也不该说"还没下载"。

地址拼法是**基址 + 文件名**（`{base}/resources.json`、`{base}/vlm-v2-q4.gguf`），
所以基址可以换成任何服务器，设置里能填。

**构建输入不在 Git 里**：端侧符号模型与多模态权重六百多兆，从本仓库的
`models-v1` 这个 release 取（workflow 里 `MODELS_TAG` 指的是它）。
换模型时在有模型的机器上重传一次：

```bash
gh release upload models-v1 models/out/vlm-v2-q4.gguf models/out/symbols.onnx models/out/symbols.vocab.json --clobber
```

视觉投影器与 llama 运行库是公开权重，CI 直接从官方地址取。

CI 上的坑：

- **Actions 的产物存储配额扛不住这次发布**：发布一次要传六个包，
  走 Actions 的产物存储到上传阶段就报 "Artifact storage quota has been hit" ——
  最小的那个包都传不上去（配额是账号级的，删掉仓库里的旧产物也救不了）。
  构建本身是好的，日志里却像失败。
  **产物改成直接挂到 Release**：两个构建 job 各自 `gh release upload`，
  哈希另算一份小 JSON 挂在 Release 上传给收尾那一步，发布完删掉。
  别再改回 `actions/upload-artifact` —— 配额的账在那儿。
  万一还有旧产物要清：
  `gh api repos/<owner>/<repo>/actions/artifacts --jq '.artifacts[].id'` 拿 id，
  再 `gh api -X DELETE repos/<owner>/<repo>/actions/artifacts/<id>` 删掉。
  Release 上挂着的正式产物不受影响（那是 Release 的资产，不是 Actions 的产物）。
- **AGP 9 不接受 JDK 17**，安卓那步要用 JDK 21。
- **`platforms;android-37` 有时在预览通道**：`sdkmanager` 装不上就加 `--channel=3`。
  实际上 API 37 的平台包改名叫 `platforms;android-37.0` 了，CI 里装新名字再复制一份
  成 `platforms/android-37`（见「踩过的坑」）。
- **安卓运行库要剥调试信息**（见「踩过的坑」），Linux 上没有 `llvm-strip`，
  脚本会退到 Rust 工具链里的 `rust-objcopy --strip-debug`，
  所以 CI 里也要装 Rust 工具链。
- **本机的代理与镜像不能进仓库**：仓库里一旦写死本机的代理地址，
  CI runner 上没有那个代理，一连就是
  "Connect to 127.0.0.1 failed: Connection refused"，依赖一个都下不来。
  仓库只留公共设置：官方源、不带代理、不带镜像；
  workflow 里有一道检查，仓库里出现代理就直接失败。
- **Gradle 版本必须用仓库里的 wrapper**：runner 预装的是 9.9.x，仓库的 wrapper 曾经是 9.6.0，
  版本错配会报一堆弃用警告（"incompatible with Gradle 10"），
  而警告多半来自 Capacitor 的库模块（node_modules 里），改不动。
  现在 wrapper 升到 9.9.3，CI 里也只用 wrapper，版本与项目一致。
- **Rust 编译没有缓存时桌面 job 要 21 分钟**：Tauri 要把同一个 Rust 工程编四遍
  （NSIS/MSI × 小包/完整包），第一次全量编译 6 分钟，
  完整包那一轮还会因为资源变化再编一次。
  现在加了 `Swatinem/rust-cache`，cargo registry 与 target 目录跨 run 缓存。
- **actions 都要用 Node 24 的大版本**：Node 20 的 action 已被 runner 弃用，
  每次跑都会打一条 `Node.js 20 is deprecated` 的警告。
  现在是 checkout v7 / setup-node v7 / setup-java v6 / upload-artifact v7 /
  download-artifact v8 / setup-python v7。
  唯一消不掉的是 `ilammy/msvc-dev-cmd`（第三方 action，还停在 Node 20）。
- **还剩一条 Gradle 的弃用警告消不掉**：Capacitor 的库模块
  （`node_modules/@capacitor/android/capacitor/build.gradle`）里用了 `lintOptions`，
  AGP 9 要的是 `lint {}`。它升级到 9.1.1 也一样，改不了 —— 那是第三方库。
  `cap sync` 生成的 `capacitor-cordova-android-plugins` 里也有一份同样的写法。
  CI 的 gradle 命令带了 `--warning-mode all`，警告明细会直接打出来，
  等 Capacitor 自己改过来，这条就没了。

## 更新

客户端从"资源地址"那个基址取一份 `latest.json`（几百字节），
比版本、挑平台在前端做（`apps/web/src/update.ts`），
两端的规则一样，写一处就够。

| 环节 | 谁做 |
| --- | --- |
| 查清单 | 桌面 `update_check`，安卓 `Update.check` |
| 下安装包并装上 | 桌面 `update_install`：下完核对 SHA-256，再拉起安装器 |
| 别的平台 | 用浏览器下载（`open_url` / `Update.openUrl`） |

**升级走安装包**：应用退出，安装器就地升级（覆盖安装，不卸载旧版本 ——
卸载会把六百多兆的模型删掉再重装）。安装器自己按文件逐个比，没变的文件不动。

MSI 那边靠 `REINSTALLMODE="muscv"` 与 MsiFileHash 表：没有版本的文件（模型权重）
按哈希比，带版本的文件（exe、llama 运行库）按版本比 ——
所以**每次发布都要改版本号里的数字部分**，不然旧 exe 会留在那儿（见「踩过的坑」）。
应用内装更新时给 msiexec 传的是 `/qb`（只弹进度条，没有"装完要不要打开应用"那个复选框），
装完由脚本把应用再拉起来。

清单由 `tools/write_update_manifest.py` 生成，带每个产物的 SHA-256 ——
客户端核对不上就不装：装坏了的安装包会把应用弄成半残。

## 测试

- 单元测试：vitest，在 `packages/core`、`packages/ink`、`packages/recognizer`、`apps/web`
  （`apps/web` 的 vitest 排除 `e2e/**`）
- E2E：Playwright（复用系统 Chrome，不单独下载浏览器），在 `apps/web/e2e`，
  配置在 `apps/web/playwright.config.ts`，会自己拉起 `npm run dev`
- 识别精度：
  - `tools/audit_browser.mjs` —— 浏览器内跑真实识别链路，按引擎与数据集出报告
  - `tools/audit_semantic.mjs` —— 语义级对比：端侧 / 多模态 / 级联
  - `tools/audit_dump.mjs` —— 导出逐条识别结果，离线分析切分与分类问题
  - `tools/trace_sample.mjs` —— 追一条样本的分行、切分与分类
  - `tools/audit_model.sh` —— 换一个符号模型跑端到端审计
  - `models/eval_symbols.py` —— 符号模型逐类准确率与混淆
  - `models/export_eval_data.py` —— 从 InkML 语料导出评测集

评测集口径写在 `PLAN.md` 的「实测数据」一节，**改口径前先读那一节**：
"横排四则运算"必须按 latex 判断，分式的分数线也标成 `-`，
只看符号标签会把分式误判成减号。

**口径是全口径**（`tools/audit_stats.mjs`）：方程比解出来的解，
恒等式比是否成立，其余比值。旧口径（只比数值）会把语料里三分之一的
方程与赋值样本算成"求不出值"，虚低十几个点 ——
文档里记的 54% / 46% 是旧口径的数字，不能当基准。

当前基准（2026-12，端侧符号模型，横排行走求解器）：全口径 `horiz_train` **74.0%**、
`audit-arith` **65.0%**，多模态兜底触发率 **12.6% / 16.3%**。
只量端侧时用 `SKIP_VLM=1 node tools/audit_dump.mjs`（每条样本都要问一次模型，
慢十几倍）。

**同源分层基准（InkML 格式，`data/bench/test.json`，一千六百条上下）**：
语义 **14.3%**（可比两百多条）、符号 **54.0%**、结构签名 **14.6%**、
兜底 **67.3%**、平均 **246 ms/条**。分层的数在 `bench_stats.mjs` 的输出里。
这个基准含字母、函数、希腊字母，比旧基准难得多 ——
要跟旧的 `horiz_train` 比就取新基准的 `arith` 分层。

**这组数字比早先记的低（72.7% / 63.7%），两处原因，别当成退步**：
一是口径 —— 旧工具把"真值与预测都解析不了"算成一致，白送 484 条里的 19 条，
`tools/audit_stats.mjs` 已经改掉；二是真值 —— inkml 的三通道文件
（见「踩过的坑」）此前按两通道读，包围盒与阅读顺序都是错的，
修好之后识别对上的条数自然少了几条。**旧数字不能拿来做基准。**

**符号模型的准确率**：同一套评测集（近一万条）上 **92.26%**，
修 inkml 解析之前是 88.59% —— 那批模型是在一成多的坏笔画上训出来的
（那十几万个样本里有一成多来自三通道文件）。
**但这个数看不见端上的笔迹**：端上用鼠标画的加号是干净的十字，
模型把它认成 `\pm`（见「踩过的坑」）—— 语料指标测不到这一层。

### 真机验真

浏览器里的 E2E 过了不等于装上能用 —— 打包目标、WebView 版本、
静态资源取不到，这些都只在装上以后才现形。发布前在两个壳上各验一遍：

| 壳 | 怎么验 |
| --- | --- |
| 桌面 | `npm run build:small --workspace @inkdown/desktop`，装 `target/release/bundle/nsis/` 里的安装包（**Git Bash 下要 `MSYS_NO_PATHCONV=1`**，否则 `/S` 被改写成路径，会弹出安装界面窗口），启动后用鼠标在纸上写一个算式，等一秒看结果 |
| 安卓 | `npm run sync --workspace @inkdown/mobile` + `cd apps/mobile/android && ./gradlew assembleDebug`，装到模拟器上；`adb shell input motionevent` 写算式，`adb exec-out screencap -p` 截图。模拟器起不来的话见「踩过的坑」里那一条 |

安卓上用 DevTools 协议可以在页面里直接跑 JS，排查「资源取不到」这类问题很好用：
`adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>`，
然后 `http://127.0.0.1:9222/json` 拿到页面的 WebSocket 地址。

## 提交

一次需求一个提交，提交信息格式：`[inkdown] <行为描述>`。

**提交记录里不许有 AI 工具的署名。** 提交信息不写 "Generated with ..."，
不加 `Co-Authored-By` 尾注，作者与提交者的名字、邮箱也不该是工具的
（Anthropic / Claude / OpenAI 那一类的名字与域名一律不行）。

**提交前有两道自动的关**（git 钩子，不靠人记得跑）：

| 钩子 | 查什么 | 工具 |
| --- | --- | --- |
| `.githooks/pre-commit` | 暂存区里不许有密钥、口令、私钥、大文件 | `tools/check_sensitive.py` |
| `.githooks/commit-msg` | 提交信息与署名里不许有 AI 工具的署名 | `tools/check_attribution.py --staged` |

署名那道放在 **commit-msg** 而不是 pre-commit：提交信息是 pre-commit 之后
才写好的，在 pre-commit 里查到的是上一条的消息 ✗。

新克隆装一次（装上以后每次提交都自动跑）：

```bash
git config core.hooksPath .githooks
```

CI 里也有一道（`.github/workflows/check.yml` 的「敏感内容检查」）——
本地的钩子不是每台机器都装了，推送时再拦一次。
真有理由要绕过：`git commit --no-verify`。

`tools/check_attribution.py` 会把全部历史查一遍（提交信息正文与尾注、作者、提交者）：

```bash
python tools/check_attribution.py                 # 全部历史
python tools/check_attribution.py v0.1.0..HEAD    # 一段范围
```

CI 里的「提交署名检查」每次推送都跑它，查出来就让这次推送失败。
没推上去的用 `git commit --amend` 改掉；已经推上去的只能重写历史
（`git filter-repo --message-callback`），改完 force push。
