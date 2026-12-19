# Timeline Proxy-First Media（时间线除导出外代理优先）

状态：已废弃（2026-12-13 被 [timeline-proxy-only-editing.md](timeline-proxy-only-editing.md) 取代。原状态为「已确认」，阶段 A/B/C 与 A+C 修订已实现并已随 `7f33fac5` 提交并推送；其「代理优先 + 原源回退」与双变体边界不再作为实现依据，历史实现与验收证据保留在下方。新架构为编辑期单一代理源，原源只用于导出与手动降级。）

## 目标

1. 时间线内所有视频源的客户端媒体消费——暂停预览、播放视频、播放音频、波形、胶片条——统一「代理优先」：代理就绪且可用时只读代理，不再读取原源媒体字节。
2. 导出、图片、文本、纯音频源（`audio.m4a`）保持原路径；导出始终使用原源，代理不得进入导出计划。
3. 消除波形对原源的逐 chunk Range 扫描：短代理在编辑器内整包 Blob，波形从同一 Blob 解码；长代理只读代理 Range。
4. 把原源出口带宽、解码成本与 seek 成本降到代理量级，满足公网多用户规模；代理未就绪/失败时保留原源回退，不牺牲可用性。
5. 收敛为「每个视频源一个默认变体」：正常路径不再同时常驻原源与代理两套会话/缓存；原源只用于回退、导出和不支持代理的源。
6. 代理规格满足预览与监听质量；不以 480p / AAC 96k 作为全播放链路的长期画质。

## 范围

- 时间线视频源的消费方：`PlaybackEngine` 预览帧、播放视频、`AudioScheduler` 播放音频、`TimelineClipWaveform` 波形、视频胶片条。
- 代理配方升级（分辨率口径、音频码率、CRF）与 `proxy.scrub` 产物重建。
- 共享代理状态、短代理 Blob 缓存、长代理 Range、源变体选择与切换边界、失败回退。
- 代理就绪/失败对播放、音频、波形、胶片条的传播。
- 相关单测、集成测试、浏览器网络与画质验收。
- 相关 Spec 的条款修订与索引。

## 非目标

- 不改变导出路径、导出分辨率/帧率/编码、导出音频窗口与导出产物上传；导出仍按 `canvas-timeline-node.md` 第 6 节使用原源。
- 不改变画布视频节点编辑面板：它已按 `client-video-editing.md` / `media-rendition-pipeline.md` 使用代理，不在本次范围。
- 不改变时间线文档 schema、片段模型、时间/增益/变速/关键帧规则。
- 不新增客户端转码、服务端逐 scrub 抽帧、时间线雪碧图或持久代理缓存。
- 不改变图片、文本、缩略图、海报与 Explorer 路径。
- 不承诺代理未就绪时的零等待；未就绪/失败按规则 3 回退原源。
- 不解决 HDR/宽色域、极端 VFR、代理生成失败的自动修复；这些列为边界或后续 Spec。
- 不改变 `media-renditions` 队列、重型池并发与按用户租约模型。

## 术语

| 术语 | 含义 |
| --- | --- |
| 代理优先 | 视频源的预览、播放、音频、波形、胶片条在代理可用时统一选择代理变体；原源只用于导出、回退与不支持代理的源 |
| 代理可用 | `proxy.status=ready`、URL 非空、元数据合法、时长覆盖所需范围、可被当前浏览器解码 |
| 短代理 | 时长 ≤ 阈值且整包不超过 Blob 上限的代理；整包读入编辑器内存 |
| 长代理 | 不满足短代理条件的代理；只按 Range 读取，不整包下载 |
| 源变体 | 同一媒体源的代理或原源解码源；会话、帧缓存、Range/Blob 缓存按变体隔离 |
| 消费方 | 预览帧、播放视频、播放音频、波形、胶片条五类读取 |
| 回退 | 代理未就绪、失败或不可用时使用原源完成当前操作 |

## 背景与已验证事实

### 行业对照（2026-12-13 公开资料调研）

- 桌面 NLE（Premiere Pro、DaVinci Resolve、Final Cut Pro）：代理用于编辑/预览，导出默认回原片；代理是可选项，规格通常高于 480p。
- Web/云剪辑（火山引擎视频剪辑 Web SDK、爱奇艺云剪辑）：浏览器只拿代理/转码流编辑，导出在云端用原片渲染。
- 剪映/CapCut：代理模式降低预览分辨率，导出自动回原片（第三方教程一致，未取得官方帮助原文，可信度略低）。

结论：编辑/预览走代理、导出回原片是行业通用；Web 形态进一步做到「浏览器侧除导出外全代理」。本 Spec 按该方向起草。

### 本项目已验证事实（2026-12-13）

1. 无痕打开时间线约 980 个请求，全部 `206`，由 `range-fetch.ts` 发起；其中单个 51.4s / 68,211,429B 源被波形稀疏扫描解析出 818 个音频 chunk，每个 1.6–4.4KB、合计约 1.27MB。按 `SparseByteReader` 的逐 chunk 读取方式推算约 818 次 Range，占 980 总量的主要部分；该请求数未逐条计数，属代码推断。
2. 同一源的 `proxy.scrub` 已 ready：2,352,732B、480×854、51.41s、AAC 96k；短代理 Blob 已被共享缓存持有（当时类名 `PreviewProxyCache`，阶段 A 重命名为 `ProxyMediaCache`）。该 480p 产物的配方已在阶段 A 升级，新 digest 产物需重新生成。
3. 当前消费方：预览定位走代理，胶片条代理优先，播放视频与音频走原源，波形走原源稀疏 Range，导出走原源；`timeline-preview-proxy.md` 规则 1.2 / 7.2 明确代理音频不进入预览混音、播放继续原源。
4. 代理生成是懒触发：首次 `POST /api/files/video-previews` 创建 rendition 并异步生成；不是上传即生成（`media-rendition-pipeline.md` 已确认事项 1）。
5. 起草时代理配方默认值为 `maxWidth=480`、`gopSeconds=1`、`libx264/veryfast/crf30`、`aac 96k`；短代理阈值 120s / 24MiB，Blob 缓存 64MiB / 4 项 / 2 并发。阶段 A 已按本 Spec 改为 `maxShortSide=720`、CRF28、AAC128k、1s GOP 与 120s / 32MiB、96MiB / 4 项 / 2 并发。
6. `timeline-preview-proxy.md` 规则 7.1 曾把 720p 配方列为后续独立评估，规则 7.2 的「播放原源」是 2026-12-13 用户刚确认的决策；本 Spec 修改这两条已由用户同日「按推荐定稿」确认。
7. 既有冷开基线（3×60s / 98.4MB 时间线，此前实测记录）：110.3MB / 36 请求，胶片条 82.6MB 主导；后续片段为 0。该基线用于说明原源读取在打开阶段的主导地位，不是本 Spec 的验收门槛。

### 数据流

`SourceStore` / `timeline-proxy-sources.ts` → 共享代理状态（ready / pending / failed + Blob 或代理 URL）→ 共享代理媒体缓存 → 预览 Worker / 播放 Worker / `AudioScheduler` / peaks Worker / 胶片条 Worker。导出独立走原源 `SourceStore`，不经过共享代理层。

## 业务规则

### 1. 消费者矩阵与总原则

| 消费方 | 代理可用时 | 代理未就绪/失败 | 备注 |
| --- | --- | --- | --- |
| 暂停预览帧 | 代理 | 原源 | 沿用 `timeline-preview-proxy.md` 的会话内固定变体 |
| 播放视频 | 代理 | 原源 | 播放会话开始固定变体，不在播放中切换 |
| 播放音频 | 同一代理文件的音轨 | 原源音轨 | 与播放视频同一变体、同一文件 |
| 波形 | 代理音轨 | 原源音轨 | 短代理 Blob、长代理 Range |
| 胶片条 | 代理 | 原源 | 短代理 Blob、长代理 Range |
| 导出视频/音频 | 原源 | 原源 | 导出计划不得解析代理 |
| 图片/文本 | 不变 | 不变 | 不属于视频源代理 |

1.1 代理优先只适用于「视频源」（`kind=video` 且存在 `proxy.scrub` 产物）。图片、文本、纯音频 `audio.m4a` 不适用。
1.2 代理可用时，上述五类消费方不得再对同一源发起原源媒体字节读取；导出、源探测、海报/缩略图与显式回退除外。
1.3 导出是唯一必须使用原源的消费方。导出计划、逐帧渲染、音频窗口与导出产物上传不得引用 `_renditions/proxy` 或代理 digest；具体导出规则仍按 `canvas-timeline-node.md` 第 6 节。
1.4 同一源在同一时刻的视觉/音频消费应尽量共享同一变体与同一 Blob；不得为预览、播放、波形、胶片条各自复制整包字节。
1.5 代理优先不改变时间线的合成、增益、变速、静音、轨道可见性与导出计划；只改变源输入。

### 2. 代理配方与可用性

2.1 本 Spec 要求把时间线消费的代理从「480p/96k 预览档」提升为「编辑档」，并定义时间线目标参数；`proxy.scrub` 的 schema、默认播种、digest 与更新机制由 `media-rendition-pipeline.md` 规则 1.1、2.1、8.1 定义。时间线目标值以本节与「已确认决策」1 为准。

2.2 已确认编辑档（2026-12-13）：

- 分辨率：短边 ≤ 720（`maxShortSide: 720`，横竖屏一致），不放大源；
- 视频：H.264，CRF 28，`veryfast`，1s GOP；
- 音频：AAC 128kbps；
- 容器：MP4，保留音频。

未采用备选：保留 `maxWidth` 单参数并设为 960（横屏 960×540、竖屏 960×1706），改动小但横竖屏质量不一致。已确认 `maxShortSide=720`，对横竖屏给出一致的短边 720；需要扩展 `proxyParamsSchema` 与 worker 目标宽度计算，并同步 UPDATE `media_profiles` 当前行（无表结构迁移）。

2.3 代理可用性判据（缺一不可）：

- `status=ready` 且逻辑 URL 非空；
- 元数据宽高、时长合法；
- 代理时长与源时长差值不超过 1 个编码帧或 50ms（取较宽者）；不满足时该源不得用于播放，预览/波形/胶片条仅在代理覆盖范围内使用，超出部分回退原源；
- 当前浏览器可解码代理（首次解码失败即按规则 3.4 处理）。

2.4 代理生成失败、元数据非法、URL 过期或摘要不匹配时，按规则 3 回退；不得使用半成品或旧摘要 URL。

2.5 配方变化会产生新 digest 与新产物；旧产物按 `media-rendition-pipeline.md` 规则 7.6 的宽限期回收。首次打开旧项目会触发新代理生成，期间按规则 3 回退原源；这是允许的一次性成本，不得为此保留旧配方兼容层。

2.6 本 Spec 推荐只保留一个时间线代理档（升级 `proxy.scrub`），不为预览/播放新增第二个 profile。若实测 720p 对画布编辑面板的体积/等待不可接受，再另立 Spec 评估独立 `proxy.edit`；不在本 Spec 内静默新增 profile 或接口参数。

### 3. 源变体选择、切换边界与回退

3.1 每个视频源在编辑器挂载内只有一条共享代理状态链（沿用 `timeline-proxy-sources.ts`）；预览、播放、音频、波形、胶片条都订阅同一状态，不各自发 `POST /api/files/video-previews`。

3.2 变体在消费边界固定：

- 预览：`beginScrub` / 独立点击 seek / step 序列开始时固定；沿用 `timeline-preview-proxy.md` 规则 2.3–2.4。
- 播放：`play()` 开始时按源固定；一次播放会话内视觉与音频使用同一变体。
- 波形：一次扫描开始时固定；扫描过程中代理就绪不重启。
- 胶片条：一次可见窗口计划/订阅开始时固定；下一次计划可使用新变体。

3.3 允许切换的边界只有：下一次预览会话、下一次播放、下一次波形扫描、下一次胶片条计划、源版本变化、文档替换、编辑器重开。不得在播放中、拖动中、扫描中切换变体。

3.4 回退规则：

- `pending` / `running`：当前操作使用原源，不等待代理；代理就绪后按 3.3 的下一个边界切换。
- `failed`：本次挂载内该源使用原源；不自动重试；用户手动 `retry:true` 或重开编辑器后重新评估。
- `request-failed`（网络/5xx）：当前操作使用原源；下一次进入该源允许重新查询一次。
- 代理解码/读取失败：当前操作立即回退原源，删除该源 Blob/URL 句柄，本次挂载标记失败；不得反复尝试同一代理 URL。
- 代理 401/403/404：由现有源解析层重新描述一次；仍失败按 `request-failed` 处理。

3.5 代理在播放开始后才就绪：当前播放继续原源；下一次 `play()` 或 seek 后重新选择。不得在播放中热切换导致音画跳变。

3.6 源版本变化、删除、替换：取消在途代理查询/读取/解码，释放变体会话与缓存；按新源重新评估。

3.7 多视频轨/多源：逐源独立选择变体；一个源回退不影响其他源。

3.8 冷开首次结算等待（A）：源在页面会话内没有已就绪缓存、且首次状态查询在途时，胶片条首个可见窗口计划与波形首次扫描不得因短等待到期就直接锁定原源；两者等待该查询结算后再固定变体，等待上限按 `canvas-timeline-node.md` 10.15.3.6 执行。等待期间胶片条显示海报/首帧占位，波形显示占位；面板打开与预览首帧不等待（沿用 `timeline-preview-proxy.md` 2.2）。查询返回 `pending` / `running` / `failed` / 请求级失败时立即按原源结算，不等满；超时才按原源结算。结算后按 3.2 固定变体，不在执行中切换。

3.9 页面级预热与在途去重（C）：画布时间线节点在用户表达打开意图时（悬停卡片达到短驻留，或点击打开按钮/双击卡片），对首批可见视频源发起一次代理状态预取；首批可见指封面及时间线起点附近短视频窗口内的非隐藏视频片段源，数量有上限。预取只查询状态，不轮询、不读取代理字节、不阻塞卡片交互，失败静默；命中页面级已就绪缓存则不发请求。同一源的预取与编辑器状态查询共享页面级单飞请求：任一调用方在途时，其他调用方加入同一在途 Promise，不重复 `POST /api/files/video-previews`。只有 `ready` 结果进入页面级缓存；`pending` / `failed` / 请求级失败不跨编辑器挂载复用。会话切换清空页面级缓存并中止在途查询。预取沿用现有懒触发接口，不新增服务端路由；仍遵守决策 4：不在上传/加入时间线时预生成，只在用户表达打开意图时提前查询（查询本身按现有语义可触发懒生成）。

### 4. 播放（视频与音频）

4.1 播放视频与播放音频对同一视频源使用同一变体：代理可用时，视频 Worker 与 `AudioScheduler` 都打开代理文件；不得视频用代理、音频用原源（或反之）造成时长/时间基不一致。

4.2 短代理使用 `BlobSource(blob)`；长代理使用 `UrlSource(proxyUrl)` 按 Range 读取。两者沿用现有 `inputOf` 与 `rangeOnlyFetch` 契约。

4.3 播放音频按现有 2s lookahead / 500ms 补充窗口从代理源建立 `AudioBufferSink`；不整包下载长代理，不读取视频 sample。代理 URL 的签名/凭据由共享代理层解析，`AudioScheduler` 仍不直接调用 `resolveMediaUrlWithRetry`。

4.4 音画同步以时间线时间为唯一基准；代理文件内音视频同源转码，允许使用容器时间戳。验收必须覆盖 1×、0.5×、5×、保持/不保持音高、seek、pause/resume。

4.5 代理时长不足以覆盖播放区间（截断源/代理短于源）时，该源不得用于播放，直接用原源；不得在播放到代理末尾时静默停止或跳变。

4.6 播放中代理解码失败：暂停播放，按规则 3.4 回退原源；下一次播放使用原源。不得崩溃、无限重试或在播放中热切换。是否给用户非阻塞提示由实现决定，但必须可诊断。

4.7 播放开始前的短代理整包读取不得阻塞起播：Blob 已就绪则用代理；未就绪则原源起播，下一次播放再切代理。不得出现无画面、无声音的空白起播。

4.8 代理可用时，播放期间不得出现该源的原源媒体 Range 请求；导出与源探测除外。

### 5. 波形

5.1 视频源（含逻辑分离音频引用同一视频源）的波形读取代理音轨；纯 `audio.m4a` 仍读原源。

5.2 短代理：`useAudioPeaks` 接收共享代理 Blob，Worker 从 Blob 解封装并只读音频 sample；完成波形扫描不产生任何网络请求。

5.3 长代理：Worker 以代理逻辑 URL 走现有稀疏 MP4 / Range 扫描；只读代理音频 chunk，不读原源、不读视频 sample；桶宽与 `MAX_PEAK_BUCKETS` 沿用 `timeline-range-media-source.md` 规则 4.3。

5.4 波形缓存键继续使用逻辑源身份，不加入代理 digest/变体：代理与源音频的峰值包络按展示等价处理；配方升级不强制重扫全部波形。若后续需要逐样本精确波形，另立 Spec。

5.5 代理未就绪/失败：波形按现有原源稀疏 Range 扫描；不因代理随后就绪而重启当前扫描。首次扫描开始前的状态查询在途时，按 3.8 等待结算后再固定变体；查询返回 `pending` / `running` / `failed` / 请求级失败或超时后才用原源。

5.6 波形扫描的取消、优先级、渐进回传、IndexedDB 写入沿用 `timeline-range-media-source.md` 规则 4.5–4.6 与 `canvas-audio-peaks-cache.md`；本 Spec 只替换源输入。

5.7 短代理 Blob 在扫描期间必须被 pin，不得被 LRU 淘汰；扫描结束或取消后释放 pin。

### 6. 胶片条

6.1 视频胶片条对相交可见视频源代理优先；代理未就绪/失败按 `canvas-timeline-node.md` 10.15.3.6 回退原源。

6.2 短代理：胶片条 Worker 接收共享代理 Blob，使用 `BlobSource` 解码；不再为该源发起代理 Range 请求。

6.3 长代理：继续使用代理 `UrlSource` + 16MiB / 2 并行 Range；不整包下载。

6.4 胶片条的可视窗口计划、批量稀疏解码、缩略尺寸、JPEG 质量、缓存与并发不变；本 Spec 只替换源输入。

6.5 代理在计划执行中就绪：当前计划继续原源；下一次计划/订阅使用代理；不得中止并重建当前解码批次造成闪烁。3.8 的等待发生在计划开始前，不属于计划内切换。

6.6 代理可用时，胶片条不得再读取该源原源字节；回退路径除外。

### 7. 短代理 Blob、长代理 Range 与缓存

7.1 短代理判定沿用 `timeline-preview-proxy.md` 规则 3.1：时长 ≤ `PROXY_MEDIA_FULL_MAX_SECONDS` 且整包 ≤ `PROXY_MEDIA_BLOB_MAX_BYTES`。已确认初值：120s / 32MiB（2026-12-13 决策 3，按 720p 实测体积复核）；超过任一上限转长代理 Range，不做流式部分 Blob。

7.2 编辑器级共享代理缓存：已确认 96MiB / 4 项 / 2 并发（2026-12-13 决策 3，按实测复核）。条目按 `mediaId + proxyDigest` 计；被当前预览、播放、波形扫描、胶片条计划 pin 的条目不淘汰；超出预算按字节 LRU。

7.3 同一源的短代理 Blob 只保留一份，由预览、播放、音频、波形、胶片条共享；通过结构化克隆按引用传递，禁止复制字节。消费方不得各自再建第二份整包缓存。

7.4 长代理只提供解析后的 URL 与凭据；各消费方按用途使用既有 Range 预算（播放 32MiB / 4 并行，音频 16MiB / 2，波形 16MiB / 2，胶片条 16MiB / 2）。不要求跨 Worker 共享 Range 缓存。

7.5 缓存释放：编辑器关闭、源版本变化、文档替换、代理失败时释放对应 Blob、URL 句柄与 pin；取消在途读取并丢弃迟到结果。

7.6 内存与会话：正常路径每个视频源只保留代理变体会话；原源会话只在回退、导出或代理不可用时建立。`MAX_SOURCES` 与现有池上限不变；不得因本 Spec 静默扩容。

### 8. 导出、兜底与非视频源

8.1 导出视频与导出音频始终使用原源；导出计划、导出渲染、导出音频窗口不得出现代理变体。导出按 `canvas-timeline-node.md` 第 6 节与 `canvas-timeline-model-revision.md` 第 2 节执行。

8.2 导出期间不因预览/播放使用代理而改变导出字节、音频或产物大小。

8.3 图片、文本、海报、Explorer 缩略图不变。

8.4 纯音频 `audio.m4a`、无代理的视频源、代理生成失败的源：按原源 Range/Blob 路径工作；不阻塞时间线打开。

8.5 浏览器不支持代理编码（解码失败）时，按源回退原源；记录统计，不无限重试同一代理。

8.6 源无音频轨：代理无音轨；波形显示不可用，播放视频正常，不生成音频事件。

8.7 截断源：代理只含可解码前缀；播放若需要超出代理范围，按 4.5 用原源；预览/波形/胶片条在代理覆盖范围内可用。

### 9. 可观测性

9.1 统计至少包含：`media.proxy.request`、`media.proxy.ready`、`media.proxy.failed`、`media.proxy.fallback`（按消费方）、`media.variant.selected.proxy` / `selected.source`、`media.proxy.blob.load` / `blob.bytes` / `blob.evict` / `blob.hit`、`playback.source.proxy` / `playback.source.original`、`audio.source.proxy` / `audio.source.original`、`waveform.source.proxy` / `waveform.source.original`、`filmstrip.source.proxy` / `filmstrip.source.original`。

9.2 统计按源与消费方聚合，不记录媒体 URL、签名参数或逐帧内容；日志只记录逻辑源键、代理摘要、变体、字节数与回退原因。

9.3 浏览器验收必须区分代理 Blob、代理 Range、原源回退；不得用单一 Network 请求数代替。

### 10. 服务端、队列与部署

10.1 配方升级通过 `media_profiles` 当前行更新生效；新请求按新 digest 创建 rendition；旧产物按 `media-rendition-pipeline.md` 规则 7.6 宽限期回收。不新增表、字段、路由或队列。

10.2 已确认采用 `maxShortSide`，需要扩展 `proxyParamsSchema`、worker 目标宽度计算与默认播种，并 UPDATE 现有 `media_profiles.proxy.scrub` 行；无表结构迁移。`rendererVersion` 是否递增按 `media-rendition-pipeline.md` 规则 2.1 判断。

10.3 代理生成仍是懒触发；首次打开旧项目会等待/回退原源。若实测首开等待不可接受，再评估上传后预生成或时间线加入时预生成；不在本 Spec 内新增 ingest 管线。

10.4 批量重建会占用 `media-renditions` 队列与 ffmpeg 重型池；沿用按用户租约与全局并发上限，不做无界并行。上线前需评估队列深度与存储临时翻倍（旧+新 digest 在宽限期内并存）。

10.5 CORS/Range、签名直连与凭据规则不变；代理 Blob 的完整 GET 与长代理 Range 沿用现有交付协议。

### 11. 实施阶段与验收门

1. **阶段 A：配方与共享源层**。升级代理配方；把 `timeline-proxy-sources` 扩展为预览/播放/音频/波形/胶片条共享的代理状态；新增共享短代理 Blob 缓存（由 `PreviewProxyCache` 扩展/重命名为 `ProxyMediaCache`）；波形与胶片条先接入。（2026-12-13 已完成，见「当前状态」）
2. **阶段 B：播放视频+音频**。`PlaybackEngine` 在播放开始时选择代理变体；`AudioScheduler` 从同一代理源建立 sink；异常回退与不热切换；完成音画同步/变速/长视频验收。
3. **阶段 C：收口**。导出原源回归、失败路径、内存/会话、浏览器走查、相关 Spec 修订与状态更新。（2026-12-13 已完成，见「当前状态」）

每个阶段可独立提交与验收；阶段 B 未通过画质/音质验收时，阶段 A 可单独保留。不得为了阶段 B 回滚阶段 A 的共享源层。

## 技术影响

### 前端

| 模块 | 处理 |
| --- | --- |
| `editor/timeline-proxy-sources.ts` | 代理状态从「预览/胶片条共享」扩展为五类消费方共享；暴露 `ready`、Blob/URL 句柄、失败原因与共享 `media` 缓存；首次查询在途时按 3.8 等待结算；页面级缓存/单飞委托 `source/proxy-status-page.ts` |
| `source/proxy-status-page.ts` | 页面级已就绪缓存、按源单飞状态查询与时间线节点预取；只保存 `ready`；会话切换清空并中止在途查询 |
| `nodes/TimelineNode.tsx` | 悬停驻留或打开时间线时预热首批可见视频源代理状态；不阻塞卡片交互、不读取代理字节 |
| `source/proxy-media-cache.ts` | 编辑器级共享代理媒体缓存：短代理 Blob、长代理 URL、pin/LRU/取消；阶段 A 已由 `preview/preview-proxy-cache.ts` 迁移并重命名为 `ProxyMediaCache`，由 `TimelineProxySources` 持有 |
| `playback-engine/playback-engine.ts` | 播放开始时按源选择变体；视频/音频同变体；播放中不热切换；失败暂停并回退；`getMediaStats` 增加变体统计 |
| `audio/audio-scheduler.ts` | `ScheduledAudioClip` 携带源变体；从代理 Blob/URL 建立 `AudioBufferSink`；仍按 2s/500ms 窗口 |
| `media-session/media-session-pool.ts`、`media-worker/session-worker.ts` | 代理变体 `BlobSource`/`UrlSource`；正常路径复用同一代理会话；原源会话仅回退/导出；`MAX_SOURCES` 不变 |
| `lib/audio-peaks/*`、`editor/TimelineClipWaveform.tsx` | 新增 Blob 源模式；短代理整包、长代理稀疏 Range；首次扫描在固定变体前等待首次状态查询结算（规则 3.8）；峰值缓存键保持逻辑源 |
| 胶片条 `TimelineTracks.tsx` / Worker | 短代理接收共享 Blob；长代理 URL；可视窗口计划与解码参数不变；会话按源+变体隔离 |
| 导出 `export/*` | 不改逻辑；新增回归测试确认只解析原源 |

### 服务端

- `server/services/media/profiles.ts`：扩展 `proxyParamsSchema` 与默认播种以支持 `maxShortSide`；`proxyDigestOf` 自动包含新参数。
- `server/services/worker/media-render-worker.ts`：目标宽度按 `maxShortSide` 计算（短边 ≤ 720，不放大）。
- `server/services/storage/video-frames.ts`：宽度/GOP/crf/音频码率已参数化，无需新 ffmpeg 路径。
- `media_profiles` 数据更新：替换 `proxy.scrub` 当前行 params；无 Prisma 迁移。
- 队列、租约、GC、接口契约不变。

### 测试与文档

- 单测：变体选择边界、播放不热切换、音频与视频同变体、代理失败回退、波形 Blob/Range、胶片条 Blob、峰值缓存键、导出不使用代理。
- 集成/浏览器：Network 归属（原源/代理/导出）、A/V 同步、变速、长代理、400 片段、多轨、页面隐藏、关闭释放。
- 文档：按「与现有 Spec 的关系」修订相关 Spec；状态由用户确认后更新。

## 异常与边界

| 情况 | 行为 |
| --- | --- |
| 首次状态查询在途 | 胶片条首计划/波形首扫等待结算（上限见 `canvas-timeline-node.md` 10.15.3.6），显示占位；面板打开与预览首帧不等待 |
| 页面级预取失败/超时 | 不改编辑器行为；编辑器按 3.4 自行查询或回退 |
| 代理 pending/running | 当前操作原源；下一个边界切代理；不阻塞首帧/起播 |
| 代理 failed | 本次挂载原源；不自动重试；手动 retry/重开重新评估 |
| 代理请求 401/403/404 | 重描述一次；仍失败按 request-failed |
| 代理解码失败 | 当前操作回退原源；删除句柄；本次挂载标记失败 |
| 短代理超过 32MiB / 120s | 转长代理 Range；不部分整包 |
| 长代理 Range 失败 | 当前操作回退原源；按现有 Range 错误规则 |
| 代理时长与源不一致 | 超出容差：播放不用代理；预览/波形/胶片条超出代理范围时回退 |
| 代理在播放中失败 | 暂停；下一次播放原源；不热切换、不崩溃 |
| 代理在波形扫描中就绪 | 当前扫描继续原源；下一次扫描代理 |
| 代理在胶片条计划中就绪 | 当前计划继续；下一次计划代理 |
| 源被删除/替换/版本变化 | 取消在途；释放变体；按新源评估 |
| 纯音频 m4a / 无代理源 | 原源路径；波形/播放正常 |
| 源无音轨 | 波形不可用；视频正常 |
| 截断源 | 代理覆盖范围内用代理；超出回退原源 |
| HDR/宽色域 | 未覆盖；若实测明显偏色，回退原源并另立 Spec |
| 页面隐藏/文档替换/关闭 | 暂停/取消读取与扫描；释放 Blob/URL/pin；不残留 Worker |
| 400 片段/多视频轨 | 逐源选择；缓存有界；不因全代理扩容会话或内存 |
| 配方升级/旧产物 | 新 digest 重新生成；宽限期后 GC；首开回退原源 |

## 验收标准

1. **波形零原源读取**：短代理就绪并整包缓存后，视频源波形扫描不再产生该源的原源 Range 请求；818 chunk 场景降为 0 个原源网络请求（首次代理整包 GET 允许存在）；波形完整绘制。
2. **胶片条代理**：代理就绪后，胶片条对相交视频源不再读取原源；短代理用 Blob、长代理用 Range；可视窗口、缩略图质量与滚动性能不劣化。
3. **播放代理**：播放 10s 以上，视频与音频均使用同一代理变体；播放期间无该源原源媒体 Range 请求；A/V 同步、seek、pause/resume 正常。
4. **音频质量与变速**：AAC 128k、1×/0.5×/5×、保持/不保持音高、连续播放与 seek 无明显失真/爆音/漂移；用户听感验收通过。
5. **画质**：短边 720 在预览面板与全屏预览下可接受；无严重块效应/模糊；用户走查确认。
6. **导出原源**：导出视频/音频只读原源，不出现 `_renditions/proxy` 请求；导出字节、时长、音画与改动前一致。
7. **回退**：代理 pending/failed/解码失败/超限时，预览、播放、波形、胶片条均能用原源完成操作；无崩溃、无无限重试；下一个边界可切回代理。
8. **长代理**：>120s 或 >32MiB 代理不整包下载；播放/波形/胶片条走代理 Range；读取有界。
9. **非视频源**：纯音频 m4a、图片、文本、无音轨视频行为不变。
10. **时长/帧率一致性**：代理与源时长差 ≤1 帧或 50ms；超出时播放回退；VFR 夹具下播放时间映射正确。
11. **内存与生命周期**：共享代理缓存 ≤ 96MiB / 4 项；pin/淘汰正确；关闭编辑器后无 Blob、URL、Worker、计时器残留；`MAX_SOURCES` 不变。
12. **自动化**：`tsc --noEmit`、变更文件 ESLint、timeline 定向 Vitest（单 worker）、相关 server 测试、`npm run check:spec-links` 通过。
13. **浏览器走查**：真实代理源、长代理、400 片段、多视频轨、页面隐藏、失败注入、导出各一轮；记录 Network 归属、字节、A/V 同步与回退原因。
14. **冷开首计划不读原源（A）**：代理已就绪但首次状态查询慢于原短等待时，胶片条首个计划与波形首扫在查询结算后才固定变体；代理在等待上限内返回 `ready` 时，该源首屏不产生原源 Range 读取。以 68,211,429B 冷开样例回归：修复前该源原源 Worker 读取约 65.3MB，修复后该源原源读取为 0（代理整包 GET 除外）。
15. **页面级预取与去重（C）**：悬停时间线卡片或打开编辑器时只发起一次按源状态查询；预取完成后打开编辑器直接命中页面级 `ready` 缓存；预取在途时打开编辑器加入同一请求，`POST /api/files/video-previews` 不重复；预取失败不阻塞打开。
16. **超时与 pending 回退**：首次查询超过等待上限，或返回 `pending` / `running` / `failed` / 请求级失败时，胶片条/波形按原源开始；面板打开与预览首帧不因 3.8 的等待而延迟；等待期间显示占位，无空白或崩溃。

## 已确认决策（2026-12-13）

2026-12-13 用户回复「按推荐定稿」，以下 1–8 按本 Spec 推荐项定稿：

1. **配方档位**：`maxShortSide=720`、CRF28、AAC 128k、1s GOP；扩展 `proxyParamsSchema` 与 worker 目标宽度计算，并 UPDATE 现有 `media_profiles.proxy.scrub` 行。
2. **代理 profile**：升级现有 `proxy.scrub`，只保留一个时间线代理档；不新增 `proxy.edit`，不新增接口参数。
3. **短代理阈值**：120s / 32MiB、共享缓存 96MiB / 4 项 / 2 并发；按 720p 实测体积复核，调整需回写本 Spec。
4. **生成时机**：v1 保持懒触发 + 原源回退；不新增上传/加入时间线时的预生成。（2026-12-13 A+C：C 的预取只在用户悬停或打开时间线节点时发生，仍属懒触发，不改变本决策。）
5. **播放中代理失败**：暂停播放，下一次播放回退原源；不在播放中热切换。
6. **纯音频 m4a**：保持原源，不生成音频代理。
7. **峰值缓存键**：使用逻辑源身份，不加入代理 digest/变体；配方升级不强制重扫波形。
8. **HDR/宽色域**：v1 不覆盖；若实测明显偏色，回退原源并另立 Spec。
9. **冷开等待与页面级预热（2026-12-13）**：采用 A+C。A：首次状态查询在途时延长胶片条首计划与波形首扫的结算等待（等待值由 `canvas-timeline-node.md` 10.15.3.6 定义，查询返回 pending/running/failed 时立即回退）；C：时间线节点在悬停驻留或打开时页面级预取首批可见视频源状态，并与编辑器共享在途请求。B（计划内取消/切换）不采用，6.5 的计划内不切换规则不变。

## 与现有 Spec 的关系

本 Spec 生效后，下列条款按表修订；未列出的规则不变。引用只写文件名 + 规则编号 + 标题，不复制正文。

| 现有 Spec / 条款 | 处理 |
| --- | --- |
| `timeline-preview-proxy.md` 目标 3、非目标、规则 1.2、4.6、7.1、7.2、7.3、验收 6/12 | 本 Spec 扩展消费者到播放/音频/波形/胶片条，并修订「代理音频不进入预览混音」「播放原源」「v1 不评估 720p」；代理状态机、短代理 Blob、长代理 Range、变体隔离继续有效。 |
| 同 Spec 规则 2.3–2.4、3.1–3.6、5.x | 继续适用于预览；本 Spec 复用同一状态与缓存，不复制轮询/回退实现。 |
| `timeline-range-media-source.md` 目标 5、非目标 1、规则 1.3、3.x、4.1–4.9、验收 3/4/5/6 | 播放/音频/波形改为代理优先；原源 Range、稀疏 MP4、200 拒绝、桶宽与取消规则继续作为回退与 m4a 路径。 |
| `timeline-media-engine-architecture.md` §1、§3.9、§4、§5、§7 | 源选择扩展到播放/音频；会话与帧缓存规则不变；音频排程规则不变。 |
| `canvas-timeline-node.md` 非目标、5.8、10.15.3.6、验收 13/56、关系段 | 胶片条短代理 Blob；播放改为代理；导出仍原源；预览/胶片条「不请求代理」的旧表述按本 Spec 修订。 |
| `media-rendition-pipeline.md` 规则 1.1、2.1、5.3、5.4、7.6、8.1 | 按本 Spec 目标升级 `proxy.scrub` 默认值与 schema（`maxShortSide`）；新增时间线播放/音频/波形消费方；仍然只读代理件，不新增路由/表/队列。 |
| `media-processing-concurrency.md` 规则 5/6/8 | 代理生成仍受队列/重型池/租约约束；本 Spec 只增加读取侧消费者。 |
| `canvas-audio-peaks-cache.md` 规则 2.5/2A.6/3 | 时间线波形新增 Blob 源模式；峰值算法、缓存记录与 Worker 协议不变。 |
| `timeline-audio-separation.md` §5 | 逻辑分离仍引用视频源，波形/播放按本 Spec 走代理；画布分离的 `audio.m4a` 保持原源。 |
| `canvas-timeline-model-revision.md` §2、`canvas-timeline-node.md` §6 | 导出原源不变量不变；本 Spec 只补充「代理不得进入导出计划」的回归验收。 |
| `storage-signed-direct-delivery.md` | 代理 Blob/URL 的签名、凭据与刷新规则不变。 |
| `timeline-proxy-era-simplification.md` | anchor/预填/预滚删除结论继续有效；本 Spec 不恢复任何近似机制。 |

## 当前状态

- 2026-12-13 用户回复「按推荐定稿」，状态由「待确认」改为「已确认」；8 项决策按「已确认决策」1–8 定稿。
- 2026-12-13 用户指令「开始阶段 A」，阶段 A 已实现（工作区未提交）：
  - 服务端：`proxyParamsSchema` 由 `maxWidth` 改为 `maxShortSide`；默认配方 720 / CRF28 / AAC128k / 1s GOP；新增 `proxyTargetWidth` 按短边计算且不放大源；`media_profiles.proxy.scrub` 当前行已 UPDATE 为新参数（无表结构迁移）。
  - 共享源层：`timeline-proxy-sources.ts` 成为预览/播放/音频/波形/胶片条共享的代理状态层并持有 `ProxyMediaCache`；`preview/preview-proxy-cache.ts` 迁移为 `source/proxy-media-cache.ts` 并更名，阈值 120s / 32MiB、缓存 96MiB / 4 项 / 2 并发。
  - 波形：`useAudioPeaks` 新增 Blob 源模式，Worker 以 `BlobSource` 扫描短代理；长代理走代理 URL 稀疏 Range；代理未就绪/失败回退原源；峰值缓存键保持逻辑源身份。
  - 胶片条：`WorkerFilmstripFrameSource` 优先使用共享短代理 Blob（`filmstrip:blob:` 句柄），长代理/原源继续 URL Range；代理在计划中就绪不重建当前批次。
  - 统计：按 Spec 9.1 增加 `media.proxy.*`、`media.variant.selected.*`、`waveform.source.*`、`filmstrip.source.*` 与按消费方回退计数。
- 阶段 A 已验证事实（2026-12-13 浏览器走查）：
  - 长代理项目 `mxkn0kedmtoo2d`（126s，960×540 代理）：胶片条会话使用代理 URL、19 块 38,312B 全部来自代理，`ProxyMediaCache` 无 Blob 条目，未整包下载。
  - 短代理项目 `mtxij9lscl5m0a`（10s）：代理 pending 时胶片条回退原源；ready 后重开选中代理，共享 Blob 2,101,893B 一次整包 GET，胶片条注册 `filmstrip:blob:` 句柄。
  - 波形项目 `mtjjlqurx1qj8f`（51.4s 视频源音频轨）：纯音频 m4a 仍走原源 Range；视频源在代理 Blob 就绪后重挂载解析为 `{kind:"blob"}`，期间无原源/代理新网络请求。
  - 定向单测：`use-audio-peaks`、`proxy-media-cache`、`filmstrip-proxy-source`、`filmstrip-frame-source`、`TimelineClipFilmstrip`、`TimelineClipWaveform`、`storage-key-write-contract` 通过；服务端 `profiles`、`renditions`、`proxy-size`、`media-render-sweeper`、`video-previews` 通过。
- 阶段 A 未覆盖/未验证：代理 failed 的真实浏览器回退、长代理波形、导出原源回归、720p 画质用户走查未在阶段 A 完成（播放视频与音频已由阶段 B 覆盖）。
- 2026-12-13 用户指令「继续阶段 B」，阶段 B 已实现（工作区未提交）：
  - `PlaybackEngine.play()` 与播放中 `seek()` 开始时按源固定播放代理计划：遍历文档全部视频源，要求代理 ready、`canUse`、元数据合法、代理与源时长差 ≤ 1 帧或 50ms；短代理要求 Blob 已就绪或已因超限转 Range；播放会话内视觉与音频共用同一计划，不在播放中热切换。
  - 新增 `PlaybackSourceProvider`：`AudioScheduler` 通过它与播放计划同源打开代理（短代理 Blob、长代理 Range URL）；代理不可用时移除计划、上报失败并抛错，不回退原源开同一次播放。
  - `ScheduledAudioClip.variant` 与 `sourceSinkKeyOf` 让同一 `sourceId` 的代理/原源使用独立 `AudioBufferSink`；音频源打开失败或无音轨通过 `onSourceOpenFailure` 通知引擎。
  - 播放中代理源打开/解码失败、音频打开失败与视觉层代理错误均暂停播放，清理计划并 `drop`/`unpin` 代理；下一次 `play()` 重新选择时回退原源，不崩溃、不无限重试。
  - `PlaybackEngineDocument.sourceDurationOf` 提供源时长校验；`ProxyMediaCache.isRangeOnly` 识别超限短代理的 Range 状态；`timeline-proxy-sources.reportSourceFailure` 的消费方回退计数不再把播放请求计入胶片条/预览。
- 阶段 B 已验证事实（2026-12-13 浏览器走查与检查）：
  - 短代理播放（`mtjjlqurx1qj8f`，51.41s/51.5s 两个视频源，共享 Blob 4,747,994B / 4,633,152B）：播放计划两个源均为代理 Blob；音频 sink 键为 `sourceId\0proxy:<同一代理>`；连续播放 4s 与跨片段播放 9s 各 0 个新网络请求；跨 51.4s 边界后第二视频源仍用代理、纯音频 mp3 用原源，统计 `playback.source.proxy=2`、`audio.source.proxy=2`、`audio.source.original=1`，无原源视频请求。
  - 暂停定位到 45.375s 后播放到 54.4s：视觉与音频都随片段边界切到对应代理，纯音频仍原源，播放头连续推进。
  - Range 路径注入（把两个短代理条目从 Blob 置为 `range`）：播放计划 `rangeOnly=true`、`blob=false`，播放 3s 通过代理 URL Range 读取（`_renditions/proxy/...`），音频 sink 仍为同一代理变体，无原源视频请求。
  - 失败注入（播放中调用内部 `failPlaybackProxy` 清理两个计划）：播放暂停，`media.proxy.fallback.playback=2`；下一次播放计划为空，视觉与音频均回退原源（音频 sink 键无变体），播放头继续推进，无崩溃与重复重试。
  - 0.5× 变速：视频片段时长由 51.4s 变为 102.8s，播放 3s 仍选择代理 Blob、音频代理打开、0 网络请求；恢复 1.00× 后刷新页面确认片段宽度与持久化值恢复。
  - 长代理播放（`mxkn0kedmtoo2d`，126.02s，960×540，`ProxyMediaCache` 无 Blob 条目）：播放 6s 仅发出代理 URL Range 请求，音频 sink 使用同一代理变体，无原源请求；从 100s 播放到 104s 的 3 个新请求全部为代理 Range，无回退。
  - 定向测试 3 文件 45 用例、全量 timeline 90 文件 1299 用例、`npm run typecheck`、变更文件 ESLint、`npm run check:spec-links`、`git diff --check` 均通过。
- 阶段 B 未覆盖/未验证：真实听感下的音画同步与 1×/0.5×/5× 保持/不保持音高（变速功能沿用既有 Spec 的用户听感验收，本轮未重听）；真实 >120s 或 >32MiB 代理之外的超限短代理 Range（本轮以状态注入覆盖代码路径）；导出网络回归、400 片段/多轨与页面隐藏释放未在本轮浏览器复验；失败路径为内部注入，未制造真实损坏代理。
- 2026-12-13 用户指令「开始阶段 C」，阶段 C 已实现（工作区未提交）：
  - 失败路径：`ProxyMediaCache` 整包 GET 遇 401/403/404 时按异常表「代理请求 401/403/404」强制重描述一次（`resolveMediaUrlWithRetry(..., true)`，统计 `source.authRefresh`）；重描述失败或重试后仍非 2xx 时本次挂载标记 failed（`source.authRefreshFail`），不再继续读取。`TimelineProxySources` 监听 `visibilitychange`：页面隐藏时中止各源状态请求与整包读取、清空轮询/初查计时器并调用 `media.cancelLoads()`，已就绪 Blob/URL/pin 保留；恢复可见时对仍有请求用户的源重新预热/查询，failed 源不自动重试；`dispose()` 移除监听。
  - 导出回归：新增测试断言导出计划与 `resolveMediaUrlWithRetry` 仅出现原源地址，不含 `_renditions/proxy`。
  - 回归测试：`proxy-media-cache.test.ts` 新增 4 用例（401 重描述成功后读取、重描述仍 401 标记失败、dispose 释放 Blob 与字节统计、dispose 中止在途读取）；`filmstrip-proxy-source.test.ts` 新增 2 用例（隐藏中止状态请求与整包读取并在恢复后重查、隐藏/恢复不重试本次挂载已失败的源）；`export-render-truncation.test.ts` 新增 1 用例。
- 阶段 C 已验证事实（2026-12-13 浏览器走查与定向检查）：
  - 导出原源（`mtjjlqurx1qj8f`，102.9s，1080p）：主线程 fetch 45 次，其中 39 次为原源 Range GET，0 次 `_renditions/proxy`；其余为项目 API、导出上传授权/ticket/complete 与文件访问；导出设置对话框恢复，导出与上传完成。
  - 代理失败回退：对源 1 注入 `reportSourceFailure` 后该源 status 为 failed、源 2 保持 ready，暂停代理计划为空；seek 到 45s 通过 `pool.requestFrame` 观察到 `{ variant: "original", type: "url" }` 句柄且预览正常呈现，代理回退统计增加，无崩溃。
  - 页面隐藏：置 hidden 并派发事件后 `media.cancelLoads()` 调用 1 次，所有 entry 的 controller/轮询/初查计时器为 null，已就绪 2 个短代理 Blob（4,747,994B / 4,633,152B）保留；恢复 visible 后两源仍为 ready，总字节 9,381,146 不变。
  - 关闭释放：关闭编辑器 1.5s 后 `TimelineProxySources`/`ProxyMediaCache`/`PlaybackEngine` 均为 disposed，cache entries=0、totalBytes=0、pinned=0、queue=0、activeLoads=0，`MediaSessionPool.worker=null`，胶片条 runtime 已释放，`Worker.prototype.terminate` 与 `AudioContext.prototype.close` 各调用 1 次。
  - 定向测试：`proxy-media-cache` + `export-render-truncation` 2 文件 30 用例、`filmstrip-proxy-source` 15 用例通过（单 worker）。
  - 收口检查：`npm run typecheck`（根 `tsc --noEmit` + `web/tsconfig.json`）、timeline 全量 Vitest 90 文件 / 1307 用例（单 worker）、阶段 C 变更 5 文件 ESLint、`npm run check:spec-links`（Markdown 链接 518 条 / 路径引用 1398 处）与 `git diff --check` 均通过。
- 阶段 C 未覆盖/未验证：
  - 400 片段：Spec 记录的既有项目 `mmxbgs7ni9ga8q` 已不在当前项目列表，导航被重定向到 `/project`，本轮未能复验；该验收项待有可用项目时补验。
  - 多视频轨专门走查、页面隐藏时真实在途代理读取的取消（浏览器仅验证空载取消，abort 由单测覆盖）、真实 401/损坏代理、用户听感下的音画同步/变速、导出字节逐项对比未在本轮完成。
- 2026-12-13 用户指令「审查下阶段A到C是否有bug，然后预览里走查一下」，已完成审查、修复与复验（工作区未提交）：
  - 确认并修复的缺陷：① 波形代理解码失败后未回退原源（`TimelineClipWaveform` 现按 `proxyUrl` 标记代理变体，`status=unavailable` 时上报代理失败并重解析原源，同源只回退一次）；② 代理失败写入逻辑源峰值失败记忆，导致原源重试被永久阻断（新增 `transientFailure` 只对本次尝试生效，不读/写 `failures`）；③ 代理与原源 Range 共用 single-flight key，跨变体在途请求互相复用（新增可选 `variantKey` 后缀，逻辑峰值缓存键不变）；④ StrictMode 双执行下构造函数挂 `visibilitychange` 监听泄漏（改为首次创建 entry 时 `attachVisibility()`）；⑤ 页面隐藏时新挂载仍发起状态请求与短代理整包读取（`TimelineProxySources` 与 `ProxyMediaCache.warm` 增加 `pageHidden` 门控）；⑥ `reportSourceFailure` 未删除共享 Blob 句柄（规则 3.4，现按代理 URL 去重 `drop`）；⑦ 状态请求 401/403/404 首次响应体未取消（重描述前 `response.body.cancel()`）。
  - 回归测试：`use-audio-peaks` 12、`audio-peaks` 28、`TimelineClipWaveform` 7（含代理失败回退）、`filmstrip-proxy-source` 16（含隐藏门控与 Blob `drop`）、`proxy-media-cache` 16（含隐藏 `prepare` 不取字节）、`TimelineClipFilmstrip` 22 用例通过；服务端 `profiles`/`renditions`/`proxy-size`/`media-render-sweeper`/`video-previews` 44 用例通过。
  - 浏览器复验（`mtxij9lscl5m0a`，10s 短代理，刷新后干净页面）：代理 ready（704×1248，`_renditions/proxy/...`）；暂停 seek 到 5.2s 的 `pausedProxyPlan` 选择代理，播放 `playbackProxyPlan` 选择同一代理，`MediaSessionPool` 同时存在原源与代理变体会话；胶片条 7 个可见块由代理路径解码的 Blob 渲染；注入 `handleProxyLayerError` 后 entry 转 failed、代理 Blob 被删除、暂停计划清空、新放大产生的胶片条块改用原源路径、预览仍呈现画面、下一次播放计划为空（原源）且音频 m4a 正常 206，无控制台错误；关闭编辑器后 `TimelineProxySources`/`ProxyMediaCache`/`PlaybackEngine`/胶片条 runtime 均 disposed、entries 与 Blob 归零、无遗留计时器。
  - 页面隐藏复验：置 hidden 并派发事件后，对新源 `retainRequest` 与 `media.prepare` 均产生 0 个网络请求，无 controller/轮询/初查计时器；恢复 visible 后按请求用户发起状态查询（伪造源返回 422，进入 `request-failed` 而非终止失败），已 ready 源保持 ready。
  - 检查：`npm run typecheck`、timeline 全量 Vitest 90 文件 / 1310 用例（单 worker）、审查变更文件 ESLint（`TimelineClipWaveform.test.tsx` 导入顺序已修复；其余为既有警告）、`npm run check:spec-links`（Markdown 链接 518 条 / 路径引用 1398 处）、`git diff --check` 均通过。
  - 未覆盖/未验证：本轮项目音频轨为 m4a/wav 纯音频，无「视频源音频」片段，代理波形 Blob/Range 未在浏览器复验（由单测覆盖）；真实损坏代理、真实 401、>120s 波形、400 片段与多视频轨仍未复验；代理失败为内部注入，未制造真实解码损坏。
  - 说明：审查前页面遗留的 `this.clearPlaybackPlan/audioScheduleKeyOf/activeProxyFor is not a function`、`proxySources.noteWaveformProxy is not a function` 控制台错误，为 HMR 热更新后旧实例缺少新方法的开发期残留；刷新页面后整个走查过程无此类错误，不记为实现缺陷。
- 2026-12-13 用户指令「用 A+C 吧，更新 Spec，然后实施」，已完成 A+C 实现（工作区未提交）：
  - 根因（`mtjjlqurx1qj8f` 冷开 178 请求 / 87.4MB）：首次 `POST /api/files/video-previews` 存活请求约 350ms（StrictMode 首次约 375ms 被中止），旧初始等待 300ms 先到，胶片条首个计划锁定原源并建立约 65.3MB 原源 Range 读取；约 50ms 后代理 ready 因解码订阅已占用原源而不切换；代理整包约 9.4MB。第二次打开同一页面已复用就绪状态，无原源读取。诊断用临时字节统计已还原。
  - A（冷开等待）：`timeline-proxy-sources.ts` 的初始选择等待改为 1500ms（上限定义见 `canvas-timeline-node.md` 10.15.3.6）；查询在途时胶片条首计划与波形首扫等待结算，返回 `pending` / `running` / `failed` / 请求失败或超时才按原源开始。新增 `waitForSettled`；`TimelineEditor.resolveWaveformSource` 在视频源首次扫描前等待。面板打开与预览首帧不经过该等待。
  - C（页面级预热）：新增 `source/proxy-status-page.ts`，提供页面级 `ready` 缓存、按源单飞与 `prefetchProxyStatuses`；首批可见源取视频轨上起点前 10s 内、最多 6 个源（排除隐藏轨）。`TimelineNode` 悬停驻留 200ms 或打开编辑器时预取；编辑器加入同一在途请求，只缓存 `ready`，预取不读取代理字节，页面隐藏不预取，会话切换清空。
  - 测试：`filmstrip-proxy-source.test.ts` 覆盖等待窗口内就绪直接选代理、超时回退后迟到 `ready` 可升级、`waitForSettled`；新增 `proxy-status-page.test.ts` 覆盖预取命中、在途共享、页面隐藏与首批源选择（时间以 tick 断言）。
- A+C 已验证事实（2026-12-13 检查与浏览器走查）：
  - 检查：`npm run typecheck`、变更文件 ESLint（`TimelineEditor.tsx` 仅既有 2 条 exhaustive-deps 警告）、`npm run check:spec-links`（Markdown 链接 518 条 / 路径引用 1398 处）与 `git diff --check` 通过。
  - 测试：`filmstrip-proxy-source` 18 + `proxy-status-page` 4 用例通过；timeline 全量 91 文件 / 1316 用例（单 worker）通过；`use-audio-peaks` / `audio-peaks` / `audio-peaks-store` 3 文件 50 用例通过。
  - 冷开打开（`mtjjlqurx1qj8f`，刷新页面重置页面会话缓存）：点击「编辑时间线」发出 2 个 `POST /api/files/video-previews`（首批 2 个视频源），编辑器打开后没有新增重复 POST；随后 2 个短代理整包 GET 均来自 `_renditions/proxy`。
  - 悬停预取：重新加载后触发卡片的 `onPointerEnter`，200ms 驻留后发出 2 个状态 POST；再打开编辑器仍只有这 2 个 POST（命中页面级就绪缓存或加入同一在途请求，浏览器未区分两者；在途加入由 `proxy-status-page.test.ts` 覆盖）。
  - 网络归属：两次走查期间页面与 Worker 可见请求中均无原源 `.mp4` GET；纯音频 mp3 仍为原源 206 Range；每次打开 2 个代理整包 GET。关闭编辑器后 `timeline.proxy` 统计为 `media.proxy.blob.load=2`、`waveform.source.proxy=1`，无 `filmstrip.source.original`、`readyDuringActive` 或回退计数。
  - 未在浏览器复验：A 的 1500ms 超时与 `pending` / `failed` 立即回退路径（当前项目代理均已就绪，由单测覆盖）；真实 `running` 状态、预取失败与页面隐藏跳过预取仅由单测覆盖。
- 草案依据：2026-12-13 的 980 请求诊断、代理产物实测、当前消费方代码与 Spec 只读审计；行业对照为公开资料调研，不是本项目事实。
- 相关 Spec 的冲突条款已按「与现有 Spec 的关系」同步修订；实现按「实施阶段与验收门」A/B/C 推进，阶段 C 已完成实现、浏览器走查与相关 Spec 阶段进度修订，收口检查结果见上。
- 状态改为「已实现」需实现完成、验收通过且由用户明确设置；当前不得视为已实现。
