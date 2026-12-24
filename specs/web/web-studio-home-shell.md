# 创作台左侧导航壳（Studio Sidebar）

状态：已实现（2026-12-23 首次实现并随 `5d5eee18` 提交、经用户验收；2026-12-24 游客态右上角「登录」按钮与「画布」导航拦截按 [public-home-login-modal.md](public-home-login-modal.md) 规则 4「游客态前台壳」修订并实现；同日完成即梦首页式统一壳、侧栏横向留白（D10）、账号菜单宽度与 UUID 复制入口（D11）及下拉菜单 / 表面容器描边与分隔线统一收敛（D12–D15），实现已提交（壳修订 `f1afaa82`、账号菜单与描边收敛 `e1f1dcbd`）；2026-12-24 用户验收通过并设为「已实现」。验证记录见文末「当前状态」。）

## 目标

将用户端创作台的入口页（`/project`）与灵感大厅（`/inspirations`）改为「左侧双项导航 + 右侧原有页面」布局。参考图只用于左侧导航布局：`/project` 主内容保持原有形态（标题、数量、右上角账号菜单、新建画布卡片与项目网格），不新增 Hero、静态提示词区、亮点功能或作品展示区；原「灵感大厅」链接由侧栏导航承接并移除。

2026-12-24 修订：两页共用同一个页面壳（侧栏 + 壳级唯一内容滚动容器 + 顶部操作浮层 + 统一内容容器），右上角账号菜单固定在内容之上、不随滚动移动。该结构参考即梦首页（主内容区独立滚动，右上角操作区绝对定位在主滚动容器之外）；两页内容结构各自保持，但共用壳提供的同一内容容器（内边距与宽度上限一致，对齐即梦首页内容区留白），不互相靠齐。

## 范围

### 已确认范围（用户 2026-12-23 答复）

- 左侧导航仅两项：「灵感」→ `/inspirations`、「画布」→ `/project`（点击「画布」进入现有项目列表页，不直接新建画布）。
- 侧栏支持折叠与偏好持久化（与 `AdminShell` 一致），移动端走抽屉；明暗主题沿用 `sidebar-*` 设计 token。
- 用户头像与 `AccountMenu` 保留在页面右上角，不移到侧栏底部；不做参考图的积分 / 升级会员 / 通知 / 快捷入口。
- `/project` 页面内容原样保留（仅移除与侧栏重复的「灵感大厅」入口），不添加任何新区块；`/inspirations` 仅移除顶部「返回项目」与重复账号菜单，搜索、分面、卡片、详情与分页保持原样。
- 不接入 `/canvas/[projectId]`（画布页保持全屏与现有顶栏）、不改动 `/admin` 侧栏与任何管理端能力。
- 2026-12-24（用户确认并指示实现）：`StudioSidebar` 仅保留一种壳结构，移除 `hideHeader` / `headerContent` 分支与 52px 共享顶栏；两页内容由壳级唯一内容滚动容器承载（侧栏导航自带的侧栏内滚动区除外），顶部操作浮层绝对定位在滚动容器之外（透明、无底栏/边框），右上角 `StudioAccountMenu` 在任意滚动位置固定；移动端抽屉触发位于浮层左侧。
- 浮层相对内容区定位对齐即梦首页（顶部 20px、右侧 20px），保留现有「头像 + 用户名 + 下拉箭头」药丸触发按钮（按钮样式与交互不变）；滚动内容从浮层下方经过，不阻挡下方内容点击与滚动。
- 两页内容结构保持：`/project` 保留标题「全部画布」+ 数量 + 网格；`/inspirations` 保留大标题 + 副标题 + 筛选带 + 网格；不将项目页内容向灵感页靠齐。
- 2026-12-24（用户要求统一内容容器并参照即梦）：两页共用壳提供的内容容器，统一桌面端与移动端的内边距和内容宽度上限（取值见规则 1「侧栏与页面壳」）；页面组件不再各自声明内边距 / 最大宽度。
- 2026-12-24（用户要求统一页头层级）：两页页头统一为同一主标题字号（`text-2xl font-semibold tracking-tight`）+ 一行副标题（`mt-1.5 text-sm text-muted-foreground`）；项目页补上副标题并保留项目数量。

### 非目标

- 不做作品发布、公开作品流、点赞 / 收藏 / 评论、积分、会员、通知中心；不新增数据库表、迁移或服务端接口。
- 不复制参考图的图片素材与第三方文案，不改造首页主内容。
- 不引入即梦首页的促销横幅、积分 / 会员 / 通知 / CLI / 桌面端等入口，不改变账号菜单按钮形态。
- 不改动画布编辑器内部、生成链路、灵感订阅同步与详情弹窗业务规则。

## 现状盘点（已验证事实，2026-12-23）

- `(app)/layout.tsx` 仅调用 `useSessionBootstrap()`，无全局侧栏或顶栏；`proxy.ts` 对 `/`、`/project/:path*`、`/canvas/:path*`、`/inspirations/:path*` 做鉴权，已登录根路径与 `/login` 均重定向到 `/project`。（2026-12-24 按 [public-home-login-modal.md](public-home-login-modal.md) 规则 1「首页与访问分流」修订：`/login` 页面移除，`/` 对游客与已登录均进入 `/inspirations`，`/inspirations` 公开、不在 proxy matcher 内，受保护路由未登录回落 `/inspirations?login=1&next=…`。）
- `/project` 原路由壳组合 `AppShell` + `ProjectListPage`（`features/project`），页面为标题「全部画布」+ 数量 + 「灵感大厅」链接 + 右侧 `AccountMenu`，下方为「新建画布」卡片与项目网格，卡片支持设置封面、重命名、删除、整卡跳转到 `/canvas/[projectId]`；其中「灵感大厅」链接在本次调整中移除，由侧栏导航承接。
- `/inspirations` 原路由壳组合 `AppShell` + `InspirationHallPage`（`features/inspiration`），页面顶部为「返回项目」+ `AccountMenu`，下方为搜索、来源 / 分类 / 类型分面、卡片网格、详情弹窗与分页。
- 项目已有 `web/src/components/ui/sidebar.tsx`（shadcn 风格，含 `SidebarProvider` / `Sidebar` / `SidebarInset` / `SidebarTrigger` / `SidebarRail`、折叠 icon 模式、移动端 Sheet、Tooltip）；`AdminShell` 使用 `useSyncExternalStore` 将折叠偏好持久化到 `localStorage`（键 `noxrea-admin-sidebar-collapsed`）。
- `components/ui/AppIcon` 现有 `StarOutlined`、`AppstoreOutlined` 等图标出口；业务层禁止直接导入图标库。
- `specs/platform/inspiration-hub.md` 规则 8「前台灵感大厅」D8 写明「项目页头部入口 + 大厅页返回项目入口（不加全局顶栏）」，技术影响亦写明「不修改 `(app)/layout.tsx` 全局顶栏」。本 Spec 生效后，该规则中的入口位置以本 Spec 为准，需同步修订该引用条款（只改导航归属，不改灵感业务规则）。

## 业务规则

> 规则编号供其他 Spec 引用（格式：`规则 N「标题」`）。

### 1. 侧栏与页面壳

- 侧栏仅挂载于 `/project` 与 `/inspirations` 的路由壳；`/canvas/[projectId]` 与 `/admin` 保持各自现有壳，不共享导航组件状态。
- 导航项固定两项，顺序与参考图一致：
  1. 「灵感」→ `/inspirations`（图标使用 `StarOutlined`）；
  2. 「画布」→ `/project`（图标使用 `AppstoreOutlined`）。
- 当前路由对应项高亮；`/inspirations` 与 `/project` 均为精确匹配，`/project` 不匹配 `/canvas/*`。
- 侧栏展开宽 240px（通过 `SidebarProvider` 的 `--sidebar-width` 覆盖，保证 gap 与主内容偏移同步），折叠宽 3rem。
- 侧栏顶部展示品牌标识（`web/public/brand` 下的透明 PNG：展开用 `leosa-logo-horizontal-white-176.png`，折叠用圆形徽标 `leosa-emblem-96.png`）；「收起侧栏」按钮紧邻品牌标识，折叠后点击徽标展开（附 Tooltip）；不渲染 `SidebarRail`，侧栏不显示可见边框，仅靠背景对比区分。
- 导航横向留白对齐即梦首页参考（2026-12-24 修订）：展开态导航组水平内边距 12px（折叠态 8px 保持图标居中）、导航项按钮水平内边距 12px 且图标与文字间距 12px（图标左缘 24px、文字左缘 52px）；顶部品牌区内层左右内边距 10px（品牌可见左缘约 20px）。横向留白由共享 `components/ui/sidebar.tsx` 默认样式统一提供（`SidebarGroup` 为 `px-3 py-2` + 折叠 `px-2`，`SidebarMenuButton` 为 `px-3 py-2 gap-3` + 折叠 `p-2`），`AdminShell` 后台侧栏同步继承同一间距，其头部内层左右内边距同步调为 12px（品牌标志左缘 20px）。
- 底部不放置账号菜单；账号菜单由壳的顶部操作浮层在右上角统一提供（两页共用 `StudioAccountMenu`）。游客态该位置显示「登录」按钮，游客点击「画布」的拦截与登录弹窗行为见 [public-home-login-modal.md](public-home-login-modal.md) 规则 4「游客态前台壳」。
- 折叠状态独立持久化（键名与 `AdminShell` 区分，`noxrea-studio-sidebar-collapsed`），刷新后保持；折叠后仅显示图标并保留 Tooltip；移动端由 `Sidebar` 提供抽屉入口。
- 项目 Tooltip 统一使用 `components/ui/tooltip.tsx` 的参考图配色（气泡 `#404040` + 白色文字，明暗主题一致），不显示箭头，默认 `sideOffset = 8px`。
- 页面壳（2026-12-24 修订）：两页使用同一种壳结构，不再区分「共享顶栏 / `hideHeader`」分支，不渲染整行顶栏或底边框。
  - `SidebarInset` 内唯一的内容滚动容器（`.scrollbar-ui scrollbar-ui-stable`、`flex-1 min-h-0 overflow-y-auto`）占满内容区；`scrollbar-ui-stable` 预留纵向滚动条槽位，骨架 / 正式卡片切换、筛选结果增减或项目列表加载导致滚动条出现或消失时内容区不横向跳动；侧栏导航 `SidebarContent` 自带的侧栏内滚动区独立存在、不承载页面内容；两页页面组件本身不再各自声明纵向滚动容器。
  - 顶部操作浮层相对 `SidebarInset` 绝对定位（`absolute inset-x-0 top-5 px-5`，叠于滚动容器之上且位于滚动容器之外；对齐即梦首页把 `.top-actions-host` 绝对定位在主滚动容器之外的模式）：移动端左侧为侧栏抽屉触发按钮，右上角为 `StudioAccountMenu`（桌面端仅右上角账号菜单）。浮层无背景、无边框/底栏，内容滚动时从浮层下方经过。
  - 浮层容器 `pointer-events-none`、各控件 `pointer-events-auto`，不阻挡下方内容的点击与滚动。
  - 浮层位置对齐即梦首页：相对 `SidebarInset` 顶部 20px、右侧 20px（`top-5 right-5`，移动端抽屉触发同样距左侧 20px），滚动任意距离后右上角账号菜单位置不变。
  - 账号菜单触发按钮保留现有「头像 + 用户名 + 下拉箭头」药丸样式（`bg-popover` 药丸底）：即梦右上角由积分 / 会员 / 消息 / CLI 等一排控件支撑，本项目仅有账号入口，保留用户名更清晰、点击区也更大；按钮样式、菜单条目、设置弹窗与登出逻辑不变。
  - 账号菜单用户信息行下方新增存储用量卡（2026-12-24 修订）：读取 `useUserStorage()` 并在菜单打开时调用 `refreshStorage()` 刷新；卡片展示「存储用量」标签与「已用 / 配额」（`quotaBytes === null` 显示 `auth.storageUnlimited`「不限量」），无数据时显示 `—`；进度条固定渲染（`role="progressbar"`，轨道 `bg-foreground/10`）避免高度跳动——有限配额按 `usedBytes / quotaBytes` 填充 `bg-primary`，不限量显示满宽中性条 `bg-foreground/25`，加载中为空轨道；样式 `mx-3 my-1.5 rounded-lg border border-border/40 bg-muted px-3 py-2.5`；共享 `UserMenuPopover` 全场景生效，不包含购买 / 升级 / 会员入口。
- 创作台账号菜单弹层宽度与后台账号菜单一致（2026-12-24 修订）：`w-(--radix-dropdown-menu-trigger-width) min-w-56`（约 224px，最大不超过视口减 2rem），圆角 `rounded-lg`；共享 `UserMenuPopover` 用户信息行在用户名下方显示「UUID」标签与复制图标按钮（`aria-label` 为 `auth.copyUserId`，不设置原生 `title` tooltip），点击复制当前用户 id 并按 `common.copied` / `common.copyFailed` 提示；画布页与后台账号菜单共用同一信息行（不改变其弹层宽度）；菜单分隔线由共享 `DropdownMenuSeparator` 默认使用 `mx-3 my-1 h-px bg-border/40`（距弹层边缘 16px、强度减淡），弹层与子菜单外框统一使用 `ring-1 ring-border/40` 与分隔线同强度（所有下拉菜单生效）；其他共享表面容器同步统一为 `border-border/40`（Card / Popover / HoverCard / Sheet）或 `ring-border/40`（Dialog / AlertDialog / SelectContent / ContextMenuContent / TreeSelect），ContextMenu / Select 分隔线同步 `mx-3 my-1 h-px bg-border/40`；输入框、按钮等交互控件边框（`border-input` / `border-border`）不变。
  - 移动端滚动容器顶部预留 48px 触发区（`pt-12`，仅移动端；桌面端不额外留白），避免抽屉触发按钮 / 账号菜单与页面标题重叠。
  - 统一内容容器（2026-12-24 用户要求统一，参照即梦首页）：滚动容器内由壳包裹内容容器——外层内边距 `px-4 pb-6 pt-6 md:py-20 md:pl-10 md:pr-[30px]`，内层 `mx-auto w-full max-w-[2064px]`（`data-slot="studio-content"`）；两页页面组件根节点不再声明内边距或宽度上限。桌面端留白对齐即梦首页内容区（实测 `.content-QIjBZ9`：`padding: 80px 24px 80px 40px`、`max-width: 2108px`，左侧栏 240px，滚动容器原生滚动条 16px，左右视觉边距同为 40px，上下各 80px）；本项目滚动条为 `scrollbar-width: thin`（自定义 `::-webkit-scrollbar` 宽度在声明 `scrollbar-width` 后不生效），`scrollbar-ui-stable` 槽位实测宽 10px（`offsetWidth - clientWidth`），故右内边距取 `40 - 10 = 30px`，使左右视觉边距同为 40px；上下 80px，内容宽度上限沿用网格上限 2064px。移动端左右 16px、上下 24px（叠加滚动容器顶部 `pt-12` 后正文距视口顶部 72px）。

### 2. 项目页（`/project`）

- `ProjectListPage` 仅移除与侧栏重复的「灵感大厅」链接与 `project.inspirationHall` 文案：保留标题「全部画布」+ 项目数量 + 右上角账号菜单（由壳的顶部操作浮层统一提供）+ 新建画布卡片 + 项目网格。
- 项目卡片高 290（封面预览 190 + 信息区 100）、宽 `min(100%, 400px)`；网格居中自适应 1/2/3/4/5 列（断点 900 / 1200 / 1560 / 2064px），容器上限 2064px（5×400 + 4×16），保证任意列数下卡片宽度不低于 335px，超宽屏封顶 400×290；普通项目卡无可见边框（靠 `bg-card` 与背景对比），「新建画布」卡保留淡虚线 `border-border/40` 作为可创建暗示。
- 首屏项目列表首次拉取完成前，在「新建画布」卡之后展示 8 张与正式卡片同尺寸（400×290、190px 预览 + 100px 信息）的 `components/ui/skeleton` 骨架卡，避免数据到达时布局跳动；首次拉取成功（含空列表）或失败后收口骨架，后续刷新已有列表不重复闪骨架。加载态由 `entities/project` 公共 selector `useProjectsInitialLoad` 提供。
- 路由壳在外层包裹与灵感大厅相同的 `StudioSidebar` 壳（传入 `accountMenu` / `accountSettings`，由壳在右上角浮层渲染唯一的账号菜单）；`ProjectListPage` 不再自行渲染账号菜单、不再接收 `accountMenu` / `accountSettings` props，也不再自行承担纵向滚动或内容容器留白（根节点仅保留 `ui-select-none text-foreground`，滚动与内边距 / 宽度上限由壳统一提供）。
- 项目页页头（2026-12-24 统一）：与灵感大厅使用同一主标题样式（`text-2xl font-semibold tracking-tight`）与副标题样式（`mt-1.5 text-sm text-muted-foreground`）；标题行保留左侧「全部画布」+ 数量，下方补一行副标题 `project.subtitle`（中文「查看并管理你的全部画布」/ 英文「View and manage all your canvases」）。
- 既有项目卡片能力（设置封面、重命名、删除、整卡跳转、未落盘保存 flush 后再刷新）不因布局调整而退化。

### 3. 灵感大厅页调整

- 移除 `InspirationHallPage` 顶部「返回项目」链接与右侧 `AccountMenu` 及其相关本地状态（`avatarOpen` / `settingsOpen` / `router` / `useCurrentUser` 等仅服务于已移除 UI 的依赖）；账号菜单由 `StudioSidebar` 在壳的右上角顶部操作浮层统一提供。
- 2026-12-24 修订：`/inspirations` 不再有 52px 共享顶栏，`InspirationHallPage` 不再自持纵向滚动容器或内容容器留白 / 宽度上限（均由壳提供，根节点仅保留 `text-foreground`）；大标题、副标题、筛选带、网格与详情弹窗等页面内容保持不变。
- 本次仅移除重复入口；灵感大厅后续的筛选带、卡片呈现与滚动加载调整由 [inspiration-hall-layout.md](inspiration-hall-layout.md) 规则 2「筛选带结构」、规则 3「卡片与网格」与规则 4「无限滚动与骨架」定义，详情弹窗与业务规则保持不变。

## 技术影响

- app 层布局组件 `web/src/components/layout/StudioSidebar.tsx`（仅导航与壳，不含业务逻辑）统一为侧栏 + 内容区唯一滚动容器 + 统一内容容器 + 顶部操作浮层，移除 `hideHeader` / `headerContent` props；`StudioAccountMenu.tsx` 由壳浮层渲染（按钮样式、下拉菜单与交互不变）；`(app)/project/page.tsx` 与 `(app)/inspirations/page.tsx` 均以 `accountMenu` / `accountSettings` 注入账号能力。
- `ProjectListPage.tsx`：移除「灵感大厅」链接及 `StarOutlined` 引用；2026-12-24 再移除自带的 `AccountMenu` 实现、`accountMenu` / `accountSettings` props 及仅服务它的状态 / 导入（`avatarOpen` / `settingsOpen` / `useCurrentUser` / `logout` / `savePreference`），根节点去掉 `h-full overflow-y-auto` 与 `p-6 md:p-10` 内边距（改由壳统一内容容器提供），标题行去掉自身 `max-w-[2064px]` 并只保留「全部画布」+ 数量；同步更新 `ProjectListPage.test.tsx`。
- `InspirationHallPage.tsx`：移除顶部返回与账号菜单相关 UI / 状态，主内容区保持；2026-12-24 去掉自身 `overflow-hidden` / `overflow-y-auto` 包裹，改由壳滚动；随后去掉根节点 `mx-auto max-w-[2064px] px-4 py-6 sm:px-6 md:py-8`，改由壳统一内容容器提供留白与宽度上限；根节点同时由 `<main>` 改为 `<div>`，避免在 `SidebarInset`（`<main>`）内嵌套 `<main>`。
- 更新 `web/src/components/ui/tooltip.tsx`：统一气泡与箭头配色为 `#404040` + 白色文字。
- 更新 `web/src/lib/i18n/zh-CN.json` 与 `en-US.json`：新增 `studio.nav.*`、`studio.brand` 与 `project.subtitle` 键；移除 `inspirations.backToProjects` / `inspirations.accountMenu` / `project.inspirationHall`；`inspirations.subtitle` 改为前台文案（中文「浏览图片、视频与文本创作灵感」/ 英文「Browse image, video, and text ideas」）。
- 新增压缩后的品牌资源 `web/public/brand/leosa-emblem-96.png` 与 `leosa-logo-horizontal-white-176.png`。
- 更新 `InspirationHallPage.test.tsx`（新增不自行声明内容容器宽度 / 内边距断言）与 `ProjectListPage.test.tsx`（断言根节点不再含内边距类）；`StudioSidebar.test.tsx` 覆盖导航项、高亮、折叠偏好持久化，以及账号菜单位于滚动容器之外、内容由 `data-slot="studio-content"` 统一内容容器包裹的壳结构。
- 同步修订 `specs/platform/inspiration-hub.md` 规则 8 与技术影响中的导航入口描述，保持条款单一权威：入口归属由本 Spec 定义，灵感业务规则仍归 `inspiration-hub.md`。
- 遵守 `web/AGENTS.md` 八.1 / 八.2：app 层可组合 feature 公共 API；`features/*` 之间不得互导；图标仅从 `components/ui/AppIcon` 获取；通用控件走 `components/ui`。

## 异常与边界

- 侧栏折叠偏好读取 `localStorage` 时需 try/catch，服务端快照固定为展开，避免 hydration 不一致（沿用 `AdminShell` 模式）。
- 折叠态下导航项 Tooltip 依赖全局 `TooltipProvider`；`AppProviders` 已提供，独立测试需显式包裹。
- 移动端（宽度 < 768px）侧栏为抽屉，壳的滚动容器顶部预留 48px 触发区（`pt-12 md:pt-0`），抽屉触发按钮与账号菜单浮于内容上方、在浮层行内居中，不与页面标题重叠（移动端叠加内容容器 `pt-6` 后正文距视口顶部 72px）；主内容单列、左右 16px 内边距且无横向溢出；折叠态下导航项 Tooltip 可用、`focus-visible` 可见。
- 桌面端内容从距顶 80px 开始，初始不与顶部 20px 起的账号菜单浮层重叠；两页共用壳内容容器，切换页面时内容左缘与最大宽度一致（视觉左右边距同为 40px，右侧 30px 内边距 + 10px 预留滚动条槽位）；滚动条槽位始终预留，内容区宽度不随滚动条出现 / 消失变化。
- 浮层覆盖区域不拦截指针事件（容器 `pointer-events-none`、控件 `pointer-events-auto`），下方卡片 / 按钮可正常点击与滚动；两页顶部标题均在左侧，初始位置不与右上角浮层重叠；滚动时内容从浮层下方经过属预期（与即梦一致）；浮层距右侧 20px，不与纵向滚动条重叠；账号菜单按钮保留 `bg-popover` 药丸底，明暗主题下与滚动内容保持对比度。
- 明暗两套主题下侧栏对比度一致；主题 token 优先。

## 验收标准

1. `/project` 与 `/inspirations` 左侧仅显示「灵感」「画布」两项导航，当前页高亮，点击可在两页间切换；`/canvas/[projectId]` 与 `/admin` 布局不受影响。
2. 侧栏支持折叠 / 展开、偏好刷新保持、折叠态图标 Tooltip 正常、移动端抽屉可用且无横向溢出。
3. `/project` 页面内容与改造前一致（仅多出左侧导航、移除「灵感大厅」入口、首屏加载态显示 8 张同尺寸骨架卡、页头与灵感大厅统一为 `text-2xl` 主标题 + 一行副标题并保留数量），右上角账号菜单唯一且由壳浮层提供（保留现有药丸按钮，距内容区顶部 / 右侧 20px；游客态该位置为「登录」按钮，见 [public-home-login-modal.md](public-home-login-modal.md) 规则 4「游客态前台壳」）；`/inspirations` 右上角账号菜单唯一且无「返回项目」重复入口与整行顶栏；两页主标题字号与副标题样式一致。
4. `/project` 项目卡片原有能力（新建、重命名、改封面、删除、跳转）全部通过；「灵感大厅」由侧栏「灵感」导航进入。
5. `/inspirations` 搜索、分面、详情与复制行为保持通过；列表加载方式按 [inspiration-hall-layout.md](inspiration-hall-layout.md) 规则 4「无限滚动与骨架」执行。
6. 两页共用同一壳：无整行顶栏 / 底边框，内容区由壳级唯一滚动容器承载（侧栏导航自带的侧栏内滚动区除外）；两页共用壳的统一内容容器，桌面端上下留白 80px、左右视觉边距同为 40px、内容宽度上限 2064px，移动端左右 16px、正文距视口顶部 72px，两页切换时标题与网格左缘不跳动；滚动内容时右上角账号菜单位置保持不变（固定）且内容从浮层下方经过；浮层不阻挡下方内容点击；内容区滚动条出现 / 消失（如灵感大厅骨架与正式卡片切换）时布局不横向跳动；移动端顶部触发区不与标题 / 账号菜单重叠、无横向溢出；明暗主题正常。
7. 明暗主题、窄屏响应式、中英文 i18n 文案完整；`npm run typecheck`、`npm run lint`、web 相关 Vitest 用例与 `npm run check:spec-links` 通过（按项目规则串行、单 worker 执行）。

## 已确认决策

- D1（2026-12-23）：左侧导航仅「灵感 / 画布」两项；「画布」指向现有 `/project`，「灵感」指向 `/inspirations`；侧栏支持折叠并持久化；账号菜单保留页面右上角；不实现积分 / 升级 / 通知。
- D2（2026-12-23，实现中修订）：用户明确要求 `/project` 页面只显示原来的页面，不要后续添加的 Hero、静态提示词区与亮点功能；撤销首页内容改造，仅保留左侧菜单。
- D3（2026-12-23，实现中修订）：移除项目页头部的「灵感大厅」入口（与侧栏重复）；移除侧栏边轨与可见边框；品牌图使用 `web/public/brand` 透明 PNG（压缩派生），展开时按钮置于 Leosa 右侧、折叠时点击徽标展开；项目 Tooltip 统一为参考图 2 的 `#404040` + 白色文字（明暗主题一致）。
- D4（2026-12-23，实现中修订）：侧栏展开宽 240px；项目卡片高 290、宽上限 400，1/2/3/4/5 列断点自适应居中（5 列在视口 ≥2064px 生效，1440px 为 3 列约 361px 宽），普通卡无可见边框（新建卡保留淡虚线）；修复窄屏抽屉触发按钮与页面标题重叠。
- D5（2026-12-24，用户确认并指示实现）：参考即梦首页统一两页的页面壳——移除 52px 共享顶栏与 `hideHeader` / `headerContent` 分支，改为壳级唯一内容滚动容器 + 绝对定位顶部操作浮层（透明、无底栏 / 边框），右上角账号菜单固定在滚动容器之外；两页内容布局各自保持不变，不将项目页向灵感页靠齐；不引入即梦的促销 / 积分 / 会员 / 通知 / CLI / 桌面端入口。
- D6（2026-12-24，实现中用户要求按即梦修订）：浮层位置由「对齐旧顶栏」改为对齐即梦首页——相对 `SidebarInset` 顶部 20px、右侧 20px（`top-5 right-5`，移动端抽屉触发距左侧 20px）；账号菜单保留现有「头像 + 用户名 + 下拉箭头」药丸触发按钮，不缩成纯头像（即梦右上角由积分 / 会员 / 消息 / CLI 等一排控件支撑，本项目仅有账号入口，保留名字更合适）；滚动时位置固定不变。
- D7（2026-12-24，用户要求统一两页内容容器并参照即梦）：原来 `/project` 为 `p-6 md:p-10`、`/inspirations` 为 `px-4 py-6 sm:px-6 md:py-8`，桌面端左右相差 16px（移动端 8px）、顶距相差 8px，属于两页各自维护造成的漂移；改为由 `StudioSidebar` 壳提供统一内容容器，两页根节点不再各自声明内边距 / 最大宽度。实测即梦首页内容区 `.content-QIjBZ9` 为 `padding: 80px 24px 80px 40px`、`max-width: 2108px`，滚动容器原生滚动条 16px（240px 侧栏外，内容 x 280–1384，左右视觉边距同为 40px），故桌面端采用上下 80px、左 40px、右 30px（+ 本项目实测 10px 预留滚动条槽位 = 视觉 40px；`scrollbar-width: thin` 下 Chrome 槽位为 10px，`::-webkit-scrollbar` 的 6px 不生效）；移动端取左右 16px、上下 24px；宽度上限沿用网格上限 2064px；不在页面组件内重复声明。
- D8（2026-12-24，用户要求统一页头层级）：项目页原为 `text-lg` 标题且无副标题，灵感大厅为 `text-2xl` + 副标题；统一为 `text-2xl font-semibold tracking-tight` 主标题 + `mt-1.5 text-sm text-muted-foreground` 副标题，项目页新增 `project.subtitle`（中文「查看并管理你的全部画布」/ 英文「View and manage all your canvases」）并保留数量。
- D9（2026-12-24，用户指出前台文案不应出现后台概念）：灵感大厅副标题删去「订阅来源同步的」，中文改为「浏览图片、视频与文本创作灵感」，英文改为「Browse image, video, and text ideas」。
- D12（2026-12-24，用户反馈账号菜单横线偏重并建议从共享组件根改）：共享 `components/ui/dropdown-menu.tsx` 的 `DropdownMenuSeparator` 默认颜色由 `bg-border` 调为 `bg-border/40`，所有下拉菜单分隔线统一减淡（明暗主题下相对背景增量约 4% / 浅灰透明，对齐即梦参考图分隔线强度）。
- D13（2026-12-24，用户反馈分隔线左右没留白、菜单外框偏重并建议继续从共享组件根改）：`DropdownMenuSeparator` 改为 `mx-3 my-1 h-px bg-border/40`（内容区 p-1 4px + mx-3 12px = 距弹层边缘 16px；320px 菜单线宽 288px，对齐即梦参考图分隔线 x=64..351 / 面板 48..367）；`DropdownMenuContent` 与 `DropdownMenuSubContent` 外框由 `ring-1 ring-foreground/10` 调为 `ring-1 ring-border/40`，与分隔线同强度。
- D14（2026-12-24，用户选中生成面板 `Card` 与设置 / 模型选择 `Popover` 询问边框是否同改）：共享表面容器外框统一降为容器描边强度——`Card`、`PopoverContent`、`HoverCardContent`、`SheetContent` 使用 `border-border/40`（Card/Popover/HoverCard 保持 `border` 宽度），`DialogContent`、`AlertDialogContent`、`SelectContent`、`ContextMenuContent`、树形选择浮层使用 `ring-1 ring-border/40`；`ContextMenuSeparator` / `SelectSeparator` 同步 `mx-3 my-1 h-px bg-border/40`；业务浮动容器（`ProjectToolbar` / `Dock` 的 Card 移除显式 `border-border` 继承容器描边，`FeedbackHost` 通知浮层、`AdminTrendChart` 悬浮提示、`ChannelSchemaEditor` 拖拽预览改为 `border-border/40`）同步收敛；输入框、按钮、表格 / 面板结构线等交互与结构边框（`border-input` / `border-border`）保持不变。
- D15（2026-12-24，用户反馈模型选择弹层中间竖线偏重且上下无留白）：`ModelSelector` 与后台 `ChannelsPreviewSection` 的左右分栏竖线由左侧列表 `border-r` 改为共享 `Separator`（`orientation="vertical"`、`className="my-2 bg-border/40"`），竖线距弹层内容区上下各 8px、随内容区高度拉伸，颜色与横线同强度。
- D16（2026-12-24，用户确认在账号菜单红线区域加入「存储用量卡」）：共享 `UserMenuPopover` 读取 `useUserStorage()` 并在菜单打开时刷新，展示已用 / 配额文本与进度条（初版可选，D17 修订为固定渲染），不引入积分 / 购买 / 会员入口。
- D17（2026-12-24，用户反馈 320px 菜单太宽并对照后台账号菜单、要求存储下方固定放进度条）：创作台账号菜单弹层宽度改为与后台账号菜单一致的 `w-(--radix-dropdown-menu-trigger-width) min-w-56 rounded-lg`（约 224px）；存储用量卡固定渲染进度条（有限配额 `bg-primary` 比例填充，不限量满宽中性条 `bg-foreground/25`，加载中空轨道，轨道 `bg-foreground/10`），避免高度跳动。
- D11（2026-12-24，用户反馈对照即梦账号菜单参考图）：创作台账号菜单弹层宽度改为 320px（`w-80`，参考图面板实测 320px；后被 D17 收窄为约 224px）；共享用户信息行在用户名下方增加 `UUID` 标签与复制图标按钮（`title` 显示完整 UUID，点击复制）；画布 / 后台菜单共用该信息行、弹层宽度不变。
- D10（2026-12-24，用户反馈侧栏导航图标离左侧太近并对照即梦参考图，随后要求同步后台侧栏并下沉共享组件）：导航组水平内缩由 8px 调为 12px（折叠态保持 8px）、导航项图标与文字间距由 8px 调为 12px、按钮水平内边距 12px，统一由 `components/ui/sidebar.tsx` 默认样式提供；`AdminShell` 侧栏继承同一间距并将头部品牌区间距对齐 20px；创作台导航项高度 36px 暂不变。

- D18（2026-12-25，用户要求去掉 UUID 复制按钮默认 tooltip）：移除 `UserMenuPopover` UUID 复制按钮的 `title={userId}` 原生提示，保留 `aria-label`（`auth.copyUserId`）与点击复制行为。

## 待确认事项

目前无阻塞实现的待确认事项。

## 当前状态

- 状态：**已实现**（2026-12-23 首次实现、随 `5d5eee18` 提交并经用户验收；2026-12-24 按用户要求完成统一壳修订——壳级唯一内容滚动容器 + 顶部操作浮层固定账号菜单 + 两页共用统一内容容器 + 统一页头层级 + 前台副标题文案，并完成 D10–D15 侧栏留白、账号菜单与浮层描边 / 分隔线调整；D1–D15 已落地并提交（`f1afaa82`、`e1f1dcbd`）；2026-12-24 用户验收通过并设为「已实现」）。
- 已验证（2026-12-24，均已实测）：
  - `npm run typecheck` 通过；`npm run lint:web` 0 error / 9 既有 warning；`npm run check:spec-links` 通过（Markdown 链接 782 条，路径引用 1569 处）。
  - 相关 Vitest 3 文件 / 33 用例通过：`StudioSidebar.test.tsx` 5、`ProjectListPage.test.tsx` 16、`InspirationHallPage.test.tsx` 12；全量 web Vitest（单 worker）397 文件 / 4095 用例全部通过（452.81s）。
  - 浏览器预览（视口 1530×1077）：`/project` 与 `/inspirations` 均无整行顶栏（`header` 0 个）、仅 1 个 `main`；两页内容容器均为 x=280 / right=1490 / 宽 1210（相对 240px 侧栏与视口右缘视觉边距同为 40px；桌面计算内边距 `80px 30px 80px 40px`，滚动条槽位宽 10px）；`/project` 主标题 24px/600、副标题 14px 新文案「查看并管理你的全部画布」、数量 7；`/inspirations` 主标题 24px/600、副标题 14px「浏览图片、视频与文本创作灵感」；`scrollbar-gutter: stable` 生效（隐藏内容前后 `clientWidth` 恒为 1280、`offsetWidth` 1290）。账号菜单药丸按钮 123×42，位置恒为 top 20 / right 20（距视口右缘 20px）：`/project` 滚动到底（scrollTop 75）与 `/inspirations` 滚动 400 后按钮矩形不变、内容从下方经过；浮层 `pointer-events: none`，浮层下方可命中页面内容；点击账号按钮可打开下拉菜单（账号设置 / 简体中文 / 管理后台 / 退出登录）。
  - 移动端 375×812：`/project` 与 `/inspirations` 内容容器均 x=16 / right=359 / y=72，抽屉触发按钮 x=20、账号药丸 right=355（距右 20px），标题与浮层不重叠，页面与滚动容器均无横向溢出。
  - 明暗主题：切换 `html` 的 dark/light class 后主标题、副标题与账号药丸（`bg-popover`）均随主题 token 切换对比度正常。
- 未覆盖：此前记录的折叠徽标 Tooltip 真实鼠标悬停、完整逐页人工走查等非阻塞人工观感项保留为技术验证备注；用户已于 2026-12-24 验收通过并设为「已实现」。
- 2026-12-24（D10 侧栏横向留白调整，已验证）：共享 `SidebarGroup` / `SidebarMenuButton` 默认样式提供 12px 横向内边距与 12px 图标文字间距（折叠态 8px 居中）；创作台展开态导航项 x=12 / right=227（宽 215）、图标 x=24、文字 x=52，品牌 img 容器 x=18（可见内容左缘约 21px）、收起按钮 right=221，折叠态侧栏宽 48、图标与头部按钮中心 x=24；后台 `AdminShell` 继承同一间距、头部品牌标志 x=20；`StudioSidebar.test.tsx` 6 用例、`AdminShell.test.tsx` 通过，`npm run typecheck`、`npm run lint:web`（0 error / 9 既有 warning）、`npm run check:spec-links` 通过。
- 2026-12-24（D11 账号菜单宽度与 UUID 复制入口，已验证）：创作台账号菜单弹层 320px（`w-80`），共享用户信息行显示 `UUID` + 复制按钮，`title` 为完整 UUID，点击复制 `user.id`（成功 `common.copied` / 失败 `common.copyFailed`）；`UserMenuPopover.test.tsx` 3 用例、`StudioAccountMenu.test.tsx` 6 用例通过，`npm run typecheck`、`npm run lint:web`、`npm run check:spec-links` 通过；未做已登录态浏览器走查（预览为游客态）。
- 2026-12-24（D12 / D13 下拉菜单分隔线与外框统一减淡并内缩，已验证）：共享 `DropdownMenuSeparator` 为 `mx-3 my-1 h-px bg-border/40`、`DropdownMenuContent` / `DropdownMenuSubContent` 为 `ring-1 ring-border/40`；`UserMenuPopover.test.tsx`（3 用例）、`StudioAccountMenu.test.tsx`（6 用例）、`DropdownMenu.test.tsx`（13 用例）通过；`npm run typecheck`、`npm run lint:web`、`npm run check:spec-links` 通过；预览计算样式确认 `w-80`=320px、分隔线左右 margin 12px + `bg-border/40`（暗色主题约 4% 白）、外框 `ring-border/40` 1px 同色；未做已登录态菜单目视走查（预览为游客态）。
- 2026-12-24（D14 共享表面容器外框统一减淡，已验证）：`Card` / `PopoverContent` / `HoverCardContent` / `SheetContent` 为 `border-border/40`，`DialogContent` / `AlertDialogContent` / `SelectContent` / `ContextMenuContent` / `TreeSelect` 浮层为 `ring-border/40`，`ContextMenuSeparator` / `SelectSeparator` 为 `mx-3 my-1 h-px bg-border/40`；`Card.test.tsx`、`Popover.test.tsx`、`Dialog.test.tsx`、`HoverCard.test.tsx`、`Select.test.tsx`、`Sheet.test.tsx`、`TreeSelect.test.tsx`、`AppUiProvider.test.tsx`、`LoginFeedback.test.tsx`、`AdminTrendChart.test.tsx`、`DirectorOverlay.test.tsx` 与用户菜单相关测试通过；复查定向（`components`、`features/auth`、`features/director`、`AdminTrendChart`、`lib/i18n`）63 文件 / 316 用例通过；`npm run typecheck`、`npm run lint:web`（0 error / 9 条既有 warning）、`npm run check:spec-links` 通过。
- 2026-12-24（D15 模型选择弹层竖向分隔线，已验证）：`ModelSelector` 左侧分组列表移除 `border-r`，新增 `Separator orientation="vertical" className="my-2 bg-border/40"`；后台 `ChannelsPreviewSection` 同步；`ModelSelector.test.tsx` 断言竖向 Separator、`my-2` 与 `bg-border/40` 通过。
- 2026-12-24（D17 账号菜单收窄与固定进度条，已验证）：创作台账号菜单弹层 class 含 `w-(--radix-dropdown-menu-trigger-width) min-w-56 rounded-lg`（与后台一致，约 224px），不再使用 `w-80`；存储卡有限配额 30% 进度条宽度 30% / `bg-primary`、不限量满宽 100% / `bg-foreground/25` 且 `aria-valuetext` 保留「不限量」；`UserMenuPopover.test.tsx` 5 用例、`StudioAccountMenu.test.tsx` 6 用例通过，`npm run typecheck`、`npm run lint:web`、`npm run check:spec-links` 通过。
- 2026-12-24（D16 账号菜单存储用量卡，已验证）：共享 `UserMenuPopover` 打开时刷新存储摘要，卡片展示已用 / 配额与固定进度条（不限量满宽中性条，见 D17），`UserMenuPopover.test.tsx` 5 用例、`StudioAccountMenu.test.tsx` 6 用例通过；`npm run typecheck`、`npm run lint:web`（0 error / 9 条既有 warning）、`npm run check:spec-links` 通过。
