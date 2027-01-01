# 文本模型能力与上下文预算（Text Model Capabilities）

状态：已实现（2027-01-01 起草；2027-01-01 按用户指示完成实现并经复核修复，用户确认验收并明确将状态设为「已实现」；实现代码已提交）

## 与既有 Spec 的关系

- 本 Spec 取代 [model-input-capabilities.md](model-input-capabilities.md)：旧 Spec 已标记为「已废弃（被本 Spec 取代）」，其文本模型能力配置规则统一升级为本 Spec 的 `textCapabilities`（规则 1–7），原规则 2「文本模型移除前台生成参数」已并入本 Spec 规则 9「文本模型移除前台生成参数」。已应用的 `20270101090000_add_model_input_capabilities` 迁移不修改，新迁移重命名列并重写数据。
- 渠道模型、目录、调度、执行快照与 Agent 运行时的基础规则继续由 [admin-channels-models.md](admin-channels-models.md) 约束；本 Spec 只扩展文本模型能力配置、上下文预算与思考请求参数，确认后同步修订其规则 2「数据模型与迁移（Prisma，PostgreSQL；JSON 列沿用现有约定以 TEXT 存储、由服务层序列化；迁移用 `npm run db:migrate:new` 生成并 `db:migrate:deploy` 应用）」、4「前台语义字段与视频模式（共享常量，所有渠道模型共用同一套字段键；渠道模型的 `paramSchema` 与 `videoModes` 决定开放给前台的内容）」、6「渠道模型（加入、移出、保存、删除）」、8「前台能力交集、映射覆盖与请求预览（共享纯函数，前后端同一实现）」、9「管理接口契约（均挂在 `server/http/routes/admin.ts`，请求体经 `server/schemas/admin.ts` 的 Zod schema 校验，响应沿用 `ok(...)` 包装）」、10「审计」、11「管理页面（`/admin/channels`）与交互」、12「调度、冷却与执行快照（阶段 B）」、13「用户模型目录与生成提交契约（阶段 B）」、14「数据模型、执行快照与提交闸门（阶段 B）」、15「平台请求构建、协议运行时、出站与参考素材（阶段 B）」、16「画布 Agent 切换（阶段 B，D9）」、17「用户端前端切换（阶段 B）」、20「渠道模型抽屉重设计与组件化（2026-12-22 增补，已确认）」及验收标准。
- 模型本地自定义参数继续由 [admin-custom-param-fields.md](admin-custom-param-fields.md) 约束；思考等级、上下文限制与输入能力均为模型级运行能力，不进入 `ParamSchema` / 本地自定义参数。本 Spec 扩展服务端保留键冲突规则（思考适配器字段根与输出上限键），确认后同步修订规则 3「`key` 约束与冲突校验（`key` = 上游请求体顶层字段名）」。
- Agent 工具与架构继续由 [canvas-agent-architecture.md](../canvas/canvas-agent-architecture.md) 约束；本 Spec 不改变工具分组、工具清单与工具 schema 体积预算。

## 目标

1. 将文本模型能力统一为一份模型级 `textCapabilities` 配置，覆盖输入能力（图片 / 视频 / 音频）、上下文窗口与最大输出、思考等级及上游写法。
2. 输入能力（图片 / 视频 / 音频）沿用现有图片输入的完整链路：后台显式声明、目录按线路取交集、提交 / Agent / 运行时门控、快照冻结与大小限制校验；默认关闭，不静默丢素材。
3. Agent 与文本生成使用模型声明的上下文窗口做 token 预算：裁剪历史、计算服务端输出上限、超预算明确报错，避免长会话 / 工具结果超出上游窗口。
4. 思考等级采用归一档位 + 协议预设 / 适配：后台用预设展开完整配置，前台只看到归一化档位，服务端负责解析、校验与写入上游请求；不把原始思考字段暴露为前台参数。
5. 明确流式能力现状：Agent 与 `openai-chat` 运行时已支持 SSE，文本生成任务服务端统一决定上游形态；本 Spec 不新增 `streaming` 前台参数或模型级开关。

## 范围

### 新增

- 统一数据模型 `textCapabilities`（替代 `inputCapabilities`）：
  - `input.images` / `input.videos` / `input.audios`：数量与单文件字节上限，默认全部关闭；
  - `limits`：`contextWindowTokens`、`maxOutputTokens`；
  - `thinking`：封闭适配器、归一档位、默认档位与预设；
  - `request`：文本输入请求方言（第一版 `audioInput: "input_audio" | "audio_url"`）。
- 管理后台文本渠道模型「能力」页签：
  - 输入能力区扩展为图片理解 / 视频理解 / 音频理解三组开关与限制；音频提供输入协议格式选择（`request.audioInput`）；
  - 上下文能力区（上下文窗口 Token、最大输出 Token）；
  - 思考等级区（预设、适配器、支持档位、默认档位、适配器选项）；基础页签参考素材发送方式区对文本显示三类。
- 目录 / 运行时：
  - `CatalogOption.textCapabilities`（公开投影，不暴露原始协议映射）；
  - 文本生成提交与任务请求支持 `refImages` / `refVideos` / `refAudios` 按输入能力校验与请求构建；
  - Agent `/stream` 与消息内容支持图片 / 视频 / 音频引用及同样的门控；
  - 上下文预算：Agent 历史裁剪、文本任务输入 / 输出预算校验、服务端输出上限计算（`openai-chat` 写 `max_tokens`）；
  - 思考请求参数：服务端解析 `thinkingLevel`（`auto` / `deep` / 归一档位）并写入上游请求。
- 前端：
  - Agent 面板与文本生成面板思考等级选择器（模型有可用档位时显示，默认 `auto`；Agent 按用户 + 模型记住偏好，文本节点随 genSettings 持久化）；
  - 文本节点参考区支持图片 / 视频 / 音频引用（按模型能力提示 / 拒绝）；
  - 模型选择器展示输入能力标签（图片 / 视频 / 音频理解）。

### 修改

- `shared/channels.ts`：`inputCapabilities` 替换为 `textCapabilities`；新增归一化 / 校验 / 交集 / 上下文预算 / 思考解析的共享纯函数。
- 管理接口 / 审计 / 渠道模型行解析：读写、校验、审计与目录聚合迁移到 `textCapabilities`。
- `server/services/platform/{submission,catalog,scheduler,snapshot,execution,protocols}.ts`：三类输入素材门控、上下文预算与思考参数冻结；任务执行读取 `thinkingLevel`。
- `server/services/agent/{completion,context-builder}.ts` 与 `server/http/routes/agent.ts`：多模态引用、上下文预算、思考档位传递。
- 前端文本生成面板、参考区、Agent 面板与后台渠道模型抽屉。

### 删除

- 删除 `inputCapabilities` 字段 / 类型 / 迁移列（不保留兼容别名；新迁移把既有图片配置迁移到 `textCapabilities`）。
- 删除文本模型对 `refVideos` / `refAudios` 的一刀切拒绝逻辑（改为按能力校验）。
- 不保留参考项目「未配置思考能力时沿用旧开关」的 legacy 兼容行为；未配置即 `thinking.adapter = "none"`（不发送思考参数）。

### 非目标

- 不新增 `streaming` 前台参数或模型级开关（见规则 8）。
- 不实现 Claude / Gemini / OpenAI Responses 等新文本协议；第一版思考写入只覆盖当前 `openai-chat` 协议及兼容网关常见写法，结构预留后续协议适配。
- 不实现参考项目那套完整 checkpoint 会话压缩、事件流与上下文占用环（v1 只做预算裁剪与超预算报错，占用展示后续另立）。
- 不改变视频 / 图片生成模型自身的参考素材能力；不实现音频生成。
- 不实现思考内容的跨协议回传 / 签名（我们当前仅提取并展示 `reasoning_content` 等文本，不改变其持久化与 UI）。
- 不做自动能力探测：上下文窗口、输入模态与思考档位均由管理员显式配置，不根据模型名推断。

## 术语

- 文本模型能力（`textCapabilities`）：渠道模型级能力合同，包含输入限制、上下文 / 输出限制与思考档位配置；与前台生成参数无关。
- 输入能力（`input`）：`images` / `videos` / `audios` 三组，`max* = 0` 表示该模态关闭，无独立 `enabled` 布尔字段。
- 上下文预算：由 `contextWindowTokens` 扣除 `maxOutputTokens` 与固定余量得到的输入 token 预算，用于 Agent 历史裁剪与超预算校验。
- 思考档位：归一化产品档位 `off / minimal / low / medium / high / max`；请求意图 `auto` = 模型默认档，`deep` = 模型支持的最高非 `max` 开启档（无则最高开启档）。

## 业务规则

### 1. 统一文本模型能力数据模型

1.1 渠道模型新增模型级字段 `textCapabilities`，存于 `channel_models.text_capabilities`（JSON TEXT，可空；仅 `capability = "text"` 非空）。`version` 固定为 `1`，未知版本校验失败；`input` / `limits` / `thinking` 必填；`request` 输入可选（缺省归一化为 `{ audioInput: "input_audio" }`，归一化输出恒包含完整 `request`）；`thinking.options` 在 `adapter = none` 时省略，其他适配器可省略（等价 `{}`）或为封闭对象（字段全可选的适配器允许 `{}`，归一化可省略空对象）。示例：

```json
{
  "version": 1,
  "input": {
    "images": { "maxImages": 0, "maxImageBytes": 0 },
    "videos": { "maxVideos": 0, "maxVideoBytes": 0 },
    "audios": { "maxAudios": 0, "maxAudioBytes": 0 }
  },
  "limits": { "contextWindowTokens": 128000, "maxOutputTokens": 16384 },
  "thinking": {
    "adapter": "none",
    "levels": [],
    "default": ""
  },
  "request": { "audioInput": "input_audio" }
}
```

- 非 text 模型该字段必须为 `null`（保存输入省略时归一化为 `null`）；text 模型必填并严格校验。
- 模型读取与执行快照解析对缺失 / 损坏 / 未知版本按保守默认值处理（输入全关、默认窗口 / 输出、`thinking.adapter = "none"`、默认 `request` 方言；旧快照中的 `inputCapabilities` 字段忽略），fail-closed；保存与管理输入严格拒绝非法值（含未知版本）。
- 所有 `textCapabilities` 校验问题统一使用问题码 `text_capabilities.invalid`，并通过 `params.path` 指明出错位置（如 `input.images` / `input.videos` / `input.audios` / `request.audioInput` / `limits.contextWindowTokens` / `limits.maxOutputTokens` / `thinking.adapter` / `thinking.levels` / `thinking.options`）；该问题码与 `path` 属于共享校验函数（前后端同一实现）的返回契约，管理端保存前本地校验据此定位能力页签对应区块 / 字段；服务端管理接口沿用既有 422 `common.invalid_request` 响应（不单独返回问题码）。
- 第一版不加入未消费的字段（如视频 / 音频时长限制）；后续需要时通过新 Spec / 版本扩展。

1.2 输入能力约束（沿用图片现有规则并扩展到三类）：

- 图片：`maxImages` 整数 `0..16`，`maxImageBytes` 整数 `0..30 MiB`；`maxImages = 0` 时 `maxImageBytes` 必须为 `0`，否则 `1..30 MiB`。
- 视频：`maxVideos` 整数 `0..4`，`maxVideoBytes` 整数 `0..200 MiB`；互斥约束同图片。
- 音频：`maxAudios` 整数 `0..4`，`maxAudioBytes` 整数 `0..30 MiB`；互斥约束同图片。
- 未知字段、非整数、越界、缺失对象一律校验失败（问题码 `text_capabilities.invalid`）。

1.2.1 请求方言 `request`（与输入能力限制分离，不进入公开目录）：

- `request` 为对象，第一版仅允许 `audioInput` 字段；`request.audioInput` 取 `"input_audio" | "audio_url"`，默认 `"input_audio"`；未知字段校验失败（`text_capabilities.invalid`）。
- `request.audioInput` 仅影响文本模型音频输入的请求段格式，不属于输入能力数量 / 大小限制。
- 第一版视频固定使用 `video_url` 段；后续协议扩展时在 `request` 下增加对应方言字段，不混入 `input` 限制。

1.3 限制约束：

- `contextWindowTokens` 整数 `4096..10000000`，默认 `128000`；
- `maxOutputTokens` 整数 `256..1000000`，默认 `16384`，必须小于 `contextWindowTokens`，且按规则 4.1 计算得到的 `inputBudget` 必须不少于 `1024`；
- 校验失败返回同一问题码 `text_capabilities.invalid`，不静默修正。

1.4 思考能力约束见规则 5；`thinking` 采用封闭适配器模型（`adapter + levels + default + adapter options`），与输入 / 限制同属 `textCapabilities`；后台选择预设时在草稿中展开为完整适配器配置，保存请求必须携带完整字段，落库与运行时只读展开结果，服务端不根据 `preset` 推导或覆盖字段。

### 2. 输入能力门控与请求构建

2.1 公开目录 / 提交 / 任务 / Agent 对三类输入能力使用同一套规则：

- 选项级能力按当前用户可用线路对应渠道模型逐模态取最保守交集（`max*` 取最小值；任一线路关闭则该模态关闭）。
- 文本生成提交：`refImages` / `refVideos` / `refAudios` 分别按对应 `max*` 数量校验；未开启或超限返回 `422 generate.invalid_params`，不静默丢弃。
- 文本任务运行时：首次选路、恢复快照重选、失败切换按任务所需三类素材数量过滤线路；快照冻结所选线路完整 `textCapabilities`；运行期再次按冻结值校验三类数量（旧快照缺失能力按全部关闭处理，带素材明确失败，任务失败码沿用 `generation.model_unavailable`）。
- Agent `/stream` 接受 `refImages` / `refVideos` / `refAudios`；Agent 消息持久化增加视频 / 音频引用列（现有 `agent_messages.ref_images` 保留并新增 `ref_videos` / `ref_audios`，JSON TEXT 可空），`/tool-result` 不接收新引用参数，续轮从当前回合持久化消息恢复全部媒体引用；`buildAgentMessages` 必须保留当前用户回合的媒体引用（不得在工具续轮中丢失），旧回合历史媒体沿用现有瘦身策略不回放。`/stream` 与 `/tool-result` 均接受可选 `thinkingLevel` 并传入本轮补全（含服务端工具续轮，续轮不丢思考档位）。Agent 前置与每次补全校验使用与目录 / 提交一致的选项交集（按当前回合实际发往上游的各模态数量）；线路选择同时按三类数量过滤线路（与任务共用逐线路能力判断）作为运行期防御。不满足交集时 `/stream` 在建流前返回 `422 agent.input_unavailable`，续轮以 SSE `error` 事件返回 `agent.input_unavailable`（已尝试上游后的换路失败沿用 `agent.upstream_failed`）。`agent.input_unavailable` 文案与注释更新为覆盖图片 / 视频 / 音频。
- 数量为 `0` 的模态不触发限制；纯文本请求不受任何输入开关影响。

2.2 上游请求内容（`openai-chat`）：

- 用户消息 `content` 按固定顺序构建：`text` → 图片 `image_url` → 视频 `video_url` → 音频；
- 视频使用 OpenAI 兼容多模态扩展段 `{ "type": "video_url", "video_url": { "url": "<url 或 data URL>" } }`（与对标项目 Chat Completions 写法一致）；
- 音频按 `request.audioInput` 写入：
  - `audio_url`：`{ "type": "audio_url", "audio_url": { "url": "<url 或 data URL>" } }`；
  - `input_audio`：`{ "type": "input_audio", "input_audio": { "data": "<base64>", "format": "wav | mp3" } }`（第一版 format 封闭枚举 `wav | mp3`）；`input_audio` 始终要求原始字节，不受 `refDelivery` 的 URL 形态影响：引用值域与图片 / 视频一致，API 持久化引用沿用现有 `fileRefSchema`（存储 key 或外部 http(s) URL，不接受 data URL）；解析层与交付层支持 data URL（存储 key 由平台读取原始字节；内部已解析的 data URL 按媒体类型与 base64 解析）；存储 key 按扩展名 / MIME 提取格式（`audio/wav` / `audio/x-wav` → `wav`，`audio/mpeg` / `audio/mp3` → `mp3`），外部 http(s) URL 明确拒绝（不发起远程抓取），无法识别或不受支持的格式明确失败（任务 `generation.reference_unavailable`，Agent `agent.upstream_failed`），不伪造 base64；
- 文本模型的参考素材发送方式沿用线路 `executionConfig.refDelivery` 的 image / video / audio 分类（`refDeliveryKindsFor("text")` 返回三类，后台文本模型基础页签显示对应发送方式配置）；`image_url` / `video_url` / `audio_url` 均支持 URL 或 data URL（`refDelivery = base64` 时存储 key 解析为 data URL，外链 URL 原样透传）；`input_audio` 不走 data URL 字段，按字节读取并转成原始 base64 + format，应用 `maxAudioBytes`；
- 单张 / 单个素材的 `max*Bytes` 在平台实际读取 / 编码字节的路径强制校验（文本任务、Agent、Base64 / `input_audio` 交付）；仅 URL 透传的路径不额外下载，不承诺字节数校验；
- 非文本模型继续拒绝文本模型专属素材类型，不改变既有图片 / 视频生成模型行为。

2.3 文本节点参考区：

- 允许接入图片、视频、音频参考（文本参考仍按现有拼入 prompt 逻辑）；按当前选项输入能力显示可用性 / 上限，提交后由服务端权威校验；模型关闭的模态不提供添加 / 上传入口；
- 参考区新增视频 / 音频卡片与排序 / 删除交互；文本节点 `genSettings` 持久化三类参考顺序（`refOrder` 图片、`refVideoOrder` 视频、`refAudioOrder` 音频，缺省空数组）与 `thinkingLevel`（缺省 `"auto"`），提交请求携带 `refImages` / `refVideos` / `refAudios` 与顶层 `thinkingLevel`；音频引用不按 `request.audioInput` 在前端限制格式（该方言不公开）。

### 2.4 统一文本请求构建器（单一实现）

- 文本生成任务、Agent 请求与管理端请求预览必须共用同一个文本请求构建器 / 协议适配器；输入内容段（`text` / `image_url` / `video_url` / 音频）、OpenAI 消息结构（`role` / `content` / `tool_calls` / tool 消息）、`thinking` 字段写入、服务端输出上限（`max_tokens` / `max_completion_tokens`）、`constants`、结构字段（`model` / `messages` / `stream` / `tools`）的组装与写入顺序 / 冲突覆盖规则只在该构建器定义。
- 共享层新增文本请求构建器并由现有 `buildChannelModelRequestBody` 的文本分支委托（非文本能力保持现有逻辑）：`buildTaskUpstreamRequest`（文本任务）、`completion.ts`（Agent）与管理端 `buildChannelModelPreview` 均调用它；入参为快照 / 草稿的 `textCapabilities` 与 `executionConfig`、`upstreamModelKey`、生效 `paramSchema` 与参数值（任务 `config` / 预览样例值；Agent 无用户参数时可省略）、提示词 + 已解析的三类引用（任务 / 预览）或已解析的中性 Agent 消息列表（`role`、文本 `content`、`toolCalls` / `toolCallId`、每轮已解析媒体引用）、`thinkingLevel` 与输出上限；输入内容段、OpenAI 消息结构与请求体只在此处组装。
- 素材解析（存储读取 / 签名 / data URL / 字节上限 / `input_audio` 格式识别）由运行时解析层在调用构建器前按快照完成；统一构建器接收已解析素材（URL / data URL 字符串；`input_audio` 为 `{ data: base64, format }`）并只负责内容段与请求体组装，不直接访问存储。
- 禁止 Agent `completion.ts` 与文本任务执行各维护一套 body 组装逻辑；Agent 补全运行时持有未裁剪历史与分组元数据，每次尝试按当前快照预算裁剪并重新生成省略说明后再交统一构建器（构建器接收中性消息并输出 OpenAI 消息结构 / 内容段 / `tool_calls` / tool 消息；`completion.ts` 只负责媒体解析、裁剪与估算），并额外传入 `stream: true`、工具定义、`tool_choice` / `parallel_tool_calls`；管理端预览传入示例 prompt、按草稿已开启输入模态生成的示例素材占位与 `thinkingLevel: "auto"`，输出与运行时同构的请求体（含 `max_tokens` 与按 `auto` 解析的思考字段；默认档为空时不写思考字段）。
- 写入顺序固定为：本地自定义参数 → `constants` → 结构字段（`model` / `messages` / `content` 等）→ 服务端输出上限 → 思考适配器字段（保存校验已禁止 `constants` / 自定义参数占用思考字段根，构建器仍按此顺序写入作为防御）；写入自定义参数与 `constants` 时跳过当前生效的服务端保留键（`max_tokens` / `max_completion_tokens` 与启用思考适配器的字段根），即使历史配置残留也不下发；思考适配器只能写白名单字段，不得覆盖 `model` / `messages` / `tools` / `stream` 等结构字段（`model-suffix` 适配器仅允许按规则 5.2 追加模型名后缀）；`reasoning.effort` 等嵌套路径按安全对象创建。

### 3. 公开目录与选项交集

3.1 `GET /api/models` 的文本选项返回公开投影 `textCapabilities`（非 text 为 `null`）：

```json
{
  "input": {
    "images": { "maxImages": 4, "maxImageBytes": 10485760 },
    "videos": { "maxVideos": 1, "maxVideoBytes": 104857600 },
    "audios": { "maxAudios": 1, "maxAudioBytes": 10485760 }
  },
  "limits": { "contextWindowTokens": 128000, "maxOutputTokens": 16384 },
  "thinking": { "levels": ["off", "low", "medium", "high"], "default": "medium" }
}
```

- 输入能力：逐模态取所有可用线路最小值，任一来源关闭 / 非法则关闭；
- `limits`：`contextWindowTokens` 取最小，`maxOutputTokens` 取最小（用于展示与保守输出上限）；注意多线路预算校验不得直接对交集 `limits` 套规则 4.1 公式（min context 与 min maxOutput 可能来自不同线路，结果可能大于某条线路的实际 `inputBudget`）：文本任务提交预检按可用线路逐条计算 `inputBudget` 取最小值，Agent 每次尝试按当前快照线路 `inputBudget`；异常数据按保守默认处理；
- `thinking`：`levels` 取所有来源支持档位的交集；`default` 仅当所有来源一致且为 `""` 或属于交集时沿用，否则为 `""`（路由默认可能不同时交给 `auto`，不强行指定某一档）；交集为空或交集不含任何开启档（如仅剩 `off`）时返回 `levels: []`、`default: ""`，表示不支持思考；
- 不暴露 `thinking.adapter` / 适配器 `options` / 上游字段名 / `request` 方言 / 渠道 / 线路信息；`request.audioInput` 属于请求格式，不在公开目录暴露（前端不需要知道，也不据此限制音频引用格式；服务端按冻结快照的所选线路配置写入并校验）。

3.2 目录展示、提交校验与 Agent 前置 / 补全门控使用同一交集结果；任务 / Agent 线路过滤与运行期校验使用同一逐线路能力判断函数（Agent 交集通过后所有候选线路均满足数量，线路过滤仅防线路集变化）；快照冻结选中线路完整配置。

### 4. 上下文窗口与输出预算

4.1 预算公式（前后端共用同一纯函数，服务端权威）：

- `overhead = min(max(4096, floor(contextWindowTokens / 25)), floor(contextWindowTokens / 4))`（有意区别于对标项目的固定 4096 下限：后者在 4096 窗口下无法留出输入预算；本公式不设 32768 上限，随窗口按约 4% 线性增长，在 10M 窗口为 400000）；
- `inputBudget = contextWindowTokens - maxOutputTokens - overhead`，保存校验要求 `inputBudget >= 1024`；
- 警戒 / 压缩线（后续若加压缩）= `min(floor(contextWindowTokens * 0.8), inputBudget)`；
- Token 估算保守：`tokens = ceil(asciiChars / 4 + nonAsciiChars * 1.5)`（ASCII 约 4 字符 / token，非 ASCII 约 1.5 token / 字符；空串 0）；每条消息固定 +16 token，消息的 `role` / `tool_calls` / `tool_call_id` 等结构化字段按 JSON 文本同规则计入估算，工具 schema 按 JSON 文本同规则估算一次；二进制媒体载荷（data URL / base64）不按字符计入文本估算，按媒体项固定预留（图片 1024、视频 4096、音频 2048 token / 项，集中为共享常量，后续可校准）；估算范围包括 system 提示、历史、当前轮、工具 schema、媒体预留，以及将写入请求体的自定义参数 / `constants` 文本（按 JSON 文本同规则估算）；上游返回 `usage.prompt_tokens` 可作为后续校准来源，不改变硬预算校验。

4.2 Agent 上下文：

- 补全运行时保留未裁剪的历史与旧回合分组；每次上游尝试按当前快照线路 `limits` 计算 `inputBudget` 并裁剪（不直接对选项交集 `limits` 套公式，也不复用上一次尝试的裁剪结果），输出上限取当前快照 `maxOutputTokens` 与运行时单步策略上限的较小值；换路后按新快照重新裁剪 / 校验。裁剪只作用于持久化历史：保留 system、当前用户轮、当前工具调用链；旧回合沿用现有瘦身策略（不回放旧工具轮与旧媒体），以持久化 user 消息为组分界，对实际将回放的旧回合消息按完整组从最老开始省略，并插入「较早 N 组会话未发送、历史未删除」的说明（每次尝试重新生成省略说明、不累积，说明本身计入预算）；当前需求 + 必要上下文仍超预算时返回可操作错误 `agent.context_exceeded`（SSE error 事件，提示缩小范围），不静默截断工具结果。
- 每次上游请求由服务端计算输出上限：取 `min(当前快照线路 maxOutputTokens, 运行时单步输出策略上限（若有）)`；`openai-chat` 第一版写入 `max_tokens`（后续 Responses 等协议由适配器选择 `max_completion_tokens` 等字段），思考预算计入该输出上限，不从前台参数读取。
- Agent 策略的思考意图与上下文预算共同决定请求；不因模型未配置窗口而放弃基础体积 / 条数保护。

4.3 文本生成任务：

- 单轮请求估算输入 token 必须不超过规则 4.1 的 `inputBudget`（即估算输入 + 服务端输出上限 + overhead ≤ `contextWindowTokens`）；提交接口以可用线路最小 `inputBudget` 与提交内容（prompt、三类引用、规范化后的自定义参数值）预检，超限返回 `422 generate.context_exceeded`；路由级 `constants` 与最终 `paramSchema` 以运行时快照为准，任务执行按快照冻结线路预算再次估算，超限使任务失败 `generation.context_exceeded`；不自动截断用户提示词或素材；
- 文本生成提交接受顶层 `thinkingLevel`（`auto | deep | off | minimal | low | medium | high | max`，缺省 `auto`；非法值按请求体校验返回 422 `common.invalid_request`；非 `type = "llm"` 任务携带该字段返回 422 `generate.invalid_params`），校验后存入 `generation_tasks.thinking_level`（TEXT 可空，仅文本任务；请求意图原样保存，换路时按新快照重新解析），不进入 `params` / `config`；
- 服务端按快照线路 `maxOutputTokens` 计算请求输出上限并写入 `max_tokens`（`openai-chat`）；不再存在前台 `maxTokens` 参数。

### 5. 思考等级配置与运行时

5.1 统一档位：`off / minimal / low / medium / high / max`；请求意图 `auto`（模型默认）、`deep`（最高非 `max` 开启档，无则最高开启档）；其他值拒绝。`deep` 是 API / 服务端请求意图，前台选择器第一版提供「默认（auto）」+ 支持档位（不单独提供 `deep` 选项）。

5.2 `thinking` 配置字段（封闭适配器模型，替代通用 `mode + switch + intensity` DSL）：

- `preset?: string`：仅用于后台回显 / 重新套用预设；后台选择预设时在草稿展开为具体适配器配置，保存请求必须已包含完整字段，服务端不根据 `preset` 推导或覆盖字段，运行时忽略；
- `adapter`：封闭枚举 `none | openai-effort | thinking-type | enable-flag | model-suffix`（第一版；后续协议新增适配器，不在配置中存任意字段路径）；
- `levels`：有序归一档位子集；`adapter = none` 时为空；否则非空且至少包含一个开启档（非 `off`）；
  - 是否可关闭由 `levels` 是否包含 `off` 直接决定，不再维护冗余 `mode / switch`：含 `off` 时可关闭，不含 `off` 时为必须思考（收到 `off` 请求时降到最低开启档）；
- `default`：`""`（不发送思考参数，交给上游默认）或属于 `levels` 的档位；
- `options`：随 `adapter` 严格校验的封闭对象；`adapter = none` 时省略，其他适配器可省略（等价 `{}`）或为对象，字段全可选的适配器允许 `{}`（归一化可省略空对象）：
  - `openai-effort`：`{ field: "reasoning_effort" | "reasoning.effort", off: "omit" | "none", values?: Partial<Record<ThinkingLevel, string>> }`；开启写 `field = values[level] ?? level`，关闭按 `off` 写 `"none"` 或省略；
  - `thinking-type`：`{ onValue?: "enabled" | "auto" | "adaptive", effortField?: "reasoning_effort" | "reasoning.effort" | "", effortValues?: Partial<Record<ThinkingLevel, string>> }`；开启写 `thinking.type = onValue ?? "enabled"`，`effortField` 非空时同时写 `effortField = effortValues[level] ?? level`；关闭写 `thinking.type = "disabled"` 并省略 effort；
  - `enable-flag`：`{ budgetField?: "thinking_budget" | "reasoning.max_tokens" | "", budgets?: Partial<Record<ThinkingLevel, number>> }`；开启写 `enable_thinking = true`，`budgetField` 非空时写预算；关闭写 `enable_thinking = false` 且不写预算字段（不得残留）；
  - `model-suffix`：`{ suffixes: Partial<Record<ThinkingLevel, string>> }`；开启给 `model` 追加对应后缀（模型名已以该后缀结尾则不重复追加），关闭不追加；每个开启档必须配置后缀；
- `adapter = none` 时 `levels: []`、`default: ""`、`options` 省略；适配器只能写其声明字段，禁止写 `model`（除 `model-suffix` 适配器追加后缀）/ `messages` / `tools` / `stream` 等结构字段。
- **服务端保留键与冲突规则**：`max_tokens` / `max_completion_tokens` 始终为文本模型服务端保留键；本地自定义参数与 `executionConfig.constants` 顶层键不得使用。自定义参数使用全局保留名（如 `model` / `messages`）或文本保留键（`max_tokens` / `max_completion_tokens` 及启用适配器的字段根）均返回 `custom_param.key_reserved`（在 `validateChannelModelFields` 按 capability 扩展保留集）；自定义参数与 `constants` 同名冲突沿用既有 `custom_param.key_conflict`；`constants` 使用文本保留键返回新增问题码 `exec.constants_reserved` 并带 `key`，保存均 422。启用 `thinking.adapter != none` 时，该适配器实际会写入的顶层字段根同样保留：`openai-effort` → 配置的 `field` 根（`reasoning_effort` 或 `reasoning`）；`thinking-type` → `thinking` 及配置的 `effortField` 根（若配置）；`enable-flag` → `enable_thinking` 及配置的 `budgetField` 根（若配置）；`model-suffix` → `model`（结构性保留）。适配器关闭 / 省略时不得残留同名字段（保存校验已禁止自定义参数 / constants 冲突）；`adapter = none` 时管理员仍可通过 `constants` / 自定义参数显式设置上游字段，但输出上限键仍保留。

5.3 第一版 `openai-chat` 预设（后台下拉，可继续编辑；选择时在草稿展开为 `adapter + levels + default + options`，保存携带完整字段）：

- `openai-gpt5`：`adapter: openai-effort`，`levels` 全部六档，`default: ""`，`options: { field: "reasoning_effort", off: "none", values: { max: "xhigh" } }`；
- `openai-o`：`adapter: openai-effort`，`levels: low / medium / high`，`default: "medium"`，`options: { field: "reasoning_effort", off: "omit" }`；
- `deepseek`：`adapter: thinking-type`，`levels: off / low / high / max`，`default: ""`，`options: { onValue: "enabled", effortField: "reasoning_effort" }`；
- `qwen-hybrid`：`adapter: enable-flag`，`levels: off / medium`，`default: ""`，`options: {}`；
- `qwen-budget`：`adapter: enable-flag`，`levels: off / low / medium / high`，`default: ""`，`options: { budgetField: "thinking_budget" }`；
- `thinking-type-toggle`（豆包 / Kimi / GLM）：`adapter: thinking-type`，`levels: off / medium`，`default: ""`，`options: { onValue: "enabled" }`；
- `openrouter`：`adapter: openai-effort`，`levels` 全部六档，`default: ""`，`options: { field: "reasoning.effort", off: "none" }`；
- `model-suffix`（NewAPI 等网关）：`adapter: model-suffix`，`levels: off / medium`，`default: "off"`，`options: { suffixes: { medium: "-thinking" } }`。

Claude / Gemini 等协议适配器待对应文本协议接入后再新增，不在第一版伪造可用配置。

5.4 校验（后台保存与服务端二次校验同一实现）：

- `preset` 若提供必须为规则 5.3 已知预设 id，且 `adapter = none` 时必须省略 / 为空；服务端不根据 `preset` 展开或覆盖显式字段，未知 `preset` 校验失败（`text_capabilities.invalid`）；
- `adapter = none` 时 `levels` 为空、`default` 为空、`options` 省略；其他适配器 `levels` 非空、至少含一个非 `off` 档、无重复且按固定档位顺序归一；`default` 非空时必须属于 `levels`；
- 适配器 `options` 严格按类型校验，拒绝未知字段：
  - 其他适配器 `options` 可省略（等价 `{}`）或为对象；字段全可选的适配器允许 `{}`（归一化可省略空对象）；`openai-effort` 必须提供 `field` 与 `off`，`model-suffix` 必须提供 `suffixes`；其余 options 字段可省略；
  - `openai-effort` / `thinking-type` 的 `values` / `effortValues` 只允许 `levels` 中的开启档位（即 `levels \ {off}`，不含 `off`），值必须为非空字符串；`thinking-type` 未配置 `effortField` 时 `effortValues` 必须为空 / 省略；
  - `enable-flag` 的 `budgets` 只允许 `levels` 中的开启档位（`levels \ {off}`），整数 `>= 1024` 且 `<= maxOutputTokens - 1`；未配置 `budgetField` 时 `budgets` 必须为空 / 省略；配置 `budgetField` 时必须满足 `maxOutputTokens >= 1025`（否则无法保留至少 1024 思考预算 + 正文输出）；
  - `model-suffix` 的 `suffixes` 只允许 `levels` 中的开启档位（`levels \ {off}`）且必须为每个开启档配置非空后缀，后缀不含空格 / `/ ? #`；`off` / 未知键 / 非 `levels` 档位键拒绝；
  - `thinking-type.onValue`、`openai-effort.off`、各 `field` 取值必须在上述枚举内；
- 适配器必须受当前协议支持（第一版仅 `openai-chat` 支持上述四个适配器 + `none`）；未知适配器 / 非法组合保存失败（`text_capabilities.invalid`）；
- 保存时校验服务端保留键：`max_tokens` / `max_completion_tokens` 不得出现在自定义参数或 `constants`；启用思考适配器时其字段根不得出现在自定义参数或 `constants`（问题码同规则 5.2：自定义参数 `custom_param.key_reserved`，与 `constants` 同名 `custom_param.key_conflict`，`constants` 保留键 `exec.constants_reserved`）。

5.5 请求解析与写入（由统一文本请求构建器 / 思考适配器执行）：

- 请求可携带 `thinkingLevel?: "auto" | "deep" | ThinkingLevel`；缺省 / 空按 `auto`；非法枚举值按请求体校验返回 422 `common.invalid_request`；`adapter = none` 时不发送任何思考参数；
- `auto` → `default`；`default` 为空时同样不发送思考参数（交给上游默认）；
- `deep` → 最高非 `max` 开启档（无则最高开启档）；请求档位不在 `levels` 时：若含 `off` 且请求 `off` 则关闭；不含 `off` 且请求 `off` 降到最低开启档；其他档就近非 `off` 档（等距取低档）；开启请求不会落到 `off`；
- 关闭时按适配器写入关闭表达或省略（`openai-effort.off`、`thinking.type = disabled`、`enable_thinking = false`、`model-suffix` 不追加后缀）；
- 开启时按适配器写入对应字段；预算未显式配置时按本次请求输出上限（规则 4.2 / 4.3 计算的输出上限：Agent 为当前快照线路 `maxOutputTokens` 与运行时单步策略上限的较小值，文本任务为当前快照线路 `maxOutputTokens`）比例计算（minimal 10% / low 20% / medium 40% / high 60% / max 80%），先向下取整为整数，再取下限 1024 并 clamp 到本次输出上限 - 1；显式 `budgets` 同样按本次输出上限 clamp（保存校验保证不超过 `maxOutputTokens - 1`）；预算型适配器要求本次输出上限 >= 1025（保存校验要求 `maxOutputTokens >= 1025`，运行时单步策略上限不得低于 1025）；
- 未来预算型适配器（如 Claude）若要求 `max_tokens > budget`，由适配器自动上调至 `min(本次输出上限, max(budget + 1024, budget + 1))`（校验保证 `budget <= 本次输出上限 - 1`，结果至少 `budget + 1`）；
- 每次上游尝试构建快照冻结所选线路完整 `textCapabilities`，失败切换按新线路重新解析；不跨轮次缓存思考配置。

### 6. 管理后台与前台界面

6.1 后台文本渠道模型：

- 基础页签的参考素材发送方式区（现有 `refDelivery` 卡片）对文本模型显示 image / video / audio 三类（`refDeliveryKindsFor("text")` 返回三类）；音频输入开启时在同一区域参考音频右侧显示「音频上游格式」（`request.audioInput`：`input_audio` / `audio_url`）；音频输入关闭或选择 `input_audio` 时参考音频发送方式不生效（禁用并标注，始终按字节读取），界面给出说明；请求预览的发送方式摘要同步显示三类，音频输入关闭或 `input_audio` 时参考音频摘要标注不生效及原因；
- 能力页签：输入能力为图片理解 / 视频理解 / 音频理解三组开关与数量 / 大小上限（MB/MiB 输入，字节存储）；默认全部关闭；
- 能力页签上下文能力：上下文窗口 Token、最大输出 Token，带范围校验；
- 能力页签思考等级：预设下拉（含「不支持」）、适配器（随预设自动选择，可手动切换）、支持档位、默认档位、适配器专属高级项（如 effort 字段 / 关闭行为 / 取值、`thinking.type` 开启值、预算字段 / 预算、模型后缀）；预设仅作起点，选择时在草稿展开完整配置，保存携带完整字段；手动修改思考配置后清除 `preset` 回显并显示自定义配置；
- 沿用现有输入能力卡片与错误定位；文本模型仍隐藏参数映射页签；共享校验返回的 `text_capabilities.invalid` 按 `params.path` 定位：`request` / `request.audioInput` 定位到基本页签「音频上游格式」，`limits` / `thinking` / `input` 等定位到能力页签对应区块；自定义参数保留键冲突（`custom_param.key_reserved`）及与 `constants` 同名冲突（`custom_param.key_conflict`）定位到前台能力页签的自定义参数字段（沿用现有 `custom_param.*` 映射）；`constants` 保留键冲突定位到高级设置固定字段输入（`exec.constants_reserved`）。

6.2 前台：

- 模型选择器 / 选项展示输入能力标签（图片 / 视频 / 音频理解及上限摘要，按需）；不暴露原始协议映射；
- 文本节点参考区支持图片 / 视频 / 音频引用与上限提示，按当前选项能力控制添加入口；
- Agent 面板与文本生成面板在模型支持思考档位时显示思考等级选择器：选项为「默认（auto）」+ 支持档位；不支持 / 仅单档时不显示或不可调节；Agent 偏好按用户 + 模型存储于本地（`auto` 不持久化具体档位），文本节点将 `thinkingLevel` 持久化在 genSettings（缺省 `auto`）；切换模型后非法档位回 `auto`；请求携带 `thinkingLevel`；
- Agent 附件入口支持图片 / 视频 / 音频引用并按当前模型能力提示上限；文本生成提交与 Agent `/stream` / `/tool-result` 均携带 `thinkingLevel`。

### 7. 迁移与清理

7.1 新迁移将 `channel_models.input_capabilities` 列重命名为 `text_capabilities` 并更新列注释，同时将既有文本模型数据重写为：

- `input.images` 仅在旧值满足 `version = 1`、仅含规范 `images` 字段、`maxImages` / `maxImageBytes` 为合法整数且满足范围与互斥约束时保留；JSON 损坏、结构 / 版本 / 数值非法均按关闭处理；迁移重写需做 JSON 有效性保护（如 `pg_input_is_valid(..., 'jsonb')` 或安全 CASE 守卫），不得因旧值损坏使迁移失败；`input.videos` / `input.audios` 默认关闭；
- `limits` 默认 `contextWindowTokens = 128000`、`maxOutputTokens = 16384`；
- `thinking` 默认 `{ adapter: "none", levels: [], default: "" }`（不保留 legacy 开关）；
- `request` 默认 `{ audioInput: "input_audio" }`；
- 非文本模型保持 `NULL`；
- 同一迁移为 `agent_messages` 增加 `ref_videos` / `ref_audios`（JSON TEXT，可空；与现有 `ref_images` 对称），既有消息按空数组解析；
- 同一迁移为 `generation_tasks` 增加 `thinking_level`（TEXT 可空，仅文本任务；既有任务为 `NULL`，执行按 `auto` 处理）。

7.2 代码层删除 `inputCapabilities` 类型 / 字段 / 校验 / 测试夹具与旧迁移列引用，同步更新目录、提交、任务、Agent 消息持久化 / 请求构建、管理后台、前台与 Spec；不保留双字段兼容读取；旧快照解析器须在校验前剥离 / 忽略旧 `inputCapabilities` 字段（不因其缺失 / 损坏或非 text 非空判定快照非法），统一按 `textCapabilities` 缺失的保守默认处理；补充旧快照含合法 / 损坏 `inputCapabilities` 的回归用例。

### 8. 流式能力现状与边界

- 本项目 `openai-chat` 协议运行时同时支持非流式 JSON 与 SSE 流式响应；Agent 请求固定 `stream: true` 并解析 SSE；文本生成任务上游形态由服务端统一决定，已删除前台 `stream` 参数。
- 对标项目的 `streaming` 是后台模型能力开关（决定是否请求 SSE），不是本项目缺失流式能力；第一版不新增该开关或前台参数。
- 若未来出现不支持 SSE 的文本上游，再单独设计服务端模型能力 / 降级策略，不回到前台 `stream` 参数。

### 9. 文本模型移除前台生成参数

9.1 文本模型不再有内置前台规范字段：`CANONICAL_FIELDS.text` 为空，`schemaCanonicalFields("text")` 返回空数组，默认文本 schema 为空字段 schema（`{ version: 1, fields: [] }`，保存归一化沿用现有 `fieldOrder` / `customFields` 规则）；删除 `temperature`、`maxTokens`、`stream` 的规范字段元数据与 `text_chat` 预设，不保留同义别名或兼容读取。`openai-chat` 默认 `mappings` 为空，渠道模型参数映射页签对文本模型隐藏，服务端校验拒绝把已删除字段作为映射来源；`executionConfig.constants` 仍为通用上游固定字段配置，但不属于前台能力参数。

9.2 前台文本节点与后台文本模型：文本生成面板通过当前选项 schema 渲染参数控件，不出现温度 / 最大输出 / 流式输出控件；当前选项无任何可展示字段时 `GenerationParamsPopover` 不渲染空入口 / 浮层（共享组件行为，不添加文本专用分支）。文本节点提交携带 `prompt`、模型与选项、三类参考素材、`thinkingLevel` 及当前选项生效 schema 中的字段；旧节点数据里残留的 `temperature` / `maxTokens` / `stream` 不展示、不提交、不参与映射，若当前选项通过本地自定义参数显式定义了同 key 字段，则按该自定义字段规则读取与提交。文本节点类型与生成设置类型不再声明这三个内置字段。后台文本模型不展示这三个内置字段，保留本地自定义参数区。

9.3 服务端文本请求：文本生成任务与 Agent 请求统一由规则 2.4 的构建器构造，不从已删除的规范字段读取参数，也不经默认映射写入这些字段；文本任务使用 `prompt`、三类已解析参考素材、生效 schema 中的本地自定义参数与显式 `constants`，并按规则 4.3 / 5.5 写入服务端输出上限与思考字段；Agent 请求固定构造 `stream: true`、`tools`、`tool_choice`、`parallel_tool_calls` 等结构字段，不读取 `paramSchema` / 本地自定义参数，也不得从浏览器提交读取 `temperature` / `max_tokens` / `stream`。Agent 系统提示与工具参数说明不列出已删除的文本参数。

## 技术影响

- `shared/channels.ts`：`TextModelCapabilities` 类型、严格归一化 / 校验、按线路交集、上下文预算纯函数（含 token 估算与媒体固定预留）、思考适配器描述符与解析 / 写入辅助、统一文本请求构建器（`buildChannelModelRequestBody` 文本分支委托）；删除 `TextInputCapabilities` 旧命名（不兼容）；`refDeliveryKindsFor("text")` 返回 image / video / audio 三类；保留键冲突校验接入 `validateChannelModelFields`。
- 管理后台 / 服务 / 路由：`textCapabilities` 保存、审计、快照 DTO、目录聚合；`server/schemas/admin.ts` 与 i18n 文案（新增 `text_capabilities.invalid`、`exec.constants_reserved` 共享校验问题码，服务端保存接口仍返回 422 `common.invalid_request`）；`ChannelModelPreviewInput` 传入 `textCapabilities` 与示例素材；请求预览经统一构建器输出 `max_tokens` / 思考字段 / 三类内容段。
- 平台运行时：提交校验（三类引用、顶层 `thinkingLevel`、预算预检）、任务选路 / 快照 / 运行期门控（三类数量过滤）、`max_tokens` 预算、思考参数写入；`server/crud/task.ts` 读写 `thinkingLevel`；`server/services/platform/protocols.ts` 文本任务走统一构建器；`server/services/resolvers/reference.ts` 支持三类素材字节上限与音频 `input_audio` 读取 / 格式识别 / 外链拒绝；`server/services/agent/context-builder.ts` 与 `completion.ts` 接入预算（保留未裁剪历史与分组，每次尝试按快照重裁）、思考、三类媒体与当前回合媒体保留；`server/http/routes/agent.ts` 接收三类引用与 `/tool-result` 的 `thinkingLevel`；`server/crud/agent.ts` 持久化 `refVideos` / `refAudios`；`server/core/errors/codes.ts` 与中英文案新增 `agent.context_exceeded`、`generate.context_exceeded`（提交预检）与 `generation.context_exceeded`（任务执行）并更新 `agent.input_unavailable` 说明。
- 前端：后台基础页签 `refDelivery` 对文本显示三类并在参考音频右侧提供音频上游格式配置，能力编辑器扩展（输入 / limits / 思考）；`useNodeUpstreamRefs`、`gen-settings-normalize` 与 `TextGenerationPanel` 支持视频 / 音频参考卡片、顺序持久化与思考选择器；Agent 附件（三类引用）与思考选择器 / 本地偏好，`agent/api.ts` 在 `/stream` 与 `/tool-result` 携带 `thinkingLevel`；模型选择器能力标签。
- 迁移：列重命名与数据转换、`agent_messages` 媒体列、`generation_tasks.thinking_level`；测试库 / 开发库执行 `npm run db:migrate:deploy`。

## 异常与边界

- 未开启某模态时提交 / 流式附带该模态素材：明确拒绝，不静默丢弃；文本任务运行期按冻结能力拒绝时任务失败 `generation.model_unavailable`；历史快照缺失能力按全部关闭处理。
- 多线路混合输入能力：逐模态取交集；任一线路关闭则该模态前台关闭，管理员需拆分选项。
- 上下文超预算：Agent 先按整组裁剪最老历史并说明；当前需求本身超预算返回 `agent.context_exceeded`；文本任务提交预检超限返回 422 `generate.context_exceeded`，执行期按快照再次超限使任务失败 `generation.context_exceeded`；不截断关键工具结果或用户提示词。
- 思考档位不受支持：`auto` 用默认；不支持档位就近归一且不落到 `off`；不含 `off` 的模型收到 `off` 降到最低开启档；无配置时不发送任何思考字段；非法 `thinkingLevel` 枚举按请求体校验返回 422 `common.invalid_request`；非文本任务携带 `thinkingLevel` 返回 422 `generate.invalid_params`。
- 思考预算与输出上限冲突：保存时预算必须 `<= maxOutputTokens - 1`；预算型适配器要求 `maxOutputTokens >= 1025`；运行时按协议保证 `max_tokens > budget`（不超过 `maxOutputTokens`）。
- 音频 `input_audio` 需要原始字节：存储 key（及内部已解析的 data URL）读取原始字节并限制 `maxAudioBytes`，外链 URL 与不支持 / 无法识别的格式明确拒绝（不远程抓取），不伪造 base64；`audio_url` 可按 refDelivery 透传 URL。
- 保留键冲突：文本模型 `max_tokens` / `max_completion_tokens` 始终禁止出现在自定义参数与 `constants`；启用思考适配器时其字段根禁止出现在两者（自定义参数全局保留名或文本保留键为 `custom_param.key_reserved`，与 `constants` 同名沿用 `custom_param.key_conflict`，`constants` 保留键为 `exec.constants_reserved`）；`adapter = none` 时允许通过自定义参数 / `constants` 手动写思考字段；既有模型已存在的冲突自定义参数 / `constants` 不被迁移改写，保存时拒绝，运行时构建器跳过保留键并由服务端输出上限 / 思考字段后写覆盖。
- 迁移后旧 `inputCapabilities` 字段 / 代码不存在；旧快照 / 旧模型配置不回退兼容（旧快照忽略 `inputCapabilities`，按保守默认处理）。

## 验收标准

1. 数据层：迁移后 `channel_models.text_capabilities` 存在；既有文本模型图片配置保留、视频 / 音频关闭、limits 默认 128000/16384、thinking `adapter = "none"`、`request.audioInput = "input_audio"`；非文本为 NULL；旧 `input_capabilities` 列删除；`agent_messages.ref_videos` / `ref_audios` 与 `generation_tasks.thinking_level` 存在。
2. 管理接口：三类输入能力、`request.audioInput`、limits、thinking 可保存 / 读回 / 审计；非法范围、互斥约束、未知字段、协议不支持的思考写法、未知 preset、适配器必填 options 缺失、预算越界返回 422；选择预设后草稿展开为完整字段，保存请求携带完整字段；请求预览经统一构建器体现三类内容段 / `max_tokens` / 按 `auto` 解析的思考字段（默认档为空时不写），基础页签 refDelivery 显示三类。
3. 目录：文本选项返回公开投影 `textCapabilities`；三模态与 limits 按可用线路取最小值；thinking levels 取交集且 default 合法；不泄露 `request` 方言 / 适配器映射 / 渠道信息。
4. 文本生成 / Agent：三类引用按能力校验与选路过滤；快照冻结完整能力；运行期（含旧快照）拒绝超限 / 关闭模态（任务失败 `generation.model_unavailable`）；请求内容段按 text → image_url → video_url → audio 构建；音频两种 `request.audioInput` 按配置生成并校验字节，`input_audio` 仅 wav / mp3 且拒绝外链 / 未知格式；Agent 当前回合媒体在工具续轮保留、`/tool-result` 不接受新引用但接收 `thinkingLevel`；文本模型的 refDelivery 三类生效；`generation_tasks.thinking_level` 持久化并在换路时重新解析；超预算明确失败。
5. 上下文预算：Agent 每次尝试按当前快照线路预算裁剪最老历史并插入省略说明（说明计入预算，每次重新生成不累积）；文本任务提交预检按各线路最小 `inputBudget`；当前内容超预算返回 `agent.context_exceeded`；服务端计算输出上限并写入 `max_tokens`（`openai-chat`）；文本任务提交预检 422 `generate.context_exceeded` 与执行期失败 `generation.context_exceeded` 均生效；token 估算与媒体固定预留符合规则 4.1。
6. 思考：各适配器与预设的档位解析 / 归一 / 开关与强度写入符合规则；预算比例与上限约束生效（含 `maxOutputTokens >= 1025` 校验与 clamp）；`auto` / `deep` / 不支持档位 / `off` 边界符合规则；未配置不写思考字段；快照冻结与换路重新解析；自定义参数 / constants 与保留键冲突按问题码被拒；非文本任务 `thinkingLevel` 与非法枚举被拒。
7. 前台：后台基础页签 refDelivery 三类与音频上游格式（参考音频右侧；`input_audio` 时参考音频发送方式不生效）+ 能力页签三组输入能力 / limits / 思考编辑器可用；文本节点参考区支持图片 / 视频 / 音频、参考顺序与 `thinkingLevel` 持久化且文本面板思考选择器可用；Agent 附件支持三类引用、思考选择器按模型档位显示、默认 auto、偏好持久化且换模型回退，`/stream` 与 `/tool-result` 均携带档位；无控制台错误。
8. 自动化：共享 / 服务端 / 前端 / 管理端测试、类型检查、lint、spec links 通过；浏览器走查关键路径通过。

## 待确认事项

1. 数值范围与默认值：图片 16 张 / 30 MiB、视频 4 个 / 200 MiB、音频 4 个 / 30 MiB；默认 `contextWindowTokens = 128000`、`maxOutputTokens = 16384`；是否按此实现？
2. 音频输入 `request.audioInput`：第一版同时支持 `input_audio`（base64 + format，format 限 wav / mp3）与 `audio_url`，按模型配置选择，默认 `input_audio`；是否接受？
3. 第一版思考适配器只覆盖 `openai-chat` 兼容写法（`openai-effort` / `thinking-type` / `enable-flag` / `model-suffix` 及对应预设），Claude / Gemini 等协议适配器接入后再加；是否接受？
4. 上下文占用环 / 自动压缩 checkpoint / 空输出关思考重试是否明确留到后续阶段？

## 当前状态

- 2027-01-01：起草 Spec；仅完成对标项目调研与方案设计，未修改业务代码、未新增迁移。
- 2027-01-01：按用户要求复查最优架构并修订草稿：思考配置由 `mode + switch + intensity` 通用 DSL 改为封闭适配器模型（`adapter + levels + default + options`）；音频请求方言从输入限制拆出到 `request.audioInput`；新增统一文本请求构建器规则（文本任务 / Agent / 预览共用）；修正预算公式与限制校验，补齐上下文超限错误码、公开投影与迁移默认值。
- 2027-01-01：独立复核后再次修订：明确统一文本请求构建器与 `buildChannelModelRequestBody` / 任务 / Agent / 预览的委托关系；补充 Agent 三类媒体持久化、`/stream` 与 `/tool-result` 的 `thinkingLevel`、`generation_tasks.thinking_level`、文本节点参考顺序持久化；补全音频 `input_audio` 格式识别与错误口径、Token 估算公式与媒体固定预留、上下文会话组定义、提交预检 / 执行期超限口径；细化思考 options 必填项、关闭不留预算、保留键冲突问题码；修正后台 refDelivery 位于基础页签、前台范围与验收 / 技术影响。
- 2027-01-01：再次复查修订：拆分同步提交 `generate.context_exceeded` 与异步执行 `generation.context_exceeded`；为 `text_capabilities.invalid` 增加 `path` 定位；明确 `preset` 仅回显、服务端不推导覆盖及未知 preset 拒绝；统一构建器入参补充 `paramSchema` 与参数值；Agent 补全按三类媒体数量选路过滤；省略说明计入预算、显式 budgets 按实际输出上限 clamp；区分 `custom_param.key_reserved` / `key_conflict` 并补充既有冲突配置的处理；保留键只按适配器实际写入字段根约束；明确 `input_audio` 引用值域与内部 data URL 解析、`thinking-type` effort 回退、`model-suffix` 后缀键校验；提交预检说明路由级 `constants` 留待运行时估算；明确 Agent 裁剪按实际将回放的旧回合消息分组；明确素材解析层与统一构建器的职责边界（构建器不读存储）；明确三类素材的 data URL 支持范围（`audio_url` 与图片 / 视频一致支持 URL / data URL，`input_audio` 将 data URL 转原始 base64 + format）；修正预设文案与验收。
- 2027-01-01：独立复核后修复：目录思考档位交集只剩 `off` 时按不支持处理；多线路预算改为逐线路 `inputBudget` 取最小值（交集 `limits` 可能高估可用预算）；预览按 `auto` 解析思考字段并说明默认档为空不写；明确 `text_capabilities.invalid` / `path` 是共享校验契约、服务端仍返回通用 422；文本保留键改用 `custom_param.key_reserved`，避免复用 `custom_param.key_conflict`；补充文本任务运行期素材门控失败码 `generation.model_unavailable`；迁移增加损坏 JSON 守卫并明确非 text 省略归一化为 `null`。
- 2027-01-01：再次独立复核后修复：统一 Agent 媒体门控为选项交集（线路过滤仅作防御）；Agent 补全保留未裁剪历史 / 分组，每次尝试按当前快照线路预算重新裁剪并重新生成省略说明；迁移仅保留满足结构 / 版本 / 数值约束的旧图片配置；明确 `thinking.options` 允许 `{}` 并归一化省略；适配器映射键限定为 `levels \ {off}`；自定义参数冲突定位到前台能力页签自定义参数字段；构建器写入自定义参数 / `constants` 时跳过生效保留键，防止历史冲突配置下发。
- 2027-01-01：第三次独立复核后修复：统一 `deep` 定义（最高非 `max` 开启档，无则最高开启档）；思考比例预算明确先向下取整再下限 / clamp；明确 Agent 与文本任务的输出上限口径；统一构建器接收中性 Agent 消息并负责 OpenAI 消息结构 / 内容段 / tool 格式；Token 估算计入 role / tool_calls / tool_call_id 等结构化字段；旧快照解析器剥离旧 `inputCapabilities` 字段并补充回归用例。
- 2027-01-01：上述待确认事项已按用户指示实现；Spec 生命周期状态仍待用户明确设置。
- 2027-01-01：按用户「按 spec 实现吧」完成实现（状态仍保持草稿，未由用户显式设置生命周期状态）。已验证：`npm run typecheck` 通过；`npm run lint:server` 通过；服务端全量 Vitest 200 文件 / 2674 用例通过（3 文件 / 14 用例按既有配置跳过）；Web 全量 Vitest 426/427 文件通过，唯一失败为既有 `AdminAuditLogsPage` 月末日期选择用例，改动相关 Web 定向测试（AdminChannelsPage / TextGenerationPanel / gen-settings-normalize / model-catalog-store）复跑通过；改动相关 Web 源文件 ESLint 无错误（全量 Web lint 仍有既有无关组件的 import/export 排序错误）；`npm run check:spec-links` 通过；开发库与测试库迁移已应用（`20270101120000_text_model_capabilities`）。未覆盖：浏览器人工走查与验收项确认。
- 2027-01-01：实现复核修复：后台 `text_capabilities.invalid` 的 `request` 路径定位到基本页签「音频上游格式」并显示根级错误，思考手动修改后清除 `preset` 回显；损坏 / 非法 base64 的 data URL 与空音频 data URL 明确失败，迁移对旧图片字段补充 JSON 数值类型校验；Agent 附件按当前模型能力裁剪且本地偏好键统一 `noxrea-*`；补齐任务三类参考运行期、Agent 当前回合媒体保留 / 旧回合媒体不回放、非法 data URL 与 `NaN` 能力边界回归测试。
- 2027-01-01：按用户指示同步修订旧 Spec：[model-input-capabilities.md](model-input-capabilities.md) 标记为「已废弃（被本 Spec 取代）」并收敛为取代索引，原文本参数清理规则并入本 Spec 规则 9「文本模型移除前台生成参数」；[admin-channels-models.md](admin-channels-models.md) 中 `inputCapabilities` / 旧 Spec 引用与文本仅图片输入描述同步改为 `textCapabilities` 及本 Spec 规则引用。
- 2027-01-01：再次复核修复：文本模型音频理解关闭或选择 `input_audio` 时参考音频发送方式统一禁用并分别给出说明，请求预览摘要同步标注不生效及原因；文本提交预算预检与运行时单条 user 消息的 token 估算口径对齐（计入 role 结构化开销）。
- 2027-01-01：用户确认验收并明确将 Spec 状态设为「已实现」。最终验证：服务端全量 200 文件 / 2678 用例通过（3 文件 / 14 用例跳过）；Web 全量 426/427 文件、4409/4410 用例通过（唯一失败为既有 `AdminAuditLogsPage` 月末日期用例）；类型检查、改动文件 lint、`check:spec-links` 通过。实现代码已提交（数据库模型 `f398a470`、主题样式 `85f89351`、账号入口 `7a5762c1`、Agent 与画布架构 `9e036e6a`、文本模型能力 `c51c195e`）。
