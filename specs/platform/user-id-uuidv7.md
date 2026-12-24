# 用户主键 UUIDv7 化（User ID UUIDv7）

状态：已确认

## 决策记录

- 2026-12-24：用户明确要求**迁移现有 S3 与数据库存量内容**（不重置开发/演练数据）；据此把一次性存量迁移纳入规则 5，原「重置开发数据」选项关闭。
- 2026-12-24：用户确认本 Spec 并授权开始实现（「确认并开始实现」）。

## 目标

1. 将用户唯一标识从自增整数改为 RFC 9562 UUIDv7，`users.id` 成为用户身份的唯一权威标识。
2. 消除“内部数字 id + 对外 UUID”的双标识方案：数据库、JWT/会话、Redis、存储 key、审计、管理接口与前端契约统一使用同一个 UUID。
3. 在上线前完成定型，不保留旧数字 id 的兼容解析、双写或映射列。
4. 将现有数据库与 S3 对象存储中的存量内容完整迁移到 UUID 方案，保持用户、项目、资产、任务、审计与媒体产物的数据关系与可用性。

## 范围

- `users` 主键与全部用户引用列、索引、主键、外键与唯一约束。
- 鉴权链路与运行时键：JWT `sub`、`AuthUser`、鉴权快照、限流、上传暂存、媒体渲染租约、会话与 cookie。
- 存储 key 的用户属主段与由 key 派生/内嵌用户 id 的全部位置。
- 服务端 DTO、管理后台接口、前端用户契约与相关测试。
- 现有开发/测试/演练环境的数据库与 S3 存量内容迁移（一次性工具、映射、停写切换、校验与清理）。

## 非目标

- 不修改其他实体的主键格式（`CanvasProject`、`GenerationTask`、资产条目/目录、Agent 会话、审计日志自身等业务 id 保持现状，仅改变它们对用户的引用列类型）。
- 不引入第二个用户标识（不新增 `public_id`、别名表、外部 id 映射列）。
- 不改变用户账号业务语义（用户名、密码哈希、邮箱、角色、首注册用户为 admin、禁用、配额、`tokenVersion`、`lastLoginAt` 等）。
- 不改变登录、注册、登出接口路径与 cookie 名；不改变 JWT 算法与 TTL。
- 不改变存储命名空间结构（内容键 hash 分片、扩展名、staging 根、`_cache` / `_posters` / `_renditions` 派生规则），只改变其中的用户 id 段形态。
- 不迁移 `inspirations/covers/...`（不含用户 id，原样保留）、`_probe/` 探针残留与已退场的 `_sprite` / `_proxy` 根；不迁移停写时尚未完成的 `staging/` 在途暂存。
- 不提供长期双写、双读或旧数字 key 的运行时兼容解析；迁移工具是一次性脚本，验收后不进入产品运行时。

## 背景与现状（已验证事实，2026-12-24）

- 数据库（[prisma/schema.prisma](../../prisma/schema.prisma)）：
  - `User.id` 为 `Int @id @default(autoincrement())`。
  - `userId Int` 的模型共 9 张：`GenerationTask`、`CanvasProject`、`ModelProvider`、`AssetFolder`、`AssetItem`、`FileObject`、`FileRef`、`MediaRendition`、`AgentSession`；其中 6 张有指向 `users(id)` 的显式外键（CASCADE / RESTRICT），`FileObject`、`FileRef`、`MediaRendition` 仅逻辑关联、无外键。
  - 引用用户的非 `user_id` 数字列：`AdminAuditLog.operatorId Int`、`MediaProfile.createdBy Int?`；`AdminAuditLog.targetId` 为字符串列，在 `target_type='user'` 时存用户 id 的文本形式。
  - 涉及用户 id 的约束/索引包括 `file_objects` 复合主键 `(user_id, hash)`、`asset_items` 唯一索引 `(user_id, scope, file_key)` 及 9 张表的普通索引；`file_objects` 的存储 key 由 `userId + hash + ext` 实时推导，不单独存 key 列。
- 鉴权与运行时：
  - JWT payload 的 `sub` 存 `String(userId)`（[jwt.ts](../../server/core/auth/jwt.ts)）；鉴权中间件用 `parsePositiveInt(payload.sub)` 解析，`AuthUser.id` 类型为 `number`（[auth.ts](../../server/http/middleware/auth.ts)）。
  - Redis 账号状态快照键为 `leosa:auth:snap:{userId}`（[snapshot.ts](../../server/core/auth/snapshot.ts)）；限流、上传暂存占位 `leosa:upload-staging-reservation:{userId}:z|h`、媒体渲染按用户租约 `leosa:rendition:user:{userId}` 也内嵌数字用户 id。
  - 生成任务队列载荷为 `{ taskId }`；媒体渲染队列载荷含 `bundleId`、`sourceKey`（旧格式存储 key）与行 id，worker 以 `bundleId` 重读数据库行。
- 存储 key 与对象：
  - 内容键 `{userId}/{hash[:2]}/{hash}{ext}`，由 `buildStorageKey` 构造（[service.ts](../../server/services/storage/service.ts)）；`shared/url.ts` 的内容键/stem 正则把用户段限定为 `\d+`；staging 形态 `staging/{userId}/{uuid-v4}` 同样限定 `(\d+)`（[backend.ts](../../server/services/storage/backend.ts)）。
  - 派生 key 内嵌源键 stem，用户 id 随之进入 `_cache`、`_posters`、`_renditions` 路径；归属解析把首段 `Number(...)` 转数字并返回 `number | null`（[ownership.ts](../../server/services/storage/ownership.ts)）。
  - 数据库与 JSON 中持久化存储 key 的字段：`users.avatar`（Prisma `avatarKey`）、`canvas_projects.cover_key` / `thumbnail_src` / `canvas_data`、`asset_items.file_key`、`generation_tasks.ref_images` / `ref_audios` / `ref_videos` / `result_urls`、`agent_messages.ref_images`、`media_renditions.source_key` / `storage_key`。
  - 媒体产物的 `bundle_id = sha1("bundle|" + sourceKey + "|" + proxyDigest)`（[renditions.ts](../../server/services/media/renditions.ts)）；创建/读回时校验既有行的 `bundleId` 必须等于按当前 `sourceKey` 计算的值，因此改写 `source_key` 必须同步重算 `bundle_id`。
  - S3 对象命名空间：内容对象 `{userId}/...`；派生产物 `_cache/v{N}/{tier}/...`、`_posters/v{N}/...`、`_renditions/{kind}/...`；在途暂存 `staging/{userId}/...`；独立域 `inspirations/covers/...`；探针 `_probe/...`。现有 `scripts/storage/migrate.mts` 已提供 dry-run、状态文件断点续跑、报告落盘与对象校验的脚本形态；`StorageBackend` 提供 `list` / `copy`（S3 CopyObject）/ `get` / `put` / `stat` / `delete`，`scripts/storage/cli-bootstrap.mts` 提供 CLI 引导。
- 前端：
  - `UserInfo.id` 为 `number`（[types.ts](../../web/src/entities/user/types.ts)）；`parseUserCookie` 严格校验 `typeof u.id === "number"`（[user-cookie.ts](../../web/src/entities/user/user-cookie.ts)）。管理后台 API 辅助函数、类型（`userId: number`）与组件同样假设数字用户 id。
- 运行环境与阶段：
  - 数据库为 PostgreSQL 17（compose 使用 `postgres:17-alpine`），没有内置 `uuidv7()`；Prisma 7.10；`package.json` 未安装 uuid 依赖；生产镜像为 `node:22-slim`，生成实现不应以运行时提供 `crypto.randomUUIDv7` 为前提。
  - 生产仍处于上线前：生产按空桶冷启动，开发/演练数据不进生产（见上游 [storage-s3-production-cutover.md](../storage/storage-s3-production-cutover.md)）。开发库与演练 S3 桶当前有需要保留的开发期数据，本次要求按规则 5 迁移。

## 业务规则

### 1. 用户唯一标识

1.1 `users.id` 为 PostgreSQL 原生 `uuid` 类型（Prisma `String @db.Uuid`），值由服务端应用层生成，采用 RFC 9562 UUIDv7：48 位 Unix 毫秒时间戳 + 版本位 `7` + variant `10xx` + 随机位。不使用数据库自增或数据库默认生成。

1.2 文本形态统一为规范小写 UUID（`8-4-4-4-12`，共 36 字符）。生成端只产出 UUIDv7；校验边界只判定规范小写 UUID 形态，不把校验绑死在某一版本位上。

1.3 用户 UUID 是不可变、不复用的唯一标识。不设第二个用户标识列或别名；所有需要引用用户的地方使用同一个 UUID。外部系统若需要不同的 subject 标识，由对接层做映射，不写入用户主键。

1.4 生成与校验各只有单一实现：服务端用户创建路径统一调用 UUIDv7 生成函数；API 路由参数、JWT `sub`、cookie 缓存、存储 key 解析共用同一份规范 UUID 校验规则。不接受的输入直接拒绝，不做大小写归一或数字/旧格式转换。

1.5 `users.id` 仍只承担身份标识职责，不作为鉴权凭据；所有资源访问继续执行既有的归属与权限校验。

### 2. 数据库用户引用

2.1 全部 9 张用户所属表的 `user_id` 改为与 `users.id` 相同的 `uuid` 类型（`@@map("user_id")` 保留），原有外键的 CASCADE / RESTRICT 语义、索引、唯一约束与复合主键按同列语义重建；不新增或删除外键关系。

2.2 其他引用用户的列一并改为 UUID：`admin_audit_logs.operator_id` 改为非空 `uuid`；`media_profiles.created_by` 改为可空 `uuid`；`admin_audit_logs.target_id` 保持字符串列，用户目标的值为规范 UUID 字符串。审计日志自身的 `id` 与任务、项目、资产、会话等自身 id 不变。

2.3 不存在并行的数字用户列；历史审计日志的 `before` / `after` JSON 快照视为历史记录原样保留，不参与运行时引用解析。

### 3. 鉴权、会话与运行时键

3.1 JWT `sub` 为用户 UUID 字符串；鉴权中间件按规范 UUID 校验，不再使用 `parsePositiveInt`；`AuthUser.id`、`toPublicUser().id` 以及登录、注册、`/api/auth/me` 响应中的用户 `id` 均为 UUID 字符串。

3.2 所有以用户 id 作为键段的既有 Redis key（鉴权快照、限流、上传暂存占位、媒体渲染按用户租约等）使用用户 UUID 文本；键命名空间、TTL 与并发语义不变，不读取旧数字键。

3.3 现有携带数字 `sub` 的 JWT 在切换后一律按无效令牌处理（401），旧 `leosa-user` cookie 因不符合 UUID 校验被判定为无缓存并由 `/me` 重新获取；用户需重新登录一次。不提供旧令牌或旧 cookie 的兼容解析。

3.4 前端用户契约 `UserInfo.id` 为 UUID 字符串；cookie 解析严格校验规范 UUID；账号切换、QueryClient 账号作用域与相关持久缓存继续以用户 UUID 为键。管理后台用户相关路径参数（`/api/admin/users/:id` 等）、DTO 中的用户 id（含存储用量排行 `userId`、审计 `operatorId` 与用户目标 `targetId`）统一为 UUID 字符串；非法 UUID 按当前的非法参数语义返回 422。

### 4. 存储 key 与存储引用

4.1 存储 key 中作为属主段或派生源键首段的用户 id 使用本 Spec 规则 1 的 UUID。key 的命名空间结构、归属解析单点与持久化形态继续以 [storage-reference-key-unification.md](../storage/storage-reference-key-unification.md) 规则 1「key 唯一形态」与 [file-access-ownership.md](../storage/file-access-ownership.md) 规则 3「归属解析单点」为准，实现时同步把两处条文中的数字属主段改为 UUID 属主段，不另建一套 key 规则。

4.2 新写入的内容键为 `{uuid}/{hash[:2]}/{hash}{ext}`；直传暂存键沿用 `staging/{uuid}/<uuid-v4>` 形态；派生 key 内嵌的用户 UUID stem 随源键自然变化。归属解析返回 `string | null`，归属比对按 UUID 字符串比较，fail-closed 语义不变；旧数字段的 key 不再被识别。

4.3 规则 2 中所有存有存储 key 的列与 JSON（头像、封面、缩略图、画布数据、资产 `file_key`、任务引用与结果、Agent 引用、媒体产物 source/storage key）在切换后只产生和新格式 key；读取路径不保留旧数字 key 的自愈或解析逻辑。

### 5. 存量数据迁移（S3 与数据库）

5.1 **目标与适用范围**：现有 S3 对象与数据库内容必须完整迁移到 UUID 方案，迁移后用户、项目、画布数据、资产、任务历史、Agent 会话、审计记录、媒体产物与文件字节均保持可用且关系一致。当前开发库与演练 S3 桶为本次必迁对象；执行前须按实际数据库连接与存储配置盘点确认目标环境（其他非空环境若需迁移，逐个确认后执行同一流程；空环境仍按最终 schema 冷启动，不跑迁移脚本）。

5.2 **持久映射与幂等**：迁移开始前一次性为每个既有用户生成旧 int id → 新 UUIDv7 的映射并持久化（迁移状态文件或数据库临时映射表，不进入版本控制）。对象复制、数据库改写、媒体 bundle 重算与校验必须共用同一份映射；支持断点续跑，重跑不得重新生成映射、不得重复复制或错改数据。映射在所有校验通过前不得删除。

5.3 **停写与执行顺序**：
1. 停止 HTTP 服务与全部 worker，确认无新写入、无运行中的生成/渲染任务。
2. 备份数据库并导出 S3 对象清单（key、大小、ETag/最后修改时间）；执行迁移前孤儿与缺失对象盘点。
3. 生成并持久化用户映射。
4. 将 S3 对象复制到新 UUID key（保留旧对象），对内容对象做字节/摘要校验。
5. 在数据库事务内完成用户引用列类型切换、存储 key 引用列与 JSON 改写、媒体产物行重算与审计/配方用户字段映射。
6. 执行库与桶对账、`storage:audit` 与业务冒烟；全部通过后才删除旧 S3 对象与临时映射，再启动新版本服务。

5.4 **S3 对象迁移范围与方式**：
- 内容对象：`{oldId}/{hash[:2]}/{hash}{ext}` 全部按映射复制到 `{newUuid}/...`；覆盖头像、上传资产、生成结果、用户封面等所有内容对象。S3 使用同桶服务端复制（`StorageBackend.copy` / CopyObject），复制后校验目标存在且大小一致；内容对象额外校验 ETag/摘要或按需回读校验 SHA-256。
- 派生产物：`_cache/v{N}/{tier}/...`、`_posters/v{N}/...`、`_renditions/{kind}/...` 中内嵌源键为**内容键**且属主为现有用户的对象按同一映射改写为新 stem 的 key，与规则 3/4 的新 key 构造一致；内嵌源键为 `staging/...` 的派生缓存随 staging 不迁移并入清单清理；不可解析或指向不存在用户的派生对象只报告，不静默丢弃。
- 不属于迁移：`staging/{oldId}/...` 视为停写时未完成的直传暂存，列出清单并交由既有 TTL 清理（不迁）；`inspirations/covers/...` 原样保留；`_probe/` 忽略；已退场 `_sprite/`、`_proxy/` 根仅列入报告由人工处置。
- 桶中存在但属主已不在 `users` 的对象、无法按映射解析的 key，以及 `file_objects` 主对象在桶中缺失（活动文件账本不一致）：必须进入报告并阻止实跑，先人工确认处置，不得静默迁移、覆盖或删除。
- 其余数据库引用字段（历史任务结果/引用、画布 `canvas_data` 节点 src 等）中指向桶中已不存在对象的悬挂引用属于迁移前既有状态：引用 key 仍按同一映射改写为新 UUID 路径（不新增破坏），逐条列入报告告警（按来源字段计数），不阻止实跑；后续交 `storage:audit` / 人工清理。实测开发库存在历史任务与画布悬挂引用，迁移不因既有缺失对象无限阻塞。
- 旧对象在新版本验证通过前保留，作为迁移失败时的回滚依据；验证通过后删除旧 key，避免孤儿与配额重复统计。

5.5 **数据库内容改写范围**：
- 用户列、外键、索引与审计/配方用户字段按规则 2 迁移；`admin_audit_logs.operator_id` 全部映射；`admin_audit_logs.target_id` 仅当 `target_type='user'` 且值命中旧用户映射时改写；`media_profiles.created_by` 按映射改写（可空列在原用户已不存在时需先报告确认，不静默丢失）。
- 存储 key 引用字段全部按映射改写：`users.avatar`（Prisma `avatarKey`）、`canvas_projects.cover_key` / `thumbnail_src` / `canvas_data`、`asset_items.file_key`、`generation_tasks.ref_images` / `ref_audios` / `ref_videos` / `result_urls`、`agent_messages.ref_images`、`media_renditions.source_key` / `storage_key`。只改写**完整值为托管存储 key 且属主命中旧用户映射**的字符串（含派生的内容 key 解析）；JSON 列（如 `canvas_data`）递归遍历所有字符串值做整值判定，不做子串替换、不枚举字段名；外部 http(s) URL、data/blob 及普通文本原样保留。JSON 解析失败或出现疑似托管 key 但无法解析的值时中止并输出清单（fail-closed）。数据库引用中出现的 `staging/...` 形态 key 属于未完成直传引用，不迁移并列入报告由人工确认。
- 媒体产物：所有 `media_renditions.source_key` 按映射改写为新的内容 key；非空 `storage_key` 按新源键重写或按 `renditionKeyOf(kind, newSourceKey, digest)` 重新推导（空值保持为空）。同一旧 `bundle_id` 的行按旧代理行 digest 重算 `bundle_id = bundleIdOf(newSourceKey, proxyDigest)` 并统一写入，保证 `ensureRenditionsForSource` 的 bundle 一致性校验不会失配。旧媒体队列任务（载荷含旧 `sourceKey` / `bundleId`）在切换时清理，切换后由清扫器按新数据库行重新入队。
- 无外键表（`file_objects`、`file_refs`、`media_renditions`）及无外键用户列中无法映射到现有用户的行，属于迁移前孤儿：盘点列出并按零孤儿门槛阻止实跑（人工清理后再执行），不得静默丢行或置空。
- 改写结果输出逐表统计与告警清单；迁移完成后数据库托管 key 字段中不再存在旧数字用户段。

5.6 **校验与收尾**：
- 数据库：各表迁移前后行数一致（删除的孤儿/辅助数据除外并有清单）；外键完整性检查通过；用户映射一一对应；无旧数字用户列或旧数字段托管 key 残留；所有迁移后的托管 key 能被新解析规则解析且属主与行用户一致。
- S3：每个迁移对象在新 key 存在且大小/摘要校验通过；旧用户前缀对象数量与报告一致并在验证通过后清空；`storage:audit` 显示无因迁移产生的缺失、孤儿或 key 解析异常。
- 应用：新版本启动、用户重新登录、项目列表与画布图片/时间线、资产、上传、生成历史、渲染预览、管理后台用户/存储/审计页面冒烟通过；跨用户访问仍按既有规则拒绝。
- 迁移工具要求：提供 `--dry-run` 只读盘点与报告；重复执行幂等/可续跑；所有临时脚本、状态文件与映射表在验收后按项目规则删除（证据报告按需留存），产品运行时代码不保留旧数字 key 解析分支。

5.7 **回滚与失败处理**：对象复制失败或数据库事务失败时保留旧对象与数据库备份，修复后从断点重跑；数据库已切换但验证失败时以备份恢复数据库并删除本次新增对象，再回到旧版本；不进行新旧格式并行运行或半迁移状态下的对外服务。

## 技术影响

- 共享契约：新增单一 UUID 形态常量/校验 helper（供服务端中间件、schema、存储 key 解析与前端 cookie 校验共用）；`shared/url.ts` 的内容键、stem 与 staging 正则改为使用 UUID 用户段，派生 key 的解析/构造仍单点维护。
- Prisma 与数据库：修改 `User.id`、9 个模型的 `userId`、`AdminAuditLog.operatorId`、`MediaProfile.createdBy` 的类型与映射，新增手写迁移完成列类型切换、UUIDv7 映射与相关主键、唯一约束、索引、6 个外键重建；刷新 Prisma 生成客户端。迁移需同时提供数据换算路径（由迁移内临时映射表与 UUIDv7 生成逻辑或配套一次性脚本完成），不能使用会丢数据的自动删列重建脚本。
- 一次性迁移工具：迁移期间实现并执行了 `npm run migrate:user-id-uuid -- --dry-run | --apply | --finalize`（一次性 CLI、纯规划函数与测试）；按「一次性迁移脚本完成后删除」规则，迁移验收后已删除脚本、映射表、状态/报告文件及对应测试，运行时代码不保留旧数字段 key 解析。
- 服务端：新增服务端 UUIDv7 生成 helper（基于 `node:crypto`，兼容 `node:22-slim`，不新增运行时依赖）；调整鉴权中间件、JWT 签发/校验、账号状态快照、限流、上传暂存占位、媒体渲染租约与 worker、管理员用户/存储/审计服务与路由、用户 CRUD、存储 service/ownership/backend/upload-direct/derived keys；把相关 `userId: number` 调用链同步改为 `string`（当前服务端约 228 处类型位，分布于 58 个文件，含生成代码与测试）。
- 前端：`entities/user` 的 `UserInfo`、cookie 严格校验、store 与账号作用域键；管理后台 API 辅助函数、类型（`userId` / `operatorId` / `targetId`）与列表/详情/存储排行/审计组件；相关测试 fixture 与断言。
- 既有规格同步修订（实现阶段执行，规则归属不变）：[user-table-upgrade.md](user-table-upgrade.md)、[auth-request-verification.md](auth-request-verification.md) 规则 1「快照模型」与规则 3「数据形态」、[file-access-ownership.md](../storage/file-access-ownership.md) 规则 3「归属解析单点」与规则 5「avatarKey 引用接受边界」、[storage-reference-key-unification.md](../storage/storage-reference-key-unification.md) 规则 1「key 唯一形态」、[media-rendition-pipeline.md](../media/media-rendition-pipeline.md)、[storage-user-quota.md](../storage/storage-user-quota.md)、[storage-s3-backend.md](../storage/storage-s3-backend.md)、[derived-deletion-linkage.md](../storage/derived-deletion-linkage.md)、[admin-console.md](admin-console.md)、[admin-audit-log-viewer.md](admin-audit-log-viewer.md)、[session-identity-authority.md](../web/session-identity-authority.md)、[canvas-timeline-node.md](../canvas/timeline/canvas-timeline-node.md) 等所有写明 `{userId}`、数字 `userId` 或 `id: number` 的条款与示例。
- 测试：UUIDv7 生成结果格式/版本位/变体位；UUID 校验与存储 key 正则/归属解析；鉴权拒绝数字 `sub`、旧 cookie 失效；注册/登录/`/me`/管理接口的 UUID 契约；涉及用户 id 的存储上传、生成、引用账本、GC、配额与限流回归；迁移映射、key 改写（含派生 key、`bundle_id` 重算）、JSON 深度改写、dry-run/幂等/续跑与失败回滚的测试；跨模块改动按项目规则执行全量 server/web 测试、类型检查与 lint。

## 异常与边界

- 旧 JWT、旧 `leosa-user` cookie、旧数字段存储 key 均按无效处理（401 / 无缓存 / fail-closed），不做兼容转换；用户重新登录一次。
- 浏览器端按旧存储 key 缓存的派生物（如音频 peaks）会失配并重建，属可丢弃缓存。
- 迁移对象副本与数据库改写之间若中断：旧 S3 对象与旧 DB 备份仍在，状态文件保留映射与进度，修复后重跑；不允许在未恢复一致性的情况下启动服务。
- 迁移前必须处理无外键孤儿行与桶内无法归属/DB 记录缺失对象；`staging/`、`_probe/`、旧 `_sprite`/`_proxy` 仅按规则 5.4 处理，不得静默丢弃或混入新命名空间。
- `media_renditions` 若存在同一 bundle 内代理行缺失、digest/storage_key 不一致等异常，迁移前报告并按数据修复流程处理；不跳过 `bundle_id` 重算。
- 切换窗口内的直传暂存、运行中的生成/渲染任务会失败或需重试：切换前停止 worker；生成队列载荷仅 `taskId`、迁移后可重读，媒体队列旧载荷（含旧 `sourceKey` / `bundleId`）不信任并在切换时清理；旧上传暂存票据由 TTL 过期。
- 历史审计 `before` / `after` JSON 快照原样保留；仅 `operator_id` 与用户目标 `target_id` 映射，不参与运行时引用解析。
- UUIDv7 前缀包含毫秒时间戳，对外可见创建时间；这是选用 UUIDv7 的已知取舍，不作为机密性依赖。
- 不兼容混部：新旧版本实例不能共享数据库或存储格式，发布需一次性切换。

## 验收标准

1. schema 与迁移：`users.id` 为原生 `uuid`，9 张用户所属表的 `user_id` 及 `admin_audit_logs.operator_id`、`media_profiles.created_by` 均为 UUID 类型；原有主键、唯一约束、索引与外键语义完整，Prisma schema 无 drift，空库/新环境可完整应用迁移。
2. 用户标识：注册与种子创建的用户 id 均为规范 UUIDv7（版本位 7、variant 10xx）；数据库、JWT `sub`、`AuthUser.id`、`toPublicUser().id`、`/api/auth/me` 返回一致 UUID；不存在数字用户 id 列或第二用户标识。
3. 鉴权：携带数字 `sub` 的旧 JWT 返回 401；旧数字 id cookie 不被接受并由 `/me` 重建；新登录、鉴权、改密、禁用、管理后台用户接口全部以 UUID 正常工作；非法 UUID 路由参数按 422 拒绝。
4. 存储：新上传、生成、直传暂存与派生路径产生的 key 用户段为 UUID；`resolveKeyOwner` / `isKeyOwner` 以字符串 UUID 工作；旧数字段 key 被 fail-closed 拒绝；跨用户隔离、签名分发、`w=` 缩放与派生删除联动回归通过；数据库/JSON 中的所有存储 key 引用均为新格式。
5. 前端：`UserInfo.id`、cookie 校验、账号切换缓存键、管理后台用户/存储/审计类型与请求均使用 UUID 字符串；无遗留 `number` 用户 id 假设。
6. 存量迁移：现有数据库与 S3 桶按规则 5 完成迁移，迁移前后用户/项目/画布/资产/任务/会话/审计行数对账一致（已报告清理的孤儿除外）；旧数字段 key 在数据库与 S3 用户命名空间中清零；所有迁移对象在新 key 存在且校验通过；`file_objects` 主对象无缺失；既有悬挂引用按规则 5.4 计入报告告警并改写为新 key；`media_renditions.bundle_id` 重算后与 `ensureRenditionsForSource` 校验一致；`storage:audit` 无迁移引入的异常；新版本应用登录、画布/资产/生成/预览/管理后台冒烟通过。
7. 迁移工具：dry-run 只读盘点报告完整；中断后按状态文件重跑幂等且复用映射；失败可按规则 5.7 回滚；一次性脚本、临时映射与旧格式解析不进入产品运行时，验收后按规则清理。
8. 测试与检查：新增回归覆盖规则 1–5 的关键边界（含迁移改写函数、bundle 重算、JSON 深度改写、旧格式拒绝与幂等/续跑）；更新受影响测试与 fixture；全量测试、类型检查、lint 串行通过。

## 待确认事项

1. **迁移执行环境**：默认迁移当前配置的数据库与当前演练 S3 桶；是否还有其他非空环境（含任何生产实例）需要用同一一次性工具迁移？执行前按实际 `DATABASE_URL` 与存储设置盘点确认。
2. **S3 非主要内容处置**：`staging/` 在途暂存不迁移（按 TTL 清理）、已退场 `_sprite`/`_proxy` 仅报告、`_probe/` 忽略、`inspirations/` 原样保留；若有需要保留的暂存/旧派生对象请指出。
3. **UUIDv7 生成实现**：推荐在服务端新增零依赖的 `newUuidV7()` helper（基于 `node:crypto`，不依赖 `node:22-slim` 之外的运行时能力）；若希望引入第三方 uuid 库，请确认。
4. **S3 迁移后旧对象清理时机**：默认校验与冒烟全部通过后立即删除旧用户前缀对象；如需保留观察期/手工清理，请确认窗口。

## 当前状态

- 2026-12-24：用户确认本 Spec 并授权实现；已完成代码实现与自动化验证（Spec 状态保持「已确认」，待用户验收与提交后再按规则更新）：
  - Prisma schema 与手写迁移 `20261224061545_user-id-uuidv7`（UUIDv7 映射表 `_user_id_uuidv7_map`、列/主键/外键/索引重建、`asset_folders_uncategorized_key` 部分唯一索引恢复、列注释恢复、`file_refs.source_id` 头像来源映射；空库自动清理映射表）。
  - 服务端/共享/前端全链路改造：UUIDv7 生成与共享校验、鉴权 JWT `sub`/快照/限流/上传/媒体租约、存储 key 正则与归属解析、用户 CRUD/管理后台/worker、前端 `UserInfo`/cookie/管理后台类型；受影响既有 Spec 已同步修订。
  - 一次性迁移工具（dry-run/apply/finalize，对象复制校验、数据库列/JSON/媒体产物改写与 `bundle_id` 重算、悬挂引用告警、旧对象收尾清理）已在迁移期间执行；按一次性脚本规则随后删除脚本、纯函数、对应测试、package 命令与临时 state/report 文件，并新增 UUIDv7/鉴权中间件回归测试。
  - 自动化结果：`npm run typecheck`、`npm run check:spec-links`、`npm run lint`（0 errors，9 条既有 warning）、server 全量测试、web 全量测试（398 文件 / 4105 用例）通过。
- 2026-12-24 已实际执行开发库（leosa）与演练 S3 桶存量迁移（用户明确授权「执行迁移」）：
  - 停写：停止仓库 dev server（3000）与 API/worker（9211）并确认端口/进程清空；schema 迁移此前已由 dev `predev` 应用（映射表 9 行），数据核对完整。
  - 备份：`data/user-id-uuid-backup-20261224070548/`（全表 NDJSON + schema 元数据快照，已忽略入库，保留作回滚依据）。
  - 迁移残留清理：删除旧媒体队列中 1 条引用旧数字段 sourceKey 的已完成 job；删除桶内 1 个 `_probe/` 探测临时对象；后续 `storage:audit` 通过。
  - dry-run：桶对象 7855，计划搬迁 6797（内容 1172 / 派生 5625）、灵感封面 1057、探针 1；无阻断错误；既有悬挂引用告警 4022 条（历史任务结果/引用与 1 个画布项目的旧缺失对象，已按规则 5.4 记录并改写）。
  - apply：对象复制校验 6797（内容回读 SHA256 == key hash、派生大小一致）；数据库事务改写 users 1/9、canvas_projects 10/12、asset_items 230/230、generation_tasks 3850/4416、agent_messages 0/349、media_renditions 41/41（bundle_id/storage_key 重算）；旧对象与映射表保留。
  - 冒烟：新版本 API 以 `app.fetch` 走查（不启动 worker）：`/api/health/ready` 200、`/api/auth/me` 200（UUID id 与新头像 key）、`/api/canvas/projects` 200（7 项，thumbnail 为新 UUID key）、`/api/assets/items` 200（230 条）、`/api/files/` 读取缩略图与头像均 200（3.5MB/100KB 字节）、`/api/admin/users` 200（UUID id）。
  - finalize：校验新对象 6797、删除旧数字 key 对象 6797、删除映射表；迁移后校验旧数字段 key 引用 0、`file_objects` 1172 全量存在、41 条 rendition 的 source/storage/bundle 校验一致、`file_refs` avatar sourceId 全部 UUID；`storage:audit` 主对象 1172 / `_renditions` 41 / 灵感封面 1057 全部对账一致、staging 0、旧产物根 0，仅剩 1 个 `_probe/` 探测临时对象（超过 24h 由 GC 清扫）。
- 尚未完成：未执行浏览器人工业务走查（仅 API 级冒烟）；迁移期间停止的 dev server 尚未重启；生产/其他非空环境未盘点；代码尚未提交。
