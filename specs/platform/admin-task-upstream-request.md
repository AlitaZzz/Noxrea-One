# 生成任务上游请求记录（Admin Task Upstream Request）

状态：已实现（2026-12-23 用户指示逐份核对并更新状态；实现随 `c3fd442d` 提交并推送，后续 multipart 发送端改造随 `6349b3c9` 同步适配。2026-12-21 建档并由用户确认待确认事项 1–4 与仅新增表的结构变更，借鉴参考项目的出站边界捕获、写入前脱敏与读侧收紧原则，不照搬其通用上游调用日志体系。验收与验证记录见文末「当前状态」。）

## 目标

在管理后台生成任务详情中展示每个生成任务实际发往上游的提交请求（方法、端点 URL 与请求体），用于排查参数映射、画幅比例 / 像素尺寸、提示词拼接、参考素材发送形态等上游请求问题；记录在发送前捕获并脱敏，不泄露任何渠道凭据，不影响任务提交链路。

## 范围

- 捕获生成任务（`image` / `video` / `llm`）经平台运行时发起的上游生成提交请求（`POST`），每次通过提交闸门的线路尝试记录一行。
- 新增独立表 `generation_task_upstream_requests` 持久化每次提交尝试的脱敏请求；与 `generation_tasks` 一对多关联，按任务删除级联清理，不修改 `generation_tasks` 既有列，不向内嵌 JSON 列或 `execution_snapshot` 写入诊断数据。
- 管理端只读详情接口 `GET /api/admin/tasks/:id` 增加 `upstreamRequests` 字段；`/admin/tasks` 的只读详情抽屉新增「上游请求」展示分区。
- 请求捕获在提交闸门（[task-queue-bullmq.md](task-queue-bullmq.md) 规则 3「所有权、提交闸门与心跳覆盖」）的同一数据库事务内完成：闸门 `not_sent → in_flight` 成功更新后插入请求记录，二者原子提交。
- 脱敏规则覆盖参考素材、敏感字段、URL 凭据与超长内容，并对单条记录设置体积上限。
- 与既有管理后台生成任务只读页（[admin-console.md](admin-console.md) 规则 12「生成任务只读页」）及平台执行边界（[admin-channels-models.md](admin-channels-models.md) 规则 14「数据模型、执行快照与提交闸门」、规则 15「平台请求构建、协议运行时、出站与参考素材」）保持一致，不改变用户端接口与执行快照。

## 非目标

- 不捕获上游响应正文、HTTP 状态码、响应头或耗时；结果与失败原因继续使用任务既有 `result*` / `error` / `errorCode` 字段。上游响应正文与上游返回链接的记录见 [generation-download-recovery.md](generation-download-recovery.md)，不属于本 Spec 的请求记录范围。
- 不捕获任何请求头（包括 `Authorization`、`Content-Type`、渠道自定义请求头），不返回渠道 `apiKey`、`proxyUrl`、认证头或 `execution_snapshot` 原文。
- 不捕获轮询、取消、结果下载等其他上游请求；不捕获 Agent 对话的模型请求（Agent 不属于生成任务）。
- 不提供重新发送、重放、编辑、复制到剪贴板、导出等写操作或新接口；不写审计日志。
- 不回溯历史任务：上线前已执行的任务没有记录，展示空态；不从 `execution_snapshot` 反推或回填。
- 不复制保存前台原始请求报文：前台输入的提示词、参数配置与参考素材 key 继续由 `generation_tasks` 既有列承载并在详情展示；新表只记录每次实际发往上游的请求。
- 不把请求记录放入 `generation_tasks` 的 JSON 数组列或 `execution_snapshot`；不重构 `execution_snapshot` 中已有的 `attempts` 选路状态结构。
- 不改变请求构建、协议映射、参考素材解析、提交闸门、选路冷却、任务状态机、队列、SSE 与用户侧接口。

## 现状与依据（已验证事实）

- 现有管理端生成任务详情（[admin-console.md](admin-console.md) 规则 12「生成任务只读页」）只返回任务、提示词、用户参数 `config`（已剥离 `providerId` / `model`）、参考素材 key、结果与错误；不返回实际请求，也不读取 `execution_snapshot`。
- 实际请求由 `buildTaskUpstreamRequest` 在发送前根据当次线路快照与解析后的参考素材构建：`url` 为最终端点（含 `baseUrl` 或绝对地址端点），`body` 已合并 `constants`、`model = upstreamModelKey`、提示词、映射后的字段（含像素尺寸对照生成的 `size`）与解析后的参考素材；`fetchChannel` 将 `body` 以 JSON 序列化发送。
- 参考素材解析按当次线路快照的 `refDelivery` 执行：存储 key 在 `url` 模式即时签发短期签名 URL（能力凭据，不入库），在 `base64` 模式读取文件生成 `data:` URL；外链 URL 与 `data:` 原样透传。不同线路尝试的解析结果可能不同，且签名 URL 每次重签，因此不能在读取时重建「实际请求」，必须在发送前捕获。
- `execution_snapshot` 含渠道凭据、自定义请求头与 `proxyUrl` 原文，只允许服务端执行使用；换路时快照会被新线路覆盖并追加 `attempts`，不适合承载按次诊断记录。
- `generation_tasks` 是任务认领、执行、轮询、取消等高频读写的聚合行，默认查询会读取整行字段；把随尝试次数增长的诊断数组作为该行 JSON 列会拖累任务热路径并造成读写放大。每次提交尝试是独立、不可变的一对多事件记录，适合独立表存储。
- 管理端 `GET /api/admin/tasks/:id` 对 `config`、refs、result 等 JSON 列解析失败时按空对象 / 空数组降级，并统一 `Cache-Control: no-store`。

## 业务规则

1. 捕获范围与时机：
   - 仅当生成任务（`image` / `video` / `llm`）通过平台运行时提交上游时捕获；记录内容为 `fetchChannel` 将收到的 `method`（当前固定 `POST`）、最终 `url` 与 `body`。
   - 记录发生在请求体与端点构建完成、出站校验完成后，与提交闸门 CAS 同一数据库事务：仅当 `submissionState` 由 `not_sent` 成功置为 `in_flight`（闸门赢家）时，在同一事务中插入一行请求记录并提交；事务提交成功后才允许调用 `fetchChannel`。闸门未通过（失权 / 并发失败）不插入、不发送。
   - 闸门通过即视为「进入提交发送路径」：提交后 `fetchChannel` 网络失败、超时或响应处理失败导致 `generation.submission_uncertain` 时，记录仍保留。
   - 闸门之前的失败不产生记录：参考素材解析失败、请求构建失败（如 `generation.endpoint_missing`）、SSRF / 出站配置失败、旧格式任务拒绝、选路失败等均不调用上游，也不记录。
   - 每次通过闸门的尝试按发生顺序插入新行；明确拒绝后的换路与后续提交保留先前尝试记录，不覆盖、不更新先前行。不同线路尝试的 `url`、`body`（含参考素材形态）各自独立记录。

2. 记录结构：
   - 表行包含 `task_id`、`attempt_index`、`method`、`url`、`body` 与 `created_at`：
     - `attempt_index`：本次尝试在当次执行快照中的序号，取 `snapshot.attempts` 当前尝试的 `index`（从 0 起，与执行日志 `attemptIndex` 对齐）。
     - `method`：`"POST"`。
     - `url`：经规则 4 脱敏后的实际请求端点 URL。
     - `body`：实际发送请求体经规则 4 脱敏与截断后的 JSON 值（保留对象 / 数组结构，存为结构化 JSON，不存字符串化原文）；multipart 提交的 `{ "parts": [...] }` 表示见 [admin-channels-multipart-request.md](admin-channels-multipart-request.md) 规则 6「上游请求记录」。
     - `created_at`：记录入库时间（内部字段，本 Spec 接口不返回）。
   - 不记录请求头、响应、凭据、渠道内部 id / 线路 id、代理 URL 或快照原文。
   - 同一任务每次尝试恰有一行，按 `attempt_index` 升序对应「第 N 次尝试」；同一任务存在多条记录时全部保留并展示。

3. 提交闸门原子写入与生命周期：
   - `takeSubmissionGate` 在保持既有守卫谓词（`status = processing`、`startedAt` 匹配、`submissionState = not_sent`）不变的前提下，于同一数据库事务中执行：
     1. 带守卫更新 `generation_tasks`，将 `submissionState` 置为 `in_flight`；更新未命中（影响 0 行）则结束事务并返回未通过，不插入记录、不发送请求。
     2. 更新命中后向 `generation_task_upstream_requests` 插入本次记录，主键 `(task_id, attempt_index)` 从关系层保证同一尝试不会被重复记录。
     3. 提交事务；仅提交成功后返回通过。任一步失败（包括记录插入失败）整个事务回滚，`submissionState` 保持 `not_sent`，不发送上游请求，按既有闸门数据库错误路径处理。
   - 并发调用同一任务的闸门时，行锁保证只有一个调用命中更新并插入记录；其余调用等待后重查谓词未命中并返回未通过，不会插入记录或发送请求。
   - `stageTaskSnapshot` / `advanceTaskRoute`（换路）不修改请求记录表；`advanceTaskRoute` 把 `submissionState` 重置为 `not_sent` 后，下一次闸门事务为新 `attempt_index` 插入新行。
   - 记录行只追加、不更新、不删除（仅随任务行删除级联清理）；随任务生命周期保存，不引入独立清理任务。
   - 记录构建与脱敏在闸门事务前完成，且必须是全函数：即使遇到意外输入或内部异常，也写不含请求内容或凭据的 warn 日志并生成安全占位记录（`url` 为脱敏结果或 `[invalid-url omitted]`，`body` 为 `{ "__capture_failed__": true }`），不得阻断提交链路。

4. 脱敏与安全边界（写入时单一实现）：
   - 任何情况下不得持久化或返回：渠道 `apiKey`、`Authorization` / `Cookie` 等请求头值或请求头集合、渠道自定义请求头值、`proxyUrl`、存储签名 URL（能力凭据）、完整 `data:` URL 媒体内容、`execution_snapshot` 原文。`upstreamRequests` 不是快照的投影或替代，不返回快照字段。本规则约束 `upstreamRequests` 请求记录；上游返回的结果下载链接按 [generation-download-recovery.md](generation-download-recovery.md) 单独保存为仅管理员可见数据。
   - 参考素材：任务参考列表（`refImages` / `refAudios` / `refVideos`）中源自存储 key 的条目，其解析结果（对应当前线路 `refDelivery`）在 `body` 中出现时替换为占位符，不保留签名 URL 或 base64 内容：
     - URL 方式：`[storage-ref <kind> #<n>: signed-url omitted]`
     - Base64 方式：`[storage-ref <kind> #<n>: base64 omitted]`
     - `<kind>` 为 `image | video | audio`，`<n>` 为该类参考素材在任务列表中的 1-based 序号。
     - 用户传入的外链 http(s) URL 不是能力凭据（已可在任务参考素材区查看），按原值保留；任何以 `data:` 开头的字符串（包括用户提供的 data URL 与 `constants` 中的 data URL）一律替换为 `[data-url omitted]`。
   - 请求体敏感字段：递归遍历对象 / 数组；键名大小写不敏感并将 `-` 归一为 `_` 后，若等于 `authorization`、`proxy_authorization`、`cookie`、`set_cookie`、`token`、`secret`、`password`、`passwd`、`api_key`、`apikey`、`x_api_key`、`client_secret`、`access_token`、`refresh_token`、`id_token`、`auth_token`、`credential`、`credentials`、`session`，或以 `_api_key`、`_secret`、`_password`、`_access_token`、`_refresh_token`、`_id_token`、`_auth_token`、`_credential`、`_credentials` 结尾，其值替换为字符串 `[redacted]`（对象 / 数组整体替换）；`max_tokens` 等正常参数名不在此列，保持原值。multipart 文本 / 文件 Part 的值脱敏见 [admin-channels-multipart-request.md](admin-channels-multipart-request.md) 规则 6「上游请求记录」。
   - URL 脱敏：移除 userinfo（用户名 / 密码）；保留协议、主机、端口、路径与普通查询参数；查询参数名命中敏感键规则（另含 `key`、`signature`、`sig`、`credential`、`token`、`secret`、`password`）时其值替换为 `[redacted]`。若 URL 无法解析，记录占位 `[invalid-url omitted]`。
   - 体积上限：脱敏后的单个字符串值超过 4096 字符时截断为前 4096 字符并追加 `…[truncated, <N> chars omitted]`（`<N>` 为省略字符数）；序列化后的 `body` UTF-8 字节数超过 64 KiB 时，在不破坏 JSON 结构的前提下继续缩短最长字符串直至满足上限，仍超过则将 `body` 替换为 `{ "__truncated__": "request body exceeds capture limit" }`。截断仅影响诊断记录，不影响实际发送请求；完整提示词仍可在详情的提示词分区查看。
   - 脱敏与截断在写入记录表前完成；读取接口只做结构白名单投影，不二次返回未列入契约的字段。写入 / 读取日志不得打印请求体、凭据或签名 URL。
   - 沿用管理端权限边界：详情接口仅 admin 可读（未登录 401、非 admin 403），响应统一 `Cache-Control: no-store`；用户端 SSE / batch-status / 取消接口不返回 `upstreamRequests`。

5. 存储与迁移：
   - 新增 Prisma 模型 `GenerationTaskUpstreamRequest`（表名 `generation_task_upstream_requests`），`GenerationTask` 增加一对多关系 `upstreamRequests`：
     - `task_id`：外键指向 `generation_tasks.id`，任务删除时级联删除（`onDelete: Cascade`）。
     - `attempt_index`：整数；与 `task_id` 组成复合主键 `(task_id, attempt_index)`，天然支撑按任务读取与尝试序号唯一约束，不新增代理主键或额外索引。
     - `method`：字符串；`url`：字符串；`body`：结构化 JSON（Prisma `Json`，PostgreSQL 下为 `jsonb`，由数据库校验合法 JSON，读取直接得到 JSON 值，不经过字符串解析降级）；`created_at`：默认当前时间。
   - 迁移仅新增表与关联，不改动 `generation_tasks` 既有列、不新增任务表列、不新增其他索引、不回填旧任务；旧任务在关联表中无行，读取为空数组。
   - 读取侧仍对返回字段做白名单投影；若出现缺失或非法字段（例如人工直改数据库）按规则 6 安全降级，不导致详情 500。
   - 数据库结构变更须经用户确认后再生成并应用迁移；应用前说明目标库（测试库 / 开发库）与生产发布要求。

6. 管理接口契约：
   - `GET /api/admin/tasks/:id` 响应新增字段 `upstreamRequests: AdminTaskUpstreamRequest[]`，元素仅包含 `attemptIndex`（整数）、`method`（字符串，当前恒为 `"POST"`）、`url`（字符串）、`body`（任意 JSON 值）；始终返回数组并按 `attemptIndex` 升序排列，无记录为 `[]`。
   - 详情查询仅按 `task_id` 读取该任务的关联行（`orderBy: { attemptIndex: "asc" }`），不读取其他任务、不返回 `created_at` 等未列入契约的列；`body` 直接返回已脱敏的 JSON，不返回原始数据库行。
   - 新字段不影响 `GET /api/admin/tasks`（列表）、`GET /api/admin/tasks/summary`、分页 / 筛选 / 搜索参数与排序；列表与统计查询不关联读取请求记录表。
   - 新字段为只读诊断数据，接口不修改任务、不写审计、不触发队列 / SSE / 存储访问，不重新签发参考素材 URL。
   - 共享契约类型放在 `@leosa/shared/admin`（如 `AdminTaskUpstreamRequest`），服务端与 Web 端共用，避免字段漂移。
   - 实现时同步修订 [admin-console.md](admin-console.md) 规则 12「生成任务只读页」的详情字段、详情展示与权限边界描述，使其指向本 Spec 的对应规则，规则正文不重复定义捕获与脱敏细节。

7. 界面展示：
   - `/admin/tasks` 的 `AdminTaskDetailSheet` 在「参数配置」与「参考素材」之间新增只读「上游请求」分区（英文界面使用对应 i18n 文案），复用现有详情抽屉与只读代码块（保留空白、可滚动）样式，不引入新 UI 依赖或原生 `title`。
   - 每条记录展示尝试序号（`attemptIndex + 1`，如「第 1 次尝试」）、方法 + URL 与格式化后的请求体 JSON；多条尝试按 `attemptIndex` 升序全部展示。长 URL / 长字符串在代码块内换行或滚动，1280px 与窄屏（抽屉最大宽 560px / 94vw）下不得产生页面级横向溢出。
   - 无记录时显示统一空态文案（如「暂无上游请求记录」），并说明仅记录进入提交发送阶段的请求，历史任务不追溯；加载 / 错误 / 刷新失败沿用详情既有状态，不新增独立请求或轮询。
   - 分区及其内容严格只读，不提供重放、编辑、取消、重试、删除等操作；无上游请求记录不改变现有概览 / 提示词 / 配置 / 参考素材 / 结果分区与失败信息展示。

## 技术影响

- 数据与共享契约：`prisma/schema.prisma` 新增 `GenerationTaskUpstreamRequest` 模型与 `GenerationTask.upstreamRequests` 关系，新增只建表的 additive 迁移；`shared/admin.ts` 新增 `AdminTaskUpstreamRequest` 及记录上限常量（若共享需要）；`server/services/admin/tasks.ts` 与 `web/src/features/admin/types.ts` 对齐。
- 服务端捕获链路：`server/services/platform/execution.ts` 的 `runAttempt` 在 `takeSubmissionGate` 前基于当前 `request`、当次 `snapshot` 与原始 / 已解析参考素材构建脱敏记录；新增独立纯函数模块（建议 `server/services/platform/upstream-request.ts`）负责占位符、敏感键、URL 脱敏与截断，便于单测。`server/crud/task.ts` 的 `takeSubmissionGate` 改为事务内完成守卫更新与请求记录插入（保持既有守卫与返回布尔语义失效 / 成功）；新增对应表的 CRUD 读写函数；`advanceTaskRoute` / `stageTaskSnapshot` 不触碰请求记录表，`getTask` / 认领 / 轮询 / 取消等任务热路径不读取请求记录表。
- 服务端读取：`server/services/admin/tasks.ts` 的详情查询增加按任务关联选择 `upstreamRequests`（按 `attemptIndex` 升序）并投影为契约字段；列表 / 统计查询不读取该表。
- 前端：`web/src/features/admin/components/AdminTaskDetailSheet.tsx` 新增只读分区，`web/src/lib/i18n/zh-CN.json` / `en-US.json` 增加 `admin.tasks.detail.*` 文案；复用 `AdminSheetSection`、`MonoBlock` 与现有格式工具，不改动列表页与 API 客户端其他方法。
- Spec 同步：实现完成后按规则 6 更新 [admin-console.md](admin-console.md) 规则 12「生成任务只读页」为引用本 Spec，保持单一定义源；[admin-channels-models.md](admin-channels-models.md) 规则 14「数据模型、执行快照与提交闸门」的快照与凭据边界不变，本 Spec 的新表不属于快照。
- 测试：新增服务端脱敏纯函数单测；扩展执行链路测试（捕获时机、换路两条记录、闸门失败、fetch 失败、截断 / 占位）；新增 CRUD 闸门事务 / 并发 / 唯一约束 / 级联清理测试、管理服务与路由测试（字段投影、降级、鉴权、`no-store`、无敏感值）；Web 新增详情抽屉上游请求分区、多条尝试、空态与长内容测试；保持现有测试全量通过。

## 异常与边界

- 任务处于 `pending`、提交前失败（参数 / 选路 / 素材 / 构建 / SSRF / 旧格式任务）、闸门被拒绝：`upstreamRequests` 为 `[]`。
- 闸门通过后上游网络失败 / 超时 / 响应处理异常：任务以 `generation.submission_uncertain` 收口，已提交的请求记录保留，供判断实际发往哪个端点与请求体。
- 明确拒绝后换路：保留被拒绝尝试的记录；后备线路提交成功后插入新记录，`attemptIndex` 递增；新线路的 `refDelivery` 与端点不同则 `body` / `url` 体现当次差异。
- 历史任务（关联表无行）：详情返回 `[]` 并显示空态，不回填、不推断。
- 闸门事务失败（更新未命中、插入失败或主键冲突）：整事务回滚，不产生半写入记录，不发送上游请求；数据库错误沿用既有闸门错误路径。并发提交闸门只有一个调用者成功并插入一行。
- 记录脱敏遇到意外异常：降级为安全占位记录（规则 3），记录不含敏感值，不阻断提交。
- 读取侧遇到结构异常行（例如人工直改数据库）：字段缺失 / 类型不符的条目跳过，不影响详情其他字段；绝不把数据库原始异常值或未知字段透传给前端。
- 超长提示词 / `constants` / 参考素材：通过占位符与字符串 / 请求体截断保证单条记录有界；截断标记本身不含敏感值。
- 日志、错误与响应中不得出现 `apiKey`、`Authorization`、自定义请求头值、`proxyUrl`、签名 URL 或完整 data URL。

## 验收标准

1. 脱敏单测覆盖：存储 key 的签名 URL / base64 解析值替换为对应占位符，用户 `data:` URL 替换为 `[data-url omitted]`，外链 URL 保留；敏感键（含嵌套、数组、大小写 / 连字符变体）替换为 `[redacted]`，`max_tokens` 不被误脱敏；URL userinfo 与敏感查询参数脱敏；超过 4096 字符的字符串与超过 64 KiB 的请求体按规则截断并带标记；脱敏异常回退安全占位记录；任何输出均不含渠道凭据、请求头、`proxyUrl`、签名 URL、完整 base64。
2. 闸门事务测试：并发 / 重复调用 `takeSubmissionGate` 仅一个成功且只插入一行；闸门失权不插入；插入失败时闸门更新回滚、不发送 HTTP 请求且无半写入；换路（`advanceTaskRoute`）后保留前一条，下一次闸门成功插入新 `attempt_index` 行；主键约束拒绝重复尝试记录；删除任务级联删除记录。
3. 执行链路测试：16:9 2K 像素映射场景下，记录表的 `method` / `url` / `body` 与 `fetchChannel` 实际入参一致（如 `body.size === "2048x1152"`）；首线路明确拒绝换路产生两条按序记录；闸门通过后 `fetchChannel` 抛错时记录仍在；提交前失败场景记录为空；记录构造异常不阻断提交。
4. 管理接口测试：`GET /api/admin/tasks/:id` 返回 `upstreamRequests`（无记录为 `[]`，多条按 `attemptIndex` 升序），仅含 `attemptIndex` / `method` / `url` / `body` 白名单字段；异常条目安全降级；列表 / 统计接口形状与查询不变且不读取请求记录表；未登录 401、非 admin 403，响应 `Cache-Control: no-store`；不返回快照、凭据、请求头或 `created_at`；用户端 SSE / batch-status 不出现该字段。
5. Web 测试与走查：详情抽屉显示「上游请求」分区、尝试序号、方法 / URL 与请求体 JSON，多条尝试完整展示，空态与历史任务口径正确；1280px 与窄屏无页面级横向溢出；无写操作入口、无原生 `title`；既有详情测试同步通过。
6. 迁移与检查：仅新增 `generation_task_upstream_requests` 表的 additive 迁移，Prisma schema 同步且未改动 `generation_tasks` 列；经用户确认后应用于约定数据库并核对；服务端 / Web 类型检查、ESLint、定向与全量测试、`npm run check:spec-links` 通过；实现后同步更新 [admin-console.md](admin-console.md) 规则 12「生成任务只读页」的字段与展示引用，Spec 状态由用户确认后调整。

## 待确认事项

2026-12-21 用户确认以下 1–4 项按推荐方案实施，无待确认事项：

1. **存储方案（已确认）**：新增独立表 `generation_task_upstream_requests`（每次提交尝试一行，复合主键 `(task_id, attempt_index)`，`body` 用 Prisma `Json` / PostgreSQL `jsonb`，关联任务级联清理，additive 只建表迁移）。
2. **捕获范围（已确认）**：仅捕获生成任务（`image` / `video` / `llm`）发往上游的提交 `POST`，每次通过提交闸门的线路尝试一条（包括闸门通过后网络失败的尝试）；不记录轮询 / 取消 / 下载 / Agent，不记录请求头与响应。
3. **脱敏与截断口径（已确认）**：按规则 4：存储 key 参考素材替换为 `[storage-ref ... omitted]` 占位符、用户 data URL 替换为 `[data-url omitted]`、外链 URL 保留、敏感键替换 `[redacted]`（`max_tokens` 不脱敏）、URL 凭据脱敏、单字符串 4096 字符 / 请求体 64 KiB 截断；请求头完全不记录。
4. **展示形态（已确认）**：在详情抽屉「参数配置」与「参考素材」之间新增只读「上游请求」分区，按序展示全部尝试（序号为 `attemptIndex + 1`、方法 + URL、格式化 JSON），无记录显示空态并注明历史任务不追溯；不提供复制 / 重放等操作。

## 当前状态

2026-12-21：已按用户反馈「生成任务详情应增加实际发给上游的请求内容，便于判断问题」完成只读盘点并起草本 Spec；随后按用户要求「不考虑工作量、可改表结构，从根因解决、不打补丁」将存储方案由任务行 JSON 数组列修订为独立请求记录表方案。用户已确认待确认事项 1–4，进入实现阶段；验收完成且代码提交前状态保持「已确认」。

2026-12-21（实现完成，未提交）：服务端新增 `server/services/platform/upstream-request.ts`（存储 key 占位符、data URL 省略、敏感键 / URL 凭据脱敏、单字符串与请求体截断、异常安全占位）；`server/crud/task.ts` 新增 `TaskUpstreamRequestRecordInput` / `createTaskUpstreamRequestTx`，`takeSubmissionGate` 改为同一事务内带守卫更新并插入请求记录，任一步失败整体回滚；`server/services/platform/execution.ts` 在出站校验后、闸门前构造记录（含未预期异常兜底与安全 warn 日志），闸门事务抛错时关闭 dispatcher 后上抛；`server/services/admin/tasks.ts` 详情查询关联读取并按白名单投影（`projectAdminTaskUpstreamRequests`），`server/http/routes/admin.ts` 详情响应增加 `Cache-Control: no-store`；`shared/admin.ts` 新增 `AdminTaskUpstreamRequest`。Web：`web/src/features/admin/types.ts` 同步类型；`AdminTaskDetailSheet.tsx` 在「参数配置」与「参考素材」之间新增只读「上游请求」分区（尝试序号、方法 + URL、格式化请求体 JSON、空态与历史不追溯说明），中英文 i18n 同步补充，`AdminTaskDetailSheet.test.tsx` / `AdminTasksPage.test.tsx` 更新。数据库：`prisma/schema.prisma` 新增 `GenerationTaskUpstreamRequest` 与 `GenerationTask.upstreamRequests`；迁移 `20261220183205_add-generation-task-upstream-requests` 创建表，随后因表 / 列注释覆盖率测试要求补加 additive 注释迁移 `20261220184727_add-generation-task-upstream-requests-comments`（不修改已应用迁移，保留开发库已有记录）；两者已应用开发库 `leosa` 与测试库 `leosa_test`。文档：[admin-console.md](admin-console.md) 规则 12「生成任务只读页」已改为引用本 Spec 规则 4「脱敏与安全边界（写入时单一实现）」、规则 6「管理接口契约」与规则 7「界面展示」，不重复定义细节。已验证事实：root 与 web `tsc --noEmit` 通过；`npm run lint` 0 errors（9 条既有 warnings）；`npm run test:server` 174 文件 2259 用例通过、3 文件 14 用例跳过（Redis / S3 / 队列集成环境门控）；web `npx vitest run --maxWorkers=1` 390 文件 4014 用例通过；`npm run check:spec-links` 通过（Markdown 链接 694 条、路径引用 1522 处）；`git diff --check` 无空白错误（仅既有 LF/CRLF 提示）。未验证 / 未覆盖：未在真实浏览器对 1280px / 窄屏抽屉做像素级横向溢出走查（仅 jsdom 结构 / 样式类断言）；Redis / S3 / 队列集成用例未运行；生产库未应用本次迁移（发布时随迁移流程执行）。2026-12-21 实现工作完成；随后随 `c3fd442d` 提交并推送，后续 multipart 发送端改造随 `6349b3c9` 同步适配请求记录脱敏表示。2026-12-23 用户指示逐份核对并更新状态：复验 `server/__tests__/crud/task-upstream-request-db.test.ts`（6 用例）、`server/__tests__/services/platform/upstream-request.test.ts`（15 用例）、`server/__tests__/services/admin/tasks.test.ts`（18 用例）、`server/__tests__/services/platform/execution.test.ts`（68 用例）与 Web `AdminTaskDetailSheet.test.tsx` / `AdminTasksPage.test.tsx`（25 用例）全部通过，`npm run check:spec-links` 通过；`admin-console.md` 规则 12 已按本 Spec 规则 4 / 6 / 7 引用同步。状态改为「已实现」。未覆盖：1280px / 窄屏抽屉的浏览器像素级横向溢出走查（仅 jsdom 结构 / 样式类断言）；生产库迁移随发布流程执行。
