# Canvas Timeline Blend Mode（时间线片段混合模式）

状态：已实现（2026-12-07 用户明确确认 1A、2A、Canvas2D 基准，并确认全部验收项通过、明确设置「已实现」。本文定义业务规则、数据契约与渲染方案；实现与验证证据记录在「当前状态」。）

## 目标

1. 为时间线可视片段（视频/图片）增加持久化的片段级混合模式，使预览合成与导出使用同一份权威值，而不是只增加一个无效的下拉框。
2. 模式集合、命名与 OpenCut classic 对齐：`normal`、`darken`、`multiply`、`color-burn`、`lighten`、`screen`、`plus-lighter`、`color-dodge`、`overlay`、`soft-light`、`hard-light`、`difference`、`exclusion`、`hue`、`saturation`、`color`、`luminosity`，默认 `normal`。
3. 不回归现有 `normal` 渲染路径、不透明度、变换几何、播放时序、音频、命中测试、历史、复制粘贴与导出；不把混合模式做成仅 UI 的假能力。

## 范围

- 可视片段（视频/图片）的片段级 `blendMode` 字段：模型、解析、写入、历史、拆分、复制/粘贴、保存与导出。
- 预览合成：播放引擎视觉参考、预览目标、预览覆盖层、descriptor 去重键、WebGL2 与 Canvas2D backend。
- 导出绘制：`export/render.ts` 中图片与视频图层的合成。
- 检查器「混合」页签中的模式选择控件、i18n、可访问性与测试。
- schema 升至 v6；2026-12-07 帧率对齐后进一步升至 v7：v6 读取时迁移为 v7，v5 及更早整包拒绝（`specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1.6–1.9）。2026-12-07 片段变速后现行升为 v8：v7/v6 链式迁移，v5 及更早仍拒绝，版本与 `retime` 契约以 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1 为权威。

## 非目标

- 不实现关键帧/动画、蒙版、滤镜、调色、特效、转场、变速等能力；混合模式不是这些能力的替代。
- 不新增文本/贴纸/图形片段类型；本项目当前没有这些可视元素，混合模式只覆盖现有视频/图片片段。
- 不实现轨道级混合、组级隔离/混合、混合模式自定义表达式或用户自定义模式。
- 不改变服务端接口、数据库结构、对象存储、上传协议、码率与分辨率档位。
- 不改变预览几何、命中、选择、图层顺序、音频混音、播放时钟与导出时长。
- 不复制 OpenCut 的 WASM/Rust 实现或 UI 品牌样式；只对齐模式集合、命名、交互与合成语义。
- 若最终确认只支持部分模式，需在本文修改范围与验收标准；本文默认以 17 种模式为完整范围。

## 现状与已验证事实

### OpenCut classic（`cf5e79e`）

1. 混合页签包含 `opacity` 与 `blendMode` 两个参数；`blendMode` 是 select、`keyframable: false`，默认 `normal`（`apps/web/src/params/registry.ts:76-94,148-154`）。
2. 混合页签对视频、图片、文本、贴纸、图形开放，音频与特效没有混合页签（`apps/web/src/components/editor/panels/properties/registry.tsx:40,98-116,223-305`）。
3. 数据流为 `element.params.blendMode` → `readBlendModeFromParams()` → `scene-builder` → `FrameItemDescriptor.blendMode` → WASM `renderFrame()`；预览、缩略图/快照与导出共用同一渲染路径（`apps/web/src/rendering/index.ts:56-63`、`services/renderer/scene-builder.ts:82,99,116,138,156`、`compositor/frame-descriptor.ts:270,321`、`compositor/wasm-compositor.ts:90-91`）。
4. Rust compositor 将 17 个 kebab-case 模式映射为 `shader_code()` 0–16，并在独立全屏 blend pass 中作为 uniform 使用；`blend.wgsl` 有 16 个显式模式分支与 `normal` fallback，实际参与逐像素合成（`rust/crates/compositor/src/blend_mode.rs:3-46`、`compositor.rs:313-325,369-381,743-838`、`shaders/blend.wgsl:104-141`）。
5. 上述是源码静态核实；OpenCut 仓库未找到混合结果的像素级测试或截图，运行时视觉差异未由本项目的自动化验证证明。

### 本项目现状

1. `TimelineVisualClip` 只有 `transform` 与 `opacity`（`web/src/features/canvas/timeline/model.ts:136-143`）；`parseTimelineData` 只接受 `schemaVersion: 5`，未知字段在重建时丢弃（`model.ts:821-828`）。
2. 音频片段显式拒绝 `transform`/`opacity` 等视觉字段（`model.ts:711-712`）；新增 `blendMode` 必须同步扩展这条拒绝规则。
3. 预览使用独立 descriptor：`VisualFrameRef` / `PreviewLayerTarget` / `PreviewVisualOverride` / `VideoLayer` 目前只携带 transform 与 opacity；结构指纹只排除 `transform`、`opacity`（`playback-engine/document.ts:43-51`、`playback-engine/types.ts:7-19`、`preview/preview-scheduler.ts:14-27`、`editor/preview-descriptor.ts:17-65`、`compositor/types.ts:21-38`）。
4. WebGL2 backend 固定使用 `ONE, ONE_MINUS_SRC_ALPHA`；Canvas2D backend 只设置 `globalAlpha`；compositor 去重键不包含混合模式（`compositor/backends/webgl2-backend.ts:130-132`、`backends/canvas2d-backend.ts:26-53`、`compositor/descriptor.ts:6-15`）。
5. 导出不经过预览 compositor，而是独立的 Canvas2D `drawVisualLayer`，当前固定 `source-over`（`export/render.ts:365-391,419-504`）；预览与导出的混合语义必须由同一个共享映射定义。
6. 检查器「混合」页当前只有 `OpacityField`，`VisualFields` 的编辑值形状只有 `{ transform, opacity }`（`editor/TimelineInspector.tsx:597-603`、`editor/inspector/VisualFields.tsx:9-21`）。
7. 当前 TypeScript `lib.dom` 的 `GlobalCompositeOperation` 不含 `plus-lighter`；且 Chromium 156 的 Canvas2D `globalCompositeOperation` 实际也不支持 `plus-lighter`（赋值后回读仍为 `source-over`）。Canvas2D 的 `lighter` 实现 Porter-Duff plus 算子；规范中的 `plus-lighter` 是其钳制形式（`co = min(1, αs·Cs + αb·Cb)`、`αo = min(1, αs + αb)`），8 位画布存储会钳制求和结果，因此 `plus-lighter` 在 Canvas2D 侧映射为 `lighter`，映射缺口只在唯一的共享 helper 边界处理。

## 业务规则

### 1. 模式集合与数据模型

1. 新增类型 `TimelineBlendMode`，取值为以下 17 个稳定字符串（顺序与 OpenCut/UI 顺序一致）：

   | 值 | 中文标签（建议） | English |
   | --- | --- | --- |
   | `normal` | 正常 | Normal |
   | `darken` | 变暗 | Darken |
   | `multiply` | 正片叠底 | Multiply |
   | `color-burn` | 颜色加深 | Color Burn |
   | `lighten` | 变亮 | Lighten |
   | `screen` | 滤色 | Screen |
   | `plus-lighter` | 线性减淡（添加） | Plus Lighter |
   | `color-dodge` | 颜色减淡 | Color Dodge |
   | `overlay` | 叠加 | Overlay |
   | `soft-light` | 柔光 | Soft Light |
   | `hard-light` | 强光 | Hard Light |
   | `difference` | 差值 | Difference |
   | `exclusion` | 排除 | Exclusion |
   | `hue` | 色相 | Hue |
   | `saturation` | 饱和度 | Saturation |
   | `color` | 颜色 | Color |
   | `luminosity` | 明度 | Luminosity |

   中文标签为建议值，最终以 i18n 评审为准；英文标签与值不得改变。

2. `TimelineVisualClip` 新增必需字段 `blendMode: TimelineBlendMode`，默认 `normal`。字段位于可视片段序列化对象的 `transform`、`opacity` 之后，顺序固定为 `…, sourceAudioEnabled?, transform, opacity, blendMode`，以保证 `timelineDataEquals`、保存 delta 与剪贴板比较稳定。
3. 音频片段不得携带 `blendMode`；音频片段解析遇到该字段必须整包拒绝，与现有 `transform`/`opacity` 的拒绝规则一致。
4. 新片段、复制/粘贴、拆分后的前后两段、跨轨移动后的片段都必须保留或写入合法值；拆分继承原片段模式，复制粘贴保留载荷值，不从 UI 当前值重新推导。
5. 混合模式是片段属性，不是轨道属性；同一轨道不同片段可不同。图层叠放顺序仍按现有轨道与绘制顺序，混合模式只改变当前层与下方合成结果的合成方式。
6. 混合模式不参与关键帧、动画或时间线插值；本项目当前没有片段关键帧能力，本能力也不引入。

### 2. 合成语义与不透明度

1. 每个可视层与当前已合成的下方画面按「底 → 顶」顺序合成；当前层使用自己的 `blendMode`，不改变轨道顺序、隐藏轨规则或片段可见性。
2. `normal` 必须与现有路径像素一致：WebGL2 继续使用现有预乘 alpha 路径；Canvas2D 使用 `source-over`。
3. 片段 `opacity` 在混合前作用于源层的 alpha（并同步作用于预乘 RGB）；`opacity = 0` 时源层不改变下方画面，但片段仍可命中/选择；`opacity = 1` 时按完整模式合成。
4. 预乘 alpha 契约不变：位图输入仍是预乘 alpha。需要执行混合数学的 backend 必须先还原 straight RGB，完成模式计算后再输出预乘结果；不得对已预乘位图重复预乘。
5. 预览与导出的混合结果以 Canvas2D `globalCompositeOperation` 的目标浏览器语义为视觉基准；OpenCut 的 WGSL 作为行为参考，不作为半透明/`plus-lighter` 边界情形的唯一像素 oracle。`plus-lighter` 是合成操作而非普通可分离 blend function，必须单独按规范实现并用 Canvas2D 对照。
6. `color-burn`/`color-dodge` 的边界分支优先级按 W3C 规范：`color-burn` 先判 `Cb = 1`（结果为 1）再判 `Cs = 0`（结果为 0）；`color-dodge` 先判 `Cb = 0`（结果为 0）再判 `Cs = 1`（结果为 1）。两个条件同时成立时以先判定者为准。
7. 背景保持现有黑色不透明底；透明源像素不得把下方画面意外压暗或产生黑边。透明源与半透明源的边界行为必须纳入对照测试。
8. 所有 17 种模式都必须可用于预览和导出；不得在某个 backend 中把模式静默当作 `normal`。

### 3. 持久化、操作与历史

1. 新建可视片段写入 `blendMode: "normal"`；不依赖 UI 默认值或运行时缺省推断。
2. `setVisualClipProperties` 的视觉更新载荷扩展为 `{ transform, opacity, blendMode }`；所有调用方（检查器、预览手势、多选/拖移、其他写入路径）必须传入完整视觉状态，避免某一写入路径保留旧模式。
3. 一次模式选择只产生一个历史步骤；相同模式重复提交不产生历史。选择模式不属于拖动/连续预览，不产生多个预览步骤。
4. 拆分、复制/粘贴、跨轨移动、撤销/重做、保存与重新加载都保留模式；任何路径不得把模式重置为 `normal`，除非用户明确选择 `normal` 或新建片段。
5. 旧文档按已确认的 schema 决策处理：v5 及更早整包拒绝；v6/v7 文档在 v8 解析入口链式迁移，`blendMode` 按本节严格校验（版本与迁移以 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1.5 为权威，时间基与 fps 仍见 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1.6–1.9）。任何非法模式字符串都不能被当作 `normal` 静默接受（见「已确认决策」与「异常与边界」）。

### 4. 预览传播

1. `VisualFrameRef`、`PreviewLayerTarget`、`PreviewVisualOverride`、`VideoLayer` 都增加 `blendMode`；`preview-descriptor` 在无覆盖值与有覆盖值时都保留正确模式。
2. 结构指纹 `timelineStructureKey` 与 `transform`、`opacity` 一样排除 `blendMode`：暂停时只改混合模式应走引擎视觉快速更新，不重建源、不 seek、不重启音频。`blendMode` 仍必须进入 `VisualFrameRef` 和预览目标，确保快速更新后的画面使用新模式。
3. compositor 去重键 `descriptorKey` 必须包含每层 `blendMode`；否则同一 tick 下只改模式会被去重跳过。
4. 预览覆盖层的陈旧比较 `previewOverridesMatchDocument` 必须包含 `blendMode`；模式变化后不得继续显示旧的瞬态覆盖值。
5. 播放中检查器的视觉字段仍只读；模式选择在播放/导出期间禁用。混合模式不属于几何、命中测试或选择资格。
6. WebGL2 与 Canvas2D 必须产生同一模式语义。WebGL2 不得用固定 `gl.blendFunc` 近似 HSL 等模式；需要按第 6 节实现等价混合。Canvas2D 使用 `globalCompositeOperation`，并在 `save()`/`restore()` 内设置，保证不污染后续图层。

### 5. 导出

1. `drawVisualLayer` 增加 `blendMode` 参数，在 `ctx.save()` 后设置 `globalCompositeOperation`；图片与视频两条绘制调用都必须传入片段模式。
2. 每帧仍以 `source-over` 清空并绘制黑色背景；每个图层的模式在自身 `save()/restore()` 中设置，不能泄漏到下一层。
3. 导出使用与预览完全相同的模式值、不透明度与合成顺序；不得新增只属于导出的模式映射或默认值。
4. 目标浏览器不支持某个合法模式时，导出必须显式失败或明确降级提示，不得静默按 `normal` 输出；错误码可复用现有 `unsupported`，或新增明确的错误原因并在实现前回写本文。
5. 导出分辨率档位、码率、音频混合、时长与上传流程不变；模式只影响可视层合成。

### 6. 渲染实现约束

1. 新增单一共享模块（建议 `web/src/features/canvas/timeline/blend-mode.ts`）维护：
   - `TimelineBlendMode` 类型与 17 项常量；
   - `isTimelineBlendMode()` 解析校验；
   - `blendModeToCompositeOperation()`（`normal` → `source-over`、`plus-lighter` → `lighter`，其余同名；`plus-lighter` 的类型与浏览器支持缺口只在该 helper 处理，并在赋值后回读校验）；
   - WebGL2 数值码（0–16）与模式选择函数。
   预览、Canvas2D、WebGL2、导出与检查器只能消费该模块，不得各自复制列表或映射。
2. Canvas2D backend 与导出使用 `globalCompositeOperation` 映射；`plus-lighter` 需要浏览器能力测试，当前 TypeScript DOM 类型需在 helper 边界做一次明确断言，并附注释说明原因。
3. WebGL2 backend 采用 shader 混合：
   - 纯 `normal` 帧继续走现有直接绘制与固定混合路径，避免为普通项目引入额外开销；
   - 只要当前帧包含非 `normal` 图层，整帧从黑色背景开始在 scene 纹理中合成；非 `normal` 图层先绘制到带透明背景的离屏纹理（应用变换与 `opacity`，保持预乘 alpha），再通过全屏 shader 与当前 scene 纹理合成，使用 ping-pong 纹理保存结果；
   - 不得用 `copyTexSubImage2D` / `blitFramebuffer` 从默认 framebuffer 读取内容：默认画布可能带 MSAA，复制到单采样纹理或 blit 到单采样 FBO 都会触发 `INVALID_OPERATION`；帧末用全屏 copy pass 把 scene 纹理绘回默认 framebuffer；
   - shader 在读入后还原 straight RGB，按模式计算，再输出预乘结果；alpha 与预乘约定必须与 Canvas2D 对照；
   - 离屏/ping-pong 纹理随 backing resize 重建，纳入现有纹理内存预算并在 dispose 时释放；不得每帧创建新纹理或泄漏资源。
4. 如果 WebGL2 初始化或 shader 编译失败，现有 compositor 必须继续降级到 Canvas2D；不得因为混合模式存在就错误地放弃可用的降级路径。
5. 混合模式不进入媒体 Worker；Worker 继续只生产预乘 `ImageBitmap`，合成在主线程 compositor/导出绘制层完成。

## 技术影响

| 区域 | 文件 | 变更概要 |
| --- | --- | --- |
| 模型/解析 | `web/src/features/canvas/timeline/model.ts` | 新类型与默认值；`TimelineVisualClip.blendMode`；图片/视频分支校验；音频拒绝；字段顺序 |
| 共享映射 | `web/src/features/canvas/timeline/blend-mode.ts`（新建） | 17 模式、解析、Canvas2D/WebGL2 映射唯一来源 |
| 操作/历史 | `web/src/features/canvas/timeline/operations.ts` | 新片段默认值；`TimelineVisualClipUpdate` 与 `setVisualClipProperties` 写入；拆分继承 |
| 播放引擎 | `playback-engine/document.ts`、`types.ts`、`playback-engine.ts` | 结构指纹排除模式；视觉引用与预览目标携带模式；快速更新传播 |
| 预览 | `preview/preview-scheduler.ts`、`editor/preview-descriptor.ts`、`editor/preview-edit/targets.ts` | 目标/覆盖/descriptor 增加模式；陈旧覆盖比较 |
| 合成器 | `compositor/types.ts`、`compositor/descriptor.ts`、`compositor/backends/canvas2d-backend.ts`、`compositor/backends/webgl2-backend.ts` | `VideoLayer.blendMode`；去重键；Canvas2D 映射；WebGL2 混合 pass 与纹理生命周期 |
| 导出 | `web/src/features/canvas/timeline/export/render.ts` | `drawVisualLayer` 设置 `globalCompositeOperation`；图片/视频调用传模式 |
| 检查器 | `editor/TimelineInspector.tsx`、`editor/inspector/VisualFields.tsx`、`editor/TimelineEditor.tsx` | 混合页新增模式 select；视觉值形状与回调携带模式；提交/预览/取消走现有历史路径 |
| 剪贴板 | `web/src/features/canvas/shared/canvas-clipboard-format.ts` 及时间线载荷路径 | 保留模式；按选定 schema 解析；不新增外层版本 |
| i18n | `web/src/lib/i18n/zh-CN.json`、`en-US.json` | 新增模式名与控件文案；中英键集合一致 |
| 测试 | 模型、operations、预览 descriptor/targets、playback document、compositor backend、export、TimelineInspector、i18n | 覆盖默认值、解析、拆分、传播、去重、Canvas2D/WebGL2 对照与导出 |

不影响：服务端 API/数据库/存储、媒体 Worker 的解码与位图所有权、音频调度、预览几何/命中/选择规则、轨道顺序、导出规格与上传流程。

## 异常与边界

1. 缺失或非法 `blendMode`：v8 延续 v6/v7 的严格策略，整包拒绝；任何未知字符串都不得静默回退为 `normal`。
2. 音频片段携带 `blendMode`：整包拒绝，和现有视觉字段规则一致。
3. `opacity = 0`：源层不改变画面，但仍可命中/选择；不得因混合模式改变命中测试。
4. 透明/半透明源：透明区域不改变下方画面；半透明区域按 Canvas2D 对照结果实现，不得出现黑边、重复预乘或色偏。
5. 单一图层或最底层：模式作用于黑色背景；不得依赖下方一定存在其他图层。
6. WebGL2 不可用或 shader 编译失败：Canvas2D 降级仍必须正确应用模式；不得静默变成 `normal`。
7. 浏览器不支持某个合法模式：`plus-lighter` 由 Canvas2D `lighter` 承接（见 §6.1）；其余模式在赋值后回读校验，不支持时预览/导出必须显式报错或明确提示，不得静默按 `normal` 输出。
8. 播放/导出期间修改模式：检查器禁用；通过其他路径写入时必须走既有只读/取消规则，不得产生幽灵预览或历史。
9. 拆分/复制/粘贴/移动/撤销重做边界：保留模式；不得只在某一写入路径更新。
10. schema 版本选择导致旧文档不可用：必须在 Spec 确认与发布说明中明确；不得把旧文档解析失败伪装成素材缺失或静默空时间线。

## 验收标准

1. **模型**：17 个合法模式均可解析；默认 `normal`；缺失/非法值使 v8 文档整包拒绝；音频片段带模式被拒绝；字段序列化顺序稳定。
2. **操作**：新建片段默认 `normal`；拆分两段、复制粘贴、跨轨移动、撤销/重做均保留模式；重复选择同一模式不产生历史。
3. **检查器**：视频/图片「混合」页显示模式 select，17 项标签正确；默认 `normal`；选择后立即提交一个历史步骤；播放/导出/不可编辑状态禁用；中英文键完整；键盘与读屏可用。
4. **Canvas2D 预览**：每层设置正确的 `globalCompositeOperation`；`normal` 与现有输出一致；透明/半透明源和 `opacity` 组合无黑边；模式不泄漏到后续图层。
5. **WebGL2 预览**：17 种模式均可渲染；`normal` 保持现有快速路径；非 `normal` 使用 shader 混合且结果与 Canvas2D 在非抗锯齿区域每通道误差不超过可接受阈值（建议 2/255，最终以实现验证为准）。
6. **导出**：图片与视频图层都按片段模式绘制；逐帧背景与图层模式重置正确；导出结果与预览同模式、同不透明度、同叠放顺序。
7. **预览/导出对照**：至少覆盖 normal、multiply、screen、plus-lighter、overlay、hue 的代表帧；WebGL2、Canvas2D 与导出在非边缘区域一致。
8. **回退**：无 WebGL2 时 Canvas2D 仍支持全部模式；WebGL2 初始化失败不被混合模式逻辑阻断。
9. **回归与性能**：所有现有时间线/预览/导出/检查器测试通过；normal-only 项目不引入额外全屏 pass；400 片段项目在现有预算内可播放/拖动，不出现每帧纹理创建或资源泄漏。
10. **文档**：执行 `tsc --noEmit`、相关 Vitest、ESLint；真实浏览器走查明暗主题、Canvas2D/WebGL2、图片/视频、导出；完成后再由用户确认 Spec 状态。

## 已确认决策（2026-12-07 用户确认）

1. **schema 策略：1A**。`TIMELINE_SCHEMA_VERSION = 6`；只接受 v6，v5 及更早整包拒绝且不迁移。现有 v5 时间线文档不可打开。v5→v6 迁移、v5 可选字段方案不采用。（2026-12-07 帧率对齐后：版本号与迁移策略由 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1.6–1.9 取代为 v7、v6 读取迁移、v5 及更早拒绝；随后由 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1 取代为 v8、v7/v6 链式迁移、v5 及更早拒绝。本决策的 `blendMode` 严格校验语义不变。）
2. **WebGL2 方案：2A**。为 17 种模式引入 shader 混合与 ping-pong 离屏纹理；`normal` 保持现有直接绘制快速路径，非 `normal` 使用离屏 layer + 全屏 blend pass。仅对非 `normal` 整体降级 Canvas2D 的方案不采用。
3. **语义基准：Canvas2D**。模式集合、命名和 UI 对齐 OpenCut；像素合成以 Canvas2D `globalCompositeOperation` 为基准，WebGL2 复现同一语义。`plus-lighter` 与半透明边界不逐像素复刻 OpenCut 的 WGSL 结果。

## 与现有 Spec 的关系

- `specs/canvas/timeline/canvas-timeline-preview-editing.md` §1「数据模型与默认值」、§2「变换几何与合成顺序」继续定义 transform、opacity、预乘 alpha 与预览/导出几何；本文只新增 `blendMode`，不复制或改写这些规则。该 Spec 非目标中的「混合模式」已移除，并由本文承接。
- `specs/canvas/timeline/canvas-timeline-model-revision.md` 的「数据契约 v5 修订」保留为历史记录；2026-12-07 起现行版本条款为 v8（v7/v6 链式迁移、v5 及更早拒绝），版本与迁移策略以 `specs/canvas/timeline/canvas-timeline-clip-speed.md` 规则 1 为权威，时间基与 fps 仍以 `specs/canvas/timeline/canvas-timeline-frame-rate.md` 规则 1 为权威，`blendMode` 严格校验语义以本文「已确认决策」与「异常与边界」为权威，模型修订只同步引用。
- `specs/canvas/timeline/canvas-timeline-inspector-opencut-alignment.md` 定义「混合」页签的结构与现有 opacity 字段；本文增加该页签内的模式控件。该 Spec 的待确认事项已改为引用本文及其状态。
- `specs/canvas/timeline/timeline-media-engine-architecture.md` 的 descriptor/backing、预乘 alpha 与 Worker 边界继续有效；本文不改变其坐标、采样与帧所有权规则。

## 当前状态

- 2026-12-07 起草：完成 OpenCut classic `cf5e79e` 的静态调用链核实（UI 参数 → scene builder → frame descriptor → WASM serde → Rust enum → WGSL blend pass），并盘点本项目模型、预览、compositor、导出与测试影响面。
- 2026-12-07 用户确认 1A、2A、Canvas2D 基准；本文状态设为「已确认」，相关 Spec 的版本条款同步为 v6。
- 2026-12-07 实现完成并提交（`413d285f`）：schema v6、模型/操作/剪贴板、预览传播、检查器混合页、Canvas2D/WebGL2 compositor、导出绘制与 i18n 均已接入；单元测试、`tsc --noEmit`、ESLint 通过。
- 2026-12-07 浏览器像素对照（Chromium 156 / Electron 45，真实 `Canvas2DBackend` 与 `WebGL2Backend`）：
  - 17 种模式 × 4 类场景（不透明源 opacity 1/0.6、半透明源、三层叠放含两次 ping-pong 混合），每例 4 个象限采样点，共 68 例；Canvas2D 与 WebGL2 每通道最大误差 1/255，无 WebGL 错误，未发现翻转或模式静默降级。
  - 纯 `normal` 仍直接绘制到默认 framebuffer，不分配离屏纹理；非 `normal` 帧整帧离屏合成后经全屏 copy pass 回写。
  - 已验证 Canvas2D 的 `plus-lighter` 不受支持（回读为 `source-over`）；映射为 `lighter` 后与 WebGL2 的钳制预乘求和逐像素一致。
- 2026-12-07 独立公式对照：在浏览器内用 W3C Compositing and Blending 的可分离/非可分离公式与 `plus-lighter` 合成公式独立计算期望值，覆盖 17 种模式 × 5 组颜色（含全白/全黑边界）× opacity 1/0.5，共 170 例；Canvas2D 与 WebGL2 对期望值的每通道最大误差均为 1/255，无 WebGL 错误。
- 上述对照发现并修复 `color-burn`/`color-dodge` 边界分支优先级错误：规范要求 `color-burn` 的 `Cb = 1` 先于 `Cs = 0`、`color-dodge` 的 `Cb = 0` 先于 `Cs = 1`；原 shader 将后一分支最后写入，导致全白底/全黑底边界结果错误。已修正顺序并补充 shader 分支顺序回归断言。
- 2026-12-07 补充自动化回归（6 个用例）：时间线节点复制/粘贴与创建副本保留非 `normal` 模式；单段与整组跨轨移动保留模式；重复选择同一模式不新增历史，撤销/重做保留模式；导出按片段模式绘制、逐帧背景重置为 `source-over` 且模式不泄漏；浏览器不接受模式时导出显式失败。目标测试、时间线/共享画布全量测试、`tsc --noEmit` 与 ESLint 通过。
- 2026-12-07 真实编辑器端到端走查（Chromium 156 / Electron 45 桌面预览，`Test` 项目 v6 时间线：主轨视频+图片、覆盖轨图片）：
  - 检查器「混合」页 17 项齐全；multiply、screen、plus-lighter、overlay、hue 切换后预览即时变化，关闭重开编辑器后模式保持；真实编辑器使用 WebGL2 后端（预览画布 WebGL2 可用，未走 Canvas2D）。
  - 导出期间检查器混合控件禁用（`disabled`），导出结束后恢复可编辑。
  - 1080×1920 导出完成后在 t=2s 取样对照：导出帧与期望 screen 合成 MAE 2.89/255，与仅底层图 / 仅视频帧对照 MAE 27.84 / 111.2，确认导出按片段模式绘制而非 `normal`。
  - Canvas2D 回退：页面内屏蔽 WebGL2 上下文创建后重开编辑器，预览由 `Canvas2DBackend` 绘制（预览画布后备 390×694、2D 上下文、无黑屏，时间线 3 个片段正常）；t=2s 预览帧与期望 Canvas2D screen 合成 MAE 1.96/255，与 `normal` 合成对照 MAE 20.83/255，回退未静默降级为 `normal`。
  - 明暗主题下检查器与编辑器显示正常。
- 2026-12-07 导出代表帧补测（真实编辑器逐模式导出，1080×1920，t=2s 取样与期望 Canvas2D 合成对照，MAE/255）：normal 1.89（对照 screen 20.76）；multiply 2.39（对照 normal 130.81）；plus-lighter 2.51（对照 normal 38.32）；overlay 3.69（对照 normal 109.64）；hue 2.84（期望 hue 与 normal 相差 120.56）；screen 2.89（此前导出）。六种代表帧均与期望模式一致，未出现静默按 `normal` 输出。
- 2026-12-07 400 片段混合补测（真实编辑器注入内存态 v6 文档：主轨 400×0.5s、全部 `screen`，未触发文档写入，测试后还原为原 3 片段并核对布局）：编辑器打开约 1.3s、总时长 03:20:00、片段上限提示正常；片段 DOM 虚拟化保持约 171 个节点（滚动前后一致）。播放三次各 6s 时间正常推进；键盘 seek（1s 步进、End、Home）与指针 seek 均正确。WebGL2 纹理：打开后 8，三次播放后 14，多次 seek 期间保持 14，关闭后 create/delete 各 14 配平；未观察到每帧纹理创建。控制台无 WebGL 错误（仅早期页面加载的 404 资源噪音）。本机预览页在后台时 rAF 被节流，未采信帧率数字。
- 2026-12-07 只读门控走查与测试：播放中检查器混合模式控件禁用并显示只读提示，暂停后恢复；导出期间禁用此前已走查。新增集成测试覆盖编辑器的导出门控（导出开始即禁用、完成后恢复）。播放与预览手势门控仍以界面走查为准。
- 尚未验证：OpenCut 混合结果的运行时像素表现（按已确认决策 3 仅要求语义对齐，不做像素级复刻）；不同浏览器/显卡下的 WebGL2 表现；400 片段仅在当前机器与单一配置下验证，未覆盖低端设备与真实帧率预算；播放/预览手势门控无集成测试。
- 2026-12-07 只读提示文案已按用户指示处理：检查器视觉字段禁用时按原因显示对应说明（播放中 / 导出中 / 预览调整中），导出场景不再复用播放文案；编辑器以 `visualEditing` 状态（`enabled`/`playing`/`exporting`/`gesture`）驱动提示，导出优先于播放与手势。规则见 `specs/canvas/timeline/canvas-timeline-preview-editing.md` §6 第 1 条「检查器数值编辑」。检查器新增三种原因与恢复可编辑的文案映射用例，导出集成测试断言导出文案且不出现播放文案；目标测试、`tsc --noEmit` 与 ESLint 通过。
- 状态「已实现」（2026-12-07 用户确认验收并明确设置）。「尚未验证」中的项目作为已知边界保留，不作为本 Spec 的未完成验收项。
