# Timeline Sprite Filmstrip（时间线雪碧图胶片条与统一视频雪碧图）

状态：已实现（2026-12-13 起草并按用户决定统一视频雪碧图；同日实现、提交 e6eea35d，完成验收走查含 ≥10 分钟长代理补验，用户确认标记「已实现」。）

## 目标

1. 统一视频雪碧图：一个源只保留一份雪碧图产物，同时服务画布截取/帧条面板与时间线胶片条；未来静态缩略图消费方复用同一产物，不按消费方新增配方。
2. 胶片条缩略图的基础层改用雪碧图，消除「铺满轨道 ≈ 按轨道宽度把代理读一遍」的带宽与客户端解码开销，适配公网多用户规模。
3. 保留有界回退：雪碧图未就绪、读取失败或采样密度不足以覆盖当前缩放时，胶片条只对**可见窗口**使用既有代理解码路径补帧。
4. 画布截取/帧条面板迁移到新几何：从「平铺全部格」改为「按时间选最近格」，显示槽数与面板视觉保持不变。
5. 不改变预览、播放、音频、波形与导出的现行契约；雪碧图只是静态缩略图的表现层产物。
6. 复用既有 `media-renditions` Bundle、配方摘要、队列与 GC，不新增表、路由或队列，也不新增第二套雪碧图配方。

## 范围

- 升级既有 `sprite.storyboard` 配方与渲染器：格数上限、格高驱动的几何、多行拼图与元数据扩展。
- 画布 `FrameStripPanel` / `ClipStripPanel` 与 `useVideoPreviews` 的适配：按元数据取格几何、按时间选最近格、支持多行裁格。
- 时间线胶片条的基础层渲染、最近格命中、密度判据与代理解码回退。
- 胶片条雪碧图的加载、并发、缓存预算、页面隐藏、关闭与源变化释放。
- 失败语义：雪碧图失败只影响缩略图并回退解码，不标记编辑源失败；代理解码失败沿用单一代理源规则。
- 相关单测、服务端渲染与登记测试、浏览器网络/带宽/占位/缩放/失败验收，以及受影响 Spec 的条款修订。

## 非目标

- 不改变预览帧、播放视频、播放音频、波形、导出与纯音频 m4a、图片/文本的任何现行路径。
- 不改变时间线文档 schema、片段模型、裁剪/变速/关键帧规则、胶片槽位几何、63 块上限与可见窗口规划。
- 不新增第二套视频雪碧图配方；未来消费方的密度/尺寸差异通过采样与回退解决，不通过新增配方解决。
- 不引入客户端转码或浏览器端雪碧图生成；胶片条不建立 `<video>` 元素。
- 不新增数据库表、字段、迁移（配方参数更新除外）、路由或队列。
- v1 不做多级 LOD、分片雪碧图、按窗口懒加载分片与 CDN；超长片段高倍缩放的完整覆盖由代理解码回退承担。
- 不移除既有代理解码管线：它保留为回退与深度缩放补帧路径。
- 不改变图片片段海报条、音频波形与 `audio.m4a` 路径。
- 不保证跨 ffmpeg 构建的字节一致；摘要只标识配方。

## 术语

| 术语 | 含义 |
| --- | --- |
| 统一视频雪碧图 | 由代理派生、按等间隔采样并拼成网格的静态 WebP；所有视频静态缩略图消费方共用这一份产物 |
| 采样格（cell） | 雪碧图中的单个缩略图；第 i 格代表源时间 `(i + 0.5) × duration / count` 秒附近的一帧 |
| 采样间隔 | `duration / count`（源秒）；决定最近格的时间误差上界 |
| 槽位（tile） | 时间线胶片条按现有几何规划出的一个缩略图块（10.15.2 的采样块）；本 Spec 只替换其内容来源 |
| 显示槽 | 画布截取/帧条面板在固定轨道上实际绘制的缩略图位（当前最多 20 个），每个显示槽按时间选最近格 |
| 基础层 | 满足密度判据时由雪碧图渲染的胶片内容 |
| 回退解码 | 雪碧图不可用或密度不足时，对可见窗口使用既有 `CanvasSink` 代理解码路径 |

## 背景与已验证事实

1. 现行雪碧图（2026-12-13 代码核对）：`sprite.storyboard` 按 `count = clamp(ceil(duration/0.5), 8, 20)` 整段等距采样，格宽固定 160 px（高度按源宽高比推导），单行 `tile=count×1`，WebP 质量 78；20 格实测约 29 KB。它由代理派生，供画布截取/帧条面板使用。
2. 现行画布面板：`FRAME_TRACK_WIDTH = 1000`、`FRAME_TRACK_HEIGHT = 56`；两个面板把**全部** `count` 格平铺在轨道上（每格宽 `1000/count`），按 `index × cellWidth` 从雪碧图裁格，且假设单行；`useVideoPreviews` 从图片实际宽度推导 `count`。
3. 现行时间线胶片条：客户端 `CanvasSink.canvasesAtTimestamps` 从单一代理解码；每片段最多 63 块，块高 62 CSS px，解码高 64 逻辑 px × DPR（钳制 ≤2），JPEG 质量 0.72，缓存 64 MiB，并发 1，只规划可见窗口（外扩 256 px）相交的块；缩放范围 4–200 px/s。
4. 此前实测（2026-12-12）：3×60s 时间线冷开 110.3 MB / 36 请求，其中胶片条 82.6 MB，是打开开销的绝对主导。批量稀疏解码已降低重复读取，但铺满轨道仍接近按轨道读一遍代理。
5. 既有媒体管线：一个 Bundle = 一个代理行 + 零到多条雪碧图行；本轮统一方案只保留一行雪碧图，`(sourceKey, kind, digest)` 唯一与 Bundle 机制不变（`media-rendition-pipeline.md` 规则 1.2、2.1、3.2）。
6. 按常量推导（未做浏览器实测）：片段槽位时间跨度 = `max(tileWidth / pxPerSec, 片段时长 / 63)`。短片段或低缩放时由 `tileWidth / pxPerSec` 决定；长片段或高缩放时由「片段均分 63 块」决定，与缩放无关。16:9 自然槽宽约 110 CSS px，9:16 约 35 px。统一雪碧图默认 64 格与胶片 63 块几乎一一对应，时间密度在各缩放档位基本满足；长片段或高缩放把槽位拉宽后，格图会被放大，空间分辨率通常先于时间密度触发解码回退。
7. 参考产品（此前核查，未在本轮复核）：LibTV 时间线缩略图使用服务端雪碧图；即梦使用 mediabunny `UrlSource` Range 客户端解码。两者都避免整包下载，但缩略图成本归属不同（O(源) vs O(用户)）。
8. 签名直连 URL 有有效期且跨会话会轮换（`storage-signed-direct-delivery.md` 不变）；雪碧图字节的跨会话缓存需要独立设计，不能依赖 HTTP 缓存命中。
9. 现有雪碧图若直接给胶片条使用会过于稀疏（60s 视频仅 20 格 ≈ 3s/格；10min ≈ 30s/格），且 160px 宽格（16:9 为 90px 高）低于胶片条 128px 物理解码高；这正是升级为统一配方的原因，而不是新增第二套配方。

## 业务规则

### 1. 单一统一雪碧图产物

1.1 全系统只保留一个视频雪碧图配方/产物：沿用既有 id `sprite.storyboard`，kind 为 `sprite`、从代理派生；升级其参数、格几何与渲染器版本。不新增 `sprite.filmstrip` 等按消费方拆分的配方。
1.2 每个源在同一 Bundle 内仍只有一行雪碧图；画布截取/帧条面板、时间线胶片条与未来静态缩略图消费方共享这一产物，各自按时间采样格。
1.3 未来消费方仅在媒体类型不同（如非视频）或产物格式不同时才允许新增配方；仅缩略图密度/显示尺寸差异必须通过消费方采样与回退解决，不新增配方。
1.4 `POST /api/files/video-previews` 响应沿用 `sprite` 件，新增几何字段 `cell_height`、`columns`、`rows`；既有 `count`、`cell_width`、`duration`、`fps`、`truncated`、`declared_duration` 语义不变。属增量契约，不新增 `filmstrip_sprite` 字段。
1.5 生成随 Bundle 顺序执行：代理就绪后生成雪碧图（`media-rendition-pipeline.md` 规则 3.3「执行顺序」）；雪碧图失败不影响代理。雪碧图失败只影响静态缩略图（规则 5/6），不作为编辑源失败。

### 2. 采样与几何

2.1 采样：等间隔覆盖代理可解码时长，格数 `count = clamp(ceil(proxyDuration / secondsPerFrame), minFrames, maxFrames)`；第 i 格代表 `(i + 0.5) × duration / count` 秒（沿用既有格中心采样），不额外 seek。
2.2 格尺寸：由格高驱动——`cellHeight` 以物理像素表达，默认 128（同时覆盖胶片条 64 逻辑高 × DPR≤2 = 128 与画布面板 56 CSS 高 × DPR≤2 ≈ 112 的需要）；格宽按源显示宽高比推导并取偶数，不放大源。
2.3 排布：多行网格；单张图同时受 WebP 尺寸上限与客户端解码内存预算约束；建议单张解码面积 ≤ 约 2 MP。响应与元数据必须给出 `count`、`cell_width`、`cell_height`、`columns`、`rows`，客户端不得按代码常量猜几何，也不得从图片宽度反推总格数（多行时宽度只等于列数 × 格宽）。
2.4 时间基：格时间相对源起点；裁剪、变速后的源时间映射沿用现有胶片计划（`canvas-timeline-node.md` 10.15.3.2）；代理覆盖可编辑范围按 `timeline-proxy-only-editing.md` 规则 4.7，不覆盖时按该 Spec 的源不可用规则占位，不使用部分雪碧图。
2.5 默认参数（2026-12-13 用户确认）：`secondsPerFrame 0.5`、`minFrames 8`、`maxFrames 64`、`cellHeight 128`、`format webp`、`quality 78`；若走查证明需要调整，先回写本节并重新确认。按此参数：60s 片段约 0.94s/格；10min 片段约 9.4s/格；16:9 单张约 1824×1024（≈1.9 MP、解码约 7.1 MiB），估算字节约 150–250 KB（按既有 20 格 29 KB 线性外推，未实测）。
2.6 极短视频按 `minFrames` 取格；源无视频流、无法解码或元数据非法时按既有失败规则处理，不生成半成品雪碧图。

### 3. 时间线胶片条

3.1 基础层：片段胶片槽位（几何、块数、窗口与回退规则沿用 `canvas-timeline-node.md` 10.15.3.2–10.15.3.5、10.15.12、10.15.13）按槽位采样时间选择最近格渲染；同一源的所有片段共享同一张雪碧图与同一份几何。
3.2 命中判据（时间密度）：槽位对应的源时间跨度 ≥ 采样间隔时使用雪碧图；最近格的时间误差 ≤ 半个采样间隔（也必然 ≤ 半个槽位跨度）。槽位跨度 < 采样间隔时，相邻槽位会取到同一格，该槽位改用既有代理解码路径补帧（仅可见窗口内、按既有批量稀疏解码与缓存）。
3.3 命中判据（空间密度）：槽位按当前缩放与 DPR 需要的物理宽度 ≤ 格宽 × 允许上采样系数（1.25，2026-12-13 用户确认）时才使用雪碧图，避免粗格被放大成模糊图；超出时该槽位改用代理解码。格高 128 与 `cellWidth = 128 × 显示宽高比` 在槽位取自然宽（`displayTileWidth = tileWidth`）且 DPR ≤ 2 时刚好覆盖解码尺寸；长片段或高缩放把槽位拉宽后，空间判据通常先于时间判据触发回退。
3.4 缩放不受影响：缩放范围（滑块 20–200 px/s、fit 最低 4 px/s）、fit/手势/快捷键、槽位几何、63 块上限、可见窗口、显示计划/解码计划分离与 150ms 防抖全部保持现状；雪碧图只改变槽位内容来源。缩放跨过雪碧图/解码阈值时槽位不重排、不卸载整层、不出现空白或闪烁，内容在原 tile 内切换。
3.5 未就绪/失败回退：雪碧图处于 `pending`/`running` 或读取失败时，胶片条按现有代理解码路径工作，不显示空白；雪碧图失败不是源失败，不触发重试入口，也不影响预览、播放、音频与波形。
3.6 手动降级：胶片条优先使用已就绪的雪碧图（代理派生、内容与原源一致）；雪碧图不可用时按既有手动降级规则从原源 Range 解码。预览、播放、音频仍按手动降级统一使用原源，胶片条内容源不改变该语义。
3.7 槽位缺内容时的既有回退不变：优先复用已显示的最近块，其次片段海报；不新增请求、不写雪碧图缓存键。
3.8 胶片条不读取原源（手动降级除外）、不为胶片条建立 `<video>` 元素；导出挂起、裁剪预览只读缓存与换位浮层首帧快照语义不变。

### 4. 画布截取/帧条面板

4.1 显示槽：`FrameStripPanel` / `ClipStripPanel` 不再把 `count` 全部格平铺；显示槽数沿用当前视觉——`min(count, 20)`，即长视频仍显示 20 格、短视频按实际格数显示。每个显示槽按自身时间取最近格。
4.2 裁格：按 `columns`、`rows`、`cell_width`、`cell_height` 计算行列；`background-position` 取 `-(col × cell_width) × scale`、`-(row × cell_height) × scale`，`background-size` 为整张雪碧图按同一 `scale` 缩放；不得假设单行。
4.3 `useVideoPreviews` 的 `count` 与 `frameWidth` 必须来自响应元数据（`count`、`columns`、`rows`），并与已加载图片尺寸做一致性校验；不得再以 `图片宽度 / cell_width` 推导总格数。画布面板的显示槽数与轨道几何常量不变。
4.4 面板的定位、播放头、时间码、选区拖拽与代理就绪门控不变；仅缩略图内容来源与格映射变化。短片段（`count < 20`）显示格数与内容与今天一致，长片段显示同样 20 个槽位但每格来自更密的统一雪碧图。
4.5 未来消费方：按同一份 `count/cell_width/cell_height/columns/rows` 与时间映射自行采样；不新增配方。

### 5. 加载、缓存与生命周期

5.1 触发与去重：胶片条只对相交片段加载雪碧图，且源状态结算后才加载；同一源在同一页面会话内最多发起一次雪碧图 GET（失败重描述见 6.1），离屏片段不加载、不预取。画布面板继续由面板打开触发状态查询与雪碧图加载。
5.2 优先级与并发：胶片条可见片段优先；建议全局并发 2；不为离屏或远景片段加载雪碧图。
5.3 缓存：按逻辑产物 URL + 几何缓存已加载图像；建议预算 64 MiB（与现有胶片缓存同量级），LRU 淘汰；跨会话只做会话内缓存（2026-12-13 用户确认；签名 URL 会轮换，不做 IndexedDB 持久化）。画布面板与胶片条在同一页面会话内可共享同一份已加载图像。
5.4 页面隐藏：暂停并发起新读取与轮询，取消在途雪碧图读取并丢弃迟到结果，保留已加载图像；恢复可见后按需重新加载或复用（沿用 `timeline-proxy-only-editing.md` 规则 7.4 的隐藏语义）。
5.5 关闭/换源/切换编辑源：取消在途读取、释放图像与缓存条目、释放逻辑 URL；不残留 Worker 或计时器。源版本变化按新源重新加载。
5.6 同一源并发消费：多个片段/面板/多次重渲染共享同一在途请求与同一缓存条目，不重复解码同一张图。

### 6. 失败与错误

6.1 雪碧图读取 401/403/404 或签名过期：由现有源解析层重新描述一次；仍失败时，胶片条回退代理解码，画布面板按既有「雪碧图不可用」路径显示空轨道；均不标记源失败、不无限重试。
6.2 回退路径的代理解码失败仍按 `timeline-proxy-only-editing.md` 规则 6.1 上报源失败，显示占位与失败/重试；手动重试成功后胶片条重新评估雪碧图与解码。
6.3 雪碧图服务端生成失败：胶片条长期走解码回退，画布面板保持空轨道；不新增用户可见错误入口，记录可观测性原因。代理已就绪时预览/播放与截取操作仍可用。
6.4 雪碧图与代理都不可用：按源状态显示占位/失败，手动降级入口按既有规则提供。
6.5 雪碧图配方参数变化：新摘要生成新图；旧图在宽限期内可继续被已签发 URL 读取，客户端按新响应的 URL 切换。

### 7. 与单一编辑源、导出的关系

7.1 雪碧图是表现层静态产物：不建立解码会话、不参与 A/V 同步、不参与编辑源选择，不构成第二个编辑源。
7.2 预览、播放、音频与波形仍按 `timeline-proxy-only-editing.md` 使用单一代理编辑源（或手动降级后的原源）；缩略图内容源不改变该不变量。
7.3 导出继续使用原源，雪碧图不得进入导出计划；导出字节、时长、音画与改动前一致。
7.4 图片片段海报条、文本、纯音频 `audio.m4a` 不变。

### 8. 服务端

8.1 沿用 `sprite.storyboard` 单一配方：升级代码默认参数（应用可选 `cellHeight`，`maxFrames` 提到 64 等）并递增雪碧图 renderer 版本（拼图改为多行、格宽由格高推导，命令语义变化）；已部署环境通过数据迁移 UPDATE 既有配方行（2026-12-13 用户确认），播种仍只插入缺失行。
8.2 登记与接口：`ensureRenditionsForSource` 与 Bundle 结构不变（仍一代理一雪碧图）；响应按行内 `metadata` 返回新增几何字段，不在路由中按代码常量拼几何。
8.3 渲染：雪碧图从代理派生（`media-rendition-pipeline.md` 规则 3.3、6.4「雪碧图渲染」）；支持按 `cellHeight` 推导格宽与多行网格，沿用 `runFfmpegHeavy` 的超时、取消与 stderr 脱敏；元数据写入 `count/cell_width/cell_height/columns/rows/size`。
8.4 superseded GC：配方与 renderer 版本变化产生新摘要；旧摘要行在宽限期后按先对象后行回收（`media-rendition-pipeline.md` 规则 7.6）。
8.5 不新增表、字段或迁移（配方参数更新除外）、路由或队列；不新增第二次源解码。

### 9. 可观测性

9.1 客户端统计至少包含：`filmstrip.source.sprite`、`filmstrip.source.decode`、`filmstrip.sprite.bytes`、`filmstrip.sprite.fallback`（原因：未就绪 / 读取失败 / 密度不足）；画布面板沿用现有雪碧图状态统计。
9.2 服务端日志与指标沿用 `media` 事件，记录新配方摘要与几何；不记录媒体内容、签名参数或逐帧内容。
9.3 验收必须区分雪碧图请求、代理解码 Range 请求与占位，不以单一请求数代替。

## 技术影响

### 服务端

| 模块 | 处理 |
| --- | --- |
| `server/services/media/profiles.ts` | `sprite.storyboard` 默认参数升级（可选 `cellHeight`、`maxFrames` 64 等）；`spriteParamsSchema` 支持 `cellHeight`（与 `cellWidth` 二选一）；雪碧图 renderer 版本递增 |
| `server/services/storage/video-frames.ts` | `createFrameSprite` 支持格高推导格宽与多行 `tile`；元数据几何由调用方传入 |
| `server/services/worker/media-render-worker.ts` | 雪碧图渲染按新几何执行；元数据写入 `cell_height`、`columns`、`rows` |
| `server/http/routes/video-previews.ts` | `sprite` 件响应增加几何字段；仍每个 Bundle 一条雪碧图产物行（网格本身可为多行），Bundle/入队/重试逻辑不变 |
| `server/services/media/renditions.ts` | 结构不变；确认 superseded 活跃摘要随新配方自然更新 |
| 部署 | 既有 `media_profiles.sprite.storyboard` 行需通过数据迁移 UPDATE 到新参数（2026-12-13 用户确认）；旧雪碧图由 superseded GC 回收 |

### 前端

| 模块 | 处理 |
| --- | --- |
| `web/src/features/canvas/api/file-api.ts`、`video-preview-payload.ts` | `sprite` 件类型与运行时校验增加 `cell_height`、`columns`、`rows`；既有字段不变 |
| `web/src/features/canvas/hooks/use-video-previews.ts` | 以元数据为准返回 `count`/几何；不再从图片宽度推导总格数；一致性校验 |
| `web/src/features/canvas/editing/FrameStripPanel.tsx`、`ClipStripPanel.tsx` | 显示槽 `min(count, 20)`、按时间选最近格、多行裁格；面板视觉与交互不变 |
| `web/src/features/canvas/timeline/source/proxy-status-page.ts`、`editor/timeline-proxy-sources.ts` | 状态结算携带雪碧图描述（含几何）；仍按源单飞、去重与失败回写 |
| `web/src/features/canvas/timeline/editor/filmstrip.ts` | 槽位→最近格映射、密度判据与雪碧图内容计划；既有块几何与 tick 规则不变 |
| `web/src/features/canvas/timeline/editor/TimelineClipFilmstrip.tsx`、`filmstrip-runtime.ts`、`filmstrip-proxy-source.ts` | 基础层渲染雪碧图；未就绪/失败/密度不足回退既有解码订阅；缓存与释放 |
| `PlaybackEngine`、音频、波形 | 不变 |

### Spec 修订（实现落地时同步执行）

以下修订随本 Spec 实现同步落地；在此之前，旧 Spec 条款仍描述现行实现，旧 Spec 状态不变。

- `media-rendition-pipeline.md`：规则 1.1「媒体配方表」的 `sprite.storyboard` 默认播种升级、规则 1.5「`metadata` JSON 形态」与规则 4.2「响应」增加几何字段、规则 2/7.6 说明 renderer 版本与摘要变化；规则 5.2「面板」、5.3「时间线胶片条消费」与 5.4「时间线代理消费」按本 Spec 修订胶片条/面板的雪碧图消费语义。仍是每源一条雪碧图产物行，不改 Bundle 与队列。
- `timeline-proxy-only-editing.md`：规则 5.2「视频胶片条只从代理解码、不使用雪碧图」与规则 6.1 相关表述改为「胶片条基线使用代理派生雪碧图、解码作为回退与深度缩放补帧」；单一编辑源不变量与「优化失败不标记源失败」的原则（该 Spec 规则 7.7）不变。
- `canvas-timeline-node.md`：10.15.1.1、10.15.2.1（「不是雪碧图」）、10.15.3.3.1、10.15.3.6（含第 3 条「只消费代理件」）、10.15.6.1/4、验收 56、10.15.10 决策 2、非目标与关系段改为引用本 Spec；槽位几何、窗口、缓存、逐块回退与性能验收不变。
- `client-video-editing.md` 中画布面板雪碧图消费条款：明确面板按时间选最近格、支持多行几何；面板可用性与失败语义不变。
- `specs/README.md`：本 Spec 索引项（已添加）。

## 异常与边界

| 情况 | 行为 |
| --- | --- |
| 雪碧图 pending/running | 胶片条走既有代理解码回退；画布面板显示加载态；就绪后按响应 URL 切换，不重载文档、不重置播放头 |
| 雪碧图 failed | 胶片条长期解码回退；画布面板空轨道；不标记源失败、不增加重试 UI |
| 雪碧图读取 401/403/404 | 重描述一次；仍失败按上两行处理 |
| 代理解码回退失败 | 按单一代理源规则上报失败并占位 |
| 槽位跨度 < 采样间隔 | 该槽位代理解码补帧；不显示重复格 |
| 长片段（10min+）高倍缩放 | 雪碧图覆盖概览与中低缩放，高倍缩放由可见窗口解码补帧 |
| 竖屏/超宽源 | 格宽按宽高比推导；单张面积受预算约束 |
| 画布面板短片段（count < 20） | 逐格显示，与今天一致；长片段显示 20 个槽位、每格取最近格 |
| 手动降级 | 胶片条优先雪碧图，缺失时原源 Range；预览/播放/音频仍用原源 |
| 页面隐藏 | 暂停新读取、取消在途、保留已加载图；恢复后按需重载 |
| 编辑器/面板关闭 | 取消在途、释放图像/缓存/URL，无残留 |
| 源版本变化/替换 | 取消旧源读取，按新源重新加载 |
| 签名 URL 过期（会话内） | 重描述一次；失败按雪碧图失败处理 |
| 配方变更 | 新摘要新图；旧图宽限期内仍可读；已部署配方行需 UPDATE |
| 极短视频 | 按 `minFrames` 取格；画布面板逐格显示 |
| 截断源/代理不覆盖 | 按单一代理源规则占位或手动降级，不使用部分雪碧图 |

## 验收标准

1. **概览零代理读取**：铺满一条轨道时胶片条只请求统一雪碧图，不产生视频代理 Range/Blob 解码；以 Network 归属与统计 `filmstrip.source.sprite` / `filmstrip.source.decode` 双重确认。
2. **带宽下降**：同一时间线冷开，胶片条下载字节从代理量级降到雪碧图量级；记录雪碧图字节、回退解码字节与原始基线对比。
3. **缩放正确**：低/中缩放由雪碧图渲染且格与源时间对应；高倍缩放在时间与空间密度判据下只对可见槽位解码补帧，无整段代理读取、无错位格。
4. **画布面板**：长视频显示 20 个槽位、短视频逐格显示；格内容按时间取最近格且多行裁格正确；面板定位、播放头、时间码、选区拖拽与失败/加载状态与改动前一致。
5. **首开与就绪**：代理就绪、雪碧图尚未就绪时胶片条以回退解码显示、画布面板显示加载态；雪碧图就绪后原位切换，不重载、不重置播放头/选择/滚动。
6. **失败回退**：注入雪碧图 404/500 时胶片条回退解码，画布面板保持空轨道，预览/播放/音频不受影响、源不标记失败；代理解码失败仍按既有规则占位与重试。
7. **手动降级**：降级后胶片条优先雪碧图；雪碧图不可用时原源 Range 解码；预览/播放/音频统一使用原源。
8. **生命周期**：页面隐藏无新雪碧图请求，恢复后按需加载；关闭编辑器/面板后无图像/URL/计时器/Worker 残留；400 片段多轨只加载可见片段。
9. **几何与内存**：多行网格裁剪正确（含竖屏/超宽/DPR2）；单张雪碧图与 LRU 预算有界，解码内存不超过设定预算；客户端不使用图片宽度反推总格数；空间密度按 DPR 生效，格不被超过允许系数放大。
10. **服务端**：同一 Bundle 仍只生成一份雪碧图；配方与 renderer 版本变化产生新摘要并重建；同一源并发请求只生成一次；旧摘要按宽限期回收。
11. **契约**：响应增量字段不破坏既有客户端；非视频源、外部 URL、失败源行为不变。
12. **自动化**：`npm run typecheck`、变更文件 ESLint、timeline 与画布面板定向 Vitest（单 worker）、相关 server 测试、`npm run check:spec-links`、`git diff --check` 通过。
13. **浏览器走查**：真实短代理、长代理（≥10min）、400 片段/多轨、竖屏、DPR2、页面隐藏、雪碧图失败、手动降级、画布截取/帧条面板各一轮；记录 Network 归属、字节、回退次数、占位时长与长任务。

## 决策记录

1. **2026-12-13 用户决定「统一雪碧图」**：不新增 `sprite.filmstrip` 配方；升级唯一 `sprite.storyboard` 配方，画布截取/帧条面板允许改造为按时间选最近格。理由：避免每出现一个雪碧图消费方就新增一套配方，保持「一个源一份雪碧图产物」。
2. **画布面板显示槽数**：沿用 `min(count, 20)`；长视频 20 个显示槽、短视频逐格显示（2026-12-13 按推荐确认）。
3. **默认参数**：`secondsPerFrame 0.5`、`maxFrames 64`、`cellHeight 128`、`quality 78`、单张 ≤ 约 2 MP、空间上采样系数 1.25（2026-12-13 按推荐确认）。64 格与胶片 63 块几乎一一对应，是时间密度在各缩放档位基本满足的原因。
4. **雪碧图失败语义**：胶片条静默回退代理解码，画布面板保持既有「雪碧图不可用」状态（不显示缩略图）；均不标记源失败、不自动无限重试（2026-12-13 按推荐确认）。
5. **跨会话缓存**：v1 只做会话内缓存，不做 IndexedDB 持久化（2026-12-13 按推荐确认；签名 URL 会轮换）。
6. **手动降级下的胶片条**：优先使用已就绪雪碧图，缺失时才从原源 Range 解码（2026-12-13 按推荐确认）。
7. **配方行升级方式**：实现时用数据迁移 UPDATE 既有 `media_profiles.sprite.storyboard` 行并递增雪碧图 renderer 版本（2026-12-13 按推荐确认），不用维护脚本。

## 待确认事项

无。2026-12-13 用户回复「按推荐确认」，原 1–6 项已按推荐定稿并记入「决策记录」。

## 与现有 Spec 的关系

| 现有 Spec / 条款 | 处理 |
| --- | --- |
| [media-rendition-pipeline.md](../../media/media-rendition-pipeline.md) 规则 1.1「媒体配方表」、规则 1.5「`metadata` JSON 形态」、规则 2.1「摘要计算」、规则 3.3「执行顺序」、规则 4.2「响应」、规则 6.4「雪碧图渲染」、规则 7.6「旧产物回收」 | 仍一源一代理一雪碧图；升级 `sprite.storyboard` 参数、几何与 renderer 版本，响应与元数据增加几何字段。已随本 Spec 实现同步修订该 Spec 的播种、metadata、响应与摘要表述（2026-12-13）。 |
| [timeline-proxy-only-editing.md](timeline-proxy-only-editing.md) 规则 5.2（波形与胶片条）、规则 6.1（失败状态） | 胶片条基线改为代理派生雪碧图 + 代理解码回退；单一编辑源不变量与失败/手动降级规则不变。已同步修订 5.2 与 6.1 的胶片条表述（2026-12-13）。 |
| [canvas-timeline-node.md](canvas-timeline-node.md) 10.15.1.1、10.15.2.1、10.15.3.3.1、10.15.3.6、10.15.6.1/4、验收 56、10.15.10 决策 2、非目标与关系段 | 槽位几何、窗口规划、缓存、逐块回退与性能验收继续由该 Spec 定义；胶片条内容源与雪碧图消费改为引用本 Spec。 |
| [canvas-timeline-node.md](canvas-timeline-node.md) 10.15.3.5 图片片段缩略图条 | 不变；图片条仍重复平铺海报，不使用雪碧图。 |
| [media-rendition-pipeline.md](../../media/media-rendition-pipeline.md) 规则 5.2「面板」、5.3「时间线胶片条消费」、5.4「时间线代理消费」、[client-video-editing.md](../../media/client-video-editing.md) 面板条款 | 画布面板可用性、失败与时长兜底语义不变；缩略图改为按时间选最近格并支持多行几何；胶片条从「不加载雪碧图、只消费 `proxy` 件」改为「雪碧图为基线、代理解码为回退」。 |
| [timeline-preview-proxy.md](timeline-preview-proxy.md)、[timeline-media-engine-architecture.md](timeline-media-engine-architecture.md)、[canvas-audio-peaks-cache.md](../canvas-audio-peaks-cache.md) | 预览捕捉、媒体会话、波形规则不变；胶片条只改变缩略图内容源。 |
| [storage-signed-direct-delivery.md](../../storage/storage-signed-direct-delivery.md) | 雪碧图沿用 `_renditions` 可读键域与签名直连；分发协议不变。 |

## 当前状态

- 2026-12-13 起草、按用户决定修订，并经用户回复「按推荐确认」定稿（状态「已确认」）：用户明确「画布上的是可以改的，我认为应该统一」，本 Spec 由「新增 `sprite.filmstrip` 第二配方」改为「升级唯一 `sprite.storyboard`，画布面板与胶片条共用同一雪碧图产物」；画布面板允许改造为按时间选最近格与多行裁格。
- 只读调查结论（已验证）：现行雪碧图画布面板平铺全部格且假设单行；`useVideoPreviews` 从图片宽度推导总格数（多行后会失效）；现行 8–20 格、160px 格宽不足以直接服务胶片条；Bundle 支持多雪碧图行但统一方案只保留一行。
- 2026-12-13 实现完成（工作区未提交，状态保持「已确认」，待用户验收）：
  - 服务端：`sprite.storyboard` 默认参数升级为 `cellHeight 128` / `maxFrames 64` / 移除 `cellWidth`；`spriteParamsSchema` 支持 32–512 的 `cellHeight`；`SPRITE_RENDERER_VERSION = 2`；`createFrameSprite` 支持格高推导格宽与多行 `columns × rows` 网格；`media_renditions` 元数据与 `POST /api/files/video-previews` 响应增加 `cell_height` / `columns` / `rows`；新增数据迁移 `20261213090000_sprite_storyboard_geometry` 对既有配方行执行 UPDATE（播种仍只插入缺失行）。Bundle、唯一键、队列与 GC 不变，旧摘要行由 superseded GC 回收。
  - 前端：`video-preview-payload.ts` / `file-api.ts` 校验新几何；`use-video-previews.ts` 以元数据为准返回格数；新增 `editing/sprite-track.ts`（`min(count, 20)` 显示槽、槽中心最近格、多行 cover 裁格），`ClipStripPanel` / `FrameStripPanel` 改用该映射；`filmstrip.ts` 增加槽位→最近格映射与时间/空间密度判据（上采样上限 1.25）；`TimelineClipFilmstrip` / `filmstrip-runtime` 增加雪碧图 tile 来源，未就绪/失败/密度不足只对可见窗口回退既有代理解码；新增 `timeline/source/sprite-image-cache.ts`（页面会话 LRU 64 MiB、并发 2、单飞、页面隐藏中止、编辑器关闭清理）；`proxy-status-page.ts` / `timeline-proxy-sources.ts` 的源状态结算携带雪碧图几何描述。
  - Spec 修订已同步：`media-rendition-pipeline.md` 规则 1.1/1.5/2.1/4.2/5.2/5.3/5.4/6.4/7.6，`timeline-proxy-only-editing.md` 规则 5.2/6.1，`canvas-timeline-node.md` 10.15.1.1/10.15.2.1/10.15.3.3.1/10.15.3.6/10.15.6.1/4/验收 56/10.15.10 决策 2/非目标与关系段，`client-video-editing.md` 新增规则 6（面板雪碧图消费）。
- 自动化（2026-12-13，串行单 worker）：web `src/__tests__/features/canvas` 226 文件 / 2689 用例通过；server 定向 `sprite-geometry`、`profiles`、`video-previews`、`media-render-sweeper` 共 30 用例通过；server 与 web `tsc --noEmit`、变更文件 ESLint、`npm run check:spec-links`、`git diff --check` 通过。未运行 server 全量测试。
- 真实浏览器走查（已验证，开发栈 + 统一雪碧图）：雪碧图几何实测 928×512（4×4，格 232×128）、1140×640（5×5，格 228×128）、1824×1024（8×8，格 228×128）；多行 `background-position` 跨行正确（如行偏移 `-62.19px` / `-186.583px` / `-248px`）；时间线在 24 px/s 与 200 px/s 下 5 个横屏片段仅渲染雪碧图格（0 个解码 `<img>`），竖屏片段（tile 163.17 > 格宽 72，上采样 2.27 > 1.25）按空间密度回退 13–20 个解码块、无雪碧图格；统计 dispose 记录 `filmstrip.source.sprite` 与 `filmstrip.sprite.fallback.density`；Resource Timing 6 次雪碧图 GET 共 314,236 字节（单张 68,022 / 245,612 字节）；`ClipStripPanel` / `FrameStripPanel` 均为 20 槽、槽宽 50px、多行裁格与最近格非均匀步进（0、-99.75、-299.25、-399），并观察到「截取预览任务排队中…」到加载完成的过渡；编辑器关闭后追踪 Worker 为 0、新产生的 tile blob URL 均已 revoke。
- 2026-12-13 补验（真实浏览器，开发栈；状态仍为「已确认」，待用户验收）：
  - 雪碧图读取失败回退（时间线 + 面板）：注入 `HTMLImageElement.src` 使所有 `_renditions/sprite` 加载触发 `onerror`（等价于 404/500 的前端读取失败路径）。时间线胶片条 0 个雪碧图背景、14 个代理解码 blob 块，预览正常播放、无失败文案；`ClipStripPanel` 雪碧图轨道为空（0 格）并显示「网络错误 / 重试」的雪碧图重试入口，点击重试只重新请求雪碧图（失败计数 7→8），代理/源不进入失败态、无「代理失败」文案，截取入口可用。`FrameStripPanel` 未单独走查，使用同一雪碧图失败提示与解码回退路径。
  - 页面隐藏中止/恢复：以覆盖 `document.visibilityState` + `visibilitychange` 模拟隐藏。隐藏期间打开时间线编辑器：雪碧图请求 0、雪碧图背景 0；恢复可见后发出 3 个雪碧图 GET 并渲染 14 个雪碧图背景。隐藏发生在加载途中的 `abortActiveImages` 分支当轮未命中，第二轮补验已命中（见下）。
  - 手动降级：以拦截 `/api/files/video-previews` 返回 `failed` 模拟代理失败。编辑器 3 个源显示失败与「重试视频代理 / 改用原源（增加带宽）」入口，0 雪碧图格、0 解码块；对 1 个源改用原源后出现 1 个「切回视频代理」入口与 2 个原源解码 blob 块、0 雪碧图格；切回后解码块清零并恢复降级入口。dispose 统计 `media.proxy.manualOriginal: 1`、`media.proxy.failed: 3`、`filmstrip.source.decode: 3`。未使用真实失败的代理登记行。
  - 时间密度回退：将 `video-previews` 响应的 `sprite.duration` 放大 20 倍模拟稀疏采样。普通缩放下胶片条 0 雪碧图背景、14 个解码 blob 块；dispose 统计 `filmstrip.sprite.fallback.density: 3`、`filmstrip.source.decode: 6`、无 `filmstrip.source.sprite`。当前画布没有可触发时间密度的真实片段（横屏在 200 px/s 上限下槽跨度 ≥0.55s，竖屏 51s 片段先触发空间密度），因此真实时间密度场景未走查。
  - DPR 2 / 竖屏面板几何：将 `devicePixelRatio` 覆盖为 2 后打开 9:16 源 `ClipStripPanel`：20 个显示槽，槽 50×89 px，`background-size 250×444.444px`，位置含 `0/-50/-150/-200px` 与第二行 `0/-50px`（y `-88.889px`），符合多行网格与最近格非均匀步进；DPR 2 下 CSS 几何不变、无露邻格。DPR 为覆盖模拟。
  - 关闭清理：在雪碧图失败回退会话中记录 14 个解码 tile blob URL，关闭编辑器后全部 `fetch` 失败（已 revoke），页面无存活 blob `<img>`；首次异常会话遗留的 21 个 jpeg blob URL 仍未复现，根因未明，保留「待复查」。
- 2026-12-13 第二轮补验（真实浏览器 + 既有 400 片段测试工程；状态仍为「已确认」）：
  - 真实 HTTP 404：将雪碧图 `src` 替换为同源不存在路径（服务端返回 `404 files.file_not_found`）。时间线编辑器发出 6 次真实 404 GET，胶片条 0 雪碧图背景、14 个解码 blob 块，无失败文案；`FrameStripPanel` 追加 1 次真实 404，显示空轨道 + 「网络错误 / 重试」，0 雪碧图背景、无代理失败。真实 500 未单独构造；前端读取路径同为 `img.onerror`。
  - 加载途中隐藏中止：以延迟 8s 应用雪碧图 `src` 模拟慢网络，编辑器打开 600ms 后置为隐藏并派发 `visibilitychange`：2 个在途雪碧图全部被 `abortActiveImages` 改写（pending 定时器取消，`applied=0`），胶片条 0 雪碧图背景；恢复可见后重新加载出 14 个雪碧图背景、0 解码块。`abortActiveImages` 与代次丢弃分支已在浏览器命中。
  - 400 片段/多轨与真实长代理：打开既有工程「代理走查 126s（自动生成）」（`mxkn0kedmtoo2d`，时间线节点 `l-mDfhCUNpYJhkM`，400 片段、2 视频轨、总时长 837:54、单一源 `long-126s.mp4` 02:06）。适配缩放（约 25 px/s）下仅挂载 2 个可见片段（两轨各 1）、1 次雪碧图 GET、0 解码块、29 个雪碧图格；滚动到 600:00:00 后仅 1 个可见片段、0 次新雪碧图 GET、0 解码块，未出现 400 片段全量加载。
  - 真实时间密度回退：同一工程将时间线缩放推到上限 200 px/s（滑杆 100）：可见片段宽 25,200px，0 雪碧图背景、6 个解码 blob 块；dispose 统计 `filmstrip.sprite.fallback.density: 3`、`filmstrip.source.decode: 5`、`filmstrip.source.sprite: 2`，确认真实槽跨度（110px / 200 px/s = 0.55s）低于 126s 源的采样间隔（约 1.97s）时触发时间密度回退。
  - `FrameStripPanel` 失败回退已在上述真实 404 中单独走查（空轨道 + 雪碧图重试入口，代理/源不失败）。
  - 仍未单独验证（非阻塞差异）：真实 HTTP 500（真实 404 已验证；500 无稳定触发路径）、真实标签页隐藏（为 `visibilityState` 覆盖模拟）、真实失败的代理登记行（开发库 `media_renditions` 当前无 failed 行；为响应拦截模拟）。≥10 分钟源已由第三轮补验覆盖。
- 2026-12-13 复核：web 受影响测试 7 文件 / 107 用例通过；server 定向 4 文件 / 30 用例通过；server 全量串行（单 worker、禁用文件并行）124 文件 / 1376 用例通过、3 文件 / 14 用例按配置跳过；首轮默认并发运行因开发库连接槽耗尽失败（`Too many database connections`），非断言失败。root 与 web `tsc --noEmit`、改动文件 ESLint 通过。真实开发栈重新登录后打开 400 片段工程时间线：雪碧图 1824×1024（8×8，格 228×128），29 个雪碧图格、1 张雪碧图资源解码成功；tile 110.4375×62、`background-size 883.5×496`、第二列偏移 `-110.438px`，关闭编辑器正常退出。
- 2026-12-13 第三轮补验（≥10 分钟长源）：开发环境创建临时工程 `mxm0isxfdvf1j5`，上传 605s / 480×270 / 10 fps 测试视频（21,740,280 字节）并加入时间线。代理 15:43:56 入队、15:43:59 生成、15:44:01 进入雪碧图阶段；雪碧图 1824×1024（8×8，64 格，格 228×128）。默认缩放（滑杆 8，约 24 px/s）11 个雪碧图格、0 解码块，tile 230.47×129.375、`background-size 1843.81×1035.12`；200 px/s（滑杆 100）0 雪碧图格、2 个解码 blob 块，dispose 统计 `filmstrip.source.sprite: 1`、`filmstrip.source.decode: 2`、`filmstrip.sprite.fallback.density: 1`、`filmstrip.sprite.fallback.loading: 1`，缩放长任务 82 ms / 65 ms。代理处理中期间时间线显示占位且结构编辑可用，就绪后原位切换。
- 2026-12-13 状态更新为「已实现」：实现代码已提交 e6eea35d；验收标准 13 的 ≥10 分钟长代理补验完成。页面隐藏为 `visibilityState` 覆盖模拟、手动降级为响应拦截模拟、真实 500 未单独构造，作为已记录的非阻塞差异。
