# Canvas Timeline Clip Speed（时间线片段变速）

状态：已实现（2026-12-07 起草；同日用户「按推荐确认」全部 11 项决策并授权实现，首版实现已完成但未提交。同日用户追加「Change pitch」需求并选择「加开关，默认保持音高」，随后「确认并实现」确认决策 12–17 并授权实现保持音高部分；2026-12-08 保持音高代码已实现（工作区未提交），自动检查与部分浏览器验收通过；同日用户 0.5× 听感验收未通过（金属感/水声/回音），用户随后回复「按 B2 实现」，确认决策 18 采用 B2 架构；实现已切换为 Signalsmith Stretch（预览 AudioWorklet、导出 Web Worker），移除 soundtouchjs。定向自动检查与浏览器功能验收已通过，用户 2026-12-08 确认 0.5×/0.01×/5× 听感验收通过；2026-12-08 补齐验收（导出内容、0.5× 稳定性、≥10 分钟长片段内存、0.01× 边界、root Vitest/全量 ESLint）已完成，实现代码已随 df4227fd 提交（未推送）；2026-12-08 用户确认验收全部完成并将状态设为「已实现」。数据契约、编辑语义、音频/导出行为以本文确认版本为准；确认不等同于授权数据库变更、生产部署、提交或推送。）

> 对齐基线：OpenCut classic `main@cf5e79e`（本地只读参考）；同时对照 OpenReel `b8f00fd`（`https://github.com/Augani/openreel-video`，本地只读参考）。本文只采用已核对的行为语义，不复制其数据结构或实现代码。
> 契约归属：本文定义「片段变速 `retime`、速率范围、时长派生、源时间映射、变速编辑、预览/音频/导出传播、检查器变速页」。数据模型其余字段仍以 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1 为权威；时间基、项目帧率、编辑量化与最短片段仍以 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 为权威；本文只补充 rate 相关映射，不复制其正文。

## 目标

1. 视频/音频片段可设置播放速率（0.01×–5.00×），片段时长由源内跨度与速率派生。
2. 变速不改变源内 `in/out`，只改变片段在时间线上的持续时间；主轨保持首尾相接，覆盖轨/音频轨允许空隙，增长不得与同轨后一片段重叠。
3. 预览、胶片条、波形、音频与导出使用同一 rate 与同一源时间映射，禁止预览/导出口径分裂。
4. v7 时间线文档无损迁移到 v8；剪贴板、打开、保存、导出前校验走同一解析路径。
5. 首版不引入速率曲线、关键帧或自动重定时。
6. 默认保持音高（变速不改变音高）；用户可显式开启「声音变调」，此时预览与导出按原生 `playbackRate` 随速率改变音高。两种策略在预览与导出必须一致。

## 范围

- 数据契约 v8：`retime` 字段、解析/迁移、序列化与剪贴板。
- rate 语义：时长派生、布局、源时间映射、合成时长。
- 编辑操作：设置速率、裁剪、分割、播放头切、移动、粘贴、原声分离。
- 预览：画面取帧、胶片条、波形、播放头/时长。
- 音频：预览排程、播放头定位、暂停/恢复、源音频投影。
- 导出：视频取帧、音频混合、时长/帧数、音画同步。
- 检查器变速页签、字段、只读门控、历史与文案。
- 受影响 Spec 条款修订。

## 非目标

- 独立变调（pitch shift，只改音高不改时长）、音高曲线/关键帧、自动音高修正：不提供。「声音变调」开关只表示变速时是否随速率改变音高，不提供独立变调量或音高预设。
- 速率曲线、关键帧、自动加速/减速、时间重映射。
- 图片片段变速；图片时长继续由 `out` 表示。
- 变速时自动裁掉/推挤其他轨道片段；仅同轨主轨涟漪，其他轨道绝对时间不变。
- 反转播放、冻结帧、时间插值（帧混合/光流）、速率拉伸工具、多选批量变速、分离音频联动变速。
- 变速后自动调整项目帧率/时间码格式。
- 音频响度归一化、变速/音高保持以外的额外音质优化。
- 服务端/数据库/对象存储接口变更。

## 已确认需求与决策

- 用户 2026-12-07「回到变速吧」，要求恢复变速讨论；此前曾指示「先对齐 OpenCut 帧率，再讨论别的」。
- 2026-12-07 用户「按推荐确认」：确认「已确认决策」1–11 的全部建议值——v8 `retime`、rate 0.01–5.00、首版不保持音高、时长派生与主轨涟漪/覆盖轨音频增长拒绝、最短 1 项目帧、裁剪/分割单次取整、变速页签与门控、预览/导出统一 `playbackRate`、rate=1 规范化、0.01× 不设上限、分离音频首版不联动。
- 2026-12-07 用户提出「Change pitch 这个好像没加？默认不要打开」，并选择「加开关，默认保持音高」：新增 `retime.maintainPitch` 与「声音变调」开关，默认关闭（保持音高）；必须同时实现预览与导出的音高保持时间伸缩，并完成实时原型验证，不是只补一个 UI 控件。详细方案见「待确认决策（2026-12-07 追加）」。

## 现状与已验证事实

### OpenCut classic（源码只读核对）

1. `RetimeConfig { rate, maintainPitch? }`；`DEFAULT_RETIME_RATE = 1`、`MIN = 0.01`、`MAX = 5`，`clampRetimeRate` 对非有限/≤0 回落 1（`apps/web/src/retime/rate.ts`、`timeline/types.ts`）。
2. 源时间映射 `sourceTime = clipTime × rate`、`clipTime = sourceTime / rate`；时长映射 `timelineDuration = sourceSpan / rate`（`retime/resolve.ts`）。
3. 改速率只改 `retime` 与派生 `duration`，不改 `trimStart/trimEnd`；没有邻段涟漪（`timeline/update-pipeline.ts`）。
4. 分割先对左段源跨度取整一次，再用总源跨度减左段得到右段，两段保留 `retime`；独立取整会破坏 `leftSourceSpan + rightSourceSpan == totalSourceSpan`（`commands/timeline/element/split-elements.ts`）。
5. 变速页签：数字字段步长 0.01，`0.01–5`，scrub 范围 0.01–1 / 1–5，重置到 1；“Change pitch”开关默认开启（即 `maintainPitch` 默认 false，变速默认改变音高）；`rate === 1 && !maintainPitch` 时 retime 为 undefined（`speed/components/speed-tab.tsx`）。
6. 音频：不保持音高时 `AudioBufferSourceNode.playbackRate = rate`；保持音高时预渲染整段 retimed buffer（`soundtouchjs` PitchShifter，`tempo=rate,pitch=1`），整段缓存（`core/managers/audio-manager.ts`、`retime/audio-stretch.ts`）。
7. OpenCut 的 `duration` 是显式存储字段；本项目时长由 `out-in` 派生，因此不能照搬其字段结构与「无涟漪」行为，需按本项目主轨不变量适配。

### OpenReel（源码只读核对，`b8f00fd`）

1. 核心动作 `clip/setSpeed` 同样把时间线时长视为派生值：`duration = (outPoint - inPoint) / speed`，速率范围 0.1–20；动作本身只改 `speed` 与 `duration`，不做涟漪或重叠校验（`packages/core/src/actions/handlers/clip-fx.ts`、`editing/speed-limits.ts`）。
2. 应用层 `planClipSpeedEdit` 提供 `speed`、绝对 `duration`、`durationScale` 三种输入，带 `ripple` 开关；开启时右到左处理、移动同轨后续片段并联动 sync-lock 轨道，关闭时增长撞到后一片段即拒绝；速率拉伸按项目帧吸附，且片段存在速率曲线/冻结帧时拒绝改速（`packages/core/src/editing/clip-speed-edit.ts`）。
3. 恒定速率映射 `sourceTime = inPoint + localTime × speed`；分割在时间线上保持播放头切点与两段时长精确，源切点按 rate 计算为小数（`createClipFragment` 不取整）；裁剪把源边缘移动 `时间线 delta × rate`。其时长是显式浮点字段，因此不需要本项目 tick 模型的取整协调（`editing/clip-fragments.ts`、`editing/timeline-tool-edit.ts`、`editing/timeline-trim-tools.ts`）。
4. 音频默认保持音高（`pitchCorrection` 缺省 true）：WSOLA 时间伸缩（40ms 帧、12ms 搜索窗）在 Web Worker 中按「源 buffer + 速率 + 使用范围」缓存；未就绪时先用 `playbackRate` 重采样播放，完成后交叉淡化切换到拉伸 buffer；缓存每源最多 8 项、单范围上限 600s，内联回退上限 60s（`audio/time-stretch.ts`、`audio/stretch-cache.ts`、`audio/realtime-audio-graph.ts`）。
5. 不保持音高或未命中缓存时，预览/导出音频都用 `AudioBufferSourceNode.playbackRate = speed`；导出音频与预览共用同一 WSOLA 缓存（`audio/audio-engine.ts`）。
6. 视频预览通过 `SpeedEngine` 的源时间映射取帧；速度曲线用 `1/speed` 数值积分，另有反转、冻结帧、时间插值（frameSampling/frameBlending/opticalFlow）与多选变速（`video/speed-engine.ts`、`apps/web/src/components/editor/inspector/SpeedSection.tsx`）。
7. 检查器用倍率而非百分比：自定义字段步长 0.1、范围 0.1–20，预设 0.25/0.5/0.75/1/1.25/1.5/2/3/5；有分离音频时可切换「Apply speed to audio」，视频可开反转与时间插值（同上）。
8. 未运行 OpenReel 代码；以上为源码核对结论，不作为本项目行为已验证。
9. 2026-12-08 复核上游 `b8f00fd`（含 `feat/1.0-pro-audio-watch`）及本地 checkout：只有一套 WSOLA（`packages/core/src/audio/time-stretch.ts`：40ms 帧、20ms 半帧 hop、12ms 搜索、Hann 重叠归一），速度相关 UI 只有 `maintainPitch` 复选框，没有三算法/三质量选项；仓库中的 Fast/Balanced/Smallest 是导出编码模式（`encodeMode`），不是变速算法。未找到可对齐的「3 种算法 × 3 种质量」实现。

### 本项目（源码只读核对）

1. 模型为 v7：`TIMELINE_TICKS_PER_SECOND = 120000`、每时间线 `fps`、`TimelineClipBase { id, sourceId, in, out, volume, muted? }`；可视/音频片段各自加 `start` 等字段；图片 `in=0`、`out` 即时长（`web/src/features/canvas/timeline/model.ts`）。
2. `clipDuration`/`clipDurationTicks` 当前返回 `out-in`（图片 `out`）；`trackClipLayouts` 由该值派生 `durationTicks/endTick`；`sourceTimeAt = clip.in + (timelineTime - start)`；`timelineLayout` 的合成时长取所有片段终点最大值（`model.ts:501-509、588-663、670-673`）。
3. 解析器 v7 只要求 `out-in ≥ 1 tick`、`out ≤ floorToTick(source.duration)`；图片拒绝 `volume/muted/sourceAudioEnabled`；v6→v7 迁移只改版本与 fps；v5 拒绝（`model.ts:693-857`）。
4. `trimClip` 当前把时间线 delta 直接加到源 `in/out`；`splitClip` 的切点 `cut = in + (splitTick - startTick)`；主轨左裁后 `reflowVisualClipTracks` 重排后续起点；覆盖轨左裁 `in += nextStart - startTick`；音频同构（`operations.ts:1605-1835`）。
5. `detachClipAudio` 复制 `in/out/start/volume/muted` 创建音频片段；当前没有 retime 可复制（`operations.ts:783-828`）。
6. 播放文档 `audioFrameOf` 用 `sourceStart = clip.in`、`timelineStart/End = layout tick / 120000`；`audioTimelineKeyOf` 含 id/sourceId/kind/src/timelineStart/timelineEnd/sourceStart；`timelineStructureKey` 只剔除 transform/opacity/blendMode（`playback-engine/document.ts:29-68`）。
7. 预览音频 `TimelineAudioScheduler` 用 `AudioBufferSink` 流式解码、`StreamingAudioResampler` 连续重采样、`createBufferSource()` 按绝对时间排程；当前 `sourceStartTime = clip.sourceStart + max(0, clock - timelineStart)`，无 `playbackRate`（`audio/audio-scheduler.ts:235-355`）。
8. 导出视频按 `sourceTimeAt(clipLayout, time)` 取源帧；导出音频按 `sourceStart = clip.in + (windowStart - clipStart)`、`timelineStart = clipStart + (chunk.timestamp - clip.in)` 混音，无 rate（`export/render.ts:480-515、645-741`）。
9. 检查器页签为视频「变换/混合/音频/信息」、图片「变换/混合/信息」、音频「音频/信息」；视觉字段在播放/导出/预览手势中只读，提示文案为“视觉属性只读”（`editor/TimelineInspector.tsx:221-253、63-67`）。
10. 已有客户端音频变速管线（解码全量 PCM → 伸缩 → AAC），仅用于 `AudioNode` 的音频变速，范围 0.1–4，不是时间线片段变速；B2 前该管线使用 `soundtouchjs`，B2 后随依赖移除改用 `signalsmith-stretch-js` Worker（`editing/client-media/client-video.ts`、`nodes/AudioNode.tsx`）。
11. 项目规则要求：变速涉及数据结构、编辑语义和跨模块行为，必须先确认 Spec 再实现；不得先写代码。

### 尚未验证的推测

1. 5× 预览时源帧需求最高可达项目帧率的 5 倍；现有帧服务/Worker 能否稳定供帧未实测，允许丢帧但不得影响播放时钟/音频。
2. 流式伸缩在实时预览中的启动延迟、尾部 flush 与音质未在本项目验证；仅确认既有离线管线可用。**（2026-12-08 已由决策 18 B2 取代：改用 Signalsmith AudioWorklet/Worker，DSP 不再位于主线程；本条的验证要求仍适用于新架构。）**
3. 0.01× 会把片段时长放大 100 倍，导出帧数与耗时可能极大；现有进度/取消是否足够未实测。
4. OpenCut 的变速 UI、涟漪/重叠行为只做源码核对，未在本项目运行环境复现。
5. OpenReel 的 WSOLA/Worker/范围缓存方案只做源码核对，未在本项目运行；其实时启动延迟、内存与音质未验证。

## OpenReel 对照结论

> 以下为 2026-12-07 首版决策时的对照结论。用户随后追加「默认保持音高」，第 4、7 条关于「首版不采用保持音高」的方向已被本文「待确认决策（2026-12-07 追加）」取代；其余结论仍有效。首版实现继续保留，但音频策略按追加方案调整。

1. **一致、可直接确认**：OpenReel 也采用「源区间不变、时间线时长由源跨度与速率派生」和「`sourceTime = in + 时间线偏移 × rate`」的恒定速率模型；裁剪的源边缘移动量同样为 `时间线 delta × rate`。本文规则 2、4.2、4.3 的公式与其一致，不需要改。
2. **tick 模型不可照搬**：OpenReel 的时间线时长是显式浮点字段，分割可以保持切点与两段时长精确、源切点为小数；本项目 `duration = out - in` 派生且源/时间线均为整数 tick，无法同时保持三者精确。本文规则 4.3 的「一次取整 + 后段起点取前段派生终点 + 主轨重排」是在本项目不变量下的正确适配，优于直接照搬 OpenReel 的浮点分割。不引入显式 `duration` 字段。
3. **编辑策略不扩大首版范围**：OpenReel 的 ripple 开关、多选变速、速率拉伸、sync-lock 联动属于更完整的 NLE 编辑策略；本项目首版只做单片段 rate + 主轨固定涟漪 + 覆盖轨/音频增长拒绝。OpenReel 的核心动作本身不做重叠校验，本文在操作层统一拒绝重叠，比其检查器路径更严格。多选/速率拉伸/联动留作后续，不进入 v8 契约。
4. **保持音高是 OpenReel 的真实优势，但首版不采用**：OpenReel 默认保持音高，代价是整段源范围的 WSOLA 预渲染、Worker、按范围缓存、未就绪时的重采样回退与切换淡化；这依赖「整段音频 buffer」而不是本项目的 `AudioBufferSink` 流式解码。若首版纳入，必须同时改造预览音频的缓冲/缓存/回退策略，属于独立架构工作，不能用离线 `soundtouchjs` 结论替代。本文继续采用 OpenCut 默认的「变速改变音高」，并保留 OpenReel 的 WSOLA + 缓存 + 回退作为后续保持音高 Spec 的参考方案。
5. **速率范围**：OpenReel 为 0.1–20（上限高于 OpenCut，下限更窄）；本文建议保持 OpenCut 的 0.01–5，理由是检查器精度/拖动范围、5× 以上预览供帧与导出成本、以及既有 OpenCut 对齐基线。若用户需要 >5× 快放，可在确认前改为 0.01–20；解析器与数据契约不需要迁移，但 UI scrub 范围需重划。
6. **不采用**：反转、速率曲线/冻结帧、时间插值/光流、速率拉伸工具、多选批量变速、分离音频联动。它们不是本版变速的必要组成，且会扩大数据契约、预览/导出与 UI 范围。
7. **结论**：OpenReel 的恒定速率核心算法与本文一致；其额外能力主要是编辑策略与音高保持，前者不属于首版，后者需独立架构评估。因此不照搬 OpenReel 实现，保留本文方案；仅把「WSOLA + Worker + 范围缓存 + 重采样回退」记为后续保持音高的参考。

## 业务规则

### 1. v8 数据契约

1. 新增类型（`maintainPitch` 为 2026-12-07 追加，见决策 12–17）：
   ```ts
   type TimelineRetime = { rate: number; maintainPitch?: boolean };
   ```
   `TimelineClipBase` 增加可选 `retime?: TimelineRetime`。`maintainPitch` 缺省为 `true`（保持音高）；只有 `false` 需要持久化，表示变速时改变音高。`retime` 不含曲线、关键帧或独立变调量。
2. `rate` 必须为有限数，范围 `[0.01, 5]`；UI 步长 0.01；解析器接受范围内任意有限数，不做静默取整。缺失 `retime` 等价于 `rate = 1`、`maintainPitch = true`。`maintainPitch` 不影响 rate 范围与时长派生。
3. 图片片段禁止 `retime`（与 `volume/muted/sourceAudioEnabled` 的图片限制同层）；视频片段（含无可听音轨的视频）与音频片段允许。
4. v8 在 v7 基础上只增加 `retime` 可选字段与 `schemaVersion: 8`；其余结构、默认值、字段顺序与不变量沿用 v7，除非本文另有规则。
5. v7→v8 迁移只把 `schemaVersion` 改为 8，不新增/改写任何片段字段；迁移结果再走完整 v8 校验。v6→v7→v8 链式迁移；v5 及更早仍整包拒绝。
6. 解析器在 v8 校验：`retime` 若存在必须是对象、`rate` 合法、`maintainPitch` 若存在必须是布尔；图片携带 `retime` 拒绝；非图片的派生时间线时长 `round((outTick - inTick) / rate)` 必须 ≥ 1 tick。归一化：`maintainPitch !== false` 视为保持音高，`rate = 1` 时删除整个 `retime`；`rate = 1 && maintainPitch === false` 保留 `{ rate: 1, maintainPitch: false }` 以记住开关状态。`out-in ≥ 1 tick`、`out ≤ sourceUsableTick` 的 v7 规则不变。
7. 序列化顺序：可视片段 `retime` 位于 `muted` 之后、`sourceAudioEnabled` 之前；音频片段位于 `muted` 之后；`retime` 内先 `rate` 后 `maintainPitch`，`maintainPitch` 仅在 `false` 时写出。仅当存在时写出。`timelineDataEquals`、保存 delta、剪贴板比较共用同一序列化，并在比较前按规则 1.6 归一化（`rate = 1 && maintainPitch !== false` 的 `retime` 视为缺省）。
8. 剪贴板嵌套时间线、编辑器打开、画布加载、保存前校验、导出前校验都走同一 `parseTimelineData`；v7 载荷迁移为 v8，v6 链式迁移。外层剪贴板版本不变。
9. 不新增服务端字段、数据库迁移或文件类型；时间线文档仍随 `canvasData` 持久化。

### 2. 速率、时长与源时间

1. `rateOf(clip) = clip.retime?.rate ?? 1`；`sourceSpanTicks = timelineTicks(out) - timelineTicks(in)`。
2. 时间线时长：`durationTicks = round(sourceSpanTicks / rate)`，正数四舍五入到整数 tick；`clipDurationTicks`/`clipDuration`、`trackClipLayouts`、`timelineLayout`、合成时长、片段宽度与时长角标统一使用该派生值。图片片段不受影响（`durationTicks = timelineTicks(out)`）。
3. 源内 `in/out` 是权威；时间线时长是由它们与 rate 派生的值，不新增持久化 `duration` 字段。变速不得改写 `in/out`。
4. 源时间映射：`sourceTimeAt(layout, t) = clip.in + (t - start) * rate`；逆映射 `timelineTimeAtSource = start + (sourceTime - in) / rate`。调用方沿用现有约定，将源时间钳制到 `[in, out]`；图片恒为 0。
5. 片段布局：`startTick` 仍取持久化 `start`（主轨由顺序派生），`endTick = startTick + durationTicks`；`clipContainsTime`、`clipEnd`、合成时长、媒体池窗口、播放头结束判定自动随派生时长变化。
6. 边界：`durationTicks ≥ 1`（解析下限）；界面编辑产生的新时长须 ≥ 1 个项目帧（规则 4.1）。rate 1 时所有公式退化为现有 v7 行为，逐字段等价。
7. 变速不改变项目帧率、时间码格式、标尺刻度与编辑量化；最短片段仍按项目帧率计算。

### 3. 设置速率

1. 新操作 `setClipRetime(data, trackId, clipId, rate, maintainPitch = true)`：
   - 校验 rate 有限且在 `[0.01,5]`，否则 `invalid-rate`；
   - 片段/源存在，否则 `track-missing`/`source-missing`；
   - 图片片段返回 `invalid-time`（UI 不提供入口）；
   - 计算 `nextDurationTicks = round(sourceSpanTicks / rate)`；若 `< 1 个项目帧` 返回 `too-short`；
   - 目标 `retime` 表示按规则 1.6 归一化：`rate = 1 && maintainPitch !== false` 时缺省，否则写入 `{ rate, ...(maintainPitch === false ? { maintainPitch: false } : {}) }`；
   - 与当前有效 rate、有效 maintainPitch 均相同且目标表示已规范时返回原文档（无历史）；rate 1 且文档残留默认 `retime` 时按规则 3.2 规范化删除。
2. 写入只改 `retime`（rate 1 且保持音高时删除 `retime`；rate 1 且改变音高时保留 `{ rate: 1, maintainPitch: false }`），不改 `in/out`。
3. 主轨：**rate 变化时**按现有主轨重排逻辑（`reflowVisualClipTracks` 或等价）从 0 重新写入后续片段 `start`，保持首尾相接；只影响同轨后续片段，其他轨道绝对时间不变。**仅 `maintainPitch` 变化时**派生时长不变，不触发重排、不改变任何 `start`。
4. 覆盖轨：**rate 变化时** `start` 不变；若 `start + nextDurationTicks` 大于同轨下一片段起点（tick 严格大于）返回 `overlap`；缩短留下空隙；不移动任何后续片段。轨道末尾增长允许，合成时长随之增大。仅 `maintainPitch` 变化时不作重叠校验。
5. 音频轨：**rate 变化时** `start` 不变；与同轨后一片段重叠返回 `overlap`；缩短留下空隙；不移动后续片段。前一相邻片段不受影响。仅 `maintainPitch` 变化时不作重叠校验。
6. 改变 rate 或 `maintainPitch` 不改片段音量、静音、原声开关、变换、混合模式、选择与 id。
7. 每次 `setClipRetime` 提交（rate 或 `maintainPitch` 任一变化）是一步编辑器历史；撤销恢复 `retime`（含 `maintainPitch`）与所有被涟漪的 `start`；重做还原。预览（若 UI 实现）不进入历史。
8. 播放头保持绝对时间；若变更后合成时长小于播放头，按现有裁剪/删除后的播放头钳制处理。若播放头落在被涟漪移动的后续片段上，画面按新片段内容显示，不重置播放时钟。

### 4. 编辑操作

1. **最短片段**：任何界面编辑产生的片段时长须 ≥ 1 个项目帧；`setClipRetime`、裁剪、分割、播放头切、粘贴、移动组均适用。解析器仍只要求 `durationTicks ≥ 1 tick`，不追溯拒绝既有文档。rate ≠ 1 时，源边界只能落在整数 tick，派生时间线边缘可能与指针/播放头相差 ≤1 tick；布局、主轨连续性、重叠判定与历史一律使用派生边缘，不得用指针值硬写 `start` 掩盖取整差异。
2. **裁剪**：时间线 delta 仍按当前项目帧率量化（沿用帧率 Spec 规则 3.5）。rate ≠ 1 时，保持未移动的源边界固定，用新的时间线时长乘以 rate 并对源边界取整一次：
   - 右裁剪：`in` 固定，`out' = in + round(newTimelineDuration * rate)`，再按源可用时长与同轨后一片段约束钳制；
   - 左裁剪：`out` 固定，`in' = out - round(newTimelineDuration * rate)`，再按源 `in ≥ 0`、前一片段与轨道约束钳制；
   - 主轨左裁仍只允许向右缩短并涟漪后续片段；覆盖轨左裁右边缘固定、起点跟随指针；音频同现有左/右裁剪语义；
   - 钳制后派生时长若 < 1 个项目帧返回 `too-short`；不得用两次独立取整分别计算两端。
3. **分割**：`cutTick = inTick + round((splitTick - startTick) * rate)`，只取整一次；前段 `out = cut`，后段 `in = cut`、`out` 不变，两段都保留同一 `retime`。后段 `start` 取前段派生终点 `startTick + round((cutTick - inTick) / rate)`，不得直接写播放头 `splitTick`。两段源跨度守恒；由于两段分别取整，派生时长之和可与原片段相差 ≤1 tick，后段起点/终点相对播放头的偏差也 ≤1 tick。主轨分割后按派生时长重排同轨后续片段，保持首尾相接；合成时长允许因此变化 ≤1 tick。覆盖轨/音频分割保留该 ≤1 tick 的端点差，但若后段派生终点越过同轨下一片段起点则返回 `overlap`。任一段 < 1 个项目帧、播放头不在片段内部、片段数已满时按现有规则拒绝。
4. **播放头左右切**：复用裁剪公式，按播放头与片段端点的关系计算新时间线时长，再按规则 4.2 映射到源边界；保留段的实际边界使用派生时长，可与播放头相差 ≤1 tick。主轨左切保留右段并按派生时长涟漪；覆盖轨左切起点落到派生切点、右边缘按裁剪公式保持。
5. **移动**：只改 `start`（按项目帧量化）与轨道，不改 `retime/in/out`；时长按规则 2.2 派生；主轨插入下标、覆盖轨/音频绝对起点、重叠拒绝沿用现有规则。
6. **粘贴/复制**：保留 `retime`；v7 载荷迁移后无 retime；v8 载荷解析校验；任一片段派生时长 < 1 个项目帧时整包拒绝。跨轨道粘贴不改变 rate。
7. **原声分离**：`detachClipAudio` 创建的音频片段复制完整 `retime`（含 `rate` 与 `maintainPitch`，与 `in/out/start/volume/muted` 一起），保证分离瞬间与原视频片段同速、同音高策略、同长；分离后两者是独立片段，任一方后续改 rate 或 `maintainPitch` 不联动另一方（首版不建立 link 字段或跨片段事务）；恢复原声只删除 `sourceAudioEnabled`，不改任一方的 `retime`。
8. **添加片段**：新增片段无 `retime`（rate 1）；图片默认 5 秒语义不变。
9. **多选**：检查器多选态不提供变速；批量变速不在首版范围。
10. **片段上限**：变速不新增片段，不参与 400 片段上限判定。

### 5. 预览

1. 播放文档 `visualAt` 通过 `sourceTimeAt` 取源时间，自动包含 rate；帧标识/缓存继续使用源时间，不得把 rate 乘到项目帧索引或播放时钟上。
2. 播放泵仍按文档帧率去重；5× 时允许跳过源帧（显示最新可用帧），0.01× 时同一源帧可重复使用；播放时钟、时间码、播放头不得跳变。
3. `timelineStructureKey` 必须包含 `retime`（现有剔除列表只剔除 transform/opacity/blendMode，实现时需确认 retime 未被误剔除）；rate 变化触发视觉文档刷新。
4. 胶片条按源时间采样 `[in,out]`，rate 只改变片段显示宽度；宽度变化按现有几何规则重新排块，但源采样仍由 `[in,out]` 与 `canvas-timeline-node.md` 10.15 的片段内时间换算决定，不得把 rate 乘进源时间或当作源帧率。已缓存的源帧按现有键复用；不得因 rate 变化清空源帧缓存或重新解码全部胶片。
5. 波形继续按 `[in,out]` 源时间映射，rate 只改变片段宽度；不得因 rate 变化重建 wavesurfer 或重新解码峰值。
6. 时长角标、检查器信息、传输条总时长使用派生时长；rate 1 时与现状一致。
7. 预览取帧在 5× 下可能供帧不足：允许画面暂时停在同一源帧或丢帧，但播放位置/音频不得回退或跳变；不得为追赶而请求超出 `[in,out]` 的源时间。

### 6. 音频

> 2026-12-07 追加：本规则按保持音高方案扩展（`maintainPitch` 字段、预览流式伸缩、预览/导出一致性），关键新增为第 3、7、9、10 条，对应已确认决策 12–17。

1. `AudioFrameRef` 与 `ScheduledAudioClip` 增加 `preservePitch`（有效音高策略）：`preservePitch = (clip.retime?.maintainPitch !== false) && clipRate(clip) !== 1`；`rate = clipRate(clip)`。rate = 1 时 `preservePitch` 恒为 false，不触发 DSP，也不因开关切换而重建排程。音频事件仍以秒排程：`timelineStart/End` 由派生 layout tick 换算，`sourceStart = clip.in`，源窗口终点 `= clip.in + (timelineEnd - timelineStart) * rate`。
2. `audioTimelineKeyOf` 增加 `preservePitch`；任一变化视为时间/源映射或音高策略变化，必须重建排程。rate/开关编辑在播放/导出/手势中禁用（规则 8.3），因此不存在播放中热切换；若程序化路径修改，下一次 `prepare/start/seek` 使用新值。
3. 有效音高策略按第 1 条的 `preservePitch`：
   - `preservePitch === false`：沿用 `AudioBufferSourceNode.playbackRate = rate`；块时间戳到时间线的映射为 `timelineStart + (sourceTimestamp - sourceStart) / rate`；`start(when, offset, duration)` 的 `offset/duration` 以源缓冲秒计，节点实际播放时长按 rate 缩放。
   - `preservePitch === true`：解码 → `StreamingAudioResampler`（AudioContext 采样率）→ Signalsmith Stretch 流式伸缩（`timeRatio = 1 / rate`、音高不变）→ 输出块以 `playbackRate = 1` 排程。预览中伸缩 DSP 运行在官方 AudioWorklet 节点（音频线程）：主线程只把重采样 PCM 通过 `addBuffers` 喂入，并用 `start(when, 0, undefined, rate)` 按上下文时钟启动；输出时间位置由 Worklet 内部的输出时间映射维护（`outputTime = currentTime + outputLatency`，每输出秒推进 `rate` 秒输入）。播放起点按 `runStartTimeline = max(clip.timelineStart, runClip 起排时的播放时钟)` 计算，源起点按 `sourceStart + (runStartTimeline - clip.timelineStart) * rate` 从对应源位置开始，重采样器 `origin` 取该源起点，确保不把早于起点的预卷样本拉伸进输出。
4. 流式伸缩不得预渲染或缓存整段片段：按解码块推进，重采样 PCM 按小片（≤4096 帧）喂入 Worklet；Worklet 只保留输入/输出延迟窗口与可丢弃历史，主线程用 `dropBuffers` 释放已消费历史（保留约 0.5s 余量）。导出由 Worker 的流式处理器产出，输出按固定上限（≤8192 帧）切块后由主线程排程；单次喂入不得把整段展开输出驻留内存。沿用 2s 预排程、500ms 补充、单飞、1s 排程上限、seek/暂停渐变停止与迟到重排。输出块排程后不得再缓存；待排输出只允许一个排程窗口的量。迟到块按现有规则从当前时钟截断；连续迟到达到阈值时中止当前迭代并按新时钟重起排程。
5. 伸缩器：`signalsmith-stretch-js@0.2.0` 的 Signalsmith Stretch，质量固定 `balanced`，不提供产品档位。预览使用官方 AudioWorklet 模块，按 AudioContext 以静态 URL 注册（模块与内嵌 WASM 每个上下文只编译一次；编辑器空闲期预加载，播放前确保就绪），DSP 在音频线程；导出使用同一库的流式处理器 `createStreamProcessor`，运行在专用 Web Worker。`timeRatio = 1 / rate`；官方流式限制 `[0.02, 50]`，0.01× 使用两级 `sqrt(timeRatio)` 级联、每级不超过 50，并逐级裁掉 `latencyFrames` 预卷使输出时间线与输入对齐。预览与导出共用 `pitch-stretcher.ts` 的级联/裁预卷/切块规则，不得各写一套；不得以 soundtouchjs 或 `playbackRate` 改变音高作为兜底。
6. 预览在源耗尽后不再人工喂静音：Worklet 输出其内部延迟窗口的剩余音频后自然静音，排程仍以片段派生终点 `clipEnd` 截断；导出由流式处理器 `finish()` 冲出尾部，超出 `clipEnd` 的样本丢弃。若导出 flush 后输出尚未覆盖 `clipEnd` 且源覆盖不足，按 `source-truncated` 阻断；不得用静音填充掩盖源截断。
7. 启动与同步：Signalsmith 流式输出存在输入/输出延迟（0.5× 约 180ms 输出预卷，按 `latencyFrames` 处理）；预览起播后主线程以约 1s 输出前馈持续喂入，首块迟到时按现有迟到缓冲规则从当前时钟截断，不得为等待伸缩器而暂停/回拨播放时钟。音画同步容差沿用帧率 Spec 规则 7.8 的绝对时间口径（音频起点 ≤ `max(66.7ms, 2/fps)`，视频内部 ≤ `max(33.3ms, 1/fps)`）；rate 不得收紧容差，也不得因 5× 预览供帧不足而放宽音频对齐。首块产出前的等待属于已存在的异步音频准备，不计为时间线偏移；内容一旦排程，其时间线位置与画面时钟一致。
8. 调度器保持现有的流式解码、连续重采样、2s 预排程、500ms 补充、单飞与 seek/暂停渐变停止；伸缩只替换「解码块 → 喂入节点」这一段，不改变调度节拍与增益/静音在途更新。源音频投影（视频片段内嵌音轨）与独立音频片段使用同一 rate/映射；`sourceAudioEnabled === false` 仍不产生音频事件。
9. B2 架构：预览伸缩 DSP 固定在音频线程（AudioWorklet），导出固定在专用 Web Worker；主线程只做解码、重采样与喂缓冲。编辑器空闲期预加载 Worklet 模块与 WASM，播放前确保就绪；播放头拖动/scrub 路径不得加载 WASM、创建伸缩节点或启动新的解码/排程。实现时必须测量主线程喂缓冲长任务、音频线程稳定性与 0.01×/5× 表现；若出现可感知卡顿或音画超差，应停止接入并报告，不得静默回退为改变音高或 soundtouchjs。
10. 伸缩处理异常：预览中该片段音频停止排程并记录 `audio.pitchStretchError` 统计，不回退为 `playbackRate` 改变音高；导出中按 `source-decode` 阻断并提示源标签。不得吞掉异常后静默降级。

### 7. 导出

1. 导出计划仍从 layout 读取合成时长与片段区间，rate 自动进入 `duration/frameCount`；输出帧率仍由文档 `fps` 决定，rate 不改变编码器能力、分辨率档位或能力缓存键。
2. 视频取帧继续调用 `sourceTimeAt`，rate 自动生效；5× 时同一输出帧可能对应更远的源时间，允许解码器跳过源帧；0.01× 时重复源时间按现有帧缓存复用。不得在导出循环中另写 rate 乘法。
3. 音频窗口映射按音高策略分支：
   - `maintainPitch === false` 或 `rate === 1`：保持首版口径——`sourceStart = clip.in + (windowStart - clipStart) * rate`、`sourceEnd = clip.in + (windowEnd - clipStart) * rate`、块时间线位置 `= clipStart + (chunk.timestamp - clip.in) / rate`；节点 `playbackRate = rate`；重采样器 `origin = clip.in + (chunkStart - clipStart) * rate`，保持相邻导出块相位连续。
   - `maintainPitch === true && rate !== 1`：每个有声片段在 5s 分块之间保持一份流式伸缩状态——单一 `AudioBufferSink` 迭代器覆盖片段源窗口、单一 48kHz `StreamingAudioResampler`（`origin = clip.in`）、单一 Signalsmith 流式伸缩器（`timeRatio = 1 / rate`，0.01× 为两级级联）与待排输出队列；伸缩器运行在导出专用 Worker，主线程只解码、重采样并传递 PCM。输出块时间线位置 `= clipStart + 已产出输出帧数 / 48000`；节点 `playbackRate = 1`。每次分块只排程与当前窗口相交的输出，跨块输出留在队列（最多一个窗口 + 一个输出块），不得在每个 5s 块冷启动伸缩器或重复解码已消费源。源耗尽后 `finish()` 冲出尾部直到输出覆盖 `clipEnd`，超出部分丢弃，随后释放该片段状态。
4. 音频块长、5s 分块、静音块、AAC priming、`OfflineAudioContext` 48kHz 双声道与“块长之和等于合成时长”的规则不变；rate 只改变每个源块的输出时长。
5. 音频起点/末尾按片段派生时长截断；`sourceEnd` 不得超过 `sourceUsableDuration`。源实际可解码时长短于声明范围仍按 `source-truncated` 阻断，不得静默补静音；保持音高路径 flush 后仍不足覆盖 `clipEnd` 且源覆盖不足时同样按 `source-truncated` 阻断，不得用静音补齐掩盖截断。
6. 音画同步容差同规则 6.7；导出产物时长/frameCount 与预览总时长使用同一布局，不得出现预览 2× 而导出 1× 的双口径。
7. 0.01× 等极端 rate 可能产生极长导出；沿用现有进度、取消、释放与上传规则，不新增产品时长上限，也不得静默改回原速。
8. 导出前校验/草稿提交把 `retime` 写入节点数据；导出只读、不能改 rate 或 `maintainPitch`（规则 8.3）。
9. 持久伸缩状态的重采样/伸缩缓冲应使用与 `OfflineAudioContext` 解耦的 `AudioBuffer` 构造（或等价缓冲工厂），节点仍在当前分块的 `OfflineAudioContext` 上创建；不得把上一块的 context 复用为下一块节点工厂。
10. 内存上限：单片段状态只保留解码/重采样工作集、伸缩器 WASM 工作集与延迟窗口、一个输出块与跨块待排窗口；禁止整段 PCM 预渲染或全片段缓存。片段结束、取消或异常时立即释放状态。

### 8. UI 与门控

1. 检查器新增「变速」页签，仅视频片段与音频片段显示；图片片段与轨道不显示。页签顺序：视频 `变换 / 混合 / 变速 / 音频 / 信息`；音频 `变速 / 音频 / 信息`。默认页签仍为视频「变换」、音频「音频」。图标由 `components/ui/AppIcon` 新增 `SpeedOutlined`（映射 Lucide `Gauge`），业务层不直接导入图标库。
2. 页签内容：
   - 「速度」数字字段：范围 0.01–5.00，步长 0.01，显示两位小数并可带 `×` 后缀；重置回 1.00；`aria-label`/文案中英文齐全。
   - 「声音变调」开关（2026-12-07 追加）：使用 `components/ui/switch`；`checked = !maintainPitch`，默认关闭（保持音高）。开启表示变速时改变音高，关闭表示保持音高。开关在 rate = 1.00 时仍可操作并持久化选择（规则 1.6）；切换只写 `maintainPitch`，不改变时长、布局或涟漪，一次切换提交一步历史。文案中英文齐全，开关必须有可访问名称。
   - 字段输入/拖拽在控件内形成草稿；失焦、回车或拖拽结束提交一次历史；拖动过程不改写文档/时间线布局（首版不做瞬态 rate 预览）。若后续实现瞬态预览，预览不得进入历史，取消恢复。
3. 只读门控：复用现有 `visualEditing` 门控状态（播放 / 导出 / 预览手势），rate 字段与「声音变调」开关在非 `enabled` 时禁用。现有提示文案由「视觉属性只读」改为「片段属性只读」（中英文同步），不为 rate/开关新增第二套门控。该文案调整直接更新所有调用方与测试，不保留旧文案键。
4. 提交路径：`onSetClipRetime(trackId, clipId, rate, maintainPitch)` 写入一步本地历史；与当前值相同不产生历史；`too-short`/`overlap`/`invalid-rate` 通过现有错误提示通道显示本地化文案；提交失败不改文档。速度字段提交保留当前 `maintainPitch`，开关提交保留当前 rate。
5. rate 变更后检查器信息页的时长、片段宽度、主轨后续片段位置、播放头/总时长立即刷新；不重载项目、不重建编辑器、不清空选择。
6. 复制/粘贴、撤销/重做、自动保存、保存状态与导出按钮不因新增页签改变；rate 字段不进入快捷键说明首版。
7. 多选态仍显示现有「已选 N 个片段」占位；不提供批量 rate 编辑。

### 9. 与现有 Spec 的关系

1. 本文是以下规则的单一权威：`retime` 字段形态、rate 范围与精度、时长派生公式、源时间映射、变速编辑（主轨涟漪/覆盖轨与音频增长拒绝）、变速在预览/音频/导出中的传播、检查器变速页。
2. 本文确认后，以下条款改为引用本文对应规则，不复制正文：
   - `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1 数据模型：片段增加 `retime`、schema v8、剪贴板 v7→v8 → 本文规则 1；
   - `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 3.5–3.7、5.1、6.1–6.2：帧量化/最短帧继续适用，但“时间线 delta 直接等于源 delta”“sourceTime = in + 时间线偏移”的公式在 rate ≠ 1 时改为本文规则 2.4、4.2、4.3；帧率仍是时间基/时间码/最短帧的权威；
   - `specs/canvas/timeline/canvas-timeline-node.md` §1 术语/合成时长、§2.2 区间不变量、§4.1–§4.4 添加/移动/裁剪/分割、§5.6 源时间换算、§9 导出、10.11 裁剪/分割、10.15 胶片条、10.29 裁剪细则中所有 `duration = out - in`、`sourceTime = in + 偏移`、音频窗口映射的公式 → 本文规则 2、4、5、6、7；数据契约中的 `retime?: { rate }` 形态与导出音频映射同步增加 `maintainPitch` 引用；
   - `specs/canvas/timeline/canvas-timeline-model-revision.md` 第 1 节合成时长/有效跨度与 1.9 有效拖动跨度：时长改为按本文派生，跨度公式随之使用派生终点；
   - `specs/canvas/timeline/timeline-media-engine-architecture.md` §5.8 音频事件映射：`sourceStart=clip.in` 保留，源窗口终点、`rate`、`maintainPitch` 与时间映射按本文规则 6.1–6.10，并引用预览伸缩策略；
   - `specs/canvas/timeline/timeline-audio-separation.md`：分离音频复制 `retime` → 本文规则 4.7；
   - `specs/canvas/timeline/canvas-timeline-inspector-opencut-alignment.md`：检查器页签/字段新增变速页 → 本文规则 8；其视觉字段门控与文案改为共用本文规则 8.3；
   - `specs/canvas/timeline/canvas-timeline-blend-mode.md`、`canvas-timeline-model-revision.md` 中“现行 v7、只接受 v7”的版本表述 → 本文规则 1.4–1.5。
3. 上述修订在实现前一次性完成；修订完成前，旧条款仍按 v7/rate 1 执行，不得实现与旧条款冲突的部分。
4. 本文不改变：轨道/片段业务规则（除 rate 相关时长/涟漪）、变换/混合模式、音频分离语义（除复制 retime）、导出产物/上传/文件引用台账、保存租约与自动保存语义、项目帧率与时间码。

## 技术影响

### 模块与文件

- 模型：`web/src/features/canvas/timeline/model.ts`（`TimelineRetime`、`maintainPitch` 默认值/归一化、rate 助手、duration/sourceTimeAt/layout、解析 v8、v7→v8、序列化）。
- 操作：`operations.ts`（`setClipRetime` 的 `maintainPitch` 参数与规范化、rate-aware trim/split/cut、detach 复制、错误码）。
- 编辑器：`TimelineEditor.tsx`（回调、历史、门控、播放头钳制）、`TimelineInspector.tsx`（变速页签/字段/开关/文案）、`inspector/SpeedField.tsx` 与新增开关组件、`components/ui/AppIcon.tsx`（Gauge）。
- 预览：`playback-engine/document.ts`（rate/preservePitch 进入 `audioFrameOf`/key/visualAt）、`playback-engine/types.ts`、`audio/audio-scheduler.ts`（`playbackRate` 与 Worklet 伸缩两条路径）、新增 `audio/pitch-worklet.ts`（官方 AudioWorklet 静态注册与节点创建）、`filmstrip.ts`、`TimelineClipWaveform.tsx`（仅宽度变化，解码键不变）。
- 导出：`export/plan.ts`（派生时长已足够）、`export/render.ts`（视频/音频映射、`playbackRate`、origin、跨分块伸缩状态）、新增 `audio/pitch-stretcher.ts`（Signalsmith 流式/级联）、`audio/pitch-stretch-engine.ts`（主线程 Worker 客户端）、`audio/pitch-stretch-worker.ts` 与 `audio/pitch-stretch-protocol.ts`（导出 Worker 协议）。
- 构建资源：`web/scripts/sync-signalsmith-worklet.mjs` 随依赖版本把官方 Worklet 模块同步到 `web/public/vendor/signalsmith-stretch/` 并修正 `addBuffers` 跨缓冲填充缺陷（带源码断言）；由 `predev`/`prebuild` 执行，生成物不进入版本控制。导出 Worker 的 WASM 由打包器作为静态资源产出。
- 剪贴板：时间线载荷解析/迁移路径（经 `parseTimelineData`）。
- 测试：`web/src/__tests__/features/canvas/timeline/` 下 model/operations/playback-engine/audio/export/inspector UI/clipboard 用例；新增 stretcher 时长/音高/声道/尾部用例、调度器 `playbackRate=1` 与 seek 重启用例；i18n 键一致性。
- 文案：中英文变速页签、速度、改变音高、重置、错误 `invalid-rate`、只读提示（若改为“片段属性”）。

### 数据与接口

- 时间线嵌套文档版本 7→8；无数据库 schema、服务端接口、存储键变更。
- `parseTimelineData` 返回 v8；v7/v6 只在解析入口迁移，不扩散到布局/预览/导出。
- 布局/预览/导出继续由文档驱动；禁止在组件或导出循环中另读全局 rate 或写死 1。
- `retime` 序列化位置固定（规则 1.7）；保存 delta/剪贴板比较共用。
- 新增 `TimelineEditError` 值 `invalid-rate`；`too-short`/`overlap`/`source-missing`/`invalid-time` 复用。`setClipRetime` 的返回类型沿用 `TimelineEditResult`。
- `TimelineRetime` 增加可选 `maintainPitch`；`AudioFrameRef`/`ScheduledAudioClip` 增加有效 `preservePitch`；`audioTimelineKeyOf` 把 `preservePitch` 纳入身份。
- 新增 `web/src/features/canvas/timeline/audio/pitch-stretcher.ts`：Signalsmith Stretch 流式封装（`timeRatio = 1/rate`、`quality: balanced`、0.01× 两级级联、逐级裁 `latencyFrames`、输出 ≤8192 帧块），导出 Worker 使用。
- 新增 `web/src/features/canvas/timeline/audio/pitch-worklet.ts`：预览侧官方 AudioWorklet 节点；按 AudioContext 以静态 URL 注册模块，提供空闲预加载与节点创建。

### 对现有行为的影响

1. rate 1/无 retime 的 v7→v8 文档：布局、预览、音频、导出与现状逐字段等价；v7→v8 只改版本。
2. 只有用户设置 rate ≠ 1 的片段：时长、布局、后续主轨起点、源时间映射、音频排程与导出结果变化；源 `in/out` 不变。
3. 胶片条/波形不因 rate 重新解码；rate 只改变片段宽度与采样块数。
4. 5× 预览可能丢帧；0.01× 时长/导出帧数放大；均属预期，不是回归。
5. 现有以 rate 1 写死的测试/断言必须同步改为 rate-aware；不得保留两套公式。

### 性能与容量

1. 时长派生是 O(1) 整数运算；布局/合成时长仍按片段数线性计算，400 片段上限不变。
2. 5× 预览的源帧请求率最高为项目帧率的 5 倍；沿用当前窗口/单飞/缓存策略，允许丢帧，不得预解码全时间线。
3. 0.01× 使片段时长最大放大 100 倍；时间线几何、滚动、胶片条块数与导出帧数随之增大。导出沿用进度/取消；不设产品时长上限，但需在实现后实测并记录，确保胶片条/时间线渲染不阻塞主线程。
4. 不保持音高时音频播放使用原生 `playbackRate`，不新增全量解码/内存驻留。保持音高时 DSP 不在主线程：预览在 AudioWorklet（音频线程），导出在专用 Worker；主线程只做解码、重采样与喂缓冲。单片段只保留解码/重采样工作集、伸缩器工作集、一个输出块与跨块待排窗口，禁止整段预渲染/缓存；仍须实测主线程喂缓冲长任务、音频线程稳定性与 0.01×/5× 表现。
5. 变速不增加网络/存储读写；保存仍只更新文档 delta。

### 实现顺序与原型验证

1. 先落地 Signalsmith 流式伸缩与单元测试：验证 0.5×/2×/5× 的输出时长比例、已知频率音源在变速后基频不变、mono/stereo、`finish()` 尾部，以及 0.01× 的两级级联时间放大。
2. 在真实浏览器中测量实时预览：Worklet 模块/WASM 加载与预加载、主线程喂缓冲长任务、0.01×/5× 播放稳定性、seek/暂停恢复；测量数据记录到本文「当前状态」。
3. 接入 `TimelineAudioScheduler`、导出 Worker 跨分块状态与检查器开关；播放头拖动路径不得触发伸缩 DSP、WASM 加载或新解码/排程。
4. 如 Signalsmith 在 0.01×/5× 超出可用范围（时长比例错误、明显失真或长任务不可接受），停止接入并报告，重新确认范围或方案；不得静默夹取 rate、改回 `playbackRate`、恢复 soundtouchjs 或只在导出一侧保持音高。

## 异常与边界

1. `retime.rate` 缺失、非数、非有限、<0.01 或 >5 → 解析失败；不自动钳制/回落 1。
2. 图片片段携带 `retime` → 解析失败；图片无变速入口。
3. 派生时长 `round((out-in)/rate) < 1 tick` → 解析失败；不得接受零时长片段。
4. `setClipRetime` rate 非法 → `invalid-rate`；结果 < 1 个项目帧 → `too-short`；覆盖轨/音频增长与后一片段重叠 → `overlap`；图片 → `invalid-time`。
5. 主轨 rate 变更涟漪后续片段；涟漪后主轨仍须首尾相接、起点 ≥0；不得产生负起点或重叠。
6. 覆盖轨/音频缩短留下空隙；增长不得越过同轨下一片段；轨道末尾增长允许，合成时长增大。
7. 播放/导出/预览手势中尝试改 rate 或 `maintainPitch` → 控件禁用；程序化提交返回现有忙/只读语义，不中途改 rate/音高策略。
8. 播放头在 rate 变更后超出合成时长 → 按现有裁剪/删除后的钳制处理；不得让播放时钟跳到负值或重启音频。
9. 0.01× 的极长片段 → 允许；导出可能极慢，进度/取消必须可用；不得静默提高 rate 或截断。
10. 5× 预览供帧不足 → 允许丢帧/重复帧，播放时钟/音频/时间码不得漂移；不得请求 `out` 之后的源帧。
11. 变速后分割/裁剪的取整误差 → 每次操作只取整一次；分割两段源跨度守恒，后段起点取前段派生终点；派生切点/端点与播放头可相差 ≤1 tick。主轨靠重排保持首尾相接；覆盖轨/音频可保留 ≤1 tick 的端点差，但后段终点越过同轨下一片段时按 `overlap` 拒绝，不得写入重叠。
12. 粘贴 v8 载荷含 rate 且任一片段 < 1 个项目帧 → 整包拒绝；v7 载荷迁移后无 rate；v5 拒绝。
13. 原声分离时视频片段有 rate/`maintainPitch` → 音频片段复制完整 `retime`；分离后独立改 rate/`maintainPitch` 不联动；恢复原声不改 `retime`；同源重叠检查仍按派生区间。
14. 多选/轨道选择 → 无变速页签；不得对多选片段隐式批量改 rate/`maintainPitch`。
15. 手工数据在 `rate = 1` 时携带默认 `retime`（`maintainPitch` 缺省或 true）→ 解析接受并在归一化时删除，按 rate 1 等价处理；`rate = 1 && maintainPitch === false` → 解析接受并保留，表示用户选择「声音变调」，但 rate 1 不触发 DSP。
16. `maintainPitch` 非布尔（字符串、数字、null）→ 解析失败；不得用真值转换兜底。图片携带 `retime` 仍整包拒绝，与 `maintainPitch` 无关。
17. 保持音高路径的 DSP 异常：预览停止该片段音频排程并记录 `audio.pitchStretchError`，不回退为改变音高；导出按 `source-decode` 阻断。不得静默吞掉异常或只在导出一侧降级。
18. seek/暂停/会话切换发生在伸缩过程中：中止解码迭代、丢弃该次伸缩状态与未排输出；新的 `runClip` 从新锚点重建伸缩器，不得复用旧状态或让旧输出在恢复后继续播放。
19. 片段尾部：导出 flush 输出按 `clipEnd` 截断；flush 后仍不能覆盖 `clipEnd` 且源可解码覆盖不足时按 `source-truncated` 阻断，不得用静音补齐掩盖截断。预览 Worklet 在输入耗尽后输出内部延迟窗尾部并自然静音。片段短于伸缩器延迟窗时允许首块晚于时钟并按迟到规则丢弃，导出仍须完整渲染。
20. 导出跨 5s 分块：同一片段的伸缩状态必须连续复用，不得在块边界冷启动、重复解码或产生相位跳变；待排输出超过一个窗口 + 一个输出块视为实现错误。
21. 长音频片段：不得因「保持音高」整段解码或驻留 PCM；内存应随当前分块与 DSP 工作集有界，不随片段总时长线性增长。

## 验收标准

1. v7 文档打开迁移 v8，除 `schemaVersion` 外逐字段一致；保存/重载保持 v8；v6 链式迁移；v5 拒绝；v7/v6 剪贴板迁移成功。
2. rate 1/无 retime 的现有项目在布局、预览、音频、导出与迁移前基线一致；现有时间线 Vitest 全绿。
3. 视频/音频片段设置 0.5×/2×：`in/out` 不变，派生时长分别为 2×/0.5×；主轨后续片段按 delta 涟漪、仍首尾相接；撤销一步恢复 rate 与所有起点。
4. 覆盖轨/音频设置变长 rate 且与后一片段重叠 → 拒绝 `overlap`，文档不变；缩短 → 留空隙、后续片段不动；末尾增长 → 合成时长增大。
5. 0.01×/5× 边界可用；结果 <1 项目帧 → `too-short`；rate 越界 → `invalid-rate`；图片无入口/程序化拒绝。
6. 0.5×/2× 下分割、左右切、裁剪：切点源 tick 符合 `round(偏移×rate)`；两段保留 rate；分割源跨度守恒，后段起点等于前段派生终点（相对播放头 ≤1 tick）；主轨后续片段按派生差量重排（允许 ≤1 tick），覆盖轨/音频不产生重叠；主轨涟漪/覆盖轨右缘语义正确。
7. 0.5×/2× 预览：同一时间线时刻取到正确源帧；5× 允许丢帧但时钟/时间码/音频不漂移；胶片条/波形不重新解码；片段宽度/时长角标正确。
8. 0.5×/2× 音频预览：默认保持音高（「声音变调」关闭）时声音时长随 rate 变化而音高不变，源音频以 `playbackRate=1` 的伸缩输出排程；开启「声音变调」时回到 `playbackRate=rate` 且音高随 rate 变化。起点/seek/暂停恢复与画面同步在绝对容差内；分离原声片段在分离瞬间与原视频同速同音高策略，分离后独立改 rate/开关不联动。
9. 0.5×/2× 导出：产物时长/帧数与派生布局一致；画面源时间正确；音频与视频同步在容差内；保持音高与改变音高两种策略的产物都完整（无分块边界爆音/断音）；能力探测/分辨率/上传不变；取消/失败路径正常。
10. 检查器仅在视频/音频显示变速页；字段范围/步长/重置/两位小数正确；「声音变调」开关默认关闭、可访问名称/中英文案正确、切换一步历史且不改变时长/布局；播放/导出/手势只读并显示“片段属性”提示；rate 失败提示本地化。
11. 现有 Spec 冲突条款已按「与现有 Spec 的关系」修订，无重复定义；`grep` 不再发现生产路径把 `out-in` 当作时间线时长或忽略 rate 的源时间映射（除 rate 1 迁移/兼容入口）。
12. 自动化：web Vitest（时间线模型/操作/播放文档/音频/导出/检查器/i18n）、`tsc`、ESLint、root Vitest 通过；浏览器走查覆盖 0.5×/2× 的编辑、预览、音频、导出与撤销；5×/0.01× 至少做一次性能/边界走查并记录。
13. 保持音高单元验证：已知频率（如 440Hz）音源在 0.5×/2×/5× 下伸缩后的基频保持在原频率容差内（不得变成 `rate × 440Hz`）；输出时长 ≈ 输入跨度 / rate；mono/stereo、`finish()` 尾部、0.01× 两级级联时间放大均通过。
14. 导出产物验证：保持音高导出的音频时长与视频一致；用已知频率音源导出后解码/频谱检查基频不随 rate 改变；开启「声音变调」导出的基频按 rate 变化。分块边界（5s 整数倍附近）无爆音/断音，可用波形/频谱或听感由用户确认。
15. 预览/导出一致性：同一时间线、同一 rate 与开关状态下，预览听感与导出产物的时长、音高策略一致；不得出现预览保持音高而导出改变音高（或反之）。
16. 性能与内存：0.01×/5× 保持音高预览播放稳定；伸缩 DSP 不在主线程（预览在 AudioWorklet、导出在 Worker），主线程喂缓冲长任务与音频线程稳定性记录在案；长片段（≥10 分钟）不出现整段 PCM 驻留或内存随片段时长线性增长；seek/暂停后旧伸缩输出不再发声。
17. 播放头拖动预览（B2 架构）：音频引擎就绪后，begin/update/end scrub 不触发伸缩 DSP、不加载 WASM、不新建音频解码/排程；拖动期间无新增长任务，帧时与当前基线一致（以用户确认的“现在一点都不卡”为基线）。播放 0.5× 保持音高时主线程无伸缩 DSP，伸缩在音频线程/Worker，A/V 同步与现有容差一致。

## 已确认决策（2026-12-07）

用户 2026-12-07「按推荐确认」，以下 11 项为当时的已确认版本；首版实现按此执行。其中决策 1（字段形态）、3（保持音高）、8（预览/导出音频策略）、9（rate=1 表示）已被同日的「待确认决策 12–17」扩展或取代，其余决策继续有效：

1. **数据契约与版本**：采用 v8，片段增加 `retime?: { rate: number }`；图片禁止；v7→v8 仅改版本；v6→v7→v8；剪贴板 v7 迁移。已确认（字段形态由待确认决策 12 扩展为可带 `maintainPitch`）。
2. **速率范围/精度**：采用 0.01–5.00，步长 0.01，检查器数字字段 + 重置；对齐 OpenCut。OpenReel 的 0.1–20 未采用；后续如需要 >5× 快放，另经确认调整范围。已确认。
3. **保持音高**：首版不做，变速默认改变音高（对齐 OpenCut 默认的“Change pitch”开启）；不存 `maintainPitch`。OpenReel 的 WSOLA + Worker + 按源范围缓存 + 未就绪时重采样回退作为后续保持音高 Spec 的参考，不纳入本版。已确认：首版不做。**（2026-12-07 追加需求取代：默认保持音高并新增开关，见待确认决策 13–17；本条保留为历史。）**
4. **时长与涟漪**：`in/out` 不变，`duration = round(sourceSpan / rate)`；主轨涟漪同轨后续片段；覆盖轨/音频增长重叠拒绝、缩短留空隙；其他轨道绝对时间不变。已确认。
5. **最短时长**：rate 编辑结果 ≥1 个项目帧；解析器只要求 ≥1 tick；粘贴 <1 项目帧整包拒绝。已确认。
6. **裁剪/分割取整**：单次取整；右裁固定 `in`、左裁固定 `out`；分割 `cut = in + round(偏移 × rate)`，两段共享 retime 且源跨度守恒。已确认。
7. **UI 与门控**：新增「变速」页签（视频/音频）；字段草稿提交、不做瞬态布局预览；播放/导出/手势只读；复用现有门控并把提示改为“片段属性只读”；一次提交一步历史。已确认。
8. **预览/导出音频策略**：预览与导出统一 `playbackRate = rate`（改变音高），视频取帧统一 `sourceTimeAt`，同步容差沿用帧率 Spec；不引入全量预渲染。已确认。**（2026-12-07 追加需求取代：默认走流式伸缩、开启开关才走 `playbackRate`，见决策 14–15；2026-12-08 决策 18 B2 把流式伸缩实现改为 Signalsmith AudioWorklet/Worker。本条保留为历史。）**
9. **rate = 1 的表示**：UI 在 1.00 时删除 `retime`；解析器接受合法的 rate 1 `retime` 并等价处理。已确认。**（2026-12-07 追加：rate 1 且显式「声音变调」时保留 `{ rate: 1, maintainPitch: false }`，见待确认决策 12。）**
10. **0.01× 极端时长**：不设产品上限，依赖现有进度/取消；实现后实测并记录导出耗时/内存。已确认。
11. **分离音频是否联动**：首版分离后独立，任一方后续改 rate 不联动（OpenReel 默认联动，但需要 link 字段与跨片段事务）；若要求联动，需扩展 v8 契约与编辑操作。已确认：首版独立。

## 已确认决策（2026-12-07 追加）

> 用户 2026-12-07「确认并实现」确认以下 12–17 项，可开始实现保持音高部分；实现完成与验收结果记录在「当前状态」。

12. **数据契约**：`TimelineRetime` 增加 `maintainPitch?: boolean`，缺省 `true`（保持音高），只有 `false` 持久化；`rate = 1 && maintainPitch !== false` 时 `retime` 缺省，`rate = 1 && maintainPitch === false` 保留 `{ rate: 1, maintainPitch: false }` 以记住开关；schema 仍为 v8（尚未提交/发布，不升 v9）；图片仍禁止 `retime`；v7→v8 迁移不变。建议确认。
13. **UI**：变速页新增「声音变调」开关（`Switch`，`checked = !maintainPitch`），默认关闭；与速度字段共用只读门控；开关在 rate 1.00 时仍可操作并持久化；切换不改变时长/布局/涟漪，一步历史；中英文案与可访问名称齐全。建议确认。
14. **预览音频**：仅 `maintainPitch && rate !== 1` 时走流式伸缩——解码 → 连续重采样 → 伸缩（音高不变）→ 输出块 `playbackRate = 1` 排程；不预渲染整段、不建整段缓存、不做「未就绪先用 `playbackRate` 再切换」的回退；seek/暂停重建伸缩器；迟到块按现有规则截断，连续迟到重起。**（2026-12-08 决策 18 B2 取代：预览改为 Signalsmith AudioWorklet，DSP 移出主线程，SoundTouch 不再使用；本条的字段/开关语义与回退禁令仍然有效。）**
15. **导出音频**：与预览共用同一伸缩规则（Signalsmith `timeRatio=1/rate`、`balanced`、0.01× 两级级联、逐级裁 `latencyFrames`；预览为 AudioWorklet，导出为 Worker）；每个有声片段跨 5s 分块保持单一解码迭代器、重采样器、伸缩器与待排队列，节点 `playbackRate=1`，块边界不冷启动；源耗尽后 `finish()` 到 `clipEnd`，超出丢弃；内存只保留工作集与一个窗口，不整段预渲染。**（2026-12-08 决策 18 B2 明确：导出伸缩器运行在专用 Web Worker。）**
16. **失败与降级**：DSP 异常时预览停止该片段音频并记录 `audio.pitchStretchError`，导出按 `source-decode` 阻断；不得静默回退为改变音高，也不得只在导出一侧降级。首块产出前的等待属于既有异步音频准备，不改变同步容差口径。建议确认。
17. **范围与联动**：保持音高适用于 0.01×–5.00× 全范围，不额外限制速率；rate=1 不触发 DSP；不提供独立变调量/音高预设；原声分离复制完整 `retime`，分离后不联动；不新增持久化 `pitch` 字段。建议确认。

## 已确认决策（2026-12-08 0.5× 听感缺陷）

用户 2026-12-08 听感验收反馈：0.5× 保持音高存在金属感/水声/回音。已复核现状与候选算法；用户随后回复「按 B2 实现」，以下决策 18 采用 B2（A/C 不采用），并授权实现：

- 当前 `StreamingPitchStretcher` 使用 soundtouchjs 自动档；`tempo=0.5` 时库内 sequence≈120ms、seek≈24.33ms、overlap=8ms（构造时 `setParameters(sr, 0, 0, 0)` 的自动计算），慢速下重复片段变长，是回音感的直接来源。
- 离线对比（48kHz 双声道、12s 音乐、timeRatio=2、输出按期望时长裁剪；LSD 为对时间映射后的原曲短时对数谱距离，越小越接近原曲频谱，仅作辅助指标，不代表听感结论）：当前自动档 14.08；60/20/10 12.15；40/12/20 10.94；40/15/8 10.72；OpenReel WSOLA 9.58；Signalsmith balanced（扣除 `latencyFrames` 后）8.38；ffmpeg atempo 7.54；rubberband 9.97。
- OpenReel WSOLA 在 440Hz 纯音上出现 20Hz 幅度纹波（包络谱相对能量 0.495），源于 20ms hop 与 12ms 搜索在 0.5× 下无法持续对齐；直接移植不是明确收益。
- Signalsmith Stretch：`signalsmith-stretch-js@0.2.0`，MIT，约 76KB WASM，流式 `process/flush` 与本项目 `StreamingPitchStretcher` 接口同形；`balanced`/`high` 在包装层映射到同一原生 preset，`fast` 质量明显更差；流式输出存在 `latencyFrames`（0.5× 约 180ms 输出，需丢弃前缀对齐），timeRatio 限制 0.02–50（0.01× 超出，需要级联或保留现有路径）。
- CPU 实测（Node 24、48kHz 双声道 12s 输入、0.5×、含静音 flush；不是浏览器隔离值）：SoundTouch 自动档 60ms（约 502× 实时）、SoundTouch 40/15/8 131ms（约 229×）、Signalsmith `fast` 332ms（约 73×）、Signalsmith `balanced` 516ms（约 47×）。`balanced` 单次 4096 帧喂入 p50/p95/max = 3.68/4.40/6.88ms；2×/5× 实时倍率约 47×/45×，即每输出秒的 CPU 近似恒定，预览播放约占用单核 2.2%。`createSignalsmithStretch` 0.8ms、`createStreamProcessor` 0.6ms（Node；浏览器 WASM 加载/编译需另测）。
- 本节的对比音频已发给用户（原曲、当前自动档、固定 40/15/8、OpenReel、Signalsmith balanced）；用户选择 B2。

18. **0.5× 音质修复路线（已确认：B2；A/C 不采用）**：
    - A. 仅调整 soundtouchjs 参数（按 rate 固定/分段窗口，优先 40ms/15ms/8ms 或 40/12/20）：无新依赖，LSD 可从 14.08 降到约 10.7，但不保证彻底消除金属感；0.01× 仍沿用现有路径。
    - B. 以 `signalsmith-stretch-js`（MIT）替换流式伸缩，使用 `balanced` 档，预览/导出共用：音质指标最好；CPU 约为 SoundTouch 自动档的 8.6×、40/15/8 档的 3.9×，但仍是约 47× 实时，预览约 2.2% 单核（单次 4096 帧 p95 4.4ms）。需处理 WASM 加载、`latencyFrames` 对齐、0.01× 范围（级联或明确的范围降级）与第三方许可声明。
    - B2（已确认，用户 2026-12-08「按 B2 实现」）：不再把伸缩放在主线程。预览使用官方 `signalsmith-stretch` AudioWorklet 节点（按轨道建节点，DSP 在音频线程；主线程只做解码/重采样/喂缓冲），导出使用 `signalsmith-stretch-js` 流式处理器放入 Web Worker；移除 soundtouchjs。拖动路径保持现有 `beginScrub` 的 `haltPlayback()` + `audio.pause()`，并把「拖动期间不运行任何音频 DSP/不加载 WASM」固化为验收条件；WASM 在编辑器空闲预加载，播放前 `ensureReady()`，不在拖动中加载。0.01× 用两级 10× 级联（`sqrt(timeRatio)` 两级）；不以 SoundTouch 兜底。质量档只保留 `balanced` 一档（`fast` 明显更差，不提供产品选项）。该方案把 2% 单核 CPU 放到音频线程，主线程只承担喂缓冲，因此不改变当前播放头拖动的预览帧时。
    - C. 移植 OpenReel WSOLA（MIT）：实测纯音纹波，不推荐。
    - 决策结果：采用 B2；A 不采用，C 不采用。

## 当前状态

- 2026-12-07 起草；同日用户「按推荐确认」全部 11 项决策，状态更新为「已确认」并授权实现。首版实现已完成（工作区未提交）：模型 v8 `retime`/派生时长/迁移、`setClipRetime` 与 rate-aware 裁剪/分割、预览 `playbackRate`、导出映射、检查器变速页签/`SpeedField`、8 份引用 Spec 同步；web `tsc`、时间线 69 文件 912 例、root 118 文件 1343 例、ESLint `--max-warnings=0` 均通过。
- 首版浏览器验收已完成：2× 音频片段播放时 370 个 `AudioBufferSourceNode` 全部 `playbackRate=2`、AudioContext 为 running；2× 720p 导出产物 ffprobe 为 720×1280、30fps、300 帧、视频 10.0s（原时间线 15s）；Test 项目时间线已恢复为 3 片段 / 00:15，新增输出节点 `v-cHs7t51AkOXff` 留在画布作为测试产物。未验证真实听感与逐帧音画内容对比。
- 2026-12-07 用户追加「Change pitch 这个好像没加？默认不要打开」，并选择「加开关，默认保持音高」。本文已更新规则 1/3/4/6/7/8、技术影响、异常与验收，新增决策 12–17；用户随后「确认并实现」确认该组决策，状态恢复为「已确认」。**保持音高相关代码已在工作区实现（未提交），验收结果见下。**
- 已核对 OpenCut classic `main@cf5e79e` 的 retime 数据/映射/UI/音频路径，以及本项目 v7 模型、operations、播放文档、音频调度、导出与检查器接入点；补充 OpenReel `b8f00fd` 的 WSOLA/缓存/回退对照（其整段预渲染与本项目流式 `AudioBufferSink` 冲突，因此本文选择流式伸缩，不照搬缓存/回退）。
- 确认后按「实现顺序与原型验证」先落地流式伸缩单元测试，再接预览/导出/UI，并在浏览器测量主线程耗时与稳定性。
- 2026-12-07 离线原型（Node 直接驱动 `soundtouchjs` FIFO，48kHz 双声道 440Hz 正弦、2s 输入、4096 帧分片、静音 flush）已验证：0.01×/0.5×/2×/5× 的输出基频分别为 440/442/445.1/440.5Hz（零交叉估计，未随 rate 变调）；输出帧数/理论值为 1.026/1.036/1.066/1.050（含首窗与 flush 尾，排程端按 `clipEnd` 截断）；首块产出前需 8192/8192/12288/12288 帧输入（171–256ms 源）；0.01× 产生 200s 输出耗时约 355ms、其余 rate 4.7–10.5ms；单次 drain 在 0.01× 曾出现 482,976 帧（约 10s）的输出块，因此实现必须按 ≤8192 帧切块、不得一次性排空后整块驻留。以上为算法/流式可行性证据，不代表浏览器实时表现与音质已验收。
- 2026-12-08 保持音高实现完成（工作区未提交）：`TimelineRetime.maintainPitch`、`clipMaintainPitch`/`clipPreservePitch`/`normalizedRetime`（rate 1 + 保持音高删除 `retime`，rate 1 + 改变音高保留 `{ rate: 1, maintainPitch: false }`）；`setClipRetime(rate, maintainPitch)` 仅切换开关不触发涟漪/重叠检查，rate 未变时不重排；分离原声复制完整 `retime`。预览新增 `StreamingPitchStretcher`（soundtouchjs；输入按 ≤4096 帧分片、输出按 ≤8192 帧切块）与调度器保持音高路径（重采样 origin=实际起播源时间，输出按已产出帧定位、节点 `playbackRate=1`、静音 flush 有界、异常记 `audio.pitchStretchError` 且不回退）；`preservePitch` 进入音频时间身份，切换开关会重建排程。导出按片段跨 5s 分块复用单一迭代器/重采样器/伸缩器/待排队列，源耗尽 flush 到 `clipEnd`，异常按 `source-decode` 阻断。检查器变速页新增「声音变调」开关（默认关闭、与速度字段共用只读门控、中英文案齐全）。
- 2026-12-08 自动检查通过：web `tsc --noEmit`；web 时间线 69 文件 925 例（新 `pitch-stretcher` 4 例覆盖 0.5/2/5× 基频保持、0.01× 时长约 100 倍放大且单块 ≤8192 帧、mono/stereo、flush 帧连续）；定向 model/operations/audio-scheduler/playback-engine/export/inspector/i18n 122 例；web ESLint `--max-warnings=0`；root 118 文件 1343 例通过（14 跳过）。浏览器（dev，canvas `mtxij9lscl5m0a` 的 Test 时间线，rate 2）：保持音高预览在途 156 个节点全部 `playbackRate=1`，排程覆盖播放头约 1.4s；开启「声音变调」后 674 个节点全部 `playbackRate=2`；切换开关不改变时长/布局；`{ rate: 2, maintainPitch: false }` 刷新后仍为 2.00 且开关保持开启。约 8s 保持音高播放中记录到 2 个长任务 71ms/74ms（整页 dev 环境，含渲染，不能等同于 DSP 单次耗时）。测试时间线已恢复 3 片段/00:15；验收期间临时添加的音频素材与片段已删除，原测试残留的空音频轨随之移除，当前为 2 视频轨/0 音频轨。
- 2026-12-08 导出与 0.01×/5× 浏览器验收（dev，Test 时间线，临时导入 48kHz/16s/440Hz 已知频率 WAV）：同一音频片段设 rate 2.00 分别导出 720p。保持音高（开关关闭）产物 ffprobe：720×1280、30fps、450 帧、视频 15.000s、AAC 双声道 48kHz 容器 15.040s，文件 4,404,746 B；解码音频 0–8s 基频 440.0Hz（首秒 439.6Hz，AAC 起始 ramp），5s 分块边界最大样本差 0.0414（全段 0.0421，无台阶），音频实际止于约 8.025s（相对片段终点 8.0s 的偏移在 `specs/canvas/timeline/canvas-timeline-node.md` 规则 6.5 记录的 AAC priming 容差内）。同片段开启「声音变调」导出：容器/时长/帧数一致，文件 4,404,744 B，解码音频 0–8s 基频 880.0Hz，边界最大样本差 0.0819（全段 0.0868，基频翻倍后斜率同比增大），无爆音台阶。0.01×/5× 保持音高预览：5× 片段 3.2s，约 9s 播放中 74 个源节点全部 `playbackRate=1`、最大长任务 105ms；0.01× 片段 1600s（轨内宽 38,400px），两次播放分别 104/89 个源节点全部 `playbackRate=1`，长任务最大 107ms（第二次 98/87ms），暂停快照无 `audio.pitchStretchError`，暂停后 1.2s 内无新源节点起播。长任务来自整页 dev 环境（含 React 渲染），不是 DSP 单次耗时隔离值。测试时间线已恢复 3 片段 / 00:15，临时音频素材/片段与空音频轨已移除；两个导出产物节点 `v-uwF3scORM0JhI`、`v-vyvN9tg56NRDu` 留在 Test 画布作为测试产物。
- 2026-12-08 文案调整：用户将检查器可见文案「改变音高」改为「声音变调」；内部字段 `maintainPitch`/`retime` 与语义不变，仅中文本地化与测试可访问名称同步，英文仍为 Change pitch。
- 2026-12-08 用户听感验收（0.5×）：反馈存在金属感/水声/回音，未通过。已复核 soundtouchjs 自动窗口、OpenReel WSOLA 与 Signalsmith Stretch，并发出 A/B 音频；用户随后确认 B2，生产代码已按 B2 切换（见下）。
- 2026-12-08 用户回复「按 B2 实现」，确认决策 18 采用 B2。保持音高实现已切换：移除 `soundtouchjs`；预览新增 `audio/pitch-worklet.ts`，使用官方 `signalsmith-stretch-js@0.2.0` AudioWorklet（按 AudioContext 以静态 URL 注册 `/vendor/signalsmith-stretch/SignalsmithStretch.mjs`，避免打包器改写 `Function.prototype.toString()` 序列化的处理器），主线程解码 → 重采样 → `addBuffers` 喂入并 `start(when, 0, undefined, rate)`，DSP 与 WASM 全部在音频线程；编辑器空闲预加载，播放前确保就绪。导出改为 `pitch-stretcher.ts` 的 Signalsmith 流式/两级级联 + `pitch-stretch-worker.ts`/`pitch-stretch-engine.ts` Worker 协议，跨 5s 分块保持每片段状态。`web/scripts/sync-signalsmith-worklet.mjs` 随依赖同步官方 Worklet 模块并修正 0.2.0 `addBuffers` 跨缓冲填充缺陷（窗口跨越多个 2048 帧缓冲时 `Float32Array.set` 越界，整段静音），带源码断言，生成物不进入版本控制。
- 2026-12-08 B2 浏览器与自动验收（dev，canvas `mtxij9lscl5m0a` 的 Test 时间线，`pitch-test-440.wav`，rate 0.5、保持音高）：播放中 AudioWorklet 输出连续音频，Analyser RMS 约 0.245（0.5 幅度 440Hz 理论约 0.247），FFT 峰值位于约 422Hz 的 23.4Hz 分箱（440Hz 位于 422/445Hz 两箱之间；若变调为 220Hz 会落在约 211–234Hz 两箱），无 `audio.pitchStretchError`。定位并修复三个根因：0.2.0 `start(..., duration)` 预排程 stop 会移除活动 timeMap 段导致整段静音（改为不传 duration，由 voice 定时器断连）；`waitUntilCaughtUp` 首次固定等待 100ms 导致喂入仅约 0.4× 实时（改为同步先检查）；`addBuffers` 跨缓冲填充越界（见上）。播放头拖动：`beginScrub` 暂停后 seek 不创建 Worklet 节点、不新增消息，伸缩 DSP/WASM 加载均未触发。导出：15s Test 时间线按 720p 导出完成，网络记录 `upload-derived-authorization` → `upload-ticket` → MinIO staging `.export` PUT（507ms）→ `upload-complete`（1.6s）成功，无导出错误；Turbopack 产出 `static/media/signalsmith-stretch-wasm.*.wasm` 静态资源。
- 2026-12-08 B2 自动检查：`npx tsc --noEmit`、定向 ESLint（timeline audio/export、client-media、timeline 测试与编辑器/检查器）、`audio-scheduler`/`pitch-stretcher`/`export-render-truncation` 25 例全部通过；`node scripts/sync-signalsmith-worklet.mjs` 幂等生成已打补丁模块（113,663 B，无调试残留）。本轮改动未提交。
- 2026-12-08 B2 后全量时间线回归：web Vitest `src/__tests__/features/canvas/timeline` 69 文件 927 例单 worker 全部通过，补上 B2 后仅定向用例的缺口。
- 2026-12-08 用户听感验收：用户确认 0.5×/0.01×/5× 听感验收通过（人工听感，非自动化测量）。
- 2026-12-08 B2 补齐验收（0.5× 预览稳定性）：dev Test 时间线 rate 0.5 保持音高，16.7s 采样窗口内音频段每秒 RMS 0.2432（起播后 4–8s 恒定），rAF 帧间隔 p95 18.7ms，仅 1 个 89ms 长任务（起播附近，整页 dev 含 React），AudioContext 全程 running，无 `audio.pitchStretchError`/window error。
- 2026-12-08 B2 补齐验收（导出内容复验）：15s Test 时间线 720p 导出产物（节点 `v-oTro0fDhiDEa4`，4,373,151 B）在前端 `fetch` + `decodeAudioData` 复验：48kHz 双声道、解码时长 15.04s、1–4s 零交叉基频 440.0Hz（保持音高）、RMS 0.2456、音频止于 6.025s（3s 源 @0.5× = 6s，偏移在 node Spec 6.5 的 AAC priming 容差内）；导出 5s 分块边界 ±50ms 最大样本差 0.02075，全段最大 0.09887，无台阶；左右声道最大差 0.0003。
- 2026-12-08 B2 补齐验收（≥10 分钟长片段内存）：页面内生成 600s/48kHz/mono/16-bit 440Hz WAV（57,600,044 B），经编辑器素材箱上传入口导入并放在 15s 处，rate 5.00 保持音高（派生 120s），完整播放至 135s 终点。进程级采样（先以 200MB 分配校准到页面 renderer）：私有内存 325.9 → 峰值 473.8 → 结束回落 360.6 MB，工作集 429.6 → 583.3 → 465.9 MB；可见期连续 44s RMS 0.3527–0.3535（每 5s 均值 0.3531、无零值）、无错误，长任务 127/64/78ms（整页 dev），帧间隔 p95 18.9ms。峰值包含 57.6MB 源 Blob 与解码/重采样/伸缩工作集；随片段结束释放，未见随播放时长无界增长。注：页面在测试前半段被系统判定 hidden（rAF/定时器节流），前置预览窗口后数据才有效，该段不作为稳定性证据。
- 2026-12-08 B2 补齐验收（0.01× 边界）：3s 音频片段设 rate 0.01（派生 300s）播放 12s，AudioWorklet 节点创建计数 1，音频段 RMS 0.055–0.172（Analyser 读数有起伏，听感已由用户验收），1 个 87ms 长任务、帧 p95 18.6ms、无错误；暂停后 RMS=0，暂停态连续 3 次 1s seek 未新增 Worklet 节点、无错误。随后 Ctrl+Z 撤销回 rate 0.50，Test 时间线恢复 00:15 / 4 片段（3 视频 + 1 音频），播放头回 0。
- 2026-12-08 全量检查：root Vitest 118 文件 1343 例通过（3 个集成文件 14 例按配置跳过）；web 全量 ESLint 0 error（6 个既有 `<img>` 警告，均在未改动文件；`--max-warnings=0` 因这些既有警告退出 1，仓库 lint 脚本不启用该阈值）；server/shared/scripts ESLint 无输出。全量 lint 首次发现 `web/public/vendor/signalsmith-stretch/SignalsmithStretch.mjs`（预构建同步的第三方 Worklet 模块，已 gitignore）被 ESLint 扫描并报 44 error，已在 `web/eslint.config.mjs` 的 `globalIgnores` 加入 `public/vendor/**` 修复根因。
- 测试残留：导出节点 `v-oTro0fDhiDEa4` 留在 Test 画布；600s 测试 WAV 上传后已撤销素材/片段引用，但托管文件对象仍留在存储（未删除）。
- 收尾细化测量（不构成未通过的验收项）：主线程喂缓冲长任务的隔离耗时（现有数据为整页 dev，含 React 渲染，不能等同于 DSP/喂入单次成本）；长片段内存的 Blob/解码/Worklet 窗口分离归因（当前为进程级总量，随片段结束释放且未见随时长无界增长）；0.01× 预览的 RMS 起伏是否对应可闻幅度调制（用户听感已通过，未做仪器级音质分析）。2026-12-08 用户确认验收全部完成并将状态设为「已实现」；实现代码已随 df4227fd 提交（未推送）。
