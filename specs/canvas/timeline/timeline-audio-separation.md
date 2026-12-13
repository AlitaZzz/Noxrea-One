# Timeline Audio Separation（时间线原声分离）

状态：已实现（2026-12-05；2026-12-04 用户确认的 OpenCut 对齐修订，含片段内 dB 音量线，虚拟分离，分离音频独立，音频轨可引用有声视频源，无可用轨时自动建轨，增益按目标轨，入口为工具栏/右键菜单/检查器三处，字段名 `sourceAudioEnabled`，同源冲突阻断，schema v4，v3→v4 读取迁移，行高保持 64px，波形随片段音量与音量线拖动实时对齐；实现、自动化检查、真实浏览器走查、真实导出与实机听感均通过，代码随 `ddfd49af` 提交；2026-12-06 起时间线文档版本为 v5；2026-12-07 起先后升为 v6、v7、v8：现行只写 v8，读取 v7 时迁移为 v8、v6 链式迁移，v5 及更早拒绝（见 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1.4–1.5 与 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1）。本 Spec 的 dB 音量、分离/恢复与 `sourceAudioEnabled` 规则继续有效；分离音频复制 `retime` 的口径以 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 4.7 为权威）。

> 2026-12-04 用户要求编写本 Spec，并要求向 OpenCut classic 对齐、音频片段样式向 OpenCut 对齐，随后要求引入片段内可拖拽音量线，并选择 OpenCut 的 dB 音量模型；进一步确定片段音量改为 dB 持久化并升级 schema v4。2026-12-05 用户确认听感无误，并要求完整对齐 OpenCut 音量线拖动时的波形反馈（见决策 15）。初始要求仅授权起草与修订；后续逐项确认见「已确认决策」，未列入的规则仍不代表已确认。2026-12-04 用户明确将本文状态设为「已确认」，方案获批、可以开始实现；该确认不授权数据库变更、生产部署、提交或推送。按 `AGENTS.md` 十二.3.2 / 十二.4.1，Agent 不得自行标记状态；实现前仍需同步更新受影响的现有 Spec。2026-12-06 起时间线文档版本升为 v5；2026-12-07 起先后升为 v6、v7、v8（现行写 v8，读取 v7 时迁移为 v8、v6 链式迁移，v5 及更早拒绝），见 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1、`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1.4–1.5 与 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1；本 Spec 的 dB 音量与分离/恢复规则不变，分离音频复制 `retime` 见规则 3.3。
>
> 2026-12-05 片段总数上限由 50 调整为 400（用户就媒体引擎验收 10 的 400 片段冲突选择「提高上限」）；本文件分离入口的片段数判定按 400 执行，历史状态记录中的 50 为当时上限。
>
> 本文定义时间线视频片段「原声分离 / 恢复」的业务能力，并提议对既有时间线数据模型作最小扩展。音频投影、增益/静音、导出等既有规则按「文件名 + 规则编号 + 规则标题」引用，不在本文复制。OpenCut 对齐点与有意差异见「与 OpenCut classic 的对齐与差异」。

## 目标

1. 为视频片段提供显式、可持久化的「原声是否参与混音」状态，消除「视频片段自带音频」与「同源独立音频片段」同时参与混音却无法区分的歧义。
2. 分离音频采用非破坏性的虚拟分离：不生成新文件、不新增素材箱条目、不请求服务端；分离出的音频片段直接引用原视频源。
3. 分离、恢复、分割、复制、持久化、撤销/重做、预览和导出使用同一份文档状态，不允许出现只在预览生效或只在导出生效的第二套语义。
4. 分离后的视频画面与音频编辑互相独立；不把本期扩大为链接片段（linked clips）模型。
5. 与 OpenCut classic 的 `isSourceAudioEnabled` 数据模型、分离流程、目标轨选择与音频投影对齐；分离与恢复保留本 Spec 的同源冲突阻断，不复制其分离/恢复均不检查同源重叠、恢复可能产生双声的行为。音频片段视觉采用 OpenCut 的配色、波形与头部层级，并引入其片段内可拖拽音量线；音量线采用 OpenCut 的 dB 模型（-60..+20 dB、0.1 dB 步进），片段 `volume` 以 dB 持久化（默认 0 dB），schema 升为 v5（v4 及更早拒绝、无迁移，见 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1）；播放/导出在混音前换算为线性增益。

## 范围

- 时间线文档的视频片段状态、解析不变量与 v5 数据契约（版本与字段契约见 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1）。
- 音频轨片段可引用「可提供音频的视频源」，以及由此需要的轨道角色校验。
- 分离音频、恢复原声两个离散编辑操作；目标音频轨选择与自动建轨。
- 分割、移动、裁剪、删除、复制/粘贴、撤销/重做下的状态传播。
- 预览音频投影、导出计划、导出渲染的筛选一致性。
- 工具栏、片段右键菜单与检查器入口，片段状态标识，音频片段视觉（配色、波形、头部），i18n 与可访问性。
- 音频轨片段内的可拖拽音量线（OpenCut dB 模型、-60..+20 dB、0.1 dB 步进、实时预览、单步历史、键盘可操作）。
- 片段 `volume` 改为 dB 持久化；文档版本升为 v5（只接受 v5，v4 及更早拒绝且无迁移，见 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1）。
- 与 OpenCut classic 的语义/视觉/音量线交互对齐核对，以及有意保留的差异。
- 相关单元测试、回归测试和浏览器走查。

## 非目标

- 不复用 `specs/media/client-video-editing.md` 的文件级分离音轨（生成 m4a + 静音 mp4、双派生节点）；该方案会产生新素材，不满足虚拟分离目标。
- 不实现链接片段：分离后的音频不随视频移动、裁剪、分割、删除而自动联动，也不提供「删除视频自动删除音频」。
- 不做音量关键帧/音量动画、淡入淡出、声道选择、降噪、变调、音频特效或波形编辑。变速编辑本身不在本 Spec 范围；分离时复制 `retime` 及分离后的独立性以 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 4.7 为权威。
- 不改变轨道音量模型：轨道音量仍为 0–1 线性、检查器轨道滑杆仍为 0–100%；本次数据契约修订只把片段 `volume` 改为 dB 持久化，不把轨道音量改为 dB，也不新增第二套音量字段。
- 不实现 v4 及更早文档的迁移；v4 及更早按 v5 规则整包拒绝。
- 不新增服务端转码、数据库字段、迁移或后台任务。
- 不改变单节点 VideoNode / AudioNode 的既有分离音轨能力与 Spec。
- 不做多选批量分离；v1 仅对单个选中的视频片段提供入口。
- 不改变轨道行高：OpenCut audio 轨 50px、video 轨 65px，本 Spec 继续使用现有 64px 统一行高；像素级行高一致另立轨道几何变更。
- 不复制 OpenCut 的恢复行为（只翻转开关、保留已分离音频），避免重新产生双声；详见恢复规则。

## 术语

| 术语 | 含义 |
| --- | --- |
| 原声 / embedded audio | 视频源文件自带、当前由视频轨片段参与混音的音轨 |
| 原声启用状态 | 视频片段上的 `sourceAudioEnabled`；缺省 `true`，`false` 表示该片段自带音频不进入预览/导出混音 |
| 分离音频 | 把视频片段的原声表示为一条独立音频轨片段，并关闭该视频片段原声的动作 |
| 分离音频片段 | 分离产生的音频轨片段；引用原视频源，拥有独立片段 id、起点、in/out、`retime`、音量与静音 |
| 片段内音量线 | 音频轨片段波形区内的水平线，按 OpenCut dB 曲线显示并拖动设置片段 `volume`（-60..+20 dB）；不改变轨道音量 |
| 片段音量（dB） | `TimelineClipBase.volume`，单位 dB，范围 `[-60, 20]`，默认 `0`；混音时换算为线性增益 `10^(volume/20)`；轨道 `volume` 仍为 0–1 线性 |
| 可提供音频的源 | `kind === "audio"` 的音频源，或 `kind === "video"` 且 `hasAudio === true`、`channels` 为 1/2 的视频源 |

## 业务规则

### 1. 数据模型与解析

1. `TimelineVisualClip` 增加可选字段 `sourceAudioEnabled?: boolean`：
   - 仅对「视频轨片段 + 视频源 + `hasAudio === true`」有意义；
   - 缺省等价于 `true`；`false` 表示该片段自带音频不参与混音；
   - 图片片段、无音轨视频片段的文档中不得出现该字段；解析到即整包拒绝；
   - 显式 `true` 与缺省等价，解析可归一化为缺省；序列化字段顺序在 `muted?` 之后追加，仅 `false` 时写出；
   - 该字段只影响音频投影与导出音频列表，不改变视觉帧选择、合成层可见性，也不改变片段 `volume` 的 dB 语义。
2. 字段是片段级状态，不是素材级状态。同一视频源可被多个视频片段引用，各片段分别决定原声是否参与混音；分离音频片段引用同一 `sourceId`，不创建派生 source。
3. 音频轨片段允许引用「可提供音频的源」。类型层新增：
   ```ts
   type TimelineAudibleSource =
     | TimelineAudioSource
     | (TimelineVideoSource & { hasAudio: true; channels: 1 | 2 });
   ```
   `TimelineAudioClipLayout.source` 改为 `TimelineAudibleSource`；`TimelineAudioSource`、`TimelineVideoSource` 本身不变。
4. 解析不变量调整：
   - 音频轨片段的 `sourceId` 必须指向可提供音频的源；视频轨片段仍只能指向视频源或图片源；
   - `sourceAudioEnabled` 必须为布尔值（若出现），且只允许出现在符合条件的视频轨片段上；
   - 视频/音频片段 `volume` 为 dB，范围 `[-60, 20]`，默认 `0`；图片片段 `volume === 0`（0 dB，无音频）；轨道 `volume` 仍为 `[0, 1]` 线性；
   - 既有片段 id/source/track 文档内唯一、`in/out/start`、静音、片段数 50、同轨不重叠等不变量不变。
5. 数据版本：`TIMELINE_SCHEMA_VERSION = 8`；接受 `schemaVersion === 8`，读取 v7 时迁移为 v8、v6 链式迁移，v5 及更早按 `version` 整包拒绝（`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1.4–1.5；`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1.6–1.9）。本 Spec 的 dB 音量、分离/恢复与 `sourceAudioEnabled` 规则不因版本升级改变。
   - v8（v7/v6 相同）视频/音频片段 `volume` 直接以 dB 存储，可选 `retime` 按变速 Spec 规则 1 序列化；`sourceAudioEnabled?` 在 `retime?` 之后、`transform`/`opacity` 之前，仅 `false` 时写出；图片片段 `volume === 0` 且禁止 `retime`；完整序列化顺序以 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1.3 与 `specs/canvas/timeline/canvas-timeline-blend-mode.md` §1 为准。
   - `sourceAudioEnabled` 缺省为 `true`（不写出）。
   - v3 → v4 读取迁移已随 v5 删除，不再执行；旧 v5 及更早节点在读取/保存/粘贴/导出前即按无效拒绝，不写回。
6. 不新增 `sources` 条目、不改变 `src`、不改变素材箱去重规则；文件引用台账仍只读取 `data.sources[].src`，因此分离不会产生新的文件引用。

### 2. 分离音频

1. 入口（对齐 OpenCut）：单选一个视频片段时，选中片段工具栏显示「分离音频 / 恢复原声」图标按钮，片段右键菜单显示同名菜单项；检查器「原声」区块保留为状态与辅助入口。选中图片片段、音频片段或多选时不显示这些入口。
2. 可执行条件：
   - 片段位于视频轨，`source.kind === "video"` 且 `source.hasAudio === true`、`channels > 0`；
   - 片段 `sourceAudioEnabled !== false`（已分离时入口变为「恢复原声」）；
   - 不存在与片段布局区间 `[startTick, endTick)` 重叠且 `sourceId` 相同的音频轨片段；存在时返回 `source-audio-conflict`，提示先删除或移开该音频片段，不自动复用、不自动删除；
   - 当前片段总数 < 400；否则禁用并提示片段数已达上限。
3. 分离是一个原子编辑，成功后同时发生：
   - 在音频轨创建一条片段，`sourceId` 等于视频片段 `sourceId`；
   - `in`、`out` 复制视频片段；
   - `start` 取视频片段在 `timelineLayout()` 中的 `startTick / TIMELINE_TICKS_PER_SECOND`，不得用视频片段的存储字段自行推导（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 6.1）；
   - `retime` 复制视频片段（存在则原样复制，缺失则不写），保证分离瞬间两者同速同长；分离后两者独立，任一方改 rate 不联动另一方（`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 4.7）；
   - `volume`（dB）、`muted` 复制视频片段；新片段使用新的文档内唯一 id；
   - 视频片段 `sourceAudioEnabled` 置为 `false`；视频片段其它字段不变。
4. 目标音频轨选择：
   - 按 `data.tracks` 中音频轨的数组顺序，选择第一条在 `[startTick, endTick)` 与现有片段不重叠的音频轨；
   - 若没有可用音频轨，追加一条新音频轨（沿用 `createTimelineTrack("audio")` 的默认音量 1、未静音），再把片段放入；
   - 该建轨是内容放置的一部分，不创建空轨；与模型修订「轨道数不设上限、新建音频轨追加到数组末尾」一致；
   - 该建轨是 `specs/canvas/timeline/canvas-timeline-model-revision.md` §3 第 9 条「建轨入口只由拖动热区提供、内容放置可创建承载轨」的内容放置路径之一（2026-12-04 已确认，2026-12-05 随模型修订明确边界）：分离与素材箱“+”、上传、画布候选并列，只在没有可用音频轨时创建一条，不创建空轨。
5. 增益与静音：
   - 分离后目标音频轨的 `volume` / `muted` 生效；原视频轨的轨道级 `volume` / `muted` 不再作用于这条音频；
   - 片段级 `volume`（dB）/ `muted` 已复制，混音按媒体引擎 §5 第 8 条的 `track.volume * 10^(clip.volume/20)`、`track.muted || clip.muted === true`；
   - 不在分离时做跨轨增益补偿，也不把原视频轨的音量烘焙进片段；以上增益语义已于 2026-12-04 确认。
6. 失败原子性：片段数超限、源不可提供音频、已分离、存在同源重叠音频、目标轨道创建/放置失败时，不创建轨道、不创建片段、不改变视频片段状态；返回可区分、可本地化的错误。
7. 分离后保持视频片段选中，不自动切换到新音频片段；新音频片段在音频轨可见，检查器仍显示视频片段的「原声已分离」状态。
8. 分离不请求服务端、不生成文件、不新增素材箱条目、不改变 `sources`；同一源继续共享 SourceStore 缓存与解码 sink。

### 3. 恢复原声

1. 仅当视频片段 `sourceAudioEnabled === false` 时提供「恢复原声」；执行后移除该字段（等价 `true`），视频片段自带音频重新进入预览/导出混音。
2. 恢复前必须检查冲突：扫描所有音频轨片段中 `sourceId` 相同、且与视频片段布局区间 `[startTick, endTick)` 重叠的片段。存在任一重叠片段时，恢复失败并提示「存在同源音频片段，请先删除或移开」；不自动删除、不自动静音、不修改这些片段。
3. 不提供自动删除分离音频片段的「恢复」。OpenCut classic 的恢复只把开关置回 `true`，不处理已分离音频，会重新产生双份声音；本 Spec 明确不复制该行为。
4. 如果分离音频已被删除，或已被移动到不与视频片段重叠的位置，恢复允许执行；视频原声回归，音频片段不受影响。
5. 恢复是一个离散历史步骤；失败不产生历史步骤。

### 4. 编辑操作与状态传播

1. 分割视频片段：前后两段都继承 `sourceAudioEnabled`；若原片段已分离，两段都保持静音原声。分离音频片段不自动分割、不自动跟随，用户可单独分割音频片段。
2. 分割音频轨片段：按既有音频分割规则执行；引用视频源的音频片段同样允许，两个结果片段都保留 `sourceId`，不新增 `sourceAudioEnabled`。
3. 移动/裁剪：
   - `sourceAudioEnabled` 始终跟随视频片段；
   - 分离音频片段是独立片段，不随视频移动、裁剪或换轨；需要同步时必须由用户分别操作；
   - 片段角色由所在轨道决定：视频轨片段只能留在视频轨，音频轨片段只能留在音频轨；不得因为 source 是视频源就把音频轨片段拖回视频轨，也不得把视频轨片段拖成音频片段。
4. 删除：
   - 删除视频片段不删除分离音频片段；
   - 删除分离音频片段不自动恢复视频原声，视频片段保持 `sourceAudioEnabled=false`，检查器显示「原声已分离」并提供恢复；
   - 删除源素材仍按既有规则删除引用该源的全部片段（视频片段与音频片段一起删除）。
5. 复制/粘贴：`sourceAudioEnabled=false` 与音频轨片段随文档解析/序列化保留；仅复制已分离的视频片段会得到静音视频片段，不自动复制或重建音频片段；粘贴后用户可恢复原声（无同源重叠音频时）或单独添加音频。
6. 撤销/重做：分离和恢复各是一步；分离的建轨、建片段、视频状态变更必须在同一步内完成；撤销分离必须同时移除新片段/新轨并恢复视频原声。
7. 多选：v1 不提供批量分离/恢复；多选时工具栏、右键菜单与检查器均不显示单一原声状态入口。

### 5. 预览与导出

1. 预览音频投影遵循 `specs/canvas/timeline/timeline-media-engine-architecture.md` §5 第 7 条「音频事件投影」与第 10 条「源种类」，并按本 Spec 增加筛选：
   - 音频轨片段一律进入投影；
   - 视频轨片段仅在 `isAudibleVideoSource(source)` 且 `sourceAudioEnabled !== false` 时进入；
   - `sourceAudioEnabled=false` 是「不产生事件」，不是「产生 muted 事件」，不得为已分离视频片段创建音频事件。
2. `AudioFrameRef.kind` 必须取 `source.kind`（`audio` / `video`），不得取轨道种类。音频轨上的视频源音频片段以 `video` 身份取源，复用视频源的媒体源身份；音频取数与波形对视频源按 `timeline-proxy-only-editing.md` 使用单一代理编辑源（未就绪/失败显示占位，不自动回退；手动降级后按 `timeline-range-media-source.md` 规则 3–4 的原源 Range），纯音频 m4a 仍走 Range 路径；不改变 `video` 身份与事件 id 规则。
3. 事件 id 仍使用 `trackId + clipId` 复合身份；分离音频片段拥有独立 clip id，和原视频片段事件不冲突。
4. 导出计划必须与预览同口径：
   - 音频轨片段只加入一次；
   - 视频轨片段仅在 `isAudibleVideoSource(source)` 且 `sourceAudioEnabled !== false` 时加入音频列表；
   - 不得保留「音频轨 push + `isAudibleVideoSource` 再 push」的写法，否则音频轨上的视频源会重复进入导出音频列表；
   - 预览投影与导出 `audioClips` 的片段集合一致性按媒体引擎 §5 第 11 条验收。
5. 隐藏视频轨只影响画面；若该轨片段未分离，音频仍按 §5 第 7 条参与混音；若已分离，原声不参与，分离后的音频片段按音频轨规则参与。分离不会改变隐藏轨语义。
6. 目标音频轨的静音/音量是分离后音频的唯一轨道级控制；原视频轨的静音/音量不再作用于它。片段级音量/静音在分离时复制，后续各自独立修改。
7. 导出渲染沿用现有视频源处理：`openSource` 对视频源同时取得视频轨与音频轨，音频片段按音频轨片段引用同一 source 的音频轨解码；不新增服务端路由、不新增源文件、不改变导出时长/分辨率/码率。
8. 片段 `volume` 是 dB（`[-60, 20]`，默认 0）；轨道音量仍为 `[0, 1]` 线性。预览 `AudioFrameRef.gain = track.volume * 10^(clip.volume / 20)`，导出 `gain.gain.value` 使用同一公式；允许 `+20 dB` 与多轨叠加超过 0 dBFS，但主输出必须串入限幅，不得让超过 0 dBFS 的样本未经处理直接到达扬声器或 AAC 编码器：
   - 限幅参数与 OpenCut classic 的 mastering 对齐：阈值 −1 dBFS、比率 20:1、attack 1 ms、release 120 ms、输出 headroom 0.98；
   - 预览在主 GainNode 后串 `DynamicsCompressor` + 0.98 输出增益，再连 `destination`；与 OpenCut 相同，预览不再做额外的硬峰值钳制；
   - 导出按 5 s 分块流式渲染，使用同一静态曲线与时间参数的样本级 lookahead 限幅器（5 ms lookahead、立体声联动、跨分块保持包络状态，末尾 flush 补齐 lookahead 延迟），最终输出按 0.98 峰值钳制（对齐 OpenCut 导出对整段混音的峰值钳制）；不得因分块每 5 s 重置限幅状态，也不得为此整段混音常驻内存；
   - 限幅只防止硬削波，不做响度归一化、目标响度、降噪或美化性动态处理；被放大的素材其底噪与量化噪声仍随增益提高，是否接受由用户决定。

### 6. UI 与可访问性

1. 检查器「原声」区块状态：
   - 视频源有音轨且未分离：显示「分离音频」按钮；
   - 已分离：显示「原声已分离」状态与「恢复原声」按钮；
   - 无音轨视频或图片：不显示可执行按钮；无音轨视频可显示「该素材没有音轨」说明；
   - 已达 400 片段：分离按钮禁用并显示原因；
   - 恢复存在同源重叠音频：恢复按钮禁用/失败并显示原因，不静默；
   - 工具栏、右键菜单与检查器共用同一可执行判定；工具栏禁用时 Tooltip/aria-label 给出原因，右键菜单项在不可执行时禁用；三处不得出现一个可用另一个不可用。
2. 视频片段块显示「原声已分离」标识（图标或徽标），并提供可访问名称；该标识不得与片段静音图标混淆。
3. 片段呈现按轨道角色，不按 source.kind：
   - 音频轨上的片段绘制音频波形与音频底色，即使 source 是视频源，也不得加载海报或胶片条；
   - 视频轨上的片段继续绘制视频胶片条/图片海报；
   - 片段块与检查器的类型文案对「音频轨 + 视频源」显示「视频原声」或「音频」，不得显示成普通视频片段。
4. 新文案必须中英成对，复用现有 `timeline.inspector.*`、`timeline.toolbar.*`、`timeline.contextMenu.*` / `timeline.editError.*` 键空间，并通过时间线 i18n 键测试；建议键名：`sourceAudio`、`detachAudio`、`restoreSourceAudio`、`sourceAudioDetached`、`detachAudioDisabled.noAudio`、`detachAudioDisabled.clipLimit`、`restoreSourceAudioDisabled.conflict`、`timeline.toolbar.detachAudio`、`timeline.contextMenu.detachAudio`。
5. 按钮使用 `components/ui` 标准控件，必须有 `aria-label` 或可见文本；禁用原因同时用于 Tooltip 与可访问名称，沿用现有工具栏按钮的反馈约定。
6. 分离后保持视频片段选中；不自动改变滚动位置或播放头。恢复后同样保持选中。
7. 音频片段视觉对齐 OpenCut classic：
   - 音频轨片段使用固定紫色底 `#8F5DBA`（实现时落为 `--timeline-audio` 主题常量），不随明暗主题变化；视频轨片段保持现有视觉；
   - 波形颜色 `rgba(255, 255, 255, 0.7)`，条宽 1px、间隔 1px，从片段底部向上绘制；波形区域从顶部 20px 名称条下方开始，避免覆盖名称；
   - 波形幅度按 OpenCut 对齐：`output = 源峰值 × 片段线性增益`（片段静音时增益为 0，波形为空；轨道音量/静音不作用于波形）；`output <= 0` 或 `20 * log10(output) <= -40 dB` 不绘制；否则条高比例 `((db + 40) / 40)^1.5`、最高 1；`output > 1`（过 0 dBFS）时条顶绘制 1px 橙色燃烧色 `rgba(255, 110, 20, 0.9)`；
   - 拖动音量线时波形随轻量预览 dB 实时重绘；不写草稿、不重建播放文档；松手提交或取消后按当前持久化 dB 重绘；
   - 顶部名称条高 20px，名称 0.6rem、白色 75%；OpenCut 音频片段不使用黑色渐变（视频片段才使用），本 Spec 的音频片段同样不使用渐变；视频片段保持现有头部视觉；保留现有静音图标、时长角标与失败指示作为本地增强；
   - 选中态使用 1.5px primary 环（OpenCut 为外环；实现若用内环需保持视觉等价），圆角 4px；未选中不再用绿色 tint 区分音频；
   - 音频轨上的视频源片段使用同一套音频视觉，不加载海报或胶片条；
   - 片段行高继续保持 64px；OpenCut 的 audio 50px / video 65px 行高不在本次对齐范围。
8. 音频轨片段内音量线（OpenCut dB 模型）：
   - 仅音频轨片段显示；视频轨片段不显示；音频轨上的视频源音频片段同样显示；
   - 线与命中区位于 20px 名称条下方的波形区域，横向铺满片段；线为 1px、默认白色 50%、悬停白色 80%、拖动时白色；命中区高 14px、`cursor-ns-resize`、`touch-action: none`，不绘制旋钮；
   - 线段位置按 OpenCut dB 曲线映射：`db = clamp(volume, -60, 20)`、`g = 10^(db / 20)`、`MIN_GAIN = 10^(-60/20)`、`MAX_GAIN = 10^(20/20)`、`normalized = clamp((g - MIN_GAIN) / (MAX_GAIN - MIN_GAIN), 0, 1)`、`progress = sqrt(normalized)`、`areaHeight = clipHeight - 20`、`top = 7 + (1 - progress) * (areaHeight - 14)`；`top` 是线中心相对波形区顶部的 y，线以 `top` 居中，14px 命中区同样以线为中心，因此整个命中区保持在波形区内；`-60 dB` 距底部 7px，`+20 dB` 距顶部 7px；
   - 反算：`progress = 1 - clamp((y - 7) / (areaHeight - 14), 0, 1)`（`y` 为指针相对波形区顶部的 y）、`g = MIN_GAIN + progress^2 * (MAX_GAIN - MIN_GAIN)`、`db = clamp(20 * log10(g), -60, 20)`，按 0.1 dB 四舍五入后写回 `volume = db`；检查器片段音量滑杆显示同一 dB 值，轨道音量滑杆仍为 0–100%；
   - 指针按下时选中该音频片段；命中区必须吞掉 `pointerdown`/`click`，不得触发片段拖动、裁剪、滚动或文本选择；
   - 拖动中实时更新片段音量与预览混音，按 rAF 合并；预览必须走播放引擎的轻量片段增益通道，不得每帧 `setDocument` 重建源与音频排程；不写草稿历史；`pointerup` 提交一次 `setClipVolume`，与起始值相同则不产生历史；`pointercancel`/窗口 `blur` 取消并恢复；一次拖动最多产生一步历史；
   - 键盘：命中区可聚焦，`role="slider"`、`aria-orientation="vertical"`，`aria-valuemin=-60`、`aria-valuemax=20`、`aria-valuenow` 为当前 dB、`aria-valuetext` 与 tooltip 同源；命中区 `focus-visible` 显示可见焦点环；↑/↓ ±0.1 dB，Shift+↑/↓ ±1 dB，Home/End 到 -60/+20 dB；处理音量键时 `preventDefault` 并阻止冒泡；每次离散按键提交一步历史；
   - 拖动中显示 `N dB` tooltip（1 位小数）；最低端与 Home 为 `-60 dB`，精确静音使用片段静音；静音片段仍显示线，拖动音量不自动取消片段静音；轨道静音/音量不变。

### 7. 持久化、剪贴板与引用

1. 保存/加载/编辑器打开/导出前解析/剪贴板解析全部走 `parseTimelineData`；新增字段与视频源音频片段必须在这些入口一致生效，不得只在编辑器内存中支持。
2. 迁移前的 v6 文档缺少 `sourceAudioEnabled` 时按 `true` 读取，不得把缺失字段解释为 `false`；v6 片段 `volume` 必须为 dB，迁移后的 v7 保持同一语义。v5 及更早文档整包拒绝，不迁移、不静默丢弃片段、轨道或音频状态。
3. 剪贴板中的时间线节点保留 `sourceAudioEnabled=false`、dB `volume` 与音频轨上的视频源片段；v5 及更早剪贴板载荷整包拒绝，不迁移；非法字段/非法源组合按整包拒绝，不做局部修正。
4. 素材引用台账不变：分离不新增 `sources`，不新增 `src`；删除源素材仍按既有规则删除全部引用片段。
5. 源文件缺失/不可解码时，视频片段与分离音频片段都按既有「源缺失」规则标记；分离/恢复的结构编辑仍可执行（仅依赖文档元数据），预览静音/占位、导出阻断由既有规则处理。

## 技术影响

### 前端模块与函数

- `web/src/features/canvas/timeline/model.ts`
  - `TIMELINE_SCHEMA_VERSION = 8`（2026-12-07 帧率对齐后升为 v8；v7 读取迁移、v6 链式迁移、v5 及更早拒绝）；
  - `TimelineVisualClip` 增加 `sourceAudioEnabled?`；
  - 新增 `TimelineAudibleSource`、`isAudibleSource()`（保留 `isAudibleVideoSource()`）；
  - `TimelineAudioClipLayout.source` 改为 `TimelineAudibleSource`；
  - `parseVisualClip` 校验/归一化新字段；
  - `parseAudioClip` 接受可提供音频的视频源，并拒绝音频片段携带 `sourceAudioEnabled`；
  - `trackClipLayouts` 音频分支改用 `isAudibleSource()`；
  - `TimelineClipBase.volume` 单位改为 dB，范围 `[-60, 20]`，默认 `0`；视频/音频片段改用 `isClipVolumeDb()` 校验，图片片段要求 `volume === 0`；轨道 `volume` 仍用 `isUnitInterval()` 校验；
  - 新建视频/音频片段与音频片段工厂的默认 `volume` 从 `1` 改为 `0` dB；图片片段保持 `0`；
  - 删除 v3 → v4 迁移纯函数（`migrateTimelineV3ToV4()` 等）与 `TIMELINE_MIGRATABLE_SCHEMA_VERSION`；v5 及更早整包拒绝；
  - `parseTimelineData` 接受 v7，读取 v6 时迁移，v5 及更早返回 `version`；
  - 导出 `TIMELINE_CLIP_VOLUME_DB_MIN = -60`、`TIMELINE_CLIP_VOLUME_DB_MAX = 20` 等常量。
- `web/src/features/canvas/timeline/operations.ts`
  - 新增 `detachClipAudio(data, trackId, clipId)` 与恢复原声操作；
  - `TimelineEditError` 增加可区分的错误码，至少覆盖 `source-audio-missing`、`source-audio-detached`、`source-audio-conflict`；
  - `addClip`、`moveClipToTrack`、`moveClipsToTrack`、`moveClip`、`trimClip`、`splitClip` 的音频轨校验改用「可提供音频 + 轨道角色」；
  - 目标音频轨选择/追加与片段创建必须在一次返回中完成，失败不改入参；
  - 片段内音量线复用既有 `setClipVolume`，不新增第二套音量写入操作；
  - `setClipVolume` 改为接收/返回 dB 并 clamp 到 `[-60, 20]`；`setTrackVolume` 保持 0–1；
  - 图片片段仍必须 `volume === 0`，`setClipVolume` 不得对图片片段写入非 0 音量。
- `web/src/features/canvas/timeline/playback-engine/document.ts`
  - 视频轨片段音频筛选加入 `sourceAudioEnabled !== false`；
  - `AudioFrameRef.kind` 改取 `source.kind`；
  - 音频轨片段保持全部投影，事件 id 不变；
  - `AudioFrameRef.gain = track.volume * clipDbToGain(clip.volume)`；`VisualFrameRef.gain` 若保留也使用同一换算；投影层不得按 0–1 钳制。
- `web/src/features/canvas/timeline/playback-engine/playback-engine.ts`
  - 新增轻量片段增益预览通道（如 `previewClipGain(trackId, clipId, gain)` / `clearClipGainPreview(trackId, clipId)`），入参为换算后的绝对线性增益（最大 10）；事件身份必须用 `trackId + clipId` 复合 id，不能用 clipId 单独索引（模型不保证跨轨 clipId 唯一）；
  - 预览覆盖值按事件 id 保存到播放引擎/scheduler，既更新已排队与在途节点，也用于之后才进入 lookahead 的片段；提交或取消时清除，不得让覆盖值泄漏到下一次播放；
  - 不得用 `setDocument` 实现拖动预览：每次 `setDocument` 都会清空源、取消 scheduler、重新 prepare 并重启音频排程。
- `web/src/features/canvas/timeline/audio/audio-scheduler.ts`
  - 记录已排队 `AudioBufferSourceNode` 对应的事件 id；新增按事件 id 更新后续排程 gain 与在途 `GainNode`（约 10ms ramp）的方法；
  - 更新增益不得重建 `AudioBufferSink`、不得重启音频排程；
  - `startBuffer` 的 gain 上限从 1 改为 10（或直接使用绝对增益），否则 `+20 dB` 片段会被截断为 `0 dB`；
  - 主 GainNode 后串预览 mastering 链（见 §5 第 8 条），scheduler 释放时同时断开该链。
- `web/src/features/canvas/timeline/audio/mastering.ts`（新增）
  - 预览 mastering 链：`DynamicsCompressor`（阈值 −1 dB、knee 0、20:1、attack 1 ms、release 120 ms）+ 0.98 输出增益；
  - 导出流式限幅器：同一静态曲线与时间参数、5 ms lookahead、线性 attack、指数 release、立体声联动、跨分块保持状态，`flush()` 补齐尾部；
  - 阈值、比率、时间与 headroom 常量只在本文件维护，预览与导出共用。
- `web/src/features/canvas/timeline/audio/volume.ts`（新增）
  - 复用 `model.ts` 的 `TIMELINE_CLIP_VOLUME_DB_MIN/MAX` 作为 dB 范围，不在音频层重复定义；新增 UI 步进 `VOLUME_DB_STEP = 0.1`；
  - 提供 `clipDbToGain()`、`clipGainToDb()`、`clipDbToLineProgress()`、`lineProgressToClipDb()`、`formatClipVolumeDb()`；
  - 新增 OpenCut 波形映射 `waveformBarFraction(outputAmplitude)`：`outputAmplitude <= 0` 或 `20*log10(outputAmplitude) <= -40` 返回 0，否则 `min(1, ((db + 40) / 40)^1.5)`；常量 `WAVEFORM_MIN_DISPLAY_DB = -40`、`WAVEFORM_BAR_EXPONENT = 1.5`；
  - 音量线、检查器与波形共用同一实现，禁止在组件内复制公式。
- `web/src/features/canvas/timeline/export/plan.ts`
  - 音频轨与视频轨的音频加入逻辑改为互斥分支，去除视频源在音频轨上的重复加入；
  - 视频轨片段加入音频列表时检查 `sourceAudioEnabled !== false`。
- `web/src/features/canvas/timeline/export/render.ts`
  - 音频解码/混音主路径保持不变；`gain.gain.value = track.volume * clipDbToGain(clip.volume)` 需允许最大 10，新增 `+20 dB` 片段导出回归；
  - 删除 `clip.volume <= 0` 的静音过滤：dB 负值是正常音量；静音只看 `track.muted` / `clip.muted`；
  - 分块渲染结果经跨块流式限幅器后再 `audioSource.add()`，末块 `flush()` 补齐尾部；不做响度归一化；需回归视频源在音频轨片段的 `AudioBufferSink` 路径与源时长/声道校验。
- `web/src/features/canvas/timeline/editor/TimelineInspector.tsx`
  - 增加原声区块、分离/恢复按钮、禁用原因与「视频原声」类型文案；
  - 片段音量滑杆直接使用 dB（-60..+20、0.1 dB 步进，显示 `N dB`），提交时直接调用 `setClipVolume`；轨道音量滑杆保持 0–100%；
  - 音量线拖动期间片段滑杆只显示编辑器的预览 dB，不反向触发提交；提交/取消后回到文档值。
- `web/src/features/canvas/timeline/editor/TimelineEditor.tsx`
  - 接线新操作，使用既有 `commitWithResult` / `applyEdit` 原子提交；失败按现有错误提示通道处理。
  - 工具栏、片段右键菜单与检查器共用同一个分离/恢复命令与禁用判定，不维护三套条件。
  - 音量线拖动使用编辑器级预览 dB 与播放引擎轻量增益通道，按 rAF 更新播放引擎与检查器，不写历史、不每帧重建播放文档；预览 dB 存放在编辑器的 ref/轻量 store，只驱动音量线、tooltip、检查器与音频片段波形局部更新，不触发整棵轨道树重渲染；预览 store 同时传给 `TimelineTracks`；预览 gain 由 `track.volume * clipDbToGain(previewDb)` 计算；提交复用 `setClipVolume`，取消恢复。
- `web/src/features/canvas/timeline/editor/TimelineTracks.tsx`
  - 选中片段工具栏增加分离/恢复图标按钮；片段的 `ContextMenu` 增加同名菜单项；
  - `ClipBlock` 需要轨道角色（`track.kind`）以选择波形/胶片条与背景；不能继续只按 `source.kind` 判断；素材箱拖入的 `sourceKindMatchesTrack` 仍按 `source.kind` 选择视频/音频轨，不把视频素材开放为音频轨拖放目标（音频轨上的视频源片段由分离产生）；
  - 音频轨片段改用 OpenCut 对齐样式（紫色底、白色底部波形、20px 名称条、1.5px 选中环）；
  - 将音量线预览 store 与片段 `volume`/`muted` 传给音频片段波形，使波形按片段增益缩放并在拖动时实时重绘；轨道音量/静音不参与波形；
  - 音频轨片段渲染片段内音量线；交互层必须与 `pointer-events-none` 的视觉裁剪层分离（或显式 `pointer-events-auto`），命中区阻止片段拖动/裁剪/文本选择与时间线全局快捷键；视频轨片段不渲染音量线；
  - 已分离视频片段增加状态标识。
- `web/src/features/canvas/timeline/editor/TimelineClipVolumeLine.tsx`（新增）
  - 音频轨片段内音量线：直接读写 dB、OpenCut 曲线、7px 内缩、14px 命中区、共享指针会话、键盘 `slider` 与 `N dB` tooltip；
  - 键盘事件只处理音量键并阻止冒泡，避免触发时间线全局快捷键；只发出预览/提交回调，不直接写草稿历史。
- `web/src/features/canvas/timeline/editor/TimelineClipWaveform.tsx`
  - 增加波形颜色、条宽、间隔与底部对齐参数；音频轨片段使用白色 70%、1px/1px、底部对齐；
  - 新增 `volumeDb`、`muted`、`volumePreviewStore`、`trackId`、`clipId`：条高按 `waveformBarFraction(源峰值 × 片段增益)` 绘制，静音时增益为 0；订阅音量线预览 store，匹配 `trackId + clipId` 时按预览 dB 重绘，提交/取消后按文档 dB 重绘；订阅只重绘 canvas，不触发 React 重渲染。
- `web/src/lib/audio-peaks/draw-waveform.ts`
  - `drawWaveformBars` 增加 `align?: "center" | "bottom"`，缺省 `center`；`bottom` 使用完整波形区高度并从底部向上绘制，不再保留居中模式的上下 4px 内缩；
  - 增加可选 `outputGain`、`fractionAt`、`burnColor`：缺省仍按线性 `Math.max(1, min(1, amplitude) * height)` 绘制且无燃烧色，静态波形不受影响；提供 `fractionAt` 时按映射比例绘制、比例为 0 跳过该条，`output > 1` 时在条顶绘制 1px 燃烧色。
- `web/src/styles/globals.css`
  - 增加 `--timeline-audio`（`#8F5DBA`）、`--timeline-audio-waveform`（`rgba(255,255,255,0.7)`）与 `--timeline-audio-waveform-burn`（`rgba(255,110,20,0.9)`）常量，避免在业务组件散落硬编码色值。
- 全量核对 `TimelineAudioClipLayout.source.kind === "audio"` 的调用点：音频轨片段的角色以轨道 `kind` 为准，不能把引用视频源的音频片段当作视频片段渲染、裁剪或跨轨移动。
- `web/src/lib/i18n/zh-CN.json`、`en-US.json`
  - 新增原声、分离、恢复、冲突、工具栏/右键菜单、禁用原因与音量线可访问名称文案；保持中英成对。
- 测试：
  - 解析/序列化、音频轨源能力、分离/恢复操作、目标轨选择、失败原子性；
  - 预览投影（含音频轨视频源、已分离排除、源种类）；
  - 导出计划去重与预览/导出一致性；
  - 分割/复制/撤销；
  - 波形绘制 `center` / `bottom` 对齐与 1px/1px 参数；波形映射的 -40 dB 下限、`^1.5` 曲线、片段增益缩放、静音空波形、过 0 dBFS 燃烧色、预览 store 实时重绘与不匹配片段忽略；
  - dB 曲线映射/反算、0.1 dB 步进、-60/+20 dB 边界、pointer 提交/取消、键盘、单步历史、视频轨不显示、静音不自动取消；
  - v5 片段 `volume` 解析范围 [-60, 20]、轨道音量仍 [0, 1]、图片片段要求 0；
  - v4 及更早文档（含剪贴板载荷）整包拒绝，不迁移；
  - 播放/导出在 `+20 dB` 时的增益不被 0–1 截断；导出不得把负 dB 当作静音；
  - 主输出限幅：预览链参数、导出限幅器阈值/曲线、跨分块一致性、flush 后总长度、立体声联动、低于阈值仅乘 0.98；
  - 音量线拖动预览走轻量增益通道、不触发 `setDocument`/源重建且不写历史；在途 `GainNode` 增益更新；
  - 工具栏/右键菜单/检查器入口状态、音频片段样式类、dB 检查器滑杆与 i18n 键。

### 服务端与数据

- 无新增服务端路由、转码、数据库表/字段或迁移。
- 不改变 `sources`、文件引用台账、配额或导出上传链路。
- 不改变单节点媒体编辑的文件级分离能力。

## 异常与边界

| 场景 | 处理 |
| --- | --- |
| 视频源无音轨 / 图片片段 | 不提供分离；解析拒绝非法 `sourceAudioEnabled=false` |
| 已分离的视频片段再次分离 | 入口变为恢复；操作返回 `source-audio-detached`，不重复创建 |
| 已有同源重叠音频片段时再次分离 | 返回 `source-audio-conflict`；不建轨、不创建第二个音频片段、不改视频状态 |
| 片段数已达 50 | 分离禁用/失败，不建轨、不改视频状态 |
| 无可用音频轨 | 按内容放置追加一条音频轨；若建轨/放置失败则整体失败，不产生半成品 |
| 恢复时存在同源重叠音频 | 返回 `source-audio-conflict`；不自动删除/静音音频片段 |
| 目标音频轨被静音或音量为 0 | 分离成功但听不见；轨道级控制生效，不做特殊补偿或警告 |
| 片段音量 +20 dB 或多轨叠加 | 允许增益超过 0 dBFS；主输出限幅（−1 dBFS、20:1、0.98 headroom）防止硬削波，不做响度归一化；`+20 dB` 仍可能带来可闻的动态压缩与源底噪放大，由用户决定是否接受 |
| 视频轨被隐藏 | 未分离时音频仍参与；已分离时原声不参与；分离音频按音频轨规则参与 |
| 视频片段静音 | 分离音频复制 `muted`，默认仍静音；用户可单独取消音频片段静音 |
| 分离音频片段被移动/裁剪/删除 | 视频片段不跟随；删除音频后视频保持 `sourceAudioEnabled=false`，可恢复 |
| 视频片段被分割 | 两段继承状态；分离音频不自动分割 |
| 复制已分离视频片段 | 粘贴得到静音视频片段；不自动复制音频 |
| 源文件缺失 | 结构编辑允许；预览/导出按既有缺失源规则处理 |
| 音频波形无法解码视频源 | 显示占位，不阻断分离/播放；播放音频仍由 AudioScheduler 路径处理，需浏览器验证 |

## 验收标准

1. 解析：带 `sourceAudioEnabled=false` 的视频片段可保存/加载/粘贴/导出前解析；缺省字段按 `true`；图片或无音轨视频片段携带该字段时整包拒绝。
2. 解析：音频轨片段引用 `hasAudio=true` 的视频源可接受；引用 `hasAudio=false` 视频源或图片源整包拒绝。
3. 分离：对带音轨视频片段执行一次分离，片段总数 +1，生成一条音频轨片段，`sourceId` 相同、`in/out/start` 与视频布局一致、`volume`（dB）与 `muted` 复制；视频片段 `sourceAudioEnabled=false`；`sources` 数量不变；分离音频只受目标音频轨的轨道级 `volume`/`muted` 控制，原视频轨的轨道级控制不再作用于它，不做跨轨增益补偿。
4. 分离：目标音频轨优先使用数组顺序中第一条无重叠音频轨；无可用轨时追加一条音频轨；整个过程是一步历史，撤销后新轨/新片段消失且视频原声恢复。
5. 失败：无音轨、图片、已分离、同源重叠音频、400 片段、轨道放置失败均不产生部分修改；错误可本地化。
6. 预览：已分离视频片段不产生音频事件；同源分离音频片段产生一个事件，`kind === "video"`、`sourceId` 相同、事件 id 为轨道 id + 音频片段 id；视频画面不受影响。
7. 导出：导出计划中分离音频片段只出现一次，已分离视频片段不出现在音频列表；预览投影与导出音频片段集合一致。
8. 恢复：无同源重叠音频时恢复成功，视频原声回归；存在重叠音频时恢复失败/禁用并提示，不删除音频、不产生双份声音。
9. 分割/复制：分割已分离视频片段后两段均为 `sourceAudioEnabled=false`；分割视频源音频片段后两段均可独立进入投影；复制粘贴保留状态与音频片段。
10. UI：单选合格视频片段时，工具栏、右键菜单与检查器入口状态一致；已分离显示恢复入口；无音轨/400 片段/恢复冲突均有明确禁用原因；音频轨上的视频源片段显示紫色音频样式、白色底部波形与「视频原声/音频」文案，不显示胶片条/海报；检查器片段音量显示 dB（-60..+20、0.1 dB），轨道音量仍为 0–100%。
11. 回归：既有音频源音频轨片段、视频轨原声、隐藏轨、静音/音量、导出计划、剪贴板和时间线历史测试全部通过；片段音量 dB `[-60,20]` 与轨道音量 `[0,1]` 的解析、操作、播放与导出回归通过；工具栏/右键菜单/检查器入口与 i18n 键测试通过；`tsc --noEmit`、变更文件 ESLint 通过。
12. 浏览器走查：真实带音轨视频 → 从工具栏/右键菜单/检查器中任一路径分离 → 播放仅音频轨发声、视频画面正常；删除分离音频 → 恢复原声 → 视频原声回归；存在同源重叠音频时恢复被阻止；拖动音频片段内音量线实时改变混音、波形实时缩放、tooltip 显示 dB、0.1 dB 步进、松手一步历史、键盘可调、视频轨无线；+20 dB 出现过 0 dBFS 燃烧色，-60 dB 与静音片段波形为空；撤销/重做、明暗主题、检查器与片段标识正常；音频片段视觉符合 §6 第 7 条；无当前页面新增控制台错误。
13. 导出实测（至少计划级 + 一次真实导出）：分离后导出音频存在且只出现一次；恢复后导出原声回归；导出音画同步与既有验收口径一致。
14. 视觉对齐：音频片段底色为 `#8F5DBA`，波形为 `rgba(255,255,255,0.7)`、1px 条/1px 间隔、底部对齐，顶部 20px 名称条，选中 1.5px primary 环；波形幅度按 `output = 源峰值 × 片段增益`、-40 dB 下限与 `((db+40)/40)^1.5` 映射，过 0 dBFS 条顶为 `rgba(255,110,20,0.9)` 燃烧色，静音片段波形为空，轨道音量/静音不影响波形；视频轨片段视觉不变；明暗主题一致；行高仍为 64px。
15. 音量线：仅音频轨片段（含视频源音频片段）显示；OpenCut dB 曲线、-60..+20 dB 范围与 0.1 dB 步进符合 §6 第 8 条；拖动实时预览走轻量增益通道（不重建播放文档/源）且不写历史，`pointerup` 最多产生一步历史（值未变化则不产生），取消恢复原值；拖动中检查器片段滑杆与音量线显示同一 dB 值；键盘/ARIA 可用；静音片段拖动不自动取消静音；视频轨片段不显示。
16. 数据版本：新写入为 v5；视频/音频片段 `volume` 为 dB `[-60,20]`，默认 0；轨道 `volume` 仍为 `[0,1]`；图片片段 `volume === 0`；v4 及更早整包拒绝，不迁移；+20 dB 在预览与导出中不被 0–1 截断。
17. 主输出限幅：预览主 GainNode 后存在 `DynamicsCompressor`（阈值 −1 dB、ratio 20、attack 1 ms、release 120 ms）与 0.98 输出增益；导出对峰值 ≥0 dBFS 的输入输出不超过 0.98，且跨 5 s 分块与单块处理结果一致（无分块边界包络重置）；限幅不改变总样本数/时长；低于阈值的信号只乘 0.98 输出增益；限幅不改变轨道/片段增益公式与 dB 语义。

## 与 OpenCut classic 的对齐与差异

> 以下 OpenCut 行为基于本地 `opencut-classic` 源码核对，不引用其重写分支的未完成页面。

| 维度 | OpenCut classic | 本 Spec | 结论 |
| --- | --- | --- | --- |
| 数据字段 | `VideoElement.isSourceAudioEnabled?`，缺省 `true` | `TimelineVisualClip.sourceAudioEnabled?`，缺省 `true` | 语义对齐；字段名按本项目模型命名，不采用 `is` 前缀（2026-12-04 已确认） |
| 分离 | 同一 `mediaId` 新建音频 element；复制 `duration/startTime/trimStart/trimEnd/sourceDuration/volume/muted/retime` 与 `volume` 动画；`firstAvailable` 音频轨，无可用轨自动建轨 | 同一 `sourceId` 新建音频片段；复制 `in/out`、布局起点、`volume/muted`、`retime`；第一条空闲音频轨，无可用轨自动建轨 | 核心对齐；OpenCut 同样复用同一 `mediaId`，不生成新文件或素材条目；rate 复制后两边独立（变速 Spec 4.7），音量动画不在本时间线模型内 |
| 恢复 | 只把 `isSourceAudioEnabled` 置回 `true`，保留已分离音频 | 存在同源重叠音频时阻断；否则移除字段 | 有意差异：恢复前阻断同源重叠，避免双声；不自动删除音频 |
| 同源冲突 | 分离与恢复都不检查同源重叠音频；恢复只翻转开关，可能产生双声 | 分离和恢复都扫描同源重叠音频片段，存在时返回 `source-audio-conflict`，不自动删除/静音/复用 | 有意差异：为避免双声，不复制 OpenCut 的无冲突处理 |
| 编辑联动 | 分离音频是独立 audio element，`apps/web/src` 未见链接片段机制；移动/裁剪/删除不联动 | 分离音频是独立音频片段，不随视频移动/裁剪/分割/删除联动 | 对齐；链接片段不在本期范围，需要联动时另立 Spec |
| 音频投影/导出 | `doesElementHaveEnabledAudio`：音频 element 恒真，视频 element 要求媒体有音轨且开关未关 | 音频轨片段全部投影；视频轨片段要求 `isAudibleSource` 且 `sourceAudioEnabled !== false` | 对齐 |
| 入口 | 选中片段工具栏 + 片段右键菜单 | 工具栏 + 右键菜单 + 检查器 | 对齐并保留检查器增强；检查器不是 OpenCut 的入口 |
| 音频片段样式 | 紫色 `#8F5DBA`、白色 70% 波形、1px/1px、底部对齐、20px 名称条、片段内音量线；波形幅度按 -40 dB 对数映射并乘片段音量包络 | 采用同一配色、波形颜色/条宽/底部对齐、20px 名称条与 dB 音量线交互；波形幅度同样按 -40 dB 对数映射并乘片段增益，过 0 dBFS 显示燃烧色，静音片段波形为空；保留 64px 行高、时长角标与静音图标 | 配色、波形条、波形纵向映射与音量线交互对齐；轨道音量/静音不作用于波形；行高已确认保持 64px |
| 片段内音量线 | dB 模型（-60..+20 dB、0.1 dB 步进、sqrt 曲线），14px 命中区、拖动实时、无键盘操作 | 同一 dB 范围/步进/曲线，7px 内缩、14px 命中区、拖动实时、键盘 `slider`、单步历史；`volume` 以 dB 持久化 | dB 模型与持久化对齐；7px 内缩与键盘为本地增强 |
| 主输出限幅 | master 链 `DynamicsCompressor`（−1 dB、20:1、1 ms/120 ms）+ 0.98 输出增益；导出混完整段后，峰值超过 0.98 时做同样 mastering 并钳制到 0.98（未超过则跳过） | 预览使用同参数 mastering 链；导出因 5 s 分块流式编码，使用同参数、5 ms lookahead 的样本级限幅器并跨块保持状态，最终统一乘 0.98 并钳制峰值 | 参数对齐；导出不整段混音、不产生分块边界泵动；安静混音的本项目导出也保留 0.98 headroom |
| 轨道行高 | video 65px / audio 50px | 统一 64px | 已确认保持 64px，不纳入本 Spec；另立轨道几何变更 |

## 与现有 Spec 的关系

| 现有 Spec | 关系 |
| --- | --- |
| `specs/canvas/timeline/canvas-timeline-node.md` §2 第 2 条「不变量」第 7 项（源与轨道类型匹配） | 已于 2026-12-04 更新为「可提供音频的源」（该 Spec 10.30），不在两处各维护一份。该不变量列表中 `schemaVersion === 2`、同类轨道 ≤ 2、100 MB 产品上限、180 秒等旧条款已由 `specs/canvas/timeline/canvas-timeline-model-revision.md` 取代，并于 2026-12-05 从 node Spec 现行条款清理；本 Spec 不引用这些旧口径；§2.1/§2.2 的 `volume` 0–1 类型注释同样以模型修订的数据契约为准；现行 v8 字段契约以 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1 与 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1 为准。 |
| `specs/canvas/timeline/canvas-timeline-node.md` §2 第 4 条（默认轨道与片段承载） | 现规则音频轨只承载音频片段；本 Spec 补充音频轨片段可引用视频源，但片段角色仍由轨道决定。轨道数量与建轨方式以 `specs/canvas/timeline/canvas-timeline-model-revision.md` §3 为准。 |
| `specs/canvas/timeline/canvas-timeline-node.md` §4 第 1 条「添加片段」 | 现规则音频轨接受音频；本 Spec 将其扩展为可提供音频的源，并明确分离是独立命令。轨道数量/建轨方式以 `specs/canvas/timeline/canvas-timeline-model-revision.md` §3 为准。 |
| `specs/canvas/timeline/canvas-timeline-node.md` §4 第 2/3/4 条「移动/裁剪/分割」 | 分割/移动/裁剪的既有时间语义继续有效；本 Spec 只补充 `sourceAudioEnabled` 的传播和音频片段独立性。 |
| `specs/canvas/timeline/canvas-timeline-node.md` §4 第 8 条「轨道控制」、§5 第 7 条「音频」、§6 第 4 条「渲染在客户端完成」 | 轨道/片段音量、静音和导出音频混音规则继续有效；本 Spec 增加已分离视频片段的排除筛选与目标音频轨控制口径，并把片段 `volume` 从 0–1 线性改为 dB `[-60,20]`（v4）；轨道音量仍为 0–1。已于 2026-12-04 同步更新这些条款中的单位、范围与文案。 |
| `specs/canvas/timeline/canvas-timeline-node.md` 10.8.6「检查器常驻展开」 | 现规则片段/轨道均使用 0–100% 滑杆；本 Spec 将片段音量滑杆改为 dB（-60..+20、0.1 dB），轨道音量滑杆保持 0–100%。已于 2026-12-04 同步更新。 |
| `specs/canvas/timeline/canvas-timeline-model-revision.md`「数据契约与迁移」第 3 条 | 现规则固定 v3 视频/音频片段字段及 `volume` 0–1；本 Spec 改为 v4：为视频片段追加 `sourceAudioEnabled?`，片段 `volume` 改为 dB `[-60,20]`，并提供 v3 → v4 迁移。已于 2026-12-04 更新为该 Spec 的「数据契约 v4 修订」。（2026-12-06 起为 v5：v3→v4 迁移与旧版本读取已删除，v4 及更早整包拒绝；见该 Spec「数据契约 v5 修订」与 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1。本条历史记录保留。） |
| `specs/canvas/timeline/canvas-timeline-model-revision.md` §3 第 9/10 条 | 现规则为建轨入口只由拖动热区提供（内容放置可在无同类轨道时创建承载轨）、新建音频轨追加到末尾；分离是内容放置自动建轨路径之一（与素材箱“+”、上传、画布候选并列），只在无可用音频轨时创建一条；模型修订已于 2026-12-04 同步记录，并于 2026-12-05 明确内容放置边界。 |
| `specs/canvas/timeline/timeline-media-engine-architecture.md` §5 第 7/8/10/11/12 条 | 音频投影、增益/静音、源种类、预览/导出一致性和回归测试规则继续有效；本 Spec 增加 `sourceAudioEnabled` 筛选，事件源种类改取 `source.kind`，并把增益公式改为 `track.volume * 10^(clip.volume/20)`（片段 dB、绝对增益上限 10，不再按 0–1 截断）。已于 2026-12-04 同步更新，并补充第 13 条轻量增益预览通道与验收 14。 |
| `specs/media/client-video-editing.md` | 文件级分离音轨（m4a + 静音 mp4）继续用于单节点媒体编辑；本 Spec 明确时间线虚拟分离不复用它。 |
| `specs/canvas/canvas-autosave-history-semantics.md` | 保存/自动写回与历史语义不变；v5 节点读取/保存，v4 及更早整包拒绝且不迁移；分离/恢复使用既有原子提交与历史规则。 |
| `specs/canvas/timeline/canvas-timeline-multi-selection.md` | 多选选择语义不变；v1 分离/恢复只支持单选。 |

## 已确认决策

1. 2026-12-04：用户要求编写本 Spec。仅授权起草，不构成对上述业务规则、数据模型或恢复语义的确认。
2. 2026-12-04：用户要求本 Spec 向 OpenCut classic 对齐，并要求音频片段样式向 OpenCut 对齐。本修订据此补充对齐表与视觉规则；入口范围当日仍待确认（后由决策 13 确认）。
3. 2026-12-04：用户明确要求引入 OpenCut 的片段内可拖拽音量线。本修订据此加入 §6 第 8 条、技术影响与验收。
4. 2026-12-04：用户选择片段内音量线使用 OpenCut 的 dB 模型（-60..+20 dB、0.1 dB 步进、sqrt 曲线），随后确定片段 `volume` 改为 dB 持久化并升级 schema v4。本修订据此改写 §6 第 8 条、数据契约、技术影响、验收与对齐表。（2026-12-06 起文档版本为 v5；dB 语义不变，本条历史决策保留。）
5. 2026-12-04：用户确认轨道行高保持 64px；OpenCut 的 audio 50px / video 65px 行高不纳入本 Spec，像素级行高一致另立轨道几何变更。该决定不改变片段 dB、schema v4、混音或音量线行程（64px 片段扣除 20px 名称条后，7px 内缩仍给出 30px 行程）。（文档版本现为 v5；行高与 dB 结论不变。）
6. 2026-12-04：用户确认 v4 迁移策略为「v3 文档在读取时迁移到 v4」：保留现有时间线，v3 线性 `volume` 按 §1 第 5 条转 dB，图片 `1 → 0 dB`，轨道音量不变；v2 及更早整包拒绝。该迁移是纯函数转换，不修改服务端数据，旧 v3 节点首次保存后写回 v4。（2026-12-06 起该 v4 迁移策略已被 v5 取代：只接受 v5，v4 及更早拒绝且无迁移；本条为历史决策，保留原文。）
7. 2026-12-04：用户确认采用虚拟分离（复用原视频源、不生成新文件/素材条目、不请求服务端）。OpenCut classic 的 `buildSeparatedAudioElement` 同样复用同一 `mediaId` 新建时间线 audio element，不复制媒体资产；本项目对应同一 `sourceId` 新建音频片段。
8. 2026-12-04：用户确认音频轨可以引用有声视频源。音频轨片段源类型扩展为 `TimelineAudibleSource`：`kind === "audio"` 的音频源，或 `hasAudio === true`、`channels` 为 1/2 的视频源；片段角色仍由轨道 `kind` 决定。OpenCut 的 audio element 同样以视频 `mediaId` 引用媒体，与本项目一致。
9. 2026-12-04：用户确认同源冲突阻断：分离或恢复前，若存在与目标视频片段布局区间重叠且 `sourceId` 相同的音频轨片段，操作返回 `source-audio-conflict`，不自动删除、静音、复用或创建第二个音频片段。OpenCut 在分离和恢复时都不检查同源重叠，恢复只翻转开关，可能双声；本 Spec 为有意差异。
10. 2026-12-04：用户确认分离后的音频片段保持独立：不随视频片段移动、裁剪、分割、删除而联动，也不提供「删除视频自动删除音频」；需要联动时另立链接片段 Spec。OpenCut classic 的分离音频同样是独立 audio element，`apps/web/src` 未见链接片段机制，与此一致。
11. 2026-12-04：用户确认无空闲音频轨时允许分离自动追加一条音频轨。该建轨只在没有可用音频轨时发生，是内容放置的一部分，不创建空轨，属于 `specs/canvas/timeline/canvas-timeline-model-revision.md` §3 第 9 条内容放置自动建轨路径之一，与素材箱“+”、上传、画布候选并列；模型修订已同步记录该边界。
12. 2026-12-04：用户确认增益按目标轨生效：分离音频只受目标音频轨的轨道级 `volume`/`muted` 控制，原视频轨的轨道级 `volume`/`muted` 不再作用于它；片段级 `volume`（dB）/`muted` 在分离时复制，之后各自独立修改；不在分离时做跨轨增益补偿，也不把原视频轨音量烘焙进片段。
13. 2026-12-04：用户确认三处入口：选中视频片段的工具栏图标按钮、片段右键菜单、检查器「原声」区块；三处共用同一分离/恢复命令与可执行判定，不维护三套条件。片段右键菜单是时间线新增交互；检查器是本地增强，OpenCut 仅有工具栏 + 右键菜单。视频片段显示「原声已分离」标识，音频轨上的视频源片段显示音频样式与「视频原声/音频」文案。
14. 2026-12-04：用户确认字段名使用本项目风格的 `sourceAudioEnabled`，不采用 OpenCut 的 `isSourceAudioEnabled`；与 `hasAudio`、`muted` 等字段命名保持一致，语义仍对齐 OpenCut。
15. 2026-12-05：用户要求完整对齐 OpenCut 音量线拖动时的波形变化。采用 `output = 源峰值 × 片段增益`、-40 dB 对数映射与 `^1.5` 曲线、过 0 dBFS 燃烧色、静音片段波形为空、拖动音量线实时重绘；轨道音量/静音不作用于波形。本修订据此改写 §6 第 7 条、对齐表、技术影响与验收 12/14。
16. 2026-12-09：用户报告提高片段音量后出现爆音与杂音，要求评估音量算法与 OpenCut / OpenReel 的差异。经源码核对，本项目此前输出链无限幅，超过 0 dBFS 的样本在输出与 AAC 编码处被硬削波；OpenCut classic 在主输出使用 `DynamicsCompressor`（−1 dB、20:1、1 ms/120 ms）+ 0.98 headroom，导出另对整段混音做同样的 mastering 与峰值钳制。用户明确要求「预览和导出都加」。本修订据此改写 §5 第 8 条、异常边界、技术影响、验收 16–17 与对齐表；导出因分块流式渲染无法跨 `OfflineAudioContext` 复用原生压缩器状态，改用同参数的跨块样本级 lookahead 限幅器。该决策取代此前「允许削波、不做限幅」的规则。

## 待确认事项

无。原「浏览器波形支持」验证项已于 2026-12-05 实现后在浏览器验证：视频源音频片段在音频轨上正常显示波形，见「当前状态」。

## 当前状态

> 2026-12-06 起时间线文档版本为 v5：只接受 v5，v4 及更早拒绝且无迁移（见 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1）。以下历史记录中的 schema v4、v3→v4 迁移与相关实现描述保留为当时记录；本 Spec 的 dB 音量、分离/恢复与 `sourceAudioEnabled` 规则继续有效。

- 2026-12-04：按用户要求起草本 Spec。状态为「草稿」；未修改业务代码，未修改任何现有 Spec，未运行测试，未提交或推送。
- 2026-12-04：按用户反馈补充 OpenCut classic 对齐表、工具栏/右键入口与音频片段视觉规则；状态仍为「草稿」，未修改业务代码，未运行测试，未提交或推送。
- 2026-12-04：按用户要求加入片段内可拖拽音量线，并更新技术影响、验收与对齐表；预览明确走播放引擎轻量增益通道，禁止每帧 `setDocument`；状态仍为「草稿」，未修改业务代码，未运行测试，未提交或推送。
- 2026-12-04：按用户选择把音量线改为 OpenCut dB 模型，并按用户确定把片段 `volume` 改为 dB 持久化、schema 升为 v4；同步更新数据契约、v3 → v4 迁移、技术影响、验收、对齐表与待确认项；状态仍为「草稿」，未修改业务代码，未运行测试，未提交或推送。
- 2026-12-04：补充音量线中心/命中区定位、预览覆盖按事件 id 保存、无变化不产生历史、解析入口接受 v3→v4、波形纵向映射差异与 64px 行高下的 30px 行程说明；状态仍为「草稿」，未修改业务代码，未运行测试，未提交或推送。
- 2026-12-04：用户确认轨道行高保持 64px；更新已确认决策、对齐表与待确认事项，行高对齐另立轨道几何变更；状态仍为「草稿」，未修改业务代码，未运行测试，未提交或推送。
- 2026-12-04：用户确认 v4 迁移策略为「v3 文档在读取时迁移到 v4」；更新已确认决策、待确认事项与当前状态，v2 及更早仍整包拒绝；状态仍为「草稿」，未修改业务代码，未运行测试，未提交或推送。
- 2026-12-04：用户确认采用虚拟分离；核对 OpenCut classic 复用同一 `mediaId` 新建 audio element、不生成新文件或素材条目，与本项目同一 `sourceId` 新建音频片段对齐；更新决策、对齐表与待确认事项；状态仍为「草稿」，未修改业务代码，未运行测试，未提交或推送。
- 2026-12-04：用户确认音频轨可以引用有声视频源；核对 OpenCut audio element 同样以视频 `mediaId` 引用媒体；更新决策、待确认事项与当前状态；状态仍为「草稿」，未修改业务代码，未运行测试，未提交或推送。
- 2026-12-04：用户确认同源冲突阻断；核对 OpenCut 分离/恢复均不检查同源重叠、恢复只翻转开关可能双声，本 Spec 为有意差异；更新决策、对齐表与待确认事项；状态仍为「草稿」，未修改业务代码，未运行测试，未提交或推送。
- 2026-12-04：用户确认分离后的音频片段保持独立、不与视频联动；核对 OpenCut classic 的分离音频为独立 audio element，未见链接片段机制；更新决策、对齐表与待确认事项；状态仍为「草稿」，未修改业务代码，未运行测试，未提交或推送。
- 2026-12-04：用户确认无可用音频轨时允许分离自动建轨；更新决策、§2 第 4 条、模型修订例外记录与待确认事项；状态仍为「草稿」，未修改业务代码，未运行测试，未提交或推送。
- 2026-12-04：用户确认增益按目标轨生效；更新决策、§2 第 5 条、验收第 3 条与待确认事项；状态仍为「草稿」，未修改业务代码，未运行测试，未提交或推送。
- 2026-12-04：用户确认入口为工具栏、右键菜单与检查器三处；更新决策与待确认事项，明确三处共用同一命令与判定；状态仍为「草稿」，未修改业务代码，未运行测试，未提交或推送。
- 2026-12-04：用户确认字段名为 `sourceAudioEnabled`；更新决策、对齐表与待确认事项；状态仍为「草稿」，未修改业务代码，未运行测试，未提交或推送。
- 业务决策已全部确认：虚拟分离、音频轨引用有声视频源、同源冲突阻断、v4 读取迁移、行高、分离音频独立性、自动建轨、目标轨增益、三处入口与字段命名；仅剩浏览器波形支持需实现后验证（失败显示占位，不阻断播放）；行高差异按有意差异记录（波形纵向映射的有意差异已由 2026-12-05 决策 15 取代）。（v4 读取迁移已于 2026-12-06 随 v5 删除；其余决策继续有效。）
- 2026-12-04：用户明确将本 Spec 状态设为「已确认」；业务规则、数据契约、技术方案与验收标准以此版本为准。该确认不授权数据库变更、生产部署、提交或推送；实现前先同步更新 `canvas-timeline-node.md`、`canvas-timeline-model-revision.md` 和相关媒体引擎规则，再进入实现。
- 实现前需按 `AGENTS.md` 第十二章完成 Spec 确认；确认不等于授权提交、推送、数据库变更或生产部署。
- 2026-12-05：实现完成，受影响的 `canvas-timeline-node.md`、`canvas-timeline-model-revision.md`、`timeline-media-engine-architecture.md` 已同步。实现范围：schema v4 与 v3 读取迁移、`sourceAudioEnabled` 解析/序列化、分离/恢复命令与冲突判定、自动目标轨与追加、预览投影与导出音频事件筛选、片段 dB 音量（检查器滑杆、音频片段包络、音量线、轻量增益预览、键盘/ARIA）、三处入口与 i18n、OpenCut 对齐视觉。实现中发现并修复：v3 图片片段 `volume !== 1` 曾被迁移透传后被 v4 规则接受（v4 图片合法值恰为 0），现迁移返回 `null` 整包拒绝，并补充回归测试。
- 2026-12-05：检查结果：`npx tsc --noEmit` 通过；变更文件 ESLint 通过；时间线测试 49 个文件 / 658 个用例全部通过（`--maxWorkers=1` 串行）。真实浏览器走查通过：带音轨视频从工具栏/右键菜单/检查器三路分离与恢复、同源重叠阻断、自动目标轨、标识与紫色音频样式、音量线拖动/键盘/单步历史/检查器联动、删除分离片段后恢复、撤销/重做、重载后持久化；明暗主题均正常；重载后无错误浮层，除既有 React Flow attribution 警告外无与分离功能相关的运行错误；走查早期由合成 `pointerdown` 触发的一次 Radix `setPointerCapture` 异常为自动化操作伪影，真实交互未复现。浏览器波形验证项通过：视频源音频片段在音频轨正常显示波形。
- 2026-12-05：真实导出实测（1080p，分离态与恢复态各一次）：输出均为 H.264 1920×1080 4.000s + AAC 48kHz 立体声 4.032s；音频 `mean_volume -21.1 dB / max_volume -14.5 dB`，与源文件电平一致（若分离态重复混入视频原声与音频片段，峰值应约 +6 dB），即分离态导出音频只出现一次；恢复态导出音频回归。输出以视频节点持久化。
- 2026-12-05：尚未完成/未验证：真实听感未验证（本环境浏览器页面不可见、无法试听），因此「播放时仅音频轨发声」「拖动音量线实时改变混音」仅由播放投影/增益单测与导出电平验证覆盖，需用户实机听感确认；代码尚未提交/推送（等待用户明确确认），故状态保持「已确认」，未改为「已实现」。走查使用开发库一次性账号 `walk1205audio`（用户 id 20）与项目 `mx96dhjcbx36sh`（含两次导出输出节点），尚未清理，待用户决定。
- 2026-12-05：按决策 15 完成 OpenCut 波形完整对齐：`audio/volume.ts` 新增 `waveformBarFraction`（-40 dB 下限、`^1.5` 曲线、0 dBFS 封顶）；`lib/audio-peaks/draw-waveform.ts` 增加可选 `outputGain`/`fractionAt`/`burnColor`，缺省线性路径不变；`TimelineClipWaveform` 按「源峰值 × 片段增益」绘制、静音为空、过 0 dBFS 条顶 1px 燃烧色，并订阅音量线预览 store 只重绘匹配片段（不触发 React 重渲染，预览期间不重建 backing store）；`TimelineTracks`/`TimelineEditor` 接线预览 store 与片段音量；`globals.css` 增加 `--timeline-audio-waveform-burn`。静态波形（媒体 UI）仍走线性路径。
- 2026-12-05：检查结果：`npx tsc --noEmit` 通过；变更文件 ESLint 通过；时间线、波形、i18n 与架构测试 56 个文件 / 723 个用例全部通过（`--maxWorkers=1` 串行）。
- 2026-12-05：浏览器验证（开发项目 `mx96dhjcbx36sh` 的分离音频片段）：0 dB 波形正常（901 个非透明像素）；+20 dB 全部条满高且 48 根条各出现 1px 橙色燃烧色（48 个橙色像素）；-60 dB 波形为空；检查器静音后 +20 dB 波形为空，取消静音后恢复。拖动音量线实时预览：自动化环境页面不可见、Chrome 暂停 rAF，仅在页面内临时把 rAF 替换为 setTimeout 后复验（验证后已恢复原 rAF）：拖至 14.6 dB 时波形实时增高并出现 1 个燃烧像素，松手后保持，Ctrl+Z 回到 -60 dB 且波形为空。最终测试片段约 -0.9 dB。
- 2026-12-05：重新挂载验证：重新加载后打开时间线编辑器，波形按持久化音量正确重绘（-60 dB 时为空）；控制台仅既有 React Flow attribution 警告。HMR 热更新时出现一次 `useEffect` 依赖数组长度变化警告（旧 11 项 → 新 16 项），为 Fast Refresh 在旧实例上应用新依赖数组的调试期现象，全新挂载未复现。
- 2026-12-05：除提交/推送外，本 Spec 与决策 15 相关的规则、实现与验收项均已通过；代码仍未提交/推送，状态保持「已确认」，未标记「已实现」。
- 2026-12-05：用户反馈「听感没问题」，实机听感确认通过；代码仍未提交/推送，状态保持「已确认」。用户同时提出 OpenCut 在拖动音量线时波形会随音量变化，要求评估该行为能否对齐；该差异当时被 §6 第 7 条与本文件对齐表明确排除在范围外。该要求后于同日按决策 15 确认并完成完整对齐，见下方状态。
- 2026-12-05：代码已随 `ddfd49af` 提交（38 个文件，含本 Spec、schema v4、分离/恢复、dB 音量线、波形对齐与回归测试），提交信息 `feat(web): 实现时间线音频分离与 OpenCut 音量线波形对齐`；提交后工作树干净，未推送。验收 1–16 的自动化、真实浏览器走查、真实导出与用户实机听感均已完成并记录在上方条目；按 `AGENTS.md` 十二.4.4 与用户「能改为已实现的就改为已实现」的指示，本 Spec 状态由「已确认」改为「已实现」。走查用一次性账号 `walk1205audio` 与项目 `mx96dhjcbx36sh` 已于同日清理，见下条。
- 2026-12-05：已清理走查数据：删除一次性账号 `walk1205audio`（用户 id 20）、项目 `mx96dhjcbx36sh`、3 个文件对象（1 个上传源 + 2 个导出产物）及对应存储对象；用户名、用户 id、项目 id、文件账本、用户存储前缀与派生产物均核验无残留。
- 2026-12-09：按用户要求为预览与导出加入主输出限幅（决策 16）。新增 `audio/mastering.ts`：预览 mastering 链与导出跨块流式 lookahead 限幅器；`audio-scheduler.ts` 在 master 后接入限幅链并在释放时断开；`export/render.ts` 对每个 5 s 分块混音结果限幅后送编码器，末块 flush 补齐尾部。实现与自动化验证结果见下方状态记录；限幅后的实际听感与真实导出电平仍需用户验收。
- 2026-12-09：自动化检查（串行）：新增 `timeline-mastering.test.ts` 8 用例（低于阈值仅乘 0.98、短输入 flush、热脉冲峰值 ≤0.98、首样本保护、分块与整段逐样本一致、立体声联动、release 恢复、参数口径）；`audio-scheduler.test.ts` 11 用例（含 mastering 链参数与释放断开）；`export-render-truncation.test.ts` 10 用例（导出路径经限幅后正常完成）；时间线全部 83 文件 / 1077 用例、架构 7 文件 / 56 用例通过（`--maxWorkers=1`）；web `tsc --noEmit` 与变更文件 ESLint 通过。未覆盖：真实浏览器听感、监听输出电平测量与真实导出文件的峰值/时长实测；预览压缩器引入的固定延迟（与 OpenCut 相同量级）未做音画同步实测。Spec 状态保持用户此前设置的「已实现」，本次限幅改动待用户听感验收后决定是否维持。
- 2026-12-09：用户试听后确认「听感没问题」，限幅改动的主观听感验收通过。真实导出文件的峰值/时长仍未实测（导出限幅路径由自动化用例覆盖）；代码仍未提交/推送，状态保持用户此前设置的「已实现」。
