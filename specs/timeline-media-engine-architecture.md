# Timeline Media Engine Architecture（时间线媒体引擎架构重构）

状态：草稿（2026-12-04；2026-12-05 补充第 6 节预览合成坐标与每层 contain 契约）。用户已明确放弃在当前实现上继续缝补，要求对齐 OpenReel/OpenCut classic 的优点完整重构媒体引擎；当前文档只记录目标架构、边界和验收，不代表用户已确认具体取舍。确认不等同于数据库变更、生产部署、提交或推送授权。实现进度与验证结果见「当前状态」。

> 本文是时间线预览、轨道图、播放头拖动、视频/音频解码的顶层替代 Spec。旧 Spec 中与本文冲突的预览、拖动、解码、合成规则均被本文替代；不再保留旧实现兼容层。

## 目标

1. 放弃当前 `PlaybackController + WorkerHost + media-worker + TimelineAudioMixer` 的拼装式架构，按 OpenReel/OpenCut classic 的优点重建完整时间线媒体引擎。
2. 把远程素材转换成稳定的浏览器本地源，源解析、签名 URL 刷新、凭据、缓存淘汰只属于 SourceStore；播放、解码、音频调度都不直接感知远端地址。
3. 播放、拖动、暂停精确帧、胶片条、缩略图共享统一的源身份和帧生命周期，但由各自专门的调度器负责时序，不把所有行为塞进一个类。
4. 快速来回拖动播放头时不重开解码管线、不打断在飞有效帧、不因 stale/anchor 造成请求风暴；画面持续跟随播放头，松手后落到精确帧。
5. 播放启动不因 `AudioContext` 未恢复而冻结；音频使用绝对时间排程、lookahead、增益渐变和 session 失效，不出现硬切爆音。
6. compositor 只在帧或描述符变化时渲染，不重建 canvas backing buffer；WebGL2 为主，Canvas2D/Null 为降级。
7. 面向公网多用户规模与部署中立：不以 NAS 单机或本地文件系统为设计前提；所有缓存有上限、可释放、可观测。

## 非目标

1. 不改变时间线文档核心 schema：素材仍以受管存储 key 标识，片段仍引用素材箱中的源，持久化仍写入画布 `canvasData`。
2. 不新增服务端逐 scrub 抽帧、视频代理或 frame sprite 路由。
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

1. [clock.ts](src/features/canvas/timeline/playback/clock.ts:51) 优先使用 `AudioContext.currentTime`，但 [TimelineEditor.tsx](src/features/canvas/timeline/editor/TimelineEditor.tsx:588) 的 `resume()` 未等待；suspended 时时钟冻结，画面停止更新。
2. [TimelineEditor.tsx](src/features/canvas/timeline/editor/TimelineEditor.tsx:768) 的 `draft.data` effect 会调用 `setDocument()`，而 [playback-controller.ts](src/features/canvas/timeline/playback/playback-controller.ts:72) 无条件停播；播放中草稿引用变化会终止播放。
3. [audio-mixer.ts](src/features/canvas/timeline/playback/audio-mixer.ts:33) 的 `MediaElementAudioSourceNode` 从未被赋值，WebAudio 图没有真正音频源；[audio-mixer.ts](src/features/canvas/timeline/playback/audio-mixer.ts:186) 每帧硬跳 `HTMLAudioElement.currentTime` 且无 ramp/crossfade。
4. [playback-controller.ts](src/features/canvas/timeline/playback/playback-controller.ts:211) 一次 pointer 更新可能同时发 `scrub` 和 `anchor` 两路请求；[document.ts](src/features/canvas/timeline/playback/document.ts:90) 的 `sourceAt` 忽略 quality 使 anchor 几乎恒可用。
5. [sequential-chain.ts](src/features/canvas/timeline/media-worker/sequential-chain.ts:45) 只服务单调向前 2s 窗口；倒退拖动必然 miss，[media-worker.ts](src/features/canvas/timeline/media-worker/media-worker.ts:218) 随即关闭 chain 并重建 sink/迭代器。
6. [worker-host.ts](src/features/canvas/timeline/media-worker/worker-host.ts:120) 的 generation 取消作废所有低 generation pending；快速来回拖动形成“取消 → 重建 → 再取消”。
7. [compositor.ts](src/features/canvas/timeline/compositor/compositor.ts:34) 与 [webgl2-backend.ts](src/features/canvas/timeline/compositor/backends/webgl2-backend.ts:107) 每帧 `resize()` 并写 `canvas.width/height`，重建 drawing buffer。
8. [media-worker.ts](src/features/canvas/timeline/media-worker/media-worker.ts:90) 打开源时无条件解析签名 URL 并串行做 6 步能力检查；首帧与源淘汰后重开延迟被放大。
9. [worker-host.ts](src/features/canvas/timeline/media-worker/worker-host.ts:180) 在取消请求仍可能先 `cache.put()` 后 `settle()` 提前返回，造成租约泄漏。

这些缺陷来自互相冲突的设计前提，不是孤立 Bug：继续补洞只会增加特殊判断，必须符合项目规则「禁止补丁式开发」。

## 架构总览

```text
TimelineUI / Ruler / Tracks
  │  pointer events, viewport ranges
  ▼
SourceStore
  │ logical src → stable Blob / Cache Storage / credential refresh
  ▼
MasterClock + PlaybackSession
  │ audio-resumed wall/audio clock, transport state
  ▼
MediaSessionPool (per source)
  │ persistent sink/iterator, current+next, forward window, bounded re-seek
  ▼
PreviewScheduler
  │ scrub/follow/exact settle, one request per frame, allowStale, anchor after 20ms
  ▼
FrameCaches
  │ thumbnail / anchor / scrub / exact, byte budgets, leases
  ▼
Compositor
  │ WebGL2 primary / Canvas2D / Null, descriptor dedupe, texture LRU
  ▼
Preview Canvas

AudioScheduler (parallel)
  AudioBufferSourceNode absolute-time schedule, lookahead, gain ramp, scrub silence/grains
```

## 业务规则

### 1. SourceStore：远程源本地化

1. 时间线和 Worker 只消费稳定 `MediaSourceRef`：`mediaId`、`src`、内容版本、Blob 句柄或 Cache Storage key；不得把临时签名 URL 当作身份。
2. 播放/拖动路径的签名 URL 解析、凭据、过期刷新和重试只由 SourceStore 负责；任何 Worker、AudioScheduler 都不直接调用 `resolveMediaUrlWithRetry`。派生/一次性路径是例外：胶片条由 `editor/filmstrip-frame-source.ts`、导出图片由 `export/image-source.ts` 在主线程解析绝对 URL 与凭据后交给各自专用 Worker；Worker 仍不解析地址、不调用文件访问描述接口，胶片条不把整文件读入内存，导出图片在 Worker 内 fetch 原图字节后解码。
3. 首次访问远端源时，SourceStore 拉取并写入有上限的 Cache Storage；播放/解码从 Blob 或稳定缓存读取。缓存 key 必须包含源身份和内容版本。
4. 近播放头素材 pin 住；离开窗口后按 LRU 淘汰。淘汰不得导致当前播放会话重开源。
5. 签名 URL 过期时 SourceStore 在后台刷新；已取得 Blob 的会话不中断。
6. 源文件不可达、解码能力不支持或缓存写入失败时，SourceStore 返回明确错误类型；上层显示不可用，不做无限重试。

### 2. MasterClock 与 PlaybackSession

1. `PlaybackSession` 是播放状态唯一所有者：stopped/playing/paused、当前时间、速率、播放 sessionId。
2. 主时钟在 `AudioContext.state === "running"` 时使用 `AudioContext.currentTime`，否则使用单调墙钟；`play()` 必须等待 `resume()` 完成或明确降级到墙钟后再开始。
3. 时钟切换、seek、pause、resume 必须重锚，不允许速率变化改变既有锚点。
4. `setDocument()` 只在文档身份真正变化时重建会话；草稿引用变化但媒体身份/时长/片段结构不变时保留播放状态。
5. 播放到 duration 时发 `end`，停掉音频排程和预取，但不销毁 SourceStore。

### 3. MediaSessionPool 与 Worker 解码

1. 每个媒体源最多一个持久解码会话，包含 input/track/sink/iterator、current/next frame、2s 顺序窗口和 generation。
2. Worker 不再为每次请求新建 `CanvasSink`；只有远跳、反向且超出有界回退窗口、尺寸变化或源失效时才 re-seek。
3. 顺序窗口内同向请求复用 iterator；目标帧落在 current/next 时直接命中。
4. 每个源独立 generation；会话边界失效时旧结果静默丢弃。pointer tick 不抬全局 generation，不取消所有源。
5.  backwards scrub 允许有限回退帧环（有上限），超过阈值再 re-seek；不得因为一次往回拖就关闭所有 chain。
6. Worker 返回帧前检查 sessionId；取消后晚到的位图必须在 Worker 或 Host 层关闭，不得泄漏租约。
7. 胶片条、导出图片、anchor、thumbnail、音频峰值与播放帧共享 `session-worker` 实现、源身份与帧生命周期契约，但使用独立 `MediaSessionPool`/Worker 实例、独立预算和独立取消信号，避免派生采样、导出与播放会话争用同一解码器；导出图片另有自己的位图 LRU，不与胶片条或预览共享缓存。
8. 播放或播放头拖动开始时，胶片条进入 suspended：抬升每个源的 batch epoch 并对在途批次 `AbortController.abort()`，`MediaSessionPool` 向 Worker 发送 `cancel-requests`；晚到帧按 epoch 丢弃；pending 请求、waiters 与缓存保留，恢复后按当前计划重新调度。导出冻结只阻断新工作，不取消在途批次、不释放缓存。
9. 胶片条使用 URL 直连源：主线程解析绝对 URL 与 `credentials`，胶片专用 Worker 用 `UrlSource(Request(url, init), { maxCacheSize: 16 MiB, parallelism: 2, getRetryDelay: 3 次后失败 })` 按 HTTP Range 流式读取；Worker 会话键为 `mediaId|version`，`version` 是本次运行内的解析代次，不是签名 URL。签名地址失效只对 signed 形态重新描述一次；stream/外部地址不重复描述。`CanvasSink` 按请求的缩略宽高（`fit: "fill"`）输出，Worker 返回位图，主线程编码 JPEG 并创建 blob URL。
10. 视频显示尺寸的业务规则与边界由 `canvas-timeline-node.md` 10.15.3.1「数据与适用范围」第 2–3 条定义，本文不重复。引擎实现为：优先读页面会话探测缓存；缺失时主线程向胶片专用 Worker 发 `describe`，由 Worker 打开或复用源会话并回报 `getDisplayWidth()/getDisplayHeight()`，随后同一会话解码缩略帧；每源一次挂载最多成功描述一次。描述失败才标记源不可用；等待期间取消订阅只丢弃结果，不写负缓存。
11. 导出图片使用独立 `MediaSessionPool`/Worker 与 URL 直连源：主线程解析绝对 URL 与 `credentials`（一次性任务首次解析强制重签发），Worker fetch 原图字节后 `createImageBitmap`，并按导出输出尺寸缩放。`ExportImageCache` 以 `src|宽x高` 为键做 4 张 / 256 MiB 的 LRU，按当前活动图片 pin，离开活动窗口立即 close；失败不写终态缓存，下一次请求允许重试。取消走 AbortSignal 与 `cancel-requests`，迟到位图关闭；导出结束 dispose 整个池。

### 4. PreviewScheduler：拖动与精确 settle

1. 每帧最多向 MediaSessionPool 发一个视觉请求；拖动中不得同时发 scrub 和 anchor。
2. 拖动中若已有在飞 scrub 请求，允许它完成并作为 stale 帧提交；最新目标只保留一个 pending 请求。
3. 精确帧目标匹配当前播放头时优先提交；迟到近似帧不得覆盖已有精确帧。
4. 20ms 内没有精确帧且 2s 内有 anchor 时，绘制 anchor；精确帧到达后覆盖。
5. 松手时按最终时间发起一次 exact settle；即使与最后轻预览时间相同也必须确认最终精确帧。
6. 播放期间按主时钟选帧，落后超过阈值时丢帧，不追帧队列。
7. 预取只允许 `current + next` 或 2s lookahead 窗口；每个播放 tick 不重复生成全量计划。

### 5. 音频事件投影与 AudioScheduler

1. 删除 `HTMLAudioElement` 双槽实现；音频统一由 `AudioBufferSourceNode` 或流式 chunk 排程。
2. 音频时钟与 MasterClock 共享同一 AudioContext；播放前 resume，排程使用绝对 `AudioContext.currentTime`。
3. 使用 `AudioBufferSink.buffers()` 流式读取，lookahead 2 秒、每 500ms 补充；缓冲区按绝对时间整体排程，迟到 buffer 按 offset 起播，连续迟到 5 个后从当前时钟重新起排。
4. seek/pause/end 时停止旧 source、递增 sessionId、disconnect 旧节点；旧异步解码结果不得播放。
5. 所有音量、静音、clip gain、track gain 经 GainNode；缓冲区边界保持连续，不做逐块淡入淡出；只有 pause/stop 使用约 8ms 的短 ramp 收尾，禁止硬切。
6. 拖动时默认静音；如实现 audible scrub，只播放带 envelope 的短音粒，不启动完整排程器。
7. 音频事件投影必须与画面可见性解耦：遍历 `timelineLayout()` 的轨道布局；音频轨片段全部进入投影（源为音频源或可提供音频的视频源）；视频轨只接受 `isAudibleVideoSource(source)` 且 `sourceAudioEnabled !== false` 的片段；图片、`hasAudio === false` 或 `channels === 0` 的视频源不得进入投影。音频投影不得引入画面可见性过滤；轨道/片段的音量、静音与隐藏轨参与混音的业务规则以 `canvas-timeline-node.md` §4 第 8 条、5.7、10.27.6、10.30 为准，本节只定义投影实现口径。
8. 音频事件的时间、增益与静音：`timelineStart = layout.startTick / TIMELINE_FPS`、`timelineEnd = layout.endTick / TIMELINE_FPS`、`sourceStart = clip.in`；片段 `volume` 为 dB，`gain = track.volume * 10^(clip.volume / 20)`，绝对增益上限 10（`+20 dB`），不得按 0–1 截断；`muted = track.muted || clip.muted === true`。预览与导出 `buildTimelineExportPlan` 使用同一布局口径，不得用 `clip.start + (clip.out - clip.in)` 自行推导。
9. 音频事件使用两级身份：事件 id 必须使用 `TimelineClipRef` 的片段身份（`trackId` + `clipId`）的无歧义字符串编码（如 `JSON.stringify([trackId, clipId])`），源身份为 `sourceId`；同一源被多个片段引用时共享解码 sink，但每个事件必须独立排程。不得用 `sourceId` 充当事件 id。
10. 音频事件必须携带源种类 `audio` / `video`，且取 `source.kind`，不得取轨道种类；音频轨上引用视频源的片段以 `video` 身份取源。SourceStore 按该种类取源，视频源不得以 `audio` 身份重复取用或缓存。
11. 预览音频投影与导出计划的片段筛选规则必须一致；筛选、时间或增益口径变化时，必须同时更新 `export/plan.ts` 与预览投影，或收敛为共享纯函数；禁止两处独立维护。
12. 回归测试至少覆盖：视频轨有声片段进入投影、`sourceAudioEnabled === false` 的视频轨片段排除、音频轨上的视频源片段以 `video` 身份进入、隐藏视频轨仍进入、隐藏视频轨的音频投影不触发视觉帧请求或图片解码、`hasAudio === false` 与图片排除、轨道/片段增益与静音组合、`+20 dB` 不被 0–1 截断、负 dB 不被当作静音、同一源分割成两段时事件 id 唯一且均可排程，并验证同一 `AudioBufferSink` 的并发迭代器互不干扰。
13. 片段内音量线拖动需要轻量增益预览通道：按事件 id（`trackId` + `clipId`）更新已排队事件与在途 `GainNode`（约 10ms ramp），并覆盖之后才进入 lookahead 的同一片段；不得用 `setDocument` 重建源或重启排程。该通道的业务交互、历史与取消语义由 `specs/timeline-audio-separation.md` §6 第 8 条定义，本节只要求引擎具备该能力。

### 6. Compositor

1. `render(descriptor)` 同 descriptor 必须短路； caller 不得通过 `force` 绕过去重。
2. canvas backing size 只在 CSS 尺寸或 DPR 真变化时写入；每帧调用 resize 但内部无变化则直接返回。
3. WebGL2 为主路径，Canvas2D/Null 为降级；纹理按源帧身份 + 尺寸复用，纹理缓存有界 LRU。
4. 输出合成只处理视频/图片、alpha、contain/cover、轨道顺序；静态层 contentHash 纹理复用为后续扩展点。
5. compositor 不读取像素回主线程；截图/诊断不得依赖 `preserveDrawingBuffer: false` 下的 `toDataURL()`。
6. **描述符坐标**：`RenderDescriptor.width/height` 是预览画框的逻辑尺寸（与合成宽高比一致），不是 backing 像素，也不是舞台尺寸；`sourceRect`/`targetRect` 使用该逻辑坐标系。backend 在 `resize()` 中按 DPR 把逻辑尺寸映射到 backing（10.15.4.1.2 的 2560 长边/4,000,000 像素预算为目标状态，接入状态见「当前状态」），并在绘制时对 `targetRect` 做同一比例映射；`resize()` 只更新 backing 与 viewport，不写 canvas CSS 尺寸，画布 CSS 几何由 node Spec 10.31 的预览视口负责；不得在 backend 内按 canvas CSS/舞台尺寸重新推导图层矩形。
7. **每层 contain**：调用方为每个可见视频/图片层计算 `targetRect = containRect(descriptor.width, descriptor.height, sourceRect.width, sourceRect.height)`；`sourceRect` 表示源裁剪，`targetRect` 是唯一目标几何。本期 `fit` 固定为 contain，不启用 cover；层内未覆盖区域保持透明。backend 必须严格按 `targetRect` 绘制：WebGL2 以 `targetRect` 映射 viewport，不得把纹理铺满整框；Canvas2D 直接 `drawImage` 到 `targetRect`，不得在目标矩形内二次 contain/letterbox；Null 跳过。最终黑底只在最底层可见，由 descriptor.background 清屏。本期 `sourceRect` 恒为完整位图；若未来引入源裁剪，两个后端必须同时按同一 `sourceRect` 采样/裁剪。
8. **预览/导出一致**：导出在输出画布上使用同一 contain 语义计算目标矩形；同一层目标矩形占画框的比例在预览与导出中一致。预览 backing、CSS 放大、DPR、画框逻辑尺寸变化只改变采样分辨率与绝对像素，不得改变相对几何或把某层拉伸。
9. **视口不属于 compositor**：预览舞台裁剪、画布 mount、传输条隔离由 `specs/canvas-timeline-node.md` 10.31 规定；compositor 只消费画框逻辑尺寸与 descriptor，不读取 DOM 尺寸、滚动位置或传输条布局。
10. **Alpha 表示**：`VideoLayer.bitmap` 统一为预乘 alpha 位图；Worker 创建位图必须显式 `premultiplyAlpha: "premultiply"`，不得依赖浏览器 `default` 行为。WebGL2 按预乘 alpha 混合：shader 输出 `vec4(texel.rgb * opacity, texel.a * opacity)`，混合因子为 `ONE, ONE_MINUS_SRC_ALPHA`，禁止再按直通 alpha 使用 `SRC_ALPHA`；Canvas2D 直接 `drawImage`；导出与预览使用同一 alpha 表示。

### 7. 内存与可观测性

1. 全局预算按设备内存分级且有绝对硬上限；thumbnail、anchor、scrub、exact、texture、audio buffer 分别记账。
2. 位图和 AudioBuffer 使用 lease；dispose 必须关闭所有位图、断开音频节点、终止 Worker、释放 blob URL。
3. 开发模式记录：源解析次数、cache hit/miss、每帧请求质量、stale/exact 提交、generation/session 失效、chain 重建次数、canvas resize 次数、音频软切次数。
4. 不上报用户媒体内容、URL 或逐帧性能明细。

## 技术影响

### 前端模块归属

新增模块仍在 `features/canvas/timeline` 内部，不新增跨 feature 公共 API：

- `source/`：SourceStore、缓存、凭据刷新、内容版本。
- `clock/`：MasterClock、PlaybackSession。
- `media-session/`：MediaSessionPool、per-source sink/iterator、Worker 协议。
- `playback-engine/`：PlaybackEngine、只读文档投影（视觉与音频事件）、会话编排。
- `preview/`：PreviewScheduler、scrub/anchor/exact settle。
- `audio/`：AudioScheduler、AudioBuffer 解码/缓存、gain envelope。
- `compositor/`：render descriptor、WebGL2/Canvas2D/Null backend、texture LRU。
- `editor/`：只保留 UI 和命令式播放头；不直接操作解码器或音频元素。

旧模块删除，不留兼容层：

- `playback/playback-controller.ts`、`playback/clock.ts`、`playback/audio-mixer.ts`、`playback/document.ts`（由新模块替代）。
- `media-worker/worker-host.ts`、`media-worker/media-worker.ts`、`media-worker/sequential-chain.ts`、`media-worker/protocol.ts`（由 MediaSessionPool/session-worker 重写；导出图片迁移后已无调用方）。
- `frame-service/frame-cache.ts`、`frame-service/media-id.ts`、`frame-service/export-image-cache.ts`；`frame-service/` 只保留 `types.ts`（身份/预算类型）、`frame-key.ts`、`memory-governor.ts`。导出图片缓存移至 `export/image-cache.ts`，Worker 帧源为 `export/image-source.ts`。
- 旧 `preview/engine.ts`、`preview/image-cache.ts` 及历史测试。

### 服务端与数据

1. 服务端继续保存原文件和现有图片派生图。
2. 不新增服务端抽帧、代理或转码路由。
3. 不新增数据库迁移；如后续需要 sidecar 引用，必须先另立 Spec 并确认。

## 异常与边界

1. WebGL2 不可用：Canvas2D；两者不可用：Null backend，不崩溃。
2. AudioContext suspended：墙钟播放并持续尝试恢复；恢复时重锚但不跳时间。
3. 签名 URL 过期：SourceStore 后台刷新；当前 Blob 会话不中断。
4. 源缓存写入失败：降级为内存 Blob；关闭编辑器释放。
5. Worker 崩溃：重建一次；同一源连续失败则本会话禁用后台采样，播放可手动重试。
6. 超长视频：anchor 和胶片条只采有限帧；所有列表按可视窗口。
7. 文档替换：旧 sessionId 失效，停止旧音频、释放旧帧/纹理；新文档建立新 mediaId 集合。
8. 页面隐藏：暂停后台采样和视频渲染；恢复后按当前播放头重建 descriptor。

## 验收标准

1. 播放启动：AudioContext suspended 时画面按墙钟前进；resume 后不跳时间、不冻结。
2. 播放稳定：60Hz 下 24/30fps 素材不重复提交同一源帧；主时钟偏差稳定在一个帧内。
3. 音频：播放/暂停/seek/拖动后无硬切爆音；master volume 与 mute 生效；未静音的视频轨片段与隐藏但未静音的视频轨片段均能发声；静音轨道/片段保持静音；图片和 `hasAudio === false` 的视频不产生音频事件。
4. 快速拖动：同一片段内 200px/s 往返 20 次，首个近似帧 p95 ≤50ms；精确帧最终上屏。
5. 请求模型：每帧最多一个 scrub/anchor 视觉请求；一次 pointer 更新不产生两路解码。
6. 倒退 seek：2s 窗口内往返不重建 sink/iterator；超窗 re-seek 不关闭其他源。
7. 渲染：canvas backing size 不变时不重新分配；同 descriptor 不重复 render。
8. 远程源：签名 URL 过期不影响已缓存源；Worker 不直接解析远端地址。
9. 内存：编辑器关闭后帧、纹理、音频节点、Worker、blob URL 全部释放。
10. 胶片条：400 片段、180s 单片段项目中滚动/缩放不全量重挂载，主线程无连续长任务。
11. 降级：WebGL2/Canvas2D/Null 均不崩溃；导出、快捷键、时间线数据模型无回归。
12. 走查：同源拖动、跨源拖动、2视频+2音频、纯图片、首次无 anchor、采样中拖动、取消拖动、明暗主题。
13. 音频投影一致性：同一文档下，预览投影产出的音频事件与导出计划 `audioClips` 的片段集合一致（忽略各自结构差异）；起点/终点按 layout tick 口径一致，增益按 `track.volume * 10^(clip.volume/20)`、静音按 `track.muted || clip.muted === true` 的派生口径一致；视频轨片段按 `sourceAudioEnabled !== false` 筛选；同一素材分割成两段后两段都能独立排程。
14. 音量线预览通道：拖动期间按事件 id 更新已排队与在途 `GainNode`，之后进入 lookahead 的同一片段也使用覆盖值；提交/取消后覆盖值清除，不泄漏到下一次播放；全过程不调用 `setDocument`、不重建源或排程。
15. 16:9 画框 + 9:16 位图：`targetRect` 宽高比等于位图宽高比，水平居中，左右透明；16:9 + 16:9 铺满；9:16 画框 + 16:9 位图上下透明；WebGL2 与 Canvas2D 对同一 descriptor 的绘制矩形一致（取整误差内）；导出同一层相对矩形一致。
16. DPR/backing/画框逻辑尺寸变化时，`targetRect` 的相对几何保持一致（只按画框逻辑尺寸等比缩放），不出现某层被拉伸；同 descriptor 去重与 `compositor.resize` 语义不变；舞台裁剪与传输条隔离由 `canvas-timeline-node.md` 10.31 验收覆盖。
17. 透明 PNG 层内 alpha：同一画框叠加含不透明、半透明、全透明区域的 RGBA 位图，WebGL2 与 Canvas2D 的合成像素一致（取整误差内）；半透明像素按预乘 alpha 与下层混合，不出现二次预乘；不透明与全透明像素保持期望值。导出同一半透明图层保留 alpha，合成关系与预览 Canvas2D 一致（编码损失内）。

## 与现有 Spec 的关系

| 现有 Spec / 条款 | 处理 |
| --- | --- |
| `specs/canvas-timeline-node.md` 5.1–5.12「预览引擎规则」 | 预览/解码实现由本文第 2、3、4、5、6 节替代；其中 5.7 的轨道/片段音量、静音业务规则继续有效，由本文第 5 节引用 |
| `specs/canvas-timeline-node.md` 10.31「预览图层 contain 与预览视口裁剪」 | 视口裁剪、画布 mount 与传输条隔离由该节定义；本文第 6 节第 6–9 条定义 compositor 坐标与每层 contain，二者互相引用，不重复正文 |
| `specs/canvas-timeline-node.md` 10.9.4「暂停态 seek 帧门控与合并」 | 由本文第 4 节替代 |
| `specs/canvas-timeline-node.md` 10.14.1「重定位单飞」 | 由本文第 3、4 节替代 |
| `specs/canvas-timeline-node.md` 10.15「胶片条」与 10.15.11 | 由本文第 3、7 节替代 |
| `specs/canvas-timeline-node.md` 10.20「播放态绘制」 | 由本文第 2、6 节替代 |
| `specs/canvas-timeline-node.md` §4 第 8 条「轨道控制：静音、音量」与 10.27 第 6 条「预览」 | 业务规则继续有效；其预览机制描述（HTML 媒体元素/仅音频槽）由本文第 5 节替代，本文只引用业务规则，不复制正文 |
| `specs/canvas-timeline-preview-scrubbing.md` | 整体废弃，由本文替代 |
| `specs/canvas-media-resolution-lod.md` | 图片派生保留；时间线帧 LOD 由本文第 3 节接管 |
| `specs/media-processing-concurrency.md` | 运行时预览不再调用服务端 ffmpeg；导入 sidecar 需另立 Spec |
| `specs/web-module-contracts.md` | 新增模块仍在 features/canvas 内部，模块归属表随实现更新 |

## 已确认决策

1. 放弃在当前实现上继续缝补，完整重构时间线媒体引擎。
2. 对齐 OpenReel/OpenCut classic 的优点：稳定本地源、专门时钟/音频调度器、持久解码会话、单路拖动请求、allowStale、anchor 近似、sources local-first。
3. 不按最小代价实施；可以按模块完整替换，不保留旧兼容层。
4. 本期 WebGL2 为主、Canvas2D/Null 为降级；WebGPU 不属于本期范围。
5. 不新增数据库迁移、服务端抽帧或代理路由；sidecar/转码若需要另立 Spec。
6. 音频采用流式 `AudioBufferSink`：2 秒 lookahead、每 500ms 补充、缓冲区按绝对时间整体排程；不做逐块淡入淡出，仅 pause/stop 使用约 8ms 短 ramp。
7. 胶片条迁移源策略选 B（2026-12-04）：胶片专用 Worker 使用主线程解析的 URL 与 HTTP Range 持久解码会话，不预取整文件 Blob；播放/拖动期间中止在途采样批次并暂停后台调度。
8. 2026-12-04 用户授权实施第 5 节第 7–12 条音频事件投影规则：预览包含视频轨有声片段，隐藏视频轨按静音/音量参与混音，事件使用片段复合身份，源按 `audio` / `video` 种类取用；可同时修改 Spec 与代码。
9. 2026-12-04 随 `specs/timeline-audio-separation.md` 确认：视频轨音频投影增加 `sourceAudioEnabled !== false` 筛选；片段 `volume` 改为 dB `[-60,20]`，增益改为 `track.volume * 10^(clip.volume/20)` 并允许 `+20 dB`；`AudioFrameRef.kind` 取 `source.kind`；新增按事件 id 的轻量增益预览通道（第 5 节第 13 条）。可同时修改 Spec 与代码。

## 待确认事项

1. 远程源缓存介质：Cache Storage 还是 IndexedDB；本期先采用 Cache Storage，若验证不支持再调整。
2. 有界回退帧环大小；初始建议 30 帧，实测后调整。
3. 验收阈值最终数值；本文给出初始目标，实测后由用户确认。

## 当前状态

- 2026-12-05 补充预览合成坐标与每层 contain 契约（第 6 节第 6–9 条、验收 15–16）：`RenderDescriptor` 使用画框逻辑坐标，每层 `targetRect = containRect(descriptor.width, descriptor.height, sourceRect.width, sourceRect.height)`；backend 禁止二次 contain 或铺满整框；预览/导出相对矩形一致。对应 `canvas-timeline-node.md` 10.31（已实现，2026-12-05；实现与走查状态见该节 10.31.3）。2026-12-05 已按 10.31 实现预览 descriptor 与后端 contain（已提交并推送 `dfdd16ae`）：`buildPreviewDescriptor` 构造每层 contain，Canvas2D 直接按 `targetRect` 绘制，WebGL2 按 `layerViewportRect` 映射；backend `resize()` 只重建 backing、不写 CSS。同日补浏览器走查与端到端导出对照（16:9 + 9:16、9:16 + 16:9、1:1/4:3/3:2/2.39:1、1/4 轨、1557×745/1024×768、DPR 2、明暗主题、WebGL2/强制 Canvas2D/Null 降级；1080p 成片 1920×1080、8.021s，9:16 图片/视频层内容宽 607–608px 且左右黑边，16:9 层铺满），逐项证据见 10.31.3 第 5 条，本节不复制。范围外发现：媒体引擎迁移后 `previewBackingSize` 仅被测试引用，生产 compositor 按原始 DPR 分配 backing，10.15.4.1.2 的 2560 长边/4,000,000 像素预算未接入；是否单独立项由用户确认。2026-12-05 补真实透明 PNG 走查：Canvas2D 的层内 alpha 合成正确；WebGL2 对半透明像素出现双重预乘（Worker 默认产出预乘位图，后端按直通 alpha 上传并以 `SRC_ALPHA` 再乘一次 alpha，实测中间绿通道 164，正确值 228），不透明/全透明像素不受影响。已按第 6 节第 10 条修复：Worker 位图创建显式 `premultiplyAlpha: "premultiply"`，WebGL2 改为预乘混合；新增后端回归测试，timeline 测试 58 文件 / 707 用例、`tsc --noEmit` 与 ESLint 通过；WebGL2 与 Canvas2D 复验一致（叠加中间绿通道 228），导出半透明 PNG 成片亦正确；修复已随 `6436f3be` 提交并推送。2026-12-05 用户验收通过，10.31 状态更新为「已实现」；详见 `canvas-timeline-node.md` 10.31.3。
- 2026-12-04 用户已明确要求放弃现有架构，不要缝补，而是对齐 OpenReel/OpenCut classic 的优点重构；本文件从旧“已确认”实现 Spec 重写为目标架构草稿。Spec 状态仍为草稿：按项目规则，Agent 不得自行将 Spec 标记为“已确认”。
- 参考源码已放到本地只读目录并反复核对；OpenCut `main` 是重写空壳，实际参考对象是 `opencut-classic`。
- 已实现并接入主路径：SourceStore、MasterClock、MediaSessionPool、session-worker、胶片条 URL/Range 帧源、PreviewScheduler、AudioScheduler、PlaybackEngine、WebGL2/Canvas2D compositor。TimelineEditor 已完全使用 PlaybackEngine；旧 `playback/`、`preview/engine.ts`、`preview/image-cache.ts`、`preview/scrub-session.ts` 及对应旧测试已删除，不保留旧预览/音频实现。
- 播放：rAF 时钟 + 单飞视觉泵，落后只保留最新目标；同一时间点按底 → 顶合成全部可见视频轨，空图层清黑底。浏览器实测：点击播放后按钮进入“暂停”，时间从 00:00 连续推进到 00:01:13，连续截图画面不同，无控制台错误。
- 拖动：拖动期间不再每次 pointermove 写 React 状态，播放头 DOM 与时间标签由 `applyPlayheadUi` 直接更新；PreviewScheduler 以持续 rAF 节拍 + 项目帧去重发送 scrub 请求，松手执行 exact settle。浏览器 120 次 pointermove 快速来回拖动实测：rAF 间隔 p50 17ms / p95 22ms / max 67ms，长任务 3 个（57–71ms）；拖动中时间标签连续变化，松手定位 00:16:05。
- 音频：`AudioBufferSink` 流式读取、2 秒 lookahead / 500ms 补充、绝对时间整体排程，无逐块淡入淡出；pause/stop 使用 8ms ramp。单测覆盖排程、无逐块 gain 台阶、pause ramp、seek 重排与空音频失败路径（4/4）。真实听感与爆音回归未验证。
- 2026-12-04 按 `specs/timeline-audio-separation.md` 同步（已确认，2026-12-05 已实现并随 `ddfd49af` 提交）：第 5 节第 7/8/10/11/12 条补充 `sourceAudioEnabled` 筛选、dB 片段增益公式（上限 10）、`AudioFrameRef.kind` 取 `source.kind`，新增第 13 条轻量增益预览通道与验收 14。验证：预览投影与导出 `audioClips` 一致性、dB 增益/静音、分离片段单次投影由单测覆盖；真实导出与实机听感见 `specs/timeline-audio-separation.md`「当前状态」。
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
- 2026-12-05 按用户要求补齐媒体引擎未实现项（已随 `6dc19c2d` 提交并推送；按用户确认 Spec 仍为草稿）：
  - Worker 解码：新增 `sample-anchors`，使用独立 anchor `MediaSessionPool`/Worker 与低清 `CanvasSink`（150 帧上限、192px、≥0.5s 间距），保存实际帧时间；回退环改为整个 Worker 共享（30 帧 / 64 MiB scrub 预算），按 `mediaId|version` 隔离，只存 scrub 完整帧，exact 仅接受精确区间命中、scrub 允许回退 2s，命中持有引用计数，克隆完成前被淘汰只标记退役、释放后再关闭位图。
  - 主线程：`AnchorStore` 以 MemoryGovernor anchor 48 MiB 记账；`PreviewScheduler` 对 scrub/seek/exact settle 启用 20ms anchor fallback（scrub 允许在飞旧目标，exact/seek 要求最新目标；全部图层均有 anchor 才上屏，精确帧后到覆盖；播放帧不启用）；SourceStore 接入 Cache Storage（`noxrea-timeline-source-v1`、12 条 / 512 MiB、URL 元数据 LRU、读取失败降级内存），增加加载前 pin 与播放头 ±10s pin（按 1s 播放头时间刷新，pin 超上限仍按 LRU 兜底）；共享 `MediaStats` 计数并仅在开发模式 pause/stop/dispose 输出。
  - 合成纹理键改为实际帧时间的毫秒量化，避免 60fps 相邻帧、anchor 与 exact 在 30fps tick 下撞键；纹理缓存 id 仍包含位图尺寸。
  - 顺带修复：`MemoryGovernor.enforce()` 曾被误返回新登记键而不是实际驱逐键；SourceStore pinned 条目可无限超过 `maxCachedBlobs`；Cache Storage 读取会因 LRU touch 失败而整体失败；anchor 迟到响应曾被记为 `frame.stale` 而非 `anchor.stale`。
  - 验证（2026-12-05）：timeline Vitest 52 文件 / 688 用例通过；`npx tsc --noEmit -p tsconfig.json` 通过；变更文件 ESLint 通过。浏览器实测 53s 时间线文档（2 视频轨 + 1 音频轨、8 片段）：`anchor.request` 2 / `anchor.frames` 48 / `memory.anchorBytes` 约 8.28 MB，`preview.anchorPresent` 3，`frame.path.ring` 3，Cache Storage 中 5 条源缓存，控制台无错误；验证后已关闭编辑器，未改动文档内容。
  - 未验证/未覆盖：播放帧不使用 anchor（按第 4 节仅覆盖拖动与 settle，属实现边界）；回退环 30 帧与 2s 近似阈值仍待用户实测确认（待确认事项第 2 条）；Cache Storage 仍处待确认事项第 1 条；真实音频听感、长时间播放/400 片段内存、多轨重叠、明暗主题、冷缓存 Range 收益未复验。
- 2026-12-05 预览走查（用户授权，本机预览；现有 53s 文档：2 视频轨 + 1 音频轨、8 片段。上轨 2 图片 + 2 段 `24fe`，下轨 `24fe`/`905d` 各 1 段，音频轨含独立音频与视频原声投影）：
  - 首次无 anchor：打开 774ms 即开始拖动，此时 `anchor.frames=0`、anchor 采样尚未完成；41 个 preview scrub 目标只产生 1 个在飞解码请求，拖动期间无 anchor fallback、无崩溃；松手后采样恢复（后续累计 48 帧）。
  - 采样中拖动：打开 1601ms 捕获 anchor 采样在飞；pointerdown 后采样立即取消，拖动期间 `anchor.frames=0`，上屏 42 个 scrub 帧（iterate 25 / ring 17）；松手后重新采样到 24 帧，无错误。
  - 同源热拖动（32→36.5→32.8s，约 200px/s 往返）：22 个 scrub 帧（ring 17 / iterate 4 / current 1），ring 延迟 0–23ms；全部 scrub 帧 p50 6ms / p95 206ms / max 433ms；该轮 `preview.anchorPresent` 1 次。ring 命中满足首个近似帧的时延目标，iterate 未命中会拉长后续帧。
  - 锚点保持（40s、40.5s 各按住 400ms）：各触发 1 次 `preview.anchorPresent`，说明 20ms fallback 定时器与 AnchorStore 路径本身可用。
  - **验收 4 的目标未达成（已复现场景；20 次往返正式 p95 未跑）**：50s 冷区连续拖动 415ms（该源 anchor 已覆盖），23 个 preview scrub 目标只发 1 个在飞解码请求；该 cold seek 耗时 934ms，拖动期间 0 次 present；pointerdown 后 929ms 才上屏 stale scrub 帧、949ms 上屏最新目标 anchor、977ms 上屏 exact。根因：`PreviewScheduler.presentAnchor` 要求 `targetKey(job.target) === targetKey(this.latest)`；连续拖动中在飞 job 的目标始终落后于最新目标，20ms fallback 被该门控抑制，而规则 4.2 已允许 stale scrub 帧提交。与规则 4.4 及验收 4「首个近似帧 p95 ≤50ms」冲突。修复方案待用户确认（建议：scrub job 允许按自身目标 anchor 上屏，仍要求目标图层 anchor 齐全；或把 fallback 改为独立于在飞 job、直接服务最新目标），未改代码（2026-12-05 已按用户确认修复，见下条）。
  - 跨源拖动（12.5→10.5→13s，`24fe`↔`905d`）：只有 2 个 scrub 帧；`905d` 首次 seek 659ms，反向跨源目标未上屏；该轮 `905d` anchor 尚未采样完成，之后才达到 48 帧。冷跨源拖动仍受单飞解码与 anchor 未就绪共同限制，未再复测预热后的跨源往返。
  - 取消拖动（Escape）：engine/scheduler 的 scrubbing 均为 false；`preview.request.exact` 不增加、无额外 exact 上屏；编辑器保持打开；播放头停在最后一次轻预览位置（与 Tracks `onCancel` 注释的既定行为一致），无错误。
  - 播放：冷启动 102ms；从 2s 播放 5s 上屏 95 帧（前 2s 仅 6 帧，之后约 29fps），音频 443 个 buffer 排程、暂停 69 次 stopFade；紧接着第二次 4s 播放 123 帧全部上屏（约 30fps），`compositor.dedupe=5`，无错误。真实听感仍未验证。
  - 明暗主题：编辑器打开时 dark→light→dark，`html` class 与背景切换，编辑器不关闭、无错误。
  - 降级：强制 `getContext("webgl2")=null` 时 `compositor.kind=canvas2d` 且预览正常渲染（截图）；再禁用 2D 时 `kind=null`，编辑器正常打开、无崩溃与控制台错误。
  - 请求模型：多次拖动 `preview.request.scrub` 为 41/23/57 次，在飞 `frame.request.scrub` 始终为 1；anchor fallback 只读 AnchorStore，不产生第二路解码。倒退窗口内的 sink/iterator 复用仅由代码检查（`alignSink` 只在目标变化时重建），本次无法直接观测重建次数；2s/30 帧环对 1080p RGBA 仅约 8 帧，覆盖不保证。
  - 关闭释放：相对关闭前，Worker terminate +3、ImageBitmap.close +48、WebGL deleteTexture +40、AudioContext.close +1、blob URL revoke +13（新增 create 0），`engine.dispose` 1 次，anchor 内存归零；Cache Storage 保留 5 条源缓存（设计如此）；canvas 已卸载，无新增 console 错误。
  - 未覆盖：2 视频 + 2 音频同时发声、纯图片时间线、400 片段胶片条、签名 URL 过期、真实听感/爆音、多轨重叠、长时内存与 20 次往返正式 p95 统计。当前文档没有可无修改复用的上述场景，走查未改用户文档（其中 2 视频 + 2 音频、纯图片、多轨重叠与长时内存已在 2026-12-05 补测，见下）。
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
  - 未完成/无法可信测量：20 次往返正式 p95、真实指针设备拖动 CPU、真实听感/爆音、真正等待签名 URL 过期（导出 MP4 图片/视频逐帧像素已由 10.31 端到端对照覆盖，见 `canvas-timeline-node.md` 10.31.3 第 5 条）；预览页在后台时 rAF/定时器被浏览器节流，未用合成计时结果冒充实时数据。
  - 发现的验收/模型冲突：验收 10“400 片段”与 `model.ts` 的 `TIMELINE_MAX_CLIPS = 50` 冲突。用户已就该冲突选择「提高上限」（2026-12-05），上限调整为 400，见下条。
- 2026-12-05 片段总数上限由 50 提高至 400（用户就验收 10 与 `TIMELINE_MAX_CLIPS = 50` 的冲突选择「提高上限」；代码已实现，已随 `6d0cdde3` 提交并推送）：
  - 代码：`model.ts` 的 `TIMELINE_MAX_CLIPS = 400`；`parseTimelineData` 与添加/分割/粘贴/上传/分离入口统一按 400 判定；`timeline.editError.clip-limit` 中英文案改为带 `{{limit}}` 插值，代码统一传常量，避免文案与常量二次漂移；相关测试改为引用 `TIMELINE_MAX_CLIPS`。
  - 浏览器验证（隔离项目 `验收-媒体引擎-20261205` / `mx9v7fosnztfel`，新增 400 图片片段节点「验收-400片段」，revision 14；单片段 0.5s、总长 200s）：节点卡显示 400 个片段；编辑器打开后上传按钮禁用并提示“片段数量已达上限（400）。”；水平虚拟化生效，滚动位置 0 / 50% / 末端时挂载 clip DOM 206 / 276 / 206 个（中段可见片段 62–337），未全量挂载 400 个；5 个滚动位置无 long task；第二次 fit + 12 次放大循环无 long task（第一次循环出现 375ms / 128ms 一次性长任务，疑为首次 fit/缩放与胶片渲染成本）；播放从 00:00:00 推进到约 01:24。
  - 测量限制：预览页处于后台，rAF/定时器被浏览器节流，使用 MessageChannel 计时与 rAF 补丁仅为功能证据，不构成可见标签页的真实性能数据；首次缩放的一次性长任务未归因，真实指针拖动 CPU 仍未测。
- 尚未验证：20 次往返正式 p95（后台页无法可信测量）、真实指针设备拖动 CPU、真实音频听感/爆音、签名 URL 真实过期、完整 180s 长时播放（导出 MP4 图片/视频逐帧像素已由 10.31 端到端对照覆盖）；400 片段已可构造并完成功能级浏览器复验，但可见标签页真实性能未验证，见上条。
- 媒体引擎重构主体已随 `ea66b470` 提交，音频分离投影增量随 `ddfd49af` 提交；已推送至 origin/main，未部署。本文顶层仍为「草稿」，待用户确认具体取舍。
