# Canvas Timeline Preview Editing（时间线预览直接编辑与视图控制）

状态：已实现（2026-12-06 起草；9 项待确认事项经用户逐项确认后，用户于 2026-12-06 明确设为「已确认」；实现完成、走查验收并提交推送后，用户于 2026-12-06 确认验收并设为「已实现」。用户已指示：不考虑工作量、授权重构、不向后兼容；实现前先按「与现有 Spec 的关系」修订现有 Spec 的冲突条款。2026-12-07 数据契约先后升为 v6、v7，随后升为 v8：现行 v8 只写 v8，v7/v6 链式迁移，v5 及更早整包拒绝；`retime`、v8 版本与迁移以 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1 为权威，时间基与 `fps` 以 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1 为权威。本文 v5 实现记录保留为历史，`blendMode` 契约以 `specs/canvas/timeline/canvas-timeline-blend-mode.md` 为权威。）

> 对齐基线：OpenCut classic `main@cf5e79e`（本地只读参考 `G:\Development\.tmp-opencut-research\opencut-classic`）。本 Spec 只采用其已核对的行为语义，不复制其数据结构或实现代码。OpenCut 的 `main` 重写分支不是参考对象。

## 目标

1. 把时间线预览从「只读合成监视器」升级为可直接编辑的第二工作面：暂停时用户可在预览中选中素材、调整位置、缩放、旋转与不透明度；预览内缩放/平移/全屏查看不属于文档编辑，播放中也可用。
2. 片段视觉变换是文档数据，不是预览视图状态；预览、检查器、撤销/重做、保存、剪贴板与导出必须使用同一份权威值。
3. 预览与导出使用同一套变换几何语义；WebGL2、Canvas2D 降级路径与导出结果不得出现相对构图差异。
4. 交互行为对齐 OpenCut classic：单击选中、拖移、角等比缩放、边单轴缩放、旋转手柄、画布中心/边缘吸附、Shift 临时关闭吸附、Escape 取消、单击空白取消选择；不引入 OpenCut 没有的额外编辑能力。按本项目决策，这些编辑交互仅在暂停时可用（OpenCut 允许播放中编辑），播放中预览只读。

## 范围

- 可视片段（视频/图片）的片段级视觉属性：位置、缩放、旋转、不透明度。
- 预览画布内的直接操作：命中测试、选择联动、拖移、缩放手柄、旋转手柄、吸附参考线、手势取消。
- 检查器中的数值编辑入口（位置/缩放/旋转/不透明度）。
- 预览视图控制：缩放、平移、Fit、全屏，以及传输条中的缩放/全屏入口。
- 视频源显示尺寸的持久化，以及预览/导出几何对源元数据的依赖。
- schema 版本升级、解析与校验、历史事务、预览/导出对照验收。
- 现有 Spec 中与本能力冲突的条款修订。

## 非目标

- 滤镜、调色、特效、关键帧/动画、转场、淡入淡出（片段级混合模式已由 `specs/canvas/timeline/canvas-timeline-blend-mode.md` 承接；片段变速已由 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 承接，本节不再将其列为非目标）。
- 蒙版（含羽化、描边、自由路径）、crop 裁剪。
- 文本/字幕片段与预览内文本编辑；OpenCut 的文本能力不纳入本 Spec。
- 通过负缩放表达翻转；可调 transform origin/anchor；3D 透视与斜切。
- 预览内对齐/分布/居中/重置变换/方向键微移；预览内框选或多选；元素级右键菜单。
- 预览快照保存/复制、工程背景色/模糊背景、网格/安全区参考线。
- 可编辑时间码、传输条逐帧按钮、音频电平表；这些属于传输条/音频能力，另行处理。
- 剧场模式、画中画、独立预览窗口；全屏仅指浏览器 Fullscreen API 作用于预览列。
- 触屏双指缩放、移动端布局改造。
- 服务端接口、数据库、对象存储、上传或导出规格（码率/分辨率档位）变更。
- v5 及更早文档的兼容或迁移（2026-12-07 起现行版本为 v8，v7 读取迁移、v6 链式迁移；用户明确不向后兼容）。

## 现状与已验证事实

1. 预览画布目前是只读表面：舞台与 `canvas` 没有 `onPointerDown/onClick/onWheel/onContextMenu/onDoubleClick` 处理器；只有导出进度遮罩与错误横幅（`web/src/features/canvas/timeline/editor/TimelineEditor.tsx:1802-1832`）。
2. 时间线文档没有片段级视觉变换：`TimelineVisualClip` 只有 `start`、`in/out`、`volume`、`muted`、`sourceAudioEnabled`；`TimelineVideoSource` 只有 `duration/hasAudio/channels`，没有显示宽高（`web/src/features/canvas/timeline/model.ts:56-118`）。文档 schema 当前为 v4，并保留 v3→v4 迁移（`model.ts:18-20`、`720-766`）。
3. 预览 descriptor 每层 `targetRect = containRect(descriptor.width/height, bitmap.width/height)`；`opacity` 固定 1、`alpha` 固定 false；descriptor 的 `width/height` 是预览画框 CSS 逻辑尺寸，不是文档合成尺寸（`web/src/features/canvas/timeline/editor/preview-descriptor.ts:23-49`、`web/src/features/canvas/timeline/compositor/types.ts:13-34`、`specs/canvas/timeline/timeline-media-engine-architecture.md` §6 第 6–8 条）。
4. WebGL2 以 `targetRect` 映射 axis-aligned viewport，Canvas2D 直接 `drawImage` 到 `targetRect`；两者都没有旋转/任意仿射变换（`web/src/features/canvas/timeline/compositor/backends/webgl2-viewport.ts`、`canvas2d-backend.ts:25-44`）。
5. 导出是独立渲染路径：图片按 `containRect` 绘制，视频走 `CanvasSink { fit: "contain" }`，没有片段位置/缩放/旋转/不透明度参数（`web/src/features/canvas/timeline/export/render.ts:333-515`）。导出计划只携带画布尺寸、分辨率档位与视/音频片段。
6. 视频显示尺寸由探测得到，但只保存在页面会话缓存，不进入 `TimelineVideoSource`；`specs/canvas/timeline/canvas-timeline-node.md` 10.15.5 第 2 条与 10.15.8 第 1 条明确禁止把会话尺寸写入持久化源字段，并要求时间线文档保持 `schemaVersion: 4`（`web/src/features/canvas/timeline/source-probe.ts:56-101`、`specs/canvas/timeline/canvas-timeline-node.md:1069`、`:1112`）。
7. 现有 Spec 把位移/缩放/不透明度、文本、裁剪等列为总非目标与 v1 边界（`specs/canvas/timeline/canvas-timeline-node.md:69`、`1922`、`1927`）；10.31 第 8 条明确预览缩放/平移/全屏留待第二阶段并需修订 10.8.5.1 与 10.15.4.2.7（该编号当前不存在，10.16 前言的取代说明也引用了它，属既有失效引用）。
8. OpenCut classic 的已验证行为：
   - 元素变换模型为 `Transform { scaleX, scaleY, position{x,y}, rotate }`；几何为源 contain 后乘 scale、以画布中心加 position 为元素中心、绕元素中心旋转；负 scale 被解释为 flip（`apps/web/src/rendering/index.ts:3-11`、`apps/web/src/services/renderer/compositor/frame-descriptor.ts:327-356`）。
   - 预览直接操作在 `apps/web/src/preview/`：单击选中（共享 selection）、拖移（阈值 0.5 画布像素）、四角等比缩放、左/右/底边单轴缩放（无顶边）、旋转手柄（90° 吸附、5° 容差）、画布中心/四边吸附（8 屏幕像素，Shift 关闭）、Escape 取消；手柄仅单选显示；预览内单击不做多选，多选需先在时间线建立。2026-12-11 文本修订后，文本片段按书写模式显示左右或上下盒尺寸手柄，图片/视频保持左右/底边缩放。
   - 视图控制：Ctrl/Cmd+滚轮缩放（围绕视口中心）、中键平移（仅 zoom>1）、Fit 与 25/50/75/100/150/200% 预设、面板级浏览器全屏；缩放相对 Fit 范围 0.25–16。
   - OpenCut 没有 crop、棋盘格、对齐/分布、方向键微移、预览内多选、元素级右键菜单、逐帧按钮或音频表；这些不作为对齐项。
9. 现有预览 backing 在产出路径按原始 DPR 分配，`previewBackingSize` 的 2×/2560/4 MP 预算尚未接入（`specs/canvas/timeline/canvas-timeline-node.md` 10.31.3 第 4 条，`:1745`）。预览缩放需要该预算作为硬上限。
10. 现有选中状态由 `TimelineEditor` 的 `selection: readonly TimelineClipRef[]` 维护（`TimelineEditor.tsx:177`）；检查器当前只编辑片段音量/静音与轨道属性（`web/src/features/canvas/timeline/editor/TimelineInspector.tsx:1-60`），尚无视觉变换字段。

## 业务规则

### 1. 数据模型与默认值

1. 每个可视片段（视频或图片）持久化视觉属性：
   - `transform.positionX`、`transform.positionY`：合成画布逻辑像素，相对合成画布中心；正方向为右/下。
   - `transform.scaleX`、`transform.scaleY`：在「源 contain 到合成画布后的基础矩形」上的乘数；默认 1。
   - `transform.rotate`：角度制，顺时针为正，绕元素中心旋转。
   - `opacity`：0–1，默认 1。
2. 音频片段没有视觉属性，且不得携带 `transform`/`opacity` 字段；视频轨上的视频片段即使原声静音/分离仍为可视片段，仍拥有视觉属性。
3. 新片段必须写入完整默认值：`{ positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotate: 0 }`、`opacity: 1`。解析器要求这些字段完整存在；缺失、非有限数或越界整包拒绝，不做兜底填充。序列化字段顺序固定：视频源按 `…, channels, width, height`，可视片段按 `…, sourceAudioEnabled?, transform, opacity`（v6 起其后追加 `blendMode`，完整顺序以 `specs/canvas/timeline/canvas-timeline-blend-mode.md` §1 为权威），`transform` 内按 `positionX, positionY, scaleX, scaleY, rotate`，以保证 `timelineDataEquals` 与保存 delta 稳定。
4. 取值范围：
   - `positionX/positionY` ∈ [-100000, 100000]；
   - `scaleX/scaleY` ∈ [0.01, 5]；负值非法（不做翻转）；
   - `rotate` 以 (-180, 180] 为规范区间；解析器只接受该区间，编辑提交时归一化；
   - `opacity` ∈ [0, 1]。
5. 变换原点固定为元素基础矩形中心；不提供可调 anchor/transform origin。
6. 不透明度只影响图层画面，不影响音频、播放时钟、命中测试或选择资格。
7. 视频源新增持久化显示宽高（`width/height`，由探测的 display 尺寸取整）。解析器要求视频源宽高为正整数；图片源沿用既有 `width/height`。两者共同构成「源显示尺寸」。
8. schema 现行版本为 v8：`TIMELINE_SCHEMA_VERSION = 8`；只写 v8，读取 v7 时无损迁移为 v8，读取 v6 时链式迁移为 v8，v5 及更早文档整包拒绝且不迁移。v8 的 `retime` 字段、版本校验与 v7→v8 迁移以 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1 为权威；时间基、`fps` 字段与 v6→v7 迁移以 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1 为权威。本文实现时曾为 v5，相关记录保留为历史。旧客户端/旧文档不在兼容范围。
9. 写片段路径的视觉属性来源：从源新建片段写默认值；分割后的两段都继承原片段的 `transform` 与 `opacity`（v6 起同时继承 `blendMode`，见 `specs/canvas/timeline/canvas-timeline-blend-mode.md` §3；`retime` 继承与分割取整见 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 4.3）；复制/粘贴保留载荷中的值；源音频分离只新增音频片段，视觉片段及其属性不变。
10. 画布剪贴板外层 `CANVAS_CLIPBOARD_VERSION` 保持 1；嵌套时间线载荷走同一 v8 解析/迁移入口，v7/v6 载荷链式迁移为 v8，v5 及更早整包拒绝；粘贴保留视觉属性与 `blendMode`，并保留 v8 `retime`（以 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1.8 为权威）。

### 2. 变换几何与合成顺序

1. 对每个可见可视层，先以源显示尺寸在合成画布内做既有 `contain`，得到基础矩形；该矩形中心与画布中心重合。
2. 在此基础上应用变换：
   - 元素显示尺寸 = 基础宽高 × `scaleX/scaleY`；
   - 元素中心 = 画布中心 + (`positionX`, `positionY`)；
   - 元素绕自身中心旋转 `rotate` 度。
3. 绘制顺序保持现有轨道顺序（底 → 顶）；隐藏视频轨继续排除；不因变换改变叠放层级。
4. 预览 descriptor 的 `targetRect` 必须由源显示尺寸计算，不得再由解码位图尺寸推导；位图只作为纹理内容绘入该矩形。这样命中测试、手柄与导出不依赖当前帧是否已解码。解码位图必须与源显示宽高同向（旋转元数据已应用）；若 Worker 返回编码方向，须在 Worker 内先归一化，不得把未旋转位图绘入按 display 尺寸计算的矩形。
5. `RenderDescriptor.width/height` 的既有坐标语义不变（预览画框逻辑尺寸）。预览在 descriptor 空间中的变换由 `spaceScale = descriptor.width / document.width` 换算：
   - `positionX/Y(space) = positionX/Y(document) × spaceScale`；
   - `scaleX/Y` 与 `rotate` 不变；
   - 导出使用 `spaceScale = plan.width / data.width`，同一纯函数计算。
6. compositor 每层新增已换算到 descriptor 空间的 `transform` 与 `opacity`。backend 必须以元素中心为原点应用「缩放 → 旋转 → 平移」，不得改变层叠顺序或画面外区域。
7. WebGL2 与 Canvas2D 必须使用同一几何语义；Canvas2D 的 descriptor→backing 映射必须按 `backing/descriptor` 比例，而不是假定 descriptor 等于 CSS 尺寸后只应用 DPR（预览缩放与 backing 预算接入后两者可能不同）。
8. 不透明度沿用既有预乘 alpha 契约：WebGL2 `vec4(texel.rgb * opacity, texel.a * opacity)` 与 `ONE, ONE_MINUS_SRC_ALPHA`；Canvas2D `globalAlpha`。不得对已预乘位图再次预乘；任一 `opacity < 1` 或位图含 alpha 时 backend 必须启用混合。
9. 全屏黑底、画布背景清屏、隐藏轨、音频事件投影、播放时钟与合成时长规则不变。
10. 帧解码尺寸按基础矩形乘以 `max(1, scaleX, scaleY)`（或变换后四边形的覆盖尺寸）选择，保持源宽高比，并受源分辨率与 backing 像素预算约束；图片预览的 `?w=` 档位同样按该采样宽度选择（不放大超过源宽）。手势期间保持当前解码尺寸与档位，不得因缩放连续变化反复切换或重建会话；提交后可在不 seek、不重启音频的前提下按新尺寸取帧或换档。预览单层纹理字节上限、混合场景动态容量与设备 `MAX_TEXTURE_SIZE` 约束以 `timeline-preview-texture-budget-cap.md` 为权威，本条只保留采样几何规则。

### 3. 预览选择与命中

1. 暂停时，可命中对象仅限「当前播放头时刻可见视频轨上正在显示的可视片段」；音频片段、隐藏轨、未覆盖当前时刻的片段不可命中。
2. 命中测试使用变换后的元素四边形（含旋转），自上而下（后绘制的层优先）；不读取像素 alpha，不做透明像素级判定。
3. 单击（未超过拖移阈值）：
   - 命中时选中绘制顺序最上的命中片段，选区写为单元素 `TimelineClipRef[]`（即使下方另有已选片段，也选中最上层命中片段）；
   - 单击空白清空选区。
4. 拖移起点（超过阈值）：若按下位置的命中集合包含当前已选中的片段，则以命中集合中绘制顺序最上的已选片段为主片段并拖移当前选区；否则以绘制顺序最上的命中片段为目标，先把选区改为该片段，再开始拖移；无命中时不进入拖移。
5. 预览内单击不响应 Shift/Ctrl/Meta 多选；多选只能在时间线建立。预览与时间线共用同一份选区状态，双向同步。
6. 选择轮廓与手柄是预览覆盖层，不进入 compositor descriptor、不参与导出。
7. 仅当选区恰好一个片段、且该片段当前可见并正在画面上显示时，显示选择轮廓与变换手柄；否则只显示已选片段的轮廓（若可见）或不显示任何手柄。
8. 多选拖移时，对「选区中手势开始时正在画面上显示的可视片段」全部应用同一文档空间位移；隐藏轨、未覆盖当前时刻的片段与音频片段不移动、不报错。吸附以被按下的主片段包围盒为准，其余片段应用吸附后的同一位移。
9. 预览直接编辑仅在暂停时可用：播放中预览为只读，不响应单击选择、拖移、缩放、旋转，不显示选择轮廓与变换手柄，检查器视觉字段禁用；暂停后恢复选择与编辑。播放中通过时间线建立的选区保留，暂停后按当前选区显示覆盖层。视图缩放/平移/全屏不受此限制（见第 7 节）。

### 4. 直接操作手势

1. 拖移：
   - 指针按下后任一轴位移超过 0.5 文档像素才进入拖移；阈值内抬起按单击处理；
   - 位移按 `pointerDelta / spaceScale` 换算为文档像素，四舍五入到 0.01 文档像素后写入瞬态变换（1600% 缩放下仍保持亚屏幕像素精度），结果钳制到位置范围；
   - 指针抬起提交一次历史步骤；Escape、`pointercancel`、窗口失焦或手势被生命周期事件中止时丢弃瞬态值并恢复手势前状态。
2. 手柄：
   - 四角手柄做等比缩放：以元素中心为不动点，缩放因子 = 当前指针到中心距离 / 手势开始时距离，同时乘到 `scaleX/scaleY`；
   - 图片/视频：左边/右边手柄只改 `scaleX`，底边手柄只改 `scaleY`，不提供顶边手柄；文本片段例外：横排只显示左/右手柄调 `boxWidth`，竖排只显示上/下手柄调 `boxHeight`，四角缩放与旋转不变，详见 [canvas-timeline-text-track.md](canvas-timeline-text-track.md)「文本盒尺寸手柄化与检查器精简修订（2026-12-11，已实现）」§3；
   - 边缩放以元素中心为不动点，取指针在元素本地轴上的投影除以半宽/半高；
   - 缩放结果钳制到 [0.01, 5]；`position` 在手柄缩放期间不变。
3. 旋转：
   - 旋转手柄位于元素上边中点沿本地「上」方向外移 24 屏幕像素处；
   - 以元素中心为不动点，角度增量 = 当前指针角 − 手势开始角，按最短角差归一化；新 `rotate` = 手势开始时的 `rotate` + 增量；
   - 未按 Shift 时吸附到 90° 的整数倍，容差 5°；按 Shift 关闭旋转吸附；
   - 提交时 `rotate` 归一化到 (-180, 180]。
4. 手柄与命中区使用固定屏幕像素尺寸，不随预览缩放改变；手柄位置随元素旋转与缩放。
5. 手势期间：
   - 只响应发起手势的指针；第二指针与多指输入忽略，不切换手势或目标；
   - 只更新瞬态预览变换，不逐帧提交文档、不逐帧写 React 文档状态、不新增历史步骤；手势期间不得开始播放或 seek，若外部导致帧更新，必须应用同一瞬态变换，不得回退到文档值或闪烁；
   - 禁用除 Escape 外的全局快捷键（保存、撤销、播放、删除等），并禁用传输条播放/时间定位、预览缩放/平移/全屏切换（或先取消手势），避免手势与文档或视图操作交叉；
   - 指针捕获丢失、窗口失焦、页面隐藏、编辑器关闭、文档替换或比例切换时取消手势，不提交；
   - 仅因播放头推进导致正在编辑的片段离开显示区间时不取消；几何按手势开始时的元素快照继续计算，覆盖层可隐藏，指针抬起仍提交一次历史；删除/隐藏片段或轨道等结构性变化才取消。
6. 指针抬起后一次提交；提交值必须与手势期间最后显示的吸附结果一致，不得出现松手跳变。手柄按下但未改变任何值时（如纯点击手柄）不产生历史步骤。

### 5. 吸附与参考线

1. 位置吸附目标只有合成画布的中心线与四条边线（左/右/上/下）；吸附对象为元素变换后四边形的轴对齐包围盒的边缘与中心线。阈值 8 屏幕像素，换算为文档像素后比较。
2. 缩放吸附使用同一组画布线；角手柄按等比缩放调整，边手柄按对应单轴缩放调整，使元素包围盒的对应边缘对齐画布线。缩放以元素中心为不动点，中心线不作为缩放吸附目标。
3. 旋转吸附为 90° 整数倍，容差 5°。
4. 命中吸附时显示 1px 参考线覆盖层；参考线只显示当前生效的轴线，不进入导出。
5. 按住 Shift 关闭位置、缩放与旋转吸附；松开 Shift 恢复。不做元素与元素之间的吸附、间距参考线或对齐分布。
6. 时间线的「吸附开关」不影响预览吸附；预览吸附默认常开（与 OpenCut classic 一致），仅 Shift 临时关闭。

### 6. 检查器数值编辑

1. 仅当选区恰好一个可视片段时，检查器显示位置 X/Y、缩放 X/Y、旋转、不透明度字段；多选或音频片段不显示视觉变换字段。播放中、导出中或预览手势期间这些字段与视频/音频「变速」字段解除禁用前的所有片段属性控件均禁用（只读显示），并按禁用原因显示对应说明；播放暂停、导出完成或手势结束后恢复编辑。只读提示统一为「片段属性只读」，变速页签与字段契约见 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 8。
2. 数值单位：位置为合成画布像素；缩放显示为整数百分比（100 表示文档倍数 1，步进 1%，显示范围 1–500%，如 125 表示 1.25 倍；手势产生的非整数百分比仅在显示时四舍五入，不改变文档值），文档按倍数 0.01–5 存储；旋转为度；不透明度为 0–100% 或 0–1（实现统一，文档按 0–1 存储）。
3. 输入合法值时可实时更新瞬态预览；Enter 或失焦提交一次历史步骤；Escape 恢复编辑前值。非法或越界输入不更新预览，失焦时恢复原值。
4. 检查器字段是键盘可达的等价编辑入口；手柄本身不要求键盘操作。文本框尺寸例外：文本盒宽/高不提供检查器数值字段，由预览手柄直接调整（见 [canvas-timeline-text-track.md](canvas-timeline-text-track.md)「文本盒尺寸手柄化与检查器精简修订（2026-12-11，已实现）」§2、§8 第 1 项）。
5. 数值提交与手势提交共用同一校验、归一化与历史事务语义。

### 7. 预览视图控制

1. Fit 是默认视图：沿用现有 `previewFrameRect` 的 contain 与居中。缩放以 Fit 为 100%，相对范围 25%–1600%；预设为 25/50/75/100/150/200%，Fit 单独显示为「Fit」；选择 Fit 恢复 100% 与平移居中。
2. 缩放围绕预览视口中心进行，不围绕鼠标指针；缩放前后视口中心对应的画布点不变，必要时同步调整平移；缩放后画布 CSS 矩形按 `fitRect × zoom` 计算，并受舞台裁剪。
3. Ctrl/Cmd + 滚轮缩放；普通滚轮在 zoom>1 时平移，zoom=1 时不做视图操作。滚轮事件必须 `preventDefault` 并阻止传播，不得触发 React Flow 画布的缩放/平移。
4. 中键拖拽在 zoom>1 时平移；使用指针捕获；平移夹取必须保证预览视口中心始终落在缩放后的画布矩形内，不能把画布完全拖出可见区域。
5. 全屏使用浏览器 Fullscreen API，作用于预览列容器（舞台 + 传输条）；工具栏按钮切换；Escape 由浏览器退出。不实现剧场模式、画中画或独立预览窗口。
6. 比例切换、文档替换或编辑器重新打开时，缩放重置为 Fit、平移回中；片段变换值不随比例切换自动改写。
7. 舞台尺寸变化、DPR 变化、进入/退出全屏时重新测量画框；保留当前 zoom 并夹取平移。backing 必须接入 `previewBackingSize` 的 DPR/长边/像素预算，不能按 CSS 尺寸无上限分配。
8. 传输条右格新增「缩放」菜单与「全屏」按钮；比例控件、静音、音量相对顺序不变，全屏位于右格末端。窄容器沿用 10.17.5：<560px 隐藏音量滑杆，<420px 隐藏总时长与比例箭头；缩放菜单可收为图标按钮或只显示百分比，缩放/全屏入口在窄容器仍可用且不横向溢出。传输条三段式与播放/时间中格不变。
9. 预览缩放/平移/全屏只改变视图，不写入文档、历史、持久化或导出；同一片段在不同 zoom 下的变换值不变；视图状态只属于当前编辑器挂载会话。它们不属于文档编辑，播放中仍可使用。
10. 预览覆盖层（选择框、手柄、参考线）与画布共用同一 CSS 矩形与 spaceScale；覆盖层不参与合成与导出。吸附参考线使用时间线强调色 `--timeline-accent`（`#00c1cd`，明暗主题一致）。

### 8. 播放、历史与生命周期

1. 直接操作与检查器提交都是本地草稿的一步历史；撤销/重做恢复变换与不透明度。手势期间不产生中间历史。
2. 视觉变换与不透明度编辑仅在暂停时可用；播放中不得进入变换手势或提交检查器视觉字段，播放开始后立即禁用编辑入口，暂停后恢复。
3. 变换/不透明度属于「非结构性文档变更」；编辑器/引擎必须提供只更新可视层的路径，不得对每次提交执行完整 `setDocument` 的源清空、seek 或音频重启；暂停状态下提交也不得改变播放头。
4. 编辑手势只在暂停时可用；播放开始、窗口失焦、页面隐藏、编辑器关闭、文档替换、比例切换、预览被卸载时取消手势且不提交。
5. 手势期间禁止保存/撤销/重做/删除/播放控制等全局快捷键；Escape 只取消手势。指针抬起后恢复快捷键。
6. 撤销/重做不改变当前选区；被删除片段从选区移除沿用既有选择规则。
7. 保存时只保存已提交文档；瞬态手势值不进入保存、剪贴板或导出。
8. 导出期间禁止进入变换手势、检查器视觉字段提交与视图缩放/平移；传输条已有的导出锁定规则不变。

### 9. 预览与导出一致性

1. 导出使用与预览相同的变换公式与同一纯函数；导出空间比例 `spaceScale = plan.width / data.width`，位置按比例换算，缩放/旋转/不透明度不变。
2. 导出图片与视频的基础矩形均由源显示尺寸 `contain` 到输出画布；视频 `CanvasSink` 必须产出与基础矩形等宽高比的画面（或从带 letterbox 的输出中取实际画面矩形），再按元素变换绘制，不得把带黑边的整幅输出画布当作元素矩形，也不得把整层铺满输出画布。图片解码与视频 sink 的输出分辨率按基础矩形乘以 `max(1, scaleX, scaleY)` 选择（保持基础矩形宽高比，受源分辨率与输出画布限制），再由绘制变换做非等比缩放；不得先按未变换 contain 尺寸解码再放大，也不得改变基础矩形宽高比。
3. 导出必须包含不透明度；隐藏轨继续排除；音频投影、码率、分辨率档位、时长与输出节点行为不变。
4. 预览覆盖层、参考线、选择框、手柄不得出现在导出帧中。
5. 1080p 与 720p 两个档位都必须满足同一相对构图；720p 的位置按 2/3 等比换算（以实际输出尺寸比例为准）。

### 10. 视频源显示尺寸

1. 视频源在加入时间线时必须取得并持久化显示宽高（应用旋转元数据与像素宽高比后的 display 尺寸，取整为正整数）。
2. 探测无法取得有效显示尺寸时，按源不可用拒绝加入并给出可本地化错误；不得以会话缓存或解码帧尺寸兜底写入文档。
3. 会话级显示尺寸缓存可以保留用于胶片等非权威优化，但不得再作为预览几何、命中测试或导出的尺寸来源。
4. 旧视频源没有持久化尺寸时按 schema v5 及更早文档处理：整包拒绝，不迁移。

## 技术影响

- `web/src/features/canvas/timeline/model.ts`
  - `TIMELINE_SCHEMA_VERSION` 升至 6，删除 v3→v4 迁移与可迁移版本常量（本文实现时为 v5，v6 增量见 `specs/canvas/timeline/canvas-timeline-blend-mode.md`；2026-12-07 帧率对齐后升至 v7，v6 读取迁移，见 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1）。
  - `TimelineVideoSource` 增加持久化 `width/height`；新增 `TimelineClipTransform` 与可视片段 `transform`、`opacity` 类型。
  - `parseTimelineData`/`parseSource`/`parseTrack` 增加完整字段校验、范围校验与旋转归一化；新增失败原因或复用现有 `sources`/`tracks`。
  - 新片段构造写默认值；分割两段继承原片段；复制/粘贴保留载荷值；源音频分离只新增音频片段、视觉片段属性不变；所有写片段路径与剪贴板测试覆盖。
- `web/src/features/canvas/timeline/source-probe.ts`、`operations.ts`
  - `ProbedVideoSource` 的显示宽高改为必需；`createTimelineSource` 写入 `TimelineVideoSource.width/height`。
  - 删除 10.15.8.1 中「禁止写入 TimelineVideoSource」的会话尺寸限制；会话缓存保留为优化。
  - 新增不可用错误码（如 `video-size`）与 i18n 文案；相关添加/素材箱/粘贴路径同步。
- `web/src/features/canvas/timeline/preview/preview-scheduler.ts`、`playback-engine/*`
  - `PreviewLayerTarget` 增加 `clipId/trackId`、变换快照、不透明度与源显示尺寸；`PreviewTarget` 仍按底→顶顺序。
  - `PlaybackEngine` 构建 layer 时从文档片段读取视觉属性；新增「仅可视层更新」入口：更新文档快照、重绘当前帧，不取消源 session、不重启音频、不改播放时钟。
  - 文档替换、隐藏、拖动与播放路径不得因视觉属性更新产生额外 seek 或缓存清除。
- `web/src/features/canvas/timeline/editor/preview-descriptor.ts`
  - `targetRect` 改由源显示尺寸计算；接收文档宽度或 spaceScale，把文档变换换算到 descriptor 空间；输出每层 `transform` 与 `opacity`；层仍携带 `clipId/trackId` 供上层命中/选中（compositor 可忽略）。
  - `sourceRect` 仍为完整位图；本期不引入源裁剪。
- `web/src/features/canvas/timeline/compositor/types.ts`、`backends/*`
  - `VideoLayer` 增加 descriptor 空间 `transform` 与既有效 `opacity`；`RenderDescriptor` 顶层字段不变。
  - WebGL2：图层绘制从 axis-aligned viewport 扩展为带平移/旋转/缩放的四边形（顶点/矩阵 uniform），保持预乘 alpha 与现有混合。
  - Canvas2D：descriptor→backing 统一比例映射；按元素中心应用 `translate/rotate/scale`；保持 `globalAlpha`。
  - compositor 去重缓存必须包含 transform/opacity；backing resize 后即使 descriptor 未变也要重绘当前帧。
- `web/src/features/canvas/timeline/preview/frame.ts`
  - 新增纯函数：Fit/zoom/pan 的画框几何、平移夹取、screen↔document 像素换算；`previewBackingSize` 接入生产路径。
  - 保留 `previewFrameRect`/`containRect` 的既有 contain 语义；视图缩放只影响画框 CSS 与 backing，不改变合成比例。
- 新增预览编辑模块（建议 `web/src/features/canvas/timeline/editor/preview-edit/`）
  - 纯函数：元素基础矩形、变换四边形、点命中、包围盒、吸附候选/参考线、手柄位置、缩放/旋转数学。
  - 状态机：idle →（拖移先进入 pending 阈值；手柄按下直接进入缩放/旋转）→ moving/scaling/rotating → commit/cancel；处理指针捕获、多指针忽略、Escape、pointercancel、生命周期取消。
  - React 覆盖层：选择轮廓、手柄、旋转手柄、参考线；固定屏幕尺寸；不进入 compositor。
- `web/src/features/canvas/timeline/editor/TimelineEditor.tsx`
  - 选区与预览双向联动；指针/滚轮/中键事件绑定到舞台与覆盖层；阻止 React Flow 手势；缩放/平移/全屏状态；传输条新增控件；导出期间锁定。
  - 手势使用瞬态变换 store（可复用现有 clip-volume-preview 模式），提交走 `draft.commitWithResult` 一步历史。
- `web/src/features/canvas/timeline/editor/TimelineInspector.tsx`
  - 单选可视片段时增加变换/不透明度字段；提交/取消语义与手势一致；沿用主题控件与既有历史入口。
- `web/src/features/canvas/timeline/export/plan.ts`、`render.ts`
  - 计划继续携带文档与片段；渲染按源显示尺寸 contain、按 spaceScale 换算位置、应用缩放/旋转/不透明度；图片与视频两条路径共用变换纯函数。
  - 导出像素预检、图片缓存键、视频 `CanvasSink` 配置需按新绘制路径复核：图片与视频按基础矩形乘以 `max(1, scaleX, scaleY)` 的采样尺寸解码（保持宽高比，受源分辨率限制），视频按基础矩形等宽高比输出（或裁出实际画面）后再应用变换；导出体积/码率不变。
- 测试
  - 模型：v8 解析、v7/v6 链式迁移、`retime`、字段缺失/越界/旋转归一化、视频源尺寸、v5 及更早拒绝、默认值写入。
  - 纯函数：contain+transform 公式、spaceScale、命中/包围盒、吸附、手柄、缩放/旋转、zoom/pan/夹取。
  - compositor：两种 backend 的 transform/opacity、descriptor→backing 映射、resize 重绘、去重键。
  - 引擎：暂停编辑提交的仅可视层更新不重启音频/不 seek；手势期间 `engine.document` 不增加，提交后仅一次。
  - 导出：1080p/720p 与预览同构、图片/视频、隐藏轨、不透明度；预览 WebGL2 与 Canvas2D 路径均对照。
  - 组件：选择联动、手柄显隐、Escape/取消、快捷键抑制、全屏、窄容器。
- 模块归属：全部在 `features/canvas/timeline` 内；不新增跨 feature 公共 API，不修改服务端。

## 异常与边界

1. 视频源显示尺寸不可得：拒绝加入（`video-size`），不写入文档；已存在的 v5 及更早文档整包拒绝。
2. 变换字段缺失/非有限数/越界/负缩放：解析失败；检查器与手势对输入先钳制再提交。
3. 旋转提交超出规范区间：归一化到 (-180, 180]；180 与 -180 视为同一朝向，规范值取 180。
4. 元素完全移出画布或缩放到极小：允许；画面被裁剪，不自动吸附回画布，不阻止导出。
5. 片段在当前播放头未显示、位于隐藏轨或为音频片段：不可命中、无手柄、不参与多选拖移；不报错。
6. 不透明度为 0：仍可被命中与选中（几何命中），但画面不可见；不自动禁用选择。
7. 暂停时当前帧尚未解码：命中、手柄与几何仍按源显示尺寸计算；预览可显示黑底/旧帧，不得等待解码才响应选择。
8. 手柄缩放触及最小/最大缩放：钳制并停止继续缩小/放大，不改变中心与另一轴。
9. 多选包含混合类型：仅可视且当前显示的片段接收位移；音频/隐藏/未显示片段保持原值。
10. 预览尺寸/DPR/全屏变化：重算画框与 spaceScale；手势取消，不提交；选择保留。
11. 比例切换：缩放回 Fit、平移回中；片段变换值保持文档像素语义，可能移出画布；不自动重排。
12. 页面隐藏、编辑器关闭、文档替换、导出开始：取消手势与指针捕获；不提交；导出期间禁用编辑。
13. 滚轮/中键事件：必须阻止 React Flow 与页面滚动；zoom=1 时普通滚轮不改变视图。
14. backing 预算：缩放后 backing 受 2× DPR、2560 长边、4 MP 限制；超出时降低采样分辨率，不改变相对几何、zoom 读数或导出。
15. 全屏与 React Flow：全屏元素进入浏览器顶层，不得复制画布或另建渲染实例；退出后恢复原舞台尺寸与控件。
16. 撤销/重做发生在手势期间：快捷键被抑制；手势结束后按正常历史恢复。
17. 保存/导出发生在手势期间：保存被抑制；导出入口在手势期间不可用（或先取消手势），不得导出瞬态值。
18. 视频 `displayWidth/displayHeight` 有旋转元数据：以探测返回的 display 尺寸为准，不以编码宽高为准。

## 验收标准

1. **模型与持久化**：v7/v6 文档打开时链式迁移为 v8，保存/重开后片段 `transform`、`opacity`、`blendMode` 与 `retime` 精确保留；同一源的两个片段互不影响；缺失/越界/负缩放字段被拒绝；v5 及更早文档被拒绝；新片段写入默认值。
2. **视频源尺寸**：新加入视频的 `TimelineVideoSource.width/height` 等于探测 display 尺寸；探测不到尺寸的源被拒绝且不产生文档；预览/命中/导出均不使用会话缓存作为尺寸来源。
3. **变换几何**：对已知 `position/scale/rotate`，预览画布上元素四边形的中心、尺寸与旋转角满足第 2 节公式；WebGL2 与 Canvas2D 两条路径的相对构图一致。
4. **拖移**：在 100%、200% 与 25% 缩放下，指针移动对应文档像素位移；超过阈值才移动；松手一次历史步骤；撤销恢复；Escape/pointercancel 恢复且不产生历史。
5. **缩放**：图片/视频四角等比、左右边单轴（`scaleX`）、底边单轴（`scaleY`），无顶边；中心不动；最小/最大钳制；旋转 45° 时手柄沿本地轴工作；松手值等于最后显示值。文本片段例外：横排仅左右调 `boxWidth`、竖排仅上下调 `boxHeight`，四角等比与旋转不变，详见 [canvas-timeline-text-track.md](canvas-timeline-text-track.md)「文本盒尺寸手柄化与检查器精简修订（2026-12-11，已实现）」§3、§7。
6. **旋转**：旋转手柄绕中心；90° 吸附在 ±5° 内生效；Shift 关闭吸附；提交值落在 (-180, 180]。
7. **吸附**：元素包围盒边缘/中心距画布对应线 8 屏幕像素内吸附并显示参考线；Shift 临时关闭；无元素间吸附。
8. **选择**：点击最上层可见层选中；点击空白清空；从已选片段开始拖动时拖移整个选区，从非选中片段开始拖动时先选中再拖移；与时间线选区双向同步；Shift/Ctrl 不追加多选；单选显示手柄，多选不显示角/边/旋转手柄；多选拖移只移动手势开始时正在显示的可视选中片段。
9. **不透明度**：0、0.5、1 三档在预览与导出中表现一致；不影响音频、播放头与命中。
10. **视图控制**：Fit、25/50/75/100/150/200% 预设、Ctrl/Cmd+滚轮围绕视口中心缩放、普通滚轮在 zoom>1 时平移、中键平移与夹取均符合第 7 节；滚轮/中键不移动 React Flow 画布；全屏进入/退出后画框与手柄位置正确。
11. **播放中只读、暂停编辑**：播放中预览不响应选择/拖移/缩放/旋转，不显示选择轮廓与手柄，检查器视觉字段禁用；暂停后可正常选择与编辑；编辑提交不改变播放头、不重启音频；手势期间 `engine.document` 不增加，提交后只增加一次。
12. **手势事务**：一次手势只产生一条历史；手势期间保存/撤销/播放快捷键被抑制；Escape 取消；瞬态值不进入保存/剪贴板/导出。
13. **导出一致性**：同一时刻、同一变换下，1080p 与 720p 导出的元素中心、尺寸占比与旋转角与预览一致（按输出像素换算后误差 ≤1 输出像素/≤0.5°）；图片与视频、WebGL2 与 Canvas2D 预览路径均覆盖；隐藏轨与音频行为不变。
14. **视图预算**：200% 及以上缩放与全屏下，backing 不超过 2560 长边/4 MP/2× DPR 预算；画面几何、缩放读数与导出不受 backing 降采样影响。
15. **回归**：既有时间线拖动/裁剪/多选/快捷键/播放/音频/导出/播放头帧缓存测试通过；预览舞台裁剪与传输条隔离保持 10.31 的验收结果；窄容器不溢出。
16. **可访问性**：检查器数值字段可用键盘完成位置/缩放/旋转/不透明度编辑并提交/取消；文本框宽/高不在此键盘等价范围内，由预览手柄调整；手柄具备可读的 `aria-label`（或等价可访问名称），不要求键盘拖拽。

## 与现有 Spec 的关系

1. 本 Spec 是「时间线预览直接编辑、片段视觉变换、预览视图控制及其数据契约」的唯一权威；时间基与 `fps` 字段由 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1 定义，`blendMode` 的字段与合成规则由 `specs/canvas/timeline/canvas-timeline-blend-mode.md` 单独定义，`retime`、v8 版本与迁移由 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1 定义，其他 Spec 只引用，不复制本文规则。
2. 确认后修订（只改现行规则；历史状态记录与已确认决策保留原文，加「被本 Spec 取代」说明）：
   - **数据契约与版本**：`specs/canvas/timeline/canvas-timeline-node.md` §2.1/§2.2（数据模型与解析不变量）、10.11.1 第 1/4 条、10.11.6 第 1/2/3 条、10.11.7 第 12 条、10.11.8 第 1/2/5 条、10.11.9 第 43 条、10.15.4.2 第 1 条、10.15.10 第 4 条、10.23.2 第 1 条、10.23.6 第 63 条、10.28.3 第 1 条、技术影响「数据与持久化」，以及 `specs/canvas/timeline/canvas-timeline-model-revision.md`「数据契约 v4 修订」第 1–3 条：文档版本先改为 v5、拒绝 v4 及更早、删除 v3→v4 迁移（2026-12-07 起升为 v6，拒绝 v5 及更早，见 `specs/canvas/timeline/canvas-timeline-blend-mode.md`；现行 v8 读取 v7/v6 链式迁移、v5 及更早拒绝，见 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1）；新增可视片段 `transform`/`opacity` 与视频源 `width/height` 字段契约；现行验收与说明中的「v3 文档可读/可迁移」表述同步改为 v5。音量 dB、主轨/覆盖轨、轨道数、时长与导出等非版本规则继续有效。
   - **视频显示尺寸**：`canvas-timeline-node.md` 10.15.1 第 4/5 条、10.15.5 第 1/2 条、10.15.8 第 1 条、10.15.9 第 54 条：显示尺寸由「仅会话缓存、禁止持久化」改为持久化源字段；会话缓存只保留为胶片等非权威优化。`specs/canvas/timeline/timeline-audio-separation.md` 中的 schema v4 / v3→v4 迁移表述同步改为 v5；其 dB 音量、分离/恢复与 `sourceAudioEnabled` 规则不变。
   - **预览视图、传输条与全屏**：`canvas-timeline-node.md` 10.8.5.1（删除「不新增全屏」）、10.16 第 2 条（删除「不新增全屏」）、10.17.1/10.17.5（右格增加缩放与全屏入口及窄容器策略）、10.31 前言与第 8 条（删除「不新增预览缩放/平移/全屏」；修正失效的 10.15.4.2.7 引用——相关现行条款为 10.15.6 第 7 条与 10.8.5.1，前者「不移动预设控件」部分已由 10.16/10.17 取代，全屏限制仍以 10.8.5.1 为准并在此修订）、10.31.1 第 5 条（移除「不新增预览控件或全屏入口」）、10.1 第 3 条、10.8.1 第 2 条、10.15.1 第 4 条、10.15.6 第 3 条、10.15.10 第 1/6 条及 10.8 设计取舍记录中的「预览全屏」非目标表述。10.15.4.1.2 的 backing 预算接入生产，10.15.4.1.5 的图片 `?w=` 档位改按基础矩形宽度乘以 `max(1, scaleX, scaleY)` 的采样宽度选择；`previewFrameRect` 的 contain 画框语义不变。
   - **片段视觉变换冲突**：总「非目标」中的「画中画/位移/缩放/不透明度」（`canvas-timeline-node.md:69`）、10.11.7 第 10 条「画中画/位移/缩放」、已确认决策第 5 条「不做位移/透明度」与第 10 条「画中画/位移」标注被本 Spec 取代；画中画、文本/字幕、裁剪/翻转/Ken Burns、转场等继续为非目标。变速已由 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 承接，不再列为非目标。
   - **传输条**：`canvas-timeline-node.md` 10.16.5、10.17.1 的右格控件组成按本 Spec 第 7 节扩展；三段式与中格不变。
   - **预览/导出绘制**：`canvas-timeline-node.md` §5.1、§6.4 与验收第 9 条中的「按 `contain` 绘制」改为「先按源显示尺寸 `contain` 得到基础矩形，再应用片段变换与 `opacity`」；10.31 的每层 contain 继续作为未变换基础矩形规则，变换后可超出画框并被裁剪；最终黑底、alpha、音频混合、码率、分辨率与时长不变。
   - `specs/canvas/timeline/timeline-media-engine-architecture.md` §6 第 6–8 条：descriptor→backing 映射由「按 DPR」改为「按 backing/descriptor 比例」；每层几何增加变换与不透明度；导出继续使用同一相对几何。§6.9 的视口归属与 §6.10 的预乘 alpha 继续有效。
3. 继续有效且不被本文改写：10.31 的舞台裁剪/画布绝对定位/传输条隔离；媒体引擎 §6.6 的 descriptor 坐标语义；播放头帧缓存与交互优先级（`timeline-proxy-era-simplification.md` 规则 3.4）；音频分离、导出分辨率档位与 derived 授权规则；服务端不透明 JSON 存储、文件引用台账与保存协议。
4. 本 Spec 不改变导出分辨率档位、码率、时长、服务端接口、数据库或存储。

## 已确认决策

2026-12-06 逐项确认，待确认事项已清零：

1. 范围边界：本 Spec 只做位置/缩放/旋转/不透明度与预览视图控制；混合模式、蒙版、文本/字幕、快照、背景色/模糊、时间码编辑另行 Spec。**已确认**。
2. 视频源显示尺寸改为必需持久化字段，探测失败即拒绝加入并提示错误。**已确认**。
3. 视觉变换与不透明度仅在暂停时可编辑；播放中预览完全只读——不响应选择/拖移/缩放/旋转，不显示选择轮廓与手柄，检查器视觉字段禁用；视图缩放/平移/全屏不属于编辑，播放中可用。**已确认**。
4. 多选拖移只作用于手势开始时正在显示的可视片段；隐藏轨、未显示片段、音频片段不移动。**已确认**。
5. 变换范围与归一化：位置 ±100000、缩放 0.01–5（2026-12-07 用户将上限由 1000 调整为 5，即 500%）、旋转 (-180, 180]、不透明度 0–1；负缩放非法（不做翻转）。**已确认**。
6. 传输条右格增加缩放菜单与全屏按钮，位于既有警告/比例之后、全屏在右格末端；窄容器策略沿用 10.17.5。**已确认**。
7. schema v5 直接拒绝 v4 及更早文档并删除 v3→v4 迁移。**已确认**（2026-12-07 起由 v7 取代：读取 v6 时迁移为 v7，v5 及更早拒绝，见 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1.6–1.9；现行 v8 读取 v7/v6 链式迁移，v5 及更早拒绝，见 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1。）。
8. 预览缩放相对 Fit 25%–1600%、预设 25/50/75/100/150/200%；全屏仅使用浏览器 Fullscreen API 并作用于预览列。**已确认**。
9. 数据契约归属：v7 的 `transform`/`opacity` 字段与解析契约写在本 Spec 第 1 节并作为唯一权威；`blendMode` 字段与合成规则由 `specs/canvas/timeline/canvas-timeline-blend-mode.md` 定义；`canvas-timeline-node.md` 10.11 与 `canvas-timeline-model-revision.md` 只引用、不复制。**已确认**。

待确认事项：无。2026-12-06 用户明确将 Spec 状态设为「已确认」，后于同日确认验收并设为「已实现」。

## 当前状态

- 2026-12-06 按用户指示起草：不考虑工作量、授权重构、不向后兼容。9 项待确认事项已于 2026-12-06 逐项确认（见「已确认决策」）；其中播放行为由原「播放中可编辑」改为「仅暂停时可编辑、播放中预览只读」，相关条款已同步。用户于 2026-12-06 明确将状态设为「已确认」。
- 本轮只新增本 Spec，未修改业务代码，未修改其他 Spec；上述「与现有 Spec 的关系」在确认后才执行。
- 已完成代码级事实核对：当前预览只读、文档无变换字段、schema v4、descriptor 以位图尺寸计算 contain、导出独立路径、视频显示尺寸仅会话缓存、backing 预算未接入生产；OpenCut classic 行为按 `cf5e79e` 源码核对。
- 已完成条款引用核对：10.31 第 8 条、10.31.3 第 4 条、10.15.5 第 2 条、10.15.6 第 7 条、10.15.8 第 1 条、10.15.9 第 54 条、10.16 前言、10.17.5 及 10.15.4.2.7 的失效引用均按原文核对。OpenCut 的 0.5 画布像素起拖阈值、10/18px 手柄与命中区、24 屏幕像素旋转手柄、8 屏幕像素吸附、90°/5° 旋转吸附、0.25–16 相对缩放与 25/50/75/100/150/200% 预设已按源码核对。
- 已自审补充：分割/复制/粘贴的视觉属性继承、剪贴板外层版本、帧解码尺寸、手势期间的传输条与视图操作禁用、播放头移出片段时的处理、导出视频 `CanvasSink` 的基础矩形语义。
- 2026-12-06 已按本 Spec 完成实现（工作区改动，未提交、未推送）：v5 契约与解析、预览编辑几何/手势/目标/覆盖层、检查器视觉字段、预览视图控制、WebGL2/Canvas2D 变换与不透明度、导出几何与帧解码尺寸。改动模块见最终交付报告。
- 检查结果（已验证）：`npx tsc --noEmit` 无错误；相关 ESLint 无输出；时间线 + 剪贴板测试 64 个文件 / 847 个用例全部通过。
- 浏览器走查（已验证，图片片段、v5 新建时间线）：选择轮廓与手柄、拖移及画布中线吸附参考线、角点等比缩放、旋转手柄 90° 吸附与 Shift 关闭吸附、检查器实时预览/Enter 与失焦提交/非法值恢复/Escape 取消、Fit/50% 预设/Ctrl+滚轮居中缩放/200% 中键平移、播放中只读（字段禁用、无轮廓、拖移无效）、Escape 与 pointercancel 取消手势、松手一步历史与撤销、1080p 导出帧与预览构图一致。走查中发现并修复 WebGL2 片段画面上下翻转（世界坐标映射改变后片元仍翻转纹理 v 轴），已补回归测试。
- 视图预算（已验证，浏览器实测）：Ctrl+滚轮缩放至 422% 时 CSS 画框 3714×2089，backing 被钳制为 2560×1440（3,686,400 像素，长边 2560 ≤ 4 MP，DPR 1 ≤ 2×）；缩放读数仍为 422%，画框 CSS 几何不变；随后恢复 Fit（backing 880×495）。`previewBackingSize` 的 2× DPR/2560 长边/4 MP 上限已有单元测试，`TimelineCompositor.resize` 已接入该预算。
- 2026-12-06 修复预览尺寸变化时的闪空（代码修复，未提交）：backing 重建会清空画布，精确帧需异步取帧（视频解码可能跨多帧）才能到屏；现在暂停态在 resize 后先按新画框同步重绘 scheduler 保留帧，再触发 `engine.redraw()`，播放/导出态不复用保留位图。防抖重测与全屏/DPR/预设立即重建两条路径均覆盖；新增组件回归测试断言 `resize → 保留帧重绘 → redraw` 顺序。浏览器实测 backing 重建后同一任务内完成保留帧绘制（+3ms），精确帧随后覆盖（+7ms），不再出现空白帧；tsc、ESLint、时间线+剪贴板 65 files/849 tests 通过。
- 2026-12-06 补齐边界第 10 条（代码修复，未提交）：`applyFrame` 比较前后画框几何，舞台 resize 或画幅/文档变化时取消进行中的手势且不提交、保留选择；DPR-only 变化与全屏切换额外显式取消。新增组件用例（pointerdown 命中片段进入手势 → 尺寸变化 → 视图控件恢复可用），移除修复后用例变红。浏览器实测手势期间缩放菜单禁用，窗口尺寸变化后恢复可用。tsc、ESLint、时间线+剪贴板 65 files/850 tests 通过。
- 2026-12-06 完成剩余验收项浏览器走查（已验证，隔离临时项目，画布数据走查后已恢复）：(1) 多选拖移：主轨两个片段（第二段不在播放头）、覆盖轨可视片段、隐藏轨片段、音频片段共 5 个，Ctrl+A 全选后在预览拖动 +87.27 文档像素；落库结果仅两个正在显示的可视片段 positionX 0→87.27，未显示片段、隐藏轨片段、音频片段的变换与起点均不变；覆盖层只有 3 条选择轮廓（两个可视片段 + 可见轨未显示片段，隐藏轨/音频轨无轮廓）；一次 Ctrl+Z 即恢复两个可视片段原值，确认一次手势只产生一条历史。(2) 720p 导出：图片片段（缩放 0.5、旋转 20°、不透明度 0.5、位移 −300/−120）导出为 1280×720；以预览覆盖层四边形（文档坐标 960×540、中心 660/420、20°）为基准测量导出帧，中心偏差 0.5 px、尺寸偏差 0.94 px、角度偏差 0.007°（均 ≤1 输出像素 / ≤0.5°）。(3) Canvas2D 降级：屏蔽 `webgl2` 上下文后编辑器仍完成渲染，像素测量与预览覆盖层几何中心偏差 0.5 px、尺寸偏差 0.91 px、角度偏差 0.003°；5 个元素内部采样点颜色与 0.5×源图颜色逐通道完全一致，确认不透明度合成正确。(4) 视频源旋转元数据：上传 1920×1080 流、Display Matrix 90° 的 MP4，探测并持久化 `width=1080`、`height=1920`（等于 display 尺寸），文档自动切为 9:16；预览覆盖层贴合 full-frame，点击文档顶部区域命中、点击画外清除选择；720p 导出为 720×1280，内容铺满整帧（非横向 letterbox），其 4×4 亮度网格与源视频显示帧完全一致（旋转方向一致）。
- 未覆盖/未验证：当前浏览器自动化环境拒绝 Fullscreen API（`Permissions check failed`），全屏进入/退出未能由自动化实弹验证；该项已列入人工走查范围，用户于 2026-12-06 确认整体验收。其余此前未走查项（多选拖移、720p 导出、Canvas2D 降级、视频源旋转元数据）已完成浏览器走查（见上）。
- 2026-12-06 状态更新：实现代码与 Spec 走查记录已提交并推送（`d3280f7d`、`7509ad16`、`48bbe6ce`、`ded347a8`）；用户确认验收，将状态设为「已实现」。
- 2026-12-07 数据契约随混合模式升为 v6：只接受 v6，v5 及更早整包拒绝且不迁移；新增可视片段 `blendMode`。同日随帧率对齐升为 v7：读取 v6 时迁移为 v7，新增 `fps`，v5 及更早仍拒绝（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1）。本文的 v5/v6 实现记录保留为历史，现行 `blendMode` 契约与验收以 `specs/canvas/timeline/canvas-timeline-blend-mode.md` 为准。
- 2026-12-07 检查器视觉字段只读提示按禁用原因区分（播放中 / 导出中 / 预览手势），导出不再复用播放文案；i18n 拆分为 `visualReadonlyPlaying` / `visualReadonlyExporting` / `visualReadonlyGesture` 并移除旧 `visualReadonly`，中英文同步。该问题由混合模式走查发现，用户指示处理；检查器文案映射用例与导出只读门控集成测试覆盖。
- 2026-12-07 缩放显示单位修订（用户确认）：检查器缩放字段由「倍数（两位小数）」改为「整数百分比」显示（100 = 文档倍数 1，步进 1%；手势产生的非整数百分比仅显示时四舍五入，文档值不变）；文档存储仍为倍数 0.01–1000，联动运算与预览/导出语义不变。显示层实现与浏览器走查由 `specs/canvas/timeline/canvas-timeline-inspector-opencut-alignment.md` 记录。
- 2026-12-07 缩放上限修订（用户确认，文档硬上限）：`scaleX/scaleY` 合法范围由 [0.01, 1000] 调整为 [0.01, 5]（500%）；解析、预览缩放手势钳制、检查器显示（1–500%）与导出统一使用该范围。旧文档或剪贴板中缩放 >5 按严格解析契约拒绝。实现与浏览器走查由 `specs/canvas/timeline/canvas-timeline-inspector-opencut-alignment.md` 记录。
- 2026-12-11 用户指定吸附参考线颜色：由品牌青柠改为时间线强调色 `--timeline-accent`（`#00c1cd`，明暗主题一致），规则 10 同步；浏览器实测参考线计算描边 `rgb(0, 193, 205)`，`PreviewEditOverlay` 4 个用例通过。
