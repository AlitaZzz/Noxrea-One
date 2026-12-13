# Timeline Range Media Source（时间线按需流式源与分离音频波形）

状态：已实现（2026-12-12 起草并完成复核；同日用户明确回复「确认，开始实现」，授权按本 Spec 实施；用户当日要求「去掉 48MB / 20 分钟限制、分离后音频有波形、不影响播放头流畅度、不全量下载」，并同意按本方向推进。实现与三项验收缺陷修复已提交并推送，用户确认将状态设为「已实现」，见「当前状态」；状态只能由用户明确设置）。

## 目标

1. 时间线打开、播放、拖动和波形加载都不再把远端视频整包 fetch 成 Blob；远端源按 HTTP Range 读取，只在播放头热窗口、音频排程窗口和可见波形范围内取数。
2. 分离后的音频片段（无论引用原视频源还是引用画布分离出的 `audio.m4a`）都能显示波形；波形只读音频轨，不读视频 sample，不再受「整个视频文件超过 48MB 或 20 分钟」限制。
3. 播放头拖动复用现有预览调度器的顺序窗口、播放头帧缓存与远跳粗帧规则；本次只替换源加载层，不新建第二套预览路径。anchor、方向预填与 settle 预滚已由 `timeline-proxy-era-simplification.md` 删除。
4. 波形扫描是后台低优先级任务，播放/拖动期间不抢占视频帧和音频排程；不能在主线程产生与时长相关的长任务。
5. 所有远程源的 Range 请求、缓存、取消和失败都有上界；不引入服务端转码、雪碧图或服务端峰值生成。视频源的预览、播放、音频、波形与胶片条按 `timeline-proxy-only-editing.md` 使用单一代理编辑源：代理未就绪/失败时显示占位，不自动回退本文的 Range 源；原源 Range 只用于导出、用户显式手动降级与纯音频 `audio.m4a`。

## 范围

- `SourceStore` 从「远端整包 Blob」改为「源描述 + 本地 Blob」；远端播放使用 `UrlSource`。
- `session-worker` 的播放源从远端 `BlobSource` 改为 `UrlSource`；胶片条按 `canvas-timeline-node.md` 10.15.3.6 消费单一编辑源（代理，或手动降级后的原源；两者都沿用 `UrlSource`，Range 缓存规则不变），导出、源探测等既有 `UrlSource` 路径不变。
- `PlaybackEngine.refreshAudio` / `resolveAudioClips` / `AudioScheduler` 改为按窗口获取音频源，不在文档级解析所有片段。
- `AudioScheduler` 的 `ScheduledAudioClip` 不再携带 `blob`，改为携带源引用；sink 在 lookahead 窗口内建立，离开后释放。
- 时间线波形新增「Range 扫描模式」：`Input` + `UrlSource` + `AudioSampleSink`，只读音频轨；取消 48MB / 20 分钟内容闸门，改为有界桶数与可取消的后台扫描。
- 时间线波形与分离音频的业务展示不变；`TimelineClipWaveform` 的绘制、片段音量、静音与主题规则不变。
- 相关单测、集成测试、浏览器走查与网络请求验收。

## 非目标

- 不新增服务端转码、视频雪碧图、服务端峰值生成或数据库字段；时间线视频源的预览、播放、音频、波形与胶片条按 `timeline-proxy-only-editing.md` 消费 `specs/media/media-rendition-pipeline.md` 的 `proxy.scrub` 代理，未就绪/失败显示占位；不新增接口/队列；配方由 `media-rendition-pipeline.md` 规则 1 定义。
- 不改变时间线文档 schema、片段模型、`sourceAudioEnabled` 语义、分离/恢复操作或导出计划。
- 不改变导出路径：导出仍可能需要完整媒体，属于用户主动操作，不在「打开时间线不全量下载」的约束内。
- 不改变缩略图、源探测的既有 Range 策略；胶片条在代理未就绪/失败时显示占位，不回退本文 Range 源；代理就绪时按 `canvas-timeline-node.md` 10.15.3.6 使用代理（短代理由共享 Blob 解码，长代理经 `UrlSource` Range），手动降级后按本文 Range 读取原源；不把胶片条改成原源整包下载或服务端渲染资源。
- 不改变现有播放头帧缓存与远跳粗帧的参数与语义；本 Spec 只替换源加载方式，并按规则 2.8 收敛打开阶段的胶片条规划范围。锚点采样、方向预填与 settle 预滚已由 `timeline-proxy-era-simplification.md` 删除。
- 不为画布音频节点新增 Range 模式；本次只覆盖时间线。画布音频节点继续按 `specs/canvas/canvas-audio-peaks-cache.md` 的既有 full-buffer 模式与限制执行，后续如需复用另立变更。
- 不做任意冷跳的「零延迟」承诺；纯客户端不整包下载时，冷跳首次精确帧仍可能等待网络往返。

## 术语

| 术语 | 含义 |
| --- | --- |
| Range 源 | 通过 HTTP `Range` 读取远端字节的媒体源；本 Spec 使用 mediabunny `UrlSource`，要求服务端返回 `206 Partial Content` |
| 源描述 | 逻辑源解析后的 `{ url, delivery, credentials }` 等连接信息，不含整包字节 |
| 热窗口 | 播放头当前片段及现有预览调度器维护的 2s 顺序窗口与播放头帧缓存 |
| 音频排程窗口 | `AudioScheduler` 现有 2s lookahead / 500ms 补充窗口 |
| 音频轨范围扫描 | 只读取容器元数据与音频 sample 的 Range 扫描；不读取视频 sample |
| 全量下载 | 对远端源发起不带 `Range` 的整文件 GET，或读取完整响应体并物化为 Blob |

## 已验证事实（2026-12-12，只读代码）

1. `SourceStore.acquire` 对远端源调用 `resolveMediaUrlWithRetry` 后直接 `fetch` 整个响应并 `response.blob()`，再按 LRU 缓存；`ResolvedTimelineSource` 必带 `blob`（`web/src/features/canvas/timeline/source/source-store.ts`）。
2. `PlaybackEngine.refreshAudio` 在文档刷新时调用 `resolveAudioClips`，后者遍历 `document.audioClips()` 并对每个片段 `sourceStore.acquire`，把完整 `blob` 放进 `ScheduledAudioClip`；`AudioScheduler.prepare` 把全部片段保留到文档生命周期（`web/src/features/canvas/timeline/playback-engine/playback-engine.ts`、`web/src/features/canvas/timeline/audio/audio-scheduler.ts`）。
3. `AudioScheduler.getSink` 用 `new BlobSource(clip.blob)` 建立 `Input` 与 `AudioBufferSink`；没有 Range 路径（`web/src/features/canvas/timeline/audio/audio-scheduler.ts`）。
4. `session-worker` 的 `inputOf` 已同时支持 `BlobSource` 与 `UrlSource`；胶片条已经在使用 `UrlSource`（16 MiB / 2 并行），播放源当前仍走 `BlobSource`（`web/src/features/canvas/timeline/media-worker/session-worker.ts`）。
5. 时间线源探测已经用 `UrlSource` 读取元数据，不做整包 Blob 物化（`web/src/features/canvas/timeline/source-probe.ts`）。
6. 时间线「分离音频」是逻辑分离：新音频片段复用原视频 `sourceId`，不生成新文件；音频轨片段波形读取 `source.src`，因此仍指向原视频（`web/src/features/canvas/timeline/operations.ts`、`web/src/features/canvas/timeline/editor/TimelineTracks.tsx`）。
7. 画布视频节点的「分离音频」生成独立的 `audio.m4a` + 静音 mp4（`web/src/features/canvas/editing/client-media/client-video.ts`）；把 m4a 放入时间线后，波形读取的是 m4a。
8. 音频峰值当前有 20 分钟 / 48MB 两道闸门，且先整包读取压缩字节再解码；时间线波形因此无法覆盖大视频（`web/src/lib/audio-peaks/decode.ts`）。
9. 现有预览调度器已经具备 2s 顺序窗口、播放头帧缓存与远跳粗帧；本 Spec 不重新设计这些机制，只替换源读取（`specs/canvas/timeline/timeline-media-engine-architecture.md`、`timeline-far-jump-feedback.md`）。
10. 服务端文件路由与 S3 兼容存储支持 `Range` / `206`；跨域桶的 CORS 必须显式允许 `Range` 并暴露 `Content-Range`、`Accept-Ranges`、`Content-Length`（部署要求，代码层不静默兜底）。

## 业务规则

### 1. 源解析与 Range 契约

1.1 `SourceStore` 不再把远端源物化为 Blob。它只负责逻辑源 → 源描述的解析、签名刷新、凭据、单飞、pin / LRU 与取消；本地文件、`blob:`、`data:` 仍返回 `Blob`，远端返回 `{ url, delivery, credentials }`。`ResolvedTimelineSource` 改为「本地 Blob」或「远端源描述」的判别联合，调用方不得假设远端一定有 `blob`。

1.2 远端源在消费侧用 `UrlSource(new Request(url, { credentials }))` 打开；凭据映射沿用 `credentialsForDelivery`（`signed → omit`、`stream → include`）。源描述缓存只保存 URL 与版本，不保存整包字节。

1.3 Range 缓存按用途分账，且有硬上限：

| 用途 | 缓存 | 并行 | 重试 |
| --- | --- | --- | --- |
| 视频播放 / 预览 | 32 MiB | 2–4 | 最多 3 次退避，之后失败 |
| 音频播放 | 16 MiB | 2 | 同上 |
| 时间线波形 | 16 MiB | 2 | 同上 |
| 胶片条（原源/代理） | 16 MiB / 2 | 2 | 既有规则不变；代理为独立源，缓存按 `src` 分账 |

同一逻辑源在不同用途下可以各自持有 Range 缓存；不要求跨 Worker 共享缓存。缓存上限是运行时预算，不是内容大小限制。时间线视频源的代理 Blob 与代理 Range 按 [timeline-proxy-only-editing.md](timeline-proxy-only-editing.md) 规则 7.1 与 [timeline-preview-proxy.md](timeline-preview-proxy.md) 规则 3 单独记账，不占用本表原源预算；原源 Range 只用于手动降级、导出与纯音频 `audio.m4a`，继续按本表预算。

1.4 远端 Range 请求必须得到 `206 Partial Content`。若服务端忽略 `Range` 返回 `200` 且带完整响应体，必须立即取消读取并把该源标记为 `range_unsupported`；不得把 200 的完整响应读成 Blob。`Content-Range` 缺失或与请求不一致时按同一错误处理。

1.5 401 / 403 / 404：由 `SourceStore` 强制重新描述一次并让当前请求重试一次；仍失败则源不可用。416（范围不满足）不重试，按源损坏 / 长度变化处理。

1.6 打开时间线时只允许解析当前播放头可见源、音频排程窗口内片段和可见波形源；不得遍历全部片段调用 `SourceStore`。`SourceStore.pin` 只 pin 源描述；`release` 不得关闭仍在使用的 Range 会话。

1.7 远端源不支持 Range、CORS 不允许 `Range` 或 WebCodecs 不可用时，按「源不可用 / 波形不可用」显式降级；默认不得回退整包下载。是否允许用户显式选择整包 fallback 见「待确认事项」。

### 2. 视频播放

2.1 `session-worker` 对远端源使用 `UrlSource`，对本地源使用 `BlobSource`；`inputOf` 的两种分支保留，但远端播放不再由 `SourceStore` 预取整包。

2.2 现有 `MediaSessionPool` / `PreviewScheduler` 的顺序窗口、播放头帧缓存、远跳粗帧与单飞规则全部继续有效。锚点采样、anchor 质量门控、20ms fallback、方向预填与 settle 预滚已由 `timeline-proxy-era-simplification.md` 删除；本 Spec 不改变其余规则的参数和判定，只改变源读取方式。

2.3 `prepareSources` 只准备当前播放头可见源；打开源时允许读取 `moov`、首个关键帧和当前窗口所需的 Range，不预热全部片段，也不整包下载当前片段。首次打开时当前片段首帧可能等待一个 Range 往返，允许用既有海报/骨架过渡；这属于打开成本，不计入播放头拖动流畅度。

2.4 连续播放按顺序 Range 读取；随机 seek 由现有调度器发起 Range 读取，远跳期间继续使用现有粗帧反馈，冷跳首次精确帧允许等待网络。

2.5 源会话的 Range 缓存与帧缓存分开记账；切换源、尺寸变化、文档替换、编辑器关闭时按既有生命周期释放。缓存淘汰不得中断当前活动会话。

2.6 播放头流畅度验收以「同一项目、同一拖动轨迹下与当前 BlobSource 基线对比」为准；当前片段内拖动 p50/p95 不得劣化，跨片段首次进入不得出现空白帧（允许保留上一有效帧或粗帧直到新帧到达）。

2.7 锚点采样已由 `timeline-proxy-era-simplification.md` 删除：预览不再打开源或刷新文档时采样 anchor，也没有 anchor 解码窗口。Range 读取预算与凭据契约仍按本 Spec 规则 1 与 2.5。

2.8 胶片条解码计划按可视窗口规划：相交片段的排块与解码订阅只覆盖与滚动视口相交、外扩 256px 并按 1024px 网格量化的窗口；滚动或缩放跨网格时重新订阅，离屏窗口不登记解码。没有布局尺寸时退回整段计划。窗口的业务规则见 `canvas-timeline-node.md` 10.15.3.2 第 6 条；打开阶段不得按整段片段登记全部块。

### 3. 音频播放

3.1 `PlaybackEngine.refreshAudio` 不再调用会 `acquire` 整包的 `resolveAudioClips`。它只把 `document.audioClips()` 的事件引用交给 `AudioScheduler`；音频源在排程窗口内按需获取该源的编辑源：代理，或手动降级后的原源；未就绪不排程音频。

3.2 `ScheduledAudioClip` 删除 `blob` 字段，改为源引用（至少 `sourceId`、`kind`、`src`、`version`、`delivery`）并携带编辑源标识（代理/手动降级原源）；不得在 `prepare` 阶段解析 URL 或读取字节。

3.3 `AudioScheduler` 在片段进入现有 2s lookahead / 500ms 补充窗口时，通过共享代理状态与注入的源提供者（由 `SourceStore` / `timeline-proxy-sources` 实现，见 `timeline-media-engine-architecture.md` §1 第 2 条）获取编辑源的 Blob/URL：代理，或手动降级后的原源源描述，再用 `BlobSource`/`UrlSource` 建立 `Input` 与 `AudioBufferSink`；`AudioScheduler` 不得直接调用 `resolveMediaUrlWithRetry`。同一 `sourceId` 共享一个会话。片段结束并离开窗口后释放 sink；session 失效、seek、pause、dispose 时取消在途打开。

3.4 音频源是视频容器时，`AudioBufferSink` 只读取音频轨 sample，不得读取视频 sample；音频轨是 m4a 时同理；代理容器同理。短代理 Blob 已在内存，长代理按 Range 读取；音频源不得为了建立 sink 先下载完整视频。

3.5 音频打开是异步的，不得阻塞视觉帧请求。晚到的音频 buffer 沿用现有「按 offset 起播、连续迟到后重新起排」规则；如果窗口内没有及时打开，允许该段静音并在下一窗口恢复，但不得回退整包下载。

3.6 音频播放的 Range 缓存为 16 MiB / 2 并行；同一源被多个片段引用时复用 sink。短代理 Blob 不占 Range 预算；长代理/原源 Range 仍按 16 MiB / 2。不得把视频播放的 32 MiB 缓存与音频缓存合并记账。

3.7 音频源不支持 Range 时，按源不可用降级；是否允许整包 fallback 见「待确认事项」。默认不整包下载。代理未就绪/失败时不排程音频并保持占位，不自动回退原源；手动降级后按原源 Range，原源也不可用时按源不可用降级。

### 4. 分离音频波形

4.1 时间线音频轨片段的 `TimelineClipWaveform` 读取视频源的单一编辑源：代理就绪时读代理音轨（短代理 Blob、长代理 Range）；未就绪/失败显示占位，不自动回退原源；手动降级后读原源 Range；`src` 指向 `audio.m4a` 时按音频容器读取原源。逻辑分离与画布 m4a 分离共用同一路径。

4.2 短代理模式由主线程把共享 Blob 传入 Worker，Worker 用 `Input` + `BlobSource` + `AudioSampleSink` 解码，不发起网络请求；实现入口为 `AudioPeaksOptions.blob`（见 `canvas-audio-peaks-cache.md` 2B）。Range 模式在 Worker 内执行：源描述由 `SourceStore`（经 `SourceProvider`）在主线程解析后传入 `{ url, credentials }`，Worker 不解析地址；Worker 用 `Input` + 源（规则 4.9 的稀疏 MP4 源，或 `UrlSource`）+ `AudioSampleSink` 顺序读取音频 sample，逐块 `copyTo` 后立即 `close()`，不物化整段 PCM，不读取视频 sample。

4.3 取消 20 分钟 / 48MB 内容闸门。短代理 Blob 模式受共享代理缓存预算约束；Range 模式（长代理/原源）的资源边界改为：

- 峰值桶数上限 `MAX_PEAK_BUCKETS = 65536`；桶宽 `bucketSeconds = max(0.064, duration / MAX_PEAK_BUCKETS)`。时长 ≤ 约 70 分钟时保持 64 ms 桶宽，旧 64 ms 缓存记录可直接复用；更长音频自动降低峰值时间分辨率，但波形仍覆盖完整时长。
- 不设总扫描时限；读取停滞 20s、Worker 无响应、页面隐藏、片段离屏、编辑器关闭时可取消。扫描失败不写终止性缓存。
- 全局扫描并发仍为 1；单个失败不阻断后续任务。
- 扫描结果按源 key + 桶宽写入既有 IndexedDB 缓存；外部 URL 仍只进内存缓存。缓存记录形状沿用 `specs/canvas/canvas-audio-peaks-cache.md` 规则 3，不新增字段。

4.4 完整波形必须基于完整音频轨；代理音轨视为该源的完整音频轨，代理与源音频的峰值包络按展示等价处理。本 Spec 只消除「视频字节」和「内容大小闸门」，不承诺「只读一小段音频就得到完整波形」。如果连音频轨也不想全读，只能做可见窗口波形或近似波形，属于另一产品决策。

4.5 渐进反馈：Worker 按固定节流回传已完成的峰值块（建议每 2s 源时间或 250ms 墙钟取较宽者），`useAudioPeaks` 在扫描完成前即可返回部分峰值；`TimelineClipWaveform` 按已有部分绘制，最终结果到达后覆盖并写缓存。部分结果不得写入 IndexedDB，只有完整结果可持久化。

4.6 波形任务优先级低于当前视频帧、音频排程和可见缩略图；指针拖动/播放期间暂停扫描，停止后恢复；片段离开渲染窗口时取消或挂起。波形任务不得占用主线程长任务，不得与视频解码共享 Worker 会话。

4.7 音频轨片段引用视频源时，源身份仍是 `sourceId`，不新增 source；波形缓存键使用逻辑源身份，不加入代理 digest/变体，代理与源音频的峰值按展示等价处理；避免同一视频被重复扫描。

4.8 Range 不支持、CORS 不允许、WebCodecs 音频解码不可用或音频轨不存在时，波形进入 `unavailable` 占位；代理未就绪/失败时保持占位，不自动回退原源；用户手动降级后按原源 Range，原源也不可用才进入 `unavailable`。播放仍按音频播放规则独立处理。不得为波形回退整包视频。

4.9 短代理 Blob 不走稀疏 Range；长代理与原源在 Range 模式下优先使用稀疏音频源：Worker 读取顶层 box 与 `moov` 的 sample table，得到音频轨各 chunk 的真实字节区间，用 mediabunny `CustomSource`（`prefetchProfile: "none"`）只提供元数据与音频 chunk 字节，其余区间按请求长度零填充；解封装与解码仍由 mediabunny 完成，不引入第二套 MP4 解析解码路径。分片 MP4（`moof` / `mvex`）、结构不支持或 Range 契约不满足时回退 `UrlSource`，两者使用同一 `rangeOnlyFetch` 契约；不得整包读取。波形读取字节应接近 `moov` + 音频 chunk 总量，不随视频 sample 体积增长。

4.10 峰值画布按 CSS 宽度分段绘制：单块画布任一边不得超过 65,535px，并受 backing 像素预算约束；块宽按峰值柱步长整数倍切分，保证接缝相位连续。波形总宽仍等于片段宽度，不得因超宽进入占位或绘制为透明；3000s 片段在 24px/s 下宽 72,000px 时必须完整绘制。

### 5. 优先级、取消与资源

5.1 统一优先级从高到低：当前视频帧 / 播放头交互 > 当前音频排程 > 可见缩略图 > 可见波形 > 离屏波形。实现可以在调度器内部表达，不要求新增全局任务框架。

5.2 指针拖动（scrub）、播放开始、页面隐藏、文档替换、编辑器关闭时，波形扫描暂停或取消；恢复后只扫描仍可见且仍需要的源。

5.3 所有 Range 会话必须可取消：源切换、片段删除、尺寸变化、文档替换、Worker 终止时关闭 `Input`、取消在途 fetch、释放缓存；迟到结果不得上屏或写缓存。

5.4 缓存与队列记账纳入现有 `MediaStats` 或等价开发统计：Range 请求数、命中/未命中、读取字节、200 整包拒绝次数、波形扫描耗时、音频窗口打开失败次数。不得上报用户媒体内容或签名 URL。

### 6. 失败与降级

| 情况 | 行为 |
| --- | --- |
| 远端返回 200 完整响应 | 立即取消，标记 `range_unsupported`；不读取、不缓存整包 |
| CORS 拒绝 `Range` / 预检失败 | 源不可用；波形占位；播放按源不可用提示 |
| 401 / 403 / 404 | 重新描述一次并重试一次；仍失败则不可用 |
| 416 / Content-Range 不一致 | 按源损坏或长度变化处理，不重试 |
| 无音频轨 | 波形 `unavailable`；音频播放不产生事件；视频播放正常 |
| WebCodecs / Worker 不可用 | 波形 `unavailable`；不回退整包视频；本地 Blob 可按既有能力回退 |
| 扫描停滞 / 取消 | 不写缓存，下次可见时重试；不影响播放 |
| 音频 sink 打开失败 | 该窗口静音，记录统计；不阻断视频，不回退整包 |
| 源签名轮换 | 已打开 Range 会话不重建；新请求用新描述；401/403 走一次重描述 |

## 技术影响

### 前端模块

- `web/src/features/canvas/timeline/source/types.ts` / `source-store.ts`
  - `ResolvedTimelineSource` 改为本地 Blob 与远端源描述的判别联合。
  - 远端 `acquire` 只解析描述，不 `fetch` / `response.blob()`；保留单飞、pin、LRU、取消。
  - `SourceStore` 的缓存从「Blob 条目」改为「源描述条目」；本地 Blob 仍可走既有 Cache Storage。
  - 新增 `SourceProvider` 端口（按源引用解析描述），由 `SourceStore` 实现；`AudioScheduler` 只依赖该端口，不直接接触文件访问描述 API。
- `web/src/features/canvas/timeline/media-worker/session-worker.ts`
  - 远端播放源使用 `UrlSource`；复用已有 `inputOf` 分支与 `URL_SOURCE_CACHE_BYTES` / `URL_SOURCE_PARALLELISM` 模式，按用途调整预算。
  - 不改变 `MediaSessionPool`、顺序窗口、ring、far-jump 逻辑。
- `web/src/features/canvas/timeline/playback-engine/playback-engine.ts`
  - `refreshAudio` 不再调用完整 `resolveAudioClips`；传递 `AudioFrameRef` / 源引用。
  - `ensureSource` 接受源描述而不是必有的 Blob；`prepareSources` 只准备当前可见源。
- `web/src/features/canvas/timeline/audio/types.ts` / `audio-scheduler.ts`
  - `ScheduledAudioClip` 删除 `blob`，增加源引用。
  - `getSink` 在 lookahead 窗口内通过注入的 `SourceProvider` 获取源描述（不直接解析 URL），建立 `UrlSource` + `AudioBufferSink`；增加释放与取消路径。
  - 保持现有绝对时间排程、增益、变速、限幅规则。
- `web/src/lib/audio-peaks/decode.ts` / `decode-worker.ts` / `index.ts` / `use-audio-peaks.ts`
  - 新增 Range 扫描模式（`Input` + `UrlSource` + `AudioSampleSink`），只读音频轨。
  - 新增可选的已解析源参数：时间线传入 `SourceStore` 描述并走 Range 扫描；未传时保持既有 full-buffer 解析路径，画布音频节点行为不变。缓存键仍使用逻辑引用值，不使用临时 URL。
  - 时间线模式取消 20 分钟 / 48MB 闸门，使用 `MAX_PEAK_BUCKETS` 与可取消后台扫描。
  - 渐进部分结果与完整结果分离；完整结果才写 IndexedDB。
- `web/src/features/canvas/timeline/editor/TimelineClipWaveform.tsx` / `TimelineTracks.tsx`
  - `TimelineClipWaveform` 增加已解析源描述参数（`src` 继续作为缓存键）；消费部分峰值并绘制，注册可见性/优先级，播放/拖动期间暂停扫描的接口由上层提供。
  - `TimelineTracks` 通过 `TimelineEditor` 注入的 `SourceProvider` 为可见音频片段取源描述；不得在渲染期直接 fetch、解析签名 URL 或整包读取。
- 测试：SourceStore 远端不 fetch、Range 200 拒绝、session-worker 远端 UrlSource、音频 scheduler 懒加载/释放、峰值 Range 模式（长音频、无视频字节、取消、渐进、缓存）、现有预览回归。

### 服务端与部署

- 不新增接口、数据库字段或迁移。
- S3 / MinIO / CDN 必须允许 `Range` 请求头并暴露 `Content-Range`、`Accept-Ranges`、`Content-Length`；跨域桶必须显式配置 CORS。该条是部署验收项，不由代码静默兜底。

## 验收标准

1. **打开不整包下载**：含 N 个有声视频片段的时间线，打开后 DevTools / CDP 网络记录中，原源媒体请求全部为 `206`；短代理允许一次有界的完整 GET（`200`），长代理与原源不得出现不带 `Range` 的整文件 `200`；总读取字节只包含元数据、播放头窗口、可见缩略图、可见波形所需范围与短代理整包。
2. **播放头热路径**：同一项目、同一拖动轨迹（同片段往返、跨片段、远跳、后退）下，A/B 对比当前 BlobSource 基线，当前片段内拖动 p50/p95 不劣化；远跳期间粗帧规则不变，不出现空白画面；播放头帧缓存与 400 片段场景不回归。
3. **分离音频波形**：60MB / 50s 视频与 500MB / 50min 视频（或等价夹具）在时间线执行「分离音频」后，音频轨片段显示波形，且波形扫描不读取视频 sample；代理就绪时读代理音轨，未就绪/失败显示占位、不自动回退，手动降级后读原源音轨；不再出现 `too_large` 占位。
4. **波形范围**：短代理 Blob 模式不产生网络请求；Range 扫描（长代理/原源）只读取音频 sample 与容器元数据，读取字节接近音频轨压缩大小，而不是视频文件大小；长音频按 `MAX_PEAK_BUCKETS` 降分辨率但覆盖完整时长。
5. **音频播放**：分离音频在 2s lookahead 内可正常起播；代理就绪时从同一代理文件取音频，未就绪/失败不排程音频并显示占位，不自动回退原源；手动降级后使用原源音轨；跨片段、seek、pause/resume 无硬切爆音；音频源获取不阻塞视频帧；音频窗口打开失败时该窗口静音但不影响后续恢复。
6. **无整包回退**：原源/长代理返回 200 完整响应、CORS 拒绝 Range、Range 不可用时，播放/波形显式降级并记录统计，不读取完整响应体；短代理的完整 GET 按 `timeline-proxy-only-editing.md` 规则 7 与 `timeline-preview-proxy.md` 规则 3 的有界 Blob 规则执行，不属于本项禁止范围。
7. **缓存与内存**：Range 缓存、峰值缓存、播放头帧缓存分别记账且有上限；400 片段项目不因波形扫描或音频懒加载爆内存；关闭编辑器后 Worker、Input、Range 会话、位图与峰值缓存按既有规则释放。
8. **失败路径**：401/403/404 重描述一次；416 / Content-Range 不一致不重试；无音轨、损坏容器、Worker 崩溃均有可本地化的降级结果，不出现未捕获异常。
9. **自动化检查**：web `tsc --noEmit`、变更文件 ESLint、timeline 定向测试与 web 全量 Vitest 单 worker 通过；服务端未改动则不跑服务端套件。
10. **浏览器走查**：真实 signed 与 stream 分发各一；大视频分离音频、打开时间线、拖动播放头、远跳、后退、播放音频；记录 Range 请求、字节数、p50/p95、波形可见时间与缓存命中。

## 实施顺序

1. **波形 Range 化**：新增 Range 扫描模式，取消时间线 20 分钟 / 48MB 闸门，接入 `TimelineClipWaveform`。此步不改变视频/音频播放路径，播放头流畅度不受影响。
2. **音频懒加载**：`refreshAudio` / `ScheduledAudioClip` / `AudioScheduler` 改为窗口获取。此步会移除当前 `refreshAudio` 对其他片段视频的整包预热，必须同时依赖现有预览窗口与锚点规则做 A/B。
3. **视频源 Range 化**：`SourceStore` 远端描述化，`session-worker` 播放改 `UrlSource`；复用现有预览调度器，不新建热窗口。
4. **收口验证**：大文件、400 片段、跨片段/远跳/后退、signed/stream、Range 不支持降级与内存释放。

2026-12-13 代理优先改造按 `timeline-proxy-first-media.md` 阶段 A/B/C 推进，覆盖上述历史实施顺序；随后用户确认 `timeline-proxy-only-editing.md`，编辑期改为单一代理源、未就绪占位，原源 Range 只用于导出、手动降级与 `audio.m4a`。上述顺序保留为原源 Range 路径的历史记录。

## 待确认事项

2026-12-12 用户明确回复「确认，开始实现」，以下 1–7 按推荐方案定稿，实现按此执行：

1. **Range 硬要求**：远端源不支持 Range 时默认「不可用」，不做有界整包 fallback，避免静默全量下载。
2. **峰值分辨率**：`MAX_PEAK_BUCKETS = 65536`；超过约 70 分钟自动降低横向精度。
3. **扫描时限**：不设总扫描时限，只用停滞超时、取消与单并发。
4. **完整波形前提**：完整波形读取完整音频轨，只读音频、不读视频 sample。
5. **冷跳延迟**：接受「窗口内拖动不劣化、冷跳首次精确帧可能等待一个网络往返」。
6. **范围**：本次只覆盖时间线；画布音频节点不切换 Range 模式。
7. **实施拆分**：按「先波形 Range、再音频懒加载、最后视频 Range」顺序实现，最后统一收口验证。

## 与现有 Spec 的关系

| 现有 Spec / 条款 | 处理 |
| --- | --- |
| `specs/canvas/timeline/timeline-media-engine-architecture.md` §1 第 3–5 条「SourceStore：远程源描述与按需 Range」 | 远端整包 Blob 物化由本 Spec 规则 1 替代；本地 Blob、源身份、pin/LRU、取消语义继续有效。该 Spec 第 1 节相应条款改为引用本 Spec。 |
| 同 Spec §3 第 9 条（胶片条 `UrlSource`） | Range 契约不变；胶片条解码源按 `canvas-timeline-node.md` 10.15.3.6 消费单一编辑源（代理，或手动降级后的原源），解码计划按本 Spec 规则 2.8 只覆盖可视窗口，窗口规则写入 `canvas-timeline-node.md` 10.15.3.2 第 6 条。 |
| 同 Spec §3 锚点采样范围 / §4 锚点质量门控 | 已由 `timeline-proxy-era-simplification.md` 删除；本 Spec 规则 2.7 只保留「预览不产生 anchor」的结论。 |
| 同 Spec §4 顺序窗口、播放头帧缓存、远跳粗帧 | 全部不变；本 Spec 只替换源读取。 |
| 同 Spec §5 音频排程 | 2s / 500ms 窗口、绝对时间排程、增益、变速、限幅规则不变；源获取改为窗口内单一编辑源（代理，或手动降级后的原源）。 |
| `specs/canvas/timeline/timeline-audio-separation.md` §5 第 2–3 条 | 分离音频仍复用视频源身份；音频取数与波形按 `timeline-proxy-only-editing.md` 使用单一代理编辑源，未就绪/失败显示占位、不自动回退，手动降级后按本 Spec 的原源 Range；不改变分离/恢复业务规则。 |
| `specs/canvas/canvas-audio-peaks-cache.md` 规则 2.5 / 2A.6 | 20 分钟 / 48MB 闸门只适用于 full-buffer 模式；时间线 Range 模式由本 Spec 规则 4 覆盖。峰值算法、缓存记录与 Worker 协议仍按该 Spec 2A.2 / 3 执行。 |
| `specs/canvas/timeline/timeline-far-jump-feedback.md` 非目标「源加载另立 Spec」 | 本 Spec 即该源加载线；远跳反馈规则不变。 |
| `specs/canvas/timeline/timeline-backward-prefill.md` | 方向预填与 settle 预滚已由 `timeline-proxy-era-simplification.md` 删除；Range 源继续使用同一播放头帧缓存规则。 |
| `specs/storage/storage-signed-direct-delivery.md` | 签名/凭据映射与轮换规则继续适用；本 Spec 不新增签名协议。 |
| [timeline-preview-proxy.md](timeline-preview-proxy.md)（已确认） | 预览定位使用单一代理编辑源；原源与长代理的 Range 规则仍按本 Spec。 |
| [timeline-proxy-only-editing.md](timeline-proxy-only-editing.md)（已确认） | 播放/音频/波形/胶片条使用单一代理编辑源；短代理共享 Blob、长代理 Range。本 Spec 的 Range、稀疏 MP4、200 拒绝、桶宽与取消规则继续作为导出、手动降级、`audio.m4a` 与长代理路径。`timeline-proxy-first-media.md` 已废弃。 |

## 当前状态

- 2026-12-13 单一代理编辑源（用户确认 `timeline-proxy-only-editing.md`）：本 Spec 的目标 5、范围、非目标 1/4、规则 1.3、3.1–3.7、4.1–4.9、验收 3/5/6 与关系段已修订为「编辑期单一代理源、未就绪/失败占位、不自动回退」；原源 Range、稀疏 MP4、200 拒绝、桶宽与取消规则继续作为导出、手动降级、`audio.m4a` 与长代理路径。实现为前端工作区改动（未提交）。
- 2026-12-13 用户回复「按推荐定稿」，确认 `timeline-proxy-first-media.md`：播放/音频/波形/胶片条代理优先。本 Spec 的目标 5、非目标 1/4、规则 1.3、3.1–3.7、4.1–4.9 与验收 1/3/4/5/6 已按该 Spec 修订；原源 Range、稀疏 MP4、200 拒绝、桶宽与取消规则继续作为回退与 `audio.m4a` 路径。该文件现已由 `timeline-proxy-only-editing.md` 取代。同日阶段 A 已实现波形短代理 Blob 模式与胶片条共享 Blob/Range 选择；阶段 B 已接入播放视频/音频代理并完成回退走查，阶段 C 已完成导出原源、失败路径、页面隐藏与关闭释放收口（工作区未提交）。
- 2026-12-13 预览代理方案（用户确认）：`specs/canvas/timeline/timeline-preview-proxy.md` 定稿预览定位在代理就绪时使用既有 `proxy.scrub`，短代理整包 Blob、长代理 Range，未就绪/失败回退本文原源。目标 5、非目标 1、规则 1.3 已按此修订；实现已完成并随本次提交入库（未推送）。
- 2026-12-12 修订（已确认，用户回复「确认，开始实现」）：视频胶片条解码源改为代理优先——代理就绪时使用 `proxy.scrub`，未就绪/失败回退本文 Range 源；播放、音频、波形与胶片回退路径的 Range 规则不变。修订目标 5、范围、非目标 1/4、规则 1.3 表与 §3 关系；进入实现。
- 2026-12-12 起草、待确认；同日用户确认并授权实现（「确认，开始实现」）。
- 2026-12-12 实现完成，随 `1b6fb3b4 feat(canvas): 时间线媒体改为 Range 按需读取` 提交并推送（状态保持「已确认」）。改动范围：
  - 新增 `web/src/lib/media/range-fetch.ts`（`rangeOnlyFetch` 强制 206、取消 200 响应体、校验 `Content-Range`、5xx 退避重试与错误分类）。
  - 新增 `web/src/features/canvas/timeline/media-worker/source-input.ts`（Worker 按用途打开 `UrlSource`：播放 32MiB / 4 并行，缩略图 16MiB / 2 并行；`Request` 保留凭据；错误映射 `source_auth` / `range_unsupported`）。
  - `SourceStore` 远端源改为描述化（不物化 Blob、不再读写 Cache Storage），新增按次描述代次、描述 LRU 与 pin；`SourceStore.open` 供 Worker 直接取 `{ url, credentials }`。
  - `MediaSessionPool` 增加 401/403/404 单次重描述重试与 `range_unsupported` 统计；`session-worker` 改用 `source-input` 并缓存确定性失败（有界 32 条），避免逐帧重复请求。
  - 音频懒加载：`ScheduledAudioClip` 只携带源引用，`AudioScheduler` 在 2s lookahead 内经 `TimelineSourceProvider` 解析并将 sink 引用计数释放。
  - 波形 Range 模式：`decode-worker` 用 `UrlSource` + `AudioSampleSink` 只读音频 sample 渐进回传部分峰值，无整包回退；`MAX_PEAK_BUCKETS = 65536` 动态桶宽；`TimelineClipWaveform` / `TimelineTracks` / `TimelineEditor` 接入源描述解析与 401 重描述。
- 自动化检查（已验证）：`tsc --noEmit` 通过；变更文件 ESLint 通过；定向 Vitest 全绿（media-session-pool 14、source-store 12、session-source-input 6、playback-engine 18、audio-scheduler 17、audio-peaks 57、range-fetch 8、相邻预览/胶片条/TimelineTracks/TimelineClipWaveform 305）。web 全量 Vitest 单 worker：3420/3444 通过，24 项失败均在无关模块（HoverCard、UseFileAccessUrl、MediaAccessError、ResolvedHoverMedia、AssetBrowserPanel、DirectorOverlay、use-batch-connect-drag、Overlays；单独复跑与环境相关，与本次改动无调用关系），timeline / 音频 / 媒体套件无失败（当次全量未全绿，见下方收口复跑）。
- 浏览器走查（已验证，2026-12-12，本地 dev + NAS MinIO signed 分发）：临时工程上传生成的 57,034,491 字节 / 50s H.264+AAC 视频（超过旧 48MB 门限），上传经预签名 PUT；打开时间线时源探测为 `206` 后 `ERR_ABORTED`（只读元数据），胶片条由 Worker 解码出 11 帧位图；执行「分离音频」后音频轨片段波形画布正常绘制（6000 个不透明像素、恒定振幅）；远跳 0→45.2s、后退 45.2→1.3s、拖动 8%→88% 播放头时间连续跟手；播放 2.6s 时间推进、音频排程统计 `audio.sourceOpened=3` / `audio.bufferScheduled=879`；媒体统计无 `source.rangeRejected` / `audio.rangeRejected` / `source.authRefresh`，`source.describe=1` / `source.describeHit=8`；无新增控制台错误或降级提示。临时工程与本地夹具已删除。
- 未验证 / 限制：
  - 浏览器网络面板不包含 Worker 目标，无法直接列出 Worker 的逐条 Range 请求与字节数；「打开不整包下载」「只读音频 sample」「总读取字节」由 `rangeOnlyFetch`（非 206 即拒绝）与单元测试保证，浏览器侧仅验证到页面级探测 `206` 与渲染成功；验收 1/4 的字节级记录未取得（已由下方 2026-12-12 补测覆盖）。
  - p50/p95 拖动延迟、波形可见时间、缓存命中数值未测量（工具限制）；只做了功能走查（已由下方 2026-12-12 补测覆盖）。
  - stream 分发未走查（当前 dev 后端为 S3 signed）；500MB / 50min 与 400 片段本轮未复测（400 片段依据既有 Spec 验收记录，未在本轮重跑）（已由下方 2026-12-12 补测覆盖）。
  - 上传的 57MB 对象残留在演练桶（key `1/11/11f6…mp4`）；应用无文件删除接口，交由存储 GC / 用户处理。
- 收口复跑（2026-12-12）：web 全量 Vitest 单 worker 346 文件 / 3441 项全部通过（330.21s），此前记录的 24 项无关失败未复现；web `tsc --noEmit` 通过。验收 9 通过。
- 2026-12-12 补测（验收 1 / 3 / 4 / 10；开发库 + NAS MinIO signed 与临时 local stream；夹具为已有 57,034,491B / 50s 视频与临时 487,271,938B / 3000s 视频；逐条 Range 与字节数由临时 `rangeOnlyFetch` instrumentation 记录，补测后已还原代码并删除脚本、临时工程、临时对象与本地夹具）：
  - signed 分发（MinIO 预签名直连）：打开 3000s 工程时 peaks 扫描发出 1 个 `Range: bytes=0-` 请求并读取文件全部 487,271,938B（28s 完成；随后 peaks 写入 `noxrea-audio-peaks`：2ch、46875 桶、全非零、max 0.0914）；播放头 anchor 采样 151–156 请求 / 115.7MB（单请求最大 12.6MB）；胶片条在打开与缩放变化中共 190 请求 / 199.1MB；打开阶段三者合计约 641MB，大于文件本身。57MB / 50s 工程打开时 playback 61.2MB / 9 请求、thumbnail 103–112MB / 33–49 请求，合计 164–173MB。上述请求均为 206。
  - stream 分发（`storage.backend=local`，走同源 `/api/files/...`）：两次打开编辑器共 80 请求 / 207.9MB（每次 36–44 请求、约 104MB），全部 206；每次打开仅 1 个 `bytes=0-`，单请求最大 16.25MB。波形从 `noxrea-audio-peaks` 缓存命中，无新的 peaks Range 请求，画布绘制 600 列 × 10px。播放 0→4.7s 与 45→50s 时时间按 1× 推进，AudioContext 为 running，2ch / 21.3ms 音频块正常排程；播放期间未出现新的 Range 请求（推断为打开扫描与会话缓存已覆盖所需字节，未单独验证缓存命中路径）。远跳 0→44.7s、后退 44.7→0.03s 均成功。
  - 交互指标（signed 分发、预览可见）：播放头拖动 10s→20s 64 帧 p50 16.7ms / p95 17.1ms / max 50ms，1205s→1215s 66 帧 p50 16.7ms / p95 17.1ms / max 33.4ms；播放 3s 199 帧 p50 16.7ms / p95 17.1ms / max 50ms；三组均 0 帧 >50ms。远跳 05:05→20:05、后退 20:15→05:05 成功。stream 分发时预览面板处于后台节流（rAF ≈ 1fps），未取得有效帧间隔，故未记录 stream 的 p50/p95。
  - 400 片段工程：打开、播放与 30s 内存观察均无 OOM；audio-scheduler 21 请求 / 79.2MB，playback 4 请求 / 31.9MB（≈32MiB 预算）。3000s 工程的音频轨由脚本按「分离音频」等价文档构建，未在本轮点击 UI「分离音频」；57MB 工程的 UI「分离音频」已在 signed 走查中验证。
  - 与验收标准的冲突（未修复，需用户决定）：
    - 验收 3：3000s 片段在默认 24px/s 下片段宽 72,000px，超过 Chrome Canvas2D 65,535px 上限，画布进入 placeholder，波形全透明；缩小到 60,000px 或「适配」到 12,000px 后波形完整绘制。属实现缺陷，需分段绘制/限宽或调整默认绘制宽度。
    - 验收 4：peaks 扫描按音频 sample 的起止读取连续字节，MP4 音视频交织导致实际读取整包 487MB（音频轨压缩大小约 36MB），字节级不满足「接近音频轨压缩大小」；sample 选择层面只处理音频轨道。属交织容器下的读取放大，需调整验收口径或改为稀疏分块读取。
    - 验收 1：打开 3000s 工程总读取约 641MB（peaks 487MB、anchor 采样 116MB、胶片条 199MB），超出「元数据 + 播放头窗口 + 可见缩略图与波形」的字节预算；全时长 anchor 采样与胶片条打开扫描是设计内行为，但与验收 1 的文字口径冲突。
  - 状态保持「已确认」；待用户决定上述三项按缺陷修复、调整验收口径或豁免后，再设置「已实现」。
- 2026-12-12 用户决定「按缺陷修复」，三项缺陷的修复已完成（状态仍为「已确认」，待用户验收）：
  - 验收 3（超宽波形）：`draw-waveform.ts` 新增 `planWaveformTiles`，按峰值柱步长整数倍切块并限制单块 ≤65,535px 与 backing 像素预算；`TimelineClipWaveform` 改为多 canvas 分段绘制，总宽仍等于片段宽。
  - 验收 4（peaks 整包读取）：新增 `web/src/lib/audio-peaks/sparse-mp4.ts`，解析顶层 box 与 `moov` 的 `stsc` / `stsz` / `stz2` / `stco` / `co64`，得到音频 chunk 字节区间；用零填充的 mediabunny `CustomSource`（`prefetchProfile: "none"`）只读取元数据与音频 chunk，分片 MP4 / 结构不支持 / Range 契约不满足时回退 `UrlSource`。`SparseByteReader` 以 span 为窗口缓存并顺序预取（小 span 整段、大 span 256KiB 窗口、向前预取 8 个 span），把 mediabunny 的逐 packet 读取合并为 chunk 级请求。
  - 验收 1（打开阶段读取）：锚点采样改为按需窗口，`planAnchorTimesInRange` + `playback-engine` 在需要 anchor 时请求 `[t−15s, t+15s]`（31 帧、间距 ≥1s、192px，空/错连续 2 次禁用）；胶片条按可视窗口（外扩 256px、1024px 量化）规划块与订阅，无布局尺寸时退回整段。
- 自动化检查（修复后，已验证）：web `tsc --noEmit` 通过；本次变更文件 ESLint 通过；web 全量 Vitest 单 worker 347 文件 / 3472 项全部通过（333.77s）；`npm run check:spec-links` 通过（Markdown 链接 497 条、路径引用 1361 处）。
- 浏览器复测（已验证，2026-12-12，本地 dev + NAS MinIO signed 分发；夹具 486,998,142B / 3000s H.264 1.2Mbps + AAC 96kbps，时间线 1920×1080 / 30fps；逐条 Range 与字节数由临时 `rangeOnlyFetch` instrumentation 记录，修复后已还原）：
  - 验收 4：首次打开时间线，peaks 稀疏扫描 15,006 请求 / 37,886,661B（约为 487MB 整包的 7.8%），其中音频 chunk 约 36.1MB、`moov` 与顶层元数据约 1.77MB（发现阶段与 CustomSource 各读取一次）；无 `peaks-url` 回退。同一扫描在 Node 集成基准中遍历 140,626 个 packet；若无 span 缓存/预取会退化为约 14 万次请求。
  - 验收 3：3000s 片段在 24px/s 下波形为两块 canvas，CSS/背板宽 65,534px + 6,466px = 72,000px（DPR=1）；扫描完成后两块分别有 327,670 / 32,330 个非透明像素，无 placeholder；滚动到 24 分钟后波形随视口正常绘制。
  - 验收 1：同一工程刷新后（peaks 命中缓存）打开编辑器新增 playback 4 请求 / 16,777,216B、thumbnail 3 请求 / 7,493,173B；首次打开另加 peaks 37.9MB（按两项相加约为 62MB，属刷新后打开读取的推算，未在同一轮同时打点）。远跳 0→24:23 仅新增 playback 2 请求 / 8,388,608B、thumbnail 4 请求 / 6,316,071B，播放头停在 24:23:29 时预览正常显示帧；对比补测基线（anchor 151–156 请求 / 115.7MB，胶片条 190 请求 / 199.1MB）不再出现全时长读取。
- 清理：临时 instrumentation 已还原；临时工程、上传的 487MB 对象、本地夹具与临时脚本已删除。
- 2026-12-12 三项缺陷修复随 `a4e8cced fix(canvas): 修复时间线 Range 媒体源三项验收缺陷` 提交并推送；用户确认将状态设为「已实现」。
