# Canvas Timeline Text Track（时间线文本轨道）

状态：已实现（2026-12-09 用户确认验收并指示改为「已实现」；实现代码已全部提交，主要提交为 514236f4…7f41ecfe 系列，工作区无相关未提交改动。以下保留历史状态记录：2026-12-08 轨道逻辑修订「统一覆盖层定位插入」：用户 2026-12-08 确认「确认修订」，修订转为已确认并开始实现；其余原已确认的文本轨/字体/编辑方案与既有实现不变。原确认版本：2026-12-08 起草，2026-12-08 用户确认「确认方案」。用户要求「结合下 OpenReel，弥补短板，不考虑工作量，不需要向后兼容」。原待确认事项已按建议方案确认为决策 1–6；2026-12-08 用户补充决定片段级剪贴板不纳入本 Spec（决策 7），并将字体目录由 4 个扩展为 30 个（决策 1、8）；2026-12-08 用户进一步确认字体目录重排为 40 个（12 中文 + 28 非中文），架构与维护参考 OpenReel、中文选品参考即梦，开发者维护且不做用户上传/运行期目录（决策 1、8、9）；同日完成字体授权核验并经用户确认替换 5 个不允许自托管/子集化的中文字体，最终清单见 §5.1。）

> 参考基线：OpenCut classic `main@cf5e79e`（本地只读）、OpenReel `b8f00fd` 工作副本（本地只读）。本文只吸收已核对的行为与数据语义，不复制其代码或数据结构。字体方案的补充参考：OpenCut `pre-rewrite@238750c` 的字体 atlas/picker、OpenReel `b8f00fd` 的字体清单与构建期 vendoring、即梦网页字体目录的只读探测（2026-12-08）；仅吸收方案与数据语义，不复制代码或字体资源。现有时间线契约以 `specs/canvas/timeline/canvas-timeline-clip-speed.md`（v8）、`specs/canvas/timeline/canvas-timeline-frame-rate.md`、`specs/canvas/timeline/canvas-timeline-preview-editing.md`、`specs/canvas/timeline/canvas-timeline-node.md` 为准；本文只定义文本轨道新增规则。

## 目标

1. 在时间线中提供一等公民的**独立文本轨道**与**文本片段**：可添加、移动、裁剪、分割、撤销/重做、隐藏与排序，并参与预览合成与导出。
2. 文本不只是「一段纯文字」：支持块级样式与**选区级样式覆盖**，包括字体、字号、字重、斜体、颜色、对齐、行高、字距、装饰线、背景、描边与阴影。
3. 预览内**双击就地编辑**文本；编辑期间可在检查器中对选中字符应用样式，编辑提交后成为一步撤销历史。
4. 预览与导出共用同一套文本布局与绘制实现，保证换行、字体回退、背景/描边/阴影、变换与图层顺序在两边一致。
5. 为后续字幕、文本动画与更复杂的排版能力提供稳定的数据与渲染基础；这些能力是否纳入本 Spec 见「待确认事项」。

## 背景与现状

- 当前时间线只支持 `video` / `audio` 两类轨道；视觉片段必须有 `sourceId`，图片被视为可视源。文本节点（画布 `TextNode`，Tiptap 富文本）只存在于画布节点图，不属于时间线文档。
- `specs/canvas/timeline/canvas-timeline-inspector-opencut-alignment.md` 已明确「文本/贴纸/图形/特效元素」不在该 Spec 范围；文本轨道需要独立立项。
- OpenCut classic 的文本能力：独立 `TextTrack` + `TextElement`；文本参数（内容、字体、字号、颜色、对齐、字重/斜体/装饰、字距、行高、背景）；文本页签；预览覆盖层就地编辑；文本轨可隐藏；渲染器用 Canvas2D 绘制，预览与导出共用文本绘制路径；字幕基于文本元素单独构建。
- OpenReel 的文本能力：独立 `TextClip` 与 `TitleEngine`；块级样式之外支持**按字符选区应用样式**（预览编辑时发布选区，检查器只改选中字符）；就地编辑支持 Enter 提交、Shift+Enter 换行、Escape 取消与输入法组合态；文本渲染支持自动换行、背景、描边、阴影、垂直对齐、逐字符动画、3D 文本与主体遮挡；字幕/说明文字有独立的 SRT 能力。
- 结论：本 Spec 采用「独立文本轨 + 独立文本片段 + 块级/选区级样式 + 预览就地编辑」；不把画布 `TextNode` 作为时间线文本源，也不复用 Tiptap HTML。OpenReel 的逐字符动画、字幕、3D/主体遮挡作为独立能力评估，不混入本 Spec 的基础数据契约。

## 范围

### 本 Spec 覆盖

1. 文档 schema v9：新增文本轨与文本片段；v8→v9 迁移只升级版本，不改变既有视频/音频轨道数据。
2. 文本轨：新建、重命名、排序、隐藏、删除；参与可视图层顺序；不参与音频混音。
3. 文本片段：添加、选择、多选、移动、左右裁剪、分割、删除、撤销/重做；同轨不重叠、跨轨可重叠；起点/时长按 tick 量化，最短 1 个项目帧。
4. 文本内容：纯文本（LF 换行），块级样式 + 选区级样式覆盖；空文本不提交。
5. 编辑：预览内双击就地编辑（contenteditable），支持输入法、选择、提交/取消；检查器文本页签编辑内容与样式。
6. 样式：字体目录、字号、字重、斜体、颜色、水平对齐、垂直对齐、行高、字距、下划线/删除线、背景（颜色/圆角/内边距/偏移）、描边、阴影。
7. 图层：文本片段复用现有 `transform`/`opacity`/`blendMode` 语义；文本轨与视频覆盖轨共同参与可视图层顺序；文本轨隐藏时预览与导出都不绘制。
8. 渲染：文本布局、自动换行、字体加载、背景/描边/阴影绘制集中到共享模块；预览与导出共用同一文本布局结果与绘制代码。
9. 检查器：新增「文本」页签；选中文本片段时默认打开该页；变换/混合页签沿用现有实现；选区样式与块级样式有明确的混合值显示。
10. 无障碍与 i18n：所有新控件有可访问名称与中英文案；键盘可完成添加、编辑、样式调整与删除。
11. 测试：模型/迁移/操作/布局/渲染/检查器/i18n 单测；预览与导出文本像素一致性检查；浏览器走查。

### 非目标（本 Spec 不实现）

1. 画布 `TextNode` / Tiptap 富文本与时间线文本的双向同步或引用。
2. 字幕（SRT/ASS 导入导出）、语音转写、字幕批量替换与字幕轨。
3. OpenReel 式逐字符/逐词动画、TitleEngine 的完整动画预设、3D 文本、主体遮挡（behind-subject）、蒙版与特效栈。
4. 通用关键帧动画系统、文本循环动画、路径文字、竖排/RTL 排版、文本框自定义宽度与自动缩放。
5. 文本作为音频源、变速/retime、音量/静音；文本轨不产生音频事件。
6. 文本模板库、字体上传、运行期字体目录/管理 UI、外部网络字体运行时加载。

> 上述非目标不是永久排除；其中字幕、文本动画、3D/主体遮挡各自需要独立 Spec 与验收口径，避免把多个业务能力塞进同一份契约。

## 数据契约（v9）

### 1. 版本与迁移

1. `TIMELINE_SCHEMA_VERSION = 9`。v9 文档新增可选 `kind: "text"` 轨道；不新增全局必填字段。
2. v8→v9：仅把 `schemaVersion` 改为 9，既有 `sources`、视频/音频轨道与片段逐字段保持不变。
3. 迁移链：v6→v7→v8→v9、v7→v8→v9、v8→v9；v5 及更早整包拒绝。
4. 画布层剪贴板：画布复制/粘贴时间线节点沿用 `specs/canvas/canvas-clipboard.md`；v8 及更早载荷中的时间线文档按现有迁移链升级。本 Spec 不实现片段级剪贴板。
5. 服务端数据库无结构变更：时间线文档仍保存在画布节点 JSON 内；迁移在解析入口完成。

### 2. 轨道

```ts
type TimelineTextTrack = {
  id: string;
  name?: string;
  kind: "text";
  hidden: boolean;
  clips: TimelineTextClip[];
};
```

1. 文本轨只有 `hidden`，没有 `volume`/`muted`/`role`；不得被音频调度或混音读取。
2. `data.tracks` 中可视轨（video + text）的顺序即合成绘制顺序（底 → 顶）；音频轨不参与绘制顺序。主视频轨固定为可视堆栈最底层，文本轨属于覆盖层，排在主轨之上。视频覆盖轨与文本轨共用同一个可视覆盖层，按 `data.tracks` 顺序交错排列，文本轨不强制位于最上层。
3. UI 行顺序沿用现有约定：覆盖轨逆序显示在主轨上方，文本轨与视频覆盖轨一起排序；主轨固定在可视区底部，音频轨随后。文本轨可在覆盖层内与视频覆盖轨交错，但不得拖到主轨下方或音频区。
4. 同一时间点可存在多条文本轨的片段；同一条文本轨内片段不得重叠。
5. 隐藏文本轨不参与预览、导出、缩略图/覆盖层命中与图层选择；仍保留在时间线 UI 中，可再次显示。
6. 新建文本轨的位置：点击添加默认文本触发的自动建轨默认插入可视覆盖层顶部（数组末尾，绘制在最上层）；拖放添加或移动文本片段时按 10.24 第五次修订在悬停位置新建文本轨，可位于覆盖层任意层级（含视频覆盖轨之间、紧贴主轨上方）。文本轨不强制位于最上层；用户也可通过检查器上移/下移调整层级。删除轨道时其片段随轨道删除，需走现有确认/撤销语义。

### 3. 文本片段

```ts
type TimelineTextClip = {
  id: string;
  start: number;      // 时间线起点（秒，tick 对齐）
  duration: number;   // 时间线时长（秒，tick 对齐，>= 1 个项目帧）
  text: string;       // LF 换行；无尾随换行；由规范化函数维护
  style: TimelineTextStyle;
  ranges?: TimelineTextRangeStyle[]; // 选区级覆盖，归一化后存储；缺省等价空数组
  transform: TimelineClipTransform;
  opacity: number;
  blendMode: TimelineBlendMode;
};
```

1. 文本片段没有 `sourceId`、`in`/`out`、`volume`、`retime`；不得携带这些字段。解析器遇到多余字段按现有严格规则拒绝。
2. `start` 与 `duration` 必须是 tick 整数倍；`duration >= 1 个项目帧`。文本片段最大时长不设产品上限，受合成总时长自然增长影响。
3. 文本片段是可视片段：`transform` 默认 `DEFAULT_TIMELINE_CLIP_TRANSFORM`，`opacity` 默认 1，`blendMode` 默认 `normal`；约束与现有可视片段一致。
4. `text` 采用 Unicode 字符串；存储前统一 `\r\n`/`\r` → `\n`、NBSP → 空格；去掉尾部换行；空字符串或仅空白不允许提交。
5. 片段身份仍使用 `trackId + clipId`；文本片段 id 在全文档唯一。

### 4. 块级样式

```ts
type TimelineTextStyle = {
  fontFamily: string;        // 字体目录 token，不是原始 CSS family
  fontSize: number;          // 文档像素，基于文档 height
  fontWeight: number;        // 100–900，步长 100
  fontStyle: "normal" | "italic";
  color: string;             // #rrggbb / #rrggbbaa
  textAlign: "left" | "center" | "right" | "justify";
  verticalAlign: "top" | "middle" | "bottom";
  lineHeight: number;        // 倍数
  letterSpacing: number;     // 文档像素
  textDecoration: "none" | "underline" | "line-through";
  backgroundColor: string;   // "transparent" / #rrggbb / #rrggbbaa
  backgroundPaddingX: number;
  backgroundPaddingY: number;
  backgroundRadius: number;
  backgroundOffsetX: number;
  backgroundOffsetY: number;
  strokeColor: string;
  strokeWidth: number;       // 0 = 不描边
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
};
```

约束：

1. `fontFamily` 必须命中项目字体目录的 token（首版 40 个，12 中文 + 28 非中文，清单见业务规则第 5 节）；解析器拒绝未知 token，不做原始 CSS 注入。字体文件随应用同源发布，运行时不访问网络字体。
2. `fontSize` 范围 `[8, 1024]` 文档像素；新建文本默认取 `clamp(round(文档 height × 0.08), 8, 1024)`。
3. `fontWeight` 仅接受 100–900 的整百值；`fontStyle` 仅 normal/italic。
4. `lineHeight` 范围 `[0.5, 5]`；`letterSpacing` 范围 `[-100, 100]` 文档像素；`textDecoration` 仅三值。
5. 颜色使用项目统一颜色校验（`#rgb` 归一化为 `#rrggbb`，`#rrggbbaa` 允许）；`backgroundColor` 额外允许 `transparent`。
6. 背景内边距/圆角/偏移非负/有界：`paddingX/Y ∈ [0, 500]`、`radius ∈ [0, 500]`、`offsetX/Y ∈ [-10000, 10000]`；启用背景时绘制在每行文本下方，不合并跨行。
7. `strokeWidth ∈ [0, 64]`；阴影 blur `[0, 500]`、offset `[-10000, 10000]`；颜色格式同文本颜色。
8. 默认样式：`inter`（非中文无衬线默认字体）、字号按第 4 节第 2 条计算、`fontWeight=400`、`fontStyle=normal`、颜色 `#ffffff`、`textAlign=center`、`verticalAlign=middle`、`lineHeight=1.2`、`letterSpacing=0`、`textDecoration=none`、背景透明、无描边、无阴影。

### 5. 选区级样式

```ts
type TimelineTextRangeStyle = {
  start: number; // UTF-16 码元起点，含
  end: number;   // UTF-16 码元终点，不含；end > start
  style: Partial<TimelineTextStyle>;
};
```

1. 偏移以 JavaScript string 的 UTF-16 码元计，与浏览器 Selection/textarea 的 `selectionStart/End` 一致；归一化时不得落在代理对中间（向内收或扩展到码点边界），并记录警告而非静默改字。
2. `ranges` 按 `start` 升序、互不重叠；相邻且样式完全相同的区间合并；空区间删除；与块级样式完全相同的覆盖删除。解析器拒绝越界、重叠或空区间。
3. 未在覆盖中出现的字段继承块级样式；`fontFamily` 可在覆盖中出现，但必须命中字体目录。
4. 文本编辑改变长度后，按以下规则调整区间：插入点位于区间内部时区间扩展；插入点位于区间边界时按「继承左侧样式」处理；删除跨越区间边界时裁剪/合并；删除全部选中样式后区间删除。该规则在操作层实现并有单测。
5. 选区级样式只影响文本字形/颜色/背景/描边/阴影等样式字段，不改变片段的 `transform`/`opacity`/`blendMode`。

### 6. 规范化与序列化

1. 保存前对 `text`、`ranges`、样式做规范化；规范化必须是幂等的。
2. `ranges` 归一化后写入文档；空数组与缺省等价，序列化时省略以减小体积（解析器接受缺省）。
3. 不允许未使用的 `animation`、`caption`、`styleOverrides` 等预留字段；新增能力必须升版本并写入对应 Spec。

## 业务规则

### 1. 添加与放置

1. 素材面板左侧使用与检查器一致的竖向页签：上「媒体」、下「文本」，图标在上、文字在下。「媒体」内部保留「已导入 / 画布资产」二级页签；「文本」提供「默认文本」条目，点击在播放头处添加，拖动按 `specs/canvas/timeline/canvas-timeline-node.md` 10.24 第五次修订「可视覆盖层定位插入」解析目标文本轨或新建文本轨的位置与起点。文本片段添加时若无文本轨会自动建轨，因此不提供独立的「新建文本轨」入口。不得从视频/音频素材页签添加文本。
2. 默认时长为 5 秒（按项目帧率量化到 tick），默认样式按第 4 节第 8 条；添加后选中新片段并打开检查器「文本」页签。
3. 目标轨为空或目标时间无重叠时直接插入；点击添加且没有文本轨时自动新建一条文本轨（覆盖层顶部）。点击添加且既有文本轨在目标区间已有片段时添加失败 `overlap`；拖放添加悬停同类文本轨且落点放得下时直接插入，放不下、悬停异类可视覆盖轨行、悬停主轨行或顶部热区时按 10.24 第五次修订在解析位置新建文本轨，不返回 `overlap`；同一路径也不得静默改期或挤占。
4. 文本片段不得落到视频轨或音频轨的既有轨上，视频/音频片段不得落到文本轨上；拖放悬停异类可视覆盖轨行时按 10.24 第五次修订新建同类型轨，而不是返回 `track-kind`，也不落到该既有轨。其余既有轨类型不匹配的操作路径仍返回 `track-kind`，文档不变。
5. 同一操作只产生一步历史；添加文本轨与文本片段可合并为一步。

### 2. 移动、裁剪、分割、删除

1. 移动只改 `start`，`duration`/内容/样式不变；悬停源轨自身时仍按同轨移动语义，重叠拒绝 `overlap`；跨文本轨移动只允许 text→text，悬停其他文本轨放不下、悬停视频覆盖轨行、悬停主轨行或顶部热区时按 10.24 第五次修订在解析位置新建文本轨，不返回 `overlap`。
2. 左裁固定右端：`start` 增加、`duration` 减少；右裁固定左端：`duration` 减少。最短 1 个项目帧，否则 `too-short`。文本没有源边界，不产生 `source-truncated`。时间吸附按 `specs/canvas/timeline/canvas-timeline-node.md` 10.11.2.3 2026-12-08 修订（已确认）执行：只吸附正在移动的边缘，候选排除被裁剪片段自身，Shift 临时关闭。
3. 分割点必须严格位于片段内部且落在项目帧上；分割后两段共享 `text`、`style`、`ranges`、`transform`、`opacity`、`blendMode`，左段 `duration = cut - start`，右段 `start = cut`、`duration = oldEnd - cut`；两段均满足最短帧。分割不改变文本内容。
4. 删除文本片段与删除视频/音频片段共用选区级命令、Delete/Backspace 与历史语义；删除最后一条空文本轨是否保留由现有空轨策略决定。
5. 多选移动沿用现有视觉片段规则；片段级剪切/复制/粘贴与重复不实现（与 `specs/canvas/timeline/canvas-timeline-multi-selection.md` 第 2 条一致）。
6. 文本片段不参与主轨涟漪；文本轨是绝对时间覆盖轨。

### 3. 就地编辑

1. 在预览中双击文本片段（或选中后按 Enter）打开就地编辑器；编辑器覆盖在文本块上，按当前样式渲染，打开时全选内容。
2. 键盘：Enter 提交，Shift+Enter 插入换行，Escape 取消；输入法组合期间不提交；失焦提交。空文本或仅空白不提交，保留原内容。
3. 编辑期间拦截时间线快捷键（空格、J/K/L、Delete 等），避免误触；选择变化实时发布给检查器，用于选区级样式。
4. 提交时只产生一步历史；取消不写文档；连续输入不按字符记历史。
5. 播放、导出、裁剪/变换手势期间禁止进入就地编辑；正在编辑时开始播放/导出按取消处理并提示？——按现有只读门控，先提交或取消，具体交互在实现阶段按检查器门控统一。

### 4. 检查器

1. 文本片段页签顺序为「文本 / 变换 / 混合」；默认「文本」。音频/视频片段页签不变。
2. 「文本」页签字段：内容（多行文本）、字体、字号、字重、斜体、颜色、水平对齐、垂直对齐、行高、字距、装饰线、背景开关与颜色/圆角/内边距/偏移、描边、阴影。
3. 有选区时：字段显示选区混合值（不同值显示混合态），修改写入选区覆盖；无选区时修改块级样式。选区跨多个样式区间时，写入后按第 5 节第 2 条归一化。
4. 内容字段与就地编辑器共用同一规范化/提交函数；内容变更后按第 5 节第 4 条调整 ranges，超出范围的样式丢弃。
5. 播放、导出、预览变换手势、轨道隐藏等只读门控沿用现有检查器规则；文本页签不得绕过。
6. 一次字段提交一步历史；字段编辑中的草稿不写文档、不触发布局重排；失焦/Enter 提交，Escape 取消。

### 5. 字体

#### 5.1 字体目录（40 个）

字体目录是 `fontFamily` 的唯一白名单。首版 40 个 token，中文优先：

- 中文黑体/无衬线（3）：`noto-sans-sc`（思源黑体）、`wdxl-lubrifont-sc`（WDXL Lubrifont SC）、`smiley-sans`（得意黑）
- 中文宋体/衬线（2）：`noto-serif-sc`（思源宋体）、`zcool-xiaowei`（站酷小薇）
- 中文手写/楷体（5）：`lxgw-wenkai`（霞鹜文楷）、`ma-shan-zheng`（马善政毛笔楷书）、`zhi-mang-xing`（志莽行书）、`long-cang`（龙藏体）、`liu-jian-mao-cao`（刘建毛草）
- 中文展示（2）：`zcool-kuaile`（站酷快乐体）、`zcool-qingke-huangyou`（站酷庆科黄油体）
- 无衬线（9）：`inter`（Inter）、`dm-sans`（DM Sans）、`montserrat`（Montserrat）、`poppins`（Poppins）、`lato`（Lato）、`roboto`（Roboto）、`open-sans`（Open Sans）、`work-sans`（Work Sans）、`space-grotesk`（Space Grotesk）
- 衬线（6）：`playfair-display`（Playfair Display）、`lora`（Lora）、`merriweather`（Merriweather）、`dm-serif-display`（DM Serif Display）、`fraunces`（Fraunces）、`abril-fatface`（Abril Fatface）
- 展示（6）：`bebas-neue`（Bebas Neue）、`anton`（Anton）、`oswald`（Oswald）、`archivo-black`（Archivo Black）、`alfa-slab-one`（Alfa Slab One）、`staatliches`（Staatliches）
- 手写（4）：`caveat`（Caveat）、`dancing-script`（Dancing Script）、`pacifico`（Pacifico）、`lobster`（Lobster）
- 等宽（3）：`jetbrains-mono`（JetBrains Mono）、`roboto-mono`（Roboto Mono）、`space-mono`（Space Mono）

合计 12 个中文 + 28 个非中文 = 40 个 token；全部为 SIL OFL-1.1（2026-12-08 已逐项核验，见 §5.3 与 `FONT_LICENSES.md`）。选择器先展示「中文」分组，中文内部按黑体/宋体/手写/展示排序；非中文按无衬线/衬线/展示/手写/等宽分组。中文标签在 zh-CN 使用中文名称（如「思源黑体」），en-US 至少保留可识别的英文名或中英并列，不得只显示内部 token。

授权核验排除（2026-12-08）：`alibaba-puhuiti`、`harmonyos-sans`、`misans`、`opposans`、`dingtalk-jinbuti` 的许可证不允许自托管与子集化，不得加入目录：阿里巴巴普惠体官方声明禁止上传/转载及修改/转换；HarmonyOS Sans 仅允许未修改副本随软件再分发并禁止修改；MiSans 官方许可禁止改编/二次开发及再分发字体文件；OPPOSans 禁止改编/二次开发及提供其他下载渠道；钉钉进步体仅限指定官方渠道。若取得版权方书面许可，须先更新本 Spec 与许可证清单。

含 Reserved Font Name 的字体不得以原名称发布自行修改或子集化的版本，除非许可证给出额外许可。本期 `smiley-sans` 使用官方发布的 WOFF2（与 Fontsource 包内文件一致），`lxgw-wenkai` 使用官方 OFL 附加许可明确允许的 Web 子集化；其余字体使用 Fontsource 已发布文件，不自行改名或再子集化。

每个条目至少声明：token、字体族名、可加载字重与样式、类别（`chinese-sans` / `chinese-serif` / `chinese-handwriting` / `chinese-display` / `sans-serif` / `serif` / `display` / `handwriting` / `monospace`）、回退栈、许可证与来源。许可证与来源必须逐项核验并写入清单；未核验或不允许再分发的字体不得进入目录。可变字体优先；非可变字体只提供其真实存在的字重。CJK 字体体积大，新增中文族必须单独评估体积与 unicode-range 分片；优先使用 Fontsource 的 CJK 分片包，非 Fontsource 字体在构建期完成子集化，不得直接发布完整 TTF。

#### 5.2 加载与回退

1. 字体文件随应用同源发布（仓库静态资源或构建产物），不访问外部网络字体；按需加载，只加载文档实际使用的字体族/字重，不得在首屏无条件加载全部目录。字体选择器的可见行预览是唯一例外，见第 8 条。
2. 新建文本或首次渲染某字体时，必须等待 `FontFace` / `document.fonts.load` 成功；加载失败则使用目录声明的回退字体并在预览/导出中保持一致，同时记录一次 `timeline.textFontFallback` 诊断，不得一边用回退、一边用原字体。
3. 不得使用外部网络字体；不得允许用户输入任意 CSS family。
4. 导出前必须确保所有活动文本片段的字体已加载；否则等待或阻断导出，不能导出后才发现字体不同。
5. 字体资产在构建期确定：优先使用 Fontsource 包（含 CJK unicode-range 分片）；无 Fontsource 包的字体在构建期获取授权允许再分发的 WOFF2，CJK 先子集化并生成 unicode-range 分片，落到同源静态目录；构建产物必须自包含，不得在运行时从 Google Fonts/CDN 拉取。
6. 构建期必须校验清单与资产一致：每个 token 至少有一个可加载 face，声明的每个字重/样式都存在，字体文件同源且可访问；校验失败阻断构建。
7. 字体资产与许可证必须一致：只允许对许可证明确允许子集化或格式转换的字体做构建期处理；含 Reserved Font Name 的字体不得以原名称发布修改/子集化版本，除非许可证给出额外许可。优先使用 Fontsource 或版权方已发布文件；`smiley-sans` 使用官方 WOFF2，`lxgw-wenkai` 使用官方 OFL 附加许可允许的 Web 子集化。
8. 字体选择器允许按可见行加载预览字体：只对滚动视口内（含少量预取边距）的选项注入对应字体 CSS 并等待样本文本字形就绪，不得在打开选择器时一次加载全部目录；样本在就绪前不显示目标字体，就绪后揭示，避免先回退再跳变。预览加载复用同源字体资产，不新增网络字体或图片资产；预览失败不得记录 `timeline.textFontFallback`、不得提升字体 generation、不得使文档布局/位图缓存失效，只保持该行样本不显示。预览不改变文档字体请求与导出前就绪规则。

#### 5.3 目录扩展与维护

1. 维护主体：字体目录只由开发者维护；用户只能选择目录内字体，不能上传、新增、删除或替换字体。本 Spec 不实现用户上传、运行期字体目录、管理端字体库或外部网络字体。
2. 新增字体步骤（构建期发布）：
   1. 先核验许可证允许自托管、子集化/格式转换与再分发；含 Reserved Font Name 的字体不得以原名称发布修改版本，除非许可证给出额外许可。优先使用 Fontsource 包；无包时在构建期获取授权允许再分发的 WOFF2，CJK 先子集化并生成 unicode-range 分片；
   2. 在字体清单增加条目：token、字体族名、字重/样式、类别、回退栈、许可证、来源；
   3. 在中英文 i18n 增加标签，并按 5.1 的分组加入选择器；
   4. 增加或更新回归测试与许可证清单（`FONT_LICENSES.md` 或等价表）；
   5. 重新构建部署；不修改文档 schema，不做数据迁移。
3. 构建期校验：token 唯一；每个条目有标签、类别、回退、许可证、来源；声明的字重/样式都有对应 face；字体资产存在且同源；字体资产字段不得出现外部 URL（许可证/来源元数据可记录外部页面地址，但不得用于运行时加载）；许可证与来源必须与 `FONT_LICENSES.md` 一致。校验失败阻断构建。
4. 目录只做加法：不得重命名、复用或删除既有 token；既有文档不受影响，不需要数据迁移。新 token 需要包含该条目的应用版本才能解析；更早版本按未知 token 拒绝（与数据契约一致）。扩展不改变 `fontFamily` 的字符串契约，也不允许写入任意 CSS family。
5. 若以后要求不发版扩展字体，另立「运行时字体清单」或「用户上传字体」Spec；不得以动态 CSS family、外部 CDN 或运行期目录绕过当前契约。当前明确不做。

### 6. 布局与渲染

1. 文本布局在**文档坐标**中计算：字号、字距、行高、背景/描边/阴影均以文档像素为单位；预览与导出按 `输出高度 / 文档高度` 统一缩放，不因预览 backing 尺寸改变换行。
2. 换行规则：
   - 先按显式 `\n` 分行；
   - 每行最大宽度为文档宽度的 90%（减去背景内边距/描边占用的安全量，具体常量在实现中固定并测试）；
   - 拉丁文本优先在空格/连字符处断行；CJK 可在字符间断行；超长不可断 token 按码点回退断行；
   - 保留显式空行；行尾空格不参与测量；不得因缩放/DPR 改变断行结果。
3. 行内混排：按 `ranges` 把一行切成样式 run，逐 run 测量；行高取该行所有 run 的最大 `fontSize × lineHeight`；各 run 按基线对齐。对齐（left/center/right/justify）在行盒内计算；justify 只拉伸空格，不拉伸 CJK 字符。
4. 块定位：`transform.positionX/Y` 是文本块锚点；`verticalAlign` 决定块相对锚点的上/中/下对齐；旋转/缩放围绕块中心（与现有可视片段变换一致）。文本超出画布的部分由合成器裁剪。
5. 绘制顺序：文本轨按 `data.tracks` 的可视顺序参与绘制；同一文本轨同一时刻最多一个片段；文本轨隐藏则整轨不绘制。文本片段的 `blendMode`/`opacity` 与现有可视片段一致。
6. 共享实现：新增 `text-layout`（纯测量/分行）与 `text-renderer`（Canvas2D 绘制）模块；预览栅格化与导出绘制必须调用同一实现。禁止预览用 DOM/CSS、导出用另一套 Canvas 绘制。
7. 性能：静态文本按「内容 + 样式 + ranges + 文档尺寸」缓存布局与位图；变换/不透明度手势只改合成参数，不重新排版；内容/样式/字体变化才失效。缓存必须有上限并在卸载/轨道删除时释放。
8. 预览：文本层作为合成图层进入现有 compositor；位图在文档分辨率下栅格化，compositor 负责缩放/旋转/透明度/混合。文本层与视频层按轨道顺序交错，不能简单地把所有文本统一盖在所有视频上。
9. 导出：导出渲染在 Canvas2D 上按同一布局结果绘制文本层，按导出 `width/height` 缩放；导出帧率、时间基、音频路径不变。文本片段终点参与合成时长计算；没有视频/音频时也可以导出纯文本时间线。
10. 字体栅格差异：同一浏览器内预览与导出应像素级一致或在既定容差内；跨浏览器允许字形抗锯齿差异，但断行、字号比例、对齐与背景几何必须一致。

### 7. 选区与命中

1. 文本片段的预览选择框由布局结果计算：文本块 + 背景/描边外扩 + transform；旋转后的包围盒用于命中与选择轮廓。
2. 预览变换覆盖层（移动/缩放/旋转/吸附）复用现有 `PreviewEditOverlay` 与手势会话；文本层不得另造一套手柄。
3. 多选时文本片段与视频/图片片段可一起移动；文本框位置/缩放/旋转写入片段 `transform`，一步历史。
4. 隐藏文本轨不参与命中；锁定/只读状态沿用现有规则。

### 8. 历史与持久化

1. 所有文本操作进入现有撤销/重做栈；拖拽/手势/字段编辑各自合并为一步。
2. 自动保存/历史语义沿用 `specs/canvas/canvas-autosave-history-semantics.md`；不新增服务端表或字段。
3. 旧 v8 文档读取时迁移为 v9，不因缺少文本轨而报错；v9 文档不得被旧版本静默读取（按现有整包拒绝策略）。

## 技术影响

| 模块 | 变更 |
| --- | --- |
| `timeline/model.ts` | schema v9；`TimelineTextTrack`/`TimelineTextClip`/样式与 ranges 类型；解析/规范化/迁移；布局联合类型；文本时长与绘制顺序 |
| `timeline/operations.ts` | 文本轨/片段增删改移裁分割、重叠检查、跨轨限制、选区样式应用、撤销合并 |
| `timeline/playback-engine/document.ts` | `visualAt` 纳入文本层（或新增文本层引用）；`layout.tracks` 的可视顺序；音频路径忽略文本 |
| `timeline/editor/preview-descriptor.ts` / `compositor` | 文本层位图与 `VideoLayer` 类似进入合成；保持轨道顺序；缓存失效 |
| `timeline/preview/*`、`editor/preview-edit/*` | 文本层调度、选择框/命中、就地编辑器、选区发布 |
| `timeline/export/render.ts` | 按同一布局绘制文本层；纯文本时间线导出；字体预加载 |
| 新增 `timeline/text/*`、构建期字体资产流水线与字体静态资源 | 40 个字体目录/清单/按需加载、构建期 vendoring/子集化/清单与许可证校验、文本布局、run 切分、绘制、缓存；字体静态资产与 `FONT_LICENSES.md` |
| `editor/TimelineTracks.tsx`、`TimelineEditor.tsx` | 文本轨行/图标/隐藏/排序/添加入口；文本片段样式与拖拽 |
| `editor/TimelineInspector.tsx` + `editor/inspector/*` | 「文本」页签、内容/样式字段、选区混合值、只读门控 |
| `TimelineSourceBin.tsx` | 媒体/文本竖向页签与默认文本条目 |
| i18n / 图标 / 测试 | 中英文案、Text 图标、模型/操作/布局/渲染/检查器/i18n 测试；预览/导出一致性用例 |

## 异常与边界

1. 文本片段 `text` 为空/仅空白：不提交；解析器拒绝空文本片段。
2. 文本长度超过上限（建议 10,000 码点或 64 KiB UTF-8，取先到者）：拒绝 `text-too-long`，不截断静默保存。
3. ranges 越界、重叠、空区间、落在代理对中间：解析失败 `ranges`；操作层归一化后仍非法则拒绝。
4. 未知字体 token：解析失败 `font`；字体加载失败：回退字体并记录诊断，不阻断预览但导出前必须稳定。
5. 文本片段超出画布：允许，合成器裁剪；选择框仍完整，导出裁剪表现一致。
6. 同轨重叠、跨类型放置、时长不足一帧：分别返回 `overlap`、`track-kind`、`too-short`；文档不变。
7. 分割点不在内部/不在项目帧：拒绝 `split`，不产生半段。
8. 文本轨隐藏时导出纯文本时间线：该轨不出现；若所有可视轨均隐藏，输出黑底（与现有空图层语义一致）。
9. 字体/文本渲染异常：记录 `timeline.textRenderError`，该帧文本不绘制并保留其余图层；不得静默回退到另一套排版。
10. 并发/异步：字体加载、布局缓存与预览帧请求按现有调度单飞；旧文本布局结果不得在内容变更后继续绘制。

## 验收标准

1. **迁移**：v8 文档打开后升级为 v9，除 `schemaVersion` 外逐字段一致；v7/v6 链式迁移；v5 及更早拒绝；画布剪贴板中的 v8/v7/v6 时间线节点迁移成功。
2. **轨道**：可新建/重命名/隐藏/排序/删除文本轨；隐藏轨在预览、导出、命中与缩略图中消失；文本轨与视频覆盖轨在同一个可视覆盖层中交错排序，绘制顺序与 `data.tracks` 一致，主轨始终最底；文本轨可通过拖放在覆盖层任意位置新建，不强制位于最上层。
3. **添加/放置**：文本面板可添加默认文本；默认 5s、当前样式、打开文本页签；无文本轨时自动建轨（覆盖层顶部）；同一文本轨重叠拒绝；拖放文本到其他文本轨且放不下、或悬停视频覆盖轨行时，在悬停位置新建文本轨；文本悬停主轨行时在覆盖层最底部新建文本轨；文本进入轨道视口顶部热区时在覆盖层最上层新建文本轨；不能落到视频/音频轨，也不能进入音频区建轨。
4. **移动/裁剪/分割/删除**：起点与时长按 tick/项目帧规则变化；同轨重叠与最短帧拒绝；分割两段内容/样式一致、ranges 不变、起点/时长正确；撤销/重做通过。
5. **块级样式**：所有字段在范围内可编辑、重置/默认值正确、非法值拒绝；字体 token 未知拒绝；背景/描边/阴影几何正确。
6. **选区级样式**：在就地编辑器中选中部分字符后应用样式，只改选中范围；混合值显示正确；文本增删后 ranges 按规则调整/合并/删除；解析器拒绝非法 ranges。
7. **就地编辑**：双击打开、全选；Enter 提交、Shift+Enter 换行、Escape 取消、输入法组合不提交、失焦提交；空文本不提交；一步历史；编辑期间时间线快捷键不误触。
8. **预览**：文本在正确时间出现/消失；换行、对齐、背景、描边、阴影、字体、变换、透明度、混合模式与轨道顺序正确；暂停/seek/播放/拖动不残留旧文本；隐藏轨不绘制；无 `timeline.textRenderError`。
9. **导出**：同一时间线/样式下，导出文本的断行、字号比例、对齐、背景/描边/阴影几何与预览一致；纯文本时间线可导出；文本终点参与时长；导出音频路径不变。
10. **字体**：40 个 token（12 中文 + 28 非中文）均随应用同源提供、离线可用；中文按黑体/宋体/手写/展示分组并使用中文标签；按需加载且只加载实际使用的字体（选择器可见行预览按 §5.2 第 8 条单独约束）；字体加载完成前不绘制错误回退；加载失败按回退规则处理并记录诊断；导出前字体就绪；选择器按可见行懒加载样本、就绪后揭示，打开时不一次加载全部目录，预览失败不产生文档诊断或缓存失效；新增字体只通过清单/静态资源扩展，既有 token 无需迁移；构建期清单/资产校验通过；授权核验通过并记录在 `FONT_LICENSES.md`，5 个排除字体（`alibaba-puhuiti`、`harmonyos-sans`、`misans`、`opposans`、`dingtalk-jinbuti`）不得出现。
11. **检查器**：文本页签仅文本片段显示；字段范围/步长/默认/重置/混合值/只读门控/错误提示正确；中英文案与可访问名称齐全。
12. **多选/手势**：文本片段可与视频片段一起选择、移动；变换手柄/吸附/撤销与现有行为一致；文本选择框随布局与变换正确。
13. **自动化**：web Vitest（模型/操作/迁移/布局/渲染/检查器/i18n）、`tsc`、ESLint、root Vitest 通过；新增文本布局/分区/ranges 回归测试。
14. **浏览器走查**：在 dev 环境完成添加、移动、裁剪、分割、就地编辑、选区样式、中文字体切换与分组、背景/描边/阴影、隐藏轨、预览播放/seek、720p 导出与撤销恢复；记录步骤与证据。

## 轨道逻辑修订（2026-12-08，已确认）

> 用户讨论与 OpenCut 对齐轨道逻辑时指出：文本轨不一定非要在最上面，文本轨也应像视频轨、音频轨一样可以分轨。已核对 OpenCut classic（`cf5e79e`）的 `getDefaultInsertIndexForTrack`、`resolveTrackPlacement` 与 `computeDropTarget`：覆盖层是统一轨道栈，悬停兼容轨且落点放得下时落到该轨，否则在悬停位置插入同类型新轨；文本轨与视频覆盖轨可交错。用户随后选择「统一覆盖层」：视频/图片与文本共用一套覆盖层定位插入，音频保持现规则。方向已确认，具体条款待用户确认后实现。

1. **范围**：本文的文本轨顺序、文本轨新建位置、文本片段添加/跨轨移动与验收 2/3 按 `specs/canvas/timeline/canvas-timeline-node.md` 10.24 第五次修订「可视覆盖层定位插入」执行；文本面板「默认文本」拖动属于统一定位插入入口；音频片段/音频素材与素材箱视频/音频素材的 HTML5 拖入不在本次范围。
2. **顺序**：文本轨与视频覆盖轨共用可视覆盖层（底→顶），文本轨可在覆盖层任意层级，不得落到主轨下方或音频区；主轨固定最底。
3. **新建/移动**：悬停同类文本轨且放得下→落到该轨；悬停同类文本轨放不下、或悬停视频覆盖轨行→在悬停行上/下半区（异类行优先按拖动纵向方向）插入新文本轨；文本悬停主轨行→覆盖层最底部（主轨上方）新建文本轨；顶部 12/20px 热区→覆盖层最上层新建文本轨；悬停源轨自身重叠仍拒绝。新轨目标只画覆盖层边界插入线，浮层留在源轨，松手一步历史完成建轨与移动，源轨变空按空轨规则删除。
4. **自动建轨**：点击添加默认文本且无文本轨时仍在覆盖层顶部自动建轨；该默认位置不代表文本轨必须在顶层，用户可通过拖放或检查器调整。
5. **不变**：文本片段数据契约、样式/字体/编辑/预览/导出、同轨重叠、tick 量化、400 片段上限与音频规则均不变；不新增轨道数量上限或错误码。
6. **状态**：用户 2026-12-08 确认「确认修订」，本修订转为「已确认」并开始实现；按 10.24 第五次修订与本文件验收 2/3 实现并更新「当前状态」。

## 确认决策（2026-12-08）

用户「确认方案」，原待确认事项按建议方案全部确认：

1. **字体目录**：首版 40 个 token（12 中文 + 28 非中文，清单见业务规则第 5 节），自托管随应用同源发布，按需加载，附许可证与跨平台回退；运行时不访问网络字体。2026-12-08 用户确认由 4 个扩展为 30 个，随后确认重排为 40 个（12 中文 + 28 非中文）；同日完成授权核验并替换 5 个不允许自托管/子集化的中文字体，最终 12 个中文字体为 Noto Sans SC、WDXL Lubrifont SC、Smiley Sans、Noto Serif SC、ZCOOL XiaoWei、ZCOOL KuaiLe、ZCOOL QingKe HuangYou、LXGW WenKai、Ma Shan Zheng、Zhi Mang Xing、Long Cang、Liu Jian Mao Cao。
2. **文本动画**：不纳入本 Spec，另立独立 Spec（块级入场/出场与逐字符错峰需要额外动画状态与逐帧栅格化）。
3. **字幕**：不纳入本 Spec，另立独立 Spec（SRT/ASS、字幕轨、批量编辑/转写）。
4. **3D 文本 / 主体遮挡**：明确排除，独立评估。
5. **文本换行宽度**：采用文档宽度 90% 自动换行，不提供文本框宽度字段；可调文本框宽度/自动缩放后续再评估。
6. **数据迁移**：保留 v8→v9 数据迁移，避免既有时间线文档失效；该迁移只升版本，不是代码兼容层。
7. **片段级剪贴板**：不纳入本 Spec（2026-12-08 用户「剪贴板不做」）。时间线片段不提供剪切/复制/粘贴/重复，与 `specs/canvas/timeline/canvas-timeline-multi-selection.md` 第 2 条一致；画布层复制时间线节点沿用 `specs/canvas/canvas-clipboard.md`，旧载荷仍按 `parseTimelineData` 迁移链升级。
8. **字体扩展方式**：目录只增不改；新增字体通过字体文件/清单/许可证随版本发布，既有 token 不变、无需数据迁移；更早版本按未知 token 拒绝。字体目录只由开发者维护，用户不能上传、新增或删除字体；不做运行期字体目录或管理 UI。若以后要求不发版扩展，另立运行时字体清单或用户上传字体 Spec（2026-12-08 用户确认 40 个字体方向，12 中文 + 28 非中文）。
9. **字体方案参考（2026-12-08）**：架构与维护流程参考 OpenReel（自托管、单一清单、构建期 vendoring、按需加载、字体加载失败/缺失处理）；中文选品与目录形态参考即梦（开发者维护的固定中文目录，中文优先，不做用户上传）；不采用 OpenCut 的运行时 Google Fonts/千款字体方案。字体总数由 30 调整为 40（12 中文 + 28 非中文），决策 1、8 同步更新。同日完成授权核验：39 个 Fontsource 包 LICENSE 均为 OFL-1.1，LXGW WenKai 官方 OFL 附加许可允许 Web 子集化；5 个原中文字体（阿里巴巴普惠体 2.0、HarmonyOS Sans、MiSans、OPPOSans、钉钉进步体）不允许自托管/子集化，已按同类别替换为 OFL 字体，排除项与替代项见 §5.1。
10. **字体选择器预览（2026-12-08）**：用户确认采用方案 B——单个 40 项 shadcn Select 列表，按滚动视口可见行懒加载目标字体；行内名称保持 UI 字体，固定宽度样本使用目标字体（中文样本 `永`，非中文样本 `Aa`）；样本在 `document.fonts.load` 就绪后才揭示，避免回退字体跳变；预览加载与文档字体加载隔离，失败不产生 `timeline.textFontFallback`、不提升 generation。不采用全量实时预览、构建期图集或自定义预览面板。

## 当前状态

- 2026-12-09 用户确认验收并指示改为「已实现」：实现代码已全部提交（514236f4…7f41ecfe 系列，工作区干净）；用户确认按现有自动化与浏览器证据验收，本文「未验证」条目保留为已知缺口，不阻塞「已实现」。
- 2026-12-08 起草本文；只读盘点当前时间线模型、预览/导出/检查器与本地 OpenCut classic、OpenReel 参考，未修改任何业务代码，未新增迁移。
- 已确认事实：当前 schema v8；时间线只有 video/audio 轨道；文本节点是画布 Tiptap 节点，不在时间线文档内；预览 compositor 只接受视频/图片位图图层；导出使用 Canvas2D；检查器页签不含文本。
- 参考事实：OpenCut classic 有独立 TextTrack/TextElement、文本参数页签、预览就地编辑、文本轨隐藏与字幕模块；OpenReel 有 TextClip/TitleEngine、选区级文本样式、就地编辑器、自动换行/背景/描边/阴影、字幕与逐字符动画能力。
- 2026-12-08 实现完成（后已全部提交）：schema v9 与 v8→v9 迁移；文本轨/片段操作、块级与选区样式、ranges、撤销合并；`timeline/text/*` 字体目录/加载/布局/栅格化/绘制；预览合成文本层与轨道顺序、选择框/命中/就地编辑/多选变换；导出计划与渲染共用排版、字体就绪与纯文本导出；检查器文本页签、素材面板媒体/文本竖向页签（无独立「新建文本轨」入口）、轨道 UI、i18n 与图标；拖拽模型由 `source-drag` 迁移为 `timeline-drag`。
- 2026-12-08 素材面板按用户要求改为左侧竖向「媒体 / 文本」页签（图标在上、文字在下，激活样式与检查器一致）；「媒体」内保留「已导入 / 画布资产」二级页签；移除「新建文本轨」入口，文本片段添加时由 `addTextClip` 自动建轨。同步更新 i18n、`TimelineSourceBin`/`TimelineEditor`、测试与模块表。
- 2026-12-08 用户决定片段级剪贴板不纳入本 Spec；实现未包含该能力，规则与验收已同步移除。画布层复制时间线节点仍沿用 `specs/canvas/canvas-clipboard.md`，旧载荷迁移由 `parseTimelineData` 覆盖。
- 2026-12-08 用户确认字体目录由 4 个扩展为 30 个，随后确认重排为 40 个（12 中文 + 28 非中文，清单见业务规则 §5.1），并确认目录只增不改、开发者维护、不做用户上传/运行期目录。
- 2026-12-08 字体授权核验完成并获用户确认「确认替换」：39 个 Fontsource 包 LICENSE 均为 OFL-1.1；LXGW WenKai 官方 OFL 附加许可允许 Web 子集化。原 5 个中文字体（`alibaba-puhuiti`、`harmonyos-sans`、`misans`、`opposans`、`dingtalk-jinbuti`）不允许自托管/子集化，替换为 `wdxl-lubrifont-sc`、`ma-shan-zheng`、`zhi-mang-xing`、`long-cang`、`liu-jian-mao-cao`；最终 12 中文 = 3 无衬线 + 2 衬线 + 5 手写 + 2 展示。
- 2026-12-08 字体方案对比结论：OpenReel 的自托管/单一清单/构建期 vendoring 适合作为工程参考，即梦的中文固定目录适合作为选品参考；OpenCut 的运行时 Google Fonts 与千款字体规模不采用（决策 9）。
- 2026-12-08 用户确认字体选择器预览方案 B（可见行懒加载 + 就绪后揭示 + shadcn Select），规则见 §5.2 第 8 条与决策 10；已实现并补充证据（见下）。
- 2026-12-08 字体选择器预览方案 B 实现（后已提交）：新增 `timeline/text/font-preview.ts`（复用 `font-assets` 注入同源 CSS，再 `document.fonts.load` 样本文本；按字体缓存，失败静默且不引用 `font-loader`，不记录 `timeline.textFontFallback`、不提升 generation）；新增 `editor/inspector/FontSelect.tsx`（shadcn Select、9 分组 40 项、触发器仅名称、列表限高 20rem、共享 IntersectionObserver 以 Radix 滚动视口为观察根并按 96px 预取、样本就绪前透明占位、就绪后显示目标字体）；`font-catalog.ts` 增加 `TimelineTextFontOption` 与 `timelineTextFontGroups()`；`TextFields.tsx` 接入选择器并保留字体切换时字重就近与斜体复位。回归测试 `font-preview.test.ts` 7 例、`FontSelect.test.tsx` 4 例覆盖样本文本、CSS 后加载、缓存、失败静默、无 IntersectionObserver 与观察根。
- 2026-12-08 修复字体菜单定位（用户反馈「不管页面多大，它都弹在这个位置」）：根因是 Radix Select 默认 `position="item-aligned"`，菜单把选中项对齐到触发器并覆盖触发器上下方，视觉上与字段脱离；改为 `position="popper"` 后菜单贴字体字段下方弹出，默认 `side="bottom"`，空间不足由 Radix 翻转到上方，页面尺寸变化时随触发器重新定位；需要固定方向时可显式传 `side`。浏览器实测（dev 项目 `mmxbgs7ni9ga8q`）：1505×1103 下触发器 bottom=265、菜单 top=269（间距 4px）、宽 280；1200×700 下触发器移动后仍保持 4px 间距；`data-align-trigger="false"`、`data-side="bottom"`。回归测试断言 popper 定位。
- 已验证（2026-12-08）：5 个字体相关测试文件 29 例通过（单 worker）；web 全量 Vitest 331 文件 3101 例通过（单 worker，307.8 s，观察根改动前）；root/web `tsc --noEmit` 通过（观察根改动后）；web ESLint 0 错误、6 个既有 `<img>` 警告。
- 已验证浏览器（2026-12-08，dev 项目 `mmxbgs7ni9ga8q`）：限高前在可见预览中打开选择器不加载全部字体，滚动视口后按行追加，累计 22 个字体 CSS 与首个分片；中文样本「永」、非中文样本「Aa」以目标字体显示；无 `timeline.textFontFallback` 与新控制台错误。
- 未验证（2026-12-08）：最终 20rem 限高与观察根改为 Radix 滚动视口后的首屏加载数量未能在可见浏览器复测——应用内预览未启用，预览页面为后台隐藏状态（`document.visibilityState=hidden`，rAF 与 IntersectionObserver 均不回调），外部 Chrome 无登录态；同一隐藏页面已确认 40 个选项挂载时字体请求为 0、列表高 320px、滚动视口 296px、6 行可见。观察根改动仅由 `FontSelect.test.tsx` 的结构断言锁定，未做真实浏览器预取行为对照。
- 2026-12-08 40 字体实现完成（后已提交）：新增 `timeline/text/font-catalog.ts`（40 token：12 中文 + 28 非中文；类别、真实字重/样式、回退栈、许可证/来源与校验；选择器分组/就近字重/样式能力助手）、`font-assets.ts`（同源 `<link>` 按需注入、去重与失败缓存）、`font-loader.ts`（先等待字体 CSS，再 `document.fonts.load` 与 `document.fonts.ready`；失败每个字体仅记录一次 `timeline.textFontFallback` 并提升 generation 使布局/位图缓存失效）；构建脚本 `web/scripts/sync-timeline-fonts.mts` 由 `predev`/`prebuild` 调用，校验目录、包版本、face、同源 WOFF2 与许可证并生成 `web/public/fonts/timeline/<token>/` 和 `web/FONT_LICENSES.md`，生成目录已在 `.gitignore` 忽略。检查器字体选择器改为 9 分组 40 项中文优先，字重只列目标字体真实字重，切换字体时就近落字重并在目标字体不支持时复位斜体；`TimelineTextFontWeight` 统一由目录导出。首次生成 1584 个文件（52.1 MiB，磁盘约 58 MB），重复执行 0 写入。
- 已验证字体浏览器行为（2026-12-08，dev 项目 `mmxbgs7ni9ga8q`）：字体选择器 9 组 40 项，中文黑体/宋体/手写/展示在前且使用中文标签；选择「思源黑体」只请求该字体 `index.css` 与文本命中的 `115–119`/`latin` unicode-range 分片（未请求全部分片）；切到 Lato 只加载 `400`/`700` face，选 `700` 后加载 `lato-latin-700-normal.woff2`；Lato 斜体加载 `lato-latin-700-italic.woff2`，切到不支持斜体的思源黑体后斜体自动复位并禁用；切到 Pacifico（仅 400）字重自动落到 400；控制台无新 `timeline.textFontFallback`（旧告警标记为 earlier page load）。
- 修复字体加载误判并补回归测试：`document.fonts.load(spec, text)` 在文本没有该字体字形时返回空数组，原实现将其当作加载失败并误报 `timeline.textFontFallback`；改为再用默认字符探测 face 是否存在，单测覆盖。
- 2026-12-08 修复混合选区行内拖动根因：`moveClips` / `moveClipsToIndex` 只接受单轨引用，文本+主轨多选整组拖动必然 `track-kind`。新增 `moveRowGroup` 与 `resolvePrimaryGroupIndex`：主轨成员按邻段中点解析插入下标后换位，非主轨成员按统一位移平移，任一轨校验失败整组零提交；回归测试覆盖混合选区、越界下标与零提交。
- 已验证（2026-12-08）：web 时间线 Vitest 77 个文件、980 个用例通过（单 worker）；web `tsc --noEmit`、变更范围 ESLint 通过；root Vitest 118 个文件、1343 个用例通过（3 个 integration 文件、14 个用例按外部依赖跳过）。
- 已验证（2026-12-08，40 字体实现后）：web 全量 Vitest 329 个文件、3090 个用例通过（单 worker，305 s）；root/web `tsc --noEmit` 通过；web ESLint 0 错误、6 个既有 `<img>` 警告；root Vitest 118 个文件、1343 个用例通过（3 个 integration 文件、14 个用例按外部依赖跳过）。
- 已验证浏览器走查（dev 项目 `mmxbgs7ni9ga8q`）：文本轨添加/移动/裁剪/分割/删除与撤销重做；就地编辑（双击、全选、Enter/Shift+Enter、Escape、失焦提交、空文本拒绝、一步历史）；块级与选区样式、字体切换、背景/描边/阴影、隐藏轨；预览播放/seek；多选预览变换（验收 12）；文本+主轨行内拖动 +24px：文本 1s→2.0417s 吸附、主轨顺序 `[dc26,3897,2c4b,0bb3]` 且 reflow 为 0/2.04/4.04/9.04，单步撤销与重做整体还原。
- 已验证 720p 导出：输出节点 `v-T3jz47bM0YWQE`（1280×720、11.04s、3,099,227 B）；此前同项目导出 `v-2DeSBgAoJz1Js` 经 ffprobe 为 1280×720 h264 24fps+aac、11.07s，3s 帧含「失焦提交」、6s 帧不含。
- 已验证导出字体就绪（2026-12-08）：刷新页面后（未预览文本片段）直接对含「思源黑体」文本片段的时间线执行 720p 导出，导出开始即注入 `noto-sans-sc`、`noto-serif-sc` 的 `index.css` 并加载命中的 unicode-range 分片；输出节点「未命名时间线 导出」1280×720 已生成；无 `timeline.textFontFallback` / `timeline.textRenderError`。
- 未验证：40 个字体未逐一在浏览器/导出中渲染对照（已抽样 Inter、思源黑体、思源宋体、Lato、Pacifico、站酷快乐体）；跨浏览器/GPU 的字体光栅差异；字体加载失败回退诊断的界面表现（仅有单测，未做真实网络失败注入）；文本轨与视频覆盖轨多种混合顺序下预览/导出的逐组合像素对照（两者已共用排版与绘制路径，但未穷举组合）；`next build` 整包构建未执行（dev server 占用构建目录，构建期字体流水线已通过 `predev` 同一脚本验证）。
- 2026-12-08 文本/音频轨高度与配色对齐（用户「文本的轨道高度改一下吧，参考下opencut，颜色参考下openreel」，随后「音频轨道高度也对齐一下opencut吧」）：新增按轨道类型计算的几何——`timelineTrackHeight`（文本 25px、音频 50px、视频 64px）、`timelineTrackRowHeight`（片段高 + 6px 间距）、`timelineTrackTop` / `timelineClipTop`（按前序轨道累加行盒高，替换行下标 × 固定行盒高）；`autoTimelineHeight` 与 `useTimelineLayout` 改按轨道类型数组推导。`TimelineTracks` 的轨道行、轨道头、片段顶、浮动拖动、选中裁剪把手与新建轨插入线全部改用按类型高度：文本轨行盒 31px、片段 25px，音频轨行盒 56px、片段 50px（名称条 20px + 波形/音量区 30px），轨道头在文本轨使用 24px `icon-xs` 按钮，避免 32px 的 `icon-sm` 溢出 31px 行盒。文本片段配色取 OpenReel 编辑器文本片段：底色 `#5a3fa0`、边框 `#7a5cc4`（悬停 `rgb(216 180 254 / 0.7)`）、文字 `#f2eeff`、4px 圆角；新增固定令牌 `--timeline-text` / `--timeline-text-border` / `--timeline-text-border-hover` / `--timeline-text-foreground`，不随明暗主题变化；选中/无效态仍为 `border-primary` / `border-destructive`。回归测试覆盖文本轨 25px/31px、文本行之后的视频片段顶 34px、文本片段配色类、文本裁剪把手 25px、文本轨头按钮 24px、音频轨 50px/56px（音量区 top 20px/height 30px）与自动高度；`geometry.test.ts` 42 例、`use-timeline-layout.test.ts` 3 例、`TimelineTracks.test.tsx` 169 例、6 个 TimelineEditor 测试 18 例通过（单 worker），web `tsc --noEmit` 与变更文件 ESLint 通过。未验证：真实浏览器中的最终视觉与明暗主题对照（应用内预览不可见、外部 Chrome 无登录态），需用户走查确认。
- 2026-12-08 轨道逻辑修订（已实现）：用户选择「统一覆盖层」并确认「确认修订」，本文与 `specs/canvas/timeline/canvas-timeline-node.md` 10.24 第五次修订、`specs/canvas/timeline/canvas-timeline-model-revision.md` §3、`specs/canvas/timeline/canvas-timeline-multi-selection.md` G6 同步放行实现；文本轨不再固定最上层，支持通过拖放在覆盖层任意位置新建文本轨并与视频覆盖轨交错；音频与素材箱拖入范围见修订第 1 条。
- 状态：已实现（2026-12-09 用户确认验收并指示改为「已实现」；2026-12-08 轨道逻辑修订「统一覆盖层定位插入」实现已随 7f41ecfe 提交；原 2026-12-08 已确认方案与既有实现不变；「已确认」/「已实现」只能由用户设置）。
- 2026-12-08 轨道逻辑修订「统一覆盖层」实现完成（已随 7f41ecfe 提交；2026-12-09 用户确认验收，状态改为「已实现」）：文本轨不再固定在最上层，文本片段与视频覆盖片段按插入位置共享有序覆盖层，顺序以 `specs/canvas/timeline/canvas-timeline-node.md` 10.24.3 为权威；文本片段拖到主轨行时在覆盖层底部新建文本轨，拖到顶部热区时在最上层新建文本轨，拖到同类文本轨按插入半区换位、放不下则按方向新建文本轨，拖到异类可视覆盖轨按纵向方向新建文本轨；文本面板 HTML5 拖动与指针拖动共用该解析。`addTextClip` 仍自动建轨（业务规则 1.3 不变）；文本轨可位于覆盖层任意位置（1.4/2.1 按修订生效）。自动化与浏览器证据见 `specs/canvas/timeline/canvas-timeline-node.md`「当前状态」2026-12-08 条目（timeline 82 文件 / 1024 用例、web 全量 331 文件 / 3116 用例、文本片段拖主轨 `31px` 与顶部热区 `0px` 插入线走查）；未覆盖项同该条目，另文本面板 HTML5 拖放、松手提交与同类满轨转新轨未做真实浏览器走查。
