# Canvas Timeline Inspector OpenCut Alignment（时间线右侧属性面板对齐）

状态：已实现（2026-12-06 起草；同日用户确认按推荐方案实现：保留音量滑杆、片段信息独立页签、轨道单一页签、启用拖拽数值与重置、移除标题栏。目标是把时间线编辑器右侧检查器重构为 OpenCut classic 式属性面板：竖向图标页签 + 分区字段 + 可拖拽数值输入；只对齐现有能力范围内的结构与交互，不新增动画、文本、蒙版、特效等数据能力；片段变速能力由 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 承接，本文只定义其页签位置与呈现（2026-12-07 新增「变速」页签：视频「变换/混合/变速/音频/信息」、音频「变速/音频/信息」，字段、范围、门控与错误文案以该 Spec 规则 8 为权威）。2026-12-07 用户选择「两列 + 等比联动」修订方向，细则见「已确认修订：变换字段两列与等比联动」；用户已指示开始实现。同日追加确认：联动默认开启；联动开启时任一所处缩放轴的重置同时恢复 SX/SY；重置按钮保留在字段内（与旋转一致），检查器最小宽度由 240px 提高到 280px，保证两列数值完整可见。用户进一步选择缩放以整数百分比显示（100 = 倍数 1），显示单位规则同步回写 `canvas-timeline-preview-editing.md` §6.2。2026-12-07 用户指示「你用预览走查验证吧，没问题改为已实现」；补充浏览器走查通过后按用户明确指示将状态设为「已实现」。实现代码随本次变更提交。2026-12-09 起草「检查器分区折叠与 Accordion（2026-12-09）」修订，用户当日回复「确认修订」，修订转为「已确认」并开始实现；2026-12-09 用户确认验收并指示修订改为「已实现」，细则见「已确认修订：检查器分区折叠与 Accordion（2026-12-09）」。2026-12-11 起草「待确认修订：分组头「已修改」状态圆点（2026-12-11）」：为共享 `InspectorAccordionItem` 增加可选 `modified` 契约，供文本检查器易用性修订使用；用户回复「全部按推荐」，修订转为「已确认」并开始实现。）

## 目标

1. 将右侧检查器从当前扁平表单重构为 OpenCut classic 式属性面板：竖向图标页签、按对象类型区分页签、内容区按分区展示字段。
2. 对齐数值字段的交互：左侧短标签作为拖拽手柄（拖动连续调值，松手一次提交），非默认值显示重置按钮，支持步进、范围钳制与失焦提交。
3. 保留现有业务能力与规则：片段视觉变换/不透明度、片段音量/静音、原声分离/恢复、片段时间信息、播放/导出时只读、单步历史与预览提交语义；轨道静音/隐藏继续由轨道头按钮提供，轨道名与图层顺序的旧检查器能力按 2026-12-10 修订移除；片段变速作为新增页签接入同一外壳，能力规则见 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 8。
4. 改善空态、多选态与片段选中态的呈现，使面板在无片段选区、多选、片段三种上下文下都有一致的结构与可访问性；仅选中轨道沿用空态（2026-12-10 修订）。

## 范围

- `web/src/features/canvas/timeline/editor/TimelineInspector.tsx`：面板外壳、页签、分区、字段布局与状态。
- `web/src/components/ui/number-input.tsx`：在现有通用数字输入上增加可选的拖拽手柄、拖动回调、重置与默认值展示；保持现有调用方兼容。
- 相关 i18n（`zh-CN` / `en-US`）与测试（`TimelineInspector.test.tsx`、`NumberInput.test.tsx`，必要时新增测试）。
- 仅暂停态时间线编辑器的检查器 UI；不改变编辑器其他面板、预览画布、轨道区与工具栏。

## 非目标

- 不实现关键帧/动画、文本/贴纸/图形/特效元素、蒙版、色彩调整等 OpenCut 能力；这些需要数据模型与渲染管线另行立项。片段变速不在此列：其模型、编辑、预览/音频/导出与变速页字段由 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 定义，本文只负责页签在外壳中的位置与复用现有门控/提交流程。
- 混合模式（blend mode）的完整业务能力不在本次检查器 UI 对齐的范围内：OpenCut 的 blendMode 已静态核实为端到端可用；本项目扩展由独立 Spec `specs/canvas/timeline/canvas-timeline-blend-mode.md` 承接（状态「已实现」，2026-12-07），覆盖数据模型、预览合成与导出。
- 本 Spec 的 UI 对齐不修改时间线文档模型、schema、操作函数、导出、预览合成、音频排程、服务端与持久化；片段变速所需的 v8/schema、`setClipRetime` 与预览/音频/导出映射由 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 独立承接，不属于本文的 UI 对齐范围。
- 检查器面板宽度按用户 2026-12-07 修订执行：默认与最小 280px、最大 360px（资产栏仍为 240–360px）；常驻挂载、无折叠按钮（`canvas-timeline-node.md` 10.8.6）。
- 不改变预览手势、键盘快捷键、工具栏或轨道区交互。
- 不复刻 OpenCut 的品牌、配色或图标；只对齐信息结构、控件形态与交互，视觉使用本项目主题 token 与 `components/ui`。

## 现状与已验证事实（2026-12-06 只读盘点）

### OpenCut classic（`cf5e79e`）

1. 右侧 `PropertiesPanel` 无独立标题栏：无选区时整面板显示空态（图标 + 标题 + 提示）；多选时显示数量摘要；单选时左侧为 32×32 的竖向图标页签栏（`border-r`，激活页签为 secondary，Tooltip 在右侧），右侧为可滚动页签内容。
2. 页签按元素类型配置：视频为 Transform / Audio / Speed / Blending / Masks / Effects；图片为 Transform / Blending / Masks / Effects；音频为 Audio / Speed；文本为 Text / Transform / Blending。默认页签分别为 transform / transform / audio / text。
3. 每个页签内容由 `Section` + `SectionHeader`（44px、标题 14px medium、底边框）+ `SectionContent` + `SectionFields`（gap 3.5）+ `SectionField`（标签在控件上方）组成。
4. 数值字段 `NumberField` 为整行控件：左侧短标签（如 X/Y）是拖拽手柄，按住后通过 Pointer Lock 按水平位移连续调值；松开提交。非默认值显示重置按钮；输入框聚焦全选，Enter/Escape 失焦，步进与范围钳制由参数定义。
5. 音量在 OpenCut 中是 NumberField（`volume` 参数），静音是 Switch；本项目现有音量交互为 dB Slider + 静音按钮，不能直接照搬。
6. OpenCut 的属性面板只服务元素选择，不提供轨道属性视图；本项目检查器曾同时承担轨道名、轨道音量/静音与图层顺序，该部分已于 2026-12-10 修订移除。

### 本项目当前实现

1. `TimelineInspector` 根容器为 shadcn `Card`，顶部有 40px 标题栏（片段/多选/检查器），下方单一滚动区；没有页签；轨道上下文已按 2026-12-10 修订移除。
2. 单选片段时依次显示：来源名称与类型、起点/入点/出点/时长、视觉变换六字段（两列网格、普通 `Input`、标签在上）、片段音量/静音（Slider + 图标按钮）、原声分离/恢复。
3. 旧版单选轨道时显示轨道名、轨道音量/静音、主轨提示、图层顺序；该轨道视图已按 2026-12-10 修订移除，仅选中轨道与空选区均显示文本空态。
4. 视觉字段已有实时预览、失焦/Enter 提交、Escape 取消、播放/导出只读、非法输入恢复等语义；数值单位与范围由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` 第 6 节定义。
5. 现有 `components/ui/number-input.tsx` 已支持受控数值、min/max/step、精度、上下步进与后缀，但无拖拽手柄与重置按钮；已有 6 处业务调用方。
6. 现有测试覆盖视觉字段的预览/提交/取消/只读、音量滑杆、原声入口、时间显示与面板可访问性；重构必须保持这些业务行为。

## 业务规则

### 1. 面板外壳与页签

1. 检查器根容器仍为 `Card`，保持 10.8.6 的宽度、常驻挂载与无折叠规则；移除顶部 40px 标题栏，改为「竖向页签栏 + 内容区」两栏结构。
2. 页签栏位于内容区左侧，宽 40px，右侧 1px 分隔线；页签按钮 32×32，图标居中，激活态使用 `secondary` 视觉，未激活为 ghost；每个按钮必须有 `aria-label` 与右侧 Tooltip，键盘可聚焦。
3. 页签使用 `components/ui/tabs` 的垂直方向语义（`orientation="vertical"`，`role="tablist"` / `role="tab"` / `role="tabpanel"`），方向键在页签间移动；不得用纯 div 模拟页签状态。
4. 内容区独立滚动，切换页签不滚动整面板；页签切换不改变选区、播放头、播放状态或文档。
5. 当前页签按对象类型记忆：视频/图片/音频各自记住最近一次页签，只存在于本次编辑器挂载，关闭/重开恢复各类型默认页签；不写入文档、历史、剪贴板或浏览器存储；轨道页签已按 2026-12-10 修订移除。
6. 类型切换后若记忆页签不属于新类型，回退到该类型默认页签；不得渲染不存在的页签内容。

### 2. 上下文与页签集合

1. 无选区：整面板显示空态，包含图标、标题与一行提示；不再显示空标题栏。
2. 多选：显示「已选 N 个片段」与既有说明，不显示页签与可编辑字段；行为与现有检查器一致。
3. 单选视频片段：页签为「变换」（默认）、「混合」、「变速」、「音频」、「信息」。
4. 单选图片片段：页签为「变换」（默认）、「混合」、「信息」；不显示变速/音频页签，图片无变速入口。
5. 单选音频片段（含音频轨上的视频源片段）：页签为「变速」、「音频」（默认）、「信息」；不显示变换/混合页签。
6. 旧版单选轨道（未选中片段）：页签为「轨道」（默认，唯一页签），保留轨道名、轨道音量/静音、主轨提示与图层顺序；该轨道视图已按 2026-12-10 修订移除，无片段选区统一显示空态。
7. 「变换」页只包含位置 X/Y、缩放 X/Y、旋转；「混合」页只包含不透明度；「变速」页只包含速度字段、重置与「声音变调」开关（字段、范围、步长、两位小数、`×` 后缀、开关语义、只读门控与提交语义以 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 8 为权威）；「音频」页包含片段音量/静音和视频片段的原声分离/恢复；「信息」页包含现有来源名称、类型、起点、入点、出点、时长，并沿用图片片段不显示入点/出点的既有规则；旧版「轨道」页已按 2026-12-10 修订移除。不得在多个页签重复同一字段。

### 3. 分区与字段布局

1. 每个页签由一个或多个 `InspectorSection` 组成：标题 14px medium、行高 44px、底边框；字段区与标题之间使用统一内边距；页签内边距与 OpenCut 对齐但使用本项目间距 token。
2. 位置与缩放采用两列网格：分组标题位于行首，位置行为 X / Y，缩放行为 SX / SY；旋转、不透明度及其余字段采用「标签在上、控件在下」的整行布局。缩放分组标题右侧为等比联动开关，详见「已确认修订：变换字段两列与等比联动」。两列单元格使用短标签作为拖拽手柄，可访问名称保留字段全称；检查器最小宽度 280px（资产栏仍为 240px）；同页签字段间距统一（推荐 14px，与 OpenCut gap 3.5 对齐）。
3. 字段标签使用 `text-xs`/`text-[13px]` 的 muted 色；控件占满内容宽；只读/禁用态保留可读对比度。
4. 页签内容滚动条沿用 `.scrollbar-ui`；内容区不得出现横向滚动。
5. 空态、多选态与页签内容共用同一内容区内边距；空态垂直居中。

### 4. 数值字段与提交语义

1. 变换与不透明度使用扩展后的 `NumberInput`（或由其组合出的 `NumberField`）：左侧短标签作为拖拽手柄，整行控件带边框；支持 X/Y/SX/SY/°/％ 短标签。
2. 拖动：按下手柄开始 scrub；指针水平位移按字段灵敏度换算数值，按 step 吸附并钳制 min/max；拖动期间只更新预览与本地显示，不写历史；松开时若有变化提交一步历史。Pointer Lock 不可用时退回 pointer capture + 位移累计，不因浏览器差异失效。
3. 输入：聚焦全选；键入合法值实时预览；Enter 或失焦提交一步历史；Escape 取消并恢复文档值；非法/越界输入按现有规则恢复文档值并取消瞬态；空串视为非法。
4. 重置：字段值不等于默认值时显示重置按钮（带 `aria-label`），点击恢复默认值并提交一步历史；默认值：位置 0、缩放 1（显示为 100）、旋转 0、不透明度 1。位置/缩放两列字段按「已确认修订」第 4 条使用字段内重置：位置逐轴重置，缩放联动开启时双轴一起还原；本条的单字段默认值语义对其余字段不变。
5. 播放、导出或预览手势期间，片段属性字段（视觉字段与变速字段）禁用并显示统一只读说明「片段属性只读」（中英文同步，`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 8.3）；禁用期间不得开始 scrub 或提交。若播放/导出在 scrub 或草稿编辑中途开始，立即取消本次编辑、恢复文档值、不产生历史。
6. 选区变化、关闭编辑器或在途 scrub 被播放/导出打断时，未提交草稿与在途 scrub 取消并恢复文档值，不产生历史；已经通过失焦或 Enter 提交的值保留。切换页签时输入框按失焦语义先提交再切换；若页签切换由键盘触发且焦点仍在输入框，同样先提交再切换。
7. 片段音量、静音与原声字段沿用现有业务规则与控件（见「待确认事项」第 1 条），不得因本次重构改变 dB 换算、音量线预览、历史或导出行为；轨道字段已按 2026-12-10 修订移除。
8. 数值语义（单位、范围、缩放倍数、旋转角度、不透明度百分数、dB）继续以 `specs/canvas/timeline/canvas-timeline-preview-editing.md` 第 6 节与 `canvas-timeline-node.md` 10.30 为权威；本 Spec 只定义控件呈现与交互，不复制其正文。

### 5. 可访问性与视觉

1. 页签、拖拽手柄、重置按钮、输入框、滑杆、静音控件、等比联动开关均需有可访问名称；图标按钮不得仅靠图标表达含义。
2. 页签使用 Tabs 语义并支持方向键；拖拽手柄支持键盘等价输入（输入框本身），不得要求必须拖动。
3. 所有颜色、边框、焦点与悬停使用主题 token；不复制 OpenCut 配色，不新增硬编码颜色。
4. 不使用原生 `title` 属性；来源名称继续通过 Tooltip 提供完整文案（`canvas-timeline-node.md` 10.19）。
5. 明暗主题下均保持字段标签、禁用态、错误态与焦点环可见；1024×768 与最小 280px 宽度下不溢出。

## 技术影响

- `TimelineInspector.tsx`：重构为页签外壳与分区组件；保留现有片段 props 契约与父级提交入口（`onPreviewVisual` / `onCommitVisual` / `onCancelVisual` / 片段音量 / 原声）；新增页签集合、活动页签记忆与上下文判定；轨道操作 props 已按 2026-12-10 修订移除，父级 `TimelineEditor.tsx` 对应传参同步删除。
- `components/ui/number-input.tsx`：增加可选的拖拽手柄（`leading` 或 `scrubHandle`）、`onScrub` / `onScrubEnd`、`onReset` / `isDefault` 与默认重置按钮；保留现有受控、step、precision、suffix、controls 行为。优先扩展现有组件，不新建重复数字输入组件。
- i18n：新增页签名称、空态文案、重置/拖动提示等键；中英同步，并更新 `timeline-keys` 契约测试。
- 测试：`NumberInput.test.tsx` 覆盖 scrub/重置/键盘/禁用；`TimelineInspector.test.tsx` 覆盖空选区/多选/片段上下文、页签集合与默认/记忆、变换/混合字段提交与取消、信息/音频内容保留、播放只读；旧版轨道内容已按 2026-12-10 修订移除，必要时补 Tabs 键盘与可访问性断言。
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

1. **结构**：检查器无顶部标题栏；单选片段时左侧出现竖向图标页签栏，右侧内容滚动；无片段选区（含仅选中轨道）显示空态，多选显示数量摘要；旧版轨道单一页签已按 2026-12-10 修订移除。
2. **页签集合**：视频、图片、音频的页签集合与默认页签符合第 2 节；视频为「变换/混合/变速/音频/信息」，音频为「变速/音频/信息」；图片无变速/音频页签；音频无变换/混合页签；切换类型时非法记忆页签回退默认；轨道页签已按 2026-12-10 修订移除。
3. **页签记忆**：同一编辑器会话内切换片段后，同类型页签保持；关闭重开恢复默认；页签切换不写文档、不产生历史、不改变播放头；旧版轨道记忆已按 2026-12-10 修订移除。
4. **变换/混合/变速字段**：位置 X/Y、缩放 SX/SY 按「已确认修订」的两列布局显示，旋转、不透明度保持整行；变速页速度字段与「声音变调」开关按 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 8 显示与提交。拖拽手柄可连续预览并在松手提交一步历史；位置/缩放的分组重置与旋转/不透明度的字段内重置均恢复默认并提交（见修订第 4 条）；Enter/失焦提交、Escape 取消、非法输入恢复；播放/导出/预览手势期间字段禁用并显示「片段属性只读」。
5. **原有内容**：片段音量/静音、原声分离/恢复、信息页起点/入点/出点/时长均保留，行为与当前一致；图片片段不显示音量与原声；轨道名/音量/静音/图层顺序的旧检查器能力已按 2026-12-10 修订移除。
6. **可访问性**：页签有 `tablist`/`tab`/`tabpanel` 语义与键盘方向键；所有图标按钮有 `aria-label` 与 Tooltip；输入框有标签；无原生 `title`；明暗主题焦点可见。
7. **布局**：默认与最小 280px 宽度下无横向溢出；内容区独立滚动；1024×768 下可用；页签栏不随内容滚动。
8. **回归**：`TimelineInspector` 既有测试通过；`NumberInput` 既有测试通过；时间线相关测试、`tsc --noEmit`、变更文件 ESLint 通过；真实浏览器走查覆盖视频/图片/音频片段、空态、多选、明暗主题与播放只读；旧版轨道页走查要求按 2026-12-10 修订移除。
9. **边界**：Pointer Lock 不可用时可退回 pointer capture；播放中开始、选区切换、页签切换均按第 4 节取消/提交语义执行，无幽灵提交。
10. **变速页**：视频/音频片段显示变速页，图片不显示；速度字段范围/步长/两位小数/重置、「声音变调」开关默认关闭与提交语义、只读门控、一次提交一步历史与失败文案按 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 8 与验收 10 检查；本 Spec 只验收其沿用现有 Tabs/分区/NumberInput/Switch 外壳且不破坏其余页签。

## 已确认事项（2026-12-07 混合模式提案）

用户提出「混合里面，也应该对齐 OpenCut 的混合模式吧」。只读调查结论：

1. OpenCut classic `cf5e79e` 的混合页包含 `opacity` 与 `blendMode` 两个参数（视频/图片/文本/贴纸/图形；音频/特效没有混合页）；`blendMode` 有 17 个选项：normal / darken / multiply / color-burn / lighten / screen / plus-lighter / color-dodge / overlay / soft-light / hard-light / difference / exclusion / hue / saturation / color / luminosity。
2. **OpenCut 的 blendMode 是端到端可用的（2026-12-07 静态核实，HEAD `cf5e79e`）**：初次调查只搜 TypeScript 且只用 `blendMode` 精确大小写，遗漏 Rust/WASM 合成器，结论错误。完整链路为：`BLENDING_PARAM_KEYS = ["opacity", "blendMode"]`（`components/editor/panels/properties/registry.tsx:40,98-116`）→ `blendMode` select 参数（`params/registry.ts:76-94,148-154`）→ `readBlendModeFromParams()`（`rendering/index.ts:56-63,78-98`）→ `scene-builder.ts:82,99,116,138,156` → `frame-descriptor.ts:270,321` → `renderFrame(frame)`（`compositor/wasm-compositor.ts:90-91`）→ serde `FrameDescriptor`（`rust/wasm/src/compositor.rs:154-160`；`rust/crates/compositor/src/frame.rs:31-41`）→ `BlendMode` 枚举及 `shader_code()` 0–16（`rust/crates/compositor/src/blend_mode.rs:3-5,25-46`）→ uniform buffer + 独立全屏 blend pass（`rust/crates/compositor/src/compositor.rs:313-325,369-381,743-838`）→ WGSL `switch mode` 的 16 个显式分支 + normal fallback（`rust/crates/compositor/src/shaders/blend.wgsl:104-128`）及 source-over alpha 合成（`blend.wgsl:130-141`）。预览、缩略图/快照与导出共用这条 `CanvasRenderer`/`buildFrameDescriptor`/`renderFrame` 路径（`services/renderer/canvas-renderer.ts:53-74`、`core/managers/renderer-manager.ts:179-215`、`services/renderer/scene-exporter.ts:66-70,137-147`）。**限制**：这是源码静态证据；OpenCut 仓库未找到混合结果的运行时像素测试或截图。
3. 本项目当前 `TimelineVisualClip` 只有 `transform` 与 `opacity`（`model.ts:136-143`）；预览 WebGL2 backend 固定 `ONE, ONE_MINUS_SRC_ALPHA`（`compositor/backends/webgl2-backend.ts:130-132`），Canvas2D backend 只设置 `globalAlpha`（`canvas2d-backend.ts:36-52`），导出固定 `source-over`（`export/render.ts:423`）；`compositor/descriptor.ts:6-15` 的去重键、`preview-descriptor.ts`、`playback-engine/document.ts:47-51` 的结构指纹都未纳入 blendMode。
4. `parseTimelineData` 只接受 schemaVersion 5（`model.ts:828`），未知字段会重建时被丢弃（`model.ts:821-824`）；加入 blendMode 必须决定是提升 schema 版本、定义 v5 可选字段规则，还是另行迁移。AGENTS.md 要求不做无依据兼容兜底，且核心模型/渲染架构调整必须先确认。
5. 若仅新增下拉框而不改模型与渲染，会产生「可选择但预览/导出无效」的假功能，违反本 Spec 的目标与项目根因修复原则。
6. 影响面盘点显示这不是单一 UI 字段：`operations.ts` 的写入/新增/拆分、`playback-engine/*` 的结构指纹与目标、`compositor/types.ts` + 两个 backend + 去重键、`editor/preview-descriptor.ts` 与预览覆盖层、`export/render.ts`、i18n 以及对应测试都必须同步；共享映射应只定义一次，避免预览/导出分叉。

已确认方案：**单独扩展时间线 blendMode 能力**，独立 Spec [`specs/canvas/timeline/canvas-timeline-blend-mode.md`](canvas-timeline-blend-mode.md)（状态「已实现」；用户 2026-12-07 按 1A、2A、Canvas2D 基准确认，并确认验收设为「已实现」）；不在此 Spec 内直接实现。范围为可视片段（视频/图片）新增持久化 `blendMode`（默认 `normal`），覆盖模型/schema、解析校验、操作/历史/剪贴板、预览目标与描述符（含结构指纹、预览覆盖层、compositor 去重键）、Canvas2D 与 WebGL2 backend、导出绘制、检查器 select、i18n 与测试。由于本项目预览 compositor 与导出 `drawVisualLayer` 是两条独立绘制路径，先把模式数值与混合语义抽成单一共享契约，再由两端消费，避免预览/导出口径漂移；WebGL2 保持现有预乘 alpha 位图契约。schema 采用 v6 严格拒绝 v5 及更早；WebGL2 采用 shader + ping-pong 离屏纹理，`normal` 保持快速路径。此方案超出当前「检查器 UI 对齐」范围，由独立 Spec 的验收标准约束。

## 已确认决策（2026-12-06 用户确认，按推荐）

1. **音量/静音控件**：保留现有 dB Slider + 静音按钮，只移入「音频」页签；这是与 OpenCut 的有意差异，保留音量线联动的现有体验，不修改 10.30/10.8.6 的已确认音量控件规则。
2. **片段信息位置**：作为独立「信息」页签（视频/图片/音频均有），不常驻标题栏或顶部信息块；现有信息不丢失，但比 OpenCut 多一个页签。
3. **轨道视图**：旧版轨道单一页签保持与片段面板相同的页签外壳，曾为本项目的 OpenCut 扩展；该视图已按 2026-12-10 修订移除。
4. **拖拽数值**：启用 Pointer Lock 拖拽 + 重置按钮；Pointer Lock 不可用时退回 pointer capture。
5. **标题栏移除**：完全移除当前 40px 标题栏，由页签和空态承担上下文提示。
6. **图标来源（2026-12-07 用户确认）**：变换、混合、空态图标采用 OpenCut 使用的 Hugeicons Free SVG 几何，保存为项目自有 SVG 组件并附 MIT 许可说明；音频页签保留本项目现有波形图标（用户明确要求「音频用咱们自己的」）。信息页为本项目扩展页签，沿用现有图标，不复制 OpenCut 私有图标；旧版轨道页图标随 2026-12-10 修订移除。变速页签图标由 `components/ui/AppIcon` 新增 `SpeedOutlined` 映射 Lucide `Gauge`，业务层不直接导入图标库（`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 8.1）。

## 已确认修订：变换字段两列与等比联动（2026-12-07）

> 2026-12-07 用户选择「两列 + 等比联动」并指示开始实现。本节修订 §3 第 2 条、§4 第 4 条、§5 第 1 条及验收标准第 4 条，是该能力布局与联动规则的唯一权威。OpenCut classic `cf5e79e` 的变换字段为整行布局，其 store 中的 `isTransformScaleLocked` 未接入任何 UI；本节规则是对参考基线的有意增强，不是对齐项。同日用户追加确认：联动默认开启；缩放联动开启时，点击任一缩放轴的字段内重置同时恢复 `SX/SY → 1/1`；重置按钮保留在字段内（与旋转一致），检查器最小宽度由 240px 提高到 280px，以完整显示两列数值。用户进一步选择缩放以整数百分比显示：`100` 为默认大小（文档倍数 `1`），`125` 表示 1.25 倍，步进 1%；手势产生的非整数百分比仅在显示时四舍五入，文档保留原值。OpenCut classic 的变换字段显示倍率 `1`，整数百分比是按通用剪辑软件习惯做出的有意显示层增强，不是对齐项。同日用户确认缩放上限为 500%，并选择作为文档硬上限：文档倍数 `0.01–5`，解析、预览手势、检查器与导出统一钳制。

1. **布局**：变换页由 5 个整行字段改为「位置」两列行（X / Y）、「缩放」两列行（SX / SY）、「旋转」整行。分组标题（位置/缩放）位于行首；缩放分组标题显示为「缩放 (%)」，单元格以 X/Y、SX/SY 短标签作为拖拽手柄，可访问名称保留字段全称（如「缩放 X」）；不透明度保持整行。检查器最小宽度 280px（资产栏仍为 240px）；两列不得横向溢出，标签、拖拽手柄、字段内重置按钮与焦点顺序仍可用。
2. **联动开关**：缩放分组标题右侧增加等比联动按钮（link/chain 图标，ghost icon-xs），提供 `aria-pressed`、Tooltip 与可访问名称；激活态使用主题 token 的选中视觉。片段属性字段只读（播放/导出/预览手势）时同步禁用。默认开启；用户可在会话内关闭。
3. **联动语义**：锁定时编辑任一缩放轴，另一轴按当前 `SX:SY` 比例做倍率联动——`other' = clamp(other × next / current, 0.01, 5)`，按字段精度舍入；预览与提交在同一事务内完成，只产生一步历史；触边钳制时不再保证精确比例。检查器以整数百分比显示缩放（`100` = 文档倍数 `1`，显示范围 `1–500%`），输入按 `显示值 / 100` 写入文档倍数，联动运算仍以文档倍数进行；联动预览期间另一轴按显示单位即时换算显示。
4. **重置**：四个两列字段均在输入框内保留重置按钮（`NumberInput` 内联 addon，交互与旋转一致；字段非默认时显示，只读时禁用），点击恢复默认并提交一步历史。联动开启时，缩放两轴的重置按钮共同反映整组默认状态（任一轴非默认时两者都显示）；点击任一轴的字段内重置，同时恢复 `SX/SY → 1/1` 并作为一步历史提交。联动关闭时，缩放重置只作用于所在轴。位置 `X`、`Y` 各自独立重置为 `0`；旋转、不透明度保持同类字段内重置。检查器最小宽度 280px，保证两列单元格内数值完整可见，重置按钮不越出输入框圆角。
5. **作用域**：联动状态为编辑器会话内的 UI 状态，全局于会话（不按片段记忆）；不写入文档、历史、剪贴板或存储；关闭重开编辑器恢复默认开启。
6. **预览手势不受影响**：预览角手柄继续等比缩放、边手柄继续单轴缩放（见 `specs/canvas/timeline/canvas-timeline-preview-editing.md`）；检查器联动开关只作用于检查器数值/拖拽输入。
7. **测试与验收**：更新变换字段布局断言；新增联动默认开启、关闭后单轴编辑、倍率联动、钳制、只读禁用、字段内重置（位置逐轴、缩放联动双轴/关闭单轴）、重置按钮按字段或整组默认值显隐、一步历史测试；缩放默认显示 `100`、非整数文档倍率四舍五入显示且不提交、显示范围 `1–500%` 与越界输入恢复；280px 最小宽度浏览器走查，检查字段内重置几何、数值完整可见、面板不可缩到 280px 以下与明暗主题；`tsc --noEmit` 与 ESLint 通过。
8. **影响面**：`TimelineInspector.tsx`、`inspector/VisualFields.tsx`、`editor/geometry.ts`、`editor/TimelineEditor.tsx`（检查器最小宽度 280px；资产栏仍为 240px）、`components/ui/AppIcon.tsx`（新增 `LinkOutlined`）、i18n（新增 `position` / `scale` / `scaleLink`；`scale` 文案含百分比单位）与 `TimelineInspector.test.tsx`；数值显示单位与缩放上限同步修订 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §6.2 与第 1、3 节。缩放上限作为文档硬上限，同步调整 `model.ts` 的 `TIMELINE_TRANSFORM_SCALE_MAX` 与预览缩放手势钳制；不改 `NumberInput`、schema 版本与数据结构、预览引擎其他语义、导出与历史语义。

## 已确认修订：等比缩放改用滑杆与紧凑数字框（2026-12-15）

> 用户 2026-12-15 提出：属性面板的「等比缩放」打开时改用项目新采用的 Slider + compact NumberInput 联动控件，风格与行为参考「多角度」面板；关闭等比时保留现有独立 X/Y 缩放输入。本文只定义呈现层修订，不改变文档模型、数值范围、预览/导出与历史语义。此修订按用户直接需求进入实现，主规格状态保持「已实现」。

1. **布局分支**：变换页「缩放 (%)」标题与等比联动开关保持不变。开关开启时，标题下只显示一组 `Slider` + compact `NumberInput`（参考 `MultiAngleEditor` 的方位角行）；开关关闭时恢复现有 SX/SY 两列默认 `NumberInput`。切换只影响控件呈现，不改写文档。
2. **等比控件语义**：编辑目标为当前 X 轴缩放的整数百分比（缩放因子）；Y 轴按 `Y' = clamp(Y × 百分比 / X, 0.01, 5)` 同比更新，文档显示范围与精度仍为 `1–500%` / 整数 1%。滑杆与数字框双向联动并共享未提交草稿值，避免预览期回跳；`onChange` 走现有 `onPreview`，数字框失焦或 Enter 与滑杆交互结束走现有 `onCommit`，非法数字不预览、失焦恢复文档值并调用 `onCancel`；Escape 取消未提交值并调用 `onCancel`。
3. **默认值与只读**：两轴均为 100% 时控件显示默认；控件右侧保留字段内重置按钮，点击同时恢复 SX/SY 为 `1/1` 并提交一步历史。播放、导出或已动画通道在播放头外时滑杆与数字框禁用；已有只读提示与联动开关禁用规则不变。
4. **影响面与复用**：只改 `web/src/features/canvas/timeline/editor/inspector/VisualFields.tsx` 与相关测试、本文 Spec；复用 `components/ui/slider.tsx` 和 `components/ui/number-input.tsx` 的 compact 变体，不新增共享控件或兼容层。联动状态、倍率与钳制公式、一步历史、关键帧与预览手势语义继续以本文「已确认修订：变换字段两列与等比联动」为权威，本节只替换开关开启时的呈现与输入路径。

## 已确认修订：检查器分区折叠与 Accordion（2026-12-09）

> 2026-12-09 用户提出右侧检查器的分区需要像参考图一样可折叠，并倾向使用 Accordion。只读核对：仓库已有 `components/ui/collapsible` 与 4 处单披露用法；`components/ui/accordion` 尚未引入；`radix-ui` 伞包已包含 Accordion primitive，无需新增依赖。本修订定义检查器内并列分区的折叠行为，单个披露与状态驱动显隐继续使用 `components/ui/collapsible`，现有 4 处用法不迁移。本修订调整 §3 第 1 条的分区结构（多分区页签由 Accordion 分组承载），并在 §5 第 1 条的可访问名称范围中补充折叠触发器；同时与 `web/AGENTS.md` §8.4 的折叠规则同步。状态：已实现（2026-12-09 用户确认验收并指示改为「已实现」；实现随 80b379e2 提交并推送）。

1. **组件与语义**：同一页签内并列、可成组的分区使用 `components/ui/accordion`；单个披露或由状态驱动的显隐继续使用 `components/ui/collapsible`，不迁移现有用法、不改其 API。新增的 `Accordion` / `AccordionItem` / `AccordionTrigger` / `AccordionContent` 采用 shadcn 源码组织，底层使用仓库已有的 `radix-ui` 伞包。检查器固定 `type="multiple"`，允许多个分区同时展开，不采用单开语义。
2. **结构与视觉**：`InspectorSection` 拆为静态分区与 Accordion 分组两类，静态分区保留现有 44px 标题、底边框与内容内边距；Accordion 分组的标题/内容视觉壳与静态分区共用同一套样式，避免两套。触发器占据整行 44px 标题区域，标题左、chevron 右（展开朝下、收起朝右）；不添加 hover 背景色或下划线等额外视觉（2026-12-09 用户指示），仅保留指针光标，`focus-visible` 保留焦点环；不得沿用 shadcn 默认的下划线、额外上下 padding 或圆角。标题行如需附加操作按钮，必须与触发器并列在同一行，不得嵌套进触发器的 button。每个 `AccordionItem` 保留底边框，最后一项去掉。
3. **适用范围**：按实际渲染的分区数量决定——同一页签/面板渲染 ≥2 个分区时使用 Accordion；仅 1 个分区时使用静态 `InspectorSection`，不显示 chevron。文本页的分组与字段归属以 `specs/canvas/timeline/canvas-timeline-text-track.md`「文本页分组与折叠修订（2026-12-09，已确认）」第 1 条「分组与字段归属」为权威，本节不复制字段清单。音频页以片段音量（含静音）与视频片段原声分离为两个分区；旧版轨道页的轨道、图层顺序、危险区分区已按 2026-12-10 修订移除。仅有一个分区的页签（变换、混合、变速、信息）保持静态。面板本身仍常驻展开，不新增面板级折叠按钮（`canvas-timeline-node.md` 10.8.6 不变）。
4. **默认展开与会话记忆**：分组默认全部展开；业务 Spec 可指定默认折叠项，文本页的默认展开项以 `specs/canvas/timeline/canvas-timeline-text-track.md`「文本页分组与折叠修订（2026-12-09，已确认）」第 2 条「默认展开」为权威。展开状态是编辑器会话内的 UI 状态，按页签 `InspectorTabId` 记忆，切换页签或片段后保持；轨道上下文已按 2026-12-10 修订移除，关闭并重新打开编辑器恢复默认。状态只存 React 状态，不写入文档、历史、剪贴板、localStorage 或 URL。条件分区不渲染时，其 id 不参与当前渲染，状态中残留的 id 不得导致空白项或报错。
5. **动画**：读取 Radix Accordion 的 `--radix-accordion-content-height`，在 `globals.css` 增加 `accordion-down` / `accordion-up` keyframes 与对应 `animate-*` 工具类，时长 200ms、ease-out，与现有 collapsible 动画一致。禁止使用 `grid-template-rows`、`inert`、常驻隐藏节点或固定高度伪造折叠。
6. **可访问性与交互**：触发器是原生 button（`AccordionTrigger`），保留 `aria-expanded` / `aria-controls`；标题文本即可访问名称，chevron 标记为装饰。键盘支持 Enter/Space 切换，Accordion 组内支持 ArrowUp/ArrowDown/Home/End 在分区头之间移动焦点；Tab 顺序只进入当前展开内容。收起内容由 Radix 卸载，不可聚焦、不参与读屏，不得使用 `forceMount` 保留。280px 最小宽度下标题、chevron 与附加操作不得横向溢出；明暗主题下焦点可见。
7. **影响面与测试**：新增 `web/src/components/ui/accordion.tsx`；`inspector/InspectorSection.tsx` 拆出静态分区、Accordion 分组与共用视觉壳；`TimelineInspector.tsx` 为文本/音频页按实际分区数包 Accordion root 并管理展开状态，旧版轨道页已按 2026-12-10 修订移除；i18n 仅新增文本页分组标题。测试包括 Accordion 组件的多开/受控/键盘/aria/动画类断言，以及 `TimelineInspector.test.tsx` 的分组渲染、默认展开、切换、条件分区、单分区静态头、280px、只读态与页签/片段切换记忆；现有 `collapsible` 用法与测试不改。不改文档模型、schema、`operations.ts`、预览/导出、音频排程、面板宽度与常驻挂载规则。
8. **验收标准**：Accordion 组件满足第 1、5、6 条（多开、`--radix-accordion-content-height` 动画、键盘与 aria、收起节点不在 DOM）；文本页分组与默认展开按 `specs/canvas/timeline/canvas-timeline-text-track.md`「文本页分组与折叠修订（2026-12-09，已确认）」第 1 条「分组与字段归属」、第 2 条「默认展开」验收；音频页在 ≥2 个分区时可折叠，条件分区不渲染，单分区页签无 chevron；旧版轨道页验收按 2026-12-10 修订失效；展开状态在页签/片段切换间保持、关闭重开恢复默认，且不写文档/历史/存储；280px 与明暗主题下无横向溢出、焦点可见；面板本身仍常驻展开；时间线相关测试、`tsc --noEmit`、变更文件 ESLint、`npm run check:spec-links` 通过。
9. **状态**：已实现（2026-12-09 用户确认验收并指示改为「已实现」；实现随 80b379e2 提交并推送，验收证据见「当前状态」）。

## 已实现修订：移除轨道属性面板（2026-12-10）

> 2026-12-10 用户指出轨道不需要属性面板显示。只读核对：右侧 `TimelineInspector` 当前因 `selectedTrackId` 存在且无片段选区时进入 `track` 上下文，渲染唯一「轨道」页签与轨道名/音量/静音/主轨提示/图层顺序/危险区；`TimelineEditor` 通过 `onSetTrackName`、`onSetTrackVolume`、`onSetTrackMuted`、`onMoveTrack`、`onRemoveTrack` 向检查器注入轨道命令；轨道头自身已有静音/隐藏按钮，删除轨道走编辑器确认框，片段移动与文本轨创建已有各自交互。OpenCut classic 属性面板只服务元素选择，不提供轨道属性视图（本文「现状与已验证事实」第 6 条）。本修订移除轨道属性面板，使检查器与该参考语义一致。状态：已实现（2026-12-10 用户回复「确认修订」并开始实现；同日用户完成预览验收并指示改为「已实现」）。

1. **面板上下文**：检查器只服务多选摘要与单选片段属性；删除 `track` 这一 `InspectorKind` 和 `InspectorTabId`、`TAB_ORDER.track`、`DEFAULT_TABS.track` 以及 `selectedTrackId` 对面板上下文的驱动。点击轨道头只更新轨道选中态供时间线本身（轨道头高亮、拖动/放置目标等）使用，不再把右侧面板切到轨道属性；未选中片段时统一显示现有空态（图标 + 标题 + 提示）。多选仍显示数量摘要，不变。
2. **移除内容**：删除检查器内 `TrackNameEditor`、轨道名/轨道音量/静音/主轨提示、图层顺序上移/下移、危险区删除轨道的整段视图；删除 `TimelineInspectorProps` 中仅服务轨道页的 `onSetTrackName`、`onSetTrackVolume`、`onSetTrackMuted`、`onMoveTrack`、`onRemoveTrack` 回调及父级 `TimelineEditor` 对应传参；删除 `TrackNameEditor` 组件与仅轨道页使用的导入。保留片段音量/静音、原声分离/恢复与所有片段页签，不变。
3. **原有轨道能力的归属**：轨道静音与视频轨隐藏继续由轨道头按钮提供（`canvas-timeline-node.md` 10.27 与现有实现不变）；图层顺序变更不再提供检查器按钮，如需调整由素材拖放/新建轨等既有交互处理，本修订不新增替代 UI；轨道重命名与删除不再由检查器提供，节点/项目级命名入口与文档级删除/撤销能力不变，本修订不新增替代 UI。本修订移除只由轨道属性页触达的编辑器删除确认框与其死状态；轨道业务逻辑、schema、操作函数与历史语义均不改。
4. **折叠规则影响**：`canvas-timeline-inspector-opencut-alignment.md`「已确认修订：检查器分区折叠与 Accordion（2026-12-09）」第 3、7、8 条中的轨道页示例随本修订失效；实现后仅文本页与音频页保留多分区折叠，单分区页签保持静态。既有 Accordion 组件、动画、键盘、状态记忆与文本/音频页验收不回退。第 3 条中「文本页分组与字段归属」和「默认展开」的权威引用不变。
5. **状态归属**：`openSections` 仅保存 `text` / `audio` 等片段页签的展开状态；删除 `track` 键及其默认值。展开状态仍只在编辑器会话内存中，不写文档、历史、剪贴板、localStorage 或 URL。
6. **i18n 与测试**：移除不再使用的 `timeline.inspector.trackName`、`trackVolume`、`primaryTrackHint`、`layerOrder`、`moveUp`、`moveDown`、`dangerZone`、`track`、`deleteTrack` / `deleteTrackTitle` / `deleteTrackContent` 等键；检查器与片段共享的 `timeline.inspector.mute` 保留。`TimelineInspector.test.tsx` 删除轨道页字段、页签与折叠用例，改为断言轨道选中且无片段时显示空态、无轨道页签/字段/回调，片段页签与文本/音频分组不变；`text-i18n.test.ts` 同步 key 清单。
7. **非目标与影响面**：不修改文档模型、schema、解析、操作函数、预览、导出、轨道头按钮、拖放、快捷键、工具栏或已有确认框；不新增轨道右键菜单或替代属性面板。仅改 `TimelineInspector.tsx`、`TimelineEditor.tsx`、相关测试与 i18n，并按本修订更新检查器 Spec 的旧轨道上下文条款。实现完成并经用户验收后再更新状态。

| 现有 Spec / 条款 | 处理 |
| --- | --- |
| `specs/canvas/timeline/canvas-timeline-node.md` 10.8.6「检查器常驻展开」 | 常驻挂载、无折叠、历史与宽度状态规则继续有效；检查器最小宽度 280px 的 2026-12-07 修订已同步写入 10.8.6 与本文修订节，宽度规则的规范归属仍为 10.8.6。 |
| `specs/canvas/timeline/canvas-timeline-node.md` 10.30「时间线原声分离与 dB 片段音量」 | 原声入口与 dB 音量业务规则不变；本文只调整其所在页签与呈现。 |
| `specs/canvas/timeline/canvas-timeline-node.md` 10.19「Tooltip / 原生 title 契约」 | 继续有效；本文不新增原生 `title`。 |
| `specs/canvas/timeline/canvas-timeline-preview-editing.md` 第 6 节「检查器数值编辑」 | 数值单位、范围、提交/取消/只读与历史语义继续有效；本文只定义控件形态（页签、分区、NumberInput 拖拽/重置），不复制其正文。 |
| `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 8「UI 与门控」 | 变速页签的显示条件与顺序、速度字段、「声音变调」开关、只读门控、「片段属性只读」文案与提交/错误语义以该 Spec 为唯一权威；本文只规定页签沿用现有 Tabs/分区/NumberInput/Switch 外壳，不复制字段规则。 |
| `specs/canvas/timeline/timeline-audio-separation.md` | 原声命令与可执行判定继续有效；本文只调整入口所在页签。 |
| `specs/canvas/timeline/canvas-timeline-model-revision.md` 第 2 节 | 片段时间显示与布局派生规则不变；信息页只更换呈现位置。 |
| `web/AGENTS.md` §8.4「可折叠内容」 | 由「统一使用 collapsible」修订为按语义选择：并列分区组使用 Accordion、单个披露使用 Collapsible；已随本修订确认，生效后现有 Collapsible 用法不变。 |

## 已确认修订：分组头「已修改」状态圆点（2026-12-11）

> 2026-12-11 文本检查器易用性修订（`specs/canvas/timeline/canvas-timeline-text-track.md`「文本检查器易用性修订（2026-12-11，待确认）」）需要折叠分组头显示文本页的「已修改」状态。为避免文本页复制 Accordion 外壳，本修订为共享的 `InspectorAccordionItem` 增加一个可选、纯呈现的状态圆点；何时显示由使用方 Spec 定义。状态：已确认（2026-12-11 起草；用户当日回复「全部按推荐」，与文本检查器易用性修订一并确认并开始实现）。

1. **组件契约**：`InspectorAccordionItem` 增加可选 `modified?: boolean` 与本地化状态文案。`modified === true` 时，在触发器标题后显示 6px 主题 token 圆点，并在触发器内附加视觉隐藏文本「已修改 / Modified」；未传或 `false` 时不渲染任何附加节点，其他调用方行为不变。
2. **交互与可访问性**：圆点不单独可点击、不进入焦点顺序、不提供 tooltip 或重置操作；点击圆点等同点击标题行，切换展开状态。触发器仍是单个原生 button，`aria-expanded` / `aria-controls`、键盘与 chevron 语义不变；视觉隐藏文本只补充状态，不改变按钮的可操作行为。
3. **视觉**：圆点不改变 44px 标题行高、左右内边距、chevron 位置与整行点击区域；使用主题 token，不硬编码颜色；明暗主题可见；280px 下不横向溢出。
4. **显示条件归属**：本修订只定义容器契约与呈现；何时显示由使用方 Spec 定义。文本页四组的判定以 `specs/canvas/timeline/canvas-timeline-text-track.md`「文本检查器易用性修订（2026-12-11，待确认）」§6 为权威，本节不复制判定条件。
5. **状态与历史**：圆点是调用方传入的派生 UI 状态，不写文档、历史、剪贴板、localStorage 或 URL；展开/收起与圆点不产生历史。
6. **测试与验收**：`Accordion` / `TimelineInspector` 测试覆盖 `modified` 为 `true` / `false` / 未传的渲染、视觉隐藏文本、整行点击、键盘与 aria、280px 与明暗主题；文本页判定按文本 Spec 验收。`tsc --noEmit`、变更文件 ESLint、相关 Vitest 通过。
7. **状态**：已确认（2026-12-11 用户回复「全部按推荐」，与文本检查器易用性修订一并确认并开始实现）。

## 当前状态

- 2026-12-06 只读盘点完成，未修改业务代码。
- 已核对 OpenCut classic `cf5e79e` 的 `PropertiesPanel`、`registry`、`ElementParamsTab`、`PropertyParamField`、`NumberField`、`Section` 结构与交互；已核对本项目 `TimelineInspector`、`NumberInput`、面板宽度常量与现有测试。
- 2026-12-06 用户确认按推荐方案实现，本文状态设为「已确认」，进入实现。
- 2026-12-07 实现完成（工作区未提交）：移除检查器顶部标题栏，改为 40px 竖向图标页签 + 滚动内容区；视频「变换/混合/音频/信息」、图片「变换/混合/信息」、音频「音频/信息」、轨道「轨道」；按类型记忆页签并在关闭重开时恢复默认。变换/混合字段接入扩展 `NumberInput`（左侧拖拽手柄、Pointer Lock/pointer capture 回退、重置、Enter/失焦提交、Escape/非法值恢复、聚焦全选、播放/导出只读）。`components/ui/tabs` 修复 Root 未透传 `orientation` 的根因，竖向页签的方向键与 aria 语义恢复。既有音量/静音、原声分离、轨道名/音量/图层顺序、信息字段行为保持不变。
- 已验证：`TimelineInspector` 32 项、`NumberInput` 15 项、时间线及 i18n 69 个文件 849 项、架构测试 9 个文件 102 项全部通过；`tsc --noEmit` 与变更文件 ESLint（`--max-warnings=0`）通过。
- 真实浏览器走查（`验收-多轨听感-20261206`，2026-12-07）：视频片段四页签、图片片段三页签、音频片段两页签与默认页签、轨道单页签及主轨提示/图层顺序、多选摘要、页签按类型记忆、播放中视觉字段只读与提示、拖动预览/松手提交、重置、非法旋转值恢复、聚焦全选、明暗主题、280/240px 宽度及 1024×768 布局均通过；页签栏固定 40px，内容区独立滚动，无横向溢出。
- 尚未验证/未覆盖：浏览器中 Pointer Lock 实际加锁路径未成功建立（自动化环境拒绝加锁），已验证 pointer capture 回退路径；加锁分支由代码审查与单测覆盖，非真实浏览器证据。空态在编辑器中因初始自动选中首轨而不可达，仅由组件测试覆盖。原声分离入口已确认存在，未在浏览器执行分离操作（既有行为测试覆盖）。
- 2026-12-07 图标追加对齐：用户确认「音频用咱们自己的，其他按推荐」；新增项目自有 SVG 组件承载 Hugeicons Free（MIT）的 `ArrowExpandIcon`、`RainDropIcon`、`Settings05Icon` 几何，附 `web/src/components/ui/icons/common/HUGEICONS-LICENSE.md`；音频页签保留项目 `WaveIcon`。未引入 Hugeicons 运行时依赖；`tsc --noEmit`、变更文件 ESLint、检查器/NumberInput/架构测试 103 项通过（浏览器视觉复核仍待进行）。
- 2026-12-07 用户提出对齐 OpenCut 混合模式；初次只读调查误判为未消费，用户指出后复查并静态核实 TS 参数 → frame descriptor → WASM serde → Rust 枚举 → GPU blend pass/WGSL 的完整链路，已修正错误结论。独立 Spec `specs/canvas/timeline/canvas-timeline-blend-mode.md` 已由用户按 1A、2A、Canvas2D 基准确认，覆盖数据模型、schema v6、预览合成与导出；其实现与验收由该 Spec 记录。**本 Spec 未因此修改业务代码或扩大实现范围**。
- 2026-12-07 用户确认「两列 + 等比联动」修订并指示开始实现；提案已转为「已确认修订：变换字段两列与等比联动」。
- 2026-12-07 实现完成（工作区未提交）：变换页改为「位置」X/Y 两列、「缩放」SX/SY 两列、旋转整行；缩放分组标题右侧新增等比联动开关（默认开启、会话内全局、只读时禁用），按 `other' = roundToTwo(clamp(other × next / current, 0.01, 1000))` 倍率联动，预览与提交同事务；编辑预览期间另一轴输入框即时显示联动值（检查器内部瞬态，不写文档）。四个两列字段均保留字段内重置（`NumberInput` 内联，与旋转一致）：位置 X/Y 各自重置为 0；联动开启时缩放两轴按钮共同按整组默认显隐，点击任一轴同时恢复 SX/SY 为 `1/1` 并作为一步历史提交，关闭联动时只重置自身。检查器最小宽度由 240px 提高到 280px（资产栏仍为 240px，新增独立常量 `TIMELINE_INSPECTOR_MIN_SIZE`）；同日早先的分组标题重置方案已在本轮内被字段内方案取代，未提交。新增 `LinkOutlined`（Lucide Link2）与 i18n `position` / `scale` / `scaleLink`。
- 已验证：`TimelineInspector` 46 项、`geometry` 41 项、`NumberInput` 15 项、导出只读绑定 6 项、timeline i18n 键一致性 1 项（共 5 个文件 109 项）全部通过；`tsc --noEmit` 与变更文件 ESLint（`--max-warnings=0`）通过。
- 真实浏览器走查（Test 项目，2026-12-07）：联动默认开启；键入 `SX=1.25` 后 `SY` 即时为 1.25，两轴均显示字段内重置；点击「重置缩放 X」两轴同时恢复 `1/1`，一次 `Ctrl+Z` 恢复 `1.25/1.25`，关闭联动后单轴重置只改自身。位置 `X=10 / Y=20` 时点击「重置位置 X」得到 `0/20`，一次 `Ctrl+Z` 恢复 `10/20`。检查器分隔条键盘 End 到最小宽度 280px、Home 到最大 360px（不再是 240px）；280px 下缩放输入框 clientWidth 49px、左右内边距各 6px，数值文本区 37px，`1.25` 宽约 28px 完整可见（输入框 `scrollWidth == clientWidth`）；重置按钮 24×24、距输入框右缘 1px、上下各内缩 4px，位于圆角（8px）容器内，面板与页面均无横向溢出。结束后已还原 `0/0` 位置、`1/1` 缩放、联动开启、280px 面板并关闭编辑器。
- 2026-12-07 用户选择缩放以整数百分比显示（`100` = 文档倍数 `1`，`125` = 1.25 倍，步进 1%；非整数百分比显示时四舍五入、文档保留原值），并指示实现（工作区未提交）：`VisualFields.tsx` 为字段描述增加显示单位换算；缩放字段的 `min/max/step/precision/defaultValue` 改为显示单位 `1–100000` / `1` / `0` / `100`，`valueOf` 输出 `round(scale × 100)`，`apply` 写回 `显示值 / 100`，联动预览的另一轴文档值经 `toDisplay` 换算后显示；联动重置自身轴经 `apply(defaultValue)` 换算，另一轴仍按文档默认值 `1` 写入。i18n `scale` 文案改为「缩放 (%)」/「Scale (%)」。同步修订 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §6.2 的显示单位规则。
- 已验证：`TimelineInspector` 48 项、`geometry` 41 项、`NumberInput` 15 项、导出只读绑定 6 项、timeline i18n 键一致性 1 项（共 5 个文件 111 项）全部通过；`tsc --noEmit` 与变更文件 ESLint（`--max-warnings=0`）通过。
- 真实浏览器走查（Test 项目，2026-12-07）：变换页标签显示「缩放 (%)」，默认 `SX/SY = 100/100`；联动开启时键入 `SX=125`，`SY` 即时显示 `125`；Enter 提交后两轴 `aria-valuenow` 为 `125/125`，两轴重置按钮同时出现；280px 面板下带重置按钮的输入框 clientWidth 49px、`scrollWidth == clientWidth`，数值不裁剪，重置按钮 24×24、距右缘 1px；点击「重置缩放 X」两轴恢复 `100/100`，两次 `Ctrl+Z` 依次恢复 `125/125`、`100/100`；关闭编辑器无未保存提示，Test 项目保持 `0/0` 位置、`1/1` 缩放、联动开启。
- 尚未验证：缩放极值 `100000`（文档倍数 1000）在 280px 输入框内需要横向滚动，未单独走查；该值的显示换算与范围校验由单元测试覆盖。Browser 后台页在编辑器打开时截图仍返回画布画面（未重绘），字段内重置的视觉外观以 DOM 几何与计算样式核对，未取得可靠截图；自动化环境无真实 hover，重置按钮与联动开关的 Tooltip/悬停背景未单独复核。
- 2026-12-07 用户确认缩放上限为 500% 并选择作为文档硬上限（工作区未提交）：文档倍数上限由 `1000` 调整为 `5`（`model.ts` 的 `TIMELINE_TRANSFORM_SCALE_MAX`），解析、预览缩放手势、检查器与导出统一钳制到 `0.01–5`；检查器显示范围随之由 `1–100000` 收窄为 `1–500%`，由模型常量派生，不再单独硬编码。预览缩放手势改为引用模型常量（原先硬编码 `0.01/1000`）。旧文档或剪贴板中缩放 `>5` 按现有严格解析契约拒绝。同步修订 `specs/canvas/timeline/canvas-timeline-preview-editing.md` 第 1 节、第 3 节、§6.2 与已确认决策 5。
- 已验证：`TimelineInspector` 49 项、`model` 45 项、`preview-edit geometry` 10 项、`geometry` 41 项、`NumberInput` 15 项、导出只读绑定 6 项、timeline i18n 键一致性 1 项（共 7 个文件 167 项）全部通过；`tsc --noEmit` 与变更文件 ESLint（`--max-warnings=0`）通过。
- 真实浏览器走查（Test 项目，2026-12-07）：缩放字段 `aria-valuemin=1`、`aria-valuemax=500`，默认 `100/100`；输入 `600` 标记非法、失焦恢复 `100` 且不提交；输入 `500` 联动另一轴即时显示 `500`，Enter 提交后为 `500/500`，两轴重置出现；280px 下输入框 clientWidth 49px == scrollWidth、重置按钮距右缘 1px；重置恢复 `100/100`，两次 `Ctrl+Z` 依次恢复 `500/500`、`100/100`；关闭编辑器无未保存提示，Test 项目保持 `0/0`、`1/1`。此前记录的 `100000` 极值横向滚动项随上限收窄不再适用。
- 补充走查（2026-12-07，预览缩放手势与 500% 硬上限）：将选中片段所在时刻 `00:02:00` 定位到播放头后，右下角手柄出现且悬停光标为 `nwse-resize`；沿中心—角对角线拖到起始距离 7 倍（预期超过 500%）并松手，文档提交为 `500/500`，覆盖层手柄按 5 倍位置绘制；一次 `Ctrl+Z` 恢复 `100/100`、手柄回到画布角点，确认预览手势与检查器共同受 `TIMELINE_TRANSFORM_SCALE_MAX = 5` 约束。走查后播放头回到 `00:00:00`，关闭编辑器无未保存提示，Test 项目保持 `0/0` 位置、`1/1` 缩放、联动开启。
- 2026-12-07 用户指示「你用预览走查验证吧，没问题改为已实现」；补充走查（默认 `100/100`、`aria-valuemax=500`、`600` 越界恢复、`500` 联动提交、重置与两次撤销、关闭联动单轴、280px 无溢出、预览角手柄 7 倍拖拽钳制）全部通过，按用户明确指示将本文状态设为「已实现」。实现代码随本次变更提交。
- 2026-12-09 用户提出检查器分区可折叠并倾向 Accordion；只读核对现有 `Collapsible` 用法与 `radix-ui` 依赖后，起草「已确认修订：检查器分区折叠与 Accordion（2026-12-09）」：多分区页签使用 Accordion，单分区页签保持静态，现有 Collapsible 用法不改；文本页四组与默认展开由文本 Spec 定义。用户回复「确认修订」后转为「已确认」并开始实现。
- 2026-12-09 分区折叠实现完成（已随 80b379e2 提交并推送，2026-12-09 用户验收通过）：新增 `web/src/components/ui/accordion.tsx`（shadcn 源码组织，底层 `radix-ui` 伞包，含 `Accordion` / `AccordionHeader` / `AccordionItem` / `AccordionTrigger` / `AccordionContent`）；`inspector/InspectorSection.tsx` 拆为静态 `InspectorSection`、`InspectorAccordion` 与 `InspectorAccordionItem`，44px 标题与内容内边距共用同一套样式；`TimelineInspector.tsx` 新增按页签记忆的 `openSections` React 状态与 `InspectorSections` 容器选择——实际渲染 ≥2 个分区用 Accordion，1 个分区保持静态，0 个不渲染，条件分区不进入渲染；文本页四组由 `TextFields.tsx` 提供，默认仅内容展开，重置按钮移出分组后经 `TextStyleResetButton` 常驻显示；音频页为音量 + 原声（条件），轨道页为轨道 + 图层顺序（条件）+ 危险区（条件）；`globals.css` 增加读取 `--radix-accordion-content-height` 的 `accordion-down` / `accordion-up` keyframes。i18n 仅新增文本页分组标题。未改文档模型、schema、预览/导出、面板宽度与常驻挂载规则；现有 4 处 Collapsible 用法与测试未改。
- 已验证（2026-12-09）：`web` 下 `npx tsc --noEmit` 通过；变更 TS/TSX 文件 ESLint 通过；`Accordion.test.tsx` 3 项、`TimelineInspector.test.tsx`（含新增 5 项分区折叠用例）与 `text-i18n.test.ts` 共 69 项通过；时间线全量 80 个文件 1089 项通过（单 worker，89.03 s，存在既有 jsdom canvas `getContext` stderr 噪声）；架构 + 组件目录 52 个文件 256 项通过；root `npm run check:spec-links` 通过（Markdown 链接 444 条、路径引用 1287 处）；`git diff --check` 无空白错误（仅 Git LF→CRLF 提示）。
- 已走查浏览器（2026-12-09，复用 port 3000 既有 dev server，时间线编辑器已打开并含文本片段）：280px 检查器无横向溢出；文本页按「内容 / 排版 / 间距 / 背景」顺序渲染，默认仅「内容」展开，其余收起的字段不在 DOM；展开「排版」后字体字段出现；开合使用 `accordion-down` / `accordion-up`；分区头为原生 button，ArrowDown 焦点由「内容」移至「排版」；切到「变换」再回「文本」后展开状态保持。收起内容仅保留 Radix 的空隐藏 wrapper，子节点已卸载，无 `inert` / `forceMount`。
- 2026-12-09 用户指示触发器不必添加 hover 颜色；已移除 `AccordionTrigger` 的 `hover:bg-muted/50` 与不再需要的 `transition-colors`，第 2、6 条同步改为只要求 `focus-visible` 焦点环、不要求 hover 视觉。
- 已走查浏览器（2026-12-09，音频页与轨道页，复用 port 3000 既有 dev server，项目 `mtxij9lscl5m0a`）：轨道页文本轨渲染「轨道 / 图层顺序 / 危险操作」3 个 Accordion 分区，默认全部展开；收起「图层顺序」后其余两区保持展开，收起内容 `hidden` 且子节点为空；分区头均 44px，`aria-expanded` 与 `data-state` 同步。键盘 ArrowDown 由「轨道」移至「图层顺序」、End 至「危险操作」、Home 回「轨道」；切到音频轨再切回文本轨后展开状态保持；280px 检查器（280 外框 / 278 内容）`clientWidth == scrollWidth`，页面横向溢出 0；明暗主题下均无溢出，触发器背景透明（无 hover 填充），`focus-visible` 焦点环为 2px、环色为 50% 主题 token。音频轨与主视频轨各只渲染静态「轨道」分区，无 chevron、无图层顺序/危险操作条件分区。音频页视频片段渲染「音量 / 原声」2 个 Accordion 分区，默认全部展开；多开切换（仅音量开、两区同开、仅原声开）正常，收起内容卸载；切到音频片段再切回视频片段并回到音频页后展开状态保持；音频片段只渲染静态「音量」分区，无 chevron；280px 与明暗主题同上。轨道名称输入后点击「轨道」折叠：输入框卸载、撤销按钮由禁用变为可用（恰一次历史），重新展开显示新名称，撤销恢复原名并再次禁用。
- 尚未验证（2026-12-09）：音频页音量滑块与轨道音量滑块的具体数值拖拽/提交未重复走查（既有行为，非本次折叠改动）；Tab 顺序仅由收起内容卸载保证，未逐项记录焦点路径；用户 2026-12-09 已确认验收并指示改为「已实现」，上述未验项保留为已知缺口，不阻塞本修订；实现已随 80b379e2 提交并推送。
- 2026-12-09 用户确认验收并指示将本修订改为「已实现」：修订状态与「当前状态」同步；音频页/轨道页走查证据见上方条目，保留音量滑块数值交互与 Tab 焦点路径为已知未验项。
- 2026-12-10 用户指出「轨道不需要属性面板的显示」：上述轨道页走查证明功能可用，但产品方向错误；轨道页（名称/音量/静音/主轨提示/图层顺序/危险区）及围绕它的折叠走查不再作为验收目标。已起草「已确认修订：移除轨道属性面板（2026-12-10）」；本节折叠规则继续约束文本页与音频页，不因本反馈回退已实现状态。
- 2026-12-10 实现完成（工作区未提交）：`TimelineInspector.tsx` 删除 `track` 上下文、轨道页签、轨道字段、`TrackNameEditor`、轨道操作 props、`openSections.track` 与相关导入；无片段选区（含仅选中轨道）统一空态。`TimelineEditor.tsx` 删除检查器轨道 props 传参与只由此触达的删除确认框/死状态及 `removeTextTrack` 调用；轨道头静音/隐藏与既有轨道业务逻辑不变。i18n 删除轨道属性页及删除确认框的失效 key，测试改为断言无片段选区无轨道页签/字段/Accordion。
- 已验证（2026-12-10）：`web` 下 `npx tsc --noEmit` 通过；变更 TS/TSX 文件 ESLint 通过；`TimelineInspector.test.tsx` 64 项、`text-i18n.test.ts` 3 项、`Accordion.test.tsx` 3 项通过；时间线全量 80 个文件 1089 项通过（单 worker）；root `npm run check:spec-links` 通过（Markdown 链接 445 条、路径引用 1287 处）；`git diff --check` 无空白错误（仅 Git LF→CRLF 提示）。
- 已走查浏览器（2026-12-10，复用 port 3000 既有 dev server，项目 `mtxij9lscl5m0a`）：打开时间线编辑器时属性区为空态；点击文本轨轨道头后该轨高亮，属性区仍为空态、无页签/字段/Accordion；点击图片片段后恢复「文本 / 变换 / 混合」页签，文本页显示分组，点击片段「信息」页正常切换；280px 面板 `clientWidth == scrollWidth`，无横向溢出。尚未验证：暗色主题与删除文本轨文档级能力未重复走查（本修订不触及）。
- 用户要求再次用预览验收后完成复查（2026-12-10，重载后的新页面）：空态、仅选中轨道仍为属性空态且轨道头高亮、文本片段页签与四组默认展开、多选摘要、280px 明暗主题无横向溢出均通过；本次新导航的错误日志为空，早期控制台报错来自失效页面实例。测试后关闭编辑器并还原浅色主题，无额外保存。内置删除文本轨文档级能力未重复走查（本修订不触及）。
- 2026-12-10 用户确认验收并指示改为「已实现」：修订标题、状态与「当前状态」同步；实现代码尚未提交/推送，提交仍需用户另行确认。
- 2026-12-11 起草「待确认修订：分组头「已修改」状态圆点（2026-12-11）」：为共享 `InspectorAccordionItem` 增加可选 `modified` 契约，供文本检查器易用性修订使用；用户当日回复「全部按推荐」，开始实现。
- 2026-12-11 分组头「已修改」状态圆点实现完成（工作区未提交）：`InspectorAccordionItem` 新增可选 `modified` / `modifiedLabel`，折叠时在标题后显示 6px `bg-primary` 圆点并在触发器内附加 `sr-only` 文案，展开时由 `group-data-[state=open]:hidden` 隐藏；文本页四组按文本 Spec §6 判定接入，其他页签未传 `modified`、行为不变。分支视觉、明暗主题与 280px 待浏览器走查（运行中的 port 3000 dev server 属其他会话，未获复用授权）；自动化验证见文本 Spec 当前状态。
