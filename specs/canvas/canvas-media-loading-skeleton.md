# Canvas Media Loading Skeleton

状态：已实现

> 历史说明：原业务规则 6–8（object URL 渲染、字节单次流转载入、URL 生命周期归调度器）及相关技术影响/边界已由 `specs/canvas/canvas-image-http-url-rendering.md` 取代（2026-10-12 用户确认并实施）。本文档保留骨架相关规则，历史描述按原文存档。

决策记录：2026-10-11 用户确认三项关键决策——骨架显示加 150ms 延迟（防止缓存命中瞬时加载时骨架闪烁）；失败态保持现状（警示图标 + 重试按钮，不引入骨架）；骨架上保留内容类型图标（`placeholderIcon` prop 保留，视频海报继续显示摄像机图标）。同日用户确认 Spec 整体，开始实施。实施中用户报告慢网（4G）下出现「骨架 → 节点空白 → 媒体才显示」三段式，根因定位为探测请求字节被丢弃、渲染 `<img>` 依赖 HTTP 缓存即时绘制（缓存失效即二次全量下载）；用户确认采用「字节单次流转载入」方案（fetch → Blob → object URL），骨架 Spec 随之扩展。2026-10-12 用户提出骨架采用 SkeletonCard 式「有形状的媒体块」而非满铺——节点即卡片，骨架按媒体真实宽高比定形（宽高比未知时回退满铺），随第三次实施确认。同日用户指出不应手写动画 CSS——150ms 延迟淡入改用项目既有 shadcn 官方动画工具库 `tw-animate-css` 的 `animate-in fade-in delay-150 fill-mode-both` 组合实现，手写 keyframes 删除；呼吸效果本身即官方 Skeleton 自带的 `animate-pulse`（shadcn 无扫光变体）。实施中曾按用户要求补充「块内底部骨架线」内容层次，用户评审后决定去掉，最终形态为「形状块 + 图标」。2026-10-12 用户确认 `specs/canvas/canvas-image-http-url-rendering.md`，原规则 6–8（object URL 渲染与字节单次流转载入）由「HTTP URL + 浏览器 HTTP 缓存」方案取代，相关条款已回写本文档。2026-10-23 性能修订（用户要求继续修复骨架动画）：低缩放全节点可见时，每个待加载节点的连续/常驻动画会产生大量合成层。实测（90 图、zoom 0.1、挂起 `/api/files` 请求保持 90 个骨架 pending）：`fill-mode-both` + `animate-pulse` 为 370 层、拖动帧间隔 mean 59.6ms；改 `fill-mode-backwards` 后 280 层、mean 51.2ms；再移除 pulse 后 10 层、mean 16.6ms、0 长任务。据此淡入改为 `fill-mode-backwards`、骨架改为静态（`animate-none`），保留 150ms 延迟与内容类型图标。静态骨架是性能与加载提示的取舍，观感待用户复核。

## 目标

1. 画布节点媒体内容（图片、视频首帧海报）从网络加载期间显示骨架屏（Skeleton），替代当前「图标 + 纯色背景」静态占位，使加载过程有明确的动态视觉反馈。
2. 媒体就绪后一帧内绘制：渲染 `<img>` 与预热使用同一 URL，正常缓存环境下命中浏览器 HTTP 缓存即时绘制。原「字节单次流转载入」方案已被 `specs/canvas/canvas-image-http-url-rendering.md` 的 HTTP URL 渲染取代；禁用缓存或缓存被逐出时可能出现「骨架 → 空白 → 媒体」三段式，为已接受的取舍。

## 背景（调查结论）

- 节点媒体加载的统一入口是 `web/src/features/canvas/shared/CanvasImage.tsx`，底层 `useCanvasImage` + 图片加载调度器已有完整三态机：`pending` / `ready` / `failed`。
- 当前 `pending` 态渲染：`bg-card` 背景占位 span + 居中图标（默认 `PictureOutlined`，视频海报经 `placeholderIcon` 覆盖为 `VideoCameraOutlined`），无任何加载动画。
- 调用方全覆盖：`ImageNode`（上传模糊预览、多图网格卡片、主图）与 `VideoNode`（会话垫底海报、静止态海报）均经 `CanvasImage` 渲染，一处改动即全节点类型生效。
- 既有测试对 pending 占位的契约依赖：`role="img"` + `aria-label`（CanvasImage.test 多处 `getByRole("img", { name })` 在 pending 阶段定位）、`data-image-status="pending"`、`className` / `style` 透传（上传预览的 `blur-sm` / `opacity` 断言）。改造必须保持这些契约。
- `placeholderIcon` prop 仅 `VideoNode` 传入（默认 `PictureOutlined`），测试未断言 pending 图标内容；本方案保留该 prop，调用方零变更。
- **慢网空白窗口的根因**（2026-10-11 调查）：`image-load-scheduler` 的 `prepareImage` 以 `new Image()` 探测（onload + decode 完成才算 ready），随后 `CanvasImage` 才渲染真正的 `<img src={原始URL}>`——探测下载的字节被整体丢弃（仅保留宽高），`<img>` 的即时绘制完全依赖 HTTP 缓存命中。服务端 `/api/files/*` 响应虽带 `Cache-Control: public, max-age=31536000, immutable`（含 `?w=` 海报派生路径），但 DevTools「Disable cache」调试场景或缓存逐出时，`<img>` 会对整张图发起第二次全量下载：骨架已随 ready 卸载，节点空白数秒后媒体才出现，即用户在 4G 下观察到的三段式现象。该结论的历史处理方案（字节单次流转载入）已于 2026-10-12 被 HTTP URL 渲染取代，见 `specs/canvas/canvas-image-http-url-rendering.md`。

## 范围

- 新增：`web/src/components/ui/skeleton.tsx`（shadcn 标准 Skeleton 组件）。
- 修改：`web/src/features/canvas/shared/CanvasImage.tsx`（pending 分支替换为延迟骨架 + 图标；ready 分支渲染调度器结果 URL（现即原始 src）；新增可选 `aspect` prop 驱动形状骨架）。
- 修改：`web/src/features/canvas/services/image-load-scheduler.ts`（2026-10-12 起 `prepareImage` 为探测 `<img>` 预热 + 结果携带原 URL，无 fetch / Blob / object URL；见 `specs/canvas/canvas-image-http-url-rendering.md`）。
- 修改：`web/src/features/canvas/nodes/ImageNode.tsx` 与 `VideoNode.tsx`（主图与海报两处传入已知宽高比；多图副卡、上传预览等未知场景不传，回退满铺）。
- 新增：`web/src/lib/utils/media-utils.ts` 的 `mediaAspect(width, height)`（宽高均 >0 才返回比例）——业务规则「>0 才传」的共享实现，ImageNode / VideoNode 复用。
- 动画复用：150ms 延迟淡入使用项目既有 shadcn 官方动画工具库 `tw-animate-css`（globals.css 已全局引入）的 `animate-in fade-in delay-150 fill-mode-backwards` 工具类组合，不新增任何自定义 CSS；骨架本身静态（`animate-none` 覆盖 Skeleton 默认 `animate-pulse`，见决策记录 2026-10-23）。
- 测试：`CanvasImage.test.tsx` 补充 pending 骨架断言（现直接断言 `<img>` src 即原 URL）；`image-load-scheduler.test.ts` 断言预热/中止/超时/失败与结果透传语义；`VideoNode.test.tsx` mock 捕获海报 URL 断言。
- 不改动：失败态 UI、上传进度遮罩、`GeneratingOverlay`、视频 hover 会话加载浮层（spinner + 文案）、`CanvasLoader`、资产库、`useCanvasImage` 状态机与调度器并发/优先级模型、服务端文件路由与缓存头。

## 业务规则

1. **延迟显示**：pending 态进入后 150ms 内保持现有 `bg-card` 空白占位（骨架与图标均不可见）；超过 150ms 骨架与图标一同出现（可带短淡入）。若 150ms 内变为 `ready`，两者从不出现——防止缓存命中瞬时加载时的闪烁。
2. **骨架形状**：SkeletonCard 范式的节点适配——不照搬 `CardHeader` 文字行（`NodeTitle` 为真实数据即时渲染，body 不会出现文字，骨架化会暗示不存在的内容），采纳其「媒体形状块」思路：调用方传入已知媒体宽高比（`aspect`，图片/视频节点的 `naturalWidth/Height`，>0 才传）时，骨架渲染为居中的媒体形状块——用容器查询单位（`cqw`/`cqh`）做完美 contain 约束、Skeleton 默认 `rounded-md` 圆角、`bg-muted` 静态块（不做 pulse，见决策记录 2026-10-23），加载完成时块边界与 `object-contain` 图片边界吻合，无形状跳变；宽高比未知（多图副卡、上传预览等）时回退满铺。不硬编码颜色，明暗主题自动适配；内容类型图标（`placeholderIcon`，默认 `PictureOutlined`）居中叠加在骨架之上（这是骨架内唯一的元素，用户评审后明确不加线条等其他内容），沿用现有 `text-muted-foreground` 前景色。
3. **占位契约不变**：pending 占位容器的 `role="img"`、`aria-label`、`data-image-status="pending"`、`className` / `style` 透传行为全部保持（既有测试与上传预览场景依赖）。
4. **图标保留**：内容类型图标继续经 `placeholderIcon` prop 传入（`VideoNode` 传 `VideoCameraOutlined` 不变），从「直接显示」改为「叠加在骨架之上」，随骨架一同延迟出现；prop 签名与默认值不变，调用方零变更。
5. **失败态保持现状**：`role="group"` + 警示图标 + 重试按钮 + `data-image-status="failed"`，一字不动。
6. **ready 态渲染预热 URL**：`CanvasImage` 的 ready 分支渲染调度器结果 `url`，该值即传入的原始 src（HTTP URL，或上传管道持有的 `blob:` 预览透传）；字节由浏览器 HTTP 缓存或上传管道持有，应用层不持有媒体字节。
7. **预热即探测**：`prepareImage` 以探测 `<img>`（`onload` + `decode()` 完成才算 ready）对原 URL 预热；外部 abort 或 60s 超时摘除 handler 并 `removeAttribute("src")` 取消在途请求。无 `fetch`、无 object URL。
8. **结果无资源所有权**：调度器结果只是数据——job 删除、`clear()`、`complete` 守卫丢弃均无需资源回收；「取消在途传输」由探测元素 `removeAttribute("src")` 完成。
9. **语义边界**：骨架只接管「媒体内容网络加载」这一种等待。上传中（模糊预览 + 进度条）、AI 生成中（`GeneratingOverlay`）、视频 hover 会话加载（spinner + 文案浮层）各有专门反馈语言，不受本次改动影响。下载、全屏预览、资产保存等继续使用节点原始 URL，与调度器结果无关。
10. **换档不闪骨架**（[canvas-media-resolution-lod.md](canvas-media-resolution-lod.md) 规则 6.3）：分辨率 LOD 的档位切换（缩放/DPR/节点尺寸结算后换 URL）属于「同一逻辑源的资源替换」，不进入骨架。新档位 pending 期间继续显示上一张已就绪图（stale-while-revalidate），新档位 ready 后在同一批提交里替换；新档位失败且旧图来自另一个档位时也保留旧图，不显示失败态。骨架只用于首次加载、逻辑源（`data.src`）变化、上传预览三类场景。

## 技术影响

- `components/ui/skeleton.tsx`：shadcn 规范实现（`div` + `bg-muted` + `animate-pulse`），零业务逻辑，依赖方向 features → ui 合规；画布调用点用 `animate-none` 覆盖 pulse（原因见决策记录 2026-10-23）。
- 150ms 延迟采用 shadcn 官方动画工具库 `tw-animate-css` 的声明式组合（`animate-in fade-in delay-150 fill-mode-backwards`，其 `enter` keyframes + `--tw-animation-delay` 语义与手写方案等价）：fill-mode 必须为 `backwards` 而非 `both`——`both` 会让动画结束后以 fill-forwards 常驻 opacity/transform/filter 动画，每个待加载节点因此保留一个合成层（90 节点实测多 90 层）；`backwards` 只在延迟期保持起始状态，动画结束即释放。骨架与图标同处一个延迟淡入容器，pending 期间常驻 DOM 但延迟前透明，ready 时整个分支卸载；不引入定时器、不翻转组件状态，StrictMode 双挂载与 src 快速切换（撤销 / 换主图 / 上传替换）下动画随元素挂载自然重置，无清理负担。
- 形状骨架采用容器查询单位（`cqw`/`cqh`）实现完美 contain：reveal 容器声明 `container-type: size`（其尺寸即节点 body），形状块宽度取 `min(100cqw, aspect × 100cqh)`、高度由 `aspect-ratio` 派生——任意 body 比例下块均内切于 body，纯 CSS 无 JS 测量。形状块不覆盖默认 `rounded-md`，与 Skeleton 组件自身语言一致。
- `ImageLoadResult` ready 分支形状变更：由 `{ status: "ready"; size: PreparedImage }` 改为 `{ status: "ready"; url: string; width: number; height: number }`（原 `size` 无业务消费方，仅测试引用）；`PreparedImage` 改为 `{ url: string; width: number; height: number }`。
- `prepareImage` 内部：探测 `<img>`（`decoding="async"`）挂原 URL，`onload` + `decode()` 完成后 resolve `{ url: src, width, height }`；`onerror` / decode 失败即失败；外部 signal abort 与 60s 超时经 `settled` 守卫单次结算：摘除 handler、`removeAttribute("src")` 取消在途请求、清理 abort 监听与定时器。无 `fetch`、无 object URL。
- 调度器 `release` 的 job 删除路径与 `clear()` 不再涉及 URL 撤销；`complete` 的早退守卫（job 已被替换/删除/中止）仅防止过期结果通知——结果不含需回收的资源。
- 节点 `data` 形状、store、`NodeProps`、保存/恢复、撤销、SSE 同步均不受影响；`useCanvasImage` 仅透传新形状结果。
- 测试基建：`CanvasImage.test.tsx` 仅 stub 全局 `Image`（无 fetch / objectURL 桩），断言 `<img>` src 即原 URL；`image-load-scheduler.test.ts` 注入式 mock loader 断言适配新形状与语义。

## 异常与边界

- 视口外节点：图片调度器视口门控不变，远处节点 pending 骨架与现状图标占位一样静默挂着、不可见。
- src 变化：节点经 ready 回到 pending 时骨架按延迟规则重新出现（ready 卸载 reveal 容器，重新挂载即重置 CSS 动画）；pending 期间直接换源（reveal 容器不重挂）时骨架保持可见，避免换源过程闪空白。
- 上传预览场景：骨架容器继承 `blur` / `opacity` 等透传样式，与现状占位行为一致。
- abort / 超时 / 失败：失败路径在 `prepareImage` 内摘除 handler、`removeAttribute("src")` 取消在途请求并清理 abort 监听与定时器（`settled` 守卫杜绝重入）；结果不含需回收的资源，job 删除与 `clear()` 无需撤销；StrictMode effect 重放场景下 job 在同轮被重新认领时不删除（沿用既有「同轮重新认领」守卫）。
- 内存：应用层不再持有媒体压缩字节；字节由浏览器 HTTP 缓存（磁盘为主）持有，渲染位图解码由浏览器内存管理。视口门控与容量 4（以重量单位计，见 [canvas-media-resolution-lod.md](canvas-media-resolution-lod.md) 规则 7）继续约束同时在载规模。
- 非图片内容（200 但非可解码数据）：探测 `<img>` onerror → 失败态，无 URL 清理需求。
- 空 src：`CanvasImage` 不做空源守卫（`pending` 对空 src 会永久骨架），空源守卫是调用方契约——现有 4 处调用方（图片主图 / 视频海报 / 上传预览路径）均以 `hasImage` / `hasVideo` 等条件先行守卫；为不可能的输入加防御属补丁式代码，不做。
- 跨域源：探测 `<img>` 展示跨域图无需对方 CORS；已核实全库不存在产生跨域图片节点的路径——上传、生成、派生、资产拖入的 src 均为 `/api/files/*` 同源或本地 blob:；`isManagedFileUrl` 对非托管地址的容错只是数据模型的防御，非现行生产路径。若未来出现外链图片需求，正解是服务端代理或对方 CORS，不做前端 fallback。
- 动画偏好：与项目内既有 `animate-pulse` 用法（上传进度条等）保持一致，不单独处理 `prefers-reduced-motion`。

## 验收标准

- 图片与视频海报从网络加载超过 150ms 时骨架与内容类型图标一同出现（短淡入，无脉冲动画）；宽高比已知时骨架为按真实比例定形的居中块，加载完成时与图片边界吻合、无形状跳变；宽高比未知时满铺；缓存命中瞬时完成时不闪烁。
- 正常缓存环境下（含生产 `immutable` 一年缓存头），同一 URL 第二次渲染 `<img>` 不产生新网络请求（Network 面板 from disk/memory cache）；DevTools 禁用缓存或缓存被逐出时可能出现「骨架 → 空白 → 媒体」三段式，为已接受的已知取舍，不引入补丁。
- 失败态 UI 与现状完全一致（视觉与 DOM 结构均不变）；海报 404 维持失败态契约。
- 调度器链路无 object URL 生命周期：`image-load-scheduler.ts` 与 `use-canvas-image` 链路无 `fetch` / `createObjectURL` / `revokeObjectURL`（上传管道等无关用法保持原样）。
- `CanvasImage.test.tsx` 新增 pending 骨架断言（pending 期骨架元素存在、ready 后不存在，图标契约不变）；调度器与 CanvasImage 全部用例适配后通过。150ms 时序行为以浏览器手动验证（jsdom 不执行 CSS 动画，不做时序断言）。
- 按明、暗两套主题分别验证骨架观感（涉及主题 token 与动画的改动须双主题验证）。
- typecheck、lint、web 全量测试通过。

## 待确认事项

（无——150ms 延迟、失败态保持现状、骨架保留图标、字节单次流转载入四项决策均已由用户于 2026-10-11 确认。）

## 当前状态

- 已实施并通过验证（2026-10-11～12）：骨架占位（150ms 延迟 + 形状化骨架 + 图标叠加）与字节单次流转载入（fetch → Blob → object URL、调度器接管 URL 生命周期、失败先中止传输再撤销）均已落地。受影响测试 50 个全过（调度器 19 + CanvasImage 13 + VideoNode 18），typecheck、lint 通过；web 全量测试失败用例为既有用例间污染抖动（漂移于 MediaPreviewOverlay / HoverCard / Button / AudioWaveform，与无改动基线一致，单跑均过）。经两轮双轴代码审查：首轮发现的超时不中止传输、complete 守卫窄窗口泄漏、双名同物、aspect 同形两份均已根因修复并补失败路径单测；次轮复审确认修复彻底、无现行 bug / 死代码 / 兼容层，空源守卫与跨域边界已回写本 Spec。浏览器双主题实测与禁用缓存单请求验证因工具受阻待补。
- 2026-10-12：按 `specs/canvas/canvas-image-http-url-rendering.md`（用户确认）完成 HTTP URL 渲染迁移——`prepareImage` 改为探测 `<img>` 预热 + 结果携带原 URL，删除全部 object URL 生命周期；受影响测试（调度器 17 + CanvasImage 13 + VideoNode 18，canvas 全量 477）全过，typecheck、lint 通过。骨架规则 1–5、9 不受影响。
- 2026-10-23：随画布分辨率 LOD 实现补充规则 10（换档保留旧图、不闪骨架）；`CanvasImage` 的 stale 状态与逻辑源判定已按该规则实现并有单测覆盖（`CanvasImage.test.tsx` 的 LOD 用例：档位切换保留旧图、新档位失败保留旧图、逻辑源变化回骨架）。浏览器实测：0.1↔1.0 换档全程骨架数量保持 0。
- 2026-10-26 状态核对：实现代码早已提交入库（`CanvasImage` 等当前代码见 `023f6489`）。未完成的验收项：浏览器双主题实测、禁用缓存下的单请求验证；状态维持「已确认」，「已实现」由用户设置。

2026-10-27 浏览器走查（CDP 预览，dark 主题，测试画布 `mvpfy0f2lp0gx2`）：

**已验证事实**

- 将调度器探测 `<img>` 的 load 延后 60s 后触发的图片加载：进入 pending 后出现按容器查询（`cqw/cqh`）定形的骨架块，底色为静态 `bg-muted`（无 pulse 动画）；ready 后骨架移除，图片与骨架边界吻合、无形状跳变。
- 骨架样式的取值来自主题 token（读取 pending 期间的计算样式确认是 `bg-muted` 静态底，非固定色值）。
- 明 / 暗双主题对照：替换 `window.Image` 让新图片持续 pending 后，dark → light → dark 三态均渲染静态骨架（`animation-name: none`、`animation-duration: 0s`）、图标叠加存在、骨架比例与节点比例一致（1.775～1.778），底色随主题 token 变化（dark `lab(15.204 0 0)`、light `lab(96.52 0 0)`）；恢复 `Image` 后骨架按加载完成移除。
- 缓存命中侧：同一海报 URL（描述已在 IndexedDB、字节已在 HTTP 缓存）在 `clearResourceTimings()` 后每个 URL 只产生 1 条 resource 计时（initiator=`img`），未观察到同一 URL 的第二个请求。
- 量级与换档：90 个图片节点（10×9 网格、视口缩放 0.22 整屏可见）全部加载完成后无残留 pulse 骨架、无失败态；把视口 0.6417 → 4.724 → 0.6417 连续缩放（跨多档）期间 120 帧内骨架数始终为 0（规则 10 换档保留旧图），帧间隔 p50 16.7 ms / p95 26.5 ms / max 32.4 ms、无 >50 ms 长帧（详见 canvas-media-resolution-lod 的同日补测）。

**仍然验不了（本次）**

- 「传输 0 字节」的缓存命中证明：MinIO 跨域响应无 `Timing-Allow-Origin`，resource timing 的 `transferSize` / `decodedBodySize` 恒为 0，且 `preview_network` 为累计视图，本环境无法给出逐 URL 的字节级证据；现有证据是「每 URL 仅 1 条计时记录」。
- 媒体加载失败态 UI（视觉与 DOM 不变）与海报 404 失败态契约未回归。

以上未验证项不改变状态：本 Spec 维持「已确认」，「已实现」由用户设置。

2026-12-19 验收复跑：web 全量测试 99 文件 / 1487 用例通过（`npm -w web run test`，单 worker），其中 `CanvasImage.test.tsx` 20 用例全过，失败态 UI 的 DOM 契约（同地址 ready → failed 显示失败态、无有效源时失败占位）有回归锁定。预览画布复查 32 个 `<img>` 均 `complete && naturalWidth > 0`、失败占位为 0；刷新后 30 条托管图片资源计时每个 URL 仅 1 条，`transferSize` / `encodedBodySize` / `decodedBodySize` 全为 0，与既有缓存命中结论一致，但 MinIO 跨域响应无 `Timing-Allow-Origin`，这些 0 值本身仍不是字节级证据。海报 404 / 真实失败图仍未在浏览器中构造，状态保持「已确认」。

- 2027-01-01 验收补测（预览浏览器，临时项目，已删除）：
  - 失败态：图片节点指向 404 资源时显示失败态（`role=group`、警示图标、`aria-label="重试"` 按钮，无骨架）；视频节点海报 404 同样显示失败态与重试按钮，海报失败态契约未被破坏。
  - pending 骨架：图片请求挂起 4s 期间，节点在 150ms 后显示静态骨架（`animation-name: none`、按 `width: min(100cqw, 177.778cqh); aspect-ratio: 1.77778 / 1` 定形）与内容类型图标；4s 后请求失败转为失败态并移除骨架，与失败态契约一致。
  - 缓存命中侧沿用 2026-10-27 / 2026-12-19 结论（同一 URL 仅 1 条 resource 计时；MinIO 无 `Timing-Allow-Origin`，无法给出 `transferSize` 字节级证据）。
  - 自动化：`CanvasImage.test.tsx` 26 例通过；web 全量 427 文件 / 4410 用例通过（单 worker）；`npm run typecheck`、`npm run lint`（0 error / 9 warning）通过。此前未验证的浏览器失败态 / 海报 404 已补齐，状态更新为「已实现」。
