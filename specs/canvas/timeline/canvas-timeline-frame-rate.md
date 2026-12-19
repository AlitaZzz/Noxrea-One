# Canvas Timeline Frame Rate（时间线帧率对齐）

状态：已实现（2026-12-07 起草；同日用户回复「按推荐确认」，确认全部 10 项决策，方案 B 定稿；2026-12-07 实现完成，经自动化检查与真实项目浏览器走查后由用户确认验收并设为「已实现」。实现代码与本文状态变更已随 `b2ba5bfb` 提交并推送。）

> 对齐基线：OpenCut classic `main@cf5e79e`（本地只读参考）。本文只采用已核对的行为语义，不复制其数据结构或实现代码。
> 契约归属：本文定义「每时间线帧率、v7 时间基、`fps` 字段、改帧率语义、时间码/标尺/逐帧步进、预览与导出的帧率传播」。数据模型的其余字段仍以 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1 为权威；本文确认后，该 Spec 的版本号条款与 `specs/canvas/timeline/canvas-timeline-node.md` 的 `fps === 30`、固定 30 fps 输出条款改为引用本文对应规则编号，不复制正文。
>
> 2026-12-07 数据契约升为 v8（新增片段 `retime`）：版本号、v7→v8 与 v6→v7→v8 迁移、`retime` 字段契约以 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1 为权威；本文继续定义时间基、`fps`、编辑量化与最短项目帧，rate 相关的时长派生/源时间映射/裁剪分割公式按该 Spec 规则 2、4 执行。以下涉及「只接受 v7」的现行条款均以该 Spec 的 v8 迁移规则为准；历史记录保留。

## 目标

1. 每个时间线节点可设置帧率，默认 30 fps，首版预设 24 / 25 / 30 / 60 / 120 fps，对齐 OpenCut 项目设置中可见的帧率范围。
2. 帧率只影响渲染、导出、时间码、标尺、吸附、逐帧操作以及最短片段/编辑量化；修改帧率不得改写任何片段的 `start`、`in`、`out`、时长或轨道结构。
3. 把时间主基从「30 fps 帧网格」解耦为固定的 120000 ticks/秒，使任意片段的源时间边界可精确表达，并为后续变速等能力消除「时长必须落在 1/30 秒」的量化障碍。
4. v6 时间线文档无损迁移到 v7；加载、保存、剪贴板、编辑器打开与导出前校验走同一条解析/迁移路径。
5. 时间线内部仍以整数 tick 计算时间，禁止浮点等值比较；界面上的逐帧定位与吸附以当前项目帧率为准。

## 范围

- 时间线数据契约 v7：固定时间基、`fps` 字段、版本校验与 v6→v7 迁移。
- 时间线编辑器内设置帧率的入口、持久化、撤销/重做与只读门控。
- 时间码、标尺帧刻度、播放头逐帧步进、片段时长显示。
- 添加、移动、裁剪、分割、粘贴等编辑操作的时间量化语义。
- 预览播放帧索引与节流、Worker 预取预算、胶片条与波形的时间采样。
- 导出计划、能力探测、编码时间戳、输出视频轨帧率与支持状态缓存。
- 受影响的现有 Spec 条款修订（见「与现有 Spec 的关系」）。

## 非目标

- 变速/重定时（`rate`、保持音高、音画时长换算）不在本文范围，见 `specs/canvas/timeline/canvas-timeline-clip-speed.md`（`retime`、预览/导出音频策略与保持音高方案以其规则 1、6、7 为权威）；本文只解除其时间基障碍。
- 导入视频时按源帧率自动升帧（OpenCut 的 auto-ratchet）不纳入首版。
- 23.976 / 29.97 / 59.94 等 1001 系帧率、drop-frame 时间码、任意有理数帧率不纳入首版；是否纳入由「已确认决策 3」限定，数据形态需为其留出扩展空间。
- 输出帧率之外的分辨率/码率档位调整；本文不改变现有 1080p/720p 输出档位。
- 服务端、数据库、对象存储接口；时间线文档仍随画布 `canvasData` 持久化，无新增服务端字段。
- 时间线卡片上的帧率展示；卡片仍显示标题、海报、时长、片段数/轨道数。
- 逐帧按钮、可编辑时间码等新传输条控件；本文只改变既有时间码与步进的帧率口径。

## 已确认需求与决策

已确认：

1. 用户 2026-12-07 指示：先对齐 OpenCut 的可配置帧率，再回到变速讨论。
2. 用户选择按推荐方案 B（120000 tick 时间基 + schema v7 + v6→v7 迁移）起草本 Spec，并于同日回复「按推荐确认」，确认「已确认决策」全部 10 项。

实现中不得自行改变这些决策；如需调整，先修订本 Spec 并由用户重新确认。具体规则见「业务规则」与「已确认决策」。

## 现状与已验证事实

### OpenCut classic（源码只读核对）

1. 项目设置 `settings.fps` 为 `FrameRate { numerator, denominator }`，默认 `{ 30, 1 }`；设置面板「Project info → Frame rate」提供 24 / 25 / 30 / 60 / 120 五档（`fps/defaults.ts`、`fps/presets.ts`、`components/editor/panels/assets/views/settings/index.tsx`）。
2. 内部标准帧率表包含 23.976（24000/1001）、24、25、29.97（30000/1001）、30、48、50、59.94（60000/1001）、60、120；`floatToFrameRate` 可近似任意小数帧率（`fps/utils.ts`）。
3. 时间基为 `TICKS_PER_SECOND = 120_000`；片段时间以 tick 存储，项目 fps 不参与片段 `start/in/out` 的换算（`wasm/media-time.ts`）。
4. 修改项目帧率走可撤销的项目设置命令，只合并 `settings.fps`，不改时间线元素（`commands/project/update-project-settings.ts`）。
5. 导入视频时若源帧率高于项目帧率，会主动把项目帧率升到源帧率档位；保存失败时恢复原帧率（`commands/media/add-media-asset.ts`、`core/managers/project-manager.ts`）。
6. 导出使用 `activeProject.settings.fps`（`export-button.tsx`）；标尺、时间码、书签与时间线 UI 读取同一项目帧率。

### 本项目（源码只读核对）

1. `TIMELINE_SCHEMA_VERSION = 6`、`TIMELINE_FPS = 30`；片段 `start/in/out` 要求对齐 `1/30` 秒，解析器拒绝 `fps !== 30`，无 v5 迁移（`web/src/features/canvas/timeline/model.ts:22-30`、`:841-845`）。
2. `TimelineNodeData.fps` 的类型为字面量 `30`；工厂固定写入 30（`model.ts:181-186`、`:883-929`）。
3. 帧量化、源可用时长、片段时长、布局端点与源时间映射全部以 `TIMELINE_FPS` 为分母（`model.ts:296-312`、`:574-581`、`:649`、`:714`、`:993`）。
4. 片段添加使用 `floorToFrame(source.duration)`，移动/裁剪落点按 `1/fps` 量化，解析要求 `in/out/start` 对齐帧网格（`model.ts`、`operations.ts` 的 `trimClip`/`splitClip`）。
5. 预览播放引擎已有 `PlaybackEngineDocument.fps` 与 `frameIndexOf`，但 `playbackEngineDocumentOf` 固定传入 `TIMELINE_FPS`；播放泵按 `frameIndexOf` 去重（`web/src/features/canvas/timeline/playback-engine/`）。
6. 预览调度的远目标阈值为 60 帧、回退帧时长常量 `1/30`；Worker 预取预算使用 `FPS_FALLBACK = 30`（`preview/preview-scheduler.ts`、`media-worker/session-worker.ts`）。
7. 导出计划的时长/帧数、能力探测、CanvasSource 时间戳与输出视频轨全部固定 30（`export/plan.ts`、`export/encoding.ts`、`export/render.ts`）；导出能力缓存只按 `宽x高` 键控（`TimelineEditor.tsx`）。
8. 胶片条以「源时间 × 项目帧率」计算采样起点与可用帧数，隐含项目帧率等于源帧率（`filmstrip.ts`）；波形按 `[in,out]` 源时间映射，本就不依赖项目帧率（`TimelineClipWaveform.tsx`）。
9. 音频调度的事件时间以 `layout.startTick / TIMELINE_FPS` 表达，但底层是秒；`audioTimelineKeyOf` 不含帧率（`audio/audio-scheduler.ts`、`playback-engine/document.ts`）。
10. 数据契约的权威位置为 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1（版本见 §1.8，剪贴板见 §1.10）；不变量与 30 fps 编辑语义在 `specs/canvas/timeline/canvas-timeline-node.md` §2.2、§4.1–§4.3、§6.2、§9。

### 尚未验证的推测

1. 120 fps 导出在目标浏览器矩阵中的 H.264 编码支持与吞吐未实测；可能在个别设备上不可用或明显慢于 30/60 fps。
2. 120 fps 预览在 60 Hz 显示器上只能按刷新率呈现，无法验证「120 张不同画面/秒」；播放时钟与时间码仍应按 120 fps 计算。
3. OpenCut 的自动升帧、NTSC 时间码与导出行为只做了源码核对，未在本项目运行环境中复现。

## 业务规则

### 1. 时间基与 v7 数据契约

1. 时间基常量：`TIMELINE_TICKS_PER_SECOND = 120_000`，`TIMELINE_TICK_SECONDS = 1 / 120_000`。所有持久化的 `start`、`in`、`out` 仍以秒表示，但必须是 `1 / 120_000` 的整数倍；解析时换算为整数 tick，并以秒值差 `1e-9` 作为对齐容差（不按 tick 单位比较，避免长时间线的浮点换算误差误判）。
2. 新增 `TimelineFrameRate`：
   ```ts
   type TimelineFrameRate = {
     numerator: number;   // 正整数
     denominator: number; // 正整数
   };
   ```
   `fps` 必须已规范化（最大公约数为 1），且值在首版支持集合内。首版支持 `{24,1}`、`{25,1}`、`{30,1}`、`{60,1}`、`{120,1}`；默认 `{30,1}`。
3. v7 文档结构在 v6 基础上仅改变两处：`schemaVersion: 7`，`fps: TimelineFrameRate`。其余字段、默认值、序列化顺序与不变量保持 v6 契约，除非本文另有规则。现行 v8 在 v7 基础上仅新增片段可选 `retime`，见 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1.4。
4. 帧 tick 数：`ticksPerFrame = TIMELINE_TICKS_PER_SECOND * denominator / numerator`，必须为整数；首版五个预设分别为 5000、4800、4000、2000、1000 ticks。若未来引入 1001 系帧率，其帧 tick 同样为整数（如 29.97 为 4004 ticks），但首版不接受。
5. 项目帧对齐判断只用于界面/编辑量化，不是文档不变量：`in/out` 可以不是项目帧的整数倍（例如源时长按 tick 向下取整后）。文档不变量是「片段边界 `start/in/out` 为整数 tick」，不是「所有时间值对齐 `1/fps`」，也不是「源元数据时长必须对齐 tick」。
6. 解析入口先按 `schemaVersion` 分派：8 直接进入 v8 校验，7 走 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1.5 的 v7→v8 迁移，6 走本文规则 1.7 的 v6→v7 迁移后再经 v7→v8，其余版本返回 `"version"`。v8 校验依次检查 shape、时间 tick 对齐、`fps` 规范性与支持集合、`retime` 合法性；`fps` 非法返回既有原因 `"fps"`。不做静默修正或猜测。
7. v6→v7 迁移：
   - 只接受 `schemaVersion: 6` 且其余 v6 不变量通过的文档；
   - 迁移仅把 `schemaVersion` 改为 7、`fps` 改为 `{ numerator: 30, denominator: 1 }`，所有时间数值原样保留；
   - v6 的片段 `start/in/out` 都是 `1/30` 秒（4000 ticks）的整数倍，迁移在 120000 时间基上无损；`source.duration` 等非片段边界时间原样保留，不要求对齐 tick；
   - 迁移结果必须再走完整的 v7 校验，随后按 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1.5 迁移为 v8；失败按 v6 的错误原因拒绝，不写回；
   - 读取路径返回 v8 文档，保存路径只写 v8；不存在多版本双写。
8. v5 及更早仍整包拒绝，不新增 v5→v6 或 v5→v7 迁移链。迁移是已存在 v6/v7 数据的必要升级，不是旧实现的兼容层。
9. 剪贴板嵌套时间线载荷、编辑器打开、画布加载、保存前校验、导出前校验都走同一 `parseTimelineData`；v6/v7 载荷链式迁移为 v8。外层 `CANVAS_CLIPBOARD_VERSION` 不变。编辑器打开 v6/v7 文档时，迁移后的 v8 作为草稿基线与历史起点；迁移本身不得产生未保存修改或历史步骤。

### 2. 帧率设置与持久化

1. 每个时间线节点独立持有 `fps`；同一画布上的不同时间线可有不同帧率。空时间线也允许修改帧率。
2. 编辑器传输条在比例菜单旁提供「帧率」下拉，预设 24 / 25 / 30 / 60 / 120；当前值显示为 `24 fps` 等。位置为预览列底部传输条的右侧、与比例菜单并列，即视觉上的预览右下角；不做画面内悬浮控件。入口不放入检查器，不放入节点卡片。
3. 选择与当前相同的帧率为无操作，不产生历史步骤。选择不同帧率提交一次编辑器本地历史步骤，一步撤销恢复原帧率；撤销/重做不改变任何片段数据。
4. 修改帧率经规则 1.2 校验后只返回 `{ ...data, fps: next }`，不重排、不重算、不裁剪、不量化任何片段；不触发主轨连续/覆盖轨不重叠等规则的重算，因为这些规则以 tick 表达，与 fps 无关。
5. 门控：导出进行中、预览手势进行中禁用帧率入口，文案复用比例菜单的禁用原因；播放中允许修改（见「已确认决策 6」）。编辑器只读态（播放中按现有只读规则）不影响帧率入口，帧率不是片段编辑。
6. 修改帧率后：
   - 播放头时间保持不变；时间码按新帧率重新格式化；
   - 若正在播放，播放时钟不重置，音频不重新排程；视觉播放泵按新帧率重新计算帧索引；
   - 预览画面允许出现一次重绘/重新取帧的短暂停顿，但不得重置播放位置或中断音频；
   - 导出能力状态若已缓存，按新帧率失效并重新探测（规则 7.3）。
7. 持久化只写 `fps` 字段；不写「显示帧率」「源帧率」「自动升帧」等派生状态。打开、保存、复制/粘贴后帧率保持。

### 3. 编辑时间语义

1. 界面产生的编辑位置按域区分为帧域与 tick 域：播放头、视频/图片/文本片段的移动/裁剪落点、吸附结果、分割点、逐帧步进属于帧域，按当前项目帧率量化到最近的 `1/fps`，再换算为 tick 写入文档；音频片段的移动/裁剪落点、吸附结果与 delta 属于 tick 域，按 `specs/canvas/timeline/canvas-timeline-audio-time-precision.md` 规则 2、4、5 计算，不经过帧量化。关键帧标记的点击定位属于 tick 域：播放头精确落在关键帧 tick 上，不经过帧量化（关键帧 tick 可不在项目帧网格上，见 `specs/canvas/timeline/canvas-timeline-keyframes.md` 规则 4.2）；其余播放头定位仍属帧域。帧域量化必须是时间值上的四舍五入，不得先转成帧号再相加导致累计漂移。
2. 添加视频/音频片段：`in = 0`，`out = floorToTick(source.duration)`，其中 `floorToTick` 带 `1e-9` 秒容差向下取整到 `1/120000` 秒，不再按 30 fps 向下取整；这保证任意源时长都能精确表达，不越过源时长。若 `out - in < 1 个项目帧`，拒绝添加并提示。图片片段仍默认 5 秒、`in = 0`，不受帧率影响。
3. 最短片段为 1 个项目帧（`ticksPerFrame`），不是固定 1/30 秒；该约束适用于添加、裁剪、分割、粘贴后产生的新片段。解析器只要求 `out - in ≥ 1 tick`，不要求 ≥ 1 项目帧。
4. 修改帧率不追溯校验既有片段：从高帧率降到低帧率后，已存在的短于新项目帧的片段仍合法，可继续显示/导出；后续编辑该片段时按新帧率的最短帧约束钳制或拒绝。解析不得因帧率变化而拒绝原文档。
5. 移动/裁剪的 delta：视频/图片/文本片段先按 `round(deltaSeconds * fps)` 得到整数帧，再换算回秒；音频片段按 `specs/canvas/timeline/canvas-timeline-audio-time-precision.md` 规则 5 换算为整数 tick，不经过帧量化。源可用时长上限统一为 `floorToTick(source.duration)`，添加、裁剪与解析的 `out` 上界使用同一值。主轨涟漪裁剪、覆盖轨绝对起点、音频不重叠等业务规则不变，只是边界值落在 tick 上。片段 `rate ≠ 1` 时，时间线 delta 仍按本条（音频按 tick 域）量化，但源边界换算与一次取整按 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 4.2 执行；不得把时间线 delta 直接加到源 `in/out`。
6. 分割：分割点按当前项目帧量化；任一段 `< 1 个项目帧` 时拒绝。分割后的 `in/out` 由 tick 计算，允许不是项目帧整数倍（源自非帧对齐的 `out`）。`rate ≠ 1` 时切点源 tick、两段派生时长与后段起点按 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 4.3 计算。
7. 粘贴：载荷解析通过后保留其 tick 值；若任一粘贴片段 `< 1 个项目帧`，整包拒绝并提示最短片段，不静默拉伸、不逐片段丢弃。错误路径沿用现有粘贴实现，不新增特殊分支。
8. 图片片段时长不受帧率约束；`start` 仍按当前帧率量化，`out` 可以不是项目帧整数倍。

### 4. 时间码、标尺与逐帧操作

1. `formatTimelineTime(seconds, fps, showFrames)` 的时间码为 `mm:ss:ff`，其中 `fpsNumber = frameRateToNumber(fps)`，`ff = floor(seconds * fpsNumber + 1e-9) % fpsNumber`（按当前项目帧率取整帧号）；`fpsNumber >= 100` 时帧字段至少 3 位（120 fps 的 `ff` 为 0–119），不得与秒字段混淆。格式按「已确认决策 8」执行：至少两位、按需扩展。
2. 标尺的帧级刻度、播放头逐帧步进（←/→）与末尾判定使用当前项目帧率：步进为 `1/fps`，末尾判定为 `0.5/fps`；Shift ±1s 与 J/L 语义不变。
3. 标尺在低缩放级别仍按秒/分刻度显示；帧级刻度只在高缩放级别出现，避免 120 fps 下刻度过密。刻度步长选择复用现有几何逻辑，只把 `1/fps` 作为帧级基准。
4. 片段时长、选中信息、检查器时间显示与导出时长提示统一使用文档帧率；不得在部分组件继续读取全局 `TIMELINE_FPS`。
5. 逐帧步进在暂停态发送 exact 目标；播放态沿用现有「先暂停再步进」行为。步进序列的目标差仍为 2 个项目帧（即 `2/fps` 秒），不改变既有请求间隔上限。

### 5. 预览

1. `playbackEngineDocumentOf` 使用 `frameRateToNumber(data.fps)` 写入 `PlaybackEngineDocument.fps`，并令 `duration = layout.durationTicks / TIMELINE_TICKS_PER_SECOND`；播放泵的 `frameIndexOf(time) = floor(time * fps + 1e-9)` 与 `frameDuration = 1 / fps` 由文档帧率驱动。`layout.durationTicks` 已包含片段 `rate` 的派生时长（`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 2.2），播放时钟/时间码/帧索引不乘 rate。首版预设均为整数帧率，数值形式精确；若未来引入 1001 系帧率，再单独评估播放引擎改用有理数帧索引。全局 `TIMELINE_FPS` 不得再作为播放帧索引来源。
2. 播放泵仍由 rAF 驱动并按帧索引去重：高帧率下同一刷新周期只请求一次最新帧，低帧率下同一帧索引不重复请求。帧率高于显示器刷新率时允许跳过帧索引，但播放时钟、时间码与音频不得跳变。
3. `PreviewScheduler` 的远目标阈值改为时间常量 2 秒（现注释即「2s at 30fps」），不再写死 60 帧；其余单飞、抢占与 exact settle 规则不变。回退帧时长按文档帧率计算，不再固定 `1/30`。
4. Worker 帧缓存预算不得用项目帧率冒充源帧率：源帧容量与字节预算仍按源帧估算；若无法获得源帧率，使用保守的固定估算或按字节/帧预算，不因项目帧率变化而改变缓存正确性。项目帧率只用于播放头帧缓存与展示语义。
5. `timelineStructureKey` 必须包含 `fps`，确保改帧率会触发视觉文档刷新而不是走「仅视觉属性变化」快速路径；`audioTimelineKeyOf` 不包含 `fps`，修改帧率不得导致音频重排、重启或重新解码。音频事件时间改为 `layout.startTick / TIMELINE_TICKS_PER_SECOND`，与帧率无关（见规则 6.1）。
6. 胶片条按源时间采样：采样点由 `clip.in/out`、片段宽度与源时长计算，不再用项目帧率计算「源帧 tick」或可用帧数。项目帧率变化不得触发胶片条重新解码；只有片段几何、源、宽度、DPR 或内容版本变化才重新生成。缺块/补块/缓存规则不变。
7. 波形继续按 `[in,out]` 源时间映射，不依赖项目帧率；不得因帧率变化重建 wavesurfer 或重新解码峰值。
8. 预览 descriptor 的帧标识、纹理复用键与缓存失效条件如使用项目帧 tick，改为 tick/毫秒等与帧率无关的源时间标识；不得让 120 fps 项目把同一源帧重复当作不同帧请求。

### 6. 音频

1. 音频事件仍以秒排程；`timelineStart = layout.startTick / TIMELINE_TICKS_PER_SECOND`，`timelineEnd = layout.endTick / TIMELINE_TICKS_PER_SECOND`，`sourceStart = clip.in`。帧率不进入音频公式。`rate ≠ 1` 时源窗口终点、块时间戳映射与节点 `playbackRate` 按 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 6.1/6.3 执行。
2. `AudioFrameRef` 的 `timelineStart/timelineEnd` 以秒表达（由 tick 换算），`sourceStart` 为源内秒数；`audioTimelineKeyOf` 保持不含 `fps`，但包含 `rate`（`specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 6.2）。修改帧率时音频继续播放，不重新 `prepare`、不重启 `AudioBufferSourceNode`。
3. 导出音频混音窗口、`OfflineAudioContext` 块长、AAC 轨生成与帧率无关；只受合成时长和 tick 边界影响。
4. `timeline-media-engine-architecture.md` §5.8 的 `TIMELINE_FPS` 分母改为 `TIMELINE_TICKS_PER_SECOND`；该条款确认后由本文引用，不保留两份公式。

### 7. 导出

1. `buildTimelineExportPlan` 从文档读取 `fps`，输出 `duration = durationTicks / TIMELINE_TICKS_PER_SECOND`，`frameCount = max(1, ceil(duration * numerator / denominator - 1e-9))`；plan 同时携带 `fps` 的数值形式与规范形式，供编码与能力探测使用。
2. 输出规格中的视频帧率等于文档帧率，不再固定 30；mp4/H.264/AAC、fastStart、分辨率档位、码率与音频参数不变。末尾不足一帧按一帧处理，末帧 `add(timestamp, 1 / frameRateToNumber(fps))`。
3. 帧率作为能力探测参数的组成部分，经 `timelineVideoCapabilityOptions` 传入；矩阵探测与确认时精确探测的完整参数（分辨率、画质档位、有效码率与文档 fps）见 `canvas-timeline-node.md` 10.34.4「能力探测与导出闸门」，本文不复制正文。编码时的帧率按规则 7.4 写入 `CanvasSource` 时间戳与视频轨帧率，不进入编码配置对象。支持状态缓存键为 `宽x高x帧率`；修改帧率或修改比例时按新键重新探测，打开导出设置不重复矩阵探测，点击确认时按最终设置精确探测。
4. 编码器 `CanvasSource` 的时间戳为 `frame / frameRateToNumber(fps)`，帧时长为 `1 / frameRateToNumber(fps)`；输出 `addVideoTrack(videoSource, { frameRate: frameRateToNumber(fps) })`。音频窗口仍按秒/块混合，不乘帧率。
5. 120 fps 或设备不支持目标帧率时，导出按既有「浏览器/编解码不支持」错误禁用并给出可本地化原因；能力探测失败的三态语义继续按 `canvas-timeline-node.md` 10.25 执行。不回退到 30 fps、不静默改帧率、不降级服务端。
6. 导出进度、取消、释放、上传与产物节点创建规则不变；导出前提交草稿时会把当前帧率写入节点数据。
7. 导出与预览使用同一 `fps` 源；禁止预览按 A 帧率、导出按 B 帧率的双源状态。
8. 音画同步容差按绝对时间定义，不随帧率收紧：音频起点 ≤ `max(66.7 ms, 2 / fpsNumber)`，视频内部 ≤ `max(33.3 ms, 1 / fpsNumber)`。66.7/33.3 ms 是 30 fps 的 2/1 帧基准；低帧率下按帧放宽，高帧率下不得收紧到低于 AAC priming 的固定偏移。

### 8. 与现有 Spec 的关系

1. 本文是以下规则的单一权威：每时间线帧率、v7 时间基、`fps` 字段形态、改帧率不改片段、帧率在时间码/标尺/逐帧/预览/导出中的传播、胶片条按源时间采样。
2. 本文确认后，以下条款改为引用本文对应规则，不复制正文：
   - `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1.8（schema 版本）与 §1.10（剪贴板嵌套载荷）→ 本文规则 1.3、1.7–1.9；
   - `specs/canvas/timeline/canvas-timeline-node.md` 中所有以固定 30 fps、`1/fps` 或 `TIMELINE_FPS` 表达的现行条款（包括 §2.2、§4.1–§4.3、§5.6、§6.2、§6.5、§9、10.9.4.2、10.12、10.15、10.17、10.25 的能力探测参数、10.29.3）→ 本文规则 1、3、4、5、7；胶片条按规则 5.6，帧率不再作为源帧采样网格；
   - `specs/canvas/timeline/timeline-media-engine-architecture.md` §4 中以帧数表达的调度阈值、§5.8（音频事件 `TIMELINE_FPS` 公式）与验收 2（30 fps 播放口径）→ 本文规则 5、6；
   - `specs/canvas/timeline/timeline-far-jump-feedback.md` 与 `specs/canvas/timeline/timeline-backward-prefill.md` 中以帧数表达的参数：实现时按文档帧率解释，不改变其抢占/缓存规则，本文不复制；
   - `specs/canvas/timeline/canvas-timeline-blend-mode.md` 与 `specs/canvas/timeline/canvas-timeline-model-revision.md` 中「现行 v6、只接受 v6」的版本表述 → 本文规则 1.7–1.8；现行 v8、v7/v6 读取迁移、v5 及更早拒绝按 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1。
3. 上述修订在实现前一次性完成；修订完成前，旧条款仍按现行 v6 规则执行，不得实现与旧条款冲突的部分。
4. 本文不改变轨道/片段业务规则、变换/混合模式、音频分离、导出产物、文件引用台账与保存语义；这些规则继续由各自 Spec 拥有。

## 技术影响

### 模块与文件

- 模型：`web/src/features/canvas/timeline/model.ts`（常量、类型、`TimelineFrameRate`、tick 换算、解析/迁移、工厂、布局、源时间映射、时长）。
- 操作：`operations.ts`（添加、移动、裁剪、分割、粘贴、`setTimelineFps`、最短帧与量化）。
- 编辑器：`TimelineEditor.tsx`（帧率下拉、历史、门控、导出能力缓存键）、`TimelineTracks.tsx`/`geometry.ts`（标尺、时间码、步进、吸附）。
- 预览：`playback-engine/document.ts`、`playback-engine/playback-engine.ts`、`preview/preview-scheduler.ts`、`preview/preview-descriptor.ts`、`filmstrip.ts`、`TimelineClipWaveform.tsx`、`media-worker/session-worker.ts`（预取预算与缓存键）、`frame-service/frame-key.ts`（如仍使用，改为源时间键）。
- 导出：`export/plan.ts`、`export/encoding.ts`、`export/render.ts`、导出支持状态。
- 测试：`web/src/__tests__/features/canvas/timeline/` 下模型、操作、几何、播放引擎、预览、胶片条、导出计划与 UI 用例；i18n 键一致性测试。
- 文案：中英文新增帧率标签、预设、禁用原因与错误文案；不引入 AI/参考项目署名。

### 数据与接口

- 时间线 `canvasData` 的嵌套文档版本从 6 升到 7；无数据库 schema 变更、无服务端接口变更、无新增文件类型。
- `parseTimelineData` 的返回类型为 v7；所有调用方（加载、保存、剪贴板、编辑器、导出）只处理 v7。v6 分支仅存在于解析入口的迁移函数内，不扩散到布局、编辑器、预览或导出。
- 布局/预览/导出函数签名增加 `fps` 或 `ticksPerFrame`，禁止模块内继续读取全局 `TIMELINE_FPS`。允许保留一个仅用于「源码默认值」的常量，但生产路径必须由文档传入。
- 帧率字段的序列化位置固定在 `height` 之后、`sources` 之前，内部按 `numerator, denominator`；`timelineDataEquals`、保存 delta 与剪贴板比较使用同一序列化顺序。

### 对现有 30 fps 行为的影响

1. 默认 30 fps 下，现有片段的 `start/in/out`、时长、画面、音频与 30 fps 导出保持等价；时间码、标尺、逐帧步进与吸附网格不变。
2. 新增视频/音频片段的 `out` 改为按 1/120000 秒向下取整，不再按 1/30 向下取整，因此片段尾部可能比旧实现多出不足 1/30 秒。这是为任意源时长精确表达的有意变化，不是回归。
3. v7/v6 文档打开时链式迁移为 v8，保存写 v8；v5 及更早仍拒绝。迁移本身不产生历史步骤或未保存修改。
4. 只有用户切换到 24/25/60/120 时，时间码、逐帧步进、最短片段、预览取帧节奏与导出帧率才变化；片段本身不被改写，音频不重启。
5. 现有以 30 fps 写死的测试、门控与文案必须同步改为文档帧率，不得保留双口径。120 fps 预览受显示器刷新率限制，120 fps 导出受设备编码能力限制。

### 性能与容量

1. 120 fps 会把播放泵、预览取帧与导出帧数提高到 30 fps 的 4 倍；这是用户可选的输出规格，不设人为上限，但必须按公网多用户规模评估客户端 CPU/内存与导出时长提示。
2. 高帧率预览不应预解码全时间线；仍按当前播放头、2 秒窗口与单飞规则取帧。刷新率低于项目帧率时以显示器刷新率为实际上限。
3. 导出能力探测有缓存；帧率加入缓存键后，切换帧率会多一次探测，但不得每次渲染都探测。
4. 胶片条与波形不因帧率变化重新解码；若实现中发现缓存键包含项目帧率，必须改为源时间键，避免无谓重解码。

## 异常与边界

1. 非法 `fps`（非正数、分母 0、未规范化、首版集合外）→ 解析失败，原因 `"fps"`；不自动取最接近的预设。
2. `schemaVersion` 为 5 或更早 → 原因 `"version"`；为 6 或 7 → 迁移；为 8 → 正常解析；大于 8 → `"version"`。
3. v6/v7 迁移后若片段边界出现非 tick 对齐值（理论上不应发生），按 v8 解析错误拒绝，不静默取整；日志需带迁移阶段标识以便定位。`source.duration` 不受此限制。
4. 修改帧率时存在短于新项目帧的片段 → 允许；仅在该片段后续被编辑时按最短帧规则处理。不得在改帧率时删除、拉伸或拒绝文档。
5. 120 fps 项目在 60 Hz 屏幕上播放 → 时间码/时钟按 120 fps 前进，画面按刷新率取最新帧；不得为了「凑满 120 帧」重复请求同一源帧。
6. 导出不支持所选帧率 → 导出禁用并说明原因；不得回退 30 fps 或输出与设置不一致的帧率。
7. 导出中、预览手势中尝试改帧率 → 入口禁用；若通过程序化路径提交，操作返回现有「忙/只读」错误，不中途切换。
8. 播放中改帧率 → 播放头与音频保持；视觉允许一次重绘停顿。该行为由「已确认决策 6」确定，不得改为播放中禁用。
9. 合成时长不是 `1/fps` 整数倍 → 导出帧数向上取整，末帧按一帧处理；不修改文档时长。
10. 时间码 `ff` 超过两位（120 fps）→ 使用三位或动态宽度，必须与秒字段分隔清晰；不得截断或显示 `:120` 这类越界帧号。
11. 胶片条源时长与项目帧率不一致（如 24 fps 源、60 fps 项目）→ 按源时间采样，不把 60 fps 当作源帧率；采样点重复时按现有去重规则处理。
12. 粘贴 v7/v6 载荷到 v8 编辑器 → 迁移后校验；失败整包拒绝，不部分粘贴。
13. 时间线为空时改帧率 → 允许，`fps` 持久化；不因空文档而拒绝。

## 验收标准

1. v7/v6 文档（含可视/音频/图片片段、变换、混合模式与 `retime`）可打开并链式迁移为 v8；所有 `start/in/out` 数值、布局、预览画面与导出结果与迁移前一致；保存后重新加载仍为 v8；v5 文档仍被拒绝。
2. 新建时间线默认 30 fps；帧率下拉提供 24/25/30/60/120；选择后立即生效并持久化，重开编辑器/重新加载画布后保持；选择相同值不产生历史，选择不同值一步撤销恢复。
3. 在已有片段（含视频、图片、音频、多轨）的时间线上切换 24→60→24，所有片段 `start/in/out`、时长、轨道顺序与重叠关系逐字段不变；撤销只恢复帧率，不产生片段差异。
4. 24 fps 项目：时间码、标尺帧刻度、←/→ 步进、末尾判定均按 1/24 秒；120 fps 项目时间码帧字段显示 0–119 且不与秒混淆；片段时长与检查器显示使用文档帧率。
5. 添加非 30 fps 对齐时长的视频/音频：`out` 按 1/120000 秒向下取整且不越过源时长；片段短于 1 个项目帧时拒绝；24/60/120 fps 下最短帧分别为 1/24、1/60、1/120 秒。
6. 裁剪与分割在 24/60/120 fps 下按当前项目帧量化；分割两段之一短于 1 个项目帧时拒绝；源内 `in/out` 允许不是项目帧整数倍。
7. 预览播放：30 fps 项目按 30 帧/秒去重；60 fps 项目在 60 Hz 显示器上按刷新率取帧；120 fps 项目不重复请求同一帧索引，播放时钟与音频不跳变；修改帧率不重启音频。
8. 胶片条与波形在 24/30/60/120 fps 项目下显示正确，且切换帧率不触发胶片条重新解码或波形重建；24 fps 源在 60 fps 项目中不按 60 fps 采样源帧。
9. 导出 24/60 fps（设备支持时含 120 fps）：输出视频轨帧率等于文档帧率，帧数按 `ceil(时长×fps)`，CanvasSource 时间戳为 `frame/fps`；能力探测使用 `宽x高x帧率` 缓存键；不支持时导出禁用并给出本地化原因，不回退 30 fps。
10. 导出音画同步在 24/60/120 fps 下满足绝对时间容差（音频起点 ≤ `max(66.7 ms, 2/fps)`、视频内部 ≤ `max(33.3 ms, 1/fps)`，不随帧率收紧）；音频块长与合成时长一致。
11. 复制/粘贴时间线节点、跨画布加载、编辑器打开与导出前校验都走 v7 解析；v6 剪贴板载荷迁移成功，v5 载荷拒绝。
12. 自动化检查：时间线模型/操作/几何/播放引擎/预览/胶片条/导出相关 Vitest 全部通过，`tsc`、ESLint 通过；浏览器走查覆盖 24/60/120 fps 的时间码、步进、预览、胶片条、导出与撤销。
13. 现有 Spec 的冲突条款已按「与现有 Spec 的关系」修订，且没有在新旧两处重复定义帧率规则；`grep` 不再发现生产路径直接读取全局 `TIMELINE_FPS` 作为文档帧率。
14. 默认 30 fps 下，v6 迁移后的现有项目在预览、时间码、逐帧步进、音频与 30 fps 导出上与迁移前基线一致；新增片段出点按 1/120000 秒精度、保存为 v7 为预期差异。

## 已确认决策

2026-12-07 用户回复「按推荐确认」，以下 10 项均按起草时的推荐值确认：

1. **架构选择**：采用方案 B（固定 120000 tick 时间基 + 每时间线 fps + v7 迁移）；方案 A 不采用。
2. **迁移策略**：v6→v7 读取时无损迁移并只写 v7；v5 及更早继续拒绝。
3. **`fps` 形态与首版范围**：使用规范化有理数 `{ numerator, denominator }`，首版只接受 24/25/30/60/120（分母 1）；1001 系帧率首版不做。
4. **导入自动升帧**：首版不做，不探测/不持久化源帧率，不自动改变项目帧率。
5. **UI 位置**：帧率入口放在预览列底部传输条的右侧、与比例菜单并列（视觉上的预览右下角）；不做画面内悬浮控件。
6. **播放中改帧率**：允许；音频不重启，视觉允许一次重绘停顿。
7. **新片段时长取整**：添加视频/音频时 `out` 按 1/120000 秒向下取整，不按项目帧向下取整；不得越过源时长。
8. **120 fps 时间码格式**：帧字段至少两位、按需扩展到三位（120 fps 显示 0–119）。
9. **最低帧率/最高帧率**：首版只开放 24/25/30/60/120，不提供自由输入或其他值。
10. **修改帧率的历史粒度**：一次选择一步历史；未来若加入连续拖动/键盘快速切换，再单独定义合并规则。

## 当前状态

- 2026-12-07 起草；同日用户回复「按推荐确认」，全部 10 项决策按推荐确认，状态改为「已确认」。
- 2026-12-07 按方案 B 完成实现：v7 数据契约与 v6→v7 迁移、每时间线 `fps` 与帧率下拉、tick 时间基与编辑量化、时间码/标尺/逐帧步进、预览与音频解耦、胶片条源时间采样、导出帧率传播与能力缓存键；冲突条款已按「与现有 Spec 的关系」同步修订。
- 自动化检查（串行执行）：web Vitest 317 文件 / 2979 用例通过，`tsc`、ESLint 通过；root Vitest 1343 通过 / 14 跳过。
- 浏览器走查：真实 v6 项目迁移 v7 后非版本/`fps` 字段与迁移前一致；24/60/120 fps 的时间码、逐帧步进、播放中切换与导出产物经 ffprobe 核对（7 秒时间线分别为 168/420/840 帧，`r_frame_rate` 等于文档帧率）；切换帧率不重新解码胶片条；Test 项目复测 24 fps 的分割、左右切、撤销与保存刷新往返，帧率还原后持久化正常。
- 2026-12-07 用户确认走查结果并明确指示设为「已实现」。实现代码与本文状态变更已随 `b2ba5bfb` 提交并推送。
- 2026-12-14 随 `canvas-timeline-node.md` 10.34 复查同步规则 7.3（用户回复「同步修订」）：能力探测参数改由 10.34.4 定义，矩阵探测包含画质档位码率，缓存键仍为 `宽x高x帧率`，打开导出设置不重复矩阵探测、点击确认时按最终设置精确探测。本次仅文档修订，状态保持「已实现」，实现代码未变更。
- 2026-12-14 再次核对规则 7.3 表述：明确帧率仅作为能力探测参数的组成部分经 `timelineVideoCapabilityOptions` 传入；编码时的帧率写入 `CanvasSource` 时间戳与视频轨帧率，不进入编码配置对象（与 `encoding.ts`、`render.ts` 实现一致）。仅文案修正，状态保持「已实现」。
- 变速调研结论已记录，变速 Spec 尚未起草；帧率对齐完成后再回到变速。
- 未覆盖：120 fps 预览在 120 Hz 显示器上的实际呈现（开发环境为 60 Hz）；Test 项目音频轨为空，音频相关浏览器走查由既有 Vitest 覆盖；120 fps 导出兼容性仅验证当前开发浏览器，未覆盖完整浏览器矩阵。
