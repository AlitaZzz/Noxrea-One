# 灵感大厅页面结构对齐（Inspiration Hall Layout）

状态：已确认（2026-12-23 起草并实现，实现随 `5b2c500c` 提交；2026-12-24 页头壳随统一壳修订；2026-12-24 用户确认筛选带修订（D4）并按规则 2「筛选带结构」实现（含 D5–D15 交互、视觉与 Bug 修复调整），待用户验收后由用户设为「已实现」；「已确认」「已实现」仅由用户明确设置。）

## 目标

把 `/inspirations` 灵感大厅的页面结构从「三行筛选面板 + 搜索独占一行 + 信息堆叠卡片 + 分页按钮」调整为与创作台画布/项目页一致的「页头标题 + 紧凑筛选带 + 大封面轻量卡片 + 向下滚动懒加载」，只对齐布局、视觉层级与加载方式，不改变灵感订阅、抓取、接口与详情业务规则。

## 范围

### 业务规则

> 规则编号供其他 Spec 引用（格式：`规则 N「标题」`）。

#### 1. 页头与共享壳

- 沿用 [web-studio-home-shell.md](web-studio-home-shell.md) 规则 1「侧栏与页面壳」的 `StudioSidebar` 壳（壳级唯一内容滚动容器与右上角固定账号浮层）；`/inspirations` 不渲染整行顶栏，页头标题在内容区展示。
- 内容区页头展示大标题「灵感大厅」（`inspirations.title`）与紧随其下的副标题（`inspirations.subtitle`），与参考图「标题 + 一行说明」的层级一致；副标题为前台文案（中文「浏览图片、视频与文本创作灵感」/ 英文「Browse image, video, and text ideas」，不出现「订阅来源同步」等后台概念）。

#### 2. 筛选带结构

- 筛选区位于页头下方、与内容网格同宽，为现代前台工具条（桌面两行、移动端三行）；仅保留**分类**与**类型**两个维度，不提供来源筛选，不展示任何分面计数或结果条数；移除「按类型筛选」可见标签，改以控件语义标签（i18n `aria-label`）说明分组。
- 控件底层统一使用 `components/ui` 内的 Radix 封装并扩展变体，`InspirationHallPage` 不直接引用 Radix，也不在业务层拼装等权描边小药丸：
  1. **类型标签组**：与分类标签条共用 `components/ui/toggle-group` 的 `ToggleGroup type="single"` + `ToggleGroupItem` 及 `components/ui/toggle` 新增的 `chip` 变体（不使用分段轨道或实心主题色选中态）。选项为 全部 / 图片 / 视频 / 文本（「全部」对应当前 `selectedMode === null`，其余取 `INSPIRATION_MODES`）。未选中项为幽灵态（透明底、`text-muted-foreground hover:bg-muted hover:text-foreground`），选中项直接采用与 hover 一致的柔和浅底态（`bg-muted text-foreground`）；圆角 `rounded-lg`；再次点击已选类型取消该筛选并回到「全部」；键盘焦点使用 `ring-ring`。
  2. **分类标签条**：与类型标签组共用同一 `ToggleGroup` `chip` 变体，含「全部」与真实分类（仅将服务端 `count > 0` 的分面分类视为可用分类；服务端回显的 0 计数选中项不作为可用分类，选中分类可在加载占位期间回填显示，待新响应确认不可用后清除）。分类与类型联动：切换类型时，若当前选中的分类在目标类型下不存在（当前响应当前分类的 `facets.modes[目标类型]` 为 0，或新响应可用分类不包含该分类），在同一交互或响应到达时清除分类筛选并回到「全部」，仅以新类型（不携带旧分类）请求；若目标类型下该分类仍存在（计数 > 0），保留类型与分类的组合筛选。未选中项为幽灵态（透明底、`text-muted-foreground hover:bg-muted hover:text-foreground`），选中项直接采用与 hover 一致的柔和浅底态（`bg-muted text-foreground`），不使用实心主题色，去除统一描边小药丸；圆角使用 `rounded-lg`（不使用 `rounded-full`）；再次点击已选分类取消该筛选并回到「全部」。分类标签条不再横向滚动：`ToggleGroup` 采用两列网格，首列放置「全部」，其余分类位于第二列的 `flex-wrap` 容器内；首行分类与「全部」同行，后续各行起始位置均与首个分类标签（如「未分类」）左对齐；长分类名保持 `truncate`（`max-w-40`）。分类标签条最多占两行：按可用宽度与各标签实测宽度计算折行，若全部标签与「更多」入口无法在两行内放下，则保留能放下的前缀分类，其余收进「更多」下拉菜单（`DropdownMenu`，复用 `common.more`）；当前选中分类若被收进菜单，则自动提到可见区并保持选中态，分类栏始终不超过两行。加载期间（分类切换等重新请求未返回时）通过 TanStack Query `placeholderData: keepPreviousData` 保留上一份响应：分类选项沿用上一响应的 `facets.categories`（选中分类不在其中时前置补齐），内容区在占位数据期间仍展示初始骨架；标签条不清空或回退为仅当前选中项，避免塌缩与视觉上闪回「未分类」；选中态由本地筛选状态即时保持。
  3. **搜索框**：并入同一工具条，不再独占一行；使用 `components/ui/input-group` 的 shadcn 组合（`InputGroup` + `InputGroupAddon` + `InputGroupInput` + `InputGroupClearButton` + `InputGroupButton`），不自行拼装绝对定位容器或外置输入框外壳；左侧 `inline-start` addon 放置 `SearchOutlined` 图标；有输入时在右侧显示内置清除按钮（`common.clearInput`），其右侧为实心次级「搜索」文字按钮（`InputGroupButton` `variant="secondary"`，文案 `inspirations.searchButton`），点击立即触发搜索；高度与类型 / 分类标签组一致；输入框在工具条中可随宽度收缩但不与其它控件重叠。
- 工具条布局（2026-12-24 修订）：类型标签组与分类标签条不在同一行。
  - 桌面（≥768px）两行：第一行左侧类型标签组（固定宽，不收缩）、右侧搜索框（限定宽度约 `w-64` 级，右对齐），两者垂直居中；第二行通栏分类标签条（占满工具条宽度，最多两行，超出项收进「更多」菜单）；整体与页头、网格同宽。
  - 移动端（<768px）自上而下三段：类型标签组（整行/自适应）、分类标签条（自动折行）、搜索框整行；各控件不重叠、页面无横向溢出。
- 不显示 chips 上的计数、不显示「共 X 条灵感 / 来自 X 个来源」等结果摘要数字；服务端响应中的 `total` / `facets` 仅用于空态判断、分页游标与分面选项，不呈现在页面上。
- 搜索交互保留：输入 300ms 防抖自动筛选（trim、100 字符上限）；点击「搜索」按钮或按回车立即触发当前输入并取消在途防抖；清空输入立即重置搜索。
- 筛选变更（分类、类型、搜索）重置到第一页并重新加载，展示初始骨架；清空搜索按钮立即重置搜索条件；空态不展示数字。
- 空态与加载失败态采用极简空态（2026-12-24 修订，D10、D15）：内容居中，仅展示弱化文案与可选说明，不使用虚线边框、图标圆底或加粗标题；筛选无结果时仅展示一行文案「没有找到符合条件的作品」（英文 `No matching works`）与一个实心次级按钮「清除筛选」（英文 `Clear filters`）；列表上方不提供独立的「重置筛选」入口（搜索结果通过输入框清除按钮清空，类型与分类通过点「全部」或再次点击已选项取消）；「无启用来源」「已启用但暂无内容」空态沿用同一极简容器并保留说明文字，加载失败态保留错误说明与重试按钮。

#### 3. 卡片与网格

- 卡片固定 400×290（宽 `min(100%, 400px)`），与项目页卡片几何一致：
  - 封面区高 246px，占主体；`object-cover` 裁剪，加载失败占位与纯文本无图布局保持现有规则（见 [inspiration-hub.md](../platform/inspiration-hub.md) 规则 8「前台灵感大厅」的封面展示条款）。
  - 封面左上角仅显示来源名角标（对应参考图「官方示例」位置，文案取真实 `entry.sourceName`，固定深色半透明底 + 白字，不伪造官方标识）。
  - 信息区高 44px，仅一行「标题 + 分类」：标题左侧截断、分类右侧弱化；卡片不再堆叠描述、标签、来源署名、日期、类型徽章。
  - 卡片无可见边框（`border-transparent`）、`bg-card` 底色对比 + hover 阴影，与项目页卡片视觉一致；整卡点击打开详情弹窗的语义不变，`aria-label` 保留。
- 完整信息（描述、标签、类型、来源、署名、发布时间、许可、提示词全文、查看原帖、复制）全部仍在 `InspirationDetailDialog` 中展示，不删减详情字段。
- 网格与项目页一致：`grid-cols-1 min-[900px]:grid-cols-2 min-[1200px]:grid-cols-3 min-[1560px]:grid-cols-4 min-[2064px]:grid-cols-5 justify-items-center gap-4 mx-auto max-w-[2064px]`；常规桌面 3–4 列，超宽屏封顶 400×290 居中。

#### 4. 无限滚动与骨架

- 取消现有分页按钮与「第 start–end 条，共 total 条」摘要，改为**向下滚动懒加载**：
  - 使用 TanStack Query `useInfiniteQuery`，沿用现有 `GET /api/inspirations/entries` 的 `page` / `pageSize`（默认 20）契约，不改服务端接口、排序或分面口径；`getNextPageParam` 按 `lastPage.page * lastPage.pageSize < lastPage.total` 判断是否还有下一页。
  - 列表末尾放置 `IntersectionObserver` 哨兵，`rootMargin: "400px"` 提前预取下一页；`fetchNextPage` 单飞，已有在途请求时不重复触发；到达末页后断开观察，不发起额外请求。
  - **骨架**：首次加载与筛选切换时展示 8 张与正式卡片同尺寸（400×290）的骨架卡（封面 + 单行信息）；追加下一页时在列表尾部展示 4 张骨架卡，直到新页到达后替换；骨架沿用 `components/ui/skeleton` 与网格布局，避免布局跳动。
  - 筛选变更清空已加载页并回到第 1 页；请求失败展示现有错误提示与「重试」按钮，不静默吞错；下一页失败时保留已加载卡片并允许重试。
  - 全部加载完成后展示无数字的结束提示；空态继续区分「无启用来源」「已启用但暂无内容」「筛选无结果（提供重置）」。

#### 5. 交互与边界

- 参考图「音频 / 3D / 建筑 / 品牌 / 人物 …」等风格词与「官方示例」标识均为示例站内容，不作为本项目新增业务字段或假数据；风格维以本项目真实分类分面呈现。
- 移动端（< 768px）筛选带不横向滚动（分类最多两行、超出收进「更多」菜单），类型与搜索框不重叠、卡片单列无横向溢出；明暗主题沿用 `sidebar-*` / `card` / `muted` 等主题 token。
- 中英文 i18n 文案完整：新增搜索按钮 / 加载结束等键，移除分页与卡片中不再使用的键（如有），无硬编码用户可见文案。

## 现状盘点（已验证事实，2026-12-23）

- `/inspirations` 由 `(app)/inspirations/page.tsx` 组合 `StudioSidebar`（共享 52px 顶栏含 `headerContent` 标题与 `StudioAccountMenu`）与 `InspirationHallPage`。
- `InspirationHallPage` 当前结构：主内容 `max-w-[1200px]`；副标题；独占一行的搜索输入框；`showFilters` 为 true 时的三行 `rounded-xl border bg-card/60` 筛选面板（来源 / 分类 / 类型，chips 带计数）；结果摘要与重置；骨架 / 空态 / 错误态；`grid-cols-1 sm:2 lg:3 xl:4` 卡片网格；上一页 / 下一页分页按钮。
- `InspirationCard` 当前为带边框卡片：`aspect-[4/3]` 封面 + 类型徽章 / 分类 / 日期 + 标题 + 描述摘要 + 最多 3 个标签 + 来源与署名底栏。
- 灵感业务规则、接口与详情弹窗由 [inspiration-hub.md](../platform/inspiration-hub.md) 规则 8「前台灵感大厅」与规则 9「前台接口与性能」定义；本 Spec 只调整页面布局、卡片呈现与前端加载方式，不复制或改写其业务条款。
- 项目页卡片为 400×290、无可见边框、断点自适应居中网格（见 [web-studio-home-shell.md](web-studio-home-shell.md) 规则 2「项目页（`/project`）」）。

## 技术影响

- `web/src/app/(app)/inspirations/page.tsx` 保持 `<StudioSidebar accountMenu ... accountSettings>` 包裹；页头标题由 `InspirationHallPage` 内容区渲染。
- 修改 `web/src/features/inspiration/components/InspirationHallPage.tsx`：重排筛选带为现代工具条（桌面两行 / 移动端三行）；`useQuery` → `useInfiniteQuery`；新增 `IntersectionObserver` 哨兵与追加骨架；移除分页按钮、来源与计数摘要；保留防抖、分面数据与空态/错误逻辑；2026-12-24 去掉自身 `overflow-hidden` / `overflow-y-auto` 包裹，纵向滚动由 `StudioSidebar` 壳统一提供；随后去掉根节点自身的内边距与 `max-w-[2064px]`，内容容器留白与宽度上限按 [web-studio-home-shell.md](web-studio-home-shell.md) 规则 1「侧栏与页面壳」的壳统一内容容器执行。
- 筛选带修订（2026-12-24 用户确认并经 D5–D15 调整）：`web/src/components/ui/toggle.tsx` 增加 `chip` 变体（圆角 `rounded-lg`、柔和浅底选中态与同色 hover 态）；`components/ui/tabs.tsx` 不保留未使用的 `segmented` 变体；业务层 `InspirationHallPage.tsx` 仅组合 `ToggleGroup` `chip` 变体、`components/ui/input-group` 输入组、`Button` 与 `DropdownMenu`，删除 `CHIP_CLASS`、`Tabs` 引用、可见 `modeLabel`、分类横滚/渐隐/滚轮映射及自建搜索框绝对定位结构；分类超两行由隐藏测量条（复用 `toggleVariants` 保持同宽）按 `getBoundingClientRect` 与 `ResizeObserver` / `resize` / 字体就绪重算可见前缀并渲染「更多」菜单，无布局宽度时退化为全部展示；`useInfiniteQuery` 启用 `placeholderData: keepPreviousData`，筛选加载期间沿用上一响应渲染分类选项，内容区据 `isPlaceholderData` 保持初始骨架；响应分类名仅取 `count > 0` 的真实分类；切换类型且当前分类在目标类型下计数为 0 时，在同一状态更新中同时切换类型并清除分类（避免请求无效组合）；分类请求未返回期间切换类型的竞态由响应到达后的渲染期条件状态调整兜底清除分类并补拉结果；移除有结果时列表上方重复的重置入口及 `inspirations.resetFilters` i18n 键；同步移除或替换 `inspirations.filters.modeLabel`、`clearSearch`，新增控件无障碍标签 i18n 键并复用 `common.clearInput`、`common.more` 与 `inspirations.searchButton`；极简空态移除 `filteredDesc` 文案键并更新筛选无结果标题与操作文案。
- 修改 `web/src/features/inspiration/components/InspirationCard.tsx`：改为 400×290 封面角标 + 单行标题/分类的极简卡片；不修改 `InspirationDetailDialog`。
- 更新 `web/src/lib/i18n/zh-CN.json` 与 `en-US.json` 中灵感大厅相关文案。
- 更新 `web/src/__tests__/features/inspiration/InspirationHallPage.test.tsx` 与卡片相关测试，覆盖新筛选带结构、无限滚动追加与骨架、卡片角标与详情信息未退化。
- 同步 `specs/platform/inspiration-hub.md` 规则 8 中对前台布局与加载方式的引用（仅引用本 Spec 规则编号与标题，不复制正文），以及 `specs/README.md` 索引。
- 遵守 `web/AGENTS.md` 八.1 / 八.2：图标仅从 `components/ui/AppIcon` 获取，通用控件走 `components/ui`，features 不得互导。

## 异常与边界

- 来源停用后 `facets.sources` 仍用于区分「无启用来源」空态；前端不展示来源筛选，也不因之产生额外请求。
- 内容无封面或封面加载失败时卡片角标与标题/分类仍完整可见，不出现空角标。
- 长标题、长来源名、长分类名以 `truncate` 处理，不撑破卡片或引发横向溢出。
- 明暗主题下角标覆盖在封面上需保持对比度（固定深色半透明底 + 白字，遵循 `web/AGENTS.md` 九.2 媒体内容固定遮罩约定）。
- `IntersectionObserver` 在测试环境不可用时按「不自动加载」处理，可手动触发下一页；组件卸载时断开观察并取消在途请求（沿用 TanStack Query `signal`）。
- 滚动加载期间若筛选条件变化，旧页结果按查询键隔离，不混入新结果。

## 验收标准

1. `/inspirations` 页头在内容区显示大标题与副标题；不渲染整行顶栏，壳为 [web-studio-home-shell.md](web-studio-home-shell.md) 规则 1「侧栏与页面壳」定义的统一壳（右上角账号浮层与移动端抽屉触发固定在内容上方），与画布页壳一致。
2. 筛选带为页头下方现代前台工具条：类型与分类均为 `ToggleGroup` `chip` 柔和浅底控件（未选中幽灵态，选中与 hover 均为 `bg-muted text-foreground`，`rounded-lg`，无分段轨道与实心主题色选中态）；分类标签条两列网格最多两行、超出项收进「更多」`DropdownMenu`，选中隐藏分类自动提到可见区；切换类型时若当前分类在新类型下不存在则自动清除分类并回到「全部」（若存在则保留类型 + 分类组合筛选）；筛选加载期间经 `placeholderData: keepPreviousData` 沿用上一响应分类选项，列表请求占位期间分类选项与选中态不塌缩、不闪回「未分类」；搜索框使用 shadcn `InputGroup` 组合（左侧放大镜图标，右侧内置清除按钮 + 实心次级「搜索」文字按钮，无自建绝对定位结构），并入工具条且不与类型/分类挤在同一行（桌面两行：第一行类型 + 右置搜索框，第二行通栏分类标签条；移动端自上而下：类型 / 分类 / 搜索）；仅含「类型」与「分类」两个维度，不显示来源筛选、界面计数数字与「按类型筛选」标签；再次点击已选项回到「全部」；搜索防抖、回车或点击「搜索」按钮立即搜索、清空、重置与空态全部通过（筛选无结果为极简居中弱化文案 + 单个实心次级「清除筛选」按钮，无重复重置入口）；键盘与焦点可见。
3. 卡片为 400×290 无可见边框，仅显示封面、来源角标与标题/分类一行；点击打开详情弹窗且详情字段完整。
4. 向下滚动触发懒加载：首次与筛选切换展示 8 张骨架卡、追加下一页展示 4 张骨架卡；末页不重复请求、失败可重试；网格与项目页一致，窄屏单列无横向溢出，明暗主题对比度正常。
5. 中英文 i18n 完整；相关 Vitest、`npm run typecheck`、`npm run lint`、`npm run check:spec-links` 通过（按项目规则串行、单 worker 执行）。

## 已确认决策

- D1（2026-12-23，用户明确指示）：不显示来源筛选，只保留分类与类型两个维度；不显示任何分面计数与结果条数。
- D2（2026-12-23，用户明确指示）：改为向下滑动懒加载，并带骨架屏。
- D3（2026-12-23，方案定稿）：卡片尺寸沿用项目页 400×290（封面 246 + 信息 44），网格断点与项目页一致；搜索保留输入 300ms 防抖自动筛选，同时「搜索」按钮 / 回车立即触发并取消在途防抖。
- D4（2026-12-24，用户确认「确认并实现」）：筛选带改为现代工具条；类型与分类共用 `components/ui` 的 `ToggleGroup` 新增 `chip` 变体（D9 最终定稿），选中态与 hover 态统一为柔和浅底（见 D6）；搜索并入同一工具条；保留无计数、无来源筛选、搜索防抖与立即触发、清空与空态重置，以及再次点击已选项回到「全部」。（分类条布局后续由 D11 改为最多两行 + 「更多」菜单，搜索框由 D12 改为共享 `InputGroup` 组合。）
- D5（2026-12-24，用户反馈「全部、图片、视频、文本和全部、插画…不要放在一行比较好吧」）：类型标签组与分类标签条拆为不同行。桌面两行：第一行左侧类型标签组 + 右侧搜索框，第二行通栏分类标签条；移动端保持三行：类型、分类、搜索。工具条整体仍与页头、网格同宽。
- D6（2026-12-24，用户反馈「分类那一行，直接就把 hover 的颜色应用到选中的颜色更好吧」）：分类标签条（`chip`）选中态直接采用 hover 颜色，即未选中幽灵态为透明底 + `text-muted-foreground hover:bg-muted hover:text-foreground`，选中态为 `bg-muted text-foreground`，不使用实心主题色。
- D7（2026-12-24，用户反馈「这个胶囊是不是太圆角了」）：`chip` 圆角由 `rounded-full` 调整为 `rounded-lg`，与工具条其他控件圆角一致，不再使用全胶囊圆角。
- D8（2026-12-24，用户反馈「全部，图片那里…现在是白色的，感觉太出戏了」）：曾尝试保留 `Tabs` `segmented` 并将类型选中态改为 `bg-background text-foreground shadow-sm`；用户反馈「黑色更出戏」后由 D9 取代。
- D9（2026-12-24，用户反馈「全部，图片那里，也用分类一样的控件好吗？…黑色更出戏」）：类型行与分类行使用同一 `ToggleGroup` `chip` 柔和浅底控件，移除 `Tabs` `segmented` 分段轨道及白/黑实心选中态；`components/ui/tabs.tsx` 不保留未使用的 `segmented` 变体；类型选中态与分类一致为 `bg-muted text-foreground`、hover 同色，未选中幽灵态。
- D10（2026-12-24，用户反馈「太丑了，我感觉用截图这里的样子是不是好一点」并附筛选无结果截图）：空态改为极简居中样式，移除虚线边框、图标圆底、加粗标题与多余说明；筛选无结果仅展示弱化文案「没有找到符合条件的作品」与单个实心次级按钮「清除筛选」，并隐藏列表上方重复的「重置筛选」；「无启用来源」「已启用但暂无内容」空态与加载失败态沿用同一极简容器并保留各自说明与操作。（有结果时的独立重置入口后续由 D15 移除。）
- D11（2026-12-24，用户反馈「分类我觉得可以折成两行吧，第二行从未分类那里对齐？」并随后要求「最多两行」收敛）：分类标签条取消单行横向滚动、渐隐遮罩与滚轮映射，改为两列网格 + 右侧折行容器；「全部」固定在首列，其余分类首行与其同行、后续行起始位置与首个分类标签（如「未分类」）左对齐。自然折行在桌面会占 4 行、移动端可达 15 行，故最终定为最多两行：按实测标签宽度计算可容纳前缀，超出项收进「更多」下拉菜单（`DropdownMenu`）；选中隐藏分类时将其提前到可见区并保持选中，确保分类栏始终不超过两行。
- D12（2026-12-24，用户反馈「搜索框用 shadcn 的就好了，没必要自己做」并先后补充搜索按钮与参考图「改成这样吧」）：搜索框使用 `components/ui/input-group` 的 shadcn 组合而不是自建绝对定位结构；左侧为放大镜图标，右侧在有输入时保留内置清除按钮（`common.clearInput`）与实心次级「搜索」文字按钮（`InputGroupButton` `variant="secondary"`，立即触发搜索，与回车一致）；移除 `inspirations.clearSearch`；保留 300ms 防抖、回车立即触发与 `inspirations.searchButton` 文案键。
- D13（2026-12-24，Bug 修复，用户反馈「分类里点击的时候，会回退到未分类，在定位到我点击的分类」）：根因是分类选项此前仅由当前 `useInfiniteQuery` 的 `pages[0].facets.categories` 推导，筛选变化发起新请求时旧 `pages` 被清空或处于 pending 状态，分类栏短暂只剩选中项（或空）并在重排后看起来先回到「未分类」再定位到目标分类。修复为 `useInfiniteQuery` 启用 `placeholderData: keepPreviousData`，筛选切换请求未返回时沿用上一份响应渲染分类选项（选中分类不在其中时前置补齐），内容区据 `isPlaceholderData` 继续展示初始骨架；切换时选项与选中态即时稳定，不再塌缩。补充回归测试覆盖 pending 期间全部分类与选中态保持。
- D14（2026-12-24，Bug 修复，用户反馈「上面选全部，下面点奇幻科幻，然后点文本，下面选的还是奇幻科幻，但是文本没有这个分类」）：根因是类型与分类筛选相互独立，切换类型后未校验当前选中分类在新类型下是否可用，仍保留并回填该分类。修复：仅将服务端 `count > 0` 的分面分类视为可用分类；切换类型时若当前响应（非占位数据）显示当前分类在目标类型下计数为 0，则在同一次状态更新中同时切换类型并清除分类，只发出新类型请求，不保留无效选中态；若切换发生在分类请求未返回期间，待新响应确认当前类型下无此分类后，在渲染期条件调整中清除分类并补拉无分类的新类型结果；若目标类型下分类仍存在（计数 > 0）则保留组合筛选。补充正常切换与加载中切换两条回归测试。
- D15（2026-12-24，用户选中列表上方「重置筛选」并询问「这个还有必要存在么」，随后指示「清掉吧」）：该入口与类型/分类点「全部」、搜索框清除按钮功能重叠，有结果时不再渲染列表上方「重置筛选」，并移除 `inspirations.resetFilters` i18n 键；仅在筛选无结果的空态保留「清除筛选」按钮（复用同一重置处理函数）。

## 待确认事项

- 无。

## 当前状态

- 状态：**已确认**（2026-12-23 起草并实现，实现随 `5b2c500c` 提交；2026-12-24 页头壳随统一壳修订；2026-12-24 用户确认筛选带修订（D4）并授权实现，按 D5–D15 完成交互、视觉与 Bug 修复调整，工作区改动尚未提交，待用户验收后由用户设为「已实现」）。
- 已实现内容（工作区未提交）：
  - 页头与筛选带：延续 [web-studio-home-shell.md](web-studio-home-shell.md) 规则 1「侧栏与页面壳」的统一壳；`web/src/components/ui/toggle.tsx` 新增 `chip` 变体（`rounded-lg`，未选中 `text-muted-foreground hover:bg-muted hover:text-foreground`，选中与 hover 均为 `bg-muted text-foreground`）；`components/ui/tabs.tsx` 保持原状，不保留未使用的 `segmented` 变体；`InspirationHallPage.tsx` 以两个 `ToggleGroup type="single" variant="chip"` 分别渲染类型与分类，桌面两行（类型左 + 右置搜索框，分类通栏第二行）、移动端三行（类型 / 分类 / 搜索）；分类条两列网格最多两行，超出项收进「更多」`DropdownMenu`（`common.more`），选中隐藏分类自动提前到可见区；仅将服务端 `count > 0` 的分面分类视为可用分类；切换类型时若当前分类在新类型下不存在则自动清除分类并回到「全部」（正常切换在事件中原子清除且只请求新类型，加载中切换由新响应到达后的渲染期派生条件清除并补拉），若存在则保留类型 + 分类组合筛选（D14）；`useInfiniteQuery` 启用 `placeholderData: keepPreviousData`，筛选加载期沿用上一响应渲染分类选项且内容区保持 8 张初始骨架，修复点击分类时选项塌缩/闪回「未分类」（D13）；搜索框直接组合 `InputGroup`（左侧 `SearchOutlined` addon、内置清除按钮 `common.clearInput`、右侧实心次级 `inspirations.searchButton`「搜索」文字按钮），保留 300ms 防抖、回车/按钮立即搜索与清空立即重置；移除有结果时列表上方的重复重置入口（D15）；移除 `CHIP_CLASS`、`Tabs` 引用、可见筛选标签、来源筛选与全部计数、分类横滚/渐隐/滚轮映射；i18n 移除 `resetFilters`、`clearSearch`、`filters.categoryLabel/modeLabel`、`empty.filteredDesc`，新增 `filters.categoryAriaLabel/modeAriaLabel` 并复用 `common.clearInput`、`common.more`、`inspirations.searchButton`。
  - 空态：`EmptyBlock` 改为无边框、无图标、无加粗标题的极简居中容器；筛选无结果仅一行弱化文案「没有找到符合条件的作品」+ `Button variant="secondary"` 「清除筛选」；无来源 / 无内容保留说明，加载失败保留错误说明与重试按钮；移除 `inspirations.empty.filteredDesc`。
- 已验证（2026-12-24 最终实现，定向测试与静态检查）：`InspirationHallPage.test.tsx` 17 用例与 `ToggleGroup.test.tsx` 2 用例通过（覆盖 chip 变体、分类两行「更多」溢出与隐藏分类选中、pending 期间选项与选中态不塌缩、正常切换类型清除失效分类且不请求无效组合、加载中切换类型由响应兜底清除分类并补拉、有结果且存在筛选时不渲染列表上方重置入口）；`npm run typecheck` 通过；`npm run lint`（web + server）0 error / 9 既有 web warning；`npm run check:spec-links` 通过（Markdown 链接 783 条，路径引用 1569 处）。
- 已验证（浏览器预览 `/inspirations`，2026-12-24）：桌面 1530×1077 工具条 x=280..1490、类型组 248×36、搜索 `InputGroup` 256×36（左 addon 24×28，有输入时清除按钮 24×24 + 「搜索」按钮 50×28 均位于容器内），分类条高 80px 最多 2 行、23 个可见 radio + 「更多」（菜单 17 项）、第二行 x=344 与首个分类对齐、无横向溢出；移动端 375×812 三行分别为类型 / 分类 / 搜索（y=154/202/294，均高 36），分类条高 80px、第二行 x=80 与首个分类对齐、6 个可见 radio + 「更多」、`scrollWidth=clientWidth=375`；分类点击真实网络期间 radio 数 23 与高 80px 保持不变、24 个骨架脉冲（8 张卡）替代旧卡、选中立即为「奇幻科幻」，无闪回「未分类」；「更多」可键盘 Enter 打开、Escape 关闭并回焦触发器；真实数据联动：选「奇幻科幻」后切「视频」保留分类并请求 `category=奇幻科幻&mode=video`，切「图片」或「文本」自动回「全部」并只请求 `mode=image` / `mode=text`（无无效组合请求）；搜索按钮立即触发 `q=京都`，清除按钮立即清空并重置；D15 后选「奇幻科幻」有结果时页面上无「重置筛选」按钮，切「文本」进入筛选无结果空态后仅出现单个「清除筛选」且无「重置筛选」，类型为「文本」、分类回落「全部」；深/浅色主题下 chip 选中/未选中与空态文案/次级按钮均解析为预期主题 token；当前加载页面无新增运行时错误（控制台历史中的报错均标记 `from an earlier page load`，为开发期间旧 HMR 中间态残留）。
- 已验证（全量 web Vitest，单 worker，2026-12-24）：397 个测试文件 / 4101 个用例全部通过（441.60s）。
