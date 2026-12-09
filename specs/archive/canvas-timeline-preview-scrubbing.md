# 时间线预览拖动会话与预取加速（Timeline Preview Scrubbing）

状态：已废弃（2026-12-04 用户确认 `specs/canvas/timeline/timeline-media-engine-architecture.md` 后，本文的预览拖动、媒体元素池、字节预热与 Canvas2D 轻预览实现约束整体由新 Spec 替代。本文保留为历史决策与证据记录，不再作为新实现依据。）

证据标记约定：“已验证事实”指静态代码或既有抓包可直接复核；文中这些证据只能证明机制存在，不能证明它们是点击到出帧提速的根因。根因归属仍需浏览器实测。

## 目标

在不新增服务端视频转码、代理、雪碧图或媒体任务的前提下，让时间线编辑器在标尺/播放头点击和拖动时更快呈现目标片段画面：

1. 把“拖动中的即时画面反馈”与“松手后的精确帧提交”拆成两条语义明确的路径。
2. 复用已加载的媒体元素与已解析的播放地址，减少跳出活动窗口后同 URL 片段的 `src`/`load()`/metadata 等待。
3. 在当前片段附近提前预热字节范围和预取媒体元素，让后续片段更接近“已就绪”。
4. 跨源准备期间按现有权威保留最后一次有效画面，不伪造目标帧；本次不实现目标海报覆盖。
5. 保持现有暂停态、播放态帧门控、单飞 seek、音频图和导出语义的正确性；只对新增的轻预览路径定义明确例外。

## 范围

- `web/src/features/canvas/timeline/editor/TimelineEditor.tsx`：scrubbing 会话的创建、状态同步、键盘定位与命令分发。
- `web/src/features/canvas/timeline/editor/TimelineTracks.tsx`：标尺/播放头指针交互的 begin/move/end 接线；不改变片段选择和裁剪会话。
- `web/src/features/canvas/timeline/preview/engine.ts`：`previewFrame`/`commitSeek` 接口、会话生命周期、已有逻辑槽复用、字节预热与门控例外。
- `web/src/features/canvas/timeline/preview/engine.ts` 内的 runtime 级字节预热；仅在本次编辑器挂载内存在。海报覆盖层已确认不实现，不进入范围。
- 相关 web 单测、组件测试、真实浏览器性能走查。

## 非目标

- 不新增服务端转码档位、视频代理、雪碧图、ffmpeg 任务或新路由；不执行数据库迁移。
- 不改变 `specs/canvas/timeline/canvas-timeline-node.md` 3「时间线文档结构」及「技术影响」中定义的文档模型、持久化、素材引用台账、上传、导出计划与导出产物。
- 不为时间线预览引入 WebCodecs/Mediabunny 帧解码通道；`specs/canvas/timeline/canvas-timeline-node.md` 10.15.3「片段缩略条」的胶片与画布视频预览各自保持既有归属。
- 不改变 `specs/canvas/timeline/canvas-timeline-node.md` 10.20.1「用户显式定位」的暂停语义：点击/拖动仍先暂停，本文不授权松手恢复播放。
- 不改变 `specs/canvas/timeline/canvas-timeline-node.md` 5.3「预览媒体预算」与已确认决策第 8 条「预览预取」：最多 4 个 `<video>` + 4 个 `<audio>`；图片解码缓存仍由既有规则约束。
- 不新增跨 feature 公共 API、全局单例、`window` 事件或持久化状态；`features/canvas/timeline/editor` 与 `features/canvas/timeline/preview` 之间仍走同 feature 内部命令端口。
- 不处理 Firefox/Safari 兼容性；目标仍是桌面 Chrome/Edge。

## 已验证事实与推断边界

### 已验证事实（静态代码证据）

1. 即梦时间线的全屏编辑器与普通时间线节点使用同一 `TimelinePreviewSurface` 运行时，不是另一套媒体引擎。其全屏滑杆通过 `beginScrubbing`/`seek`/`endScrubbing` 接口驱动该运行时（`.claude/tmp-jp-3518.pretty.js:196`、`:212`）。
2. 即梦拖动中把最新位置存在会话里，用 `requestAnimationFrame` 合并后调用 `previewFrame`；松手再提交一次带 latest-wins 作废语义的精确 `commitSeek`（`.claude/tmp-jp-selected-preview.pretty.js:1173-1215`）。同一最终 URL 的 `previewFrame` 走 `fastSeek` 且不等待 `seeked`；跨 URL 的 `previewFrame` 已会等待 metadata/`seeked`/`loadeddata`，因此「只有松手才做精确 seek」不成立。
3. 同一视频源上的 `previewFrame` 只写 `fastSeek`/`currentTime` 并立即返回，不等待 `seeked`；跨源 `previewFrame` 走同步准备并等待 metadata/`seeked`/`loadeddata`（`.claude/tmp-jp-selected-preview.pretty.js:127-139`、`:232-240`、`:903-925`）。目标海报只用于定位/悬停跨源的可信反馈；播放中跨片段过渡会跳过海报（`:451`、`:522`、`:549-551`）。
4. 即梦的 video 元素池按 `dataset.timelineUrl === source.url` 复用，再取空闲元素或 LRU 元素；预取最多 4 个后续片段，并对附近 URL 做前 5 MiB 的 Range 预热（`.claude/tmp-jp-selected-preview.pretty.js:5-55`、`:578-591`、`:593-675`）。这些机制可减少重建与首字节等待，但在本项目中收益仍待实测。
5. 即梦的精确提交链仍等待 metadata、`seeked`/`loadeddata`，并用 `requestVideoFrameCallback` 确认实际帧提交；同 URL 快路径通过 `fastSeek` 与不等待 `seeked` 提供反馈，跨 URL 路径仍等待完成。等待期的海报只在定位/悬停且具备 `posterUrl` 时出现，不能把播放中跨片段过渡也说成海报覆盖（`.claude/tmp-jp-selected-preview.pretty.js:874-926`、`:451`、`:522`、`:549-551`）。
6. 即梦的 WebCodecs/Mediabunny `framePreviews` 属于素材悬浮进度条/画布视频预览，不参与时间线监视器（`.claude/pretty-canvas-core.7bcc44f6bf.js.js:37403-37616`、`.claude/tmp-jp-1573.pretty.js:775-890`）。
7. 本地 `TimelineTracks.beginSeek` 对 pointerdown/move/up 都调用同一个 `onSeek`，`TimelineEditor.seek` 再调用 `engine.seek`（`web/src/features/canvas/timeline/editor/TimelineTracks.tsx:776-842`、`TimelineEditor.tsx:636-647`）。
8. 本地 `TimelinePreviewEngine.seek` 在播放/`starting` 时先经统一停止路径暂停；暂停态后续 seek 只更新 `pausedTime`、同步槽位、应用时间与调度绘制，不会逐帧重复暂停/释放槽位。槽位以 `trackId:clipId` 建键，角色变化复用已有槽；只有离开活动窗口的键释放并 `removeAttribute("src")`/`load()`，缺失键才新建并解析 URL（`web/src/features/canvas/timeline/preview/engine.ts:269-279`、`:297-309`、`:686-702`、`:815-824`、`:933-945`）。
9. 本地暂停绘制要求所有有视觉片段的轨道同时命中严格目标时间，任一轨慢就保留上一帧（`engine.ts:1085-1159`）；绘制经可见 canvas 的 `clearRect`/`fillRect`/逐轨 `drawImage`（`engine.ts:1030-1076`）。
10. 既有网络抓包 `.claude/tmp-runtime-capture.json` 未覆盖时间线点击；REA 没有可用 CDP 端点。本轮没有端到端逐毫秒耗时数据。
11. 即梦的资源选档结果决定写入 runtime 的 `url`，而该 `url` 决定 `previewFrame` 的同 URL 快路径是否命中；因此选档通过 URL 身份影响复用命中，但用户已确认双方素材同为 720p，不能把选档当作独立的运行时速度差主因（`.claude/tmp-jp-selected-preview.pretty.js:1057`、`:1070-1073`、`:133-134`）。
12. 即梦视觉层只同步单个当前 clip，音轨仍逐轨并行等待 `Promise.all`；`showPosterUntilFirstFrame` 只在当前 active video 不匹配、未处于 active buffer 或 hidden 且存在 `posterUrl` 时兜底（`.claude/tmp-jp-selected-preview.pretty.js:500`、`:504`、`:532-547`、`:549-551`）。

### 尚未验证的推断

- 即梦 5 MiB Range 预热在当前云桶与我们的存储后端上能否带来同等收益。
- DOM 海报覆盖层是否能在不改变最终 canvas 合成、多轨 alpha/contain、图片合成与导出一致性的前提下提供可信反馈。
- 是否已有覆盖全部用户视频素材的海报派生链路；本地时间线模型未发现视频 `posterUrl` 字段，海报方案当前无可验证来源。
- 点击到出帧的耗时中，签名解析、Range 首字节、长 GOP seek、画布重绘各占多少，尚未实测。

## 业务规则

### 1. 会话模型

1. 时间线定位会话以 `pending` 开始（标尺/播放头按下）：首次 `pointermove` 转为 `scrub`，无移动的 `pointerup` 转为 `commit`，键盘定位直接进入 `commit`，结束或取消后为 `inactive`。
2. `pointerdown` 在可定位区域立即创建 `pending` 会话并暂停预览（`specs/canvas/timeline/canvas-timeline-node.md` 10.20.1「用户显式定位」）；播放头位置即时更新的具体时机本次按默认口径保持现有实现：播放头位置更新时机不改。范围与决策记录见“已确认决策”。
3. `pointermove` 只更新会话中的最新时间，用 `requestAnimationFrame` 合并；每帧最多调用一次轻预览。拖动中不得写撤销历史、不得提交草稿、不得改变片段数据或导出计划。
4. `pointerup` 提交最终时间一次；无移动时按 `commit` 处理，有移动时先结束 scrubbing 再提交。`pointercancel`、失焦等非指针取消场景丢弃最新位置并结束会话，不提交额外 seek；会话中已应用的轻预览画面不回滚，等待下一次显式定位或提交覆盖。
5. 键盘定位沿用 `commit`：暂停后做一次精确提交，不进入 scrubbing。
6. 同一播放头视觉状态不能被多个会话同时拥有；新会话开始时旧会话必须失效，晚到的异步结果按会话代数丢弃。

### 2. 轻预览（previewFrame）

1. `previewFrame(time)` 是即时反馈路径，不代表“目标帧已精确解码完成”。它只负责让已有媒体元素朝目标时间尽快收敛；目标源未就绪时不伪造目标帧。
2. 目标视频与当前活动元素同源（同一最终播放 URL/资源身份）且元素不在 `seeking` 时：暂停视频、写入源内目标时间；浏览器可用 `fastSeek` 时优先调用，否则写 `currentTime`；不等待 `seeked` 即返回。元素在 `seeking` 时只更新会话最新时间，不重写 `currentTime`；`seeked` 后按最新时间应用（`specs/canvas/timeline/canvas-timeline-node.md` 10.9.4「暂停态 seek 帧门控与合并」第 3 条「seek 单飞」、10.14.1「重定位单飞」第 3 条「暂停态在途 seek」）。
3. 同源轻预览期间可以暂时显示上一次已提交帧或浏览器解码出的新帧；不得把它标记为“目标帧已精确就绪”，也不得触发依赖精确帧的导出/截图逻辑。
4. 目标视频与当前活动元素跨源时：按 `specs/canvas/timeline/canvas-timeline-node.md` 10.9.4「暂停态 seek 帧门控与合并」第 1 条「闪黑修复」保留最后一次有效画面，同时在后台准备目标元素。目标海报覆盖等待期的方案本次已确认不实现；海报覆盖继续按既有 Spec 的默认行为处理。
5. 目标为图片时：按 `specs/canvas/timeline/canvas-timeline-node.md` 10.9.4「暂停态 seek 帧门控与合并」第 2 条「就绪判定」使用既有图片解码缓存；缓存命中则立即绘制目标图片，未命中则保留上一有效帧，不阻塞其它轨道。
6. 纯音频片段没有视觉层；轻预览不改变音频输出，不要求海报，仍遵守 `specs/canvas/timeline/canvas-timeline-node.md` 10.20.1「用户显式定位」的暂停语义。
7. 轻预览路径不得阻塞等待签名解析、元数据或帧事件；只复用现有已就绪媒体元素与缓存，重解析、新元素和释放只允许发生在后台准备/预取路径。

### 3. 精确提交（commitSeek）

1. 松手或单击的精确提交以 `specs/canvas/timeline/canvas-timeline-node.md` 10.9.4「暂停态 seek 帧门控与合并」第 2 条「就绪判定」为通过/失败条件；`requestVideoFrameCallback` 只作为可用时的可选可观测信号，不作为完成条件。
2. 提交期间不得先清黑；等待画面沿用规则 2 第 3–4 条的轻预览语义，本节不重复权威 Spec 正文。
3. 提交有最新请求优先语义：新提交使更早的暂停/定位链失效；废弃链的异步完成不得覆盖新目标，并遵守 `specs/canvas/timeline/canvas-timeline-node.md` 10.14.1「重定位单飞」第 3 条「暂停态在途 seek」。
4. 提交完成后会话生命周期结束；播放状态保持暂停，不因 scrubbing 自动恢复播放。本文不授权恢复播放；是否改为“仅拖动前正在播放时恢复播放”按已确认决策保持暂停，不实现恢复播放。
5. 精确提交失败时按 `specs/canvas/timeline/canvas-timeline-node.md` 10.9.4「暂停态 seek 帧门控与合并」第 1 条「闪黑修复」保留最后一次有效画面，并给出错误提示；不静默回退到旧视频帧、不无限重试同一失败地址。

### 4. 元素池与身份复用

1. 保留 `specs/canvas/timeline/canvas-timeline-node.md` 5.3「预览媒体预算」的 `${trackId}:${clipId}` 逻辑槽位键与每轨「当前 + 下一片段」预算语义。本次不在逻辑槽之外新增物理元素池：角色变化与相邻片段切换已复用同一逻辑槽，跨逻辑槽移动物理元素会与 WebAudio `MediaElementAudioSourceNode` 的元素绑定冲突。
2. 活动元素切换片段时，目标逻辑槽在后台完成 `src`、元数据与目标时间 seek；等待画面沿用规则 2，不引入海报作为既有行为。
3. 角色变化不得触发无意义的 `src`/`load()`；只有来源身份变化、签名刷新失败或元素错误才换源。
4. 媒体元素总数仍受 `specs/canvas/timeline/canvas-timeline-node.md` 5.3「预览媒体预算」与已确认决策第 8 条「预览预取」约束；预算不足时放弃预取，不驱逐正在 active 或提交中的元素，也不改变每轨「当前 + 下一片段」的释放语义。
5. 签名地址刷新仍复用 `web/src/lib/file-access/` 的既有重试与 forceRefresh 约定；本文不新增第二套地址缓存。

### 5. 预热与预取

1. 编辑器挂载期间维护一个 runtime 级字节预热器：对当前及邻近最多 3 个视频 URL 发起前 5 MiB 的 HTTP Range 预热；以逻辑媒体地址为身份，同一地址只预热一个已解析 URL，刷新后的签名 URL 视为新身份，失败不写永久负缓存。
2. 预热并发上限 4；字节请求的凭据复用 `web/src/lib/file-access/` 的 `credentialsForDelivery`；页面卸载、节点切换、会话/账号切换与地址描述变更时中止在途预热请求，播放头移动不中止预热。预热不得改变媒体元素预算，也不得占用服务端 ffmpeg 池。
3. 现有逻辑槽模型已为每个可视/音频轨保留「当前 + 下一片段」，预算为 4 视频 + 4 音频；本次不另建第二套预取池。跨源目标的后台准备与轻预览会话互不阻塞，等待期保留上一有效画面。
4. 预取按播放头邻近度排序；焦点变化时重新排序，已在途的无关预取可被取消。取消只丢弃尚未提升的 standby 元素，不影响 active。
5. 预取失败只取消该片段的预取资格，不把源标记为永久不可用；正式提交时仍可重新尝试。

### 6. 绘制与门控例外

1. `specs/canvas/timeline/canvas-timeline-node.md` 10.9.4「暂停态 seek 帧门控与合并」第 2 条「就绪判定」继续作为“精确帧已就绪”的单一权威；本文不得复制或改写其正文。
2. 轻预览路径不要求所有可视轨同时命中严格目标时间；它只提供即时反馈，不产生“最终帧已完成”的结论。任一轨道触发整帧重绘时，目标未就绪的可视轨必须沿用该轨最后一次可绘制帧参与本次合成，不得因本轨跳过而丢失整层内容；就绪轨绘制新帧后更新本轨快照。逐轨保留是规则 6.2「不要求所有轨同步命中」在多轨 canvas 合成中的实现前提。
3. 精确提交路径继续遵守 `specs/canvas/timeline/canvas-timeline-node.md` 10.9.4「暂停态 seek 帧门控与合并」、10.13「播放态绘制帧门控」（可绘制判定引用 10.9.4.2）、10.14.1「重定位单飞」与 10.20.1「用户显式定位」；海报覆盖不是既有行为，本次不实现。
4. canvas 绘制仍是最终呈现路径；不因本节改成 DOM 合成，也不新增 DOM 海报覆盖层，避免破坏多轨 alpha、contain 与导出一致性。逐轨快照只作为引擎内部帧缓冲，按轨道身份与 backing 尺寸维护，尺寸变化或轨道/片段离开活动窗口时失效；不得把它当作目标帧已精确就绪的证据，也不得用于导出。若后续实测证明 canvas 重绘成为主瓶颈，需另立 Spec。

### 7. 时序与可观测性

1. 会话内记录以下事件（仅开发/走查用途，不写持久化、不上报）：按下时间、最新位置更新时间、`previewFrame` 调用时间、精确提交开始/派发完成时间、首个精确帧提交时间。本次不实现海报覆盖，不记录海报显示事件。
2. 按已确认决策，走查必须同时记录“画面开始跟随播放头”和“目标精确帧上屏”两个时间点，禁止只用一个指标宣称提速。
3. 新增预热/预取不得引入可观测的长任务；长任务的判定沿用仓库既有性能基线，不在此另设数值阈值。

## 技术影响

### 前端

- `TimelineTracks`：把 `onSeek` 拆成 `onSeekBegin`/`onSeekPreview`/`onSeekCommit`（命名以实现契约为准），保留 rAF 合并与窗口级指针会话；标尺、播放头手柄、键盘定位共用同一语义。
- `TimelineEditor`：持有会话代数与最新时间，调用引擎的 `previewFrame`/`commitSeek`/`cancelScrub`，同步播放头 UI；不改变 `setPlaying(false)` 的既有暂停结果。
- `preview/engine.ts`：新增 `beginScrub`/`previewFrame`/`commitSeek`、会话生命周期与 runtime 级字节预热；保留现有 `seek`/`play`/`pause`/`setData` 公共契约，除非实现前发现必须变更并更新所有调用方。
- `preview/engine.ts` 内复用 `web/src/lib/file-access/` 的 `credentialsForDelivery` 与地址变更信号，不新增全局模块。
- 海报层：本次确认不实现；不新增海报来源、覆盖层或持久化字段。
- 测试：引擎层覆盖会话轻预览、会话作废、签名刷新后的 Range 预热、Range 预热取消与分发凭据；组件层覆盖 pointerdown/move/up 与会话取消；真实浏览器走查按已确认决策执行。

### 后端与数据

- 不新增服务端路由、任务、表、迁移或派生命名空间。
- 不改变时间线文档 schema、保存、台账、剪贴板或导出产物。
- Range 读取继续使用既有文件访问链路；不改变 S3/MinIO CORS 要求。视频海报 `?w=` 本次不进入实现范围。

### 性能与边界

- 5 MiB Range 预热和最多 4 个后续片段预取会增加网络请求与浏览器解码开销；浏览器走查需覆盖窄带/桶慢速场景，验证不阻塞 active 播放与 UI 响应，但不新增自动化网络限速套件。
- 跨源目标未就绪时默认保留上一有效帧，并在走查中记录；不得伪造目标帧。
- 同源轻预览若浏览器立即呈现旧帧，属于等待期的合法反馈；只有精确提交完成才算目标帧上屏。
- 多可视轨同时跨源时，等待画面沿用既有绘制不变量；精确提交的可绘制判定引用 `specs/canvas/timeline/canvas-timeline-node.md` 10.9.4「暂停态 seek 帧门控与合并」第 2 条「就绪判定」。

## 异常与边界

1. 浏览器不支持 `fastSeek` 或视频未加载元数据：回退写 `currentTime`（可能仅更新目标时间而不立即出帧）；不支持 `requestVideoFrameCallback`：精确提交的可绘制判定不依赖该信号。
2. 签名地址过期、403/404：按 `specs/storage/storage-signed-direct-delivery.md` 规则 3.6「媒体元素失败重试」的 forceRefresh 与失败分类处理；预热失败不直接判源不可用。
3. 跨源目标未就绪：默认按 `specs/canvas/timeline/canvas-timeline-node.md` 10.9.4「暂停态 seek 帧门控与合并」第 1 条「闪黑修复」保留上一有效帧；精确提交继续尝试视频，不因此阻断。
4. 拖动中编辑器卸载、切到别的节点、会话/账号切换：取消 rAF、会话、预热请求与在途预取；晚到结果不得写新会话状态。
5. 预算耗尽或浏览器拒绝额外媒体元素：放弃预取，保留 active；轻预览复用已有元素，因此仍可工作。
6. 多轨视频目标分别属于不同源：每轨独立做同源判断；等待新帧的轨沿用本轨最后一次可绘制帧，不把旧轨帧冒充当前目标帧，也不让等待轨冻结其它轨反馈。最终提交的可绘制判定引用 `specs/canvas/timeline/canvas-timeline-node.md` 10.9.4「暂停态 seek 帧门控与合并」第 2 条「就绪判定」。
7. 纯图片/纯音频时间线：纯图片按解码缓存处理；纯音频没有视觉轻预览，只更新播放头并保持暂停。
8. 播放中用户显式定位：继续按 `specs/canvas/timeline/canvas-timeline-node.md` 10.20.1「用户显式定位」先暂停；本文不授权恢复播放。

## 验收标准

1. 单击标尺后按既有实现更新播放头位置；轻预览开始时间可观测；精确帧上屏时间可记录，与现状的对比在采集基线后执行。播放头即时更新的额外要求本次不实现。
2. 拖动标尺/播放头时，画面在拖动过程中持续朝播放头更新；移动事件经 rAF 合并，每帧最多一次轻预览；不出现新元素重建导致的黑屏。两条视频轨的时间区间重叠且一轨先完成 seek 时，另一轨仍显示其最后一次可绘制帧，整帧不被清空成黑底。
3. 同源连续 seek 在元素非 `seeking` 时遵守 `specs/canvas/timeline/canvas-timeline-node.md` 10.9.4「暂停态 seek 帧门控与合并」第 3 条「seek 单飞」；跨片段但同一最终 URL 的逻辑槽优先复用同一物理元素。
4. 跨源切换时按 `specs/canvas/timeline/canvas-timeline-node.md` 10.9.4「暂停态 seek 帧门控与合并」第 1 条「闪黑修复」保留最后一次有效画面；不伪造目标帧。海报覆盖本次不实现。
5. 松手/键盘定位后完成一次精确提交；提交按 `specs/canvas/timeline/canvas-timeline-node.md` 10.9.4「暂停态 seek 帧门控与合并」第 2 条「就绪判定」判定；晚到的旧提交不覆盖新目标；rVFC 仅作可选观测信号。
6. 字节预热器只预热当前附近最多 3 个 URL、前 5 MiB、并发 ≤4；卸载与会话/账号/来源切换后在途请求被中止，scrub 会话结束不因本条取消预热。
7. 预算不足时 active 不受影响，沿用既有 4 视频 + 4 音频与每轨「当前 + 下一片段」语义；预取失败不会让源进入永久失败态。
8. 不采用 DOM 合成替代 canvas。不实现 DOM 海报覆盖层；`specs/canvas/timeline/canvas-timeline-node.md` 10.9.4「暂停态 seek 帧门控与合并」、10.13「播放态绘制帧门控」、10.14.1「重定位单飞」与 10.20.1「用户显式定位」的既有测试全部不回归。
9. 编辑器关闭后媒体元素、预热请求、rAF 与已启用的海报资源全部释放；无跨会话残留；不写文档、localStorage、sessionStorage 或全局状态。
10. 自动化检查串行执行：web `tsc --noEmit`、变更文件 ESLint、timeline 定向测试、web 全量 Vitest 单 worker；服务端测试不执行（本次不触及服务端链路）。
11. 真实浏览器走查：至少覆盖同源拖动、跨源拖动、2 视频 + 2 音频、纯图片、慢 seek、取消拖动、播放中点击暂停；记录“开始跟随”和“精确帧上屏”两类时间数据，并回归明暗主题与 `specs/canvas/timeline/canvas-timeline-node.md` 10.12 的跟随/可见性规则。

## 与现有 Spec 的关系

- `specs/canvas/timeline/canvas-timeline-node.md` 5.3「预览媒体预算」与已确认决策第 8 条「预览预取」：逻辑槽位与 4 视频 + 4 音频预算归其所有；本文只在槽位内加入物理元素身份复用策略。
- `specs/canvas/timeline/canvas-timeline-node.md` 10.9.4「暂停态 seek 帧门控与合并」第 1 条「闪黑修复」、第 2 条「就绪判定」与第 3 条「seek 单飞」：等待画面、精确帧判定与在途 seek 的唯一权威；本文只定义不绕过它们的轻预览会话。
- `specs/canvas/timeline/canvas-timeline-node.md` 10.9.6「已确认决策」第 2 条「闪黑根因修复」：不采用遮盖/占位图兜底是既有确认决策；本文中的海报覆盖方案需用户重新确认后才可进入规则正文。
- `specs/canvas/timeline/canvas-timeline-node.md` 10.13「播放态绘制帧门控」第 1 条「绘制不变量」：播放绘制的等待画面归其所有；本文不改写。
- `specs/canvas/timeline/canvas-timeline-node.md` 10.14.1「重定位单飞」第 3 条「暂停态在途 seek」：在途 seek 后的最新目标应用归其所有；本文不在 scrubbing 中另设覆盖式写入。
- `specs/canvas/timeline/canvas-timeline-node.md` 10.20.1「用户显式定位」第 1 条「先暂停」：用户定位先暂停归其所有；本文不授权恢复播放。
- `specs/canvas/timeline/canvas-timeline-node.md` 10.9.6「已确认决策」第 2 条之外的海报来源问题：本地时间线模型未发现视频 `posterUrl`；本次确认不实现海报覆盖，来源与规则归属问题不进入实现范围。
- `specs/canvas/canvas-drag-preview-session.md`：会话内轻量预览与最终提交分离仅作为设计思想参考；本文不引用其节点位移、吸附或历史规则正文。
- `specs/storage/storage-signed-direct-delivery.md` 规则 3.6「媒体元素失败重试」：签名刷新与失败分类归其所有；本文只消费既有入口。
- `specs/storage/storage-s3-backend.md`：桶 CORS/ACAO 与部署要求归其所有；本文只新增客户端 Range 预热消费方。
- `specs/canvas/canvas-media-resolution-lod.md`：海报 `?w=` 与卡片/Explorer 缩略归其所有；本文不新增持久化分辨率字段。
- `specs/media/media-processing-concurrency.md` 第 8 章「缩略图宽度档位与视频海报母版」：服务端海报与预览产物边界归其所有；本文不新增服务端 ffmpeg 任务或预览产物。
- `specs/canvas/canvas-editing-panel-pointer-sessions.md`：窗口级指针会话的取消/失焦/卸载清理归其所有；本文不复制其正文，只要求标尺/播放头会话遵守。
- `specs/web/web-module-contracts.md`：模块归属与跨 feature 边界归其所有；新增运行时仍属于 `features/canvas` 内部，不新增跨 feature 公共 API。

## 已确认决策（2026-11-22）

用户以“确认，开始实现”批准方案 A。以下 7 项按 Spec 的默认口径实现：

1. **恢复播放**：保持现有暂停语义，不实现松手恢复播放。
2. **海报作为跨源等待画面**：不实现目标海报覆盖；跨源等待沿用既有“保留最后一次有效画面”规则。
3. **同源轻预览的覆盖强度**：接受同源 `fastSeek` 的近似帧反馈，单独记录精确帧上屏；精确提交仍以既有“就绪判定”为单一权威。
4. **字节预热范围**：前 5 MiB、当前附近最多 3 个视频 URL、并发 4 作为首版参数。
5. **预算调整**：保持 4 视频 + 4 音频预算不变，只通过身份复用减少重建。
6. **验证口径**：真实浏览器走查作为验收必要条件；实现前无法获得严格现状基线时，以“开始跟随”和“精确帧上屏”两类时间点及既有回归作为验收证据。
7. **播放头即时更新**：本次不引入额外即时更新语义，保持现有播放头位置更新时机。

## 当前状态

- 2026-12-01 最终走查与状态回写（用户选择「先补齐走查」）：预览标签页（localhost:3000，画布 `mtxij9lscl5m0a`，未保存草稿）在时间线编辑器复核标尺拖动：合成 PointerEvent 按 rAF 合并路径连续改变播放头，预览 canvas 指纹在拖动过程中发生变化，松手后再次变化，过程 `console.error` 与未捕获错误均为 0；9% 像素为画布黑底（画幅外区域），未见整幅黑屏。此前记录的可见页面原生 rAF 五类事件、慢 seek、latest-wins、纯图片、Range 预热与卸载清理均已取得浏览器证据；2026-11-29 双轨拖动闪黑修复仅有静态/单测覆盖，本轮仅验证拖动中画面持续变化与无整幅黑屏，未在真实浏览器中构造两轨错位 seek。代码已提交（b8baf050/e361f0f2）；用户确认按现有证据验收后本文状态改为「已实现」，上述未验证项保留为已知缺口，push 未进行。
- 2026-11-22 用户明确确认并开始实现授权；本文状态由用户设置为「已确认」。用户确认默认口径：不恢复播放、不实现海报、保持预算、走查必需、播放头时机不变。
- 实现进度：会话拆分、轻预览、精确提交入口与 5 MiB Range 预热已写入工作区；`tsc`、变更文件 ESLint、timeline 定向测试（85 项）已通过，全量 web Vitest 仍有与本次改动无关的既有失败。
- 2026-11-22 浏览器走查：打开 1 视频轨 + 1 音频轨时间线；点击标尺 15s，播放头即时变为 `00:15:00`，canvas 首次变化约 379ms（采样间隔 16ms）；播放中点击标尺改为 `00:25:00`，按钮回到“播放”，确认显式定位先暂停；目标帧精确到源时间的逐帧时序未建立，跨源/慢 seek/纯图片/取消拖动等场景尚未逐项走查。
- 走查中还观察到预览画布中未见挂载的 `<video>` 元素（媒体元素由引擎持有但未接入 DOM），因此“开始跟随/精确帧上屏”的严格口径无法仅凭 DOM 事件确认；不据此宣称性能根因已消除。验收记录待补齐，当前不标记为“已实现”。
- 2026-11-22 根因补修（仅静态/单测验证，未新增浏览器走查）：图片位图结算在 scrub 会话内改走轻量门控与调度，解码完成不再等待下一次指针事件；字节预热改为从播放头邻近的逻辑片段分类、按距离排序并上限 3 URL，保留候选的专属 Range 中止器不被重排误取消，无关候选与会话/账号地址失效按代次中止，媒体元素加载/seek 不受影响。已补聚焦单测覆盖图片结算上屏、排序与上限、重排取消/保留、全局失效、dedupe、签名刷新与 dispose。定向检查：`engine-preview.test.ts` 47/47 通过；变更文件 ESLint 与 `tsc --noEmit` 无相关错误。Spec 状态不变，浏览器验收缺口仍按后续走查记录处理。
- 2026-11-22 会话生命周期补修（仅静态/单测验证，未新增浏览器走查）：`pointercancel` / `blur` / `Escape` 统一收敛到带单飞守卫的 `endSeekSession(true)`，取消时不提交额外 seek；引擎新增 `cancelScrub()`，清除会话代次与轻预览 rAF，保留最后一帧和播放头位置；`beginScrub` 改为单次武装代次，移除重复自增。新增会话内 `ScrubTiming` 记录指针按下、最新位置、`previewFrame`、精确提交开始/完成与首个精确帧上屏五个时间点，不写存储或日志。回归覆盖：取消后 pointermove/up 不再预览/提交、计时字段只记录一次（“迟到 seeked”不变量的准确表述与用例见 2026-11-22 审计修复记录）。`TimelineTracks.test.tsx` 51/51、`engine-preview.test.ts` 47/47、timeline + audio 定向 29 文件 / 429 项、全量 web Vitest 单 worker 266 文件 / 2376 项全部通过；`tsc --noEmit` 与改动文件 ESLint 通过。Spec 状态不变，浏览器验收缺口仍待走查。
- 2026-11-22 浏览器走查续（同一 dev server、`http://localhost:3000/canvas/mtxij9lscl5m0a`；不改变文档、不保存、不提交）：
  - 观测方法：通过浏览器 `canvas[aria-label="时间线预览"].getImageData()` 指纹逐帧采样，临时 patch `HTMLMediaElement.prototype.currentTime` 记录媒体 seek，合成带 `isPrimary: true` 的窗口级 PointerEvent；“开始跟随”以播放头时间变化与媒体轻预览写入为证据，“精确帧上屏”以 `pointerup` 后媒体目标源时间写入与 canvas 指纹变化为证据。已有时间线为 2 视频 + 1 图片（可视轨）+ 1 音频，标尺 24 px/s；近期视频片段边界约在 7s / 18s。
  - 同源片段轻预览（重新打开编辑器后，初始 15s；标尺 5s 按下→10s→15s 拖动并松手，目标均落在同一个 `24feaaee...` 视频片段）：播放头在约 80ms 到 5s、164ms 到 10s、237ms 到 15s；同名视频 `currentTime` 在约 2ms 写 0、89ms 写 2.933、247ms 写 7.933（15s 对应的目标源时间），canvas 指纹在本次拖动期间未出现全黑帧，最终停在目标帧。**未观察到“拖动中画面持续朝播放头变化”**：该场景 canvas 指纹在拖动期间未变化，仅在提交后变化，因此验收标准 2 的这一条未通过；不能以“开始跟随（播放头/媒体）”替代“画面跟随”。
  - 前一走查（初始 15s；5s→10s→15s）的 canvas 指纹首次变化约 73ms、第二次变化约 502ms；但同轮未记录媒体源时间，不能据此断言第二次变化就是精确目标帧。该数据仅作为“曾观察到中间帧变化”的弱证据，不用于豁免当前缺口。
  - 跨源片段轻预览（初始 15s；5s→10s→15s）：音频约 2ms 写 5s，当前视频约 1ms 写 5s，目标视频约 78ms 写 2.933、273ms 写 7.933；提交前 canvas 保持上一有效帧，提交后目标帧上屏，没有新增 `<video>` / 海报 `<img>` 到 DOM，预览舞台仅一个 canvas。该路径等待期保留画面与无 DOM 覆盖成立。
  - `pointercancel` / `blur`：按下 5s 并移到 10s 后取消，再移动并 `pointerup` 到 15s，播放头停在 10s；blur 同样停在最后轻预览位置，无额外提交。`Escape` 取消时编辑器仍打开，后续指针事件不提交。取消拖动路径成立。
  - 播放中点击：先播放（按钮为“暂停”，时间从 00:18:05 推进到 00:18:17，canvas 指纹变化），点击标尺 5s 后按钮回到“播放”、时间 00:05:00、canvas 变为目标帧；主动定位先暂停成立。
  - 明暗主题：dark/light 切换后 editor 仍可用，light 下重复跨片段拖动，播放头与媒体 seek 序列成立；dark 已恢复。10.12 的“拖动中 `scrollLeft` 不变”在本次 5s→10s 拖动中通过（前后均 0），但安全带、Home/End、Shift 方向键、播放跟随与不同视口尚未逐项走查。
  - 未覆盖：2 视频 + 2 音频（当前文档 1 视频轨 + 1 音频轨，需向草稿添加源但不保存，或另建临时数据）、慢 seek 可控限速、纯图片时间线、Range 预热参数与取消的浏览器网络证据、精确提交 latest-wins、会话五类事件埋点、编辑器卸载清理、窄带 active 不受影响。后台审查提出这些缺口；不得把静态证据或单测替代浏览器验收。
  - 浏览器证据曾认为“画面开始跟随”尚未达标；根因是 `previewFrame()` 只写 `pausedTime`、同步槽位并调用 `seekSlot()`，媒体时间虽更新，目标帧不会经既有暂停态整帧绘制调度上屏。已按根因新增独立轻预览调度：仅当前视觉槽已解码到目标源时间（一帧容差）、`readyState >= 2` 且不在 `seeking` 时调用 `drawAtTime()`；不调用精确提交的 `pausedFrameReady()`，不伪造目标帧，不写持久化状态。`commitSeek()` / `seek()` / `play()` / `setData()` / `dispose()` 都会停止轻预览调度。
  - 修复后检查：`tsc --noEmit`、变更文件 ESLint、timeline 定向测试（25 文件 / 355 项）通过；全量 web Vitest 单 worker 为 5 文件 / 13 项失败，属于此前记录的既有失败集合，未出现 timeline 新增失败。浏览器复核中，播放头从 00:24:25 拖到 00:05:00/00:10:00/00:15:00 时，预览 canvas 指纹在 61ms（播放头 00:05:00）即变化，早于 160ms 的 `pointerup`；跨片段等待期和松手后帧分别可见。该浏览器结果证明轻预览帧已进入 canvas，但该次探针未同时记录媒体 `currentTime`，不把 61ms 断言为源时间精确匹配；精确帧仍以既有 10.9.4.2 判定为准。
- 2026-11-22 审查修复（仅静态/单测验证，未新增浏览器走查）：访问变更通知新增 `descriptor-write` 与 `address-invalidated` 语义，新 key 首次描述写入、持久化载入与 stream 形态学习属于前者，缓存重置、持久化重置、会话切换与同 key 地址替换属于后者；预览引擎只在地址身份变更时作废预热。根因是原先 keyless 广播把普通描述写入当成地址变更，播放头进入新片段触发描述写入会误中止全部在途 Range 预热。保留 `use-file-access-url` 对所有写入的版本失效语义不变。
- 2026-11-22 浏览器走查补齐（同一 dev server、`http://localhost:3000/canvas/mtxij9lscl5m0a`；草稿不保存、不提交、不改业务代码）：
  - 场景：在未保存草稿中建立 2 视频轨 + 2 音频轨。视频轨 2 为 `24feaaee...` 0–11.54s；视频轨 1 为图片 0–23.25s、同一图片 23.25–28.25s、`24feaaee...` 28.25–39.79s、`c59957a6...` 39.79–46.87s；音频轨 1 为 0–7.7s 与 15–22.7s，音频轨 2 为 15–22.7s。走查结束后关闭编辑器并放弃未保存修改，未触发保存。
  - 会话五类事件：隐藏标签页下原生 rAF 不执行，仅本次观测临时将 `requestAnimationFrame` 替换为 16ms 定时器并在结束后恢复；采样到 `pointerDownAt → latestPositionAt/previewFrameAt → preciseCommitStartAt → preciseCommitDispatchedAt → firstPreciseFrameAt` 全部按序写入（示例毫秒值 1602606.2 / 1604641.1 / 1605638.1 / 1605638.3 / 1606643.9），随后 `drawAtTime` 上屏并清空计时。由于 rAF 替换，这些墙钟数值不作为性能证据。
  - 慢 seek（`delaySeekMs=700`）：播放头约 102ms 更新；目标源时间 1.733 的 `currentTime` 写入约在 192/220ms，精确目标帧约 1.83s 上屏，之前保留上一有效帧。
  - latest-wins：将第一次提交（32s）延迟 1200ms、第二次提交（38s）立即执行；媒体写入为 3.733（延迟）、312ms 的 9.733、1212ms 再次 9.733，canvas 在约 96ms 与 671ms 变化，最终保持 38s 目标帧；晚到旧提交未覆盖新目标。
  - 纯图片可视区间（12–20s；可视轨内无当前视频片段）：拖动与提交仅产生两个 AUDIO 槽的源时间写入（0、5），没有 VIDEO `currentTime` 写入；精确提交在 20s 绘制图片，未出现黑帧。该场景是“可视层为纯图片”的区间，不是仅含图片源的独立文档。
  - Range 预热：命中 S3 预签名直连地址（`10.10.10.2:9833/noxrea/...`，省略签名参数）；请求为 `Range: bytes=0-5242879`、`credentials: omit`；一次焦点评估观察到 3 个候选同时在途，拖动期间既有候选 `signal.aborted=false`。卸载清理单独复验：将 Range 响应延迟 120s，保持 3 个在途请求后关闭并放弃草稿；关闭后 3 个 `AbortSignal` 均为 aborted，预览引擎实例为 `null`，编辑器 canvas 已移除。
  - 窄带 active：将 Range 预热响应延迟 2s 后从约 0s 播放；播放头由 `00:00:03` 推进到 `00:27:24`（mm:ss:ff），采到音频与视频元素同时 `paused=false` 且源时间约 0.5s，canvas 指纹发生 196 次变化；6 个预热 Range 请求均未 aborted；再次点击暂停后引擎 `isPlaying=false`、按钮回到“播放”。隐藏页面的计时器节流使 50ms 采样最大漂移 971ms，且播放循环同样使用临时 rAF 定时器，因此该项不用于评价真实帧时延。
  - 当时仍未覆盖（已由下条补齐）：两路视频片段时间重叠的合成（当前两视频轨的片段不重叠，重叠区是“视频+图片”）；可见页面下原生 rAF 的真实首帧时间；仅含图片源的独立时间线文档；`specs/canvas/timeline/canvas-timeline-node.md` 10.12 的安全带、Home/End、Shift 方向键、播放跟随与多视口回归（此前仅记录滚动锚点一项）。本次走查没有发现新的代码缺陷；Spec 状态保持「已确认」，不标记「已实现」。
- 2026-11-22 浏览器走查补齐（可见页面原生 rAF；同一 dev server、`http://localhost:3000/canvas/mtxij9lscl5m0a`；草稿不保存、不提交、不改业务代码）：
  - 走查过程中页面发生一次重载（`performance.getEntriesByType('navigation')[0].type === 'reload'`，距该次检查约 37.5s），未保存草稿回到保存版本（2 轨、4 片段）；已确认保存文档未变。下列最终证据来自重载后重新建立的草稿；重载前的 Shift 方向键与 10.12 安全带/Home/End/播放跟随证据仍来自同一页面会话。
  - Shift+方向键：选中音频片段 `1b0d3535...` 时按 Shift+ArrowRight，播放头 `00:01:00 → 00:02:00`（+1s），片段 DOM 顺序不变；选中可视片段 `0c090e71...` 时按 Shift+ArrowRight，片段由索引 0 换到 1（DOM 顺序 `0c090e71, 4356766e` → `4356766e, 0c090e71`），播放头保持 2s、`scrollLeft` 保持 346，未触发可见性滚动；随后点击“撤销”，顺序恢复且按钮禁用状态回退。音频选择按同轨“±1s seek”、可视选择按“换位”分流成立。
  - 可见页面原生 rAF 的五类事件：页面 `visibilityState === "visible"`，未替换 `requestAnimationFrame`。单击标尺到 23.5s 时 `pointerDownAt=124009.6`、`preciseCommitStartAt=124166.7`、`preciseCommitDispatchedAt=124166.8`、`firstPreciseFrameAt=124229.3`（提交开始后 62.6ms，按下后 219.7ms）。拖动 24.0→24.6→25.2s 时 `beginScrub=188573.6`，两次 `previewFrame` 分别在 188769.7（24.6s）和 188953.4（25.2s），`previewFrameAt=188769.7`；`commitSeek` 开始/完成 189173.7/189173.8，`firstPreciseFrameAt=189286.5`（提交开始后 112.8ms）。canvas 指纹 `e36eaab6`（拖动前）→ `dbc37f5b`（25.2s 轻预览）→ `962abdff`（提交帧），轻预览与精确提交均实际更改 canvas。
  - 两路视频同时重叠：重载后在草稿中建立 2 视频轨 + 2 音频轨（轨道种类上限均为 2）。视频轨 1：图片 0–23.27s、`24feaaee...` 23.27–34.8s、`c59957a6...` 34.8–41.87s；视频轨 2：`c59957a6...` 0–12.23s、`24feaaee...` 12.23–23.77s、`c59957a6...` 23.77–36s。23.77–34.8s 内两视频轨的片段时间重叠；在 24.0/24.6/25.2s 采样时，视频轨 1 槽 `currentTime` 依次写 0.733/1.333/1.933，视频轨 2 槽依次写 0.233/0.833/1.433，与“时间线时间 − 片段起点”一致；两路视频槽均参与轻预览与提交，不是只渲染其中一层。
  - 2 视频 + 2 音频播放：音频轨 1、音频轨 2 各放 `ElevenLabs...` 0–7.7s。0.8s 播放采样时两个 AUDIO 槽 `currentTime=0.801`、`paused=false`、`playing=true`、`gain=1`，视频轨 2 槽 `currentTime=0.8` 且 `playing=true`；`AudioContext.state="running"`、`audioGraphAvailable=true`。本次仅用引擎主静音（`setMasterMuted(true)`）抑制本机监听，元素仍正常播放与计时；采样后暂停。
  - 纯图片独立文档：在草稿中删除全部 5 个视频片段与 2 个音频片段，仅保留图片 `0c090e71...` 0–23.27s（空视频/音频轨保留）。文档时长 23.2667s，槽位表为空；5→8→10.2s 拖动与提交期间没有任何媒体槽 `currentTime` 写入；canvas 非空（采样平均亮度 80、2072 个非零 alpha 采样点），提交帧指纹连续两次读数为 `8ef76031`，内部 seek 到 5s 后仍为 `8ef76031`，跨 seek 稳定；该次提交 `preciseCommitStartAt=303668.5`、`firstPreciseFrameAt=303692.8`（提交开始后 24.3ms），与图片缓存已就绪一致。同一时间点的轻预览帧与提交帧指纹不同（`5218e9b9` vs `8ef76031`）；复核源码后两者最终都经 `drawAtTime` 绘制，「绘制路径不同」不成立，差异更可能来自读取时保留了上一帧或两次采样时机不同。提交帧自身稳定且无黑帧，不据此判定缺陷；纯图片指纹稳定由素材本身决定，不构成时间保真证据。
  - 10.12 跟随与可见性：200 px/s 下点击标尺 7s，提交后 `scrollLeft=21`、`playheadX=1379`（右侧 24px 安全带）；2→5→7s 拖动期间 `scrollLeft=0` 不变，`playheadX` 最大 1400，松手后才回到 1379。End 定位到 41.8667s、`scrollLeft=6994`、`playheadX=1379`；Home 回到 0/0。播放跟随时在 6.936s 和 13.709s 两次翻页（`scrollLeft` 0→1359→2718），翻页后 `playheadX=24`。用户横向滚轮 + 手动 `scrollLeft=500` 后，播放时间从 7.296s 推进到 8.197s，`scrollLeft` 保持 500（`playheadX=1136`），确认用户意图挂起跟随。
  - 多视口：200 px/s、播放头 23.2667s、`scrollLeft=3204` 时，桌面 1537×1050（lane 1473）→移动 375×812（lane 311）→平板 768×1024（lane 704）→桌面，缩放、播放头时间与 `scrollLeft` 均保持；各宽度下 `document.documentElement.scrollWidth` 分别等于 `innerWidth`（1537/375/768），dialog 填满视口，无横向溢出。窄视口下保留 `scrollLeft` 会使播放头落在可视 lane 之外；`specs/canvas/timeline/canvas-timeline-node.md` 10.3.2 只要求不横向溢出、低于 1024px 不保证三栏同时可用，因此不记为缺陷。
  - Range 预热（重载后新一轮网络证据）：记录到 20 个 `Range: bytes=0-5242879` 请求，URL 为 S3 预签名地址（含 `X-Amz-Algorithm=AWS4-HMAC-SHA256`），`credentials="omit"`、方法 GET；其余 `bytes=0-`、`bytes=4653056-` 等为胶片/Mediabunny 读取，与预热范围可区分。该计数不能证明规则 5.1 的去重成立：独立审计确认无槽位的逻辑源候选不查预热记录，每次轻预览都可能重新发起 Range（见下条），因此 20 个请求同时也是重复预热的迹象。
  - 观测插桩自身问题：首次 `fetch` 包装用 `apply(this)`，Mediabunny 以裸函数调用触发 `Illegal invocation` 重试错误；改为 `origFetch.call(window, ...)` 后计数为 0。该错误由走查插桩造成，不是应用缺陷；关闭编辑器后已恢复原生 `fetch`、`HTMLMediaElement.prototype.currentTime` 并删除全局插桩。
  - 关闭与放弃：点击关闭后出现“放弃修改？”确认框，选择“放弃修改”；所有 dialog 关闭，时间线节点仍显示 `00:41 · 4 个片段 · 1 视频轨 · 1 音频轨`，与走查前保存文档一致，未触发保存。至此上一轮列出的重叠双视频、可见页面原生 rAF 首帧、纯图片独立文档与 10.12 五项缺口均已覆盖；本轮走查未观察到新的运行时缺陷。走查后的独立静态审计发现了代码缺陷与 Spec 表述问题（见下条），Spec 状态保持「已确认」，不标记「已实现」。
- 2026-11-22 独立多代理静态审计（只读；未修改业务代码、未运行新增测试）：审计未提交的时间线预览实现与本文证据，并逐条回读源码核对。确认的代码缺陷：
  - `preview/engine.ts` 的 `warmByteRanges()`：无媒体槽的逻辑源候选用 `layout.source.src` 作候选地址，加入前只查同轮 `seenUrls`，不查 `warmedMediaUrls`；成功预热写入的是按 `sourceId` 键的解析后签名 URL，与逻辑身份不相等。因此这类源在每次 `previewFrame`（每次指针移动）都可能重新解析并发起 5 MiB Range；本轮观察到的 20 个 Range 请求与该缺口一致。
  - 同一函数：未检查 `response.ok`，非 2xx 响应也写入 `warmedMediaUrls`，后续不再重试；候选在响应头到达时即从 `warmCandidates` 删除，而响应体仍在 `arrayBuffer()` 排空，因此并发上限 4 只约束请求头阶段；`warmGenerationControllers` 保留控制器直到地址失效或销毁。
  - `scrubFrameReady()`：任一活动视觉层为失败视频，或图片解码失败/冷却/过载时直接返回 `false`，阻塞全部轨道的轻预览绘制直到精确提交；与规则 6.2「轻预览不要求所有可视轨同时命中严格目标时间」及 10.15.4.1.8「过载不阻塞其它轨道」不一致。`visualFrameReady()` 已按跳过失败/忙层实现，两者判定不一致。
  - `onLoaded`（`loadedmetadata`/`loadeddata`）：拖动会话中只调用 `schedulePausedFrameDraw()`，其回调在 `scrubGeneration > 0` 时返回；元素在会话中变为可绘制但没有 `seeked` 事件时，不会唤起 `scheduleScrubFrameDraw()`。
  - `commitSeek()`：`preciseCommitDispatchedAt`（当时名为 `preciseCommitFinishAt`）在同步 `seek()` 返回后立即写入，表示提交调用完成，不是 seek 或目标帧完成；走查中开始/完成相隔约 0.1ms 即由此而来。
- 审计同时确认的 Spec/实现不一致与证据限制（用户已确认全部根因修复，处理结果见下条）：
  - 规则 2.2 与异常边界 1 要求「浏览器可用 `fastSeek` 时优先调用」；`web/src` 无 `fastSeek` 调用，`seekSlot()` 只写 `element.currentTime`。已按规则实现 `fastSeek`（见下条修复记录）。
  - 规则 6.2 与 `scrubFrameReady()` 的「所有活动视觉层严格就绪」不一致：除失败/忙层外，正常的慢层也会让整帧不绘制。已按规则 6.2 改为按层跳过未就绪层（见下条修复记录）。
  - 规则 5.1 的「同一地址只预热一个已解析 URL，失败不写永久负缓存」与规则 5.2 的并发 ≤4 均未成立（见上）；已修复（见下条修复记录）。
  - 当前状态上一段「取消后迟到 seeked 不绘制」表述不准确且缺少对应用例：原 `cancelScrub` 用例只验证已调度的 rAF 被丢弃，未派发 `seeked`；源码中 `cancelScrub()` 后迟到的 `seeked` 会进入暂停绘制分支。已补用例并按实际不变量修正表述（见下条）。
  - 验收标准 2 的「拖动过程中持续朝播放头更新」在审计时缺少逐位置 canvas 变化序列；已由 2026-11-22 修复后浏览器复核的 13 个拖动位置指纹覆盖（见下条）。
- 以上缺陷与 Spec 不一致已按用户授权全部根因修复，修复与验证记录见下条；本次未提交、未推送。Spec 状态保持「已确认」，不标记「已实现」。
- 2026-11-22 审计缺陷根因修复（静态/单测验证；浏览器复核随后另记）：
  - 预热账本改为按逻辑身份（`layout.source.src`）持久记录解析后 URL、代次、控制器与在途状态；无媒体槽候选复用同一账本，重复 `previewFrame` 不再重复解析或发起 Range。同一身份签名 URL 刷新时中止旧记录并按新地址重启；非 2xx、网络失败与响应体失败只删除该记录，不写永久负缓存；记录在 `arrayBuffer()` 排空完成前保持 active；并发上限为 4，但窗口最多 3 个 URL，因此实际同时在途 ≤3；预热焦点窗口移开（如跳转）时 body 排空中的记录仍会被中止；`dispose()` 与地址失效统一 abort 并清空。
  - `scrubFrameReady()` 改为复用 `layerReadiness()` 的逐层判定：失败/忙/等待层跳过（等待层本层不绘制，不阻塞其它层），定位与近似可绘制层不阻塞，至少一层命中目标即上屏；不再要求所有可视轨同时严格就绪，与规则 2.5、6.2 及 10.15.4.1.8 一致。
  - 拖动会话中的 `loadedmetadata`/`loadeddata` 就绪改走 `scheduleFrameDraw()`，会话内唤醒 scrub 调度，不再落入被会话门控拦截的暂停调度。
  - 轻预览在元素实现 `fastSeek` 时使用近似落点，并以 `lightSettledTarget` 去重同一近似目标；暂停/精确门控不读取该近似落点（`allowLightApprox` 仅由轻预览传入），取消后的暂停态重绘不会把关键帧近似落点当作精确帧；精确提交与播放仍写 `currentTime` 并清除近似落点，提交帧保持精确（规则 2.2 / 6.1）。
  - `preciseCommitFinishAt` 更名为 `preciseCommitDispatchedAt`，语义明确为同步定位派发完成；规则 7.1 同步改为“精确提交开始/派发完成时间”，历史走查记录中的字段名已按新名回写。
  - `cancelScrub()` 后迟到的 `seeked` 按实际不变量验证：不提交、不记录精确帧与计时，但允许按暂停态结算重绘；修正此前“迟到 seeked 不绘制”的不准确表述。
  - 第二轮独立审查（Ultracode 工作流：4 路查找 + 对抗式复核，共 11 个代理）确认 5 项，已全部根因修复：
    - 轻预览门控仍把 `waiting` 层当作阻塞（与规则 2.5 及修复记录自相矛盾）：`scrubFrameReady()` 现跳过等待加载的视觉层，只要求至少一层命中目标；等待层本层保留上一帧，不冻结整帧反馈。
    - `lightSettledTarget`（`fastSeek` 关键帧近似落点）曾被暂停/精确门控接受，可能把近似帧当精确帧：`layerReadiness()` 新增 `allowLightApprox`（默认 false），仅轻预览读取该字段。
    - `commitSeek(time, timing)` 用 `??` 兜底，显式传入 `null`（如键盘定位）会复用上一次拖动尚未结算的计时：改为仅在 `undefined` 时沿用当前会话，显式 `null` 不记录计时。
    - `arrayBuffer()` 排空期间预热焦点窗口移开时的中止语义缺少回归用例：补充 abort 用例（代码行为已正确，未改实现）。
    - 无槽位预热去重用例未断言地址解析零调用：补充 `resolveMediaUrlWithRetry` 调用次数断言。
  - 复核同时修正并发表述：上限为 4，但受最多 3 个 URL 限制，实际同时在途 ≤3。
  - 复核另提出 2 项经规则回读驳回，不修改：取消后迟到的 `seeked` 按暂停态补绘是 10.14.1.3 的要求；`address-invalidated` 表示既有地址被替换，与“地址描述变更”语义一致。
  - 回归：`engine-preview.test.ts` 61/61（第一轮新增 9 项覆盖迟到 seeked、就绪但无需 seek 的轻预览唤醒、失败视频/失败图片/慢层跳过且至少一层上屏、fastSeek 近似落点、无槽位预热去重、非 2xx 不进负缓存、响应体排空前去重；第二轮新增 4 项覆盖等待层跳过、fastSeek 近似落点不用于暂停/精确门控、显式 `null` 计时不复用旧会话、排空期间预热焦点移开中止，并强化无槽位预热用例断言地址解析零调用）；timeline 定向 25 文件 / 380 项；web 全量 Vitest 单 worker 266 文件 / 2390 项全部通过；`tsc --noEmit` 与改动文件 ESLint 通过。验收标准 2 的逐位置拖动序列已由下条浏览器复核覆盖（对应第一轮修复；第二轮改动未重跑浏览器，见下条）。
- 2026-11-22 修复后浏览器复核（同一 dev server、`http://localhost:3000/canvas/mtxij9lscl5m0a`；打开已保存时间线，未修改文档、未保存、未提交）：
  - 文档为单一视频轨：图片 `0c090e71...` 0–23.27s、`24feaaee...` 23.27–34.8s、`c59957a6...` 34.8–41.87s；音频轨 `ElevenLabs...` 0–7.7s。页面 `visibilityState === "hidden"`，为让 rAF 调度继续执行，本次观测临时以 16ms 定时器替换 `requestAnimationFrame`，结束后恢复；下列数据只作功能序列证据，墙钟数值不作为性能证据。
  - Range 去重：关闭并重新打开编辑器后，网络探针记录到打开时恰好 2 个 `Range: bytes=0-5242879`（S3 预签名、`credentials=omit`），分别对应两个逻辑视频源 `24feaaee...` 与 `c59957a6...`。随后 13 个拖动位置（5/10/15/20s 的图片区间，其中 `c59957a6...` 无当前/下一槽位；24.5/26/28/30/34/36/41/40/39s 覆盖两个视频片段）未新增任何预热 Range。解析调用未单独插桩观测；“账本命中先于地址解析返回”已由单测的解析调用次数断言覆盖，本轮只证明没有重复 Range 请求。
  - 拖动持续绘制：13 个位置中，图片区间 10–20s 指纹相同（同一静态图片，符合预期）；视频区间 26/28/30/34/36/41/40/39s 的 canvas 指纹依次变化（`1546d53d → c6e760d1 → 56b29b68 → d2b0cd3e → b894a489 → 8432aff6 → f66fcc49 → bb9f2147`），证明拖动过程中逐位置上屏，验收标准 2 的“持续朝播放头更新”成立。媒体写入与“时间线时间 − 片段起点”一致：`24feaaee` 写 2.733/4.733/6.733/10.733，`c59957a6` 写 1.2/6.2/5.2/4.2。
  - `fastSeek`：本机 Chrome 的 `HTMLMediaElement.prototype` 无 `fastSeek`（特性探测为 false），因此本轮走查只验证回退 `currentTime` 路径；`fastSeek` 分支由单测覆盖。
  - 取消：24.5s 按下、25.5s 轻预览（写 2.233）后派发 `pointercancel`，再移动并在 30s `pointerup`；取消后无任何 `currentTime` 写入（目标 6.733 未出现），canvas 可由迟到 `seeked` 按暂停态结算，但没有提交。符合修正后的“不提交、不记录精确帧”不变量。
  - 本轮未覆盖失败/忙层逐层跳过、`onLoaded` 唤醒与多视频轨合成（当前文档单视频轨）；这些路径由 `engine-preview.test.ts` 定向用例覆盖，不以本轮浏览器结果替代。
  - 第二轮门控修复（跳过等待层、`fastSeek` 近似落点仅限轻预览、显式 `null` 计时）后未重跑浏览器复核：复核时无运行中的 dev server 与 CDP 端点；本段浏览器证据对应第一轮修复后的实现，第二轮改动由单测覆盖。
- 2026-11-23 精确提交结果路径根因修复（静态/单测验证，未新增浏览器走查）：`TimelinePreviewEngine` 新增提交级 `onCommitResult({ id, status, sourceIds, reason? })`，成功、终态失败、被新提交替代、取消与销毁分别结算为 `success` / `failed` / `cancelled`；`commitSeek(): void` 与按源去重的资源级 `onError` 契约不变。终态失败按目标层实际 readiness 判定：只有至少一层终态失败且无其它可恢复层时才失败，加载中/重试中保持 pending，过载冷却继续等待缓存结算，不使用定时器；多轨一层失败而另一层可绘制时不误报失败；没有可视目标层视为成功。失败不调用 `drawAtTime()`，保留上一帧；同一失败源连续提交通过独立提交 id 与提交级失败键重新提示，不再被资源级 `onError` 去重吞掉。`firstPreciseFrameAt` 只在提交成功结算时写入。
  - `TimelineEditor` 的错误横幅状态携带触发 id：资源错误与提交失败各自分配唯一 id，相同文案可重复显示；提交成功只清除该 id 对应的横幅，取消不清横幅，避免新的定位吞掉仍有效的资源错误。`failedSourceIds` 仍只由 `onError` 维护，用于资源失败徽标。
  - 回归覆盖：目标帧到达 success、终态失败不清屏、同源连续失败分别通知、新提交作废旧提交、加载中保持 pending、dispose 作废。`engine-preview.test.ts` 67/67、web 全量 Vitest 单 worker 266 文件 / 2396 项（其中 7 个与本次改动无关的文件在并发 7 文件批次内出现已知计时/DOM 清理抖动，逐文件隔离复跑全部通过）、`tsc --noEmit`、改动文件 ESLint 均已执行；改动文件 ESLint 与类型检查通过，未出现 timeline 新增失败。本次未新增提交结果路径的浏览器走查，Spec 状态保持「已确认」。
  - 2026-11-23 浏览器走查补齐：现有 dev server（`http://localhost:3000/canvas/mtxij9lscl5m0a`）上通过 React Fiber 获取运行中的 `TimelinePreviewEngine`，包裹 `onCommitResult`，patch `HTMLMediaElement.prototype.currentTime` 与 `fetch` 记录媒体写入和 Range 请求，并读取 canvas 指纹。会话五类计时事件观测到 `pointerDownAt → latestPositionAt → previewFrameAt → preciseCommitStartAt → preciseCommitDispatchedAt → firstPreciseFrameAt` 按序写入。精确提交成功时 canvas 指纹从 `204716024` 变为 `2646562773`，媒体写入 `0.333/2.333/3.333`；失败提交 id 5/10/11 的 `reason="unavailable"`，同源连续失败仍分别结算，失败前后 canvas 指纹均为 `4243232172`，未清屏。浏览器横幅出现「素材 20260314_173144 无法预览。」；成功提交只清除同 id 横幅，不同 id 成功后仍可见较早错误这一现象已观察，但 Spec 未定义自动清理策略，本次不据此判缺陷。
  - latest-wins 在本轮补测中取得直接结果：`delaySeekMs=1000` 下先提交 6s、60ms 后提交 16s，结果依次为 `id=7 cancelled reason=superseded` 与 `id=8 success`，最终 `pausedTime=16`、canvas 指纹 `3762080292`，后提交目标未被旧提交覆盖。慢 seek 同源提交（4.5s→8.8s）均 success 且写入延迟 350ms，最终落在后一次目标。Range 预热在重新打开编辑器后记录到 2 个 `Range: bytes=0-5242879` 的 S3 预签名请求，`credentials="omit"`；随后连续提交未新增预热 Range，与既有去重结论一致。
  - 编辑器卸载清理：关闭时间线编辑器出现确认框后选择「放弃修改」，dialog 与预览 canvas 均被移除；同一引擎实例观察到 `disposed=true`、`slots.size=0`、`pendingCommit=null`、`scrubGeneration=0`、`pausedDrawRaf=null`、`scrubDrawRaf=null`。保存文档未修改。浏览器控制台早先出现的 `Illegal invocation` 来自走查注入的 fetch 探针未绑定 `window`，重新加载并改用 `fetch.bind(window)` 后重跑，dev server 错误日志为空。
  - 本轮取证后删除了引擎中不再使用的累计失败源集合：失败 `sourceIds` 现在只返回当前提交的目标素材，避免后续不同源失败仍携带早先源而误标横幅；`evaluatePendingCommit` 的终态判定仍完全由本次目标层 readiness 决定。清理后 `engine-preview.test.ts` 67/67、`tsc --noEmit`、`engine.ts` ESLint 均通过；清理后页面重载复开编辑器，6 次连续提交均 success，canvas 指纹随 3.5/6.5/9.5/13/20s 变化，未出现控制台或 dev server 错误。Spec 状态保持「已确认」，未标记「已实现」。
- 2026-11-23 后台代码审查确认缺陷的根因修复（静态/单测验证，未新增浏览器走查）：
  - 提交终态与替换语义：修复混合就绪目标层（一层终态失败、一层可绘制）永不结算的问题；提交目标由「文档身份 + 一帧容差内的时间 + 暂停/播放模式」标识，同目标 `seek` / `setData` 不再误作废在途提交，而显式播放、改时间、替换文档、新提交仍按 `superseded` 作废。
  - 绘制失败不再误报成功：`drawAtTime()` 返回是否至少一层真正上屏；`evaluatePendingCommit()` 只有在目标层全部为终态失败时才结算 `failed`，绘制异常也结算 `failed` 且不记录 `firstPreciseFrameAt`。
  - 过载冷却保持 pending：`busy-cooldown` 不是终态失败，不得提前结算；当前实现等待缓存已有事件唤醒，不在引擎内新增定时器或 rAF 轮询。后台设计复核提出「缓存到期后主动唤醒」属于缓存重试契约变更，尚未确认，本次不扩大范围。
  - 错误横幅身份改为 tagged union：资源错误与提交结果分属不同 id 命名空间，提交成功携带引擎代次，避免重建引擎后旧提交 id 误清横幅；保留资源级 `onError` 与提交级 `onCommitResult` 分离。
  - 回归覆盖：新增混合失败+可绘层、绘制失败目标、公开 `seek` 同目标重入与替换、`setData` 替换、`play` 取消、横幅 id 命名空间用例。`engine-preview.test.ts` + `preview-error-notice.test.ts` 77/77、timeline 定向 26 文件 / 396 项、web 全量 Vitest 单 worker 267 文件 / 2406 项、`tsc --noEmit` 与改动文件 ESLint 均通过。全量中途曾出现一个已删除的临时探针测试文件导致失败；删除后重跑全绿。
  - 浏览器走查证据早于本轮混合就绪/绘制失败/横幅 tagged union 修复；这些新增分支目前只有单测覆盖，不能据浏览器旧证据宣称已验收。Spec 状态保持「已确认」，未标记「已实现」。
  - 2026-11-23 复开编辑器后的浏览器冒烟（当前 dev server；草稿不保存、不提交）：点击标尺定位到 `01:01:10`，canvas 指纹 `bcf23e41 → 2541e7f8`，说明修复后代码中公开的 `setData` 替换守卫、拖动提交与精确帧上屏路径可运行；本轮未产生新的 Range 请求，也没有错误横幅。该冒烟不覆盖混合失败层、绘制异常与横幅 id 碰撞的新增分支。
- 2026-11-26 过载冷却唤醒与提交结算根因修复（静态/单测验证，未新增浏览器走查；用户对 HEAD 039ea6aa 之后未提交代码审查后要求「根因修复全部」）：
  - 冷却主动唤醒：`TimelineImageCache` 在 429/503 自动重试耗尽后进入冷却，并持有该键的到期定时器；到期且条目未被驱逐/清空时删除冷却并调用 `onCooldownEnded`，引擎经 `handleImageCooldownEnded()` 先 `syncSlots()` 重新同步活动窗口（当前与预取的图片都重新开始取图周期），再调度暂停态绘制并重新评估在途提交。这落实了此前记录的「缓存到期主动唤醒尚未确认」；`specs/canvas/timeline/canvas-timeline-node.md` 10.15.4.1.8 已按此回写，状态仍「已确认」，用户验收待进行。定时器在条目移除、`pruneUnpinned`、`clear()`、`dispose()` 时取消，`get` 发现冷却已到期时同样取消；冷却结束不把源写入终态失败。
  - 超长冷却分段：定时器以 `busyUntil` 截止时间为准；单段延迟不超过浏览器 `setTimeout` 上限（2^31 − 1 ms，约 24.8 天），更长冷却到期后按剩余时长重新武装，避免浏览器把超上限延迟截断为 0 而提前唤醒。
  - 提交路径可重试提示：`evaluatePendingCommit()` 在目标层处于 `busy-cooldown` 或 `busy`（自动重试等待）时调用 `reportBusy` 给出可重试提示（同源一次过载仅提示一次，恢复就绪后清除），不再静默等待；等待开始由缓存 `onRetryWait` 事件通知提交路径，等待期不调度重绘或 rAF 轮询。
  - 自然结束释放：暂停/播放结束后活动窗口为空，引擎在绘制末帧后调用 `pruneUnpinned()` 立即释放图片位图，不等下一次槽位同步或 LRU 驱逐。
  - 计时顺序：`commitSeek()` 在 `evaluatePendingCommit()` 之前记录 `preciseCommitDispatchedAt`；同步就已就绪的图片提交会在 evaluate 内同步写入 `firstPreciseFrameAt`，否则会得到「首帧早于派发」的错误时序。
  - 资源横幅：`TimelinePreviewErrorNotice` 的资源分支去掉未使用的 `id`（横幅直接读取 `message`，不依赖 id 去重或清除；同一文案重复设置仍会重新渲染）；提交分支保留 `id + engineEpoch`，成功提交只清除同 id 的提交横幅。2026-11-23 记录的「资源错误与提交结果各分配唯一 id」中，资源 id 部分随本次死字段清理取消。
  - 回归：`image-cache.test.ts` 14/14（冷却到期只唤醒一次、条目移除/prune/dispose 取消定时器并归零定时器计数、冷却后重新开始周期成功、超过 `setTimeout` 上限的 `Retry-After` 分段冷却不提前唤醒、重试等待开始通知 `onRetryWait`）；`engine-preview.test.ts` 76/76（同步就绪提交派发先于首帧上屏；冷却结束唤醒后第 4 次取图成功并只报一次可重试提示；等待重试期间提交给出一次可重试提示并在重试成功后结算）；`preview-error-notice.test.ts` 5/5；全量 web Vitest 单 worker 273 文件 / 2513 用例全部通过；`tsc --noEmit` 与变更文件 ESLint 通过。
  - 未验证：冷却唤醒、等待期提示、分段定时器与自然结束释放只在 jsdom/fake timers 下覆盖，未做真实浏览器慢网络/429 复验；用户验收与 commit/push 待进行。
- 2026-11-29 双轨拖动闪黑根因修复（静态/单测验证，未新增浏览器走查）：`preview/engine.ts` 的 `drawAtTime` 原先每次清空整幅画布并按轨道绘制，轻预览门控又只要求一层命中目标，导致先完成 seek 的轨触发重绘时，另一轨因 `seeking`/`readyState < 2` 被跳过而整层消失。现改为每条可视轨在自身绘出有效帧时更新独立快照；整帧合成时未就绪轨复用本轨快照。快照按轨道身份缓存并在 backing 尺寸变化、活动窗口变化时失效，不改变精确提交门控、单飞 seek、媒体预算与导出路径。规则与验收口径见 6.2/6.4 与验收标准 2。新增双轨错位 seek 回归用例：一轨完成目标 seek、另一轨仍 seeking 时，断言后者的层快照未被本轮重绘清掉且仍参与最终合成。`engine-preview.test.ts` 77/77、`tsc --noEmit` 与改动文件 ESLint 通过；真实浏览器双轨拖动走查仍未进行，Spec 状态保持「已确认」。
- Spec 确认不等同于授权数据库变更、生产部署、提交或推送。
- 静态证据来自即梦线上压缩脚本、独立复核与本地代码；尚未做端到端逐毫秒性能基线测量。
