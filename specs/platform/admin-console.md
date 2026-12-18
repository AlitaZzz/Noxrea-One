# 管理后台（Admin Console）

状态：已实现（2026-12-17 用户确认验收并更新状态；首期：概览 / 用户管理 / 系统设置，以及扩展：系统健康 / 生成任务 / 存储与文件（D12 / D13 / D15 / D16）均已实现并提交推送。决策 D1–D16 见「已确认决策」；后续版本「模型资源页」尚未立项；2026-12-18 同步配置组新增「提示词模板」页，其实现与契约见 [prompt-template-catalog.md](../canvas/prompt-template-catalog.md)；2026-12-18 用户管理页审计根因修复及同类页面同步已由用户确认验收，并随 `f2958361` 提交推送，状态保持「已实现」）

## 目标

为 NoxreaOne（Leosa）提供面向平台管理员的后台控制台：集中查看平台运行状态与关键指标，管理用户与生成任务，查看存储用量与媒体产物，维护 `system_settings` 运行期配置，替代当前只能通过 `psql` 改库 + 重启的运维方式。

## 范围（已确认）

首期（已确认，D2）：概览、用户管理、系统设置。

- 管理入口与权限（已确认，D1）：`/admin` 路由、独立布局、仅 `role = admin` 可访问（前端路由门 + 后端 admin 鉴权双重校验）；账号菜单内仅管理员可见的「管理后台」入口（见「入口与路由」）。
- 只读概览：用户总数与新增、生成任务量与成功率（含 7 / 30 天趋势）、存储用量、系统健康摘要、能力分布、需要关注与最近任务（时间范围统计依赖首期迁移新增的 `generation_tasks (createdAt)` 索引，已确认，D10）。
- 用户管理：列表检索、分页筛选、详情查看、启用 / 禁用、吊销会话（`tokenVersion` 递增；后台不提供管理员重置密码，已确认，D8）、角色调整（`admin ↔ user`，已确认，D5）、按用户存储配额覆盖（已确认，D7）。
- 系统设置：`server/core/settings/registry.ts` 全部 63 个键的分组编辑与保存；保存后运行期热更新（免重启，已确认，D3；`storage.backend` 与 `storage.s3.*` 按既有规则仍重启生效，界面逐键标注）。
- 审计日志（已确认，D4）：新增 `admin_audit_logs` 表，首期所有管理员写操作（设置保存、启停、角色调整、配额覆盖、吊销会话）记录审计。
- 用户配额（已确认，D7）：在全局默认 `storage.quota.default_mb` 之外支持按用户覆盖（新增 `users.quota_bytes BIGINT NULL`，NULL = 跟随全局；语义见业务规则 10）。

首期条件项：无（既有 Spec 条款同步修订已确认并于 2026-12-17 完成，见 D11）。

扩展（2026-12-17 用户指示实现，D12；同日用户确认按 D13 修订展示范围）：系统健康页 `/admin/health`（只读，规则 11）。

- 复用 `/api/health/ready` 同一就绪读数（`readReadiness()`，口径权威见 [observability-baseline.md](observability-baseline.md) 规则 1「健康检查分层」）与进程内 / 只读运行快照；不依赖 `/metrics` 开关与 token。
- 展示顶部整体就绪状态与采集时间、15 秒自动刷新（默认开启、可关闭、页面隐藏暂停）及刷新失败保留上次快照的过期提示；核心就绪项（database / redis / storage，含探测延迟）与仅报告的 worker；任务与媒体队列深度及分解、媒体并发出闸与存储 GC 状态；进程与主机、PostgreSQL、Redis 的只读运行统计；存储启动探测与时钟偏差。
- 以参考项目 open-ai-canvas-main 的「系统性能」页（`/admin/settings/system-performance`）的自包含运行快照为方向；不照搬其业务域专属卡片与写操作。
- 原 D12 的静态「指标端点与告警口径」主卡片降级为底部次要接入说明，不展示当前部署不可达的公网抓取地址与不可执行的告警规则。

扩展（2026-12-17 用户指示实现、仅只读，D15）：生成任务页 `/admin/tasks`（规则 12）。

- 列表 / 筛选 / 搜索 / 分页、任务详情与按状态 / 失败分类统计；全部为只读查询，不提供取消 / 重试 / 删除等写操作（D15）。
- 新增只读接口 `GET /api/admin/tasks`、`GET /api/admin/tasks/summary`、`GET /api/admin/tasks/:id`；全部经 admin 鉴权，不写审计。
- 迁移把 `generation_tasks` 的 `(status)` 单列索引替换为 `(status, createdAt)` 复合索引（按 D10 评估结论落地），支撑按状态与时间倒序筛选。

扩展（2026-12-17 用户指示实现、仅只读，D16）：存储与文件页 `/admin/storage`（规则 13）。

- 只读观测对象存储用量、按用户用量排行、媒体产物（`media_renditions`）状态与近期失败记录、当前存储 / 回收策略摘要与 GC 运行状态。
- 新增只读接口 `GET /api/admin/storage`；全部经 admin 鉴权，不写审计，不提供任何维护写操作。
- 受控触发（如后台立即运行审计 / GC）与运行历史后续叠加；破坏性清理、存储后端迁移与对账继续通过 CLI 执行。

后续版本（尚未立项，入口不加入导航）：

- 模型资源页 `/admin/resources`：`server/resources/*.json`（模型 UI、供应商预设）只读展示。

## 非目标

- 不引入计费、充值、兑换码、推广、支付、公告、插件市场、MCP、电商 Agent、邮件服务、登录日志等参考项目（open-ai-canvas-main）中存在、但 NoxreaOne 当前没有对应业务域的功能。
- 不改变现有用户端（画布 / 项目 / 设置弹窗）的视觉与交互（唯一例外：账号菜单新增仅管理员可见的「管理后台」项）。
- 不改变 `model_providers` 按用户归属的现状（不做参考项目的平台共享渠道模型）。
- 不迁移 `system_settings` 现有存储结构，不调整注册表键名与校验规则（可为密钥字段与数值约束新增元数据，见「技术影响」）。
- 系统健康已按 D12 / D13 纳入；生成任务页已按 D15 纳入（只读，不提供任务取消 / 重试 / 删除）；存储与文件页已按 D16 纳入（只读观测，不提供立即运行审计 / GC、修改策略、删除对象或迁移后端等写操作，破坏性清理与迁移保持 CLI）；模型资源页尚未立项（见「范围·后续版本」）。系统健康页不提供清理缓存、调整并发上限等写操作，也不托管告警规则。
- 不建立独立 admin 设计系统或 token 防火墙（已确认，D9）：管理端沿用现有 shadcn neutral 组件与设计 token，仅通过独立路由组布局与导航做结构隔离。
- 不提供管理员在后台查看 / 设置用户密码或重置密码（已确认，D8）：后台仅可吊销会话；密码修改由用户本人在账号设置完成（校验旧密码）；忘记密码的恢复不在后台范围（运维离线处理）；面向用户的密码自助找回（已验证邮箱的一次性重置链接 / 验证码）另立 Spec，不属于本管理后台。

## 现状盘点（已验证事实）

- 数据模型（[prisma/schema.prisma](../../prisma/schema.prisma)）：`User` 已有 `role`（`String` 列，值域 `admin | user` 由应用层约定，首个注册用户自动为 admin）、`isActive`、`tokenVersion`、`lastLoginAt`；`GenerationTask` 有 `status`、`errorCode`、`retryCount`、`submissionState`、`nextPollAt` 等，索引仅 `(userId, createdAt)` 与 `(status)`（无全局 `createdAt` 索引）；`FileObject` 主键 `(userId, hash)`，记录每用户内容哈希对象的 `size`；`MediaRendition` 记录代理 / 雪碧图产物状态；无审计日志表。
- 鉴权（[server/http/middleware/auth.ts](../../server/http/middleware/auth.ts)、[server/core/auth/snapshot.ts](../../server/core/auth/snapshot.ts)）：`AuthUser` 只携带 `id`；Redis 鉴权快照只有 `tokenVersion` 与 `isActive`，**不含 `role`**。写路径变更账号状态后调用 `invalidateAuthSnapshot` 覆盖快照（`updateUser` 在 `isActive` 变更后调用，`change-password` 在递增 `tokenVersion` 后调用），吊销在下一请求即对所有实例生效；目前不存在管理端禁用 / 改角色的写路径。
- 公开用户与前端契约：`/api/auth/me` 与登录 / 注册响应经 `toPublicUser`（`server/crud/user.ts`）返回 `id / username / displayName / email / role / avatarKey / theme / language / isActive`（**含 `role`、`email`**）。但前端 `toUserInfo`（`web/src/entities/user/user-cookie.ts`）有意只保留 `id / username / avatarKey / theme / language`，源码注释明确 `email / role / displayName`「不得进入 store 与持久 cookie」，`UserInfo` 类型（`web/src/entities/user/types.ts`）同；客户端当前没有任何角色信息。
- 前端路由门（[web/src/proxy.ts](../../web/src/proxy.ts)）：`config.matcher` 为 `/`、`/login`、`/project/:path*`、`/canvas/:path*`，**不含 `/admin`**；只校验登录态，`backendVerdict` 把 `/api/auth/me` 的 200 一律视为有效、不读取 `role`；`WEB_AUTH_GATE_MODE` 默认 fail-open，后端不可达时放行页面（数据接口仍由 API 401 兜底）。
- 前端页面与账号菜单：页面路由为 `(app)/project`、`(app)/canvas/[projectId]`、`(auth)/login`，`/` 由 proxy 重定向到 `/project` 或 `/login`，另有 Route Handler `api/files/upload`。账号菜单为共享 `UserMenuPopover`（`features/auth`），条目由页面通过 `items` 注入：项目页右上角头像菜单为「账号设置」「语言」，画布页左上角 logo 菜单为项目操作（`projectMenuItems`）；底部固定「退出登录」。
- 系统设置（[server/core/settings/registry.ts](../../server/core/settings/registry.ts)）：共 63 个键，按前缀分为 `auth`(2)、`rate_limit`(8)、`network`(5)、`upload`(4)、`media`(13)、`worker`(9)、`http`(5)、`storage`(17)。启动时播种缺失键并读入**进程内不可变快照**，修改后需重启服务生效；`storage.backend` 与 `storage.s3.*` 重启生效、永不参与快照热刷新。注册表逐键独立校验，**没有密钥字段元数据**（`storage.s3.secret_access_key`、`storage.s3.access_key_id`、`network.outbound_proxy_url` 均为普通 `text()` / `httpUrlOrEmpty()`）；`backend = s3` 的必填键判定单一来源为 `missingS3Settings()`（`server/services/storage/service.ts`，键：`endpoint / bucket / region / access_key_id / secret_access_key`），目前只在存储初始化点调用。无管理界面、无写接口、无审计、无配置版本 / 更新人记录（`system_settings` 只有 `createdAt` / `updatedAt`）（[specs/platform/system-settings-db.md](system-settings-db.md) 原计划即为后续预留）。
- 设置热更新的消费方（已验证事实）：服务端 `getSetting()` 调用 70 处（不含注册表自身与测试），绝大多数在调用时读取，快照替换后在下一请求 / 调用即取新值。启动 / 首次创建时读取且之后不再读取的消费方：`worker.max_concurrency`（`server/services/worker/worker.ts` 创建 Worker 时）、`media.rendition_worker_concurrency`（`server/services/worker/media-render-worker.ts` 启动时）、`media.ffmpeg_heavy_max_concurrency` / `media.ffmpeg_light_max_concurrency` / `media.sharp_max_concurrency`（`server/services/storage/media-pool.ts` 懒创建 `BoundedGate`，容量 `maxConcurrent` 为 `private readonly`，创建时固定）、`storage.gc_interval_seconds` 与 `storage.gc_startup_delay_seconds`（`server/services/storage/gc.ts` `startStorageGc` 的 `setInterval` 与首跑延迟）、`worker.zombie_scan_interval_seconds`（`server/services/worker/reconcile.ts` `startReconcileSweep` 的 `setInterval`；同键在每次清扫中也按调用时读取）。`worker.drain_timeout_seconds` 在关停时读取；`server/core/settings/index.ts` 的快照当前为一次性 `Object.freeze` 的模块级变量，无刷新入口；`media-render-sweeper.ts` 的 60s / 1h 周期为代码常量，不受设置影响。
- 可观测性：`GET /api/health/live` 无条件 200；`GET /api/health/ready` 返回 `status` 与 `checks{database, redis, worker, queueDepth, mediaWorker, mediaQueueDepth, storage}`，就绪判定仅 `database && redis && storage`（两个 worker 与两个队列深度只报告、不参与判定）；`GET /metrics` 默认 404，`METRICS_ENABLED=true` 时要求 `Authorization: Bearer <METRICS_TOKEN>`（开启但 token 为空则启动失败）。已导出指标含 `queue_depth`、`worker_up`、`media_rendition_queue_depth`、`media_rendition_worker_up`、`storage_probe_ok`、`storage_probe_clock_skew_seconds`、`storage_gc_runs_total`、`storage_gc_reclaimed_bytes_total`、`http_requests_total` 等；默认进程指标（`collectDefaultMetrics`）已包含 `process_start_time_seconds` 与 `process_resident_memory_bytes`（[observability-baseline.md](observability-baseline.md) 规则 3.6），无需新增指标。
- 存储配额（[server/services/storage/quota.ts](../../server/services/storage/quota.ts)）：仅全局默认 `storage.quota.default_mb`（0 = 不限量），无按用户覆盖；[storage-user-quota.md](../storage/storage-user-quota.md) 规则 2「配额值承载（已确认决策 2）」预留了 `users.quota_bytes BIGINT NULL`（NULL = 跟随全局，`COALESCE(user, global)`）形状并注明「实现与写入口随管理端阶段交付」，当前未迁移该列。
- 密码与凭证（[server/services/user/change-password.ts](../../server/services/user/change-password.ts)、[server/http/routes/auth.ts](../../server/http/routes/auth.ts)）：密码以 bcrypt 哈希存储；用户改密只能经账号设置（校验旧密码）完成，改密后递增 `tokenVersion` 并经 `invalidateAuthSnapshot` 使旧令牌立即失效；不存在任何密码重置 / 找回接口或脚本；`User.emailVerifiedAt` 字段存在但邮箱验证流程尚未落地（schema 注释：email「不用于登录或找回密码」）。
- 维护命令：`npm run storage:provider-check` / `storage:audit` / `storage:gc` / `storage:migrate` / `storage:purge-legacy-*`。
- 模型资源：`server/resources/model-ui.json`、`provider-presets.json`（4 个预设：Exellome / APIMart / Agnes / FHL），按文件修改时间热更新。提示词模板与功能提示词已改为 PostgreSQL 存储（迁移播种，见 [prompt-template-catalog.md](../canvas/prompt-template-catalog.md) 规则 1「数据模型、迁移播种与内置保护」），不属于模型资源页。
- 服务端现有路由（`server/http/routes/`）中没有任何 `/api/admin/*` 接口。
- 网关（[nginx.conf](../../nginx.conf)）：只按 `/api/` 与 `/` 分流到 api / web，`location /` 覆盖 `/admin`，`location /api/` 覆盖 `/api/admin/*`；后台不涉及网关改动。
- 前端技术栈：Next.js 16 + React 19 + Tailwind CSS 4 + shadcn（radix-vega / neutral，`web/components.json`），根布局挂载 `CachedUserProvider`、`AppProviders`、`I18nProvider`，`(app)/layout.tsx` 负责会话恢复与语言同步。

## 参考项目对照（open-ai-canvas-main）

可借鉴：

- 管理后台与创作工作台分离：独立侧栏壳（分组导航 + 返回创作台）、页头显示「分组 / 当前页面」。
- 三种页面骨架：列表（页头 + 工具栏 + 表格 + 分页）、设置（页头 + 命令条 + 分组卡）、概览（页头 + 指标 + 图表/关注区）。
- 密度与视觉基线：中性黑白台阶、控件 32px / 表头 36px / 数据行 40px、侧栏 224px / 64px、6–8px 圆角、1px 发丝线、亮暗主题、120ms 颜色过渡。
- 设置页按业务域分组而非一张长表单；暂存草稿、待保存计数、撤销、明确「重启生效 / 立即生效」提示。

不照搬：

- 计费 / 积分 / 支付 / 兑换码 / 推广 / 公告 / 邮件 / 插件 / MCP / 电商等业务域（本项目无对应模块）。
- 平台共享「渠道与模型」网关（本项目的模型供应商按用户配置，`ModelProvider.userId`）。
- 参考项目的 Ant Design 与独立 token 防火墙；本项目前端已统一 shadcn neutral，管理端沿用 shadcn 组件与现有 token，仅通过独立布局与导航隔离（已确认，D9）。

## 入口与路由（已确认，2026-12-17 用户确认，决策 D1）

- 路由形态：同域路径 `/admin`（独立路由组 `(admin)` 与独立布局），不设子域名。理由：网关零改动、登录 cookie 同源、直接复用根布局 Provider 与 shadcn 组件；子域名需额外 server 块、cookie 域与 Origin / CSRF 配置，收益仅是形式上的视觉分离。
- 可见入口：账号菜单（项目页头像、画布页 logo 同用 `UserMenuPopover`）在「退出登录」上方新增「管理后台」项，仅 `role === "admin"` 时渲染；点击进入 `/admin`（同标签页）。直接访问 `/admin` 对管理员始终可用（可收藏）。
- 客户端角色来源：`role` 只进入内存会话态（来自 `/api/auth/me`、登录、注册响应），**不写入用户缓存 cookie（`USER_COOKIE`）**；它仅用于入口可见性的 UX 提示，不是安全依据，所有管理接口仍由后端鉴权。已确认按此调整 `user-cookie.ts` 现有「role 不得进入 store」的规则。
- 路由门：`proxy.ts` 的 `matcher` 增加 `/admin/:path*`；已在 `backendVerdict` 的 `/api/auth/me` 实测响应中读取 `user.role`，非 admin 重定向 `/project`；未登录沿用现有跳 `/login`。后端不可达时沿用 `WEB_AUTH_GATE_MODE` 现有策略，页面内管理接口各自以 401 / 403 兜底。
- 登录后的默认落点保持 `/project` 不变（不按角色改写登录跳转）；后台内「返回创作台」固定指向 `/project`。

## 信息架构（原型 7 个入口 + 提示词模板页，均位于 `/admin` 之下）

| 阶段 | 分组 | 入口 | 原型路径 | 数据来源（现状 / 待建） |
| --- | --- | --- | --- | --- |
| 首期 | 运营 | 概览 | `/admin` | 新增聚合查询：用户数 / 新增、任务量 / 成功率 / 按日趋势、存储用量、就绪检查摘要、最近任务 |
| 扩展（D12 / D13 修订） | 运营 | 系统健康 | `/admin/health` | 新增并扩展 `/api/admin/health`：复用 `readReadiness()` 就绪检查（observability-baseline 规则 1）与进程内 / 只读运行快照（进程与主机、PostgreSQL、Redis、队列分解与媒体池、GC、存储启动探测）；不依赖 `/metrics` 开关与 token；只读 |
| 首期 | 资源 | 用户管理 | `/admin/users` | `users`、`canvas_projects`、`generation_tasks`、`file_objects` 聚合；写操作：启停、角色调整、配额覆盖、吊销会话（全部写审计；不提供密码重置，D8） |
| 扩展（D15） | 资源 | 生成任务 | `/admin/tasks` | 新增只读接口 `GET /api/admin/tasks`（列表 / 筛选 / 分页）、`GET /api/admin/tasks/summary`（状态与失败分类统计）、`GET /api/admin/tasks/:id`（详情）；仅只读，无写操作 |
| 扩展（D16） | 资源 | 存储与文件 | `/admin/storage` | 新增只读接口 `GET /api/admin/storage`：`file_objects` 聚合与 Top 用户用量、`media_renditions` 状态统计与近期失败、运行后端与本地磁盘、GC 状态与存储 / 回收策略摘要；仅只读，无写操作 |
| 首期 | 配置 | 系统设置 | `/admin/settings` | 63 个注册表键的分组读写（新增 admin 读写接口 + 跨项校验；保存即热更新、重启生效键逐键标注；写审计） |
| 2026-12-18 新增 | 配置 | 提示词模板 | `/admin/prompt-templates` | 画布模板、全局分组与功能提示词正文管理（PostgreSQL 存储；写审计；契约见 [prompt-template-catalog.md](../canvas/prompt-template-catalog.md)） |
| 后续 | 配置 | 模型资源 | `/admin/resources` | `server/resources/*.json` 只读摘要（仅模型 UI 与供应商预设） |

首期导航包含「概览 / 用户管理 / 系统设置」三个入口；系统健康于 2026-12-17 按 D12 实现并加入运营组导航（展示范围按 D13 调整）；生成任务页按 D15 实现并加入资源组导航（位于用户管理之后）；存储与文件页按 D16 实现并加入资源组导航（位于生成任务之后）；提示词模板页于 2026-12-18 加入配置组导航（位于系统设置之后，详见 [prompt-template-catalog.md](../canvas/prompt-template-catalog.md)）；模型资源入口在对应版本实现后再加入导航。原型 7 页保留作为后续页面设计参考。

## 业务规则（已确认）

1. 访问控制：`/api/admin/*` 在登录校验之外必须要求 `role = admin`，否则 403（未登录 401）；`/admin` 页面仅登录且 admin 可进入，非 admin 重定向 `/project`；前端门只做体验兜底，安全边界在后端（`role` 由 admin 鉴权逐次查库读取，已确认，D6）。
2. 账号启停：禁用后该用户已签发令牌在下一个请求即失效（复用 `updateUser` 对 `isActive` 的写入与 `invalidateAuthSnapshot`）；启用后恢复登录；启停不删除用户数据。
3. 管理员保护（已确认，D5）：最后一个启用状态的管理员（`role = admin AND isActive = true`）不得被禁用或降级；判定与写入在同一事务内并对管理员集合加锁，防止并发降级 / 禁用绕过；管理员不得禁用或降级自己。
4. 角色变更（已确认，D5、D6）：仅允许 `admin ↔ user`；角色变更后权限在下一请求生效（`role` 由 admin 鉴权逐次查库读取，无需失效鉴权快照）。前端入口可见性仅作体验提示，不承担安全边界。
5. 吊销会话与凭证边界（已确认，D8）：对目标用户 `tokenVersion + 1`，该用户全部已签发令牌立即失效；重复吊销仅再次递增，无其他副作用。后台不提供用户密码的查看、设置或重置：密码修改只能由用户本人在账号设置完成（校验旧密码后写入，既有 `changePassword` 路径）；吊销会话不等于重设密码，用户可用原密码重新登录以建立新会话。
6. 系统设置保存与生效（已确认，D3；快照刷新机制的唯一权威定义在 [system-settings-db.md](system-settings-db.md) 规则 8「设置快照刷新机制」）：
   - 保存：仅提交发生变更的键；逐键按注册表校验，`storage.backend = s3` 时复用 `missingS3Settings()` 做跨项必填校验并在错误中指出缺失键名；密钥字段读取向 admin 返回原值（另见「权限与安全」），界面默认掩码展示并可切换明文；密钥键提交空串视为未提交、保持原值，不支持经后台把 secret 显式清空（S3 后端下本就不允许为空）；保存与审计在同一事务内提交。
   - 生效方式逐键区分（以注册表生效方式元数据为单一来源）：`storage.backend` 与 `storage.s3.*`（共 8 个键）依既有 [storage-s3-backend.md](../storage/storage-s3-backend.md) 规则 1「后端选择（system_settings，重启生效）」永不参与热刷新，仍重启生效；`storage.gc_startup_delay_seconds` 仅启动首跑延迟有意义，同列重启生效；其余 54 个键保存后热更新生效，无需重启。
   - 热更新传播：保存事务提交后发布刷新通知（Redis Pub/Sub，消息只作通知、不含配置值），各实例收到通知后回库全量重读、按注册表校验并原子替换进程内快照，`getSetting()` 同步接口不变；另有低频对账兜底（比对库中最新 `updatedAt`）覆盖 Pub/Sub 断线 / 丢消息与应用外直接改库。
   - 界面：设置页逐键标注「热更新生效 / 重启生效」；保存包含重启生效键时明确提示「需重启全部后端实例」，其余保存成功提示「已保存并同步至全部实例」。
   - 刷新校验失败（库中值非法）：保留上次有效快照并记录错误日志，不使进程崩溃；启动时「库中值非法启动失败」语义不变。
7. 写操作确认与不自动重试：禁用用户、吊销会话、修改 `storage.backend` 需二次确认；前端不自动重试任何管理写请求，失败后须重新拉取服务端状态再允许再次操作；服务端写接口按目标状态语义设计（避免部分成功语义）。
8. 审计（已确认，D4）：新增 `admin_audit_logs` 表；所有管理员写操作（设置保存、启停、角色、配额、吊销会话）记录操作者、动作、目标、变更前后值摘要（密钥脱敏）、IP、时间；审计写入与业务写入同事务，审计失败则业务失败。提示词模板管理的审计动作与目标类型：`prompt_template.create` / `prompt_template.update` / `prompt_template.reorder` / `prompt_template.delete`（`targetType = prompt_template`）、`prompt_template_group.create` / `prompt_template_group.update` / `prompt_template_group.delete`（`targetType = prompt_template_group`）、`prompt_feature_prompt.update`（`targetType = prompt_feature_prompt`）；快照内容与事务规则见 [prompt-template-catalog.md](../canvas/prompt-template-catalog.md) 规则 7「管理接口、校验与审计」。
9. 只读边界：生成任务（D15）、存储与文件（D16）、模型资源、健康页均为只读；任务页不提供取消 / 重试 / 删除（D15 已确认仅只读）；存储页仅展示观测与策略摘要，不提供任何维护写入口，存储维护与后端迁移仍走 CLI（D16 已确认）。
10. 用户配额覆盖（已确认，D7）：在全局默认 `storage.quota.default_mb` 之外，用户管理可对单个用户设置专属存储配额：
    - 生效值：`users.quota_bytes` 非 NULL 时取该值，NULL 时跟随全局默认（`storage.quota.default_mb × 1024 × 1024`，沿用 [storage-user-quota.md](../storage/storage-user-quota.md) 规则 2「配额值承载（已确认决策 2）」的 `COALESCE(user, global)` 形状）。覆盖值以 MB 编辑、换算为字节存入 `quota_bytes`（整数 ≥ 0，上限同全局默认的配额上限换算）；`0` = 不限量（沿用全局哨兵语义）。
    - 判定与可见性：`server/services/storage/quota.ts` 的配额值按用户级联，上传（直传 ticket / complete、中转）、生成 / 编辑提交门槛与 `/api/auth/me` 的 storage 摘要三处同源使用该用户的有效配额；写入后下一请求即生效（全局默认随 D3 热更新生效）；降低配额只封增量，不删数据、不踢会话、不影响既有内容读取（超限语义沿用 [storage-user-quota.md](../storage/storage-user-quota.md) 规则 4「超限语义与并发立场」）。
    - 管理界面：用户详情显示生效配额（专属值或「跟随全局」）及用量，可设置或清除覆盖（清除即恢复跟随全局）；写入与审计同事务（D4、规则 8）。
11. 系统健康页（D12，展示范围按 D13 修订；只读）：
    - 数据来源与边界：`GET /api/admin/health`（admin 鉴权同规则 1）返回请求时运行快照；复用 `readReadiness()`（阈值与致命项定义以 [observability-baseline.md](observability-baseline.md) 规则 1「健康检查分层」为唯一权威，本页不重复判定），并补充只读运行统计；不依赖 `METRICS_ENABLED` / `METRICS_TOKEN`，不提供任何写操作。附加统计单项超时或失败只使对应字段不可用，不影响就绪结论与接口整体返回；不得回显连接串、密码、Token、S3 凭据、桶名或端点。
    - 就绪与检查：核心致命项数据库 / Redis / 存储全部通过为就绪；`worker` / `mediaWorker` 仅报告、不参与就绪判定，离线不改变就绪结论；`queueDepth` / `mediaQueueDepth` 为 `null` 时显示不可读取（`—`），不以 0 代替；展示数据库 / Redis 探测延迟（与就绪检查同一次探测内记录，`/api/health/ready` 外部响应契约不变），区分失败与慢但成功。
    - 快照刷新与过期：顶部展示整体就绪状态、采集时间（`generatedAt`）、手动「重新检查」与自动刷新开关；自动刷新默认开启、间隔 15 秒、可关闭，页面不可见时暂停；请求单飞并丢弃过期响应；已有数据时刷新失败保留上次快照并提示「快照已过期」及重试入口，首次加载失败展示错误态与重试。
    - 进程与主机：展示实例标识（hostname、PID）、Node.js 版本、运行时长与启动时间；进程内存（RSS、Node 堆已用 / 总量、external）与主机内存总量 / 可用（宿主视角）；CPU 核数与进程 CPU 占用；平台支持时展示负载均值，不支持（如 Windows）显示不可用；local 存储后端展示数据目录所在磁盘容量与用量，s3 后端不展示本地磁盘；多实例部署下明确标注进程、主机、Worker、媒体池与 GC 最近运行属于「处理本次请求的实例」视角。容器内主机内存与负载为宿主视角，不宣称为容器配额；构建版本 / commit 在部署提供可靠元数据前不展示、不伪造。
    - PostgreSQL：展示连接状态与探测延迟、PostgreSQL 版本、数据库大小、连接数与状态分布（`pg_stat_activity` 全库口径，含其他实例）、本实例连接池上限（`databasePoolMax()`，不与全库连接数合并计算占用率）、事务 / 回滚 / 死锁计数（`pg_stat_database` 累计口径）；读取失败或权限不足时逐项显示不可用而非 0。
    - Redis：当前 Redis 为启动必需依赖、无本地降级模式，只展示已连接 / 连接异常与 PING 延迟；已连接时展示版本、运行时间、内存（已用 / 峰值 / 上限 / 淘汰策略）、客户端连接数与阻塞数、key 数、ops/s、命中率、过期与淘汰 key 数（只读 `INFO`）；`INFO` 受限或失败时相关字段显示不可用，不影响就绪判定。
    - 后台处理：任务队列与媒体队列展示 waiting / active / delayed / failed / completed 分解与对应 worker 在线状态（Redis 不可达时计数显示不可读取）；媒体并发出闸 `ffmpeg_heavy` / `ffmpeg_light` / `sharp` 展示 active / capacity 与 pending，并展示 `media_busy_rejected_total` 进程内累计拒绝次数；存储 GC 展示累计运行次数（`ok / partial / failed`）与累计回收字节数（已有 `storage_gc_runs_total` / `storage_gc_reclaimed_bytes_total`），最近一次运行时间与结果由进程内记录，重启后显示未知。
    - 存储启动探测：沿用 `storage_probe_ok` 能力标签（`addressing` / `response_overrides` / `browser_cors`）与 `storage_probe_clock_skew_seconds`；当前后端未写入探测数据时显示不可用而非 0。
    - 外部监控说明：`/metrics` 接入说明降级为页面底部次要 / 折叠说明，只说明 `/metrics` 默认关闭、启用需 `METRICS_ENABLED=true` 与 Bearer Token `METRICS_TOKEN`、抓取应在受控网络内访问后端服务容器 `/metrics`；不展示当前部署不可达的公网地址，不在页面展示静态告警规则（告警口径保留在可观测性文档）；页面读数不经过 `/metrics`。
12. 生成任务只读页（D15，只读）：
    - 页面与导航：`/admin/tasks` 加入「资源」组导航（`NAV_GROUPS` 为侧栏与面包屑单一来源，面包屑「资源 / 生成任务」）；页面只读，不提供取消 / 重试 / 删除等任何写入口，不调用任务队列或 SSE。
    - 枚举与派生口径：状态取自 `@leosa/shared` `TASK_STATUSES`（`pending / processing / completed / failed / cancelled`）；类型 `image / video / llm`；重试次数展示 `retryCount`（不虚构「最大重试次数」等 schema 外字段）；`startedAt` 为最近一轮认领时间（轮询预算耗尽重入队为 `pending` 时清空），本轮耗时 = `completedAt - startedAt`（两者均存在时，否则显示 `—`）。
    - 时间范围：`range = all | today | 7 | 30`，按 `createdAt` 及 UTC 自然日窗口（与概览一致：`today` 为 UTC 今日 00:00 起；`7` / `30` 为含今日的最近 7 / 30 个 UTC 日；`all` 不设下界）。
    - 列表与筛选：`GET /api/admin/tasks`，服务端分页与筛选；查询参数 `page`（≥1，默认 1）、`pageSize`（1–100，默认 20）、`search`（去首尾空白，≤100 字符）、`status`、`type`、`range`；搜索不区分大小写匹配任务 ID、提示词、模型、用户 `username` / `displayName`；排序固定 `createdAt DESC, id DESC`；列表项只返回摘要 `id、username、type、model、status、retryCount、promptPreview（空白折叠并截断为最多 120 字符 + …）、createdAt、startedAt、completedAt`，不返回提示词全文、`config`、参考素材与结果。
    - 状态统计：`GET /api/admin/tasks/summary`，参数 `search`、`type`、`range`（不含 `status`，状态分布不随单状态筛选归零）；返回 `generatedAt`、`total`、`byStatus`（五种状态计数，缺省 0）与 `failureCodes`（仅 `status = failed` 的任务按 `errorCode` 聚合，`null` 表示未分类，按 count 降序、code 升序、null 在后，最多 10 项）；分页与 `status` 不影响统计。失败分类在界面展示管理后台本地化短标签（`admin.tasks.failure.<去掉 generation. 前缀后的 code>`，例如「提交结果不确定」），未收录或非 `generation.` 命名空间的码回退原始 code；已收录码的标签提供 Tooltip 显示原始 code，未分类直接显示「未分类」。列表与统计共用同一筛选条件构造器，避免口径漂移。
    - 详情：`GET /api/admin/tasks/:id`（`:id` 去空白后 1–128 字符，否则 422；不存在返回 404 `admin.task_not_found`）；返回只读快照 `id、username、displayName、nodeId、type、model、protocol、prompt、config（解析后对象）、refImages / refAudios / refVideos（解析后 key 数组）、resultUrls（存储 key 数组，不签发访问 URL）、resultText、status、error、errorCode、retryCount、upstreamMode、upstreamTaskId、nextPollAt、asyncPollRoundAttempts、startedAt、completedAt、createdAt、updatedAt`；`upstreamMode` 为查询时派生字段（不落库）：`upstreamTaskId` 非空 → `async`（上游已受理异步任务，含终态与重入队等待）；否则 `status = completed` → `sync`（同步返回）；其余 → `unknown`（未提交、同步等待或未进入异步受理即失败 / 取消，无法判定）；`asyncPollRoundAttempts` 取库中当轮轮询计数（重入队时归零，不代表任务累计轮询次数）；不返回用户 email、密码哈希等账号字段，不返回任何供应商密钥；内部提交闸门 `submissionState` 不返回（提交后恒为 `in_flight`，不代表任务当前状态）。
    - 详情展示：失败任务显示失败分类（已知 `generation.` 码显示本地化短标签并以弱化等宽字样保留原始 `errorCode` 供核对，未知码回退原文，空值显示未分类；存在 `error.${errorCode}` 翻译时另显示本地化说明）与 `error` 原文；提示词与配置 JSON 使用保留空白、可滚动的只读代码块；参考素材与结果按 key 原文列出，无结果时按状态给出空态文案；任务状态仅在抽屉标题旁以任务状态徽章展示，概览不重复展示状态；概览字段含上游调用方式（同步返回 / 异步轮询 / 未确定）、创建 / 本轮开始 / 完成 / 更新时间、本轮耗时、上游任务 ID、重试次数、本轮异步轮询次数与下次轮询时间；本轮异步轮询次数仅异步轮询展示数值、其余显示 `—`；下次轮询时间仅在异步轮询且 `status = processing` 时展示，其余显示 `—`（`nextPollAt` 在终态写入与重入队 `pending` 时均清空，界面仍按状态门控以兼容历史数据）。
    - 页面交互：筛选区含搜索（300ms 防抖）、状态、类型、时间范围与重置；分页与每页条数（10 / 20 / 50）同用户管理页；行点击或「查看」打开右侧详情抽屉（最大宽 560px、窄屏 94vw，切换任务重新挂载清理局部状态）；加载 / 空 / 错误 / 刷新失败态同用户管理页（保留旧数据时提示错误并可重试）；列表与统计均可手动刷新。
    - 索引与性能：新增迁移将 `generation_tasks` 的 `(status)` 单列索引替换为 `(status, createdAt)` 复合索引（`(status)` 是复合索引最左前缀故冗余），支撑按状态 + 时间倒序筛选；默认时间倒序与时间范围走既有 `(createdAt)` 索引；不改表字段与数据。`search` 的 `ILIKE %…%` 对提示词 / 模型为非索引扫描，仅用于低频管理员查询，不引入 `pg_trgm` 扩展。
    - 权限与边界：全部 `/api/admin/tasks*` 接口走 `requireAdmin`（规则 1）；只读不写审计；不修改任务状态机、队列、SSE 与用户侧路由。`prompt`、`config`、`error`、结果 key 视为管理员可见诊断数据原样返回，但不得包含账号凭证。
13. 存储与文件只读页（D16，只读）：
    - 页面与导航：`/admin/storage` 加入「资源」组导航（位于生成任务之后；`NAV_GROUPS` 为侧栏与面包屑单一来源，面包屑「资源 / 存储与文件」）；页面只读，不提供立即运行审计 / GC、修改策略、删除对象、迁移后端等任何写入口，不调用维护脚本、队列或存储写路径。
    - 快照接口：新增 `GET /api/admin/storage`（admin 鉴权同规则 1，无查询参数，只读不写审计），返回请求时只读快照 `generatedAt` 与下列字段；附加运行态（磁盘读取、GC 最近运行、进程内指标）单项失败只使对应字段为 `null` / 缺省值，不影响其他 SQL 聚合结果；不新增表、索引或迁移。
    - 用量与后端：`totals { usedBytes, fileCount }` 来自 `file_objects` 的 `SUM(size)` / `COUNT(*)`（与配额同源计费口径）；`backend` 取 `storageRuntimeInfo()` 当前运行后端（`local | s3 | null`，未初始化时为 `null`）；`disk` 仅当运行后端为 `local` 且 `fs.statfs` 成功时返回 `{ totalBytes, usedBytes, availableBytes, usagePercent }`，s3 或读取失败时为 `null`，不得伪造容量；`readRuntimeSnapshot()` 读取进程内 GC 累计指标。
    - 按用户用量排行：`topUsers` 最多 8 项，按用户聚合 `file_objects` 的 `SUM(size)` 与文件数，按 `usedBytes` 降序、`userId` 升序排序；每项仅返回 `userId、username、displayName、usedBytes、fileCount`，不返回 email、密码哈希或其他账号字段；无存储记录的用户不进入排行。
    - 媒体产物状态：`renditions.byStatus { pending, running, ready, failed }` 与 `total` 来自 `media_renditions` 按 `status` 计数（缺省 0）；`renditions.failedRecent` 为 `status = failed` 的记录按 `updatedAt DESC, id DESC` 排序最多 8 条，字段仅 `id、sourceKey、kind、errorCode、attempts、updatedAt`，不签发访问 URL、不探测存储、不返回 `recipeParams` / `metadata` 等大字段；失败错误码在界面使用管理后台本地化短标签（`admin.storage.rendition.error.<code>`，如「渲染超时」），未收录码回退原始 code 并保留等宽样式，空值显示「—」；近期失败列表仅展示失败记录，不提供重试 / 删除入口。
    - 策略与 GC：`policy` 读取当前设置快照，包含已保存配置 `backend`（`storage.backend`）、`upstreamRefDelivery`（`storage.upstream_ref_delivery`）、`defaultQuotaMb`（`storage.quota.default_mb`，0 表示不限量）、`gcDryRun`、`gcGraceHours`、`gcIntervalSeconds`、`gcStartupDelaySeconds`、`gcBatchSize`、`derivedTtlHours`、`stagingMaxAgeHours`；`gc` 返回 `lastRunAt / lastResult`（`getStorageGcLastRun()`，进程内记录、重启后为 `null`）与累计 `runsOk / runsPartial / runsFailed / reclaimedBytes`（`readRuntimeSnapshot()`，本实例进程内累计）。`storage.backend` 为重启生效键：当运行后端（非 `null`）与已保存配置不一致时，界面明确提示配置需重启生效。
    - 页面呈现：四张 KPI（对象存储用量、文件对象、媒体产物已就绪、回收状态）；对象存储用量展示本地磁盘容量 / 使用率（仅 local 且有磁盘数据时）或后端不可用说明；回收状态展示 GC 试运行 / 正常执行、上次运行时间与结果、本实例累计运行与回收字节。中部两栏为「按用户用量排行」（含相对占比条与「全部用户」链接）与「媒体产物状态」（四段分布条、图例计数、近期失败记录表，长 `sourceKey` 截断并以 Tooltip 展示完整 key）；底部为「存储与回收策略」（只读字段网格与跳转 `/admin/settings?tab=storage`）与「维护命令（CLI）」说明卡片（仅展示 `storage:audit` / `storage:gc` / `storage:provider-check` / `storage:migrate` 命令与只读说明，不提供执行按钮）。
    - 页面交互：手动刷新（请求单飞，刷新中禁用按钮）；首次加载骨架、首次失败错误态与重试、空态（无文件对象 / 无失败记录）完整；已有数据时刷新失败保留上次快照并提示错误与快照时间，可重试；快照时间展示 `generatedAt`（管理端统一 `YYYY-MM-DD HH:mm`）。页面不自动轮询。
    - 权限与边界：全部请求经 `requireAdmin`；不得返回 S3 凭据、桶名、端点、连接串、Redis 密码、`METRICS_TOKEN` 或用户凭证；`sourceKey` 为存储 key（管理员可见诊断数据），不拼装访问 URL，不读取对象内容；不写审计、不改设置、不触发 GC 或迁移。

## 权限与安全（已确认）

- 后端 admin 鉴权（已确认，D6）：所有 `/api/admin/*` 在会话校验外要求 `role = admin`；`role` 由 admin 鉴权中间件逐次查库读取（`users.role`），禁用 / 降级后的权限变更在下一个请求生效；不修改 Redis 鉴权快照结构，也不改变既有登录鉴权中间件对普通路由的读取路径。数据库不可达时返回 5xx，不降级放行。
- 前端 `/admin` 路由门：未登录跳 `/login`，非 admin 跳回 `/project`；页面本身不承担安全边界。
- 密钥类设置：注册表需新增密钥元数据（例如 `secret: true`）作为单一来源，至少覆盖 `storage.s3.secret_access_key`、`storage.s3.access_key_id` 与 `network.outbound_proxy_url`（可能含代理凭据）；读取接口仅对 admin 鉴权返回密钥原值（响应 `Cache-Control: no-store`），设置页输入框默认掩码展示、由管理员点击显示按钮切换明文；审计、服务日志与错误信息中不得出现明文；保存时未提交（空串）的密钥键保持原值。
- 写操作（设置保存、用户启停 / 角色 / 配额 / 吊销会话）必须写入 `admin_audit_logs`（已确认，D4），前端不自动重试；设置页逐键标注「热更新生效 / 重启生效」，含重启生效键的保存需明确提示重启全部实例。
- 破坏性操作（禁用用户、吊销会话、修改存储后端）需二次确认。
- 凭证边界（已确认，D8）：`/api/admin/*` 与后台界面不读取、不回显、不传输任何用户账号密码哈希或明文，也不提供管理员重置密码接口；用户管理对账号凭证的唯一操作是吊销会话。忘记密码的恢复不在后台范围（运维离线处理）；面向用户的密码自助找回另立 Spec。
- 系统健康只读统计不得包含数据库连接串、Redis 连接串 / 密码、`METRICS_TOKEN`、S3 凭据、桶名或端点地址。
- 生成任务只读接口：仅返回任务与展示所需的用户 `username / displayName`，不返回用户 id、email、密码哈希或其他账号凭证；不签发结果文件访问 URL（`resultUrls` 仅返回库中存储 key）；不返回供应商密钥。
- 存储与文件只读接口：仅返回展示所需的用户 `id / username / displayName` 与存储 key，不返回用户 email、密码哈希、S3 凭据、桶名、端点地址、连接串或 `METRICS_TOKEN`；不签发访问 URL，不探测对象存储。
- 写操作边界（D16）：存储与文件页无任何写接口；策略修改必须经系统设置页（写审计、按注册表校验），破坏性清理与迁移只能通过 CLI 执行。

## 技术影响（已确认）

- 首期（概览 / 用户管理 / 系统设置）涉及：
  - 数据库与迁移：新增 `admin_audit_logs` 表与迁移（已确认，D4；字段：`id`、`operatorId`、`action`、`targetType`、`targetId`、`before` / `after` 摘要（jsonb，密钥脱敏）、`ip`、`createdAt`，按 `createdAt` 与 `(targetType, targetId)` 建索引）；用户配额覆盖（已确认，D7）：迁移新增 `users.quota_bytes BIGINT NULL` 列（既有契约预留形状，[storage-user-quota.md](../storage/storage-user-quota.md) 规则 2「配额值承载（已确认决策 2）」）；`generation_tasks` 现无全局 `(createdAt)` 索引，首期迁移新增 `(createdAt)` 索引（已确认，D10；普通 btree 索引即可支持 `ORDER BY createdAt DESC` 与按时间范围过滤；后续任务列表按状态筛选所需的 `(status, createdAt)` 索引不在首期迁移范围，随后续版本任务列表再定）。
  - 服务端：新增 `/api/admin/*` 路由组与 admin 鉴权中间件（`role` 逐次查库读取，已确认，D6：仅 `/api/admin/*` 在登录校验后按 `AuthUser.id` 再查一次 `users.role`，不改动 Redis 鉴权快照与普通路由的鉴权中间件）；新增概览聚合查询（用户数 / 新增、任务量与成功率 / 按日趋势、存储用量、就绪检查摘要、最近任务）；用户管理接口复用 `updateUser`（`server/services/user/update-profile.ts`）以触发 `invalidateAuthSnapshot`，吊销会话递增 `tokenVersion` 并失效快照，角色调整复用同一写路径并遵守规则 3、4 的事务与锁（逐次查库下无需失效鉴权快照）；用户配额覆盖改为按用户级联读取（`server/services/storage/quota.ts` 的配额值单点接收 `userId`，取 `COALESCE(users.quota_bytes, 全局)`），上传 / 生成 / 编辑 / `/api/auth/me` storage 摘要三处同源，新增用户配额写接口（设置 / 清除覆盖）并写审计；新增审计写入服务（与业务写入同事务，密钥脱敏）；新增管理员设置读写服务，复用注册表校验与 `missingS3Settings()`（`server/services/storage/service.ts`），密钥元数据、生效方式元数据（热更新 / 重启生效）与数值约束元数据加在注册表作为单一来源；列表接口分页与筛选服务端执行，用户用量按 `file_objects` 主键 `(userId, hash)` 的 `userId` 前缀分组聚合。
  - 设置热更新（已确认，D3；快照刷新机制的唯一权威定义在 [system-settings-db.md](system-settings-db.md) 规则 8「设置快照刷新机制」，本 Spec 只引用不复制）：
    - 消费方适配（启动期读取的键，见「现状盘点」）：`worker.max_concurrency` 与 `media.rendition_worker_concurrency` 需在运行期调整 Worker 并发（BullMQ Worker 提供 `concurrency` setter，已核实类型声明与实现均为更新实例字段；扩容是否在下一个调度周期立即拉取更多任务需实测，若不足则重建 Worker 且不得丢弃在途任务）；`media.ffmpeg_heavy_max_concurrency` / `media.ffmpeg_light_max_concurrency` / `media.sharp_max_concurrency` 需支持 `BoundedGate`（`server/core/ratelimit/concurrency.ts`）运行期调容（调大立即放行排队者；调小不中断在途，活跃数回落到新上限前不再放行）；`storage.gc_interval_seconds` 需随刷新重排 `startStorageGc`（`server/services/storage/gc.ts`）的周期定时器；`worker.zombie_scan_interval_seconds` 需随刷新重排 `startReconcileSweep`（`server/services/worker/reconcile.ts`）的周期定时器。`storage.gc_startup_delay_seconds` 仅启动首跑使用，列为重启生效键。其余键均在调用时读取，无需改代码即随快照替换生效。
    - 注册表元数据：逐键新增生效方式（`hot` / `restart`），重启生效键为 `storage.backend`、`storage.s3.endpoint`、`storage.s3.bucket`、`storage.s3.region`、`storage.s3.access_key_id`、`storage.s3.secret_access_key`、`storage.s3.provider`、`storage.s3.prefix`、`storage.gc_startup_delay_seconds`（共 9 个），其余 54 个为热更新；该元数据同时驱动设置页标注与保存提示，并作为测试核对清单。数值型键另声明约束元数据（`numeric`：`integer`、`min`、`minExclusive?`、`max`，与 schema 范围一致），随管理端设置列表接口返回，供设置页输入控件做即时校验与步进范围约束；最终合法性仍以服务端 schema 校验为准。
    - 既有 Spec 条款同步修订（已确认，D11；2026-12-17 已完成）：[system-settings-db.md](system-settings-db.md) 非目标、规则 4「读取」、规则 7「生效时机」已修订并新增规则 8「设置快照刷新机制」；[media-processing-concurrency.md](../media/media-processing-concurrency.md) 非目标与规则 3「设置项」已修订为并发类键随设置快照热更新、运行期调容生效；[storage-user-quota.md](../storage/storage-user-quota.md) 非目标、规则 2「配额值承载（已确认决策 2）」与规则 6「配额变更生效」已修订为全局默认随设置快照热更新、按用户覆盖下一请求生效；[storage-s3-backend.md](../storage/storage-s3-backend.md) 规则 1「后端选择（system_settings，重启生效）」保持有效，作为 `storage.backend` / `storage.s3.*` 重启生效的依据。
  - 前端：`web/src/proxy.ts` 的 `matcher` 增加 `/admin/:path*`，并在 `/api/auth/me` 响应中读取 `role` 做路由判定；新增独立路由组 `web/src/app/(admin)/admin/...`（首期 3 个页面 + 后台布局，后台布局自行初始化会话与语言同步，同 `(app)/layout.tsx`）；在 `UserMenuPopover` 内按 `role` 追加「管理后台」项；`entities/user` 需把 `role` 保留在内存会话态并排除出 `USER_COOKIE` 序列化（调整 `toUserInfo` 相关规则与测试）；设置页按注册表元数据展示生效方式，数值输入使用共享 `NumberInput` 并应用注册表下发的数值约束元数据（非法或越界即时标记，失焦回退基线值；无效数值草稿不计入已修改，存在无效草稿时禁用保存并提示修正），保存成功提示随是否含重启生效键区分；管理端视觉沿用现有 shadcn neutral 组件与设计 token（`web/src/styles/globals.css`），不新建独立 admin token 层或第二套组件库，亮暗主题复用现有主题机制，仅以 `(admin)` 独立布局与侧栏导航做结构隔离（已确认，D9）；管理端仅在信息不直接可见处使用共享 `Tooltip` 组件（折叠导航从侧栏右侧弹出、截断的任务 ID 默认上方显示），收起侧栏与分页等图标按钮不额外添加 Tooltip，也不使用浏览器原生 `title` 系统提示；用户详情基本信息按两列字段展示，抽屉最大宽度 560px（窄屏 94vw），管理端日期时间统一显示为 `YYYY-MM-DD HH:mm`；除账号菜单条目外，不改变 `(app)` 现有页面行为。
  - 网关：无改动（`/admin` 走 `location /`，`/api/admin/*` 走 `location /api/`）。
  - 文档与规则：`web/src/entities/user/user-cookie.ts` 中「role 不得进入 store」的注释与对应单测按已确认入口方案（决策 D1）同步修订；`web/src/__tests__/lib/proxy.test.ts` 补充 `/admin` 门用例。
  - 系统健康（D12，展示范围按 D13 修订）：扩展 `GET /api/admin/health` 与 `server/services/admin/health.ts`，复用 `readReadiness()`（内部记录 database / redis 探测延迟；`/api/health/ready` 外部响应契约不变）与 `server/core/metrics/index.ts` 的 `readRuntimeSnapshot()`。新增只读运行统计采集：Node `os` / `process` / `fs.statfs`（实例、主机、CPU、内存与本地存储所在磁盘，按平台与后端能力返回 `null`）、PostgreSQL 只读统计（版本、库大小、`pg_stat_activity`、`pg_stat_database`，短超时、权限不足置空、复用 `databasePoolMax()`）、Redis 只读 `INFO`、BullMQ 队列计数分解、媒体并发出闸快照（`media-pool.ts` 暴露只读快照，不改变调容逻辑）与存储 GC 最近运行状态（`gc.ts` 进程内记录）；复用已有 `media_busy_rejected_total`、`storage_gc_runs_total`、`storage_gc_reclaimed_bytes_total` 指标；不新增数据库表、不做迁移、不依赖 `/metrics` 开关与 token。前端重排 `AdminHealthPage`：顶部状态条（整体就绪状态、采集时间、手动重新检查、自动刷新开关）、核心就绪与队列区、进程与主机卡片、PostgreSQL 卡片、Redis 卡片、后台处理卡片、存储启动探测卡片与底部外部监控说明；实现单飞请求、过期响应丢弃、页面隐藏暂停自动刷新、刷新失败保留上次快照并提示「快照已过期」；移除静态告警规则主卡片与不可达的公网 curl 地址；保持只读，不新增清理缓存 / 调并发等操作；不改动网关（`/metrics` 公网路由缺口不在本项范围）。
- 生成任务只读页（D15）：新增 `server/services/admin/tasks.ts`（列表、状态 / 失败分类统计与详情；筛选条件构造器共用，时间窗口复用 UTC 日边界工具）；`server/schemas/admin.ts` 新增任务查询 schema（复用 `@leosa/shared` 状态枚举）；`server/http/routes/admin.ts` 新增三个只读 `GET` 接口（`/api/admin/tasks/summary` 注册在 `/api/admin/tasks/:id` 之前）并补充 `admin.task_not_found` 错误码与双语文案；新增迁移替换 `generation_tasks` 的 `(status)` 索引为 `(status, createdAt)`（Prisma schema 同步）。前端新增 `web/src/app/(admin)/admin/tasks/page.tsx`、`AdminTasksPage`、详情抽屉与任务徽章（抽取概览与任务页共用的任务类型 / 状态徽章），`NAV_GROUPS` 资源组加入 `/admin/tasks`，`features/admin` 的 `types.ts` / `api.ts` / `format.ts` / `index.ts` 与中英文 i18n 同步补充；不新增写接口、不改动任务队列 / SSE / 用户侧路由。
- 存储与文件只读页（D16）：新增 `server/services/admin/storage.ts`（只读聚合：`file_objects` 总量与 Top 用户、`media_renditions` 状态与近期失败、策略 / GC 快照）、`server/services/admin/storage-runtime.ts`（运行后端与本地磁盘读取，健康页与存储页共用）、`server/services/admin/stats-util.ts`（统计短超时 / 数值解析工具，从 `health.ts` 抽取并共用）；`server/http/routes/admin.ts` 新增 `GET /api/admin/storage`（admin 鉴权、只读、无查询参数），不新增 schema / 错误码 / 数据库表 / 索引 / 迁移。前端新增 `web/src/app/(admin)/admin/storage/page.tsx`、`AdminStoragePage`（KPI、用户用量排行、媒体产物状态与近期失败、策略摘要、CLI 说明，手动刷新与错误 / 空 / 刷新失败态），`NAV_GROUPS` 资源组在生成任务之后加入 `/admin/storage`，`features/admin` 的 `types.ts` / `api.ts` / `format.ts`（存储字节单位扩展至 TB / PB）/ `index.ts` 与中英文 i18n 同步补充，`AppIcon` 增加存储图标；从概览页与健康页抽取共享展示组件 `AdminKpiCard`（含 `AdminKpiFoot` / `AdminKpiFootStat`）、`AdminSectionCard`、`AdminStaleAlert` 供概览 / 健康 / 存储三个页面复用并按原行为更新两页调用方；不新增写接口、不改任务队列 / SSE / 用户侧路由。
- 后续版本（不阻塞首期）：
  - 模型资源页面的路由与接口。

## 数据与接口缺口（已验证事实）

1. 无 `admin_audit_logs` 表与审计写入点。
2. 无 `/api/admin/*` 路由；无聚合统计查询。
3. 鉴权快照不含 `role`；前端 `UserInfo` 与用户 store 也不含 `role`（现有注释与测试有意剥离）。
4. 无按用户配额覆盖（仅全局 `storage.quota.default_mb`；`users.quota_bytes` 列未迁移）。
5. 系统设置无写路径：快照为进程内不可变，所有实例重启后才生效；无配置版本 / 更新人记录（`system_settings` 只有 `updatedAt`）。
6. 前端无 `/admin` 路由与布局；`proxy.ts` 的 `matcher` 不含 `/admin`。
7. 注册表无密钥字段元数据；S3 跨项校验目前只在存储初始化点调用 `missingS3Settings()`，管理写接口尚未接入。
8. D12 已新增 `/api/admin/health`（当前仅返回就绪检查、运行时长 / RSS 与存储启动探测）；D13 所需的主机、PostgreSQL、Redis、队列分解、媒体池与 GC 最近运行等运行统计尚未采集 / 返回；`readReadiness()` 当前不记录探测延迟，`media-pool.ts` 未暴露当前容量 / 活跃 / 等待快照，`gc.ts` 未记录最近一次运行；已有 `media_busy_rejected_total`、`storage_gc_runs_total`、`storage_gc_reclaimed_bytes_total` 等指标可复用。网关（[nginx.conf](../../nginx.conf)）未代理 `/metrics`，页面不得展示不可达的公网抓取地址。
9. 首期迁移新增 `generation_tasks (createdAt)` 索引；D15 迁移进一步把 `(status)` 单列索引替换为 `(status, createdAt)`（按状态 + 时间倒序筛选），`(userId, createdAt)` 保持不变。
10. 无设置快照刷新入口、跨进程刷新通知与兜底对账机制；无生效方式元数据（逐键「热更新 / 重启生效」）。
11. 无密码重置 / 找回流程：用户改密只能在账号设置凭旧密码完成；`User.emailVerifiedAt` 已建字段但邮箱验证未落地，`email` 不用于登录或找回密码。

## 异常与边界

- 设置写接口必须按注册表 schema 校验并复用 `missingS3Settings()`；非法值拒绝并指明键名；跨项缺失在保存前给出提示。
- 写请求失败（超时 / 5xx）后不自动重试：先刷新完整列表或重新读取设置核对服务端状态，再允许再次写入。审计记录不可与业务写入分离，因此不提供幂等键去重以外的自动重试。
- 用户列表 / 任务列表 / 仅按用户聚合的分页与筛选需服务端执行；大数据量下避免全表聚合（按 `file_objects` 主键 `(userId, hash)` 的 `userId` 前缀分组）。
- 最后一个管理员的禁用 / 降级必须在事务内受保护，覆盖两个管理员并发互相操作与自我操作的场景。
- admin 鉴权逐次查库（D6）：每次 `/api/admin/*` 请求额外一次按 `users.id` 主键的单行查询；数据库不可达或查询失败返回 5xx，不回退到客户端 role、不降级放行；前端路由门与入口可见性仍只作体验层。
- 热更新边界与刷新失败处置：见 [system-settings-db.md](system-settings-db.md) 规则 8「设置快照刷新机制」（保存接口在提交前完成校验，正常写入路径不会落库非法值）；保存成功提示不承诺毫秒级生效。
- 重启生效键（`storage.backend`、`storage.s3.*`、`storage.gc_startup_delay_seconds`）保存后仅写库、不热生效，多实例须全部重启；界面须逐键标注并在保存含这些键时明确提示。
- 多人同时保存：不同键互不影响；同键后写覆盖先写，每次写入均记录审计（首期不做乐观锁 / 版本号）。
- 按用户配额覆盖（D7）：`NULL` = 跟随全局，覆盖 `0` 与全局 `0` 同义（不限量）；降低覆盖值不删除已有内容、不中断读取与派生，只拒绝后续增量写入；覆盖值以 MB 编辑并换算为字节，超出同全局默认的配额上限在保存前拒绝；写入后下一请求即按新值判定。
- 后端不可达且 `WEB_AUTH_GATE_MODE` 为 fail-open 时，`/admin` 页面壳可能放行，但所有 `/api/admin/*` 返回 401 / 403 / 5xx，页面须给出明确的错误态而不是空白。
- 密钥明文仅允许出现在 admin 鉴权的 `GET /api/admin/settings` 响应与设置页内存态（输入框默认掩码，切换后才显示）；不得出现在审计日志、服务日志、错误信息、其他管理接口或响应中，也不得写入 localStorage / sessionStorage 等浏览器持久化存储。
- 概览按时间范围聚合与最近任务查询依赖 `generation_tasks.createdAt` 排序；首期迁移补齐 `(createdAt)` 索引（已确认，D10）；生成任务列表按状态 + 时间倒序筛选由 D15 迁移的 `(status, createdAt)` 复合索引支撑，按状态统计与失败分类统计复用同一索引范围。`search` 对提示词 / 模型的包含匹配为非索引扫描，仅面向低频管理员查询；不以当前开发环境数据量作为查询代价上限。
- 生成任务只读页（D15）：`:id` 非法（空、超长）返回 422，不存在返回 404 `admin.task_not_found`；非法查询参数返回 422 `common.invalid_request`；分页越界时页面回退到末页；任务状态、类型、时间范围非法值均拒绝而不是静默忽略。列表接口返回 `promptPreview` 摘要而非提示词全文，不读取 / 返回 `config`、参考素材与结果；详情接口的 `config` / refs / resultUrls 解析失败时按既有 JSON 列降级语义返回空对象 / 空数组。结果文件已不存在或仍为 key 时仅展示 key，不签发 URL、不探测存储。所有任务接口只读，不写审计、不改任务状态。
- 凭证边界（D8）：用户遗忘密码时后台无可用处置手段，可建议的处置仅为吊销会话（阻断既有令牌，不解决遗忘）或运维离线重置；后台任何响应（列表 / 详情 / 审计 / 错误信息）均不得包含 `hashedPassword`。
- 系统健康页（D12 / D13）：就绪读数依赖数据库 / Redis 时，`readReadiness()` 自身带超时并返回失败项（数据库或 Redis 为 `false`、队列深度为 `null`），页面按未就绪展示；admin 鉴权查库失败仍走全局 5xx 错误态。页面数据为请求时快照（`generatedAt`）：自动刷新 15 秒、默认开启可关闭、页面隐藏时暂停、请求单飞并丢弃过期响应；已有快照时刷新失败保留上次数据并提示「快照已过期」，首次加载失败显示错误态。附加统计（PostgreSQL / Redis `INFO` / 队列分解 / 媒体池 / GC）任一超时、权限不足或读取失败时仅对应字段显示不可用，不改变就绪结论，也不使整个接口失败，不得以 0 冒充不可用数据。多实例部署下进程、主机、Worker、媒体池与 GC 最近运行仅代表处理本次请求的实例；PostgreSQL / Redis 统计为共享服务口径，连接池上限为本实例配置；容器内主机内存 / 负载为宿主视角；Windows 不提供负载均值；s3 后端不展示本地磁盘；Redis `INFO` 受限时相关字段不可用；GC 最近运行状态重启后未知。存储探测未写入（如 local 后端）时显示不可用而非 0。
- 存储与文件只读页（D16）：只读接口在运行后端 `storageRuntimeInfo()` 为 `null`（尚未初始化）或 `s3` 时不读取 / 不展示本地磁盘，磁盘 `statfs` 超时或失败时 `disk = null` 且后端仍保留 `local`；GC 最近运行与累计指标为进程内口径，多实例下仅代表处理本次请求的实例，重启后最近运行为 `null`；策略摘要展示已保存设置，`storage.backend` 为重启生效键，与运行后端不一致时提示需重启；`topUsers` / `failedRecent` 无数据时返回空数组并由页面展示空态；刷新失败保留上次快照，不自动轮询；不得以 0 或伪造容量冒充不可用数据。

## 验收标准（首期：概览 / 用户管理 / 系统设置；系统健康 / 生成任务 / 存储与文件按 D12 / D13 / D15 / D16）

- 非 admin 访问 `/admin/*`：未登录跳 `/login`，已登录跳 `/project`；访问 `/api/admin/*` 未登录 401、非 admin 403；管理员被降级后下一请求即 403（逐次查库，无快照 TTL 窗口）；数据库不可达时 `/api/admin/*` 返回 5xx 而非放行。
- 管理员入口：admin 在项目页与画布页账号菜单均能看到「管理后台」并进入 `/admin`；普通用户菜单不渲染该项；`USER_COOKIE` 中不含 `role`。
- 概览：4 个 KPI（用户 / 任务 / 存储 / 健康摘要）与 7 / 30 天趋势来自真实聚合；能力分布、需要关注、最近任务按真实数据渲染；空数据与后端错误有明确状态；首期迁移已落地 `generation_tasks (createdAt)` 索引（D10），按时间范围统计与最近任务查询不再全表排序。
- 用户管理：列表分页 / 筛选 / 搜索服务端执行；详情展示真实聚合；禁用后该用户下一请求即 401；启用后恢复；吊销会话后旧 token 立即失效且用户可用原密码重新登录（后台不提供密码查看或重置入口，凭证操作仅吊销会话）；角色调整 `admin ↔ user` 生效；最后一个启用状态的管理员不能被禁用或降级；管理员不能禁用或降级自己；两个管理员并发互降 / 互禁时只有不破坏规则 3 的请求成功；按用户配额覆盖设置后该用户上传 / 生成按专属配额判定、清除后恢复跟随全局，`/api/auth/me` storage 摘要同步返回有效配额。
- 审计：设置保存、启停、角色调整、配额覆盖、吊销会话各产生一条 `admin_audit_logs` 记录（操作者、动作、目标、前后值摘要、IP、时间），密钥字段已脱敏；审计写入失败时业务写入回滚。
- 系统设置：63 个键按分组展示并逐键标注「热更新生效 / 重启生效」（重启生效 9 键、热更新 54 键）；非法值被拒并返回键名；`storage.backend = s3` 缺失必填键时保存被拒并列出缺失键（复用 `missingS3Settings()`）；密钥键读取返回原值、设置页默认掩码并可切换明文，GET 响应 `Cache-Control: no-store`，审计与日志不含明文；前端不自动重试写请求。
- 设置热更新：保存热更新键后不重启，所有运行实例在收到通知后新请求 / 新调用即使用新值（至少验证：限流阈值或注册开关类即时生效；worker 并发与媒体池容量按新上限生效；GC 与僵尸清扫定时器按新周期重排）；含重启生效键的保存给出需重启全部实例的提示且不热生效；应用外写入非法值时实例保留旧快照并记错误日志；通知失效时兜底周期内收敛；通知延迟 / 兜底周期等设计值记录在实现说明中。
- 系统健康：`/admin/health` 展示与 `/api/health/ready` 同源的就绪结果（database / redis / storage 决定就绪，worker / mediaWorker 仅报告且不改变整体状态），并显示 database / redis 探测延迟；`queueDepth` / `mediaQueueDepth` 为 `null` 时显示不可读取而非 0；顶部展示整体就绪状态与采集时间；自动刷新 15 秒、默认开启可关闭、页面隐藏时暂停，手动「重新检查」与自动刷新请求单飞并丢弃过期响应；已有快照刷新失败时保留上次数据并提示「快照已过期」与重试，首次失败显示错误态。
- 系统健康运行统计：进程与主机卡片展示实例 hostname / PID、Node.js 版本、运行时长与启动时间、进程内存（RSS / Node 堆 / external）与主机内存（宿主视角）、CPU 核数与进程 CPU 占用，负载均值在支持的平台展示、Windows 显示不可用；local 后端展示存储目录所在磁盘容量与用量，s3 后端不展示本地磁盘；不展示伪造的构建版本。PostgreSQL 卡片展示连接状态与延迟、版本、库大小、连接数与状态分布（全库口径）、本实例连接池上限及事务 / 回滚 / 死锁计数。Redis 卡片展示连接状态与延迟、版本、运行时间、内存与淘汰策略、连接与阻塞数、key 数、ops/s、命中率、过期与淘汰数。后台处理卡片展示任务队列与媒体队列的 waiting / active / delayed / failed / completed 分解、worker 在线状态、三个媒体池 active / capacity / pending 与拒绝累计、存储 GC 累计运行结果 / 回收字节数与最近运行状态（重启后未知）。上述任一附加统计读取失败或权限不足时逐项显示不可用而非 0，且不改变就绪结论。
- 系统健康存储探测与外部监控：存储启动探测 / 时钟偏差无探测数据时显示不可用；`/api/admin/health` 要求 admin 鉴权且不依赖 `/metrics` 开关与 token，不回显连接串、密码、Token、S3 凭据、桶名或端点；「指标端点与告警口径」不再作为主卡片，仅保留底部次要 / 折叠的 `/metrics` 接入说明，不展示不可达的公网地址与页面内静态告警规则。
- 视觉：管理端沿用现有 shadcn neutral 组件与设计 token（已确认，D9），不存在第二套 admin token 层或组件库，亮 / 暗主题随现有主题机制切换。
- 生成任务页（D15）：`/admin/tasks` 出现在资源组导航，顶栏面包屑为「资源 / 生成任务」；列表分页 / 搜索 / 状态 / 类型 / 时间范围筛选由服务端执行，排序为 `createdAt DESC, id DESC`；搜索结果匹配任务 ID、提示词、模型、用户名 / 显示名；列表只含摘要字段（`promptPreview` 截断，不含全文 / `config` / refs / 结果）；统计接口返回五种状态计数与最多 10 项失败分类（含 `null` 未分类），且不受 `status` 与分页影响；详情接口返回完整只读快照且不含 email / 密码哈希 / 供应商密钥，不存在任务返回 404 `admin.task_not_found`；所有任务接口未登录 401、非 admin 403；页面无任何取消 / 重试 / 删除入口，不触发写请求；加载 / 空 / 错误 / 刷新失败态完整；失败任务详情显示 errorCode（可翻译时本地化并保留原 code）与 error 原文；详情抽屉窄屏宽度 94vw、字段完整；迁移已替换为 `(status, createdAt)` 索引。
- 存储与文件页（D16）：`/admin/storage` 出现在资源组导航（位于生成任务之后），顶栏面包屑为「资源 / 存储与文件」；`GET /api/admin/storage` 未登录 401、非 admin 403，只读不写审计；返回真实聚合 `totals`、Top 8 用户用量（按用量降序、不泄露 email / 密码哈希）、`renditions.byStatus` 与最多 8 条近期失败（不含大字段、不签发 URL）、运行后端与仅 local 成功时的本地磁盘、十项策略摘要及 GC 最近运行 / 本实例累计指标；不返回 S3 凭据、桶名、端点或连接串；运行后端与已保存配置不一致时页面提示需重启；页面展示四张 KPI、按用户排行与相对占比、媒体产物分布与近期失败（已知错误码本地化短标签并保留原始 code，未知码回退原文）、策略摘要（跳转系统设置 `?tab=storage`）与 CLI 维护命令说明，无任何执行维护 / 删除 / 迁移按钮；加载 / 空 / 错误 / 刷新失败保留旧数据并可重试，手动刷新单飞；1280px 与窄屏无页面级横向溢出。
- 亮 / 暗主题、1280px 与窄屏下无页面级横向溢出；表格内部滚动、分页固定。
- 类型检查、lint、相关测试通过（串行执行）。

## 已确认决策

- **D1（2026-12-17）管理入口**：同域路径 `/admin`（不设子域名）；可见入口为账号菜单（项目页头像、画布页 logo 共用 `UserMenuPopover`）内仅 `role === "admin"` 可见的「管理后台」项，同标签页进入；管理员直接访问 `/admin` 始终可用；登录默认落点保持 `/project`，后台内「返回创作台」指向 `/project`。客户端 `role` 仅进入内存会话态、不写入 `USER_COOKIE`，并相应调整 `user-cookie.ts` 现有「role 不得进入 store」的规则；`role` 仅用于显示，安全边界仍为后端 admin 鉴权；`proxy.ts` 的 `matcher` 增加 `/admin/:path*` 并在 `/api/auth/me` 实测响应中读取 `user.role`，非 admin 重定向 `/project`。对应原待确认 11，已从待确认事项移除。
- **D2（2026-12-17）首期范围**：首期仅实现「概览 / 用户管理 / 系统设置」三个入口；系统健康、生成任务、存储与文件、模型资源四个入口移入后续版本，首期导航不出现；与后续入口绑定的待确认事项（生成任务操作、存储维护、健康页指标范围）标记为后续版本，不阻塞首期。对应原待确认 1，已从待确认事项移除。
- **D3（2026-12-17）设置热更新**：首期系统设置保存后免重启热更新（用户选择）。范围按既有规则逐键区分：`storage.backend` 与 `storage.s3.*` 依 [storage-s3-backend.md](../storage/storage-s3-backend.md) 规则 1「后端选择（system_settings，重启生效）」保持重启生效，`storage.gc_startup_delay_seconds` 仅启动首跑有意义亦列重启生效（共 9 键），其余 54 键热更新；启动期读取的消费方（worker 与媒体渲染 worker 并发、媒体池容量、GC 与僵尸清扫周期）适配运行期调整；多实例以 Redis Pub/Sub 刷新通知 + 低频对账兜底收敛（机制见 [system-settings-db.md](system-settings-db.md) 规则 8「设置快照刷新机制」）；与既有 Spec 冲突条款的同步修订列为待确认 4（已确认接受，见 D11）。对应原待确认 1，已从待确认事项移除。
- **D4（2026-12-17）审计日志**：首期新增 `admin_audit_logs` 表（迁移）；所有管理员写操作（设置保存、启停、角色、配额、吊销会话）与业务写入同事务记录操作者、动作、目标、变更前后值摘要（密钥脱敏）、IP、时间；审计失败则业务失败。对应原待确认 2，已从待确认事项移除。
- **D5（2026-12-17）角色管理**：首期支持 `admin ↔ user` 角色调整；最后一个启用状态的管理员不得被禁用或降级，管理员不得禁用或降级自己；判定与写入在同一事务内并对管理员集合加锁以防并发绕过。对应原待确认 3，已从待确认事项移除。
- **D6（2026-12-17）admin 鉴权来源**：`/api/admin/*` 的 admin 鉴权由中间件逐次查库读取 `users.role`（不把 `role` 加入 Redis 鉴权快照）；降级 / 禁用在下一请求即生效，不依赖快照失效通知；仅 admin 低频接口增加一次按主键的单行查询；数据库不可达返回 5xx、不降级放行。对应原待确认 4，已从待确认事项移除。
- **D7（2026-12-17）用户配额覆盖**：首期支持按用户存储配额覆盖（用户选择 B）。迁移新增 `users.quota_bytes BIGINT NULL` 列（沿用 [storage-user-quota.md](../storage/storage-user-quota.md) 规则 2「配额值承载（已确认决策 2）」预留形状；NULL = 跟随全局，`COALESCE(user, global)`）；`server/services/storage/quota.ts` 配额值按用户级联，上传 / 生成 / 编辑 / `/api/auth/me` storage 摘要同源；用户管理提供设置 / 清除覆盖（写审计，适用 D4 / 规则 8）；全局默认仍为 `storage.quota.default_mb`（随 D3 热更新）。对应原待确认 1，已从待确认事项移除；`storage-user-quota.md` 非目标、规则 2 与规则 6 的同步修订并入待确认 4（已确认接受，见 D11）。
- **D8（2026-12-17）管理员会话吊销与密码重置**：采用方案 A（用户选择）。后台仅提供吊销会话（`tokenVersion + 1`），不提供管理员查看 / 设置 / 重置密码；密码修改仍由用户本人在账号设置凭旧密码完成；忘记密码的恢复不在后台范围（运维离线处理）；面向用户的密码自助找回（已验证邮箱的一次性重置链接 / 验证码）另立 Spec。对应原待确认 3，已从待确认事项移除，其后各项依次前移（原 4–7 重编号为 3–6）。
- **D9（2026-12-17）视觉隔离**：管理端沿用现有 shadcn neutral 组件与设计 token（`web/src/styles/globals.css`、`web/components.json`），不照参考项目建立独立 admin token 防火墙与 Ant Design；管理端仅通过 `(admin)` 独立路由组布局、侧栏导航与页面骨架在结构上隔离，亮 / 暗主题复用现有主题机制。对应原待确认 3，已从待确认事项移除，其后各项依次前移（原 4–6 重编号为 3–5）。
- **D10（2026-12-17）概览趋势索引**：接受首期迁移新增 `generation_tasks (createdAt)` 普通 btree 索引（`CREATE INDEX` / Prisma 迁移；PostgreSQL btree 可反向扫描，足以支持按时间范围过滤与 `ORDER BY createdAt DESC`）；该索引纳入首期迁移，与 `admin_audit_logs`、`users.quota_bytes` 同一实现批次落地。后续任务列表按状态筛选所需的 `(status, createdAt)` 索引不在首期迁移范围，随后续版本任务列表再评估。对应原待确认 4，已从待确认事项移除，其后各项依次前移（原 5 重编号为 4）。
- **D11（2026-12-17）既有 Spec 条款同步修订**：接受在首期实现开始前（先改 Spec、后改业务代码）按下列范围同步修订既有 Spec，并把「设置快照刷新机制」条款归属 [system-settings-db.md](system-settings-db.md)（单一权威，本 Spec 只引用不复制）：（1）`system-settings-db.md`：修订非目标「不做管理端 UI / 写接口 / 审计日志 / 运行期热更新」、规则 4「读取」（运行期不再回库）与规则 7「生效时机」（区分热更新键与重启生效键），并新增「设置快照刷新机制」条款（原子快照替换、`reloadSettings()`、Redis Pub/Sub 刷新通知、低频对账兜底、刷新校验失败保留旧快照）；（2）[media-processing-concurrency.md](../media/media-processing-concurrency.md)：修订非目标「不做运行期热更新」及规则 3「设置项」中的「改库后需重启生效」注记，改为并发类键随 D3 热更新按运行期调容生效；（3）[storage-user-quota.md](../storage/storage-user-quota.md)：修订非目标「per-user 配额覆盖的管理端 UI / 写接口」、规则 2「配额值承载（已确认决策 2）」中「仅预留形状，实现与写入口随管理端阶段交付」及规则 6「配额变更生效」（全局默认随 D3 热更新、按用户覆盖下一请求生效）；（4）[storage-s3-backend.md](../storage/storage-s3-backend.md) 规则 1「后端选择（system_settings，重启生效）」保持有效，作为 `storage.backend` / `storage.s3.*` 重启生效的依据。对应原待确认 4，已从待确认事项移除；首期待确认事项清空。2026-12-17 已按此完成三份既有 Spec 的同步修订。
- **D12（2026-12-17）系统健康页**：用户指示实现系统健康页 `/admin/health`。范围：复用 `readReadiness()` 就绪检查与进程内指标快照，不依赖 `/metrics` 开关与 token；展示核心就绪项（database / redis / storage）、仅报告的 worker（worker / mediaWorker）、任务与媒体队列深度、存储启动探测与时钟偏差、进程运行时长与常驻内存 RSS；只读。经核实默认进程指标（`collectDefaultMetrics`）已含 `process_start_time_seconds` 与 `process_resident_memory_bytes`，故不新增指标，直接由 `readRuntimeSnapshot()` 读取（原待确认 3 已从待确认事项移除）。
- **D13（2026-12-17）系统健康页展示范围修订**：用户确认按参考项目 open-ai-canvas-main「系统性能」页的自包含运行快照方向修订系统健康页（修订 D12 的展示范围；就绪判定仍以 [observability-baseline.md](observability-baseline.md) 规则 1 为唯一权威）。要点：顶部整体状态 / 采集时间 / 15 秒自动刷新（默认开启、可关闭、页面隐藏暂停）与刷新失败保留上次快照的过期提示；就绪项附带探测延迟；进程与主机、PostgreSQL、Redis 只读运行统计；任务 / 媒体队列分解、媒体并发出闸与存储 GC 状态；存储启动探测；外部 `/metrics` 接入说明降级为底部次要说明，移除静态告警规则主卡片与不可达公网地址；保持只读、不照搬参考项目的写操作，不新增数据库表或迁移，不依赖 `/metrics` 开关与 token。完整口径见规则 11。
- **D14（2026-12-17）密钥回显**：用户选择允许管理员查看已保存密钥。`GET /api/admin/settings` 对 admin 返回密钥原值并设 `Cache-Control: no-store`；设置页密码输入框预填已保存值，默认掩码、点显示按钮切换明文；密钥提交空串仍视为未提交、保持原值（不支持经后台清空）；审计、服务日志与错误信息继续脱敏。修订规则 6、权限与安全、异常与边界与验收标准中的原「不回显」条款。
- **D15（2026-12-17）生成任务只读页**：用户确认生成任务页仅只读查看，不提供取消 / 重试 / 删除（对应原待确认 1，已从待确认事项移除）。新增 `/admin/tasks`（资源组导航）与只读接口 `GET /api/admin/tasks`（列表 / 筛选 / 搜索 / 分页）、`GET /api/admin/tasks/summary`（按状态与失败分类统计）、`GET /api/admin/tasks/:id`（详情）；按 D10 的评估结论，新增迁移把 `generation_tasks` 的 `(status)` 单列索引替换为 `(status, createdAt)` 复合索引；不写审计、无写接口、不改任务状态机、队列与 SSE。详见规则 12。
- **D16（2026-12-17）存储与文件只读页**：用户确认首期「先只读观测」，不做受控触发（后台立即运行审计 / GC）与运行历史；破坏性清理、审计、迁移等存储维护继续保持 CLI（原待确认 1 已从待确认事项移除）。新增 `/admin/storage`（资源组导航，位于生成任务之后）与只读接口 `GET /api/admin/storage`（用量与 Top 用户、媒体产物状态与近期失败、运行后端 / 本地磁盘、策略摘要与 GC 状态）；只读不写审计，不新增表 / 索引 / 迁移，不返回 S3 凭据 / 桶名 / 端点；策略修改仍经系统设置页并写审计。详见规则 13。

## 待确认事项

当前无待确认事项（原「存储维护」已于 2026-12-17 由 D16 确认：后台首期仅只读观测，维护保持 CLI）。

## 当前状态

2026-12-17：完成只读盘点、参考项目对照与 7 页 HTML 原型（`.claude/admin-console-prototype/`，未提交、不进入产品代码）；同日完成 Spec 自查修订并回写用户决策 D1（管理入口）、D2（首期范围：概览 / 用户管理 / 系统设置）、D3（设置保存后运行期热更新：54 键热更新 / 9 键重启生效，消费方适配与既有 Spec 冲突见「技术影响」）、D4（首期新增 `admin_audit_logs` 表并同事务写审计）、D5（首期支持角色调整，含最后启用管理员保护与不得操作自己）、D6（`/api/admin/*` 的 admin 鉴权逐次查库读取 `users.role`，不加入 Redis 鉴权快照，降级 / 禁用在下一请求即生效）、D7（首期支持按用户存储配额覆盖：新增 `users.quota_bytes BIGINT NULL`、`quota.ts` 按用户级联、用户管理设置 / 清除覆盖并写审计；`storage-user-quota.md` 同步修订并入待确认 4）。D7 移除原待确认 1，其后各项依次前移（原 2–8 重编号为 1–7）。同日回写 D8（后台仅吊销会话、不提供管理员重置密码；密码修改仍由用户本人在账号设置凭旧密码完成；忘记密码不在后台范围，用户自助找回另立 Spec），移除原待确认 3，其后各项依次前移（原 4–7 重编号为 3–6）。同日回写 D9（视觉隔离：管理端沿用现有 shadcn neutral 组件与设计 token，不建独立 admin token 防火墙，仅以 `(admin)` 独立布局与导航做结构隔离），移除原待确认 3（视觉隔离），其后各项依次前移（原 4–6 重编号为 3–5）。同日回写 D10（概览趋势索引：接受首期迁移新增 `generation_tasks (createdAt)` 索引，纳入首期迁移；后续任务列表所需的 `(status, createdAt)` 索引不在首期范围），移除原待确认 4，其后各项前移（原 5 重编号为 4）。同日回写 D11（接受在首期实现开始前先同步修订 `system-settings-db.md`、`media-processing-concurrency.md`、`storage-user-quota.md` 中的冲突条款，并把「设置快照刷新机制」条款归属 `system-settings-db.md`；`storage-s3-backend.md` 规则 1 保持有效），移除原待确认 4，当前待确认事项为 1–3（均属后续版本，不阻塞首期），首期待确认事项清空；D11 的 Spec 同步修订尚未执行，安排在 Spec 确认后、首期业务代码改动前。此前未修改任何业务代码、数据库结构或现有 Spec 内容。2026-12-17：用户明确将 Spec 状态置为「已确认」（首期：概览 / 用户管理 / 系统设置）；随后按 D11 完成既有 Spec 同步修订（[system-settings-db.md](system-settings-db.md) 非目标、规则 4、规则 7 与新增规则 8「设置快照刷新机制」；[media-processing-concurrency.md](../media/media-processing-concurrency.md) 非目标与规则 3；[storage-user-quota.md](../storage/storage-user-quota.md) 非目标、规则 2 与规则 6；[storage-s3-backend.md](../storage/storage-s3-backend.md) 规则 1 保持有效），首期业务代码尚未开始实现。原型中健康页「4/4 检查」口径与「运行时长 / 内存 RSS」两块演示值属后续版本健康页，届时按现状与待确认 3 再定稿。2026-12-17：用户指示实现系统健康页；Spec 按现状澄清默认进程指标已含 `process_start_time_seconds` / `process_resident_memory_bytes`，回写 D12（复用 `readReadiness()` 与进程内指标快照，不新增指标、不依赖 `/metrics` 开关与 token，展示核心就绪项、仅报告 worker、队列深度、存储探测 / 时钟偏差、运行时长与 RSS），清空原待确认 3；健康页原型以实际 `ReadyChecks` 字段口径实现并加入运营组导航。2026-12-17 系统健康页实现完成并通过本地检查：server 相关测试 35 项、web 管理后台测试 35 项、web 架构测试 56 项、root / web TypeScript 检查、改动文件 ESLint、`check:spec-links` 均通过；浏览器预览实测 `/admin/health` 真实接口数据、重新检查、亮 / 暗主题与 1280px / 768px 无页面级横向溢出，待用户验收。2026-12-17：用户确认按参考项目「系统性能」页方向修订系统健康页展示范围，已回写 D13（修订 D12 展示范围，详见规则 11）；此前 D12 旧范围实现仍在工作区，尚未按 D13 调整，待实现与用户验收；本次仅更新 Spec，未修改业务代码。
2026-12-17：按 D13 完成系统健康页实现（工作区改动，未提交），状态保持「已确认」，待用户验收与提交后由用户设置「已实现」。修改范围：`server/services/admin/health.ts` 扩展只读统计采集（`readReadiness()` 复用并补充探测延迟、进程与主机、PostgreSQL 只读统计、Redis `INFO`、队列分解、媒体池快照、GC 最近运行、存储启动探测与本地磁盘，逐项 1.5s 超时 / 失败置空且不影响就绪结论与整体返回）；`readiness.ts` 记录 database / redis 探测延迟（`/api/health/ready` 外部响应不变）；`metrics/index.ts` 读取并暴露 `media_busy_rejected_total` 与 `storage_gc_runs_total` / `storage_gc_reclaimed_bytes_total` 累计；`gc.ts` 进程内记录最近运行状态；`media-pool.ts` 暴露只读快照；`storage/service.ts` 暴露本地数据目录（s3 不返回）；`web/src/features/admin/types.ts`、`api.ts`、`format.ts` 与 `components/AdminHealthPage.tsx` 重写健康页（顶部就绪条与采集时间、15 秒自动刷新开关默认开启、页面隐藏暂停、手动重新检查、请求单飞与取消、已有快照刷新失败保留旧数据提示「快照已过期」并可重试、首次失败错误态；运行概览、实例与主机、PostgreSQL、Redis、后台处理、存储启动探测卡片与底部折叠的外部监控说明）；`web/src/lib/i18n/zh-CN.json` / `en-US.json` 同步文案；新增 / 更新 server 与 web 测试。已验证事实：server 定向测试（`health.test.ts`、`runtime-snapshot.test.ts`、`queue.test.ts`、`admin.test.ts`、`observability.test.ts`）70 项通过，相关存储 / GC / 媒体池 / 存储探测 / 概览测试 46 项通过；root 与 web `tsc --noEmit` 通过；web 改动文件 ESLint 通过；web 管理后台与架构测试 13 文件 96 项通过（其中 `AdminHealthPage.test.tsx` 6 项、`format.test.ts` 17 项），最后样式微调后定向复跑 2 文件 23 项通过；`check:spec-links` 通过。浏览器预览（dev server，Windows，s3 后端 dev 实例）实测 `/admin/health`：完整展示就绪状态、探测延迟、运行概览、主机（Windows 负载显示当前平台不支持）、PostgreSQL、Redis、后台处理（worker 在线、三媒体池、GC 最近运行）、存储启动探测及 s3 不展示本地磁盘；真实自动刷新周期约 15 秒、关闭开关期间无请求、恢复后继续；包装 fetch 模拟刷新失败时保留上次快照并显示「快照已过期」与重试按钮，恢复后点击重试清除提示并更新；折叠监控说明默认收起，展开后仅含默认关闭、`METRICS_ENABLED=true` + Bearer `METRICS_TOKEN`、受控网络访问容器 `/metrics` 及页面读数不经过 `/metrics` 的说明，无不可达公网地址与静态告警规则；1280 / 1024 / 768 宽度无页面级横向溢出，亮 / 暗主题正常，无原生 `title` 属性。未验证 / 未覆盖：非 Windows 平台（Linux / macOS）负载均值与真实 local 后端磁盘容量在浏览器中的展示仅由单元测试 mock 覆盖；PostgreSQL 权限不足、Redis `INFO` 失败、媒体池 / GC 进程重启后状态等真实故障路径由单元测试覆盖，未在真实环境逐项注入验证；未进行多实例部署验证。未执行数据库迁移（本任务不新增表或迁移）、未改动网关路由、未提交或推送代码。
2026-12-17：管理后台左侧导航迁移为 shadcn Sidebar（官方 `components/ui/sidebar.tsx`，保留项目折叠偏好 localStorage 与受控模式），侧栏底部改为账号菜单（由 `(admin)/admin/layout.tsx` 组合根注入 `features/auth` 的 `UserMenuPopover` 与 `SettingsModal`，关闭「管理后台」入口）；菜单提供账号设置、明暗切换、返回创作台、退出登录，移动端抽屉内菜单上方弹出并在选择后关闭抽屉，账号设置弹窗状态提升至壳层以保证抽屉关闭后保持打开；侧栏收放按钮移至顶栏左侧 `SidebarTrigger`（桌面 / 移动共用），顶栏不再保留独立主题按钮，原明暗切换移入账号菜单并显示当前模式；折叠侧栏导航的 Tooltip 改为从侧栏右侧弹出。`UserMenuPopover` 契约以 `side` / `align` / `contentClassName` / `showAdminEntry` 替代 `placement`，同步更新画布页与项目页调用方。已验证：web `tsc --noEmit`、变更文件 ESLint、架构 / 管理后台 / auth / project 定向测试 16 文件 112 项、web 全量 Vitest 单 worker 362 文件 3660 项通过；浏览器走查桌面展开 / 折叠、用户菜单（右侧 / 上方、三项条目、无管理后台入口、无原生 `title`）、账号设置打开与 375px 移动端抽屉关闭后设置保留。未提交或推送代码。

2026-12-17：管理后台顶栏改为导航上下文栏：左侧 `SidebarTrigger` + 面包屑（分组 / 当前页面，由 `NAV_GROUPS` 与当前路由同源解析，当前页标 `aria-current="page"`，长标题截断），顶栏右侧保持留白，未知后台路由不渲染面包屑；`AdminPageHeader` 移除与顶栏重复的分组小字，仅保留标题、描述与页面操作，同步移除 `admin.overview.group` / `admin.users.group` / `admin.settings.group` / `admin.health.group` 文案并新增 `admin.shell.breadcrumbLabel`。已验证：web `tsc --noEmit`、变更文件 ESLint、admin 与架构定向测试 13 文件 104 项通过；浏览器走查桌面展开 / 折叠与 375px 移动端，四个后台路由顶栏分别显示「运营 / 概览」「运营 / 系统健康」「资源 / 用户管理」「配置 / 系统设置」，页面标题区不再重复分组小字，1280px / 375px 无页面级横向溢出、无原生 `title`。未提交或推送代码。

2026-12-17：按用户确认 D14 将密钥字段改为允许管理员查看已保存值（先更新 Spec 后实现，状态保持「已确认」，待提交与用户验收）。修改范围：`server/services/admin/settings.ts` 列表接口对密钥键返回库中原值；`server/http/routes/admin.ts` 的 `GET /api/admin/settings` 响应增加 `Cache-Control: no-store`；`web/src/features/admin/components/AdminSettingsPage.tsx` 密钥输入框预填已保存值并默认掩码（PasswordInput 眼睛切换明文），空串仍视为未提交、不计入已修改，保存后乐观更新密钥新值；`web/src/features/admin/types.ts` 与密钥字段中英文描述同步；审计与日志脱敏逻辑不变。已验证事实：root 与 web `tsc --noEmit`、改动 server / web 文件 ESLint、`check:spec-links` 通过；server 定向测试（`services/admin/settings.test.ts` 12 项、`http/routes/admin.test.ts` 29 项）41 项通过；web `AdminSettingsPage.test.tsx` 5 项通过；浏览器预览 `/admin/settings?tab=network` 实测输入框初始 `type=password` 且已预填已保存代理地址，点显示按钮后 `type=text` 显示 `http://127.0.0.1:7897`，再点隐藏恢复掩码，页面无新增控制台错误。未修改代理配置、未提交或推送代码。

2026-12-17：按用户指示实现生成任务只读页（D15，先更新 Spec 后实现，状态保持「已确认」，待用户验收与提交）。修改范围：新增 `server/services/admin/time.ts`（UTC 日边界工具，概览同步复用）、`server/services/admin/tasks.ts`（列表 / 状态与失败分类统计 / 详情，只读查询共用筛选条件构造器）；`server/schemas/admin.ts` 新增任务查询 schema；`server/http/routes/admin.ts` 新增 `GET /api/admin/tasks`、`/api/admin/tasks/summary`（注册在 `/:id` 之前）与 `/api/admin/tasks/:id`；`server/core/errors/codes.ts` 新增 `admin.task_not_found` 并补充中英文错误文案；`prisma/schema.prisma` 将 `generation_tasks` 的 `(status)` 索引替换为 `(status, createdAt)` 并生成迁移 `prisma/migrations/20261217092537_admin-task-list-index/`；前端新增 `web/src/app/(admin)/admin/tasks/page.tsx`、`AdminTasksPage`（搜索 300ms 防抖、状态 / 类型 / 时间范围筛选、重置、统计卡片、分页与每页条数、加载 / 空 / 错误 / 刷新失败态）、`AdminTaskDetailSheet`（560px / 94vw 只读详情）、`AdminTaskBadges`（与概览共用任务类型 / 状态徽章，概览旧本地实现及无用 `admin.overview.capability.types` / `admin.overview.taskStatus` 文案已删除），`AdminShell` 资源组导航加入「生成任务」；`web/src/features/admin/types.ts`、`api.ts`、`format.ts`（新增 `formatTaskDuration`）、`index.ts` 与中英文 i18n 同步。同步修正用户管理页与任务页搜索防抖在挂载 / 快速翻页时误重置页码的同类问题（仅当输入值与已提交值不同才排定防抖计时器）。已验证事实：root 与 web `tsc --noEmit`、改动 server / web 文件 ESLint、`check:spec-links` 通过；server 定向测试（`services/admin/tasks.test.ts` 11 项、`http/routes/admin.test.ts` 43 项，连同 users / settings / overview / health 共 6 文件 97 项）全部通过，其中真实库测试使用测试库 `leosa_test` 并已应用新迁移；web 管理后台与架构测试 15 文件 126 项通过（新增 `AdminTasksPage.test.tsx` 10 项、`AdminTaskDetailSheet.test.tsx` 8 项，补充 `format.test.ts` 与 `AdminShell.test.tsx`）；浏览器预览 dev 实例实测 `/admin/tasks` 真实数据：导航选中态与面包屑「资源 / 生成任务」、统计卡片（总数、五状态、失败分类 Top 10）与列表加载、状态筛选只改列表不改统计、搜索防抖同时作用于列表与统计（含按 ID 搜索）、空态与重置、分页 / 明细抽屉打开（含可翻译错误码 `generation.network_error` 原文 + 本地化文案、无翻译错误码原文回退）、暗 / 亮主题、1440 / 768 / 375 宽度无页面级横向溢出，375 宽度抽屉宽 94vw 且无内部横向溢出。未验证 / 未覆盖：新迁移已验证事实：曾仅在测试库应用；后按用户指示于 2026-12-17 对 `.env` 指向的 `leosa` 库（10.10.10.2:9832）执行 `npm run db:migrate:deploy`，应用 `20261217092537_admin-task-list-index`，`migrate status` 显示 `Database schema is up to date!`，库内旧 `generation_tasks_status_idx` 已不存在、新 `generation_tasks_status_created_at_idx (status, created_at)` 已存在，`/admin/tasks` 重载后页面与列表 / 统计接口均 200；独立生产库（如有）未在本次执行范围内，生产发布时仍需随发布执行迁移；未在百万级真实数据上验证 `EXPLAIN` 执行计划与查询耗时（当前 dev 库约 4,223 条任务，列表 / 统计接口 200 且多在几十至约 200 ms 内返回）；未专门在浏览器注入 401 / 403 / 404 / 5xx 路径（由路由与服务层测试覆盖）。2026-12-17 用户反馈失败分类直接展示原始错误码不易读，已改为可读本地化短标签：新增 `web/src/features/admin/task-failure.ts`（`taskFailureLabel`）统一解析，已知 `generation.*` 码在摘要徽章与详情中显示短标签（摘要徽章悬停显示原始 code、详情并列弱化显示原始 code），并补齐 `generation.submission_uncertain` / `download_failed` / `interrupted_retry_exhausted` / `interrupted_no_resubmit` / `reference_unavailable` 的中英文 `error.generation.*` 说明。已验证：web `tsc --noEmit`、改动文件 ESLint、`AdminTasksPage.test.tsx` 10 项与 `AdminTaskDetailSheet.test.tsx` 9 项通过；浏览器预览 `/admin/tasks` 失败分类显示「未分类 792 / 提交结果不确定 178 / 网络错误 28 / 服务商返回错误 23 / 轮询超时 10 / 安全策略拦截 5 / 结果下载失败 3 / 中断后放弃重试 2 / 请求超时 1」，打开失败任务详情显示「提交结果不确定」+ 原始 code + 本地化说明。未提交或推送代码。

2026-12-17：按用户确认的只读观测范围（D16，不提供受控触发与运行历史，维护保持 CLI）完成「存储与文件」只读页实现（先更新 Spec 后实现，工作区改动，状态保持「已确认」，待用户验收与提交）。修改范围：服务端新增 `server/services/admin/storage.ts`（`file_objects` 总量与 Top 8 用户、`media_renditions` 四状态计数与近期 8 条失败、十键策略与 GC 进程内快照，只读聚合）、`server/services/admin/storage-runtime.ts`（运行后端与 local 磁盘 `statfs`，1.5s 超时，s3 / 未初始化 / 失败时磁盘为空）与 `server/services/admin/stats-util.ts`（短超时 / 数值解析，健康页同步复用），`health.ts` 改用共用工具并移除未使用的 `emptyDatabaseStats`，`server/http/routes/admin.ts` 新增 `GET /api/admin/storage`（`requireAdmin`、只读、无查询参数）；不新增 schema / 错误码 / 数据库表 / 索引 / 迁移。前端新增 `web/src/app/(admin)/admin/storage/page.tsx` 与 `AdminStoragePage`（四 KPI、按用户用量排行含相对占比条与 `/admin/users` 链接、媒体产物四段分布条与图例、近期失败表含已知错误码短标签 / 未知码原文 / 原始 code 弱化显示 / 长 `sourceKey` Tooltip、十项只读策略与 `/admin/settings?tab=storage` 链接及后端不匹配重启提示、四条 `npm run storage:*` CLI 说明无执行按钮；仅手动刷新、单飞禁用、无自动轮询；首次加载骨架、首次失败错误态、刷新失败保留旧快照并提示可重试），`NAV_GROUPS` 资源组加入「存储与文件」，从概览 / 健康页抽取共享 `AdminKpiCard`（含 `AdminKpiFoot` / `AdminKpiFootStat`）、`AdminSectionCard`、`AdminStaleAlert` 并更新两页调用方，`format.ts` 字节单位扩展至 TB / PB，`AppIcon`、`types.ts`、`api.ts`、`index.ts` 与中英文 i18n 同步补充。已验证事实：server 定向测试（`services/admin/storage.test.ts` 5 项、`health.test.ts` 3 项、`http/routes/admin.test.ts` 45 项）53 项通过；root 与 web `tsc --noEmit` 通过；改动 server / web 文件 ESLint 通过；web 管理后台与架构定向测试 12 文件 124 项通过（含新增 `AdminStoragePage.test.tsx` 9 项、`AdminShell.test.tsx` 14 项、`format.test.ts` 18 项、`AdminHealthPage.test.tsx` 6 项）；`check:spec-links` 通过。浏览器预览（dev 实例，s3 后端）实测 `/admin/storage`：导航选中态与面包屑「资源 / 存储与文件」、快照时间、四 KPI（S3 后端不展示本地磁盘容量、1,371 文件对象、56 已就绪 / 共 56、GC 正常执行 / 本实例尚无运行记录）、Top 用户（noxrea 3.3 GB / 1,275 文件、lod_probe_20261023 115 MB / 96 文件）、媒体产物图例 0 / 0 / 56 / 0 与空失败表、十项策略字段、四条 CLI 说明且仅「刷新」一个按钮；点击刷新触发 `GET /api/admin/storage` 200；页面无控制台错误；概览 `/admin` 与健康 `/admin/health` 在共享组件抽取后回归正常；1666 / 1280 / 375 宽度无页面级横向溢出（375 宽度下失败表仅在卡片内局部横向滚动）；暗色主题截图走查正常，无原生 `title`。未验证 / 未覆盖：空态、首次失败、刷新失败与 S3 后端不匹配提示、local 磁盘容量展示在浏览器中的真实注入或真实 local 实例走查未做（由组件 / 服务端单元测试覆盖），亮色主题未做浏览器实拍（由测试断言主题类覆盖）；未跑全量 web / server 测试套件；未执行数据库迁移（本任务无 schema / 迁移变更），未提交或推送代码。

2026-12-17：管理后台首期与扩展页（概览 / 用户管理 / 生成任务 / 存储与文件 / 系统健康 / 系统设置）验收完成，管理后台实现与相关 Spec、迁移随 `eade8a35` 提交并推送，S3 后端的磁盘提示文案修订随 `fa0d1151` 提交并推送（远程 `main` 已同步至 `fa0d1151`）；用户确认将本 Spec 状态更新为「已实现」。后续版本「模型资源页」仍未立项。

2026-12-18：按用户反馈修复生成任务详情概览将内部提交闸门误展示为「提交状态」的问题（根因：`submissionState` 是任务队列防重复提交闸门，提交后恒为 `in_flight`，不代表任务当前状态）。详情接口不再返回 `submissionState`，概览对应字段改为「状态」，复用任务状态徽章展示 `status`；同步移除中英文 `提交状态` / `提交中` 文案与测试夹具，并新增详情状态断言。已验证：`npm run typecheck`、`npm run lint`（0 errors，9 条既有 warnings）、web `AdminTaskDetailSheet` / `AdminTasksPage` 19 用例、server admin tasks / routes 92 用例通过；浏览器实测 `/admin/tasks` 打开任务详情，概览显示「状态：已完成」，无「提交状态」/「提交中」。未提交、未推送。

2026-12-18（同日调整）：用户确认详情概览不重复展示状态（仅保留抽屉标题旁状态徽章），原位置改为派生字段「上游调用方式」（`upstreamMode`：`sync` 同步返回 / `async` 异步轮询 / `unknown` 未确定）；非异步任务的异步轮询次数显示 `—`，下次轮询时间仅在异步轮询且 `status = processing` 时展示（终态 `nextPollAt` 不清空，不再以「下次轮询时间」误导展示）。未新增数据库列或迁移。已验证：`npm run typecheck`、`npm run lint`（0 errors，9 条既有 warnings）、web `AdminTaskDetailSheet` / `AdminTasksPage` 22 用例、server admin tasks / routes 93 用例通过；浏览器实测已完成异步任务详情：标题旁仅一处「已完成」徽章，概览「上游调用方式」为「异步轮询」、「异步轮询次数」63、「下次轮询时间」—，无概览状态字段。未提交、未推送。

2026-12-18（根因修复，未提交）：① 用户侧创建任务接口 `POST /api/generate/task` 改为显式投影 `{ id }`，不再整行返回内部队列字段（`submissionState` / `startedAt` / `nextPollAt` / `asyncPollAttempts` 等）；删除无调用方的 `GET /api/generate/task/:id` 路由与死代码 `taskOutSchema` / `TaskOut`。② 轮询预算耗尽重入队 `asyncRequeueData` 清空 `startedAt` / `nextPollAt`，终态写入 `writeTaskTerminal` 清空 `nextPollAt`（`task-queue-bullmq.md` 规则 1 / 3、`server-crud-service-boundary.md` 规则 4 已同步）；管理详情字段 `asyncPollAttempts` 更名为 `asyncPollRoundAttempts`，界面标签明确为「本轮开始时间 / 本轮耗时 / 本轮异步轮询次数」。③ 概览接口移除前端无消费的死字段 `users.newPrevious`、`tasks.succeeded`、`tasks.cancelled`、`trend[].cancelled`、`recentTasks.errorCode`、`recentTasks.userId` 及其查询 / 类型 / 测试。已验证：`npm run typecheck`（root + web）、`npm run lint`（0 errors，9 条既有 warnings）、`npm run check:spec-links`、`git diff --check` 通过；server 定向 8 文件 161 用例（crud/task 23、routes/generate 8、services/admin/tasks 12、services/admin/overview 4、routes/admin 81、worker/poll-attempt 14、worker/handler 11、tasks/terminal 8）与 web 定向 3 文件 23 用例通过。未新增迁移；浏览器预览实测 `/admin/tasks` 列表列为「本轮耗时」，打开已完成异步任务详情显示「本轮开始时间 / 本轮耗时 / 本轮异步轮询次数（63）/ 下次轮询时间 —」，`/admin` 概览正常渲染；未提交、未推送。

2026-12-18（死代码清理，未提交）：删除无引用的 `TaskCreate` 类型导出；修正 `poll-loop.ts` / `download-results.ts` 中失效的 `resume_poll` 日志通道注释；管理后台任务接口移除前端未消费字段（列表 `userId` / `errorCode`、详情 `userId`、列表响应 `page` / `pageSize`），管理后台用户列表接口同步移除未消费的响应字段 `page` / `pageSize`；同步服务端 / 前端类型、测试夹具与规则 12 / 权限与安全条款。已验证：`npm run typecheck`、`npm run lint`（0 errors，9 条既有 warnings）、`npm run check:spec-links`、`git diff --check` 通过；server 定向 6 文件 142 用例（admin routes 81、admin tasks 12、admin users 25、schemas/task 2、poll-loop 9、worker/finalize 13）与 web 定向 2 文件 22 用例通过。未提交、未推送。

2026-12-18（用户管理页审计根因修复及同类页面同步，已实现）：① `NumberInput` 新增 `onDraftChange` 上报键入 / 步进 / 拖动原文草稿，用户详情配额与系统设置数值字段改为以原文草稿为准并接入 `onCommit` / `onDraftCancel`，修复非数字草稿（如 `abc`）被镜像为空串导致行内校验错误消失、越界值未在保存前拦截、Escape 无法回退基线的问题；系统设置数值字段改按解析后数值比较脏状态并提交规范文本（如 `0048` 与基线 48 视为未修改），非法数值草稿禁用保存。② 配额上限与 MB→字节换算抽到 `@leosa/shared/quota`（`MAX_QUOTA_MB` / `quotaMbToBytes`），注册表、管理员用户服务、存储配额服务与前端共用；搜索长度上限抽到 `@leosa/shared/admin`（`ADMIN_LIST_SEARCH_MAX_LENGTH = 100`），服务端用户 / 任务查询 schema 与前端共用。③ 用户管理与生成任务页的搜索统一抽出 `useAdminListSearch` + `AdminListSearchField`：输入按 100 个 UTF-16 码元截断并设 `maxLength`，300ms 防抖提交去首尾空白值并回到第一页，重置按钮按非空白输入或已提交值显示，修复纯空白输入误显示「重置」及超过 100 字符触发 422 整页错误。④ 用户列表当前登录管理员所在行禁用「禁用」按钮并展示自身保护提示 Tooltip，与详情抽屉一致。⑤ 移除死响应字段：用户列表顶层 `globalQuotaMb`、用户详情 `updatedAt`，详情复用 `LIST_USER_SELECT`，同步服务端 / 前端类型与测试夹具。已确认事实：`npm run typecheck`、`npm run lint`（0 errors，9 条既有 warnings）、`git diff --check` 通过；root 定向 Vitest 5 文件 149 用例（admin users / settings / routes、settings registry、storage quota，其中真实 PostgreSQL 测试库用例通过）；web 定向 Vitest 24 文件 253 用例（`NumberInput` 21、admin 全部页面 / 组件 / 工具及架构约束测试）通过；浏览器复用现有 dev 实例实测 `/admin/users` 搜索框 `maxLength=100`、输入 105 字符后截断为 100 且请求 `search` 为 100 字符无 422、纯空白不显示「重置」、搜索自身账号后「禁用」禁用并可聚焦显示提示、详情配额 `abc` 与 `MAX_QUOTA_MB + 1` 行内报错且「设置」禁用、`MAX_QUOTA_MB` 合法；`/admin/tasks` 搜索同样截断 100、空白不显示重置、列表与统计请求正常；`/admin/settings?tab=storage` 数值字段 `abc` 显示无效、Escape 恢复基线，`0048` 不产生保存按钮、`0049` 出现「保存修改」、Escape 恢复基线且不提交；页面渲染与请求无新增控制台错误或失败请求（控制台保留的是修复前 HMR 历史日志）。未验证 / 未覆盖：浏览器未实际提交配额或保存设置（避免改动 dev 数据），写操作由单元测试覆盖；未执行全量 web / server 测试套件；未新增数据库列或迁移。已由用户确认验收并随 `f2958361` 提交推送，状态为「已实现」。
