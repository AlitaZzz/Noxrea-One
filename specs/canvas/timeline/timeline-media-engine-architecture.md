# Timeline Media Engine Architecture（时间线媒体引擎架构重构）

状态：已实现（2026-12-04 起草；2026-12-05 补充第 6 节预览合成坐标与每层 contain 契约，并增补第 4 节精确定位近似帧质量门控，2026-12-05 用户确认并实现；2026-12-05 用户确认第 4 节连续步进改为双向播放头帧缓存 + 连续 exact 步进的建议参数并授权实现；2026-12-06 用户确认本 Spec 状态为已确认；2026-12-06 全部验收通过、实现代码已提交推送（HEAD `1a759bfc`），用户确认设为已实现；2026-12-06 远跳反馈 Spec `specs/canvas/timeline/timeline-far-jump-feedback.md` 实现并验收通过，用户设为「已实现」，本文第 4 节第 2/4/5 条与验收 21 已改为引用该 Spec）。用户已明确放弃在当前实现上继续缝补，要求对齐 OpenReel/OpenCut classic 的优点完整重构媒体引擎；目标架构与模块边界已实现，验收标准均已通过。「待确认事项」中的实现细节仍按该节继续确认。确认不等同于数据库变更、生产部署、提交或推送授权。实现进度与验证结果见「当前状态」。2026-12-13 用户回复「按推荐定稿」确认 `timeline-proxy-first-media.md`：播放/音频/波形/胶片条代理优先；本文 §1/§3/§5/§7 的源选择与预算条款已按该 Spec 修订，调度、帧缓存与音频排程规则不变。2026-12-13 用户确认 `timeline-proxy-only-editing.md`：编辑期改为单一代理编辑源，未就绪/失败显示占位、原源只用于导出与手动降级；本文 §1/§3/§5/§7 与关系段已再次按该 Spec 修订，调度、帧缓存与音频排程规则不变。

> 本文是时间线预览、轨道图、播放头拖动、视频/音频解码的顶层替代 Spec。旧 Spec 中与本文冲突的预览、拖动、解码、合成规则均被本文替代；不再保留旧实现兼容层。

## 目标

1. 放弃当前 `PlaybackController + WorkerHost + media-worker + TimelineAudioMixer` 的拼装式架构，按 OpenReel/OpenCut classic 的优点重建完整时间线媒体引擎。
2. 把远程素材转换成稳定的浏览器可消费媒体源（本地 Blob 或 Range 源描述），源解析、签名 URL 刷新、凭据、缓存淘汰只属于 SourceStore；播放、解码、音频调度只消费源描述，不自行解析地址。
3. 播放、拖动、暂停精确帧、胶片条、缩略图共享统一的源身份和帧生命周期，但由各自专门的调度器负责时序，不把所有行为塞进一个类。
4. 快速来回拖动播放头时不重开解码管线、不打断在飞有效帧、不因 stale 造成请求风暴；画面持续跟随播放头，松手后落到精确帧。
5. 播放启动不因 `AudioContext` 未恢复而冻结；音频使用绝对时间排程、lookahead、增益渐变和 session 失效，不出现硬切爆音。
6. compositor 只在帧或描述符变化时渲染，不重建 canvas backing buffer；WebGL2 为主，Canvas2D/Null 为降级。
7. 面向公网多用户规模与部署中立：不以 NAS 单机或本地文件系统为设计前提；所有缓存有上限、可释放、可观测。

## 非目标

1. 不改变时间线文档核心 schema：素材仍以受管存储 key 标识，片段仍引用素材箱中的源，持久化仍写入画布 `canvasData`。
2. 不新增服务端逐 scrub 抽帧、视频代理或 frame sprite 路由；视频胶片条按 `canvas-timeline-node.md` 10.15.3.6 消费既有 `proxy.scrub` 代理（未就绪/失败显示占位，不自动回退原源），本文不新增产物或接口。
3. 不在本阶段实现转场、关键帧、复杂特效、字幕和 WebGPU shader 系统。
4. 不保留旧 `preview/engine.ts`、旧 DOM `<img>` 胶片条主路径、旧 `TimelineAudioMixer` HTMLAudioElement 双槽路径作为兼容层。
5. 不新增数据库迁移；如确需 sidecar 或缓存字段，必须先另立 Spec 并经用户确认。

## 已验证事实：为什么必须重构

### 1. OpenReel 与 OpenCut classic 的真实架构

1. OpenReel 的素材是本地 `Blob`；预览解码用 `URL.createObjectURL(blob)` 的 `<video>` 快速 seek、WebCodecs/Mediabunny 精确帧、离线程采样 anchor，最终 Canvas 2D 合成；音频由 `RealtimeAudioGraph` 以 `AudioContext.currentTime` 绝对时间提前 200ms 排程。
2. OpenReel 拖动跟手的关键是 `LatestPreviewFrames`：拖动中已开始的 scrub 解码不被 abort，允许 stale 完成后提交；只保留最新 pending 请求；20ms 后才画 anchor；scrub frame cache 复用低清帧；audio scrub 用带 envelope 的短音粒。
3. OpenCut classic 的素材是本地 `File`；播放由 rAF + `performance.now()` 驱动，画面由 MediaBunny `CanvasSink` 逐帧解码后经 WASM compositor 输出；音频由独立 `AudioManager` 使用 `AudioBufferSink` 和 `AudioBufferSourceNode.start(绝对时间)` 排程，2s lookahead / 500ms 补充。
4. OpenCut classic 的 VideoCache 按媒体维护 `currentFrame + nextFrame`、2s 顺序窗口和 `seekGenerations`；陈旧 seek 被丢弃但不会每个 pointer tick 都重建所有 sink；拖动时显式停止音频，松手后按最终位置 settle。
5. OpenCut 当前 `main` 分支是重写骨架，编辑器页面只有 `Coming soon.`；可比较的是 `opencut-classic`，不是 `main`。

### 2. 当前实现的确定性缺陷

1. `clock.ts` 优先使用 `AudioContext.currentTime`，但 `TimelineEditor.tsx` 的 `resume()` 未等待；suspended 时时钟冻结，画面停止更新。
2. `TimelineEditor.tsx` 的 `draft.data` effect 会调用 `setDocument()`，而 `playback-controller.ts` 无条件停播；播放中草稿引用变化会终止播放。
3. `audio-mixer.ts` 的 `MediaElementAudioSourceNode` 从未被赋值，WebAudio 图没有真正音频源；`audio-mixer.ts` 每帧硬跳 `HTMLAudioElement.currentTime` 且无 ramp/crossfade。
4. `playback-controller.ts` 一次 pointer 更新可能同时发 `scrub` 和 `anchor` 两路请求；`document.ts` 的 `sourceAt` 忽略 quality 使 anchor 几乎恒可用。
5. `sequential-chain.ts` 只服务单调向前 2s 窗口；倒退拖动必然 miss，`media-worker.ts` 随即关闭 chain 并重建 sink/迭代器。
6. `worker-host.ts` 的 generation 取消作废所有低 generation pending；快速来回拖动形成“取消 → 重建 → 再取消”。
7. `compositor.ts` 与 `webgl2-backend.ts` 每帧 `resize()` 并写 `canvas.width/height`，重建 drawing buffer。
8. `media-worker.ts` 打开源时无条件解析签名 URL 并串行做 6 步能力检查；首帧与源淘汰后重开延迟被放大。
9. `worker-host.ts` 在取消请求仍可能先 `cache.put()` 后 `settle()` 提前返回，造成租约泄漏。

这些缺陷来自互相冲突的设计前提，不是孤立 Bug：继续补洞只会增加特殊判断，必须符合项目规则「禁止补丁式开发」。

## 架构总览

```text
TimelineUI / Ruler / Tracks
  │  pointer events, viewport ranges
  ▼
SourceStore
  │ logical src → Blob / Cache Storage / Range descriptor + credential refresh
  ▼
MasterClock + PlaybackSession
  │ audio-resumed wall/audio clock, transport state
  ▼
MediaSessionPool (per source)
  │ persistent sink/iterator, current+next, forward window, bounded backward fill, playhead frame cache
  ▼
PreviewScheduler
  │ pointer scrub, exact step sequence, one request per frame, bounded stale exact, far-jump coarse frame
  ▼
FrameCaches
  │ thumbnail / scrub / exact / playhead window, byte budgets, leases
  ▼
Compositor
  │ WebGL2 primary / Canvas2D / Null, descriptor dedupe, texture LRU
  ▼
Preview Canvas

AudioScheduler (parallel)
  AudioBufferSourceNode absolute-time schedule, lookahead, gain ramp, scrub silence/grains
```

## 业务规则

### 1. SourceStore：远程源描述与按需 Range

1. 时间线和 Worker 只消费稳定 `MediaSourceRef`：`mediaId`、`src`、内容版本、Blob 句柄、Cache Storage key 或远端源描述；不得把临时签名 URL 当作身份。
2. 播放/拖动路径的签名 URL 解析、凭据、过期刷新和重试只由 SourceStore 负责；任何 Worker、AudioScheduler 都不直接调用 `resolveMediaUrlWithRetry`。派生/一次性路径是例外：胶片条由 `editor/filmstrip-frame-source.ts`、导出图片由 `export/image-source.ts` 在主线程解析绝对 URL 与凭据后交给各自专用 Worker；Worker 仍不解析地址、不调用文件访问描述接口，胶片条不把整文件读入内存，导出图片在 Worker 内 fetch 原图字节后解码。
3. 远端源的按需 Range 读取由 `specs/canvas/timeline/timeline-range-media-source.md` 规则 1 定义：SourceStore 只解析源描述与凭据，不把远端源整包物化为 Blob；本地源仍使用 Blob / Cache Storage。缓存 key 必须包含源身份和内容版本。时间线视频源的单一代理编辑源、短代理 Blob 与手动降级原源按 `specs/canvas/timeline/timeline-proxy-only-editing.md` 规则 1/6/7 执行；原源 Range 继续作为手动降级、导出与 `audio.m4a` 路径。
4. 近播放头素材 pin 住源描述；离开窗口后按 LRU 淘汰。Range 会话与帧缓存的预算分别记账；淘汰不得导致当前活动会话重开源。
5. 签名 URL 过期时 SourceStore 在后台刷新源描述；已打开的 Range 会话不因 URL 轮换重建，401/403 由当前请求按 `specs/canvas/timeline/timeline-range-media-source.md` 规则 1.5 重描述一次。
6. 源文件不可达、解码能力不支持或缓存写入失败时，SourceStore 返回明确错误类型；上层显示不可用，不做无限重试。
7. 时间线视频源的预览、播放、音频、波形与胶片条按 `specs/canvas/timeline/timeline-proxy-only-editing.md` 使用单一编辑源：代理就绪时使用代理 Blob/Range；未就绪/失败显示占位，不读取原源；用户手动降级后所有消费方统一使用原源。正常路径不并存代理与原源会话。导出始终使用原源。

### 2. MasterClock 与 PlaybackSession

1. `PlaybackSession` 是播放状态唯一所有者：stopped/playing/paused、当前时间、速率、播放 sessionId。
2. 主时钟在 `AudioContext.state === "running"` 时使用 `AudioContext.currentTime`，否则使用单调墙钟；`play()` 必须等待 `resume()` 完成或明确降级到墙钟后再开始。
3. 时钟切换、seek、pause、resume 必须重锚，不允许速率变化改变既有锚点。
4. `setDocument()` 只在文档身份真正变化时重建会话；草稿引用变化但媒体身份/时长/片段结构不变时保留播放状态。
5. 播放到 duration 时发 `end`，停掉音频排程和预取，但不销毁 SourceStore。

### 3. MediaSessionPool 与 Worker 解码

1. 每个媒体源最多一个持久解码会话，包含 input/track/sink/iterator、current/next frame、2s 顺序窗口、播放头帧缓存和 generation；播放头帧缓存按第 4 节第 8 条维护。
2. Worker 不再为每次请求新建 `CanvasSink`；只有远跳、反向且超出播放头缓存/回填窗口、尺寸变化或源失效时才 re-seek。
3. 顺序窗口内同向请求复用 iterator；目标帧落在 current/next 时直接命中。
4. 每个源独立 generation；会话边界失效时旧结果静默丢弃。pointer tick 不抬全局 generation，不取消所有源。
5. 反向拖动/步进先查播放头帧缓存；命中直接复用；exact 未命中按第 4 节第 8 条从有界更早位置回填，只有超出回填窗口才 re-seek；scrub 未命中直接 re-seek，不做回填；不得因为一次往回操作就关闭所有 chain。
6. Worker 返回帧前检查 sessionId；取消后晚到的位图必须在 Worker 或 Host 层关闭，不得泄漏租约。
7. 胶片条、导出图片、thumbnail、音频峰值与播放帧共享 `session-worker` 实现、源身份与帧生命周期契约，但使用独立 `MediaSessionPool`/Worker 实例、独立预算和独立取消信号，避免派生采样、导出与播放会话争用同一解码器；导出图片另有自己的位图 LRU，不与胶片条或预览共享缓存。
8. 播放或播放头拖动开始时，胶片条进入 suspended：抬升每个源的 batch epoch 并对在途批次 `AbortController.abort()`，`MediaSessionPool` 向 Worker 发送 `cancel-requests`；晚到帧按 epoch 丢弃；pending 请求、waiters 与缓存保留，恢复后按当前计划重新调度。导出冻结只阻断新工作，不取消在途批次、不释放缓存。
9. 胶片条按 `canvas-timeline-node.md` 10.15.3.6 在代理与原源之间选择；短代理使用共享 `BlobSource`（主线程传入 Blob，不发起网络请求），长代理与原源使用 URL 直连源：主线程解析所选源的绝对 URL 与 `credentials`，胶片专用 Worker 用 `UrlSource(Request(url, init), { maxCacheSize: 16 MiB, parallelism: 2, getRetryDelay: 3 次后失败 })` 按 HTTP Range 流式读取；Worker 会话键为 `mediaId|version|variant`，`version` 是本次运行内的解析代次，不是签名 URL；代理与原源的会话/缓存按 `src`/变体分离。签名地址失效只对 signed 形态重新描述一次；stream/外部地址不重复描述。`CanvasSink` 按请求的缩略宽高（`fit: "fill"`）输出，Worker 返回位图，主线程编码 JPEG 并创建 blob URL。
10. 视频显示尺寸的业务规则与边界由 `canvas-timeline-node.md` 10.15.3.1「数据与适用范围」第 2–3 条定义，本文不重复。引擎实现为：优先读页面会话探测缓存；缺失时主线程向胶片专用 Worker 发 `describe`，由 Worker 打开或复用源会话并回报 `getDisplayWidth()/getDisplayHeight()`，随后同一会话解码缩略帧；每源一次挂载最多成功描述一次。描述失败才标记源不可用；等待期间取消订阅只丢弃结果，不写负缓存。
11. 导出图片使用独立 `MediaSessionPool`/Worker 与 URL 直连源：主线程解析绝对 URL 与 `credentials`（一次性任务首次解析强制重签发），Worker fetch 原图字节后 `createImageBitmap`，并按导出输出尺寸缩放。`ExportImageCache` 以 `src|宽x高` 为键做 4 张 / 256 MiB 的 LRU，按当前活动图片 pin，离开活动窗口立即 close；失败不写终态缓存，下一次请求允许重试。取消走 AbortSignal 与 `cancel-requests`，迟到位图关闭；导出结束 dispose 整个池。
12. Anchor 采样已由 `specs/canvas/timeline/timeline-proxy-era-simplification.md` 删除；Worker 不再提供 `sample-anchors` 消息或 anchor 解码会话，预览不产生也不使用 anchor 帧。

### 4. PreviewScheduler：拖动与精确 settle

1. 每帧最多向 MediaSessionPool 发一个视觉请求。
2. 拖动中的在飞 scrub 请求、allowStale 与方向 / 组成 / 远距离抢占按 `specs/canvas/timeline/timeline-far-jump-feedback.md` 第 3 节「抢占与 allowStale」执行；本文只保留每帧最多一个视觉请求与最新目标单 pending 的单飞前提。
3. 精确帧目标匹配当前播放头时优先提交；迟到近似帧不得覆盖已有精确帧。
4. **exact settle / seek 不使用 anchor**：没有精确帧时保持当前画面，直到精确帧或正向远跳粗帧上屏；scrub 与播放同样不使用 anchor。anchor 采样、20ms fallback、精确定位质量门控与正向远跳 anchor 抑制已由 `specs/canvas/timeline/timeline-proxy-era-simplification.md` 删除。粗帧的产生、节流、单调门控与最终 exact 按 `specs/canvas/timeline/timeline-far-jump-feedback.md` 第 2 节执行。
5. 松手时按最终时间发起一次 exact settle；即使与最后轻预览时间相同也必须确认最终精确帧。exact settle 对在途视觉 job 的抢占与同目标复用按 `specs/canvas/timeline/timeline-far-jump-feedback.md` 第 3 节第 1–2 条执行。
6. 播放期间按主时钟选帧，落后超过阈值时丢帧，不追帧队列。
7. 预取只允许 `current + next` 或 2s lookahead 窗口；每个播放 tick 不重复生成全量计划。
8. **连续步进与播放头帧缓存（帧率口径：本节所称「帧」均为当前文档帧率的项目帧 `1/fps`，包括第 6 条的丢帧阈值；由 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 4、5 定义。帧率变化只改变阈值秒值，不改变单飞、抢占、去重与缓存规则）**：暂停态按 ←/→（Shift ±1s 与 J/L 不纳入连续步进，按普通 exact seek）仍按第 3–5 条走 exact，不因按键自动重复降级为 scrub；scrub 只用于指针拖动。**缓存**：Worker 按源维护播放头帧缓存，条目记录来源（交互精确、拖动、有界回填）、完整预览帧的时间与时长，按源身份/内容版本、输出尺寸索引，受帧数与字节预算双重限制，按距该源播放头的距离淘汰；播放帧、导出帧、thumbnail 与胶片条帧不得写入该缓存。**回填**：精确请求先查缓存；目标落在已缓存帧区间内直接复用；前向且在顺序窗口内仍走第 3 节第 2–3 条的顺序迭代；反向未命中时，从目标之前的关键帧（没有索引时从有界更早时间）解码到目标，把沿途解码帧写入缓存后返回目标，只保留目标及其之前有界窗口内的帧；前向远跳和超出顺序窗口的 seek 仍按第 3 节第 2 条 re-seek，不预填。**连续步进**：编辑器为 ←/→ 请求标记 step 意图，每次 keydown 仍发送 exact 目标，不维护 keyup 会话；`PreviewScheduler` 将同一图层组成、目标相差不超过有界窗口且间隔不超过有界时间的连续 step exact 请求视为一个步进序列，序列内不 abort 在途 exact，只保留一个在途请求和一个最新 pending；在途 exact 完成即按请求顺序上屏，即使最新目标已前进也不丢弃（保证按住 ←/→ 时画面持续移动），随后只解码最新目标；远距离 seek、播放、指针拖动和文档变化仍按第 1–7 条作废。**画质**：精确请求与 scrub 都只接受目标时间落在缓存帧区间内的命中，更早的帧不作为近似上屏；scrub 未命中直接 re-seek；回填只写入有界回填窗口内的完整预览帧。**生命周期**：源版本、输出尺寸、文档替换、裁剪/时长变化时清除对应缓存；关闭编辑器释放全部位图；缓存命中/未命中/回填纳入开发统计。**已确认参数**：播放头帧缓存维持 96 MiB / 120 帧上限（`specs/canvas/timeline/timeline-proxy-era-simplification.md` 规则 7.4）；连续步进序列的目标差 ≤2 个项目帧、请求间隔 ≤200ms；Shift ±1s 与 J/L 不纳入 step 序列，按普通 exact seek；播放态按现有 seek 行为暂停后步进。方向预填与 settle 预滚已由 `specs/canvas/timeline/timeline-proxy-era-simplification.md` 删除，不再作为缓存写入来源。

### 5. 音频事件投影与 AudioScheduler

1. 删除 `HTMLAudioElement` 双槽实现；音频统一由 `AudioBufferSourceNode` 或流式 chunk 排程。
2. 音频时钟与 MasterClock 共享同一 AudioContext；播放前 resume，排程使用绝对 `AudioContext.currentTime`。
3. 使用 `AudioBufferSink.buffers()` 流式读取，lookahead 2 秒、每 500ms 补充；从该源的编辑源建立 sink：代理 Blob/URL，或手动降级后的原源 Range；代理未就绪/失败不排程音频并保持占位，不自动回退原源；缓冲区按绝对时间整体排程，迟到 buffer 按 offset 起播，连续迟到 5 个后从当前时钟重新起排。
4. seek/pause/end 时停止旧 source、递增 sessionId、disconnect 旧节点；旧异步解码结果不得播放。
5. 所有音量、静音、clip gain、track gain 经 GainNode；缓冲区边界保持连续，不做逐块淡入淡出；只有 pause/stop 使用约 8ms 的短 ramp 收尾，禁止硬切。
6. 拖动时默认静音；如实现 audible scrub，只播放带 envelope 的短音粒，不启动完整排程器。
7. 音频事件投影必须与画面可见性解耦：遍历 `timelineLayout()` 的轨道布局；音频轨片段全部进入投影（源为音频源或可提供音频的视频源）；视频轨只接受 `isAudibleVideoSource(source)` 且 `sourceAudioEnabled !== false` 的片段；图片、`hasAudio === false` 或 `channels === 0` 的视频源不得进入投影。音频投影不得引入画面可见性过滤；轨道/片段的音量、静音与隐藏轨参与混音的业务规则以 `canvas-timeline-node.md` §4 第 8 条、5.7、10.27.6、10.30 为准，本节只定义投影实现口径。
8. 音频事件的时间、增益与静音：`timelineStart = layout.startTick / TIMELINE_TICKS_PER_SECOND`、`timelineEnd = layout.endTick / TIMELINE_TICKS_PER_SECOND`、`sourceStart = clip.in`、`rate = clip.retime?.rate ?? 1`、`preservePitch = (clip.retime?.maintainPitch !== false) && rate !== 1`；`timelineStart/End` 使用按 rate 派生的 layout tick，源窗口终点 `= clip.in + (timelineEnd - timelineStart) * rate`。`preservePitch === false` 时，块时间戳到时间线的映射为 `timelineStart + (sourceTimestamp - sourceStart) / rate`；`preservePitch === true` 时按 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 6.3 走流式 WSOLA，输出块以 `playbackRate = 1` 按「起排时钟 + 已产出输出帧数 / sampleRate」排程。rate、`preservePitch` 与源时间映射以该 Spec 规则 6.1–6.10 为权威。帧率不进入音频公式（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 6.1–6.2）；片段 `volume` 为 dB，`gain = track.volume * 10^(clip.volume / 20)`，绝对增益上限 10（`+20 dB`），不得按 0–1 截断；`muted = track.muted || clip.muted === true`。预览与导出 `buildTimelineExportPlan` 使用同一布局口径，不得用 `clip.start + (clip.out - clip.in)` 自行推导派生时长。
9. 音频事件使用两级身份：事件 id 必须使用 `TimelineClipRef` 的片段身份（`trackId` + `clipId`）的无歧义字符串编码（如 `JSON.stringify([trackId, clipId])`），源身份为 `sourceId`；同一源被多个片段引用时共享解码 sink，但每个事件必须独立排程。不得用 `sourceId` 充当事件 id。
10. 音频事件必须携带源种类 `audio` / `video` 与源变体（代理/原源），且种类取 `source.kind`，不得取轨道种类；音频轨上引用视频源的片段以 `video` 身份取源。SourceStore 按该种类取源，视频源不得以 `audio` 身份重复取用或缓存；同一视频源的播放视频与音频使用同一变体。
11. 预览音频投影与导出计划的片段筛选规则必须一致；筛选、时间或增益口径变化时，必须同时更新 `export/plan.ts` 与预览投影，或收敛为共享纯函数；禁止两处独立维护。
12. 回归测试至少覆盖：视频轨有声片段进入投影、`sourceAudioEnabled === false` 的视频轨片段排除、音频轨上的视频源片段以 `video` 身份进入、隐藏视频轨仍进入、隐藏视频轨的音频投影不触发视觉帧请求或图片解码、`hasAudio === false` 与图片排除、轨道/片段增益与静音组合、`+20 dB` 不被 0–1 截断、负 dB 不被当作静音、同一源分割成两段时事件 id 唯一且均可排程，并验证同一 `AudioBufferSink` 的并发迭代器互不干扰。
13. 片段内音量线拖动需要轻量增益预览通道：按事件 id（`trackId` + `clipId`）更新已排队事件与在途 `GainNode`（约 10ms ramp），并覆盖之后才进入 lookahead 的同一片段；不得用 `setDocument` 重建源或重启排程。该通道的业务交互、历史与取消语义由 `specs/canvas/timeline/timeline-audio-separation.md` §6 第 8 条定义，本节只要求引擎具备该能力。

### 6. Compositor

1. `render(descriptor)` 同 descriptor 必须短路； caller 不得通过 `force` 绕过去重。
2. canvas backing size 只在 CSS 尺寸或 DPR 真变化时写入；每帧调用 resize 但内部无变化则直接返回。
3. WebGL2 为主路径，Canvas2D/Null 为降级；纹理按源帧身份 + 尺寸复用，纹理缓存有界 LRU。
4. 输出合成只处理视频/图片、alpha、contain、片段 `transform`/`opacity`、轨道顺序；静态层 contentHash 纹理复用为后续扩展点。
5. compositor 不读取像素回主线程；截图/诊断不得依赖 `preserveDrawingBuffer: false` 下的 `toDataURL()`。
6. **描述符坐标**：`RenderDescriptor.width/height` 是预览画框的逻辑尺寸（与合成宽高比一致），不是 backing 像素，也不是舞台尺寸；`sourceRect`/`targetRect` 使用该逻辑坐标系。backend 在 `resize()` 中按 `backingWidth / descriptor.width`、`backingHeight / descriptor.height` 的比例把逻辑尺寸映射到 backing，不得假定 descriptor 等于 CSS 尺寸后只应用 DPR；backing 由 `previewBackingSize` 按 DPR、2560 长边与 4,000,000 像素预算计算并在生产接入（`specs/canvas/timeline/canvas-timeline-preview-editing.md` §7.7）。绘制时对 `targetRect`、旋转原点与线宽做同一比例映射；`resize()` 只更新 backing 与 viewport，不写 canvas CSS 尺寸，画布 CSS 几何由 node Spec 10.31 的预览视口负责；不得在 backend 内按 canvas CSS/舞台尺寸重新推导图层矩形。
7. **每层基础矩形与变换**：调用方先为每个可见视频/图片层计算 `baseRect = containRect(descriptor.width, descriptor.height, sourceRect.width, sourceRect.height)`，再应用已按 `spaceScale = descriptor.width / document.width` 换算到 descriptor 空间的片段 `transform`（`positionX/positionY/scaleX/scaleY/rotate`）与 `opacity`；`sourceRect` 表示源裁剪，本期恒为完整位图。本期 `fit` 固定为 contain，不启用 cover；层内未覆盖区域保持透明。backend 必须严格按最终几何绘制：WebGL2 以元素中心为原点应用「缩放 → 旋转 → 平移」，Canvas2D 使用同一几何语义，不得把纹理铺满整框或在目标矩形内二次 contain/letterbox；Null 跳过。最终黑底只在最底层可见，由 descriptor.background 清屏。变换可超出画框并被预览视口裁剪；几何、范围与绘制顺序以 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §2 为唯一权威。若未来引入源裁剪，两个后端必须同时按同一 `sourceRect` 采样/裁剪。
8. **预览/导出一致**：导出在输出画布上使用与预览同一套纯函数（源显示尺寸 contain → 基础矩形 → `transform`/`opacity`）；导出 `spaceScale = plan.width / document.width`，预览使用 `descriptor.width / document.width`。同一层相对几何在预览与导出中一致；预览 backing、CSS 放大、视图 zoom/pan、DPR、画框逻辑尺寸变化只改变采样分辨率与绝对像素，不得改变相对几何或把某层拉伸。导出视频 sink 必须先按基础矩形比例输出，再应用 transform（`specs/canvas/timeline/canvas-timeline-preview-editing.md` §9）。
9. **视口不属于 compositor**：预览舞台裁剪、画布 mount、传输条隔离由 `specs/canvas/timeline/canvas-timeline-node.md` 10.31 规定；compositor 只消费画框逻辑尺寸与 descriptor，不读取 DOM 尺寸、滚动位置或传输条布局。
10. **Alpha 表示**：`VideoLayer.bitmap` 统一为预乘 alpha 位图；Worker 创建位图必须显式 `premultiplyAlpha: "premultiply"`，不得依赖浏览器 `default` 行为。WebGL2 按预乘 alpha 混合：shader 输出 `vec4(texel.rgb * opacity, texel.a * opacity)`，混合因子为 `ONE, ONE_MINUS_SRC_ALPHA`，禁止再按直通 alpha 使用 `SRC_ALPHA`；Canvas2D 直接 `drawImage`；导出与预览使用同一 alpha 表示。

### 7. 内存与可观测性

1. 全局预算按设备内存分级且有绝对硬上限；thumbnail、scrub、exact、texture、audio buffer 分别记账。播放头帧缓存必须显式记账并有帧数与字节双重上限，只由交互 exact/scrub 与有界回填写入；其预算/帧数上限按 `specs/canvas/timeline/timeline-proxy-era-simplification.md` 规则 7.4 执行（96 MiB / 120 帧），随实测调整。时间线共享代理 Blob 缓存按 `specs/canvas/timeline/timeline-proxy-only-editing.md` 规则 7.1 记账（96 MiB / 4 项），与播放头帧缓存分开。
2. 位图和 AudioBuffer 使用 lease；dispose 必须关闭所有位图、断开音频节点、终止 Worker、释放 blob URL。
3. 开发模式记录：源解析次数、cache hit/miss、播放头帧缓存命中/未命中/回填与字节数、每帧请求质量、stale/exact 提交、generation/session 失效、chain 重建次数、canvas resize 次数、音频软切次数。
4. 不上报用户媒体内容、URL 或逐帧性能明细。

## 技术影响

### 前端模块归属

新增模块仍在 `features/canvas/timeline` 内部，不新增跨 feature 公共 API：

- `source/`：SourceStore、缓存、凭据刷新、内容版本。
- `clock/`：MasterClock、PlaybackSession。
- `media-session/`：MediaSessionPool、per-source sink/iterator、Worker 协议、帧缓存意图。
- `media-worker/`：session-worker、播放头帧缓存与有界回填。
- `playback-engine/`：PlaybackEngine、只读文档投影（视觉与音频事件）、会话编排。
- `preview/`：PreviewScheduler、scrub/exact settle、连续 exact 步进序列。
- `audio/`：AudioScheduler、AudioBuffer 解码/缓存、gain envelope。
- `compositor/`：render descriptor、WebGL2/Canvas2D/Null backend、texture LRU。
- `editor/`：只保留 UI 和命令式播放头；不直接操作解码器或音频元素。

旧模块删除，不留兼容层：

- `playback/playback-controller.ts`、`playback/clock.ts`、`playback/audio-mixer.ts`、`playback/document.ts`（由新模块替代）。
- `media-worker/worker-host.ts`、`media-worker/media-worker.ts`、`media-worker/sequential-chain.ts`、`media-worker/protocol.ts`（由 MediaSessionPool/session-worker 重写；导出图片迁移后已无调用方）。
- `frame-service/frame-cache.ts`、`frame-service/media-id.ts`、`frame-service/export-image-cache.ts`；`frame-service/` 只保留 `types.ts`（身份/预算类型）、`frame-key.ts`、`memory-governor.ts`。导出图片缓存移至 `export/image-cache.ts`，Worker 帧源为 `export/image-source.ts`。
- 旧 `preview/engine.ts`、`preview/image-cache.ts` 及历史测试。

### 预览近似帧质量门控（已删除）

anchor 采样、20ms fallback、精确定位质量门控与 `preview.anchor*` 统计已由 `specs/canvas/timeline/timeline-proxy-era-simplification.md` 删除。exact settle / seek 没有精确帧时保持当前画面，直到精确帧或正向远跳粗帧上屏；scrub 与播放不使用近似帧。

### 双向播放头帧缓存与连续 exact 步进（2026-12-05 用户确认并授权实现）

1. `media-worker/rewind-ring.ts` 扩展为播放头帧缓存：条目记录来源与帧区间，按源、播放头焦点和距播放头距离淘汰；`session-worker.ts` 的 `seekToTime` 在反向未命中时从有界更早位置解码到目标，并用扩展后的缓存写入路径逐帧写入（回填帧从解码画布克隆）；缓存写入只允许交互 exact/scrub 与有界回填，继续排除播放、导出、thumbnail、胶片条和带 `desiredWidth/Height` 的派生请求。预滚与方向预填已删除，Worker 不再提供 `prefetch-window` 或 `sample-anchors` 消息。
2. `media-session/types.ts` 的 `FrameRequest` 与 `AcquireFrameOptions` 增加缓存/回填意图（如 `cache: "none" | "exact" | "scrub"`）；播放、导出、thumbnail、胶片条请求显式 `cache: "none"`。
3. `preview/preview-scheduler.ts` 增加 step 意图与序列判定：同一图层组成、目标差/间隔在窗口内的连续 step exact 不 abort 在途请求，在途 exact 完成即按序上屏（不因最新目标前进而冻结画面），随后只解码最新目标；步进与精确请求只接受包含目标时间的缓存命中，不使用近似帧。编辑器不新增 keyup/held-key 状态，也不新增键盘 scrub 分支。
4. `editor/TimelineEditor.tsx` 的 ←/→ 路径调用 `step`，Shift/J/L 保持普通 seek；暂停、seek 落点与拖动 settle 不再触发后台预滚。
5. `frame-service/types.ts` 的播放头缓存预算按 `specs/canvas/timeline/timeline-proxy-era-simplification.md` 规则 7.4 执行（96 MiB / 120 帧）；缓存帧与纹理、缩略图分开统计。缓存窗口按预览输出尺寸计算，不按源分辨率复制整段视频。
6. 回归测试：`rewind-ring.test.ts` 覆盖反向回填、按距离淘汰、跨源隔离与预算；`preview-scheduler.test.ts` 覆盖连续 step exact 序列、在途 stale exact 按序上屏与随后只解码最新目标；`playback-engine.test.ts` 覆盖暂停定位稳定后不发起后台预填、连续步进只为当前目标解码。真实按住走查按验收 19–20。

### 服务端与数据

1. 服务端继续保存原文件和现有图片派生图。
2. 不新增服务端抽帧、代理或转码路由。
3. 不新增数据库迁移；如后续需要 sidecar 引用，必须先另立 Spec 并确认。

## 异常与边界

1. WebGL2 不可用：Canvas2D；两者不可用：Null backend，不崩溃。
2. AudioContext suspended：墙钟播放并持续尝试恢复；恢复时重锚但不跳时间。
3. 签名 URL 过期：SourceStore 后台刷新源描述；已打开的 Range 会话不中断，401/403 由当前请求按 `specs/canvas/timeline/timeline-range-media-source.md` 规则 1.5 重描述一次。
4. 源缓存写入失败：本地源降级为内存 Blob；远端源只保留源描述，不做整包缓存降级；关闭编辑器释放。
5. Worker 崩溃：重建一次；同一源连续失败则本会话禁用后台采样，播放可手动重试。
6. 超长视频：胶片条只采有限帧；所有列表按可视窗口。
7. 文档替换：旧 sessionId 失效，停止旧音频、释放旧帧/纹理；新文档建立新 mediaId 集合。
8. 页面隐藏：取消进行中的预览手势，暂停胶片条扫描与视频渲染；恢复后按当前播放头重建 descriptor。
9. 回填或交互解码延迟超出验收：交互请求优先于回填；仍不满足时扩容播放头帧缓存或改用独立回填会话，不得让回填阻塞交互或放弃缓存。

## 验收标准

1. 播放启动：AudioContext suspended 时画面按墙钟前进；resume 后不跳时间、不冻结。
2. 播放稳定：60Hz 下 24/30fps 源素材不重复提交同一源帧的解码请求（同一源帧最多解码一次；文档帧率高于源帧率时，同一源帧可按 `current`/`next` 复用上屏多次）；主时钟偏差稳定在一个项目帧内；项目帧率取文档 `fps`（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 5.1–5.2）。
3. 音频：播放/暂停/seek/拖动后无硬切爆音；master volume 与 mute 生效；未静音的视频轨片段与隐藏但未静音的视频轨片段均能发声；静音轨道/片段保持静音；图片和 `hasAudio === false` 的视频不产生音频事件。
4. 快速拖动：同一片段内 200px/s 往返 20 次，首个朝新方向的帧 p95 ≤50ms；精确帧最终上屏。
5. 请求模型：每帧最多一个视觉请求；一次 pointer 更新不产生两路解码。
6. 倒退 seek：2s 窗口内往返且播放头帧缓存命中时不重建 sink/iterator；环未命中时按第 4 节第 8 条有界回填（sink 保持、iterator 重定位），不 re-seek、不关闭其他源；超窗 re-seek 不关闭其他源。
7. 渲染：canvas backing size 不变时不重新分配；同 descriptor 不重复 render。
8. 远程源：签名 URL 过期不影响已缓存源；Worker 不直接解析远端地址。
9. 内存：编辑器关闭后帧、纹理、音频节点、Worker、blob URL 全部释放。
10. 胶片条：400 片段、180s 单片段项目中滚动/缩放不全量重挂载，主线程无连续长任务。
11. 降级：WebGL2/Canvas2D/Null 均不崩溃；导出、快捷键、时间线数据模型无回归。
12. 走查：同源拖动、跨源拖动、2视频+2音频、纯图片、首次定位、拖动中取消、明暗主题。
13. 音频投影一致性：同一文档下，预览投影产出的音频事件与导出计划 `audioClips` 的片段集合一致（忽略各自结构差异）；起点/终点按 layout tick 口径一致，增益按 `track.volume * 10^(clip.volume/20)`、静音按 `track.muted || clip.muted === true` 的派生口径一致；视频轨片段按 `sourceAudioEnabled !== false` 筛选；同一素材分割成两段后两段都能独立排程。
14. 音量线预览通道：拖动期间按事件 id 更新已排队与在途 `GainNode`，之后进入 lookahead 的同一片段也使用覆盖值；提交/取消后覆盖值清除，不泄漏到下一次播放；拖动与取消期间不调用 `setDocument`，不重建源或排程；提交按正常编辑更新文档一次，且不重启音频。
15. 默认变换（`positionX/Y = 0`、`scaleX/Y = 1`、`rotate = 0`）下，16:9 画框 + 9:16 位图：基础矩形宽高比等于位图宽高比，水平居中，左右透明；16:9 + 16:9 铺满；9:16 画框 + 16:9 位图上下透明；WebGL2 与 Canvas2D 对同一 descriptor 的绘制矩形一致（取整误差内）；导出同一层相对矩形一致。带 `transform`/`opacity` 的预览/导出一致性由 `specs/canvas/timeline/canvas-timeline-preview-editing.md` 验收覆盖。
16. DPR/backing/画框逻辑尺寸变化时，基础矩形与 `transform` 的相对几何保持一致（只按画框逻辑尺寸等比缩放），不出现某层被拉伸；backend 按 `backing/descriptor` 比例映射，不假定 descriptor 等于 CSS 尺寸；同 descriptor 去重与 `compositor.resize` 语义不变；舞台裁剪与传输条隔离由 `canvas-timeline-node.md` 10.31 验收覆盖。
17. 透明 PNG 层内 alpha：同一画框叠加含不透明、半透明、全透明区域的 RGBA 位图，WebGL2 与 Canvas2D 的合成像素一致（取整误差内）；半透明像素按预乘 alpha 与下层混合，不出现二次预乘；不透明与全透明像素保持期望值。导出同一半透明图层保留 alpha，合成关系与预览 Canvas2D 一致（编码损失内）。
18. 精确定位不出现近似帧回退：暂停态按 ←/→ 时，精确帧到达前画面保持当前帧；标尺点击/大跨度 seek 同样等待精确帧或正向远跳粗帧；拖动 settle 只上屏包含目标时间的完整预览帧。
19. 连续步进不冻结且保持精确：暂停态在稳定位置按住 ←/→（单帧步长）时，每一步的时间码与画面都前进/后退，不出现时间已变化而画面停在起点直到释放；在途 exact 不得因最新目标领先超过 2 个项目帧而被丢弃上屏；按住期间 `preview.present.exact` 按步增加、播放头缓存命中统计增加，`preview.present.scrub` 不因键盘步进而增加；释放后最终帧与播放头一致。冷位置首次按住允许一次有界回填延迟，但不得停帧直到释放；单次点按与步进序列都只上屏精确帧或包含目标时间的缓存帧，不出现低清近似帧。
20. 播放头帧缓存边界与生命周期：缓存命中不重新解码（Worker 统计命中/回填路径）；缓存字节与帧数不超过预算（96 MiB / 120 帧）；播放、远距离 seek、指针拖动、页面隐藏和文档变化会作废在途交互并清理对应缓存，不残留旧源/旧尺寸/旧版本帧；关闭编辑器后缓存位图全部关闭，内存回到基线。
21. 拖动的近似帧与远跳粗帧：按 `specs/canvas/timeline/timeline-far-jump-feedback.md` 第 1 节第 4 条「单调门控」、第 6 节第 2 条与验收标准 1「单 GOP 渐进（浏览器）」–3「后退」执行；后退方向不出现粗帧，ring 只接受包含目标时间的完整帧。

## 与现有 Spec 的关系

| 现有 Spec / 条款 | 处理 |
| --- | --- |
| `specs/canvas/timeline/timeline-range-media-source.md` | 本文 §1 第 3–5 条的远端源整包物化由该 Spec 规则 1 替代；本文的预览顺序窗口、帧缓存、远跳粗帧与音频排程规则不变；anchor 与方向预填已由 `timeline-proxy-era-simplification.md` 删除。 |
| `specs/canvas/timeline/canvas-timeline-node.md` 5.1–5.12「预览引擎规则」 | 预览/解码实现由本文第 2、3、4、5、6 节替代；其中 5.7 的轨道/片段音量、静音业务规则继续有效，由本文第 5 节引用 |
| `specs/canvas/timeline/canvas-timeline-node.md` 10.31「预览图层 contain 与预览视口裁剪」 | 视口裁剪、画布 mount 与传输条隔离由该节定义；本文第 6 节第 6–9 条定义 compositor 坐标、每层基础矩形与变换，二者互相引用，不重复正文。片段 `transform`/`opacity` 的几何契约以 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §2 为唯一权威 |
| `specs/canvas/timeline/canvas-timeline-node.md` 10.9.4「暂停态 seek 帧门控与合并」 | 由本文第 4 节替代 |
| `specs/canvas/timeline/canvas-timeline-node.md` 10.14.1「重定位单飞」 | 由本文第 3、4 节替代 |
| `specs/canvas/timeline/canvas-timeline-node.md` 10.15「胶片条」与 10.15.11 | 由本文第 3、7 节替代 |
| `specs/canvas/timeline/canvas-timeline-node.md` 10.20「播放态绘制」 | 由本文第 2、6 节替代 |
| `specs/canvas/timeline/canvas-timeline-node.md` §4 第 8 条「轨道控制：静音、音量」与 10.27 第 6 条「预览」 | 业务规则继续有效；其预览机制描述（HTML 媒体元素/仅音频槽）由本文第 5 节替代，本文只引用业务规则，不复制正文 |
| `specs/archive/canvas-timeline-preview-scrubbing.md` | 整体废弃，由本文替代 |
| `specs/canvas/timeline/timeline-backward-prefill.md` | 方向预填与 settle 预滚已由 `timeline-proxy-era-simplification.md` 删除；播放头帧缓存的上限改由该 Spec 规则 7.4 定义（96 MiB / 120 帧），`timeline-backward-prefill.md` 待用户确认后标记「已废弃」。 |
| `specs/canvas/timeline/timeline-far-jump-feedback.md` | 远跳渐进粗帧、endScrub / updateScrub 抢占与 Worker 取消由该 Spec 定义；正向远跳 anchor 抑制已由 `timeline-proxy-era-simplification.md` 删除；本文第 4 节第 2/4/5 条与验收 21 引用它，不复制正文 |
| `specs/canvas/canvas-media-resolution-lod.md` | 图片派生保留；时间线帧 LOD 由本文第 3 节接管 |
| `specs/media/media-processing-concurrency.md` | 运行时预览不再调用服务端 ffmpeg；导入 sidecar 需另立 Spec |
| `specs/web/web-module-contracts.md` | 新增模块仍在 features/canvas 内部，模块归属表随实现更新 |
| [timeline-preview-proxy.md](timeline-preview-proxy.md)（已确认） | 预览定位的单一编辑源、短代理 Blob 缓存、占位与失败处理由该 Spec 定义；本文调度、顺序窗口与帧缓存命中规则不变，anchor/预滚已由 `timeline-proxy-era-simplification.md` 删除，编辑源隔离按该 Spec；「当前状态」中「预览不变」的表述已修订 |
| [timeline-proxy-only-editing.md](timeline-proxy-only-editing.md)（已确认） | 视频源的预览、播放、音频、波形、胶片条使用单一代理编辑源；未就绪/失败占位、原源只用于导出与手动降级；短代理 Blob/长代理 Range 与共享缓存预算由该 Spec 定义；本文 §1/§3/§5/§7 引用其规则，调度、帧缓存与音频排程不变。`timeline-proxy-first-media.md` 已废弃 |

## 已确认决策

1. 放弃在当前实现上继续缝补，完整重构时间线媒体引擎。
2. 对齐 OpenReel/OpenCut classic 的优点：稳定本地源、专门时钟/音频调度器、持久解码会话、单路拖动请求、allowStale、anchor 近似、sources local-first。
3. 不按最小代价实施；可以按模块完整替换，不保留旧兼容层。
4. 本期 WebGL2 为主、Canvas2D/Null 为降级；WebGPU 不属于本期范围。
5. 不新增数据库迁移、服务端抽帧或代理路由；sidecar/转码若需要另立 Spec。
6. 音频采用流式 `AudioBufferSink`：2 秒 lookahead、每 500ms 补充、缓冲区按绝对时间整体排程；不做逐块淡入淡出，仅 pause/stop 使用约 8ms 短 ramp。
7. 胶片条迁移源策略选 B（2026-12-04）：胶片专用 Worker 使用主线程解析的 URL 与 HTTP Range 持久解码会话，不预取整文件 Blob；播放/拖动期间中止在途采样批次并暂停后台调度。
8. 2026-12-04 用户授权实施第 5 节第 7–12 条音频事件投影规则：预览包含视频轨有声片段，隐藏视频轨按静音/音量参与混音，事件使用片段复合身份，源按 `audio` / `video` 种类取用；可同时修改 Spec 与代码。
9. 2026-12-04 随 `specs/canvas/timeline/timeline-audio-separation.md` 确认：视频轨音频投影增加 `sourceAudioEnabled !== false` 筛选；片段 `volume` 改为 dB `[-60,20]`，增益改为 `track.volume * 10^(clip.volume/20)` 并允许 `+20 dB`；`AudioFrameRef.kind` 取 `source.kind`；新增按事件 id 的轻量增益预览通道（第 5 节第 13 条）。可同时修改 Spec 与代码。
10. 2026-12-05 用户确认并实现第 4 节第 4 条精确定位近似帧质量门控：目标与当前已上屏画面相差 ≤1 帧时不绘制 anchor；目标更远时要求每一图层的 anchor 都比当前已上屏帧严格更近；可同时修改 Spec 与代码。
11. 2026-12-05 用户选择按帧缓存根因方案修复按住 ←/→ 的后退卡顿，替代同日早先选择的 scrub 会话，并确认建议参数（W/缓存参数已于 2026-12-06 部分修订，见本条末尾）：W=0.5s；缓存沿用 64 MiB + 30 帧上限；步进序列目标差 ≤2 个项目帧、间隔 ≤200ms；预滚只做 `[s−W, s]`，每源 1 个、全局并发 2；Shift/J/L 不纳入 step，播放态按现有 seek 行为暂停后步进。暂停态步进保持 exact；Worker 播放头帧缓存复用已解码帧，反向未命中时有界回填沿途帧；暂停/落点后预滚；连续步进作为同一 exact 步进序列，窗口内已完成的 exact 允许上屏（2026-12-06 修正：在途 exact 完成即按序上屏，不再按最新目标窗口丢弃，见当前状态首条与第 4 节第 8 条）；scrub 只用于指针拖动。详细规则见第 4 节第 8 条。2026-12-06 部分修订：其中 W、播放头帧缓存字节/帧数上限与 settle 预滚窗口参数由 `specs/canvas/timeline/timeline-backward-prefill.md` 修订并经用户确认；步进序列窗口、全局并发与其余参数继续有效。
12. 2026-12-06 用户确认本 Spec 状态为「已确认」：目标架构、模块边界与验收标准获批，可开始实施；第 4 节第 8 条的步进上屏修正与「当前状态」记录纳入本次确认范围。「已确认」不等同于「已实现」：实现代码尚未提交，剩余验收项仍需逐项确认，全部满足后才能由用户设置「已实现」。（2026-12-06 更新：实现代码已随 `602756a5` 提交并推送；当时仍不得按「已实现」对待，剩余验收项与缺口见「当前状态」首条。2026-12-06 全部验收通过并提交推送后，用户已将状态设为「已实现」，见决策 17 与「当前状态」。）
13. 2026-12-06 用户确认验收 4 的「首个近似帧」按「首个朝新方向的帧」判定，并选择保留 50ms 阈值、优化方向反转路径（不调整阈值）。优化后同源热拖动该值两轮 p95 29.2ms / 23.9ms，验收 4 已达成；根因、修复与证据见「当前状态」2026-12-06 验收 4 方向反转路径优化条。验收 4 达成不代表其余验收项全部完成，Spec 仍为「已确认」。
14. 2026-12-06 用户确认 `specs/canvas/timeline/timeline-backward-prefill.md` 为第一阶段实施依据：后退拖动/连续 ← 使用方向感知的块滚动预填，播放头帧缓存按该 Spec 第 4 节「缓存容量与正确性」第 2 条扩容；不引入近似帧，验收 21 不变。该确认不表示已实现，全部验收通过且代码提交后方可由用户设为「已实现」。
15. 2026-12-06 用户确认验收 14 的口径：拖动与取消期间不调用 `setDocument`，不重建源或排程；`pointerup` 提交按正常编辑更新文档一次，且不重启音频。验收 14 已按该措辞修订，验收证据按此口径通过。
16. 2026-12-06 用户确认验收 2 的 24fps 判定口径：「不重复提交同一源帧」指不向解码器重复提交/解码同一源帧；时间线帧率高于源帧率时，同一源帧可因 `current`/`next` 复用上屏多次。验收 2 已按该口径改写；24fps 分支证据见「当前状态」2026-12-06 补验条。
17. 2026-12-06 用户确认验收 6 的 2s 判定口径：「2s 窗口内往返」按播放头帧缓存命中路径判定，不重建 sink/iterator；环未命中时按第 4 节第 8 条有界回填，保持 sink、重定位 iterator，不 re-seek、不关闭其他源。验收 6 已按该口径改写；2s 跨度证据见「当前状态」2026-12-06 验收 6 复测条。

## 待确认事项

以下为待确认项，不影响 2026-12-06 的架构确认状态：

1. 远程源缓存介质：Cache Storage 还是 IndexedDB；本期先采用 Cache Storage，若验证不支持再调整。2026-12-06 Chrome 158 已验证 Cache Storage 可用、跨整页刷新保留并复用条目，见「当前状态」首条；Firefox/Safari、配额淘汰与写入失败降级仍未验证，故本条继续保留。

## 当前状态

- 2026-12-13 单一代理编辑源（已确认，实现完成待验收）：用户确认 `timeline-proxy-only-editing.md`，本文 §1、§3.9、§5、§7 与关系段已修订为：编辑期预览/播放/音频/波形/胶片条使用单一代理编辑源，未就绪/失败显示占位，不自动回退原源；原源只用于导出与用户显式手动降级；正常路径每源只常驻代理会话。调度、顺序窗口、帧缓存、音频排程、冻结与释放规则不变。前端实现（工作区未提交）：加入时间线触发、打开补缺、`editSourceOf` 单一编辑源、播放起播/边界门控、占位与手动降级；类型检查与时间线 91 文件 / 1319 用例通过，浏览器带宽与导出走查待完成。
- 2026-12-13 代理优先方案（已确认，阶段 A/B/C 已实现；已被上方单一代理编辑源条目取代）：`timeline-proxy-first-media.md` 确认视频源的预览、播放、音频、波形与胶片条统一代理优先（短代理共享 Blob、长代理 Range，播放固定变体、失败回退），导出、图片与纯音频 m4a 保持原源；本文 §1、§3.9、§5、§7 与关系段已修订。本条取代下方 2026-12-13 预览代理方案中「播放、音频不变」的表述（导出仍不变）。阶段 A 已接入共享代理状态与 `ProxyMediaCache`、波形 Blob 模式、胶片条共享 Blob；阶段 B 已接入播放视频/音频代理并完成回退与长代理走查；阶段 C 已完成导出原源、失败路径、页面隐藏与关闭释放收口（工作区未提交，证据见该 Spec「当前状态」）。
- 2026-12-13 预览近似机制精简（已确认，实现完成、待验收）：`timeline-proxy-era-simplification.md` 删除 anchor 采样/上屏、方向预填与 settle 预滚；本文第 3 节第 12 条、第 4 节第 1/4/8 条、第 7 节第 1/3 条、技术影响与验收 5/12/18–21 已同步修订。已确认决策 10/11/14 中关于 anchor、方向预填与预滚的部分不再有效；步进序列、ring 上限（96 MiB / 120 帧）、`fillBackward` 与粗帧规则保留。
- 2026-12-13 预览代理方案（用户确认）：`specs/canvas/timeline/timeline-preview-proxy.md` 定稿预览定位（暂停拖动/标尺 seek/settle）复用既有 `proxy.scrub`，短代理整包 Blob、长代理 Range，并新增源变体隔离；播放、音频、导出不变，本文调度与帧缓存预算/命中规则不变；预览定位的代理源选择/源变体隔离按该 Spec 执行。实现已完成并随本次提交入库（未推送）。
- 2026-12-12 胶片条解码源修订（已确认，用户回复「确认，开始实现」）：视频胶片条在代理就绪时使用 `proxy.scrub` 代理、未就绪/失败回退原源；胶片 Worker 仍使用 `UrlSource` + HTTP Range，代理是独立源（逻辑 URL 含摘要），会话/缓存按 `src` 分离；播放、音频、预览、导出路径不变。修订第 3 节第 9 条与非目标 2，具体业务规则见 `canvas-timeline-node.md` 10.15.3.6；进入实现。
- 2026-12-10 修复时间线预览偶发 `texture exceeds LRU budget`（用户报障“有时候会报这个错误”；调用栈 `TextureLru.set` ← `WebGL2Backend.textureFor` ← `TimelineCompositor.render` ← `TimelineEditor.onPreviewPointerMove` → `refreshTransientPreview`；工作区未提交）：
  - 根因：`PreviewScheduler.releaseRetained()` 关闭暂停态保留位图后，只有下一次 `present` 才会更新消费方；但多条释放路径不会再有 `present`——`presentAnchor()` 在目标已不是最新目标、图层 anchor 不齐或没有 anchor 时提前返回，`setPlaying(true)` 与 `invalidate()` 同样只释放不上屏。编辑器 `retainedPreviewFramesRef` 仍指向已关闭的 `ImageBitmap`，下一次预览拖动或检查器瞬态重绘（`refreshTransientPreview`）直接复用这些位图。关闭后的 `ImageBitmap` `width/height` 为 0，`WebGL2Backend.textureFor` 以 `0x0` 作纹理键并以 `0` 字节写入 `TextureLru`；`TextureLru.set` 对 `bytes <= 0` 抛出该误导性错误，纹理键也从 `frameKey|WxH` 变为 `frameKey|0x0`，因此表现为偶发而非稳定复现。
  - 修复：保留帧生命周期改为显式所有权通知。`PreviewSchedulerOptions` 新增 `onRetainedReleased`，`releaseRetained()` 关闭位图后同步调用；`PlaybackEngineSink` 新增可选 `onRetainedReleased()`，`PlaybackEngine` 把调度器回调转发给 sink；`TimelineEditor` 的 sink 置空 `retainedPreviewFramesRef.current`。anchor 替换/提前返回、播放开始、文档替换、coarse 上屏与新保留帧替换统一经过 `releaseRetained()`，消费方不再依赖“下一次 present 一定会来”。
  - 回归测试：`preview-scheduler.test.ts` 新增 `PreviewScheduler retained frame ownership` 2 例（播放开始释放时同步通知且位图只关闭一次；anchor 补位提前返回也通知，随后新 exact present 不会重复通知）。临时注释掉 `releaseRetained()` 内的通知调用时两例均红（`expected "spy" to be called 1 times, but got 0 times`），恢复后通过；相关 timeline 测试 9 文件 / 83 例、`tsc --noEmit`、变更文件 ESLint 通过。
  - 浏览器冒烟（用户 dev server，项目 `mtxij9lscl5m0a`，时间线节点 `l-GjnXCs2faP8Pi`；合成 PointerEvent）：选中文本片段后在预览层连续拖动，并在快速 ArrowRight seek 后立即再次拖动；覆盖层随指针移动、预览持续重绘，控制台无 `texture exceeds LRU budget`，仅有既有的媒体资源 401。限制：这是偶发竞态，修复前未在浏览器稳定复现原调用栈，本轮浏览器结果不构成“竞态已消失”的证明；确定性证据是上述所有权通知单测。测试拖动已用两次 Ctrl+Z 撤销，未保留项目改动。
  - 相邻风险（未修改，待确认）：单个合法图层的纹理字节可能超过 `DEFAULT_MEMORY_BUDGET.exactAndTextureBytes`（128 MiB）。图片源上限为 8192 边 / 40 MP，`visualSamplingSize` 只按源分辨率封顶；40 MP RGBA 纹理约 160 MB，会在 present 路径抛出同样的错误文案，但触发条件与调用栈不同于本 bug。是否调整预览采样上限或纹理预算需用户确认后另行处理。
- 2026-12-06 远跳反馈 Spec `specs/canvas/timeline/timeline-far-jump-feedback.md` 已实现并设为「已实现」（实现 `c379da05`）：本文第 4 节第 2/4/5 条与验收 21 的拖动近似 / 抢占 / anchor 抑制规则改为引用该 Spec，规则正文不再在此重复。
- 2026-12-06 验收 6 的 2s 跨度复测与 Spec 设为「已实现」（HEAD `1a759bfc`，工作区含本条 Spec 修改；外部可见 Chrome 158，测试项目 `mxbsq2v7ic2bos`；页面内 `engine.seek` 驱动，未修改业务代码）：
  - 双层 4s↔6s 往返两轮（跨度 2s，处于顺序窗口边界）：8 次帧请求路径为 `ring 4 / current 2 / iterate 2 / fill 0 / seek 0`；1s 对照 4s↔5s 同构（`ring 4 / current 2 / iterate 2 / fill 0 / seek 0`）。环命中路径无 sink/iterator 重建、无 re-seek。
  - 单层 8.5s↔10.5s（24fps 片段；首次 4s→10.5s 为远跳）：远跳 `seek 1`；两条后退 2s 腿均走有界回填 `fill 2`，前进腿 `iterate 1`。`fillBackward`（`session-worker.ts`）在保持同一 `sink` 的前提下关闭 `iterator` 并从 `sink.canvases(start)` 重定位，回填窗口 0.5s；该路径不 re-seek，也不调用 `closeSource`（仅在 >4 源 LRU 淘汰或关闭编辑器时触发）。这是第 4 节第 8 条与 `specs/canvas/timeline/timeline-backward-prefill.md` 的已确认设计。
  - 判定口径（已确认决策 17）：验收 6 的「2s 窗口内往返不重建 sink/iterator」按环命中路径判定；环未命中时有界回填保持 sink、重定位 iterator，不 re-seek、不关闭其他源，不视为验收失败。验收 6 已按该措辞改写。
  - 测量限制：由页面内 `engine.seek` 与合成流程驱动，不是真实指针设备；本轮未重新设置断点观测 `sinkRebuild`/`sourceClose`，相关结论来自路径统计与代码核对。测试项目文档未修改，编辑器已关闭，`window.__engine` 已删除，master gain 在关闭前恢复；临时脚本已清理。
  - 同日用户确认 Spec 状态设为「已实现」：全部验收项已按各自口径通过，实现代码与此前的 Spec 证据已提交推送（HEAD `1a759bfc` = `origin/main`，工作区干净）；本条 Spec 状态修改待提交。
- 2026-12-06 验收 2（24fps 分支）、3（图片/无音轨）、6（sink/iterator 复用）、8（签名过期模拟）补验（HEAD `aa7f8729`，工作区干净；外部可见 Chrome 158，测试项目 `mxbsq2v7ic2bos`、图片夹具 `mmxbgs7ni9ga8q`；页面与 Worker 内 CDP instrumentation，未修改业务代码）：
  - 验收 2（24fps）：本地生成 1280×720 24fps 8s H.264（`-an`，ffprobe 确认 24/1、192 帧），加入 `mxbsq2v7ic2bos` 的 8–16s 与 16–24s 两个片段。从 8.2s 播放 6s：rAF 采样 361 次；播放帧请求 181、上屏 181，时间线帧序号无重复；主时钟最大偏差 18.695ms（小于单帧 33.33ms）；音频排程跨度 5979.14ms。Worker 路径 `frame.path.next` 144 / `current` 37 / `ring` 0 / `seek` 0：无重复解码提交；6s 内解码源帧 145 个（源时间步长约 41.7ms），181 次上屏中 36 次是同一源帧的第二次上屏（每个重复帧恰两次、无三次），来自 `current` 命中；`compositor.dedupe` 3。前一轮（180 请求/上屏、145 解码帧、35 次重复、偏差约 20.05ms）结果一致。**判定口径**：验收 2 的「不重复提交同一源帧」按「不向解码器重复提交/解码同一源帧」判定；30fps 时间线呈现 24fps 源必然出现每帧 1–2 次上屏，若按「不重复上屏」判定则该分支在数学上不可能成立。2026-12-06 用户确认按该口径（已确认决策 16），验收 2 已按该措辞修订并判定通过。
  - 验收 3（图片/`hasAudio === false`）：图片夹具 `mmxbgs7ni9ga8q` 的「验收-180s单片段」（180s、单图片片段）：`document.audioClips()` 为 0 个音频事件，0/60/120/179s 的 `visualAt` 均为 image；从 0 播放 2s 上屏 61 帧，`audio.bufferScheduled` / `audio.stopFade` / `audio.sourceStart` 均为 0，`engine.audio.sinks` 前后为空。24fps 源 `66dce074-…` 为 `-an` 视频：全文档 `audioClips()` 的 4 个事件（e4ac07a9、7bd8e131、2c7b0a62、22355f2d）均非该源；在仅该源可见的 9–11s 播放 2s 上屏 61 帧，音频排程/停止淡出/源启动均为 0，未打开该源的音频 sink。测量限制：播放期间 master gain 置 0（不影响排程计数与 sink 观测）；未重复做真实听感。
  - 验收 6（倒退 seek）：在预览 Worker 的 Turbopack chunk 上以 CDP `Debugger.setBreakpointByUrl` 对 `session.sink = createSink(...)`（sink 重建）、`sources.set/delete`（源创建/关闭）、`seekToTime`、`fillBackward` 设置断点并自动恢复；三个 session-worker 实例中，预览实例以远跳时 `seekToTime` 命中识别。2s 窗口内往返：4s↔5s 三轮、双层视频（跨度 1s，处于 2s 顺序窗口内），12 个帧请求路径为 `ring 6 / current 4 / iterate 2 / fill 0 / seek 0`；`sinkRebuild`、`sourceCreate`、`sourceClose`、`seekToTime`、`fillBackward` 命中均为 0。超窗 re-seek：从 5s seek 到 23s（24fps 源 sourceTime 7，距其上次解码位置 3s），1 个请求路径 `seek 1`，`seekToTime` 命中 1（断点正控制），sink/源创建/源关闭/回填命中均为 0；随后回到 4s，两个非活动源 2 个请求均命中 `ring`，证明远跳未关闭其源会话与播放头缓存。预热阶段 `sourceCreate` 命中 1 次（预热期间首次使用的源），验证断点有效。测量限制：`sourceClose` / `sinkRebuild` 断点本轮无正控制（`closeSource` 仅在同 Worker >4 源 LRU 或 dispose 时触发，dispose 会先 `terminate()`；本轮无几何变化触发 sink 重建），两个断点均解析到打包脚本中的唯一有效位置，同一机制的 `seekToTime` / `sourceCreate` 断点正常命中；未覆盖 >4 源 LRU 淘汰场景。断点会短暂暂停 Worker 后立即恢复，未记录该开销对时序的影响。
  - 验收 8（签名过期模拟）：整页重载并置 master 静音，CDP `Network.setBlockedURLs` 阻断 MinIO 主机；打开编辑器后 4 个源条目 `version` 均为 `cached`，播放前 `source.cacheHit` 4 / `cacheMiss` 0 / `resolve` 0；播放 3s 上屏 91 帧、`source.memoryHit` 4、`audio.bufferScheduled` 188、最新 3.001s、0 取消。阻断期间 23 个 MinIO `.webp` 缩略图请求失败（胶片条派生请求），播放源未发起任何网络请求。限制：这是「已缓存后源主机不可达」的模拟，不是真实等待 3600s 签名过期后的 403；结论依赖「缓存命中后不再解析/拉取远端地址」的既有代码与单测，Worker 不解析远端地址的既有证据（decode 消息携带 Blob、无 URL）继续有效。
  - 夹具与状态：`mxbsq2v7ic2bos` 新增 24fps 素材与 2 个 8s 片段（总长 24s），保留作夹具；两个编辑器均已关闭，页面 `window.__engine` 已删除；轨道静音/可见性、master gain、播放头已恢复，未改动其他用户项目。测量限制：验收 2/3 的播放/seek 由页面内 API 与合成事件驱动；未采集真实指针设备数据。
- 2026-12-06 验收 2/3/14 补验（HEAD `87de8631`，工作区干净；外部可见 Chrome 158，测试项目 `mxbsq2v7ic2bos`；页面内 instrumentation，未修改业务代码）：
  - 验收 2（播放稳定，30fps）：8s 双层时间线从 0 播放 6s；rAF 采样 360 次（约 60Hz），播放帧请求 180 个、上屏 180 个，各自均无重复帧序号；两层源的 180 个播放源时间均不重复；主时钟最大偏差 15.19ms（小于单帧 33.33ms）；音频排程跨度 5979.14ms；播放期间无请求取消。未测 24fps：现有夹具为 30fps、`TIMELINE_FPS` 为 30，本轮未构造 24fps 源。
  - 验收 3（master 音量/静音、隐藏轨发声）：`AudioParam.value` 不反映已排程自动化，改用接在 `engine.audio.master` 的 `AnalyserNode` 测实际输出 RMS：master gain 1 / 0.25 / 0 时 RMS 为 0.06278 / 0.01555 / 0（0.25 相对 1 为 0.2475）；UI「静音预览监听」静音后 0、取消后 0.06250。视频轨 2 解除静音后隐藏，隐藏期间其音频事件保持在与视频轨 1 并列的 active/queued；静音视频轨 2 后其事件移出 active/queued，视频轨 1 保留；音频轨 1/2 静音时其事件不在 active/queued。图片与 `hasAudio === false` 源本轮未重跑浏览器播放，由既有单测覆盖。
  - 验收 14（音量线轻量预览通道，audio-a 片段，合成 PointerEvent）：拖动至 −60 dB 时覆盖值 0.001 进入 `previewGains`；一次 `applyQueuedGain` 将该事件的 48 个已排队节点更新为 0.001，拖动后新进入 lookahead 的 53 个块以 0.001 启动（拖动前已启动的 77 个块保持 1）；拖动期间 `documentGeneration` 与 engine/audio session 不变、`audio.stopFade` 不增、`audio.resync` 为 0，已排队节点 33/48 自然保留（未重建）。Escape 取消后 `previewGains` 清空、滑杆回到 0 dB、已排队节点增益回到 1，文档与 session 不变。提交后片段增益写为 0.001，`documentGeneration` +1（`setClipVolume` 的编辑语义），音频 session、`audio.stopFade`、`audio.resync` 均不变；撤销恢复增益 1 与 0 dB。验收 14 原文「全过程不调用 `setDocument`」与 §6.8「`pointerup` 提交一次 `setClipVolume`」存在口径歧义；2026-12-06 用户确认按「拖动/取消不调用 `setDocument`，提交按正常编辑更新文档一次且不重启音频」修订验收 14 措辞（已确认决策 15），本条证据按该口径通过。
  - 测量限制与状态恢复：音量线由合成 `PointerEvent` 驱动，不是真实指针设备；验收 14 期间 master gain 置 0，未做听感；验收 3 未重复覆盖纯图片/无音轨源的浏览器播放。测试项目轨道静音/可见性、master gain、预览静音与播放头已恢复，文档内容与初始一致；验收脚本恢复轨道状态产生的历史步骤保留（最终 `documentGeneration` 38），历史栈未还原。
- 2026-12-06 修复播放中点击轨道眼睛/静音/音量触发音频整段重启的爆音（用户报障“播放的时候，点击眼睛和声音按钮，会有爆音”；批准“按方案修复”；已随 `87de8631` 提交并推送）：
  - 根因：引擎以 `timelineStructureKey` 统一决定文档刷新，该键只排除 `transform`/`opacity`，静音、音量、可见性、轨道名等都会触发 `refreshDocument`；旧实现播放中每次刷新都重新 `prepareAudio`、`sessionId += 1` 并对 `TimelineAudioScheduler.start(clock.now())`。`start()` → `resetPlayback()` → `stopSources()` 以约 8 ms 淡出停掉全部在途源，随后从当前源时间满增益重新起播，形成阶跃。眼睛切换不改变音频投影（§5.7 隐藏视频轨仍参与混音），重启本无必要。修复前浏览器 50 ms 窗口测得 mute 176 stops/147 starts、unmute 135/204、hide 188/204、show 180/204。
  - 修复：`playback-engine/document.ts` 新增 `audioTimelineKeyOf`（id/sourceId/kind/src/timelineStart/timelineEnd/sourceStart）与 `audioGainKeyOf`（id/gain/muted）；`PlaybackEngine.refreshAudio` 只在音频时间线/源变化时 prepare + restart，纯增益/静音变化只 `audio.prepare` 更新在途状态，不递增 session；可见性/轨道名/transform 等不触碰音频。`TimelineAudioScheduler.prepare` 对比前后片段，增益/静音变化对在途 GainNode 做 10 ms `linearRampToValueAtTime`，播放中补排后续块；`startBuffer` 读取当前片段状态；静音片段首次解除静音且尚未进入排程时首块 10 ms 淡入；`previewGain` 按 mute 生效。音频刷新与视觉源准备并行。
  - 回归测试：`audio-scheduler.test.ts` 新增 2 例（静音/音量仅更新在途节点不重建/停止；静音片段首次解除静音补排并首块淡入）；`playback-engine.test.ts` 新增 1 例（可见性变化不 prepare/不 restart，静音只 prepare 不 restart，时间/源变化才 restart）。timeline Vitest 66 文件 / 813 用例、架构测试 7 文件 / 56 用例、`npx tsc --noEmit -p tsconfig.json`、变更文件 ESLint 均通过。
  - 浏览器复验（外部可见 Chrome 158，项目 `mxbsq2v7ic2bos`，播放中 50 ms 窗口）：修复后静音/取消静音/隐藏/显示四次操作 stop 均为 0，start 均为自然排程新增（116/140/132/136，50 ms 窗口内 20–24 个），时间码 1.06→4.00 s 连续，0 页面错误；mute 记录 48 次 `linearRampToValueAtTime(0, ...)`、unmute 49 次 `(1, ...)`，确认走 GainNode。用户已于 2026-12-06 试听确认：播放中切换静音/取消静音、隐藏/显示均无爆音（“试听了，没有问题”）。
  - 仍未实现/未验证：真正的时间线或源变化仍会重启并从当前源时间满增益起播（可选 master 10 ms 淡入未做），本次未用听感覆盖新增/移动片段场景；音量线预览的 GainNode 更新已于同日浏览器验证（见验收 14 条），但未试听，检查器音量滑杆仍只由单测覆盖；可见性/轨道名变化仍会触发视觉文档重建（音频已解耦，不再造成爆音），视觉键拆分未做。
- 2026-12-06 修复导出音频 5 s 分块边界瞬态（用户要求“修复”；工作区未提交）：
  - 发现（前次导出音频验证）：排程爆音修复后解码导出成片，在每个 5 s 分块边界后约 20 ms 出现幅度下沉与相位扰动（包络 0.040 vs 相邻 0.062，约 −3.8 dB；对齐后残差 max 0.0456）。源文件同位置解码干净，确认由导出引入，与片段数、重采样器和排程无关。
  - 根因：mediabunny `AudioBufferSink.buffers(start, end)` 从请求区间内首个关键包开始解码，不向前多解；AAC 首包缺少前序帧的 MDCT overlap 状态，首个解码包从零 ramp（源 32 kHz 约 32 ms，48 kHz 输出网格一帧 21.3 ms）。导出每 5 s 分块重新发起解码请求，ramp 落在每块块首。预编码 PCM 捕获显示第二块起点 0–1024 帧残差 RMS 0.0132 / max 0.0461，而普通 OfflineAudioContext 控制组逐样点一致，排除渲染与重采样路径。
  - 修复：`web/src/features/canvas/timeline/export/render.ts` 新增 `TIMELINE_EXPORT_AUDIO_PREROLL_SECONDS = 0.25`，每块从 `max(0, sourceStart − 0.25 s)` 开始解码；预卷缓冲推入同一 `StreamingAudioResampler`，其 origin 仍为分块起点的绝对源时间，早于 origin 的预卷样本被丢弃、不进入输出；截断检测仍从 `sourceStart` 计。0.25 s 覆盖常见音频编码单帧（AAC 21–32 ms、MP3 26 ms、Opus 60 ms）并留关键包对齐余量，只在每块每个有声片段上增加少量解码量。
  - 回归测试：`export-render-truncation.test.ts` 新增「每个音频分块从起点前预卷解码，且预卷不早于源起点」，断言两个 5 s 块的解码区间为 `{0,5}` 与 `{4.75,6}`。timeline Vitest 66 文件 / 810 用例通过；`npx tsc --noEmit -p tsconfig.json` 通过；变更文件 ESLint 通过。
  - 成片复验（外部可见 Chrome 158，同一 10 s 测试时间线重导出，输出节点 `v-ULprptjScK00i`，3,181,082 字节）：预编码捕获分块 2 起点残差 0–256 帧 RMS 0.000526 / max 0.000829、256–1024 帧 RMS 0.000786 / max 0.001610（修复前 0.0132 / 0.0461），接缝样本连续。H.264 720p + AAC 48 kHz 立体声成片解码后按 AAC priming（+21.33 ms）换算：5 s 接缝后的首个编码帧（解码 5.0213–5.0427 s）残差 RMS 0.000712 / max 0.001598，包络 0.0623–0.0629 与相邻区 0.0616–0.0625 一致；修复前同区包络 0.040、残差 max 0.0456。块内远端基线（解码 5.064–5.128 s）RMS 0.000869 / max 0.002089，接缝与基线同量级。全片 peak 0.1035、0 削顶，时长 10.0267 s（含 AAC priming）。
  - 残余与未验证：源文件 t=0 处没有可用的负向预卷，片段从源起点开始时首个解码包仍有启动 ramp（本次夹具接缝在 5 s，不在 0）；仅验证 AAC 48 kHz 输出与 32 kHz 源夹具，MP3/Opus 及其他采样率组合未用真实素材走查；预览 seek 也从关键包起解，但播放从静音重新起排，首包 ramp 相当于淡入、不构成接缝，未修改。用户已于 2026-12-06 试听修复前后成片，确认接缝瞬态消失（“没有问题”）。本文顶层仍为「已确认」，是否设为「已实现」由用户确认。
- 2026-12-06 验收 10 复验（HEAD `44db4c12`，工作区干净；外部可见 Chrome 158，视口 2560×1305、DPR 1；夹具 `mmxbgs7ni9ga8q` 的「验收-400片段」与「验收-180s单片段」；未修改项目内容）：
  - 400 片段滚动：9 个滚动位置 scrollLeft 0→2400（步长 300），挂载 303/328/353/378/400/378/353/328/303；每步仅边界新增或移除 22–25 个片段，其余片段 ID 全部保留，保留片段的挂载元素均为上一步同一 DOM 节点；0 个长任务；滚动过程中 400 个片段全部挂载过。
  - 400 片段缩放：12 档细缩放 25↔37 px/s（滑杆 9↔27），挂载 306→263→306，逐档新增或移除均不超过 12 个片段，片段 ID 保留，未全量重挂载；部分仍可见片段在窗口内切换了 DOM 节点（最多约 34/263），未出现全量重建；0 个长任务。滑杆跳至 20 px/s 挂载 283，跳至 200 px/s 挂载 50，0 个长任务（跨视口跳变时可见集合整体替换属预期）。
  - 180s 单片段：9 个滚动位置（0→1920，步长 240）始终挂载 1 个片段 + 41 张图（1 封面 + 40 胶片块），首位置建立基线后，后续 8 个位置 41/41 图的 DOM 节点复用，0 个长任务；12 档细缩放 24↔36 px/s 图像数 41↔60，已有图像全部复用、仅追加新块，0 个长任务；20↔200 px/s 极端档 34↔64 张，Home→End 时原有 34 张保留并追加 30 张，0 个长任务。
  - 测量限制：滚动由脚本设置 scrollLeft 并派发 scroll，缩放滑杆由页面内合成 KeyboardEvent 驱动，不是真实滚轮/触控板；长任务由 PerformanceObserver `longtask` 观测；当前 dev 页面未强制整页刷新。此前 2026-12-06 固定 1455×905 视口的验收 10 证据继续有效，本条为当前 HEAD 的复验。
- 2026-12-06 修复时间线预览音频爆音（用户听感走查：“任何视频的音频都会有爆音，只放一个片段也是一样”；工作区未提交）：
  - 根因：`AudioBufferSink` 按 AAC 解码帧逐块产出来源采样率（夹具 32 kHz）的 `AudioBuffer`，此前每块直接交给独立 `AudioBufferSourceNode`；`AudioContext` 为 44.1 kHz 时浏览器为每个节点单独重采样，相邻节点边界在重采样网格上留下单采样跳变，形成爆音。与片段数、lookahead、增益无关，单片段同样复现；导出按 5 s 分块逐缓冲排程存在同一缺陷。
  - 修复：新增 `web/src/features/canvas/timeline/audio/audio-resampler.ts` 的 `StreamingAudioResampler`，跨解码块按目标采样率连续线性插值并按目标帧网格切块；预览 `audio-scheduler.ts` 与导出 `export/render.ts` 共用。导出分块将输出原点锚定到分块起点对应的源时间，使相邻 5 s 分块共享同一插值网格，边界不产生相位跳变。
  - 合成复现：1024 帧 32 kHz 块排入 44.1 kHz 上下文时，部分块边界出现约 0.96 的二阶差分单采样尖峰（约每 160–320 ms 一次）；连续 32 kHz 单缓冲与连续重采样后的 44.1 kHz 块均干净（后者 maxD2 0.00269，440 Hz / 0.5 幅度正弦理论上界约 0.002）。
  - 浏览器对照（外部可见 Chrome 158，隔离夹具 `mmxbhs39g8jwqn` 65 s 有声视频，AudioWorklet 捕获 master 输出，未改源码，页面内临时 instrumentation）：修复前 8 s 内 339 个 1024 帧 @32 kHz 源节点按时启动且排程边界连续，但捕获 peak 1.2215、2 个削顶样点、最大二阶差分 1.21865 恰位于缓冲边界（单采样尖峰）。修复后同夹具全部排程缓冲为 1410–1412 帧 @44.1 kHz（节点内不再重采样），peak 0.7638、削顶 0、最大二阶差分 0.20501（内容瞬态，不在缓冲边界），RMS 0.2220 vs 0.2221，内容未变。
  - 回归测试：新增 `audio-resampler.test.ts` 3 例（跨块连续与边界二阶差分、origin 锚定、立体声逐通道）；`audio-scheduler.test.ts` 5 例改为 32 kHz 源 / 44.1 kHz 上下文并断言块间连续与上下文采样率；`export-render-truncation.test.ts` 5 例补真实音频 buffer 与 `createBuffer` 替身。13 例通过；`npx tsc --noEmit -p tsconfig.json` 通过；变更文件 ESLint 通过。
  - 用户复验（2026-12-06）：按原走查复听，确认爆音消失（“爆音消失了”）。
  - 仍未验证：其他源采样率组合仅单测/合成覆盖，未用真实夹具逐一走查；导出已使用同一重采样器并有单测，但未在浏览器完整导出后试听。
- 2026-12-06 180s 连续视频长时播放补验（外部可见 Chrome 158；HEAD `473dce4c`；未修改业务代码）：
  - 夹具：本地生成 testsrc2 1280×720 30fps 180s H.264（17,840,861 字节，无音轨）；在项目列表新建隔离验收项目 `mxblauhq7g49tt`，经双击画布添加 1 个时间线节点（「未命名时间线」），在编辑器资产栏上传该视频并自动加入时间线，时长时间码 03:00:00。
  - 播放：从 00:00:04 播放至 03:00:00 用时 180s，播放按钮回到「播放」，编辑器保持挂载；`performance.memory.usedJSHeapSize` 57.5→48.48MB（采样区间 47.96–57.5MB；启动后稳定在约 48MB，无增长）；PerformanceObserver `longtask` 1 个（启动阶段 85ms），播放期间 0 个；页面 error / unhandledrejection / `console.error` 均为 0。
  - 测量限制：生成视频为合成测试图，不是真实拍摄素材；无音轨；页面内 `button.click()` 启动播放，不是真实指针设备输入；未采集逐帧掉帧率。一次性验收项目 `mxblauhq7g49tt` 保留，待用户决定是否删除。
- 2026-12-06 长时播放与远程源缓存介质补验（外部可见 Chrome 158；HEAD `df5906af`；未修改业务代码）：
  - 长时播放 180s（一次性夹具 `mmxbgs7ni9ga8q` 的「验收-180s单片段」，单图片片段，时间线总计 03:00:00）：从 00:00:00 播放至 03:00:00 用时 180s，播放按钮回到「播放」，编辑器保持挂载；`performance.memory.usedJSHeapSize` 50.02→45.74MB（采样区间 44.91–50.02MB，无单调增长），PerformanceObserver `longtask` 0 个，页面 error / unhandledrejection / `console.error` 均为 0。
  - 长时播放视频（夹具 `mmxbhs39g8jwqn`，该夹具在 2026-12-06 文档变化用例中新增过 1 个素材，本轮时间码总计 01:05:20）：播放前点击主控「静音」关闭输出；从约 00:00:03 播放至 01:05:20 用时 66s，播放按钮回到「播放」；堆 56.67→49.21MB（采样区间 48.93–56.67MB）；播放启动阶段观测到 2 个长任务（102ms、74ms），之后至结束 0 个；无错误。静音只关闭输出，不构成真实听感/爆音验收。
  - 测量限制：180s 轮为单图片片段，未覆盖 180s 连续视频解码；视频轮时长为 01:05:20。两轮均由页面内 `button.click()` 启动播放，不是真实指针设备输入；未采集逐帧掉帧率，稳定性证据为时间码实时推进、堆无单调增长与播放启动后 0 长任务。
  - Cache Storage 介质（待确认事项第 1 条）：Chrome 158 中 `noxrea-timeline-source-v1` 在整页刷新后保留 9 个条目（4 视频 / 2 音频 / 3 图片，字节 12,635–7,333,632）；刷新后重新打开编辑器，探针记录 `Cache.match` 1 次、`Cache.put` 1 次（LRU 时间戳刷新），期间无媒体网络请求（仅 `/api/files/upload-limits`），说明缓存字节跨页面会话复用，编辑器未重新拉取已缓存源。未验证 Firefox/Safari、配额不足时的淘汰与写入失败降级、真实签名 URL 过期；待确认事项第 1 条保留跨浏览器与淘汰口径。
- 2026-12-06 验收 20 补验：旧源/旧尺寸/旧版本帧与关闭编辑器后的堆基线（同一一次性视频夹具 `mmxbhs39g8jwqn`；外部可见 Chrome；HEAD `aae45c4a`，未修改业务代码）：
  - 旧源/旧版本：1.5s 图像层可见时轮询到 settle 预滚在飞（`preRollAbort=true`）后点击「隐藏 视频轨 2」。`documentGeneration` 1→2、`preview.preRoll.cancel` +1、`preview.sessionChange` +2；该代际后仅上屏两个视频层，未出现图像源帧，`stalePresents=[]`；恢复轨道后 `documentGeneration` 3、图像层恢复。文档变化取消 settle 预滚，不残留旧源/旧版本帧。
  - 旧尺寸：52s 预滚在飞（约 165ms）时将 DPR 1→1.25。`compositor.resize` 与随后 `redraw` 均观察到 `preRollAbort=true`，`preview.preRoll.cancel` +1、`preview.sessionChange` +1；redraw 后首个 exact 为 646×1149（位图 646×1148），无旧 517×919 尺寸帧上屏。CSS 视口 resize 517×919→427×759 的 redraw 后也仅上屏 427×759，但该轮 redraw 时预滚已结束（cancel 增量 0），在飞取消由 DPR 轮覆盖。redraw 时按同一逻辑 descriptor 重绘保留的旧位图是 2026-12-05 resize 闪空修复的无空白过渡，随后被新尺寸帧替换，不计为残留。
  - 堆基线（强制 GC `HeapProfiler.collectGarbage` ×3，间隔 350ms；读取 teardown 后删除脚本持有的引擎全局引用再测量，排除观测脚本自身保留引擎/DOM）：关闭后 `engine.disposed=true`、`pool.worker=false`、`pool.pending/sources/bySource=0`、`sourceStore.entries=0`、scheduler retained/active/pending 均 false、对话框卸载；worker 目标 4→1，此后各轮保持 1。首次新加载基线 `usedSize` 19.03MB / backing 18.94MB / Nodes 385 / attached DOM 208；打开并加载 52 帧（worker 内 `ring.bytes` 98.8MB）后 25.98MB / 24.25MB / Nodes 1099 / worker 4；关闭后 23.20MB / 21.79MB / Nodes 411 / DOM 234 / worker 1。多轮开关的 closed 增量为 +1.12MB、+1.10MB、+0.40MB；另 5 轮纯开关为 +0.20 / +0.43 / +0.13 / +0.06 / +0.05MB，backing、Nodes、Listeners、Documents 全持平；空置 40s 对照 usedSize +0.02MB、DOM/Nodes 无变化。关闭后 attached DOM 的 +26 个节点经签名 diff 为节点选中后的工具栏（含 2 个 secondary 按钮、信息图标及路径）和 8 个 Next dev chunk script 标签，不是编辑器 DOM 残留；多轮 Nodes 稳定 411。JS 堆未精确回到「从未打开编辑器」的新加载基线：首次关闭 +4.16MB，推断含首次懒加载编辑器模块/编译代码的一次性常驻（页面首次打开后新增 8 个 dev chunk script 标签；未做堆快照归因），其后每轮小增量收敛到约 0.05MB/轮，backing/Nodes/Listeners 持平，无位图或 DOM 线性增长。缓存位图随 worker 终止释放已实测；首次关闭 +4.16MB 与后续收敛增量作为已知残余记录，不阻塞验收（用户 2026-12-06 确认，见下）。
  - 测量限制：dev 构建与外部可见 Chrome；尺寸变化由 `Emulation.setDeviceMetricsOverride` / DPR 模拟，非物理设备；worker 目标无 opener，`Runtime.evaluate` attach 超时，worker 内 ring 内存未直接采样，以 worker 终止、主线程 backing 回落与跨轮持平为证据；+4.16MB 残余未用堆快照归因。
  - 用户确认（2026-12-06）：验收 20 按本次补验通过；+4.16MB 一次性 JS 堆与收敛增量作为已知残余保留，不阻塞验收。本文其余未验证项不变，顶层仍为「已确认」，是否设为「已实现」待全部验收项完成后由用户确认。
- 2026-12-06 验收 10/20 收口补验（一次性隔离验收项目；外部可见 Chrome；HEAD `2912e629`，未修改业务代码）：
  - 验收 10（400 片段 / 180s 单片段）：新建 `mmxbgs7ni9ga8q`（400 图片片段 × 0.5s = 200s；180s 单图片片段），打开可见标签页。固定 1455×905 视口下，400 片段滚动 9 个位置挂载 164/201/220/221/220/221/220/201/164 个 clip，全部共享 clip 身份保留、仅边界增删，未全量重挂载；仅 62.5% / 75% 两个位置各出现 1 个约 50ms 长任务，无连续长任务。适配后全时间线可见，400 个 clip 均需挂载（一次性 244ms），随后 12 档滑杆细缩放（63↔65 px/s）挂载 61–63 个、身份全保留、0 长任务 0 DOM 变更；大跨度滑杆（115↔35 px/s）挂载 35/113 个、身份全保留，仅扩张时 62–74ms 一次性任务。播放时间码 00:00:00→00:01:15→00:02:21→暂停 00:03:00（约 3s 实时）。180s 单片段为 1 个 clip，24 px/s 下 1 封面 + 40 个胶片块；9 个滚动位置 41 个图片全部身份保留、0 变更 0 长任务；适配 7 px/s 为 13 块，跳至 63 px/s 为 64 块（保留 13），12 档细缩放 64 块全保留、0 长任务，大跨度 115↔35 px/s 无长任务；播放同样约 3s 实时推进。自然宽窗口（时间线 lane 2424px，未固定视口）压力轮：400 片段滚动挂载 303→400→303、身份保留，出现 52–72ms 孤立长任务；大跨度缩放出现 52–147ms 孤立任务，仍无连续长任务。
  - 验收 20（远距离 seek / 停止 / 文档变化取消预滚）：一次性视频夹具 `mmxbhs39g8jwqn`（schema 5，59.1s，19 片段），通过 React fiber 只读暴露引擎用于观测，未改源码。① `engine.seek(30)` 后约 152ms 预滚在飞（`preRollAbort=true`），此时 `engine.seek(55)`：cancel 调用看到 `preRollAbort=true`，`engine.seek` +2、`preview.preRoll.cancel` +1，最终时间 55、无在途。② 标尺点击 12s 后预滚在飞约 206ms，点击标尺 55s（beginScrub/endScrub 路径）：cancel 看到 `preRollAbort=true`，`preview.preRoll.cancel` +1，最终时间 55。③ 预滚在飞约 192ms 时 `engine.stop()`：`engine.stop` +1、`preview.preRoll.cancel` +1，时间保持 24、停止播放、无在途。④ 预滚在飞约 170ms 时点击编辑器「添加」素材（`setDocument`，structureKey 变化）：`engine.document` +1、`documentGeneration` 1→2、`preview.preRoll.cancel` +1，随后按新文档重新预滚（ring 34→52 帧），无在途。⑤ 复验播放：预滚在飞约 179ms 时点击播放，`engine.play` +1、`preview.preRoll.cancel` +1，播放 50→50.72s 上屏 22 个播放帧。各场景触发取消的那次 `cancelPreRoll` 调用均观察到在途 `preRollAbort=true`，与 `preview.preRoll.cancel` 增量一一对应。
  - 后续补验：验收 20 的「不残留旧源/旧尺寸/旧版本帧」与关闭编辑器后的堆基线已于 2026-12-06 补验，见当前状态首条；旧源/旧版本与旧尺寸帧均未残留，缓存位图随 worker 终止释放，但页面 JS 堆未精确回到新加载基线（首次关闭 +4.16MB，后续收敛），用户已于 2026-12-06 确认按本次补验通过。验收 10 的滚动位置由脚本设置 `scrollLeft`、滑杆缩放由 CDP 真实鼠标点击、细档由页面内合成 KeyboardEvent 驱动，不是真实滚轮/触控板输入；50ms/244ms/147ms 均为一次性或孤立长任务，不是连续长任务。
  - 一次性验收夹具 `mmxbgs7ni9ga8q`、`mmxbhs39g8jwqn` 保留待用户决定是否删除；`mmxbhs39g8jwqn` 在文档变化用例中新增了 1 个素材。未改动用户既有项目。本文顶层仍为「已确认」，是否设为「已实现」由用户确认。
- 2026-12-06 第一阶段后退预填 Spec `specs/canvas/timeline/timeline-backward-prefill.md` 由用户确认（状态「已确认」）：方向预填、块滚动与播放头帧缓存容量参数纳入实施依据；本 Spec 第 4 节第 8 条、第 7 节第 1 条、验收 20 与决策 11/14 已同步。实现尚未开始；完成后按该 Spec 验收，全部通过且代码提交后才能设为「已实现」。
- 2026-12-06 验收 4 方向反转路径优化（用户决定「保留 50ms 并优化」，不调整阈值；工作区未提交）：
  - 根因（按实测影响排序）：1）pointerdown 时 `sessionActive`、`dragSessionActive`、`setPlayheadState` 三处 React 状态更新引发整树重渲染（实测 66–107ms 长任务），首个 scrub 请求被主线程阻塞；2）标尺层 pointermove 的 rAF 合并与调度器 rAF 节拍重复排队，增加一段无收益延迟；3）调度器空闲时仍等下一次 rAF 才解码；4）`PlaybackEngine.beginScrub` 先 `await toTargetsAt` 再进入调度器，首个 pointermove 先到时 `scrubToken` 已递增，续体检查失败，调度器从未进入拖动会话，后续 `updateScrub` 全部被忽略（该竞态在移除标尺 rAF 合并后暴露）。
  - 修复：拖动会话标志改为 ref（`dragSessionActiveRef` / `sessionActiveRef`），不参与渲染；`beginSeek` 只更新播放头 DOM，不在按下时提交 `playheadState`；标尺直接派发预览，删除重复 rAF 合并，由调度器 latest-wins 合并；`PreviewScheduler.beginScrub` 同步建立会话并接受可选初始目标，`PlaybackEngine.beginScrub` 先同步 `scheduler.beginScrub()`，目标构建完成后仅在期间没有新指针位置时补首个目标；调度器空闲（无 running/active/pending）或方向反转时立即以最新目标入队，忙时仍由节拍器合并；方向反转按 ≥2 个项目帧判定，中止在途旧方向 scrub 并立即入队最新目标，同方向保留 allowStale；解码输出限制为预览 backing 尺寸（`contain`、不放大，实测 73×41），回退环按预览输出尺寸记账。
  - 回归测试：`preview-scheduler.test.ts` 新增「把预览输出上限传给解码请求」「空闲时立即解码最新目标，不等 rAF 节拍」「无初始目标的 beginScrub 直接接受后续 update」；`playback-engine.test.ts` 新增「首个 move 早于 beginScrub 目标完成时仍进入拖动并解码最新位置」；`TimelineTracks.test.tsx` 更新取消/保留轻预览用例为同步派发口径。timeline Vitest 58 文件 / 738 用例通过；`npx tsc --noEmit` 通过；变更文件 ESLint 通过。
  - 浏览器复测（Test 项目 `mtxij9lscl5m0a` / 时间线 `l-ktc8LY0TesUhF`，可见预览页，HEAD `602756a5` + 工作区改动；合成 PointerEvent，5s↔6s、200px/s、20 次往返共 40 个方向段，每段 8 次 15ms 步进；首个朝新方向的帧定义为段起点沿新方向越过 0.05s 的首个上屏帧）：两轮 p50 17.2ms / 17.1ms、p95 29.2ms / 23.9ms、max 39.0ms / 33.4ms；40/40 段均有上屏、0 段超过 50ms；含预热上屏 241 / 242 帧，松手最终 exact 落 5s。验收 4 达成。测量限制：合成指针事件，不是真实指针设备 CPU 数据；预热阶段另有 25 个 scrub 请求不计入 40 段统计。另观察到一次重载后约 1.4s 无上屏的停顿，未再复现、未归因，作为残余风险记录。
- 2026-12-06 验收收口验证（Test 项目 `mtxij9lscl5m0a` / 时间线 `l-ktc8LY0TesUhF`，可见预览页，HEAD `602756a5`，未修改业务代码；以下均为合成指针/键盘事件，不是真实指针设备 CPU 数据）：
  - 验收 4（同源热拖动）：5s 附近、200px/s、20 次往返（40 个方向段）全部有上屏；首个朝新方向的帧 p50 49.8ms / p95 71.5ms / max 93.8ms。2026-12-06 用户确认按「首个朝新方向的帧」判定，因此 50ms 阈值下验收 4 **未达成**；首个任意 scrub 帧 p50 11.6ms / p95 48.4ms 仅作参考。逐段数据显示 37/40 段首帧是 allowStale 的旧方向帧，新方向帧在其后 p50 37.8ms / p95 58ms 才到（仅 3 段首帧即新方向），与单飞等待在飞旧目标完成后再处理最新目标的行为一致。测得 0 个 anchor、ring 命中累计 217、松手最终 exact 落 5s；页面累计 `preview.stalePresent` 193（含预热拖动）。同日用户决定保留 50ms 并优化方向反转路径，复测已达成，见上条。
  - 验收 20（缓存边界与生命周期）：`session-worker` 的 `resolveFrame` 在 `fillBackward` / `seekToTime` 之前直接返回 ring 命中，命中不重新解码；`rewind-ring.test.ts` 覆盖 30 帧 / 64 MiB 预算、按焦点距离淘汰、引用计数延迟关闭。浏览器：33s 双视频预滚在飞时 pointerdown，`preview.preRoll.cancel` +2、帧数冻结；页面隐藏（页面内覆盖 `visibilityState` 并派发事件）时 +2、帧数冻结，恢复可见后预滚重新发起；播放时 +2，播放期间无预滚帧增长。关闭编辑器后 `engine.disposed=true`、`pool.disposed=true` / `worker=null` / `pending=sources=bySource=0`、`anchorStore` 0 帧 / 0 B、`sourceStore` entries/inFlight/pins 0、预滚关闭、编辑器卸载；`performance.memory.usedJSHeapSize` 未回落（91.5→94.1MB，GC 时机不可控），位图释放是结构性证据而非实测内存基线。远距离 seek / 停止 / 文档变化取消预滚本轮仅代码核对（`seek` / `stop` / `setDocument` 均调用 `cancelPreRoll`，`setDocument` 另调 `scheduler.invalidate` + `pool.cancelSession`），未在浏览器逐项触发；旧源 / 旧尺寸 / 旧版本帧未单独构造验证。（2026-12-06 已补验远距离 seek / 停止 / 文档变化取消，见当前状态首条；旧源/尺寸/版本帧与关闭后堆基线已于同日补验，见首条，堆基线残余已记录，用户已于 2026-12-06 确认验收 20 按补验通过。）
  - 验收 8（远程源）：`session-worker` 无 `resolveMediaUrlWithRetry` 调用，只对主线程传入的绝对 `source.url` 执行 fetch；主线程 `UrlSourceRegistry` 在 signed 地址失败时重新签发一次。`SourceStore` 命中已有 blob 后不再解析/拉取（单测「fetches once and reuses the stable blob」「reuses a cached blob without fetching」），因此已缓存源不受签名过期影响；真实等待签名 URL 过期仍未测试（TTL 3600s）。
  - 验收 12（走查）：预热后跨源拖动 10.5↔13s（`video:1`↔`video:3`）正向 18 个 scrub 帧、首帧 118ms、336ms 切换源且后续约 20–40ms 跟随，反向 9 个 scrub 帧、首帧 87ms、松手 150ms 精确。冷跨源首次拖动 409ms 仅 1 个 scrub 帧，松手约 0.7s 后才上屏 stale 帧、约 0.7s anchor / 1.2s exact，冷源首次 seek 停顿明显。31–32.7s 双视频重叠播放 1.5s：51 个 playback 帧全部 `layers=2`，`AudioScheduler.activeClipIds` 2 个事件（`[trackId, clipId]` 编码）、`audio.bufferScheduled` +92；真实听感未验证。Escape 取消拖动：engine/scheduler `scrubbing=false`、无新增 exact、编辑器保持打开、播放头停在 11.5s、取消后无新 scrub 上屏。首次无 anchor、采样中拖动、纯图片、明暗主题引用 2026-12-05 结果，本轮未重复。
  - 验收 10（400 片段）：隔离验收项目 `mx9v7fosnztfel` 已不可访问（打开跳转 `/project`，项目列表无此项），本轮无法重跑；2026-12-05 的 400 片段功能级证据保留，但可见标签页性能仍未验证。未擅自新建或修改项目；是否重建验收项目由用户决定。
  - 冷 seek 观测（非独立验收项）：48s 单层约 1.18s、30s 双层约 2.5s、33s 双层 3.79s、31s 双层 3.38s 才出现 exact；这是冷跨源拖动停顿的直接原因，也是后续优化候选。本文未给 cold seek 阈值。
- 2026-12-06 修复按住 ←/→ 时画面冻结（验收 19，用户实测“一直按画面不动，松手后才变化，单次点击正常”）：
  - 根因：`PreviewScheduler.drain` 对 step exact 任务使用 `stepDeferred` 门控，已完成帧与最新目标相差超过 2 个项目帧时只写缓存、不上屏。连续步进只保留一个在途请求，当解码延迟大于约 2 个按键间隔（实测单步约 85–109ms，按键重复约 30ms）时，每个完成帧都落后最新目标 3 帧以上，全部被丢弃；按住期间画面停在起点，松手后最新 pending 帧才上屏。该问题与取消 scrub anchor 无关，2026-12-05 走查位置因 ring 命中、单步约 33ms 未暴露。
  - 修复：`stepSeek` 仍按 2 个项目帧 / 200ms 分组连续步进且不 abort 在途 exact；`drain` 完成当前序列内的 step exact 即按请求顺序上屏（即使最新目标已前进），随后只解码最新目标；删除 `stepTargetCurrent` 与 `preview.stepDeferred` 统计。步骤序列内上屏顺序按请求顺序单调，不产生反向跳帧；step 仍不启用 anchor。
  - 回归测试：`preview-scheduler.test.ts` 的窗口外用例改为「迟到的步进帧仍上屏，按住方向键时画面持续移动」，断言帧 20（最新目标 17）先上屏、随后帧 17 上屏；timeline Vitest 58 文件 / 731 用例通过，`npx tsc --noEmit` 与变更文件 ESLint 通过。
  - 浏览器复现与复验（Test 项目时间线 `l-ktc8LY0TesUhF`，合成 KeyboardEvent，约 30Hz）：将 exact acquire 人为延迟 120ms 以模拟解码慢于按键重复——修复前按住 → 30 次，按住期间 `preview.present.exact` 0、`preview.stepDeferred` 5，松手后仅 1 帧上屏到最终目标；修复后同条件按住期间上屏 6 帧（0.033→0.767s），松手后最终帧 1.0s 上屏。正常路径按住 → 30 次上屏 30 帧、时间 1→2s；按住 ← 30 次按住期间上屏 28 帧、目标序列单调递减（0 次反向），时间 2→1s；单次点按 ←/→ 各约 85–109ms 精确上屏；后退拖动 11 个 scrub 帧均包含目标时间、anchor 0、松手 exact 落在 0.6s。当前页面无本次新增错误。
  - 用户实测（2026-12-06）：确认按键冻结已解决（“没有问题了”）。Agent 未直接操作真实键盘重复与用户项目；120ms 延迟为页面内临时 instrumentation，仅用于复现，不进入源码。
- 2026-12-06 按用户要求取消 scrub 近似（试验：ring 近似与 scrub anchor 均已取消，待用户手感确认）：
  - `RewindFrameRing.find` 改为只接受包含目标时间的帧，移除 `allowApproximate`、`maxDistance` 与 `RewindHit.exact`；`session-worker` 的 scrub 与 exact 使用同一精确命中规则，scrub 未命中直接 re-seek。
  - 用户实测反馈“仍有回退”；浏览器走查确认剩余回退来自 scrub anchor：目标 7.2s 先上屏 anchor 7.0s，再上屏 scrub 7.1667s。据此 `preview-scheduler.ts` 的 `armAnchorFallback` 仅对 exact 生效，`presentAnchor` 不再处理 scrub；scrub 期间保持当前画面直到 scrub 帧到达；exact settle / seek 的 anchor 仍按质量门控。回归测试新增「连续拖动时不用 anchor 补位，等待 scrub 帧」。
  - 验证：`preview-scheduler.test.ts` 16/16、`rewind-ring.test.ts` 7/7 通过；`npx tsc --noEmit -p tsconfig.json` 通过；变更文件 ESLint 通过。
  - 浏览器复验（2026-12-06，Test 项目时间线 `l-ktc8LY0TesUhF`，合成指针拖动）：10s→2s 后退拖动 17 个 scrub 上屏帧均包含目标时间，`preview.anchorPresent` 0、更早近似帧 0、`frame.path.seek` 17；7.2s→6.9s 受控拖动 7 个 scrub 上屏帧均包含目标（最大差 1 帧），`frame.path.ring` 1、`seek` 5、anchor 0。等用户实测手感后再决定整项保留或回退。
- 2026-12-05 已按用户确认参数实现按住 ←/→ 的后退卡顿根因方案（第 4 节第 8 条、验收 19–20、已确认决策 11；原先的 scrub 会话草案已被替代，不再保留）：
  - 缓存与 Worker：`rewind-ring.ts` 记录每源播放头焦点并按距焦点距离淘汰；`session-worker.ts` 在反向未命中且有顺序 iterator 时从 `max(0, target−0.5s)` 有界回填并逐帧写入缓存，新增独立临时 `CanvasSink` 的 `prefetch-window`（同一输出几何、独立取消信号/代际、每帧检查取消、不占用交互 iterator）；预滚与交互共享 64 MiB + 30 帧预算；exact/scrub 请求写入缓存，播放、anchor、thumbnail、导出与胶片条请求显式 `none`。
  - 调度与引擎：`preview-scheduler.ts` 的 `stepSeek` 把 2 个项目帧 / 200ms 内的连续步进合并为同一 exact 序列，不中止在途 exact，窗口内完成的 exact 允许上屏，超出最新目标 2 帧的完成帧记录 `preview.stepDeferred` 且不上屏（2026-12-06 修正：不再按窗口丢弃上屏，见当前状态首条），步进不启用 anchor；`playback-engine.ts` 新增 `step` 与 150ms 防抖预滚（只做 `[s−0.5s, s]`、每源 1 个、全局并发 2），在播放、seek、指针拖动、停止、文档变化、页面隐藏与关闭时取消；`TimelineEditor.tsx` 的 ←/→ 走 `stepSeek`，Shift/J/L 保持普通 seek。
  - 自动化验证：timeline Vitest 58 文件 / 731 用例通过；`npx tsc --noEmit -p tsconfig.json` 通过；变更文件 ESLint 通过。
  - 浏览器走查（2026-12-05，本机 53.5s 文档，2 视频轨 + 1 音频轨）：暂停在 3s 后模拟按住 ← 2s（60 次、约 30Hz），`engine.step` 60、`preview.present.exact` 60、`frame.path.ring` 55 + `fill` 4 + `current` 1、`preview.stepContinue` 59，`preview.present.scrub` 不增加，结束帧 90→30 与播放头一致；按住 → 60 次同样 60 次精确上屏（current 11 / next 40 / ring 9）。跳到 +5s 未缓存区域后立即按住 ← 60 次：59 次精确上屏（fill 5 / ring 53 / current 1），1 次因与在途 seek 竞争取消，结束帧 282→222。单次点按 ← 后退 1 帧并在约 93ms 内精确上屏（10ms 轮询粒度），anchor 近似 0 次。定位或暂停稳定 150ms 后预滚每源触发 1 次（约 13 帧）；在防抖窗口内开始播放时预滚请求为 0，暂停后再次触发；关闭编辑器输出 dispose 统计，控制台无时间线相关错误。
  - 未覆盖：缓存字节/帧上限淘汰、页面隐藏与文档变化取消由单测覆盖，未在浏览器逐帧验证；长时间连续按住、多轨重叠与真实内存回落未单独统计；当时本文顶层仍为草稿。
- 2026-12-05 用户确认并实现精确定位近似帧质量门控（第 4 节第 4 条、验收 18、已确认决策 10）：
  - `PreviewScheduler` 记录最近一次上屏的目标帧号与逐层实际源时间；`presentAnchor` 对 exact settle / seek 判定：目标与已上屏帧相差 ≤1 帧、或任一图层 anchor 不严格更近时不绘制，记录 `preview.anchorSkipped`；拖动 scrub anchor 与无当前画面路径不变；目标更远且逐层 anchor 严格更近时仍按 20ms 上屏。（dragging scrub anchor 已于 2026-12-06 取消，见当前状态首条。）
  - 回归测试：`preview-scheduler.test.ts` 新增「精确定位与当前画面相差一帧时不使用 anchor 近似」「目标更远时 anchor 必须逐层严格更近才上屏」，并调整拖动 settle 用例的 anchor 为该目标更近的帧；timeline Vitest 58 文件 / 721 用例通过，`tsc --noEmit` 与变更文件 ESLint 通过。
  - 浏览器复验（本机 53.5s 文档，35.5s 视频源，人工将 exact acquire 延迟 80ms 以稳定触发 20ms fallback）：暂停态按 ←（35.5→35.4667）时 `preview.anchorSkipped` +1、`preview.anchorPresent` 不变，上屏序列只有帧 1064 的 exact（无 anchor）；大跨度 35.4667→40 时 `preview.anchorPresent` +1，先上屏帧 1200 的 anchor，exact 随后覆盖；控制台无本次新增错误。正常网络下的 exact 时延与可见窗口观感未单独统计；当时本文顶层仍为草稿。
- 2026-12-05 补充预览合成坐标与每层 contain 契约（第 6 节第 6–9 条、验收 15–16）：`RenderDescriptor` 使用画框逻辑坐标，每层 `targetRect = containRect(descriptor.width, descriptor.height, sourceRect.width, sourceRect.height)`；backend 禁止二次 contain 或铺满整框；预览/导出相对矩形一致。对应 `canvas-timeline-node.md` 10.31（已实现，2026-12-05；实现与走查状态见该节 10.31.3）。2026-12-05 已按 10.31 实现预览 descriptor 与后端 contain（已提交并推送 `dfdd16ae`）：`buildPreviewDescriptor` 构造每层 contain，Canvas2D 直接按 `targetRect` 绘制，WebGL2 按 `layerViewportRect` 映射；backend `resize()` 只重建 backing、不写 CSS。同日补浏览器走查与端到端导出对照（16:9 + 9:16、9:16 + 16:9、1:1/4:3/3:2/2.39:1、1/4 轨、1557×745/1024×768、DPR 2、明暗主题、WebGL2/强制 Canvas2D/Null 降级；1080p 成片 1920×1080、8.021s，9:16 图片/视频层内容宽 607–608px 且左右黑边，16:9 层铺满），逐项证据见 10.31.3 第 5 条，本节不复制。范围外发现：媒体引擎迁移后 `previewBackingSize` 仅被测试引用，生产 compositor 按原始 DPR 分配 backing，10.15.4.1.2 的 2560 长边/4,000,000 像素预算未接入；是否单独立项由用户确认。2026-12-05 补真实透明 PNG 走查：Canvas2D 的层内 alpha 合成正确；WebGL2 对半透明像素出现双重预乘（Worker 默认产出预乘位图，后端按直通 alpha 上传并以 `SRC_ALPHA` 再乘一次 alpha，实测中间绿通道 164，正确值 228），不透明/全透明像素不受影响。已按第 6 节第 10 条修复：Worker 位图创建显式 `premultiplyAlpha: "premultiply"`，WebGL2 改为预乘混合；新增后端回归测试，timeline 测试 58 文件 / 707 用例、`tsc --noEmit` 与 ESLint 通过；WebGL2 与 Canvas2D 复验一致（叠加中间绿通道 228），导出半透明 PNG 成片亦正确；修复已随 `6436f3be` 提交并推送。2026-12-05 用户验收通过，10.31 状态更新为「已实现」；详见 `canvas-timeline-node.md` 10.31.3。（2026-12-06 起每层几何扩展为基础矩形 + `transform`/`opacity`，见第 6 节第 6–8 条与 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §2；本条历史记录保留。）
- 2026-12-04 用户已明确要求放弃现有架构，不要缝补，而是对齐 OpenReel/OpenCut classic 的优点重构；本文件从旧“已确认”实现 Spec 重写为目标架构草稿。当时 Spec 状态为草稿：按项目规则，Agent 不得自行标记为“已确认”（2026-12-06 已由用户确认，见状态行与已确认决策 12）。
- 参考源码已放到本地只读目录并反复核对；OpenCut `main` 是重写空壳，实际参考对象是 `opencut-classic`。
- 已实现并接入主路径：SourceStore、MasterClock、MediaSessionPool、session-worker、胶片条 URL/Range 帧源、PreviewScheduler、AudioScheduler、PlaybackEngine、WebGL2/Canvas2D compositor。TimelineEditor 已完全使用 PlaybackEngine；旧 `playback/`、`preview/engine.ts`、`preview/image-cache.ts`、`preview/scrub-session.ts` 及对应旧测试已删除，不保留旧预览/音频实现。
- 播放：rAF 时钟 + 单飞视觉泵，落后只保留最新目标；同一时间点按底 → 顶合成全部可见视频轨，空图层清黑底。浏览器实测：点击播放后按钮进入“暂停”，时间从 00:00 连续推进到 00:01:13，连续截图画面不同，无控制台错误。
- 拖动：拖动期间不再每次 pointermove 写 React 状态，播放头 DOM 与时间标签由 `applyPlayheadUi` 直接更新；PreviewScheduler 以持续 rAF 节拍 + 项目帧去重发送 scrub 请求，松手执行 exact settle。浏览器 120 次 pointermove 快速来回拖动实测：rAF 间隔 p50 17ms / p95 22ms / max 67ms，长任务 3 个（57–71ms）；拖动中时间标签连续变化，松手定位 00:16:05。（2026-12-06 优化：标尺层不再做 pointermove rAF 合并，调度器空闲时立即解码最新目标，方向反转中止在途旧方向请求；见「当前状态」验收 4 方向反转路径优化条。）
- 音频：`AudioBufferSink` 流式读取、2 秒 lookahead / 500ms 补充、绝对时间整体排程，无逐块淡入淡出；pause/stop 使用 8ms ramp。解码块先经 `StreamingAudioResampler` 连续重采样到上下文采样率再排程（2026-12-06 爆音根因修复，见「当前状态」首条）。单测覆盖排程、块间连续、无逐块 gain 台阶、pause ramp、seek 重排与空音频失败路径（5/5）。用户已于 2026-12-06 复听确认爆音消失。
- 2026-12-04 按 `specs/canvas/timeline/timeline-audio-separation.md` 同步（已确认，2026-12-05 已实现并随 `ddfd49af` 提交）：第 5 节第 7/8/10/11/12 条补充 `sourceAudioEnabled` 筛选、dB 片段增益公式（上限 10）、`AudioFrameRef.kind` 取 `source.kind`，新增第 13 条轻量增益预览通道与验收 14。验证：预览投影与导出 `audioClips` 一致性、dB 增益/静音、分离片段单次投影由单测覆盖；真实导出与实机听感见 `specs/canvas/timeline/timeline-audio-separation.md`「当前状态」。
- 2026-12-04 音频事件投影修复（已实现，已随 `ddfd49af` 提交）：`playback-engine/types.ts` 的 `AudioFrameRef` 增加 `id` 与 `kind`；`playback-engine/document.ts` 的 `audioClips()` 改为遍历 `timelineLayout()`，音频轨片段全部进入投影，视频轨只接受 `isAudibleVideoSource()`，隐藏轨不排除，时间取 layout tick，增益/静音按 `track.volume * clip.volume`、`track.muted || clip.muted === true` 派生，事件 id 使用 `JSON.stringify([trackId, clipId])`；`playback-engine/playback-engine.ts` 的 `prepareAudio` 按 `clip.kind` 取源并保留事件 id。单测新增 `playback-engine-document.test.ts` 6 例（含预览/导出音频片段集合一致性）与 `playback-engine.test.ts` 的源种类用例。
- 2026-12-04 跨文件一致性修正：`canvas-timeline-node.md` 顶部状态不再声称媒体引擎 Spec 已由用户确认，改为按目标架构替代并注明该 Spec 为草稿；10.27 第 6 条的预览机制描述改为音频事件投影并引用本文第 5 节；10.27 第 10 条技术影响的 `preview/engine.ts` 更新为 `playback-engine/document.ts`；`model.ts` 的 `TimelineClipRef` 注释改为复合身份并注明解析器要求文档内 ID 唯一。
- 多轨合成：PreviewScheduler / PlaybackEngine / Editor sink 已按多图层实现，单测覆盖两层合成；当前文档两条视频轨没有重叠可见片段，浏览器未实测多轨叠加。
- 浏览器音频投影验证（2026-12-04，现有时间线文档：两视频轨均含 `hasAudio: true` 片段）：静音音频轨后播放仍观察到 `AudioBufferSourceNode.start` 调度（560 次）；仅保留视频轨 2 未静音并处于其有声视频片段时观察到 120 次；三轨全部静音后为 0 次；恢复三轨未静音后按钮状态正确，无本次新增控制台错误。真实听感（是否能听到视频轨声音、是否无爆音）未由 Agent 验证。
- 已验证（2026-12-04 本次修复后）：`npx tsc --noEmit -p tsconfig.json` 通过；变更文件 ESLint 通过；timeline 定向 Vitest 44 文件 / 610 用例通过；web 全量 Vitest 单 worker 293 文件 / 2687 用例通过。
- 胶片条已按方案 B 迁移：`editor/filmstrip-frame-source.ts` 在主线程解析 URL 与凭据，胶片专用 Worker 用 `UrlSource` 按 HTTP Range 读取，不预取整文件 Blob；播放/拖动门控会中止在途批次。2026-12-04 浏览器实测（预览页在后台时不触发 IntersectionObserver，走查时用可见性覆盖 + 测试用 IO 替身让片段进入可见态）：
  - 打开编辑器后胶片专用 Worker 与播放 Worker 分离；`describe` 返回 720×1280 后才解码；25 个 blob 缩略图 SHA-256 全部不同、字节数 805–2824，确认是逐帧采样而非重复封面。
  - 播放门控：200 px/s 几何下批次进行中点击播放，72ms 内胶片 Worker 收到 4 条 `cancel-requests`；播放 2.5s 内 decode 数不增；暂停后 75ms 恢复新批次。
  - 拖动门控：播放头拖动 1.6s，按下后 80ms 内收到 2 条 `cancel-requests`；拖动期间 decode 数不增；松手 214ms 后恢复。拖动期间时间标签连续变化。
  - 对同一签名 URL 手动发 `Range: bytes=0-99` 返回 206 / 100B，服务端支持区间请求；网络面板未单独归因胶片 Worker 的 Range 事务（播放 SourceStore 已整文件拉取，浏览器缓存使二者难以区分），冷缓存下 Range 流式的收益未实测。
- 图片导出已迁移到新引擎：`export/image-cache.ts` 只做位图 LRU，`export/image-source.ts` 用独立 `MediaSessionPool` + URL 直连 Worker 解码；主线程解析地址与凭据，Worker fetch 原图字节。旧 `WorkerHost`、`media-worker.ts`、`SequentialFrameChain`、`FrameCache`、`frame-service/media-id.ts` 及其测试已删除；anchor 帧生成能力已于 2026-12-05 补齐，见下。
- 导出图片浏览器实测（2026-12-04）：在含 2 个图片片段的 53s 时间线上确认导出 1080p，导出专用 session-worker 收到 3 条图片 decode（预检 144×256，绘制 608×1080 两次），返回 3 帧、0 错误，导出完成后收到 `dispose` 并结束；导出成功并提交输出节点。全程当前页面无 console 错误。
- 2026-12-05 按用户要求补齐媒体引擎未实现项（已随 `6dc19c2d` 提交并推送；按用户当时确认 Spec 仍为草稿）：
  - Worker 解码：新增 `sample-anchors`，使用独立 anchor `MediaSessionPool`/Worker 与低清 `CanvasSink`（150 帧上限、192px、≥0.5s 间距），保存实际帧时间；回退环改为整个 Worker 共享（30 帧 / 64 MiB scrub 预算），按 `mediaId|version` 隔离，只存 scrub 完整帧，exact 仅接受精确区间命中、scrub 允许回退 2s（该 2s scrub 近似已于 2026-12-06 按用户要求取消，见当前状态首条），命中持有引用计数，克隆完成前被淘汰只标记退役、释放后再关闭位图。
  - 主线程：`AnchorStore` 以 MemoryGovernor anchor 48 MiB 记账；`PreviewScheduler` 对 scrub/seek/exact settle 启用 20ms anchor fallback（scrub 允许在飞旧目标，exact/seek 要求最新目标；全部图层均有 anchor 才上屏，精确帧后到覆盖；播放帧不启用；scrub anchor 已于 2026-12-06 取消，见当前状态首条）；SourceStore 接入 Cache Storage（`noxrea-timeline-source-v1`、12 条 / 512 MiB、URL 元数据 LRU、读取失败降级内存），增加加载前 pin 与播放头 ±10s pin（按 1s 播放头时间刷新，pin 超上限仍按 LRU 兜底）；共享 `MediaStats` 计数并仅在开发模式 pause/stop/dispose 输出。
  - 合成纹理键改为实际帧时间的毫秒量化，避免 60fps 相邻帧、anchor 与 exact 在 30fps tick 下撞键；纹理缓存 id 仍包含位图尺寸。
  - 顺带修复：`MemoryGovernor.enforce()` 曾被误返回新登记键而不是实际驱逐键；SourceStore pinned 条目可无限超过 `maxCachedBlobs`；Cache Storage 读取会因 LRU touch 失败而整体失败；anchor 迟到响应曾被记为 `frame.stale` 而非 `anchor.stale`。
  - 验证（2026-12-05）：timeline Vitest 52 文件 / 688 用例通过；`npx tsc --noEmit -p tsconfig.json` 通过；变更文件 ESLint 通过。浏览器实测 53s 时间线文档（2 视频轨 + 1 音频轨、8 片段）：`anchor.request` 2 / `anchor.frames` 48 / `memory.anchorBytes` 约 8.28 MB，`preview.anchorPresent` 3，`frame.path.ring` 3，Cache Storage 中 5 条源缓存，控制台无错误；验证后已关闭编辑器，未改动文档内容。
  - 未验证/未覆盖：播放帧不使用 anchor（按第 4 节仅覆盖拖动与 settle，属实现边界）；回退环 30 帧与 2s 近似阈值仍待用户实测确认（2s scrub 近似已于 2026-12-06 取消；50ms 验收阈值已于同日确认保留，见已确认决策 13）；Cache Storage 仍处待确认事项第 1 条；真实音频听感、长时间播放/400 片段内存、多轨重叠、明暗主题、冷缓存 Range 收益未复验。
- 2026-12-05 预览走查（用户授权，本机预览；现有 53s 文档：2 视频轨 + 1 音频轨、8 片段。上轨 2 图片 + 2 段 `24fe`，下轨 `24fe`/`905d` 各 1 段，音频轨含独立音频与视频原声投影）：
  - 首次无 anchor：打开 774ms 即开始拖动，此时 `anchor.frames=0`、anchor 采样尚未完成；41 个 preview scrub 目标只产生 1 个在飞解码请求，拖动期间无 anchor fallback、无崩溃；松手后采样恢复（后续累计 48 帧）。
  - 采样中拖动：打开 1601ms 捕获 anchor 采样在飞；pointerdown 后采样立即取消，拖动期间 `anchor.frames=0`，上屏 42 个 scrub 帧（iterate 25 / ring 17）；松手后重新采样到 24 帧，无错误。
  - 同源热拖动（32→36.5→32.8s，约 200px/s 往返）：22 个 scrub 帧（ring 17 / iterate 4 / current 1），ring 延迟 0–23ms；全部 scrub 帧 p50 6ms / p95 206ms / max 433ms；该轮 `preview.anchorPresent` 1 次。ring 命中满足当时口径下首个近似帧的时延目标，iterate 未命中会拉长后续帧（2026-12-06 口径已明确为首个朝新方向的帧）。
  - 锚点保持（40s、40.5s 各按住 400ms）：各触发 1 次 `preview.anchorPresent`，说明 20ms fallback 定时器与 AnchorStore 路径本身可用。
  - **验收 4 的目标未达成（已复现场景；20 次往返正式 p95 未跑；2026-12-06 已优化并复测达成，见「当前状态」验收 4 方向反转路径优化条）**：50s 冷区连续拖动 415ms（该源 anchor 已覆盖），23 个 preview scrub 目标只发 1 个在飞解码请求；该 cold seek 耗时 934ms，拖动期间 0 次 present；pointerdown 后 929ms 才上屏 stale scrub 帧、949ms 上屏最新目标 anchor、977ms 上屏 exact。根因：`PreviewScheduler.presentAnchor` 要求 `targetKey(job.target) === targetKey(this.latest)`；连续拖动中在飞 job 的目标始终落后于最新目标，20ms fallback 被该门控抑制，而规则 4.2 已允许 stale scrub 帧提交。与规则 4.4 及验收 4「首个近似帧 p95 ≤50ms」冲突。修复方案待用户确认（建议：scrub job 允许按自身目标 anchor 上屏，仍要求目标图层 anchor 齐全；或把 fallback 改为独立于在飞 job、直接服务最新目标），未改代码（2026-12-05 已按用户确认修复，见下条）。
  - 跨源拖动（12.5→10.5→13s，`24fe`↔`905d`）：只有 2 个 scrub 帧；`905d` 首次 seek 659ms，反向跨源目标未上屏；该轮 `905d` anchor 尚未采样完成，之后才达到 48 帧。冷跨源拖动仍受单飞解码与 anchor 未就绪共同限制，未再复测预热后的跨源往返。
  - 取消拖动（Escape）：engine/scheduler 的 scrubbing 均为 false；`preview.request.exact` 不增加、无额外 exact 上屏；编辑器保持打开；播放头停在最后一次轻预览位置（与 Tracks `onCancel` 注释的既定行为一致），无错误。
  - 播放：冷启动 102ms；从 2s 播放 5s 上屏 95 帧（前 2s 仅 6 帧，之后约 29fps），音频 443 个 buffer 排程、暂停 69 次 stopFade；紧接着第二次 4s 播放 123 帧全部上屏（约 30fps），`compositor.dedupe=5`，无错误。真实听感仍未验证。
  - 明暗主题：编辑器打开时 dark→light→dark，`html` class 与背景切换，编辑器不关闭、无错误。
  - 降级：强制 `getContext("webgl2")=null` 时 `compositor.kind=canvas2d` 且预览正常渲染（截图）；再禁用 2D 时 `kind=null`，编辑器正常打开、无崩溃与控制台错误。
  - 请求模型：多次拖动 `preview.request.scrub` 为 41/23/57 次，在飞 `frame.request.scrub` 始终为 1；anchor fallback 只读 AnchorStore，不产生第二路解码。倒退窗口内的 sink/iterator 复用仅由代码检查（`alignSink` 只在目标变化时重建），本次无法直接观测重建次数；2s/30 帧环对 1080p RGBA 仅约 8 帧，覆盖不保证。
  - 关闭释放：相对关闭前，Worker terminate +3、ImageBitmap.close +48、WebGL deleteTexture +40、AudioContext.close +1、blob URL revoke +13（新增 create 0），`engine.dispose` 1 次，anchor 内存归零；Cache Storage 保留 5 条源缓存（设计如此）；canvas 已卸载，无新增 console 错误。
  - 未覆盖：2 视频 + 2 音频同时发声、纯图片时间线、400 片段胶片条、签名 URL 过期、真实听感/爆音、多轨重叠、长时内存与 20 次往返正式 p95 统计（20 次往返 p95 已于 2026-12-06 补测达成，见验收 4 优化条）。当前文档没有可无修改复用的上述场景，走查未改用户文档（其中 2 视频 + 2 音频、纯图片、多轨重叠与长时内存已在 2026-12-05 补测，见下）。
- 2026-12-05 修复 anchor fallback 的 latest 门控（按用户确认“修复并补测”；已随 `90879eb8` 提交并推送）：
  - `PreviewScheduler.presentAnchor`：scrub job 在拖动期间允许按自身目标 anchor 上屏，不再要求 `job.target === latest`；`endScrub` 后仍由 exact settle 的 fallback 负责，exact/seek 继续只接受最新目标；任一层缺少 anchor 时仍不绘制。连续拖动不再因单飞冷 seek 未完成而完全无画面。
  - 回归测试：`preview-scheduler.test.ts` 将旧负例改为“连续拖动时在飞 scrub 的旧目标 anchor 允许先上屏”，新增“拖动结束后的旧 scrub anchor 不抢先上屏，由 exact settle 负责”；timeline Vitest 52 文件 / 689 用例通过，`tsc --noEmit` 与变更文件 ESLint 通过。
  - 浏览器复验（本机预览，现有 53s 文档）：50s 冷区拖动 438ms，19 个 preview scrub 请求、1 个在飞 scrub 解码；按下后 103ms 上屏旧目标 anchor（sourceTime 8），824.7ms stale scrub 帧、846.7ms 最新目标 anchor、1574.5ms exact；统计 `preview.anchorPresent` +2、`preview.present.scrub` +1、`preview.stalePresent` +1，无 console 错误。anchor 已进入 20ms fallback 路径，103ms 为包含 `beginScrub` 等待与 rAF 的绝对时间。
- 2026-12-05 验收补测（浏览器预览；新建隔离验收项目 `验收-媒体引擎-20261205`（`mx9v7fosnztfel`），未改动既有 Test 文档）：
  - 2 视频 + 2 音频：8s 文档（主轨 24fe→905d，覆盖轨图片，2 条独立音频轨）。1s 时 `visualAt` 返回 2 个视频图层；播放 2.6s 时 AudioContext `running`，4 个音频事件（2 条视频原声投影 + 2 条音频轨）均处于活跃集，`audio.bufferScheduled` 379、`audio.stopFade` 108、上屏 79 帧，无新增 console error。真实听感/爆音仍未验证。
  - 纯图片：12s、4 片段、0 音频事件；播放 2.2s 上屏 67 帧，跨片段拖动产生 scrub + exact 上屏，无错误。
  - 多轨重叠：双视频轨在 2–4s 重叠；3s 时 `visualAt` 返回 2 层，播放上屏 `layers=2`（源时间 3.375 / 1.375），无错误。
  - AudioContext suspended：接管 `resume()` 保持 suspended 时播放 1.2s，画面 36 帧、时间 1.204s（走墙钟，音频 0 次排程）；恢复后 1.2s 再上屏 37 帧、时间 2.418s，无跳时/冻结。
  - 远程源：播放 Worker 的 decode 消息携带 Blob（2.9MB），无 `url` 字段；SourceStore 命中 Cache Storage。签名 URL 真实过期未触发，缓存 Blob 优先路径由代码与消息形态验证。
  - 胶片条/长项目（上限调整前）：当时 `TIMELINE_MAX_CLIPS = 50`（上传按钮提示“片段数量已达上限（50）”），验收 10 的“400 片段”无法按当前模型构造；50 片段（当时上限）时间线缩放 12 次后 50 个 clip DOM 全部保留、无 long task；180s 单图片片段 67 个胶片缩略图，滚动/缩放后 67 个全部保留、无 long task。上限调整后的 400 片段复验见下条。
  - 长时播放：180s 单图片片段连续播放 64.4s，上屏 1923 帧，`usedJSHeapSize` 53.3MB → 55.6MB（暂停后 52.7MB），total 稳定约 63MB；未覆盖完整 180s。
  - 未完成/无法可信测量：20 次往返正式 p95（2026-12-06 已补测达成，见验收 4 优化条）、真实指针设备拖动 CPU、真实听感/爆音、真正等待签名 URL 过期（导出 MP4 图片/视频逐帧像素已由 10.31 端到端对照覆盖，见 `canvas-timeline-node.md` 10.31.3 第 5 条）；预览页在后台时 rAF/定时器被浏览器节流，未用合成计时结果冒充实时数据。
  - 发现的验收/模型冲突：验收 10“400 片段”与 `model.ts` 的 `TIMELINE_MAX_CLIPS = 50` 冲突。用户已就该冲突选择「提高上限」（2026-12-05），上限调整为 400，见下条。
- 2026-12-05 片段总数上限由 50 提高至 400（用户就验收 10 与 `TIMELINE_MAX_CLIPS = 50` 的冲突选择「提高上限」；代码已实现，已随 `6d0cdde3` 提交并推送）：
  - 代码：`model.ts` 的 `TIMELINE_MAX_CLIPS = 400`；`parseTimelineData` 与添加/分割/粘贴/上传/分离入口统一按 400 判定；`timeline.editError.clip-limit` 中英文案改为带 `{{limit}}` 插值，代码统一传常量，避免文案与常量二次漂移；相关测试改为引用 `TIMELINE_MAX_CLIPS`。
  - 浏览器验证（隔离项目 `验收-媒体引擎-20261205` / `mx9v7fosnztfel`，新增 400 图片片段节点「验收-400片段」，revision 14；单片段 0.5s、总长 200s）：节点卡显示 400 个片段；编辑器打开后上传按钮禁用并提示“片段数量已达上限（400）。”；水平虚拟化生效，滚动位置 0 / 50% / 末端时挂载 clip DOM 206 / 276 / 206 个（中段可见片段 62–337），未全量挂载 400 个；5 个滚动位置无 long task；第二次 fit + 12 次放大循环无 long task（第一次循环出现 375ms / 128ms 一次性长任务，疑为首次 fit/缩放与胶片渲染成本）；播放从 00:00:00 推进到约 01:24。
  - 测量限制：预览页处于后台，rAF/定时器被浏览器节流，使用 MessageChannel 计时与 rAF 补丁仅为功能证据，不构成可见标签页的真实性能数据；首次缩放的一次性长任务未归因，真实指针拖动 CPU 仍未测。
- 尚未验证：真实指针设备拖动 CPU、真实音频听感/爆音、签名 URL 真实过期（2026-12-06 已补验 180s 连续视频完整播放，见「当前状态」首条；导出 MP4 图片/视频逐帧像素已由 10.31 端到端对照覆盖）；验收 4 已按「首个朝新方向的帧」判定并保留 50ms 阈值，方向反转路径优化后两轮 p95 29.2ms / 23.9ms 达成（合成指针事件，见验收 4 优化条），真实指针设备 CPU 仍未测；400 片段已可构造并完成功能级浏览器复验，但当时验收项目不可访问，可见标签页真实性能未验证（2026-12-06 已重建项目并在可见标签页复验，见当前状态首条）；冷跨源首次拖动停顿仍是已知问题（验收 12 观测：冷跨源首次拖动 409ms 仅 1 个 scrub 帧），未见修复或阈值结论；关闭编辑器后的堆内存基线与文档变化取消预滚已于 2026-12-06 补验，见当前状态首条（堆基线的 JS 堆一次性/收敛残余与判定见该条）。
- 媒体引擎重构主体已随 `ea66b470` 提交，音频分离投影增量随 `ddfd49af` 提交；已推送至 origin/main，未部署。本文顶层已于 2026-12-06 由用户设为「已确认」。
