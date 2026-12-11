# Canvas Timeline Keyframes（时间线关键帧动画）

状态：已实现（2026-12-11 用户「按推荐确认」待确认事项 1–8，方案获批并开始实现；同日用户确认验收并指示改为「已实现」，实现已随提交 ac52465c 提交并推送。本文定义关键帧的数据契约、求值语义、编辑交互、剪辑操作与预览/导出方案；实现与验证证据记录在「当前状态」。）

## 目标

1. 为时间线片段增加持久化的关键帧动画：位置、缩放、旋转、不透明度（可视片段与文本片段）以及片段音量（视频/音频片段），使预览、导出与音频混音使用同一份求值结果，而不是只增加一组无效的 UI 控件。
2. 编辑体验对齐 OpenCut classic 的核心交互：检查器逐字段关键帧开关、播放头处自动写入、时间线聚合关键帧标记；并适配本项目已有的预览快速路径、音频排程与严格 schema 校验。
3. 不回归现有静态属性编辑、预览变换手势、时间线音量线、拆分/裁剪/变速/原声分离、撤销历史、预览播放与导出。

## 范围

- 数据模型与解析：schema v14、片段可选 `animations`、关键帧校验/归一化/上限、v13→v14 迁移（剥离历史 `easing`）。
- 求值：共享纯函数（线性插值、旋转最短弧、音量 dB 求值），预览、音频排程、导出与检查器共同消费。
- 操作层：关键帧增删改、聚合标记拖动，以及拆分/裁剪/变速/原声分离的关键帧处理与历史。
- 检查器：可动画字段的关键帧开关、播放头求值显示与自动键（auto-key）；不提供插值编辑入口。
- 时间线：选中片段垂直中线的聚合关键帧标记（点击定位、拖动重定时、右键删除），音量自动化折线。
- 预览：播放引擎 `visualAt`/`textAt` 逐帧求值，预览覆盖层/命中与手势按播放头求值，结构指纹与音频刷新，音量自动化预览。
- 导出：逐帧变换/不透明度求值、图片离屏尺寸按最大缩放、分块音量自动化。
- i18n、可访问性、单元/集成测试与浏览器走查。

## 非目标

- 不做缓动预设、任意贝塞尔手柄、切线模式、曲线/图形编辑器；v1 所有通道统一线性插值，平滑运动通过增加关键帧实现。
- 不做文本样式（字号/颜色/描边等）、文本盒尺寸、混合模式、静音、轨道音量/主音量的关键帧；不做变速速率本身的关键帧。
- 不做逐属性关键帧车道/时间线展开行，不做关键帧复制粘贴、多选批量关键帧编辑或关键帧预设模板。
- 不做蒙版、滤镜、调色、特效、转场与片段间联动动画。
- 不引入累计角度/多圈旋转语义；旋转只按最短弧插值。
- 不改变服务端接口、数据库结构、对象存储、导出规格与上传流程。
- 不为动画新增独立节点、独立轨道或独立持久化文档；动画始终是片段的局部属性。

## 现状与已验证事实

### OpenCut classic（`cf5e79e`，静态源码核实）

1. 动画数据是 `ElementAnimations`（属性路径 → 标量通道）；关键帧为 `{ id, time(相对元素起点), value, leftHandle, rightHandle, segmentToNext, tangentMode }`，默认手柄为时间跨度的 ±1/3 与值差的 ±1/3；段内用贝塞尔求解（20 次迭代），支持 hold/linear/bezier（`apps/web/src/animation/types.ts`、`bezier.ts`、`interpolation.ts`）。
2. 自动键只在通道已经有关键帧、且播放头位于元素范围内时生效；检查器字段开关在播放头处添加（值取当前求值）或删除关键帧（`use-keyframed-param-property.ts`、`keyframe-toggle.tsx`）。
3. 分割用边界关键帧 + de Casteljau 精确切分；时长缩短在新区间端点补边界关键帧并丢弃越界关键帧；变速不按速率缩放关键帧，只在时长变化时钳制（`animation/keyframes.ts`、`timeline/update-pipeline.ts`、`commands/timeline/element/split-elements.ts`）。
4. 时间线在选中元素上显示聚合关键帧指示器，可展开逐属性关键帧车道；拖动指示器移动该时刻全部关键帧（或选中关键帧），点击 seek 并选中（`timeline/controllers/keyframe-drag-controller.ts`、`components/timeline/expanded-layout.ts`）。
5. 音量自动化在混音时按 1/60s 采样求值（`timeline/audio-state.ts`）。

### 本项目现状

1. `TIMELINE_SCHEMA_VERSION = 12`（`web/src/features/canvas/timeline/model.ts:30`）；v6→v12 链式迁移、v5 及更早整包拒绝。版本与迁移的现行条款见 `specs/canvas/timeline/canvas-timeline-text-track.md` 规则 1。
2. 片段类型（`model.ts:305-376`）：`TimelineVisualClip` 携带静态 `transform`/`opacity`/`blendMode` 与 dB `volume`；`TimelineAudioClip` 没有视觉字段；`TimelineTextClip` 没有 volume，携带 `transform`/`opacity`/`blendMode` 与文本样式、盒尺寸。解析器严格校验并整包拒绝非法文档；文本片段有 `TEXT_CLIP_KEYS` 白名单（`model.ts:1528-1540`），图片片段强制 `volume = 0`（`model.ts:1332`），音频片段拒绝视觉字段（`model.ts:1434-1440`）。
3. 预览播放引擎把 `TimelineNodeData` 投影为 `PlaybackEngineDocument`；`visualAt`/`textAt` 每帧返回静态 `transform`/`opacity`/`blendMode`（`playback-engine/document.ts:93-115`）。`timelineStructureKey` 剔除 `transform`/`opacity`/`blendMode`，键相同即走 `updateVisualDocument` 视觉快速路径，不重建源、不 seek、不重启音频（`document.ts:53-57`、`playback-engine.ts` 的 `setDocument`）。
4. 音频预览把片段投影为 `AudioFrameRef`，增益是「轨道线性音量 × 片段 dB 转增益」的标量；`audioTimelineKeyOf` 不含增益，`audioGainKeyOf` 只比较标量 gain/muted（`document.ts:63-80`）。排程器在非保持音高路径为每个解码缓冲块创建一个 GainNode，在保持音高路径为每个片段声部创建一个 GainNode；`prepare` 只在 gain/muted 变化时更新在途节点（`audio/audio-scheduler.ts:58,369,541,587`）。
5. 导出是独立 Canvas2D 路径：`drawVisualLayer` 使用静态 `transform`/`opacity`/`blendMode`；`imageTargetSize` 用静态 transform 计算图片离屏尺寸（`export/render.ts:379-399,576,607,652`）；`renderAudio` 每 5s 块为每片段创建一个 GainNode，`gain = track.volume × clipDbToGain(clip.volume)`，保持音高路径同样每片段每块一个节点（`export/render.ts:842,1041`）。
6. 检查器 `VisualFields` 的编辑值是完整 `{ transform, opacity, blendMode }`，没有属性路径；缩放以百分比显示，`VolumeSlider` 只提交标量 dB；播放/导出/预览手势期间视觉字段只读（`editor/inspector/VisualFields.tsx`、`editor/TimelineInspector.tsx`）。
7. 预览覆盖层与命中使用静态变换：`displayedTransformTargets(data,time)` / `selectedTransformTargets(data,selection)` 不解析动画；手势提交完整变换；`previewOverridesMatchDocument` 与静态文档比较（`editor/preview-edit/transform-targets.ts:22-31`、`editor/TimelineEditor.tsx:806,827,910,940,3487`）。
8. 时间线片段块 `ClipBlock` 渲染胶片条/海报/波形/音量线/时长徽标；音量线拖动提交标量 dB（`editor/TimelineTracks.tsx`、`editor/TimelineClipVolumeLine.tsx`）。
9. 操作层 `splitClip`/`trimClip`/`setClipRetime`/`detachClipAudio`/`setVisualClipProperties`/`setClipVolume` 均不感知动画（`operations.ts:837,889,972,1144,2560,2781`）。

## 业务规则

### 1. 数据模型与 schema v14

1. `TIMELINE_SCHEMA_VERSION = 14`；迁移链新增 v13→v14：把片段 `animations` 中关键帧的历史 `easing` 字段剥离（`id`/`time`/`value` 全部保留，打开后按线性求值），v12→v13 仅版本号升级不变；v5 及更早仍整包拒绝，v6→v12 既有迁移不变。自本文起，时间线 schema 版本条款以本文为权威，`specs/canvas/timeline/canvas-timeline-text-track.md` 中的 v12 现行表述同步改为引用本文。
2. 新增类型（建议随求值模块一起导出）：

   ```ts
   type TimelineKeyframe = { id: string; time: number; value: number };
   type TimelineAnimatableChannel =
     | "transform.positionX" | "transform.positionY"
     | "transform.scaleX" | "transform.scaleY"
     | "transform.rotate" | "opacity" | "volume";
   type TimelineClipAnimations = Partial<Record<TimelineAnimatableChannel, TimelineKeyframe[]>>;
   ```

3. 三类片段均可携带可选 `animations: TimelineClipAnimations`，序列化位置固定在片段对象末尾（现有字段之后）。允许的通道按片段类型白名单：
   - 视频片段：全部 7 个通道；
   - 图片片段：除 `volume` 外的 6 个通道（图片片段静态音量恒为 0，禁止音量动画）；
   - 音频片段：仅 `volume`；
   - 文本片段：除 `volume` 外的 6 个通道。
   出现白名单之外的通道即整包拒绝。
4. `time` 是相对片段起点的整数 tick（时间基 `TIMELINE_TICKS_PER_SECOND = 120000` 不变），范围 `[0, durationTicks]`；`durationTicks` 为源片段 `round((outTick - inTick) / rate)`、文本片段 `timelineTicks(duration)`。`time = 0` 与 `time = durationTicks` 都是合法边界。
5. 同一通道的关键帧按 `time` 严格升序且不得重复。`id` 非空并加入文档级 id 唯一集合（与 source/track/clip id 同一约束），由 `createTimelineId()` 生成。每通道 ≤ 256 个关键帧，每片段合计 ≤ 1024，超出按 `limits` 整包拒绝。
6. `value` 使用与静态字段相同的范围与归一化：positionX/Y 在 ±100000 像素内；scaleX/Y 在 `[0.01, 5]`；rotate 在 `(-180, 180]`（写入端按 `normalizeTimelineRotation` 归一）；opacity 在 `[0, 1]`；volume 为 dB `[-60, 20]`。越界、非有限数整包拒绝。
7. 段间插值固定为线性：`value = a.value + (b.value - a.value) × p`。关键帧不持久化任何插值/缓动字段；关键帧对象只允许 `id`、`time`、`value`，出现多余字段（含历史 `easing`）即整包拒绝。
8. 归一化：空通道数组与空 `animations` 对象不持久化；只写出至少含 1 个关键帧的通道。`timelineDataEquals`、保存 delta、剪贴板比较共用同一序列化，字段顺序固定为现有字段后追加 `animations`。
9. 静态属性仍是基础值：通道无关键帧时使用静态属性；通道有关键帧时该通道完全由关键帧求值，静态值仅在「通道最后一个关键帧被删除」时回写（规则 3.4）。同一通道不得同时存在两套权威值。
10. 动画不改变 `start`、`in/out`、`retime`、源时间映射、片段时长或轨道顺序；关键帧只是片段局部时间轴上的附加数据。

### 2. 求值语义

1. 求值只有一个共享入口（建议新建 `web/src/features/canvas/timeline/animation.ts`）：`evaluateClipChannel(clip, channel, localTick): number | undefined`，返回 undefined 表示该通道没有关键帧。预览、音频排程、导出、覆盖层与检查器不得各自实现插值。
2. 局部时间：`localTick = 播放头 tick - 片段 start tick`，求值时钳制到 `[0, durationTicks]`；片段外保持端点值。
3. 相邻关键帧 a→b 的段内插值：`p = (t - a.time) / (b.time - a.time)`，`value = a.value + (b.value - a.value) × p`（线性）。自动键/拆分/裁剪新插入的边界关键帧同样线性。
4. 旋转通道按最短弧插值：`delta = ((b.value - a.value + 180) mod 360) - 180`，结果按 `normalizeTimelineRotation(a.value + delta × p)` 归一；不累计圈数。
5. 音量通道求值为 dB；实际增益 = 轨道线性音量 × `clipDbToGain(dB)`，静音仍在最后一级生效。预览排程与导出必须调用同一 dB→增益入口。
6. 求值是纯函数，不读取 React 状态、不依赖播放头以外的上下文；同一片段、同一局部 tick 在预览与导出中得到同一数值。

### 3. 检查器与自动键

1. 可动画字段（位置 X/Y、缩放 X/Y、旋转、不透明度、片段音量）在字段行末显示关键帧开关；不可动画字段不显示。开关状态三态：
   - 通道无关键帧：空心；点击创建第一个关键帧（值取当前字段值，播放头须在片段 `[start, end)` 内，否则禁用并提示）；
   - 通道有关键帧且播放头处存在关键帧：实心；点击删除该关键帧；
   - 通道有关键帧但播放头处没有关键帧：半实心；点击在播放头创建关键帧（值取当前求值）。
2. 字段值显示：通道有关键帧时显示播放头处求值（播放头在片段外时按端点钳制显示）；无关键帧时显示静态属性。暂停 seek 后显示值必须随播放头更新。
3. 编辑规则（auto-key）：通道无关键帧时，字段编辑写静态属性（现有行为）；通道有关键帧且播放头在片段内时，字段编辑在播放头 tick 创建或更新关键帧，不写静态属性；通道有关键帧但播放头在片段外时，字段编辑禁用并说明原因。该策略与 OpenCut 一致。
4. 删除通道最后一个关键帧时，把该关键帧的值回写到静态属性并移除通道，避免画面跳变；撤销恢复键与静态值。
5. 插值固定为线性，字段行只提供关键帧开关，不提供缓动或任何插值编辑入口；检查器与时间线均不得出现插值控件。
6. 一次键入提交、滑杆释放或开关点击恒为一个历史步骤；连续拖动预览不写历史，释放时提交一次。播放/导出/预览手势期间的只读门控沿用现有 `TimelineVisualEditingState` 语义，关键帧控件同样禁用。
7. 显示换算沿用字段现有口径：缩放百分比（100 = 1）、位置像素、旋转角度、不透明度百分比、音量 dB；关键帧的编辑输入与静态字段共用同一换算。
8. 缩放 X/Y 的等比联动、字段内重置等现有行为保留：联动编辑若两轴都已动画，则两轴各自在播放头 upsert；重置是一个历史步骤。
9. 可访问性：关键帧开关是带可访问名称的按钮，`aria-pressed` 反映「播放头处是否存在关键帧」；中英文文案键集合一致。

### 4. 时间线关键帧标记

1. 选中片段在片段块垂直中线显示聚合关键帧标记：按所有通道 `time` 的去重并集渲染菱形标记，位置由既有 tick→像素映射计算；多选时每个选中片段各自显示。未选中片段不显示标记，避免遮挡胶片条/波形。
2. 点击标记：播放头精确 seek 到该 tick 并选中片段；该定位属于 tick 域，不按项目帧率量化（见 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 3.1），否则关键帧 tick 不在帧网格上时播放头会落在相邻帧，检查器无法显示播放头处的关键帧。点击后标记以时间线强调色 `--timeline-accent`（`#00c1cd`，明暗主题一致）显示，选中色保持到点击另一标记、片段取消选中或该 tick 关键帧被删除；焦点移到检查器等其它控件不取消选中色。不触发片段拖动或框选。
3. 水平拖动标记：把该 tick 上所有通道的关键帧移动到目标 tick，钳制到 `[0, durationTicks]`；目标 tick 已有同通道关键帧时以被拖动的值覆盖。拖动期间显示瞬态位置与时间提示，松手提交一个历史步骤；垂直拖动不改变值。
4. 右键标记：上下文菜单只提供「删除关键帧」（删除该 tick 全部通道的关键帧），删除后按规则 3.4 回写静态值；不提供缓动子菜单或任何插值入口。
5. 键盘：选中标记后 Delete/Backspace 删除该 tick 的关键帧并清除标记选择；没有标记选择时保持现有片段删除行为，不得误删片段。
6. 标记层覆盖片段全高且 `pointer-events-none`，只拦截 10px 菱形命中区；不改变片段主体拖动、左右裁剪手柄、框选、吸附与多选行为。音频片段的中线位于名称条下沿，音量线在较大增益时可能与标记交叠；标记固定在中线，不随音量值或片段类型上下移动。
7. `volume` 通道有关键帧时，音频/视频片段的音量线改为绘制自动化折线（按可见范围采样求值），且不再响应拖动；音量编辑走检查器与标记。无关键帧时保持现有可拖动的标量音量线。轨道音量线/轨道静音不参与关键帧。
8. 文本片段不显示音量线；文本、音频、视频片段块都支持标记。

### 5. 预览

1. `visualAt(time)`/`textAt(time)` 构造引用时，把时间换算为片段局部 tick 并求值各通道，输出解析后的 `transform` 与 `opacity`；无关键帧通道使用静态值。源时间、可见性、图层顺序、采样尺寸与文本布局逻辑不变。
2. `timelineStructureKey` 排除 `animations`：关键帧编辑走引擎视觉快速路径，不重建源、不 seek、不重启音频。快速路径必须检测音量自动化变化：`audioGainKeyOf` 纳入 `volume` 通道内容，键变化时执行音频刷新；只改可视通道时不得重启音频。
3. 预览覆盖层与命中测试（`displayedTransformTargets`、`selectedTransformTargets`、`preview-edit/targets.ts`）接收播放头时间并按求值结果生成目标；覆盖框、缩放手柄、旋转手柄与命中区域跟随动画。选中但当前帧不可见的片段仍按端点钳制值显示。
4. 预览手势提交按属性拆分：手势修改到的每个属性，若对应通道有关键帧，则在播放头 upsert 关键帧；否则写静态属性。手势只在命中片段时发生，播放头必然位于片段内，不得在片段外产生关键帧。
5. `previewOverridesMatchDocument` 与「播放头处的求值结果」比较，不得再与静态值比较；否则动画片段的瞬态覆盖会被错误保留或误清除。
6. 音频预览：`AudioFrameRef` 增加 volume 关键帧数据（与片段起点/时长信息配合）；排程器在创建每个缓冲块或音高声部的 GainNode 时，按固定 `TIMELINE_GAIN_AUTOMATION_SAMPLE_HZ = 60` 对当前窗口采样音量自动化，使用 `setValueAtTime` + `linearRampToValueAtTime`（或等价曲线）覆盖窗口，窗口边界连续。无关键帧时保持现有标量增益路径。
7. 音量自动化变化（含快速路径下的编辑、撤销重做）只更新或重建受影响片段在途节点的增益自动化，不整体重启其他音频；时间/源映射变化仍按 `audioTimelineKeyOf` 重建排程。
8. 逐帧动画由引擎在渲染时求值，不使用 React 状态驱动；播放中检查器保持只读，暂停后按播放头显示求值。

### 6. 导出

1. 视频/图片逐帧求值 `transform`/`opacity` 后调用 `drawVisualLayer`；文本片段同样逐帧求值。混合模式、颜色、文本布局缓存与逐帧背景重置不变。
2. 图片离屏目标尺寸按片段内 `transform.scaleX`/`scaleY` 关键帧的最大值（无关键帧时取静态值）计算，避免动画放大时被静态尺寸裁剪；无缩放动画时结果与现有路径一致。
3. 音频导出的每个 5s 块为每片段设置 GainNode；`volume` 通道有关键帧时按 60 Hz（`TIMELINE_GAIN_AUTOMATION_SAMPLE_HZ`）采样 dB、转换为增益，并用 `setValueCurveAtTime` 或等价 ramp 覆盖块内窗口，块边界连续。保持音高（Signalsmith）路径在每片段声部节点上应用同一自动化。
4. 预览与导出必须共用同一求值函数与采样频率；不得出现预览动画而导出静态、或采样率不同的双口径。
5. 无关键帧或单关键帧通道输出常量增益，不引入额外调度；导出时长、分辨率、码率、混音节点数量级与上传流程不变。

### 7. 片段操作语义

1. 拆分（在片段局部 tick L 处）：对每个存在关键帧的通道，左段保留 `time < L` 的关键帧，右段保留 `time > L` 的关键帧并平移 `-L`；两段都在切点补边界关键帧——左段 `time = L`（等于左段时长）、右段 `time = 0`，值均为原通道在 L 处的求值。边界关键帧与右段关键帧一律生成新 id；左段内部关键帧保留原 id。这样即使通道关键帧全部位于切点一侧，两段也不会回退到静态值。
2. 裁剪：从左侧裁掉时间线 Δ tick 时，丢弃 `time < Δ` 的关键帧，其余平移 `-Δ`，并保证 `time = 0` 处有值等于原 Δ 处求值的边界关键帧；从右侧裁剪到新时长 D 时，丢弃 `time > D` 的关键帧，并保证 `time = D` 处有值等于原 D 处求值的边界关键帧。若保留/平移后端点恰好已有该 tick 的关键帧，则以该关键帧作为边界、不重复新增；否则补一个边界关键帧。无关键帧的通道不处理。该规则与现有主轨 ripple、覆盖轨、文本、音频裁剪规则叠加，不改变裁剪本身的时长与位置语义。
3. 变速（rate r0→r1）：所有关键帧 `time` 按 `r0 / r1` 缩放并四舍五入到整数 tick，钳制到新 `durationTicks`；同通道缩放后撞点时保留原 `time` 较晚的关键帧，再保证严格升序。值不缩放。该语义与 OpenCut「变速不缩放、只钳制」不同，作为本项目决策（待确认 4）。
4. 原声分离：新音频片段复制视觉片段的 `volume` 通道，关键帧时间不变、id 全部重新生成；其他通道不复制。视觉片段保留自身动画（`sourceAudioEnabled: false` 期间音量通道失活但数据保留，恢复原声后继续生效）。
5. 删除片段/轨道时动画随之删除，不产生孤儿数据；跨轨移动只改 `start`，动画不改写。
6. 撤销/重做、保存/重新加载、节点复制粘贴与时间线数据比较都保留动画；除本规则与规则 7.1/7.2 明确定义的拆分/裁剪外，任何写入路径不得静默丢弃或重写关键帧。

### 8. 限制与性能

1. 关键帧上限在解析与写入两端强制：每通道 ≤ 256、每片段 ≤ 1024。
2. 通道求值使用按 `time` 的二分查找，复杂度 O(log n)；每帧只对可见片段求值，不预计算整段采样表。
3. 时间线标记只为选中片段生成并去重；不为全部片段渲染。
4. 音量自动化按窗口采样（预览按解码缓冲窗口、导出按 5s 块，均 60 Hz），不生成整段大数组；采样数组随节点释放。
5. 动画求值只产生数值，不每帧创建持久对象或缓存；400 片段的既有预览预算不因少量关键帧被突破。

## 技术影响

| 区域 | 文件 | 变更概要 |
| --- | --- | --- |
| 模型/解析 | `web/src/features/canvas/timeline/model.ts` | schema v14 与 v13→v14 迁移（剥离关键帧 `easing`）；`TimelineKeyframe`/`TimelineClipAnimations` 类型；三类片段 `animations` 白名单校验、范围/升序/上限/id 唯一；文本 `TEXT_CLIP_KEYS` 增加 `animations` |
| 求值 | `web/src/features/canvas/timeline/animation.ts`（新建） | 通道类型、线性插值、`evaluateClipChannel`、旋转最短弧、dB 求值；唯一求值实现 |
| 操作/历史 | `web/src/features/canvas/timeline/operations.ts` | 关键帧增删改与聚合拖动；`splitClip`/`trimClip`/`setClipRetime`/`detachClipAudio` 的关键帧规则；静态值回写 |
| 播放引擎 | `playback-engine/document.ts`、`playback-engine/types.ts`、`playback-engine.ts` | 逐帧求值 transform/opacity；结构指纹排除动画；`AudioFrameRef` 携带 volume 关键帧；快速路径检测音频自动化变化 |
| 音频排程 | `audio/audio-scheduler.ts`、`audio/types.ts` | 60 Hz 音量自动化采样与 GainNode ramp/curve；按片段更新在途自动化；无动画路径不变 |
| 预览编辑 | `editor/preview-edit/transform-targets.ts`、`editor/preview-edit/targets.ts`、`editor/preview-descriptor.ts`、`editor/TimelineEditor.tsx` | 目标/覆盖/覆盖层按播放头求值；手势按属性提交；陈旧覆盖比较改为求值比较 |
| 检查器 | `editor/inspector/VisualFields.tsx`、`editor/TimelineInspector.tsx`、`editor/TimelineEditor.tsx` | 字段级关键帧开关/三态；播放头求值显示；auto-key 提交路径与只读门控 |
| 时间线 | `editor/TimelineTracks.tsx`、`editor/TimelineClipVolumeLine.tsx` | 聚合关键帧标记（点击/拖动/右键/键盘）；音量自动化折线与只读切换 |
| 导出 | `export/render.ts`、`export/plan.ts` | 逐帧求值绘制；图片离屏最大缩放；分块音量自动化（含保持音高路径） |
| i18n | `web/src/lib/i18n/zh-CN.json`、`en-US.json` | 关键帧开关/右键菜单/提示文案；中英键一致 |
| 测试 | 模型、求值、operations、playback document、audio scheduler、preview targets、export、TimelineInspector、TimelineTracks、i18n | 解析拒绝（含多余插值字段）、线性端点与中点、旋转最短弧、拆分/裁剪/变速、预览/导出对照、自动化包络 |

不影响：服务端 API/数据库/存储、媒体 Worker 的解码与位图所有权、时间线节点契约与轨道顺序、帧率/时间基、导出规格与上传流程、混合模式与文本样式渲染。

## 异常与边界

1. 非法关键帧（越界值、重复/乱序 time、重复 id、超上限、非整数 tick、未知通道、白名单外片段类型）一律整包拒绝；不得静默钳制、丢弃或把非法值当作静态值。
2. 图片片段带 `volume` 通道、音频片段带视觉通道、文本片段带 `volume` 通道：整包拒绝，与现有静态字段拒绝规则一致。
3. 删除通道最后一个关键帧：静态属性回写为该值，画面不跳变；撤销恢复完整状态。
4. 播放头在片段外编辑已动画通道：编辑禁用；不得把关键帧钳制到端点产生非用户意图的值。
5. 拆分/裁剪边界：两端值连续（切点处求值一致）；不得因通道关键帧都在一侧而回退到静态值。
6. 变速后关键帧撞点/越界：按规则 7.3 收敛，不得出现重复 time。
7. 音量自动化在解码块/导出块交界：增益连续，不得出现阶跃、爆音或块边界重复应用。
8. 静音、轨道静音与轨道音量叠加：静音完全静音；轨道音量是线性乘数，不参与 dB 动画；`volume` 动画不改变这些既有语义。
9. 快速路径下只改音量关键帧：可视快速更新 + 受影响片段音频自动化刷新，不重建源、不整体重启音频。
10. 无关键帧片段/通道：预览、导出、检查器、音量线与现有行为逐字段等价（回归基线）。
11. 隐藏轨、轨道顺序、命中/选择资格不因动画改变；`opacity = 0` 或移出画面的动画片段仍按现有规则可见/可命中。
12. 旋转动画跨越 ±180°：按最短弧；值不累计，不产生多圈。
13. 关键帧 id 与 source/track/clip id 冲突：整包拒绝（文档级唯一）。
14. v13 文档（含历史 `easing`）打开后迁移为 v14，关键帧保留；v12 及更早文档链式迁移为 v14；不得把迁移失败伪装成空时间线或素材缺失。

## 验收标准

1. **模型**：v14 合法 `animations` 可解析且重新序列化稳定；v13 文档（含 `easing`）迁移后可打开且关键帧保留；v12 文档迁移后可打开（无动画）；v5 及更早拒绝；三类片段的通道白名单、范围、升序、上限、id 唯一、图片/音频/文本的非法通道均有拒绝用例。
2. **求值**：线性插值的端点与中点数值符合定义；片段外端点保持；带 `easing` 或其他多余字段的关键帧文档整包拒绝；旋转 170°→-170° 经 ±180° 走最短弧；dB 音量求值与增益换算正确；单关键帧通道为常量。
3. **操作**：关键帧增删改、聚合标记拖动各产生一个历史步骤；删除最后关键帧回写静态值；拆分/左右裁剪/变速/原声分离的快照测试通过，边界值连续；撤销重做与保存重载保留动画。
4. **检查器**：关键帧开关三态与播放头内外禁用正确；auto-key 在已动画通道写键、未动画通道写静态值；暂停 seek 后字段显示播放头求值；缩放百分比/音量 dB 换算正确；中英文与键盘/读屏可用。
5. **时间线**：选中片段标记显示与聚合正确；点击 seek（tick 域精确到关键帧）、选中色保持、拖动重定时、右键删除、选中标记后 Delete 均生效；不干扰片段拖动/裁剪/框选；音量线在动画时显示自动化折线且不可拖动。
6. **预览**：关键帧变换/不透明度在预览中逐帧生效，暂停 seek 到中间值正确；覆盖框与手柄跟随动画；手势提交写入关键帧而非静态值；只改动画不重启音频；音量自动化预览与导出包络一致（容差内）。
7. **导出**：同 tick 的导出帧与预览在变换/不透明度/文本上一致；图片放大动画不被静态尺寸裁剪；音量自动化在普通与保持音高两条路径都生效、块边界连续。
8. **回归与性能**：无动画项目的全部现有时间线/预览/导出测试通过；静态路径无额外调度；400 片段加代表性动画在现有预算内可播放/拖动，无每帧资源泄漏。
9. **检查**：`tsc --noEmit`、相关 Vitest（web 目录单独串行执行）与 ESLint 通过；真实浏览器走查明暗主题、视频/图片/文本/音频片段与预览/导出对照。

## 已确认决策（2026-12-11 用户「按推荐确认」；同日修订决策 2）

1. **属性范围**：transform（位置/缩放/旋转）+ 不透明度 + 片段音量；不含文本样式、盒尺寸、混合模式与轨道/主音量。
2. **插值模型**：所有通道统一线性插值 + 旋转最短弧；不提供缓动预设或任何插值编辑入口，平滑运动通过增加关键帧实现；不做贝塞尔手柄与曲线编辑器。
3. **时间线呈现**：选中片段的聚合关键帧标记；不做逐属性关键帧车道。
4. **变速语义**：关键帧时间随速率等比缩放（`r0 / r1`）；OpenCut 的仅钳制语义不采用。
5. **音量自动化编辑**：检查器滑杆/开关自动写入关键帧，音量线只读展示曲线；不做曲线直接拖点。
6. **自动键策略**：仅当通道已有关键帧且播放头在片段内时写入关键帧（与 OpenCut 一致）。
7. **上限**：每通道 256、每片段 1024。
8. **schema**：升至 v14；v13→v14 剥离关键帧历史 `easing`（保留关键帧），v12→v13 仅版本号迁移。

## 与现有 Spec 的关系

- `specs/canvas/timeline/canvas-timeline-text-track.md` 规则 1 定义现行 schema v12 与文本片段/文本轨契约；本文规则 1.1 将版本条款更新为 v14 并补充文本片段 `animations` 白名单，文本轨其他规则不变。
- `specs/canvas/timeline/canvas-timeline-frame-rate.md` 定义时间基（120000 tick/s）、帧量化与最短帧；本文只在其上增加片段局部 tick 的关键帧，不改变时间基与量化规则。
- `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1–4 定义 `retime`、时长派生、裁剪/分割公式与音频映射；本文规则 7.3 补充变速时关键帧时间的缩放语义，其余引用不变。
- `specs/canvas/timeline/canvas-timeline-preview-editing.md` 定义静态 transform/opacity、合成几何、预览手势与覆盖层边界；本文规则 5.3–5.5 补充按播放头求值与按属性提交，不复制其几何与命中规则。
- `specs/canvas/timeline/canvas-timeline-inspector-opencut-alignment.md` 定义检查器页签与字段结构；本文在可动画字段上增加关键帧控件与求值显示，页签结构不变。
- `specs/canvas/timeline/canvas-timeline-blend-mode.md` 明确混合模式不可动画；本文承接其非目标中的关键帧能力，混合模式仍保持静态。
- `specs/canvas/timeline/canvas-timeline-audio-time-precision.md` 的音频 tick 域与裁剪 delta 规则继续有效；本文只增加音量自动化采样（规则 5.6、6.3）。
- `specs/canvas/timeline/timeline-audio-separation.md` 定义原声分离；本文规则 7.4 增加音量动画的复制语义。

## 当前状态

- 2026-12-11 起草：完成 OpenCut classic `cf5e79e` 关键帧链路的静态核实（数据模型、求值、自动键、分割/时长、时间线标记、音量自动化采样），并盘点本项目模型/解析、播放引擎、音频排程、预览覆盖层、检查器、时间线片段块、操作层与导出路径；确认当前 schema v12、快照/结构指纹与音频增益更新机制的关键约束。
- 2026-12-11 用户回复「按推荐确认」，确认原待确认事项 1–8 并转为「已确认决策」；本文状态设为「已确认」，开始实现。
- 2026-12-11 实现完成（工作区未提交）：schema v14（v13→v14 剥离关键帧历史 `easing`，v12→v13 仅版本迁移）、共享求值 `timeline/animation.ts`、操作层关键帧增删改/聚合拖动/最后键回写静态值、播放引擎逐帧求值与 60Hz 音量自动化、预览覆盖层/手势按播放头求值、检查器关键帧开关与 auto-key、时间线聚合标记（点击/拖动/右键菜单/Delete）与只读音量曲线、导出逐帧变换/不透明度/图片动画缩放下界与普通/保持音高两路音量自动化。
- 验证证据（2026-12-11，串行执行）：`npx tsc --noEmit` 通过；全量时间线 Vitest（`web` 内 `--maxWorkers=1`）84 个文件 / 1200 个用例通过；全部变更文件 ESLint 通过。新增/更新用例覆盖验收 1–7：v13 解析/迁移与拒绝矩阵、五档缓动与最短弧、操作历史与裁剪/变速/分离语义、检查器三态与 auto-key、标记交互与音量曲线、预览目标求值、导出逐帧视频变换/不透明度、图片按动画最大缩放解码（4000×3000→2880×2160）及普通/保持音高音量自动化。
- 浏览器走查（2026-12-11，端口 3000 开发服务器，合成事件驱动，走查后撤销全部编辑）：视频片段 positionX 关键帧与 auto-key 标记、中间值 201.32 与线性插值一致、2.5s 预览画面右移；标记点击 seek、拖动改时、右键缓动菜单、Delete 删除与撤销恢复；音频片段播放头在片段外时音量关键帧开关禁用、片段内写入两个键后出现只读音量曲线；文本片段旋转关键帧使预览文本旋转约 45°。走查结束后时间线文档恢复原状（撤销栈清空）。
- 2026-12-11 用户确认标记位置修订：规则 4.1/4.6 由「片段块底部」改为「片段块垂直中线」；标记条带覆盖片段全高、拖动时间提示跟随中线，音频片段中线位于名称条下沿且标记不随音量值移动。实现与测试已同步：全量时间线 Vitest 84 文件 / 1201 用例通过，`tsc --noEmit` 与 ESLint 通过；浏览器实测视频（64px）、文本（25px）、音频（50px）片段标记中心与片段垂直中心偏差均为 0px，拖动时间提示位于标记上方 16px。
- 2026-12-11 用户确认插值修订：只保留线性插值，移除检查器字段行、音量行与时间线标记右键菜单的全部缓动编辑入口；关键帧模型与解析不持久化 `easing`；schema 升至 v14，v13→v14 迁移剥离已保存文档中的历史 `easing`（关键帧保留，打开后按线性求值），v14 文档携带 `easing` 仍整包拒绝。此前涉及缓动的实现与走查记录以本条修订为准。
- 2026-12-11 修订后验证（串行执行）：`npx tsc --noEmit` 通过；时间线与 i18n 全量 Vitest（`web` 内 `--maxWorkers=1`）86 个文件 / 1202 个用例通过（含 v13→v14 剥离 `easing` 迁移与 v14 多余字段拒绝用例）；全部变更文件 ESLint 通过；`npm run check:spec-links` 通过。浏览器走查（端口 3000，项目 `mtxij9lscl5m0a`）：此前因 v13 关键帧带 `easing` 而显示「时间线数据无效」的节点迁移后可正常打开，关键帧保留（聚合标记 00:01/00:04/00:05/00:07），同项目仅剩一个与本功能无关的 schemaVersion 4 旧节点无效；播放头 00:06:16 时位置 Y 显示 -248.22（线性公式 -248.215）、不透明度 31.64%（线性公式 31.639%）；检查器字段行与音量行只有关键帧开关、无缓动选择，标记右键菜单只有「删除关键帧」；走查未产生文档编辑（关闭后仍为「已保存」，节点数据保持 v13，待下次编辑保存时按 v14 写出）。
- 2026-12-11 用户报告修订：点击素材上的关键帧标记后时间线已跳转，但检查器不显示该处有关键帧。根因是标记定位复用了标尺 seek 的帧域量化：关键帧 tick 可不在项目帧网格上（标记拖动、变速与历史数据），播放头被量化到相邻帧后 `keyframe.time === clipLocalTick` 不成立。修复为关键帧标记通过 `onSeekKeyframe` 走 tick 域精确定位（其余 seek 与逐帧步进仍按帧量化），检查器与字段行无需特殊分支；同时标记新增持久选中色（`bg-primary`），点击后焦点移到检查器等控件仍保持，选择另一标记/片段取消选中/关键帧删除时更新。规则 4.2 与帧率 Spec 规则 3.1 已同步。验证证据（串行执行）：`npx tsc --noEmit` 通过；时间线与 i18n 全量 Vitest（`web` 内 `--maxWorkers=1`）86 个文件 / 1203 个用例通过（新增 1 个整编辑器回归用例与 2 个选中态用例）；变更文件 ESLint 通过；`npm run check:spec-links` 通过。浏览器走查（端口 3000，项目 `mtxij9lscl5m0a`，未产生文档编辑）：选中视频片段 `03656307-d63f-4baa-839c-28765fd151fa`，点击 left 108px（35.2px/s，约 3.068s，不在 30fps 帧网格上）的 00:04 标记后，检查器「位置 Y关键帧」`aria-pressed="true"`；该标记 `data-keyframe-selected="true"`、菱形为 `bg-primary`，焦点移到「关闭时间线编辑器」后选中态保持。
- 2026-12-11 用户复验「选中关键帧时素材上的关键帧仍未变色」：选中状态本身已生效，但深色主题 `--primary` 计算值为 `lab(90.952% …)` 近白色，与未选中的白色菱形仅差灰色阶，肉眼无法识别为颜色变化。选中色改为品牌强调色 `--brand-lime`（`#c7f43d`，明暗主题一致），规则 4.2 同步。验证证据：浏览器中选中标记计算背景为 `rgb(199, 244, 61)`、未选中为 `rgb(255, 255, 255)`，焦点移到检查器/关闭按钮后保持；`TimelineClipKeyframes` 9 个用例通过；`npx tsc --noEmit`、变更文件 ESLint、`npm run check:spec-links` 通过。
- 2026-12-11 用户指定颜色修订：关键帧选中色与预览吸附参考线统一改为截图中的青色 `#00c1cd`（新增 `--timeline-accent`，明暗主题一致），取代 `--brand-lime`；预览编辑 Spec 规则 10 同步。验证证据：浏览器中选中标记背景 `rgb(0, 193, 205)`、预览参考线描边 `rgb(0, 193, 205)`；全量时间线与 i18n Vitest 86 文件 / 1203 用例通过（含新增参考线颜色断言），`npx tsc --noEmit`、变更文件 ESLint、`npm run check:spec-links` 通过。
- 2026-12-11 用户确认验收并指示将状态改为「已实现」；实现已随提交 ac52465c 提交并推送。
- 尚未验证（保留记录）：真实导出文件与预览的逐帧对照（导出仅在渲染接线层用替身验证，未跑真实 MP4 产物）；400 片段加代表性动画的播放/拖动预算复测（验收 8 后半）；明暗两套主题的浏览器走查（验收 9 的明暗主题项）。上述项为后续补验记录，不影响用户已确认的状态。
