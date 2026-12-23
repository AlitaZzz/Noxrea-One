# 创作台左侧导航壳（Studio Sidebar）

状态：已实现（2026-12-23 用户确认验收并指示更新状态；实现随 `5d5eee18` 提交。左侧仅「灵感 / 画布」两项、画布指向现有 `/project`、账号菜单保留页面右上角、侧栏支持折叠与持久化；用户撤销首页内容改造，要求 `/project` 页面内容保持原样、仅保留左侧菜单，并进一步移除项目页「灵感大厅」入口、侧栏边轨与可见边框、统一 Tooltip 配色、侧栏宽 240px、项目卡片高 290 宽上限 400 五列自适应无边框、修复窄屏触发按钮与标题重叠。验收与验证记录见文末「当前状态」。）

## 目标

将用户端创作台的入口页（`/project`）与灵感大厅（`/inspirations`）改为「左侧双项导航 + 右侧原有页面」布局。参考图只用于左侧导航布局：`/project` 主内容保持原有形态（标题、数量、右上角账号菜单、新建项目卡片与项目网格），不新增 Hero、静态提示词区、亮点功能或作品展示区；原「灵感大厅」链接由侧栏导航承接并移除。

## 范围

### 已确认范围（用户 2026-12-23 答复）

- 左侧导航仅两项：「灵感」→ `/inspirations`、「画布」→ `/project`（点击「画布」进入现有项目列表页，不直接新建画布）。
- 侧栏支持折叠与偏好持久化（与 `AdminShell` 一致），移动端走抽屉；明暗主题沿用 `sidebar-*` 设计 token。
- 用户头像与 `AccountMenu` 保留在页面右上角，不移到侧栏底部；不做参考图的积分 / 升级会员 / 通知 / 快捷入口。
- `/project` 页面内容原样保留（仅移除与侧栏重复的「灵感大厅」入口），不添加任何新区块；`/inspirations` 仅移除顶部「返回项目」与重复账号菜单，搜索、分面、卡片、详情与分页保持原样。
- 不接入 `/canvas/[projectId]`（画布页保持全屏与现有顶栏）、不改动 `/admin` 侧栏与任何管理端能力。

### 非目标

- 不做作品发布、公开作品流、点赞 / 收藏 / 评论、积分、会员、通知中心；不新增数据库表、迁移或服务端接口。
- 不复制参考图的图片素材与第三方文案，不改造首页主内容。
- 不改动画布编辑器内部、生成链路、灵感订阅同步与详情弹窗业务规则。

## 现状盘点（已验证事实，2026-12-23）

- `(app)/layout.tsx` 仅调用 `useSessionBootstrap()`，无全局侧栏或顶栏；`proxy.ts` 对 `/`、`/project/:path*`、`/canvas/:path*`、`/inspirations/:path*` 做鉴权，已登录根路径与 `/login` 均重定向到 `/project`。
- `/project` 原路由壳组合 `AppShell` + `ProjectListPage`（`features/project`），页面为标题「全部项目」+ 数量 + 「灵感大厅」链接 + 右侧 `AccountMenu`，下方为「新建项目」卡片与项目网格，卡片支持设置封面、重命名、删除、整卡跳转到 `/canvas/[projectId]`；其中「灵感大厅」链接在本次调整中移除，由侧栏导航承接。
- `/inspirations` 原路由壳组合 `AppShell` + `InspirationHallPage`（`features/inspiration`），页面顶部为「返回项目」+ `AccountMenu`，下方为搜索、来源 / 分类 / 类型分面、卡片网格、详情弹窗与分页。
- 项目已有 `web/src/components/ui/sidebar.tsx`（shadcn 风格，含 `SidebarProvider` / `Sidebar` / `SidebarInset` / `SidebarTrigger` / `SidebarRail`、折叠 icon 模式、移动端 Sheet、Tooltip）；`AdminShell` 使用 `useSyncExternalStore` 将折叠偏好持久化到 `localStorage`（键 `noxrea-admin-sidebar-collapsed`）。
- `components/ui/AppIcon` 现有 `StarOutlined`、`AppstoreOutlined` 等图标出口；业务层禁止直接导入图标库。
- `specs/platform/inspiration-hub.md` 规则 8「前台灵感大厅」D8 写明「项目页头部入口 + 大厅页返回项目入口（不加全局顶栏）」，技术影响亦写明「不修改 `(app)/layout.tsx` 全局顶栏」。本 Spec 生效后，该规则中的入口位置以本 Spec 为准，需同步修订该引用条款（只改导航归属，不改灵感业务规则）。

## 业务规则

> 规则编号供其他 Spec 引用（格式：`规则 N「标题」`）。

### 1. 侧栏范围与导航

- 侧栏仅挂载于 `/project` 与 `/inspirations` 的路由壳；`/canvas/[projectId]` 与 `/admin` 保持各自现有壳，不共享导航组件状态。
- 导航项固定两项，顺序与参考图一致：
  1. 「灵感」→ `/inspirations`（图标使用 `StarOutlined`）；
  2. 「画布」→ `/project`（图标使用 `AppstoreOutlined`）。
- 当前路由对应项高亮；`/inspirations` 与 `/project` 均为精确匹配，`/project` 不匹配 `/canvas/*`。
- 侧栏展开宽 240px（通过 `SidebarProvider` 的 `--sidebar-width` 覆盖，保证 gap 与主内容偏移同步），折叠宽 3rem。
- 侧栏顶部展示品牌标识（`web/public/brand` 下的透明 PNG：展开用 `leosa-logo-horizontal-white-176.png`，折叠用圆形徽标 `leosa-emblem-96.png`）；「收起侧栏」按钮紧邻品牌标识，折叠后点击徽标展开（附 Tooltip）；不渲染 `SidebarRail`，侧栏不显示可见边框，仅靠背景对比区分。
- 底部不放置账号菜单（`AccountMenu` 仍由两页各自在右上角渲染）。
- 折叠状态独立持久化（键名与 `AdminShell` 区分，`noxrea-studio-sidebar-collapsed`），刷新后保持；折叠后仅显示图标并保留 Tooltip；移动端由 `Sidebar` 提供抽屉入口。
- 项目 Tooltip 统一使用 `components/ui/tooltip.tsx` 的参考图配色（气泡 `#404040` + 白色文字，明暗主题一致），不显示箭头，默认 `sideOffset = 8px`。

### 2. 项目页（`/project`）

- `ProjectListPage` 仅移除与侧栏重复的「灵感大厅」链接与 `project.inspirationHall` 文案：保留标题「全部项目」+ 项目数量 + 右上角 `AccountMenu` + 新建项目卡片 + 项目网格。
- 项目卡片高 290（封面预览 190 + 信息区 100）、宽 `min(100%, 400px)`；网格居中自适应 1/2/3/4/5 列（断点 900 / 1200 / 1560 / 2064px），容器上限 2064px（5×400 + 4×16），保证任意列数下卡片宽度不低于 335px，超宽屏封顶 400×290；普通项目卡无可见边框（靠 `bg-card` 与背景对比），「新建项目」卡保留淡虚线 `border-border/40` 作为可创建暗示。
- 首屏项目列表首次拉取完成前，在「新建项目」卡之后展示 8 张与正式卡片同尺寸（400×290、190px 预览 + 100px 信息）的 `components/ui/skeleton` 骨架卡，避免数据到达时布局跳动；首次拉取成功（含空列表）或失败后收口骨架，后续刷新已有列表不重复闪骨架。加载态由 `entities/project` 公共 selector `useProjectsInitialLoad` 提供。
- 路由壳仅在外层包裹 `StudioSidebar`（`hideHeader` 模式，仅提供折叠触发按钮，不渲染共享顶栏或第二份账号菜单）；移动端触发按钮独立置于顶部操作区，不与页面标题/账号菜单重叠。
- 既有项目卡片能力（设置封面、重命名、删除、整卡跳转、未落盘保存 flush 后再刷新）不因布局调整而退化。

### 3. 灵感大厅页调整

- 移除 `InspirationHallPage` 顶部「返回项目」链接与右侧 `AccountMenu` 及其相关本地状态（`avatarOpen` / `settingsOpen` / `router` / `useCurrentUser` 等仅服务于已移除 UI 的依赖）；账号菜单由 `StudioSidebar` 在共享顶栏右上角统一提供。
- 本次仅移除重复入口；灵感大厅后续的筛选带、卡片呈现与滚动加载调整由 [inspiration-hall-layout.md](inspiration-hall-layout.md) 规则 2「筛选带结构」、规则 3「卡片与网格」与规则 4「无限滚动与骨架」定义，详情弹窗与业务规则保持不变。

## 技术影响

- 新增 app 层布局组件 `web/src/components/layout/StudioSidebar.tsx`（仅导航与壳，不含业务逻辑）；共享账号菜单 `StudioAccountMenu.tsx` 供灵感大厅顶栏使用；由 `(app)/project/page.tsx` 与 `(app)/inspirations/page.tsx` 组合 `SidebarProvider` + `StudioSidebar` + `SidebarInset`。
- `ProjectListPage.tsx` 移除「灵感大厅」链接及 `StarOutlined` 引用，同步更新 `ProjectListPage.test.tsx`；`/project` 路由壳通过 `hideHeader` 避免与页面自带右上角账号菜单重复。
- 修改 `InspirationHallPage.tsx`：移除顶部返回与账号菜单相关 UI / 状态，主内容区保持。
- 更新 `web/src/components/ui/tooltip.tsx`：统一气泡与箭头配色为 `#404040` + 白色文字。
- 更新 `web/src/lib/i18n/zh-CN.json` 与 `en-US.json`：仅新增 `studio.nav.*` 与 `studio.brand` 键；移除 `inspirations.backToProjects` / `inspirations.accountMenu` / `project.inspirationHall`。
- 新增压缩后的品牌资源 `web/public/brand/leosa-emblem-96.png` 与 `leosa-logo-horizontal-white-176.png`。
- 更新 `InspirationHallPage.test.tsx`；新增 `StudioSidebar.test.tsx` 覆盖导航项、高亮、折叠偏好持久化与账号菜单位置。
- 同步修订 `specs/platform/inspiration-hub.md` 规则 8 与技术影响中的导航入口描述，保持条款单一权威：入口归属由本 Spec 定义，灵感业务规则仍归 `inspiration-hub.md`。
- 遵守 `web/AGENTS.md` 八.1 / 八.2：app 层可组合 feature 公共 API；`features/*` 之间不得互导；图标仅从 `components/ui/AppIcon` 获取；通用控件走 `components/ui`。

## 异常与边界

- 侧栏折叠偏好读取 `localStorage` 时需 try/catch，服务端快照固定为展开，避免 hydration 不一致（沿用 `AdminShell` 模式）。
- 折叠态下导航项 Tooltip 依赖全局 `TooltipProvider`；`AppProviders` 已提供，独立测试需显式包裹。
- 移动端（宽度 < 768px）侧栏为抽屉，`StudioSidebar` 为主内容预留 48px 顶部触发区，避免抽屉触发按钮与页面标题 / 账号菜单重叠；主内容单列且无横向溢出；折叠态下导航项 Tooltip 可用、`focus-visible` 可见。
- 明暗两套主题下侧栏对比度一致；主题 token 优先。

## 验收标准

1. `/project` 与 `/inspirations` 左侧仅显示「灵感」「画布」两项导航，当前页高亮，点击可在两页间切换；`/canvas/[projectId]` 与 `/admin` 布局不受影响。
2. 侧栏支持折叠 / 展开、偏好刷新保持、折叠态图标 Tooltip 正常、移动端抽屉可用且无横向溢出。
3. `/project` 页面内容与改造前一致（仅多出左侧导航、移除「灵感大厅」入口、首屏加载态显示 8 张同尺寸骨架卡），右上角账号菜单唯一；`/inspirations` 右上角账号菜单唯一且无「返回项目」重复入口。
4. `/project` 项目卡片原有能力（新建、重命名、改封面、删除、跳转）全部通过；「灵感大厅」由侧栏「灵感」导航进入。
5. `/inspirations` 搜索、分面、详情与复制行为保持通过；列表加载方式按 [inspiration-hall-layout.md](inspiration-hall-layout.md) 规则 4「无限滚动与骨架」执行。
6. 明暗主题、窄屏响应式、中英文 i18n 文案完整；`npm run typecheck`、`npm run lint`、web 相关 Vitest 用例与 `npm run check:spec-links` 通过（按项目规则串行、单 worker 执行）。

## 已确认决策

- D1（2026-12-23）：左侧导航仅「灵感 / 画布」两项；「画布」指向现有 `/project`，「灵感」指向 `/inspirations`；侧栏支持折叠并持久化；账号菜单保留页面右上角；不实现积分 / 升级 / 通知。
- D2（2026-12-23，实现中修订）：用户明确要求 `/project` 页面只显示原来的页面，不要后续添加的 Hero、静态提示词区与亮点功能；撤销首页内容改造，仅保留左侧菜单。
- D3（2026-12-23，实现中修订）：移除项目页头部的「灵感大厅」入口（与侧栏重复）；移除侧栏边轨与可见边框；品牌图使用 `web/public/brand` 透明 PNG（压缩派生），展开时按钮置于 Leosa 右侧、折叠时点击徽标展开；项目 Tooltip 统一为参考图 2 的 `#404040` + 白色文字（明暗主题一致）。
- D4（2026-12-23，实现中修订）：侧栏展开宽 240px；项目卡片高 290、宽上限 400，1/2/3/4/5 列断点自适应居中（5 列在视口 ≥2064px 生效，1440px 为 3 列约 361px 宽），普通卡无可见边框（新建卡保留淡虚线）；修复窄屏抽屉触发按钮与页面标题重叠。

## 待确认事项

目前无阻塞实现的待确认事项。

## 当前状态

- 状态：**已实现**（2026-12-23 用户确认验收并指示更新；实现随 `5d5eee18` 提交，D1 / D2 / D3 / D4 全部落地）。
- 已验证：验收标准 1–6 通过。`npm run typecheck`、`npm run lint`（0 error / 9 既有 warning）、`npm run check:spec-links`（771 Markdown 链接 / 1567 路径引用）、全量 web Vitest（397 文件 / 4087 用例）均通过；浏览器预览实测 240px 展开侧栏、折叠徽标点击展开、400×290 卡片与 1/2/3/4/5 列断点、Tooltip `rgb(64,64,64)` + 白字、375px 窄屏无重叠与无横向溢出。
- 未覆盖：折叠徽标按钮自身 Tooltip 的真实鼠标悬停弹出、浅色主题下整页无边框卡片的完整视觉走查；两项非阻塞人工观感项，不影响标准 1–6 的通过结论。
