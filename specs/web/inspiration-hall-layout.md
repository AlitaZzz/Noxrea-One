# 灵感大厅页面结构对齐（Inspiration Hall Layout）

状态：已实现（2026-12-23 起草并实现，实现随 `5b2c500c` 提交；2026-12-24 页头壳随统一壳修订；2026-12-24 用户确认筛选带修订（D4）并按规则 2「筛选带结构」实现（含 D5–D15 交互、视觉与 Bug 修复调整）；2026-12-25 用户确认瀑布流修订（D16「就按你的建议来吧」）：规则 3「卡片与网格」改为按原图比例的瀑布流、规则 4「无限滚动与骨架」改为不等高瀑布流骨架；同日按用户反馈完成纯封面修订（D17：去掉来源角标与底部信息行，标题移至封面左上角角标）、视频标识修订（D18）、取消比例钳制的完整显示修订（D19）与 SSR 首屏骨架修复（D20），实现随 `437c0c95` / `310c9fc1` 提交并推送至 `main`，2026-12-25 用户明确将状态设为「已实现」；2026-12-27 用户确认切换与入场过渡修订（D21）并将状态设为「已实现」，实现随 `7105d0ba` / `ac51a7db` 提交；「已确认」「已实现」仅由用户明确设置。）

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
  2. **分类标签条**：与类型标签组共用同一 `ToggleGroup` `chip` 变体，含「全部」与真实分类（仅将服务端 `count > 0` 的分面分类视为可用分类；服务端回显的 0 计数选中项不作为可用分类，选中分类可在加载占位期间回填显示，待新响应确认不可用后清除）。分类与类型联动：切换类型时，若当前选中的分类在目标类型下不存在（当前响应当前分类的 `facets.modes[目标类型]` 为 0，或新响应可用分类不包含该分类），在同一交互或响应到达时清除分类筛选并回到「全部」，仅以新类型（不携带旧分类）请求；若目标类型下该分类仍存在（计数 > 0），保留类型与分类的组合筛选。未选中项为幽灵态（透明底、`text-muted-foreground hover:bg-muted hover:text-foreground`），选中项直接采用与 hover 一致的柔和浅底态（`bg-muted text-foreground`），不使用实心主题色，去除统一描边小药丸；圆角使用 `rounded-lg`（不使用 `rounded-full`）；再次点击已选分类取消该筛选并回到「全部」。分类标签条不再横向滚动：`ToggleGroup` 采用两列网格，首列放置「全部」，其余分类位于第二列的 `flex-wrap` 容器内；首行分类与「全部」同行，后续各行起始位置均与首个分类标签（如「未分类」）左对齐；长分类名保持 `truncate`（`max-w-40`）。分类标签条最多占两行：按可用宽度与各标签实测宽度计算折行，若全部标签与「更多」入口无法在两行内放下，则保留能放下的前缀分类，其余收进「更多」下拉菜单（`DropdownMenu`，复用 `common.more`）；当前选中分类若被收进菜单，则自动提到可见区并保持选中态，分类栏始终不超过两行。加载期间（分类切换等重新请求未返回时）通过 TanStack Query `placeholderData: keepPreviousData` 保留上一份响应：分类选项沿用上一响应的 `facets.categories`（选中分类不在其中时前置补齐），内容区在占位数据期间保留上一份结果并淡化（骨架延迟与入场动画见规则 4「无限滚动与骨架」）；标签条不清空或回退为仅当前选中项，避免塌缩与视觉上闪回「未分类」；选中态由本地筛选状态即时保持。
  3. **搜索框**：并入同一工具条，不再独占一行；使用 `components/ui/input-group` 的 shadcn 组合（`InputGroup` + `InputGroupAddon` + `InputGroupInput` + `InputGroupClearButton` + `InputGroupButton`），不自行拼装绝对定位容器或外置输入框外壳；左侧 `inline-start` addon 放置 `SearchOutlined` 图标；有输入时在右侧显示内置清除按钮（`common.clearInput`），其右侧为实心次级「搜索」文字按钮（`InputGroupButton` `variant="secondary"`，文案 `inspirations.searchButton`），点击立即触发搜索；高度与类型 / 分类标签组一致；输入框在工具条中可随宽度收缩但不与其它控件重叠。
- 工具条布局（2026-12-24 修订）：类型标签组与分类标签条不在同一行。
  - 桌面（≥768px）两行：第一行左侧类型标签组（固定宽，不收缩）、右侧搜索框（限定宽度约 `w-64` 级，右对齐），两者垂直居中；第二行通栏分类标签条（占满工具条宽度，最多两行，超出项收进「更多」菜单）；整体与页头、网格同宽。
  - 移动端（<768px）自上而下三段：类型标签组（整行/自适应）、分类标签条（自动折行）、搜索框整行；各控件不重叠、页面无横向溢出。
- 不显示 chips 上的计数、不显示「共 X 条灵感 / 来自 X 个来源」等结果摘要数字；服务端响应中的 `total` / `facets` 仅用于空态判断、分页游标与分面选项，不呈现在页面上。
- 初始加载期间工具条即渲染（2026-12-25 修订，D20：查询 pending 时 `showFilters` 为 true，类型标签组与搜索框可用，分类标签条仅「全部」直到分类分面返回），避免 SSR / 加载首屏缺工具条造成布局跳动；无启用来源空态与加载失败态仍不展示工具条。
- 搜索交互保留：输入 300ms 防抖自动筛选（trim、100 字符上限）；点击「搜索」按钮或按回车立即触发当前输入并取消在途防抖；清空输入立即重置搜索。
- 筛选变更（分类、类型、搜索）重置到第一页并重新加载，切换期间保留上一份结果淡化、超过延迟仍未返回才展示初始骨架（见规则 4「无限滚动与骨架」）；清空搜索按钮立即重置搜索条件；空态不展示数字。
- 空态与加载失败态采用极简空态（2026-12-24 修订，D10、D15）：内容居中，仅展示弱化文案与可选说明，不使用虚线边框、图标圆底或加粗标题；筛选无结果时仅展示一行文案「没有找到符合条件的作品」（英文 `No matching works`）与一个实心次级按钮「清除筛选」（英文 `Clear filters`）；列表上方不提供独立的「重置筛选」入口（搜索结果通过输入框清除按钮清空，类型与分类通过点「全部」或再次点击已选项取消）；「无启用来源」「已启用但暂无内容」空态沿用同一极简容器并保留说明文字，加载失败态保留错误说明与重试按钮。

#### 3. 卡片与网格

- 瀑布流布局（2026-12-25 修订，D16）：卡片不再固定 400×290 等高网格，改为按列分配的瀑布流。列数断点沿用 1 / 2 / 3 / 4 / 5 列（`<900px` / `≥900px` / `≥1200px` / `≥1560px` / `≥2064px`）；列宽随内容容器自适应并封顶 400px，列间距 16px，整体在内容容器内居中（`max-w-[2064px]`）。
- 卡片宽度跟随列宽（上限 400px），高度完全由封面比例决定（纯封面卡片，无底部信息行，2026-12-25 修订 D17）：
  - 封面按公开接口下发的镜像封面真实宽高（`coverWidth` / `coverHeight`，见 [inspiration-hub.md](../platform/inspiration-hub.md) 规则 9「前台接口与性能」）以原图比例完整展示，不裁剪、不钳制比例范围（D19）；卡片高度完全跟随原图比例（极端竖图 / 超宽图会形成较高或较矮的卡片，如 9:16 竖图完整显示）。图片加载前即按比例确定封面框高度，图片加载完成后不产生跳动。
  - 无封面、封面宽高缺失或封面加载失败的条目统一使用固定 `4:3` 高度占位：`coverUrl` 存在但加载失败显示现有「封面不可用」占位，纯文本 / `cover_status = none` 保持无图布局（见 [inspiration-hub.md](../platform/inspiration-hub.md) 规则 8「前台灵感大厅」的封面展示条款）。
  - 封面左上角仅展示标题角标（2026-12-25 修订 D17：替代原来源名角标；文案取真实 `entry.title`，单行截断，普通条目 `max-w-[calc(100%-20px)]`、视频条目 `max-w-[calc(100%-56px)]` 避让播放标识，固定深色半透明底 + 白字）；卡片不再显示来源名、底部信息行、分类、描述、标签、署名、日期、类型徽章。
  - 视频条目（`mode === "video"`）在封面右上角显示播放标识（2026-12-25 修订 D18）：黑色半透明圆底（`bg-black/60`）+ 白色 `PlayIcon`，装饰性 `aria-hidden`，不拦截点击；图片与文本条目不显示该标识。
  - 卡片无可见边框（`border-transparent`）、`bg-card` 底色对比 + hover 阴影，与项目页卡片视觉一致；整卡点击打开详情弹窗的语义不变，`aria-label` 保留。
- 列分配：条目按列表顺序依次放入当前累计高度最矮的列（高度相同取索引靠前的列）；追加下一页时只把新条目继续放入最矮列，不移动已加载的卡片；列数变化时按同一规则重新分列。每列为独立纵向容器，不使用 CSS multi-column（其追加会整列重排）。高度按“列宽 × 比例 + 列间距”估算，用于列分配。
- 完整信息（标题、分类、描述、标签、类型、来源、署名、发布时间、许可、提示词全文、查看原帖、复制）全部仍在 `InspirationDetailDialog` 中展示，不删减详情字段。
- 键盘 / 读屏顺序为列优先（列内自上而下）；窄屏单列无横向溢出。

#### 4. 无限滚动与骨架

- 取消现有分页按钮与「第 start–end 条，共 total 条」摘要，改为**向下滚动懒加载**：
  - 使用 TanStack Query `useInfiniteQuery`，沿用现有 `GET /api/inspirations/entries` 的 `page` / `pageSize`（默认 20）契约，不改服务端接口、排序或分面口径；`getNextPageParam` 按 `lastPage.page * lastPage.pageSize < lastPage.total` 判断是否还有下一页。
  - 列表末尾放置 `IntersectionObserver` 哨兵，`rootMargin: "400px"` 提前预取下一页；`fetchNextPage` 单飞，已有在途请求时不重复触发；到达末页后断开观察，不发起额外请求。
  - **骨架**：首次加载立即展示 8 张骨架卡；筛选切换时保留上一份结果并淡化，请求超过约 180ms 仍未返回（或上一份结果为空、没有可保留的旧条目）才展示 8 张骨架卡；追加下一页时展示 4 张（2026-12-25 修订，D16 / D17 / D20；2026-12-27 修订，D21）；骨架卡与正式卡片同宽同形态（纯封面块，无信息行），封面按预设的 `4:3 / 16:9 / 1:1 / 3:4` 等比例交替形成不等高；沿用 `components/ui/skeleton`。首次加载与筛选切换的骨架采用不依赖客户端 JS 测量的响应式 CSS 网格（`grid-cols-1 min-[900px]:grid-cols-2 min-[1200px]:grid-cols-3 min-[1560px]:grid-cols-4 min-[2064px]:grid-cols-5 justify-items-center gap-4 mx-auto max-w-[2064px]`、卡片 `w-full max-w-[400px]`），SSR 首屏即呈现与最终一致的列数；追加下一页骨架按瀑布流列分配规则排在既有卡片之后，新页到达后仅用正式卡片替换尾部骨架，不移动已加载卡片。
  - **切换与入场过渡**（2026-12-27 修订，D21）：筛选切换请求未返回期间旧结果网格保留并淡化（约 200ms 透明度过渡、不可交互），超过延迟仍未返回或没有可保留旧条目才切换为骨架；延迟骨架标记只属于当轮占位，离开占位即失效；新结果集首屏到达时网格整体淡入上移（约 200ms），首屏卡片按列内顺序错峰（每级 30ms、最多 5 级、单张约 200ms）；仅随该结果集首屏到达的条目参与入场动画，「加载更多」追加的卡片与同一结果集后台刷新新增的条目不参与；占位期间切回仍有效的已缓存筛选复用同一网格 DOM，不重挂载、不重播入场；已展示结果仅在结果集静止后的再次刷新（如窗口聚焦重新校验）中淡化提示，新结果集到达时的后台校验不淡化；筛选芯片选中态背景与文字以约 150ms 过渡切换；所有动画与过渡在 `prefers-reduced-motion: reduce` 下禁用。
  - 筛选变更清空已加载页并回到第 1 页；请求失败展示现有错误提示与「重试」按钮，不静默吞错；下一页失败时保留已加载卡片并允许重试。
  - 全部加载完成后展示无数字的结束提示；空态继续区分「无启用来源」「已启用但暂无内容」「筛选无结果（提供重置）」。

#### 5. 交互与边界

- 参考图「音频 / 3D / 建筑 / 品牌 / 人物 …」等风格词与「官方示例」标识均为示例站内容，不作为本项目新增业务字段或假数据；风格维以本项目真实分类分面呈现。
- 移动端（< 768px）筛选带不横向滚动（分类最多两行、超出收进「更多」菜单），类型与搜索框不重叠、瀑布流单列（列宽封顶 400px 居中）无横向溢出；明暗主题沿用 `sidebar-*` / `card` / `muted` 等主题 token。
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
- 修改 `web/src/features/inspiration/components/InspirationCard.tsx`：改为纯封面瀑布流卡片（封面按真实宽高比完整展示，缺省 4:3）+ 封面左上角悬浮标题角标 + 视频条目右上角播放标识（D17 / D18 / D19），不含来源角标与底部信息行；不修改 `InspirationDetailDialog`。
- 瀑布流修订（2026-12-25，D16）：
  - 服务端：`server/services/inspiration/cover.ts` 的转码返回输出 WebP 实际宽高；`server/services/inspiration/sync.ts` 与 `covers-cleanup.ts` 在封面成功 / 清空 / 降级失败时同步写入 / 清空 `cover_width` / `cover_height`；`prisma/schema.prisma` 的 `InspirationEntry` 新增 `coverWidth` / `coverHeight`（可空 INTEGER）并生成迁移；`server/services/inspiration/query.ts` 公开投影下发 `coverWidth` / `coverHeight`（仅封面就绪时非空）；`shared/inspirations.ts` 的 `InspirationPublicEntry` 增加两字段；现有就绪封面按存储对象元数据回填宽高一次。
  - 前端：`InspirationHallPage.tsx` 的等高 `GRID_CLASS` 改为瀑布流容器（按列数断点与实测列宽渲染列容器，条目按最矮列分配，复用卡片 / 骨架）；`InspirationCard.tsx` 改为纯封面 + 标题角标（比例来自 `coverWidth` / `coverHeight` 真实宽高，D19 不钳制），不再固定 290px / 246px 且无底部信息行；`inspiration-masonry.ts` 承载原图比例取值、列数 / 列宽计算与最矮列分配纯函数；首次 / 筛选切换骨架改为响应式 CSS 网格（D20），追加骨架按瀑布流列分配排布；同步移除卡片已不再使用的 `inspirations.card.publishedAt` / `inspirations.card.source` i18n 键。
  - 同步 `specs/platform/inspiration-hub.md` 规则 2「解析、归一化与内容安全」、规则 5「封面镜像与存储生命周期」与规则 9「前台接口与性能」中封面宽高字段与公开投影的条款。
- 更新 `web/src/lib/i18n/zh-CN.json` 与 `en-US.json` 中灵感大厅相关文案。
- 更新 `web/src/__tests__/features/inspiration/InspirationHallPage.test.tsx` 与卡片相关测试，覆盖新筛选带结构、无限滚动追加与骨架、卡片角标与详情信息未退化。
- 同步 `specs/platform/inspiration-hub.md` 规则 8 中对前台布局与加载方式的引用（仅引用本 Spec 规则编号与标题，不复制正文），以及 `specs/README.md` 索引。
- 遵守 `web/AGENTS.md` 八.1 / 八.2：图标仅从 `components/ui/AppIcon` 获取，通用控件走 `components/ui`，features 不得互导。
- 切换与入场过渡修订（2026-12-27，D21）：新增 `web/src/features/inspiration/components/inspiration-presentation.ts` 承载结果区呈现模型（`ResultPresentationState`、`settleResultPresentation`、`useResultPresentation`），区分首次加载骨架、切换占位（延迟骨架）与已落定结果，登记已呈现结果集签名 / 入场令牌 / 随首屏到达的条目 id，并在观察到无在途请求后标记静止以限定后台刷新淡化；`InspirationHallPage.tsx` 移除内联延迟骨架计时、入场令牌 ref 与渲染期首屏 id 反查，`renderMasonry` 只消费显式 `switching` / `refreshing` 选项（入场类属于已呈现结果集并保持稳定，仅按入场令牌 key 重挂载重播），卡片入场资格在构造瀑布流条目时写入 `MasonryCell.entrance`，网格 key 取呈现模型的入场令牌；`web/src/components/ui/toggle.tsx` 过渡包含 `background-color` 并遵守 `motion-reduce`；新增 `web/src/__tests__/features/inspiration/inspiration-presentation.test.ts`，并更新 `InspirationHallPage.test.tsx` 与 `ToggleGroup.test.tsx`。

## 异常与边界

- 来源停用后 `facets.sources` 仍用于区分「无启用来源」空态；前端不展示来源筛选，也不因之产生额外请求。
- 内容无封面或封面加载失败时标题角标仍完整可见，不出现空角标；无封面或封面宽高缺失的卡片封面区固定为 4:3 高度。
- 极端比例封面按原图比例完整展示，不裁剪、不拉伸；卡片高度随比例变化（9:16 等竖图会较高），长标题以 `truncate` 处理（角标单行截断），不撑破卡片或引发横向溢出。
- 列数随视口变化时按同一最矮列规则重新分列；列宽以容器实测宽度计算（封顶 400px），测量不可用时（测试环境无 ResizeObserver）按单列与 400px 宽度退化，卡片与骨架仍可渲染。
- 明暗主题下角标覆盖在封面上需保持对比度（固定深色半透明底 + 白字，遵循 `web/AGENTS.md` 九.2 媒体内容固定遮罩约定）。
- `IntersectionObserver` 在测试环境不可用时按「不自动加载」处理，可手动触发下一页；组件卸载时断开观察并取消在途请求（沿用 TanStack Query `signal`）。
- 滚动加载期间若筛选条件变化，旧页结果按查询键隔离，不混入新结果。

## 验收标准

1. `/inspirations` 页头在内容区显示大标题与副标题；不渲染整行顶栏，壳为 [web-studio-home-shell.md](web-studio-home-shell.md) 规则 1「侧栏与页面壳」定义的统一壳（右上角账号浮层与移动端抽屉触发固定在内容上方），与画布页壳一致。
2. 筛选带为页头下方现代前台工具条：类型与分类均为 `ToggleGroup` `chip` 柔和浅底控件（未选中幽灵态，选中与 hover 均为 `bg-muted text-foreground`，`rounded-lg`，无分段轨道与实心主题色选中态）；分类标签条两列网格最多两行、超出项收进「更多」`DropdownMenu`，选中隐藏分类自动提到可见区；切换类型时若当前分类在新类型下不存在则自动清除分类并回到「全部」（若存在则保留类型 + 分类组合筛选）；筛选加载期间经 `placeholderData: keepPreviousData` 沿用上一响应分类选项，列表请求占位期间分类选项与选中态不塌缩、不闪回「未分类」；搜索框使用 shadcn `InputGroup` 组合（左侧放大镜图标，右侧内置清除按钮 + 实心次级「搜索」文字按钮，无自建绝对定位结构），并入工具条且不与类型/分类挤在同一行（桌面两行：第一行类型 + 右置搜索框，第二行通栏分类标签条；移动端自上而下：类型 / 分类 / 搜索）；仅含「类型」与「分类」两个维度，不显示来源筛选、界面计数数字与「按类型筛选」标签；再次点击已选项回到「全部」；搜索防抖、回车或点击「搜索」按钮立即搜索、清空、重置与空态全部通过（筛选无结果为极简居中弱化文案 + 单个实心次级「清除筛选」按钮，无重复重置入口）；键盘与焦点可见。
3. 列表为瀑布流：列数断点与项目页一致（1–5 列），列宽自适应封顶 400px；卡片无可见边框，封面按 `coverWidth` / `coverHeight` 的真实比例完整展示（不裁剪），无封面 / 比例缺失 / 加载失败为 4:3 占位；卡片为纯封面形态，仅显示封面、左上角标题角标与视频条目右上角播放标识（不显示来源角标、底部信息行与分类）；条目按最矮列分配，追加下一页不移动已加载卡片；点击打开详情弹窗且详情字段完整。
4. 向下滚动触发懒加载：首次加载立即展示 8 张不等高瀑布流骨架卡（响应式 CSS 网格，SSR 首屏即按视口断点分列，初始加载期间筛选带已渲染）；筛选切换期间保留旧结果淡化、超过延迟仍未返回才显示 8 张骨架，新结果首屏以淡入错峰入场且加载更多追加卡片不参与；追加下一页展示 4 张骨架卡；末页不重复请求、失败可重试；瀑布流窄屏单列无横向溢出，明暗主题对比度正常。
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
- D16（2026-12-25，用户确认「就按你的建议来吧」）：前台大厅卡片由等高网格改为瀑布流——列数断点沿用 1–5 列，列宽自适应封顶 400px；封面按原图比例展示并钳制在 `16:9`（最宽）～`3:4`（最高），极端比例以 `object-cover` 裁剪（钳制由 D19 取消，改为原图比例完整展示）；无封面 / 比例缺失条目固定 4:3 高度占位；条目按最矮列分配、追加不重排已加载卡片；封面真实宽高在转码时记录（`inspiration_entries.cover_width` / `cover_height`）并经公开接口 `coverWidth` / `coverHeight` 下发，现有封面回填一次；骨架改为不等高瀑布流骨架。
- D17（2026-12-25，用户反馈「左上角显示的是来源，是不是可以替换成标题？」「底部要不要留？我感觉没必要」「看图的时候不就知道是什么分类了么」）：卡片改为纯封面形态——移除来源角标与底部 44px「标题 + 分类」信息行；封面左上角改为悬浮标题角标（文案取 `entry.title`，单行截断，固定深色半透明底 + 白字）；分类与来源不在卡片展示（封面本身已表达分类内容，来源不在浏览决策内），完整信息均在详情弹窗展示；列分配高度与骨架同步去掉信息行，骨架卡为纯封面块。
- D18（2026-12-25，用户反馈「现在唯一缺的就是视频的标识了吧」）：纯封面卡片下视频条目封面为静态图、与图片条目无法区分，故在视频条目封面右上角加播放标识（`mode === "video"`，黑色半透明圆底 + 白色 `PlayIcon`，装饰性 `aria-hidden`，不拦截点击）；图片与文本条目不显示。
- D19（2026-12-25，用户反馈「感觉瀑布流还是没把图显示完全？」）：取消 D16 的 16:9～3:4 比例钳制与裁剪，卡片封面按 `coverWidth` / `coverHeight` 真实比例完整展示，卡片高度完全跟随原图比例（现有数据中约 242 张偏高、49 张超宽不再被裁，其中 9:16 竖图完整显示为约 0.5625 比例；极端竖图会形成较高卡片）；无封面 / 宽高缺失 / 加载失败仍按 4:3 固定占位。
- D20（2026-12-25，Bug 修复，用户反馈「浏览器输入 localhost:3000/ 回车之后会显示图中的样子（单列骨架、无筛选带），刷新一下才正常」）：根因是瀑布流列数与列宽依赖客户端 `useLayoutEffect` 实测，SSR 与 hydration 前只能渲染默认单列 400px，且筛选带仅在拿到数据后渲染（`showFilters` 为 false）；输入 `/` 经 proxy 重定向到 `/inspirations` 后，首访 dev 按需编译使 SSR HTML 停留明显，刷新命中已编译资源后恢复正常。修复：首次加载与筛选切换骨架改为不依赖 JS 测量的响应式 CSS 网格（断点与最终列数一致，卡片上限 400px），初始加载期间即渲染筛选带（类型 / 搜索可用，分类仅有「全部」）；追加下一页骨架仍按瀑布流列分配。补充回归测试与 SSR HTML 检查。
- D21（2026-12-27，用户确认动画方案「按方案实现」，随后指示「重构这三处」并「检查下是否有bug，死代码」）：筛选切换不再硬切骨架，改为过渡式——占位期间旧结果保留淡化、超过 180ms 仍未返回或没有可保留旧条目才显示骨架（延迟骨架标记只属于当轮占位）；新结果集首屏网格淡入上移 + 卡片按列内顺序错峰（30ms / 级、最多 5 级、单张 200ms）；仅随首屏到达的条目参与入场，加载更多与后台刷新新增的条目不参与；占位期间切回仍有效的已缓存筛选复用同一网格 DOM、不重播入场（入场类属于已呈现结果集且保持稳定，仅按入场令牌重挂载重播）；后台刷新淡化仅作用于已静止结果集的再次刷新；chip 选中态背景约 150ms 过渡；减少动态效果时禁用动画与过渡。呈现规则集中到结果区呈现模型（`inspiration-presentation.ts`），入场资格在构造瀑布流条目时确定，渲染层只消费显式选项。

## 待确认事项

- 无。

## 当前状态

- 状态：**已实现**（2026-12-23 起草并实现，实现随 `5b2c500c` 提交；2026-12-24 页头壳随统一壳修订；2026-12-24 用户确认筛选带修订（D4）并授权实现，按 D5–D15 完成交互、视觉与 Bug 修复调整，筛选带改动随 `a10ba4c3` / `2f2374b2` 提交；2026-12-25 用户确认瀑布流修订（D16）并完成纯封面（D17）、视频标识（D18）、完整比例显示（D19）与 SSR 首屏骨架修复（D20），实现随 `437c0c95` / `310c9fc1` 提交并推送至 `main`，2026-12-25 用户明确将状态设为「已实现」；2026-12-27 用户确认切换与入场过渡修订（D21）并将状态设为「已实现」，实现随 `7105d0ba` / `ac51a7db` 提交）。
- 已实现内容（2026-12-25 瀑布流与纯封面 / 视频标识 / 完整比例 / SSR 首屏修订，已随 `437c0c95` / `310c9fc1` 提交并推送至 `main`）：
  - 服务端：`cover.ts` 转码返回输出 WebP 实际宽高；`sync.ts` / `covers-cleanup.ts` 在封面成功 / 清空 / 降级失败时写入或清空 `cover_width` / `cover_height`；迁移 `20261224172617_add-inspiration-cover-dimensions` 新增两列；`query.ts` 公开投影下发 `coverWidth` / `coverHeight`（仅封面就绪时非空）；新增回填脚本 `scripts/inspirations/backfill-cover-dimensions.mts` 与 `npm run inspirations:backfill-cover-dims`；开发库已执行 `db:migrate:deploy` 并回填 1057 个封面 / 1057 条条目（失败 0，ready 封面宽高缺失 0）。
  - 前端：`inspiration-masonry.ts` 承载原图比例取值（宽高缺失 / 非法按 4:3 占位，D19 不再钳制）、列数断点（1–5 列）、列宽自适应上限 400px 与最矮列分配纯函数；`InspirationHallPage.tsx` 以瀑布流列容器替代等高网格（视口断点列数 + 容器实测宽度，无布局宽度退化为单列 400px），首次 / 筛选切换骨架改为响应式 CSS 网格（D20，SSR 首屏列数正确）且初始加载期间即渲染筛选带，追加骨架按瀑布流列排布；`InspirationCard.tsx` 改为纯封面 + 封面左上角标题角标 + 视频条目封面右上角播放标识（无来源角标、无底部信息行、无分类）；`InspirationDetailDialog` 未改动。
- 已实现内容（筛选带修订，已提交）：
  - 页头与筛选带：延续 [web-studio-home-shell.md](web-studio-home-shell.md) 规则 1「侧栏与页面壳」的统一壳；`web/src/components/ui/toggle.tsx` 新增 `chip` 变体（`rounded-lg`，未选中 `text-muted-foreground hover:bg-muted hover:text-foreground`，选中与 hover 均为 `bg-muted text-foreground`）；`components/ui/tabs.tsx` 保持原状，不保留未使用的 `segmented` 变体；`InspirationHallPage.tsx` 以两个 `ToggleGroup type="single" variant="chip"` 分别渲染类型与分类，桌面两行（类型左 + 右置搜索框，分类通栏第二行）、移动端三行（类型 / 分类 / 搜索）；分类条两列网格最多两行，超出项收进「更多」`DropdownMenu`（`common.more`），选中隐藏分类自动提前到可见区；仅将服务端 `count > 0` 的分面分类视为可用分类；切换类型时若当前分类在新类型下不存在则自动清除分类并回到「全部」（正常切换在事件中原子清除且只请求新类型，加载中切换由新响应到达后的渲染期派生条件清除并补拉），若存在则保留类型 + 分类组合筛选（D14）；`useInfiniteQuery` 启用 `placeholderData: keepPreviousData`，筛选加载期沿用上一响应渲染分类选项且内容区保持 8 张初始骨架，修复点击分类时选项塌缩/闪回「未分类」（D13）；搜索框直接组合 `InputGroup`（左侧 `SearchOutlined` addon、内置清除按钮 `common.clearInput`、右侧实心次级 `inspirations.searchButton`「搜索」文字按钮），保留 300ms 防抖、回车/按钮立即搜索与清空立即重置；移除有结果时列表上方的重复重置入口（D15）；移除 `CHIP_CLASS`、`Tabs` 引用、可见筛选标签、来源筛选与全部计数、分类横滚/渐隐/滚轮映射；i18n 移除 `resetFilters`、`clearSearch`、`filters.categoryLabel/modeLabel`、`empty.filteredDesc`，新增 `filters.categoryAriaLabel/modeAriaLabel` 并复用 `common.clearInput`、`common.more`、`inspirations.searchButton`。
  - 空态：`EmptyBlock` 改为无边框、无图标、无加粗标题的极简居中容器；筛选无结果仅一行弱化文案「没有找到符合条件的作品」+ `Button variant="secondary"` 「清除筛选」；无来源 / 无内容保留说明，加载失败保留错误说明与重试按钮；移除 `inspirations.empty.filteredDesc`。
- 已验证（2026-12-25 瀑布流修订，定向测试与静态检查）：`InspirationHallPage.test.tsx` 21 用例与 `inspiration-masonry.test.ts` 8 用例通过（覆盖真实比例完整展示 / 4:3 占位、视频播放标识与标题角标避让、列数断点与列宽、最矮列分配与追加不改既有列归属、不等高纯封面骨架、卡片不显示来源 / 分类 / 底栏）；服务端灵感相关 5 个测试文件 66 用例通过（adapters 23、http-cover 14、query 5、sync 14、http/routes/inspirations 10，覆盖转码宽高返回、同步成功写入 / 失败清空 / 清理置 failed 清空、公开投影下发与仅就绪非空）；`npm run typecheck` 通过；`npm run lint` 0 error / 9 既有 web warning；`npm run check:spec-links` 通过。
- 已验证（2026-12-25 全量服务端）：`npm run test:server` 188 个测试文件通过 / 1 个无关用例失败（`server/__tests__/crud/user.test.ts`「并发首注册全部成功且只产生一个 admin」断言失败，单独重跑该文件 8/8 通过，属既有并发时序抖动，非本次改动范围）；2511 passed / 14 skipped。
- 已验证（全量 web Vitest，单 worker，2026-12-25）：403 个测试文件 / 4176 个用例全部通过（445.01s）。
- 已验证（2026-12-25 D20 SSR 首屏修复，定向测试与静态检查）：`curl http://localhost:3000/inspirations` 的 SSR HTML 含响应式网格类 `min-[900px]:grid-cols-2`、两处筛选 `radiogroup`（按类型筛选 / 按分类筛选）与 8 个 `data-slot="skeleton"`，不再输出单列内联 `grid-template-columns`；`/` 返回 307 重定向到 `/inspirations`（已登录）/ `/inspirations?login=1`（游客）；浏览器经 `/` 进入后 20 张卡片、3 列（`repeat(3, minmax(0, 400px))`）、两组筛选带可见、无横向溢出（1530 = 1530）；`InspirationHallPage.test.tsx` 21 用例与 `inspiration-masonry.test.ts` 8 用例通过；`npm run typecheck`、`npm run lint`（0 error / 9 既有 warning）、`npm run check:spec-links` 通过。
- 已验证（浏览器预览 `/inspirations`，2026-12-25）：开发库回填后 `cover_status = ready` 1057 条宽高缺失 0（其中原比例宽于 16:9 的 49 条、高于 3:4 的 242 条，D19 后均按原图比例完整展示）；桌面 1530×1077 → 3 列（`repeat(3, minmax(0, 400px))`，grid 宽 1210，列宽 392.66），卡片高度随原图比例（640×853 → 522.66，1:1 → 392.66），纯封面卡 `children=1`、无来源 / 分类 / 底栏，左上角标题角标 `bg-black/60 text-white truncate`；刷新后 9:16 竖图按真实比例 0.562（高约 700px）完整显示，卡片比例与图片自然比例一致（抽检不匹配 0），无横向溢出（`scrollWidth=clientWidth=1530`）；移动端 375×812 单列 343px 无横向溢出；2560×1200 → 5 列 × 400px、grid 2064 居中；类型切「视频」20 张卡片右上角均有 28×28 播放标识（距封面 top/right 10px、`bg-black/60 text-white`、1 个 svg），标题角标 `max-width: calc(100% - 56px)` 且右边界不越过播放标识；切「图片」20 张卡片播放标识数为 0；滚动到底部续载下一页 20 → 40 张、三列高度 6237 / 6064 / 6088、无残留骨架、无横向溢出；验证后筛选已复位「全部」；控制台报错均为旧页面 HMR 中间态残留（`from an earlier page load`）。
- 已验证（2026-12-24 最终实现，定向测试与静态检查）：`InspirationHallPage.test.tsx` 17 用例与 `ToggleGroup.test.tsx` 2 用例通过（覆盖 chip 变体、分类两行「更多」溢出与隐藏分类选中、pending 期间选项与选中态不塌缩、正常切换类型清除失效分类且不请求无效组合、加载中切换类型由响应兜底清除分类并补拉、有结果且存在筛选时不渲染列表上方重置入口）；`npm run typecheck` 通过；`npm run lint`（web + server）0 error / 9 既有 web warning；`npm run check:spec-links` 通过（Markdown 链接 783 条，路径引用 1569 处）。
- 已验证（浏览器预览 `/inspirations`，2026-12-24）：桌面 1530×1077 工具条 x=280..1490、类型组 248×36、搜索 `InputGroup` 256×36（左 addon 24×28，有输入时清除按钮 24×24 + 「搜索」按钮 50×28 均位于容器内），分类条高 80px 最多 2 行、23 个可见 radio + 「更多」（菜单 17 项）、第二行 x=344 与首个分类对齐、无横向溢出；移动端 375×812 三行分别为类型 / 分类 / 搜索（y=154/202/294，均高 36），分类条高 80px、第二行 x=80 与首个分类对齐、6 个可见 radio + 「更多」、`scrollWidth=clientWidth=375`；分类点击真实网络期间 radio 数 23 与高 80px 保持不变、24 个骨架脉冲（8 张卡）替代旧卡、选中立即为「奇幻科幻」，无闪回「未分类」；「更多」可键盘 Enter 打开、Escape 关闭并回焦触发器；真实数据联动：选「奇幻科幻」后切「视频」保留分类并请求 `category=奇幻科幻&mode=video`，切「图片」或「文本」自动回「全部」并只请求 `mode=image` / `mode=text`（无无效组合请求）；搜索按钮立即触发 `q=京都`，清除按钮立即清空并重置；D15 后选「奇幻科幻」有结果时页面上无「重置筛选」按钮，切「文本」进入筛选无结果空态后仅出现单个「清除筛选」且无「重置筛选」，类型为「文本」、分类回落「全部」；深/浅色主题下 chip 选中/未选中与空态文案/次级按钮均解析为预期主题 token；当前加载页面无新增运行时错误（控制台历史中的报错均标记 `from an earlier page load`，为开发期间旧 HMR 中间态残留）。
- 已验证（全量 web Vitest，单 worker，2026-12-24）：397 个测试文件 / 4101 个用例全部通过（441.60s）。
- 已实现内容（2026-12-27 切换与入场过渡修订，D21，随 `7105d0ba` / `ac51a7db` 提交，用户确认设为「已实现」）：结果区呈现规则集中到 `inspiration-presentation.ts`（首次加载骨架、切换占位延迟骨架且延迟标记只属于当轮占位、上一份结果为空时切换直接骨架、已落定结果后台刷新淡化仅限静止后的再次刷新、入场令牌与随首屏到达的条目登记）；`InspirationHallPage.tsx` 网格渲染只消费显式 `switching` / `refreshing` 选项，入场类属于已呈现结果集并保持稳定（仅按入场令牌重挂载重播），卡片入场资格在构造瀑布流条目时写入 `MasonryCell.entrance`，渲染期条件结算呈现状态（无额外挂载循环）；`toggle.tsx` 选中态背景约 150ms 过渡并遵守减少动态效果。
- 已验证（2026-12-27 过渡修订，定向测试与静态检查）：`InspirationHallPage.test.tsx` 32 用例、`inspiration-presentation.test.ts` 4 用例、`inspiration-masonry.test.ts` 8 用例与 `ToggleGroup.test.tsx` 2 用例全部通过（覆盖旧结果淡化与延迟骨架、快速切换不闪骨架、首屏入场错峰、加载更多与后台刷新新增条目不参与入场、缓存切换后台校验不淡化而静止后刷新淡化、占位期间切回已缓存筛选复用网格 DOM 不重播、延迟骨架标记不跨轮残留、空结果切换直接骨架）；Toggle 消费方相关测试（`Toggle` / `ParamFields` / `AdminOverviewPage` / `LightingPanel` / `MultiAngleEditor` / `TimelineSourceBin`，49 用例）通过；`npx tsc --noEmit`、改动文件 ESLint、架构边界测试 `module-boundaries.test.ts`（7 用例）、`npm run check:spec-links` 通过。
- 已验证（浏览器预览 `/inspirations`，2026-12-27，D21）：未缓存分类（模拟 450ms 响应）点击后约 28ms 进入占位态（旧结果保留、不可交互），约 194ms 显示 8 张骨架并淡入，响应后新首屏网格与卡片播放 `enter` 入场动画且无淡化；占位期间网格保留 `animate-in` 类且无 `enter` 动画重播，切回仍新鲜的已缓存「全部」复用同一网格 DOM、不发起新请求、不重播入场；空结果（无结果搜索）切换类型筛选后约 17ms 直接显示 8 张骨架、无空白网格；命中缓存且过期（模拟时间推进 + 450ms 后台校验）切回分类时缓存结果立即入场，校验期间无 `opacity-60` 淡化、无骨架；已静止结果模拟窗口聚焦后台刷新（450ms）期间网格平滑淡化到 0.6、返回后恢复 1；页面重载后无新增运行时错误（控制台历史报错均标记 `from an earlier page load`）。
