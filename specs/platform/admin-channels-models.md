# 管理后台渠道与模型（Admin Channels & Models）

状态：已确认（2026-12-20 建档，同日用户确认按推荐方案实施：待确认事项 1 方案 A、2 方案 A、3 按原型可选；实现进行中，见文末「当前状态」）

## 目标

把管理后台「渠道与模型」原型（`.claude/admin-console-prototype/`，页面信息架构原记录于 [admin-console.md](admin-console.md)）落地为正式的平台级模型网关配置能力：管理员集中维护上游渠道、渠道模型（协议、前台能力、视频模式与上游映射）、对外模型 / 前台选项 / 执行线路，并按「对外模型 → 前台选项 → 执行线路 → 渠道模型」链路为后续用户端目录与调度提供配置基础。

## 范围

### 本期（推荐方案 A：管理端配置闭环）

- 数据层：新增 5 张表（`channels`、`channel_models`、`public_models`、`model_options`、`execution_routes`）与 Prisma 迁移，见规则 2。
- 共享契约：新增 `@leosa/shared/channels`（`shared/channels.ts`），承载内置协议目录、前台语义字段、视频模式、默认 schema / 映射模板、规范化、能力交集、映射覆盖与请求预览构建；服务端校验与管理端界面共用同一实现，生成链路切换时直接复用，见规则 3、4、8。
- 管理接口：`/api/admin/channels*`、`/api/admin/channel-models*`、`/api/admin/public-models*`（快照、渠道 CRUD 与目录刷新、渠道模型批量加入 / 移出与单条保存 / 删除、对外模型聚合保存 / 删除），全部 `requireAdmin`，写操作同事务写审计，见规则 1、9、10。
- 管理页面 `/admin/channels`（配置组）：① 渠道 → ② 渠道模型 → ③ 对外模型 → ④ 前台预览 四步，三张列表、四个抽屉（渠道抽屉、选择上游模型抽屉、渠道模型抽屉、对外模型抽屉）与前台预览；数据来自快照接口，能力交集、映射覆盖与请求预览在前端用共享函数实时计算，见规则 6、7、8、11。
- 页内「前台预览」按原型只读模拟用户侧模型选择器与参数表单，不提供真实用户入口。

### 非目标（本期，方案 A）

- 不切换用户端生成链路：`/api/models` 目录、画布模型选择器、`/api/generate/task`、worker 执行、协议运行时（`openai` / `ark` 适配）、调度与冷却、执行快照保持现状（仍由 `model_providers`、`model_infos` 与 `server/resources/model-ui.json` 驱动），见待确认 1 方案 B。
- 不提供协议管理页、协议编辑器、自定义协议或插件安装；内置协议目录为共享只读常量；规划中协议（`ark-image` / `ark-video`）本期只可配置与预览，不执行。
- 不提供模型资源页（`/admin/resources`）。
- 不提供配置导入 / 导出、版本历史或回滚（操作留痕由审计日志承担）；不提供模型 / 选项级别的用量统计。
- 不修改既有 `model_providers` / `model_infos` 表与用户端设置弹窗。

## 术语与配置链路

- 渠道（Channel）：一个上游 API 提供方（Base URL、API Key、可选代理与自定义请求头、启停）。渠道上的「上游目录」是上游 `GET {baseUrl}/models` 返回的只读缓存（模型 ID、按名称推断的能力、上次拉取时间），仅用于挑选模型，不是渠道模型。
- 渠道模型（ChannelModel）：从上游目录勾选加入（或手动添加）的少数模型，归属一个渠道，携带能力（`image | video | text`）、协议、前台能力（`paramSchema` 与 `videoModes`）与执行配置 `executionConfig`（端点、字段映射、固定上游字段、参考素材发送方式）。它是执行线路绑定的唯一对象，也是前台能力的唯一归属。
- 对外模型（PublicModel）：用户端一级菜单分组（编码 `code` 唯一且创建后不可变、名称、能力、启停、说明、排序）；只决定前台展示哪些模型与走什么线路，不自带参数 schema 或视频模式。
- 前台选项（ModelOption）：对外模型下的用户可见二级菜单项（名称、说明、标签、排序、启停）；同一模型下名称唯一（大小写不敏感）。
- 执行线路（ExecutionRoute）：属于某个前台选项，绑定一个已加入且同能力的渠道模型（优先级、权重、启停），用户不可见。同一渠道模型在同一个对外模型中最多绑定一次（跨前台选项也不行）。
- 链路：`渠道 → 渠道模型 → 对外模型 → 前台选项 → 执行线路 → 渠道模型`。前台展示内容由所选前台选项「生效线路」的渠道模型开放的能力决定；同一选项有多条生效线路时取能力交集（规则 8）。
- 生效线路：`route.enabled && option.enabled && channelModel.enabled && channel.enabled && channelModel.capability === 对外模型.capability`。生效前台选项：`option.enabled` 且至少有一条生效线路；无生效前台选项的对外模型不进入前台选项列表，无生效选项的对外模型在前台预览中提示无可用前台选项。

## 现状与证据（已验证事实）

- 管理后台基础设施已实现并可复用：`server/http/routes/admin.ts` 的 `/api/admin/*` 路由（`requireAdmin`、`parseJsonBody`、`failCode`、`ok`、`adminErrorResponse`）、`server/services/admin/*`（含审计写入服务）、`shared/admin.ts` 审计动作与目标类型枚举、`web/src/features/admin/*` 与 `(admin)/admin/*` 路由、`AdminShell` 的 `NAV_GROUPS`、中英文 i18n。当前没有渠道 / 渠道模型 / 对外模型相关表、接口或页面（[prisma/schema.prisma](../../prisma/schema.prisma) 无对应模型）。
- 现有生成链路按用户级 `ModelProvider`（`api_key` 明文列，按需返回，`protocol` 为 `openai` / `ark`）与 `ModelInfo` 工作；模型参数与映射来自 `server/resources/model-ui.json`（`server/services/model-config/index.ts` 的 `_endpoints`、`getAllowedFields`、`resolveFieldMapSpec` 等），执行由 `server/services/worker/executor.ts` → `gateway/router.ts` → `capabilities/*` → `protocols/*` 完成。本期不改动这些路径。
- 上游模型列表调用已有可复用模式：`server/http/routes/models.ts` 的 `POST /api/models/list`（`stripTrailingSlash(baseUrl) + "/models"`、`resolveAndValidate(hostname)`、`fetchWithTimeout(url, { scene: "api" })`、数组或 `{ data: [...] }` 解析）；`fetchWithTimeout` 支持自定义 `dispatcher`，`fetchWithTimeout` / `ProxyAgent` 仅支持 HTTP(S) 代理。
- 现有列表页约定：管理端不使用浏览器原生 `title`，仅在信息不直接可见处使用共享 `Tooltip` 组件；既有详情抽屉最大宽 560px（窄屏 94vw，本页配置 / 选择抽屉宽度按原型另定，见规则 11）；日期时间统一 `YYYY-MM-DD HH:mm`；写操作不自动重试，失败后重新拉取服务端状态再允许操作（[admin-console.md](admin-console.md) 业务规则 7、技术影响）。
- 请求体上限：`/api/admin/*` 已有 256 KiB JSON 限制（`server/http/app.ts`）。`core.autocrlf=true`，仓库内换行按既有约定处理。

## 业务规则

1. 权限、响应与凭据边界：
   - 所有 `/api/admin/channels*`、`/api/admin/channel-models*`、`/api/admin/public-models*` 接口经 `requireAdmin`（[admin-console.md](admin-console.md) 规则 1「访问控制」）：未登录 401、非 admin 403。全部响应设置 `Cache-Control: no-store`。
   - 渠道 API Key 只写不回显：任何接口、错误信息、日志均不返回明文，仅返回 `apiKeyMask`（复用 `@leosa/shared/model-config` 的 `maskApiKey`：长度 ≤ 8 返回 `"********"`，否则前 4 + 等长 `*` + 后 4）与 `hasApiKey`。编辑渠道时 `apiKey` 留空（缺省或空串）保持原值，提交非空值即轮换。
   - 自定义请求头与代理 URL 可能含凭据：仅对 admin 原样返回以供编辑；审计只记录请求头名称与 `proxyUrlSet` 布尔值（规则 10）；日志与错误信息不得出现其取值。
   - 服务端调用上游（目录刷新）沿用既有出站安全边界：请求前对 `baseUrl` 主机执行 `resolveAndValidate(hostname)`，经 `fetchWithTimeout` 发起；渠道配置了代理 URL 时用 `new ProxyAgent(proxyUrl)` 作为该次请求的 `dispatcher`（请求结束关闭）。`proxyUrl` 仅接受 `http://` / `https://` 代理地址（与 `ProxyAgent` 能力一致，不支持 `socks5://`）。

2. 数据模型与迁移（Prisma，PostgreSQL；JSON 列沿用现有约定以 TEXT 存储、由服务层序列化；迁移用 `npm run db:migrate:new` 生成并 `db:migrate:deploy` 应用）：
   - `channels`（`Channel`）：`id` TEXT PK（服务端生成 `ch_` + `randomBytes(12).toString("base64url")`，创建后不可变）、`name` TEXT、`base_url` TEXT、`api_key` TEXT（明文列，按待确认 2）、`enabled` BOOLEAN 默认 true、`proxy_url` TEXT 默认 `""`、`headers` TEXT 默认 `"[]"`（`{ name, value }[]`）、`catalog` TEXT 默认 `"[]"`（`{ key, capability }[]`）、`catalog_synced_at` TIMESTAMP(3) NULL、`created_at` / `updated_at`；渠道名称不做唯一约束。1–N `channel_models`（`ON DELETE CASCADE`）。
   - `channel_models`（`ChannelModel`）：`id` TEXT PK（`cm_` 前缀）、`channel_id` FK → `channels.id` `ON DELETE CASCADE`、`upstream_model_key` TEXT、`capability` TEXT（`image | video | text`）、`protocol` TEXT、`enabled` BOOLEAN 默认 true、`param_schema` TEXT（`{ version: 1, fields: ParamField[] }`）、`video_modes` TEXT NULL（仅 video 非空，`{ supported, default, limits }`）、`execution_config` TEXT、`created_at` / `updated_at`；`@@unique([channelId, upstreamModelKey])`。1–N `execution_routes`（`ON DELETE RESTRICT`）。
   - `public_models`（`PublicModel`）：`id` TEXT PK（`mdl_` 前缀）、`code` TEXT UNIQUE（小写规范化后存储，创建后不可变）、`name` TEXT、`capability` TEXT、`enabled` BOOLEAN 默认 true、`sort_order` INTEGER（新建取当前最大值 + 1）、`description` TEXT 默认 `""`、`created_at` / `updated_at`。1–N `model_options`（`ON DELETE CASCADE`）。
   - `model_options`（`ModelOption`）：`id` TEXT PK（`opt_` 前缀）、`model_id` FK → `public_models.id` `ON DELETE CASCADE`、`name` TEXT、`description` TEXT 默认 `""`、`tags` TEXT 默认 `"[]"`（`string[]`）、`sort_order` INTEGER、`enabled` BOOLEAN 默认 true、`created_at` / `updated_at`；`@@index([modelId, sortOrder, id])`；迁移追加函数唯一索引 `CREATE UNIQUE INDEX ... ON model_options (model_id, lower(name))` 兜底同模型选项名大小写不敏感唯一（应用层同事务先校验）。1–N `execution_routes`（`ON DELETE CASCADE`）。
   - `execution_routes`（`ExecutionRoute`）：`id` TEXT PK（`rt_` 前缀）、`option_id` FK → `model_options.id` `ON DELETE CASCADE`、`channel_model_id` FK → `channel_models.id` `ON DELETE RESTRICT`、`priority` INTEGER、`weight` INTEGER、`enabled` BOOLEAN 默认 true、`created_at` / `updated_at`；`@@index([optionId])`、`@@index([channelModelId])`。
   - 完整性不变量（服务层在事务内校验并加锁，数据库唯一 / 外键约束兜底）：渠道下存在被任一路线引用的渠道模型时拒绝删除整个渠道；渠道模型存在绑定线路时拒绝改能力；对外模型存在任一路线时拒绝改能力；同一渠道模型在一个对外模型内最多一条线路（跨前台选项也不行）：保存对外模型时对 `public_models` 行 `SELECT ... FOR UPDATE` 串行化同模型写入后校验；同模型前台选项名大小写不敏感唯一。
   - 不修改既有表；本期不新增调度 / 冷却 / 执行快照表（规则 12，后续阶段另行设计）。

3. 内置协议目录（共享只读常量 `PROTOCOL_CATALOG`，一个协议只对应一种能力；不提供协议管理页、协议编辑器或插件安装）：

   | 协议 ID | 名称 | 能力 | 状态 | 执行形态 | 素材布局 | 端点（键 → 默认路径；fill = 模板预填） |
   | --- | --- | --- | --- | --- | --- | --- |
   | `openai-image` | OpenAI 图片 | image | live | auto：同步 / 异步由响应决定 | field（字段） | `image.generations → /images/generations`（fill）、`image.edits → /images/edits`（fill）、`image.poll → /tasks/{task_id}`（不预填，留空用默认） |
   | `openai-video` | OpenAI 视频 | video | live | auto | field | `video.generations → /videos`（fill）、`video.poll → /tasks/{task_id}`（不预填） |
   | `openai-chat` | OpenAI 文本 | text | live | sync：同步返回 | field | `text.completions → /chat/completions`（fill） |
   | `ark-image` | 火山方舟图片 | image | planned | sync | field | `image.generations → /images/generations`（fill） |
   | `ark-video` | 火山方舟视频 | video | planned | async：创建 + 轮询 | `content[]` 项式 | `video.generations → /contents/generations/tasks`（fill）、`video.poll → /contents/generations/tasks/{task_id}`（fill） |

   - 端点键名与 `server/resources/model-ui.json` 的 `_endpoints` 统一；`image.poll` / `video.poll` 在 OpenAI 协议中不预填，留空时按协议默认 `/tasks/{task_id}`。协议状态 `live` = 已接入，`planned` = 规划中（只能配置与预览，不执行）。
   - `normalizeProtocolId(protocol, capability)`：协议缺失、未知或与能力不匹配时回落该能力的默认已接入协议（该能力首个 `status = live` 的协议：`openai-image` / `openai-video` / `openai-chat`）；`defaultCatalogProtocols()` 返回三个能力各自的默认协议；`protocolEndpointDefaults(protocol)` 只取 `fill: true` 的端点。
   - 默认执行模板 `buildExecutionTemplate(protocol, capability, upstreamModelKey)` 返回 `{ version: 1, endpoints, mappings, constants: {}, refDelivery: { image: "inherit", video: "inherit", audio: "inherit" } }`，基础映射 `{ source, target, kind: "single" }`：
     - `openai-image`：上游模型 ID 匹配 `/gpt-image/i` 时 `ratio → size` 为像素模式（`sizeMode: "pixels"`，初始 `sizeTable: {}`）、`resolution → ""`；其余 `ratio → size` 为 `sizeMode: "ratio"`、`resolution → resolution`；共同项 `quality → quality`、`n → n`、`refImages → image_urls`（`kind: "array"`）。
     - `openai-video`：`ratio → size`（ratio）、`resolution → resolution`、`seconds → duration`、`generateAudio → generate_audio`、`videoMode → mode`（`valueMap: { first_last_frame: "first_last" }`，其余原样）；`refImages` 为 `byVideoMode`：`image_to_video → first_frame_image`（`slot:first`）、`first_last_frame`（`pair: ["first_frame_image", "last_frame_image"]`）、`omni_reference` / `video_edit` / `video_to_video → image_urls`（`array`）；`refVideos`（`byVideoMode`）：`omni_reference → video_urls`（`array`），`video_extend` / `video_edit` / `video_to_video → video_url`（`slot:first`）；`refAudios`（`byVideoMode`）：仅 `omni_reference → audio_urls`（`array`）。
     - `openai-chat`：`temperature → temperature`、`maxTokens → max_tokens`、`stream → stream`。
     - `ark-image`：`ratio → size`（`pixels`，`sizeTable: {}`）、`resolution → ""`、`quality → ""`、`n → ""`、`refImages → image`（`array`）。
     - `ark-video`（`content[]` 布局；参考素材映射 `kind: "content[]"`，`target` 为 content 项字段名，默认 `image_url` / `video_url` / `audio_url`；`videoMode → ""` 保留空目标行）：`ratio → ratio`、`resolution → resolution`、`seconds → duration`、`generateAudio → generate_audio`（`omitFalse: true`，值为 false 时不下发）、`videoMode → ""`、`refImages → image_url`、`refVideos → video_url`、`refAudios → audio_url`。
   - `content[]` 布局的请求体（预览及后续运行时）：提示词写入 `content: [{ type: "text", text: prompt }]`；参考素材按当前视频模式的素材角色追加 `{ type: <itemKey>, [itemKey]: { url: <素材>, role: <role> } }`（`itemKey` 为映射行 `target`，留空不下发）；`role` 默认取角色令牌，可由映射行 `valueMap[令牌]` 覆盖；角色令牌 `input_video` 对外发送为 `reference_video`。
   - 执行形态与素材布局说明（`PROTOCOL_EXECUTION_LABELS`）：`auto`「同步 / 异步由响应决定」、`async`「异步任务（创建 + 轮询）」、`sync`「同步返回」；`field` 为请求体字段布局，`content` 为 `content[]` 项式素材布局。
   - 协议驱动的界面规则：渠道模型抽屉的协议下拉按当前能力列出可选协议（规划中协议标注「规划中」）；协议事实区展示协议名称与状态徽章、执行形态与素材布局徽章及说明；切换能力时协议不匹配自动回落该能力默认协议并重建执行模板；切换协议整体重建端点、映射与固定字段模板并提示已重置；「从其他渠道模型复制」只列出同能力、同协议的其他渠道模型（复制 `executionConfig`，不改协议与上游模型 ID）；规划中协议在抽屉标题、执行线路下拉 / 提示与前台预览解析面板带「规划中」徽章，渠道模型列表「能力 / 协议」列的能力说明行前缀「协议规划中」。

4. 前台语义字段与视频模式（共享常量，所有渠道模型共用同一套字段键；渠道模型的 `paramSchema` 与 `videoModes` 决定开放给前台的内容）：
   - 能力值域 `MODEL_CAPABILITIES = ["image", "video", "text"]`（界面标签：图片 / 视频 / 文本）。生成任务类型 `llm` 对应本域 `text`（生成链路切换时映射）。
   - 前台语义字段 `CANONICAL_FIELDS[capability]`：
     - image（字段顺序与前台参数表单一致）：`quality`（质量，segmented，`auto / high / medium / low`，默认 `auto`）；`resolution`（清晰度，select，清晰度候选池 `1k / 2k / 4k`（`IMAGE_RESOLUTION_OPTIONS`），默认 `1k`）；`ratio`（画幅比例，select，选项 `1:1 / 3:2 / 2:3 / 4:3 / 3:4 / 16:9 / 9:16`，默认 `9:16`）；`n`（生成数量，segmented，`1 / 2 / 4`，默认 `1`）；`refImages`（参考图，类型 `refImages`）。
     - video：`ratio`（select，`16:9 / 9:16 / 1:1 / 4:3 / 3:4 / 21:9 / adaptive`，默认 `16:9`）；`resolution`（select，清晰度候选池 `480p / 720p / 1080p / 2k`，默认 `720p`）；`seconds`（时长，slider，min 4 / max 30 / step 1，默认 5，单位「秒」）；`generateAudio`（生成音频，switch，默认 false）；`videoMode`、`refImages`、`refVideos`、`refAudios` 标记 `managedByModes`，由视频模式统一管理，不出现在前台参数字段勾选与参数 schema 预设中，仅用于上游映射。
     - text：`temperature`（温度，slider，min 0 / max 2 / step 0.1，默认 0.7）；`maxTokens`（最大输出，number，min 1 / max 32768 / step 1，默认 4096，单位 tokens）；`stream`（流式输出，switch，默认 true）。
   - 参数 schema 预设 `SCHEMA_PRESETS`：`image_standard`（resolution、ratio、n、refImages）、`image_gpt`（quality、resolution、ratio、n、refImages，即 image_standard 字段 + quality 且按规范字段顺序排列）、`video_standard`（ratio、resolution、seconds、generateAudio）、`text_chat`（temperature、maxTokens、stream）；预设只决定包含哪些字段，image / video 的 `ratio`、`resolution` 种子清空 `options` 并移除 `default`（由每个渠道模型自行勾选）；`schemaFromPreset(preset, overrides)` 应用覆盖；`schemaPresetKeyFor(schema, capability)` 与预设完全一致返回预设键，否则 `custom`；切换预设时保留原 `ratio` / `resolution` 已选选项与仍在选项内的默认值。
   - 新加入渠道模型的默认 schema `defaultChannelSchema(capability, upstreamModelKey)`：text → `text_chat`；video → `video_standard` + ratio 选项 `16:9 / 9:16 / 1:1 / 4:3 / 3:4 / 21:9`（默认 `16:9`）、resolution 4 档（默认 `720p`）、seconds 4–30（默认 5）；image → `/gpt-image/` 使用 `image_gpt`（字段顺序 quality / resolution / ratio / n / refImages），其余使用 `image_standard`（字段顺序 resolution / ratio / n / refImages），两者默认前台能力均为完整候选池：ratio 15 项（image 规范 7 项 + `PIXEL_RATIO_ORDER` 其余比例，顺序 `1:1 / 3:2 / 2:3 / 4:3 / 3:4 / 16:9 / 9:16 / 5:4 / 4:5 / 2:1 / 1:2 / 3:1 / 1:3 / 21:9 / 9:21`，默认 `1:1`）、resolution `1k / 2k / 4k`（默认 `1k`）；管理员按上游模型实际支持取消勾选。
   - 视频模式注册表 `VIDEO_MODES`（7 种，固定顺序；`status`：`live` 前台已有入口，`planned` 前台功能规划中、后台可预先勾选并配置映射；角色 `role → 素材源`）：

     | 模式 key | 标签 | 状态 | 素材角色 | 参考图上限 |
     | --- | --- | --- | --- | --- |
     | `text_to_video` | 文生视频 | live | 无 | 无 |
     | `image_to_video` | 图生视频 | live | `first_frame`（首帧图，必填，refImages） | 固定 1 |
     | `first_last_frame` | 首尾帧 | live | `first_frame` + `last_frame`（必填，refImages） | 固定 2 |
     | `omni_reference` | 全能参考 | live | `reference_image`（refImages）、`reference_video`（refVideos）、`reference_audio`（refAudios） | 可配置，默认 10，范围 1–30 |
     | `video_extend` | 视频扩展 | planned | `input_video`（待处理视频，必填，refVideos） | 无 |
     | `video_edit` | 视频编辑 | planned | `input_video`（refVideos）+ `reference_image`（refImages） | 可配置，默认 4，范围 1–10 |
     | `video_to_video` | 视频转视频 | planned | `input_video`（refVideos）+ `reference_image`（refImages） | 可配置，默认 4，范围 1–10 |

   - `videoModes = { supported: string[], default: string, limits: Record<modeKey, { maxImages: number }> }`：`normalizeVideoModes(config)` 按内置顺序过滤未知、去重；`supported` 为空回落默认 `["text_to_video", "image_to_video"]`（默认 `image_to_video`）；`default` 不在列表取列表首项；`limits` 仅保留已选且 `imageLimit.kind = configurable` 的模式，值为声明范围内的整数。`defaultVideoModes()` 即上述默认值。`videoModeMaxImages(videoModes, modeKey)`：固定取声明值，可配置取 `limits[modeKey].maxImages` 或声明默认值。
   - 参考素材发送方式 `refDelivery = { image, video, audio }`，取值 `inherit | url | base64`；`normalizeRefDelivery` 把其他值归一为 `inherit`；界面仅展示 `refDeliveryKindsFor(capability)` 的类别（image → image；video → image / video / audio；text → 无）。

5. 渠道与上游目录：
   - 字段约束：`name` 去首尾空白 1–64 字符；`baseUrl` 去首尾空白，须以 `http://` 或 `https://` 开头且可被 `new URL` 解析，≤ 512 字符；`apiKey` 新建必填（去空白后 1–4096 字符），编辑留空保持原值；`proxyUrl` 可空，非空须为 `http://` / `https://` URL 且 ≤ 512 字符；`headers` 为 `{ name, value }[]`（最多 32 项，`name` 为 HTTP token 且 ≤ 64 字符、不得为 `host` / `content-length` / `transfer-encoding`，`value` 为 ≤ 2048 字符且不含 CR / LF）；`enabled` 布尔。界面「自定义请求头（JSON）」文本框解析后须为合法数组，形状不符按校验错误提示。
   - 保存渠道（新建 / 编辑）只更新连接配置，不影响其 `catalog` 与 `catalogSyncedAt`（修改 Base URL 不自动清空缓存，由管理员手动刷新）。
   - 删除渠道：任一所属渠道模型被执行线路引用时返回 409 `admin.channel_in_use`（界面在打开确认前按快照统计引用线路数并提示先解除引用）；未被引用时在同一事务内删除渠道及其全部渠道模型并写审计。
   - 目录刷新 `POST /api/admin/channels/:id/catalog/refresh`：读取渠道已保存的 `baseUrl` / `apiKey` / `headers` / `proxyUrl`（不使用未保存草稿）；请求 `GET {stripTrailingSlash(baseUrl)}/models`，默认请求头 `Authorization: Bearer <apiKey>`、`Accept: application/json`，渠道自定义请求头在默认头之后应用（可覆盖默认头）；响应体按 JSON 解析，接受顶层数组或 `{ data: [...] }`，逐项取字符串 `id`（去空白、非空）作为 `key`，非对象或缺少有效 `id` 的项跳过；按 `key` 保序去重；能力用共享启发式 `inferCapabilityFromModelKey(key)`（小写匹配，先 video 再 image 否则 text：video 关键词 `sora / veo / kling / seedance / seaweed / hailuo / minimax-video / runway / gen-3 / gen-4 / pika / luma-ray / vidu / pixverse / cogvideo / mochi / ltx / framepack / skyreels / hunyuan-video / t2v / i2v / kf2v / s2v / vace / grok-imagine-video / jimeng-video / marey`；image 关键词 `image / dall-e / flux / seedream / seededit / nano-banana / ideogram / midjourney / recraft / stable-diffusion / sdxl / sd-（前缀）/ kolors / hunyuan-image / hunyuan-dit / wanx / t2i / cogview / qwen-image / step-1x / imagen / luma-photon / playground / krea / hidream / auraflow / z-image / chroma / lumina / sana / pixart / grok-imagine-image`；启发式仅用于选择器筛选与默认能力，不约束加入后可编辑的能力），最多保存 `CHANNEL_CATALOG_MAX_ENTRIES = 2000` 条（超出按上游顺序截断）。成功后写入 `catalog` 与 `catalogSyncedAt = 当前时间` 并返回；网络失败、超时、SSRF 拒绝、非 2xx、非 JSON、结构非法或超过 2 MiB 响应体统一返回 502 `admin.channel_catalog_failed`（不泄露上游响应正文），原缓存与 `catalogSyncedAt` 保持不变。目录刷新不写审计。
   - 手动添加上游模型：不落库为单独实体，由「选择上游模型」抽屉把手动输入的 `key` 与所选能力作为待加入项，随批量应用提交（规则 6）。

6. 渠道模型（加入、移出、保存、删除）：
   - 创建只经「选择上游模型」批量应用 `PUT /api/admin/channels/:id/catalog-selection`，请求 `{ protocols?: Partial<Record<capability, protocolId>>, add: { key, capability }[], remove: string[] }`；服务端在一个事务内全量成功或全量失败：
     - 加入：`key` 去空白 1–128 字符、`capability` 合法；同一渠道已存在相同 `upstreamModelKey`（精确匹配，区分大小写）时跳过；新渠道模型 `protocol = normalizeProtocolId(protocols?.[capability], capability)`、`enabled = true`、`paramSchema = defaultChannelSchema(capability, key)`、`executionConfig = buildExecutionTemplate(protocol, capability, key)`、video 另设 `videoModes = defaultVideoModes()`；审计 `channel_model.create`。
     - 移出：`remove` 为渠道模型 id；不存在 404 `admin.channel_model_not_found`；仍被任一路线引用 409 `admin.channel_model_in_use`（整批回滚）；否则删除并审计 `channel_model.delete`。
     - 返回 `{ added, removedIds }`。目录里未被勾选的模型不产生渠道模型记录。
   - 保存 `PUT /api/admin/channel-models/:id` 为整对象替换（`{ upstreamModelKey, capability, protocol, enabled, paramSchema, videoModes?, executionConfig }`），持久化前按下列规则校验，失败不落库：
     - `upstreamModelKey` 去空白 1–128 字符，同渠道内（排除自身）重复返回 409 `admin.channel_model_key_conflict`；`capability` 合法；`protocol` 必须存在于协议目录且 `protocol.capability === capability`（否则 422 `common.invalid_request`）；`enabled` 布尔。
     - 能力变更：若该渠道模型已绑定执行线路且存在线路所属对外模型能力 ≠ 新能力，返回 409 `admin.channel_model_capability_locked`（界面提示先在对外模型移除执行线路）。
     - `paramSchema`：`version === 1`；`fields` 为数组，`key` 不重复且必须属于 `schemaCanonicalFields(capability)`（不含 `managedByModes` 字段），`type` 必须与该规范字段的 `type` 一致；`select` / `segmented` 的 `options` 非空且去重（字符串或正整数），`default` 必须与某个选项相等（`sameOption` 按 `String()` 比较）；`slider` / `number` 的 `min`、`max`、`default` 为有限数值且 `min ≤ max`、`default ∈ [min, max]`，`step` 为有限正数，`unit` 若提供须为字符串；`switch` 的 `default` 为布尔；`refImages` 类型不改写。保存时按字段类型仅保留适用属性（`select` / `segmented`：`options`、`default`；`slider` / `number`：`min`、`max`、`step`、`default`、字符串 `unit`；`switch`：`default`；素材字段无附加属性），非适用输入一律丢弃。`videoModes`：video 必填并规范化为 `normalizeVideoModes` 结果，且 `supported` 非空、`default ∈ supported`、每个可配置模式的 `maxImages` 为声明范围内的整数；非 video 必须缺省或 `null`（服务端存 NULL）。
     - `executionConfig`：`version === 1`；`endpoints` 为对象，键仅允许当前协议声明的端点键，值为去空白后 ≤ 512 字符的字符串，允许 `""`、`http(s)://` 绝对地址或以 `/` 开头的路径；`constants` 为普通 JSON 对象（非数组、非 null）；`refDelivery` 按 `normalizeRefDelivery` 归一。
     - `mappings` 为数组，`source` 不重复且属于 `CANONICAL_FIELDS[capability]` 的全部字段键（video 含 `videoMode` / `refImages` / `refVideos` / `refAudios`）；`kind` 按字段与能力限制：非素材字段仅 `single`；image 的 `refImages`：`array` / `array[].image_url` / `slot:first`；video 的 `refImages`：`array` / `array[].image_url` / `slot:first` / `slot:last` / `pair` / `role:first-last` / `byVideoMode` / `content[]`；video 的 `refVideos`：`byVideoMode` / `array` / `array[].video_url` / `slot:first` / `single` / `content[]`；video 的 `refAudios`：`byVideoMode` / `array` / `array[].audio_url` / `single` / `content[]`。video 且 `protocol.referenceLayout = "content"` 时三个素材源的 `kind` 必须为 `content[]`，其他情况不得为 `content[]`。`target` 字符串去空白 ≤ 256 字符（`content[]` 下为 content 项字段名）；`pair` 为长度 2 的字符串数组（元素可为空，空值不写入请求体）；`kind = "byVideoMode"` 时 `byVideoMode` 为 `{ [modeKey]: { target, kind?, pair? } }`，分支 `kind` 取该字段允许的非 `byVideoMode` 类型（缺省 `array`）；`ratio` 的 `sizeMode` 缺省 `ratio`，`pixels` 时 `sizeTable` 为 `{ [resolution]: { [ratio]: { width, height } } }`；`valueMap` 为字符串映射对象；`omitFalse` 为布尔。保存时：`ratio` 映射 `sizeMode = "pixels"` 且有目标（`mappingHasTarget`）时，`sizeTable` 至少有 1 个已配置单元格且所有出现的单元格 `width` / `height` 均为 1–16384 的整数，否则 422（界面提示「像素尺寸对照至少需要勾选一个比例并填写宽高」或「宽高未填写完整」）。保存前按 `normalizeMapping` 归一（`ratio` 缺省 `sizeMode`、`pixels` 缺省 `sizeTable: {}`、非法 `valueMap` 移除）。界面另按规则 8 给出未覆盖比例 / 分辨率组合等警告（不阻止保存）。
     - 保存写审计 `channel_model.update`（前后完整配置），返回更新后的渠道模型。
   - 删除 `DELETE /api/admin/channel-models/:id`：被任一路线引用 409 `admin.channel_model_in_use`；否则删除并审计 `channel_model.delete`。渠道模型列表行的删除按钮在存在引用时禁用并说明引用数。

7. 对外模型、前台选项与执行线路：
   - 新建 `POST /api/admin/public-models` 请求 `{ code, name, capability, enabled?, description? }`：`code` 去空白并转小写，1–64 字符，匹配 `^[a-z0-9][a-z0-9._-]*$`，与现有模型（不区分大小写）重复返回 409 `admin.public_model_code_conflict`，创建后不可修改；`name` 去空白 1–64 字符；`capability` 合法；`description` 去空白 ≤ 200 字符；`sortOrder` 由服务端在新建事务内以数据库级事务互斥锁串行取当前最大值 + 1（并发新建得到不同排序值）；新模型不含前台选项。写审计 `public_model.create`，返回 `{ publicModel }`。
   - 保存 `PUT /api/admin/public-models/:id` 请求 `{ name, capability, enabled, description, options: OptionInput[] }`（`code` 不可修改，不接收）；`options` 可为空数组（模型可先建后加选项；无选项的模型不进入前台选项列表），每个选项：
     - `id?`：提供的必须是本模型已有选项 id，否则 422 `common.invalid_request`（新选项由服务端生成 `opt_` 前缀 id）。
     - `name` 去空白 1–40 字符，同一模型内大小写不敏感唯一，重复返回 409 `admin.public_model_option_conflict`（含同一请求内重复）。
     - `description` 去空白 ≤ 80 字符（`OPTION_DESC_MAX`）；`tags` 经 `normalizeTags` 归一（接口接收字符串数组；`normalizeTags` 亦兼容按 `,` / `，` / `、` 分隔的字符串；去空白、去空、大小写不敏感去重保留首次拼写），最多 4 个（`OPTION_TAG_MAX_COUNT`）、每个 ≤ 8 字符（`OPTION_TAG_MAX_LENGTH`）；`sortOrder` 为 1–9999 的整数；`enabled` 布尔。
     - `routes` 至少 1 条；每条 `id?`（须属于该选项，否则 422）、`channelModelId`（必须存在且 `capability === 模型能力`，否则 422 `admin.route_capability_mismatch`）、`priority` 为 1–9999 的整数、`weight` 为 1–1000000 的整数、`enabled` 布尔。同一对外模型中同一 `channelModelId` 只能出现一次（跨前台选项），冲突返回 409 `admin.route_model_conflict`。
   - 能力变更：模型存在任一执行线路时返回 409 `admin.public_model_capability_locked`（界面在模型有线路时禁用能力选择或提示先清空线路）。
   - 保存在一个事务内完成：对 `public_models` 行 `SELECT ... FOR UPDATE` → 校验 → 按 id 保留更新、无 id 新增、未出现在请求中的旧选项与旧线路删除（级联）→ 写审计 `public_model.update`（前后完整聚合）→ 返回 `{ publicModel }`。新模型初始 `sortOrder` 与列表排序：对外模型 `sortOrder ASC, id ASC`；选项 `sortOrder ASC, id ASC`；线路展示顺序 `priority DESC, id ASC`。
   - 删除 `DELETE /api/admin/public-models/:id`：级联删除其选项与线路，写审计 `public_model.delete`；进行中任务（后续阶段）不受影响。
   - 界面语义：选项排序决定前台二级菜单顺序，未手动选择时取排序最前的生效选项；默认执行线路取选项内最高优先级档中权重最大的一条；同档权重占比按 `weight / 同档权重和` 计算（展示保留 1 位小数）。

8. 前台能力交集、映射覆盖与请求预览（共享纯函数，前后端同一实现）：
   - `channelCapabilityOf(cm)`：返回渠道模型开放的 `{ schema, videoModes }`；`paramSchema` 缺失或 `fields` 非数组时回落 `defaultChannelSchema`；video 的 `videoModes` 经 `normalizeVideoModes`，非 video 为 `null`。
   - `intersectCapabilitySchema(sources)`（同一前台选项多条生效线路的渠道模型能力）：以首个来源的字段顺序为基准，字段须每条来源都有（某来源未开放则弃用）；`select` / `segmented` 取各来源选项交集（按基准来源选项顺序，空交集弃用字段），默认值各来源一致且在交集内时沿用，否则取基准来源默认值（在交集内时），否则取交集首项；`slider` / `number` 取 `min = max(各来源 min)`、`max = min(各来源 max)`、`step = max(各来源 step)`，`min > max` 或 `step ≤ 0` 或存在非有限数时弃用字段，默认值各来源一致时沿用，否则取首个落在 `[min, max]` 内的来源默认值，否则取 `min`；随后 clamp 到范围并按 `min + round((clamped - min) / step) * step` 对齐（超过 max 时取 `min + floor((max - min) / step) * step`），结果 `toFixed(6)` 去除浮点误差；`switch` 各来源默认值一致时沿用，否则为 `false`；其余类型原样克隆基准字段。
   - `intersectVideoModes(sources)`：取所有来源共同支持的 `supported`（按 `VIDEO_MODES` 内置顺序），空交集返回 `{ supported: [], default: "", limits: {} }`；`default` 各来源一致且在交集内时沿用，否则取首个在交集内的来源默认模式，否则取交集首项；`limits` 对可配置模式取各来源 `videoModeMaxImages` 的最小值。
   - `optionCapabilityReport(capability, effectiveRoutes, graph)`：过滤出能力一致的生效线路作为来源，返回交集结果与 `diffs`（来源多于 1 个时，逐线路列出相对其他线路的缺口：「未开放字段「label」」「label未勾选 a / b」「label上限 x（其他线路 y）」「label下限 x（其他线路 x）」「未开放视频模式 a、b」）。界面在选项有多条来源线路且能力不一致时显示「线路能力不一致，前台按交集展示」及逐线路缺口；选项无生效线路时不展示能力区块。
   - 映射覆盖 `mappingCoverage(cm, schemaFields, videoModeKeys)` / `coverageForChannelModel(cm)`：已消费字段 = `mappings` 中 `mappingHasTarget` 的 `source`（`content[]` 看 `target`；`byVideoMode` 任一分支有目标；`pair` 任一字段非空；其余看 `target`），且 `ratio` 为 `pixels` 模式且有目标时同时视为消费 `resolution`；缺失项 = 渠道模型自身开放的前台字段中未消费者，加上 video 每个已开放视频模式所用素材源中缺少对应映射 / 分支者（`byVideoMode` 仅看该模式分支）。返回 `{ missing, complete }`；列表徽章与抽屉提示据此显示「映射完整」或「映射缺 N 项」（提示列出缺失项名称）。覆盖检查按渠道模型自身开放字段与视频模式计算，不依赖对外模型。
   - 请求预览 `buildChannelModelPreview(draft)`（渠道模型抽屉底部；只读、不落库）：按 `draft.paramSchema` 非 `managedByModes` 字段的样例值（`refImages` 2 项、`refVideos` / `refAudios` 1 项、其余取字段默认值）与当前样例视频模式（仅列渠道模型自身启用的模式；默认取 `videoModes.default`，用户可在抽屉内切换）生成：
     - 请求体：先合并 `constants`（解析失败只产生警告并忽略）→ `model = upstreamModelKey` → text 写 `messages: [{ role: "user", content: prompt }]`，`content` 布局写 `content: [{ type: "text", text: prompt }]`，其余写 `prompt`。样例视频模式的各素材源样例数量：`refImages` 角色数 > 1 取角色数，`videoModeMaxImages ≤ 1` 取 1，否则取 `min(上限, 2)`；其他素材源各 1。
     - 逐条映射：`byVideoMode` 取当前模式分支（当前模式不使用该素材源或分支无目标则跳过；`pair` 字段名不完整给出警告并按已填字段写入；否则按分支 `kind` 写入）；video 的素材源在当前模式未被使用则跳过；`content[]` 写入 `content[]`（按当前模式素材角色匹配，`role` 可按映射行 `valueMap` 覆盖）；普通映射 `valueMap` 映射取值、`omitFalse` 且值为 false 跳过、`ratio` 为 `pixels` 时用样例 `resolution` 与 `ratio` 查 `sizeTable` 取 `{width}x{height}` 作为取值（缺单元格给出警告且不下发）；再按 `kind` 写入：`single` 单值、`array` 数组、`array[].<key>` 对象数组、`slot:first` / `slot:last` 取首 / 末项、`pair` 两字段、`role:first-last` 生成 `{ role: "first_frame" | "last_frame", url }[]`；目标支持点路径（`a.b.c`）。
     - 警告：像素对照单元格不完整；像素对照未覆盖当前模型配置的「分辨率 × 比例」组合数；前台字段未配置映射；当前样例视频模式所需素材源未配置映射 / 分派分支 / 上游字段为空；`pair` 字段名不完整；`constants` 非法 JSON。无警告时显示「当前前台参数与所选视频模式的映射均可生成上游请求」。
     - 端点与 URL：image 且 schema 含 `refImages` 且配置了 `image.edits` → `image.edits`，否则 `image.generations`；video → `video.generations`；text → `text.completions`。URL = 端点值为 `http(s)://` 绝对地址时原样，否则 `stripTrailingSlash(baseUrl) + 端点路径`；端点为空显示「（未配置端点）」。同时展示样例值摘要与参考素材发送方式摘要（跟随系统 / 覆盖为 URL 或 Base64；系统当前方式以现有系统设置「上游参考素材发送方式」为准，界面显示为 URL / Base64）。

9. 管理接口契约（均挂在 `server/http/routes/admin.ts`，请求体经 `server/schemas/admin.ts` 的 Zod schema 校验，响应沿用 `ok(...)` 包装）：

   | 方法与路径 | 请求 | 成功响应 | 主要错误 |
   | --- | --- | --- | --- |
   | `GET /api/admin/channels/snapshot` | 无 | `{ channels, channelModels, publicModels }`：渠道含 `id、name、baseUrl、apiKeyMask、hasApiKey、enabled、proxyUrl、headers、catalog、catalogSyncedAt、createdAt、updatedAt`（不含 `apiKey`）；渠道模型含 `id、channelId、upstreamModelKey、capability、protocol、enabled、paramSchema、videoModes、executionConfig、createdAt、updatedAt`；对外模型含 `id、code、name、capability、enabled、sortOrder、description、createdAt、updatedAt、options`（嵌入 `routes`） | 401 / 403 |
   | `POST /api/admin/channels` | `{ name, baseUrl, apiKey, enabled?, proxyUrl?, headers? }` | `{ channel }`（掩码表示） | 422 `common.invalid_request` |
   | `PUT /api/admin/channels/:id` | `{ name, baseUrl, apiKey?, enabled, proxyUrl, headers }`（`apiKey` 缺省或空串不改） | `{ channel }` | 404 `admin.channel_not_found`、422 |
   | `DELETE /api/admin/channels/:id` | 无 | `{ id }` | 404 `admin.channel_not_found`、409 `admin.channel_in_use` |
   | `POST /api/admin/channels/:id/catalog/refresh` | 无 | `{ catalog, catalogSyncedAt }` | 404 `admin.channel_not_found`、502 `admin.channel_catalog_failed` |
   | `PUT /api/admin/channels/:id/catalog-selection` | `{ protocols?, add, remove }`（规则 6） | `{ added, removedIds }` | 404 `admin.channel_not_found` / `admin.channel_model_not_found`、409 `admin.channel_model_in_use`、422 |
   | `PUT /api/admin/channel-models/:id` | 规则 6 的完整对象 | `{ channelModel }` | 404 `admin.channel_model_not_found`、409 `admin.channel_model_key_conflict` / `admin.channel_model_capability_locked`、422 |
   | `DELETE /api/admin/channel-models/:id` | 无 | `{ id }` | 404 `admin.channel_model_not_found`、409 `admin.channel_model_in_use` |
   | `POST /api/admin/public-models` | `{ code, name, capability, enabled?, description? }` | `{ publicModel }` | 409 `admin.public_model_code_conflict`、422 |
   | `PUT /api/admin/public-models/:id` | `{ name, capability, enabled, description, options }`（规则 7） | `{ publicModel }` | 404 `admin.public_model_not_found`、409 `admin.public_model_option_conflict` / `admin.public_model_capability_locked` / `admin.route_model_conflict`、422 `admin.route_capability_mismatch` / `common.invalid_request` |
   | `DELETE /api/admin/public-models/:id` | 无 | `{ id }` | 404 `admin.public_model_not_found` |

   - 路径参数 `:id` 去空白后 1–64 字符，否则 422 `common.invalid_request`；请求体缺失或 JSON 非法按现有路由约定（400 `common.invalid_json`），Zod 失败 422 `common.invalid_request`；未知字段由 Zod 剥离。
   - 新增错误码（`server/core/errors/codes.ts` 与中英文案）：`admin.channel_not_found`（404）、`admin.channel_in_use`（409）、`admin.channel_catalog_failed`（502）、`admin.channel_model_not_found`（404）、`admin.channel_model_in_use`（409）、`admin.channel_model_key_conflict`（409）、`admin.channel_model_capability_locked`（409）、`admin.public_model_not_found`（404）、`admin.public_model_code_conflict`（409）、`admin.public_model_option_conflict`（409）、`admin.public_model_capability_locked`（409）、`admin.route_model_conflict`（409）、`admin.route_capability_mismatch`（422）。其余语义校验失败统一 422 `common.invalid_request`（界面在提交前用共享校验给出具体本地化提示，服务端只作兜底）。
   - 快照排序：渠道 `createdAt ASC, id ASC`；渠道模型 `createdAt ASC, id ASC`；对外模型 `sortOrder ASC, id ASC`，其选项 `sortOrder ASC, id ASC`，线路 `priority DESC, id ASC`。快照不分页（渠道模型按设计只包含从上游目录挑选的少数模型，整体规模有界；页面级交集与预览推导需要完整配置图）。

10. 审计：
    - 复用 `admin_audit_logs` 与现有审计写入服务（与业务写入同事务，写审计失败则业务失败；[admin-console.md](admin-console.md) 规则 8「审计」）。`shared/admin.ts` 的 `ADMIN_AUDIT_ACTIONS` 新增 `channel.create`、`channel.update`、`channel.delete`、`channel_model.create`、`channel_model.update`、`channel_model.delete`、`public_model.create`、`public_model.update`、`public_model.delete`；`ADMIN_AUDIT_TARGET_TYPES` 新增 `channel`、`channel_model`、`public_model`。审计日志查看器的动作 / 目标类型筛选与中英文 i18n 标签同步扩展。
    - `targetId` 为对应实体 id。目录刷新（缓存）与快照读取不写审计。批量应用按受影响的每个渠道模型各写一条 `channel_model.create` / `channel_model.delete`。
    - `before` / `after` 摘要：渠道为 `{ name, baseUrl, enabled, proxyUrlSet, headerNames, apiKeyMask?, hasApiKey, catalogCount, catalogSyncedAt }`（不出现 API Key 明文、代理 URL 原文与请求头取值）；渠道模型为 `{ upstreamModelKey, capability, protocol, enabled, paramSchema, videoModes, executionConfig }`；对外模型为完整基础信息与 `options`（含 `routes`）。删除操作 `after` 为 `null`，创建操作 `before` 为 `null`。

11. 管理页面（`/admin/channels`）与交互：
    - 路由与导航：`web/src/app/(admin)/admin/channels/page.tsx` 仅渲染 `AdminChannelsPage`（经 `features/admin/index.ts` 导出）；`AdminShell` 的 `NAV_GROUPS` 配置组在 `/admin/settings` 之后、`/admin/prompt-templates` 之前加入 `/admin/channels`（面包屑「配置 / 渠道与模型」自动同源）。页面写操作对应 `web/src/features/admin/api.ts` 的方法与 `types.ts` 的类型，错误码文案与中英文 i18n 同步补充。
    - 数据与状态：进入页面调用快照接口（`AbortSignal`、请求单飞）；首次加载骨架、首次失败错误态与重试、空态完整；每次写操作成功后重新拉取快照并以快照为准；写操作失败保留当前数据并用共享 `AdminAlert` / 抽屉固定错误槽位展示服务端错误，不自动重试；刷新失败保留上次快照并提示过期与重试；不自动轮询。
    - 页头与步骤：页头标题「渠道与模型」与主操作「新建渠道」同行右对齐；页内以步骤条切换 ① 渠道（数量）→ ② 渠道模型（数量）→ ③ 对外模型（数量）→ ④ 前台预览，步骤状态为页内状态（不改变 URL）；列表在前端对快照做搜索 / 筛选（渠道：名称、ID、地址、状态；渠道模型：上游模型 ID、ID、渠道名称、能力、渠道、状态；对外模型：名称 / 编码 / 说明、能力、状态），筛选仅前端过滤，不分页。
    - ① 渠道列表：渠道（名称 + id）、连接地址（截断，悬停用共享 `Tooltip` 显示完整地址）、凭据（锁定图标 + `apiKeyMask`，副行「不回显」；未配置时警示徽章）、渠道模型（N 个渠道模型 · M 启用；副行上游目录数量与未加入提示）、状态、操作（编辑 / 选择模型）。行点击打开渠道抽屉。
    - 渠道抽屉：新建 / 编辑连接配置（名称、状态开关、Base URL、API Key（新建必填；编辑占位「已保存：掩码（留空不修改）」，输入即轮换）、高级连接设置折叠区：代理 URL、自定义请求头 JSON）；编辑态展示已加入渠道模型摘要（数量、启用数、被引用数、前 4 个上游模型 ID、「选择上游模型」「管理渠道模型 →」按钮；「管理渠道模型 →」切到步骤 ② 并按该渠道筛选）；footer 为删除渠道 / 取消 / 保存渠道；被线路引用时点击删除提示引用数并拦截；确认删除时提示同时删除其下全部渠道模型。
    - 选择上游模型抽屉（来自渠道抽屉）：头部按能力（图片 / 视频 / 文本）选择「加入协议」（默认各能力已接入协议，可改选规划中协议），目录行显示「加入后套用：<模板名称>」；目录计数与上次拉取时间与「刷新目录」按钮（刷新中禁用、失败提示且保留原目录）；搜索模型 ID、按能力与加入状态（全部 / 未加入 / 已加入）筛选、全选当前筛选结果（待加入数超过 `CATALOG_BULK_CONFIRM_THRESHOLD = 20` 时先二次确认）、手动添加上游模型 ID + 能力（已存在 / 已在目录 / 重复时提示）；已加入行的行内状态：已加入、待移出（取消勾选即移出）、被引用锁定（禁用并提示「被 N 条执行线路引用，先在对外模型中移除执行线路后才能移出」）、待加入、未加入、目录外、手动添加；footer 展示变更摘要（加入 a · 移出 r）与「应用更改」按钮（无变更时禁用）；应用成功回到渠道抽屉并提示，失败保留选择并提示。
    - ② 渠道模型列表：上游模型（图标 + `upstreamModelKey` + id）、渠道（名称 + id）、能力 / 协议（能力徽章 + 协议徽章（紧凑）；副行为「[协议规划中 · ]开放 N 个参数」与「M 种视频模式」两行）、参数映射（「映射完整」或「映射缺 N 项」徽章，悬停 Tooltip 列出缺失项；副行为「N 个字段映射」「M 个端点」两行）、引用（对外模型名称列表 + 「N 条执行线路引用」或未引用）、状态、操作（配置；未引用时可用删除按钮，引用时禁用并说明）。行点击打开渠道模型抽屉。
    - 渠道模型抽屉：标题显示上游模型 ID、能力徽章、协议徽章、状态徽章；副标题为渠道名称、id 与「渠道模型执行配置」。区块：基本信息（上游模型 ID 必填且同渠道唯一、能力、协议（按能力列出，规划中标注）、状态开关、协议事实区）；从其他渠道模型复制（同能力同协议，复制执行配置）；前台能力（标题计数「N 个参数 · M 种模式」，摘要 chips，展开 / 收起「编辑参数」：视频模式多选 + 默认模式 + 各可配置模式最多参考图数量；预设下拉及自定义；各规范字段勾选与配置（select / segmented 选项勾选、自定义选项、默认值；slider / number 最小 / 最大 / 步长 / 默认值；switch 默认值）；渠道模型自身开放能力的前台表单预览；JSON schema 折叠查看；编辑区底部「收起参数」按钮与「参数与视频模式改动在点击底部「保存配置」后生效」提示）；参数映射（套用模板下拉；`content[]` 协议提示；逐规范字段映射行（按 `CANONICAL_FIELDS[capability]` 顺序：图片为质量、清晰度、画幅比例、生成数量、参考图）：上游字段 target（占位提示按字段给出：清晰度行为「如 resolution」，其余为「如 size、model」）、结构 kind 下拉（按字段与能力限制）、按需显示嵌套路径提示、`pair` 两字段输入、`byVideoMode` 逐已开放模式分支（含「前台规划中」标注；只列当前渠道模型已开放且使用该素材源的模式；未开放任何所需模式时给出引导提示）、`valueMap` 上游取值（仅用于协议令牌改写：视频模式行在填写上游字段后显示，用于把 `first_last_frame` 等前台模式令牌改写为上游取值；`content[]` 素材角色取值在对应映射行配置；质量、清晰度、比例、生成数量等普通前台字段按前台取值原样发送，不提供逐项取值映射）、`ratio` 像素模式的像素尺寸对照编辑器（按分辨率档位勾选比例并填宽高、自定义比例、勾选当前模型比例、缺失提示）、图片像素尺寸模式下清晰度行在「画幅比例」为像素尺寸模式且上游字段留空时显示说明（清晰度同时是「画幅比例」行「像素尺寸对照」的档位，留空不单独发送清晰度字段，填写上游字段名可单独发送）；填写上游字段名后按前台取值原样发送该清晰度字段，不显示「上游取值」面板）；参考素材发送方式（按能力列出类别，默认「跟随系统」并可覆盖 URL / Base64）；高级配置折叠区（协议执行提示、协议端点覆盖输入、固定上游字段 JSON 对象）；请求预览区（样例视频模式下拉、POST URL、样例值摘要、发送方式摘要、校验提示或成功提示、JSON 请求体）。footer 为「返回渠道」与「保存配置」。抽屉内实时重绘时保留滚动位置与校验错误固定槽位。
    - ③ 对外模型列表：对外模型（名称 + 编码）、能力、前台能力（取自线路：按首个前台选项的生效线路交集推导的字段摘要与视频模式摘要；多选项时首行以「首选项名称：」为前缀并通过 Tooltip 列出各选项摘要；换行只在「·」分隔处；副行能力来源提示「能力取自各自线路 / 各自线路取交集 / 多条线路取交集」）、前台选项（标题列出全部前台选项名称，副行展示执行线路条数与同档权重占比）、状态、操作（编辑 / 删除）；页头「新建对外模型」。行点击打开对外模型抽屉。
    - 对外模型抽屉：新建 / 编辑基本信息（模型编码（编辑态禁用，保存后不可修改）、显示名称、能力（存在线路时不可变更）、目录状态开关、说明）；编辑态展示前台选项与执行线路编辑器：每个前台选项卡片含名称、排序（#序号与上移 / 下移或排序输入）、启用开关、说明、标签、删除选项；线路列表展示渠道名称、上游模型 ID、协议徽章（规划中含「规划中」）、优先级、权重、启用开关、删除；「添加线路」下拉只列出同能力且未被本模型任何选项占用的渠道模型；选项卡片内展示生效线路优先级档位与同档权重占比、前台开放能力（交集）与差异提示、前台二级菜单预览；footer 为删除模型 / 取消 / 保存模型。模型新保存后可继续添加前台选项与执行线路。
    - ④ 前台预览（只读模拟）：按能力（图片 / 视频 / 文本）切换，切换时清空模拟选择；两栏模型选择器（一级对外模型分组，二级生效前台选项含说明与标签，停用 / 无生效线路的模型或选项不出现并给出空态）；解析面板展示当前模型、前台选项、默认 / 手动标记、默认执行线路、同选项后备线路、优先级档位与权重，并提供「模拟一次调度」（最高优先级档内按权重随机抽取）；视频模型展示视频模式选择条（交集推导；默认选中交集默认模式或保持本次预览中手动选择的已上线模式，规划中模式带「规划中」标签且不可点选）与随模式变化的参考素材输入（必填标记与最多张数，上限取交集）；参数表单按交集 schema 渲染（与渠道模型抽屉同一渲染逻辑）；解析面板展示「前台能力（线路交集）」摘要，多线路能力不一致时追加警告；字段与视频模式映射检查按各线路渠道模型自身配置的映射覆盖核对；当前选项无共同支持的视频模式时给出空态提示。
    - 通用交互与可访问性：沿用管理后台既有 shadcn neutral 组件与设计 token；数值输入统一使用共享 `NumberInput`（`web/src/components/ui/number-input.tsx`，文本型 `spinbutton` + `inputMode="decimal"`），不使用原生 `type="number"` 输入；原生 `title` 禁用，悬停信息统一使用共享 `Tooltip`；抽屉校验错误展示在固定错误槽位（共享 `AdminAlert`），输入修改后清除错误；所有写操作进行中禁用相关按钮，失败不自动重试；1280 宽度下三张列表不出现横向溢出（与原型修订一致）；抽屉宽度按原型：渠道 / 选择上游模型 / 对外模型抽屉 720px、渠道模型抽屉 880px（窄屏 100vw；宽于既有详情抽屉的 560px 约定，仅适用于本页配置 / 选择抽屉），样式沿用管理端抽屉约定与固定错误槽位。

12. 调度规则（原型阶段产品方向，尚未作为正式规则确认；本期不实现，生成链路切换阶段在本 Spec 增补修订后实现）：调度只在用户选中（或默认）的前台选项内进行，不跨前台选项回退；最高优先级档（优先级数值越大越优先）按权重随机分流，其余优先级档按从高到低作为后备；未手动选择时默认取排序最前的生效选项，其默认展示线路取最高优先级档中权重最大的一条；仅当上游明确未受理（4xx 且非 408 / 425）时冷却当前线路并在同选项内切换后备：401 / 403 冷却渠道 10 分钟，404 冷却渠道模型 10 分钟，429 冷却 30 秒或按 Retry-After，冷却按渠道 / 渠道模型记录，同渠道其他模型不受影响；超时、断连与 5xx 结果不确定，不切换，避免重复生成或重复计费；任务执行时固化前台选项、执行线路、渠道模型与执行配置（执行快照），后续配置修改不影响进行中的任务。

## 异常与边界

- 未登录 401；非 admin 403（前端路由门只是体验兜底）。
- 路径 id 不存在返回对应 404；被引用实体删除 / 移出 / 改能力返回 409；同渠道上游模型 ID 重复、同模型选项名重复、同模型渠道模型重复、编码重复返回 409。
- 并发保存：同一对外模型并发保存以行锁串行化，后到者基于最新数据重新校验；渠道模型批量应用为单事务，任一项失败整批不生效；前端收到 409 / 422 后重新拉取快照并按最新状态展示。
- 运行中的写请求与快照读取非同一事务；页面以写后重新拉取的快照为准，不将本地草稿当作已保存状态。
- 删除渠道会级联删除其全部渠道模型，但任一渠道模型被线路引用即整体拒绝，不会出现部分删除。
- 交集为空：字段被弃用（前台不显示该字段）；无共同视频模式时前台无可用视频入口并给出空态提示；无生效线路的选项不进入前台列表。
- 上游目录刷新：超时、网络错误、非 2xx、非法 JSON / 结构、SSRF 拒绝、响应体 > 2 MiB 统一 502 且保留旧缓存；目录超过 2000 条截断存储并在界面展示实际保存数量；`GET /models` 返回的凭据错误（401 / 403）同样归入 `admin.channel_catalog_failed`，不向前端透传上游响应正文。
- 数据防护：`/api/admin/*` 请求体 256 KiB 上限；长文本字段（上游模型 ID、编码、名称、说明、标签、请求头）均按规则上限校验；所有接口响应 `no-store`；审计与日志不含凭据明文。
- 原型演示数据（`CHANNELS` / `CHANNEL_MODELS` / `CATALOG_MODELS` / `MODEL_OPTIONS` / `EXECUTION_ROUTES` 等）只保留在 `.claude/admin-console-prototype/`，不进入生产代码或迁移播种。

## 验收标准

1. 迁移生成并应用成功，5 张表、索引、唯一约束与级联 / 限制外键与规则 2 一致；既有表结构与数据不变。
2. 快照接口返回全部渠道 / 渠道模型 / 对外模型（含选项与线路）且渠道不含 `apiKey`、仅含 `apiKeyMask` 与 `hasApiKey`；响应头 `Cache-Control: no-store`；非 admin 403、未登录 401。
3. 渠道新建 / 编辑 / 删除 / 目录刷新可用：新建缺 API Key 或 Base URL 非法返回 422；编辑留空不改密钥、提交新值轮换；刷新目录对模拟上游（数组与 `{ data }`、非 JSON、401、超时、SSRF 地址）分别返回缓存更新或 502 且保留旧缓存；被线路引用的渠道删除返回 409。
4. 选择上游模型抽屉可完成批量加入 / 移出（含协议选择、手动添加、全选、刷新、引用锁定）；新增渠道模型套用对应协议模板与默认 schema / 视频模式；被引用渠道模型移出或删除返回 409。
5. 渠道模型保存在服务端复核全部校验项：上游模型 ID 唯一、能力变更锁定、协议与能力匹配、schema 字段 / 选项 / 数值范围、视频模式至少一种且默认在列表内与上限范围、像素尺寸对照完整、`content[]` 布局与映射结构约束；规范化后按规则落库（非 video 清除 `videoModes`）。
6. 对外模型新建 / 保存 / 删除可用：编码格式与唯一、不可修改；选项名称同模型大小写不敏感唯一、说明 / 标签 / 排序限制；线路必须绑定同能力渠道模型、同模型渠道模型唯一、每条选项至少一条线路；有线路时改能力返回 409；保存为原子替换且保留已提交的 id。
7. 审计：每次渠道 / 渠道模型 / 对外模型写操作（含批量应用逐个渠道模型）在业务同事务内写入一条审计，动作与目标类型正确，审计内容不含 API Key 明文、代理 URL 原文与请求头取值；审计日志查看器可筛选新增动作与目标类型。
8. 共享函数（`@leosa/shared/channels`）具备单测：协议目录与模板、`normalizeProtocolId`、预设与默认 schema、`normalizeVideoModes`、`intersectCapabilitySchema`（含数值对齐与边界）、`intersectVideoModes`、`optionCapabilityReport` 差异、映射覆盖、请求预览（字段布局、像素尺寸、`byVideoMode`、`content[]` 角色与 role 覆盖、警告列表、端点选择与 URL 拼接）。
9. 服务端路由测试覆盖全部接口的成功 / 404 / 409 / 422 分支（含并发 / 唯一约束兜底）；既有管理后台与生成链路测试全部通过。
10. 浏览器走查 `/admin/channels`：四步切换与计数、三张列表搜索 / 筛选 / 空态、四个抽屉的打开 / 关闭 / 校验错误固定槽位 / 保存后快照刷新、渠道模型抽屉请求预览与映射覆盖、对外模型抽屉选项与线路编辑及交集差异提示、前台预览的能力切换 / 模型与选项选择 / 视频模式与参数表单 / 调度模拟；1280 宽度三张列表无横向溢出；亮暗主题正常；页面无控制台错误。
11. `npm run typecheck`、`npm run lint`、root Vitest（`--maxWorkers=1`）与 `cd web` 的 Web 测试串行执行通过；`npm run check:spec-links` 通过。

## 已确认决策

- 原型阶段用户已确认的产品方向（2026-12-20 前，作为本 Spec 规则 2–8、11 的基础随本 Spec 一并确认）：`渠道 → 渠道模型 → 对外模型` 三层链路；对外模型只维护目录、前台选项与执行线路，前台能力（参数 schema 与视频模式）归属渠道模型；同一前台选项多条线路能力取交集并提示差异；视频模式多选（每个渠道模型自行选择支持的模式、默认模式与可配置的参考图上限）与分辨率 / 时长范围由渠道模型开放；协议按能力拆分的内置只读目录（OpenAI 图片 / 视频 / 文本已接入，火山方舟图片 / 视频规划中）；参考视频 / 参考音频映射字段补齐；页面布局与交互按 2026-12-20 修订。
- D1（2026-12-20，用户确认）：待确认事项 1 选择方案 A——本期只做管理端配置闭环（规则 1–11），用户端生成链路切换在后续阶段另行修订本 Spec。
- D2（2026-12-20，用户确认）：待确认事项 2 选择方案 A——`channels.api_key` 使用明文列（与 `model_providers.api_key` 现状一致），所有接口只返回掩码与 `hasApiKey`。
- D3（2026-12-20，用户确认）：待确认事项 3 按原型——规划中协议（`ark-image` / `ark-video`）本期可被选择、保存、预览并带「规划中」徽章。

## 待确认事项

无（2026-12-20 三项均按推荐方案确认，见「已确认决策」D1–D3；以下为已确认内容的原记录）。

1. ~~本期实现范围与分期~~（已确认：D1 方案 A）：
   - 方案 A（推荐）：本期只做管理端配置闭环（规则 1–11）；用户端模型目录与生成链路保持现状，其切换（用户端目录、调度与冷却、协议运行时含 `ark`、执行快照、旧 `model_providers` / `model-ui.json` 与用户自配入口的处置）在后续阶段修订本 Spec 并确认后实现。
   - 方案 B：本期连同用户端生成链路一次切换。选择 B 需同时确认：旧体系处置（推荐切换后用户端只读平台目录、取消用户自配供应商入口，旧数据保留不迁移）、冷却记录的跨实例共享存储（Redis）、执行快照存放位置与任务详情脱敏（不得返回渠道凭据或自定义请求头）、`ark-image` / `ark-video` 运行时是否同期实现。工作量与风险显著高于方案 A。
2. ~~渠道 API Key 的存储与回显~~（已确认：D2 方案 A）：
   - 方案 A（推荐）：`channels.api_key` 使用明文列（与 `model_providers.api_key` 现状一致）；所有接口只返回掩码与 `hasApiKey`，界面编辑留空不改；日志、审计、错误不出现明文。
   - 方案 B：应用层加密存储（AES-256-GCM，密钥来自新增环境变量，需定义密钥轮换流程与密钥缺失 / 错误时的行为），接口仍只回掩码。
   - 两种方案下接口均不回显 API Key 原值（沿用原型）。
3. ~~规划中协议（`ark-image` / `ark-video`）在本期的可选性~~（已确认：D3 按原型可选）：按原型可被选择、保存、预览并带「规划中」徽章（推荐，规则 3），还是本期协议下拉只允许已接入的 `openai-*` 协议、规划中协议待生成链路切换阶段再开放（不影响数据结构，只需收窄可选协议列表）。

## 当前状态

2026-12-20：按用户指示（「继续按这个原型实现管理后台」）完成开工前盘点并建立本 Spec；同日用户确认（「一步一步都开始做吧」），按推荐方案（D1–D3）开始实现，状态「已确认」。已核实现有管理后台基础设施（路由、鉴权、审计、页面组件与导航）可直接复用，现有生成链路与数据库中没有渠道 / 渠道模型 / 对外模型相关结构。本次仅新增本 Spec、并把 [admin-console.md](admin-console.md) 中「渠道与模型页（2026-12-20 原型，未实现）」的产品信息架构迁入本 Spec 后改为引用（单一权威），同时更新 `specs/README.md` 索引；**未修改任何业务代码、数据库或迁移，未提交**。待用户确认（或将状态设为「已确认」）后按规则 1–11 进入实现（迁移、共享契约、服务端接口、管理页面、测试与浏览器走查）。

2026-12-20（实现进度）：已按规则 1–11 完成本期方案 A 的代码实现与本地验证，**尚未提交、未验收，状态保持「已确认」**。已落地：Prisma 迁移 `20261220070419_admin-channels-models`（5 张表）；`shared/channels.ts` 共享契约；服务端渠道 / 渠道模型 / 对外模型接口、校验、错误码与事务审计；管理端 `/admin/channels` 页面、四个抽屉、三张列表、前台预览、i18n 与导航。已执行检查（均通过）：`shared/channels.ts` 单测 52 项，服务端渠道服务 69 项、渠道路由 60 项，Web 页面 32 项、导航 18 项；根 Vitest（服务端）176 文件 2280 项通过（3 个需外部依赖的集成文件 14 项按既有配置跳过）；Web 全量 Vitest 391 文件 4034 项通过；Web `tsc --noEmit`、Web 全量 ESLint（0 error）与 `npm run check:spec-links` 通过。浏览器走查（dev `/admin/channels`，1280×800，亮 / 暗主题）：新建渠道 → 选择上游模型抽屉（模拟上游不可达时目录刷新显示通用错误、手动添加 key）→ 渠道模型抽屉（前台能力编辑 / 默认模板）→ 新建对外模型并添加前台选项与执行线路 → 前台预览（参数表单、二级菜单选择器、调用解析）→ 依次删除恢复空快照；无横向溢出，控制台除模拟上游返回的 502 外无报错，服务端目录刷新失败日志仅记录 `channelId` / `host` / 错误名。未覆盖：真实上游目录同步成功路径在浏览器中未走查（由服务端测试覆盖）；Spec 验收标准中需人工确认的项待用户验收，验收通过并提交代码后再将状态改为「已实现」。

2026-12-20（审查修复）：按用户指示完成 Bug 与死代码审查并修复确认项，状态保持「已确认」，**未提交**。修复：`updateAdminChannelModel` 补齐 `channel_models` 行锁（并发对外模型保存绑线路时能力锁定校验不再被绕过）；对外模型保存两阶段重命名的占位名改为随机并避开请求 / 现有选项名（不再因占位名撞名误报 409）；`intersectVideoModes` 默认模式按规则 8 取首个落在交集内的来源默认；`ChannelSchemaEditor` 原生 `title` 改为共享 Tooltip；对外模型列表同 `sortOrder` 按规则 9 以 `id` 排序；清理 `shared/channels.ts` 无调用方导出与 `channels-meta.ts` `validationCodeKey` 等死代码。复跑检查（均通过）：根 Vitest（服务端）176 文件 2281 项通过（3 个集成文件 14 项按既有配置跳过，含新增 2 项并发 / 占位名回归用例）；Web 全量 Vitest 391 文件 4034 项通过；服务端 / Web TypeScript 与改动文件 ESLint、`npm run check:spec-links` 通过。
2026-12-20（审查根因修复）：按用户指示（「根因修复所有问题吧」）对上一轮观察项按根因修复，状态保持「已确认」，**未提交**。同步 Spec 规则 6 / 7 / 8：paramSchema 的 `type` 必须与该规范字段一致、`unit` 若提供须为字符串（新增 issue `param.type_invalid` 与中英文 i18n 文案），保存归一化改为按字段类型仅保留适用属性（修复旧归一化对非 `select` / `segmented` 字段的非数组 `options` 抛 `TypeError` 的 500 风险）；`createAdminPublicModel` 在新建事务内以 `pg_advisory_xact_lock`（锁键含 `current_database()`）串行分配 `sortOrder`，并发新建得到不同排序值；`optionCapabilityReport` 移除未使用的 `option` 参数并同步 Web 调用方。复跑检查（均通过）：根 Vitest（服务端）176 文件 2283 项通过（3 个集成文件 14 项按既有配置跳过，含新增 paramSchema 类型 / unit / 归一化与并发新建 sortOrder 回归用例）；Web 全量 Vitest 391 文件 4034 项通过；服务端与 Web TypeScript 类型检查、改动文件 ESLint、`npm run check:spec-links` 通过。浏览器走查（dev `/admin/channels`）：创建临时渠道与渠道模型后打开渠道模型抽屉的前台能力编辑器，向选项按钮派发 `pointermove`，已选选项显示 Tooltip「移除选项 1:1」、未选选项显示「添加 4:3」（`data-state=delayed-open`），控制台无报错；走查后已删除临时渠道，快照恢复为空（0 渠道 / 0 渠道模型 / 0 对外模型），仅留存对应审计记录。

2026-12-20（默认前台能力与数字控件对齐）：按用户确认（「两项都修」）修复两处：① 图片渠道模型的默认前台能力改为完整候选池（`defaultChannelSchema` 的 image 分支统一取 ratio 15 项 = image 规范 7 项 + `PIXEL_RATIO_ORDER` 其余比例，默认 `1:1`；resolution 取 `IMAGE_RESOLUTION_OPTIONS` 3 档 `1k / 2k / 4k`，默认 `1k`；`/gpt-image/` 仍用 `image_gpt` 预设、其余 `image_standard`，移除按 gpt-image / seedream / 其他模型区分的示例子集），同步规则 4；② 渠道页数字输入统一替换为共享 `NumberInput`：渠道模型抽屉前台数值字段（min / max / step / 默认值、可配置视频模式最多参考图）、像素尺寸对照宽高、对外模型抽屉排序 / 优先级 / 权重；删除自建 `NumericInput`，同步规则 11 通用交互。已保存渠道模型的 `paramSchema` 不受代码默认值影响：开发库已建的 `gpt-image-2.6-sunburst`（渠道模型 `cm_ODPVQzbjVNQ8s5Gc`）已通过管理接口同步为完整 15 比例 × `1k / 2k / 4k` 及 45 格像素尺寸对照（按 `PIXEL_SIZE_TABLE`）。复跑检查（均通过）：根 Vitest（服务端）176 文件 2283 项通过（3 个需外部依赖的集成文件 14 项按既有配置跳过），其中 `channels` 共享契约 51 项、服务端渠道服务 73 项与渠道路由 60 项；Web 全量 Vitest 391 文件 4036 项通过（含 `AdminChannelsPage` 34 项，新增图片默认候选池、共享 `NumberInput` 与可配置视频模式上限回归用例）；服务端与 Web TypeScript 类型检查、改动文件 ESLint、`npm run check:spec-links` 通过。状态保持「已确认」，**未提交**；验收待用户确认。
2026-12-20（清晰度映射行提示与字段顺序修正）：按用户反馈修复三处：① 图片规范字段顺序改为与前台参数表单（`server/resources/model-ui.json`）一致的质量、清晰度、画幅比例、生成数量、参考图，同步 `SCHEMA_PRESETS` 的 `image_standard`（resolution、ratio、n、refImages）与 `image_gpt`（quality、resolution、ratio、n、refImages）及 `defaultChannelSchema` 生成顺序，映射行、前台能力字段列表、默认 schema、表单预览与请求预览样例摘要顺序随之统一；② 映射行上游字段输入框占位提示按字段区分：清晰度行（图片与视频）为「如 resolution」，其余沿用「如 size、model」；③ 图片像素尺寸模式下清晰度行说明改为不引用「下方」，准确说明清晰度同时是「画幅比例」行「像素尺寸对照」的档位、留空不单独发送清晰度字段、填写上游字段名可单独发送；填写上游字段名后「上游取值」面板补充说明该取值用于单独发送的清晰度字段。同步规则 4 / 11 与中英文 i18n。开发库已保存的渠道模型 `cm_ODPVQzbjVNQ8s5Gc`（`gpt-image-2.6-sunburst`）的 `paramSchema.fields` 顺序已通过管理接口同步为新顺序。复跑检查（均通过）：根 Vitest（服务端）176 文件 2283 项通过（3 个需外部依赖的集成文件 14 项按既有配置跳过），其中 `channels` 共享契约 51 项、服务端渠道服务 73 项与渠道路由 60 项；Web 全量 Vitest 391 文件 4036 项通过（含 `AdminChannelsPage` 34 项，新增字段顺序、清晰度占位符 / 说明文案、清晰度上游取值分支与保存 payload 顺序回归断言）；服务端与 Web TypeScript 类型检查、改动文件 ESLint、`npm run check:spec-links`（Markdown 链接 655 条，路径引用 1489 处）通过。浏览器走查（dev `/admin/channels` → 渠道模型抽屉 → 参数映射）：映射行顺序为质量 / 清晰度 / 画幅比例 / 生成数量 / 参考图，清晰度行占位符「如 resolution」，像素尺寸模式下显示新说明文案；刷新后控制台旧 HMR 编译日志仍留存（标注 earlier page load），当前页面正常渲染。状态保持「已确认」，**未提交**；验收待用户确认。
2026-12-20（数值选项不再提供上游取值映射）：按用户反馈，映射行「上游取值」仅对字符串枚举字段（比例、清晰度、质量、视频模式）展示；生成数量（`n`，数值选项 `1 / 2 / 4`）不再渲染无意义的逐项取值映射面板，原样发送数值。同步规则 11。复跑检查（均通过）：Web `AdminChannelsPage` 34 项（新增质量行保留上游取值、生成数量行无上游取值的手动断言）；Web 全量 Vitest 391 文件 4036 项；服务端与 Web TypeScript 类型检查、改动文件 ESLint、`npm run check:spec-links` 通过；浏览器刷新渠道模型抽屉参数映射，生成数量行不再显示「上游取值」。状态保持「已确认」，**未提交**；验收待用户确认。
2026-12-20（普通字段不再提供上游取值映射）：按用户反馈，渠道模型抽屉参数映射的「上游取值」（valueMap）面板只保留协议令牌改写场景：视频模式行在填写上游字段后显示（如把 first_last_frame 改写为 first_last），content[] 素材角色取值仍在对应映射行配置；质量、清晰度、比例（非像素模式）与生成数量等普通前台字段均按前台取值原样发送，不再渲染逐项取值面板。图片像素尺寸模式下清晰度行保留说明文案，填写上游字段名后按原值发送该字段（不再显示上游取值面板）；删除失效的 ratioValueNote / resolutionInPixelsValueNote i18n 键并更新 resolutionInPixelsHint。同步 Spec 规则 11。复跑检查（均通过）：Web AdminChannelsPage 35 项（含普通参数无上游取值、视频模式保留上游取值改写、填写清晰度上游字段后无取值面板与保存 payload 断言）；Web 全量 Vitest 391 文件 4037 项通过；服务端与 Web TypeScript 类型检查（npm run typecheck）、改动文件 ESLint、npm run check:spec-links（Markdown 链接 655 条，路径引用 1489 处）通过；浏览器走查（dev /admin/channels → 渠道模型抽屉 → 参数映射）：刷新后质量 / 清晰度 / 画幅比例 / 生成数量行均无「上游取值」按钮或输入框，清晰度行显示新说明，填写上游字段 resolution 后说明隐藏且仍无「上游取值」面板；服务端日志记录编译成功与快照 200（控制台缓冲仍保留更早页面加载的 HMR 旧错误，标记 from an earlier page load）。本轮改动仅涉及 Web 界面 / i18n / Spec，未涉及服务端与共享契约，未复跑根 Vitest。状态保持「已确认」，**未提交**；验收待用户确认。
