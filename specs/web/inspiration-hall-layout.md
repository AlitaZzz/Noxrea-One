# 灵感大厅页面结构对齐（Inspiration Hall Layout）

状态：已确认（2026-12-23 起草；用户给出参考图与「向画布靠齐」方向，并已确认筛选维度、计数与懒加载方向；卡片尺寸与搜索交互由方案定稿；同日用户明确表示「确认并实现」，状态设为已确认。）

## 目标

把 `/inspirations` 灵感大厅的页面结构从「三行筛选面板 + 搜索独占一行 + 信息堆叠卡片 + 分页按钮」调整为与创作台画布/项目页一致的「页头标题 + 紧凑筛选带 + 大封面轻量卡片 + 向下滚动懒加载」，只对齐布局、视觉层级与加载方式，不改变灵感订阅、抓取、接口与详情业务规则。

## 范围

### 业务规则

> 规则编号供其他 Spec 引用（格式：`规则 N「标题」`）。

#### 1. 页头与共享壳

- 沿用 [web-studio-home-shell.md](web-studio-home-shell.md) 规则 1「侧栏范围与导航」的 `StudioSidebar` 壳；`/inspirations` 的共享 52px 顶栏不再渲染 `headerContent`（页头标题移入内容区），仅保留移动端抽屉触发与右上角 `StudioAccountMenu`。
- 内容区页头展示大标题「灵感大厅」（`inspirations.title`）与紧随其下的副标题（`inspirations.subtitle`），与参考图「标题 + 一行说明」的层级一致。

#### 2. 筛选带结构

- 筛选区固定在页头下方，仅保留**分类**与**类型**两个维度，不提供来源筛选，不展示任何分面计数或结果条数：
  1. **类型行**：类型切换（全部 / 图片 / 视频 / 文本，使用 `INSPIRATION_MODES`）右置，分段按钮风格；选中态使用主题 token。
  2. **分类行**：分类 chips 靠左横向滚动（含「全部」，隐藏滚动条但保留滚轮 / 触控横滑能力，使用 `.scrollbar-ui-hidden` 全局变体），搜索输入框靠右，框内左置放大镜、右置「搜索」按钮与输入清空按钮。
- 不显示 chips 上的计数、不显示「共 X 条灵感 / 来自 X 个来源」等结果摘要数字；服务端响应中的 `total` / `facets` 仅用于空态判断、分页游标与分面选项，不呈现在页面上。
- 搜索交互：保留输入 300ms 防抖自动筛选（trim、100 字符上限）；点击「搜索」按钮或按回车立即触发当前输入并取消在途防抖；清空输入立即重置搜索。
- 筛选变更（分类、类型、搜索）重置到第一页并重新加载，展示初始骨架；清空搜索按钮立即重置搜索条件；空态、加载失败态与重置筛选操作保持现有组件与文案，但空态不展示数字。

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
- 移动端（< 768px）筛选带可横向滚动、类型与搜索框不重叠、卡片单列无横向溢出；明暗主题沿用 `sidebar-*` / `card` / `muted` 等主题 token。
- 中英文 i18n 文案完整：新增搜索按钮 / 加载结束等键，移除分页与卡片中不再使用的键（如有），无硬编码用户可见文案。

## 现状盘点（已验证事实，2026-12-23）

- `/inspirations` 由 `(app)/inspirations/page.tsx` 组合 `StudioSidebar`（共享 52px 顶栏含 `headerContent` 标题与 `StudioAccountMenu`）与 `InspirationHallPage`。
- `InspirationHallPage` 当前结构：主内容 `max-w-[1200px]`；副标题；独占一行的搜索输入框；`showFilters` 为 true 时的三行 `rounded-xl border bg-card/60` 筛选面板（来源 / 分类 / 类型，chips 带计数）；结果摘要与重置；骨架 / 空态 / 错误态；`grid-cols-1 sm:2 lg:3 xl:4` 卡片网格；上一页 / 下一页分页按钮。
- `InspirationCard` 当前为带边框卡片：`aspect-[4/3]` 封面 + 类型徽章 / 分类 / 日期 + 标题 + 描述摘要 + 最多 3 个标签 + 来源与署名底栏。
- 灵感业务规则、接口与详情弹窗由 [inspiration-hub.md](../platform/inspiration-hub.md) 规则 8「前台灵感大厅」与规则 9「前台接口与性能」定义；本 Spec 只调整页面布局、卡片呈现与前端加载方式，不复制或改写其业务条款。
- 项目页卡片为 400×290、无可见边框、断点自适应居中网格（见 [web-studio-home-shell.md](web-studio-home-shell.md) 规则 2「项目页（`/project`）」）。

## 技术影响

- 修改 `web/src/app/(app)/inspirations/page.tsx`：移除 `headerContent`，标题由 `InspirationHallPage` 内容区渲染。
- 修改 `web/src/features/inspiration/components/InspirationHallPage.tsx`：重排筛选带为「类型行 + 分类与搜索行」；`useQuery` → `useInfiniteQuery`；新增 `IntersectionObserver` 哨兵与追加骨架；移除分页按钮、来源与计数摘要；保留防抖、分面数据与空态/错误逻辑。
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

1. `/inspirations` 页头在内容区显示大标题与副标题，共享顶栏仅有账号菜单与移动端抽屉触发；与画布页壳一致。
2. 筛选带仅含「类型」与「分类」两个维度，不显示来源筛选与任何计数数字；类型切换右置、分类 chips 横向滚动 + 搜索右置；搜索防抖、立即搜索、重置与空态全部通过。
3. 卡片为 400×290 无可见边框，仅显示封面、来源角标与标题/分类一行；点击打开详情弹窗且详情字段完整。
4. 向下滚动触发懒加载：首次与筛选切换展示 8 张骨架卡、追加下一页展示 4 张骨架卡；末页不重复请求、失败可重试；网格与项目页一致，窄屏单列无横向溢出，明暗主题对比度正常。
5. 中英文 i18n 完整；相关 Vitest、`npm run typecheck`、`npm run lint`、`npm run check:spec-links` 通过（按项目规则串行、单 worker 执行）。

## 已确认决策

- D1（2026-12-23，用户明确指示）：不显示来源筛选，只保留分类与类型两个维度；不显示任何分面计数与结果条数。
- D2（2026-12-23，用户明确指示）：改为向下滑动懒加载，并带骨架屏。
- D3（2026-12-23，方案定稿）：卡片尺寸沿用项目页 400×290（封面 246 + 信息 44），网格断点与项目页一致；搜索保留输入 300ms 防抖自动筛选，同时「搜索」按钮 / 回车立即触发并取消在途防抖。

## 待确认事项

目前无待确认事项；用户设定「已确认」后即可按本 Spec 实现。

## 当前状态

- 状态：**草稿**（2026-12-23 起草并回写 D1 / D2 / D3；Spec 状态「已确认」与「已实现」仅由用户设置）。
