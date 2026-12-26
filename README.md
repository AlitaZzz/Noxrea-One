# Leosa

Leosa 是一个面向创意生产流程的 AI Canvas 应用。你可以在画布中组织文本、图片、音频与视频素材，通过可配置的模型服务发起生成任务，并使用 Agent 技能把脚本、分镜、广告文案等创作过程沉淀在同一个项目空间里。

## 产品能力

### 画布工作台

- 以项目为单位组织创作内容，支持节点编辑、参数配置与结果回填。
- 上传或引用图片、音频、视频，并将素材作为参考输入交给生成任务。
- 通过节点画布串联 Prompt、参考素材、生成参数与输出结果。

### AI 生成

- 支持文本（LLM）、图像、视频三类生成能力，由平台模型目录按能力提供。
- 生成任务由后端 Worker 与队列管理，具备并发控制、超时、提交闸门、失败换路、冷却与断线恢复机制。
- 前端通过 SSE 获取任务进度，避免长请求阻塞界面。

### 模型与渠道配置

- 管理后台 `/admin/channels` 集中维护「渠道 → 渠道模型 → 对外模型 / 前台选项 / 执行线路」配置，支持上游模型目录同步、协议执行模板、参数 schema 与视频模式。
- 用户端通过只读模型目录按能力展示两级模型 / 选项选择器，生成参数与校验由目录 schema 驱动。
- API Key 仅保存于服务端，管理接口只返回掩码；参考素材可按线路配置为签名 URL 或 Base64 发送。
- 平台统一出站层负责 SSRF 校验、逐跳重定向校验、代理与请求头合并。

### 素材与文件

- 素材支持分组、标签、媒体类型、尺寸与扩展信息。
- 文件按用户与内容哈希去重，并通过引用计数管理生命周期。
- 上传、视频抽帧、音频分离、视频代理与帧预览等媒体处理能力由后端统一提供。

### 灵感大厅

- 管理后台 `/admin/inspirations` 维护订阅来源（Seedance 案例 / JSON Feed / RSS / Atom / 好好学 AI 提示词 / YouMind 提示词库），支持定时与手动同步、只读试抓取、运行记录与只读条目视图。
- 登录用户通过 `/inspirations` 浏览已启用来源的灵感，支持搜索、来源 / 分类 / 类型筛选、分页、详情弹窗、复制提示词与跳转原帖。
- 封面仅镜像缩略图至对象存储 `inspirations/covers/` 前缀，独立于用户文件账本与配额；规则见 [`specs/platform/inspiration-hub.md`](specs/platform/inspiration-hub.md)。

### Agent

- 每个画布项目可以维护独立的 Agent 会话。
- Agent 可通过工具直接操纵画布：创建/更新/删除节点、连线、整理布局与视口控制等。

## 技术架构

| 层级 | 技术 | 说明 |
| --- | --- | --- |
| 前端 | Next.js、React、TypeScript | 画布、项目管理、管理后台与登录界面 |
| 后端 | Hono、TypeScript | REST API、SSE、文件与媒体处理 |
| 数据库 | Prisma、PostgreSQL | 用户、项目、任务、模型、素材与 Agent 数据；开发与部署统一使用外置 PostgreSQL |
| 模型平台 | Hono Services | 渠道与模型目录、协议请求构建、调度冷却、统一出站、任务执行与轮询 |
| 媒体处理 | FFmpeg、Sharp | 视频抽帧、音频分离与图像处理 |
| 部署 | Docker、Nginx、Node.js 22.12+ | Nginx 网关（唯一对外 3000）→ `web`（Next.js SSR 3000）与 `api`（Hono + Worker 9211），数据库外置 PostgreSQL，`/data` 持久化数据 |

生产由 Nginx 网关统一对外：页面与静态资源转发到 Next.js SSR 服务，`/api/*` 直连 Hono 服务；Next 服务端路由门（`proxy.ts`）直接访问内部 API 地址完成会话校验。本地开发由 `next dev` 接管页面与 `/api` 转发（`3000` / `9211`）。

## 目录结构

```text
.
├── web/                  # Next.js 前端
├── server/               # Hono 后端、平台运行时与协议适配
│   ├── http/routes/      # API 路由（含 /api/admin/* 管理接口）
│   └── services/         # 平台运行时（渠道 / 模型 / 执行 / 出站）、任务 Worker、存储与 Agent 服务
├── shared/               # 前后端共享契约与纯函数（channels / admin 等）
├── prisma/               # Prisma schema 与迁移
├── data/                 # 本地运行时数据（已 gitignore）
│   └── uploads/          # 本地上传文件
├── deploy/               # 拆分部署编排（基础设施 / 应用两个 compose 项目）
│   ├── docker-compose.infra.yml  # 基础设施：PostgreSQL + Redis（自动生成密钥与网络）
│   ├── docker-compose.app.yml    # 应用：api + web + gateway
│   └── .env.example      # 可选覆盖项模板（默认执行无需）
├── Dockerfile            # 三目标镜像（--target gateway / web / api）
├── nginx.conf            # Nginx 网关配置（页面 -> web，/api -> api）
├── docker-entrypoint.sh  # api 容器初始化与启动入口
└── docker-web-entrypoint.sh # web 容器入口（读取路由门策略并启动 Next）
```

## 快速开始

### 本地开发

1. 准备环境

   - Node.js 22.12+（根 `package.json` engines 要求；部署镜像同为 node:22-slim）
   - npm
   - FFmpeg 完整发行包（包含 `ffmpeg` 和 `ffprobe`）；默认在项目根目录的 `bin` 下查找这两个可执行文件，Windows 使用 `.exe` 后缀

2. 安装依赖

   ```bash
   npm install
   ```

   安装阶段会自动执行 `prisma generate`，并为前端依赖补齐必要的兼容处理。

3. 配置环境变量

   ```bash
   cp .env.example .env
   ```

   编辑 `.env`，设置数据库连接串与 JWT 密钥：

   ```env
   DATABASE_URL=postgres://用户:密码@主机:5432/库名
   JWT_SECRET_KEY=替换为随机长密钥
   ```

   `DATABASE_URL` 必填，仅支持外置 PostgreSQL（`postgres://` / `postgresql://`）；缺失或非法时启动失败。首次使用先执行 `npm run db:migrate:deploy` 建表（`npm run dev` 的 `predev` 钩子也会自动执行）。

   任务队列（BullMQ 派发）与分布式限流共用的 Redis（连接串 `REDIS_URL` 必填；Redis 不可达时应用启动失败）。本地可临时用 Docker 起一个带密码的 Redis 7：

   ```bash
   docker run -d --name leosa-dev-redis -p 6379:6379 redis:7-alpine redis-server --requirepass devredis --appendonly yes --maxmemory 256mb --maxmemory-policy noeviction
   ```

   生成密钥示例：

   ```bash
   openssl rand -hex 32
   ```

4. 启动开发服务

   启动前由 `predev` 钩子执行 `db:migrate:deploy` 应用 `prisma/migrations`（幂等），无需手动初始化数据库。

   ```bash
   npm run dev
   ```

   访问地址：

   - Web：<http://localhost:3000>
   - API：<http://localhost:9211>

首次使用时在登录页注册账号。如果需要关闭注册，将数据库 `system_settings` 表中 `auth.registration_enabled` 的值改为 `false` 后重启服务（见下方「系统设置」）。

## 常用命令

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 同时启动 Web 与后端开发服务 |
| `npm run dev:web` | 只启动前端 |
| `npm run dev:server` | 只启动后端 |
| `npm run build` | 构建前端 |
| `npm start` | 启动构建后的 Web 与后端 |
| `npm run lint` | 运行前端与后端 ESLint |
| `npm run typecheck` | 运行根目录与前端 TypeScript 检查 |
| `npm test` | 运行后端与前端 Vitest 测试 |
| `npm run test:watch` | 以监听模式运行 Vitest |
| `npm run db:migrate:new -- <name>` | 修改 `prisma/schema.prisma` 后生成新迁移（`prisma migrate diff`，只读 `SHADOW_DATABASE_URL`，不触碰 `DATABASE_URL`；审阅 SQL 后执行 `db:migrate:deploy`） |
| `npm run db:migrate:deploy` | 应用未执行的迁移（`prisma migrate deploy`；开发机由 `predev` 自动执行） |
| `npm run prisma:generate` | 生成 Prisma Client |

## 环境变量

完整模板见 `.env.example`，变量按读取方分为后端、前后端共用、前端（`WEB_` 前缀）三区。以下是最常用配置：

| 变量 | 说明 |
| --- | --- |
| `JWT_SECRET_KEY` | JWT 签名密钥，必填 |
| `REDIS_URL` | 任务队列（BullMQ）与分布式限流共用的 Redis 连接串，必填；Redis 不可达时启动失败，队列瞬断由 stalled 重跑与对账清扫自愈（specs/platform/task-queue-bullmq.md），限流命令失败 fail-open |
| `DATABASE_URL` | 外置 PostgreSQL 连接串（必填，`postgres://` / `postgresql://`）；应用启动不自动迁移，需先执行 `npm run db:migrate:deploy` |
| `DATABASE_POOL_MAX` | 每个进程的 PostgreSQL 连接池上限，默认 `10`；多副本按 `副本数 × 该值 + 余量 ≤ PostgreSQL max_connections` 规划 |
| `RUN_MIGRATIONS` | Docker 容器启动时是否执行 `prisma migrate deploy`，默认 `1`，只接受 `0` / `1`；多副本部署设为 `0`，由独立迁移 Job 执行一次 |
| `API_HOST` / `API_PORT` | 后端（Hono）监听地址与端口，默认 `0.0.0.0:9211` |
| `WEB_API_ORIGIN` | 后端 API 源地址：Next 服务端路由门（`proxy.ts`）与本地 `/api/*` 转发目标；默认 `http://localhost:${API_PORT}`；容器部署由 compose 向 `web` 注入 `http://api:9211`（`next build` 的 rewrite 目标由 Dockerfile ARG 固化） |
| `WEB_AUTH_GATE_MODE` | 前端路由门在后端不可达时的策略：`fail-open`（默认，可用性优先）/ `fail-closed`（安全优先）；本地由 `next.config.ts` 从根 `.env` 回填，容器由 `web` 启动入口读取 `/data/.env` 注入（修改后重启 `web` 容器生效） |
| `WEB_APP_NAME` | 浏览器端显示的应用名（构建期固化） |
| `UPLOAD_DIR` | 上传文件目录，默认 `data/uploads` |
| `UPLOAD_BATCH_MAX_MB` | 单次批量上传总大小上限，默认 `128` MiB（配置键沿用 MB 命名；后端校验与本地 Next 开发代理共用；生产 Nginx 网关上传入口不设固定长度上限，修改后重启 `api` 即可） |
| `UPLOAD_DERIVED_BODY_MAX_MB` | 时间线导出产物（derived 授权）中转上传的独立请求体上限，默认 `1024` MiB；只影响服务端中转（filesystem）模式，普通上传批次与 S3 直传不受此值影响 |
| `FFMPEG_PATH` | `ffmpeg` 和 `ffprobe` 所在目录，默认 `bin` |
| `LOG_LEVEL` | 日志级别，可选 `DEBUG`、`INFO`、`WARN`、`ERROR` |
| `METRICS_ENABLED` | 是否暴露 `GET /metrics`，默认 `false`（关闭时返回 404）；只接受 `true` / `false` / `1` / `0` |
| `METRICS_TOKEN` | `/metrics` 的 Bearer token；`METRICS_ENABLED` 开启时必填，否则启动失败 |
| `ALLOW_INSECURE_SECRETS` | 是否允许占位密钥启动，仅建议本地开发使用 |

生产环境务必使用随机 `JWT_SECRET_KEY`，不要开启 `ALLOW_INSECURE_SECRETS`。

真实数据库测试使用 `TEST_DATABASE_URL`（专用测试库，库名必须包含 `test`，且不得与 `DATABASE_URL` 同库）；未设置时本地跳过这些用例，CI 环境（`CI=true` 或 `CI=1`）未设置则测试失败。`db:migrate:new` 必需 `SHADOW_DATABASE_URL`（可丢弃的 shadow 库，不得与 `DATABASE_URL` 相同）；迁移授权只在该库回放迁移并生成 SQL。真 Redis 集成测试使用 `TEST_REDIS_URL`（应指向专用 DB index，如 `/15`；测试只清理自己的前缀键）；未设置时这些用例整体跳过。

### 系统设置

运行期业务参数不再通过环境变量配置，而是存放在数据库 `system_settings` 表。服务首次启动时会把缺失的键以默认值写入，之后以数据库为准；修改数据库中的值后重启服务生效（多副本部署需全部副本重启；暂无后台管理界面：可用 `psql` 执行 SQL）。键、校验规则与默认值见 [`server/core/settings/registry.ts`](server/core/settings/registry.ts)，分组如下：

| 前缀 | 内容 |
| --- | --- |
| `auth.*` | 注册开关 `registration_enabled`、登录态有效期 `token_ttl_minutes` |
| `rate_limit.*` | 登录/注册按 IP、生成/媒体编辑按用户的请求额度与窗口；计数存 Redis，多副本共享 |
| `network.*` | 可信代理网段、SSRF 内网白名单、出网代理、对外访问地址 `public_base_url` |
| `upload.*` | 单文件大小、单批文件数、单用户并发批次数与排队深度 |
| `worker.*` | 生成任务 Worker 的并发、超时、重试与异步轮询节奏等 |
| `http.*` | 下载、轮询、API 请求超时，响应体空闲与下载总时长 |
| `storage.*` | 存储后端选择与 S3 连接配置（`storage.backend` / `storage.s3.*`）、读取分发与上游引用策略、GC 周期/批量/宽限期/试运行、派生产物与 staging 保留时长 |

限流计数使用 `REDIS_URL` 指向的 Redis（与 BullMQ 同实例，键前缀 `leosa:ratelimit:`）。启动时 Redis 不可达会直接启动失败；运行期 Redis 命令失败按 fail-open 放行并记录错误，避免 Redis 抖动放大为全站登录/生成不可用。

例如关闭注册：

```sql
UPDATE system_settings SET value = 'false' WHERE key = 'auth.registration_enabled';
```

## Docker 部署

镜像拆分为三个独立容器（同一 `Dockerfile` 的 `gateway` / `web` / `api` 构建目标）：Nginx 网关是唯一对外入口（`3000`），页面与静态资源转发到 Next.js SSR（`web`），`/api/*` 直连 Hono（`api`）。部署编排拆为两个独立 compose 项目（文件都在 `deploy/`，必须放在同一目录）：

- `deploy/docker-compose.infra.yml`（项目 `leosa-infra`）：PostgreSQL 17 + Redis 7 + 一次性 `secrets-init`。
- `deploy/docker-compose.app.yml`（项目 `leosa-app`）：`api` + `web` + `gateway`。

**零配置执行即用**：不需要手写 `.env`、不需要预建网络或填写密码。首次启动基础设施编排时，`secrets-init` 自动生成随机 PostgreSQL / Redis 密码并持久化到数据目录的 `secrets/`；应用编排的 `api` 入口从同一数据目录读取密码并拼出连接串。应用编排不声明也不依赖 PostgreSQL / Redis，只通过共享 Docker 网络（默认 `leosa-net`，由基础设施编排创建）按服务名 `postgres` / `redis` 访问，两者可分别启停、重建、升级。`api` entrypoint 会等待数据库/Redis 就绪并自动执行 `prisma migrate deploy`。

- `gateway`：基于 `nginx:1.29-alpine`，对外监听 `3000`；页面、Next 静态资源（`/_next/static`）反代到 `web:3000`，`/api/*` 反代到 `api:9211`。SSE 关闭缓冲并放长超时，`/api/files/upload` 关闭请求/响应缓冲且不设长度上限，其余普通请求体上限 16 MiB。
- `web`：基于 `node:22-slim` 运行 Next.js 生产服务（`next start`，`0.0.0.0:3000`），不对外映射端口；启动入口从只读挂载的 `/data/.env` 读取 `WEB_AUTH_GATE_MODE` 注入进程环境，`WEB_API_ORIGIN` 由应用 compose 注入 `http://api:9211` 供服务端路由门直连后端。
- `api`：基于 `node:22-slim`（含 ffmpeg）运行 Hono HTTP + Worker（`npm run server`），容器内固定 `0.0.0.0:9211`，不对外映射端口；`/data` 读写挂载。连接串默认由共享密钥文件推导；显式设置 `DATABASE_URL` / `REDIS_URL` 可覆盖并指向自备 PostgreSQL / Redis。
- 端口：宿主机 `3000` → `gateway` 容器 `3000`（唯一对外入口）；`web` / `api` 仅在容器网络内暴露；Redis 宿主机 `9835` → 容器 `6379`（内网开发/运维与集成测试直达，compose 注释为基准；收紧部署可删除该映射，仅容器网络内互通）。
- 数据目录：默认 `deploy/leosa-data`（相对 compose 文件所在目录），由基础设施与应用编排分别挂载其子目录；`api` 将整个目录挂为 `/data` 读写，`web` 只读挂载 `/data`。

### 首次部署

在 `deploy/` 目录执行（两个文件同目录；无需创建 `.env`）：

```bash
docker compose -f docker-compose.infra.yml up -d
# 等 leosa-postgres / leosa-redis 变为 healthy（docker compose -f docker-compose.infra.yml ps）
docker compose -f docker-compose.app.yml up -d
```

务必先起基础设施再起应用。应用先于基础设施启动时，`api` 因找不到连接串立即退出并按重启策略重试，基础设施就绪后恢复；必要时重新执行 app 的 `up -d`。应用编排 `down` / 重建不会影响基础设施容器与数据；基础设施编排 `down` 会移除网络，需先停应用或随后重建基础设施。

### 可选覆盖

默认值适用于零配置部署；需要自定义或接入外部依赖时，可在 `deploy/` 目录复制 `.env.example` 为 `.env` 并按需取消注释（或直接通过环境变量传入，Compose 自动读取同目录 `.env`）：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `LEOSA_DATA_DIR` | `./leosa-data` | 宿主机持久化根目录（相对 compose 目录或绝对路径，如 NAS 可设 `/share/Container/leosa`） |
| `LEOSA_NETWORK` | `leosa-net` | 共享网络名；基础设施创建、应用以外部网络加入，两侧必须取同值 |
| `POSTGRES_PASSWORD` / `REDIS_PASSWORD` | 随机生成 | 可选初始密码：仅在 `secrets/` 下对应密码文件不存在时生效（迁移旧部署时沿用旧密码） |
| `DATABASE_URL` / `REDIS_URL` | 由共享密钥推导 | 指向自备 PostgreSQL / Redis 时显式设置；首次启动写入 `/data/.env` 并固化 |

> 可选的部署 `.env` 仅用于 compose 插值，不要放进数据目录（`LEOSA_DATA_DIR`），与运行期 `/data/.env` 区分。

### 日常操作与配置修改

仅升级/重启应用（不影响数据库与 Redis）：

```bash
docker compose -f docker-compose.app.yml up -d --pull always
docker compose -f docker-compose.app.yml restart api web
```

仅操作基础设施：

```bash
docker compose -f docker-compose.infra.yml ps
docker compose -f docker-compose.infra.yml up -d
```

`api` 容器首次启动会在数据目录中生成 `<数据目录>/.env`（宿主机路径 `LEOSA_DATA_DIR/.env`），包含自动生成的 `JWT_SECRET_KEY`、连接串与容器内路径配置；`web` 容器只读同一文件读取 `WEB_AUTH_GATE_MODE`。修改配置后重启对应容器：

```bash
docker compose -f docker-compose.app.yml restart api web
```

仅修改 `WEB_AUTH_GATE_MODE` 时可只重启 `web`。注意：`DATABASE_URL` / `REDIS_URL` 在首次启动时写入 `<数据目录>/.env` 并固化，之后修改可选覆盖项不会生效，需同步修改该文件并重启 `api`；`secrets/` 是持久化状态，请随数据目录一并备份且不要删除（删除后下次启动基础设施会生成新密码，与已有数据/配置不一致）。已有 PostgreSQL 数据目录时，初始密码变量不会改变库内密码（官方镜像仅在初始化时使用）。

### 从旧单文件部署切换

1. 停掉并移除旧 `docker-compose.nas.yml` 项目的容器（保留数据目录与 `/data/.env`），避免容器名冲突。
2. 如需复用旧数据目录 `/share/Container/leosa`，在首次启动基础设施前设置 `LEOSA_DATA_DIR=/share/Container/leosa`，并提供旧密码 `POSTGRES_PASSWORD=<旧密码>`、`REDIS_PASSWORD=<旧密码>`（环境变量或可选 `deploy/.env`），使 `secrets/` 与既有 `/data/.env` 中的连接串保持一致。
3. 按上文依次启动基础设施与应用；PG 数据、Redis AOF、上传文件与 `/data/.env` 全部沿用，无数据迁移。

需要自行构建镜像时分别指定目标：

```bash
docker build --target api -t leosa-api .
docker build --target web --build-arg WEB_APP_NAME=Leosa --build-arg WEB_API_ORIGIN=http://api:9211 -t leosa-web .
docker build --target gateway -t leosa-gateway .
```

如需替换 compose 中的镜像名，可将 `image` 字段改为本地构建的镜像名称。

容器内后端固定监听 `0.0.0.0:9211`，Nginx 网关固定反代 `api:9211` 与 `web:3000`，不读取 `API_HOST` / `API_PORT` / `WEB_API_ORIGIN` 环境变量（`web` 的服务端路由门读取 compose 注入的 `WEB_API_ORIGIN`）。若部署在其它编排中，需保证服务名 `api` 与 `web` 在网关容器内可解析；应用名与 `WEB_API_ORIGIN` 可用构建参数 `--build-arg` 指定。

> 反向代理后的限流：`gateway` 将 `/api` 直连 `api` 后，后端直连 peer 是 `gateway` 容器 IP。需要按真实客户端 IP 限流时，在 `system_settings` 的 `network.trusted_proxy_cidrs` 中配置 `gateway` 容器所在的 Docker 网络网段（Nginx 已透传 `Host` / `X-Real-IP` / `X-Forwarded-For` / `X-Forwarded-Proto`）。

### 健康检查、指标与告警（Redis）

存活与就绪分开暴露（specs/platform/observability-baseline.md）：

- `GET /api/health/live`：进程存活，无条件 200；编排的 **liveness** 探针指向这里。
- `GET /api/health/ready`：依赖就绪，`checks` 含 `database` / `redis` / `worker` / `queueDepth` / `storage`；数据库、Redis 或存储探测任一失败返回 503（摘流，不重启）；编排的 **readiness** 探针指向这里。

`GET /metrics`（Prometheus 文本）默认 404；设置 `METRICS_ENABLED=true` 时必须同时配置 `METRICS_TOKEN`，否则启动失败。该端点要求 `Authorization: Bearer <METRICS_TOKEN>`，自身不参与限流与请求统计。

任务队列（BullMQ）依赖 Redis 派发；`/api/health/ready` 的 `redis` 字段为运行期就绪，`queueDepth` 为 waiting + delayed + active 总深度（Redis 不可达时为 `null`）。建议的外部监控口径：

- **`/api/health/ready` 返回 `checks.redis: false`** ⇒ 运行期 Redis 不可达，立即告警。此时任务仍落库 pending、恢复后由对账清扫自动排水，但创建侧体验降级，不应长时间持续。
- **`metrics` 的 `queue_depth` 持续增长、`worker_up` 为 0** ⇒ 消费能力不足或 worker 停摆；两者均由抓取时读数给出（Redis 不可达时保持上一个值，不冒充 0）。
- **`queueDepth` 持续增长不回落** ⇒ 消费能力不足或 Redis 写入后 worker 停摆；正常水位应随提交量波动并在分钟级回落。
- **Redis `used_memory` 逼近 `maxmemory`（256mb）** ⇒ 告警并复核容量；策略为 noeviction，写满后队列写入将报错（自愈路径依赖清扫，但应扩容根除）。限流键按窗口 TTL 自动过期，但大量不同来源 IP 会在窗口内推高键数量（每个键一个 ZSET）；此类增长应结合 `leosa:ratelimit:*` 键数量一并观察。
- **failed 计数**（基础设施级瞬断重试耗尽）用 `redis-cli` 查看：

  ```bash
  docker exec leosa-redis sh -c 'REDISCLI_AUTH=$(cat /secrets/redis_password) redis-cli --no-auth-warning zcard leosa:queue:generation-tasks:failed'
  ```

  持续增长说明存在反复崩溃的任务（毒任务），结合后端日志 `task_row_missing` / `submission_uncertain` 事件定位。

## 数据与持久化

Docker 部署的持久化由 `LEOSA_DATA_DIR`（默认 `deploy/leosa-data`，相对 compose 文件所在目录）统一承载：

| 宿主机路径（相对 `LEOSA_DATA_DIR`） | 容器内路径 | 内容 |
| --- | --- | --- |
| `secrets/` | 基础设施 `/secrets`、api `/data/secrets` | 自动生成的 PostgreSQL / Redis 密码与 `redis.conf`（持久化状态，随数据目录备份，勿删） |
| `.env` | api `/data/.env`、web `/data/.env`（只读） | 应用运行配置（首次由 api 生成） |
| `uploads/` | api `/data/uploads` | 上传与生成结果 |
| `pgdata/` | postgres `/var/lib/postgresql/data` | PostgreSQL 数据 |
| `redisdata/` | redis `/data` | Redis AOF 数据 |

- 可选的部署 `.env`（`deploy/.env`）只用于 compose 插值，与上表运行期 `.env` 不是同一个文件，不要放进 `LEOSA_DATA_DIR`。
- `docker compose down` 不会删除宿主机目录；删除 `secrets/` 会导致下次基础设施启动生成新密码，与已有 PG / Redis 数据及应用配置不一致。

升级镜像前建议先备份整个数据目录（含 `secrets/`）。

## 对象存储（S3 兼容后端）

存储后端按 `system_settings` 的 `storage.backend` 二选一（`local` 本地盘 / `s3` 兼容对象存储，重启生效，不支持热切换）。读取形态由后端类型决定、不可配置：`s3` 走**签名直连**——浏览器先向 `POST /api/files/access` 换取预签名 URL，再直连 bucket 取字节（应用不转发字节、无 302）；`local` 由应用流式返回。上传走预签名直传。连接参数同样存放在 `system_settings`（键定义见 [`server/core/settings/registry.ts`](server/core/settings/registry.ts)）：

| 设置键 | 默认 | 说明 |
| --- | --- | --- |
| `storage.s3.endpoint` / `bucket` / `region` | 空 | 连接三要素；`backend=s3` 时必填，缺失则启动失败并指明键名 |
| `storage.s3.access_key_id` / `secret_access_key` | 空 | 访问凭据；`backend=s3` 时必填 |
| `storage.s3.provider` | `generic` | 提供方 profile：`minio \| aws \| r2 \| oss \| cos \| generic`。决定寻址风格与能力基线（见下方对照表）；`generic` 由启动探测决定寻址 |
| `storage.s3.prefix` | 空 | 对象 key 统一前缀（bucket 复用） |
| `storage.upstream_ref_delivery` | `signed-url` | 上游 AI 拉取引用媒体的唯一开关：`signed-url`（签名 URL；签发不能成立——S3 签名故障 / local 未配 `public_base_url` / 签名操作故障——明确失败）/ `base64`（读盘转 data URL） |

浏览器读路径的签名 TTL（4 小时）与签名窗口（1 小时）是代码常量，不可配置（`server/services/storage/signing.ts`）：签名时间对齐到窗口的 epoch 绝对边界，窗口内同一 key 签出字节一致的 URL；**URL 寿命 = TTL**，窗口只决定稳定期（缓存寿命取 TTL，即 `expiresAt - issuedAt`），实际剩余有效期落在 `[TTL - 窗口, TTL]`。描述接口同时给出 `expiresAt` 与 `refreshAt`（寿命 80% 处），前端据此刷新。

`backend=s3` 时启动即做六项能力探测（连通 `HeadBucket` → 写 → 回读字节一致 → `stat` → 预签名 GET 回读 → `response-*` 覆盖头；另有 CORS 与时钟偏差），致命项失败直接终止启动（不静默降级到本地盘）。探测摘要以一条结构化日志输出，能力位进 `/metrics`（`storage_probe_ok` / `storage_probe_clock_skew_seconds`），`/api/health/ready` 的 `checks.storage` 只报告探测是否成功。

### 提供方对照表（`storage.s3.provider`）

| provider | 典型端点 | 寻址风格 | `region` | 已知限制 |
| --- | --- | --- | --- | --- |
| `minio` | 自建 `http(s)://host:port` | path-style | 任意（常用 `us-east-1`，MinIO 不校验） | 自建端点无通配 DNS/证书时只能 path-style；CORS 需显式配置 |
| `aws` | `https://s3.<region>.amazonaws.com` | virtual-hosted | 桶所在区域 | 启用 SSE-KMS/SSE-C 会使 ETag≠MD5（迁移校验自动降级为 size + 重读哈希） |
| `r2` | `https://<account>.r2.cloudflarestorage.com` | virtual-hosted（两种皆可） | `auto` | 无对象 ACL；ETag 语义与 AWS 不同 |
| `oss` | `https://s3.oss-<region>.aliyuncs.com` 或自定义域名 | 仅 virtual-hosted | 区域串，以厂商文档为准 | **不支持 path-style**；ACL 语义与 AWS 不同；原生能力（`x-oss-process`、样式、归档类型）不接入 |
| `cos` | `https://cos.<region>.myqcloud.com` | 仅 virtual-hosted（2024-01-01 后新建桶强制） | 区域串，以厂商文档为准 | 同 OSS：不支持 path-style，仅使用 S3 兼容子集 |
| `generic` | 任意 | 启动探测决定（先 virtual-hosted，失败退 path-style） | 端点要求的值 | 两种寻址都失败时启动失败，错误信息包含各自 URL 形态与 HTTP 状态 |

所需权限（最小集）：`s3:HeadBucket`、`s3:PutObject`、`s3:GetObject`、`s3:DeleteObject`、`s3:ListBucket`（GC、派生删除联动、迁移与审计依赖列举）。

### OSS / COS：只使用 S3 兼容子集

阿里云 OSS 与腾讯云 COS 都提供 S3 兼容接口，本项目只用其 S3 子集，以下能力**不接入**（配了也不生效，或会以错误信息与本项无关的形态失败）：

| 能力 | OSS / COS 原生形态 | 本项目的行为 |
| --- | --- | --- |
| 原生 ACL 语义 | 桶/对象级 ACL、`x-oss-acl` 等 | 不使用；访问控制只靠桶策略与凭据（与 AWS/R2 同一口径） |
| 图片处理 / 媒体处理 | OSS `x-oss-process`、COS 数据万象（`imageMogr2` 等） | 不使用；缩放、抽帧、雪碧图全部由应用侧（sharp / ffmpeg）产出并落 `_cache`/`_posters`/`_renditions` |
| 样式 / 图片样式名 | OSS 图片样式、COS 样式 | 不使用 |
| 存储类型与归档 | OSS 归档/冷归档/低频，COS 归档/深度归档 | 不使用；对象必须可即时 GET（读取路径不做解冻等待） |
| Bucket 版本控制 | OSS/COS 版本控制 | 不使用；删除语义按「删当前版本即删」设计（派生删除联动、GC、迁移都按此假设） |
| 静态网站 / 自定义域名 | 各自控制台配置 | 不使用；浏览器直连走预签名 URL，域名只用于 CORS 与 TLS |
| 对象标签 / 元数据检索 | OSS 对象标签、COS 标签 | 不使用；对象身份由内容寻址 key（sha256）决定 |

`response-*` 覆盖与 CORS 是**必须**验证的两项：前者决定下载走签名直连还是应用流（`storage_provider` 探测会给出 `responseOverrides` 能力位），后者决定浏览器能否直连读图（`browserCors` 能力位）。两者在 OSS/COS 上均有实现，但须以 `npm run storage:provider-check` 在真实桶上确认——官方文档与实测不一致时以探测结果为准。

能力位（provider + 探测得出，业务代码只读能力位）：`addressing`（实际寻址）、`responseOverrides`（端点是否遵守 `response-*`；为 `false` 时下载降级为应用流）、`browserCors`（浏览器跨源是否放行；未放行只告警，但 s3 部署验收要求为 `true`）。预签名回读是探测致命项（不通过即启动失败），因此不是能力位。校验和策略固定为 `WHEN_REQUIRED`（请求与响应两向），不按厂商分叉；单测断言预签名 PUT 的查询串不含任何 `x-amz-checksum-*`。

`browserCors` 的探测用 `network.public_base_url` 的 scheme+host 作为 `Origin`——CORS 按来源白名单放行，只有拿真实站点来源去问才能得到有意义的结果。未配置该设置时退回固定探测源，此时只有通配放行能通过，启动日志会输出说明。

接入新厂商或厂商升级后回归：`npm run storage:provider-check`——用真实凭据执行探测六项 + 256KB 往返，逐项输出结果，致命项失败退出码 1（检查对象全部落在 `_probe/` 命名空间并尽力删除）。

存储后端的契约测试：`server/__tests__/services/storage/s3.integration.test.ts` 在 `TEST_S3_*` 环境变量齐备时对真桶执行（缺省整组跳过，与 Redis 集成测试同口径）；`TEST_S3_PROVIDER` 指定 profile，`TEST_S3_PREFIX` 指定隔离前缀（缺省 `it-probe`，结束即删）。**禁止指向生产桶**——探测会写入并删除对象。

在具备真实 S3/MinIO 测试桶时，通过 shell 或 `.env` 配置上述 `TEST_S3_*` 环境变量后执行 `npm run test:server -- server/__tests__/services/storage/s3.integration.test.ts` 即可运行该契约测试（未配置时整组跳过）。

> **开发 / 演练环境**：`signed-url` 交付（默认）要求签发结果对上游可拉取。`backend=local` 未配 `network.public_base_url` 时，参考生成在**签发环节即明确失败**并提示配置动作——补配置或显式设 `storage.upstream_ref_delivery=base64`（无自动兜底）。`backend=s3` 若 endpoint 对上游不可达（如内网 MinIO），签发仍会成功、失败在**上游拉取时**才暴露（生成环节无信号）——部署期按生产切换核对单做可达性核对，或显式设 `storage.upstream_ref_delivery=base64`。

### Bucket 初始化清单（切换前必配）

1. **CORS 规则（必配：直传写 + 签名直连读）**：
   - `AllowedOrigins`：生产域名 + 本地开发来源（如 `http://localhost:9898`）；生产域名须与 `network.public_base_url` 的 scheme+host 一致——启动探测正是拿它当 `Origin` 判定 `browserCors`；
   - `AllowedMethods`：`GET`（读取 / 解码 / 抓帧 / Range 请求）与 `PUT`（预签名直传）；
   - `AllowedHeaders`：`Range`、`Content-Type`（PUT 只签名 host，`Content-Type` 由浏览器原样发送、不参与签名；`Range` 同样不参与签名，但两者都需在 CORS 放行）；
   - `ExposeHeaders`：`Content-Length`、`Content-Range`、`Content-Type`（浏览器侧不消费 ETag：客户端哈希本地计算，复验以服务端重算为准）；
   - `MaxAgeSeconds`：86400。
   - 配置入口：MinIO 用 `mc cors set` / 控制台，R2 与各云 S3 网关用各自仪表盘 / API。
2. **lifecycle 规则（可选）**：可按前缀自动过期替代 `_cache` / `_posters` 的代码内 30 天 TTL 清扫；**禁止**对主对象前缀、`_renditions/` 与 `inspirations/` 配置 lifecycle（主对象删除只能由引用计数 GC 驱动，媒体在册产物不得按龄消失；`inspirations/` 封面由灵感域同步替换与 24h 孤立清理自行管理，lifecycle 若配置必须排除该前缀，详见 [`specs/platform/inspiration-hub.md`](specs/platform/inspiration-hub.md) 规则 5「封面镜像与存储生命周期」）。
   - `inspirations/` 前缀不写入 `file_objects` / `file_refs`，不计入用户配额，不参与现有用户文件 GC；备份责任随整个 bucket。`npm run storage:audit` 将 `inspirations/covers/` 与 `inspiration_entries.cover_key` 只读对账（孤儿 / 缺失计入异常，其余 `inspirations/` 路径仍按未知列出）；存储迁移工具仍将该前缀按未知形态列入人工清单（只读列举、不自动删除），不作为用户文件账本的一部分。
3. **服务端加密**：bucket 不得启用 SSE-KMS / SSE-C（MinIO/R2 默认关闭）；启用会使 ETag≠MD5，迁移校验自动降级为 size 比对 + 重读哈希并告警（直传复验以服务端重算 SHA256 为准，不受影响）。

### 对账与维护

低频维护命令：`npm run storage:provider-check` 验证对象存储提供方连通性、写读一致性与 `response-*`/CORS 能力（只写 `_probe/` 并删除）；`npm run storage:audit` 对 bucket 与 `file_objects` / `media_renditions` / `inspiration_entries.cover_key` 全量对账（孤儿 / 缺失 / 超龄 staging / 旧产物根 / 未知对象清单，只读不修改，发现异常退出码 1）；`npm run storage:gc` 手动触发一轮 GC（与进程内定时任务共用同一周期实现，受 `storage.gc_dry_run` 护栏约束）。

`npm run storage:purge-legacy-cache` 是一次性迁移，不是日常维护：删除 `_cache/` 下旧的无版本档位目录（v1 的 8 档），只用于 [`specs/canvas/canvas-media-resolution-lod.md`](specs/canvas/canvas-media-resolution-lod.md) 的 `_cache v2` 升级。**破坏性操作**，执行前需确认服务端已全量升级到 v2；幂等可重试，不触碰 `_cache/v2/`、`_posters/`、`_renditions/`、`_sprite/`、`_proxy/`、`_tmp/` 与源文件。任一枚举失败或存在删除失败的键时退出码 1，可重试。

`npm run storage:purge-legacy-renditions` 是一次性清理，不是日常维护：删除已退场的旧媒体产物根 `_sprite/`、`_proxy/`（迁移到 `_renditions` 登记管线后不再被读取）。**破坏性操作**，执行前需确认所有服务端实例与前端已升级；幂等可重试，不触碰 `_renditions/`、`_cache/`、`_posters/`、`_tmp/` 与源文件。

### 数据迁移（local ↔ s3）

`npm run storage:migrate` 双向全量搬迁 + 校验：内容对象以 ETag==本地 MD5 为主校验（ETag 形态不符时自动降级为重读哈希比对并告警）、`_cache`/`_posters`/`_renditions` 产物按字节数核对（`_cache`/`_posters` 可再生，失败跳过记清单；`_renditions` 漏搬由迁移后审计对账）、支持 dry-run 盘点与断点续跑、**不删除任何一侧数据**。使用场景：存量 local 数据上 S3，或 S3 异常时反向补迁回滚（流程见 [`specs/storage/storage-s3-backend.md`](specs/storage/storage-s3-backend.md)「切换与回滚流程」）。

### 生产切换核对单（specs/storage/storage-s3-production-cutover.md）

生产部署流程规格见 [`specs/storage/storage-s3-production-cutover.md`](specs/storage/storage-s3-production-cutover.md)（已确认：自建 MinIO 同机部署、反向代理统一终止 TLS、生产空桶冷启动、72 小时观察期）。切换执行前逐项核对，任一缺省即不得切换：

**前置**

- [ ] 反向代理统一终止 https：应用与 bucket 两个地址经同一代理出 https（消除 mixed-content）；代理**原样透传 `Host` 头**（SigV4 预签名校验依赖）；`storage.s3.endpoint` 填代理后公网地址
- [ ] 生产凭据全新签发：专用最小权限用户（仅本 bucket 读写），与任何演练值（用户名 / 密钥 / 端点 / 桶名）零关联
- [ ] CORS 按生产域名配置（上一节清单）；lifecycle 仅限派生前缀、主对象前缀与 `_renditions/`、`inspirations/` 禁配；bucket 未启用 SSE-KMS / SSE-C
- [ ] bucket endpoint 自浏览器与上游 AI 网络均可达：浏览器读路径始终直连 bucket（签名直连，CORS 必需），上游引用在 `signed-url` 模式下同样需要可达。上游不可达时显式改配 `upstream_ref_delivery=base64` 并记录决策——两种模式均为显式设置，无自动兜底

**冷启动切换**

- [ ] 确认生产空桶冷启动（开发 / 演练数据不进生产，无存量迁移）
- [ ] 生产值写入 `system_settings`（`storage.backend=s3` + `storage.s3.*`），重启生效
- [ ] 启动探测通过（HeadBucket 失败即启动失败属设计行为：修正前置，或临时改回 `local` 恢复服务）

**验收（全部通过并留痕，任一失败即停止切换、保持或回退 local）**

- [ ] 直传全流程（ticket → 预签名 PUT → complete 提升）与秒传命中
- [ ] 读链路自测：`POST /api/files/access` 返回签名直连 URL → 浏览器直连 bucket 取字节（`w` 派生与命中、下载 disposition、视频 Range/206）；`backend=local` 时同接口返回流式 URL，由应用返回 200/206
- [ ] 视频抓帧 / 封面正常（crossOrigin × 生产 CORS 联合回归点）
- [ ] 上游 AI 签名 URL 拉取成功、过期后失效
- [ ] 删除联动四根派生 + GC 四阶段实跑 + `storage:audit` 对账一致

**收尾**

- [ ] 回滚演练：改回 `backend=local` 重启即恢复（冷启动场景本地无历史包袱；`storage:migrate s3-to-local` 保留为运行期回滚路径）
- [ ] 72 小时观察期（GC 每日周期至少三轮）后判定切换完成；全量 `storage:audit` 基线留档

## 渠道与模型配置

渠道、渠道模型、对外模型 / 前台选项 / 执行线路与用户可见模型目录统一由管理后台「渠道与模型」页（`/admin/channels`）配置，数据存储在 PostgreSQL；协议目录、请求构建与调度冷却规则见 [`specs/platform/admin-channels-models.md`](specs/platform/admin-channels-models.md)。用户端只读取 `GET /api/models` 返回的可用目录，不再配置或读取本地供应商 / 模型 JSON 资源。画布提示词模板与功能提示词同样存储在 PostgreSQL（迁移播种）。

## API 概览

所有 API 都以 `/api` 为前缀，主要分组包括：

- `auth`：注册、登录与会话
- `canvas`：画布项目与节点数据
- `upload` / `files` / `assets`：文件上传（本地中转或 S3 预签名直传）、文件访问（会话或签名 URL 凭据）与素材管理
- `models`：当前用户可用的对外模型与前台选项目录（`GET /api/models`）
- `admin`：管理后台接口（渠道、渠道模型、对外模型、灵感来源管理、任务与系统运维只读查询等）
- `inspirations`：灵感大厅条目查询与封面读取（`/api/inspirations/*`）
- `generate`：生成任务创建、状态查询、取消与 SSE 订阅
- `agent`：Agent 会话、消息、技能与工具结果
- `capture-frame`、`detach-audio`、`video-previews`：媒体处理与预览产物能力

接口需要 JWT 认证；注册开放策略由系统设置 `auth.registration_enabled` 控制。files 读取额外接受短期签名 URL 凭据，供上游 AI 等免会话消费方使用。

## 开发约定

- 使用根目录工作区命令统一运行检查，而不是分别进入 `web` 执行重复命令。
- 后端路由位于 `server/http/routes`，业务能力放在 `server/services`，请求校验放在 `server/schemas`。
- 前端按 `features` 组织业务模块，通用组件放在 `web/src/components`。
- 新增数据模型时同步更新 `prisma/schema.prisma`，并用 `npm run db:migrate:new -- <name>` 生成迁移，审阅 SQL 后执行 `npm run db:migrate:deploy` 应用。

## 贡献流程

1. Fork 或创建功能分支。
2. 提交前运行 `npm run lint`、`npm run typecheck` 和 `npm test`。
3. 用清晰的说明描述行为变化、配置变更与迁移影响。
4. 不要提交 `.env`、数据库文件、上传文件或私有 API Key。
