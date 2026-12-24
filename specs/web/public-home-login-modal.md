# 公开灵感首页与登录弹窗（Public Inspiration Home & Login Modal）

状态：已实现（2026-12-24 起草，同日用户确认 Spec 并完成实现；实现随提交 `2f2374b2` 提交，同日用户验收通过并设为「已实现」。实现与验证记录见文末「当前状态」。）

## 目标

1. 将登录/注册从独立整页（`/login`）改为首页上的可关闭登录弹窗，保留现有「左品牌视频/极光 + 右表单卡片」的左右布局与全部表单能力。
2. 把灵感大厅（`/inspirations`）开放为游客可浏览的公开首页：`/` 对游客与已登录用户都指向 `/inspirations`；游客可直接浏览列表、筛选、搜索、详情、复制提示词与查看原帖。
3. 项目（画布列表）、画布编辑器与管理后台仍要求登录：游客访问这些受保护路由时回到公开首页并弹出登录弹窗，登录成功后返回原目标。
4. 会话建立、会话过期与登出统一收口到公开首页语义：游客冷启动不出现「会话过期」提示，已登录会话过期才提示一次，登出后回到公开首页。
5. 未登录（无账号主题偏好）时前台主题跟随系统 `prefers-color-scheme`；登录后以账号主题偏好为准。

## 范围

- 首页与访问分流：`proxy.ts` 路由门、`/` 与 `/login` 的去向、受保护路由未登录重定向与 `next` 回跳、`next.config.ts` 重定向、Dockerfile 健康检查路径。
- 登录 UI：从 `web/src/app/(auth)/login/` 迁移为 `features/auth` 的登录弹窗组件与 app 层弹窗宿主/入口桥接；删除 `(auth)` 路由组与 `/login` 页面。
- 前台壳与页面：`StudioSidebar` / `StudioAccountMenu` 游客态（右上角「登录」按钮、点击「画布」弹登录）、灵感大厅游客可读、项目页/画布页/管理后台登出入口。
- 公开只读接口：`server/http/routes/inspirations.ts` 取消三个只读接口的登录鉴权，缓存头改 `public`，新增按 IP 的公开读限流（系统设置键与后台设置元数据）。
- 会话：`entities/user` 会话探测静默处理、公开只读会话状态（`useSessionStatus`）、全局 401 分流、`lib/api/client` 401 注入契约调整。
- 同步修订受影响的既有 Spec 条款（见「技术影响」）。

非目标：

- 不改变登录 / 注册协议、JWT / httpOnly cookie 过期规则、`/api/auth/*` 响应结构、账号资料与偏好保存。
- 不改变灵感业务的抓取、同步、搜索匹配、分面、排序、分页、字段投影、封面转码与生命周期（仍归 [inspiration-hub.md](../platform/inspiration-hub.md) 规则 8「前台灵感大厅」、规则 9「前台接口与性能」）。
- 不开放任何写接口、用户数据或管理接口；`/api/projects*`、`/api/canvas*`、`/api/assets*`、`/api/generate*`、`/api/files*`、`/api/admin/*` 鉴权不变。
- 不做营销落地页、公开作品投稿、积分 / 会员 / 通知；不引入新的第三方 UI 库或图标库。
- 不改变 `/admin` 的角色门规则（仍由 `proxy.ts` 按 `/api/auth/me` 角色收口，非 admin 回 `/project`）。

## 业务规则

> 规则编号供其他 Spec 引用（格式：`规则 N「标题」`）。

### 1. 首页与访问分流

1.1 `/` 对游客与已登录用户统一进入公开首页 `/inspirations`（307）：

- 有效会话（token 通过校验，或后端不可达且 `WEB_AUTH_GATE_MODE=fail-open` 且带 token）→ `/inspirations`，不自动弹登录弹窗。
- 无有效会话（无 token、本地过期 / 损坏 token、后端吊销、`fail-closed` 后端不可达）→ `/inspirations?login=1`，进入后自动弹出登录弹窗（见规则 3「登录弹窗」）。
- cookie 清理沿用既有策略：本地过期 / 损坏 token 清理 `leosa-user`；后端吊销同时清理 `leosa-auth-token` 与 `leosa-user`；`fail-closed` 后端不可达不清 cookie。

1.2 受保护路由保持必须登录：`/project` 及子路径、`/canvas` 及子路径、`/admin` 及子路径。未登录访问时 307 到 `/inspirations?login=1&next=<encoded 原 pathname + search>`：

- `next` 由服务端对原路径（含查询串）做 URL 编码；客户端仅接受同源站内路径，且 pathname 必须命中 `/project`、`/canvas/…`、`/admin`、`/admin/…`，可带查询串；其余值（外链、`//…`、`\`、`javascript:`、非白名单路径等）忽略，按无 `next` 处理。
- 登录成功且存在合法 `next` 时跳转 `next`；`/admin` 的登录后角色门仍由 `proxy.ts` 执行（非 admin 由 proxy 送回 `/project`）。
- token 校验、`WEB_AUTH_GATE_MODE` 与 `/admin` 角色门逻辑保持不变，仅未登录目标由 `/login` 改为上述公开首页地址。

1.3 `/inspirations` 为公开页面，不经过 `proxy.ts` 路由门（从 `config.matcher` 移除）；`proxy.ts` 的 `matcher` 为 `["/", "/project/:path*", "/canvas/:path*", "/admin/:path*"]`。公开页首帧仍沿用根布局对 `leosa-user` 展示缓存的读取；会话状态由客户端 `/me` 探测确认（规则 5「会话建立、过期与登出」）。

1.4 移除 `/login` 独立页面与 `(auth)` 路由组；访问 `/login` 由 `next.config.ts` 重定向到 `/inspirations`（不带 `login=1`，不自动弹窗）。`Dockerfile` 的 web 健康检查由 `GET /login` 改为 `GET /inspirations`。

### 2. 公开灵感大厅与公开接口

2.1 游客可完整使用前台灵感大厅，不因未登录隐藏、禁用或遮挡任何浏览能力：列表、类型 / 分类筛选、搜索、无限滚动、详情弹窗（含 prompt 全文）、复制提示词、查看原帖。内容范围、搜索、分面、排序、分页、卡片与详情展示规则仍按 [inspiration-hub.md](../platform/inspiration-hub.md) 规则 8「前台灵感大厅」与规则 9「前台接口与性能」执行；[inspiration-hall-layout.md](inspiration-hall-layout.md) 规则 2–4 的页面结构不变。

2.2 以下三个只读接口取消登录鉴权（不再调用 `authenticateRequest`），请求校验、响应信封、字段投影与 404 / 422 条件不变：

- `GET /api/inspirations/entries`
- `GET /api/inspirations/entries/:id`
- `GET /api/inspirations/covers/:entryId`

2.3 公开接口缓存头改为允许共享缓存（响应为平台共享内容，不含用户私有数据）：

- 列表与详情：`Cache-Control: public, max-age=30`；
- 封面：`Cache-Control: public, max-age=31536000, immutable`（保留 `X-Content-Type-Options: nosniff` 等既有响应头）。

2.4 公开接口限流：新增按客户端 IP 的 Redis 滑动窗口限流策略 `public-inspiration`，覆盖规则 2.2 的三个接口并共享同一配额：

- 系统设置键：`rate_limit.public_inspiration_ip_max_requests`（默认 600）、`rate_limit.public_inspiration_window_seconds`（默认 60）；
- 超限返回 `429`、错误码 `common.rate_limited`、`Retry-After` 响应头（沿用 `failRateLimited`）；客户端 IP 解析复用 `requestRateLimitIp` 与可信代理网段设置；
- 复用现有 `RateLimitStore` 与 fail-open 语义（Redis 故障放行并节流记录错误）；
- 管理后台系统设置页「认证」页签的请求限流组展示两项新键并支持修改，带单位与中英文文案。

2.5 其余接口鉴权不变；`/api/admin/inspirations/*` 仍经 `requireAdmin`。

### 3. 登录弹窗

3.1 登录/注册 UI 迁移为 `features/auth` 公共导出的 `LoginModal`，沿用现有左右布局与视觉：左侧品牌区（视频轮播 + 压暗遮罩 + 青柠极光 + `APP_NAME` 逐字入场 + tagline，`lg` 以下隐藏）、右侧表单卡片（登录 / 注册模式切换、用户名与密码校验、密码可见切换、聚光按钮、成功 / 失败提示）。校验规则与文案保持现状（含注册密码 72 字节上限）。

3.2 外框改用 `components/ui/dialog` 居中模态：

- 桌面（≥1024px）居中大弹窗，尺寸约 `min(1120px, calc(100vw - 2rem))` × `min(720px, calc(100dvh - 2rem))`，圆角与遮罩沿用 Dialog 既有样式；左右各占一半（沿用现有 `w-1/2`）。
- 小于 1024px 沿用原登录页行为隐藏左栏、仅显示右栏表单，弹窗宽度按视口收窄，不出现空白左半。
- 弹窗内布局以弹窗自身尺寸为基准：不再依赖 `50vh`、`vw` 等视口单位；右栏表单块在弹窗内垂直居中（`margin: auto` 居中，内容超出高度时回退为顶部对齐并可滚动，表单不贴顶、上下留白均衡）；左栏极光相对左栏尺寸缩放，视觉比例与原登录页一致。保留现有 `login-*` keyframes 与 `prefers-reduced-motion` 处理；明暗主题 token 表现不变。

3.3 可关闭与提交保护：

- 支持右上角关闭按钮（`DialogContent` 内置关闭按钮，`common.close`）、Esc、点击遮罩关闭；关闭后焦点按 Dialog 默认行为还原到触发元素。
- 游客关闭后留在当前页继续浏览，不跳转、不强制重新打开。
- 提交中（登录 / 注册请求未结束）忽略关闭请求，防止迟到结果造成跳转或状态错乱；请求结束后恢复可关闭。
- 每次打开弹窗重置为登录模式并清空输入与错误状态；关闭或成功后不保留密码。

3.4 打开入口与自动弹窗：

- 游客从 `/` 进入：`/inspirations?login=1` 触发自动打开一次（规则 1.1）。
- 直接访问 `/inspirations`（无 `login=1`，含分享链接）不自动弹窗；游客点击右上角「登录」按钮打开弹窗（无 `next`，规则 4.1）。
- 游客点击侧栏「画布」或访问受保护路由被重定向到 `/inspirations?login=1&next=<目标>` 时打开弹窗并记录 `next`（规则 1.2、规则 4.2）。
- 会话过期流程（规则 5.2）通过 `/inspirations?login=1` 打开弹窗。
- `login` / `next` 参数在打开弹窗时即被消费，地址栏清理为 `/inspirations`，清理不触发整页重载、不丢失已加载的灵感内容；刷新已清理的 `/inspirations` 不再次自动弹窗。同一次页面生命周期内关闭后可通过登录入口重新打开。

3.5 提交与成功：

- 校验与失败提示沿用现有登录页（字段内联错误、`message.error` 显示接口错误、提交中 loading 态）。
- 登录 / 注册成功：`message.success` 现有文案；关闭弹窗；存在合法 `next` 时 `router.replace(next)`，否则留在当前页（通常为 `/inspirations`），不再默认跳 `/project`。登录态更新后前台壳右上角切换为账号菜单（规则 4.1）。
- 注册 / 登录模式切换沿用现有行为（切换时清空输入与错误）。

3.6 可访问性与焦点：弹窗内提供 `DialogTitle` / `DialogDescription`（对应现有登录 / 注册标题与副标题），初始焦点由 `DialogContent` 既有焦点策略落在用户名输入框；表单 `Label`、错误 `aria-describedby` 与密码显隐按钮可访问文案保持；关闭按钮复用内置可访问文案。

3.7 会话过期提示：弹窗每次打开时检查一次性标记 `SESSION_EXPIRED_FLAG`，存在则移除并 `message.error(i18n.t("error.session_expired"))` 提示一次（沿用现登录页逻辑）；游客从 `/` 进入或点击登录按钮打开时无该标记，不提示。

### 4. 游客态前台壳

4.1 右上角操作位（`StudioSidebar` 顶部浮层内的 `StudioAccountMenu`）：未登录（无当前展示用户）时显示「登录」按钮，沿用原账号药丸所在槽位与药丸样式（`bg-popover`），文案取 `auth.login.signIn`（中文「登录」/ 英文 `Sign in`），点击打开登录弹窗（无 `next`）；已登录显示现有账号菜单（头像 + 用户名 + 下拉）与账号设置弹窗不变。登录 / 登出后随 store 状态即时切换。

4.2 侧栏导航（`StudioSidebar`）：「灵感」「画布」两项、顺序、高亮、折叠、移动端抽屉与壳结构均不变（见 [web-studio-home-shell.md](web-studio-home-shell.md) 规则 1「侧栏与页面壳」）。游客在 `/inspirations` 点击「画布」不导航，直接打开登录弹窗并设 `next = /project`（移动端同时关闭抽屉）；关闭后留在灵感页，登录成功跳 `/project`。已登录点击照常导航。若点击时会话状态尚未确认（`unknown`），允许普通链接导航，由 `proxy.ts` 重定向到 `/inspirations?login=1&next=/project`，结果等价。

4.3 `/inspirations` 内容对游客与已登录一致，不增加「登录后查看」遮罩或功能限制；唯一壳层差异为右上角「登录」按钮与账号菜单（以及登录后账号主题 / 语言偏好同步，沿用现有 store 订阅）。

4.4 主题跟随系统：

- 未登录（无账号主题偏好）时前台按系统 `prefers-color-scheme` 自动选择明暗主题，并在系统明暗切换时实时跟随；首屏由根布局的阻塞内联脚本在首次绘制前设置主题类（未登录不写死深色），避免先亮后暗 / 先暗后亮的闪烁。
- 已登录以账号主题偏好为准（登录后应用账号主题；登出后恢复跟随系统）。账号主题值缺失或非常规取值时回退跟随系统。

### 5. 会话建立、过期与登出

5.1 会话探测静默：`(app)/layout.tsx` 的 `useSessionBootstrap` → `initializeSession` 调 `/api/auth/me` 不再触发全局 401 流程：

- 401 或空响应视为确认未登录：`sessionStatus = guest`，清空 `user` / `storage` / `role` 与 `leosa-user` 展示缓存；不调用服务端登出、不写 `SESSION_EXPIRED_FLAG`、不提示、不导航。
- 网络失败 / 5xx 保持现有 `unknown` 语义（保留展示缓存，不触发登录态副作用）。
- 游客首次访问 `/inspirations` 因此不出现「会话过期」提示，且不发起 `upload-limits` 预热（`useSessionUser()` 门控不变）。

5.2 全局 401（非会话探测请求）按当前会话状态分流，替代原「是否位于登录页」的 pathname 分流：

- 已确认登录会话（`authenticated`）收到 401：按会话过期处理——清本地会话并向服务端注销（沿用 3 秒超时放行语义），写入一次性 `SESSION_EXPIRED_FLAG`，`router.replace("/inspirations?login=1")`；灵感页弹窗打开并提示一次「会话过期」。不携带 `next`（过期后回到公开首页，不自动重回旧页面）。
- 未确认 / 游客（`unknown` / `guest`）收到 401：仅执行 `invalidateSession()` 本地失效清理，不调用服务端登出、不写标记、不提示、不导航。
- 既有账号切换与会话取消保护保持：旧会话迟到 401 不得登出或导航新会话（`captureSession` / `changeSession`）；401 处理单飞标记不变。
- `entities/user` 提供只读会话状态（公开 selector `useSessionStatus`，取值 `unknown` / `authenticated` / `guest`）；`lib/api/client` 移除 `/login` pathname 特判，由注入的未授权处理器按会话状态决定是否按过期处理（过期标记与导航仅在已确认会话分支发生）。

5.3 已确认会话下的其他 `/me` 调用（如 `refreshStorage`）401 仍走 5.2 的过期流程（与会话探测静默分离）。

5.4 登出导航统一到公开首页：

- `StudioAccountMenu`（项目页 / 灵感页）与 `AdminShell` 退出登录：`logout()` 完成后 `router.push("/inspirations")`（替代 `/login`）。
- 画布页退出确认：`logout()` 完成后 `router.push("/inspirations")`（替代 `/`）。
- 在灵感页上登出：仅切回游客态（账号菜单 →「登录」按钮），不强制打开登录弹窗、不刷新页面。
- 退出请求超时 / 失败仍按现有 3 秒超时放行并先本地清态。

## 现状盘点（已验证事实，2026-12-24）

- `/` 无对应页面文件，仅由 `web/src/proxy.ts` 处理：未登录（含过期 / 吊销 / fail-closed）→ `/login`；有效会话 → `/project`；已登录访问 `/login` → `/project`。`matcher` 为 `/`、`/login`、`/project/:path*`、`/canvas/:path*`、`/inspirations/:path*`、`/admin/:path*`。
- 登录页 `web/src/app/(auth)/login/page.tsx`（`(auth)/layout.tsx` 透传）：`h-screen w-screen` 左右两半，左 `LeftPanel`（视频轮播 + 压暗 + 极光 + 品牌标题，`lg` 以下隐藏；极光使用 `vw`/`vh`）、右 `RightPanel`（点阵背景 + 表单卡片；`paddingTop: max(96px, calc(50vh - 200px))`）；成功后 `router.replace("/project")`；打开时消费 `SESSION_EXPIRED_FLAG`。
- `inspirations` 路由 `/inspirations` 由 `(app)/inspirations/page.tsx` 组合 `StudioSidebar`（`accountMenu` / `accountSettings`）与 `InspirationHallPage`；数据经 `GET /api/inspirations/entries`、`/entries/:id`、`/covers/:entryId` 获取。
- 服务端 `server/http/routes/inspirations.ts` 三个只读接口全部调用 `authenticateRequest`；缓存头为 `private, max-age=30` 与 `private, max-age=31536000, immutable`。`server/core/ratelimit` 现有策略仅 `login`、`register`、`generate`、`media-edit`，IP 解析已有 `requestRateLimitIp`。
- 前端全局 401：`web/src/lib/api/client.ts` 以 `window.location.pathname === "/login"` 判定登录页；`web/src/providers/AppProviders.tsx` 注入 `invalidateSession` / `logout` 与导航 `router.replace("/login")`；`SESSION_EXPIRED_FLAG` 在过期跳转前写入、登录页读取。
- 登出入口：`StudioAccountMenu.tsx` 与 `AdminShell.tsx` 执行 `logout().finally(() => router.push("/login"))`；`app/(app)/canvas/[projectId]/page.tsx` 执行 `logout().finally(() => router.push("/"))`。
- `(app)/layout.tsx` 挂载 `useSessionBootstrap()`，`authApi.me()` 走普通 `api()`；`entities/user/selectors.ts` 尚未公开会话状态 selector；`useSessionUser()` 仅在 `authenticated` 时返回用户。
- `web/src/components/ui/dialog.tsx` 提供居中模态、遮罩、内置关闭按钮（`showCloseButton` 默认 true）、初始焦点策略与层级管理；`globals.css` 含 `login-*` keyframes。
- `Dockerfile` web 健康检查请求 `http://127.0.0.1:3000/login`；`web/next.config.ts` 现有 `/canvas` → `/project` 重定向。
- 主题链路：根布局 `web/src/app/layout.tsx` 在无 `leosa-user` 缓存用户时固定输出 `dark` 类；`AppProviders` 的 `ThemeModeSync` 在未登录（`user` 为空）时同样固定 `dark`，不读取系统 `prefers-color-scheme`。登录弹窗右栏此前使用固定顶部内边距，导致表单在弹窗内偏上。

## 参考依据（已实测，2026-12-24）

- 即梦（本地留存截图与可访问性快照，`.claude/rea-jimeng-ai-tool-home*.png`、`.claude/rea-jimeng-ai-tool-home.a11y.txt`、`.claude/rea-jimeng-home-clean-top.png`）：未登录访问 `/ai-tool/home` 时公共首页内容正常展示，叠加居中左右布局登录弹窗（左侧宣传图轮播 + 标题 / 说明，右侧登录表单与「欢迎登录即梦」标题，右上角关闭按钮，背景压暗）；关闭后可从右上角「登录」再次进入并继续浏览；已登录访问同一首页 URL 不显示弹窗，呈现已登录首页。其已登录首页为创作首页（侧栏「创作」第一项），本项目侧栏第一项为「灵感」，故统一以 `/inspirations` 作为游客与已登录的首页。
- LibTV 本地参考资料仅覆盖编辑器画布与接口探针，无首页 / 登录弹窗证据，不作为本 Spec 依据。

## 技术影响

前端 `web/`：

- 新增 `web/src/features/auth/components/LoginModal.tsx`，由 `web/src/features/auth/index.ts` 公共导出 `LoginModal`；整体迁移现 `app/(auth)/login/page.tsx` 的 `SplitText` / `VideoCarousel` / `AuroraLayer` / `LeftPanel` / `RightPanel` 与表单逻辑，外层改为 `Dialog` / `DialogContent`（`p-0 gap-0 overflow-hidden`、自定义宽高与圆角、内置关闭按钮），`DialogTitle` / `DialogDescription` 承接标题与副标题；props 含 `open`、`onOpenChange`、`onSuccess`（不直接依赖 app 层路由）；校验、失败提示、`SESSION_EXPIRED_FLAG` 消费、每次打开重置与提交中关保护在组件内完成，登录/注册成功调用 `onSuccess`。
- 删除 `web/src/app/(auth)/login/page.tsx` 与 `web/src/app/(auth)/layout.tsx`。
- 新增 app 层登录弹窗宿主（`web/src/providers/LoginDialogProvider.tsx`，导出 Provider 与 `useLoginDialog()`（`openLogin({ next? })`）：持有 `open` 与已校验的 `next`，渲染 `LoginModal`；`onSuccess` 时关闭弹窗并在存在 `next` 时 `router.replace(next)`。在 `AppProviders` 的 `AppUiProvider` 内挂载（弹窗内提示依赖反馈宿主）。
- 入口桥接（app 层，挂在 `(app)/inspirations/page.tsx` 内并以 `Suspense` 包裹）：读取 `login=1` / `next` query，调用 `openLogin({ next })` 并将地址清理为 `/inspirations`（不使用会触发整页重载的方式）；`next` 按规则 1.2 白名单校验。
- `web/src/proxy.ts`：`matcher` 改为 `["/", "/project/:path*", "/canvas/:path*", "/admin/:path*"]`；删除 `/login` 相关分支；`/` 有效会话 → `/inspirations`、未登录 → `/inspirations?login=1`；受保护路由未登录 → `/inspirations?login=1&next=<encoded pathname+search>`；保留 token 两级校验、`WEB_AUTH_GATE_MODE`、`/admin` 角色门与 cookie 清理语义。`web/next.config.ts` redirects 增加 `/login` → `/inspirations`。
- `web/src/components/layout/StudioSidebar.tsx`：`StudioNavLink` 在已确认游客（`useSessionStatus() === "guest"`）点击受保护的「画布」时 `preventDefault`，关闭移动端抽屉并 `openLogin({ next: "/project" })`；其余导航行为不变。
- `web/src/components/layout/StudioAccountMenu.tsx`：无展示用户时渲染右上角「登录」药丸按钮（`auth.login.signIn`，`UserOutlined` + 文案，打开登录弹窗）；登出导航改 `router.push("/inspirations")`。
- `web/src/features/admin/components/AdminShell.tsx` 登出导航改 `/inspirations`；`web/src/app/(app)/canvas/[projectId]/page.tsx` 登出确认后改 `router.push("/inspirations")`。
- `web/src/app/layout.tsx` 与 `AppProviders`：未登录（无账号主题偏好）主题跟随系统 `prefers-color-scheme`——根布局未登录不再写死 `dark` 类，`<head>` 内联脚本在首次绘制前按系统设置 `dark` / `light`（`<html suppressHydrationWarning>` 接受脚本类变更）；`ThemeModeSync` 以 `useSyncExternalStore` 订阅系统明暗并实时更新 `<html>` 类，账号主题存在时优先；已登录 SSR 仍按 `leosa-user` 缓存主题直出。
- `web/src/features/auth/components/LoginModal.tsx` 右栏表单块改为弹窗内 `m-auto` 垂直居中（内容超出时顶部对齐并可滚动）。
- `web/src/providers/AppProviders.tsx` 与 `web/src/lib/api/client.ts`：调整未授权注入契约——`lib` 不再按 `/login` pathname 特判，保留会话取消 / 单飞保护；app 注入的处理器按 `useSessionStatus` 最新值分流（`authenticated` → `logout()` 并返回按过期处理，由 `lib` 写 `SESSION_EXPIRED_FLAG` 并调用导航；否则 `invalidateSession()` 静默）；导航处理器改为 `router.replace("/inspirations?login=1")`。
- `web/src/entities/user`：`selectors.ts` 新增公开 `useSessionStatus()`（并导出 `SessionStatus` 类型）；`api.ts` 会话探测支持不触发全局 401（如 `skipUnauthorized` 选项或独立探测方法），`store.ts` 的 `initialize` 将探测 401 / 空响应按 guest 处理、网络 / 5xx 保持 unknown；`refreshStorage` 等其他 `/me` 调用仍走普通 `api()`。
- `web/src/styles/globals.css`：更新登录样式注释归属；按需调整弹窗内布局（极光相对尺寸、右栏内边距/滚动），保留 `login-*` keyframes 与 reduced-motion 规则。
- `web/src/lib/i18n/zh-CN.json` / `en-US.json`：新增公开读限流系统设置的两项标签 / 描述文案；登录按钮复用 `auth.login.signIn`，关闭复用 `common.close`，过期提示复用 `error.session_expired`。

服务端与配置：

- `server/http/routes/inspirations.ts`：移除三个只读接口的 `authenticateRequest`；缓存常量改为 `public, max-age=30` 与 `public, max-age=31536000, immutable`；每个只读接口入口执行 `checkPublicInspirationRateLimit(requestRateLimitIp(c))`，超限 `failRateLimited("common.rate_limited", retryAfterSeconds)`。
- `server/core/ratelimit/index.ts`：`RATE_LIMIT_POLICIES` 增加 `"public-inspiration"`（键 `rate_limit.public_inspiration_ip_max_requests` / `rate_limit.public_inspiration_window_seconds`），新增具名入口 `checkPublicInspirationRateLimit(ip)`。
- `server/core/settings/registry.ts`：新增上述两项设置（默认 600 与 60，窗口使用 `int(60, 1, MAX_SECONDS_WITHIN_SAFE_MS)`）；启动时按现有机制补齐默认值，无需数据库迁移。
- `web/src/features/admin/settings-meta.ts` 请求限流组加入两键并在 `ADMIN_SETTING_UNITS` 为窗口键配置 `seconds`。
- `Dockerfile` 健康检查路径改 `/inspirations`。

测试同步：

- 前端：`AuthLoginPage.test.tsx` 迁移 / 重写为 `features/auth/LoginModal.test.tsx`（校验、成功回调、打开重置、提交中不可关闭、错误提示）；`lib/proxy.test.ts` 与 next-config 相关测试改断言新重定向与 `next` 编码、`/inspirations` 不经 proxy；`lib/api/session-requests.test.ts`、`session/StaleUserCache.test.tsx` 覆盖游客静默 401 与已登录过期分流；新增登录入口桥接 / 弹窗宿主测试（query 触发、URL 清理、`next` 白名单、`/inspirations` 直接访问不弹）；`StudioSidebar.test.tsx`、`StudioAccountMenu.test.tsx`、`AdminShell.test.tsx` 覆盖游客登录按钮与画布拦截、登出目标 `/inspirations`。
- 服务端：`server/__tests__/http/routes/inspirations.test.ts` 改为无鉴权 200、`public` 缓存头、限流 429 + `Retry-After`；`server/__tests__/core/ratelimit/index.test.ts` 覆盖新策略；系统设置注册表 / 管理设置元数据相关测试覆盖新键。

需同步修订的既有 Spec 条款（实现时一并更新，保持条款单一权威）：

- [inspiration-hub.md](../platform/inspiration-hub.md)：规则 8「前台灵感大厅」（仅登录可见 → 公开可读）、规则 9「前台接口与性能」（接口鉴权与缓存头）、规则 10「权限、安全与数据边界」（前台接口与封面接口鉴权）、技术影响（proxy matcher）、验收 6 / 8、D8 / D9 / D10 及当前状态中对应描述。
- [session-identity-authority.md](session-identity-authority.md)：规则 2.2（登录页 / 受保护页 401 分流 → 本 Spec 规则 5「会话建立、过期与登出」）、规则 2.4（proxy 清理路径不再含 `/login` 与 `/inspirations`）、规则 3.1 / 3.2（登录页表述）、验收 1 / 3 与背景描述。
- [web-studio-home-shell.md](web-studio-home-shell.md)：现状盘点（`/` 与 proxy 重定向）、规则 1「侧栏与页面壳」（右上角账号区游客态、「画布」导航游客行为引用本 Spec 规则 4「游客态前台壳」）、验收 1 / 3 与技术影响。
- [frontend-next-nginx-gateway.md](frontend-next-nginx-gateway.md)：规则 3「路由门鉴权」（未登录目标改为公开首页）、规则 6「容器与编排」（web 健康检查 `GET /inspirations`）、验收 4 / 5。
- [admin-console.md](../platform/admin-console.md)：入口与路由（`/admin` 未登录跳转目标）、权限与安全「前端 `/admin` 路由门」、验收非 admin 访问条目。
- [system-settings-db.md](../platform/system-settings-db.md)：限流设置表新增两项键与键总数。
- [README.md](../README.md) 索引新增本 Spec（已随本次起草更新）。

遵守 `web/AGENTS.md` 八.1 / 八.2：`features/auth` 只依赖 `entities/user` 与共享层，不导入 app 层；弹窗宿主与 401 注入由 app 层组合根装配；图标仅从 `components/ui/AppIcon` 获取，通用控件走 `components/ui`。

## 异常与边界

- 游客关闭弹窗后刷新或直接打开 `/inspirations` 不再自动弹窗；只有 `/` 入口、登录按钮、受保护路由重定向与会话过期流程会打开弹窗。
- `next` 非法（外链、协议相对、反斜杠、非白名单路径）忽略，登录成功留在当前页；合法 `next` 保留原查询串；`/admin` 登录后的角色处置由 proxy 完成。
- 删除 `/login` 后访问 `/login` 重定向 `/inspirations`（不自动弹窗）；旧外部书签不会出现 404。
- 弹窗提交中关闭请求被忽略；关闭 / 成功重置表单且不留存密码；重复提交由 loading 态防抖。
- 游客冷启动 `/me` 401 静默；后端不可达 fail-open 时保留 unknown 与展示缓存、不弹过期提示；fail-closed 后端不可达按未登录重定向但不清 cookie（沿用现有语义）。
- `/inspirations` 不经过 proxy：持有已过期 / 吊销 httpOnly token 访问公开页时服务端不清理该 cookie，客户端 `/me` 401 静默清理展示缓存与本地身份；下一次访问受保护路由、`/` 或登出时清理 token cookie。`fail-open` 下展示缓存沿用 stale-while-revalidate 语义。
- 主题跟随系统：浏览器不支持 `matchMedia` 或系统偏好读取失败时回退浅色；已登录用户（含缓存展示身份）始终以账号主题为准；登录 / 登出切换时主题随账号状态即时切换；开发环境 StrictMode 重挂载后由 `ThemeModeSync` 效果重新应用主题类。
- 会话过期发生在画布或后台页面时导航到 `/inspirations?login=1`，不恢复原页面；画布未保存改动按现有登出 / 过期语义处理，不引入恢复弹窗。
- 灵感页已登录会话过期：`router.replace("/inspirations?login=1")` 重新进入入口桥接触发弹窗并提示一次；已消费标记随之移除。
- 公开接口限流：Redis 不可用按现有语义 fail-open 放行并记录日志；触发 429 时列表展示现有加载失败与重试态，封面按现有加载失败占位，不弹出登录弹窗；三接口共享同一 IP 配额，可信代理网段配置沿用现有设置。
- 公开内容边界：仅暴露既有公开投影（列表不含 prompt 全文，详情含公开 prompt 与来源信息），不返回用户数据、内部 key 或管理端字段；写路径仍为管理端。
- 登录弹窗由客户端 Portal 渲染，URL 进入时在水合后打开；`useSearchParams` 桥接按 Next 16 约定放在 `Suspense` 内，不引入构建期预渲染错误。
- 移动端（<1024px）：左栏隐藏、仅右栏表单，弹窗不横向溢出；虚拟键盘 / 小高度视口下右栏可滚动，提交按钮可达；明暗主题与 `prefers-reduced-motion` 正常。

## 验收标准

1. `/`：游客 307 → `/inspirations?login=1` 并在水合后自动弹登录弹窗；已登录（含 fail-open 带 token）307 → `/inspirations` 且不弹窗；`/login` 重定向 `/inspirations`；Dockerfile 健康检查路径返回 2xx。
2. `/inspirations` 公开可读：未登录无 cookie 访问页面与三个只读接口均 200；列表、筛选、搜索、无限滚动、详情（prompt 全文）、复制提示词、查看原帖均可用；列表 / 详情缓存头为 `public, max-age=30`，封面为 `public, max-age=31536000, immutable`；超限返回 429 + `Retry-After`，管理后台可查看与修改两项限流设置。
3. 登录弹窗：桌面居中左右布局与现登录页视觉一致（左视频 / 极光 / 品牌，右表单卡片在弹窗内垂直居中、上下留白均衡、小高度时可滚动不贴顶），`<1024px` 仅右栏；关闭按钮 / Esc / 遮罩可关闭；提交中不可关闭；每次打开重置与清空密码；登录 / 注册切换、校验（含 72 字节密码）、错误提示、成功提示与 `next` 回跳正确；无 `50vh` / `vw` 导致弹窗内错位；Radix 标题 / 描述与初始焦点正确；明暗主题与 reduced-motion 正常。
4. 游客入口：`/inspirations` 右上角显示「登录」按钮，点击弹窗可关闭；关闭后地址栏为 `/inspirations`，刷新不再次自动弹窗；已登录显示账号菜单；从 `/` 进入只自动弹一次。
5. 受保护路由：游客访问 `/project`、`/canvas/<id>`、`/admin` 均重定向 `/inspirations?login=1&next=<原路径>` 并自动弹窗；关闭留在灵感页；登录成功回到原目标（`/canvas/<id>` 深链保留，`/admin` 非 admin 仍由 proxy 送回 `/project`）；游客点击侧栏「画布」直接弹窗并带 `next=/project`；非法 `next` 被忽略；`/api/projects*`、`/api/admin/*` 等鉴权行为不变。
6. 会话与登出：游客冷启动 `/me` 401 不请求 `upload-limits`、不弹「会话过期」、不导航；已登录会话过期（401）清凭据、写入一次性标记、导航 `/inspirations?login=1` 弹窗并提示一次「会话过期」；项目页 / 灵感页 / 后台 / 画布登出均到 `/inspirations`（灵感页原地切游客态、不自动弹窗）；迟到 401 不登出 / 不导航新会话。
7. 现有前台壳、灵感大厅布局、项目页、画布页、管理后台功能不回归；`/admin` 角色门、登录态 401 清理、主题与语言偏好、账号设置弹窗正常。
8. 主题：未登录（无账号主题偏好）首屏与系统明暗切换实时跟随 `prefers-color-scheme`（`<html>` 为 `dark` / `light` 类与主题 token 匹配，无主题闪烁）；登录后以账号主题为准，登出后恢复跟随系统；明暗两套主题下公开首页与登录弹窗均正常。
9. 相关 Vitest（前端与 server）、`npm run typecheck`、`npm run lint`、`npm run check:spec-links` 通过（按项目规则串行、单 worker 执行）；受影响既有 Spec 条款已同步修订；需要人工走查的视觉 / 交互项由用户确认。

## 已确认决策

- D1（2026-12-24，用户明确）：`/` 游客与已登录统一去 `/inspirations`；登录由独立页面改为弹窗，保留左右布局（参考即梦：同一公开首页，游客叠加可关闭登录弹窗）。
- D2（2026-12-24，用户确认「就按照你倾向的方案」）：灵感大厅全公开只读（选项 A：列表、筛选 / 搜索、详情、复制提示词、查看原帖均可匿名访问）；公开接口改 `public` 缓存头并加按 IP 限流。
- D3（2026-12-24，用户确认）：游客从 `/` 进入自动弹一次登录弹窗，可关闭；关闭后清理 URL、刷新不重弹；直接访问 `/inspirations` 不强制弹窗；游客右上角显示「登录」按钮。
- D4（2026-12-24，用户确认）：受保护路由游客重定向至 `/inspirations?login=1&next=<原路径>`，登录成功回原目标；侧栏「画布」游客直接弹出登录弹窗并带 `next=/project`；无 `next` 时登录成功留在当前页，不再默认跳 `/project`。
- D5（2026-12-24，用户确认）：已登录会话过期提示一次并回公开首页弹窗；登出统一回 `/inspirations`（灵感页登出原地切游客态、不强制弹窗）；游客冷启动 `/me` 401 静默。
- D7（2026-12-24，用户复核反馈）：未登录（无用户选择前提）主题自动跟随系统 `prefers-color-scheme`，登录后以账号主题偏好为准；登录弹窗右侧表单偏上，改为弹窗内垂直居中。
- D6（2026-12-24，用户确认 Spec 时一并确认的建议默认参数）：
  - 登录弹窗桌面尺寸约 `1120px × 720px`（上限受视口 `2rem` 边距约束），`<1024px` 仅右栏；提交中不可关闭。
  - 公开只读接口按 IP 限流默认 600 次 / 60 秒（三接口共享配额），系统设置项默认值；缓存 `public, max-age=30` 与封面 `public, max-age=31536000, immutable`。
  - `next` 白名单：`/project`、`/canvas/…`、`/admin`、`/admin/…`（可带查询串）。

## 待确认事项

- 无。2026-12-24 用户确认本 Spec 及上述建议默认参数（D6）。实现中发现与代码、技术约束或业务逻辑冲突时，按 `AGENTS.md` 十二.4 暂停受影响部分并更新 Spec 重新确认。

## 当前状态

- 状态：**已实现**（2026-12-24 起草并由用户同日确认，含 D6 默认参数与 D7 复核反馈；同日完成实现、测试与浏览器走查自检，实现随提交 `2f2374b2` 提交到 `main`；2026-12-24 用户验收通过并将状态设为「已实现」；代码未推送至远端）。
- 已实现内容（提交 `2f2374b2`）：
  - 公开首页与路由门：`/` 对游客与已登录均 307 → `/inspirations`（游客 `?login=1`）；`/project`、`/canvas/*`、`/admin/*` 未登录 307 → `/inspirations?login=1&next=<encoded 原路径+查询>`；`proxy.ts` matcher 改为 `["/", "/project/:path*", "/canvas/:path*", "/admin/:path*"]`；删除 `(auth)` 路由组与 `/login` 页面，`next.config.ts` 增加 `/login` → `/inspirations`；Dockerfile 健康检查改 `/inspirations`。
  - 登录弹窗：`features/auth` 新增公共导出 `LoginModal`（保留左右布局、视频轮播、极光、表单校验与错误提示；居中大弹窗 `min(1120px, 100vw-2rem) × min(720px, 100dvh-2rem)`，`<1024px` 仅右栏；右栏 `m-auto` 垂直居中且可滚动；内置关闭按钮 / Esc / 遮罩可关闭，提交中忽略关闭请求；`DialogTitle` / `DialogDescription` 与初始焦点用户名输入框；`SESSION_EXPIRED_FLAG` 一次性提示）；app 层新增 `LoginDialogProvider`（跨账号切换持有弹窗与 `next`，仅打开时挂载重置表单，成功后关闭并按白名单 `next` `router.replace`）与 `/inspirations` 页内 `LoginEntryBridge`（消费 `login=1` / `next`，`history.replaceState` 清理 URL 不重载）。
  - 游客态前台壳：`StudioAccountMenu` 无展示用户时在右上角槽位渲染「登录」药丸按钮（`UserOutlined` + `auth.login.signIn`）；`StudioSidebar` 游客（`useSessionStatus() === "guest"`）点击「画布」`preventDefault` 关闭移动端抽屉并 `openLogin({ next: "/project" })`；`/inspirations` 内容对游客与已登录一致。
  - 会话与登出：`entities/user` 新增公共 `useSessionStatus()` / `SessionStatus`；`initialize` 的 `/me` 探测改用 `skipUnauthorized`，401 按 guest 静默收口；`lib/api/client` 401 处理器返回处理结果（`expired` / `silent`），`AppProviders` 按 `authenticated` 分流（过期 → `logout()` + 一次性标记 + `router.replace("/inspirations?login=1")`；游客 / 未确认 → `invalidateSession()` 静默）；`StudioAccountMenu`、`AdminShell`、画布页登出统一到 `/inspirations`。
  - 主题（D7）：根布局未登录不再写死 `dark` 类，`<head>` 阻塞内联脚本按 `prefers-color-scheme` 在首次绘制前设置主题类（`<html suppressHydrationWarning>`）；`ThemeModeSync` 以 `useSyncExternalStore` 订阅系统明暗实时切换 `<html>` 类，账号主题存在时优先，登出恢复跟随系统。
  - 服务端公开只读：`server/http/routes/inspirations.ts` 三个只读接口移除 `authenticateRequest`；缓存头 `public, max-age=30`（列表 / 详情）与 `public, max-age=31536000, immutable`（封面）；新增 `public-inspiration` 限流策略（`checkPublicInspirationRateLimit`，由 `requestRateLimitIp` 取 IP，超限 429 `common.rate_limited` + `Retry-After`）；系统设置新增 `rate_limit.public_inspiration_ip_max_requests`（600）与 `rate_limit.public_inspiration_window_seconds`（60），后台设置元数据 / 中英文文案同步。
  - 既有 Spec 同步修订：`inspiration-hub.md`（规则 8 / 9 / 10、验收 6 / 8、D8 / D9 及状态）、`session-identity-authority.md`（规则 2.2 / 2.4 / 3.1、技术影响、验收 1 / 3 / 4、状态）、`web-studio-home-shell.md`（现状、规则 1 游客账号位与画布拦截、验收 3、状态）、`frontend-next-nginx-gateway.md`（规则 6 健康检查、验收 4、状态）、`admin-console.md`（路由门与验收、设置键计数 65 / 热更新 56 / `rate_limit`(10)）、`account-menu-theme-submenu.md`（未登录主题口径引用本 Spec 规则 4.4）、`system-settings-db.md`（新增两项限流键）、`specs/README.md`（本 Spec 索引）。
- 已验证事实（2026-12-24，串行执行）：
  - `npm run typecheck` 通过（root + web）；`npm run lint:web` 0 error / 9 条既有 warning；`npm run lint:server` 通过；`npm run check:spec-links` 通过（输出见交付报告）。
  - 服务端全量 Vitest（单 worker）：189 文件通过 / 3 文件 14 用例跳过（集成环境未配置），2510 用例通过；其中定向 `inspirations.test.ts` 10、`core/ratelimit/index.test.ts` 9、`core/settings/registry.test.ts` 9、`core/settings/index.test.ts` 43、`services/admin/settings.test.ts` 14。
  - web 全量 Vitest（单 worker）：401 文件 / 4151 用例全部通过；新增 / 重写定向：`LoginModal.test.tsx` 7、`LoginDialogEntry.test.tsx` 14、`proxy.test.ts` 18、`next-config.test.ts` 6、`session-requests.test.ts` 8、`StaleUserCache.test.tsx` 4、`SessionProviders.test.tsx` 5、`StudioSidebar.test.tsx` 6、`StudioAccountMenu.test.tsx` 5、`AdminShell.test.tsx` 20、`settings-meta.test.ts` 7；架构边界测试通过。
  - 运行中的开发服务器（端口 3000 / 9211）：curl 验证 `/` → 307 `/inspirations?login=1` 并过期 `leosa-user`、`/login` → 307 `/inspirations`、`/project` → 307 `/inspirations?login=1&next=%2Fproject`、`/inspirations` 200；无 cookie `GET /api/inspirations/entries?pageSize=1` 返回 200 且 `Cache-Control: public, max-age=30`。
  - 浏览器预览（既有 noxrea-app 预览服务器）：游客从 `/` 进入自动打开登录弹窗，地址栏清理为 `/inspirations`，初始焦点 `login-username`；弹窗 1120×720（x=205/y=79），左栏 560×720，卡片 420×328 在弹窗内上下留白各 196px（垂直居中）；关闭弹窗留在 `/inspirations` 且不再弹出，右上角「登录」按钮可重新打开；游客点击侧栏「画布」不导航并打开弹窗；直接访问 `/project` 经重定向回落并从 URL 清理 `login`/`next` 后打开弹窗；提交错误账号显示「用户名或密码错误」toast、弹窗保持且按钮恢复；`prefers-color-scheme` 模拟浅色后刷新为 `light` 类 / 白色背景 / 浅色弹窗，运行中切回深色无需刷新即更新为 `dark` 类与深色背景，首屏无持久错误；375×812 移动端弹窗 343×472、左栏隐藏、卡片 295×328、无横向溢出；登出前预览中的 `/inspirations` 显示已登录账号菜单（noxrea）。
- 复查清理（2026-12-24）：移除未使用导出与上下文能力（`LoginDialogProvider` 的 `closeLogin`、`features/auth` 的 `LoginModalProps` 类型导出、`lib/api/client` 的 `UnauthorizedOutcome` 导出、`LoginDialogOptions` / `LoginDialogContextValue` 收为模块内部）；`ThemeModeSync` 未登录首帧的 `<html>` 主题类改为直接读取系统当前偏好，避免水合瞬间以服务端快照覆盖内联脚本已设置的主题类；复查后 `npm run typecheck`、`npm run lint:web`、`npm run lint:server`、`npm run check:spec-links` 与 web 全量 401 文件 / 4151 用例再次通过。
- 未验证 / 剩余缺口：
  - 实现已提交（`2f2374b2`，未推送）；2026-12-24 用户验收通过并设为「已实现」。
  - 未在浏览器走查：公开接口 429 限流表现、管理后台系统设置页新键显示 / 保存、真实账号登录成功后的 `next` 回跳与已登录 `/` 重定向（均由单测覆盖，未做浏览器端到端）；`npm run build` 未执行（开发服务器占用 `.next`，避免干扰）；Dockerfile 健康检查仅改文件未构建镜像验证。
  - 浏览器走查已覆盖弹窗明暗主题、桌面 / 移动端、主题跟随系统与游客公开浏览 / 登录弹窗流程；用户已人工验收通过。
