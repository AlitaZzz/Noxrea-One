# Timeline Preview Texture Budget Cap（时间线预览单层纹理预算上限）

状态：已实现（2026-12-10 用户确认；同日用户选择动态容量，允许单层占满容量并以播放头拖动性能为验收约束，设备 `MAX_TEXTURE_SIZE` 纳入。实现已完成并回写当前状态；`specs/canvas/timeline/canvas-timeline-preview-editing.md` 第 2 节第 10 条已补充引用。2026-12-11 完成预览验收：无混合、混合收缩、反向切换、resize 容量收缩与清理均通过；用户当日确认验收 13「拖动播放头不卡」通过，全部验收项按用户确认通过。实现代码已随 de87057f 提交，验收通过后置为「已实现」。）

## 目标

1. 保证任何合法时间线内容在 WebGL2 预览中，单层位图纹理不超过纹理 LRU 的当前可用预算，不因 `texture exceeds LRU budget` 抛错或持续渲染失败。
2. 采样降级只影响位图分辨率，不改变基础矩形、变换、合成顺序、命中测试、选择轮廓或导出结果。
3. 在预算允许时尽量保留高缩放清晰度；只有在单层纹理将超限时才降采样。
4. 不吞掉纹理缓存契约错误：非法或仍然超限的纹理继续 fail-fast，不在合成器内静默缩放或丢弃。

## 范围

- 预览视觉层采样：`web/src/features/canvas/timeline/playback-engine/playback-engine.ts` 的 `sampleSizeOf` 与 `web/src/features/canvas/timeline/preview/frame.ts` 的采样纯函数。
- 预览视觉帧请求的所有模式：播放、exact seek / settle、scrub 与渐进粗帧。anchor、方向预填与 settle 预滚已由 `timeline-proxy-era-simplification.md` 删除，不再属于请求模式。
- WebGL2 纹理预算：`web/src/features/canvas/timeline/frame-service/memory-governor.ts`、`web/src/features/canvas/timeline/compositor/backends/webgl2-backend.ts`、`web/src/features/canvas/timeline/compositor/backends/texture-lru.ts` 的容量契约。
- 相关单元测试、集成测试与真实浏览器大图走查。

## 非目标

- 不调整 `DEFAULT_MEMORY_BUDGET`、`hardLimitBytes`、混合场景预留或纹理 LRU 的总容量。
- 不降低图片导入上限（8192 边 / 40 MP），也不新增视频源尺寸上限。
- 不做可视区域裁剪采样、分块 / 瓦片纹理、纹理流式加载或按图层动态调整总预算。
- 不改变导出路径的采样分辨率或画质；导出使用 Canvas2D，不受 128 MiB 纹理预算约束。
- 不改变时间线文档模型、schema、UI、持久化或用户可见设置。
- 不解决多图层在混合场景下因 LRU 驱逐导致的重复上传 / 抖动；该性能问题另行评估。
- 不处理 Canvas2D / Null 后端的大位图内存压力；它们没有该 128 MiB 纹理契约。
- 不改变 `TextureLru.set` 对非法字节数（含 0 字节）与超限纹理的 fail-fast 语义。

## 现状与已验证事实

### 静态代码与容量事实

1. 图片源上限为 `TIMELINE_MAX_IMAGE_EDGE = 8192`、`TIMELINE_MAX_IMAGE_PIXELS = 40_000_000`（`web/src/features/canvas/timeline/model.ts:55-56`），解析时超限拒绝（`model.ts:894-895`）。视频源显示宽高只要求正整数，没有上限（`model.ts:877-879`）。文本栅格化自有 `MAX_BITMAP_AREA = 4_000_000`、`MAX_BITMAP_EDGE = 4096`（`web/src/features/canvas/timeline/text/text-rasterizer.ts:37-38`），单张不超过 16 MB。
2. 预览采样按「源显示尺寸 contain 到预览 backing 的基础矩形 × `max(1, scaleX, scaleY)`」计算，并只按源分辨率封顶（`web/src/features/canvas/timeline/preview/frame.ts:26-46`、`web/src/features/canvas/timeline/playback-engine/playback-engine.ts:774-788`）。现行采样规则见 `specs/canvas/timeline/canvas-timeline-preview-editing.md` 第 2 节第 10 条。
3. 片段缩放范围为 0.01–5（`web/src/features/canvas/timeline/model.ts:44-45`）。预览 backing 上限为 DPR 2、长边 2560、总像素 4,000,000（`web/src/features/canvas/timeline/preview/frame.ts:57-59`、`:191-212`）。
4. WebGL2 源纹理 LRU 上限为 `DEFAULT_MEMORY_BUDGET.exactAndTextureBytes = 128 MiB`（`web/src/features/canvas/timeline/frame-service/memory-governor.ts:14`、`web/src/features/canvas/timeline/compositor/backends/webgl2-backend.ts:311-314`）。`TextureLru.set` 在 `bytes <= 0` 或 `bytes > maxBytes` 时抛错（`texture-lru.ts:58-61`）。
5. 当任一图层的 `blendMode !== "normal"` 时，WebGL2 后端创建混合场景并预留 3 张 backing 纹理，`textures.setMaxBytes(exactAndTextureBytes − reservedBytes)`；`reservedBytes = backingWidth × backingHeight × 4 × 3`（`webgl2-backend.ts:360-375`、`:500-560`）。最大 4 MP backing 时预留 48,000,000 B，源纹理只剩 86,217,728 B（约 21.55 MP）。
6. 按上述上限计算：
   - 24 MP RGBA = 96,000,000 B > 86,217,728 B，混合场景下即使未到源分辨率上限也会超限；
   - 40 MP RGBA = 160,000,000 B > 134,217,728 B，无混合场景下也会超限。
7. 导出使用 Canvas2D（`web/src/features/canvas/timeline/export/render.ts:487`），不使用 `TextureLru`；同一采样纯函数在导出侧不受 128 MiB 约束。
8. WebGL2 后端当前没有查询 `MAX_TEXTURE_SIZE`（`web/src/features/canvas/timeline/compositor` 内无 `getParameter` 调用）。8192 边纹理在部分设备上可能超过设备纹理边长上限；该问题与字节预算独立，是否纳入本文待确认。

### 未验证事实

1. 尚未在浏览器用 40 MP 图片或 24 MP 图片 + 混合图层稳定复现 `texture exceeds LRU budget`；上述触发条件是静态代码与容量计算得出的推断。实现前应先用隔离夹具验证一次真实触发，再验证修复。
2. 尚未测量降采样后的实际清晰度差异、纹理上传耗时与多图层 LRU 抖动；这些不阻塞规则确认，但影响上限数值与余量选择。

## 业务规则

### 1. 预算不变量

1. 预览请求交付给 WebGL2 合成器的任一视觉层位图必须满足 `width × height × 4 ≤ B_current`。
2. `B_current` 按**每次目标构建时**的合成状态计算，而不是读取后端渲染后的场景状态：以该目标的 backing 尺寸与该目标全部视觉/文本图层是否含 `blendMode !== "normal"` 为准。无混合图层等于 `exactAndTextureBytes`；含混合图层等于 `exactAndTextureBytes − 3 × backingWidth × backingHeight × 4`。不得使用忽略混合场景预留的固定 128 MiB，也不得只读取后端当前 LRU 容量——混合场景在渲染时才创建，采样先于渲染，读取当前状态会滞后一帧。
3. 该不变量在**发起解码请求前**满足；不得先解码超大位图再在合成器上传时丢弃或降采样。播放、exact、scrub 与粗帧均适用。
4. 不变量按单层计算，不改变多图层共享 LRU 的驱逐语义。单层不超限不等于所有层可同时驻留；多图层驱逐与重复上传不在本文范围。
5. 不变量只约束 WebGL2 预览。Canvas2D / Null 后端不应用纹理字节上限；导出路径不应用。
6. 混合图层出现/消失、backing/DPR/视图缩放导致 backing 变化时，容量可能变化；任何上屏前都必须按目标 descriptor 的新 `B_current` 重新校验帧位图。旧容量下采样且超过新容量的位图不得交给合成器。
7. 混合图层出现或消失属于文档变更：编辑器必须丢弃旧保留帧，引擎按新目标重新计算采样尺寸；首个混合渲染不得复用旧容量下的位图。backing/DPR 变化时，保留帧重绘前必须按新 backing 与目标混合状态校验；不满足时跳过该次保留帧重绘并等待新帧，不得把超限位图交给合成器。

### 2. 采样尺寸

1. 在现行采样尺寸（`specs/canvas/timeline/canvas-timeline-preview-editing.md` 第 2 节第 10 条）计算完成后，再应用本 Spec 的单层上限；最终样本尺寸取「现行采样尺寸、源分辨率、单层上限」三者的最小值。
2. 超过上限时按比例缩小并向下取整：同时受字节上限与设备边长上限约束，取两者要求的最小缩放因子，保持源宽高比（取整误差内）；宽高至少为 1；不得放大，不得改变基础矩形或目标矩形。
3. 源分辨率本身低于上限时，采样尺寸与现行行为一致，不额外降采样。
4. 上限导致的尺寸变化只影响位图内容；`targetRect`、变换、透明度、混合模式、轨道顺序、命中测试与选择轮廓继续使用源显示尺寸。位图缓存键使用实际采样尺寸，不复用其它尺寸的条目。
5. 同一输入（源、基础矩形、缩放、上限）必须得到确定的采样尺寸；手势期间不得因指针移动反复改变上限或采样尺寸。上限变化只在下一次目标构建时生效；已有超限纹理不得再次上屏：文档/backing 变化路径必须丢弃或跳过这些帧，等待按新上限采样的新帧。LRU 的 `setMaxBytes` 驱逐只保证 GPU 驻留不超限，不能替代上屏前的帧校验。
6. 文本层沿用现有栅格化上限；若未来文本位图可能超过 `B_current`，同样适用第 1 节不变量。

### 3. 容量来源与失败语义

1. `B_current` 的计算必须由单一纯函数提供：输入 backing 宽高与 `hasBlendLayer`，输出源纹理可用字节数；WebGL2 后端用它设置混合场景预留与 LRU 上限，采样端用它计算样本上限。不得在多个模块重复硬编码 128 MiB 或 48 MB 的算术，也不得用后端渲染后的当前 LRU 状态反推采样上限。
2. Canvas2D / Null 后端没有纹理 LRU，不计算该容量，也不应用字节上限；不得用「未知即 0」导致所有采样被压到 1×1。
3. `TextureLru.set` 与 WebGL2 后端的 fail-fast 行为保持不变。采样端的职责是保证输入合法，而不是在合成器内兜底；若仍出现超限，应作为实现缺陷暴露。
4. 设备纹理边上限：WebGL2 后端初始化时查询 `MAX_TEXTURE_SIZE` 并作为只读能力暴露给采样端；查询失败、返回非有限数或非正数时回退 `2048`（OpenGL ES 3.0 / WebGL2 的最低保证）。采样边长与字节上限同时生效。Canvas2D / Null 不应用该上限。
5. 可选观测：记录 `preview.sample.capped`（发生降采样的请求数）与实际样本尺寸，便于后续调参；是否纳入由实现决定，不作为本次验收门槛。

### 4. 播放头拖动性能

1. 本上限只允许缩小采样尺寸，不得放大；同一源、基础矩形与缩放下，样本尺寸不得大于现行规则。因此本改动不得让单帧上传量高于现状。
2. 允许占满动态容量不等于允许新增卡顿：播放头拖动（scrub）验收必须与改动前基线对比，rAF 间隔 p95、连续长任务与纹理上传耗时不得显著恶化；不得因超大纹理上传或 LRU 反复驱逐 / 重传引入连续长任务。
3. 若满容量在真实大图 / 混合夹具上仍导致拖动卡顿，优先调整单层上限或对 scrub 使用更小上限；该调整必须回写本 Spec，不得仅在代码中调参。

## 技术影响

### 采样与预算

- `preview/frame.ts`：新增可复用的「按字节上限与设备边长上限缩小采样尺寸」纯函数（输入现行采样尺寸、源尺寸、最大字节数与最大边长），或给现有采样函数增加可选上限参数；导出调用方不传上限。
- `frame-service/memory-governor.ts`：新增 `sourceTextureBudgetBytes({ backingWidth, backingHeight, hasBlendLayer })` 纯函数，作为 `B_current` 的唯一计算入口；WebGL2 后端与采样端都调用它，不得各自重复预算算术。
- `webgl2-backend.ts`：混合场景预留与 `TextureLru.setMaxBytes` 改用上述纯函数；fail-fast 不变。
- `playback-engine.ts`：在每次目标构建时汇总视觉与文本图层的 `blendMode`，按目标 backing 计算 `B_current`，并把字节上限与设备边长上限一起传入采样尺寸计算；播放、exact、scrub 与粗帧共用；导出侧继续使用现行采样规则。
- `TimelineEditor.tsx`：文档变更丢弃保留帧后按新目标重新取帧；resize / DPR 变化重绘保留帧前按新 backing 与目标混合状态校验容量，超限则跳过该次重绘。组合根不向播放引擎注入后端实例，容量计算保持为纯函数契约。
- WebGL2 后端初始化时查询并缓存 `MAX_TEXTURE_SIZE`（失败回退 2048），由 compositor 暴露只读设备上限；采样端只消费数值，不依赖后端实现。
- 不涉及数据库、服务端接口、schema 迁移、UI 或持久化。

### 测试

- 纯函数单测：上限边界（恰好等于、超出 1 字节 / 1 像素）、宽高比与取整、源小于上限、极端宽高比、最小 1 像素。
- 集成测试：预览采样路径应用上限，导出路径不应用；混合场景容量收缩时使用较小的 `B_current`。
- 浏览器走查：40 MP 图片 5×、24 MP 图片 + 非 normal 混合图层、播放 / 拖动 / seek / 粗帧；确认无 `texture exceeds LRU budget`，纹理字节不超过当前容量，几何与导出无回归；同一夹具上对比改动前后的 scrub rAF p95、长任务与上传耗时，确认无显著恶化。
- 回归：现有时间线预览、导出、文本、Canvas2D / Null 后端测试全部通过。

## 异常与边界

1. 40 MP 图片、无混合图层、缩放 5×：采样被限制在上限内，不抛错；画面保持比例，可能出现清晰度下降（预期）。
2. 24 MP 图片 + 任一非 normal 混合图层、最大 backing：容量收缩到约 86.2 MB，采样必须按收缩后的容量限制；不得继续使用 128 MiB 判断。
3. 极端宽高比（如 8192×100 全景）：保持比例，短边至少 1 像素；不得为满足面积上限而破坏比例。
4. 居中裁剪 / 视图缩放 / DPR 变化：基础矩形与采样上限按当前 backing 重新计算；不得沿用旧尺寸位图作为精确帧。
5. 多图层同时接近上限：单层均不超限，但总字节超过 LRU 时由 LRU 驱逐；可能出现重复上传与帧率下降，本文不承诺消除，需另行评估缓存策略。
6. Canvas2D / Null：跳过纹理字节上限；现有几何与内存记账不变。
7. 设备 `MAX_TEXTURE_SIZE`：采样边长同时受设备上限约束；查询失败、返回非有限数或非正数时按第 3 节第 4 条回退 2048。
8. 导出：同一文档、同一输出档位的采样尺寸与输出像素在修改前后应保持一致；不得把预览上限带到导出。
9. 混合模式从 normal 切换为非 normal（或反向）时，容量变化；旧保留帧必须丢弃，首次混合渲染按收缩后的容量采样，不得复用旧容量下的位图。
10. backing / DPR / 视图缩放导致容量缩小时，超过新容量的保留帧不得重绘；跳过该次保留帧重绘并等待新帧，可能出现极短空白，但不得抛错或把超限位图交给合成器。
11. 设备 `MAX_TEXTURE_SIZE` 查询失败、返回非有限数或非正数时回退 2048；若设备实际更低（不符合 WebGL2 最低保证），按 WebGL 上下文不可用处理，不在本文兜底。
12. 满容量导致 scrub 卡顿：按第 4 节调整上限并回写 Spec；不得以关闭上屏校验或吞掉纹理错误规避。

## 验收标准

1. 纯函数：给定现行采样尺寸、源分辨率与 `B_current`，输出满足 `width × height × 4 ≤ B_current`；超限时面积不超过上限，宽高比误差不超过 1 像素；不放大，宽高至少 1。
2. 纯函数：源分辨率低于上限、或现行采样尺寸恰好等于上限时，输出与现行规则一致；无额外降采样。
3. 集成：预览 `sampleSizeOf` 在无混合场景与混合场景分别使用 128 MiB 与收缩后的容量；导出同一路径不传上限，采样尺寸与修改前一致。
4. 浏览器（无混合）：40 MP 图片在 5× 缩放下播放、暂停、seek 与拖动均无 `texture exceeds LRU budget`；纹理字节不超过 128 MiB；画面比例与变换几何无变化。
5. 浏览器（混合）：24 MP 图片加任一非 normal 混合图层，在最大 backing 与足够缩放下无该错误；至少一次采样受收缩容量约束（可通过统计或调试探针确认）。
6. 所有预览模式：播放、exact、scrub 与粗帧请求的样本都满足不变量；不得出现「小尺寸目标后仍上传超限位图」。
7. 导出：720p / 1080p 同文档的采样尺寸、输出像素与相对构图与修改前一致；Canvas2D / Null 预览行为不变。
8. 回归：文本栅格化、多图层混合、选择轮廓 / 手柄、命中测试与现有时间线测试全部通过；不新增控制台错误。
9. 动态容量：同一文档在无混合图层与含混合图层的目标下分别使用 128 MiB 与收缩后的容量计算采样上限；即使混合场景尚未创建，采样端也必须使用收缩后的值。
10. 混合模式切换：从 normal 切到非 normal 时，首个混合渲染的样本满足收缩后容量，不得复用旧容量下采样的帧；反向切换不产生超限帧。
11. 容量收缩的 resize / DPR：构造保留帧在新容量下超限的场景，保留帧重绘被跳过且无异常，新 exact 帧到达后正常显示。
12. 设备边长上限：采样边长不超过当前设备 `MAX_TEXTURE_SIZE`；查询失败、返回非有限数或非正数时按 2048 回退；模拟 2048 与 4096 设备均通过。
13. 播放头拖动性能：在 40 MP 图片 / 高缩放 + 混合图层夹具上对比改动前后，scrub rAF 间隔 p95、连续长任务与纹理上传耗时无显著恶化；不得出现由本改动引入的连续长任务。具体基线数值在验收时记录并由用户确认。

## 与现有 Spec 的关系

- 本 Spec 是「预览单层纹理预算上限」的唯一权威；确认并实现后，`specs/canvas/timeline/canvas-timeline-preview-editing.md` 第 2 节第 10 条应增加对本 Spec 的引用，不复制本文规则正文。
- 现行采样尺寸的几何规则以 `specs/canvas/timeline/canvas-timeline-preview-editing.md` 第 2 节第 10 条为权威；本 Spec 只补充上限约束与降采样行为。
- 纹理 LRU、混合场景预留与预览 / 导出一致性分别以 `specs/canvas/timeline/timeline-media-engine-architecture.md` 第 6 节第 3 条、第 6 节第 8 条与第 7 节第 1 条为权威；本文引用，不复制。
- 在本文确认前，上述既有 Spec 保持现行规则，不因草稿产生实现变更。

## 已确认决策

1. 2026-12-10 用户选择**动态容量**：采样上限随当前目标合成的 backing 尺寸与实际混合图层状态变化；不采用固定上限（B）与合成器上传时降采样（C）。动态容量在目标构建时计算，不读取渲染后的场景状态。
2. 2026-12-10 用户确认单层允许**占满**动态容量，不额外保留固定余量；按 `floor(B_current / 4)` 取像素上限。以播放头拖动性能为验收约束：若满容量导致拖动卡顿，再调整上限或对 scrub 使用更小上限，并回写本 Spec。
3. 2026-12-10 用户确认**纳入设备 `MAX_TEXTURE_SIZE`**：采样边长同时受设备纹理上限约束；查询失败、返回非有限数或非正数时回退 2048。
4. 2026-12-10 用户确认本 Spec 并授权开始实现，状态由「待确认」改为「已确认」。

## 待确认事项

暂无。观测统计为可选实现（见第 3 节第 5 条），不作为验收门槛；若验收时要求统计，再补充。

## 当前状态

- 2026-12-10 起草、确认并实现；实现随 de87057f 提交，2026-12-11 验收通过后状态置为「已实现」。用户已确认动态容量、允许单层占满、设备 `MAX_TEXTURE_SIZE` 纳入。
- 实现：
  - `frame-service/memory-governor.ts` 新增 `sourceTextureBudgetBytes({ backingWidth, backingHeight, hasBlendLayer })`，作为 `B_current` 唯一入口；`preview/frame.ts` 新增 `capVisualSamplingSize`；`playback-engine.ts` 在每次目标构建时汇总视觉/文本图层与瞬时混合覆盖，统一对播放、exact、scrub 与粗帧应用字节与设备边长上限；导出路径不传上限。
  - `webgl2-backend.ts` 使用同一预算函数设置混合场景预留与 LRU 上限，并暴露只读 `textureCapabilities.maxTextureSize`（查询失败/非法值回退 2048）；`TimelineEditor.tsx` 上屏前按 descriptor 新容量校验，文档变更丢弃保留帧，resize/DPR 变化时跳过超限保留帧并等待新帧。
  - 实现过程中发现并修复：纯 normal 帧渲染不会释放此前的混合场景，LRU 上限停留在收缩值，导致切回 normal 后按完整容量采样的合法帧被 LRU 拒绝（真实浏览器复现 `texture exceeds LRU budget`）。修复为纯 normal 渲染前 `disposeScene()`，释放场景纹理并恢复完整预算；已补回归测试。
- 验证（已验证事实）：
  - 单元/集成：相关 5 个测试文件 59 项通过；`src/__tests__/features/canvas/timeline` 全量 80 个文件、1138 项通过；`npx tsc --noEmit` 与改动文件 ESLint 均通过。
  - 浏览器（dev，40 MP 8000×5000 JPEG，片段缩放 5×；重建编辑器实例后走查）：
    - normal：preview backing 1968×1107 时上传 7327×4579（134,201,332 B）≤ 128 MiB（134,217,728 B）；播放至时间线末尾、暂停、拖动播放头均无新上传与新增错误，画面按 contain + 5× 正确显示。
    - multiply：backing 1968×1107 的动态预算为 108,074,816 B，切换后上传 6574×4109（108,050,264 B）≤ 预算；切回 normal 后上传 7327×4579（134,201,332 B）≤ 128 MiB，画面恢复，验证了 `disposeScene()` 修复后的反向路径；往返均无 `texture exceeds LRU budget`。
    - 混合场景以不透明黑清屏，因此只有乘性图层时预览显示为黑（既有混合模式 Spec 语义）；切回 normal 即恢复，不属于本 Spec 回归。
    - resize 容量收缩（混合态，视口 3000×1600）：backing 2252×1267 的预算为 99,978,320 B，最终上传 6323×3952（99,953,984 B）≤ 预算；中间 backing 2160×1215 / 2244×1262 / 2235×1257 的上传分别为 102,713,840 / 100,207,068 / 100,476,320 B，均不超过各自预算；旧 108,050,264 B 保留帧超过新容量，未重绘旧帧且无 LRU 错误。
    - 拖动代理测量（后台节流环境）：22 次 pointer 事件同步处理最大 4.5 ms、合计 81.7 ms，无长任务；帧节奏不作为性能结论。
    - 控制台仅保留修复前的历史错误条目（401、中间态 `textRefs` 重复定义、修复前 LRU 错误）；本轮新旧路径均未新增错误。
    - 命中测试、选择轮廓与手柄未单独复验；采样上限只改变位图内容，`targetRect`、变换与命中几何不变（现有集成测试覆盖）。
- 2026-12-11 用户回复「通过」，确认验收 13「拖动播放头不卡」；结合本轮浏览器走查，全部验收项按用户确认视为通过。实现代码已随 de87057f 提交，按 Spec 流程（`AGENTS.md` 第十二章）将状态更新为「已实现」。
- 未验证 / 待确认：
  - 验收 13 的 rAF p95 / 纹理上传耗时数值基线未取得（浏览器面板后台节流）；事件处理代理测量无长任务，2026-12-11 用户确认实际拖动顺畅，验收 13 按用户确认通过。
  - 未单独走查 24 MP 夹具（使用 40 MP 夹具覆盖同一规则）、粗帧的独立浏览器观测（共享采样路径与集成测试已覆盖）；anchor 与预滚机制已由 `timeline-proxy-era-simplification.md` 删除。
  - DPR 变化未单独模拟：本轮只改变 CSS 视口尺寸（devicePixelRatio 保持 1），backing 重建与预算收缩路径已覆盖，DPR 切换本身待补。
  - 自动化环境拒绝浏览器全屏，未达到 4 MP 最大 backing；已用 2252×1267（约 2.85 MP）backing + 40 MP 源验证混合容量收缩，最大 backing 下的人工走查待补。
  - 设备 `MAX_TEXTURE_SIZE` 仅由单测模拟 2048/4096；真实设备为 16384，未触发边长上限。
  - 导出未在浏览器重跑；导出路径不调用 `capVisualSamplingSize`，全量时间线测试通过，行为未改动。
- 已按「与现有 Spec 的关系」在 `canvas-timeline-preview-editing.md` 第 2 节第 10 条补充引用；`specs/README.md` 已包含本 Spec 条目。
