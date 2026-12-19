# Web 前端 Vite 静态化迁移

状态：已废弃（2026-12-16 用户决定回到 Next.js + Nginx 网关，本文方案被 [frontend-next-nginx-gateway.md](../web/frontend-next-nginx-gateway.md) 取代；保留作历史记录，实现未提交。）

## 目标

将 `web/` 从 Next.js App Router 迁移为 **Vite + React + React Router 的静态单页应用**，由 Nginx 托管构建产物并反向代理 `/api` 到 Hono 后端。保留现有 React 组件、状态管理、API 层、画布/时间线/媒体业务逻辑与后端接口契约，消除生产环境 web 侧的 Node/Next 运行时。

## 现状与已验证事实

- `web/src/app/` 只有 4 个页面（`/`、`/login`、`/project`、`/canvas/[projectId]`）与 1 个 API 路由（流式上传中转）；页面与业务组件以 `"use client"` 客户端运行为主，没有页面级服务端取数。
- Next 专属职责只有：
  - `web/src/app/layout.tsx`：服务端读取 cookie 输出 `<html lang>`、主题、缓存用户，并生成 metadata；使用 `next/font/google` 的 Figtree；
  - `web/src/proxy.ts`：路由级鉴权门（本地 JWT 过期解码 + 请求后端 `/api/auth/me`，支持 fail-open / fail-closed）；
  - `web/next.config.ts`：`/canvas` 重定向、`/api/*` rewrite、`NEXT_PUBLIC_*` / `WEB_APP_NAME` 注入、`transpilePackages`；
  - `web/src/app/api/files/upload/route.ts`：绕开 Next rewrite 请求体缓冲的上传流式转发；
  - 6 处 `next/dynamic`、若干 `next/navigation` / `next/link` 使用。
- 生产镜像当前为单镜像同时运行 Next（web:3000）与 Hono（api:4000），由 `concurrently` 启动；entrypoint 默认执行数据库迁移。
- 当前静态/媒体资源、Worker、WASM、字体与上传链路均在前端已有实现，迁移必须保持行为不变。

## 范围

1. `web/` 构建与开发工具链：Next.js → Vite + React 插件 + TypeScript；移除 `next` 依赖与 Next 专属配置/文件。
2. 路由与页面：用 React Router 保留现有路径、跳转与 `/canvas` → `/project` 重定向。
3. 应用外壳：静态 `index.html` + 首屏同步初始化（语言、主题、缓存用户、标题/描述）。
4. 鉴权门：由 Next 服务端中间件迁移为纯静态 SPA 的客户端路由守卫，采用行业通用的「启动时后端会话探测 + 客户端状态守卫 + 全局 401 拦截」模式（后端 API 仍为最终鉴权权威）。
5. API 与上传链路：移除 Next rewrite 与上传中转路由；开发由 Vite 代理，生产由 Nginx 直接代理 `/api/*` 到后端。
6. 字体与静态资源：Figtree 改为自托管；保证 `public/`、Worker、WASM、音视频与字体路径在生产基础路径下可用。
7. 部署与脚本：新增/更新 Nginx 静态 web 镜像配置，拆分 web 静态容器与现有 api 容器，仅在 web 暴露公网端口；保持单个 API 实例与现有迁移方式。
8. 测试与文档：更新受影响的单测、架构测试、ESLint、tsconfig、README 与相关 Spec。

## 非目标

- 不修改后端业务逻辑、接口契约、认证算法、数据库结构或后端运行时（仍为 Node + TypeScript/Hono）。
- 不重写 React 组件、设计系统、样式、状态管理或画布/时间线核心逻辑。
- 本阶段不实施双 API 副本、独立 `migrate` 服务、后端语言替换（Go/Rust）等部署优化项；这些留待后续独立部署方案。
- 不做视觉改版或新功能。

## 业务规则与技术方案

### 路由

- 保留路径：`/`、`/login`、`/project`、`/canvas/:projectId`。
- `/canvas` 重定向到 `/project`；其他未知路径按 SPA fallback 回退到应用入口。
- 路由跳转统一使用 React Router 等价 API；保持现有登录成功、登出、401、项目创建/打开/删除后的跳转行为。

### 首屏与应用外壳

- 使用静态 `index.html` 作为入口；在 React 挂载前用同步内联脚本读取 `leosa-lang` 与 `leosa-user` cookie，设置 `<html lang>` 与主题 class，避免首屏主题/语言闪变。
- 应用名与静态 metadata 标题保持现有默认值；语言切换后的 `document.documentElement.lang` 同步继续由 Provider 负责。
- Figtree 改为自托管字体资源，保持现有 `--font-sans` 变量与回退字体行为。

### 鉴权门

- 纯静态 SPA 无法读取 httpOnly 鉴权 Cookie，鉴权不依赖前端本地解码 JWT；采用成熟的「后端会话探测 + 客户端路由守卫 + 全局 401 拦截」模式：
  - 会话状态的唯一权威在 `entities/user` store。应用启动时由会话初始化统一请求同源 `GET /api/auth/me` 一次（`cache: "no-store"`、超时 2 秒、`skipUnauthorized: true`，不触发全局 401 拦截）；并发调用（含 StrictMode 双挂载）共享同一次在途请求。
  - 启动探测 `200`：建立已确认会话并写入用户与存储摘要。
  - 启动探测 `401` 且错误码为 `auth.not_authenticated`：按未登录处理，仅清理本地展示缓存，不调用服务端登出。
  - 启动探测其余 `401`（吊销、无效、损坏、账号停用等）或无法解析的 `401`：视为失效凭据，先调用服务端登出清除 httpOnly Cookie（带超时放行，失败不阻塞），再清理本地会话状态。
  - 网络失败、超时或非 `200/401` 响应：视为后端不可达，保留展示缓存与 Cookie、不调用登出；`WEB_AUTH_GATE_MODE=fail-open`（默认）时放行受保护页面，`fail-closed` 时按未登录处理跳转 `/login`。
  - 客户端路由守卫只读取 store 的 `sessionStatus` 与 `initialized`，**不在路由切换时重复请求 `/api/auth/me`**；初始探测完成前不渲染内容；已确认会话访问 `/` 或 `/login` 跳转 `/project`，访客或 fail-closed 拦截跳转 `/login`，其余路径放行。
  - 会话中途失效由统一 API 客户端拦截 `401`：在受保护页面清理本地态并调用服务端登出、写入一次性过期提示标记；在登录页仅执行幂等本地清理；导航统一由路由守卫依据会话状态完成，不再单独注入导航函数。
  - 登录、注册成功直接更新 store 为已确认会话，路由守卫随后放行 `/project`；登出先同步清理本地态（由路由守卫跳转 `/login`），再向服务端注销；登录/注册请求会等待在途登出完成，避免旧登出响应清除新会话 Cookie。
- 前端守卫只影响页面壳与导航体验；所有业务数据访问仍由后端逐请求鉴权，静态资源不得包含任何用户私有数据。

### API 与上传

- 浏览器始终使用同源相对路径 `/api/*`，不在客户端硬编码后端地址。
- 开发环境 Vite dev server 代理 `/api` 到本地后端（默认 `http://localhost:4000`，支持通过环境变量覆盖）。
- 生产环境 Nginx 统一代理 `/api/*` 到后端容器；普通 API、SSE、长连接与大文件上传使用对应代理规则（上传关闭请求缓冲并放宽超时，SSE 关闭响应缓冲）。
- 删除 `web/src/app/api/files/upload/route.ts` 与 Next rewrite；不再需要 `proxyClientMaxBodySize` 绕过逻辑。

### 配置

- 客户端可公开配置沿用现有公开环境变量语义；`WEB_APP_NAME` 等构建期值由 Vite 构建注入。
- 鉴权门模式等需要部署期调整的值通过运行时配置读取（静态 `config.js` 或等价机制，由 web 容器启动时根据环境变量生成），保留现有默认值与 `WEB_AUTH_GATE_MODE` 配置名。
- 后端地址配置只在服务端（Vite dev 代理配置、Nginx 配置）使用，不暴露给浏览器。
- 实施后同步更新 `specs/platform/env-config-layout.md` 中涉及 Next、`WEB_API_ORIGIN` 构建期固化与 `WEB_AUTH_GATE_MODE` 的条款。

### 开发与生产部署

- 开发：根 `npm run dev` 继续一键并行启动 web 与 server；提供可单独运行的 `dev:web` / `dev:server`。web 使用 Vite dev server（沿用或明确约定端口），server 保持 `tsx watch`。
- 生产：拆分为 `web`（Nginx 托管 `web/dist` 静态产物，作为唯一对外入口）与 `api`（现有 Hono 镜像/服务）两个容器；Nginx 负责 SPA fallback、静态资源缓存策略（带 hash 资源 immutable，`index.html` 不缓存）与 `/api/*` 反代。
- 本阶段保持单 API 实例与现有数据库迁移方式不变；双 API 副本与独立迁移任务不在本阶段改造范围内。

### 测试与文档

- 迁移 `next/navigation`、`next/dynamic` 等测试 mock；删除仅针对 Next 上传中转与 `proxy.ts` 的旧测试，补充/迁移对应的路由守卫与上传代理测试。
- 更新 `web/tsconfig.json`、`web/eslint.config.mjs`（移除 Next ESLint 配置与 Next 约定文件规则，保留模块边界规则）及架构测试对 `app/` 目录的约定。
- 更新 README、`web/AGENTS.md` 中 Next 专属工作流说明，并添加本 Spec 到 `specs/README.md`。

## 影响与迁移

- 影响模块：`web/` 全量构建、路由、鉴权、上传、字体与资源加载；根目录脚本、Dockerfile、entrypoint、compose；相关 Spec 与文档。
- 不受影响：`server/` 业务代码、`shared/` 契约、数据库、存储、任务队列。
- 迁移必须一次性保持开发与容器两种启动路径都可用，避免仓库处于只能运行其一的中间状态。

## 异常与边界

- 直接刷新深层路由（如 `/canvas/:id`）必须由 Nginx SPA fallback 返回入口文件，不能 404。
- 登录/登出、token 吊销、后端不可达、`fail-open` / `fail-closed` 的产品行为语义按「鉴权门」规则执行；路由切换不得重复探测 `/api/auth/me`。
- 大文件上传、流式响应、SSE、Worker/WASM、字体与媒体预览在 Nginx 与 Vite dev 代理两种环境下都不能被缓冲、截断或路径失效。
- 非 root 基础路径（如资源绝对路径）与静态资源 hash 缓存需验证；旧标签页跨版本发布时的 chunk 缓存策略按 Nginx 配置确定。

## 验收标准

1. `web` 不再依赖 `next` 包，`next.config.ts`、`next-env.d.ts`、`proxy.ts` 与上传中转路由已移除或等价迁移。
2. `npm run build` 生成可由 Nginx 直接托管的静态产物；生产容器中 web 仅运行 Nginx，不再启动 Next。
3. 开发 `npm run dev` 下登录、项目列表、画布、时间线、上传、SSE 全部正常。
4. 登录/登出与路由守卫行为符合「鉴权门」规则，包括启动单次探测、不随路由切换重复请求、凭据失效、后端不可达两种模式与会话中途 401。
5. 首屏语言、主题与缓存用户无可见闪变；静态标题/描述符合预期。
6. Nginx 环境下深链刷新、`/canvas` 重定向、带 hash 资源缓存、大文件上传与 SSE 验证通过。
7. 相关类型检查、ESLint、Vitest 与 `npm run check:spec-links` 通过；浏览器关键路径走查记录完整。

## 已确认决策（2026-12-16）

1. 本阶段生产部署拆为 `web`（Nginx 静态）与 `api`（单个 Hono 后端）两个容器，并保留现有迁移方式；双 API 副本与独立 migrate 服务留待后续。
2. 鉴权门采用客户端路由守卫，不增加 Nginx `auth_request`；2026-12-16 用户要求采用成熟方案且不保留旧兼容语义，明确采用启动时 `/api/auth/me` 会话探测 + 客户端状态守卫 + 全局 401 拦截，替代 Next 服务端本地解码 JWT 的旧条款。
3. 运行时配置采用 web 容器启动时生成静态 `config.js`，保留 `WEB_AUTH_GATE_MODE` 部署期可调。
4. Figtree 采用 `@fontsource-variable/figtree` 自托管。

## 当前状态

历史状态（废弃前）：已确认（2026-12-16，用户确认按推荐方案实施）。实现与代码层验证进行中，尚未提交；同日后续用户决定回到 Next.js + Nginx 网关，本文方案由 frontend-next-nginx-gateway.md 取代，整体状态已于顶部标为「已废弃」。

### 实现进度（2026-12-16）

- 代码层迁移：`web/` 已切换为 Vite 8 + React 19 + React Router 8 静态 SPA；`next` / `eslint-config-next` 依赖、`next.config.ts`、`next-env.d.ts`、`proxy.ts`、`src/app/api/files/upload/route.ts` 与 Next 页面/布局文件已删除；React 页面、API 层、画布/时间线/媒体逻辑保留；`"use client"` 指令行与 Next 专属注释已清理；`web/tsconfig.json`、`web/eslint.config.mjs`（boundaries + check-file，新增 import resolver 解析 `@/` 别名）、相关测试 mock 已更新。
- 应用外壳与路由：`web/index.html` + 首屏同步脚本、Vite `transformIndexHtml` 注入 `WEB_APP_NAME`、`@fontsource-variable/figtree` 自托管；React Router 保留 `/`、`/login`、`/project`、`/canvas/:projectId`、`/canvas` → `/project` 与未知路径回退；`AuthGate` 收敛为 `RootLayout` 内单例，挂载触发一次会话初始化并读取 store 状态，路由切换不再探测 `/api/auth/me`。
- 鉴权门（2026-12-16 按用户「成熟方案、不做向后兼容」要求重构）：
  - 会话状态唯一权威在 `entities/user` store：`useSessionStatus`/`useSessionInitialized` 公共选择器；`initializeSession()` 启动时以 `skipUnauthorized: true`、`cache: "no-store"`、2 秒超时请求一次 `GET /api/auth/me`，并发/StrictMode 调用共享在途请求；`initialize` 绕过全局 401 拦截并按错误码分类：`auth.not_authenticated` 仅本地 `invalidateSession()`；其余 401 先请求 `POST /api/auth/logout` 清除 httpOnly Cookie（超时放行）再清理本地态；网络失败/超时/5xx 保留展示缓存并置 `initialized=true`（`sessionStatus` 保持 `unknown`，守卫按 `WEB_AUTH_GATE_MODE` 判为不可达）。
  - `AuthGate` 根据 `initialized`/`sessionStatus` 与路径纯函数决策：等待探测完成期间不渲染内容；已确认会话访问 `/` 或 `/login` 跳转 `/project`；访客或不可达 + fail-closed 跳转 `/login`；不可达 + fail-open 放行；路由切换不重新请求 `/api/auth/me`。
  - 全局 401：移除独立导航回调（`setUnauthorizedNavigationHandler` 已删除），`AppProviders` 仅注入本地清理/登出处理；受保护页先写入一次性过期提示标记再清理会话，由路由守卫随状态统一跳转 `/login`；登录页仅本地清理不提示不登出；若旧请求处理期间会话已被新流程替换，清除过期标记。
  - 登出与登录次序：`logout()` 同步清理本地态（由守卫立即跳 `/login`）并向服务端注销（3 秒超时放行）；登录/注册等待在途登出完成后再发起，避免旧登出响应清除新会话 Cookie；`LoginPage`、`ProjectListPage`、`CanvasPage` 移除手工登录后/登出后的导航，导航统一由守卫驱动。
  - `entities/user` 公共 API 新增 `SessionStatus` 类型与 `useSessionStatus`/`useSessionInitialized`；测试 setup 为 jsdom 补充 `AbortSignal.any` 静态组合器（仅测试环境兼容）。
- 配置：`web/vite.config.ts` + `web/config/web-env.ts` 提供 dev/preview 的 `/api` 代理（`WEB_API_ORIGIN`，默认随 `API_PORT`）与动态 `/config.js`；运行时配置读取在 `web/src/lib/runtime-config.ts`。
- 部署：新增 `nginx.conf`（SPA fallback、`/canvas` 302、`/static/` immutable、`index.html`/`config.js` no-store、`/api/` 反代 `http://api:4000`、SSE 三组正则关闭缓冲并 3600s 超时、上传 exact 关闭 `proxy_request_buffering`/`client_max_body_size 0`、`/api/files/` 不缓冲）；新增 `docker-web-entrypoint.sh`（读 `/data/.env`/环境变量生成 `config.js`，优先级文件 > 环境 > 默认，仅 `fail-closed` 生效，已本地 shell 验证六组用例）；`Dockerfile` 改为 `deps`/`web-builder`/`web`（`nginx:1.29-alpine`）/`api`（`node:22-slim` + ffmpeg + HEALTHCHECK）四阶段；`docker-entrypoint.sh` 最终 `exec npm run server`；`docker-compose.nas.yml` 拆为 postgres/redis/api/web 四容器（仅 web 暴露 3000，api 仅容器网络 4000，web 只读挂 `/data`）；`.github/workflows/docker-publish.yml` 双镜像矩阵；`.gitignore`/`.dockerignore`/`.env.example`/`README.md`/`web/AGENTS.md` 与 `specs/platform/env-config-layout.md` 已同步。
- 验证已通过（最终串行回归）：`npm run typecheck`（根 + web）通过；`npm run lint` 0 error（3 个存量 warning）；`npm run build` 产出 `web/dist`（保留两条已知构建提示：`/config.js` 为运行时经典脚本不可打包、`signalsmith-stretch-wasm.js` 的 `node:module` 死分支被浏览器 externalize）；`npm run check:spec-links` 通过（Markdown 链接 539 条、路径引用 1405 处）；web 全量 Vitest 356 文件 / 3624 用例通过（单 worker，含新增 `web/src/__tests__/architecture/nginx-config.test.ts` 11 用例）；server 全量 Vitest 124 文件 / 1376 用例通过、3 文件 / 14 用例因未配置 Redis/S3 集成环境跳过（单 worker；并行 worker 首次运行因远端测试库连接压力出现 60s hook 超时，单 worker 重跑全绿）。
- Vite dev 迁移走查（2026-12-16，鉴权门重构前）：首屏 `<title>Leosa</title>`、`lang=zh`、`dark font-sans`、description、`window.__LEOSA_CONFIG__={authGateMode:"fail-open"}`、`__LEOSA_APP_NAME__="Leosa"` 正确；无会话访问 `/project` 经单次 `/api/auth/me` 401 跳 `/login`；页面注册成功自动进 `/project` 并创建项目进入 `/canvas/:id`，画布渲染且画布事件 SSE `/api/canvas/projects/:id/events` 200；双击画布创建时间线节点并打开时间线编辑器，Figtree 字体样式加载、无新增 console 错误；退出登录确认后 `/login` 且 `leosa-user` 清理、服务端 `/api/auth/logout` 200；登录成功回 `/project` 且项目保留；`/canvas` 与未知路径均回退/跳转到 `/project`；Vite 代理 `/api/health/live` 200、`POST /api/files/upload` 未鉴权返回结构化 401（证明路径已代理）、`/fonts/lato/lato.css` 与 `/vendor/signalsmith-stretch/SignalsmithStretch.mjs` 200。走查在 dev 库创建了临时账号 `viteverify...` 并删除了其测试项目。
- Vite preview（`npm -w web run start`）验证：`/`、`/login`、`/project`、`/canvas`、`/canvas/<id>` 深链均 200 HTML；`/config.js` 200 `no-store`；`/static/index-*.js` 200；`/api/health/live` 代理 200。
- 鉴权门重构验证（2026-12-16）：`npm run typecheck` 通过；web 全量 Vitest 356 文件 / 3624 用例通过（单 worker，含更新后的 `AuthGate`、`auth-gate`、`entities/user/store`、`session-requests` 用例，覆盖启动单次探测、401 分类、不可达两模式、路由切换不重复初始化、登录等待在途登出、全局 401 标记/清理顺序）；`npm run lint` 0 error（3 个存量 warning）；`npm run build` 通过（产出 `web/dist`，仅保留既有构建提示）；`npm run check:spec-links` 通过；对运行中的 Vite dev 服务只读请求 `/`、`/src/app/AuthGate.tsx`、`/src/entities/user/store.ts` 与 `/api/auth/me` 均正常返回（未操作其他会话的浏览器状态）。
- 未验证 / 待完成：Docker 镜像实际构建（本机无 `docker`）、Nginx 实际运行与 `nginx -t`（本机无 Nginx）、Docker 网络下 web→api 代理与 SSE/大文件上传端到端走查、真正触发时间线音频变速 Worker/WASM 的播放/导出（仅确认构建产物与 timeline 编辑器加载）、`network.trusted_proxy_cidrs` 在拆分后按真实客户端 IP 限流的配置、鉴权门重构后的浏览器交互式走查（3000 预览端口当前由其他会话占用，本轮以组件/Store 集成测试与构建验证代替，未再操作浏览器会话）。
