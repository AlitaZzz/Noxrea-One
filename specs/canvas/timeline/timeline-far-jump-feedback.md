# Timeline Far-Jump Feedback（时间线远跳反馈、渐进解码与过期请求抢占）

状态：已实现（2026-12-06 起草，同日按用户授权修订为客户端渐进式架构；用户明确「按 A 定稿」，A = `VideoSampleSink.samples` 采样流 + 按需绘制。B/C 不采用；D（自定义 WebCodecs）仅作为 `samples()` 取消实测不达标时的后备，启用前需用户另行确认。2026-12-06 按 A 完成实现，自动化检查与浏览器验收全部通过，实现代码已随 `c379da05` 提交；同日用户确认设为「已实现」。验收证据与遗留项见「当前状态」。）

## 目标

1. 远跳请求在客户端解码过程中提供**渐进反馈**：从当前画面向目标单调推进的粗帧序列，单 GOP 素材也有反馈；最终帧仍为精确目标帧。
2. 松手 exact settle 或新的远跳 scrub 目标到达时，不再排在过期远跳 seek 之后；过期请求可协作取消并尽快释放同源锁，迟到帧不得在 exact settle 后上屏。
3. 保持现有客户端架构：浏览器 Worker 内使用 mediabunny 解封装 + WebCodecs 解码；不引入服务端转码、代理或任何派生产物。
4. 不回归母 Spec 已验收的单飞、近距离 allowStale、方向反转中止、播放 / 导出 / 胶片条 / 音频行为。

## 范围

- `web/src/features/canvas/timeline/media-worker/session-worker.ts`：交互 seek 路径从 `CanvasSink` 画布迭代迁移为 `VideoSampleSink` 采样流 + 按需绘制；渐进粗帧规划；可取消 iterator。
- `web/src/features/canvas/timeline/preview/preview-scheduler.ts`：`endScrub` / `updateScrub` 抢占、粗帧收集与上屏门控、统计。
- `web/src/features/canvas/timeline/media-session/`：粗帧消息 / 回调、交付质量标识、取消与位图所有权。
- `web/src/features/canvas/timeline/playback-engine/playback-engine.ts`：交互编排；不改变源加载路径。
- 相关 web 单测与真实浏览器走查；仅暂停态视觉预览（指针拖动、松手、标尺点击与键盘 seek 的远跳路径）。

## 非目标

- 不新增服务端转码、代理、雪碧图、低清档位、短 GOP 重编码或任何派生产物。
- 不做客户端重编码 / 本地代理生成 / 持久化派生缓存；若产品后续需要，另立 Spec。本条不限制在 Worker 内对已解码帧的按需绘制。
- 不改变播放态选帧、音频、导出、胶片条、缩略图与时间线文档模型；不修改编辑器 UI、不新增用户可见设置或持久化状态。
- 不恢复旧的 ring 近似；anchor 机制已由 `specs/canvas/timeline/timeline-proxy-era-simplification.md` 删除。粗帧是新类别，规则见第 2 节；`ring` 仍只接受包含目标时间的完整帧。
- 不做后退方向的近似：后退拖动 / 后退 exact 未命中时保持当前画面直到目标帧到达。
- 不改 `SourceStore` 整文件 fetch / blob 物化、相邻源后台预热或预览 URL Range 流式读取；这些属于「源加载」线，另立 Spec。
- 不做跨源预加载 / 预连接。

## 现状与已验证事实（2026-12-06 只读诊断）

### 已验证事实（浏览器实测）

1. 夹具 `mxbsq2v7ic2bos`（24s：video-a / video-b 0–8s，tmp-24fps 8–16s 与 16–24s）的三份视频均为 1280×720、8s、**唯一关键帧在 0s（单 GOP）**；c8 / c39 为 30fps，e2 为 24fps。任何远跳都必须从 0 解码到目标，seek 成本与目标时间成正比。
2. 冷源 `SourceStore`（cache miss → resolve → fetch → blob，2.5MB）实测 11.1–11.4ms；Cache Storage 命中 12–18ms；Worker `createSource` + 首帧约 41ms。**跨源本身不是本次环境的主瓶颈**。
3. 远跳首帧：0→7.6s 双层 431–434ms（另一轮冷会话 678–681ms）；冷源 e2 精确 seek 到 7.9s 解码 363ms、总计 375ms。热态 3.9→7.0s 约 303–305ms；e2 同源 7→7.9s 顺序迭代仅 25ms。主导成本是「从当前解码位置远跳」的 GOP 距离，不是源切换。
4. 冷拖动 run2：首个上屏在 434.7ms，且是已过期的 7.6s 目标；随后 4 次 `preview.stalePresent`。run1：`endScrub` 在 493ms，exact 的 `pool.acquire` 到 682.7ms 才发生，**多等 189ms**；`scheduler.endScrub` 总计 253.6ms。
5. 渐进拖动（0→8.6s，3.1s，172 次 update）：172/172 上屏，present gap 全部 <50ms；跨源 e2 冷加载 18.3ms，不可感知。正常连续拖拽不卡，卡的是点击 / 尺规直接跳与快速合并到远处目标。
6. 所有运行均无 rAF 长任务 >50ms：这是异步 Worker 延迟，不是主线程 UI 卡死。
7. 旧夹具的 1.18–3.79s 冷 seek 未复测（旧项目 `mtxij9lscl5m0a` 打不开）；「旧数据由远跳 + 大文件整文件加载叠加」只是推断，**未验证**，不作为本 Spec 的依据。

### 已验证事实（静态代码）

1. `PreviewScheduler.drain` 单飞：一次只处理一个 job，job 内用 `Promise.all` 等全部图层（`preview-scheduler.ts:617`）。`updateScrub` 只在方向反转时中止在途 job（`:230`）；`endScrub` 不中止在途 scrub，`settlingSession` 仍允许其迟到帧上屏（`:241`、`:543`）。
2. `armAnchorFallback` 只对 exact 生效（`preview-scheduler.ts:449`）；scrub 已于 2026-12-06 取消 anchor 近似（`:441`）。
3. `PlaybackEngine.endScrub` 先 `await toTargetsAt(target, "exact")`，再 `await scheduler.endScrub`（`playback-engine.ts:452`）。`toTargetsAt` 在交互路径内按图层**串行** `await ensureSource`（`:653`），可能触发整文件 `sourceStore.acquire`。
4. `seekToTime` 创建新的 `iterator` 后直接 `await iterator.next()`，成功后才把 iterator 写入 session（`session-worker.ts:378`）；`cancel-requests` 只把 requestId 加入 `cancelledRequests`（`:1345`），无法中断这个在途 seek。`cancel-session` 会 `return()` 已登记的 iterator（`:1332`），但覆盖不到上述局部 iterator。
5. `MediaSessionPool.acquire` 的 AbortSignal 只拒绝主线程 Promise 并发送 `cancel-requests`（`media-session-pool.ts:83`）；`withSourceLock` 按源串行（`session-worker.ts:330`），在途 seek 不结束，同源 exact 就必须等它释放。
6. `SourceStore.load` 在交互路径内整文件 `fetch` + `response.blob()`（`source-store.ts:133`）；本地 2.5MB 仅 11ms，但公网 / UGC 大文件会放大，单独成线，不在本 Spec 解决。
7. `prepareSources` 只准备播放头当前可见源（`playback-engine.ts:279`）；相邻片段源不预热。`scheduleAnchorSampling` 在拖动期间暂停（`:751`），冷源首次远跳没有可用 anchor。
8. `CanvasSink.canvases(start, end)` 对每个**被产出**的样本执行 `_videoSampleToWrappedCanvas`（绘制 + 关闭样本）；基线 `canvases(target)` 只绘制目标帧，但若从 `start` 渐进消费到 `target`，区间内每一帧都会被绘制。用它做渐进反馈会显著增加绘制开销，并可能推迟目标帧（`node_modules/mediabunny/dist/modules/src/media-sink.js:1580`、`:1645`）。
9. `VideoSampleSink.samples(start, end)` 以呈现顺序产出样本，内部从 `getKeyPacket(start)` 的关键帧开始解码，并保持连续 iterator；`return()` 置 `ended` / `terminated`、关闭队列样本并唤醒挂起的 `next()`，解码 pump 在 `finally` 中关闭 decoder（`media-sink.js:304`、`:452`、`:408`）。**运行时已验证（2026-12-06，真实浏览器 Worker、自建单 GOP 1280×720 8s 夹具）**：`samples(7.6)` 的 `next()` 挂起 100ms 后调用 `return()`，`return()` 0.1ms 返回，挂起的 `next()` 在 0ms 内以 `done` 结束，累计 102.3ms；随后同源 `samples(0.1)` 首样本 70.7ms。无取消基线 `samples(7.6)` 首样本 359.6ms。会话锁由 Worker 自身持有，取消后 `decode` 任务可立即退出串行段；A 的取消前提成立。
10. `CanvasSink.canvasesAtTimestamps` / `samplesAtTimestamps` 会先完整消费 timestamps 迭代器、计算最大包序号，再一次性解码；它不能按需喂时间戳，且结束后不保留可继续前向迭代的 iterator（`media-sink.js:469`、`:563`、`:591`）。把它作为「粗帧 + 最终帧」主路径会失去顺序迭代，随后必须重新 seek，产生重复解码。
11. mediabunny 1.61.4 的 `VideoSample` 公开 `drawWithFit`、`transform`；`transform` 内部复用与 `CanvasSink` 相同的 mipmapping / 旋转 / 翻转 / 裁剪路径。`_drawWithFitAndMipmapping` 是内部 API，不应依赖（`sample.d.ts:239`、`:278`；`sample.js:1034`、`:1211`）。
12. `CanvasSink` 的输出画布尺寸、fit、旋转 / 翻转由 `sinkTargetOf` + `createSink` 决定（`session-worker.ts:137`、`:175`）；按需绘制必须复现同一几何，否则精确帧会出现缩放 / letterbox 差异。

## 业务规则

### 1. 定义

1. **远跳**：视觉请求进入 Worker 的非顺序路径，即未被 `current` / `next`、2s 顺序窗口或播放头帧缓存命中。主线程不以固定秒数猜测远跳；`frame.path` 统计是最终权威。
2. **过期目标**：已被更新目标取代、不再是 `latest` 的 scrub / exact 请求。
3. **渐进粗帧（coarse）**：远跳正向解码过程中，按节流规则选出的、位于当前已上屏源时间与目标之间的完整解码帧；先于目标帧上报，质量标识为 `coarse`，不属于 exact / scrub 的精确结果。
4. **单调门控**：粗帧必须满足 `presented < coarse.timestamp` 且 `coarse.timestamp + coarse.duration <= target + ε`（整个帧区间位于目标之前），前向才允许上屏；后向不产生粗帧。若当前没有已上屏帧，下界视为无（可从源首帧开始）。比较使用当前已上屏帧的**实际源时间**，不得用上一次请求的目标 frame 代替；不得把包含目标时间的帧当作粗帧。
5. **远距离阈值**：主线程抢占判断使用的目标距离固定为 **2 秒**（2026-12-07 帧率对齐起由「60 个项目帧」改为时间常量，与 Worker 2s 顺序窗口同量级，`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 5.3），不再随项目帧率折算为帧数。该阈值只用于主线程抢占决策，不用于判定 Worker 路径；两者不一致时以 `frame.path` 统计为准。
6. **采样流**：`VideoSampleSink.samples(start, end)` 产出的呈现顺序样本序列；本 Spec 的交互远跳路径以它为唯一解码来源。

### 2. 客户端渐进解码

1. 交互远跳路径使用**一条** `VideoSampleSink.samples` 采样流，从目标关键帧开始解码到目标；不得为粗帧另起一次 seek，也不得使用 `canvasesAtTimestamps` 作为主路径（其结束后没有可继续的顺序 iterator）。
2. 采样流逐样本产出；Worker 只绘制粗帧节拍上的样本与最终目标样本，其余样本立即 `close()`，不创建画布、不 `createImageBitmap`、不 post。
3. 粗帧只在正向远跳产生，且必须严格早于目标帧：
   - 起点 `k = EncodedPacketSink.getKeyPacket(target)` 的关键帧时间；
   - 若 `k` 严格位于当前已上屏源时间 `p` 与目标 `t` 之间，第一个候选为 `k`；
   - 否则第一个候选为 `max(k, p + COARSE_STEP_SECONDS)`；候选超过 `t` 时按 `t` 钳制；
   - 采样流从候选时间开始消费（`samples(start)` 会先给出不晚于 start 的最后一帧）；解码仍从关键帧开始；
   - 先按帧区间判定最终帧：`timestamp <= t < timestamp + duration` 的样本是最终精确帧；只有 `timestamp + duration <= t + ε` 的样本才可作为粗帧。目标帧本身永远作为最终精确结果，不标记为粗帧；
   - 若没有样本区间包含 `t`（帧间空隙 / 超出末帧），按现有 seek 语义取最后一个 `timestamp <= t` 的样本作为最终帧；粗帧仍须严格早于该帧；
   - 当前没有已上屏帧时，`p` 视为无下界；第一个候选为 `k`（或 0）。
4. 节流：相邻粗帧之间至少间隔 0.5s 源时间（`COARSE_STEP_SECONDS`），且至少间隔 60ms 墙钟时间（`COARSE_MIN_INTERVAL_MS`）；目标帧不受节流限制。实现中如需调参，按「已确认决策与实现前验证」第 3 条回写 Spec。
5. 单 GOP（关键帧在 0s）：`k` 不晚于 `p`（通常早于或等于），按第 3 条从 `p + COARSE_STEP_SECONDS` 开始渐进；因此单 GOP 也有反馈。
6. 后退（`t < p`）：不产生粗帧；解码到目标并返回精确帧，期间保持当前画面。该口径与 2026-12-06 取消 scrub anchor 的结论一致，不回退。
7. 近距离 / 顺序路径（`current` / `next` / 2s `iterate` / ring 命中）：不产生粗帧，沿用母 Spec。
8. 最终目标样本绘制后 adopt 为 `session.current` / `lastTime`；**同一个采样 iterator 继续作为 session 的前向 iterator**，后续 `iterate` / 预取 / 暂停态预览从它继续，不得重新 seek 或重复解码目标。播放态若使用同一 iterator，必须通过播放回归验收。
9. 粗帧不得写入 `session.current` / `next` / `lastTime`，不得写入播放头缓存 / ring，不得作为 exact / scrub 命中，不得参与播放、导出、截图或胶片条；使用后关闭位图。每层同一时刻最多一个在途粗帧，被替换或丢弃的粗帧必须关闭。
10. 按需绘制必须保持与现有 `CanvasSink` 一致的输出几何与质量：使用公开 `VideoSample.transform` / `drawWithFit` 或等价公开路径，复现 `sinkTargetOf` + `createSink` 的输出尺寸、fit、旋转 / 翻转 / 像素比；不得调用 mediabunny 私有 `_drawWithFitAndMipmapping`。必须补充输出几何 / 旋转 / 非等比压缩的对照测试。
11. Worker 通过独立的 `coarse` 响应上报粗帧，携带 `requestId` / `sessionId` / 实际源时间 / 帧时长 / 位图；最终精确帧仍走现有 `frame` 响应。主线程按第 3 节门控上屏。

### 3. 抢占与 allowStale

1. `endScrub` 的 exact settle 必须抢占在途视觉 job：作废其 session、abort 其 acquire、清空 pending，exact 成为唯一在途 job（同目标复用例外见第 2 条）。被抢占 job 的迟到粗帧 / 精确帧 / 错误不得上屏；`settlingSession` 不再为被抢占的过期 scrub 放行。
2. **同目标复用例外**：若在途 job 的目标与 exact settle 的 `targetKey` 完全相同（同一时间、同一图层组成、同一采样尺寸），不中止在途 job；允许其完成并上屏（此时 `settlingSession` 仅用于放行这一个同目标在途帧），exact 随后按 `current` / `ring` 命中结算，不重复解码。
3. `updateScrub` 遇到以下任一情况必须抢占在途 scrub（作废 session、abort、清空 pending，以最新目标重新入队）：
   - 图层组成与在途目标不同（`layerComposition` 不等）；
   - 目标时间距离 `|latest.time - active.target.time| > 2 秒`（固定时间阈值，`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 5.3）；
   - 方向反转（沿用现有 ≥2 个项目帧判定）。
   否则保留 allowStale：同一组成、距离不超过阈值的同方向拖动允许旧帧完成并上屏。allowStale 只放行最终精确帧，不放行粗帧；粗帧只允许来自仍为 `latest` 的 job，并逐帧门控。
4. 被抢占 job 的粗帧、精确帧与错误不得上屏，位图必须关闭；粗帧不得写入播放头缓存。Worker 若已在取消竞态中写入包含其请求目标时间的完整精确 / 拖动帧，可保留在 ring（该帧对其自身时间戳仍有效），但不得被当作新目标的错误命中或 exact 完成依据。
5. 调度器仍保持单飞：同一时刻最多一个 scheduler job。粗帧是 job 内的临时交付通道，不是第二个 job；本 Spec 不引入多 job 并行。异源解码的并行由 Worker 的 per-source lock 天然提供，同源由第 4 节的取消释放。
6. **粗帧与 seek 完成帧不混合**：一旦某**正在 seek 的**图层的最终精确响应到达，本 job 立即停止粗帧上屏并关闭未上屏粗帧；等待全部图层精确响应后按现有逻辑呈现最终合成。不得在同一合成中混用已完成的 seek 层精确帧与仍在 seek 的层粗帧。非 seek 层（cache / ring / 图片）的精确目标帧不属于此限制，按第 5 节第 3 条处理。
7. 统计新增：`preview.preempt.endScrub`、`preview.preempt.farTarget`、`preview.preempt.composition`、`preview.preempt.sameTargetReuse`、`preview.stale.dropped`、`preview.coarse.request`、`preview.coarse.present`、`preview.coarse.skipped`、`preview.coarse.dropped`、`preview.coarse.fail`。

### 4. Worker 取消

1. `seekToTime` / `iterateToTime` / `fillBackward` 必须在创建或使用 iterator 后立即将其暴露给取消路径（如 `session.seekingIterator` + `session.seekingRequestId`），不得等 `next()` 解析后才登记。
2. `cancel-requests` 收到当前 seek 请求 id 时，调用该 iterator 的 `return()`；挂起的 `next()` 应尽快以 done 结束，`decode` 任务退出 `withSourceLock`，释放同源锁。
3. 取消后不得 adopt iterator / `current` / `next` / `lastTime`，不得写播放头缓存，不得 post 成功帧或粗帧；`createImageBitmap` / 绘制等异步步骤完成后必须再次检查取消并关闭位图 / 样本。
4. `cancel-session` 继续清空源 iterator；本规则补齐 `cancel-requests` 的细粒度取消，不改变 generation 语义。
5. 取消是协作式的：最坏延迟由 mediabunny 解码队列中已提交的 packet 批次决定，不承诺零延迟。验收以「exact 不再等待完整的过期 seek」为准，不以单帧微秒值承诺。
6. 实现前必须用运行时测试确认 `VideoSampleSink.samples()` 的 `return()` 确实让挂起的 `next()` 结束并在可接受时间内释放 source lock。若实测不满足，交互 seek 路径改用自定义 WebCodecs 解码循环（`EncodedPacketSink.packets` + `VideoDecoder`，仍为客户端解码）作为后备方案；该后备方案需单独评审，不直接混入首版实现。

### 5. 多图层与呈现

1. 每一可见图层必须有一个候选帧：正在 seek 的层为通过单调门控的粗帧；缓存 / ring 命中、图片或已完成 exact 的层为其目标精确帧。不得让任何图层继续显示与目标无关的旧帧。
2. 只有全部可见层都有候选时才呈现粗帧合成；任一层缺失则保持当前画面。粗帧合成必须原子呈现，不得逐层替换造成撕裂。
3. 非 seek 层（cache / ring 命中、图片、已完成 exact 的层）的精确目标帧可以与 seek 层的粗帧共同呈现；这是允许的近似合成，因为每个层要么是目标精确帧，要么是单调粗帧。**正在 seek 的层**一旦得到最终精确响应，即按第 3 节第 6 条停止粗帧，不得与其它 seek 层的粗帧继续混合。
4. 一旦任一**正在 seek 的**图层的最终精确响应到达，按第 3 节第 6 条停止粗帧；最终合成只在全部图层精确响应后呈现。
5. 粗帧不进入 retained 帧；粗帧上屏时释放 retained，避免瞬态变换重绘把更旧的保留帧画回。
6. 目标与当前已上屏画面相差 ≤1 个项目帧（文档 `fps` 的 `1/fps`，`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 4–5）时不呈现任何粗帧。该判定必须按当前已上屏帧的实际源时间计算。

### 6. 与精确性、缓存和现有规则的关系

1. exact 完成判定、ring 命中、`fillBackward` 与播放头帧缓存均不变；方向预填与 settle 预滚已由 `specs/canvas/timeline/timeline-proxy-era-simplification.md` 删除。粗帧不改变 `cache` 意图与 ring 内容。
2. `specs/canvas/timeline/timeline-media-engine-architecture.md` 验收 21 修订为：「拖动上屏帧只能是包含该请求目标时间的完整帧，或满足本 Spec 第 1 节第 4 条单调门控的粗帧；不得出现越过目标或逆方向的更早近似帧；后退拖动不出现粗帧。」其余「ring 未命中保持当前画面」不变。
3. 母 Spec 第 4 节第 1–2 条的每帧请求数与单飞不变；第 4 节第 2 条 allowStale 由本 Spec 第 3 节第 3 条限定为同组成、近距离；第 4 节第 5 条的 exact settle 由本 Spec 第 3 节第 1 条增加抢占。
4. **粗帧是唯一近似来源**：anchor 采样与 `preview.anchor*` 统计已由 `specs/canvas/timeline/timeline-proxy-era-simplification.md` 删除；正向远跳渐进期间，无论粗帧最终是否成功产生，该请求在 exact 前不使用其它近似帧。无渐进路径（后退、近距离、非视频层、图片、缓存命中）时保持当前画面直到 exact。
5. ring 命中规则按 `specs/canvas/timeline/timeline-proxy-era-simplification.md` 规则 3.4：ring 只由交互 exact/scrub 结果与 `fillBackward` 写入，粗帧不进入 ring。
6. `specs/archive/canvas-timeline-preview-scrubbing.md` 已废弃，不适用。

## 技术影响

- `session-worker.ts`：暂停态交互 seek / scrub / exact 预览的样本来源迁移为 `VideoSampleSink.samples`，配套按需绘制 helper（输出几何、fit、旋转 / 翻转、mipmapping 对照）；交互 iterator 改为样本 iterator，`current` / `next` 由绘制结果持有；派生路径（胶片条 / 缩略图 / 导出 / 播放）保留 `CanvasSink` 与独立 iterator，不与交互 iterator 混用；`seekToTime` 改为采样流 + 粗帧节拍；`fillBackward` / 预取 / `iterateToTime` 适配样本流；`cancel-requests` 对登记的在途 iterator 调用 `return()`；所有取消点复用 `requestCancelled`。不保留 `CanvasSink` 交互 iterator 的兼容路径。播放态选帧语义不变；若播放请求后续复用采样流，必须通过播放回归验收。
- `media-session/types.ts`：新增交付级质量 `"coarse"` 与粗帧响应；`AcquireFrameOptions` 增加粗帧回调（如 `onCoarse`）与 `coarseFrom`（该层当前已上屏源时间）。`frame-service/types.ts` 的预算 `FrameQuality` / `FrameKey` 不增加 `coarse`，避免瞬时粗帧参与内存 governor 记账。
- `media-session-pool.ts`：路由粗帧消息到当前请求的 `onCoarse`；abort / 请求完成时丢弃并关闭粗帧；最终 `frame` 响应仍只 resolve 一次。
- `preview-scheduler.ts`：新增统一抢占路径；`endScrub` 在 `targetKey` 不等时调用；`updateScrub` 增加组成 / 帧距离判定；新增粗帧收集器（按层保留最新候选、门控、原子呈现、替换关闭）、统计；保留单飞与现有 `drain` 结构。
- `playback-engine.ts`：向 scheduler 提供每层当前已上屏源时间 / `coarseFrom`；不改变 `toTargetsAt` 的源加载路径；粗帧不需要引擎额外编排。
- 测试：`preview-scheduler.test.ts` 覆盖 endScrub 抢占、同目标复用、远跳 / 组成抢占、粗帧门控与原子呈现、最终帧停止粗帧；`media-session-pool.test.ts` 覆盖粗帧回调与 abort 丢弃；Worker 侧优先抽出可测的采样流 / 粗帧节拍 / 绘制 helper，用 fake sink / sample 覆盖取消、节流与输出几何；若 Worker 消息循环没有可行测试缝，必须在浏览器走查中提供等价证据并在「当前状态」记录。

## 异常与边界

1. 关键包缺失、关键包校验失败：跳过粗帧，exact 沿用现有路径；不得使请求失败。
2. 粗帧绘制 / `transform` / 克隆 / 传输失败：跳过粗帧并记录 `preview.coarse.fail`，最终 exact 仍按原路径执行；不得无限重试。
3. 取消与粗帧竞态：粗帧在取消后到达时关闭，不上屏；最终帧同样按取消规则丢弃。
4. 多源：逐层采样；任一层缺失候选则整帧不呈现粗帧，保持当前画面；混合路径（部分层 cache / image / 已完成、部分层 seek）按第 5 节第 3 条允许精确 + 粗帧合成。
5. 源不可用或解码失败：沿用现有失败路径，不新增粗帧重试。
6. 页面隐藏、文档替换、编辑器关闭：沿用现有取消与 generation 失效；粗帧一并丢弃。
7. Worker 崩溃：沿用现有重建；不为粗帧单独恢复。
8. 预览输出尺寸变化：`alignSink` 现有失效逻辑不变；旧尺寸粗帧不得上屏；采样 iterator / 当前帧 / ring 一并失效。
9. 单 GOP：按第 2 节第 5 条渐进；不得以「单 GOP 无粗帧」作为验收口径。
10. 快速连续远跳：latest-wins；每个请求最多一条采样流；粗帧受媒体步长 + 墙钟节流约束；不得形成请求风暴，统计可见。
11. 目标恰在关键帧上：不产生粗帧；关键帧即最终目标帧。
12. 目标早于源首帧或超出源时长：按现有失败 / 钳制路径处理，不产生粗帧。
13. B 帧 / 可变帧率：以样本时间戳与实际帧区间为准；单调门控不得假设固定帧率，不得出现越过目标或逆方向的粗帧。
14. 旋转 / 翻转 / 非等比像素比 / HDR / 透明视频：按需绘制必须复现现有 `CanvasSink` 几何与颜色路径；对照测试未通过前不得合入。
15. 内存与背压：每层最多一个在途粗帧；主线程未消费的粗帧不得无限排队，超过上限丢弃并记录；粗帧不进 ring / 预算账本。
16. 精确帧优先级：最终精确响应到达后，任何尚未处理的粗帧消息必须被丢弃；粗帧不得延迟最终帧的呈现。

## 验收标准

1. **单 GOP 渐进（浏览器）**：在 `mxbsq2v7ic2bos` 的单 GOP 720p 夹具上，从 0 远跳到 7.6s；至少 2 个粗帧先于最终帧上屏；首个粗帧在请求后 ≤250ms 出现；粗帧源时间严格单调、均位于当前画面与目标之间；最终 exact 上屏时间相对基线（431–434ms，同条件）增加不超过 10% 或 20ms（取较大者）；不得出现越过目标或逆方向的帧。
2. **多 GOP 渐进（浏览器）**：存在多个关键帧的夹具上，若当前画面与目标之间存在关键帧，首个粗帧为该关键帧；否则首个粗帧为 `p + COARSE_STEP_SECONDS` 附近的渐进帧。随后按节流出现中间粗帧；最终 exact 正常上屏；目标位于关键帧上时不产生粗帧。
3. **后退**：后退拖动 / 后退 exact 不产生粗帧；保持当前画面直到目标帧；不得出现目标之后的近似帧；exact 时间相对基线不增加超过 10% 或 20ms。
4. **抢占（自动化）**：模拟 400ms 的 scrub acquire，在途时调用 `endScrub`；断言 exact acquire 不等待被抢占 scrub 完成、exact 上屏，迟到 scrub 帧与粗帧不上屏，`preview.stale.dropped` 增加。同目标复用：在途 scrub 目标与 exact 的 `targetKey` 相同时不 abort，exact 不重复解码。另断言 `updateScrub` 在图层组成变化或目标时间距离 > 2 秒时抢占，近距离同组成时保留 allowStale。
5. **Worker 取消（自动化或浏览器证据）**：远跳 seek 在途时发送 `cancel-requests`；挂起的 `next()` 尽快结束，同源下一 exact 在该 seek 的基线完成时间之前开始；被取消的 seek 不 post 帧 / 粗帧、不写 ring，source lock 已释放。若没有可用的自动化 Worker 缝，用可测 helper + 浏览器 instrumentation 提供等价证据。
6. **多图层**：两层远跳时，粗帧合成只在两层都有候选后原子上屏；任一层缺失时保持当前画面；非 seek 层的精确目标帧可与 seek 层粗帧合成；任一正在 seek 的层最终帧到达后停止粗帧；最终精确合成不混用精确帧与粗帧。
7. **输出一致性**：按需绘制与现有 `CanvasSink` 在 fit / 旋转 / 翻转 / 非等比压缩 / 含 letterbox 的场景下输出几何一致；精确帧不得出现拉伸、裁切或 letterbox 差异；与现有播放 / 导出 / 胶片条路径的回归测试通过。
8. **不回归**：母 Spec 验收 4 的 5s↔6s 场景 p95 ≤50ms；验收 18 / 19 不变；验收 21 按本 Spec 修订后通过；播放、导出、胶片条、音频无回归。
9. **真实浏览器走查**：多 GOP 与单 GOP 夹具各一，冷源与热源各一；记录首个粗帧时间、最终 exact 上屏时间、release 后 exact 启动延迟、`stalePresent` / `stale.dropped` / `coarse.*` 次数；走查不得修改用户项目；临时夹具使用隔离项目，结束后清理或保留待用户决定。
10. **检查**：web `tsc --noEmit`、变更文件 ESLint、timeline 定向测试、web 全量 Vitest 单 worker；本次不触及服务端，不运行服务端测试。

## 已确认决策与实现前验证

2026-12-06 用户明确「按 A 定稿」。以下按 A 与推荐默认值执行；如需改变业务规则或验收口径，必须回写本 Spec 并重新确认。

1. **架构**：采用 A——交互路径迁移到 `VideoSampleSink.samples` 采样流 + 按需绘制；粗帧与最终帧共用一次解码，iterator 可继续前向。B（`canvasesAtTimestamps` + 重新 seek）与 C（只做抢占 + 取消）不采用。
2. **D 后备**：D（自定义 WebCodecs 解码循环）仅作为 `VideoSampleSink.samples()` 取消实测不达标时的后备；启用前必须暂停实现、更新 Spec 并取得用户确认。
3. **渐进观感与参数**：接受正向远跳的快进式粗帧（单 GOP 也有）；`COARSE_STEP_SECONDS = 0.5s`、`COARSE_MIN_INTERVAL_MS = 60ms`；远距离阈值为固定 2 秒（2026-12-07 帧率对齐起取代原 60 项目帧，`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 5.3）。
4. **多图层**：接受「非 seek 层的精确目标帧 + seek 层的粗帧」合成；任一正在 seek 的层最终帧到达即停止粗帧；最终精确合成不混用精确帧与粗帧。
5. **anchor**：anchor 已由 `specs/canvas/timeline/timeline-proxy-era-simplification.md` 删除；正向远跳期间粗帧是唯一近似来源，无渐进路径时保持当前画面直到 exact。
6. **抢占范围**：`endScrub` 除同目标复用外一律抢占；`settlingSession` 仅保留给同目标复用，不再放行过期 scrub 帧；`updateScrub` 保留同组成、近距离的同方向 allowStale。
7. **验收口径**：接受验收 21 修订、单 GOP 首个粗帧 ≤250ms、exact 回退不超过 10% 或 20ms 的阈值；后退路径不做近似。
8. **迁移范围**：交互暂停态 seek / scrub / exact 预览迁移到采样流；胶片条 / 缩略图 / 导出 / 播放等派生路径暂留 `CanvasSink`，使用独立 sink / iterator，不得与交互 iterator 混用；若后续要统一，另立变更。
9. **实现前验证**：实现第一步必须在真实浏览器验证 `VideoSampleSink.samples()` 的 `return()` 能快速结束挂起的 `next()` 并释放 source lock；验证结果写入「当前状态」。若失败，按第 4 节第 6 条启动 D 后备评估，不得直接把 A 的取消假设带进实现。

## 与现有 Spec 的关系

母 Spec `specs/canvas/timeline/timeline-media-engine-architecture.md` 已实现；本 Spec 是其「远跳反馈」线的增量修订，已实现并完成自动化与浏览器验收，实现代码已随 `c379da05` 提交，用户已于 2026-12-06 设为「已实现」。母 Spec 的对应条款与验收 21 已改为引用本 Spec，规则正文以本 Spec 为唯一权威。

| 现有 Spec / 条款 | 处理 |
| --- | --- |
| `specs/canvas/timeline/timeline-media-engine-architecture.md` 第 4 节第 1–2 条「PreviewScheduler：拖动与精确 settle」 | 单飞与每帧请求数不变；allowStale 由本 Spec 第 3 节第 3 条限定为同组成、近距离；粗帧是 job 内的临时通道。 |
| 同 Spec 第 4 节第 4 条（anchor 质量门控） | anchor 已由 `timeline-proxy-era-simplification.md` 删除；本 Spec 第 6 节第 4 条的粗帧成为唯一近似来源，无渐进流时保持当前画面直到 exact。 |
| 同 Spec 第 4 节第 5 条（松手 exact settle） | 最终 exact 仍必须执行；本 Spec 增加「除同目标外抢占在途 job」。 |
| 同 Spec 验收 21「拖动不出现更早的近似帧」 | 按本 Spec 第 6 节第 2 条修订；前进方向允许单调粗帧，后退方向不出现粗帧；anchor 近似已随精简 Spec 删除。 |
| 母 Spec 第 4 节与验收 21 的正文 | 已改为引用本 Spec 第 3 节与第 6 节（第 4 节第 2/4/5 条、验收 21），不在两处各写一套规则；本 Spec 是远跳反馈规则的唯一权威。 |
| `specs/canvas/timeline/timeline-backward-prefill.md` 第 4 节「缓存容量与正确性」第 4 条 | ring 只接受包含目标时间的完整帧，规则由 `timeline-proxy-era-simplification.md` 规则 3.4 接管；粗帧不进入 ring，不作为命中。该 Spec 的方向预填与 settle 预滚已删除。 |
| `specs/canvas/timeline/timeline-backward-prefill.md` 非目标「不恢复旧的 ring 近似帧或 scrub anchor」 | 该条针对旧的 ring 近似与 scrub anchor。本 Spec 的粗帧是新类别、受单调门控，不改 ring 命中；验收 21 的修订以本 Spec 为准。 |
| `specs/archive/canvas-timeline-preview-scrubbing.md` | 已废弃，不适用。 |
| 源加载 / 相邻源预热 / URL Range 流式 | 不属于本 Spec；另立 Spec。 |

## 当前状态

- 2026-12-06 起草，同日按用户授权修订为客户端渐进式架构；用户明确「按 A 定稿」，状态「已确认」。依据是同日只读诊断（夹具 `mxbsq2v7ic2bos`，未修改业务代码、未提交）与 mediabunny 1.61.4 源码核对；本 Spec 尚未实现，未新增测试，未修改任何生产代码或用户项目。
- 2026-12-06 实现前运行时验证已通过：真实浏览器 Worker 中用自建单 GOP 夹具测 `VideoSampleSink.samples()` 取消。100ms 时 `return()` 0.1ms 返回，挂起 `next()` 0ms 内 done，累计 102.3ms；随后同源新采样 70.7ms 出首样本；无取消基线 359.6ms。取消前提成立，继续按 A 实现；验证夹具为临时文件，未进入版本控制，完成后清理。
- 已确认的事实与未验证推断已在上文分开标注。采样流 + 按需绘制的性能、公网 / 低端设备表现尚未验证；本轮开发机浏览器走查结果见下。
- 本 Spec 与 `specs/canvas/timeline/canvas-timeline-node.md`、`specs/canvas/timeline/timeline-backward-prefill.md` 的状态修改已随 `c379da05` 一并提交。

### 2026-12-06 实现完成（已提交 `c379da05`）

- 2026-12-06 用户确认验收完成并将本 Spec 状态设为「已实现」；实现代码已随 `c379da05` 提交，母 Spec 对应条款与 backward-prefill 非目标已同步引用本 Spec。
- 交互暂停态 seek / scrub / exact 迁移为 `VideoSampleSink.samples` 采样流 + 公开 `VideoSample.transform` 按需绘制；exact 输出几何与派生 `CanvasSink` 一致，最终 iterator 继续作为会话前向 iterator。派生路径（播放 / 胶片条 / 缩略图 / 导出）仍用独立 `CanvasSink`。
- 粗帧：`interactive-plan.ts` 承载关键帧 / 渐进起点与单调门控；0.5s 源步长 + 60ms 墙钟；独立 `coarse` 响应与 `onCoarse` 回调；主线程按层收集、全部可见层有候选后原子上屏，任一 seek 层最终帧到达即停止粗帧。
- 粗帧渲染按长边 ≤480px 绘制（独立画布池）。实现中发现全尺寸粗帧绘制会把单 GOP 0→7.6s 的 exact 上屏推迟到约 1950ms，违反验收 1；限制粗帧分辨率后回落到基线以内。该参数只影响近似帧清晰度，exact 几何与质量不变。
- 取消：在途 seek 的 iterator 在 `next()` 挂起前登记，`cancel-requests` 调用 `return()`；取消后不 adopt、不写 ring、不 post 帧或粗帧。
- 调度器：`endScrub` 抢占（同 `targetKey` 复用例外）、`updateScrub` 组成 / >2 秒（帧率对齐前的实现为 >60 个 30fps 项目帧）/ 换向抢占、anchor 抑制、`preview.preempt.*` / `preview.coarse.*` / `preview.stale.dropped` / `preview.anchorSuppressed` 统计。
- 测试：`preview-scheduler.test.ts` 35、`media-session-pool.test.ts` 11、`interactive-plan.test.ts` 9 通过；timeline 定向 834 通过；web 全量 316 文件 / 2915 用例通过；`tsc --noEmit` 通过；变更文件 ESLint 通过。
- 浏览器验收（用户开发服务器 + 真实 Chrome CDP；临时 instrumentation、探针页与夹具已删除）：
  - 单 GOP 双层 0→7.6s：首个粗帧 26ms，5 个粗帧（0.5→6.9s，严格单调且均早于目标），scrub 最终帧 304.8ms、exact 305.3ms。冷源（删除 `noxrea-timeline-source-v1`）首个粗帧 26.2ms、5 个粗帧、exact 313.7ms；热源 exact 305.3ms。同条件关闭粗帧的 A/B 基线 485–492ms；相对本文记录基线 431–434ms 的 10% 上限（≤474ms）同样通过。
  - 多 GOP（临时夹具，关键帧每 1s，真实浏览器 Worker + 生产 helper）：2→6.3s 关键帧 6 严格位于区间内，首个粗帧 6.0s；2→2.9s 无中间关键帧，首个粗帧 2.5s；目标落在关键帧 3.0s 时不产生粗帧；粗帧单调且早于目标。
  - 后退 15→10s：0 个粗帧；scrub 61.7ms、exact 63.4ms。
  - 快速远距拖动 0→12.5s：`preempt.farTarget` 2、`preempt.composition` 1、`preempt.endScrub` 1；7 次 `frame.cancel`，全部过期 scrub acquire 被中止；松手后 31ms 启动 exact acquire、108ms exact 上屏；粗帧原子双层合成，最后一个粗帧 4.25s 后 3.3ms 即被 exact 4.5s 替换。
  - 5→6s 连续拖动：24 次上屏，present gap p95 35.6ms、最大 39.8ms（≤50ms）；0→8.6s 拖动 23 次上屏、最大 gap 45.1ms。
  - 输出一致性：单 GOP / 旋转 90° 元数据 / SAR 4:3 夹具上，`transform` 与 `CanvasSink` 在 fill / contain / cover / 仅宽 / 仅高 / 源尺寸 / 显式 rotate+flip 场景输出尺寸全部一致；像素差为 0，仅旋转夹具 fill 场景出现最大通道差 1（显著像素 0）。
  - 取消：100ms 时 `return()` 0ms 返回，挂起 `next()` 0ms 内 done，累计 101.1ms；取消后同源首样本 42.4ms，无取消基线 228.4ms。
  - 播放冒烟：约 2s 内 48 次 playback 上屏、91 个音频缓冲调度，`engine.play/pause` 正常，无错误。
- 未覆盖 / 待确认：
  - 多 GOP 仅在真实浏览器 Worker 探针验证（项目内三份素材均为单 GOP），未创建隔离项目做时间线 UI 级多 GOP 走查。
  - 导出、胶片条未做新的浏览器走查，依赖既有自动化回归与播放冒烟；母 Spec 验收 18 / 19 由既有测试覆盖。
  - 粗帧长边 480px 为满足验收 1 的实现参数；如用户要求更清晰的粗帧，需要重新评估 exact 时序代价并回写本 Spec。
  - 状态已由用户设为「已实现」；实现代码已随 `c379da05` 提交，母 Spec 与 backward-prefill 的引用修改已同步完成。
