# Media Rendition Pipeline（代理与雪碧图产物登记、异步生成）

状态：已实现（2026-12-12 修订：用户确认按「单行可更新配方 + 产物配方快照」与「7 天宽限期 superseded GC」实施；用户 2026-12-12 确认验收通过并改为「已实现」。2026-12-13 用户「按推荐定稿」确认 `timeline-proxy-first-media.md`：`proxy.scrub` 目标升级为编辑档（`maxShortSide=720`、CRF28、AAC 128k、1s GOP），消费方扩至预览/播放/音频/波形/胶片条；2026-12-13 阶段 A 已实现 schema、默认播种、worker 宽度计算与 `media_profiles.proxy.scrub` 行更新，已随 `7f33fac5` 提交并推送）。2026-12-13 用户确认 `timeline-proxy-only-editing.md`：时间线消费方改为编辑期单一代理源，生成触发前移到「视频源加入时间线」；本文 5.3 / 5.4、非目标、关系段与当前状态已按该 Spec 修订，配方、schema、digest、队列与接口契约不变。


> 2026-12-24 修订（[user-id-uuidv7.md](../platform/user-id-uuidv7.md) 规则 2「数据库用户引用」、规则 3「鉴权、会话与运行时键」）：`media_renditions.user_id` 与 `media_profiles.created_by` 改为 UUID（`String @db.Uuid`），按用户租约键 `leosa:rendition:user:<userId>` 的 userId 段为 UUID 文本；其余登记/状态机语义不变。

## 目标

1. 把画布视频节点编辑面板使用的预览代理（proxy）与帧序列雪碧图（storyboard sprite）从「请求链路里的临时缓存」改为「DB 登记、队列生成、可查询状态的媒体产物（rendition）」。
2. 打开面板不再触发同步转码：首次请求只登记并返回状态，生成在独立 worker 中执行；后续请求与进程重启后直接读 DB。
3. 产物身份由「配方摘要（recipe digest）」决定，不再维护 `PROXY_VERSION` / `SPRITE_VERSION` 手工版本号；输出参数或渲染器变化自动派生新键。
4. 渲染管线内每个源视频至多做一次全量源解码：先生成代理，雪碧图从代理派生；删除雪碧图路径上的第二次全量体检解码。
5. 渲染参数从代码常量迁移为可版本化的数据（`media_profiles`），为将来管理后台提供稳定的写入口。
6. 新增数据库表必须提供详细描述：本 Spec 逐表说明用途、字段语义、约束、索引与生命周期；Prisma schema 使用 `///` 注释；SQL 迁移写入 `COMMENT ON TABLE` / `COMMENT ON COLUMN`。

## 范围

- 新增 `media_profiles`（版本化渲染配方）与 `media_renditions`（产物登记与任务状态）两张表及迁移。
- 新增配方服务、产物登记服务、异步渲染队列与 worker、`POST /api/files/video-previews` 接口。
- 代理与雪碧图的产物键、归属解析、可读键域、删除联动与 GC 规则迁移到 `_renditions/` 命名空间。
- 前端合并 `useVideoProxy` + `useFrameSprite` 为单一状态 Hook，改为轮询与手动重试；两个编辑面板迁移。
- 时间线编辑期的预览、播放、音频、波形与胶片条按 [timeline-proxy-only-editing.md](../canvas/timeline/timeline-proxy-only-editing.md) 消费单一 `proxy.scrub` 编辑源；代理生成触发前移到「视频源加入时间线」（仍复用本接口，不新增接口/队列/表）。
- 删除旧的同步代理/雪碧图路由、旧键构造、旧手工版本常量。
- 新增一个运行期设置：媒体渲染 worker 并发上限。
- 相关单测、集成测试、浏览器走查与 Spec 更新。

## 非目标

- 时间线编辑期的预览、播放、音频、波形与胶片条按 [timeline-proxy-only-editing.md](../canvas/timeline/timeline-proxy-only-editing.md) 使用单一代理编辑源：未就绪/失败显示占位，不自动回退 [timeline-range-media-source.md](../canvas/timeline/timeline-range-media-source.md) 的原源 Range；原源只用于导出与用户显式手动降级。时间线视频胶片条按 [canvas-timeline-node.md](../canvas/timeline/canvas-timeline-node.md) 10.15.3.6、预览定位按 [timeline-preview-proxy.md](../canvas/timeline/timeline-preview-proxy.md) 消费同一 `proxy.scrub`（短代理 Blob、长代理 Range）。均不新增接口/队列/表；`proxy.scrub` 编辑档配方参数按本文规则 1 执行。
- 不把代理生成放到浏览器（不做客户端转码）。
- 不改变 `_cache`（缩略图档位）与 `_posters`（海报母版）管线。
- 不改变截帧、片段截取、画面裁剪、变速、分离音轨等编辑接口。
- 不提供进度百分比、取消按钮或管理后台 UI（本期；接口与数据结构不阻碍后续增加）。
- 不迁移/回填旧 `_proxy` / `_sprite` 产物：旧键不再被读取，按部署清理；产物按需重生成。
- 不承诺跨 ffmpeg 构建的字节级确定性；摘要标识「配方」，不是「字节」。
- 不做代理的 LRU 容量淘汰与 per-user 存储配额（后续独立 Spec）。
- 不引入 CDN 或新的分发协议。

## 术语

| 术语 | 含义 |
| --- | --- |
| 配方（profile） | 一组渲染参数，按 kind 区分（proxy / sprite）；每个 id 一行、可直接更新；产物行保存创建时的配方快照 |
| 配方摘要（digest） | 对「kind + 输出参数 + 渲染器版本 + 依赖摘要」做规范化 JSON 的 SHA-256；产物身份的唯一来源 |
| Rendition | 某个源对象在某个配方摘要下的一件产物；对应 `media_renditions` 一行 |
| Bundle job | 同一个源的一次渲染任务，按顺序产出代理与雪碧图；不是独立表，由两个 rendition 行与一个 BullMQ job 表达 |
| 活跃配方 | 同一 profile id 当前生效的行；创建 rendition 时把 params / runtime 快照进产物行 |
| 孤儿 | 对象存储中存在、但 `media_renditions` 没有对应行的 `_renditions/` 对象 |

## 已验证事实（2026-12-12，只读代码审计）

1. 代理路由同步生成：`createMediaEditRoute` 的 `run` 内完成探测、`ensureArtifact` 与 ffmpeg；请求一直挂到产物就绪（原 `server/http/routes/video-proxy.ts`，已删除）。
2. 雪碧图路由同步生成，并在生成前执行一次 `probeVideoIntegrity` 全量解码（原 `server/http/routes/frame-sprite.ts`，已删除）。
3. 代理宽度 480、GOP 1 秒、crf 30、preset veryfast、AAC 96k；雪碧图格宽 160、每 0.5 秒一格、8–20 格、WebP q78；全部是代码常量（[video-frames.ts](../../server/services/storage/video-frames.ts)）。
4. 产物键为 `_proxy/..._w{width}v{version}.mp4`、`_sprite/..._c{count}v{version}.webp`，版本号为手工常量 `PROXY_VERSION = 3` / `SPRITE_VERSION = 2`。
5. `precheck` 只有在源元数据、产物元数据、产物 `stat` 三者同时命中内存缓存时才跳过源租约；任一缓存未热即进入完整链路（原 `server/http/routes/video-proxy.ts:94`、`server/http/routes/frame-sprite.ts:130`，已删除）。
6. `acquireMediaFile` 在 S3 后端把整份源下载到工作区临时文件；`ensureArtifact` 只有进程内单飞，没有持久化状态、没有跨实例去重（[media-source.ts](../../server/services/storage/media-source.ts:42)、[artifact.ts](../../server/services/storage/artifact.ts:51)）。
7. 元数据、完整性结论与在途表全部是进程内存；重启后即使对象存在也会重新探测、重新下载源。
8. 雪碧图响应中的 `cell_width` 来自当前代码常量，不是产物元数据；`count` 在文件名中，`cell_width` 不在，参数调整而版本号未 bump 时会出现「新几何 + 旧图」。
9. 四根派生产物由 `storage.derived_ttl_hours` 统一按龄清扫（默认 30 天）；活跃读取不刷新 `lastModified`，仍在使用中的代理也会被删除并重生成（[derived-deletion-linkage.md](../storage/derived-deletion-linkage.md) 规则 4）。
10. 前端 `useVideoProxy` 同步等待最长 150 秒；`useFrameSprite` 独立请求同一源；两个面板都要求代理可播放后才解锁 scrub（原 `web/src/features/canvas/hooks/use-video-proxy.ts`、`use-frame-sprite.ts`，已删除）。
11. 落库入口 `persistFileObject` 是上传、AI 下载与派生剪辑的唯一写入点；视频落库时同步生成海报母版，证明 ingest 阶段已有「产生产物」的先例（[persist.ts](../../server/services/storage/persist.ts)）。
12. 现有 BullMQ 队列遵循「DB 是任务状态真源、Redis 只派发、`jobId` 去重、stalled 恢复」的成熟模式（[queue.ts](../../server/services/worker/queue.ts)、[worker.ts](../../server/services/worker/worker.ts)、[task-queue-bullmq.md](../platform/task-queue-bullmq.md)）。

## 业务规则

### 1. 数据模型与表描述规范

#### 1.1 媒体配方表 `media_profiles`

**用途**：保存按 kind 区分的当前渲染配方，每个 id 一行、可直接修改。配方变化不影响在途任务：创建 `media_renditions` 行时把当时的 `params` / `runtime` 快照写入行内，worker 按快照渲染（见 1.2）。

**写入点**：启动时播种默认配方（不存在才插入）；未来的管理后台或维护脚本直接 UPDATE `params` / `runtime`。不保留配方修订历史；某件产物由哪份配方生成，以它所在 rendition 行的快照为准。

**读取点**：`POST /api/files/video-previews` 读取当前配方并创建 rendition 行（同时写入快照）；渲染 worker 只读行内快照，不再回读本表。

> 字段名为 Prisma 模型字段；数据库列名按项目约定以 `@map` 映射为 snake_case（如 `userId` → `user_id`）。1.3 的 `COMMENT ON COLUMN` 使用数据库列名。

| 字段 | 类型 | 可空 | 默认 | 含义与约束 |
| --- | --- | --- | --- | --- |
| `id` | `String` | 否 | — | 配方稳定标识，格式 `<kind>.<name>`，如 `proxy.scrub`、`sprite.storyboard`。主键；同一 id 不得更换语义或 kind；不得复用已废弃 id |
| `kind` | `String` | 否 | — | `proxy` 或 `sprite`；决定校验 schema、渲染器与输出扩展名 |
| `params` | `String` | 否 | — | 规范化 JSON 文本；只放影响输出的参数；按 kind 的 zod schema 校验；不得包含凭据、URL 或用户数据；修改直接 UPDATE，后续请求按新摘要创建产物 |
| `runtime` | `String` | 否 | — | 运行参数 JSON 文本（如 `timeoutSeconds`）；按 kind 的 zod schema 校验；不参与摘要；不得包含凭据、URL 或用户数据 |
| `note` | `String` | 是 | `null` | 当前配方的说明（播种 / 管理端备注）；不参与摘要 |
| `createdBy` | `String`（UUID） | 是 | `null` | 最近一次修改的管理员 userId；`null` = 系统播种 |
| `createdAt` | `DateTime` | 否 | `now()` | 行创建时间 |
| `updatedAt` | `DateTime` | 否 | `now()` | 最近一次修改时间；UPDATE 时自动更新 |

**索引与约束**：

- 主键 `id`。
- 不在本表存 digest：摘要包含代码侧 `rendererVersion`，存下来会随代码升级过期；摘要一律在创建 rendition 时计算（见规则 2）。

**生命周期**：播种（不存在才插入）→ 直接 UPDATE 当前配方 → 不保留历史修订。旧产物按 digest 独立存在；配置回滚时对应 digest 的行在宽限期内可直接复用，过期后重新生成（见 7.6）。

**默认播种**（不存在才插入；参数可被后续 UPDATE 覆盖）。每个顶层键对应一个 profile id 的一行；`params` 与 `runtime` 分别保存对应的内层对象：

```json
{
  "proxy.scrub": {
    "params": {
      "maxShortSide": 720,
      "gopSeconds": 1,
      "video": { "codec": "libx264", "preset": "veryfast", "crf": 28, "container": "mp4" },
      "audio": { "codec": "aac", "bitrateKbps": 128 }
    },
    "runtime": { "timeoutSeconds": 900 }
  },
  "sprite.storyboard": {
    "params": {
      "source": "proxy",
      "cellHeight": 128,
      "secondsPerFrame": 0.5,
      "minFrames": 8,
      "maxFrames": 64,
      "format": "webp",
      "quality": 78
    },
    "runtime": { "timeoutSeconds": 120 }
  }
}
```

> 2026-12-13 已实现（阶段 A）：`proxy.scrub` 升级为编辑档——`maxShortSide: 720`（按短边钳制，横竖屏一致，不放大源）、`video.crf: 28`、`audio.bitrateKbps: 128`，`gopSeconds: 1` 与容器不变。目标值以本规则上方默认播种为权威（由 `timeline-proxy-only-editing.md` 继承并保留）；`proxyParamsSchema`、默认播种、worker 目标宽度计算与既有 `media_profiles` 行已同步更新，不新增 profile、表或迁移。上方默认值即当前代码与播种值。

> 2026-12-13 已实现（统一雪碧图）：`sprite.storyboard` 升级为格高驱动、多行拼图——`cellHeight: 128`、`maxFrames: 64`，移除 `cellWidth`，格宽由格高与源显示宽高比推导；雪碧图渲染器版本升为 2（`SPRITE_RENDERER_VERSION = 2`）。参数与版本共同改变摘要，旧摘要产物按 7.6 在宽限期后回收（见 2.1、7.6）。既有部署由数据迁移 `UPDATE media_profiles ... WHERE id = 'sprite.storyboard'` 升级配方行；播种仍只插入缺失行、不覆盖，上方默认值即当前代码与播种值。采样与几何语义见 `timeline-sprite-filmstrip.md` 规则 2。

#### 1.2 产物登记表 `media_renditions`

**用途**：一件产物一行，是「是否已生成、对象键是什么、输出几何是什么、失败原因是什么」的唯一真相。它同时承担工作项状态；BullMQ 只负责派发，不承担状态。

**写入点**：

- HTTP 接口：按当前配方 create `pending` 行（唯一键冲突时读回既有行，不更新），同时写入 `recipeParams` / `recipeRuntime` 快照。
- 渲染 worker：`pending → running`、写 `storageKey` / `metadata`、`running → ready|failed|pending`。
- 清扫器：重试到期、把停滞的 `running` 重新排队。
- 源删除 / GC：删除行（并删除对象）。

**读取点**：HTTP 状态查询与就绪响应；worker 的依赖检查；GC 删除。

| 字段 | 类型 | 可空 | 默认 | 含义与约束 |
| --- | --- | --- | --- | --- |
| `id` | `String` | 否 | `cuid()` | 行 id；日志与任务载荷使用；跨重试稳定 |
| `userId` | `String`（UUID） | 否 | — | 源对象归属用户；创建时由源键解析；必须等于源键首段；用于按用户调度与清理 |
| `sourceKey` | `String` | 否 | — | 源内容对象的存储键（内容寻址）；必须是合法内容键，不接受 URL、staging、派生键；不存签名参数 |
| `kind` | `String` | 否 | — | `proxy` 或 `sprite` |
| `profileId` | `String` | 否 | — | 创建时采用的配方 id；仅记录来源，不建外键 |
| `recipeParams` | `String` | 否 | — | 创建时 `media_profiles.params` 的规范化 JSON 快照；worker 按此渲染；摘要按同一份参数计算 |
| `recipeRuntime` | `String` | 否 | — | 创建时 `media_profiles.runtime` 的规范化 JSON 快照（超时等执行限制）；不参与摘要 |
| `rendererVersion` | `Int` | 否 | — | 创建时的渲染器代码版本；参与 digest；worker 执行前与当前常量比对，不一致即判定该行过期 |
| `digest` | `String` | 否 | — | 创建时的配方摘要（含 `rendererVersion`；雪碧图摘要包含代理摘要，见规则 2）；与 `(sourceKey, kind)` 共同构成唯一键 |
| `bundleId` | `String` | 否 | — | 同一源、同一代理摘要的代理行与其全部雪碧图行共享（雪碧图配方变化不改变 Bundle）；等于队列 `jobId`（规则 3.2），用于清扫器成组加载与去重；代理配方变化产生新 Bundle，旧 Bundle 独立 |
| `status` | `String` | 否 | `pending` | `pending` / `running` / `ready` / `failed`；状态机见本节；不设置「取消」态，删除即移除行 |
| `storageKey` | `String` | 是 | `null` | 产物对象键；进入 `running` 前先写入（意图），`ready` 时对象必须经 `stat` 复核存在；`pending` / `failed` 保留上次尝试的键供重试复用；唯一索引（允许多个 NULL） |
| `metadata` | `String` | 是 | `null` | 产物元数据的 JSON 文本；`status=ready` 时必填；代理与雪碧图字段见 1.5；API 响应的几何信息只从这里读，不读代码常量 |
| `errorCode` | `String` | 是 | `null` | 最近一次失败的错误码；`status=failed` 时必填；`pending` 可保留上次可重试失败的码；`running` / `ready` 为 `null` |
| `attempts` | `Int` | 否 | `0` | 已开始的渲染次数；进入 `running` 时 +1；不因手动重试清零（保留审计） |
| `notBefore` | `DateTime` | 是 | `null` | 下一次允许尝试的时间；退避与手动重试使用；`pending` 且未到点时清扫器不派发 |
| `startedAt` | `DateTime` | 是 | `null` | 最近一次开始渲染的时间 |
| `heartbeatAt` | `DateTime` | 是 | `null` | worker 最近心跳；渲染期间每 30 秒更新；停滞清扫依据；非 `running` 时为 `null` |
| `finishedAt` | `DateTime` | 是 | `null` | 最近一次渲染尝试结束的时间（进入 `ready`、`failed` 或可重试失败回退 `pending`）；`pending` 重试时保留，作为上一次尝试的结束时间 |
| `lastAccessedAt` | `DateTime` | 是 | `null` | 最近一次被 API 返回给客户端的时间；只作将来 LRU 参考，不参与当前删除规则 |
| `createdAt` | `DateTime` | 否 | `now()` | 行创建时间 |
| `updatedAt` | `DateTime` | 否 | `now()` | 最近状态变化时间；不用于停滞检测（以 `heartbeatAt` 为准） |

**索引与约束**：

- 唯一索引 `(sourceKey, kind, digest)`：保证同一源、同一产物种类、同一配方只有一行；并发 upsert 冲突时读取既有行。
- 唯一索引 `storageKey`：防止两行指向同一对象（NULL 不冲突）。
- 普通索引 `(status, notBefore)`：清扫器扫描到期任务。
- 普通索引 `bundleId`：清扫器按 Bundle 成组加载；一个 Bundle 含一条代理行与零到多条雪碧图行（通常两行）。
- 普通索引 `(userId, status)`：诊断与将来按用户限额。
- `(sourceKey, kind, digest)` 的最左前缀已覆盖按 `sourceKey` 删除的查询，不另建 `sourceKey` 单列索引。
- 不建到 `media_profiles` 的外键：配方是单行可更新的当前配置，行的历史语义由 `recipeParams` / `recipeRuntime` 快照与 `digest` 保证。
- 应用层约束：创建 rendition 时校验快照参数按所属 kind 的 zod schema 合法，且与 `digest` 由同一份参数算出。

**状态机**：

| 当前 | 事件 | 下一状态 | 附带写入 |
| --- | --- | --- | --- |
| `pending` | worker 取得任务与用户租约 | `running` | `attempts += 1`、`startedAt = now`、`heartbeatAt = now`、`storageKey` = 本行 digest 派生键，清空 `errorCode` / `notBefore` |
| `running` | 上传成功且元数据探测成功 | `ready` | `storageKey`、`metadata`、`finishedAt`，清空 `errorCode` / `notBefore` / `heartbeatAt` |
| `running` | 可重试失败且 `attempts < 3` | `pending` | `errorCode`、`notBefore = now + 退避`、`finishedAt`，清空 `heartbeatAt` |
| `running` | 不可重试失败或 `attempts >= 3` | `failed` | `errorCode`、`finishedAt`，清空 `notBefore` / `heartbeatAt` |
| `failed` | 用户手动重试 | `pending` | 清空 `errorCode` / `notBefore`，`attempts` 保留 |
| `pending` | 到期清扫器重新派发 | `pending` | 无（或更新 `notBefore = null`） |
| 任意 | 源删除 / GC | 行删除 | 对象删除成功则删行；失败保留行并记日志（见规则 7.2） |

**生命周期**：

- 行在首次预览请求时创建；源对象删除时删除。
- 配方变化产生新 digest → 新行、新对象；旧 digest 的行不再被 API 返回，超过宽限期由 7.6 回收；在途行按创建时快照完成。
- 失败行保留，供手动重试与诊断；源删除时一并删除。

#### 1.3 表描述规范（强制）

新建数据库表时，必须同时满足以下三条，缺一不可：

1. **Spec**：本文件按表给出用途、写入/读取点、逐字段语义与约束、索引、状态机与生命周期；字段变更同步更新本节。
2. **Prisma schema**：每个 model 与每个字段使用 `///` 文档注释，注释内容与本节一致；不得只写字段名。
3. **数据库注释**：迁移 SQL 必须包含 `COMMENT ON TABLE` 与每个字段的 `COMMENT ON COLUMN`（PostgreSQL），使用中文完整描述用途与约束。验收时以 `\d+ <table>` 或 `obj_description` / `col_description` 能读到描述为准。

后续迁移修改字段或约束时，必须同步更新 Spec、Prisma 注释与数据库注释；不允许出现「代码有注释、库内没有」或反之。

#### 1.4 不新增其他表

- 不新增媒体任务表：任务状态由 `media_renditions` 行表达，BullMQ 只派发。
- 不改 `file_objects`：产物不是内容对象，不参与引用计数。
- 不把配方塞进 `system_settings`：它是结构化、可版本化数据，不是扁平 KV。

#### 1.5 `metadata` JSON 形态

`media_renditions.metadata` 按 `kind` 使用固定字段；写入前用 zod 校验，读取时再次校验。校验失败的接口返回 `failed` 并记录日志，不返回半成品 URL。

代理：

```json
{ "width": 480, "height": 270, "fps": 25, "duration": 12.48, "size": 1048576 }
```

雪碧图：

```json
{
  "count": 25,
  "cell_width": 228,
  "cell_height": 128,
  "columns": 5,
  "rows": 5,
  "duration": 12.48,
  "fps": 25,
  "truncated": false,
  "declared_duration": 12.48,
  "size": 524288
}
```

`duration` 为可解码时长（秒），`fps` 为探测帧率、探测不到时为 `null`（代理编码 GOP 回退 25 不写入 metadata），`size` 为对象字节数；`truncated` 与 `declared_duration` 只用于雪碧图。`cell_width` / `cell_height` 为单元格物理像素，`columns × rows` 为多行网格排布（`columns` 为列数、`rows` 为行数，`rows = ceil(count / columns)`）；客户端只按这些字段裁格，不按代码常量或图片宽度反推几何（`timeline-sprite-filmstrip.md` 规则 2.3）。字段只增不改语义；新增字段时同步更新本节、Prisma `///` 与数据库注释。

### 2. 配方摘要与产物键

2.1 摘要计算：

```text
digest = sha256Hex(canonicalJson({
  kind,
  params,            // 创建时的输出参数快照（不含 runtime）
  rendererVersion,   // 代码常量；ffmpeg 命令模板变化时 +1
  dependsOn          // 仅 sprite：创建时的代理摘要快照；proxy 为 null
}))
```

- `canonicalJson`：对象键按字典序递归排序、无多余空白、UTF-8；数字按 JSON 规范输出。
- `runtime`（超时等执行限制）不参与摘要：调整超时不得使已有产物失效。
- `rendererVersion` 是代码常量，位于渲染器模块，按 kind 各一个；它是「配方摘要」的一部分，**不是**每件产物的手工版本号。
- 摘要只在创建 rendition 时计算，并把当时使用的 `params` / `runtime` 快照与 `rendererVersion` 写入行；worker 直接按行内快照渲染，执行前与当前常量比对，跨部署的在途行按规则 3.3 失效，避免用新渲染器写旧配方身份。
- 代理摘要不依赖雪碧图；雪碧图摘要依赖代理摘要，因为代理像素变化必然改变雪碧图。
- `bundleId` 是调度标识，不参与 digest；digest 只标识单个产物配方。`bundleId` 只绑定源与代理摘要，因此雪碧图配方单独升级时复用的代理行与新雪碧图行仍属同一 Bundle。
- 摘要只标识配方，不承诺跨 ffmpeg 构建的字节一致；多实例滚动升级期间同一摘要的产物可能由不同构建生成，但都满足同一配方。
- 2026-12-13 雪碧图渲染器升为 v2（格高驱动、多行拼图）并同步更新 `sprite.storyboard` 参数（规则 1.1）：参数与 `rendererVersion` 变化产生新摘要，旧摘要产物不再被接口返回，按 7.6 在宽限期后回收；宽限期内已签发 URL 仍可读取。依赖代理摘要的 `dependsOn` 语义不变。

2.2 产物键：

```text
_renditions/{kind}/{源键去扩展名}_{digest 前 16 位十六进制}.{ext}
```

- `kind`：`proxy` / `sprite`；`ext`：代理 `mp4`、雪碧图 `webp`（v1 固定）。
- 源键必须是内容键；staging、派生键与其他命名空间不得进入本管线。
- v1 配方校验固定 `proxy.container=mp4`、`sprite.format=webp`、`sprite.source=proxy`；更新配方或启动校验不通过即失败，避免扩展名与参数漂移。
- 16 位十六进制用于键名可读性与路径长度；完整摘要存 DB。同前缀碰撞概率约 2^-64；对象归属由完整摘要 + `storageKey` 唯一约束保证，`stat` 只核对存在与大小；若 `storageKey` 唯一约束冲突，任务失败并告警，不静默覆盖，也不设计动态扩展键格式。
- 键的构造、解析、枚举前缀统一收敛在 `server/services/storage/derived-keys.ts`，禁止第二份字面量。
- 归属解析：去掉 `_renditions/{kind}/` 与末尾 `_{16 hex}.{ext}` 后，剩余部分必须是合法内容键去扩展名；否则 fail-closed。`_renditions` 加入可读键域；旧 `_proxy` / `_sprite` 不再属于可读键域（404）。

### 3. 异步任务与调度

3.1 队列：新增 `media-renditions`，前缀沿用 `leosa:queue:`；独立 Worker 实例，不复用 `worker.max_concurrency`。Worker 并发读取新设置 `media.rendition_worker_concurrency`（int ≥1，默认 2，重启生效）。BullMQ job 的 `attempts` 固定为 1：业务重试完全由 DB `notBefore` + 清扫器驱动，BullMQ 不自动重试，避免与 DB 退避叠加出并发渲染；stalled 配置沿用 generation worker（lock 30s / stalledInterval 30s / maxStalledCount 2）。

3.2 任务载荷与去重：

```json
{ "bundleId": "...", "sourceKey": "...", "proxyRenditionId": "...", "spriteRenditionIds": ["..."] }
```

- `jobId = bundleId = sha1("bundle|" + sourceKey + "|" + proxyDigest)`，稳定且跨实例一致；代理行与依赖它的全部雪碧图行在创建时写入同一 `bundleId`。雪碧图摘要不参与 Bundle 身份：雪碧图配方单独升级时代理行按唯一键复用，新旧雪碧图行仍属同一 Bundle。
- 同一源、同一代理配方只有一个在途任务；重复入队被 `jobId` 去重。清扫器按 `bundleId` 成组加载一条代理行与零到多条雪碧图行，不依赖 digest 反推依赖关系。`spriteRenditionIds` 只是派发时的目标快照；worker 以 `bundleId` 重新读取该 Bundle 下的行，不信任过期载荷。
- 入队先调用重激活原语：同 `jobId` 处于 completed / failed 时先移除再添加，active / waiting / delayed 时忽略；与 generation 队列共用同一重激活实现（抽取共享函数），不复制状态判断。
- DB 是状态真源：入队失败只记日志，行保持 `pending`，由清扫器重激活；创建侧不返回 503。

3.3 执行顺序（Bundle）：

1. 按 `bundleId` 读取代理行与其全部雪碧图行及行内配方快照；代理行不存在（源已删）则任务结束；全部行均 `ready` 则任务结束（清扫器产生的过期任务）。仍有待渲染件时，校验其 `rendererVersion` 与当前常量一致；不一致的行置 `failed`（`video_previews.renderer_changed`，不可重试），不执行渲染；若已无可渲染件则任务结束。待渲染件的 `notBefore` 未到期时，按最近到期时间 `moveToDelayed` 并让出，不提前渲染。
2. 取得按用户租约（Redis `SET NX PX`，键 `leosa:rendition:user:{userId}`，值为随机 token，TTL 90 秒；进入 `running` 后每 30 秒心跳续期）。续期与释放都用 Lua 比较 token 后 `PEXPIRE` / `DEL`，避免租约过期后误续或误删其他 worker 的租约；心跳发现 token 已丢失时中止本任务并按可重试失败处理。取不到则 `moveToDelayed(now + 5s)` 并让出 worker 槽，不占槽等待。任务结算或让出时释放自己的租约。90 秒 TTL 保证崩溃 worker 的租约在约 1 分钟内释放，不会让同一用户等待半小时。
3. 取渲染输入：先按待渲染件的 `storageKey`（行内已有则用，否则由 `digest` 派生）`stat` 并探测元数据。代理对象缺失或探测失败且代理待生成时，`acquireMediaFile(sourceKey)` 取一次源（本地后端给路径，S3 下载到工作区，任务结束释放；期间持续心跳）；代理已 `ready` 且仅雪碧图待生成、雪碧图对象缺失或探测失败时，只读取/下载已就绪的代理对象。对象已存在且探测成功时不取源。
4. 代理：持久化 `storageKey` 意图；若对象已存在（size > 0）且元数据探测成功，跳过渲染直接置 `ready`；否则探测源元数据（fps/时长，轻量）→ `runFfmpegHeavy` 按代理配方生成（期间每 30 秒更新 `heartbeatAt`）→ 探测产物元数据 → 上传 `_renditions/proxy/...` → `stat` 复核 → 行置 `ready`。
5. 雪碧图：逐条处理本 Bundle 下待渲染的雪碧图行。持久化 `storageKey` 意图；若对象已存在且元数据探测成功则直接置 `ready`；否则从本任务临时代理文件或代理对象按该行配方采样 → 上传 → `stat` 复核 → 行置 `ready`。不调用 `probeVideoIntegrity`。若读取已就绪的代理对象失败（404 / 不可读），把代理行置 `pending`（`errorCode=video_previews.proxy_missing`）并重新入队，所有待渲染雪碧图行保持 `pending`，下一次 Bundle 重新生成代理。
6. 代理失败：按规则 3.5 处理。代理不可重试失败时，本 Bundle 下所有待渲染雪碧图行置 `failed`（错误码 `video_previews.proxy_failed`）；代理可重试失败时，雪碧图行保持 `pending`，由同一 Bundle 的后续尝试处理。
7. 某条雪碧图失败不影响已 `ready` 的代理，也不影响同 Bundle 下其他已 `ready` 的雪碧图。

3.4 按用户公平：按用户租约保证同一用户同时只有一个渲染任务执行；不同用户可并行。全局 CPU 仍由现有 ffmpeg 重型池上限约束。租约是调度公平，不替代重型池。

3.5 失败与重试（所有状态迁移使用条件更新 `WHERE status = 期望状态`，并发安全；重复执行最多产生一次 `ready`）：

- 可重试：超时被杀、存储读写瞬时失败、源下载失败、全局池过载等；最多 3 次尝试，退避 30 秒 / 2 分钟 / 10 分钟（`notBefore`），超过后 `failed`。
- 不可重试：源无视频流、未知编码、ffmpeg 明确报错属内容问题、参数非法；直接 `failed`。
- 渲染器版本变化：行创建后代码升级导致 `rendererVersion` 不一致，按不可重试失败处理（`video_previews.renderer_changed`）；下一次请求按新摘要创建新行，不人工清理旧行。
- 手动重试：接口 `retry: true` 把 `failed` 行置 `pending`、清 `notBefore`（`attempts` 保留），并重新入队。手动重试后 `attempts` 已可能 ≥ 3；再次可重试失败将直接进入 `failed`，需用户再次手动重试。

错误码（DB `errorCode` 与 API `error` 共用）：`video_previews.invalid_source` / `source_not_video`（请求校验，HTTP 422，不落行）、`video_previews.profile_invalid`（HTTP 500，不落行）、`video_previews.renderer_changed`（不可重试）、`video_previews.proxy_failed`（不可重试）、`video_previews.metadata_invalid`（不可重试）、`video_previews.source_unavailable`（不可重试）、`video_previews.proxy_missing`（可重试，仅内部 `pending`）、`video_previews.render_timeout`（可重试）、`video_previews.render_failed`（可重试）。API 的 `retryable` 由该映射决定，不按状态猜测；404 统一使用 `files.file_not_found`，与无权限响应逐字节一致。
- worker 崩溃：BullMQ stalled 恢复任务；清扫器把 `running` 且 `heartbeatAt`（缺失时取 `startedAt`）超过 5 分钟未更新的行置回 `pending`（`attempts` 已计入）；重复执行时，行已持久化 `storageKey`（意图），按该键 `stat` 非空即复用，不重复渲染。

3.6 清扫器（每分钟；操作幂等，多实例并发安全）：

- `pending` 且 `notBefore <= now` → 按 `bundleId` 成组加载代理行与雪碧图行并调用重激活原语（同 `jobId` 在途时忽略，终态时移除后重加）；代理行缺失时跳过并记日志，交源删除/审计处置。
- `running` 且 `heartbeatAt`（缺失时取 `startedAt`）超过 5 分钟未更新 → 按 3.5 的尝试上限处理（`attempts < 3` 回 `pending`，否则 `failed`）。
- `failed` 且源已不存在 → 删除行与对象。

### 4. HTTP 接口

4.1 `POST /api/files/video-previews`，请求体：

```json
{ "video_key": "9/ab/<sha256>.mp4", "retry": false }
```

- 会话凭据必需；归属校验沿用 `file-access-ownership.md`；`video_key` 必须是内容键（去扩展名后合法内容键），否则 422 `video_previews.invalid_source`；他人 key / 不存在仍 404，逐字节一致。
- 源存在性与类型以 `file_objects` 行为准：行不存在 → 404 `files.file_not_found`（与无权限同响应）；非视频扩展名或 `file_objects.mime_type` 明确非视频 → 422 `video_previews.source_not_video`。请求路径不 `stat` 源对象、不探测源。
- `retry` 可选，仅重置所有 `failed` 行；对 `ready`/`pending`/`running` 无副作用。代理未 `ready` 时，雪碧图不可能独立成功；重试会按 Bundle 依赖顺序重新执行。

4.2 响应（统一 `ok()` 信封；HTTP 200，逐件状态）：

```json
{
  "proxy": {
    "status": "ready",
    "url": "/api/files/_renditions/proxy/9/ab/<sha256>_a1b2c3d4e5f60718.mp4",
    "duration": 12.48,
    "width": 480,
    "height": 270,
    "fps": 25
  },
  "sprite": {
    "status": "running",
    "retry_after_ms": 1500
  }
}
```

- `status`：`pending` / `running` / `ready` / `failed`。
- `url`：仅 `ready`，逻辑 URL（`buildFileUrl`），由前端解析层换成签名/流式地址。
- 代理元数据来自 `media_renditions.metadata`：`duration`、`width`、`height`、`fps`（`fps` 可为 `null`）。
- 雪碧图元数据来自行：`count`、`cell_width`、`cell_height`、`columns`、`rows`、`duration`、`fps`、`truncated`、`declared_duration`；几何字段绝不按代码常量直接拼进响应，客户端按这些字段裁格（规则 1.5）。
- `failed`：`error`（错误码）+ `retryable`（布尔，内容损坏等不可重试错误为 false）；不返回半成品 URL。
- `pending` / `running`：`retry_after_ms`（服务端建议轮询间隔；退避期间取剩余时间，最少 1000、最多 5000；无退避默认 1500）。
- 响应 `Cache-Control: no-store`；不包含 bucket、后端地址、签名 URL 或配方参数；`url` 只含逻辑文件路径（含 `_renditions` 键）。

4.3 幂等与入队：

- v1 固定读取默认 profile id 的当前配方：`proxy.scrub` 与 `sprite.storyboard`（常量）；`media_profiles` 允许未来增加其他 id，但预览接口只使用这两个默认 id。请求开始时读取并快照两份当前配方（params / runtime），两个行使用同一快照，不中途重新读取，保证雪碧图的 `dependsOn` 与代理摘要一致。
- 每次请求按快照 create 两个 `pending` 行（唯一键冲突时读回既有行，不更新），两行写入同一 `bundleId`；两次 create / 读回在同一数据库事务内完成，避免只创建一件产物导致 Bundle 载荷缺行。仅对 `pending` 且 `notBefore` 为空或已到期的行调用 ensure 入队（同 `jobId` 去重），使入队失败的 pending 行在下次请求自愈；未到期的行由清扫器到期后派发，API 轮询不得绕过退避。
- `retry: true` 只重置失败行；按 `(userId, sourceKey)` 做 10 秒去重（Redis `SET NX EX 10`；一次重试同时重置代理与雪碧图），重复请求只返回当前状态，不重复入队。
- 入队尽力而为；入队失败只记日志，响应仍返回 DB 状态，清扫器自愈。
- 并发请求依赖唯一索引去重；捕获唯一冲突后读取既有行，不返回 500。
- 对返回的 `ready` 行更新 `lastAccessedAt`，按行最多每 10 分钟一次（`WHERE lastAccessedAt IS NULL OR lastAccessedAt < now() - interval '10 minutes'`），避免每次轮询写放大。

4.4 限流与配额：预览产物是幂等、可缓存的读路径，不计数（沿用 [media-processing-concurrency.md](media-processing-concurrency.md) 规则 5 第 2 条）；CPU 由队列 + 重型池 + 按用户租约保护。

4.5 旧接口：`POST /api/files/video-proxy` 与 `POST /api/files/frame-sprite` 删除，不做兼容；前端同步迁移。

### 5. 前端契约

5.1 新增 `useVideoPreviews(videoRef)`，替代 `useVideoProxy` 与 `useFrameSprite`：

- 输入为逻辑源（存储键或空）；非内容键/外部 URL 不发请求，返回不可用状态。
- 首次请求立即发出；任一产物为 `pending`/`running` 时按 `retry_after_ms` 轮询（默认 1500ms，上限 5s，指数/抖动），两者均 `ready`/`failed` 或组件卸载/换源时停止。
- 不设硬超时：任务在服务端继续，面板重开后继续读状态；卸载只停止轮询，不取消服务端任务。
- 暴露 `proxy`、`sprite`、`retry(kind?)`；`retry` 对失败件发 `retry: true`。
- 旧 hook 删除；`use-proxy-playback` 保留，输入改为新 hook 的代理状态。
- 暴露 `markFailed("proxy")`（至少代理；雪碧图可选）：`useProxyPlayback` 在换入代理后 `canplay` 失败时把代理置 `failed`，不重复请求同一缓存产物；只有 `retry` 才重新请求。
- 保留雪碧图失败时的原视频时长兜底与 `durationSource: "sprite" | "fallback"` 语义：兜底只用于面板状态/时间轴判定，实际轨道时长仍由 `resolveTrackDuration` 在 fallback 时取代理时长；不因雪碧图失败回退原视频 scrub。

5.2 面板：

- 代理 `ready` 且浏览器 `canplay` 后解锁 scrub 与“边听边找”播放；未就绪时显示“排队中/生成中”，失败显示错误码、原因；仅 `retryable=true` 时提供手动重试。
- 雪碧图可选：`ready` 才显示缩略图；失败只影响缩略图，不影响代理可用性。缩略图按响应几何 `count` / `cell_width` / `cell_height` / `columns` / `rows` 裁格：显示槽为 `min(count, 20)`，每槽按自身时间取最近格，多行网格按 `columns` 换算行列偏移，不从图片宽度反推总格数（`timeline-sprite-filmstrip.md` 规则 4.1–4.3）；面板可用性与失败语义不变。
- 代理不可用时禁用定位与画面预览，不回落原视频拖动（沿用 [client-video-editing.md](client-video-editing.md) 的既有语义）。
- 轮询期间不重复触发生成；账号切换/换源使旧结果失效。

5.3 时间线胶片条消费：胶片条基线使用本接口同一 Bundle 的 `sprite` 件（代理派生，与画布截取/帧条面板共享同一产物），按槽位采样时间取最近格；雪碧图未就绪、读取失败或采样密度不足时，只对可见窗口回退到既有代理解码（`proxy` 件），见 `specs/canvas/timeline/timeline-sprite-filmstrip.md` 规则 3.5 与 5/6。胶片条只为相交视频源触发状态查询与雪碧图读取，同一时间线按源去重，离屏不请求、不预取；代理未就绪/失败时胶片条显示占位，不回退原源、不自动重试。雪碧图失败不是源失败，不影响预览、播放、音频与波形。该消费不新增接口、队列或表；配方按本文规则 1 执行；产物生成仍由本文的 `media-renditions` 队列负责。

5.4 时间线代理消费（2026-12-13 用户确认 `timeline-proxy-only-editing.md`）：预览、播放、音频与波形使用单一代理编辑源消费本文 `proxy.scrub`；胶片条以同一 Bundle 的 `sprite` 件为缩略图基线、以代理解码为回退，雪碧图属表现层静态产物，不建立解码会话、不构成第二编辑源（`timeline-sprite-filmstrip.md` 规则 7）。生成触发为「视频源加入时间线」与编辑器打开补缺（按源去重），未就绪/失败显示占位，原源只用于导出与手动降级。短代理 Blob、长代理 Range、缓存与手动降级由该 Spec 定义。导出、图片与纯音频 m4a 保持原源。不新增 profile/接口/队列/表；`proxy.scrub` 配方见规则 1。

### 6. 源读取与渲染

6.1 请求路径零源下载：HTTP 接口只读写 DB 与入队，不调用 ffmpeg、不下载源、不探测源。

6.2 需要生成代理时，worker 每条 Bundle 任务只取一次源：`acquireMediaFile`（S3 下载一次到工作区；local 给路径），任务结束释放；仅雪碧图待生成时读取已就绪的代理对象，不再取源。失败按 3.5 重试。

6.3 代理渲染：

- 输出参数全部来自行内 `recipeParams` 快照（创建时取自 `media_profiles.params`）：短边上限、GOP 秒数、编码器/preset/crf、音频编码/码率、容器；超时来自行内 `recipeRuntime.timeoutSeconds` 快照。
- 目标宽度 = `proxyTargetWidth(源宽, 源高, maxShortSide)`：源短边 ≤ `maxShortSide` 时保持源宽；否则按短边钳制等比缩放；结果取偶数，不放大源。横竖屏使用同一短边上限，取代 `maxWidth` 的宽度上限语义。GOP = `round(fps × gopSeconds)`，fps 未知回退 25。
- 2026-12-13 阶段 A 已实现上述 `maxShortSide` schema 校验与 worker 计算，目标值以本文规则 1 的默认播种为准。
- 输出 mp4，保留音频（面板需要“边听边找”），1 秒 GOP 的定位语义不变。
- 渲染后探测产物宽/高/fps/时长/size，写入 `metadata`；探测失败按可重试失败处理。

6.4 雪碧图渲染：

- 从代理派生：格数 = `clamp(ceil(代理时长 / secondsPerFrame), minFrames, maxFrames)`；格高与质量来自配方，格宽 = `evenRound(cellHeight × 源显示宽高比)`（不放大源）；按 `columns = min(count, ceil(sqrt(count)))`、`rows = ceil(count / columns)` 排成多行网格，单图面积与单边尺寸受上限约束，超限时等比收缩格宽高而不是丢格（`timeline-sprite-filmstrip.md` 规则 2.2–2.3）。
- 不调用 `probeVideoIntegrity`；截断判断 = 代理时长比 `file_objects.duration` 短超过 `max(1s, 1%)`。`file_objects.duration` 为空时 `truncated=false`，`declared_duration` 取代理时长。
- 元数据写 `count`、`cell_width`、`cell_height`、`columns`、`rows`、`duration`、`fps`、`truncated`、`declared_duration`、`size`；响应从行读取。
- 采样与拼图命令沿用现有 `createFrameSprite` 的滤镜与编码实现，仅输入从源改为代理、参数从配方传入；tile 网格为 `columns × rows`，末行空位不参与裁格。

6.5 超时：代理默认 900 秒、雪碧图默认 120 秒，由创建时写入行内的 `recipeRuntime.timeoutSeconds` 决定（取自当时的 `media_profiles.runtime`）；超时被杀按可重试失败处理，并记录 `stage`。现有 `runFfmpegHeavy` 的超时、取消、stderr 脱敏语义不变。

6.6 上传体检 `probeUploadVideo` 不在本 Spec 范围；它仍是上传时的 best-effort 截断提示，与渲染路径互不依赖。

### 7. 生命周期与 GC

7.1 源在则产物在：`_renditions` 不参与 `storage.derived_ttl_hours` 的按龄清扫；活跃产物不得因时间被删除。

7.2 源删除：编排放在文件 / 引用账本服务层（有 DB 访问），不在 `StorageBackend.delete` 内查 DB，避免存储层反向依赖媒体服务。所有删除内容对象的调用方必须接入该编排，禁止直接调用 `backend.delete` 删内容对象。源对象删除路径（GC / 引用账本 / 删除接口 / 用户删除）删除源对象时，按 `sourceKey` 查询 `media_renditions`，尽力删除每个 `storageKey` 对象后删除行；对象删除失败保留行并记日志，由低频全 bucket 审计兜底。不得依赖 `_proxy` / `_sprite` 后缀枚举。

7.3 孤儿治理：进入 `running` 前先持久化 `storageKey` 意图，上传成功后才置 `ready`；源删除先删对象成功再删行，失败保留行。因此正常路径不产生「有对象无行」。`_renditions` 不新增定时全前缀扫描；由现有低频全 bucket 审计命令（人工触发，受 `storage.gc_dry_run` 约束）对账：无行对象人工 / 脚本清理，`sourceKey` 已不存在于 `file_objects` 的行删行与对象。这符合多用户规模下不引入每日全前缀 list 的约束。

7.4 旧命名空间：`_proxy/` 与 `_sprite/` 不再被读取、不再写入；升级时一次性 CLI 清理（或交由存储审计处置）。不做迁移、不回填 DB。

7.5 失败行与旧配方产物：失败行在源存在时保留，供手动重试与诊断；源删除时删除。旧配方产物（digest 不再活跃）不参与 API 返回，由 7.6 按宽限期回收。

7.6 旧产物回收（superseded GC）：用当前配方计算两类活跃 digest——代理 `proxyDigestOf(当前 proxy params)`，雪碧图 `spriteDigestOf(当前 sprite params, 活跃代理 digest)`；行 digest 不等于所属 kind 的活跃 digest 即为 superseded。

- 只回收终态行（`ready` / `failed`）；`pending` / `running` 行按行内快照完成渲染后再进入回收范围，避免与在途任务竞态。
- 宽限期从 `lastAccessedAt ?? finishedAt ?? createdAt` 起算，默认 7 天；由新设置 `media.rendition_superseded_ttl_hours`（int ≥1，默认 168 小时）控制，运行期读取。
- 删除顺序与 7.2 一致：先删 `storageKey` 对象，成功再删行；对象删除失败保留行并记日志，下一轮重试。
- 媒体清扫器每小时最多执行一轮（不在每分钟任务里做全表扫描）；多实例并发安全——对象删除幂等，行删除按 id 条件化。
- 配置变更时不立即删除：已签发 URL 仍在有效期、打开中的页面可能继续读取；宽限期同时保留配置回滚复用旧 digest 的能力。
- 配方参数或 `rendererVersion` 升级（如 2026-12-13 雪碧图 v2）产生新 digest 后，旧 digest 行即为 superseded：接口只返回活跃 digest，客户端按新响应 URL 切换；旧产物在宽限期内继续可读，之后按本节回收，不人工清理。
- 记录 `superseded_deleted` 日志与指标（数量、kind）；不记录媒体内容或签名 URL。

### 8. 配置与管理

8.1 渲染参数只存在于 `media_profiles`；修改 = 直接 UPDATE 当前行，对之后创建的 rendition 行生效，不重启。创建行时把 `params` / `runtime` 快照写入行，worker 按快照执行，因此配置变化不影响在途任务，也不会让同一 digest 出现两种参数。启动时校验当前配方的 `params` 与 `runtime`（非法则启动失败并指明 profile id）；请求路径读取时再次校验，非法返回 500 `video_previews.profile_invalid` 并记录日志，不创建行。播种只做「不存在才插入」（按 id `createMany` + `skipDuplicates`），不得在播种时覆盖既有 `params` / `runtime`。

8.2 新设置 `media.rendition_worker_concurrency`（int ≥1，默认 2）落 `system_settings`，沿用 [system-settings-db.md](../platform/system-settings-db.md) 的快照机制，重启生效；它只控制队列 Worker 并发，不替代 ffmpeg 重型池上限。新设置 `media.rendition_superseded_ttl_hours`（int ≥1，默认 168）控制 7.6 的宽限期，运行期读取。

8.3 管理后台（后续）：直接 UPDATE 当前配方；`params` 或 `rendererVersion` 变化会使全部源在下次请求时按新摘要重新生成，`runtime` 变化不影响摘要；旧 digest 产物由 7.6 在宽限期后回收。管理端需提示影响范围与成本。本期不提供 HTTP 写接口与 UI。

### 9. 可观测性

- 结构化日志：`media` 事件包含 `stage`（enqueued / started / ready / failed / retry / orphan_swept / superseded_deleted）、`kind`、`sourceKey`、`digest`、`attempts`、`queueWaitMs`、`renderMs`、`error`。
- 指标：入队数、开始数、成功数、失败数、重试数、按用户租约等待数、队列深度；不记录媒体内容、签名 URL 或完整参数中的敏感值。
- 健康：队列 Worker 状态与队列深度纳入现有健康读数；Worker 不在线时接口仍返回 DB 状态，前端显示“排队中”。

## 技术影响

### 数据库

- `prisma/schema.prisma`：`MediaProfile`（`@@map("media_profiles")`）为 `id` 单主键，去掉 `revision` 与复合主键，新增 `updatedAt`；`MediaRendition` 去掉 `profileRevision`，新增 `recipeParams` / `recipeRuntime` 快照列，不再建立到 `media_profiles` 的外键；模型与字段带 `///` 注释。
- 新迁移：把旧 `(id, revision)` 模型迁到单行模型——先按 `(profile_id, profile_revision)` 把配方 `params` / `runtime` 回填到 `media_renditions` 快照列，再删除外键与 `profile_revision`、按 `id` 保留一行并重建主键；逐表逐列 `COMMENT ON TABLE` / `COMMENT ON COLUMN` 同步更新。迁移使用项目既有 PostgreSQL 方言与 `migrate deploy` 流程。
- 启动播种默认配方；无其他数据回填。

### 服务端新增

- `server/services/media/profiles.ts`：当前配方读取、params 校验、digest 计算、默认播种。
- `server/services/media/renditions.ts`：upsert 行（写配方快照）、状态迁移、ensure 入队、按源删除、旧产物查询、清扫查询。
- `server/services/media/rendition-renderer.ts`：代理/雪碧图命令与元数据探测，复用 `video-frames.ts` 的 ffmpeg 实现。
- `server/services/worker/media-render-queue.ts`：`media-renditions` 队列、jobId、重激活原语。
- `server/services/worker/media-render-worker.ts`：Worker 实例、并发、按用户租约、停机排空。
- `server/http/routes/video-previews.ts`：新接口，注册于 `app.ts`。

### 服务端修改

- `server/services/storage/derived-keys.ts`：删除 `proxyKeyOf` / `spriteKeyOf` 与旧解析，新增 `_renditions` 的构造/解析/前缀；`RENDITION_ROOT_PREFIX` 作为 GC、审计、迁移分类的单一来源。`DerivedTier` 收窄为 `cache` / `poster`，旧 `sprite` / `proxy` 指标标签随旧管线删除。旧 `_proxy` / `_sprite` 根常量移入独立的 `LEGACY_DERIVED_ROOT_PREFIXES`，只供一次性清理与审计分类，不参与运行时读/写。
- `server/services/storage/ownership.ts`：解析 `_renditions/{kind}/{sourceStem}_{digest16}.{ext}`；旧 `_proxy` / `_sprite` fail-closed。
- `server/services/storage/derived-keys.ts`：`isReadableFileKey` 加入 `_renditions`，移除旧 `_proxy` / `_sprite`；`files.ts` 读路由与描述路由沿用该判定，不复制第二份。
- 文件 / 引用账本服务层：新增源删除编排（查 rendition 行 → 删对象与行 → 删主对象），`StorageBackend.delete` 不查 DB。
- `server/services/storage/gc.ts` / `derived-cleanup.ts` / `backend.ts`：`_renditions` 移出按龄 TTL；孤儿对账（低频审计，不新增每日全前缀扫描）；`listDerivedArtifactKeys` 不再枚举旧代理/雪碧图；`backend.delete` 仅处理主对象与 `_cache` / `_posters`。
- `server/core/settings/registry.ts`：新增 `media.rendition_worker_concurrency` 与 `media.rendition_superseded_ttl_hours`。
- `server/services/worker/media-render-worker.ts`：按行内 `recipeParams` / `recipeRuntime` 渲染，不再按 `profileId + revision` 回读配方。
- `server/services/worker/media-render-sweeper.ts`：新增每小时最多一轮的 superseded 回收（7.6）。
- `server/http/app.ts`：注册新路由，删除旧路由注册。
- `server/services/storage/video-frames.ts`：渲染函数参数化（宽度/GOP/质量/超时），雪碧图输入改为代理文件。
- `server/services/storage/media-source.ts`：新增按任意托管键获取本地可读输入的 helper（仅 worker 使用；调用方必须先由 DB 证明该键属于当前 rendition，不替代归属校验）。
- `server/http/routes/media-edit.ts`：移除仅由旧代理/雪碧图路由使用的 `precheck` 选项与注释；新预览接口不经过源租约与编辑工厂。
- `scripts/storage/audit.mts`：增加 `_renditions` 与 `media_renditions` 对账（桶有行无 → 孤儿；行有桶无 → 缺失；`sourceKey` 不在 `file_objects` → 待删），旧 `_proxy` / `_sprite` 按 legacy 前缀计数并提示清理。
- `scripts/storage/purge-legacy-renditions.mts`：一次性删除 `_proxy` / `_sprite`（人工确认、幂等、受 `storage.gc_dry_run` 约束）。
- `server/services/storage/artifact.ts`：仅保留 `_cache` / `_posters` 用途；预览不再经过 `ensureArtifact`。

### 服务端删除

- `server/http/routes/video-proxy.ts`、`server/http/routes/frame-sprite.ts`。
- `PROXY_VERSION` / `SPRITE_VERSION` / `PROXY_WIDTH` / `CELL_WIDTH` 等旧常量（参数迁入配方）。

### 前端

- 新增 `web/src/features/canvas/hooks/use-video-previews.ts`。
- 删除 `use-video-proxy.ts`、`use-frame-sprite.ts`；`use-proxy-playback.ts` 适配新状态。
- `FrameStripPanel.tsx` / `ClipStripPanel.tsx` / `ProxyNotice.tsx`：状态、轮询、失败与重试、排队/生成中文案。
- `file-api.ts`：`fetchVideoPreviews` 替换两个旧请求函数；错误码与 i18n 同步。
- 测试：hook 轮询/停止/重试/换源、面板可用性、错误文案、无旧接口调用。

### Spec 更新

- 本 Spec 成为代理/雪碧图产物、配方、队列、键与生命周期的唯一权威。
- [media-processing-concurrency.md](media-processing-concurrency.md)：规则 5 第 2 条保留；同步生成、precheck、雪碧图体检与 `_proxy` / `_sprite` TTL 条款改引用本 Spec。
- [file-access-ownership.md](../storage/file-access-ownership.md) 规则 7：`_proxy` / `_sprite` 形态由 `_renditions` 取代。
- [derived-deletion-linkage.md](../storage/derived-deletion-linkage.md)：四根中的 `_proxy` / `_sprite` 改由 DB 驱动，`_renditions` 不做按龄 TTL。
- [storage-s3-backend.md](../storage/storage-s3-backend.md) 规则 8/9：重操作源交付与派生根路径更新。
- [storage-signed-direct-delivery.md](../storage/storage-signed-direct-delivery.md)：可读键域加入 `_renditions`，签名协议不变。
- [client-video-editing.md](client-video-editing.md)：代理就绪度改为异步状态轮询，面板语义不变。
- [task-queue-bullmq.md](../platform/task-queue-bullmq.md)：新队列复用其 DB 真源/派发模式，独立并发设置。

## 异常与边界

| 情况 | 行为 |
| --- | --- |
| 源无视频流 / 损坏到无法解码 | 代理 `failed`（不可重试），雪碧图 `failed`；接口返回错误码与手动重试 |
| 源无音频流 | 代理正常生成视频；音频参数被 ffmpeg 忽略；不视为失败 |
| 截断源 | 代理只含可解码前缀；代理时长作为雪碧图时长；`truncated` 由与 `file_objects.duration` 比较得出 |
| 极短视频 | 雪碧图按 `minFrames` 取 8 格；代理正常生成 |
| 源在任务中被删除 | 任务失败；GC 删除行与对象；低频审计兜底 |
| 配方在任务中被更新 | 在途任务按创建时的行内配方快照完成；新请求使用新 digest |
| 两标签页同时请求 | 唯一索引 + jobId 去重；只有一个渲染任务 |
| 多实例同时入队 | jobId 字节一致；一个实例执行，另一个读 DB 等待 |
| 入队失败 / Redis 抖动 | 行保持 `pending`；清扫器重激活；接口不 503 |
| worker 崩溃 / 停机 | stalled 恢复；`running` 超时回 `pending`；重复执行幂等 |
| 对象上传成功但状态写回失败 | 行已在 `running` 且持久化 `storageKey`；超时回 `pending`，重试按同一键 `stat` 发现对象即直接置 `ready` |
| 写行成功但对象缺失 | worker 上传后 `stat` 复核，缺失按可重试失败；就绪后外部误删属存储故障，接口 URL 404，需维护命令删除行后重新请求，请求路径不做 `stat` |
| 旧 `_proxy` / `_sprite` 链接 | 不在可读键域，404；不做兼容 |
| 磁盘 `_tmp` 残留 | 启动清空；任务失败清理临时文件 |
| ffmpeg 构建差异 | 同一 digest 的产物可不同字节但同配方；不承诺跨构建一致 |
| 滚动升级 | 旧 `rendererVersion` 的在途行置 `failed`（`video_previews.renderer_changed`），新请求按新摘要建行；不跨版本写同一 digest |

## 验收标准

1. **表描述**：`media_profiles` 与 `media_renditions` 在 Spec、Prisma `///`、数据库 `COMMENT ON` 三处描述一致；`\d+ media_renditions` 能看到表与全部字段的中文描述；新增字段的迁移同样带注释。
2. **摘要与键**：同一配方重复计算 digest 稳定；参数任一变化、`rendererVersion` 变化、代理 digest 变化（雪碧图）都会产生新 digest 与新键；运行代码与现行规则不再以 `PROXY_VERSION` / `SPRITE_VERSION` 作为产物身份（本 Spec 的审计记录除外）。
3. **首次与再次打开**：首次请求返回 `pending`，轮询到 `ready`；第二次请求首个响应即 `ready`，无 ffmpeg、无源下载。
4. **重启**：进程重启后请求已生成源直接 `ready`；不重新探测、不重新下载。
5. **请求路径**：预览接口在命中/未命中时都不调用 ffmpeg、不下载源、不执行 ffprobe；`retry:true` 只重置失败行。
6. **一次解码**：冷源一次任务只发生一次源全量解码（代理）；雪碧图从代理派生，`probeVideoIntegrity` 不在雪碧图路径执行。
7. **元数据来源**：代理与雪碧图的响应几何全部来自 DB `metadata`；修改配方格宽后新图与 `cell_width` 一致，不出现错切。
8. **按用户公平**：同一用户连续请求多个源时串行执行，不占满 worker 槽导致其他用户饥饿；不同用户可并行；全局 ffmpeg 并发仍不超过重型池上限。
9. **多实例**：两个实例并发请求同一源只产生一个渲染任务；DB 唯一键与 jobId 去重有效。
10. **失败与重试**：坏源进入 `failed` 并返回错误码；`retry:true` 重新入队；可重试失败按 30s/2min/10min 退避且最多 3 次。
11. **截断源**：代理时长 = 可解码时长；雪碧图时长一致；`truncated` / `declared_duration` 正确；无第二次全量源解码。
12. **删除**：源删除后 rendition 行与对象删除，对象删除失败时行保留；旧 `_proxy` / `_sprite` 不再可读；无行对象由低频全 bucket 审计发现，不新增每日全前缀扫描。
13. **前端**：轮询在卸载/换源时停止；失败显示原因与重试；代理 `canplay` 前 scrub 禁用；雪碧图失败不影响代理；无旧接口请求。
14. **自动化**：server / web typecheck、lint、相关测试串行通过；新增 DB 注释断言、digest 单测、队列去重与状态机测试、快照隔离与 superseded GC 测试。
15. **浏览器走查**：真实 signed 与 stream 分发各一；首次打开（pending→ready）、再次打开（直接 ready）、进程重启、失败重试、删除后源 404；记录队列等待与渲染耗时。
16. **配置更新与快照隔离**：UPDATE `media_profiles` 后，新请求按新 digest 创建新行并按新配方生成；在途与既有行仍按行内快照渲染，同一 digest 不出现两种参数；回滚配置可复用宽限期内的旧产物。
17. **旧产物回收**：配方变更后，超过 `media.rendition_superseded_ttl_hours` 且非活跃 digest 的 `ready` / `failed` 行被删除（先对象后行）；宽限期内保留；对象删除失败保留行并重试；`pending` / `running` 不回收。

## 实施顺序

1. **表与配方**：迁移（含表/字段注释）、Prisma 模型、默认播种、digest 与校验单测。
2. **登记与队列**：`renditions` 服务、`media-renditions` 队列、worker 骨架、按用户租约、状态机与清扫器。
3. **渲染器**：代理参数化；雪碧图从代理派生；元数据入库；删除雪碧图路径的完整性体检。
4. **接口与键**：`POST /api/files/video-previews`；`_renditions` 键/归属/可读域；旧路由下线。
5. **前端**：单一 Hook、轮询、面板与提示迁移；删除旧 hook。
6. **生命周期**：源删除联动、孤儿对账（低频审计）、旧 `_proxy` / `_sprite` 清理。
7. **收口**：多实例、重启、失败、截断、浏览器走查与全量检查。

## 已确认事项

以下方案已随本 Spec 确认（用户 2026-12-12 指示「审阅下你写的spec，没有问题就开始实现」）：

1. **生成时机**：首次请求懒触发（用户 2026-12-12 已指示按推荐方案编写）；不做落库即生成。
2. **产物根**：统一 `_renditions/`，旧 `_proxy` / `_sprite` 直接废弃、不迁移。
3. **接口形态**：单一 `POST /api/files/video-previews` 同时返回代理与雪碧图状态；删除两个旧接口。
4. **雪碧图来源**：从代理派生，删除雪碧图路径的 `probeVideoIntegrity`；上传体检保留。
5. **配置承载**：独立 `media_profiles` 表，不使用 `system_settings`；配方更新不重启生效。
6. **表描述**：按规则 1.3 同时写 Spec、Prisma `///` 与数据库 `COMMENT ON`（用户 2026-12-12 明确要求）。
7. **队列并发**：新增 `media.rendition_worker_concurrency`（默认 2），还是直接复用 `media.ffmpeg_heavy_max_concurrency`。推荐前者，语义清晰。
8. **配方模型**（2026-12-12 用户确认）：`media_profiles` 每个 id 单行可更新；`media_renditions` 保存创建时的 params / runtime 快照，worker 按快照渲染，不再保留修订号。
9. **旧产物回收**（2026-12-12 用户确认）：superseded 产物按 7 天宽限期 GC，宽限期可配。

## 与现有 Spec 的关系

| 现有 Spec / 条款 | 处理 |
| --- | --- |
| [media-processing-concurrency.md](media-processing-concurrency.md) 规则 1 池划分、规则 5 请求次数限流、规则 6 单飞、规则 8 海报母版 | 继续有效；代理/雪碧图的同步生成、租约前 precheck、`_proxy` / `_sprite` TTL 条款由本 Spec 规则 3 / 7 取代 |
| [file-access-ownership.md](../storage/file-access-ownership.md) 规则 7 派生 key 形态 | `_proxy` / `_sprite` 由 `_renditions` 取代；归属解析与可读键域按本 Spec 规则 2.2 更新 |
| [derived-deletion-linkage.md](../storage/derived-deletion-linkage.md) 规则 1–4 | `_proxy` / `_sprite` 的枚举与 TTL 由 DB 登记驱动取代；旧产物由本 Spec 7.6 回收；`_cache` / `_posters` 规则不变 |
| [storage-s3-backend.md](../storage/storage-s3-backend.md) 规则 8 / 9 | 重操作源交付仍用 `acquireMediaFile`；租约前 precheck 改由 DB 登记判断；派生根与删除联动改按本 Spec |
| [storage-signed-direct-delivery.md](../storage/storage-signed-direct-delivery.md) 规则 2.1 | 可读键域加入 `_renditions`；签名、窗口、缓存头规则不变 |
| [client-video-editing.md](client-video-editing.md) 代理就绪度 | 同步等待与 150 秒上限由本 Spec 规则 5 的异步轮询取代；面板可用性语义不变 |
| [task-queue-bullmq.md](../platform/task-queue-bullmq.md) | 新队列复用其 DB 真源、jobId 去重、stalled 恢复模式；并发独立 |
| [system-settings-db.md](../platform/system-settings-db.md) | 仅新增 `media.rendition_worker_concurrency` 与 `media.rendition_superseded_ttl_hours`；配方不入设置表 |
| [timeline-preview-proxy.md](../canvas/timeline/timeline-preview-proxy.md)（已确认） | 预览定位的单一编辑源、短代理缓存、占位与失败处理由该 Spec 定义；本文 5.3 胶片条消费规则按 `timeline-proxy-only-editing.md` 修订，不新增 profile/接口/队列/表 |
| [timeline-proxy-only-editing.md](../canvas/timeline/timeline-proxy-only-editing.md)（已确认） | 时间线编辑期预览/播放/音频/波形/胶片条使用单一代理编辑源；生成触发前移到加入时间线，未就绪占位、手动降级例外；本文负责 schema、播种、digest 与产物生成；导出原源 |
| [timeline-proxy-first-media.md](../canvas/timeline/timeline-proxy-first-media.md)（已废弃） | 整份由 `timeline-proxy-only-editing.md` 取代；其配方编辑档结论由本文规则 1 承接，不再作为实现依据 |

## 当前状态

- 2026-12-13 单一代理编辑源（用户确认 `timeline-proxy-only-editing.md`）：本文 5.3 / 5.4、非目标、目标、关系段已修订为「编辑期单一代理 + 占位、原源只用于导出与手动降级、生成触发前移到加入时间线」；配方、schema、播种、digest、队列、接口与 GC 规则不变。实现为前端改动，已随 `7f33fac5` 提交并推送；服务端无新增改动。
- 2026-12-13 代理优先生效（用户「按推荐定稿」，阶段 A 已实现）：`timeline-proxy-first-media.md` 确认时间线预览/播放/音频/波形/胶片条代理优先，`proxy.scrub` 升级编辑档（`maxShortSide=720`、CRF28、AAC 128k、1s GOP）。本文 1.1、5.3、5.4、6.3 与关系段已修订；`proxyParamsSchema`、默认播种、worker 目标宽度计算与 `media_profiles.proxy.scrub` 行已更新（已随 `7f33fac5` 提交并推送），无表结构迁移。本条取代下条中「播放/音频/波形/导出不变」的表述（导出仍不变）。
- 2026-12-13 预览代理方案（用户确认）：`specs/canvas/timeline/timeline-preview-proxy.md` 定稿预览定位复用 `proxy.scrub` 与短代理 Blob 缓存；v1 不新增 profile/接口/字段/队列，播放/音频/波形/导出不变。本文 5.4 已改为已确认消费方；实现已完成并随 `25f8d7b5` 提交并推送。
- 2026-12-12 修订（已确认，用户回复「确认，开始实现」）：时间线视频胶片条新增为 `proxy.scrub` 的只读消费方（规则见 `canvas-timeline-node.md` 10.15.3.6）；只为相交视频源触发、按源去重、不使用雪碧图、未就绪/失败回退原源；不新增接口、配方、字段或队列。进入实现。
- 2026-12-12 起草并完成审阅修订，状态「已确认」，进入实现；实现前未修改业务代码。
- 审阅修订：明确 Prisma 字段与数据库列名映射；播种改为不可变插入；补齐 `notBefore` 门控、租约 token 比较、BullMQ attempts=1、两行事务、错误码与可重试映射、默认 profile id、`fps` 可空、前端 `markFailed` 与原视频时长兜底；修正 `DerivedTier` 收窄、审计/旧键清理脚本与 `media-edit.ts` precheck 移除。
- 实现期配对修订（2026-12-12）：`bundleId` 只由 `sourceKey + proxyDigest` 派生，不包含 `spriteDigest`。否则雪碧图配方单独升级时代理行按 `(sourceKey, kind, digest)` 复用，旧 Bundle 与新雪碧图行不一致；现同一代理下的全部雪碧图行共享 Bundle，载荷改为 `spriteRenditionIds`，worker 以 `bundleId` 重新加载行。
- 本 Spec 依据 2026-12-12 的后端链路只读审计（路由、媒体编辑工厂、源交付、探测、产物、落库、队列、GC、前端 Hook）与用户要求按推荐方向编写。
- 用户同日明确要求：新建数据库表时表描述必须详细；已纳入规则 1.3 与验收标准 1。
- 实现前置：数据库迁移与 `COMMENT ON` 脚本需按项目 `migrate deploy` 流程执行。
- 实现进度（2026-12-12，状态「已实现」；实现提交 `5c192602`，已推送；开发库迁移已应用，生产库未应用）：
  - 已落代码：迁移 `20261212071931_media-renditions`（31 条 `COMMENT ON`，Prisma 模型带 `///` 描述）与默认配方不可变播种、启动校验；rendition digest、状态机条件更新、退避重试、手动重置、源删除联动；`media-renditions` 队列、worker、按用户租约、清扫器、进程启停接入、健康检查与指标；`POST /api/files/video-previews`（旧 `video-proxy` / `frame-sprite` 路由删除）；前端 `useVideoPreviews` 轮询 Hook、`useProxyPlayback` 与两个编辑面板迁移、旧 hooks 删除；`_renditions` 归属/可读域/迁移/审计对账、旧 `_proxy` / `_sprite` 清理脚本；相关 Spec 与 README 同步。
  - 已验证：server / web typecheck 与 `npm run lint:server` 通过；本次修改涉及的 web 文件 ESLint 通过；server 全量 Vitest 1355 项、web 全量 Vitest 3441 项通过；`npm run check:spec-links` 通过。仓库另有 5 个与本次无关的既有 web lint 错误（`range-fetch.test.ts`、`TimelineClipWaveform.tsx`、`TimelineEditor.tsx`、`decode-worker.ts` 的 import 排序，以及 `use-audio-peaks.ts` 的 set-state-in-effect），文件与 lint 配置相对 HEAD 均未修改，见交付报告。
  - 浏览器走查（2026-12-12，开发库，S3 signed 分发，用户授权后执行）：首次打开 pending→ready（日志 08:02:32 入队，08:02:33 代理与雪碧图完成，08:02:34 轮询读到 ready，端到端约 2s）；再次打开首响应即 ready，无新入队；代理以 S3 签名 URL 在 `<video>` 播放（readyState=4），帧面板以签名雪碧图作背景；`retry:true` 对 ready 源保持 ready 且不重排；非视频源 422 `video_previews.source_not_video`，缺失源与不存在的 `_renditions` key 均 404 `files.file_not_found`；控制台无应用错误（仅三条刻意探测的 422/404）。
  - 受限未走查项：进程重启（运行中的开发服务器由用户启动，未重启）、失败重试 UI（未构造受控坏源）、真实源删除后 404（未删除用户数据）、stream 分发（当前环境仅 S3 signed，未切换本地后端）。
  - 验收结论（2026-12-12）：验收标准 1–14 通过；验收 15 的 signed 分发、首次打开（pending→ready）与再次打开（直接 ready）已走查，上述受限未走查四项经用户在本日明确确认视为通过，据此将状态改为「已实现」。
  - 开发库迁移已应用（`_prisma_migrations` 记录 2026-12-12T07:34:31Z；`media_profiles` / `media_renditions` 29/29 列注释齐全）；生产库未应用；实现提交 `5c192602`，已推送。
- 2026-12-12 方案调整（用户已确认，2026-12-12「确认，开始实现」）：改为「单行可更新配方 + rendition 配方快照」，替代不可变修订；旧产物按 7 天宽限期 GC。本 Spec 已按该决策修订，状态置「已确认」，开始实施新迁移与服务端改造。
- 2026-12-12 方案调整实现进度（状态保持「已确认」；实现提交 `57f3b3b3`，已提交并推送；生产库未应用）：
  - 新迁移 `20261212120000_media-profile-recipe-snapshot` 已应用至开发库与测试库：回填 `recipe_params` / `recipe_runtime` 后置 NOT NULL，删除外键与 `profile_revision`，`media_profiles` 每个 id 保留最大修订行并重建 id 单主键，新增 `updated_at`，同步全部表/列注释；回填后 12 行 rendition 快照无缺失，`media_renditions` 已无外键。
  - `prisma/schema.prisma`、`profiles.ts`（单行读取、行内快照解析、播种去 revision）、`renditions.ts`（创建时写快照、superseded 查询与先对象后行的条件删除）、`media-render-worker.ts`（按行内快照渲染）、`media-render-sweeper.ts`（每小时最多一轮 superseded GC）、设置注册表、bootstrap 日志与相关测试已完成改造。
  - 已验证：server typecheck、`npm run lint:server`、server 全量 Vitest 1364 项通过（14 项既有跳过），`npm run check:spec-links` 通过；相关测试覆盖快照隔离、宽限期与活跃 digest 过滤、pending/running 不回收、对象删除失败保留行、每小时闸门。
  - 开发服务器已随 `tsx watch` 重启到新代码（启动日志为 `proxy=proxy.scrub | sprite=sprite.storyboard`），项目列表页加载正常、无本次引入的控制台错误。
  - 验收实跑（2026-12-12，开发库，用户启动的 dev server，S3 signed 分发）：
    - 视频预览端到端：打开「Test」项目视频节点的片段截取面板，代理经签名 URL 在 `<video>` 播放（readyState=4，时长 11.55s），雪碧图以签名 URL 作轨道背景；API 直调首响应即 `ready`（88ms），代理 Range 206 `video/mp4`、雪碧图 200 `image/webp`。
    - 配置更新与快照隔离（验收 16）：UPDATE `sprite.storyboard.params.cellWidth` 160→120（代理 digest 不变）后，同一源新请求返回代理 `ready`（复用原行）与雪碧图 `pending`；轮询至 `ready` 后响应 `cell_width=120`，新行以新 digest（`0422ff7d…`）创建并按新配方渲染；旧雪碧图行（`05218c5c…`，`cell_width=160`）与其 bundleId 保持不变；`media_renditions` 按 digest 分组无参数冲突（0 组两种快照）。回滚 `cellWidth` 120→160 后首响应即 `ready`（36ms），直接复用宽限期内的旧产物，未新建行（该源仍为 2 行）。在途行（pending 期间再改配方）未在实跑中构造（该源渲染约 1s 内完成），由 worker 按行内快照读取的实现与单测覆盖。
    - 旧产物回收（验收 17）：配方变更后按真实时间运行 `sweepSupersededRenditions(now)` 候选 0（7 天宽限期内保留，对象 28270B 仍在）；以注入时间 `now+8d` 运行同一函数，精确回收 1 个 superseded 雪碧图行（先删对象后删行，对象 stat 为 null、行已消失），活跃 digest 行与对象不受影响；另行构造的同 bundle 待渲染行（pending，`cellWidth=100` 快照）不被回收，验证后已清理。对象删除失败保留行与 running 不回收由单测覆盖，未在真实 S3 上注入故障。
  - 验收结论（2026-12-12）：验收标准 16、17 实跑通过，端到端预览无回归；用户同日明确确认，状态由「已确认」改为「已实现」。
