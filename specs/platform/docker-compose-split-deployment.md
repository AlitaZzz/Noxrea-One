# Docker 基础设施与应用拆分部署（Docker Compose Split Deployment）

状态：已确认（2026-12-26 用户确认 D1–D3 全按推荐，并追加要求「两个部署文件只要执行就能用，不想自己再写什么」；据此修订为零配置方案 R1–R4。实现与验证进度见「当前状态」）

## 目标

1. 将现有单文件五服务编排拆为两个独立 compose 项目：基础设施（PostgreSQL 17 + Redis 7）与应用（api + web + gateway）。先部署基础设施并长期独立运行，之后再部署应用；应用可单独停止、重建、升级而不影响数据服务。
2. 应用 compose 不声明数据库 / Redis 服务、不对其声明 `depends_on`，只通过连接串 `DATABASE_URL` / `REDIS_URL` 访问依赖。
3. **零配置执行即用**：两个 compose 文件放在同一目录，依次执行 `docker compose -f docker-compose.infra.yml up -d` 与 `docker compose -f docker-compose.app.yml up -d` 即可运行；无需手写 `.env`、无需预建网络、无需手工生成或填写密码。可选的 `.env` / 环境变量仅用于覆盖默认值或接入外部 PostgreSQL / Redis。
4. 复用现有镜像、容器名、健康检查、入口脚本与宿主机持久化目录结构，存量数据零迁移；数据根目录、网络名改为可覆盖的默认值。
5. 理清「可选部署 `.env`」与运行期 `/data/.env` 的职责，修正现有文档把两者混写的问题。

## 范围

- 新增 `deploy/docker-compose.infra.yml`（postgres + redis + 一次性 secrets-init）、`deploy/docker-compose.app.yml`（api + web + gateway）与可选的 `deploy/.env.example`（仅记录可选覆盖项）；删除 `docker-compose.nas.yml`。
- `docker-entrypoint.sh` 增加零配置连接串推导（未显式提供 `DATABASE_URL` / `REDIS_URL` 时从共享密钥文件读取并拼出默认连接串），既有等待、迁移、`/data/.env` 生成与加载语义保持不变；同步更新脚本内提示文案。
- 文档同步：`README.md`、`.env.example`、`Dockerfile` 头注释、`.dockerignore`。
- Spec 回写：[env-config-layout.md](env-config-layout.md)、[frontend-next-nginx-gateway.md](../web/frontend-next-nginx-gateway.md)、[pglite-removal.md](pglite-removal.md) 链接、本目录索引。
- 验证：两份 compose 配置校验与隔离环境端到端生命周期演练（见验收标准 1–6）。

## 非目标

- 不做跨主机分离部署（方案 C）：本 Spec 限定两个 compose 项目位于同一台 Docker 主机并加入同一 Docker 网络。
- 不拆分 api 容器内的 HTTP 与 Worker（仍同进程、同容器）。
- 不改 `Dockerfile` 构建阶段、镜像内容（`.dockerignore` 除外）、CI 发布矩阵、`nginx.conf` 与应用业务代码。
- 除新增缺失连接串的零配置推导外，不改 `docker-entrypoint.sh` / `docker-web-entrypoint.sh` 的行为语义（等待 PG/Redis 各 60 秒、首启生成 `/data/.env`、后续启动以 `/data/.env` 为准、`RUN_MIGRATIONS` 自动迁移等均不变）。
- 不引入 Swarm / Kubernetes / Helm、Redis 哨兵或集群、PostgreSQL 高可用、备份与自动迁移脚本。
- 不保留旧 `docker-compose.nas.yml` 兼容文件。
- 不提供交互式初始化脚本：零配置由 compose 文件与容器入口自身完成。

## 背景与现状（已验证事实）

| # | 事实 | 出处 |
| --- | --- | --- |
| 1 | 当前为单文件五服务：`api` 的 `depends_on` 指向同文件 `postgres` / `redis`（`condition: service_healthy`），`web` 依赖 `api`、`gateway` 依赖 `api` 与 `web`；基础设施与应用生命周期绑在同一 compose 项目。 | `docker-compose.nas.yml:73-123` |
| 2 | `api` 连接串写死内置服务名：`DATABASE_URL=postgres://leosa:${POSTGRES_PASSWORD}@postgres:5432/leosa`、`REDIS_URL=redis://:${REDIS_PASSWORD}@redis:6379`。 | `docker-compose.nas.yml:78-85` |
| 3 | 数据卷路径写死 NAS 目录 `/share/Container/leosa`（`pgdata` / `redisdata` / `/data`）；网络写死为外部网络 `mihomo_shared_network`（需预先创建）。 | `docker-compose.nas.yml:24,48,87,105,126-128` |
| 4 | `api` 入口对依赖外部化已就绪：只读取注入的 `DATABASE_URL` / `REDIS_URL`（校验前缀/非空，不写死主机名），各等待最多 60 秒；首次启动生成 `/data/.env` 并把两条连接串写入其中；此后每次启动 `source /data/.env`，文件内值覆盖容器环境变量；默认执行 `prisma migrate deploy`，`RUN_MIGRATIONS=0` 可跳过。 | [docker-entrypoint.sh:13-71](../../docker-entrypoint.sh)、[:93-161](../../docker-entrypoint.sh) |
| 5 | `web` 启动时从只读挂载的 `/data/.env` 读取 `WEB_AUTH_GATE_MODE`（文件不存在时回落容器环境变量），`WEB_API_ORIGIN` 默认 `http://api:9211` 可被容器环境变量覆盖；`nginx.conf` 上游固定为 `web:3000` 与 `api:9211`——同网络内服务名可解析即可，无需改镜像。 | [docker-web-entrypoint.sh:13-37](../../docker-web-entrypoint.sh)、[nginx.conf:13-21](../../nginx.conf) |
| 6 | 文档对 `.env` 位置存在矛盾：compose 头注释要求在 `/share/Container/leosa/.env` 写 `POSTGRES_PASSWORD` / `REDIS_PASSWORD`（该路径同时是 `api` 运行期 `/data/.env`；若文件仅含这两个键，入口会跳过生成并因 `JWT_SECRET_KEY` 为空退出）；README 则写「在 compose 同目录 `.env` 写入」并另述首次启动生成 `/share/Container/leosa/.env`。 | `docker-compose.nas.yml:6-8`、[docker-entrypoint.sh:13-61](../../docker-entrypoint.sh)、[:86-92](../../docker-entrypoint.sh)、[README.md](../../README.md) |
| 7 | `docker-compose.nas.yml` 被 README、Dockerfile 注释、`.env.example` 与 6 份 Spec 引用；`.dockerignore` 只列出 `docker-compose.yml`，未命中实际文件名，编排文件目前会被 `COPY . .` 打入镜像。 | `grep -rn "docker-compose.nas.yml"`；[.dockerignore:53-56](../../.dockerignore) |
| 8 | 官方 `postgres:17-alpine` 支持 `POSTGRES_PASSWORD_FILE`，`redis:7-alpine` 可通过配置文件设置 `requirepass`；两者均以 root 执行入口/健康检查，可读取挂载的 `secrets` 目录（`docker image inspect` 实测 User 为空）。 | `docker image inspect redis:7-alpine postgres:17-alpine` |

## 业务规则与技术方案

### R1 — 两个独立 compose 项目与零配置密钥

- `deploy/docker-compose.infra.yml`，顶层 `name: leosa-infra`，含 `secrets-init`、`postgres`、`redis`：
  - `secrets-init` 一次性服务（`restart: "no"`，复用 `postgres:17-alpine` 镜像）：幂等检查 `${LEOSA_DATA_DIR}/secrets/`，仅在文件不存在或为空时生成随机密码（32 位字母数字）：`postgres_password`、`redis_password`；同时由 `redis_password` 派生写出 `redis.conf`（`requirepass <密码>`）。`postgres` / `redis` 通过 `depends_on: condition: service_completed_successfully` 等待其完成。可选环境变量 `POSTGRES_PASSWORD` / `REDIS_PASSWORD` 仅在对应密码文件不存在时作为初始值写入（供迁移旧部署沿用旧密码）；不设置时随机生成。
  - `postgres`：沿用现有镜像、用户/库名 `leosa`、内存与连接参数、healthcheck、`restart: unless-stopped`、容器名 `leosa-postgres`；以 `POSTGRES_PASSWORD_FILE=/secrets/postgres_password` 读取密码。
  - `redis`：沿用现有镜像、AOF/noeviction/256mb 参数、端口映射 `9835:6379`、healthcheck、`restart: unless-stopped`、容器名 `leosa-redis`；启动命令为 `redis-server /secrets/redis.conf --appendonly yes --appendfsync everysec --maxmemory 256mb --maxmemory-policy noeviction`；healthcheck 从 `/secrets/redis_password` 读取密码（`REDISCLI_AUTH`）执行 `redis-cli ping`。
  - 两服务均只读挂载 `${LEOSA_DATA_DIR}/secrets:/secrets:ro`。
- `deploy/docker-compose.app.yml`，顶层 `name: leosa-app`，仅含 `api`、`web`、`gateway` 三个服务：沿用现有镜像、`init: true`、`stop_grace_period: 60s`、healthcheck、`gateway` 唯一对外 `3000:3000`、应用内部 `depends_on`（`web` → `api` healthy，`gateway` → `api` + `web` healthy）；**不声明** `postgres` / `redis`，也**不**依赖它们。`api` 的环境变量 `DATABASE_URL: ${DATABASE_URL:-}`、`REDIS_URL: ${REDIS_URL:-}` 为可选覆盖（默认空，由入口脚本推导）。
- 顶层 `name` 固定，避免同目录两个 compose 文件默认共享同一项目名导致误合并/误删；容器名保持唯一，不允许两套同时运行。
- 两个文件放在同一目录，部署时在该目录执行 `docker compose -f docker-compose.infra.yml up -d` 与 `docker compose -f docker-compose.app.yml up -d`；Compose 自动读取目录下同名的 `.env`（**存在时才读取**，默认无需创建）。相对路径的 `LEOSA_DATA_DIR` 以 compose 文件所在项目目录为基准，因此两文件必须同目录。
- 删除 `docker-compose.nas.yml`，不留兼容副本（引用同步见 R8）。

### R2 — 共享网络（由基础设施创建）

- infra compose 声明普通网络 `name: ${LEOSA_NETWORK:-leosa-net}`，由 infra 项目自动创建；app compose 以 `external: true` 加入同名网络。首次部署无需手工 `docker network create`。
- 应用容器在该网络上按服务名解析 `postgres` / `redis`（infra 项目）与 `api` / `web`（app 项目内）；infra 与 app 虽属不同 compose 项目，仍可互通。
- 自定义 `LEOSA_NETWORK` 时两个项目必须使用相同值（通过环境变量或可选 `.env`）；指向已经存在且非本 compose 项目创建的网络时 infra 启动会报错，默认的 `leosa-net` 无此问题。网络随 infra 项目存在，app 项目 `down` 不影响网络；infra 项目 `down` 会移除网络（须先停 app 或随后重建 infra）。
- 未启动 infra 就启动 app 时，compose 对外部网络不存在直接报错。

### R3 — 零配置默认值与可选覆盖

| 变量 | 默认值 | 读取方 | 说明 |
| --- | --- | --- | --- |
| `LEOSA_DATA_DIR` | `./leosa-data` | 两者 | 宿主机持久化根目录（相对 compose 目录或绝对路径）。infra 挂 `${LEOSA_DATA_DIR}/pgdata`、`/redisdata`、`/secrets`；app 将 `${LEOSA_DATA_DIR}` 挂为 `/data`（api 读写、web 只读）。 |
| `LEOSA_NETWORK` | `leosa-net` | 两者 | 共享网络名；infra 创建、app 以外部网络加入。 |
| `POSTGRES_PASSWORD` | 随机生成 | infra（secrets-init） | 可选；仅在 `${LEOSA_DATA_DIR}/secrets/postgres_password` 不存在时作为初始密码写入。 |
| `REDIS_PASSWORD` | 随机生成 | infra（secrets-init） | 可选；仅在 `${LEOSA_DATA_DIR}/secrets/redis_password` 不存在时作为初始密码写入。 |
| `DATABASE_URL` | 由共享密钥推导 | app（注入 api） | 可选覆盖；默认由 `api` 入口从 `/data/secrets/postgres_password` 拼出 `postgres://leosa:<密码>@postgres:5432/leosa`。 |
| `REDIS_URL` | 由共享密钥推导 | app（注入 api） | 可选覆盖；默认由 `api` 入口从 `/data/secrets/redis_password` 拼出 `redis://:<密码>@redis:6379`。 |

- 零配置主路径：不创建 `.env`、不设置任何环境变量；infra 首启生成密码文件，app 的 `api` 入口读取同一数据目录下的密码文件并拼出默认连接串，首启写入 `/data/.env`。
- `api` 入口解析顺序：容器环境中的非空 `DATABASE_URL` / `REDIS_URL`（显式覆盖，指向外部实例时使用）→ 共享密钥文件推导 → 都没有时以明确错误退出（不静默降级）。`api` 在生成 `/data/.env` 前先完成解析与校验，避免生成不完整的配置文件。
- 使用自备 PostgreSQL / Redis（不在 infra compose 内）时，设置 `DATABASE_URL` / `REDIS_URL` 覆盖即可；Redis 语义要求不变（见 R6）。
- 可选模板 `deploy/.env.example` 只记录可选覆盖项与默认值说明，不包含真实凭据；默认执行不需要它。密码中出现 URL 保留字符时须在连接串中 percent-encode，或使用 URL 安全字符密码。
- `./leosa-data` 为相对路径，终端执行的当前目录不影响解析（以 compose 文件所在项目目录为基准）；移动部署目录时整体迁移该数据目录。

### R4 — 启动顺序、生命周期独立与配置职责

- 首次部署顺序（`deploy/` 目录下）：
  1. `docker compose -f docker-compose.infra.yml up -d`（自动生成/复用密钥、创建网络，等待两个服务 healthy）；
  2. `docker compose -f docker-compose.app.yml up -d`。
- 日常升级/重启应用只操作 app compose（`up -d --pull always`、`restart api web`、`down` / `up -d`），不得影响 infra 容器与数据；infra 的启停/升级只操作 infra compose。密钥首次生成后持久化，重复 `up` 不重新生成。
- 应用先于基础设施启动：`api` 入口因无连接串且 `/data/secrets` 尚未生成而以明确错误退出（`restart: unless-stopped` 按退避重试，infra 就绪后自动恢复；必要时重新执行 app compose）；`web` / `gateway` 由 app 内 `depends_on` 等待 `api` healthy，不会先起。
- 可选部署 `.env` 仅服务 compose 插值；运行期业务与路径配置仍在 `/data/.env`（由 api 首启生成/维护），两者职责不混。**部署目录不得与 `LEOSA_DATA_DIR` 相同**（默认 `./leosa-data` 为子目录，天然分离）。
- 持久化布局：`${LEOSA_DATA_DIR}/pgdata`（PG 数据）、`/redisdata`（Redis AOF）、`/secrets`（自动生成的数据库/Redis 密码与 `redis.conf`）、`/uploads`、`/.env`（应用上传与运行期配置）。升级或 `down` compose 不删除宿主机目录；不得删除 `secrets`（删除后下次 infra 启动会生成新密码，与已有 PG/Redis 数据及应用 `/data/.env` 不一致）。

### R5 — 从现有单文件部署切换

README 给出停机切换步骤（本 Spec 不提供自动迁移脚本）：

1. 停掉并移除旧单文件项目的容器（保留宿主机数据目录与 `/data/.env`），避免容器名冲突。
2. 复用旧数据目录：以环境变量或可选 `deploy/.env` 设置 `LEOSA_DATA_DIR=/share/Container/leosa`（旧布局一致：`pgdata`、`redisdata`、`uploads`、`.env`）。
3. 沿用旧密码：首次启动 infra 前提供 `POSTGRES_PASSWORD=<旧密码>`、`REDIS_PASSWORD=<旧密码>`（环境变量或可选 `.env`），secrets-init 将其写入 `secrets/`，Redis `requirepass` 与既有 `/data/.env` 中的连接串保持一致（PostgreSQL 已有数据目录沿用库内密码，初始化变量不生效）。
4. 启动 infra（healthy）→ 启动 app；核对 `/api/health/ready`。
5. 切换有短暂停机；PG 数据、Redis AOF、上传文件与 `/data/.env` 全部沿用，无数据迁移。

### R6 — 既有运行语义不变（边界）

- `DATABASE_URL` / `REDIS_URL`（无论来自环境覆盖还是共享密钥推导）在 api 首次启动时写入 `/data/.env` 并固化：此后修改环境变量或 `.env` 覆盖项不会生效，必须同步修改 `/data/.env` 后重启 api。README 明确写明。
- `/data/.env` 其余配置（如 `JWT_SECRET_KEY`、`WEB_AUTH_GATE_MODE`）的修改与重启生效规则不变；`web` 只读取 `WEB_AUTH_GATE_MODE`，无该文件时可回落到容器环境变量。
- Redis 仍为本应用专用实例：沿用 [task-queue-bullmq.md](task-queue-bullmq.md) 规则 8「Redis 运维口径」（AOF everysec、256mb + noeviction、requirepass、专用实例）；若改用外部 Redis 须满足同等要求。`postgres` 资源参数与 healthcheck 沿用原值。
- PostgreSQL 数据目录已初始化后，修改 secrets-init 的初始密码不会改变数据库内实际密码（官方镜像仅在初始化时使用该变量）；轮换密码需在库内改密并同步更新 `secrets`（或 `REDIS_PASSWORD` 后重建 `redis.conf`）、`/data/.env`。Redis 密码由 `secrets/redis.conf` 决定，修改 `secrets/redis_password` 后重启 infra 会重新派生 `redis.conf`。
- api 的 `RUN_MIGRATIONS`、`DATABASE_POOL_MAX`、`init: true`、`stop_grace_period: 60s` 语义与多副本约定不变（默认单副本自动迁移；多副本设 `RUN_MIGRATIONS=0` + 独立迁移 Job）。

### R7 — 镜像与部署文件边界

- `.dockerignore` 排除 `deploy/` 与 `docker-compose*.yml`，修正现有 `docker-compose.yml` 规则未命中实际文件名的问题；编排文件与部署模板不进入镜像构建上下文。
- `Dockerfile` 头注释改为指向新 compose 文件；`docker-entrypoint.sh` 按 R3 增加零配置连接串推导并更新注释/错误提示文案。
- 根 `.env.example` 的 Docker 使用说明改为指向 `deploy/` 下的两个 compose 文件与可选 `deploy/.env.example`；本地开发用法不变。

### R8 — 文档与 Spec 同步

- `README.md`：仓库结构树；「Docker 部署」整节按两个项目与零配置重写（架构与文件、默认值/可选覆盖表、首次部署两条命令、日常操作命令、健康检查与反向代理提示保留、从旧部署切换步骤）；「数据与持久化」区分可选部署 `.env`、运行期 `/data/.env` 与 `secrets`。
- [env-config-layout.md](env-config-layout.md)：增量记录 compose 拆分与零配置连接串推导；`DATABASE_URL` / `REDIS_URL` 变量命名不变。
- [frontend-next-nginx-gateway.md](../web/frontend-next-nginx-gateway.md)：增量记录五服务编排拆为 infra / app 两个项目；三镜像、服务名、网关与网络行为约定不变。
- [pglite-removal.md](pglite-removal.md) 中指向旧 compose 文件的链接改为新文件（满足 `check:spec-links`）；其余 Spec 中的历史记录保持原文，仅在确有现行条款受影响处补充说明。
- `specs/README.md` 索引新增本 Spec。

## 技术影响

| 文件 | 变更 |
| --- | --- |
| `deploy/docker-compose.infra.yml` | 新增：`secrets-init` + `postgres` + `redis`（项目名 `leosa-infra`），默认数据目录 `./leosa-data`，创建网络 `leosa-net`，自动生成并复用密码 |
| `deploy/docker-compose.app.yml` | 新增：`api` + `web` + `gateway`（项目名 `leosa-app`），加入外部网络 `leosa-net`，连接串可覆盖、默认由入口从共享密钥推导 |
| `deploy/.env.example` | 新增：全部可选项的说明模板（默认执行不需要） |
| `docker-compose.nas.yml` | 删除 |
| `.dockerignore` | 排除 `deploy/` 与 `docker-compose*.yml` |
| `.gitignore` | 忽略默认数据目录 `/deploy/leosa-data/` |
| `Dockerfile` | 仅头注释更新 compose 文件引用 |
| `docker-entrypoint.sh` | 增加共享密钥推导默认连接串（含前置校验，避免生成不完整 `/data/.env`）；注释/错误提示去掉 NAS 专指 |
| `.env.example`、`README.md` | Docker 部署说明与持久化说明同步 |
| `specs/**` | 本 Spec、索引，以及 env-config-layout / frontend-next-nginx-gateway / pglite-removal 的回写 |

## 异常与边界

- 未先启动 infra 就启动 app：共享网络不存在时 app compose 直接报错；若网络存在但 `/data/secrets` 尚未生成，`api` 因无连接串立即以明确错误退出并由重启策略重试，infra 就绪后恢复。
- 密钥文件已存在但内容为空/损坏：secrets-init 按「不存在或为空」重新生成缺失文件并重写 `redis.conf`；`api` 读取前用 `-s` 判断，空文件不会拼出空密码连接串，按缺失处理并报错。
- 可选覆盖指向不可达/错误凭据的外部实例：入口按既有 60 秒等待超时退出并提示检查 `DATABASE_URL` / `REDIS_URL`。
- 首启后修改连接串覆盖不生效：`/data/.env` 固化，见 R6；README 明确。
- 删除或替换 `secrets` 导致密码与已有 PG/Redis 数据不一致：infra/app 按原生认证错误失败；恢复原密码文件或按 R6 轮换同步。备份数据目录时包含 `secrets`。
- 部署目录与 `LEOSA_DATA_DIR` 相同：可选 `.env` 与运行期 `/data/.env` 混淆；默认相对目录 `./leosa-data` 避免，文档与模板明确要求分离。
- `LEOSA_DATA_DIR` 为相对路径：以 compose 文件所在项目目录解析；两个 compose 文件必须保持在同一目录执行，否则二者挂载的数据目录会不一致。
- 自定义 `LEOSA_NETWORK` / `LEOSA_DATA_DIR` 后，后续所有 compose 命令（含 `down`）须携带相同环境变量或写入可选 `deploy/.env`，否则 compose 按默认值找不到对应网络/数据目录，可能残留自定义网络。
- Redis 不满足专用语义（noeviction/AOF/独立实例）或与其它业务共享：不属于内置 infra 支持范围，部署方自担并需对照规则 8「Redis 运维口径」。
- 旧单文件项目仍在运行：容器名冲突（`leosa-postgres` 等），必须按 R5 先停旧容器。
- 数据目录权限：内置 `postgres:17-alpine` 要求 `${LEOSA_DATA_DIR}/pgdata` 可被容器用户写入（Docker 自动创建目录时默认满足；挂载已有目录异常时按镜像原生错误排查）。
- 不涉及业务代码与接口，无数据库 schema 变化。

## 验收标准

1. 仅存在两个 compose 文件（不创建 `.env`、不设环境变量、不手工建网/建密码）：`docker compose -f deploy/docker-compose.infra.yml config` 与 `docker compose -f deploy/docker-compose.app.yml config` 通过；解析结果中 infra 含 `secrets-init` / `postgres` / `redis`，app 仅含 `api` / `web` / `gateway` 且无对 `postgres` / `redis` 的 `depends_on`；默认数据目录为 `./leosa-data`、网络名 `leosa-net`。
2. 隔离环境零配置首次部署：infra `up -d` 后 `secrets-init` 退出码 0，`secrets/` 生成两个 32 位密码文件与 `redis.conf`，`postgres` / `redis` healthy；随后 app `up -d` 三服务 healthy；经 `gateway` 访问 `/api/health/live` 200、`/api/health/ready` 200（`database`、`redis` 均为 true），公开页面 SSR 正常；`api` 首启生成的 `/data/.env` 含推导出的连接串。
3. 幂等与生命周期：重复 infra `up -d` 不重新生成密码；仅 app `down` 后 infra 容器未停止/重建且数据保留，再次 `app up -d` 恢复且数据仍在；仅重启 infra 容器后 app 恢复就绪；app 先于 infra 启动时 api 给出明确错误，infra 就绪后恢复。
4. 可选覆盖有效：`LEOSA_DATA_DIR` / `LEOSA_NETWORK` 环境变量可改变数据目录与网络名（两个项目一致）；`POSTGRES_PASSWORD` / `REDIS_PASSWORD` 仅在密码文件不存在时生效；显式 `DATABASE_URL` / `REDIS_URL` 覆盖优先于共享密钥推导。按 README 切换步骤可从旧单文件部署切入拆分部署，数据目录原样复用、无数据迁移。
5. 外部网络不存在 / 密钥缺失等异常路径均给出可读错误，无静默降级；`sh -n docker-entrypoint.sh` 通过。
6. 文档与引用：README / `.env.example` / `Dockerfile` 注释 / 关联 Spec 同步；全仓无仍指向已删除 `docker-compose.nas.yml` 的有效 Markdown 链接；`npm run check:spec-links` 通过；`.dockerignore` 使编排文件与 `deploy/` 不进入镜像构建上下文。

## 已确认决策（2026-12-26，用户「全部按推荐」并追加零配置要求）

- **D1 — 连接串形态**：保留用户指定的完整 `DATABASE_URL` / `REDIS_URL` 覆盖入口（显式环境变量优先，可指向任意外部实例）；零配置默认值改由基础设施生成的共享密钥自动推导，不要求手写 `.env`。
- **D2 — 文件与目录布局**：`deploy/docker-compose.infra.yml`、`deploy/docker-compose.app.yml`、可选 `deploy/.env.example`；删除 `docker-compose.nas.yml`。
- **D3 — 共享网络（按零配置要求修订）**：默认网络名 `leosa-net`，由基础设施 compose 创建、应用 compose 以外部网络加入，取消手工 `docker network create`；`LEOSA_NETWORK` 可覆盖（两项目取同值）。
- **D4 — 执行即用（用户追加）**：不要求任何手工配置/初始化脚本；密码、连接串、网络由两个 compose 文件与容器入口自动完成，并保持旧部署数据目录复用路径（R5）。

## 待确认事项

无。

## 当前状态

2026-12-26 用户确认 D1–D3 推荐方案并追加零配置执行要求；Spec 已修订为已确认版本，并按确认版本完成实现与隔离环境验证（代码随本次改动提交推送；状态保持「已确认」，待用户验收后更新为「已实现」）。

### 已完成（2026-12-26）

- 新增 `deploy/docker-compose.infra.yml`（`secrets-init` + `postgres` + `redis`，项目 `leosa-infra`，默认数据目录 `./leosa-data`、网络 `leosa-net`）、`deploy/docker-compose.app.yml`（`api` + `web` + `gateway`，项目 `leosa-app`，默认从共享密钥推导连接串、可用 `DATABASE_URL` / `REDIS_URL` 覆盖）、可选 `deploy/.env.example`；删除 `docker-compose.nas.yml`。
- `docker-entrypoint.sh`：新增 `resolve_default_urls`，在 `DATABASE_URL` / `REDIS_URL` 为空时从 `/data/secrets/{postgres_password,redis_password}` 推导默认连接串；生成 `/data/.env` 前先校验连接串，避免写出不完整文件；已存在 `.env` 但连接串为空时同样补全并导出；更新脚本文案。等待、迁移与 `/data/.env` 固化等既有语义不变。
- 文档与配置：README Docker 部署 / 数据与持久化 / 结构树重写；根 `.env.example` Docker 说明改指向 `deploy/`；`Dockerfile` 注释、`.dockerignore`（排除 `deploy/` 与 `docker-compose*.yml`）、`.gitignore`（忽略 `/deploy/leosa-data/`）同步；回写 env-config-layout、frontend-next-nginx-gateway、pglite-removal 链接。

### 已验证事实（2026-12-26，WSL2 Ubuntu / Docker 29.10.2 / Compose v5.8.1，隔离目录 `/tmp/leosa-split-test`，未触碰既有 `leosa-local` 容器）

- **零配置配置校验**：不创建 `.env`、不设环境变量，`docker compose -f deploy/docker-compose.infra.yml config` 与 `...app.yml config` 均通过；默认数据目录解析为 `deploy/leosa-data`、网络 `leosa-net`；infra 含 `secrets-init` / `postgres` / `redis`，app 仅含 `api` / `web` / `gateway` 且无对 postgres / redis 的 `depends_on`。
- **基础设施零配置首启**：`docker compose -f docker-compose.infra.yml up -d` 自动创建网络 `leosa-net`（project=leosa-infra）；`secrets-init` 退出码 0，生成 32 位随机 `postgres_password` / `redis_password`（600）与派生 `redis.conf`（644）；`postgres` / `redis` healthy；跨容器 TCP 密码认证生效（错误密码被拒、正确密码通过）；Redis 实际配置 `maxmemory-policy=noeviction`、`appendonly=yes`。
- **幂等**：重复 `up -d` 后三个密钥文件 sha256 不变（不覆盖已有密码）。
- **入口零配置推导**：将当前 `docker-entrypoint.sh` 挂载到本地既有 api 镜像（2026-12-16 构建）并在 `leosa-net` 上挂载同一数据目录运行：生成的 `/data/.env` 中 `DATABASE_URL` / `REDIS_URL` 与 secrets 精确匹配；迁移与 bootstrap 完成（database_ready、queue_ready、rate_limit_ready、http.server 9211、worker），`/api/health/live` 200、`/api/health/ready` 200（database / redis / worker / storage 均 true）。
- **异常与覆盖**：空数据目录无 secrets 且无覆盖时入口立即退出（exit=1）并输出明确错误，且不生成 `/data/.env`；显式 `DATABASE_URL`（带 `?application_name=override-check`）/ `REDIS_URL`（`/1`）覆盖时生成的 `.env` 使用覆盖值；`LEOSA_DATA_DIR` / `LEOSA_NETWORK` / `POSTGRES_PASSWORD` / `REDIS_PASSWORD` 可选覆盖实测生效（自定义数据目录与网络 `leosa-custom-net`、种子密码写入 secrets 并通过 PG/Redis 认证）。
- **拆分应用生命周期**（临时 override 使用本地 api / web 镜像 + 当前入口脚本 + 本次构建的当前 gateway 镜像）：`docker compose -f docker-compose.app.yml up -d` 三服务全部 healthy；经 gateway `:3000` 访问 `/api/health/live` 200、`/api/health/ready` 200（database / redis true）、`/login` 页面 200；app `down` 后 infra 容器保持运行且数据保留，app 再次 `up -d` 后恢复且 live 200；测试后已清理临时容器、网络、镜像、数据与脚本。
- `sh -n docker-entrypoint.sh` 通过；`npm run check:spec-links` 通过（Markdown 链接 915 条、路径引用 1611 处）。

### 未验证 / 待完成

- 未用最新代码重新构建 api / web 镜像（运行验证使用本地既有 2026-12-16 api / web 镜像挂载当前入口脚本与当前 gateway 构建产物）；最新镜像的完整应用栈端到端与 GHCR 发布镜像拉取待 CI 发布 / 部署验证。
- app 先于 infra 启动时 compose 对「外部网络不存在」的报错未单独实机复现（入口缺 secrets 的明确失败已实测）；旧单文件部署到拆分部署的切换步骤（R5）与 NAS 生产实际部署未实机执行。
- 状态保持「已确认」；待用户验收确认后更新为「已实现」。
