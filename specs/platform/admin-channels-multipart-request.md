# 渠道模型请求体格式与 multipart/form-data（Admin Channel Multipart Request）

状态：已实现（2026-12-23 用户确认验收并指示更新状态；实现随 `6349b3c9` 提交并推送至 `origin/main`，后续管理后台界面精简与生成任务渠道名展示随 `6501d631` 提交并推送。2026-12-26 增补规则 4.1「请求体格式切换时的参考素材映射受控转换」、端点配置单列布局与格式徽章清理，随 `09ac5155`、`5b57194b`、`59165560` 提交并推送至 `origin/main`；用户确认验收并指示将状态更新为「已实现」。验收与验证记录见文末「当前状态」）

## 目标

为渠道模型增加**发送端 multipart/form-data 能力**：部分上游接口不接受 JSON 传图片（如 OpenAI 兼容的图片编辑 `/images/edits`、视频创建 `/videos`），需要把普通字段作为文本 Part、参考素材作为二进制文件 Part 发送。本 Spec 只覆盖这一发送能力及其必要的配置、预览与记录配套；不改动执行配置结构、协议体系、调度、快照与结果链路。

## 范围

- 端点级请求体格式选择（默认 JSON，可标记 multipart），保存在既有 `executionConfig` 中（规则 1）。
- 参考素材的文件类映射 `file[]`（含 `singleTarget`）/ `file-pair` 及其校验（规则 2）。
- 共享请求构建的 multipart Part 输出与管理端预览（规则 3）。
- 管理端配置入口：基本页高级配置端点输入框后的格式选择、参数映射页文件类结构、预览页 multipart Part 清单（规则 4）。
- 运行时把 multipart 请求流式发送到上游：文本 Part、文件 Part（存储流 / `data:` / 受控外链）、Content-Type、重定向与错误语义（规则 5）。
- 既有上游请求记录对 multipart 请求体的脱敏表示（规则 6，不改表结构）。

### 非目标

- 不升级执行配置版本、不新增迁移、不引入端点角色 / 映射元数据目录 / 请求计划分层等体系化改造；`endpoints`、`mappings`、`constants`、`refDelivery` 的既有结构不变。
- 不新增或修改端点：不实现 `video.content` 内容下载端点，不改变轮询地址、同步 / 异步流程、结果下载与存储。
- 不支持 `openai-chat`（`text.completions`）、`ark-image`、`ark-video` 切 multipart；不实现任意自定义 Content-Type。
- 不提供 multipart 嵌套字段语法或点号路径拆分；Part 名按配置原样输出。
- 不自动改写非参考素材映射与协议模板；仅在引用端点请求体格式变化时按规则 4.1 转换参考素材映射；不依赖旧 JSON 目标字段猜测新格式字段名，不引入跨协议任意外推。
- 不改变调度冷却、执行快照结构、`refDelivery` 文本语义、上游请求记录表结构与管理接口字段。
- 不改变渠道模型列表、任务详情等其他界面（除规则 4 所述入口与预览）。

## 现状与证据（已验证事实）

- 共享层 `shared/channels.ts`：`ExecutionConfig`（version 1）无请求体格式字段；`buildChannelModelRequestBody` 只产出 JSON `body`（顺序为本地自定义参数 → `constants` → `model` → `prompt` / `messages` / `content` → `mappings`，`setNestedValue` 按点号嵌套）；`buildChannelModelPreview` 只输出 JSON；`ProtocolEndpointDefinition` 只有 `key / label / default / fill / hint`；参考素材映射只支持 JSON 结构 kind。
- 管理端：`ChannelModelSheet` 基本页高级配置只有端点覆盖与固定上游字段；映射编辑器只支持 JSON 映射；请求预览只展示 JSON 请求体；参考素材发送方式只针对 URL / Base64。
- 运行时：`server/services/platform/execution.ts` 的 `runAttempt` 在构建请求前经 `resolveSnapshotReferences` 把全部参考素材按 `refDelivery` 解析为 URL 或 base64 data URL（`readSelfFile` 整份读入内存）；`outbound.ts` 的 `buildChannelRequestHeaders` 默认 `Content-Type: application/json`，`fetchChannel` 固定 `JSON.stringify(body)` 并手动逐跳重定向；存储后端 `StorageBackend.get(key, { signal })` 返回可流式读取的 Node `Readable`。
- 参考项目 basketikun（`/h/infinite-canvas/basketikun`）全仓核对：multipart 仅出现在发往上游的请求上——`image.ts` 的 OpenAI 图片编辑 `/images/edits` 用 `FormData`（文本字段 `set`，参考图 1 张用 `image`、多张用 `image[]`）；`video.ts` 的 OpenAI 视频创建 `/videos` 用 `FormData`（`first_frame` / `last_frame` 或 `image[]`、`video[]`、`audio[]`）；`model-plugin.ts` 插件脚本自行构造 `FormData`，HTTP 封装仅在 body 为 `FormData` 时不设置 `Content-Type`。没有 multipart 配置系统、接收端解析、持久化或结果处理；`/videos/{id}/content` 是普通 GET 下载，不属于 multipart。

## 术语

- **端点有效格式**：`executionConfig.requestFormats?.[endpointKey] === "multipart"` 时为 `multipart`，否则为 `json`。
- **引用端点**：承载参考素材的提交端点。图片：`image.edits` 配置值非空时为 `image.edits`，否则为 `image.generations`；视频：`video.generations`。引用端点的有效格式决定参考素材映射可选结构（规则 2）。
- **文本类 / 文件类映射**：参考素材源（`refImages` / `refVideos` / `refAudios`）的映射 kind，文件类为 `file[]`、`file-pair`，其余为文本类。
- **Part 计划**：共享构建为 multipart 请求输出的有序列表；文本 Part `{ type: "text", name, value }`，文件 Part `{ type: "file", name, source, index }`（`index` 为该素材源列表的 0-based 下标）。共享层不读取文件字节。

## 业务规则

### 1. 端点格式选择与配置

- `ProtocolEndpointDefinition` 增加可选 `allowMultipart?: boolean`。当前允许 multipart 的端点仅：`openai-image` 的 `image.generations`、`image.edits`，`openai-video` 的 `video.generations`。其他端点保持仅 JSON。
- `ExecutionConfig` 增加可选 `requestFormats?: Record<string, "json" | "multipart">`（不升版本）。实际只需持久化 `"multipart"` 覆盖；归一化规则：
  - 仅保留当前协议 `allowMultipart` 端点的合法值，端点键未知或值非法丢弃；值为 `"json"`（等于默认）时删除该键；
  - 无该字段（既有配置 / 旧快照）按全部 JSON 处理，不迁移、不回填；
  - `normalizeExecutionConfig`、`server/utils/channel-config.ts` 的 `parseExecutionConfig`、`server/services/admin/channels.ts` 的保存构造与批量加入必须读写该字段（防止手工构造对象丢弃新字段）。
- 保存校验（`validateExecutionConfigInput`，随 `validateChannelModelFields` 422 返回）：提供 `requestFormats` 时须为普通对象，键属于当前协议 `allowMultipart` 端点，值只能是 `"json"` 或 `"multipart"`，否则返回 issue `exec.request_formats_invalid`（新增错误码及中英文案）。归一化后的值落库并进入执行快照 `executionConfig`。
- 执行快照结构不变，随 `executionConfig` 冻结 `requestFormats`；旧快照无该字段按 JSON 执行。
- 端点地址、模板、轮询地址与结果处理不因本能力变化；`openai-video` 的 JSON 默认仍为 `/videos/generations`，不新增 `video.content`。

### 2. 参考素材文件类映射

- `ExecutionMapping` 增加可选 `singleTarget?: string`（仅 `file[]` 有效）。文件类 kind 仅参考素材源可用，只有 `file[]` 与 `file-pair` 两种：
  - `file[]`：每项发送一个同名文件 Part；实际仅 1 项且 `singleTarget` 非空时 Part 名为 `singleTarget`，否则为 `target`（对应上游 1 张用 `image`、多张用 `image[]`）；目标名（`target`，或单文件时的 `singleTarget`）为空不下发。`normalizeMapping` 仅对 `file[]` 保留去空白后的 `singleTarget`，其余 kind 丢弃。
  - `file-pair`：`pair[0]` / `pair[1]` 分别为首 / 次项文件 Part 名（如 `first_frame` / `last_frame`），只发送已填写名称且有对应项的 Part。
- 允许条件：
  - 引用端点有效格式为 `multipart`：参考素材源只允许文件类 kind——图片 `refImages`：`file[]`；视频 `refImages`：`byVideoMode`、`file[]`、`file-pair`；`refVideos` / `refAudios`：`byVideoMode`、`file[]`。`byVideoMode` 分支 kind 只能取该素材源可用的文件类 kind（`file[]` / `file-pair`），不沿用 JSON 默认分支结构。不保留「单文件 Part（只取首项）」kind，也不允许在 multipart 下把参考素材映射为文本类 kind。
  - 引用端点有效格式为 `json`：只接受 JSON 允许的文本类 kind（`kind` 矩阵见 [admin-channels-models.md](admin-channels-models.md) 规则 6「渠道模型（加入、移出、保存、删除）」中的 `mappings` 校验；2026-12-23 已独立收窄），出现文件类 kind 返回 `exec.mapping_kind_invalid`。
  - 非参考源仍仅 `single`；`byVideoMode` 只用于参考素材源。
- 字段校验：`target` / `pair` / `singleTarget` 沿用 `MAPPING_TARGET_MAX`（256）与 `isSafeMappingPath`，拒绝含 CR/LF 的名称（防 Part 头注入；`"` 编码时按 RFC 7578 转义）；`singleTarget` 非字符串或超长返回 `exec.mapping_target_invalid`（分支内沿用 `exec.mapping_branch_invalid`）。`validateChannelModelFields` 先校验 `requestFormats`，再按引用端点有效格式校验映射。
- 界面保存前本地校验：双向拦截并定位映射行——引用端点当前为 JSON 且存在文件类映射时提示「参考素材端点当前为 JSON，不能使用文件类映射：…；请先将请求体格式切换为 multipart/form-data」；引用端点当前为 multipart 且参考素材映射存在非文件类结构（含 `byVideoMode` 分支）时提示「参考素材端点当前为 multipart/form-data，参考素材只能使用文件类映射：…；请将映射结构改为文件数组或首尾帧两文件 Part」。

### 3. 共享请求构建与预览

- 共享构建按所选提交端点的有效格式输出：
  - `json`：与现有 `body` 逐字段一致，不改变任何 JSON 行为。
  - `multipart`：输出有序 Part 计划，字段顺序与 JSON 构建一致——本地自定义参数 → `constants` → `model` → `prompt` → `mappings`。
- 文本 Part 规则：
  - 值编码：字符串原样；数值 / 布尔转字符串；对象 / 数组 `JSON.stringify`；`undefined` / `null` 跳过；`UNSAFE_PATH_SEGMENTS` 跳过。`constants` 中与后写权威字段同名的键不重复输出（权威字段覆盖语义与 JSON 一致）；`array` 与 `file[]` 的重复同名 Part 属显式重复。
  - `model` = `upstreamModelKey || "upstream-model"`；`prompt` = 提示词；本地自定义参数按顶层字段名原样输出。
  - 映射文本类 kind（有效配置下 multipart 非参考素材字段仅 `single`，其余结构仅用于未保存草稿预览）：`single` → 名为 `target` 的单个文本 Part；`array` → 名为 `target` 的每项一个文本 Part；`array[].<key>` → 名为 `target` 的单个文本 Part（值为与 JSON 输出一致的数组 JSON 字符串）；`slot:first` → 首项一个文本 Part；`pair` → `pair[0]` / `pair[1]` 各一个文本 Part。`valueMap`、`sizeMode: "pixels"` 换算、`auto` 透传、`omitFalse` 与 JSON 共用同一求值。文本 Part 名即完整 `target` 原样，不拆点号嵌套。
- 文件类映射不产生文本 Part，按规则 2 生成 `{ type: "file", name, source, index }` 计划项；`byVideoMode` 按当前模式分支输出（分支只取 `file[]` / `file-pair`），不使用的素材源跳过。
- multipart 引用端点出现非文件类参考映射（仅未保存草稿可能出现）：构建忽略该映射并给出警告，不生成文本 Part。
- 警告：保留既有像素表、未映射字段、视频模式素材源 / 分支缺失、`pair` 不完整等警告；新增 `file[]` 目标名缺失与 `file-pair` 首尾帧字段名不完整的警告（不给上游发送不完整 Part）。
- 端点选择与 URL 解析保持现状；引用端点有效格式由共享函数按规则 2 定义统一取得，构建、校验与预览使用同一结果。
- 预览：由同一 Part 计划派生。multipart 时展示格式徽标、文本 Part 与文件 Part 清单（文件 Part 用样例文件名 / MIME / 体积展示，来源标注如 `refImages[0]`）以及警告；JSON 预览保持不变。共享 `ChannelModelPreview` 增加 `format` 与 `parts`（JSON 时 `body` 仍为原结构）。

### 4. 管理端配置界面

沿用 [admin-channels-models.md](admin-channels-models.md) 规则 20「渠道模型抽屉重设计与组件化」的四页签与 `components/ui` 组件约定。

- **基本页 · 高级配置**：端点配置按单列排列，每个端点独占一行；`allowMultipart` 端点的输入框后紧跟格式 `Select`（`JSON（application/json）` / `multipart/form-data`），不显示额外的状态徽章；选择写为 `requestFormats[endpointKey]`（选回 JSON 即删除覆盖）。其他端点不变；切换格式不重建模板；若切换的是引用端点并导致引用端点有效格式变化，按规则 4.1 转换参考素材映射，其他映射不改写。
- **参数映射页**：引用端点有效格式为 multipart 时，参考素材行 kind 只提供文件类选项（图片 `refImages`：`file[]`（文件数组，单 / 多字段）；视频 `refImages`：`byVideoMode`、`file[]`、`file-pair`（首尾帧两文件 Part）；`refVideos` / `refAudios`：`byVideoMode`、`file[]`），不再提供 JSON 文本类 kind；`file[]` 显示多文件字段名输入（placeholder「多文件字段名（数组），如 image[]」）与可选单文件字段名输入（placeholder「单文件字段名（可选，仅 1 个时用），如 image」），并给出生效规则提示「多文件时每项以多文件字段名重复发送；实际只有 1 项且填写了单文件字段名时改用单文件字段名。」；`file-pair` 显示首帧 / 尾帧文件字段输入；`byVideoMode` 分支只提供并默认生成文件类结构（首尾帧模式默认 `file-pair`，其余默认 `file[]`）。JSON 引用端点提供收窄后的文本类选项（`kind` 矩阵见 [admin-channels-models.md](admin-channels-models.md) 规则 6「渠道模型（加入、移出、保存、删除）」）；格式与映射结构冲突双向拦截并定位映射行。
- **基本页 · 参考素材发送方式**：当引用端点有效格式为 multipart 时显示说明「文件类映射作为 multipart 文件 Part 直传，不参与这里的 URL / Base64 设置」；下拉仍可编辑，但 multipart 引用端点下参考素材不读取该设置（仅 JSON 引用端点生效）。
- **请求预览页**：multipart 时端点 URL 后显示格式，展示「multipart/form-data 请求体清单」（文本 / 文件 Part 计数、Part 表格、样例报文结构：Part 头与 `<二进制流 · … · 来源 …>` 占位、结束边界）；JSON 预览不变。
- 不新增列表徽章、样例参考图张数选择或其他页面改动。

### 4.1 请求体格式切换时的参考素材映射受控转换（2026-12-26 增补）

- **协议默认模板（单一来源）**：共享层协议定义同时维护 JSON 与 multipart 两套参考素材默认映射，`buildExecutionTemplate` 的 JSON 默认与新 multipart 默认由同一协议默认来源派生。`openai-image` 的 `refImages`：JSON 默认 `array → image_urls`；multipart 默认 `file[] → image[]`（`singleTarget: "image"`）。其余内置协议（含 `openai-video` 的 `byVideoMode` 各分支及 `refVideos` / `refAudios`）的 multipart 参考默认同样集中在协议默认模板；没有默认字段名的分支留空。切换转换、共享请求构建与保存校验必须使用同一默认来源，禁止按旧 JSON 目标名猜测或沿用新格式字段名。
- **触发条件**：用户在渠道模型编辑抽屉基本页切换端点请求体格式，且引用端点的有效格式发生变化（JSON ↔ multipart）时，检测当前草稿中的参考素材映射（`refImages` / `refVideos` / `refAudios`，含 `byVideoMode` 分支）是否与新格式兼容：
  - 已兼容或无参考素材映射：仅更新 `requestFormats`；
  - 存在不兼容结构：在同一次草稿变更中直接按下方转换规则重写参考素材映射并更新 `requestFormats`，不弹确认对话框；
  - 切换非引用端点（不改变引用端点有效格式）的格式不触发转换。
- **直接转换**：选择请求体格式即视为确认切换，不增加二次确认弹窗；转换后若缺少必填目标字段，定位到映射页提示必填。
- **转换规则**：
  - JSON → multipart：对每个参考素材源映射按协议 multipart 默认模板重写结构：图片 `refImages` 为 `file[]`；视频 `refImages` 按当前开放的视频模式补齐 `byVideoMode` 分支（首尾帧 `file-pair`、其余 `file[]`）；`refVideos` / `refAudios` 按协议默认为 `byVideoMode` 或 `file[]`。目标字段 / `pair` / `singleTarget` 取新格式默认值，不保留旧 `image_urls` 等 JSON 字段名；清空新 kind 不适用的字段（`singleTarget` 仅 `file[]`、`pair` 仅 `file-pair`、`byVideoMode` 仅该 kind，参考源上的 `valueMap` / `sizeMode` 等 JSON 专属字段移除）。
  - multipart → JSON：对参考素材源映射按协议 JSON 默认模板重写（图片 `array → image_urls`；视频按既有 JSON 默认 `byVideoMode` / `array` 分支），删除 `singleTarget` 等 multipart 专属字段，不残留 `file[]` / `file-pair`。
  - 非参考素材映射（`size` / `resolution` / `quality` / `n` / `seconds` 等）、`constants`、`endpoints`（`requestFormats` 除外）、`refDelivery` 与参数 schema 不变；映射行顺序保持，`byVideoMode` 仅调整参考素材源的分支结构。
  - 若协议没有对应源 / 模式的 multipart 默认字段名：转换后的目标名 / `pair` 留空并定位到映射页提示必填，不沿用旧 JSON 字段；保存校验按规则 2 兜底拦截。
- **草稿内按格式保留**：本次编辑保存前，草稿分别保留 JSON 与 multipart 的参考素材映射快照；首次切到某格式时由协议默认模板生成该格式映射，切回原格式时恢复原格式的草稿映射（来回切换不丢失已编辑的映射）。保存时只输出当前生效格式对应的 `mappings`（持久化结构不变）；再次打开编辑后切到另一格式时，重新按协议默认模板生成该格式映射（不持久化双套映射）。
- 既有规则 2 的允许条件与服务端校验保持最终兜底：本地保存前仍拦截格式与映射结构冲突并定位映射行；上述转换后正常情况下不再出现旧 JSON 字段残留导致的冲突。

### 5. 发送端 multipart 执行

- 仅当本次提交端点有效格式为 `multipart` 时走 multipart 发送；`json` 路径与现有发送完全一致（含参考素材全量按 `refDelivery` 解析、`fetchChannel` 的 JSON 序列化）。`openai-video` 不新增内容下载，轮询与其他端点行为不变。
- 参考素材按映射区分：
  - 文件类映射的素材源不进入 `refDelivery` 解析（不签发 URL、不转 base64、不整份读入内存）；提交闸门前按 Part 顺序打开资源：
    - 存储 key：`StorageBackend.stat` 确认存在，`StorageBackend.get(key, { signal })` 得流（local / S3 同接口）；MIME 按扩展名、文件名取 basename；
    - `data:` URL：发送时按声明 MIME 解码为字节流；
    - 外链 `http(s)`：经受控出站 GET（每跳 SSRF 校验、手动重定向上限、超时、不携带渠道凭据与自定义请求头）并流式转发，要求 2xx。
    - 任一资源打开失败（存储不存在 / 外链不可达或非 2xx / SSRF 拒绝 / `data:` 非法）在闸门前失败 `generation.reference_unavailable`，不进入闸门、不产生请求记录、不冷却、不切换后备；已打开资源全部释放。
  - multipart 引用端点下参考素材映射只能是文件类（规则 2）；未配置映射的素材源不进入请求体。
- 请求编码与发送：
  - 服务端每次提交生成随机 boundary，`Content-Type: multipart/form-data; boundary=<boundary>` 与请求体一致，作为最终请求头不可被渠道自定义请求头覆盖；`Authorization: Bearer <apiKey>` 与渠道自定义头沿用 `buildChannelRequestHeaders` 合并。
  - Part 顺序按规则 3：文本 Part 以 UTF-8 写入；文件 Part 写 `Content-Disposition: form-data; name="…"; filename="…"` 与 `Content-Type`，随后将已打开源流背压写入（不整份缓冲、不落临时文件、不转 base64），结束写 `\r\n`；全部结束写结束 boundary。
  - `fetchChannel` 支持流式请求体（Node `fetch` 的 `duplex: "half"`）。保持既有 `redirect: "manual"`、逐跳 SSRF 校验、跨源剥离敏感头、301 / 302 / 303 改写 GET 并丢弃请求体与取消源流；307 / 308 保留 POST 时按同一 Part 计划重新打开文件源生成新请求体流，重开失败按 `generation.submission_uncertain` 收口。请求结束、异常或闸门后中止时取消流、关闭外链响应与 dispatcher。
  - 闸门后已发起 `fetch` 的网络 / 超时 / 流错误沿用 `generation.submission_uncertain`（不冷却、不切换、不重试）；闸门通过但 `fetch` 前中止按既有 `releaseUnsentSubmission` 回退并删除本次记录。日志与错误不输出请求体、文件内容、凭据、签名 URL 或 `data:` 原文。

### 6. 上游请求记录

沿用 [admin-task-upstream-request.md](admin-task-upstream-request.md) 的捕获时机（规则 1「捕获范围与时机」）、同事务写入、脱敏与截断（规则 4「脱敏与安全边界（写入时单一实现）」）及管理接口 / 界面（规则 6「管理接口契约」、规则 7「界面展示」），仅扩展 multipart 请求体的 `body` 表示，**不改表结构、不新增列或接口字段**：

- multipart 提交的 `body` 记录为 `{ "parts": [...] }`：文本 Part `{ "name", "type": "text", "value" }`（值按既有敏感键 / 存储占位 / URL / `[data-url omitted]` / 4096 字符截断脱敏）；文件 Part `{ "name", "type": "file", "filename", "contentType", "source" }`（存储 key → `[storage-ref <kind> #<n>: file-part omitted]`，`data:` → `[data-url omitted]`，外链为既有 URL 脱敏后的地址）。
- 不记录二进制内容、文件大小、boundary 或请求头；整体超过 64 KiB 按既有规则缩短 / 截断；异常降级占位不变。
- JSON 提交的记录保持现有结构；管理端任务详情直接按既有 JSON 代码块展示，无需改动。

### 7. 安全、规模与规范同步

- 文件 Part 全程流式背压，内存占用有界，不随文件大小线性增长；统一经存储后端接口，部署中立；Part 名与文件名按 RFC 7578 转义（拒绝 CR/LF），不用于落盘路径；日志与记录脱敏边界同规则 5、6。
- 实现时同步：
  - [admin-channels-models.md](admin-channels-models.md)：规则 3「内置协议目录」补充 `allowMultipart`；规则 6「渠道模型（加入、移出、保存、删除）」的 `executionConfig` 与映射校验引用本 Spec 规则 1–2；规则 8「前台能力交集、映射覆盖与请求预览（共享纯函数，前后端同一实现）」补充 multipart 预览并引用规则 3；规则 11「管理页面（`/admin/channels`）与交互」、规则 20「渠道模型抽屉重设计与组件化」引用规则 4；规则 15「平台请求构建、协议运行时、出站与参考素材」引用规则 5。
  - [admin-task-upstream-request.md](admin-task-upstream-request.md)：规则 2「记录结构」与规则 4「脱敏与安全边界（写入时单一实现）」补充本 Spec 规则 6 的 multipart `body` 结构。

## 技术影响

- **共享层** `shared/channels.ts`：端点定义增加 `allowMultipart`；`ExecutionConfig` 增加可选 `requestFormats`；`ExecutionMapping` 增加 `singleTarget`；`normalizeExecutionConfig` / `normalizeMapping` 保留对应字段；`mappingKindOptionsFor` 按引用端点有效格式给出文件类 kind；`validateMapping` / `validateExecutionConfigInput` 增加文件类 kind 与 `exec.request_formats_invalid`；`buildChannelModelRequestBody` 与 `buildChannelModelPreview` 按有效格式输出 JSON 或 multipart Part 计划（共用映射求值）；增加引用端点有效格式共享查询函数。2026-12-26 增补：协议定义集中提供 JSON / multipart 两套参考素材默认映射（`buildExecutionTemplate` 与格式切换转换共用同一默认来源），并新增纯函数计算切换后的参考映射（含 `byVideoMode` 分支），供管理端与单测复用；不改变执行配置与快照的持久化结构。
- **服务端**：`server/utils/channel-config.ts` 与 `server/services/admin/channels.ts` 读写 `requestFormats`（不改变配置版本）；`server/services/platform/protocols.ts` 传递所选端点格式；`execution.ts` 按映射分流文本 / 文件素材并传入 Part 计划；新增文件源打开辅助（存储流 / `data:` / 受控外链）；`outbound.ts` 的 `fetchChannel` 支持流式请求体与 `Content-Type` 必需头；`upstream-request.ts` 支持 multipart `body` 脱敏结构。无数据库结构变更、无迁移。
- **Web 管理端**：基本页高级配置格式选择、参数映射页文件类 kind 与输入、预览页 multipart 清单及 i18n 文案、测试；2026-12-26 增补：基本页切换引用端点格式时直接调用共享转换函数并同步更新格式与参考映射（不弹确认对话框），编辑抽屉草稿按格式保留参考素材映射快照，参数映射页定位 / 提示转换结果；其他页面不变。
- **测试**：共享单测（归一化、校验、Part 计划、警告、预览）、服务端运行时测试（模拟上游解析 multipart、预检失败、重定向 / 重放、资源释放、JSON 回归）、上游请求记录脱敏测试、Web 组件测试与浏览器走查。

## 异常与边界

- 旧配置 / 旧快照无 `requestFormats`：按 JSON 执行，无迁移。
- `requestFormats` 非对象、端点键不属于 `allowMultipart` 或值非法：保存 422 `exec.request_formats_invalid`；归一化丢弃无效项。
- JSON 引用端点 + 文件类映射：保存 422 `exec.mapping_kind_invalid`，界面本地拦截并提示切换格式；multipart 引用端点 + 文本类参考映射：保存 422 `exec.mapping_kind_invalid`，界面本地拦截并提示改为文件类。
- 引用端点格式切换时参考映射不兼容：直接按协议默认模板转换并同时更新 `requestFormats` 与参考映射（不弹确认对话框）；转换后仍不合法或协议无默认字段名时目标留空并提示必填，保存仍由规则 2 校验拦截。
- 草稿内 JSON ↔ multipart 来回切换：切回已编辑格式时恢复该格式映射快照；未保存关闭抽屉不保留任何草稿；保存后只落当前生效格式映射，不持久化双套映射。
- `file[]` 仅 1 个素材且 `singleTarget` 非空取 `singleTarget`，否则 `target`；0 个素材不下发；多素材以同名 Part 重复；`singleTarget` 仅 `file[]` 生效。
- `file-pair` 缺名称或对应素材时仅发送可发送项并警告。
- 文件 Part 预检失败：`generation.reference_unavailable`，不进闸门、无记录、不冷却、不换路。
- 闸门后流错误 / 中止 / 超时：`generation.submission_uncertain`，不重试、不换路，记录保留；来源流与连接释放。307 / 308 重开失败同口径；301 / 302 / 303 不重新创建流。
- 外链 / 大文件沿用既有出站超时与中止约束，不整份缓存；不新增单文件大小上限。
- `video.content`、`video.poll`、同步响应解析、结果下载、调度冷却、`refDelivery` 设置项与系统设置均不在本期变化范围。

## 验收标准

1. **格式配置**：`allowMultipart` 端点生效；`requestFormats` 归一化（缺省 / 非法 / 默认值清理）与保存校验（422 `exec.request_formats_invalid`）；`parseExecutionConfig`、管理端保存与快照往返保留 `requestFormats`；JSON 模板与 `video` 端点默认不变。
2. **映射与校验**：共享单测覆盖 `file[]`（`singleTarget` 归一化）/ `file-pair` 的允许与禁止矩阵（JSON 引用端点拒绝文件类、multipart 引用端点只接受 `file[]` / `file-pair` 并拒绝文本类与已删除的 `file`、`byVideoMode` 分支只接受文件类、字段长度与 CR/LF 限制）；既有 JSON 校验回归通过。
3. **构建与预览**：multipart Part 顺序、文本编码（`valueMap`、像素尺寸、`auto`、`omitFalse`、重复字段、点号不拆嵌套）、文件 Part 命名（`file[]` 单 / 多文件与 `singleTarget`、`file-pair`）、警告；JSON 构建与预览逐字段回归一致；`buildChannelModelPreview` 输出 `format` 与 `parts`。
4. **管理端界面**（组件测试 + 浏览器走查）：端点配置按单列排列，格式选择位于基本页高级配置端点输入框后（不显示状态徽章）；映射页在 multipart 引用端点只提供文件类 kind 与对应输入（JSON 引用端点选项不变）；格式与映射结构冲突双向本地拦截并定位；预览页显示格式与 multipart Part 清单；无原生 `title`、1280 宽度无溢出、无控制台错误。
5. **发送端运行时**（服务端测试 + 模拟上游）：multipart 提交的 `Content-Type` 与 boundary 正确，模拟上游按 RFC 7578 解析得到与 Part 计划一致的文本字段与文件字节（单图 `image`、多图 `image[]`、`file-pair`）；存储 key 素材流式上传、不签发 URL、不产生 base64；`data:` 与受控外链可用且不带渠道凭据；预检失败不进闸门且 `generation.reference_unavailable`；流错误、取消、307 重放、302 改 GET、资源释放符合规则 5；JSON 发送回归不变。
6. **上游请求记录**：multipart `body` 为 `{ "parts": [...] }`（文本脱敏 / 截断、文件来源占位、无二进制 / boundary / 请求头），表结构与管理接口无变化；JSON 记录回归通过。
7. **工程检查**：`npm run typecheck`、`npm run lint`、根目录与 Web Vitest（单 worker 串行）通过；`npm run check:spec-links` 通过；规则 7 所列既有 Spec 已同步；新增文案中英文齐全。
8. **格式切换受控转换**（共享单测 + Web 组件测试 + 浏览器走查）：协议默认模板同时提供 JSON / multipart 参考默认（`openai-image` multipart `refImages` 为 `file[]` / `image[]` / `image`）；JSON → multipart 与 multipart → JSON 仅转换参考素材映射，清空新 kind 不适用字段、保留非参考映射与顺序；引用端点有效格式变化且映射不兼容时直接转换并同时更新 `requestFormats` 与参考映射（不弹确认对话框）；非引用端点切换不触发转换；草稿内按格式恢复已编辑映射；无默认字段名时留空并提示必填；草稿预览与保存校验兜底仍通过。切换后参考映射不再残留旧 JSON 字段（如 `array → image_urls`）。

## 已确认决策

- **D-M1（2026-12-23，用户明确反馈）**：请求体格式选择不放在参数映射页签；位于基本页高级配置中对应端点输入框之后。
- **D-M2（2026-12-23，用户反馈「把 spec 收缩一下，只保留发送端 multipart 能力」）**：仅在上游发送端增加 multipart 能力（覆盖图片 / 视频等不接受 JSON 传图的上游接口）；不做执行配置 v2、迁移、端点角色、元数据目录、`video.content` 下载或记录表结构改造。参考项目亦仅在发往上游的请求上使用 FormData。
- **D-M3（2026-12-23，用户确认）**：确认本 Spec 收缩版；用户明确要求暂不实现，开始实现以用户后续指示为准。
- **D-M4（2026-12-26，用户确认「就按这个方案，先更新 Spec」）**：引用端点请求体格式切换时按「协议默认模板 + 确认转换」方案受控转换参考素材映射（不保留旧 JSON 映射结构，不靠隐藏字段打补丁）；草稿内按格式保留映射快照，非参考映射与持久化结构不变；先更新 Spec，代码实现待后续指示。
- **D-M5（2026-12-26，用户反馈「有必要弹窗吗？直接转换不就完了吗？我都选协议了」）**：引用端点格式切换且参考映射不兼容时直接按协议默认模板转换并同步更新 `requestFormats`，移除确认弹窗与取消交互；其余转换规则、按格式草稿快照与缺必填目标提示不变。

## 待确认事项

- 无额外待确认事项。如对文件类 Part 支持外链受控抓取（规则 5）或视频端点同样允许 multipart（规则 1）有不同意见，可在确认前提出。

## 当前状态

状态：**已实现**（2026-12-23 用户确认验收并指示更新状态；实现随 `6349b3c9` 提交并推送至 `origin/main`，后续管理后台界面精简与生成任务渠道名展示随 `6501d631` 提交并推送。2026-12-26 规则 4.1 及端点布局 / 徽章调整随 `09ac5155`、`5b57194b`、`59165560` 提交并推送；用户确认验收并指示将状态更新为「已实现」）。

2026-12-23 收缩修订，同日经用户确认，状态「已确认」。依据用户反馈：multipart 只是发送给上游时的能力，参考项目也仅在发往上游的请求上使用 FormData；本版已移除此前加入的执行配置 v2、迁移、端点角色、元数据目录、`video.content`、记录表 `body_format` 列、视频模板自动重置等超出范围的设计，仅保留发送端 multipart 所需的端点格式标记、文件类映射、共享 Part 构建 / 预览、管理端入口与流式发送，以及既有请求记录的脱敏表示。用户明确要求**先不实现、等待用户后续指示**，随后指示「开始实现吧」；当前实现进行中，尚未提交。

2026-12-23 同日按用户确认收窄映射结构：删除 `file`（单文件 Part）kind，multipart 引用端点只允许文件类 kind（图片 `refImages` 仅 `file[]`；视频 `refImages` 为 `byVideoMode` / `file[]` / `file-pair`；`refVideos` / `refAudios` 为 `byVideoMode` / `file[]`），`byVideoMode` 分支在 multipart 下只提供并默认生成文件类结构；管理端对 JSON + 文件类与 multipart + 文本类双向本地拦截保存并定位映射行；共享构建对 multipart 下残留的文本类参考映射忽略并警告。同日再按用户「收窄 JSON」收窄 JSON 映射选项（删除 `slot:last`、`role:first-last`、`refVideos` 的 `slot:first`、`refVideos` / `refAudios` 的 `single` 与 `array[].video_url` / `array[].audio_url`，`kind` 矩阵见 [admin-channels-models.md](admin-channels-models.md) 规则 6）。已同步更新共享层、管理端界面 / i18n、测试与 Spec；JSON 收窄后共享定向测试、类型检查、lint、Spec 链接检查通过，全量根 / Web Vitest 结果待本轮收尾回写；浏览器走查未在本轮执行；当前仍在工作区，尚未提交。

2026-12-23 再按用户「参考视频里面，就不应该有取第一帧了吧，你看下参考项目」核对参考项目（视频始终以重复 `video[]` 下发全部，不取首项，见 [admin-channels-models.md](admin-channels-models.md) 规则 6 收窄记录）后移除 `refVideos` 的 `slot:first`：JSON 与 multipart 下 `refVideos` 只接受 `array` / `byVideoMode` / `file[]`（multipart 分支为 `file[]`），`defaultVideoBranchKind` 对 `refVideos` 统一默认 `array`，`openai-video` 模板 `refVideos` 四分支统一 `video_urls` / `array`。

2026-12-23 按用户「检查下有没有bug，死代码，不需要向后兼容」审查本轮未提交 diff 发现并修复：① `server/services/platform/execution.ts` fetch 失败与响应处理失败路径未释放 multipart 请求体与文件句柄（原 `finally` 仅包裹响应处理），改为外层 `try / finally` 统一释放并移除 fetch 失败分支重复的 `dispatcher.close()`；② `buildChannelModelRequestBody` 的协议 `allowMultipart` 保护与返回 `format` 不一致（被保护降级时仍输出 `multipart`），改为统一返回 `effectiveFormat`；③ 文本 Part 丢弃空字符串（改为仅跳过 `undefined` / `null`，字符串原样保留，对象 / 数组 `JSON.stringify` 空值兜底）；④ 共享构建过滤含 CR/LF 的 Part 名（映射校验已拒绝，构建为防御层），`multipart.ts` 头转义处拒绝 CR/LF；⑤ `multipart.ts` `dispose` 改为幂等（避免重定向与执行路径重复释放句柄）；⑥ 外链受控 GET 补 `scene: "dl"`（响应头超时沿用既有出站超时设置）；⑦ 管理端 `draftReferenceFormat` 误取本次端点 `format` 而非引用端点 `referenceFormat`，修正为与 Spec「引用端点」定义、服务端校验一致（图片只看 `image.edits` 是否配置，与 `refImages` 字段是否开放无关）；⑧ `builtinMappingTopLevelNames` 补全 `byVideoMode` 分支 `file[]` 的 `singleTarget`（自定义参数 key 冲突校验）；⑨ 清理死代码 / 重复：删除无引用导出 `FILE_MAPPING_KIND_LABELS`、`server/services/admin/channels.ts` 重复的 `file-pair` 清理块、i18n 死键 `multipartJsonBadge`（中英文）。新增对应回归测试（空字符串 / 对象文本 Part 与 CR/LF 名称过滤、非 `allowMultipart` 端点回落 JSON、`multipart.ts` CR/LF 拒绝与 `dispose` 幂等、`byVideoMode` `file[]` `singleTarget` / `file-pair` 自定义 key 冲突、`draftReferenceFormat` 与映射冲突、闸门后中止与 fetch 失败释放）。已串行运行 `npm run typecheck`、`npm run lint:server`、Web `npm run lint -- --quiet`、`npm run check:spec-links` 与定向测试通过；⑩ 删除无引用导出 `FILE_MAPPING_KINDS`（`shared/channels.ts` 内部常量），`MultipartFileHandleOptions` 因被导出函数签名引用须保持导出（架构测试要求）；`execution.ts` 的 `finally` 补 `requestBody` 未创建时兜底释放文件句柄，`dispatcher.close()` 放入内层 `finally`。最终代码上串行执行全量 Vitest：根 188 文件通过 / 3 skipped（2487 passed / 14 skipped），Web 396 文件、4082 passed；`typecheck`、`lint:server`、Web lint、`check:spec-links` 全部通过。浏览器走查未在本轮执行；当前仍在工作区，尚未提交。

2026-12-23 再次按用户「检查下有没有bug，死代码，不需要向后兼容，根因修复，修复时不用考虑工作量，以最优的方式修复」复审未提交实现并根因修复：① `server/services/platform/execution.ts` 改为仅按实际 Part 计划打开文件类句柄（按 `${source}:${index}` 去重、按原始素材下标取值），未进入 Part 计划的素材不再预检或发起外链请求，`refs` 占位改为直接赋值，预检失败仍在闸门前收口且不创建 dispatcher；② `multipart.ts` 存储后端改为仅 storage 分支动态导入，`data:` 与外链不再依赖存储初始化；③ 统一 Content-Type / MIME 归一化与防护（严格媒体类型校验、分号取基础类型并小写，data URL 支持 `;charset` / 多参数并拒绝控制字符、非法 MIME、非法 percent 转义与 base64 形态，外链响应头归一化且无 Content-Type 时按 URL pathname basename 扩展名回退，Part 头写入前归一化 handle.contentType 防 CR/LF 注入）；④ `data:` 文件名按 MIME 反向映射扩展名（未知 / 默认媒体类型使用安全回退，不生成异常扩展名），非 base64 data URL 改为字节级 `%XX` 解码以支持二进制；⑤ 文件块流改为 pull 驱动、`highWaterMark: 1` 形成背压；⑥ 共享 `buildChannelModelRequestBody` 实现按 JSON 后写覆盖先写语义移除同名已有 Part（映射可覆盖 model / prompt 等字段；仅 constants / 字段文本保留既有权威字段抑制；同一映射内重复字段保留显式重复语义）；⑦ 共享 `buildChannelModelPreview` 参考素材摘要条件改为 `resolvedEndpoint.referenceFormat === "multipart"`；⑧ `normalizeMapping` 对非法 `byVideoMode` / 分支结构容错，Web `mappingFormatConflict` 对空 / 非法分支容错；⑨ `file[]` 0 个素材直接跳过不产生噪音警告；`file-pair` 名称按去空白后含 CR/LF 视为未填写并警告，仅发送合法项；`byVideoMode` multipart 非文件类分支警告提前至素材存在性检查之前；⑩ 死代码 / 非标准内容清理：移除 `OutboundRequestBody` 与 `createMultipartRequestBody` 未使用的 `contentType` 字段、预览样例报文的非标准 `# 结束边界` 注释行及中英文 i18n 死键 `multipartEndBoundary`。同步补充回归测试（仅按 Part 计划打开句柄、file-pair 单帧与 file[] 目标为空、data URL 编码 / 校验 / 回退、外链 Content-Type 回退归一化、Part 头防护、文本 Part 覆盖顺序、非文件类分支警告、byVideoMode 非法分支容错、preview 摘要等）。最终代码串行执行检查全部通过：`npm run typecheck`、`npm run lint:server`、Web `npm run lint -- --quiet`、`npm run check:spec-links`；全量 Vitest 根 188 文件通过 / 3 skipped（2496 passed / 14 skipped），Web 396 文件、4082 passed。浏览器走查未在本轮执行；Spec 状态已由用户更新为「已实现」，实现已随 `6349b3c9` 提交推送，后续界面精简随 `6501d631` 提交推送。

2026-12-26 用户反馈多图参考编辑任务报 `image is required`：根因为渠道模型 `file[]` 的两字段配置反置（多图时使用 `target`，当时 `target=image_url`；单图使用 `singleTarget`），请求以 `image_url` Part 发送，上游 `/images/edits` 期待 `image` / `image[]`。按用户要求仅改进界面提示：`file[]` 目标输入明确为「多文件字段名（数组），如 image[]」，单文件输入提示「单文件字段名（可选，仅 1 个时用），如 image」，并增加两者生效规则说明（多文件每项重复多文件字段名；仅 1 项且填写单文件字段名时改用单文件字段名）；`byVideoMode` 的 `file[]` 分支同步。已更新规则 7、中英文 i18n 与 `ChannelsMultipart.test.tsx`；类型检查、Web lint、spec 链接检查与定向测试通过。改动未提交。

2026-12-26（格式切换参考映射受控转换增补，状态改为「已确认」）：用户反馈编辑渠道模型时先保存 JSON 配置、再切 multipart 后参数映射仍残留旧 JSON 字段；确认按「协议默认模板 + 切换确认转换」方案根因处理（D-M4），新增规则 4.1，更新非目标、规则 4 基本页描述、技术影响、异常与边界与验收标准 8。本次仅更新 Spec，未修改业务代码；此前界面提示改动仍未提交。待用户指示后实现并经用户确认再更新为「已实现」。

2026-12-26 按用户「开始实现」实现规则 4.1（仍为工作区未提交改动）：① `shared/channels.ts` 新增协议参考素材默认映射目录 `PROTOCOL_REFERENCE_DEFAULTS`（JSON / multipart 单一来源，`openai-image` multipart 默认 `file[] → image[]` / `singleTarget: image`；`openai-video` 各 `byVideoMode` 分支及 `refVideos` / `refAudios` 的 multipart 默认按参考项目字段 `first_frame` / `last_frame` / `image[]` / `video[]` / `audio[]` 集中定义），`buildExecutionTemplate` 的 JSON 参考映射改为由同一默认来源派生；新增 `defaultReferenceMappingForFormat`、`referenceMappingConflictSources`、`convertReferenceMappingsForFormat` 与 `referenceEndpointKey`（视频模式按当前开放列表过滤并补齐分支，缺失默认字段名时留空，不沿用旧 JSON 字段）。② 管理端 `channels-drafts.ts` 新增 `setDraftEndpointFormat`、`referenceMappingsSnapshot`、`withReferenceMappings`、`convertDraftReferenceMappingsForFormat`、`missingReferenceTargetSources`，`mappingFormatConflict` 改为复用共享冲突检测；`ChannelModelSheet` 在引用端点有效格式变化时检测兼容性：兼容仅更新 `requestFormats`，不兼容弹出 Dialog 变更预览（列出参考素材源转换前后结构与非参考映射保持不变说明），确认后同次草稿变更更新格式与参考映射，取消不改动；非引用端点不触发；草稿内按格式保留参考映射快照，来回切换恢复已编辑映射，保存只输出当前格式；协议或能力切换、复制配置时清空快照；转换后缺默认字段名时定位到映射页提示必填；`ChannelBasicTab` 格式选择改为回调 `onEndpointFormatChange`，`ChannelMappingEditor` 复制配置回调清空快照；中英文 i18n 新增确认弹窗与必填提示文案。③ 测试：共享 `channels-multipart.test.ts` 新增 6 用例（默认模板单一来源、视频模式过滤、冲突检测、双向转换保留非参考映射与顺序 / 清空旧字段、无默认字段名留空）；Web 新增 `channels-format-conversion.test.ts` 4 用例（端点格式、快照替换、视频草稿转换、缺目标检测），更新 `ChannelsMultipart.test.tsx` 并新增确认转换、取消、非引用端点、来回切换快照恢复、multipart → JSON 转换用例（8 用例）。④ 验证事实（串行执行）：根定向测试 `server/__tests__/shared/channels*.test.ts` 3 文件 114 passed；Web 定向测试 `ChannelsMultipart.test.tsx`、`channels-format-conversion.test.ts`、`channels-drafts-custom.test.ts`、`AdminChannelsPage.test.tsx` 4 文件 68 passed；`npm run typecheck`、`npm run lint:server`、`npm run lint:web -- --quiet`（0 errors，9 条既有无关 warning）、`npm run check:spec-links` 通过；架构测试 `exported-signatures` 5 passed、Web `module-boundaries` / `ui-boundaries` 41 passed。浏览器走查（本地 `localhost:3000/admin/channels` 已有模型，不保存）：multipart → JSON 切换弹出确认预览「参考图：file[] → image[]（单文件 image） → array → image_urls」，确认后映射页显示 `image_urls`；切回 multipart 不弹确认并恢复 `image[]` / `image` 快照；取消关闭抽屉未写入数据。全量根 / Web Vitest 未在本轮执行；当前代码未提交，Spec 状态保持「已确认」，待用户确认验收并提交后再更新为「已实现」。

2026-12-26 复审未提交实现（按用户「检查下是否有bug，死代码，不需要向后兼容，不要以打补丁的方式修复」）；独立审查与自查修复 3 项问题：① 参考映射快照绑定引用端点上下文（编辑端点地址导致引用端点切换时失效旧端点快照），且只缓存与来源格式兼容的快照、只恢复与目标格式兼容的快照，避免无效映射快照跨格式恢复；② 快照恢复时按当前开放视频模式补齐缺失的 `byVideoMode` 分支（保留已有分支编辑），并在确认转换与恢复快照后统一执行缺必填目标字段的定位提示；③ 转换确认弹窗的结构描述、单文件提示、分支分隔与标签分隔全部改走 i18n，修复英文界面中英混排。共享 `multipart → JSON` 恢复协议完整 JSON `byVideoMode` 默认模板（不按开放模式裁剪）。新增回归：Web 组件测试补端点引用切换快照失效、无效快照不缓存、英文弹窗本地化（`ChannelsMultipart.test.tsx` 共 11 用例）；草稿单测补视频模式分支补齐（`channels-format-conversion.test.ts` 共 5 用例）；共享测试更新 JSON 目标完整分支断言（`channels-multipart.test.ts` 共 24 用例）。复核通过（串行执行）：`npm run typecheck`、`npm run lint:server`、`npm run lint:web -- --quiet`（0 errors，9 条既有无关 warning）、`npm run check:spec-links`；根定向 5 文件 198 passed（`channels*` 3 文件、`services/admin/channels.test.ts`、`architecture/exported-signatures.test.ts`）；Web 定向 7 文件 115 passed（`AdminChannelsPage.test.tsx`、`ChannelsMultipart.test.tsx`、`channels-format-conversion.test.ts`、`channels-drafts-custom.test.ts`、`locale-keys.test.ts`、`module-boundaries.test.ts`、`ui-boundaries.test.ts`）；浏览器检查 `/admin/channels` 正常渲染。未发现规则 4.1 新增死代码或旧格式兼容层；全量根 / Web Vitest 仍未执行；代码未提交，Spec 状态保持「已确认」。

2026-12-26 界面调整（当前工作区未提交）：基本页端点配置区改为单列（每个端点独占一行），移除 `allowMultipart` 端点行内重复显示格式的「协议默认 / 已覆盖」状态徽章及对应 i18n 死键 `requestFormatDefault` / `requestFormatOverridden`，端点行仅保留输入框与固定宽度的格式 `Select`（各端点输入框与格式下拉宽度对齐）；同步更新规则 7「基本页 · 高级配置」、`ChannelsMultipart.test.tsx` 与中英文文案。

2026-12-26 直接转换调整（当前工作区未提交，D-M5）：按用户反馈移除引用端点格式切换时的确认对话框，不兼容时直接按协议默认模板转换并同步更新 `requestFormats`；删除 `referenceTargetRequired` 以外的弹窗文案死键与弹窗组件 / 变化预览代码，共享转换函数简化返回映射数组（移除无调用方的 `changes` 投影）；同步更新规则 4.1、规则 7 基本页、异常与边界、验收 4/8、D-M5 与 `ChannelsMultipart.test.tsx`（移除取消 / 英文弹窗用例，断言直接转换）。验证：`npm run typecheck`、`npm run lint:server`、`npm run lint:web -- --quiet`、`npm run check:spec-links`；根定向 `channels-multipart.test.ts` 24 passed；Web 定向 `ChannelsMultipart.test.tsx`（9）、`channels-format-conversion.test.ts`（5）、`locale-keys.test.ts`（2）16 passed；浏览器走查 `localhost:3000/admin/channels` 将 multipart 切换为 JSON 无确认弹窗、格式即时切换且映射页参考图字段为 `image_urls`（未保存）。

2026-12-26 用户确认验收并指示将本 Spec 状态更新为「已实现」：规则 4.1（直接转换）及端点配置布局 / 格式徽章调整已随 `09ac5155`、`5b57194b`、`59165560` 提交并推送至 `origin/main`；此前记录的定向测试、类型检查、lint、架构 / Spec 链接检查与浏览器走查均通过。全量根 / Web Vitest 不在本轮验收执行范围内；本次状态修改待随文档提交。
