# Timeline Preview Proxy（时间线预览拖动代理源与有界缓存）

状态：已确认（2026-12-13 用户回复「确认推荐方案」：v1 复用 480p `proxy.scrub`、播放保持原源、短代理 120s / 24 MiB / 64 MiB 缓存等推荐项按本 Spec 定稿；实现已完成并提交（未推送），待用户验收）。

## 目标

1. 时间线**暂停状态的播放头拖动、标尺点击与精确 settle**（下称「预览定位」）不再反复读取原视频字节；代理就绪时优先从既有 `proxy.scrub` 派生读取，代理未就绪/失败时保持原源 Range 回退。
2. 对时长有界的短代理，一次读取到编辑器级内存缓存并以本地 Blob 解码；后续拖动在缓存范围内不再产生网络请求。对长代理仍按 Range 读取，不做整包下载。
3. 代理源选择、预热、失败回退与生命周期有明确边界；不因预览代理阻塞首帧、放大服务端渲染或改变播放/音频/波形/导出。
4. 复用现有 `POST /api/files/video-previews`、`proxy.scrub` 配方、`media-renditions` 队列与 DB 状态；v1 不新增接口、配方、数据库字段、队列或服务端路由。
5. 预览与视频胶片条按源共享同一份代理状态查询，避免同一时间线重复请求/轮询；胶片条自身的解码规则不变。

## 范围

- 时间线预览视觉层（`PlaybackEngine` / `PreviewScheduler` / `MediaSessionPool` / `session-worker`）的源选择：暂停拖动与 settle 使用代理，播放继续原源（已确认，见 7.2）。
- 从现有 `FilmstripProxySources` 抽出可被预览复用的「按源代理状态 + 就绪 URL + 轮询/回退」共享状态层；胶片条行为与公开契约保持不变。
- 新增编辑器级 `PreviewProxyCache`：短代理整包 Blob 缓存、长代理Range 打开、按源去重、取消与淘汰。
- Worker 源会话按「原源 / 代理」变体隔离；帧缓存、顺序窗口与播放头帧缓存不得跨变体复用。
- 预览代理的统计、单测、集成测试与浏览器网络验收。
- 相关 Spec 的引用与冲突条款登记（见第 11 节）；已按第 11 节同步修改。

## 非目标

- 不新增 `proxy.preview` 或其他配方，不提高代理分辨率；v1 只消费现有 480p `proxy.scrub`。720p 评估见 7.1。
- 不新增/修改 `POST /api/files/video-previews` 的请求或响应契约；不新增服务端路由、队列、任务、数据库迁移或字段。
- 不改变播放、音频、波形与导出路径；导出仍使用原源，代理音频不进入预览混音。
- 不把原视频整包下载或物化为 Blob；整包读取只允许发生在有界的派生代理上（规则 3）。
- 不实现 IndexedDB / Cache Storage 的持久代理缓存；v1 只做编辑器内存缓存。跨页面会话的持久缓存另行评估。
- 不改变胶片条 10.15.3.6 的源选择、批量稀疏解码、初始 300ms 等待与页面级已就绪缓存；胶片条只共享状态查询，不要求改用代理 Blob。
- 不改变远跳抢占、顺序窗口、后退预填、播放头帧缓存、anchor 质量门控与导出图片路径；本 Spec 只替换预览定位的源输入。
- 不承诺长代理或任意冷跳的零网络/零延迟；长代理仍可能产生 Range 往返。

## 术语

| 术语 | 含义 |
| --- | --- |
| 预览定位 | 暂停态的播放头拖动（scrub）、标尺点击/seek 与拖动结束的 exact settle；不含播放态的逐帧推进 |
| 代理 | `specs/media/media-rendition-pipeline.md` 定义的 `proxy.scrub` 派生 MP4；逻辑 URL 含配方摘要 |
| 短代理 | 代理时长 ≤ `PREVIEW_PROXY_FULL_MAX_SECONDS` 且读取后不超过 `PREVIEW_PROXY_BLOB_MAX_BYTES` 的代理；v1 初值 120s / 24 MiB |
| 长代理 | 不满足短代理条件的代理；只按 Range 读取，不做整包 Blob |
| 代理变体 | 同一媒体源的代理解码源；与原源变体共享 `mediaId`，但会话、UrlSource/BlobSource 缓存与帧缓存相互隔离 |
| 代理就绪 | `POST /api/files/video-previews` 返回 `proxy.status === "ready"` 且 `url` 非空 |
| 代理失败 | 状态 `failed`、请求失败，或代理解码/读取失败；本次编辑器挂载内按规则 2.6 回退 |

## 已验证事实（2026-12-12，只读代码）

1. 预览引擎的视觉源仍走 `PlaybackEngine.ensureSource` → `SourceStore.acquire` 的原源；预览代码没有 `proxy.scrub` 选择逻辑，`proxy.scrub` 当前唯一消费方是 `filmstrip-proxy-source.ts`。
2. `SourceStore` 对远端源只返回 `{ url, delivery, credentials }` 描述，不物化整包 Blob；远端整包 Cache Storage 条目会被删除。`CacheStorageSourceCache` 只服务本地 `blob:` / `data:` 源。
3. 预览/播放 Worker 的源输入为 `UrlSource(Request(url, init), { maxCacheSize: 32 MiB, parallelism: 4, fetchFn: rangeOnlyFetch() })`；胶片条为 16 MiB / 2 并行。`rangeOnlyFetch()` 要求 `206 Partial Content`，拒绝 200 整包响应。
4. `session-worker` 当前 `MAX_SOURCES = 4`；源会话键为 `mediaId|version`，超过上限关闭最久未用源并释放其 `UrlSource` 缓存。`rewind-ring` 按源隔离，`scrub` 的命中要求帧区间包含目标；`exact` 反向未命中才做 0.5s 有界回填。
5. `PreviewScheduler` 对同一次拖动使用 `cache: "scrub"`，拖动 settle 使用 `cache: "exact"`，播放使用 `cache: "none"`；目标跳变超过 `FAR_TARGET_SECONDS = 2` 会抢占在途 scrub；`scrub` 不启用 anchor fallback。
6. `POST /api/files/video-previews` 返回 `proxy` 的 `status` / `url` / `duration` / `width` / `height` / `fps`（就绪时）或 `retry_after_ms` / `error` / `retryable`（未就绪/失败时）；代理元数据实际包含 `size`，但当前响应不返回该字段。
7. 现有 `FilmstripProxySources` 已实现按源单飞、可见触发、初始最多 300ms 等待、`retry_after_ms` 轮询、页面会话已就绪 URL 缓存、`requestUsers` / `sourceUsers` 冻结与代理解码失败回退；其状态字段与预览需求基本重合，但当前只向胶片条暴露 `src`。
8. 服务端文件读取允许缓存：流式会话文件为 `private, max-age=31536000, immutable`，签名交付为 `private, max-age=4h, immutable`；`POST /api/files/video-previews` 的 JSON 为 `no-store`。签名/凭据解析沿用 `resolveMediaUrlWithRetry` + `credentialsForDelivery`。
9. 现有预览的 32 MiB `UrlSource` 缓存在远距离 seek 时会被新 GOP/索引读取挤出；`MAX_SOURCES = 4` 时超过 4 个源会关闭旧源并释放其字节缓存。这是播放头拖动反复下载原源字节的直接原因。
10. 现有 Spec 曾明确写着「预览监视器不请求 `/api/files/video-previews`」与非目标「播放、音频、波形与预览不使用代理」；本 Spec 确认后已按第 11 节同步修订这些条款，不再保留矛盾。

## 业务规则

### 1. 代理产物与配方

1.1 v1 只消费现有 `proxy.scrub`（最大宽 480、1s GOP、H.264 crf30、保留 AAC 音轨）。代理产物由 `media-renditions` 队列生成，预览只读 DB 状态与就绪 URL；预览不触发新的配方、转码参数或产物类型。

1.2 预览只使用代理的**视频**样本；代理内的音频轨不解码、不进入预览混音。预览音频继续使用原源/分离音频的既有路径。

1.3 代理是服务端生成的派生文件，不是用户原文件。规则 3 允许在明确上限内把短代理整包读入内存；原视频、音频源与导出源仍禁止整包物化。

1.4 代理请求只针对播放头当前可见视频源及紧邻播放头的下一批视频源（具体窗口见 1.5），不遍历全部片段、不为离屏片段预取。胶片条已经请求过的源复用共享状态，不重复发 `POST`。

1.5 v1 的请求窗口：当前播放头所在视频片段，以及时间线上与当前播放头距离 ≤ 2s 的其它可见视频源；最多 4 个源。窗口随播放头移动重新计算；离开窗口的源停止预览侧轮询，但不取消服务端已入队任务。

1.6 代理产物就绪但元数据无效、URL 为空、源归属失效或代理解码失败时，按规则 2.6 回退原源；不得使用半成品或过期摘要的 URL。

### 2. 源选择状态机

2.1 每个源在编辑器挂载内维护一个状态：`unknown` / `pending` / `ready` / `failed` / `request-failed`。`ready` 保存逻辑代理 URL 与元数据；`failed` 与 `request-failed` 的区别仅用于是否允许下次进入重新查询。状态按源单飞，同一源同一时刻最多一个状态请求。

2.2 **首帧不等待代理**：打开时间线或首次定位时，立即用原源完成首帧；代理状态查询并行发起，不复制胶片条的 300ms 阻塞等待。若页面会话已有该源的 `ready` 缓存，则首帧可直接使用代理 Blob/URL；否则使用原源，直到代理就绪且满足规则 2.4 的切换边界。

2.3 **一次性选择、会话内不切换**：每次 `beginScrub` 或一次独立的点击 seek 在选择源时固定变体；该次拖动/seek 的后续 `updateScrub`、`endScrub` settle 使用同一变体。代理在拖动过程中变为 `ready` 时，只在日志/统计记录 `preview.proxy.readyDuringSession`，不切换当前会话。

2.4 允许切换的边界只有：下一次 `beginScrub`、下一次独立点击 seek、播放开始、或文档/源版本变化。切换前必须结束旧变体的在途请求或让其自然过期；不得把旧变体帧上屏到新变体会话。

2.5 `ready` 的代理按逻辑 URL（含配方摘要）作为缓存键；原源与代理的帧缓存、顺序窗口、播放头帧缓存、anchor 缓存全部按变体隔离，禁止跨变体复用同一帧。

2.6 回退规则：

- `pending` / `running`：当前会话使用原源；按 `retry_after_ms` 轮询，不阻塞预览。
- `failed`：当前会话使用原源；本次编辑器挂载内不再自动请求该源代理；用户手动重试（现有 `retry: true`）或重新打开编辑器后才重新评估。
- `request-failed`：当前会话使用原源；停止当前轮询，下一次进入该源（新的 `beginScrub`/seek）时允许重新查询一次。
- 代理解码失败或代理 Blob 读取失败：当前会话立即回退原源，删除页面级 `ready` 缓存，并在本次挂载内把该源标记为 `failed`；不得反复重试同一代理 URL。用户手动重试或重新打开编辑器后才重新评估。
- 代理 401/403/404：由现有源解析层重新描述一次；仍失败按 `request-failed` 处理，不进入无限重试。

2.7 `ready` 代理的时长可能比源短/长不超过一个编码帧；超出代理可解码范围的时间点按单次请求失败回退原源，不重排片段、不改片段 `out`、不扩大代理范围。

### 3. 短代理整包缓存与长代理 Range

3.1 短代理判定：`proxy.duration ≤ PREVIEW_PROXY_FULL_MAX_SECONDS`（v1 初值 120s）。满足时，在编辑器空闲阶段发起一次完整 GET（不带 Range）；逻辑 URL 先经 `resolveMediaUrlWithRetry` 解析，并按 `credentialsForDelivery` 传入凭据。读取上限 `PREVIEW_PROXY_BLOB_MAX_BYTES`（v1 初值 24 MiB）。若响应 `Content-Length` 超过上限，或流式读取超过上限，立即中止并转入长代理路径；不得把超限响应继续读完。

3.2 短代理读取成功后保存为 `Blob`，由 `PreviewProxyCache` 按源持有。Worker 使用 `BlobSource(blob)` 解码；不再为该源发起代理 Range 请求。`Blob` 只在编辑器挂载内存在，不写入 IndexedDB、Cache Storage 或文档。

3.3 缓存预算：`PreviewProxyCache` 采用按字节 LRU，默认 `PREVIEW_PROXY_BLOB_CACHE_BYTES = 64 MiB`，最多 4 个源；条目按 `mediaId + proxyDigest` 计。超出预算时关闭并释放最久未使用的 Blob；被当前会话 pin 的条目不淘汰。编辑器关闭、源版本变化或文档替换导致源集合变化时释放对应条目；如为其它消费方创建了 object URL，一并撤销。

3.4 短代理读取是低优先级后台任务：不得阻塞首帧、不得与首帧 exact 解码争抢同一个 Worker 交互通道；在播放开始、页面隐藏、源版本/源集合变化、源离开请求窗口或编辑器关闭时取消。每个源最多一个在途读取；重复请求复用同一 Promise。

3.5 长代理（时长 > 120s 或超过 Blob 上限）不整包读取；使用现有 `UrlSource`（32 MiB / 4 并行）按 Range 读取，遵守 `timeline-range-media-source.md` 规则 1.3–1.5 的 206、凭据与错误规则。长代理不承诺拖动全程零网络；其收益来自更小的代理码率与更短的 GOP，不来自整包缓存。

3.6 短代理 Blob 读取失败（网络、权限、解码不兼容、无法完成读取）时：删除部分结果，按规则 2.6 回退原源；本次挂载内不再尝试同一代理的整包读取，也不反复请求同一 URL。长代理的 Range 失败按 `timeline-range-media-source.md` 处理。

3.7 代理 Blob 与 HTTP 缓存的关系：完整 GET 可能被浏览器 HTTP 缓存保留（服务端允许 `private, max-age=4h, immutable`），但本 Spec 不依赖该行为；编辑器内以 Blob 为准。不得以「200/206」或 Network 的 Size 列作为命中判据，命中判据是 Worker/缓存统计与是否发起新请求。

### 4. Worker 会话、缓存与调度

4.1 源会话键在现有 `mediaId|sourceVersion` 基础上增加变体：原源为 `original`，代理为 `proxy:<digest>`。同一 `mediaId` 的原源与代理不得共用 `Input`、`UrlSource`/`BlobSource`、顺序窗口、`rewind-ring` 或 anchor 缓存。

4.2 `session-worker` 的 `MAX_SOURCES` 维持 4，不因预览代理扩容。同一时刻只为播放头附近、当前模式需要的变体保留会话；切换模式或变体时，旧变体在无在途请求后按 LRU 关闭。若实测出现频繁重建，需另立决策评估提高上限或播放改代理，不得在本 Spec 内静默扩大内存。

4.3 缓存意图不变：暂停拖动 `cache: "scrub"`，settle `cache: "exact"`，播放 `cache: "none"`；代理 Blob 只是源输入，不改变调度器的单飞、抢占、anchor 与预滚规则。

4.4 代理变体的 `cache: "scrub"` 与 `cache: "exact"` 帧按代理源时间记账；原源变体继续按原源时间记账。切换变体后，播放头帧缓存不得返回另一变体的帧。

4.5 预览的 `PreviewProxyCache` 与胶片条 Worker 的 `UrlSource` 缓存相互独立；两者可以共享状态与逻辑 URL，但不要求共享字节缓存，也不得让胶片条的解码订阅阻塞预览切换。

4.6 播放开始：视觉源切换到原源变体（若 7.2 维持「播放原源」）；代理变体的在途请求按调度器规则取消或自然过期，代理 Blob 保留在 `PreviewProxyCache` 供下一次暂停拖动使用。播放停止后的第一次定位重新按规则 2 选择变体。

### 5. 预热、取消与并发

5.1 预热只指短代理 Blob 读取；不通过逐帧解码预热，不建立第二套媒体源。长代理不主动预热，沿用现有 2s 顺序窗口与播放头帧缓存。

5.2 短代理读取触发时机：源进入请求窗口、代理 `ready`、且首帧已经上屏或编辑器处于空闲（以先到者为准）。播放中不启动新的短代理读取；已有读取在播放开始时取消。

5.3 取消必须释放网络响应体、计时器与临时 Blob；取消后不得把结果写入缓存或触发状态切换。源集合变化、源版本变化、页面隐藏与编辑器关闭均取消对应读取。

5.4 并发上限：短代理整包读取在预览侧同时最多 2 个源；状态请求按源单飞。胶片条的请求与预览共享状态时不得被预览的取消逻辑中止。

5.5 **代理就绪/生成中不采样原源 anchor**：后台 anchor 采样按句柄变体执行。编辑器已提供代理状态与代理缓存、句柄为原源、且该源代理状态为 `ready` 或 `pending` 时，在采样执行前跳过该需求（统计 `anchor.skipProxy`）并删除需求，不读取原源字节；原源 anchor 因规则 2.5 的变体隔离无法被代理会话复用，读取只会在下一次代理边界被废弃。状态为 `unknown` / `failed` / `request-failed` 时维持原行为（原源采样）。代理变体句柄的采样不受影响；代理会话在目标附近缺帧时按既有规则自行登记并采样代理 anchor。

### 6. 可观测性

6.1 统计至少包含：`preview.proxy.request`、`preview.proxy.ready`、`preview.proxy.failed`、`preview.proxy.requestFailed`、`preview.proxy.selected.proxy`、`preview.proxy.selected.source`、`preview.proxy.readyDuringSession`、`preview.proxy.blob.load`、`preview.proxy.blob.loadFailed`、`preview.proxy.blob.bytes`、`preview.proxy.blob.evict`、`preview.proxy.blob.upgrade`（同一代理变体由 Range URL 句柄升级为 Blob 句柄）、`preview.proxy.fallback.decode`、`preview.proxy.cacheHit`，以及规则 5.5 的引擎侧计数 `anchor.skipProxy`。

6.2 统计按源聚合，不记录用户媒体 URL、签名参数或逐帧内容；日志只记录源逻辑键、代理摘要、状态与字节数。浏览器验收区分「代理 Blob 命中」「代理 Range 命中」「原源回退」，不得用单一 Network 请求数代替。

### 7. 已确认的实现方向

7.1 配方：v1 复用现有 `proxy.scrub` 480p（2026-12-13 用户确认）；不新增 `proxy.preview` 720p。720p 作为后续独立评估，若启动需另立 Spec 或修订本文，并重新评估短代理阈值、缓存预算、服务端编码与存储成本。

7.2 播放源：播放继续使用原源（2026-12-13 用户确认；保持画质/音质，只有暂停定位走代理）。播放也使用代理不在本期范围；若后续要改，需新增播放画质/音频验收。

7.3 短代理阈值：120s / 24 MiB / 缓存 64 MiB 随推荐方案确认，作为 v1 初值；实现后按真实 480p 代理体积与内存预算复核，调整需回写本 Spec。若 720p 获批，这些值必须重算。

7.4 v1 不在 `POST /api/files/video-previews` 的 `proxy` 就绪 payload 中增加 `size` 字段；用 `duration` + 读取上限判断短/长代理。后续如需增加，属于接口契约变更，需单独确认。

7.5 v1 不做 IndexedDB / Cache Storage 持久代理缓存；若长代理重复打开仍是问题，再另立 Spec，不在本文偷加持久层。

7.6 v1 复用现有 `POST /api/files/video-previews`，同时登记代理与雪碧图；不新增「只请求代理」的参数。若只为预览请求代理造成不必要的雪碧图任务，后续单独评估接口优化，不在本期擅自改接口。

### 8. 技术影响

- 新增/调整前端模块（仍在 `features/canvas/timeline` 内）：
  - `editor/`：从 `filmstrip-proxy-source.ts` 抽出共享的按源代理状态/查询层；胶片条保留现有选择规则；预览使用只读/订阅视图，不复制轮询。
  - `preview/`：新增 `PreviewProxyCache`（短代理 Blob LRU、长代理 URL 提供、取消与统计），由 `PlaybackEngine`/编辑器持有。
  - `playback-engine/`：视觉目标增加源变体选择；`beginScrub`/点击 seek/播放开始按规则 2 选定变体；`setDocument`/关闭时释放代理缓存。
  - `media-session/`：帧请求携带源变体与源描述；`MediaSessionPool` 不解析代理 URL。代理 Blob 作为源描述按源会话建立/复用，按引用传递，不得逐帧复制整包字节。
  - `media-worker/`：源会话键加入变体；`BlobSource` 与 `UrlSource` 共用既有 `inputOf` 路径；`MAX_SOURCES` 不变。
- 服务端、数据库、队列与 `POST /api/files/video-previews` 的 v1 契约不变；若 7.1/7.4 选择扩展，另行修改。
- 测试：源选择状态机（不等待首帧、会话内不切换、回退）、短代理 Blob 上限与 LRU、长代理 Range、变体隔离、播放/拖动切换、共享状态去重、取消与释放；浏览器网络 A/B 与帧时序验收。
- 文档：已同步第 11 节列出的冲突条款与索引。

### 9. 异常与边界

1. 代理状态查询超时/网络失败：当前会话原源；不阻塞首帧；下一次进入允许一次重新查询。
2. 代理 Blob 超过上限或 `Content-Length` 缺失且流式超限：中止读取，转长代理 Range；已读字节丢弃，不进入 LRU。
3. 代理 Blob 读取成功但解码失败：删除缓存，回退原源，本挂载内标记该源代理失败；不得反复尝试同一 Blob。
4. 代理 URL 签名过期：按现有 `resolveMediaUrlWithRetry` 重新描述一次；Blob 已在内存时不重新解析。
5. 代理时长与源不一致：超出范围的时间点单次回退原源；不改变片段边界。
6. 源被删除/替换/版本变化：取消状态查询、Blob 读取与在途解码；释放变体会话与缓存；按新源重新评估。
7. 页面隐藏/恢复：暂停短代理读取与状态轮询；恢复后按当前播放头重新计算请求窗口，不自动重试已失败源。
8. 内存压力/Worker 崩溃：按现有 LRU/重建规则处理；代理 Blob 可被淘汰，淘汰后下一次定位回退代理 Range 或原源。
9. 播放开始/文档替换时短代理读取在途：取消读取；不得在播放入口等待代理 Blob。
10. 多轨/多源同时可见：按源独立选择变体；任一源代理失败只回退该源，不影响其它源。

### 10. 验收标准

1. **短代理命中**：使用单视频片段（代理时长 ≤120s）的项目，代理就绪并完成一次短代理读取后，暂停态在同一片段内做 20 次往返拖动（每次覆盖多个目标时间）：预览 Worker 不再出现该源的原源 Range 请求，也不再出现该源的代理 Range 请求；最终 exact 帧与播放头时间一致。Network 中允许存在首次代理完整 GET；其后的零请求由预览 Worker/缓存统计与 Network 双重确认；胶片条独立 Worker 的请求按源归属排除，不计入本项。
2. **首帧不等待**：代理状态为 `unknown`/`pending` 时打开时间线或首次定位，首帧使用原源并按既有基线上屏；不得因等待代理出现空白或超过基线明显延迟。代理就绪后的下一次 `beginScrub` 使用代理。
3. **会话内不切换**：拖动过程中代理从 `pending` 变 `ready`，当前拖动继续使用原源；松手 settle 仍使用原源；下一次 `beginScrub` 才使用代理。统计 `preview.proxy.readyDuringSession` 增加，且无旧/新变体帧混用。
4. **回退**：代理 `failed`、请求失败、401/403/404、Blob 超限或解码失败时，当前定位回退原源并正常出帧；同一挂载内不自动重复请求失败代理；手动重试或重开编辑器后可重新评估。
5. **长代理**：代理时长 >120s 时不做整包 GET；预览 Worker 只出现代理 Range 请求，读取字节有界；拖动仍明显少于原源字节；不因长代理回退到原源整段读取。胶片条独立 Worker 的请求按源归属排除。
6. **播放/导出/音频不变（按 7.2 确认的播放源）**：若播放维持原源，播放仍按现有原源路径出帧与出声；若 7.2 选择播放也使用代理，则按 7.2 另行补充播放画质/音频验收。导出成片、音频排程、波形与分离音频行为不变；代理音频不进入预览混音。
7. **共享状态**：同一时间线内胶片条与预览同时请求同一源时，每个编辑器挂载最多一个状态请求/轮询链；胶片条原有 300ms 初始等待、可见触发与回退规则不变。
8. **内存与生命周期**：`PreviewProxyCache` 字节不超过 64 MiB、条目不超过 4 个；淘汰/关闭时 Blob 与相关 object URL（如有）释放；编辑器关闭后无代理 Worker 源会话、在途读取或计时器残留；`MAX_SOURCES` 仍为 4。
9. **多源/多轨隔离**：两个以上视频源分别有代理/原源变体时，帧缓存、顺序窗口与 anchor 不跨源/跨变体复用；某源代理失败只影响该源。
10. **接口与配方不变**：v1 的 `POST /api/files/video-previews` 请求/响应、`proxy.scrub` 配方、`media_renditions` 数据结构与队列不变；若实现需要改这些，先回到 Spec 确认。
11. **可观测性**：验收记录源选择结果、代理状态、Blob 命中/字节、Range 请求、回退原因与切换边界；不以单一 Network 面板截图作为唯一证据。
12. **画质**：480p 代理在预览输出尺寸下可接受（由用户走查确认）；若不可接受，按 7.1 评估 720p，不在本 Spec 内静默提高分辨率。

### 11. 与现有 Spec 的关系

2026-12-13 用户确认推荐方案后，下列冲突条款已按本表同步修订；未列出的规则不变。

| 现有 Spec / 条款 | 处理 |
| --- | --- |
| `specs/canvas/timeline/timeline-media-engine-architecture.md` 非目标 2「不新增服务端…代理路由」 | 本 Spec 不新增路由/配方/DB；预览消费既有 `proxy.scrub` 与本非目标不冲突。该 Spec 第 1/3/4 节的源选择与源会话规则由本 Spec 扩展；其调度、anchor、预滚与帧缓存预算/命中规则不变，源变体隔离按本 Spec。 |
| 同 Spec 「当前状态」2026-12-12「播放、音频、预览、导出路径不变」 | 已改为「播放、音频、导出不变；预览定位按本 Spec 使用代理」，实现进度待登记。 |
| `specs/canvas/timeline/timeline-range-media-source.md` 目标 5 / 非目标 1「播放、音频、波形与预览不使用代理」 | 已修订为「播放、音频、波形不使用代理；预览定位按本 Spec 消费既有 `proxy.scrub`」。原源 Range 规则 1.3–1.5、1.6、2.x 继续适用于原源与长代理。 |
| 同 Spec 规则 1.3 表「视频播放 / 预览 32 MiB / 2–4」 | 原源路径不变；代理 Blob 与代理 Range 另按本 Spec 规则 3 记账，不占用原源 32 MiB 预算。 |
| `specs/canvas/timeline/canvas-timeline-node.md` 非目标、5.8、10.15.6.1/4、验收 13 与关系段中「预览监视器不请求 `/api/files/video-previews` / 预览不使用代理」的表述 | 已仅对「预览定位」放开：预览定位可按本 Spec 请求代理；胶片条 10.15.3.6 不变；播放/导出/图片预览仍不请求。原「不请求代理」措辞已同步修订，不再矛盾。 |
| 同 Spec 10.15.3.6（胶片条代理选择） | 胶片条规则继续有效；预览复用其状态查询层，但不改变其 300ms 初始等待、可见触发、批量稀疏解码与回调语义。 |
| `specs/media/media-rendition-pipeline.md` 5.3（胶片条消费） | 继续有效；新增 5.4 只引用本 Spec 作为预览消费方，不新增 profile/接口/字段/队列。 |
| 同 Spec 非目标「时间线播放、音频与波形…不经服务端代理/雪碧图」 | 播放/音频/波形不变；预览定位使用代理后，该句的「播放、音频与波形」范围保持不变；本表已明确预览定位不属于该句的禁止范围。 |
| `specs/canvas/timeline/timeline-far-jump-feedback.md` | 远跳抢占、渐进粗帧、anchor 抑制规则不变；代理只是源输入。 |
| `specs/canvas/timeline/timeline-backward-prefill.md` | 顺序窗口、预滚与播放头帧缓存预算不变；代理变体按源隔离。 |
| `specs/media/media-processing-concurrency.md` | 代理生成仍受现有队列/重型池/租约约束；预览只增加读取侧请求，不新增 ffmpeg 路径或并发池。 |
| `specs/storage/storage-signed-direct-delivery.md` | 代理 Blob 的绝对 URL 解析、签名/凭据与刷新沿用既有规则；不持久化签名 URL。 |

### 12. 已确认决策

1. 2026-12-13 用户回复「确认推荐方案」：v1 复用 480p `proxy.scrub`，不新增 720p 配方。
2. 播放继续使用原源；只有暂停拖动、标尺点击与 settle 使用代理。
3. 短代理阈值 120s / 24 MiB、缓存 64 MiB 作为 v1 初值。
4. v1 不增加代理 API 的 `size` 字段、不做持久代理缓存、复用现有 `POST /api/files/video-previews`（同时登记代理与雪碧图）。
5. 预览与胶片条共享按源代理状态查询；胶片条 10.15.3.6 的解码规则不变。
6. 明确「首帧不等待代理、会话内不切换、失败回退原源、源变体隔离」为实现约束。

### 13. 后续评估（不阻塞 v1）

1. 720p `proxy.preview` 配方与画质升级；需另立 Spec 或修订本文，并重算阈值/缓存/服务端成本。
2. IndexedDB / Cache Storage 持久代理缓存；v1 不做。
3. 代理 API 的 `size` 字段与「只请求代理」参数；v1 不做。
4. 共享状态层从 `FilmstripProxySources` 抽出的模块命名与归属（仍在 `features/canvas/timeline/editor`）；实现时确定。
5. 代理 Blob 读取并发 2、播放开始时取消、首帧后/空闲触发的具体时序；实现时按真实代理体积复核。

### 14. 当前状态

- 2026-12-13 用户回复「确认推荐方案」，状态为「已确认」。实现已完成并随提交 `25f8d7b5` 入库（未推送）；验收中新发现的短代理 Blob 升级缺陷已修复并补充测试（工作区未提交）；状态未改为「已实现」，等待用户完成剩余走查项。
- 已实现：
  - 共享按源代理状态层 `timeline-proxy-sources.ts`：胶片条与预览共用一次状态请求/轮询；胶片条 300ms 初始等待、可见触发、批量稀疏解码与回退规则不变。
  - 编辑器级 `PreviewProxyCache`：短代理 ≤120s 整包 GET → Blob LRU（64 MiB / 4 项 / 2 并发）；`Content-Length` 或流式超 24 MiB 转代理 Range；长代理只提供解析后的 Range 描述；含取消、pin、按源释放与统计。
  - `PlaybackEngine` 暂停边界变体计划：`beginScrub`、点击 seek、`step`、暂停 settle 使用代理；播放、播放中 seek、文档替换回到原源；`preview.proxy.readyDuringSession` 只记账、不切换；文档替换重置首帧上屏门槛，避免新文档首帧前预热。
  - `MediaSessionPool` / `session-worker` 按「媒体键 + 源版本 + 变体」隔离会话、Blob/UrlSource、顺序窗口、回退环与失败状态。
  - `PreviewScheduler` 按变体隔离帧缓存与 presented 记录；代理层解码错误触发按源回退。
  - 代理变体解码失败：引擎删除该源代理计划、释放 Blob，并按当前播放头重绘原源；微任务合并同一目标的多个失败层，当前定位立即回退（规则 2.6）。
  - 同一代理变体的 URL→Blob 升级（规则 3.2）：短代理整包在首次定位之后才完成时，`PlaybackEngine.ensureSource` 在构建下一个定位目标时发现同一代理变体已有 Range URL 句柄且 `PreviewProxyCache.hasBlob` 为真，删除旧句柄登记与 anchor 记录，改以 Blob 源注册并记 `preview.proxy.blob.upgrade`。旧 URL 句柄不调用 `pool.releaseSource`（避免把在途请求以失败结束并误触回退），留给已发出请求自然完成，Worker 源会话按 LRU 关闭。
  - 原源 anchor 采样跳过（规则 5.5）：`runAnchorSampling` 执行时查询共享代理状态，原源句柄在 `ready`/`pending` 时删除需求并记 `anchor.skipProxy`；`failed` / `request-failed` / `unknown` 维持原源采样；代理变体句柄不受影响。
- 已验证事实（2026-12-13，浏览器走查 + 自动化）：
  - 短代理命中：项目「Test」时间线（30s，1 个视频源 `aab38a16…`，代理 `…_f7fee08d1d3cd167.mp4`）。代理就绪并完成一次整包读取（799,315 B）后，在同一片段内做 20 次往返拖动（每次 5 个中间目标 + settle）：Network 滚动 500 条窗口无新增请求；Worker 消息中 scrub/exact 帧均为 `variant=proxy:…`、`source.type=blob`；统计 `preview.proxy.blob.load=1`、`preview.proxy.blob.bytes=799315`、`preview.proxy.cacheHit=1`、`preview.proxy.selected.proxy=26`；无 `fallback.decode`、`loadFailed`、`evict`、`overLimit`。
  - 首帧不等待：首个变体边界统计 `preview.proxy.selected.source=1`（状态未知时直接原源），其后边界选择代理；整包读取与代理解析在后台完成，未阻塞首帧。
  - 会话内不切换：新增 `playback-engine.test.ts`「暂停拖动按边界固定代理变体，代理中途就绪不切换，播放回到原源」，覆盖 unknown→ready 期间拖动与 settle 保持原源、`readyDuringSession=1`、下一次 `beginScrub` 才选代理。
  - 播放回到原源：播放期间 Worker 的 exact 帧为 `variant=original`、`source.type=url`；暂停后下一帧恢复 `variant=proxy`、`source.type=blob`。播放只新增音频 m4a Range 请求，未新增代理请求。
  - 代理层解码失败回退（单测）：代理变体 acquire 失败后，引擎删除代理计划并在代理 acquire 之后重新以原源 acquire 当前播放头帧；同目标多个失败层只排队一次原源重绘。
  - 多源 Blob 升级（浏览器）：项目 `mtjjlqurx1qj8f`（两个约 51s 视频源）。修复前第二源首次定位时整包尚未就绪，句柄固定为代理 Range URL；整包随后完成（`preview.proxy.blob.load=2`、`blob.bytes=3,853,842`，第二源整包 3,853,842 B）后仍持续 `sourceType:"url"`。修复后同一变体在下一目标构建出现 `sourceType:"blob"`，统计 `preview.proxy.blob.upgrade=1`。单测「短代理整包在首次定位后完成时，同一变体升级为 Blob 源」覆盖升级与不误报失败。
  - 代理解码失败回退（浏览器）：将包含 `/_renditions/proxy/` 的 GET 替换为 200 + 11 B 假 MP4 后，seek 到 75s：Worker 先以代理 `variant=proxy:…` + Blob 解码，5ms 后以原源 `variant=null` + `sourceType:"url"` 对当前定位 exact 重绘；其后 seek 到 59.4s 均为原源，未再请求该代理。dispose 统计 `preview.proxy.fallback.decode=2`、`filmstrip.proxy.fallback=2`（两个视频源的代理均被假响应替换，胶片条按源各上报一次；归因按计数推断）、`preview.proxy.blob.upgrade=2`、`preview.proxy.blob.evict=2`、`blob.bytes=0`。失败后本次挂载不再选择代理，符合验收 4。
  - 共享状态：单源挂载统计 `filmstrip.proxy.request=1`、`preview.proxy.request=1`，两者 `ready=1`，仅一条状态请求链。
  - 生命周期：关闭编辑器后 dispose 快照无残留代理读取/计时器；`PreviewProxyCache.dispose` 清空 Blob 条目与字节。
  - 长代理（>120s）：新建 126.02s 测试源（原文件 9,752,387 B，480×270 代理 3,846,538 B）。暂停 seek 到 56s 时 Worker exact 帧使用 `variant=proxy:…`、`source.type=url` 的代理地址；同一代理 URL 的 1 KiB Range 探测返回 206（`Content-Range: bytes 0-1023/3846538`，中段 Range 同为 206），缓存统计无 `preview.proxy.blob.load` / `blob.bytes` / `overLimit`，未发生整包读取。
  - 原源 anchor 跳过（规则 5.5）：项目 `mtjjlqurx1qj8f`（两段约 51s 源、代理已就绪）冷开编辑器后，原源只有首帧允许的 3 个 Range 读取（0-、尾部 68091904-、851968-），anchor 池不再出现 ±15s 窗口读取；修复前同一路径实测 anchor 池发出 36 个原源 Range，最长读到 19,595,264 字节。关闭编辑器后 dispose 快照 `anchor.skipProxy=1`、无 `anchor.start`；多边界冷开（打开后立即移动播放头并继续往返拖动）`anchor.skipProxy=3`、仍无 `anchor.start`，代理就绪后的会话按代理变体采样 anchor（Worker `sample-anchors` 带 `proxy:…`，15 帧）。播放期间仍为原源解码，暂停后的 settle 回到代理变体。单测覆盖原源采样在代理 ready/pending 时跳过、failed 时保留（`playback-engine.test.ts`）。
- 未验证 / 待用户走查：
  - 代理 HTTP 请求失败 / 401/403/404 的真实回退：解码失败已在浏览器构造并验证；请求失败路径仍只有单测覆盖（缓存 `load` 失败、`refresh`）。
  - 多源变体隔离已在 `mtjjlqurx1qj8f` 两源浏览器验证（`0a98…` / `d991…` 变体各自隔离、无混帧）；`MAX_SOURCES=4` 双变体淘汰未构造显式日志验证，仅观察两源两变体并存无异常。
  - 480p 画质、24 MiB / 64 MiB 上限在真实长素材下的手感（用户走查；走查项目「代理走查 126s（自动生成）」已准备，126.02s 单片段）。
  - 首帧相对既有基线的显式耗时未计时；仅确认首个边界未选代理、拖动期 Blob 生效。
- 自动化检查（2026-12-13 验收修复后复跑）：`npx tsc --noEmit` 通过；`npx vitest run src/__tests__/features/canvas/timeline --maxWorkers=1` 91 文件 / 1333 用例通过；`use-video-previews` 9 用例通过；本次修复文件 ESLint 无输出（0 error / 0 warning）；`npm run check:spec-links` 通过（506 条链接 / 1377 处路径引用）。
- 下一步：用户走查 480p 画质与拖动手感；随后由用户决定是否提交本次升级修复、是否将状态改为「已实现」并推送。
