# Specs 索引

本目录按业务域分类保存业务能力 Spec。新增 Spec 放入对应子目录；跨域能力按被约束的 API / 模块归属选择目录，分类边界见 `AGENTS.md` 十二.3。文件名使用英文 kebab-case，且在全部子目录中保持唯一。

各 Spec 的状态、验收进度与待确认事项以 Spec 内的「当前状态」为准；本索引不重复记录状态。路径引用由 `npm run check:spec-links` 校验。

## 画布核心（`canvas/`）

画布编辑器的交互、布局、渲染、保存、撤销、剪贴板与素材展示。

- [canvas-agent-architecture.md](canvas/canvas-agent-architecture.md)：画布 Agent 能力与工具架构（Canvas Agent Capability Architecture）
- [canvas-audio-peaks-cache.md](canvas/canvas-audio-peaks-cache.md)：Canvas Audio Peaks Cache
- [canvas-autosave-history-semantics.md](canvas/canvas-autosave-history-semantics.md)：Canvas Autosave History Semantics（画布自动保存与撤销历史语义）
- [canvas-batch-connect-drag.md](canvas/canvas-batch-connect-drag.md)：画布批量连线拖拽会话（Batch Connect Drag）
- [canvas-character-four-view-preset.md](canvas/canvas-character-four-view-preset.md)：画布角色四视图提示词预设
- [canvas-clipboard.md](canvas/canvas-clipboard.md)：画布系统剪贴板格式与粘贴链路
- [canvas-connection-visibility.md](canvas/canvas-connection-visibility.md)：画布连线显隐（Canvas Connection Visibility）
- [canvas-dot-grid.md](canvas/canvas-dot-grid.md)：画布点阵与底色（Canvas Dot Grid）
- [canvas-drag-preview-session.md](canvas/canvas-drag-preview-session.md)：画布拖动预览会话（Drag Preview Session）
- [canvas-editing-panel-pointer-sessions.md](canvas/canvas-editing-panel-pointer-sessions.md)：画布编辑面板的 window 指针会话（Editing Panel Pointer Sessions）
- [canvas-entity-patch-history.md](canvas/canvas-entity-patch-history.md)：Canvas Entity Patch History（实体级 patch 撤销 / 重做）
- [canvas-file-ref-ledger-coverage.md](canvas/canvas-file-ref-ledger-coverage.md)：Canvas File Ref Ledger Coverage
- [canvas-flow-layer.md](canvas/canvas-flow-layer.md)：画布流光层（Canvas Flow Layer）
- [canvas-generation-completion-notice.md](canvas/canvas-generation-completion-notice.md)：Canvas Generation Completion Notice（生成完成提醒与标签页标题计数）
- [canvas-group-layout.md](canvas/canvas-group-layout.md)：画布组内布局（宫格 / 水平 / 垂直 / 智能）
- [canvas-image-http-url-rendering.md](canvas/canvas-image-http-url-rendering.md)：Canvas Image HTTP URL Rendering
- [canvas-marquee-gesture-session.md](canvas/canvas-marquee-gesture-session.md)：画布框选手势会话（Marquee Gesture Session）
- [canvas-media-loading-skeleton.md](canvas/canvas-media-loading-skeleton.md)：Canvas Media Loading Skeleton
- [canvas-media-resolution-lod.md](canvas/canvas-media-resolution-lod.md)：Canvas Media Resolution LOD（画布图片分辨率分级）
- [canvas-multi-selection-layout.md](canvas/canvas-multi-selection-layout.md)：画布多选布局（智能 / 宫格 / 水平 / 垂直）
- [canvas-multi-selection-toolbar.md](canvas/canvas-multi-selection-toolbar.md)：画布多选聚合工具条
- [canvas-node-tool-registry.md](canvas/canvas-node-tool-registry.md)：Canvas Node & Tool Registry（声明式节点与工具注册表）
- [canvas-operations-convergence.md](canvas/canvas-operations-convergence.md)：Canvas Operations Convergence（目标值幂等收敛）
- [canvas-progressive-node-mounting.md](canvas/canvas-progressive-node-mounting.md)：Canvas Progressive Node Mounting（渐进挂载与帧预算渲染）
- [canvas-prompt-smart-reference.md](canvas/canvas-prompt-smart-reference.md)：画布提示词智能引用（Canvas Prompt Smart Reference）
- [prompt-template-catalog.md](canvas/prompt-template-catalog.md)：画布提示词模板库与功能提示词管理（Prompt Template Catalog & Feature Prompts）
- [canvas-resize-gesture-session.md](canvas/canvas-resize-gesture-session.md)：画布缩放手势会话（Resize Gesture Session）
- [canvas-root-decomposition.md](canvas/canvas-root-decomposition.md)：Canvas Root Decomposition（画布根组件拆分）
- [canvas-save-operations-sync.md](canvas/canvas-save-operations-sync.md)：Canvas Save Operations Sync（画布保存操作同步与本地记录）
- [canvas-save-status.md](canvas/canvas-save-status.md)：Canvas Save Status
- [canvas-selection-chrome-scheduling.md](canvas/canvas-selection-chrome-scheduling.md)：画布选中与起拖交互卡顿治理（原：选中反馈与生成面板调度）
- [canvas-shared-module-convergence.md](canvas/canvas-shared-module-convergence.md)：Canvas Shared Module Convergence
- [canvas-snap-alignment.md](canvas/canvas-snap-alignment.md)：画布吸附与对齐（Snap & Alignment）
- [canvas-undo-redo-integrity.md](canvas/canvas-undo-redo-integrity.md)：Canvas Undo Redo Integrity
- [canvas-video-poster-first.md](canvas/canvas-video-poster-first.md)：Canvas Video Poster First

## 时间线（`canvas/timeline/`）

时间线模型、编辑、预览与播放、音频、文本轨、变速、帧率与导出。

- [canvas-timeline-audio-time-precision.md](canvas/timeline/canvas-timeline-audio-time-precision.md)：Canvas Timeline 音频时间精度（音频 tick 域）
- [canvas-timeline-blend-mode.md](canvas/timeline/canvas-timeline-blend-mode.md)：Canvas Timeline Blend Mode（时间线片段混合模式）
- [canvas-timeline-clip-speed.md](canvas/timeline/canvas-timeline-clip-speed.md)：Canvas Timeline Clip Speed（时间线片段变速）
- [canvas-timeline-frame-rate.md](canvas/timeline/canvas-timeline-frame-rate.md)：Canvas Timeline Frame Rate（时间线帧率对齐）
- [canvas-timeline-inspector-opencut-alignment.md](canvas/timeline/canvas-timeline-inspector-opencut-alignment.md)：Canvas Timeline Inspector OpenCut Alignment（时间线右侧属性面板对齐）
- [canvas-timeline-keyframes.md](canvas/timeline/canvas-timeline-keyframes.md)：Canvas Timeline Keyframes（时间线关键帧动画）
- [canvas-timeline-model-revision.md](canvas/timeline/canvas-timeline-model-revision.md)：Canvas Timeline Model Revision（画布时间线模型修订）
- [canvas-timeline-multi-selection.md](canvas/timeline/canvas-timeline-multi-selection.md)：Canvas Timeline Multi Selection（画布时间线多选与框选）
- [canvas-timeline-node.md](canvas/timeline/canvas-timeline-node.md)：Canvas Timeline Node（画布时间线节点）
- [canvas-timeline-preview-editing.md](canvas/timeline/canvas-timeline-preview-editing.md)：Canvas Timeline Preview Editing（时间线预览直接编辑与视图控制）
- [canvas-timeline-shortcuts.md](canvas/timeline/canvas-timeline-shortcuts.md)：Canvas Timeline Shortcuts（画布时间线快捷键）
- [canvas-timeline-text-track.md](canvas/timeline/canvas-timeline-text-track.md)：Canvas Timeline Text Track（时间线文本轨道）
- [timeline-audio-separation.md](canvas/timeline/timeline-audio-separation.md)：Timeline Audio Separation（时间线原声分离）
- [timeline-backward-prefill.md](canvas/timeline/timeline-backward-prefill.md)：Timeline Backward Prefill（时间线后退预填，第一阶段）
- [timeline-far-jump-feedback.md](canvas/timeline/timeline-far-jump-feedback.md)：Timeline Far-Jump Feedback（时间线远跳反馈、渐进解码与过期请求抢占）
- [timeline-media-engine-architecture.md](canvas/timeline/timeline-media-engine-architecture.md)：Timeline Media Engine Architecture（时间线媒体引擎架构重构）
- [timeline-preview-proxy.md](canvas/timeline/timeline-preview-proxy.md)：Timeline Preview Proxy（时间线预览拖动代理源与有界缓存）
- [timeline-preview-texture-budget-cap.md](canvas/timeline/timeline-preview-texture-budget-cap.md)：Timeline Preview Texture Budget Cap（时间线预览单层纹理预算上限）
- [timeline-proxy-era-simplification.md](canvas/timeline/timeline-proxy-era-simplification.md)：Timeline Proxy-Era Simplification（时间线代理时代预览近似机制精简）
- [timeline-proxy-first-media.md](canvas/timeline/timeline-proxy-first-media.md)：Timeline Proxy-First Media（时间线除导出外代理优先，已废弃）
- [timeline-proxy-only-editing.md](canvas/timeline/timeline-proxy-only-editing.md)：Timeline Proxy-Only Editing（时间线编辑期单一代理源）
- [timeline-range-media-source.md](canvas/timeline/timeline-range-media-source.md)：Timeline Range Media Source（时间线按需流式源与分离音频波形）
- [timeline-sprite-filmstrip.md](canvas/timeline/timeline-sprite-filmstrip.md)：Timeline Sprite Filmstrip（统一视频雪碧图与时间线胶片条）

## 存储与文件（`storage/`）

对象存储、文件访问归属、引用账本、派生删除与配额。

- [derived-deletion-linkage.md](storage/derived-deletion-linkage.md)：派生删除联动补齐（Derived Deletion Linkage）
- [file-access-ownership.md](storage/file-access-ownership.md)：文件读取归属校验（File Access Ownership）
- [file-ref-ledger-bulk-removal.md](storage/file-ref-ledger-bulk-removal.md)：File Ref Ledger Bulk Removal
- [storage-provider-portability.md](storage/storage-provider-portability.md)：S3 兼容提供方可移植性（Storage Provider Portability）
- [storage-reference-key-unification.md](storage/storage-reference-key-unification.md)：Storage Reference Key Unification
- [storage-s3-backend.md](storage/storage-s3-backend.md)：Storage S3 Backend
- [storage-s3-production-cutover.md](storage/storage-s3-production-cutover.md)：Storage S3 生产部署演练（Storage S3 Production Cutover）
- [storage-signed-direct-delivery.md](storage/storage-signed-direct-delivery.md)：Storage 签名直连分发（Storage Signed Direct Delivery）
- [storage-user-quota.md](storage/storage-user-quota.md)：Per-User 存储配额（Storage User Quota）

## 媒体与资产（`media/`）

资产上传与写入、媒体处理并发、生成产物、客户端视频编辑。

- [asset-batch-upload.md](media/asset-batch-upload.md)：Asset Batch Upload
- [asset-write-serialization.md](media/asset-write-serialization.md)：资产写路径的用户级写串行化（交叉键死锁根因）
- [client-video-editing.md](media/client-video-editing.md)：Client Video Editing（媒体编辑操作客户端化）
- [generation-artifact-identity.md](media/generation-artifact-identity.md)：Generation Artifact Identity（生成产物身份与去重）
- [media-processing-concurrency.md](media/media-processing-concurrency.md)：Media Processing Concurrency Limit
- [media-rendition-pipeline.md](media/media-rendition-pipeline.md)：Media Rendition Pipeline（代理与雪碧图产物登记、异步生成）
- [web-managed-media-hydration.md](media/web-managed-media-hydration.md)：Web 托管媒体水合一致性（Managed Media Hydration Parity）

## 平台与基础设施（`platform/`）

认证、配置、数据库、系统设置、任务队列与可观测性。

- [admin-audit-log-viewer.md](platform/admin-audit-log-viewer.md)：管理后台审计日志查看（Admin Audit Log Viewer）
- [admin-channels-models.md](platform/admin-channels-models.md)：管理后台渠道与模型（Admin Channels & Models）
- [admin-channels-multipart-request.md](platform/admin-channels-multipart-request.md)：渠道模型请求体格式与 multipart/form-data（Admin Channel Multipart Request）
- [admin-console.md](platform/admin-console.md)：管理后台（Admin Console）
- [admin-custom-param-fields.md](platform/admin-custom-param-fields.md)：自定义参数字段与渠道透传（Admin Custom Param Fields）
- [admin-task-upstream-request.md](platform/admin-task-upstream-request.md)：生成任务上游请求记录（Admin Task Upstream Request）
- [auth-request-verification.md](platform/auth-request-verification.md)：请求鉴权与吊销（Auth Request Verification）
- [docker-compose-split-deployment.md](platform/docker-compose-split-deployment.md)：Docker 基础设施与应用拆分部署（Docker Compose Split Deployment）
- [env-config-layout.md](platform/env-config-layout.md)：Env Config Layout
- [generation-download-recovery.md](platform/generation-download-recovery.md)：生成任务上游响应留存与下载恢复（Generation Download Recovery）
- [inspiration-hub.md](platform/inspiration-hub.md)：灵感订阅来源与灵感大厅（Inspiration Hub）
- [model-input-capabilities.md](platform/model-input-capabilities.md)：文本模型输入能力与文本参数收敛（Model Input Capabilities，已废弃，被 text-model-capabilities.md 取代）
- [observability-baseline.md](platform/observability-baseline.md)：可观测性基线（Observability Baseline）
- [pglite-removal.md](platform/pglite-removal.md)：PGlite 本地库模式移除（PGlite Removal）
- [postgres-dialect-unification.md](platform/postgres-dialect-unification.md)：数据库统一 PostgreSQL 方言与双模式部署
- [server-crud-service-boundary.md](platform/server-crud-service-boundary.md)：Server CRUD/Service Boundary（服务端 CRUD 与 Service 分层收敛）
- [system-settings-db.md](platform/system-settings-db.md)：System Settings DB
- [task-queue-bullmq.md](platform/task-queue-bullmq.md)：任务队列 Redis + BullMQ 化（Task Queue BullMQ Migration）
- [text-model-capabilities.md](platform/text-model-capabilities.md)：文本模型能力与上下文预算（Text Model Capabilities）
- [user-id-uuidv7.md](platform/user-id-uuidv7.md)：用户主键 UUIDv7 化（User ID UUIDv7）
- [user-table-upgrade.md](platform/user-table-upgrade.md)：User Table Upgrade

## Web 模块契约（`web/`）

前端模块契约、依赖边界与跨模块交互一致性。

- [focus-restore-modality-consistency.md](web/focus-restore-modality-consistency.md)：焦点还原的模态一致性（焦点环与 Tooltip）
- [font-library.md](web/font-library.md)：Web 共享字体库（Font Library）
- [frontend-next-nginx-gateway.md](web/frontend-next-nginx-gateway.md)：Web 前端 Next.js + Nginx 网关（Frontend Next + Nginx Gateway）
- [inspiration-hall-layout.md](web/inspiration-hall-layout.md)：灵感大厅页面结构对齐（Inspiration Hall Layout）
- [public-home-login-modal.md](web/public-home-login-modal.md)：公开灵感首页与登录弹窗（Public Inspiration Home & Login Modal）
- [session-identity-authority.md](web/session-identity-authority.md)：会话身份单一权威（Session Identity Authority）
- [web-compact-number-input.md](web/web-compact-number-input.md)：Web 共享紧凑数字输入框（Compact NumberInput）
- [web-studio-home-shell.md](web/web-studio-home-shell.md)：创作台左侧导航壳（Studio Sidebar）
- [web-module-contracts.md](web/web-module-contracts.md)：Web Module Contracts（前端模块契约与依赖边界）

## 归档（`archive/`）

已废弃或被取代的 Spec，仅保留历史记录，不作为当前权威。

- [canvas-timeline-preview-scrubbing.md](archive/canvas-timeline-preview-scrubbing.md)：时间线预览拖动会话与预取加速（Timeline Preview Scrubbing）
- [frontend-vite-static-spa.md](archive/frontend-vite-static-spa.md)：Web 前端 Vite 静态化迁移（Frontend Vite Static SPA，已废弃）
- [storage-edge-cache-delivery.md](archive/storage-edge-cache-delivery.md)：Storage 边缘缓存分发（Storage Edge Cache Delivery）
- [storage-s3-delivery-caching.md](archive/storage-s3-delivery-caching.md)：Storage S3 读分发：稳定 URL 与缓存寿命（Storage S3 Delivery Caching）
