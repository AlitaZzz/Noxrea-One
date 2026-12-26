# Env Config Layout

状态：已实现（用户 2026-10-12 确认命名与不做兼容读取；2026-10-26 验收）

## 目标

让 `.env` 一眼分清「后端 / 前端 / 前后端共用」三类变量，消除 `SERVER_*` 命名歧义，并让前端代理目标默认随后端端口推导，避免只改端口导致前端转发失败。

## 范围

- 重命名并按归属分区整理引导期 env 变量（接续 [system-settings-db.md](system-settings-db.md)，其中 B 类变量即本 Spec 的对象）。
- `.env.example`、`docker-entrypoint.sh`、`Dockerfile`、README、本地 `.env` 同步。
- 前端 `next.config.ts` / `proxy.ts`（含对应测试）与后端 config 同步改名。

## 非目标

- 不改变任何运行语义（默认值、校验、行为），不涉及数据库设置项。
- 不重命名 `UPLOAD_BATCH_MAX_MB`（已由 [asset-batch-upload.md](../media/asset-batch-upload.md) 确认并广泛引用；其 MB 实为 MiB 的历史命名保留）。
- 不改 Docker 对外端口（web `3000`）。

## 现状问题（已验证事实）

- `SERVER_HOST` / `SERVER_PORT` 是后端 Hono 的监听地址，`SERVER_URL` 却是前端 Next 的代理目标；「SERVER」同时可指 Next 与 Hono，且三者互相关联却分散在不同分区。
- `SERVER_URL` 默认值硬编码为 `http://localhost:4000`：同机部署下只改 `SERVER_PORT` 会让前端仍转发到 4000。该项记录历史问题成因，当前默认端口已统一为 9211。
- `APP_NAME` 在后端 config 中被解析但**无任何使用方**（仅前端构建期读取并映射为 `NEXT_PUBLIC_APP_NAME`），属后端死配置。
- `.env` 与 `.env.example` 没有标明变量由前端还是后端读取；前端 `next.config.ts` 与后端同读根目录 `.env`。

## 命名与归属

| 归属 | 现名 | 新名 | 说明 |
| --- | --- | --- | --- |
| 后端 | `SERVER_HOST` | `API_HOST` | Hono 监听地址 |
| 后端 | `SERVER_PORT` | `API_PORT` | Hono 监听端口，默认 `9211` |
| 前端 | `SERVER_URL` | `WEB_API_ORIGIN` | Next 把 `/api/*` 转发到的后端源地址；**默认 `http://localhost:${API_PORT}`**，仅分开部署时需显式设置 |
| 前端 | `AUTH_GATE_MODE` | `WEB_AUTH_GATE_MODE` | 路由门在后端不可达时的放行策略 |
| 前端 | `APP_NAME` | `WEB_APP_NAME` | 浏览器端应用名（构建期固化，映射为 `NEXT_PUBLIC_APP_NAME`）；从后端 config 中删除 |
| 共用 | `UPLOAD_BATCH_MAX_MB` | 不变 | 后端批次校验与前端代理请求体上限共用同一来源 |
| 后端 | 其余（`DATABASE_URL`、`DB_TIMEOUT`、`JWT_SECRET_KEY`、`JWT_ALGORITHM`、`ALLOW_INSECURE_SECRETS`、`LOG_LEVEL`、`UPLOAD_DIR`、`FFMPEG_PATH`） | 不变 | 仅重新归入「后端」分区（`RESOURCES_DIR` 已随阶段 B 删除 JSON 模型资源而移除） |
| 后端 | `REDIS_URL`（task-queue-bullmq.md 新增） | — | 任务队列与分布式限流共用的 Redis 连接串（必填，启动探测失败即启动失败；两类键按前缀隔离）；归属「后端」分区，通用外部约定名不另起前缀 |

命名规则：后端监听用 `API_*`（它就是 API 服务）；前端 Next 进程读取的变量统一 `WEB_*` 前缀，变量名即表明由哪个进程读取；`DATABASE_URL` 等通用/外部约定名保持不变。

## 业务规则

1. `.env.example`（及 entrypoint 生成的 `/data/.env`、本地 `.env`）按「共用 / 后端 / 前端」三个分区排列，每个分区头注明读取方。
2. `WEB_API_ORIGIN` 未设置时取 `http://localhost:${API_PORT}`，`API_PORT` 未设置时取 `9211`；设置后原样使用（去除末尾 `/`）。
3. 模板与 entrypoint 生成的 `.env` 默认**不再写出** `WEB_API_ORIGIN`，仅在说明中注明「分开部署时设置」。
4. Dockerfile 构建参数 `SERVER_URL` 改为 `WEB_API_ORIGIN`（默认空，走 `API_PORT` 推导）、`APP_NAME` 改为 `WEB_APP_NAME`；构建期写入 `.env` 供 `next.config.ts` 读取。代理目标与应用名均在 `next build` 时固化（已核对 `routes-manifest.json`），容器运行期修改 `/data/.env` 中这两项无效。
5. 不保留旧名读取（已确认不需要向后兼容）：旧名变量被忽略。已有 `/data/.env` 的部署需手工改名（见异常与边界）。
6. Docker 镜像内后端固定监听 `0.0.0.0:9211`（entrypoint 强制设置，不读取 `API_HOST` / `API_PORT`），与构建期固化的前端代理目标一致，避免「改了运行期端口但代理目标仍是旧值」。

## 技术影响

- 后端：`server/core/config/index.ts`（改名、删除 `APP_NAME`）、`server/http/server.ts`、`server/index.ts` 注释。
- 前端：`web/next.config.ts`（读取新名、默认推导）、`web/src/proxy.ts`、`web/src/__tests__/lib/{next-config,proxy}.test.ts`。
- 部署：`Dockerfile`、`docker-entrypoint.sh`、`.env.example`、README、本地 `.env`。`docker-publish.yml` 与 `docker-compose.nas.yml` 未引用这些变量，无需改动（已核对）。

## 异常与边界

- 已部署实例的 `/data/.env` 在容器首次生成后不会被覆盖；升级后旧名（`SERVER_HOST`、`SERVER_PORT`、`SERVER_URL`、`AUTH_GATE_MODE`、`APP_NAME`）将被忽略并回落默认值。常见默认部署（端口 9211、应用名默认值）不受影响；自定义过这些值的实例需手工改名。
- 前端 `next.config.ts` 在构建与运行期均会读取根 `.env`，`WEB_API_ORIGIN` 的推导需保证在 `next start` 运行期也生效（沿用现有 `envValue` 优先级：进程环境变量优先于根 `.env`）。

## 验收标准

- `.env.example` 分区清晰，且仅含上表中的新名；全仓无旧名残留（含 Dockerfile、entrypoint、README、测试）。
- 只设置 `API_PORT=4001` 时，前端代理目标为 `http://localhost:4001`；显式设置 `WEB_API_ORIGIN` 时以其为准。默认端口已统一为 9211。
- 后端 config 不含 `APP_NAME`；前端浏览器端应用名行为不变。
- 服务端、前端测试与类型检查、lint 通过（串行）。

## 待确认事项

无。

## 当前状态

已实现（2026-10-12，随代码审查修正 Docker 端口为固定值）：后端 `API_HOST` / `API_PORT`（并删除后端死配置 `APP_NAME`）、前端 `WEB_API_ORIGIN`（默认随 `API_PORT` 推导）/ `WEB_AUTH_GATE_MODE` / `WEB_APP_NAME`，`.env.example`、`docker-entrypoint.sh`、`Dockerfile`、README、本地 `.env` 与对应前端测试同步。已有部署的 `/data/.env` 需手工改名。

增量（2026-10-20，随 task-queue-bullmq.md 实现）：`REDIS_URL` 归入「后端」分区（BullMQ 专用 Redis 连接串，必填——docker-entrypoint.sh 启动校验缺失即退出，`.env.example` 与 NAS compose 同步注入）。

增量（2026-10-20，env 注入点收敛）：

- 移除 `server/core/config/index.ts` 模块级的 `process.loadEnvFile(".env")` 兜底加载——它是隐式的全局副作用：谁先加载 config 谁就改写共享 `process.env`，单 worker 测试进程内环境内容随模块加载顺序漂移（曾致 `video-frames` 用例的门控在全量 / 单文件两种执行模式下行为不同：全量跑时其他文件先加载 config 注入 `FFMPEG_PATH=bin` 使门控开启，单文件跑时读到默认值而整体跳过）。缺失必填项由 config schema 校验在首次读取时大声失败。
- 各进程入口的 env 供给（本需求未新增或修改任何 script）：`dev` / `start` / `storage:*` 的 `tsx --env-file=.env` 为 HEAD 既有；`prisma:generate` / `db:migrate:new` 无 `--env-file` 且不读 env，无功能缺口；容器经 entrypoint `source /app/.env`，compose 经 `-e`。
- 测试树注入点：`vitest.config.ts` 主进程求值期 `process.loadEnvFile` 一次，worker 继承；仅容忍 .env 不存在（ENOENT），其余错误原样抛出——与生产 script 的 `tsx --env-file=.env` 对坏 .env 的大声失败对称；需要 env 的用例由 schema 报缺。测试 script 此前从未携带 `--env-file`，全仓测试的 env 实际一直依赖 config 模块的兜底加载，该收敛使这一点显式化。
- 测试侧收口：新增 `server/__tests__/helpers/ffmpeg.ts` 统一 ffmpeg 目录供给（`FFMPEG_TEST_DIR` 缺省仓库 `bin/`，`ffmpegAvailable` 整体跳过），video-frames / media-pool-concurrency 的门控不再读生产进程 env（仅测试变量 FFMPEG_TEST_DIR）。
- 验证：全量服务端 932/932（`npm run test:server` 干净 shell 直跑）、web 934/934、typecheck、lint。

增量（2026-10-21，多副本运行与 Redis 共用）：

- `DATABASE_POOL_MAX`（后端，可选，默认 `10`）：每进程 PostgreSQL 连接池上限，由 `server/core/database/pool.ts` 校验（纯十进制正整数、安全整数、≥1；未设置或空值取默认），`client.ts` 建 PrismaPg 适配器时读取。与 `DATABASE_URL` 同属数据库层引导配置，直接读 env，不依赖完整业务配置。多副本规划：副本数 × 该值 + 迁移/运维余量 ≤ PostgreSQL `max_connections`。
- `RUN_MIGRATIONS`（Docker entrypoint）：容器启动时是否执行 `prisma migrate deploy`，默认 `1`，只接受 `0` / `1`（其他值启动失败，避免拼写错误静默执行迁移）；设为 `0` 时跳过迁移，由部署侧一次性迁移 Job 在发布前执行。多副本部署必须设为 `0`。仅容器入口读取，应用进程不感知。
- `TEST_REDIS_URL`（测试，可选）：真 Redis 集成测试连接串，应指向专用 DB index（如 `/15`）；用例只清理自身前缀键，未设置时整体跳过。`.env.example` 模板密码与 README「本地开发」的 Redis 启动命令一致（`devredis`），取消注释即可运行。
- `REDIS_URL` 语义扩展：由 BullMQ 专用改为任务队列与分布式限流共用实例（见 [system-settings-db.md](system-settings-db.md) 2026-10-21 扩展），两类键分别使用 `leosa:queue:` / `leosa:ratelimit:` 前缀；仍为必填，启动探测失败即启动失败。`.env.example` 预置与 README「本地开发」一致、可直接使用的开发连接串（`redis://:devredis@localhost:6379`），生产部署必须替换密码（模板注释已说明）。
- `UPLOAD_BATCH_MAX_MB`：补充「修改后需重新构建 Next 镜像」——代理层上限在 `next build` 时固化。
- 同步：`.env.example`、`docker-entrypoint.sh`、README、`docker-compose.nas.yml` 注释。

增量（2026-10-21，随 [pglite-removal.md](pglite-removal.md) 实施）：

- `DATABASE_URL` 改为必填（仅 `postgres://` / `postgresql://`；缺失或非法启动失败）。
- `TEST_DATABASE_URL`（真实库测试专用，库名必须包含 `test`，不得与 `DATABASE_URL` 同库）与 `SHADOW_DATABASE_URL`（`db:migrate:new` 必需：只在该可丢弃 shadow 库回放迁移并生成 SQL，不得与 `DATABASE_URL` 相同）归入后端测试/开发工具配置，在 `.env.example` 注释说明。
- 新增 `db:migrate:deploy`、`predev` script；`db:migrate:new` 增加 `--env-file=.env`（Prisma 7 CLI 不自动加载 `.env`）；迁移授权由 `migrate dev` 改为 `migrate diff --from-migrations --to-schema`，不读取 `DATABASE_URL`。

2026-10-26 用户验收确认，状态更新为「已实现」；实现代码已提交入库。

增量（2026-12-16，回到 Next.js + Nginx 网关，见 [frontend-next-nginx-gateway.md](../web/frontend-next-nginx-gateway.md)）：

- 前端恢复 Next.js App Router：`web/next.config.ts`、`web/src/proxy.ts`、流式上传路由与 Next 依赖/测试均恢复；服务端访问后端的内部地址收敛在 `web/src/lib/backend-origin.ts`（`WEB_API_ORIGIN`，缺省 `http://localhost:${API_PORT}`），`proxy.ts` 路由门与上传转发共用，不再经请求公开 origin。生产 Nginx 网关 `/api/*` 直连 `api:9211`，不经过 Next；`next.config.ts` 的 fallback rewrite 与上传路由保留供本地开发/直连 Next 场景。本地根 `.env` 的 `WEB_AUTH_GATE_MODE` 由 `next.config.ts` 回填到进程环境（进程环境优先）。
- 部署构建 `gateway`（Nginx 网关，唯一对外 `3000`）/ `web`（Next.js SSR，内部 `3000`）/ `api`（Hono + Worker，内部 `9211`）三镜像，`Dockerfile` 对应 `gateway` / `web` / `api` 目标；`docker-publish.yml` 矩阵推送 `leosa-api` / `leosa-web` / `leosa-gateway`；`docker-compose.nas.yml` 为五服务编排（仅 `gateway` 映射 `3000:3000`）。`api` 入口仅执行 `npm run server`；`web` 入口 `docker-web-entrypoint.sh` 读取 `/data/.env` 的 `WEB_AUTH_GATE_MODE` 导出到进程环境后启动 `next start`，compose 向 `web` 注入 `WEB_API_ORIGIN=http://api:9211`。
- `WEB_APP_NAME` 与 Next rewrite 的 `WEB_API_ORIGIN` 在 `web` 构建期固化（Dockerfile ARG，`WEB_API_ORIGIN` 默认 `http://api:9211`）；运行期 `proxy.ts` 读取进程环境中的 `WEB_API_ORIGIN`。`WEB_AUTH_GATE_MODE` 容器内仍运行期可调：`/data/.env` 文件值 > 容器环境变量 > 默认 `fail-open`，仅 `fail-closed` 生效，修改后重启 `web` 容器。
- `UPLOAD_BATCH_MAX_MB` 由后端校验与本地 Next 开发代理（`proxyClientMaxBodySize`）共用；生产 Nginx 上传入口 `location = /api/files/upload` 设 `client_max_body_size 0` 并关闭请求/响应缓冲，不设固定长度上限，修改后重启 `api` 容器即可。
- `.env.example`、`docker-entrypoint.sh` 生成模板注释与 `README.md` 同步为 Next.js + Nginx 网关口径。验证结果见新 Spec「当前状态」。

增量（2026-12-26，拆分部署与零配置连接串，见 [docker-compose-split-deployment.md](docker-compose-split-deployment.md)）：

- 编排拆分为 `deploy/docker-compose.infra.yml`（基础设施）与 `deploy/docker-compose.app.yml`（应用），变量命名不变。
- `DATABASE_URL` / `REDIS_URL` 仍可由部署环境显式注入（优先，指向外部实例时使用）；未注入或为空时，`api` 入口从基础设施生成的共享密钥 `/data/secrets/{postgres_password,redis_password}` 推导默认连接串（主机名 `postgres` / `redis`）。两条连接串在首次启动时写入 `/data/.env` 并固化，此后修改注入项不生效。
- 新增部署级可选覆盖变量 `LEOSA_DATA_DIR`（默认 `./leosa-data`）与 `LEOSA_NETWORK`（默认 `leosa-net`），仅由 compose 读取；部署 `.env` 与运行期 `/data/.env` 职责分离。
