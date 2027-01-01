# Timeline Preview Proxy（时间线预览拖动代理源与有界缓存）

状态：已确认（2026-12-13 用户回复「确认推荐方案」：v1 复用 480p `proxy.scrub`、播放保持原源、短代理 120s / 24 MiB / 64 MiB 缓存等推荐项按本 Spec 定稿；预览代理实现已完成并推送。2026-12-13 用户回复「按推荐定稿」确认 `timeline-proxy-first-media.md`：播放/音频/波形/胶片条改为代理优先，本 Spec 的播放原源、480p-only 与 24 MiB / 64 MiB 阈值条款已按该 Spec 修订；本 Spec 继续作为代理状态机、短代理 Blob / 长代理 Range 机制与预览变体规则的权威。同日完成该 Spec 阶段 A：`PreviewProxyCache` 已扩展并重命名为 `ProxyMediaCache`，阈值按 32 MiB / 96 MiB 生效，配方升级为短边 720 编辑档；阶段 B 与阶段 C 已完成实现、浏览器走查与失败/页面隐藏/关闭释放检查（已随 `7f33fac5` 提交并推送）。2026-12-13 用户确认 `timeline-proxy-only-editing.md`（单一代理编辑源）：本文的「原源首帧」「会话内固定/切换变体」「失败自动回退原源」「readyDuringSession」条款已由该 Spec 取代；本文继续作为代理状态机、短代理 Blob / 长代理 Range、缓存、Worker 变体隔离与调度机制的权威。状态仍为「已确认」。）

## 目标

1. 时间线**暂停状态的播放头拖动、标尺点击与精确 settle**（下称「预览定位」）不再读取原视频字节；正常编辑路径只从既有 `proxy.scrub` 派生读取，代理未就绪/失败时显示占位，不自动回退原源（`timeline-proxy-only-editing.md` 规则 1 / 3）。
2. 对时长有界的短代理，一次读取到编辑器级内存缓存并以本地 Blob 解码；后续拖动在缓存范围内不再产生网络请求。对长代理仍按 Range 读取，不做整包下载。
3. 代理源选择、预热、占位与生命周期有明确边界；不因等待代理阻塞编辑器打开或结构编辑。播放、音频、波形与胶片条同样只读单一编辑源；导出仍使用原源。
4. 复用现有 `POST /api/files/video-previews`、`proxy.scrub` 配方、`media-renditions` 队列与 DB 状态；v1 不新增接口、配方、数据库字段、队列或服务端路由。
5. 预览与视频胶片条按源共享同一份代理状态查询，避免同一时间线重复请求/轮询；胶片条自身的解码规则不变。

## 范围

- 时间线预览视觉层（`PlaybackEngine` / `PreviewScheduler` / `MediaSessionPool` / `session-worker`）的源选择：暂停拖动、settle 与播放统一读取 `editSourceOf` 给出的单一编辑源（代理或手动降级原源，见 `timeline-proxy-only-editing.md`）。
- 从现有 `FilmstripProxySources` 抽出可被预览复用的「按源代理状态 + 编辑源 + 轮询」共享状态层；胶片条同样按单一编辑源与占位规则消费。
- 编辑器级 `ProxyMediaCache`（阶段 A 由 `PreviewProxyCache` 迁移重命名）：短代理整包 Blob 缓存、长代理 Range 打开、按源去重、取消与淘汰。
- Worker 源会话按「原源 / 代理」变体隔离；正常编辑只产生代理会话，手动降级原源作为显式例外；帧缓存、顺序窗口与播放头帧缓存不得跨变体复用。
- 预览代理的统计、单测、集成测试与浏览器网络验收。
- 相关 Spec 的引用与冲突条款登记（见第 11 节）；已按第 11 节同步修改。

## 非目标

- 不新增 `proxy.preview` 或其他配方；时间线代理档为 `media-rendition-pipeline.md` 规则 1 的 `proxy.scrub` 编辑档（短边 720），本 Spec 不另立配方。
- 不新增/修改 `POST /api/files/video-previews` 的请求或响应契约；不新增服务端路由、队列、任务、数据库迁移或字段。
- 导出仍使用原源；播放、音频、波形与胶片条按 `timeline-proxy-only-editing.md` 使用单一代理编辑源。代理音频可进入播放与波形（由该 Spec 定义），但不进入暂停拖动预览的混音。
- 不把原视频整包下载或物化为 Blob；整包读取只允许发生在有界的派生代理上（规则 3）。
- 不实现 IndexedDB / Cache Storage 的持久代理缓存；v1 只做编辑器内存缓存。跨页面会话的持久缓存另行评估。
- 胶片条的源选择改为单一编辑源与占位，但批量稀疏解码、页面级已就绪缓存与请求窗口规则不变（10.15.3.6 按 `timeline-proxy-only-editing.md` 修订）。
- 不改变远跳抢占、顺序窗口、播放头帧缓存与导出图片路径；本 Spec 只替换编辑期源输入。anchor 采样、方向预填与 settle 预滚已由 `timeline-proxy-era-simplification.md` 删除。
- 不承诺长代理或任意冷跳的零网络/零延迟；长代理仍可能产生 Range 往返。

## 术语

| 术语 | 含义 |
| --- | --- |
| 预览定位 | 暂停态的播放头拖动（scrub）、标尺点击/seek 与拖动结束的 exact settle；不含播放态的逐帧推进 |
| 代理 | `specs/media/media-rendition-pipeline.md` 定义的 `proxy.scrub` 派生 MP4；逻辑 URL 含配方摘要 |
| 短代理 | 代理时长 ≤ `PROXY_MEDIA_FULL_MAX_SECONDS` 且读取后不超过 `PROXY_MEDIA_BLOB_MAX_BYTES` 的代理；初值 120s / 32 MiB（按 `timeline-proxy-only-editing.md` 规则 7.1） |
| 长代理 | 不满足短代理条件的代理；只按 Range 读取，不做整包 Blob |
| 代理变体 | 同一媒体源的代理解码源；与原源变体共享 `mediaId`，但会话、UrlSource/BlobSource 缓存与帧缓存相互隔离 |
| 代理就绪 | `POST /api/files/video-previews` 返回 `proxy.status === "ready"` 且 `url` 非空 |
| 代理失败 | 状态 `failed`、请求失败，或代理解码/读取失败；该源显示占位，不自动回退原源，用户可手动重试或降级（规则 2.6） |

## 已验证事实（2026-12-12，只读代码）

1. 预览引擎的视觉源仍走 `PlaybackEngine.ensureSource` → `SourceStore.acquire` 的原源；预览代码没有 `proxy.scrub` 选择逻辑，`proxy.scrub` 当前唯一消费方是 `filmstrip-proxy-source.ts`。
2. `SourceStore` 对远端源只返回 `{ url, delivery, credentials }` 描述，不物化整包 Blob；远端整包 Cache Storage 条目会被删除。`CacheStorageSourceCache` 只服务本地 `blob:` / `data:` 源。
3. 预览/播放 Worker 的源输入为 `UrlSource(Request(url, init), { maxCacheSize: 32 MiB, parallelism: 4, fetchFn: rangeOnlyFetch() })`；胶片条为 16 MiB / 2 并行。`rangeOnlyFetch()` 要求 `206 Partial Content`，拒绝 200 整包响应。
4. `session-worker` 当前 `MAX_SOURCES = 4`；源会话键为 `mediaId|version`，超过上限关闭最久未用源并释放其 `UrlSource` 缓存。`rewind-ring` 按源隔离，`scrub` 的命中要求帧区间包含目标；`exact` 反向未命中才做 0.5s 有界回填。
5. `PreviewScheduler` 对同一次拖动使用 `cache: "scrub"`，拖动 settle 使用 `cache: "exact"`，播放使用 `cache: "none"`；目标跳变超过 `FAR_TARGET_SECONDS = 2` 会抢占在途 scrub。
6. `POST /api/files/video-previews` 返回 `proxy` 的 `status` / `url` / `duration` / `width` / `height` / `fps`（就绪时）或 `retry_after_ms` / `error` / `retryable`（未就绪/失败时）；代理元数据实际包含 `size`，但当前响应不返回该字段。
7. 现有 `FilmstripProxySources` 已实现按源单飞、可见触发、初始状态查询等待（等待值见 `canvas-timeline-node.md` 10.15.3.6）、`retry_after_ms` 轮询、页面会话已就绪 URL 缓存、`requestUsers` / `sourceUsers` 冻结与代理解码失败回退；其状态字段与预览需求基本重合，但当前只向胶片条暴露 `src`。
8. 服务端文件读取允许缓存：流式会话文件为 `private, max-age=31536000, immutable`，签名交付为 `private, max-age=4h, immutable`；`POST /api/files/video-previews` 的 JSON 为 `no-store`。签名/凭据解析沿用 `resolveMediaUrlWithRetry` + `credentialsForDelivery`。
9. 现有预览的 32 MiB `UrlSource` 缓存在远距离 seek 时会被新 GOP/索引读取挤出；`MAX_SOURCES = 4` 时超过 4 个源会关闭旧源并释放其字节缓存。这是播放头拖动反复下载原源字节的直接原因。
10. 现有 Spec 曾明确写着「预览监视器不请求 `/api/files/video-previews`」与非目标「播放、音频、波形与预览不使用代理」；本 Spec 确认后已按第 11 节同步修订这些条款，不再保留矛盾。

## 业务规则

### 1. 代理产物与配方

1.1 只消费 `proxy.scrub`；代理配方的目标值与升级由 `media-rendition-pipeline.md` 规则 1 定义（短边 720、H.264 CRF28、AAC 128k、1s GOP；2026-12-13 阶段 A 已实现，代码与 `media_profiles.proxy.scrub` 当前行均为该编辑档）。代理产物由 `media-renditions` 队列生成，预览只读 DB 状态与就绪 URL；预览不新增配方、转码参数或产物类型。

1.2 暂停拖动预览只使用编辑源的**视频**样本；代理内的音频轨不进入预览混音。播放与波形消费代理音频的规则由 `timeline-proxy-only-editing.md` 规则 4.4 / 5.1 定义；正常路径不读取原源音频，只有该源手动降级后使用原源音轨。

1.3 代理是服务端生成的派生文件，不是用户原文件。规则 3 允许在明确上限内把短代理整包读入内存；原视频、音频源与导出源仍禁止整包物化。

1.4 预览侧的代理请求只针对播放头当前可见视频源及紧邻播放头的下一批视频源（具体窗口见 1.5），不遍历全部片段、不为离屏片段预取。胶片条、播放、音频、波形已经请求过的源复用共享状态，不重复发 `POST`；加入时间线触发与打开补缺按 `timeline-proxy-only-editing.md` 规则 2 执行。

1.5 v1 的预览请求窗口：当前播放头所在视频片段，以及时间线上与当前播放头距离 ≤ 2s 的其它可见视频源；最多 4 个源。窗口随播放头移动重新计算；离开窗口的源停止预览侧轮询，但不取消服务端已入队任务。

1.6 代理产物就绪但元数据无效、URL 为空、源归属失效或代理解码失败时，该源进入失败态并显示占位，按规则 2.6 处理；不得使用半成品或过期摘要的 URL，也不得自动改用原源。

### 2. 源选择状态机

2.1 每个源在编辑器挂载内维护一个状态：`unknown` / `pending` / `ready` / `failed` / `request-failed`。`ready` 保存逻辑代理 URL 与元数据；`failed` 与 `request-failed` 的区别仅用于是否允许下次进入重新查询。状态按源单飞，同一源同一时刻最多一个状态请求。

2.2 **首帧不等待代理**：打开时间线或首次定位时，编辑器立即打开并显示海报/占位；代理状态查询并行发起，不复制胶片条的初始状态查询等待（见 `canvas-timeline-node.md` 10.15.3.6 与 `timeline-proxy-only-editing.md` 规则 3.1）。页面会话已有该源 `ready` 缓存时直接使用代理；否则保持占位，直到代理就绪后自动替换该源媒体层，不重载文档、不重置播放头/选择/历史/滚动位置。

2.3 **单一编辑源、会话内稳定**：每个源在编辑会话内只有一个编辑源：代理；或用户显式手动降级后的原源。预览、播放、音频、波形、胶片条共享同一选择，不按消费方各自选变体。代理就绪不改变已确定的手动降级，手动降级也不因代理随后就绪而自动切回（`timeline-proxy-only-editing.md` 规则 6.3）。

2.4 编辑源切换边界只有：用户显式手动降级/恢复代理、源版本变化或文档替换。切换前必须结束旧编辑源的在途请求或让其自然过期；不得把旧源帧上屏到新源会话。播放中用户显式切换时，按新编辑源重绘当前帧，不得混用旧源帧。

2.5 `ready` 的代理按逻辑 URL（含配方摘要）作为缓存键；代理与原源的帧缓存、顺序窗口与播放头帧缓存全部按编辑源隔离，禁止跨源复用同一帧。正常路径只常驻代理会话，手动降级后只常驻原源会话。

2.6 未就绪与失败规则：

- `unknown` / `pending` / `running`：显示海报/占位；按 `retry_after_ms` 轮询；不读取原源，不阻塞结构编辑。
- `failed`：显示占位 + 失败态；本次编辑器挂载内不再自动请求该源代理；用户手动重试（现有 `retry: true`）或重新打开编辑器后才重新评估。
- `request-failed`：显示占位 + 失败态；停止当前轮询，下一次进入该源或手动重试时允许重新查询一次。
- 代理解码失败或代理 Blob 读取失败：立即删除句柄/部分结果并标记该源失败，显示占位；本次挂载内不得反复重试同一代理 URL，也不得回退原源。
- 代理 401/403/404：由现有源解析层重新描述一次；仍失败按 `failed` / `request-failed` 处理，不进入无限重试。
- 以上失败均可由用户手动降级为原源（`timeline-proxy-only-editing.md` 规则 6.2–6.4）。

2.7 `ready` 代理的时长必须覆盖源的可编辑范围（容差 ≤1 个编码帧或 50ms）。不覆盖时该源整体不可用于媒体消费，显示占位 + 失败态；不得「代理覆盖范围内用代理、超出部分用原源」，不得重排片段、不改片段 `out`、不扩大代理范围；用户可手动降级后使用完整原源（`timeline-proxy-only-editing.md` 规则 4.7）。

### 3. 短代理整包缓存与长代理 Range

3.1 短代理判定：`proxy.duration ≤ PROXY_MEDIA_FULL_MAX_SECONDS`（初值 120s）。满足时，在编辑器空闲阶段发起一次完整 GET（不带 Range）；逻辑 URL 先经 `resolveMediaUrlWithRetry` 解析，并按 `credentialsForDelivery` 传入凭据。读取上限 `PROXY_MEDIA_BLOB_MAX_BYTES`（初值 32 MiB，按 `timeline-proxy-only-editing.md` 规则 7.1）。若响应 `Content-Length` 超过上限，或流式读取超过上限，立即中止并转入长代理路径；不得把超限响应继续读完。

3.2 短代理读取成功后保存为 `Blob`，由 `ProxyMediaCache`（`source/proxy-media-cache.ts`）按源持有。Worker 使用 `BlobSource(blob)` 解码；不再为该源发起代理 Range 请求。`Blob` 只在编辑器挂载内存在，不写入 IndexedDB、Cache Storage 或文档。

3.3 缓存预算：`ProxyMediaCache` 采用按字节 LRU，默认 `PROXY_MEDIA_BLOB_CACHE_BYTES = 96 MiB`（按 `timeline-proxy-only-editing.md` 规则 7.1），最多 4 个源；条目按 `mediaId + proxyDigest` 计。超出预算时关闭并释放最久未使用的 Blob；被当前会话 pin 的条目不淘汰。编辑器关闭、源版本变化或文档替换导致源集合变化时释放对应条目；如为其它消费方创建了 object URL，一并撤销。

3.4 短代理读取是低优先级后台任务：不得阻塞首帧、不得与首帧 exact 解码争抢同一个 Worker 交互通道；在播放开始、页面隐藏、源版本/源集合变化、源离开请求窗口或编辑器关闭时取消。每个源最多一个在途读取；重复请求复用同一 Promise。

3.5 长代理（时长 > 120s 或超过 Blob 上限）不整包读取；使用现有 `UrlSource`（32 MiB / 4 并行）按 Range 读取，遵守 `timeline-range-media-source.md` 规则 1.3–1.5 的 206、凭据与错误规则。长代理不承诺拖动全程零网络；其收益来自更小的代理码率与更短的 GOP，不来自整包缓存。

3.6 短代理 Blob 读取失败（网络、权限、解码不兼容、无法完成读取）时：删除部分结果，按规则 2.6 将该源标记为失败并显示占位，不回退原源；本次挂载内不再尝试同一代理的整包读取，也不反复请求同一 URL。用户可手动重试或降级。长代理的 Range 失败同样进入失败态，读取规则按 `timeline-range-media-source.md`，消费语义按 `timeline-proxy-only-editing.md` 规则 6。

3.7 代理 Blob 与 HTTP 缓存的关系：完整 GET 可能被浏览器 HTTP 缓存保留（服务端允许 `private, max-age=4h, immutable`），但本 Spec 不依赖该行为；编辑器内以 Blob 为准。不得以「200/206」或 Network 的 Size 列作为命中判据，命中判据是 Worker/缓存统计与是否发起新请求。

### 4. Worker 会话、缓存与调度

4.1 源会话键在现有 `mediaId|sourceVersion` 基础上增加编辑源标识：手动降级原源为 `original`，代理为 `proxy:<digest>`。同一 `mediaId` 的原源与代理不得共用 `Input`、`UrlSource`/`BlobSource`、顺序窗口或 `rewind-ring`；正常路径只常驻代理会话。

4.2 `session-worker` 的 `MAX_SOURCES` 维持 4，不因预览代理扩容。同一时刻只为播放头附近、当前编辑源需要的会话保留源；手动降级/恢复时，旧源在无在途请求后按 LRU 关闭。若实测出现频繁重建，需另立决策评估提高上限，不得在本 Spec 内静默扩大内存。

4.3 缓存意图不变：暂停拖动 `cache: "scrub"`，settle `cache: "exact"`，播放 `cache: "none"`；代理 Blob 只是源输入，不改变调度器的单飞与抢占规则。anchor 与预滚规则已由 `timeline-proxy-era-simplification.md` 删除。

4.4 代理会话的 `cache: "scrub"` 与 `cache: "exact"` 帧按代理源时间记账；手动降级后的原源会话继续按原源时间记账。切换编辑源后，播放头帧缓存不得返回另一编辑源的帧。

4.5 预览的 `ProxyMediaCache` 与胶片条 Worker 的 `UrlSource` 缓存相互独立；短代理 Blob 按 `timeline-proxy-only-editing.md` 规则 7.1 / 7.3 由胶片条共享，长代理仍各自按 Range 读取；不得让胶片条的解码订阅阻塞预览切换。

4.6 播放的源选择按 `timeline-proxy-only-editing.md` 规则 4 执行：播放前要求当前播放头所在源已就绪（起播门控），视觉与音频使用同一编辑源；播放中不自动切换，跨入未就绪源时在片段边界暂停并提示；代理失败暂停并提示重试/降级，不自动回退原源。代理的在途预览请求按调度器规则取消或自然过期，代理 Blob 保留在共享缓存供下一次暂停拖动使用。

### 5. 预热、取消与并发

5.1 预热只指短代理 Blob 读取；不通过逐帧解码预热，不建立第二套媒体源。长代理不主动预热，沿用现有 2s 顺序窗口与播放头帧缓存。

5.2 短代理读取触发时机：源进入请求窗口、代理 `ready`、且首帧已经上屏或编辑器处于空闲（以先到者为准）。播放中不启动新的短代理读取；已有读取在播放开始时取消。

5.3 取消必须释放网络响应体、计时器与临时 Blob；取消后不得把结果写入缓存或触发状态切换。源集合变化、源版本变化、页面隐藏与编辑器关闭均取消对应读取。

5.4 并发上限：短代理整包读取在预览侧同时最多 2 个源；状态请求按源单飞。胶片条的请求与预览共享状态时不得被预览的取消逻辑中止。

5.5 **anchor 不再参与预览**：anchor 采样、存储与上屏已由 `timeline-proxy-era-simplification.md` 删除；代理就绪/生成中不采样原源 anchor 的规则失去约束对象，`anchor.skipProxy` 统计一并删除。编辑源隔离（规则 2.5）继续适用于帧缓存、顺序窗口与播放头帧缓存。

### 6. 可观测性

6.1 统计至少包含：`media.proxy.request`、`media.proxy.ready`、`media.proxy.failed`、`media.proxy.notReady`、`media.proxy.manualOriginal`、`media.placeholder.visible`、`preview.source.proxy`、`preview.source.notReady`、`playback.source.proxy`、`playback.blocked.notReady`、`audio.source.proxy`、`waveform.source.proxy`、`filmstrip.source.proxy`、`preview.proxy.blob.load`、`preview.proxy.blob.loadFailed`、`preview.proxy.blob.bytes`、`preview.proxy.blob.evict`、`preview.proxy.blob.upgrade`（同一代理由 Range URL 句柄升级为 Blob 句柄）、`preview.proxy.cacheHit`。`*.source.original` 只用于手动降级与导出；`preview.proxy.readyDuringSession`、`preview.proxy.selected.*`、`preview.proxy.fallback.decode`、`playback.source.original/proxy` 等双变体统计已删除。anchor 相关计数已由 `timeline-proxy-era-simplification.md` 删除。

6.2 统计按源聚合，不记录用户媒体 URL、签名参数或逐帧内容；日志只记录源逻辑键、代理摘要、状态与字节数。浏览器验收区分「代理 Blob 命中」「代理 Range 命中」「占位」「手动降级原源」「导出原源」，不得用单一 Network 请求数代替。

### 7. 已确认的实现方向

7.1 配方：v1 曾复用现有 `proxy.scrub` 480p；2026-12-13 用户回复「按推荐定稿」后，时间线消费的 `proxy.scrub` 升级为编辑档（短边 720、CRF28、AAC 128k、1s GOP），具体参数与 schema 变更按 `media-rendition-pipeline.md` 规则 1 执行。本 Spec 不再把 720p 列为后续评估。

7.2 播放源：2026-12-13 用户确认 `timeline-proxy-only-editing.md` 后，播放与预览、音频、波形、胶片条统一使用单一编辑源；播放前检查当前源就绪，跨入未就绪源在片段边界暂停，失败不自动回退。原「播放继续使用原源」与「代理优先 + 原源回退」两项旧决策均已被取代。

7.3 短代理阈值：v1 的 120s / 24 MiB / 缓存 64 MiB 已修订为 120s / 32 MiB / 缓存 96 MiB（2026-12-13 用户按推荐定稿，现由 `timeline-proxy-only-editing.md` 规则 7.1 保留）；实现后按真实 720p 代理体积复核，调整需回写该 Spec。

7.4 v1 不在 `POST /api/files/video-previews` 的 `proxy` 就绪 payload 中增加 `size` 字段；用 `duration` + 读取上限判断短/长代理。后续如需增加，属于接口契约变更，需单独确认。

7.5 v1 不做 IndexedDB / Cache Storage 持久代理缓存；若长代理重复打开仍是问题，再另立 Spec，不在本文偷加持久层。

7.6 v1 复用现有 `POST /api/files/video-previews`，同时登记代理与雪碧图；不新增「只请求代理」的参数。若只为预览请求代理造成不必要的雪碧图任务，后续单独评估接口优化，不在本期擅自改接口。

### 8. 技术影响

- 新增/调整前端模块（仍在 `features/canvas/timeline` 内）：
  - `editor/`：共享按源代理状态/查询层（`timeline-proxy-sources.ts`）提供 `editSourceOf`、加入时间线触发与手动降级；胶片条、波形、预览与播放共享同一编辑源，不再各自选择或回退。
  - `source/`：`ProxyMediaCache`（短代理 Blob LRU、长代理 URL 提供、取消与统计；阶段 A 由 `preview/preview-proxy-cache.ts` 迁移并重命名），由 `TimelineProxySources` 持有、编辑器生命周期内共享。
  - `playback-engine/`：`ensureSource` 只解析单一编辑源：代理，或手动降级后的原源；未就绪显示占位且不注册原源会话；播放起播门控、跨入未就绪源边界暂停、失败暂停并提示；`setDocument`/关闭时释放编辑源缓存。
  - `media-session/`：帧请求携带编辑源标识与源描述；`MediaSessionPool` 不解析代理 URL。代理 Blob 作为源描述按源会话建立/复用，按引用传递，不得逐帧复制整包字节。
  - `media-worker/`：源会话键保留编辑源区分（代理摘要或原源）；正常路径只建代理会话，手动降级只建原源会话；`BlobSource` 与 `UrlSource` 共用既有 `inputOf` 路径；`MAX_SOURCES` 不变。
- 服务端、数据库、队列与 `POST /api/files/video-previews` 的 v1 契约不变；若 7.1/7.4 选择扩展，另行修改。
- 测试：单一编辑源解析、加入时间线触发与去重、未就绪占位、播放起播/边界暂停、手动降级/恢复、短代理 Blob 上限与 LRU、长代理 Range、编辑源隔离、共享状态去重、取消与释放；浏览器网络 A/B、带宽对比与占位时长验收。
- 文档：已同步第 11 节列出的冲突条款与索引。

### 9. 异常与边界

1. 代理状态查询超时/网络失败：该源显示占位，不阻塞首帧与结构编辑；下一次进入允许一次重新查询。
2. 代理 Blob 超过上限或 `Content-Length` 缺失且流式超限：中止读取，转长代理 Range；已读字节丢弃，不进入 LRU。
3. 代理 Blob 读取成功但解码失败：删除缓存并标记该源失败，显示占位；本挂载内不得反复尝试同一 Blob，也不回退原源；用户可手动重试或降级。
4. 代理 URL 签名过期：按现有 `resolveMediaUrlWithRetry` 重新描述一次；Blob 已在内存时不重新解析。
5. 代理时长与源不一致：该源整体不可用于媒体消费，显示占位 + 失败态；不按时间点部分回退、不改变片段边界；用户可手动降级后使用完整原源。
6. 源被删除/替换/版本变化：取消状态查询、Blob 读取与在途解码；释放编辑源会话与缓存；按新源重新评估，手动降级状态失效。
7. 页面隐藏/恢复：暂停短代理读取与状态轮询；恢复后按当前播放头重新计算请求窗口，不自动重试已失败源。
8. 内存压力/Worker 崩溃：按现有 LRU/重建规则处理；代理 Blob 可被淘汰，淘汰后下一次定位按代理 Range 重新获取或保持占位，不读取原源。
9. 播放开始/文档替换时短代理读取在途：取消读取；不得在播放入口等待代理 Blob。
10. 多轨/多源同时可见：按源独立维护编辑源；任一源代理失败只使该源占位，不影响其它源；手动降级按源独立生效。

### 10. 验收标准

1. **短代理命中**：使用单视频片段（代理时长 ≤120s）的项目，代理就绪并完成一次短代理读取后，暂停态在同一片段内做 20 次往返拖动（每次覆盖多个目标时间）：预览 Worker 不再出现该源的原源 Range 请求，也不再出现该源的代理 Range 请求；最终 exact 帧与播放头时间一致。Network 中允许存在首次代理完整 GET；其后的零请求由预览 Worker/缓存统计与 Network 双重确认；胶片条独立 Worker 的请求按源归属排除，不计入本项。
2. **首帧不等待代理**：代理状态为 `unknown`/`pending` 时打开时间线或首次定位，编辑器立即打开并显示海报/占位；不得读取原源，不得因等待代理阻塞打开；结构编辑可用，就绪后自动替换占位。
3. **单一编辑源稳定**：拖动过程中代理从 `pending` 变 `ready`，未手动降级时下一次定位/播放使用代理，且无旧/新源帧混用；已手动降级的源在代理就绪后仍保持原源，直到用户显式恢复或重开编辑器。
4. **失败不回退**：代理 `failed`、请求失败、401/403/404、Blob 超限或解码失败时，该源显示占位 + 失败态，不读取原源、不出错帧；同一挂载内不自动重复请求失败代理；手动重试或重开编辑器后可重新评估；手动降级后该源所有消费方统一使用原源并保持稳定。
5. **长代理**：代理时长 >120s 时不做整包 GET；预览 Worker 只出现代理 Range 请求，读取字节有界；拖动仍明显少于原源字节；不因长代理回退到原源整段读取。胶片条独立 Worker 的请求按源归属排除。
6. **播放/音频/波形/胶片条单一编辑源**：播放、音频、波形、胶片条按 `timeline-proxy-only-editing.md` 验收；导出仍使用原源；代理音频不进入暂停拖动预览混音。本 Spec 的预览定位验收仍按 1–5、7–11。
7. **共享状态**：同一时间线内胶片条与预览同时请求同一源时，每个编辑器挂载最多一个状态请求/轮询链；胶片条初始状态查询等待上限（见 `canvas-timeline-node.md` 10.15.3.6）与可见触发不变，但结算结果不再是原源：未就绪/失败保持占位。
8. **内存与生命周期**：共享代理缓存字节不超过 96 MiB、条目不超过 4 个；淘汰/关闭时 Blob 与相关 object URL（如有）释放；编辑器关闭后无代理 Worker 源会话、在途读取或计时器残留；`MAX_SOURCES` 仍为 4。
9. **多源/多轨隔离**：两个以上视频源分别处于代理/占位/手动降级状态时，帧缓存与顺序窗口不跨源/跨编辑源复用；某源代理失败只影响该源。
10. **接口与配方不变**：v1 的 `POST /api/files/video-previews` 请求/响应、`proxy.scrub` 配方、`media_renditions` 数据结构与队列不变；若实现需要改这些，先回到 Spec 确认。
11. **可观测性**：验收记录编辑源选择结果、代理状态、Blob 命中/字节、Range 请求、占位/手动降级原因与切换边界；不以单一 Network 面板截图作为唯一证据。
12. **画质**：时间线代理按 `media-rendition-pipeline.md` 规则 1 的编辑档（短边 720）验收；暂停拖动预览的画质仍由用户走查确认。不得在本 Spec 内静默改变配方。

### 11. 与现有 Spec 的关系

2026-12-13 用户确认推荐方案后，下列冲突条款已按本表同步修订；同日「按推荐定稿」的 `timeline-proxy-first-media.md` 又修订了播放/音频/波形相关条款；随后用户确认 `timeline-proxy-only-editing.md`（单一代理编辑源），该文件取代 `timeline-proxy-first-media.md`，并进一步修订本文的「首帧用原源」「会话内固定/切换变体」「自动回退原源」。下表为当前有效关系。未列出的规则不变。

| 现有 Spec / 条款 | 处理 |
| --- | --- |
| `timeline-proxy-first-media.md`（已废弃） | 整份由 `timeline-proxy-only-editing.md` 取代；其配方、阈值、共享缓存与导出/纯音频结论由新 Spec 继承，不再作为实现依据。本文不再引用其规则编号。 |
| `timeline-proxy-only-editing.md`（已确认，权威） | 定义编辑期单一代理源、加入时间线触发、占位、播放门控与手动降级；本文按其修订，保留代理状态机、短代理 Blob、长代理 Range、缓存与 Worker 机制。 |
| `specs/canvas/timeline/timeline-media-engine-architecture.md` 非目标 2「不新增服务端…代理路由」 | 本 Spec 不新增路由/配方/DB；预览消费既有 `proxy.scrub` 与本非目标不冲突。该 Spec 第 1/3/4 节的源选择与源会话规则按 `timeline-proxy-only-editing.md` 修订为单一编辑源；其调度与帧缓存预算/命中规则不变，anchor/预滚已由 `timeline-proxy-era-simplification.md` 删除，编辑源隔离按本 Spec。 |
| 同 Spec 「当前状态」2026-12-12「播放、音频、预览、导出路径不变」 | 已修订为「暂停预览、播放、音频、波形、胶片条按 `timeline-proxy-only-editing.md` 使用单一代理编辑源；失败占位、手动降级例外；导出不变」。 |
| `specs/canvas/timeline/timeline-range-media-source.md` 目标 5 / 非目标 1「播放、音频、波形与预览不使用代理」 | 已修订为「编辑期按 `timeline-proxy-only-editing.md` 使用单一代理；原源 Range 只用于导出、手动降级与纯音频 m4a」。该 Spec 的 206、凭据、错误与长代理 Range 读取规则继续有效。 |
| 同 Spec 规则 1.3 表「视频播放 / 预览 32 MiB / 2–4」 | 原源路径仅用于手动降级与导出；代理 Blob 与代理 Range 另按本 Spec 规则 3 记账，不占用原源 32 MiB 预算。 |
| `specs/canvas/timeline/canvas-timeline-node.md` 非目标、5.8、10.15.6.1/4、验收 13/56 与关系段中「预览监视器不请求 `/api/files/video-previews` / 预览不使用代理」的表述 | 编辑期预览/播放/音频/波形/胶片条按 `timeline-proxy-only-editing.md` 请求并使用代理；导出/图片预览仍不请求。原「不请求代理」措辞已同步修订，不再矛盾。 |
| 同 Spec 10.15.3.6（胶片条代理选择） | 胶片条的初始状态查询等待上限、可见触发、批量稀疏解码、缓存与取消规则继续有效；源输入与结算按 `timeline-proxy-only-editing.md` 规则 5：不再以原源结算，未就绪/失败保持占位。 |
| `specs/media/media-rendition-pipeline.md` 5.3（胶片条消费） | 继续有效；5.4 引用本 Spec 作为预览消费方；播放/音频/波形/胶片条消费方由 `timeline-proxy-only-editing.md` 定义，生成触发前移到加入时间线，仍不新增 profile/接口/字段/队列。 |
| 同 Spec 非目标「时间线播放、音频与波形…不经服务端代理/雪碧图」 | 已由 `timeline-proxy-only-editing.md` 修订为编辑期单一代理；导出仍不经服务端代理/雪碧图。 |
| `specs/canvas/timeline/timeline-far-jump-feedback.md` | 远跳抢占与渐进粗帧规则不变；anchor 抑制已由 `timeline-proxy-era-simplification.md` 删除；代理只是源输入。 |
| `specs/canvas/timeline/timeline-backward-prefill.md` | 已由 `timeline-proxy-era-simplification.md` 删除方向预填与 settle 预滚；播放头帧缓存预算与代理变体隔离继续有效。 |
| `specs/media/media-processing-concurrency.md` | 代理生成仍受现有队列/重型池/租约约束；预览只增加读取侧请求，不新增 ffmpeg 路径或并发池。 |
| `specs/storage/storage-signed-direct-delivery.md` | 代理 Blob 的绝对 URL 解析、签名/凭据与刷新沿用既有规则；不持久化签名 URL。 |

### 12. 已确认决策（v1，历史）

以下 1–3 为 2026-12-13「确认推荐方案」时的 v1 决策，已由 `timeline-proxy-first-media.md`（现已废弃）与 `timeline-proxy-only-editing.md` 依次取代，保留为历史记录；4 继续有效；5 的共享状态结论保留，但胶片条结算语义按新 Spec；6 的双变体/自动回退语义已被取代。

1. 2026-12-13 用户回复「确认推荐方案」：v1 复用 480p `proxy.scrub`，不新增 720p 配方。
2. 播放继续使用原源；只有暂停拖动、标尺点击与 settle 使用代理。
3. 短代理阈值 120s / 24 MiB、缓存 64 MiB 作为 v1 初值。
4. v1 不增加代理 API 的 `size` 字段、不做持久代理缓存、复用现有 `POST /api/files/video-previews`（同时登记代理与雪碧图）。
5. 预览与胶片条共享按源代理状态查询；胶片条 10.15.3.6 的批量稀疏解码、缓存与取消规则不变，结算不再回退原源。
6. ~~明确「首帧不等待代理、会话内不切换、失败回退原源、源变体隔离」为实现约束。~~ 已由 `timeline-proxy-only-editing.md` 取代：首帧等待占位、单一编辑源会话内稳定、失败不自动回退；帧缓存仍按编辑源隔离。

### 13. 后续评估（不阻塞 v1）

1. 720p `proxy.preview` 配方与画质升级已定稿：升级现有 `proxy.scrub` 为短边 720 编辑档，不新增 `proxy.preview`；实现见 `media-rendition-pipeline.md` 规则 1，本项不再作为后续评估。
2. IndexedDB / Cache Storage 持久代理缓存；v1 不做。
3. 代理 API 的 `size` 字段与「只请求代理」参数；v1 不做。
4. 共享状态层从 `FilmstripProxySources` 抽出的模块命名与归属（仍在 `features/canvas/timeline/editor`）；实现时确定。
5. 代理 Blob 读取并发 2、播放开始时取消、首帧后/空闲触发的具体时序；实现时按真实代理体积复核。

### 14. 当前状态

- 2026-12-13 用户确认 `timeline-proxy-only-editing.md` 后，本文规则与验收已按单一代理编辑源修订。以下「已实现」中涉及双变体计划、首帧原源、会话边界固定/切换、自动回退与 `preview.proxy.readyDuringSession` / `selected.*` / `fallback.decode` 的条目为历史记录，对应实现已删除。当前实现（已随 `7f33fac5` 提交并推送）：预览/播放/音频/波形/胶片条统一读取 `editSourceOf`；未就绪占位、加入时间线触发与打开补缺、播放起播/跨源边界门控、失败手动重试/降级/恢复；`npx tsc --noEmit` 与时间线 91 文件 / 1319 用例通过，浏览器真实短/长代理、失败/降级/导出走查与带宽对比待完成。
- 2026-12-13 用户回复「按推荐定稿」，确认 `timeline-proxy-first-media.md`：播放/音频/波形/胶片条代理优先；本 Spec 的目标 3、非目标、规则 1.2/4.6/7.1/7.2/7.3 与验收 6/12 已按该 Spec 修订。本 Spec 继续作为预览代理状态机与缓存机制的权威。同日完成该 Spec 阶段 A：共享缓存迁移为 `ProxyMediaCache`，阈值 32 MiB / 96 MiB 生效，配方升级为短边 720；阶段 B/C 已完成实现与浏览器走查（已随 `7f33fac5` 提交并推送，证据见该 Spec「当前状态」）。该文件现已由 `timeline-proxy-only-editing.md` 取代。
- 2026-12-13 用户回复「确认推荐方案」，状态为「已确认」。预览代理实现已完成并随提交 `25f8d7b5` 入库并推送；验收中新发现的短代理 Blob 升级缺陷已修复并随 `88ef511a` 提交并推送；状态未改为「已实现」，等待用户完成剩余走查项。
- 已实现：
  - 共享按源代理状态层 `timeline-proxy-sources.ts`：胶片条与预览共用一次状态请求/轮询；阶段 A 起同时作为预览/播放/音频/波形/胶片条的共享代理状态与 `ProxyMediaCache` 持有者；胶片条初始状态查询等待（见 `canvas-timeline-node.md` 10.15.3.6）、可见触发、批量稀疏解码与回退规则不变。
  - 编辑器级 `ProxyMediaCache`（`source/proxy-media-cache.ts`；阶段 A 由 `PreviewProxyCache` 迁移重命名）：短代理 ≤120s 整包 GET → Blob LRU（96 MiB / 4 项 / 2 并发）；`Content-Length` 或流式超 32 MiB 转代理 Range；长代理只提供解析后的 Range 描述；含取消、pin、按源释放与统计。
  - `PlaybackEngine` 暂停边界变体计划：`beginScrub`、点击 seek、`step`、暂停 settle 使用代理；阶段 B 起播放与播放中 seek 在开始时固定代理计划，失败暂停并在下一次播放回退原源、不热切换；文档替换重置计划与首帧上屏门槛，避免新文档首帧前预热；`preview.proxy.readyDuringSession` 只记账、不切换。
  - `MediaSessionPool` / `session-worker` 按「媒体键 + 源版本 + 变体」隔离会话、Blob/UrlSource、顺序窗口、回退环与失败状态。
  - `PreviewScheduler` 按变体隔离帧缓存与 presented 记录；代理层解码错误触发按源回退。
  - 代理变体解码失败：引擎删除该源代理计划、释放 Blob，并按当前播放头重绘原源；微任务合并同一目标的多个失败层，当前定位立即回退（规则 2.6）。
  - 同一代理变体的 URL→Blob 升级（规则 3.2）：短代理整包在首次定位之后才完成时，`PlaybackEngine.ensureSource` 在构建下一个定位目标时发现同一代理变体已有 Range URL 句柄且 `ProxyMediaCache.hasBlob` 为真，删除旧句柄登记，改以 Blob 源注册并记 `preview.proxy.blob.upgrade`。旧 URL 句柄不调用 `pool.releaseSource`（避免把在途请求以失败结束并误触回退），留给已发出请求自然完成，Worker 源会话按 LRU 关闭。
  - 原源 anchor 采样跳过（历史规则 5.5）已随 `timeline-proxy-era-simplification.md` 删除；预览不再产生 anchor 采样、存储或上屏，相关统计键全部移除。
- 已验证事实（2026-12-13，浏览器走查 + 自动化）：
  - 短代理命中：项目「Test」时间线（30s，1 个视频源 `aab38a16…`，代理 `…_f7fee08d1d3cd167.mp4`）。代理就绪并完成一次整包读取（799,315 B）后，在同一片段内做 20 次往返拖动（每次 5 个中间目标 + settle）：Network 滚动 500 条窗口无新增请求；Worker 消息中 scrub/exact 帧均为 `variant=proxy:…`、`source.type=blob`；统计 `preview.proxy.blob.load=1`、`preview.proxy.blob.bytes=799315`、`preview.proxy.cacheHit=1`、`preview.proxy.selected.proxy=26`；无 `fallback.decode`、`loadFailed`、`evict`、`overLimit`。
  - 首帧不等待：首个变体边界统计 `preview.proxy.selected.source=1`（状态未知时直接原源），其后边界选择代理；整包读取与代理解析在后台完成，未阻塞首帧。
  - 会话内不切换：新增 `playback-engine.test.ts`「暂停拖动按边界固定代理变体，代理中途就绪不切换，播放回到原源」，覆盖 unknown→ready 期间拖动与 settle 保持原源、`readyDuringSession=1`、下一次 `beginScrub` 才选代理。
  - 播放回到原源（阶段 B 前的验收记录）：当时播放期间 Worker 的 exact 帧为 `variant=original`、`source.type=url`；暂停后下一帧恢复 `variant=proxy`、`source.type=blob`。阶段 B 起播放改为代理优先（开始时固定变体、失败回退原源），证据见 `timeline-proxy-first-media.md`「当前状态」。
  - 代理层解码失败回退（单测）：代理变体 acquire 失败后，引擎删除代理计划并在代理 acquire 之后重新以原源 acquire 当前播放头帧；同目标多个失败层只排队一次原源重绘。
  - 多源 Blob 升级（浏览器）：项目 `mtjjlqurx1qj8f`（两个约 51s 视频源）。修复前第二源首次定位时整包尚未就绪，句柄固定为代理 Range URL；整包随后完成（`preview.proxy.blob.load=2`、`blob.bytes=3,853,842`，第二源整包 3,853,842 B）后仍持续 `sourceType:"url"`。修复后同一变体在下一目标构建出现 `sourceType:"blob"`，统计 `preview.proxy.blob.upgrade=1`。单测「短代理整包在首次定位后完成时，同一变体升级为 Blob 源」覆盖升级与不误报失败。
  - 代理解码失败回退（浏览器）：将包含 `/_renditions/proxy/` 的 GET 替换为 200 + 11 B 假 MP4 后，seek 到 75s：Worker 先以代理 `variant=proxy:…` + Blob 解码，5ms 后以原源 `variant=null` + `sourceType:"url"` 对当前定位 exact 重绘；其后 seek 到 59.4s 均为原源，未再请求该代理。dispose 统计 `preview.proxy.fallback.decode=2`、`filmstrip.proxy.fallback=2`（两个视频源的代理均被假响应替换，胶片条按源各上报一次；归因按计数推断）、`preview.proxy.blob.upgrade=2`、`preview.proxy.blob.evict=2`、`blob.bytes=0`。失败后本次挂载不再选择代理，符合验收 4。
  - 共享状态：单源挂载统计 `filmstrip.proxy.request=1`、`preview.proxy.request=1`，两者 `ready=1`，仅一条状态请求链。
  - 生命周期：关闭编辑器后 dispose 快照无残留代理读取/计时器；`ProxyMediaCache.dispose` 清空 Blob 条目与字节。
  - 长代理（>120s）：新建 126.02s 测试源（原文件 9,752,387 B，480×270 代理 3,846,538 B）。暂停 seek 到 56s 时 Worker exact 帧使用 `variant=proxy:…`、`source.type=url` 的代理地址；同一代理 URL 的 1 KiB Range 探测返回 206（`Content-Range: bytes 0-1023/3846538`，中段 Range 同为 206），缓存统计无 `preview.proxy.blob.load` / `blob.bytes` / `overLimit`，未发生整包读取。
- 未验证 / 待用户走查：
  - 代理 HTTP 请求失败 / 401/403/404 的真实回退：解码失败已在浏览器构造并验证；请求失败路径仍只有单测覆盖（缓存 `load` 失败、`refresh`）。
  - 多源变体隔离已在 `mtjjlqurx1qj8f` 两源浏览器验证（`0a98…` / `d991…` 变体各自隔离、无混帧）；`MAX_SOURCES=4` 双变体淘汰未构造显式日志验证，仅观察两源两变体并存无异常。
  - 720p 画质、32 MiB / 96 MiB 上限在真实长素材下的手感（用户走查；长代理 126s 项目已验证不整包，短代理项目已验证 Blob 命中，但画质与上限手感需用户确认）。
  - 首帧相对既有基线的显式耗时未计时；仅确认首个边界未选代理、拖动期 Blob 生效。
- 自动化检查（2026-12-13 验收修复后复跑）：`npx tsc --noEmit` 通过；`npx vitest run src/__tests__/features/canvas/timeline --maxWorkers=1` 91 文件 / 1333 用例通过；`use-video-previews` 9 用例通过；本次修复文件 ESLint 无输出（0 error / 0 warning）；`npm run check:spec-links` 通过（506 条链接 / 1377 处路径引用）。
- 2026-12-19 验收复跑：时间线/音频相关 web 测试 99 文件 / 1487 用例通过（单 worker），根项目 typecheck 与 lint 通过（0 error / 9 warning）。预览 `mtjjlqurx1qj8f` 打开时间线编辑器后，对 `[data-timeline-ruler]` 做合成指针拖动，播放头依次显示 `00:17:04` / `00:49:09` / `01:21:15` / `02:19:04`，确认 ruler seek 与界面时间显示联动；24 次快速定位的脚本采样得到 p50 63.0ms / p95 102.8ms / max 161.9ms，但该数据包含脚本固定等待且无基线对照，不能作为 A/B p95 验收。代码核对：暂停代理请求窗口最多 4 源（`PROXY_MAX_SOURCES`）、播放最多 8 源，`SourceStore` LRU 淘汰计入 `source.evict`，`session-worker` 在活跃源超过 4 时按最近使用时间淘汰空闲源；本轮未在浏览器中构造第 5 源以观察淘汰日志。代理 HTTP 401/403/404 真实回退、720p / 32/96 MiB 上限手感与首帧耗时仍未覆盖，状态保持「已确认」。
- 下一步：480p 走查保留为 v1 历史验收记录；单一代理编辑源已按 `timeline-proxy-only-editing.md` 实现（已随 `7f33fac5` 提交并推送）。剩余：受影响 Spec 逐项回写、`npm run check:spec-links`、ESLint 与时间线测试复跑、浏览器真实短/长代理与失败/手动降级/导出/带宽对比验收；「已实现」状态需用户确认。

- 2027-01-01 预览复跑（`mtxij9lscl5m0a` 时间线节点 `l-GjnXCs2faP8Pi`）：打开编辑器后对 ruler 做 1 次拖动（定位到 00:15:19）与 8 次快速点击定位，时间显示依次更新为 `00:03:29` / `00:10:06` / `00:16:14` / `00:22:21` / `00:28:29` / `00:16:14` / `00:08:04` / `00:24:24`；关闭编辑器后 dispose 统计：`preview.source.proxy=6`、`preview.source.original=1`（首个边界）、`preview.proxy.blob.upgrade=1`、`frame.request.scrub=11`、`frame.request.exact=8`、`preview.coarse.request=3` / `present=1`、`preview.stalePresent=2`，无失败/回退键；`timeline.proxy` 统计 `media.proxy.blob.load=1`、`hit=2`、`bytes=0`（释放后）。未完成：真实 401/403/404 与 Blob 超限失败回退、长代理 >120s Range 有界、5 源淘汰、A/B 上屏 p95、播放/音频/波形/胶片条完整复测，状态保持「已确认」。

- 2027-01-01 预览复测二（`mtxij9lscl5m0a` 时间线节点 `l-GjnXCs2faP8Pi`）：
  - 播放 4s：时间从 `00:00:00` 到 `00:04:02`，暂停日志 `preview.request.playback=123` / `preview.present.playback=123`、`frame.request.exact=124`、`frame.path.next=87` / `current=30` / `iterate=5`、`audio.sourceOpened=1`（`audio.source.original=1`）、`audio.bufferScheduled=156`；编辑器内可见 3 个波形 canvas、17 个胶片条缩略图 `<img>` 与预览 canvas。
  - 代理失败注入：临时将 `POST /api/files/video-previews` 返回 500 后打开编辑器，片段显示「代理失败」角标与横幅「素材 20250921_203046 的视频代理处理失败。可在片段右键菜单重试，或手动降级为原源。」；dispose 统计 `preview.proxy.requestFailed=1`、`filmstrip.proxy.requestFailed=1`、`preview.source.notReady=6`，无 `preview.source.original`（失败未回退原源）；刷新页面重开编辑器后失败标记消失、代理恢复正常（重开重新评估）。手动重试/手动降级按钮点击、真实 401/403/404 与 Blob 超限、长代理 >120s、5 源淘汰、A/B 上屏 p95 与 20 次往返拖动仍未覆盖，状态保持「已确认」。