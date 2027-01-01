# Timeline Proxy-Era Simplification（时间线代理时代预览近似机制精简）

状态：已确认（2026-12-13 用户回复「确认推荐项」，D1–D7 按草案推荐项定稿；实现完成并已随 `7f33fac5` 提交并推送，待验收与用户确认后改为「已实现」）

## 目标

1. 代理变体成为暂停态预览定位的默认源后，删除只在原源慢 seek 场景下成立的近似机制：anchor 采样与上屏、方向预填、settle 预滚。
2. 预览只保留两类近似来源：正向远跳渐进粗帧，以及包含目标时间的完整帧缓存命中（`current` / `next` / `ring` / `fillBackward`）。
3. 精简 Worker、内存与统计面积：编辑器少一个 anchor 解码 Worker、少 48 MiB anchor 预算与约 3.8 MiB 级 anchor 常驻，删除约 3,500 行实现与测试（实测 web 代码净删除 3,480 行）。
4. 本 Spec 不改变播放、音频、导出、胶片条、代理选择状态机与远跳粗帧；播放/音频/波形/胶片条的单一代理编辑源由 `timeline-proxy-only-editing.md` 另行定义（本 Spec 起草时播放仍按原源）。

## 范围

- `features/canvas/timeline` 内 `PlaybackEngine`、`PreviewScheduler`、`MediaSessionPool`、`session-worker`、`frame-service` 的 anchor / 预填 / 预滚实现、预算与统计。
- 删除 `preview/anchor-store.ts`、`preview/anchor-plan.ts`、`media-worker/prefill-plan.ts` 及对应 Worker 消息、池入口与测试。
- 保留 `media-worker/rewind-ring.ts`（按需回填与命中）与 `timeline-far-jump-feedback.md` 定义的粗帧路径。
- 同步修订相关 Spec 的冲突条款与索引；`timeline-backward-prefill.md` 在本 Spec 实现验收后废弃。

## 非目标

- 不修「原源 + 代理双变体常驻」「`MAX_SOURCES = 4` 会话抖动」「代理层错误统一永久降级」「预览错误横幅无生产者」；这些由独立变更处理。
- 不改变代理配方与 `POST /api/files/video-previews` 契约；短代理 Blob/LRU、长代理 Range 机制继续有效。播放、音频与波形的单一代理编辑源由 `timeline-proxy-only-editing.md` 另行定义，导出仍走原源（本 Spec 起草时按播放原源，已被该 Spec 取代）。
- 不新建解码器、持久缓存、用户设置或运行时开关。
- 不改变粗帧的节流、单调门控、抢占与呈现规则；不改变远跳 2s 阈值。
- 不评估胶片条与雪碧图。

## 背景与已验证事实

2026-12-13 精简审计（只读测量，项目 `mtjjlqurx1qj8f`：时间线 01:42、4 片段、1 视频轨 + 1 音频轨、2 个视频源；页面内 hook `[timeline-media]` 统计）：

| 会话 | 拖动/定位请求 | 实际反馈 | ring 命中 | 预填解码 | anchor | ring 峰值 |
| --- | --- | --- | --- | --- | --- | --- |
| 往返拖动（代理） | 37 scrub | 20 scrub + 11 coarse | 3 | 7 请求 / 318 帧 | 采样 15 帧，上屏 0 | 120 帧 / 58.6 MiB |
| 连续点击 ×8（代理） | 8 scrub / 12 exact | 8 scrub + 10 exact + 3 coarse | 0 | settle 预滚 175 帧 | 0 采样 | 120 帧 / 48.9 MiB |
| 播放 4s 后暂停（代理） | 9 playback / 5 exact | 9 + 3 exact + 1 coarse | 0 | settle 预滚 59 帧 | 采样 15 帧，上屏 0 | 62 帧 / 14.6 MiB |
| 往返拖动（无代理对照） | 37 scrub | 3 scrub + 5 coarse | 0 | 2 请求 / 63 帧 | 采样 15 帧，上屏 0 | 120 帧 / 58.6 MiB |

已验证事实：

1. 5 个代理会话中 `preview.anchorPresent` 均为 0；每次采样 15 帧、`memory.anchorBytes` 约 3.8 MiB。
2. anchor 只在精确定位迟到 20ms 时兜底，采样需求延迟 800ms 执行；采样完成前 exact 已上屏，本次样本中未兑现任何上屏价值。
3. 代理路径的 318 帧方向预填、175 帧 settle 预滚分别只换来 3 次和 0 次 ring 命中；无代理对照同样 0 次 ring 命中。
4. 代理路径的拖动反馈为 31/37 个目标（20 scrub + 11 coarse），无代理对照为 8/37（3 + 5）；主要收益来自代理 seek，不是预填。
5. 代码事实：`MAX_SOURCES = 4` 且源会话键含变体；`pool.releaseSource` 无生产调用方；`MemoryGovernor` 唯一生产实例是 `AnchorStore`；`previewError` 无生产者（后两项中的死代码另行清理）。

限制（未验证）：合成指针拖动不等于真人手感；未覆盖多视频轨、400 片段项目、连续 ← 步进与真实代理失败源；无代理对照是页面内拦截 `video-previews` 返回 500 的模拟，不代表真实损坏素材。

## 业务规则

### 1. 预览近似机制的所有权

1.1 暂停态预览定位允许的近似来源只有：正向远跳渐进粗帧（`specs/canvas/timeline/timeline-far-jump-feedback.md` 第 2 节「客户端渐进解码」）与包含目标时间的完整帧缓存命中（`current` / `next` / `ring` / `fillBackward`）。
1.2 anchor 采样、anchor 上屏、方向预填、settle 预滚不属于目标态；删除后不得保留对应开关、参数、预算或统计。
1.3 播放、导出、音频与胶片条不使用上述机制，行为不变。
1.4 代理与手动降级原源的暂停定位执行同一套规则：都不使用 anchor、方向预填与 settle 预滚。手动降级路径只保证功能正确与 exact 落点，不承诺原源优化基线（已确认 D1）。

### 2. Anchor 删除

2.1 删除 anchor 采样、存储、按需窗口、20ms fallback、精确定位质量门控、正向远跳 anchor 抑制及全部相关统计。精确帧迟到时保持当前画面，直到 exact 上屏。
2.2 删除 `sample-anchors` 的 Worker 消息与实现、`MediaSessionPool.sampleAnchors`、引擎的 anchor 句柄/需求/重试/取消、独立 anchor `MediaSessionPool` 与 `AnchorStore`。
2.3 删除 anchor 后，正向远跳粗帧是唯一近似来源；`timeline-far-jump-feedback.md` 第 6 节第 4 条「anchor 与粗帧不竞争」失去约束对象，随实现删除。
2.4 不得以其它名称保留等价逻辑（例如低清预采样兜底、打开时预扫描）。

### 3. 方向预填与 settle 预滚删除

3.1 删除方向预填：不保留方向回调驱动的预填控制器、窗口/低水位/块规划、覆盖记录、熔断与取消代次、`prefill.*` 统计。调度器的拖动方向判定仍保留，仅用于抢占与换向（`specs/canvas/timeline/timeline-far-jump-feedback.md` 第 3 节「抢占与 allowStale」）。
3.2 删除 settle 预滚：暂停、seek 落点与拖动 settle 后不再后台预解码播放头前窗口；删除 `preview.preRoll.*` 统计与相关计时器。
3.3 删除 Worker `prefetch-window`、池 `prefetchWindow` 整条链路（方向预填与 settle 预滚共用）；不得保留空实现、兼容参数或未使用导出。
3.4 `rewind-ring` 保留为播放头帧缓存：只由交互 exact/scrub 结果与 `fillBackward` 写入，不得由后台推测性任务写入。连续后退的 ring 命中规则不变。
3.5 删除后不得再存在预填/预滚的页面隐藏、文档替换、尺寸变化取消分支；这些生命周期只处理交互请求与现有缓存。

### 4. 远跳粗帧保留

4.1 保持 `specs/canvas/timeline/timeline-far-jump-feedback.md` 第 2 节的正向渐进粗帧、0.5s 源时间 / 60ms 墙钟节流、单调门控、原子呈现与位图关闭；后退不产生粗帧。
4.2 删除 anchor 抑制分支后，粗帧的产生、抢占、呈现与最终 exact 均不得变化。
4.3 预览纹理预算不变量继续覆盖 exact、scrub、播放与粗帧（`specs/canvas/timeline/timeline-preview-texture-budget-cap.md`）；删除 anchor/预滚后只是少了两类消费方。

### 5. 源选择与占位

5.1 代理状态机、首帧等待占位、单一编辑源会话内稳定、短代理 Blob/长代理 Range、编辑源隔离按 `timeline-proxy-only-editing.md` 与 `timeline-preview-proxy.md` 第 2 节「源选择状态机」至第 5 节「预热、取消与并发」执行。
5.2 代理状态 `pending` / `failed` / `request-failed` 或代理解码失败时，显示占位，不自动回退原源；用户手动降级后的原源定位执行规则 1.4，不采样 anchor、不预填。
5.3 短代理 Blob 升级（`specs/canvas/timeline/timeline-preview-proxy.md` 规则 3.2）与 `preview.proxy.blob.upgrade` 统计不变。

### 6. 统计与可观测性

6.1 删除：`anchor.start`、`anchor.frames`、`anchor.failed`、`anchor.request`、`anchor.skipProxy`、`anchor.disabled`、`preview.anchorPresent`、`preview.anchorSkipped`、`preview.anchorSuppressed`、`prefill.*`、`preview.preRoll.*`、`memory.anchorBytes`、`memory.anchorFrames`。
6.2 保留：`frame.*`、`preview.present.*`、`preview.coarse.*`、`preview.preempt.*`、`preview.proxy.*`、`preview.request.*`、`ring.*`、`source.*`、`audio.*`。
6.3 验收必须记录 `frame.path` 分布、上屏间隔 p50/p95、代理选择结果、ring 帧/字节与 Worker 数；不得用单一 Network 截图代替。

### 7. 内存与生命周期

7.1 删除 anchor 预算 48 MiB 与 anchor 常驻帧；`DEFAULT_MEMORY_BUDGET` 只保留 thumbnail / scrub / exactAndTexture，`sourceTextureBudgetBytes` 与 `scrubBytes` 继续有效。`MemoryGovernor` 类在 anchor 删除后无生产消费方，一并删除；Worker 仍需的预算常量迁出或保留在同一模块，不得重新引入记账器。
7.2 每个编辑器的 Worker 从「预览 + anchor + 胶片条 +（按需）导出」降为「预览 + 胶片条 +（按需）导出」；不得以隐藏实例保留 anchor Worker。
7.3 关闭编辑器后无 anchor/prefill/preRoll 计时器、Worker 或缓存残留。
7.4 ring 预算维持 96 MiB / 120 帧（已确认 D4）；删除预填后它是上限而非预留，实际占用由交互写入决定。

### 8. 实施约束

8.1 不保留兼容层、旧统计、「未使用但可恢复」的代码或空实现；同步删除对应测试与文档引用。
8.2 A/B 如需临时开关，只允许存在于开发分支并由实现者移除；不得作为运行时开关或用户设置发布。
8.3 本 Spec 验收通过并将状态改为「已实现」后，`timeline-backward-prefill.md` 标记「已废弃」并注明由本 Spec 取代；状态变更仍由用户确认。

## 技术影响

预计删除/调整（行数为当前工作树约值）：

| 模块 | 处理 |
| --- | --- |
| `preview/anchor-store.ts`（155 行）、`preview/anchor-plan.ts`（49 行） | 删除 |
| `playback-engine/playback-engine.ts` anchor 字段/常量/采样/取消（约 1268–1456 行、分散字段与解析） | 删除 |
| `preview/preview-scheduler.ts` anchor fallback / 质量门控 / 抑制（约 544–706 行）与 `resolveAnchor` 选项 | 删除 |
| `media-worker/session-worker.ts` `sample-anchors` / `sampleCancelled`（约 1698–1811 行） | 删除 |
| `media-session/media-session-pool.ts` `sampleAnchors`（约 360–415 行）与相关消息类型 | 删除 |
| `playback-engine/playback-engine.ts` 方向预填控制器（约 1457–1644 行）与全部调用点 | 删除 |
| `media-worker/prefill-plan.ts`（135 行）、`prefetchForwardWindow` / `prefetchBackwardWindow` / `prefetchWindow`（约 1812–2168 行） | 删除 |
| `media-session/media-session-pool.ts` `prefetchWindow`（约 417–540 行）与 `PrefetchWindow` 类型 | 删除 |
| `frame-service/memory-governor.ts` `MemoryGovernor` 类、`anchorBytes`、anchor 记账测试 | 删除；保留 `DEFAULT_MEMORY_BUDGET` 中仍被 Worker/纹理预算使用的常量与 `sourceTextureBudgetBytes` |
| `media-worker/rewind-ring.ts` | 保留；只由交互结果与 `fillBackward` 写入 |
| 测试：`anchor-plan.test.ts`、`anchor-store.test.ts`、`prefill-plan.test.ts`、`preview-scheduler.test.ts` 中 anchor/预填/预滚用例、`playback-engine.test.ts` 相关用例、`media-session-pool.test.ts` 预填/采样用例、`frame-service.test.ts` governor 用例 | 删除或改写；新增「代理拖动不产生 anchor/prefill 统计」「粗帧不回归」「无代理占位仍正确」回归 |

其他影响：

- `media-session/types.ts`：删除 `SampleAnchorsRequest` / `PrefetchWindowRequest` 等消息与类型。
- `frame-service/types.ts`：`MemoryBudget` 移除 `anchorBytes`。
- 统计快照与测试断言同步；不得留下无消费方的 `MediaStats` 键。
- 相关 Spec 与索引同步（见第 9 节）。

## 异常与边界

1. 代理状态 `unknown` / `pending`：首帧与首次定位显示占位，不读取原源、不等待代理、不采样 anchor、不预填；代理就绪后自动替换占位。
2. 代理 `failed` / `request-failed` / 解码失败：显示占位，不自动回退原源；不产生近似帧；手动降级后功能可用性为验收目标（规则 1.4）。
3. 连续 ←/→ 步进：每个 keydown 仍发 exact；ring 只由 exact 结果与 `fillBackward` 写入；没有预填不代表必须停帧，若 A/B 出现不可接受回退按 D2 处理。
4. 多视频轨/多图层：逐层 exact 与合格粗帧；全部图层精确后才呈现最终合成；不再有 anchor 全层齐备条件。
5. 源起点/短片段：删除预填窗口后不再有负时间请求；exact seek 仍按既有范围钳制。
6. 页面隐藏、文档替换、预览尺寸变化、编辑器关闭：取消在途交互与既有缓存清理；不存在的预填/anchor 计时器不得被引用。
7. Worker 崩溃：按既有池重建恢复交互；不恢复预填/anchor。
8. 内存压力：删除 anchor 后只剩 ring 与代理 Blob 等既有预算；ring 超限按既有淘汰。
9. 长代理 Range、短代理 Blob 超限、签名刷新：全部沿用 `specs/canvas/timeline/timeline-preview-proxy.md`，本 Spec 不改变。
10. 代理层 6s 超时与错误分类：本 Spec 不处理，仍按现状永久降级；列为独立变更风险。

## 验收标准

测量前提：同一项目、同一预览尺寸/DPR、同一操作脚本；基线为改动前同一工作树记录；代理就绪且完成短代理整包读取。除验收 5 外，代理必须命中。

1. **代理拖动 A/B**：`mtjjlqurx1qj8f` 与既有 400 片段项目各做同一往返拖动（至少 20 个目标）与 8 次点击定位。改动后上屏间隔 p95 不劣于基线 +5ms 或 +10%（取较宽者）；每个目标的反馈数不低于基线；不存在 anchor/prefill/preRoll 统计；ring 只由交互写入，不出现推测性增长。
2. **首帧与变体边界**：冷开首帧不劣于基线 +10%；首个变体边界允许 `selected.source`，下一次拖动/seek 命中代理；无额外空白或阻塞。
3. **播放不变**：4s 播放上屏帧数不少于基线；导出路径无变化。播放与音频的源选择已由 `timeline-proxy-only-editing.md` 改为单一代理编辑源（本 Spec 起草时的「播放仍用原源」已被该 Spec 取代），4s 上屏帧数门槛继续有效。
4. **连续步进（代理）**：按住 ← 2s（约 60 步），每一步最终 exact 落在目标；无空白、无停帧到释放；记录 p50/p95。基线在实施前记录，阈值按已确认 D3 在 A/B 时确认。
5. **无代理回退**：拦截 `video-previews` 返回 500 后执行验收 1 的拖动；全部目标最终 exact 正确、无崩溃、无 anchor/prefill 统计；记录 p95 与 `frame.path` 分布作为降级基线，不作为硬性性能门槛。
6. **粗帧不回归**：正向远跳至少呈现 1 个粗帧；后退拖动粗帧为 0；粗帧节流、单调门控与最终 exact 与改动前一致。
7. **Worker 与内存**：编辑器打开后不存在 anchor Worker；`memory.anchor*` 归零或键被删除；ring 峰值 ≤96 MiB / 120 帧；关闭后无计时器/Worker 残留。
8. **生命周期与自动化**：页面隐藏、文档替换、尺寸变化、关闭不返回错误；相关单测、时间线测试子集（单 worker）、`tsc --noEmit`、变更文件 ESLint、`npm run check:spec-links` 通过；全仓 grep 无运行时 `anchor.start` / `prefill.request` / `preRoll` 残留（历史 Spec 除外）。
9. **文档一致性**：第 9 节列出的条款完成修订；`timeline-backward-prefill.md` 状态在用户确认后改为「已废弃」，不得由实现者自行标记。

## 与现有 Spec 的关系

本 Spec 生效后，下列条款按表修订；未列出的规则不变。所有引用以文件名 + 规则编号 + 标题为准，不复制原文。

| 现有 Spec / 条款 | 处理 |
| --- | --- |
| `specs/canvas/timeline/timeline-preview-proxy.md` 规则 5.5「代理就绪/生成中不采样原源 anchor」 | 由本 Spec 取代：预览完全不采样 anchor；`anchor.skipProxy` 统计随规则删除。 |
| 同 Spec 非目标「不改变…anchor 质量门控」与规则 4.3「不改变…anchor 与预滚规则」 | 修订为「anchor 与预滚已由本 Spec 删除」；代理选择、变体隔离与缓存规则继续有效。 |
| 同 Spec 规则 6.1 中的 `anchor.skipProxy` | 删除该计数项。 |
| `specs/canvas/timeline/timeline-media-engine-architecture.md` 第 3 节第 12 条（Anchor 采样按需窗口化）、第 4 节第 4 条（anchor fallback 与质量门控） | 删除；预览不再产生或使用 anchor。 |
| 同 Spec 第 4 节第 8 条（连续步进与播放头帧缓存）中的 settle 预滚、方向预填参数 | 保留步进序列、ring 命中、`fillBackward` 与缓存预算；删除预滚/方向预填部分。 |
| 同 Spec 第 7 节第 1 条（内存预算）中的 anchor 预算 | 删除 anchor 记账；其余预算不变。 |
| `specs/canvas/timeline/timeline-backward-prefill.md` 全部 | 实现验收后标为「已废弃」，由本 Spec 取代；其验收 1/2/5/7 不再适用。 |
| `specs/canvas/timeline/timeline-far-jump-feedback.md` 第 6 节第 4 条「anchor 与粗帧不竞争」 | 删除；粗帧成为唯一近似来源，其余粗帧规则不变。 |
| 同 Spec 第 6 节第 1 条中对「方向预填」的保持 | 删除方向预填引用；exact 完成、ring、`fillBackward` 与粗帧规则不变。 |
| `specs/canvas/timeline/timeline-range-media-source.md` 规则 2.2 / 2.7（anchor 质量门控与按需窗口）、非目标与验收中的 anchor 引用 | 删除 anchor 引用；Range 读取、凭据、206 与错误规则继续有效。 |
| `specs/canvas/timeline/timeline-preview-texture-budget-cap.md` 中预滚/anchor 作为消费方的表述 | 同步删除；剩余 exact / scrub / 播放 / 粗帧继续满足不变量。 |
| `specs/canvas/timeline/canvas-timeline-preview-editing.md` 回归项中的方向预填引用 | 随实现删除该引用；预览编辑规则不变。 |

## 已确认决策（2026-12-13）

2026-12-13 用户回复「确认推荐项」，以下 D1–D7 按草案推荐项定稿：

1. **D1 手动降级原源路径**：同样删除 anchor、方向预填与 settle 预滚；手动降级只保证 exact 正确，不承诺原源优化基线。
2. **D2 连续 ← 兜底**：先用 A/B 数据判断；若代理路径不达标，再单独确认是否恢复「仅 step 的 settle 预滚」，不预留运行时开关。
3. **D3 A/B 门槛**：拖动上屏 p95 采用「不劣于基线 +5ms 或 +10%（取较宽者）」；连续步进 p95 先记录基线，再在 A/B 时确认阈值。
4. **D4 ring 预算**：维持 96 MiB / 120 帧；删除预填后它是上限而非预留，后续内存压力另议。
5. **D5 Spec 废弃**：本 Spec 实现验收通过后，`timeline-backward-prefill.md` 标记「已废弃」并注明由本 Spec 取代；状态变更仍由用户设置。
6. **D6 实施方式**：直接删除并做 A/B，不保留运行时 gating 开关；临时开关仅限开发分支且合入前移除。
7. **D7 范围边界**：双变体常驻、`MAX_SOURCES`、错误分类、预览错误横幅死代码不在本 Spec 内，另行处理。

## 当前状态

- 2026-12-13 用户回复「确认推荐项」，状态由「草稿」改为「已确认」；D1–D7 按推荐项定稿。
- 2026-12-13 实现完成（已随 `7f33fac5` 提交并推送）：删除 anchor 采样/存储/上屏、20ms fallback、质量门控与正向远跳 anchor 抑制；删除方向预填与 settle 预滚及 Worker `sample-anchors` / `prefetch-window`、池入口和 `prefill-plan.ts`；删除无生产消费方的 `MemoryGovernor` 与 anchor 预算。保留远跳粗帧、`rewindRing`（96 MiB / 120 帧）、`fillBackward`、交互 exact/scrub 与调度器换向抢占。
- 自动化验证：`npx tsc --noEmit` 通过；时间线测试目录 88 文件 / 1283 用例通过（单 worker）；变更文件 ESLint 无 error；`git diff --check` 无空白错误。新增回归「暂停定位稳定后不发起后台预填，连续步进只为当前目标解码」。
- 浏览器功能验证（`mtjjlqurx1qj8f`，代理已整包就绪）：往返拖动产生 6 个 scrub 目标并全部上屏，`preview.coarse.request/present` 9/9；连续 ← 步进的 11 个 keydown 对应 `engine.step` 11、`preview.request.step` 11，`frame.path.ring` 9、`frame.path.fill` 1；播放正常；dispose 快照无 `anchor.*` / `prefill.*` / `preview.preRoll.*` / `memory.anchor*` 键，控制台无本次新增错误。
- 未验证 / 缺口：A/B 上屏 p95 未重新计时（审计基线未含 p95）；400 片段项目、多视频轨、真实代理失败源与无代理 500 拦截尚未在本轮浏览器复测；Worker 数未直接计数（由代码删除与单测保证）；真人拖动手感未走查。
- 相关 Spec 条款已按第 9 节修订；复查又清理了架构图、异常边界与帧率文档中仍以现在时描述 anchor/预填/预滚的残留表述（架构图媒体池/调度器/缓存层、页面隐藏与超长视频边界、回填风险项、代理变体隔离、粗帧定义与远跳非目标）。`timeline-backward-prefill.md` 已加历史说明，状态仍为「已实现」，待本 Spec 验收通过后由用户确认改为「已废弃」。
- 2026-12-19 验收复跑：时间线/音频相关 web 测试 99 文件 / 1487 用例通过（单 worker），根项目 typecheck 与 lint 通过（0 error / 9 warning）。预览 `mtjjlqurx1qj8f` 打开时间线编辑器后，对 ruler 做 4 次分区拖动与 24 次快速合成定位，时间显示依次变化至 `00:17:04` / `00:49:09` / `01:21:15` / `02:19:04`，脚本采样 p50 63.0ms / p95 102.8ms / max 161.9ms；该数值含脚本等待且无 A/B 基线，不能替代第 8 节 p95 验收。代码核对：暂停代理窗口 4 源、播放窗口 8 源，`SourceStore` LRU 淘汰计入 `source.evict`，`session-worker` 超过 4 个活跃源时淘汰空闲源；未构造第 5 源做浏览器日志复验。400 片段、多视频轨、真实失败代理、无代理 500 拦截、Worker 直接计数与真人拖动手感仍未覆盖，`timeline-backward-prefill.md` 继续维持「已实现」。
- 实现完成并按第 8 节验收通过后，才可由用户将状态改为「已实现」；实现已随 `7f33fac5` 提交并推送，尚未完成验收。

- 2027-01-01 预览复跑（`mtxij9lscl5m0a` 时间线节点 `l-GjnXCs2faP8Pi`）：拖动与 8 次快速定位正常，关闭后 dispose 快照无 `anchor.*` / `prefill.*` / `preview.preRoll.*` / `memory.anchor*` 键；`preview.coarse.request=3` / `present=1`、`frame.path.seek=4` / `iterate=3` / `ring=1` / `current=1`，控制台无新增错误。A/B 上屏 p95、400 片段项目、多视频轨、真实失败源与 500 拦截、Worker 数直接计数及真人拖动手感仍未复测，状态保持「已确认」。

- 2027-01-01 预览复测二（`mtxij9lscl5m0a` 时间线节点 `l-GjnXCs2faP8Pi`）：
  - 播放 4s：`preview.present.playback=123`、`compositor.render=124`、`frame.request.exact=124`，无异常（未与基线对比）。
  - 连续步进：按住 ← 合成 60 次 keydown（约 2s），时间从 `00:04:02` 单调降至 `00:02:03`；统计 `engine.step=60`、`preview.request.step=60`、`preview.stepContinue=59`、`frame.path.ring=54`、`frame.path.fill=4`，无停帧到释放。
  - 粗帧：连续 8 次快速定位（3s/10s/16s/22s/28s/16s/8s/24s）产生 `preview.coarse.request=2` / `present=1` / `dropped=1`；后退拖动（25s→5s）未产生新的 coarse 统计；单次 2s→25s 正向点击本次未观察到 coarse（目标可能跨源）。
  - 生命周期：编辑器打开期间通过构造器包装直接计数 2 个 Worker，关闭后 2 个均已 `terminate`；dispose 快照无 `anchor.*` / `prefill.*` / `preview.preRoll.*` / `memory.anchor*` 键；`timeline.proxy` 快照 `media.proxy.blob.load=1` / `hit=1` / `bytes=0`（释放后）。页面隐藏、文档替换与尺寸变化未单独走查；A/B 上屏 p95、400 片段、多视频轨、真人拖动手感仍未覆盖，状态保持「已确认」。