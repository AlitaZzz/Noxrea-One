# 生成任务上游响应留存与下载恢复（Generation Download Recovery）

状态：已实现（2026-12-26 按用户确认的最终口径起草并定稿：后台任务详情只保留一个「下载」按钮，由浏览器直接下载上游链接；前台重试不设次数上限；上游响应记录提交返回与最终轮询返回两条 JSON，中间 pending 轮询不存；48 小时/过期不做限制。用户确认「确认，开始实现」并完成实现；同日用户指示「把 Spec 状态改为已实现」，实现随 `0ff25aff` 提交并推送至 `main`。）

## 目标

解决生成任务「上游已经生成好，但我们下载结果失败/超时」时，用户既看不到上游链接与上游返回内容、又只能长时间看到「进行中」或只能重新生成的问题：

- 在上游返回结果时保存上游响应 JSON 与上游结果链接，管理后台任务详情可以查看并直接通过浏览器下载上游链接。
- 下载阶段使用任务级总时间预算，超时快速失败、取消立即中止，不再长时间停留在 `processing`。
- 前台节点在下载失败时提供「重试」入口，只重新下载上游已生成的文件，不重新提交上游、不重复计费；重试不设次数上限。

## 范围

- 上游响应记录：image / video 任务的提交响应与最终轮询响应（JSON），以及从同步结果 / 最终轮询结果提取出的上游结果链接。
- 管理后台任务详情：新增「上游返回链接」与「上游返回内容」两个只读分区；任务列表与统计现有内容不变。
- 下载阶段：任务级总时间预算、失败分类（超时 / 链接失效 / 其他失败）、取消中止在途下载。
- 前台重试下载：新增重试接口、worker 仅下载分派、节点失败遮罩与「重试」按钮、终态回传 `canRetryDownload`。
- 数据模型：`generation_tasks` 新增两列，新增上游响应记录表，additive 迁移。

## 非目标

- 不提供我们已落盘文件的下载入口（用户明确不需要；下载按钮只针对上游返回的链接）。
- 不做 48 小时或任何上游链接过期判断、续期、TTL 或自动清理；按钮只要存在链接就一直显示。
- 不做自动重试下载；不限制手动重试次数。
- 不改变后台任务列表页面既有内容（列、筛选、搜索、分页、统计卡片与失败分类统计口径）；新增失败错误码按既有失败分类机制自然展示。
- 不向普通用户暴露上游链接或上游响应 JSON；不做响应重放/编辑。
- 不回溯历史任务：旧任务没有上游链接与响应记录，展示空态且不显示重试。
- 不捕获请求头、响应头或耗时；不捕获中间 pending 轮询响应；不捕获流式 chat 响应正文。
- 不改变提交闸门、轮询 pending 行为、冷却换路、Agent 对话与用户端已有接口的返回字段（除终态 payload 增加 `canRetryDownload`）。
- 后台任务页保持只读，不提供重试、取消、删除等写操作。

## 现状与依据（已验证事实）

- 任务表已有 `status`、`error`、`error_code` 等失败记录；后台任务详情展示失败分类短标签、原始错误码、本地化说明与失败原文。开发库当前失败分布包含提交结果不确定 185、网络错误 28、上游返回错误 23、轮询超时 12、安全策略拦截 5、结果下载失败 3、线路不可用 3、中断后放弃重试 2、请求超时 1、未分类 859；3 条 `generation.download_failed` 旧任务仅记录 `error = "生成结果下载失败"`，没有上游链接与上游响应。
- 上游请求记录表 `generation_task_upstream_requests` 仅记录通过提交闸门的提交请求（已脱敏，开发库 131 条），不记录上游响应正文。
- 下载实现（`server/services/storage/download.ts`、`server/services/worker/download-results.ts`）：单候选最多 3 次尝试，每次 headers 超时 45s、body idle 30s、overall 600s（`http.download_total_timeout_seconds`）；超时按可重试错误处理；多个候选串行下载且每个候选各自重试；全部失败才调用 `safeFailTask` 写 `failed / generation.download_failed`。下载期间任务一直保持 `processing`，没有进度或错误落库；`finalizeGeneratedResult` 只在下载开始前检查一次任务是否已取消，取消后 active job 里的下载仍会继续到重试结束。
- `scanUrls` 扫描上游响应整棵 JSON 树提取 http(s) / data URL；`parseSyncResult` / `parsePollResult` 已返回去重后的候选 URL 列表。
- 前台任务监控（`use-sse-task-monitor.ts`）只消费终态；失败时清除节点 `taskBinding` 并弹失败通知，节点没有下载失败遮罩或重试入口。后台任务列表不自动轮询，手动刷新。
- `specs/platform/admin-task-upstream-request.md` 规则 4 约束 `upstreamRequests` 请求记录不得持久化签名 URL 与响应正文；本 Spec 的响应记录与上游结果链接是独立的管理员诊断数据，规则见下。

## 业务规则

### 1. 上游响应记录（提交返回与最终轮询返回）

- 记录范围：
  - `submit`：image / video 任务的每次提交尝试中，通过提交闸门后实际收到的上游 HTTP 响应（含 2xx 同步结果、2xx 异步受理、非 2xx 错误响应）。llm 仅在提交响应为完整 JSON（非流式；含非 2xx 的 JSON 错误正文）时记录，SSE 流式响应与非 JSON 文本不记录。
  - `poll`：image / video 任务的轮询响应中，解析结果为 `completed` 或 `failed` 的终态响应（含导致明确失败的 4xx 永久错误响应）。`pending` 响应不记录；网络错误 / 超时无响应不记录。
  - 最终轮询响应必须记录：异步任务的结果下载链接与最终状态只在该响应中出现，中间 pending 轮询不记录。
- 写入时机：收到响应并解析后、进入结果下载 / 终态写入之前写入；同一 `(task_id, kind, attempt_index)` 重复处理按 upsert 覆盖（幂等）。写入失败仅记 warn 日志，不阻断任务执行、不改变任务终态。
- 记录内容：`kind`、`attempt_index`、`status_code`、`body`（脱敏截断后的响应 JSON 值）、`created_at`。响应正文不是合法 JSON 时，`body` 记为 `{ "raw": "<截断文本>" }`。不记录响应头、耗时、请求头、凭据或 `execution_snapshot`。
- 脱敏与截断：沿用 [admin-task-upstream-request.md](admin-task-upstream-request.md) 规则 4「脱敏与安全边界（写入时单一实现）」的敏感键规则、单字符串 4096 字符上限与整条 body 64 KiB 上限；所有 `data:` 字符串替换为 `[data-url omitted]`；**上游返回的 http(s) 结果链接原样保留**（含签名查询参数，不做 URL 脱敏），因为管理员需要用该链接直接下载。脱敏前先基于原始解析结果提取上游结果链接（规则 2），避免截断丢失。
- 捕获与脱敏为全函数：遇到意外输入或内部异常时写安全占位记录或跳过该条并记 warn，不阻断提交 / 轮询 / 下载链路。

### 2. 上游结果链接

- 提取：提交响应解析出同步结果（`parseSyncResult`）或最终轮询响应解析为 `completed`（`parsePollResult`）时，取其候选 URL 列表中所有 `http://` / `https://` 地址，按首现顺序去重，排除 `data:` URL。
- 持久化：在开始结果下载之前写入 `generation_tasks.upstream_result_urls`（JSON TEXT 字符串数组）；下载成功、失败、超时、取消均保留。同步任务在提交响应解析后写入；异步任务在最终轮询响应解析后写入。
- 生命周期：随任务行保存，不设过期、TTL、定时清理或 48 小时假设；上游链接何时失效由上游决定。
- 可见性：只在管理后台任务详情接口返回；用户端 SSE / batch-status / cancel / retry-download 不返回该字段或链接原文；不写日志；不写入 `upstreamRequests` 或 `execution_snapshot`。

### 3. 管理后台任务详情展示

- `GET /api/admin/tasks/:id` 新增字段：
  - `upstreamResultUrls: string[]`：解析任务列得到；缺失 / 解析失败按 `[]` 降级。
  - `upstreamResponses: AdminTaskUpstreamResponse[]`：按 `createdAt` 升序（同一时间 submit 先于 poll、`attemptIndex` 升序）返回；元素字段为 `kind`（`submit` | `poll`）、`attemptIndex`、`statusCode`、`body`（任意 JSON 值）、`createdAt`；读取侧做白名单投影，结构异常条目跳过，无记录为 `[]`。
  - 列表、统计接口与任务列表页面现有内容不变。
- 任务详情抽屉新增两个只读分区（保持现有分区与顺序不删改，新增分区放在「上游请求」与「参考素材」/「结果」之间，具体位置实现定）：
  - 「上游返回链接」：列出 `upstreamResultUrls`，每条显示 URL 原文（等宽、可换行/滚动）与一个「下载」按钮。按钮直接指向该上游链接（浏览器新标签页 / 浏览器下载方式访问上游，不经服务端代理、不二次拉取、不落盘）；只要存在链接按钮就一直显示，不做时间 / 过期判断；点击后的保存位置由浏览器决定（默认下载目录、另存为或浏览器播放器下载）。无链接显示空态，说明历史任务或上游未返回链接不追溯。
  - 「上游返回内容」：按序展示 `upstreamResponses`，每条显示类别（提交返回 / 最终轮询返回）、尝试序号（第 N 次尝试）、HTTP 状态码、时间与格式化 JSON（复用现有只读 `MonoBlock` 样式，可滚动）；无记录显示空态。分区只读，不提供重放、编辑、复制或重试操作。
- 权限与响应头：接口走 `requireAdmin`，详情响应保持 `Cache-Control: no-store`；只读不写审计，不改任务状态机、队列、SSE 或存储。
- 共享类型：`@leosa/shared/admin` 新增 `AdminTaskUpstreamResponse` 与详情字段类型，服务端与 Web 端共用。

### 4. 下载阶段总时间预算、失败分类与取消中止

- 总时间预算：每次进入结果下载阶段（正常同步结果、轮询完成、重试下载）设置一个总预算 `http.download_total_timeout_seconds`（默认 600 秒），该阶段内所有候选 URL 与所有重试共享同一截止时间。单次请求的 headers 超时与 body idle 超时保留，但单次 overall 不得超过剩余预算；退避等待计入预算；预算耗尽立即停止并判下载超时。不再出现单候选 3 次 × 600 秒叠加。
- 失败分类（任务 `error_code` / `error`；新增错误码加入共享错误码、`error.generation.*` 与后台 `admin.tasks.failure.*` 中英文映射；后台任务列表与统计口径不变）：
  - `generation.download_timeout`：下载总预算耗尽，或重试耗尽时最后一次失败为超时；`error` 写明下载超时（可包含尝试次数 / 耗时）。
  - `generation.download_expired`：上游对结果 URL 返回不可重试 4xx（403 / 404 / 410 及其他 4xx，排除 408 / 425 / 429）；`error` 包含 HTTP 状态码与「上游下载链接已失效」含义。
  - `generation.download_failed`：其余下载失败（5xx / 429 重试耗尽、网络错误、尺寸超限、SSRF 拦截、无效地址、解码或落盘失败等）。
  - 部分成功（至少一个候选落盘）保持既有规则写 `completed` 并保留成功结果，不判失败。
- 取消中止：下载阶段（含正常下载与重试下载）必须感知任务取消，且跨实例有效（例如下载循环中以 ≤5 秒间隔读取任务状态，或等价机制）。发现已取消时立即中止在途 HTTP 请求、停止后续候选与重试、不再写终态；worker 尽快释放执行槽位。下载开始前已取消保持既有提前返回语义。
- 终态写入保持 `startedAt` 所有权守卫；失败后保留 `upstream_result_urls` 与已写入的响应记录。

### 5. 前台重试下载接口与 worker 分派

- 新增接口 `POST /api/generate/task/:id/retry-download`：
  - 鉴权沿用既有用户鉴权中间件；任务不存在返回 404 `generate.task_not_found`；非任务本人返回 403 `common.forbidden`。
  - 资格：任务 `status = failed`，`errorCode` 属于 `generation.download_failed` / `generation.download_timeout` / `generation.download_expired`，且 `upstream_result_urls` 解析后非空；否则返回 400 `generate.task_not_retryable`（新增错误码与中英文文案）。
  - 原子状态切换：单条条件更新，仅当 `id`、`status = failed`、`error_code` 属于上述三码、`upstream_result_urls` 非 NULL 且非空（非 `""` / `"[]"`）时，写入 `status = processing`、`startedAt = now`（新所有权令牌）、`completedAt = null`、`error = null`、`errorCode = null`、`nextPollAt = null`、`downloadRetryPending = true`、`updatedAt = now`；影响 0 行返回 400 `generate.task_not_retryable`（并发双击 / 状态已变化）。切换成功后调用 `reactivateBestEffort` 重新入队（失败由对账清扫自愈）。
  - 不重新提交上游、不轮询上游、不修改 `execution_snapshot` / `submissionState` / `retryCount`；不设重试次数上限；响应 `ok(null)`。
- 下载阶段标记与恢复：进入结果下载阶段时（同步结果、轮询完成、前台重试切换）统一将 `downloadRetryPending` 置为 `true`，终态写入清零；该标记表示任务处于/需要仅下载路径，而非仅限用户手动重试。Worker handler 对 `status = processing && downloadRetryPending = true` 走「仅下载」路径，优先于 `upstreamTaskId` 轮询分支与租约 / 接管分支：以 `upstream_result_urls` 调用 `finalizeGeneratedResult`（日志频道区分下载重试）；成功写 `completed`；失败按规则 4 写对应失败终态，可再次重试；取消按规则 4 中止且守卫拒绝终态。正常下载期间心跳照常推进 `updatedAt`；worker 停机 / 崩溃 / job 丢失后由既有 stalled / 对账清扫（`downloadRetryIds` 候选）重新入队并按本分支继续仅下载（每次进入下载阶段获得一份规则 4 总预算），同步任务（无 `upstreamTaskId`）不会因停机中止下载被误判为 `generation.submission_uncertain`。
- 用户端终态 payload：`toTaskPayload`（SSE 快照 / 推送与 batch-status 共用）新增 `canRetryDownload: boolean`：任务为下载失败三码之一且 `upstream_result_urls` 非空时为 `true`，其余为 `false`；不返回链接原文或响应 JSON。Web 端 `TaskStatusEvent` 同步该字段。
- 现有取消行为不变：取消后的 `cancelled` 终态不可重试。

### 6. 前台节点失败态与重试交互

- 不新增画布节点类型；在既有图片 / 视频 / 文本节点上展示下载失败遮罩（复用 `UploadFailedOverlay` 的遮罩与按钮风格或同构组件）：
  - 仅当终态 `failed && canRetryDownload` 时，节点保留 `taskBinding`（扩展可选字段 `errorCode`、`error`、`retryable`）并显示「失败原因 + 重试按钮」；失败原因沿用 `resolveTaskError` 规则（`error.${errorCode}` 有翻译时用翻译，否则显示 `error` 原文）。
  - 其他失败（`canRetryDownload = false`）与取消保持现有行为：清除 `taskBinding`、按既有通知规则提示（取消不弹失败通知）。
- 点击「重试」：调用 `retry-download` 接口；成功且节点仍绑定同一失败任务时才将 `taskBinding` 更新为 `processing`（保留 taskId，重置 `startedAt`；期间节点被删除 / 换绑 / 发起新生成则丢弃旧响应），SSE 监控重新订阅并等待终态；接口失败（400 / 网络错误）保持失败遮罩并给出提示。
- 重试终态：成功按既有回填逻辑填充节点、清除 `taskBinding`、通知成功；再次失败且 `canRetryDownload = true` 时保持 / 更新失败遮罩与「重试」按钮（更新错误原因），不设次数上限、不自动重试，用户可反复手动重试。
- 持久化：失败态 `taskBinding` 随节点数据持久化；刷新页面后遮罩与重试按钮仍在，点击重试可继续。旧任务 / 无上游链接任务 `canRetryDownload = false`，不显示重试。
- 通知去重：同一 taskId 每次重试轮次终态应能再次通知（重试开始时重置该 taskId 的已通知记录，通知 key 包含任务轮次标识，避免上一轮通知覆盖新一轮）；同一轮次的重复终态（SSE 与对账）只通知一次。
- SSE 连接生命周期：任务到达终态（含可重试下载失败）后立即断开该任务残留 SSE；failed 绑定不占用 SSE 连接，重试切回 processing 时重新建立订阅。
- `isGenerating` 仍仅对 `pending` / `processing` 生效；failed 态 `taskBinding` 不视为生成中。

### 7. 数据模型、迁移与共享契约

- `generation_tasks` 新增列：
  - `upstream_result_urls TEXT NULL`（JSON 字符串数组；仅 http(s) URL；NULL / 空数组表示无）。
  - `download_retry_pending BOOLEAN NOT NULL DEFAULT false`（进入结果下载阶段即置 true：同步结果 / 轮询完成 / 前台重试切换；终态写入清零，用于停机 / 崩溃 / job 丢失后按仅下载路径恢复）。
- 新增表 `generation_task_upstream_responses`：
  - `task_id`：外键指向 `generation_tasks.id`，`ON DELETE CASCADE`。
  - `kind`：字符串，`submit` | `poll`。
  - `attempt_index`：整数，对应执行快照尝试序号。
  - `status_code`：整数，HTTP 状态码。
  - `body`：Prisma `Json` / PostgreSQL `jsonb`，脱敏截断后的响应 JSON 值。
  - `created_at`：默认当前时间。
  - 复合主键 `(task_id, kind, attempt_index)`；按任务读取按 `created_at` 升序、同时间 submit 先于 poll。
- 迁移为 additive：新增两列（可空 / 默认值）与新表；不回填历史任务、不修改既有数据；补齐表 / 列注释；经用户确认后先应用开发库与测试库，生产随发布流程执行。
- 共享契约：`@leosa/shared` 错误码枚举新增 `generation.download_timeout`、`generation.download_expired`；`generate.task_not_retryable` 加入错误码与文案；`@leosa/shared/admin` 新增 `AdminTaskUpstreamResponse` 及详情字段类型；Web 端 `features/admin/types.ts`、`TaskStatusEvent`、`TaskBinding` 同步。

### 8. 安全与权限边界

- 上游响应记录与上游结果链接仅管理员可见：`GET /api/admin/tasks/:id` 返回（`Cache-Control: no-store`）；不写日志；不进入用户端 SSE / batch-status / cancel / retry-download 响应；不进入 `execution_snapshot`、`upstreamRequests` 或任务列表接口。
- 与 [admin-task-upstream-request.md](admin-task-upstream-request.md) 规则 4 的关系：请求记录仍严禁保存响应正文与签名 URL；本 Spec 的响应记录 / 上游结果链接是独立的管理员诊断数据，允许保留上游返回的 http(s) 结果链接（含签名查询参数）用于管理员手动下载；其他敏感字段按规则 1 脱敏。
- 下载按钮只做浏览器访问 / 下载上游链接，服务端不代理、不二次拉取、不落盘；管理后台保持只读，不新增写操作或审计。
- 写入 / 读取日志不得打印上游响应正文、上游结果链接或签名参数。

## 技术影响

- 服务端：
  - `server/services/platform/execution.ts`：提交响应捕获（2xx / 非 2xx JSON / raw）写入响应记录；同步结果提取 URL 写入 `upstream_result_urls`；下载失败按规则 4 透传失败分类。
  - `server/services/platform/poll.ts`：终态轮询响应捕获；提取 URL 写入 `upstream_result_urls`；传给 `finalizeGeneratedResult`。
  - `server/services/platform/protocols.ts`：复用 `parseSyncResult` / `parsePollResult` 的 URL 结果，区分 http(s) 与 data URL。
  - `server/services/storage/download.ts`：`fetchMediaBytes` 支持剩余预算截止时间与中止信号，返回结构化失败结果（超时 / HTTP 状态 / 网络 / 尺寸 / SSRF / 解码等），不再各自重置 3 × 600 秒。
  - `server/services/worker/download-results.ts`：下载阶段总预算 deadline、候选与重试共享、取消监听中止、失败分类与 `finalizeGeneratedResult` 失败信息输出；供正常下载与重试下载共用。
  - `server/services/worker/handler.ts`：`downloadRetryPending` 仅下载分派分支。
  - `server/crud/task.ts`：响应记录幂等写入 / 读取、`upstream_result_urls` 读写、重试下载 CAS 切换、终态写入清 `downloadRetryPending`、终态投影补充 `canRetryDownload` 所需字段。
  - `server/http/routes/generate.ts`：新增 `POST /api/generate/task/:id/retry-download`；`toTaskPayload` 增加 `canRetryDownload`。
  - `server/services/admin/tasks.ts`：详情查询新增 `upstreamResultUrls` 与 `upstreamResponses` 投影；列表 / 统计不变。
  - `server/core/errors/codes.ts` 与中英文错误文案。
- 前端：
  - `web/src/features/canvas/hooks/use-sse-task-monitor.ts`：按 `canRetryDownload` 保留失败态 `taskBinding`、重试时重置通知去重、重新订阅 SSE。
  - `web/src/features/canvas/nodes/*`：下载失败遮罩与重试按钮组件；`web/src/lib/types/canvas.ts` 的 `TaskBinding` 扩展；`web/src/features/canvas/api/generation-api.ts` 新增重试 API。
  - `web/src/features/admin/components/AdminTaskDetailSheet.tsx`：新增「上游返回链接」「上游返回内容」两个只读分区；`features/admin/types.ts` 与中英文 i18n。
- 测试：服务端响应捕获 / 脱敏 / 幂等、URL 提取、下载预算与失败分类、取消中止、重试接口与 handler 分派、CRUD 与迁移测试；Web 后台详情两分区与下载按钮、前台失败遮罩 / 重试 / 无次数上限 / 刷新恢复 / 通知去重测试；现有测试同步更新。
- Spec 同步（实现时）：更新 [admin-console.md](admin-console.md) 规则 12 详情字段与展示引用；更新 [admin-task-upstream-request.md](admin-task-upstream-request.md) 非目标 / 边界引用；必要时更新 [task-queue-bullmq.md](task-queue-bullmq.md) 规则 1 handler 分派说明。

## 异常与边界

- 上游提交响应非 JSON（如 HTML 错误页）：响应记录 `body` 存 `{ "raw": "<截断文本>" }`，不阻断任务；URL 提取按原始解析结果执行。
- 响应超大（如 b64_json）：脱敏截断后入库；结果链接从原始解析结果提取，不受截断影响。
- 上游无 http(s) 结果链接（纯文本 / b64_json）：`upstream_result_urls` 为空；下载失败任务 `canRetryDownload = false`，前台不显示重试。
- 同步任务（无 `upstreamTaskId`）与异步任务均可重试；重试下载走 `downloadRetryPending` 分支，不进入提交不确定判定。
- 重试期间再次取消：下载中止、保持 `cancelled` 终态，不可再重试。
- 重试接口并发 / 重复点击：仅一次成功切换，其余返回 400 `generate.task_not_retryable`。
- 重试期间 worker 崩溃 / job 丢失：既有 stalled 或对账清扫重新入队，handler 按 `downloadRetryPending` 继续仅下载；每次进入下载阶段重新获得一份总预算。
- 下载预算耗尽但已有部分候选成功：按既有规则 `completed`，不触发失败 / 重试。
- 上游链接过期后重试：返回 4xx 写 `generation.download_expired`，失败遮罩与重试按钮保留（不设次数上限），用户可继续重试或自行重新生成。
- 旧任务：无响应记录与上游链接，后台显示空态、前台不显示重试；不回填、不推断。
- 响应记录 / URL 写入失败：仅记 warn，不阻断任务；后台相应区域为空态。
- 后台详情读取到异常响应记录行：跳过异常条目，不影响其他字段；不把数据库原始异常值透传给前端。
- 日志、错误与用户端响应中不得出现上游链接原文、签名参数或响应正文。

## 验收标准

1. 响应记录：提交响应（同步结果 / 异步受理 / 错误响应）与最终轮询响应（completed / failed / 永久 4xx）各写一条，中间 pending 轮询不写；重复处理按主键幂等覆盖；非 JSON 响应存 `raw`；脱敏截断符合规则（敏感键替换、data URL 省略、结果链接保留）；写入失败不阻断任务。
2. 上游结果链接：同步与异步任务均在下载开始前写入 http(s) 结果链接（去重、首现顺序、排除 data URL）；下载失败 / 超时 / 取消后仍保留；旧任务为空；用户端接口不返回；管理员详情返回。
3. 后台详情：展示「上游返回链接」（链接 + 单一「下载」按钮，直指上游、无服务端代理、无时间 / 过期逻辑）与「上游返回内容」（提交返回 / 最终轮询返回、尝试序号、HTTP 状态码、时间、格式化 JSON、空态）；任务列表与统计现有内容不变；只读、权限与 `no-store` 符合规则。
4. 下载预算与失败分类：单候选超时总耗时不超过总预算，多候选与重试共享预算；预算耗尽写 `generation.download_timeout`，4xx 写 `generation.download_expired`，其他写 `generation.download_failed`；部分成功保持 `completed`。
5. 取消中止：下载中（含重试）取消后 ≤5 秒内中止在途请求、停止后续候选与重试，worker 槽位释放，不写终态覆盖 `cancelled`。
6. 重试接口与分派：归属 / 状态 / 错误码 / 链接资格校验正确；条件更新原子且并发仅一次成功；不调用上游、不增 `retryCount`；同步与异步任务均能重试成功；失败后可无限次再次重试；取消后不可重试。
7. 前台交互：`canRetryDownload = true` 的下载失败节点显示失败遮罩与「重试」按钮（不新增节点类型）；点击后回到处理中并重新订阅，成功后回填并通知，失败后遮罩与按钮保留且可再次点击；非下载失败 / 取消 / 旧任务不显示；刷新后仍可重试；通知不重复、不丢失。
8. 迁移与检查：additive 迁移应用于开发库与测试库并核对；`npm run typecheck`、`npm run lint`、相关定向与全量测试、`npm run check:spec-links`、`git diff --check` 通过；浏览器走查后台两分区与下载按钮、前台下载失败重试成功 / 失败 / 链接失效路径。

## 待确认事项

2026-12-26 用户已确认以下口径，无待确认业务分歧：

1. 后台任务详情只放一个「下载」按钮，由浏览器直接下载上游链接；不提供已落盘文件下载；按钮一直存在，不做时间 / 过期判断。
2. 前台重试不设次数上限；任务成功完成后状态变为 `completed`、不显示重试；只有下载失败任务显示重试；不自动重试。
3. 上游响应记录提交返回与最终轮询返回两条 JSON，中间 pending 轮询不存；从中提取上游结果链接。
4. 下载总预算沿用 `http.download_total_timeout_seconds`（默认 600 秒）并由所有候选与重试共享；取消中止下载。
5. 数据模型为 `generation_tasks` 新增两列 + 新增上游响应记录表，additive 迁移，经确认后应用开发库 / 测试库。

2026-12-26 用户确认「确认，开始实现」，本 Spec 定稿为「已确认」，进入实现与数据库迁移。

## 当前状态

2026-12-26：已按用户确认的最终口径起草本 Spec；用户确认「确认，开始实现」后按规则 1–8 完成实现；实现随 `0ff25aff feat(platform): 留存生成任务上游响应并支持下载超时重试` 提交并推送至 `main`；同日用户指示「把 Spec 状态改为已实现」，状态更新为「已实现」：

- 数据与迁移：`prisma/schema.prisma` 新增 `GenerationTaskUpstreamResponse` 模型与 `GenerationTask.upstreamResponses` 关系，`generation_tasks` 新增 `upstream_result_urls`、`download_retry_pending` 两列；新增 additive 迁移 `20261225161044_add-generation-download-recovery`（含表 / 列注释），已应用开发库 `leosa`；测试库由 Vitest 全局准备自动应用迁移。
- 服务端：新增 `server/services/platform/upstream-capture.ts`（请求 / 响应共用脱敏截断原语，`upstream-request.ts` 同步复用）与 `upstream-response.ts`（提交响应 / 最终轮询响应记录、结果链接提取、幂等 best-effort 写入与结果链接保存）；`execution.ts` / `poll.ts` 在解析响应后记录 `submit` / 终态 `poll` 响应并保存 http(s) 上游结果链接；`storage/download.ts` 改为结构化失败结果并支持共享截止时间与中止信号；`worker/download-results.ts` 使用任务级下载总预算（所有候选与重试共享）、取消监听（≤2s 轮询任务状态并中止在途请求）与失败分类（`generation.download_timeout` / `download_expired` / `download_failed`）；`worker/handler.ts` 增加 `downloadRetryPending` 仅下载分派；新增 `services/tasks/download-retry.ts` 与 `POST /api/generate/task/:id/retry-download`；`toTaskPayload` 增加 `canRetryDownload`（不返回链接原文）；`admin/tasks.ts` 详情投影 `upstreamResultUrls` 与 `upstreamResponses`；`shared/admin.ts`、错误码与中英文 i18n 同步。
- 管理后台：`AdminTaskDetailSheet` 在「上游请求」后新增只读「上游返回链接」（链接原文 + 单一「下载」按钮直指上游链接）与「上游返回内容」（提交返回 / 最终轮询返回、尝试序号、HTTP 状态码、时间、格式化 JSON）；任务列表与统计未改动。
- 前台：`TaskBinding` 扩展失败原因与 `retryable`；`use-sse-task-monitor` 对 `failed && canRetryDownload` 保留 failed 态绑定并支持重试轮次通知去重；新增 `GenerationDownloadFailedOverlay`（下载失败原因 + 重试按钮，重试后切回 `processing` 重新订阅 SSE），接入图片 / 视频 / 文本节点；`generation-api.ts` 新增 `retryGenerationDownload`。
- 已验证事实：`npm run typecheck` 通过；`npm run lint` 0 error（9 条既有 warning）；`npm run test:server` 191 文件通过 / 3 文件跳过（**2553 passed / 14 skipped**）；Web 全量 Vitest 404 文件 4187 用例通过；定向 Web 测试（SSE monitor 17、下载失败遮罩 4、AudioNode 4）通过；`npm run check:spec-links` 通过；`git diff --check` 无空白错误；浏览器（dev，`/admin/tasks`）以临时种子任务走查详情抽屉：新分区与下载链接（`href` 直指上游、`download` / `target=_blank` / `rel=noopener noreferrer`）、两条响应 JSON 与空态均正常，种子任务已删除。
- 未覆盖 / 缺口：前台下载失败遮罩与重试按钮仅由 jsdom 组件 / hook 测试覆盖，未在真实浏览器对画布节点做点击走查；重试下载未用真实可达上游链接做端到端下载验证（离线 / 上游不可达）；生产库未应用本次迁移（随发布流程执行）。
- 2026-12-26 审查修复：提交 2xx 非 JSON 响应补记 `{ raw }`；下载超时识别覆盖 undici `ConnectTimeoutError` / `HeadersTimeoutError` / `BodyTimeoutError` 及 cause 链；对账清扫候选新增 `downloadRetryIds`（`processing && download_retry_pending`），修复重试切换瞬间旧 job 仍 active 被跳过后的恢复延迟（同步任务原需等满 15 分钟租约）；下载前 SSRF / DNS 解析可被取消信号立即中止（`awaitWithAbort`），下载预算已耗尽时跳过后续候选的 DNS 解析与请求；下载流超限取消的异常兜底；前台可重试的下载失败保留预生成快照（重试成功后撤销一次可移除结果，取消时再弹出）；清理未使用的导出与陈旧注释。复跑定向服务端测试通过。
- 2026-12-26 深度审查修复（第二轮）：正常同步结果 / 轮询完成进入下载阶段时也置 `download_retry_pending = true`（`beginTaskDownload`），停机 / 崩溃后按仅下载路径恢复，修复同步任务下载被 worker 停机中止后误判 `submission_uncertain`；SSE 终态处理立即断开该任务残留连接、failed 绑定不占用 SSE、重试可立即重新订阅；通知 key 纳入任务轮次；重试接口返回后校验节点仍绑定同一失败任务，避免旧响应覆盖新绑定；LLM 提交响应按 `readChatTaskResponse` 的 `format === "json"` 判定（含非 2xx JSON），SSE / 非 JSON 文本不记录；DNS 解析同时受下载剩余预算约束，data URL 亦检查预算；重试 CAS 增加 `upstream_result_urls notIn ["", "[]"]`；移除不可达的 AudioNode 下载失败遮罩分支；按导出声明架构约束保留公开函数签名类型的导出（`MediaFetchResult` / `FinalizeGeneratedResultInput` / `RecordTaskUpstreamResponseInput` 等）；对账请求在途期间绑定已换轮次（`startedAt` 变化）时丢弃旧终态响应，避免旧对账结果覆盖重试后的绑定。
