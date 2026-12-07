# Canvas Timeline Inspector OpenCut Alignment（时间线右侧属性面板对齐）

状态：已确认（2026-12-06 起草；同日用户确认按推荐方案实现：保留音量滑杆、片段信息独立页签、轨道单一页签、启用拖拽数值与重置、移除标题栏。目标是把时间线编辑器右侧检查器重构为 OpenCut classic 式属性面板：竖向图标页签 + 分区字段 + 可拖拽数值输入；只对齐现有能力范围内的结构与交互，不新增动画、文本、变速、蒙版、特效等数据能力。）

## 目标

1. 将右侧检查器从当前扁平表单重构为 OpenCut classic 式属性面板：竖向图标页签、按对象类型区分页签、内容区按分区展示字段。
2. 对齐数值字段的交互：左侧短标签作为拖拽手柄（拖动连续调值，松手一次提交），非默认值显示重置按钮，支持步进、范围钳制与失焦提交。
3. 保留现有业务能力与规则：片段视觉变换/不透明度、片段与轨道音量/静音、原声分离/恢复、轨道名与图层顺序、片段时间信息、播放/导出时只读、单步历史与预览提交语义。
4. 改善空态、多选态与轨道选中态的呈现，使面板在无选区、多选、片段、轨道四种上下文下都有一致的结构与可访问性。

## 范围

- `web/src/features/canvas/timeline/editor/TimelineInspector.tsx`：面板外壳、页签、分区、字段布局与状态。
- `web/src/components/ui/number-input.tsx`：在现有通用数字输入上增加可选的拖拽手柄、拖动回调、重置与默认值展示；保持现有调用方兼容。
- 相关 i18n（`zh-CN` / `en-US`）与测试（`TimelineInspector.test.tsx`、`NumberInput.test.tsx`，必要时新增测试）。
- 仅暂停态时间线编辑器的检查器 UI；不改变编辑器其他面板、预览画布、轨道区与工具栏。

## 非目标

- 不实现关键帧/动画、文本/贴纸/图形/特效元素、变速、蒙版、色彩调整等 OpenCut 能力；这些需要数据模型与渲染管线另行立项。
- 混合模式（blend mode）的完整业务能力不在本次检查器 UI 对齐的范围内：OpenCut 的 blendMode 已静态核实为端到端可用；本项目扩展由独立 Spec `specs/canvas-timeline-blend-mode.md` 承接（状态「已实现」，2026-12-07），覆盖数据模型、预览合成与导出。
- 不修改时间线文档模型、schema、操作函数、导出、预览合成、音频排程、服务端与持久化。
- 不改变检查器面板宽度与折叠规则：仍为默认 280px、240–360px、常驻挂载、无折叠按钮（`canvas-timeline-node.md` 10.8.6）。
- 不改变预览手势、键盘快捷键、工具栏或轨道区交互。
- 不复刻 OpenCut 的品牌、配色或图标；只对齐信息结构、控件形态与交互，视觉使用本项目主题 token 与 `components/ui`。

## 现状与已验证事实（2026-12-06 只读盘点）

### OpenCut classic（`cf5e79e`）

1. 右侧 `PropertiesPanel` 无独立标题栏：无选区时整面板显示空态（图标 + 标题 + 提示）；多选时显示数量摘要；单选时左侧为 32×32 的竖向图标页签栏（`border-r`，激活页签为 secondary，Tooltip 在右侧），右侧为可滚动页签内容。
2. 页签按元素类型配置：视频为 Transform / Audio / Speed / Blending / Masks / Effects；图片为 Transform / Blending / Masks / Effects；音频为 Audio / Speed；文本为 Text / Transform / Blending。默认页签分别为 transform / transform / audio / text。
3. 每个页签内容由 `Section` + `SectionHeader`（44px、标题 14px medium、底边框）+ `SectionContent` + `SectionFields`（gap 3.5）+ `SectionField`（标签在控件上方）组成。
4. 数值字段 `NumberField` 为整行控件：左侧短标签（如 X/Y）是拖拽手柄，按住后通过 Pointer Lock 按水平位移连续调值；松开提交。非默认值显示重置按钮；输入框聚焦全选，Enter/Escape 失焦，步进与范围钳制由参数定义。
5. 音量在 OpenCut 中是 NumberField（`volume` 参数），静音是 Switch；本项目现有音量交互为 dB Slider + 静音按钮，不能直接照搬。
6. OpenCut 的属性面板只服务元素选择，不提供轨道属性视图；本项目的检查器同时承担轨道名、轨道音量/静音与图层顺序，属于既有能力。

### 本项目当前实现

1. `TimelineInspector` 根容器为 shadcn `Card`，顶部有 40px 标题栏（片段/轨道/多选/检查器），下方单一滚动区；没有页签。
2. 单选片段时依次显示：来源名称与类型、起点/入点/出点/时长、视觉变换六字段（两列网格、普通 `Input`、标签在上）、片段音量/静音（Slider + 图标按钮）、原声分离/恢复。
3. 单选轨道时显示：轨道名、轨道音量/静音、主轨提示、图层顺序；空态与多选态为文本提示。
4. 视觉字段已有实时预览、失焦/Enter 提交、Escape 取消、播放/导出只读、非法输入恢复等语义；数值单位与范围由 `specs/canvas-timeline-preview-editing.md` 第 6 节定义。
5. 现有 `components/ui/number-input.tsx` 已支持受控数值、min/max/step、精度、上下步进与后缀，但无拖拽手柄与重置按钮；已有 6 处业务调用方。
6. 现有测试覆盖视觉字段的预览/提交/取消/只读、音量滑杆、原声入口、时间显示与面板可访问性；重构必须保持这些业务行为。

## 业务规则

### 1. 面板外壳与页签

1. 检查器根容器仍为 `Card`，保持 10.8.6 的宽度、常驻挂载与无折叠规则；移除顶部 40px 标题栏，改为「竖向页签栏 + 内容区」两栏结构。
2. 页签栏位于内容区左侧，宽 40px，右侧 1px 分隔线；页签按钮 32×32，图标居中，激活态使用 `secondary` 视觉，未激活为 ghost；每个按钮必须有 `aria-label` 与右侧 Tooltip，键盘可聚焦。
3. 页签使用 `components/ui/tabs` 的垂直方向语义（`orientation="vertical"`，`role="tablist"` / `role="tab"` / `role="tabpanel"`），方向键在页签间移动；不得用纯 div 模拟页签状态。
4. 内容区独立滚动，切换页签不滚动整面板；页签切换不改变选区、播放头、播放状态或文档。
5. 当前页签按对象类型记忆：视频/图片/音频/轨道各自记住最近一次页签，只存在于本次编辑器挂载，关闭/重开恢复各类型默认页签；不写入文档、历史、剪贴板或浏览器存储。
6. 类型切换后若记忆页签不属于新类型，回退到该类型默认页签；不得渲染不存在的页签内容。

### 2. 上下文与页签集合

1. 无选区：整面板显示空态，包含图标、标题与一行提示；不再显示空标题栏。
2. 多选：显示「已选 N 个片段」与既有说明，不显示页签与可编辑字段；行为与现有检查器一致。
3. 单选视频片段：页签为「变换」（默认）、「混合」、「音频」、「信息」。
4. 单选图片片段：页签为「变换」（默认）、「混合」、「信息」；不显示音频页签。
5. 单选音频片段（含音频轨上的视频源片段）：页签为「音频」（默认）、「信息」；不显示变换/混合页签。
6. 单选轨道（未选中片段）：页签为「轨道」（默认，唯一页签）；保留轨道名、轨道音量/静音、主轨提示与图层顺序。
7. 「变换」页只包含位置 X/Y、缩放 X/Y、旋转；「混合」页只包含不透明度；「音频」页包含片段音量/静音和视频片段的原声分离/恢复；「信息」页包含现有来源名称、类型、起点、入点、出点、时长，并沿用图片片段不显示入点/出点的既有规则；「轨道」页保持现有轨道能力。不得在多个页签重复同一字段。

### 3. 分区与字段布局

1. 每个页签由一个或多个 `InspectorSection` 组成：标题 14px medium、行高 44px、底边框；字段区与标题之间使用统一内边距；页签内边距与 OpenCut 对齐但使用本项目间距 token。
2. 字段采用「标签在上、控件在下」的整行布局；变换字段不再使用两列网格。同页签字段间距统一（推荐 14px，与 OpenCut gap 3.5 对齐）。
3. 字段标签使用 `text-xs`/`text-[13px]` 的 muted 色；控件占满内容宽；只读/禁用态保留可读对比度。
4. 页签内容滚动条沿用 `.scrollbar-ui`；内容区不得出现横向滚动。
5. 空态、多选态与页签内容共用同一内容区内边距；空态垂直居中。

### 4. 数值字段与提交语义

1. 变换与不透明度使用扩展后的 `NumberInput`（或由其组合出的 `NumberField`）：左侧短标签作为拖拽手柄，整行控件带边框；支持 X/Y/SX/SY/°/％ 短标签。
2. 拖动：按下手柄开始 scrub；指针水平位移按字段灵敏度换算数值，按 step 吸附并钳制 min/max；拖动期间只更新预览与本地显示，不写历史；松开时若有变化提交一步历史。Pointer Lock 不可用时退回 pointer capture + 位移累计，不因浏览器差异失效。
3. 输入：聚焦全选；键入合法值实时预览；Enter 或失焦提交一步历史；Escape 取消并恢复文档值；非法/越界输入按现有规则恢复文档值并取消瞬态；空串视为非法。
4. 重置：字段值不等于默认值时显示重置按钮（带 `aria-label`），点击恢复默认值并提交一步历史；默认值：位置 0、缩放 1、旋转 0、不透明度 1。
5. 播放、导出或预览手势期间，视觉字段禁用并显示现有只读说明；禁用期间不得开始 scrub 或提交。若播放/导出在 scrub 或草稿编辑中途开始，立即取消本次编辑、恢复文档值、不产生历史。
6. 选区变化、关闭编辑器或在途 scrub 被播放/导出打断时，未提交草稿与在途 scrub 取消并恢复文档值，不产生历史；已经通过失焦或 Enter 提交的值保留。切换页签时输入框按失焦语义先提交再切换；若页签切换由键盘触发且焦点仍在输入框，同样先提交再切换。
7. 音量、静音、原声与轨道字段沿用现有业务规则与控件（见「待确认事项」第 1 条），不得因本次重构改变 dB 换算、音量线预览、历史或导出行为。
8. 数值语义（单位、范围、缩放倍数、旋转角度、不透明度百分数、dB）继续以 `specs/canvas-timeline-preview-editing.md` 第 6 节与 `canvas-timeline-node.md` 10.30 为权威；本 Spec 只定义控件呈现与交互，不复制其正文。

### 5. 可访问性与视觉

1. 页签、拖拽手柄、重置按钮、输入框、滑杆、静音控件均需有可访问名称；图标按钮不得仅靠图标表达含义。
2. 页签使用 Tabs 语义并支持方向键；拖拽手柄支持键盘等价输入（输入框本身），不得要求必须拖动。
3. 所有颜色、边框、焦点与悬停使用主题 token；不复制 OpenCut 配色，不新增硬编码颜色。
4. 不使用原生 `title` 属性；来源名称继续通过 Tooltip 提供完整文案（`canvas-timeline-node.md` 10.19）。
5. 明暗主题下均保持字段标签、禁用态、错误态与焦点环可见；1024×768 与默认 280px 宽度下不溢出。

## 技术影响

- `TimelineInspector.tsx`：重构为页签外壳与分区组件；保留现有 props 契约与父级提交入口（`onPreviewVisual` / `onCommitVisual` / `onCancelVisual` / 音量 / 原声 / 轨道操作）；新增页签集合、活动页签记忆与上下文判定；不改变父级 `TimelineEditor.tsx` 的调用方式，除非移除标题栏需要调整容器样式。
- `components/ui/number-input.tsx`：增加可选的拖拽手柄（`leading` 或 `scrubHandle`）、`onScrub` / `onScrubEnd`、`onReset` / `isDefault` 与默认重置按钮；保留现有受控、step、precision、suffix、controls 行为。优先扩展现有组件，不新建重复数字输入组件。
- i18n：新增页签名称、空态文案、重置/拖动提示等键；中英同步，并更新 `timeline-keys` 契约测试。
- 测试：`NumberInput.test.tsx` 覆盖 scrub/重置/键盘/禁用；`TimelineInspector.test.tsx` 覆盖四种上下文、页签集合与默认/记忆、变换/混合字段提交与取消、信息/音频/轨道内容保留、播放只读、空态/多选；必要时补 Tabs 键盘与可访问性断言。
- 不改：文档模型、schema、`operations.ts`、预览引擎、导出、音频排程、服务端、持久化、面板宽度常量。

## 异常与边界

1. 来源缺失：信息页显示「素材缺失」，其余页签仍可显示；不得崩溃或显示空字段。
2. 多选包含不同片段类型：显示数量摘要，不猜测单一类型；不渲染页签。
3. 选区在编辑中被外部改变（撤销、删除、切换轨道）：取消未提交草稿与 scrub，按新选区重建页签；已提交值不受影响。
4. 播放/导出在编辑中开始：按第 4 节第 5 条取消本次编辑；不产生历史；恢复文档值。
5. Pointer Lock 被拒绝或退出：回退到 pointer capture；`pointercancel` / 窗口失焦结束 scrub 并按取消处理（恢复文档值，不提交）。
6. 非法值、NaN、空串、非有限数、越界：不预览、不提交，失焦恢复；输入框标记 `aria-invalid`。
7. 页签记忆中的类型失效：回退默认页签；不得出现空白内容区。
8. 图片片段：无音频/原声页签，不显示音量控件（沿用现有规则）。
9. 音频轨上的视频源片段：仍为音频片段，页签按音频处理，不显示变换/混合；信息页类型标注沿用「视频原声」。
10. 面板宽度拖到最小时：页签栏固定 40px，内容区仍可用；字段不横向溢出。

## 验收标准

1. **结构**：检查器无顶部标题栏；单选片段时左侧出现竖向图标页签栏，右侧内容滚动；无选区显示空态，多选显示数量摘要，轨道显示单一「轨道」页签。
2. **页签集合**：视频、图片、音频、轨道的页签集合与默认页签符合第 2 节；图片无音频页签；音频无变换/混合页签；切换类型时非法记忆页签回退默认。
3. **页签记忆**：同一编辑器会话内切换片段/轨道后，同类型页签保持；关闭重开恢复默认；页签切换不写文档、不产生历史、不改变播放头。
4. **变换/混合字段**：位置 X/Y、缩放 X/Y、旋转、不透明度按整行布局显示；拖拽手柄可连续预览并在松手提交一步历史；重置按钮恢复默认并提交；Enter/失焦提交、Escape 取消、非法输入恢复；播放/导出禁用。
5. **原有内容**：片段音量/静音、原声分离/恢复、轨道名/音量/静音/图层顺序、信息页起点/入点/出点/时长均保留，行为与当前一致；图片片段不显示音量与原声。
6. **可访问性**：页签有 `tablist`/`tab`/`tabpanel` 语义与键盘方向键；所有图标按钮有 `aria-label` 与 Tooltip；输入框有标签；无原生 `title`；明暗主题焦点可见。
7. **布局**：默认 280px 与最小 240px 宽度下无横向溢出；内容区独立滚动；1024×768 下可用；页签栏不随内容滚动。
8. **回归**：`TimelineInspector` 既有测试通过；`NumberInput` 既有测试通过；时间线相关测试、`tsc --noEmit`、变更文件 ESLint 通过；真实浏览器走查覆盖视频/图片/音频片段、轨道、空态、多选、明暗主题与播放只读。
9. **边界**：Pointer Lock 不可用时可退回 pointer capture；播放中开始、选区切换、页签切换均按第 4 节取消/提交语义执行，无幽灵提交。

## 已确认事项（2026-12-07 混合模式提案）

用户提出「混合里面，也应该对齐 OpenCut 的混合模式吧」。只读调查结论：

1. OpenCut classic `cf5e79e` 的混合页包含 `opacity` 与 `blendMode` 两个参数（视频/图片/文本/贴纸/图形；音频/特效没有混合页）；`blendMode` 有 17 个选项：normal / darken / multiply / color-burn / lighten / screen / plus-lighter / color-dodge / overlay / soft-light / hard-light / difference / exclusion / hue / saturation / color / luminosity。
2. **OpenCut 的 blendMode 是端到端可用的（2026-12-07 静态核实，HEAD `cf5e79e`）**：初次调查只搜 TypeScript 且只用 `blendMode` 精确大小写，遗漏 Rust/WASM 合成器，结论错误。完整链路为：`BLENDING_PARAM_KEYS = ["opacity", "blendMode"]`（`components/editor/panels/properties/registry.tsx:40,98-116`）→ `blendMode` select 参数（`params/registry.ts:76-94,148-154`）→ `readBlendModeFromParams()`（`rendering/index.ts:56-63,78-98`）→ `scene-builder.ts:82,99,116,138,156` → `frame-descriptor.ts:270,321` → `renderFrame(frame)`（`compositor/wasm-compositor.ts:90-91`）→ serde `FrameDescriptor`（`rust/wasm/src/compositor.rs:154-160`；`rust/crates/compositor/src/frame.rs:31-41`）→ `BlendMode` 枚举及 `shader_code()` 0–16（`rust/crates/compositor/src/blend_mode.rs:3-5,25-46`）→ uniform buffer + 独立全屏 blend pass（`rust/crates/compositor/src/compositor.rs:313-325,369-381,743-838`）→ WGSL `switch mode` 的 16 个显式分支 + normal fallback（`rust/crates/compositor/src/shaders/blend.wgsl:104-128`）及 source-over alpha 合成（`blend.wgsl:130-141`）。预览、缩略图/快照与导出共用这条 `CanvasRenderer`/`buildFrameDescriptor`/`renderFrame` 路径（`services/renderer/canvas-renderer.ts:53-74`、`core/managers/renderer-manager.ts:179-215`、`services/renderer/scene-exporter.ts:66-70,137-147`）。**限制**：这是源码静态证据；OpenCut 仓库未找到混合结果的运行时像素测试或截图。
3. 本项目当前 `TimelineVisualClip` 只有 `transform` 与 `opacity`（`model.ts:136-143`）；预览 WebGL2 backend 固定 `ONE, ONE_MINUS_SRC_ALPHA`（`compositor/backends/webgl2-backend.ts:130-132`），Canvas2D backend 只设置 `globalAlpha`（`canvas2d-backend.ts:36-52`），导出固定 `source-over`（`export/render.ts:423`）；`compositor/descriptor.ts:6-15` 的去重键、`preview-descriptor.ts`、`playback-engine/document.ts:47-51` 的结构指纹都未纳入 blendMode。
4. `parseTimelineData` 只接受 schemaVersion 5（`model.ts:828`），未知字段会重建时被丢弃（`model.ts:821-824`）；加入 blendMode 必须决定是提升 schema 版本、定义 v5 可选字段规则，还是另行迁移。AGENTS.md 要求不做无依据兼容兜底，且核心模型/渲染架构调整必须先确认。
5. 若仅新增下拉框而不改模型与渲染，会产生「可选择但预览/导出无效」的假功能，违反本 Spec 的目标与项目根因修复原则。
6. 影响面盘点显示这不是单一 UI 字段：`operations.ts` 的写入/新增/拆分、`playback-engine/*` 的结构指纹与目标、`compositor/types.ts` + 两个 backend + 去重键、`editor/preview-descriptor.ts` 与预览覆盖层、`export/render.ts`、i18n 以及对应测试都必须同步；共享映射应只定义一次，避免预览/导出分叉。

已确认方案：**单独扩展时间线 blendMode 能力**，独立 Spec [`specs/canvas-timeline-blend-mode.md`](canvas-timeline-blend-mode.md)（状态「已实现」；用户 2026-12-07 按 1A、2A、Canvas2D 基准确认，并确认验收设为「已实现」）；不在此 Spec 内直接实现。范围为可视片段（视频/图片）新增持久化 `blendMode`（默认 `normal`），覆盖模型/schema、解析校验、操作/历史/剪贴板、预览目标与描述符（含结构指纹、预览覆盖层、compositor 去重键）、Canvas2D 与 WebGL2 backend、导出绘制、检查器 select、i18n 与测试。由于本项目预览 compositor 与导出 `drawVisualLayer` 是两条独立绘制路径，先把模式数值与混合语义抽成单一共享契约，再由两端消费，避免预览/导出口径漂移；WebGL2 保持现有预乘 alpha 位图契约。schema 采用 v6 严格拒绝 v5 及更早；WebGL2 采用 shader + ping-pong 离屏纹理，`normal` 保持快速路径。此方案超出当前「检查器 UI 对齐」范围，由独立 Spec 的验收标准约束。

## 已确认决策（2026-12-06 用户确认，按推荐）

1. **音量/静音控件**：保留现有 dB Slider + 静音按钮，只移入「音频」页签；这是与 OpenCut 的有意差异，保留音量线联动的现有体验，不修改 10.30/10.8.6 的已确认音量控件规则。
2. **片段信息位置**：作为独立「信息」页签（视频/图片/音频均有），不常驻标题栏或顶部信息块；现有信息不丢失，但比 OpenCut 多一个页签。
3. **轨道视图**：使用单一「轨道」页签，保持与片段面板相同的页签外壳；OpenCut 本身没有轨道属性面板，这是本项目扩展。
4. **拖拽数值**：启用 Pointer Lock 拖拽 + 重置按钮；Pointer Lock 不可用时退回 pointer capture。
5. **标题栏移除**：完全移除当前 40px 标题栏，由页签和空态承担上下文提示。
6. **图标来源（2026-12-07 用户确认）**：变换、混合、空态图标采用 OpenCut 使用的 Hugeicons Free SVG 几何，保存为项目自有 SVG 组件并附 MIT 许可说明；音频页签保留本项目现有波形图标（用户明确要求「音频用咱们自己的」）。信息页与轨道页为本项目扩展页签，沿用现有图标，不复制 OpenCut 私有图标。

## 与现有 Spec 的关系

| 现有 Spec / 条款 | 处理 |
| --- | --- |
| `specs/canvas-timeline-node.md` 10.8.6「检查器常驻展开」 | 宽度、常驻挂载、无折叠、历史与宽度状态规则继续有效；本文只重构面板内部结构与页签，不改变宽度规则。 |
| `specs/canvas-timeline-node.md` 10.30「时间线原声分离与 dB 片段音量」 | 原声入口与 dB 音量业务规则不变；本文只调整其所在页签与呈现。 |
| `specs/canvas-timeline-node.md` 10.19「Tooltip / 原生 title 契约」 | 继续有效；本文不新增原生 `title`。 |
| `specs/canvas-timeline-preview-editing.md` 第 6 节「检查器数值编辑」 | 数值单位、范围、提交/取消/只读与历史语义继续有效；本文只定义控件形态（页签、分区、NumberInput 拖拽/重置），不复制其正文。 |
| `specs/timeline-audio-separation.md` | 原声命令与可执行判定继续有效；本文只调整入口所在页签。 |
| `specs/canvas-timeline-model-revision.md` 第 2 节 | 片段时间显示与布局派生规则不变；信息页只更换呈现位置。 |

## 当前状态

- 2026-12-06 只读盘点完成，未修改业务代码。
- 已核对 OpenCut classic `cf5e79e` 的 `PropertiesPanel`、`registry`、`ElementParamsTab`、`PropertyParamField`、`NumberField`、`Section` 结构与交互；已核对本项目 `TimelineInspector`、`NumberInput`、面板宽度常量与现有测试。
- 2026-12-06 用户确认按推荐方案实现，本文状态设为「已确认」，进入实现。
- 2026-12-07 实现完成（工作区未提交）：移除检查器顶部标题栏，改为 40px 竖向图标页签 + 滚动内容区；视频「变换/混合/音频/信息」、图片「变换/混合/信息」、音频「音频/信息」、轨道「轨道」；按类型记忆页签并在关闭重开时恢复默认。变换/混合字段接入扩展 `NumberInput`（左侧拖拽手柄、Pointer Lock/pointer capture 回退、重置、Enter/失焦提交、Escape/非法值恢复、聚焦全选、播放/导出只读）。`components/ui/tabs` 修复 Root 未透传 `orientation` 的根因，竖向页签的方向键与 aria 语义恢复。既有音量/静音、原声分离、轨道名/音量/图层顺序、信息字段行为保持不变。
- 已验证：`TimelineInspector` 32 项、`NumberInput` 15 项、时间线及 i18n 69 个文件 849 项、架构测试 9 个文件 102 项全部通过；`tsc --noEmit` 与变更文件 ESLint（`--max-warnings=0`）通过。
- 真实浏览器走查（`验收-多轨听感-20261206`，2026-12-07）：视频片段四页签、图片片段三页签、音频片段两页签与默认页签、轨道单页签及主轨提示/图层顺序、多选摘要、页签按类型记忆、播放中视觉字段只读与提示、拖动预览/松手提交、重置、非法旋转值恢复、聚焦全选、明暗主题、280/240px 宽度及 1024×768 布局均通过；页签栏固定 40px，内容区独立滚动，无横向溢出。
- 尚未验证/未覆盖：浏览器中 Pointer Lock 实际加锁路径未成功建立（自动化环境拒绝加锁），已验证 pointer capture 回退路径；加锁分支由代码审查与单测覆盖，非真实浏览器证据。空态在编辑器中因初始自动选中首轨而不可达，仅由组件测试覆盖。原声分离入口已确认存在，未在浏览器执行分离操作（既有行为测试覆盖）。
- 2026-12-07 图标追加对齐：用户确认「音频用咱们自己的，其他按推荐」；新增项目自有 SVG 组件承载 Hugeicons Free（MIT）的 `ArrowExpandIcon`、`RainDropIcon`、`Settings05Icon` 几何，附 `web/src/components/ui/icons/common/HUGEICONS-LICENSE.md`；音频页签保留项目 `WaveIcon`。未引入 Hugeicons 运行时依赖；`tsc --noEmit`、变更文件 ESLint、检查器/NumberInput/架构测试 103 项通过（浏览器视觉复核仍待进行）。
- 2026-12-07 用户提出对齐 OpenCut 混合模式；初次只读调查误判为未消费，用户指出后复查并静态核实 TS 参数 → frame descriptor → WASM serde → Rust 枚举 → GPU blend pass/WGSL 的完整链路，已修正错误结论。独立 Spec `specs/canvas-timeline-blend-mode.md` 已由用户按 1A、2A、Canvas2D 基准确认，覆盖数据模型、schema v6、预览合成与导出；其实现与验收由该 Spec 记录。**本 Spec 未因此修改业务代码或扩大实现范围**。
- 状态保持「已确认」：需用户完成验收并明确设为「已实现」。
