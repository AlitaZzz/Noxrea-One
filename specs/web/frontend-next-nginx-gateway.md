# Web 前端 Next.js + Nginx 网关（Frontend Next + Nginx Gateway）

状态：已实现（2026-12-17 用户确认验收；2026-12-24 按 [public-home-login-modal.md](public-home-login-modal.md) 规则 1「首页与访问分流」修订健康检查与未登录跳转目标（`/login` 移除、公开首页 `/inspirations`）；gateway / web / api 三容器拆分与网关端口、服务名约定已确认，实现代码已提交推送，本地 Docker / Nginx 端到端验证通过。生产 NAS 部署与公网走查属于部署验收，不改变本 Spec 的实现状态。）

## 目标

1. 恢复 `web/` 的 Next.js 16 App Router 前端与 SSR 能力：服务端读取 cookie 输出语言/主题/缓存用户与 metadata，`proxy.ts` 承担路由级鉴权门，`/canvas` 重定向与 `/api` 上传流式转发保持原实现。
2. 以 Nginx 作为生产唯一对外网关（公网入口 `3000`）：页面与静态资源转发 Next SSR 服务，`/api/*` 直连 Hono 后端；保留 SSE、文件下载与流式上传的无缓冲代理语义。
3. 保持部署拆分与横向扩展能力：`gateway`（Nginx）、`web`（Next.js SSR）、`api`（Hono + Worker）独立容器，`postgres` / `redis` 外置；不保留 Vite 静态化、客户端守卫或运行时 `config.js` 等迁移产物。

## 范围

- 前端：恢复 `web/next.config.ts`、`web/src/proxy.ts`、`web/src/app/**` 页面/布局与 `src/app/api/files/upload/route.ts`；恢复 Next 依赖、ESLint/TS 配置、测试与 `web/AGENTS.md`。
- 鉴权与服务端访问后端：`web/src/lib/backend-origin.ts` 统一服务端后端源地址（`WEB_API_ORIGIN`，缺省 `http://localhost:${API_PORT}`），`proxy.ts` 与上传中转路由共用；`next.config.ts` 把根 `.env` 中的 `WEB_AUTH_GATE_MODE` 回填进程环境。
- 部署：`Dockerfile` 多目标（`gateway` / `web` / `api`）、`nginx.conf` 网关配置、`docker-web-entrypoint.sh`（Next 启动入口）、`docker-entrypoint.sh`（api 启动入口）、`docker-compose.nas.yml` 五服务编排、`.github/workflows/docker-publish.yml` 三镜像矩阵。
- 文档与配置：`.env.example`、`README.md`、`specs/platform/env-config-layout.md`，废弃 [frontend-vite-static-spa.md](../archive/frontend-vite-static-spa.md)。

## 非目标

- 不改后端业务接口、认证算法（JWT 仍为 httpOnly cookie + 服务端签名校验与 Redis 快照吊销）、数据库结构或 Worker。
- 不引入 CDN、Nginx 级鉴权（`auth_request`）、静态资源本地缓存或 HTTPS 终止配置；网关只做反向代理与协议适配，部署到公网时由外层 TLS/CDN 负责。
- 不恢复单容器同时运行 Next 与 Hono 的旧部署形态。

## 业务规则与技术方案

1. **生产流量**：浏览器 → `gateway`（Nginx，唯一对外 `3000`）。`/api/*` 直接转发 `api:9211`；其余路径（页面、RSC、`/_next/static`、favicon、公共资源）转发 `web:3000`（Next `next start`）。
2. **网关代理语义**：
   - 透传 `Host`、`X-Real-IP`、`X-Forwarded-For`、`X-Forwarded-Proto`、`X-Forwarded-Host`；`proxy_http_version 1.1` 且清空 `Connection` 以复用上游长连接。
   - `/api/files/upload`：`client_max_body_size 0`、关闭请求/响应缓冲，长度/格式由后端校验；`/api/files/`：不缓冲请求与响应，Range 直接透传；三组 SSE（agent stream/tool-result、canvas events、generate stream）：关闭响应缓冲/缓存/压缩并设置 3600s 读写超时；其余 `/api/` 普通请求体上限 `16m`。
   - 页面 location 关闭响应缓冲以保留 Next 流式 SSR 首字节；不缓存 HTML/API 响应。
3. **路由门鉴权**：保留 `proxy.ts` 两级校验（本地 JWT exp 解码 + 后端 `/api/auth/me` 实测）与 `WEB_AUTH_GATE_MODE`（`fail-open` 默认 / `fail-closed`）。服务端后端实测与上传中转必须调用 `backendOrigin()` 返回的内部源地址，禁止使用请求的公开 origin，避免在网关拆分布局下经公网回环或不可达。
4. **Next 内部 rewrite 与上传路由**：保留 `next.config.ts` 的 fallback `/api/:path*` rewrite 与 `app/api/files/upload/route.ts`，用于本地 `next dev`、`next start` 直连以及非网关直连 Next 的部署；生产网关下 `/api` 不经过 Next。
5. **运行期配置**：
   - `WEB_APP_NAME` 与 Next rewrite 目标 `WEB_API_ORIGIN` 在 `web` 镜像构建期固化（Dockerfile ARG，默认 `http://api:9211`）；`web` 容器运行期环境变量 `WEB_API_ORIGIN=http://api:9211` 供 `proxy.ts` 路由门访问后端。
   - `WEB_AUTH_GATE_MODE`：本地由 `next.config.ts` 从根 `.env` 回填（进程环境优先）；容器由 `docker-web-entrypoint.sh` 启动时读取 `/data/.env`（只读挂载，由 api 首次启动生成），仅 `fail-closed` 生效，其余回落 `fail-open`。修改 `/data/.env` 后重启 `web` 容器。
6. **容器与编排**：
   - `api` 容器入口仅执行 `npm run server`（初始化 `/data/.env`、等待 PG/Redis、执行迁移）；健康检查 `/api/health/live`。
   - `web` 容器监听 `0.0.0.0:3000`，不映射宿主端口；健康检查 `GET /inspirations` 返回 2xx（公开首页；2026-12-24 按 [public-home-login-modal.md](public-home-login-modal.md) 规则 1「首页与访问分流」修订，原 `/login` 已移除）。
   - `gateway` 基于 `nginx:1.29-alpine`，通过 compose 服务名 `web:3000` / `api:9211` 解析上游；仅 `gateway` 映射 `3000:3000`。
   - `gateway` 直连 `api` 后后端看到的对端 IP 为网关容器 IP；按真实客户端 IP 限流需在 `network.trusted_proxy_cidrs` 配置网关所在容器网段。
7. **镜像与发布**：Dockerfile 共用 `deps` 安装与 Linux 原生包补齐；`builder` 构建 Next 产物；`web` 与 `api` 为 Node 运行镜像（`api` 安装 ffmpeg）；`gateway` 为 Nginx 镜像。CI 矩阵分别推送 `ghcr.io/alitazzz/leosa-api`、`leosa-web`、`leosa-gateway`。

## 异常与边界

- 后端不可达或超时（2s）：`proxy.ts` 按 `WEB_AUTH_GATE_MODE` 放行或按未登录处理；`fail-closed` 不下发清 cookie。
- 网关 `/api` 上游不可达：Nginx 返回 502/504（保持网关默认语义，不返回业务 JSON 信封）；`/api/health/live` 失败触发容器健康检查。
- 上传与 SSE 超时/缓冲：网关不对 `/api/files/upload`、`/api/files/` 与 SSE 做请求/响应缓冲；普通 API 超过 `16m` 返回 413。
- `web` 容器启动时 `/data/.env` 不存在或不可读：按环境变量/默认 `fail-open` 启动，不阻塞 Next 启动。

## 验收标准

1. `web/` 恢复 Next.js App Router 依赖与构建；`npm run build` 产出 `web/.next`，无 Vite/React Router 残留。
2. 类型检查、ESLint、相关 Vitest（含 `next-config`、`proxy`、上传路由）与 `npm run check:spec-links` 通过。
3. `nginx.conf` 语法合法（`nginx -t`，需容器/宿主有 Nginx 环境）且能按设计路由 `/api` 与页面、SSE、大文件上传。
4. Docker 三镜像可构建；compose 五服务下 `gateway:3000` 提供公开首页 SSR、`/api/health/live` 200、路由门跳转与生产登录流程正常。
5. 旧 Vite 迁移 Spec 已归档为「已废弃」，`env-config-layout.md` 与 README 同步。

## 已确认决策（2026-12-16）

1. 确认采用 `gateway` / `web` / `api` 三容器拆分：Nginx 网关直连 `api:9211`，Next 只承接页面与静态资源；不恢复单应用容器整体反代。
2. 确认网关端口沿用 `3000:3000`，compose 服务名沿用 `web` / `api` 的约定。

## 当前状态

2026-12-16 用户指示「回到 Next + Nginx 网关」后实施，并于同日确认上述方案，状态由「待确认」更新为「已确认」：

- 已恢复 HEAD 的 Next.js 前端、配置、测试、文档与依赖锁；移除 Vite 静态化产物与客户端鉴权门。
- 已新增 `backend-origin.ts` 并改造 `proxy.ts` / 上传路由，后端实测与上传转发直连内部 API；新增 `WEB_AUTH_GATE_MODE` 根 `.env` 回填与回归测试。
- 已改为三目标 Dockerfile、Nginx 网关配置、web/api 启动入口、五服务 compose 与三镜像发布矩阵；README / `.env.example` / env Spec 已同步；旧 Spec 已归档。
- 已验证（2026-12-16，串行执行）：`npm run typecheck` 通过；`npm run lint` 通过（web 0 error / 9 个存量 Next ESLint warning，server 0 error）；`npm run build`（Next.js 16.5.0）通过并产出 `web/.next`（路由 `/login`、`/project`、`/canvas/[projectId]`、`/api/files/upload` 与 Proxy）；web 全量 Vitest 354 文件 / 3599 用例通过（单 worker，含新增内部 API 源地址与路由门策略回填用例）；server 全量 Vitest 124 文件 / 1376 用例通过、3 文件 / 14 用例因未配置 Redis/S3 集成环境跳过（单 worker）；`npm run check:spec-links` 通过（Markdown 链接 542 条、路径引用 1406 处）；`docker-entrypoint.sh` / `docker-web-entrypoint.sh` `sh -n` 通过，web 入口脚本以桩 `npm` 验证四组策略优先级用例通过。
- 未验证 / 待完成（2026-12-16 首轮检查前状态）：本机当时无 `docker` 与 `nginx`，未执行三镜像实际构建、`nginx -t`、compose 五服务启动与容器网络下端到端走查。

2026-12-16 本地 Docker 验证（WSL2 Ubuntu 22.04 / Docker Engine 29.10.2 / Compose v5.8.1，Docker 数据目录位于 H 盘虚拟磁盘）：

- 修复构建上下文与构建前端问题：`.dockerignore` 增加 `.claude`、`web/.claude`、`reference`，构建上下文由约 1.07GB 降至 99.23MB，避免本地开发/参考文件被 `COPY . .` 打入生产镜像；`Dockerfile` 移除本仓库未使用的 `# syntax=docker/dockerfile:1` 远程前端依赖（本地代理环境下 BuildKit 远程解析超时，标准 Dockerfile 语法无需该指令）。
- 三目标镜像均构建成功：`leosa-gateway:verify` 92.6MB、`leosa-api:verify` 3.8GB、`leosa-web:verify` 2.52GB；`gateway` 容器内 `nginx -t` 通过。
- 使用与生产同构的五服务本地 compose（服务名 `postgres` / `redis` / `api` / `web` / `gateway`，随机生成的库/Redis 密码，NAS 路径与外部网络改为本地卷与默认网络；因本机 3000 端口被其他会话占用，仅把 gateway 宿主端口改为 `3100:3000`）启动，五服务全部 healthy；仅 gateway 发布宿主端口，api / web 未发布宿主端口；web 入口日志确认 `WEB_AUTH_GATE_MODE=fail-open, api=http://api:9211`。
- HTTP 端到端检查 50 项全部通过：`/api/health/live` 200 且 `Server: nginx`、`/api/health/ready` 200（database / redis 均 true）；`/login` SSR 返回 Leosa 页面与 `/_next/static` 资源 200；`/canvas` 307 → `/project`；未登录访问 `/project`、`/` 均 307 → `/login`；经网关注册、错误密码 401、登录下发 HttpOnly `leosa-auth-token`、`/api/auth/me` 200、带 cookie 访问 `/project` 200 且 `/` 307 → `/project`；修改密码后旧 cookie 调用 `/api/auth/me` 401、访问 `/project` 307 → `/login` 并清除 cookie（证明路由门通过内部 `api:9211` 实测后端）、新 cookie 访问 `/project` 200；创建画布项目 200，SSE 连接收到 `event: handshake` 且连接保持期间无缓冲；PNG 上传 200，Range 请求返回 206 与正确 `Content-Range`；17MiB 文件经 `/api/files/upload` 上传 200，普通 `/api/` 17MiB 请求被 Nginx 拒绝为 413。
- 无头 Chrome 经网关浏览器走查通过：`/login` 完成 SSR 与水合，标题 `Leosa` 且表单字段齐全；填写并提交真实登录表单后客户端跳转 `/project`；硬刷新 `/project` 保持已登录且页面内容正常；全程无 console error / warning、无未捕获异常、无 4xx/5xx 响应或失败请求。
- 验证后已停止并删除本地验证用容器、网络、数据卷与 `leosa-*-verify` 镜像；验证脚本与凭据均在仓库外临时目录，未进入版本控制。
- 提交与验收：2026-12-17 用户确认验收并授权提交推送；提交 `ab95975b`（`refactor(web): 恢复 Next.js 并引入 Nginx 三容器部署`）已推送到 `origin/main`，工作区干净。提交前再次串行执行 typecheck、lint、spec-links、server 全量 Vitest 与 web 全量 Vitest，全部通过（lint 为 0 error / 9 个存量 warning）。用户确认验收后，本 Spec 状态更新为「已实现」。
- 部署验收（不属于本 Spec 实现状态）：NAS 生产 compose（`3000:3000` 宿主端口、`/share/Container/leosa` 卷、`mihomo_shared_network` 外部网络）与公网环境尚未实际部署走查；GitHub Actions 三镜像发布结果需在推送后确认。

2026-12-26 增量（见 [docker-compose-split-deployment.md](../platform/docker-compose-split-deployment.md)）：原 `docker-compose.nas.yml` 五服务编排拆为 `deploy/docker-compose.infra.yml`（postgres / redis / secrets-init）与 `deploy/docker-compose.app.yml`（api / web / gateway）两个独立 compose 项目，默认零配置执行（共享网络 `leosa-net` 由基础设施创建、应用以外部网络加入）。本 Spec 规则 6「容器与编排」中的三镜像、容器名、服务名 `web` / `api`、网关上游 `web:3000` / `api:9211`、健康检查与 `gateway` 唯一对外 `3000:3000` 均保持不变；仅应用的依赖注入方式改为从共享密钥推导连接串（可用环境变量覆盖）。
