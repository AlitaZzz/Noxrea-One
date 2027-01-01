# Canvas Operations Convergence（画布操作目标值幂等收敛）

状态：已废弃

决策记录：2026-12-29 起草；同日按用户要求完成架构复审（不保留向后兼容、不考虑工作量、根因方案）：删除全局 `baseRevision` 与旧冲突语义，修订 `remove_node` 级联、no-op revision、行锁串行化与任务字段边界。2026-12-29 用户回复「确认方案」，确认本文与文末三项已确认事项，状态由待确认改为已确认并开始实现；实现完成后同步修订 [canvas-save-operations-sync.md](canvas-save-operations-sync.md) 规则 3、4、5、6 的对应条款。2026-12-30 按用户明确指示完成预览走查后状态改为已实现。

> 替代说明（2026-12-31）：本 Spec 的 operations 写协议已由 [canvas-agent-architecture.md](canvas-agent-architecture.md) 规则 4.6、4.7、5.3 取代（统一写协议信封新增 `baseRevision` / `snapshotHash`，过期返回 `canvas.snapshot_stale`）；本文仅保留服务端逐操作目标值收敛、回执与行锁语义的历史记录，不再作为协议契约权威。

## 目标

1. 服务端画布内容写入的冲突判定由「整请求 `baseRevision` CAS」替换为「逐操作字段 / 对象前置条件 + 目标值幂等收敛」：
   - 当前值已等于目标值 → 操作已满足（no-op），不检查旧基线；
   - 当前值仍等于客户端生成操作时的基线 → 写入目标值；
   - 当前值既不是目标值也不是基线 → `canvas.field_conflict`（整批回滚）。
2. 请求不再携带全局版本门槛。每个操作自带基线，使重试、旧回执过期后重放、前序批次部分已生效或未来第二个写入方只改动了其他字段时，不会因无关版本差异触发假冲突。
3. revision 严格表示文档内容版本：只有最终内容实际变化才递增并写项目行；全部操作已满足的批次不写内容、不递增 revision，只登记 `mutationId` 回执。
4. 内容写入在数据库事务内锁定项目行，按项目串行化，适配多实例部署；不依赖进程内锁或 Redis 锁。
5. 单一写者产品前提与画布级编辑权租约不变；不做客户端自动合并 / rebase、字段级租约或实时协作。

## 与现有 Spec 的关系

本文获确认后取代 / 修订 [canvas-save-operations-sync.md](canvas-save-operations-sync.md) 的下列条款（其余条款继续有效）：

- 规则 3「请求合同与分批」：请求信封移除 `baseRevision`；客户端待同步批次、本地记录校验、响应校验同步移除该字段；`payloadDigest` 只覆盖 `{ operations }`。
- 规则 4「操作语义与服务端应用」：替换为本文规则 2、3 的基线编码与目标值收敛语义；`remove_node` 无条件级联删除端点关联边；删除「`remove_node` 不得有残留边」的显式约束。
- 规则 5「`mutationId` 幂等回执」：校验顺序与无变化批次处理按本文规则 5；回执仍保留 7 天。
- 规则 6「错误原因拆分与客户端分流」：移除 `canvas.project_revision_conflict`，新增 `canvas.field_conflict`；其余错误码与分流不变。
- 规则 3.4、7.3 中「响应 revision 必须大于 `baseRevision`」及对应协议异常分支删除；旧回执不回退基线的保护按本文规则 6.2 保留。

未获确认前，现行实现与现行 Spec 保持原状，本文不作为实现依据。

## 已确认事实（2026-12-29 只读调查）

1. `server/services/canvas/project-write.ts` 的 `applyCanvasProjectOperations` 当前顺序：`withProjectGate` 内校验租约 → 用户写事务 → 读项目行 → 查 `mutationId` 回执 → 若 `row.revision !== baseRevision` 抛出 `CanvasRevisionConflictError` → 克隆后 `applyCanvasOperations` → `isValidCanvasDocument` → 写行（`where id + revision` CAS）+ 摘要列 + 引用账本 + 回执。行读取 `getProjectRowForWriteTx` 为普通查询，不具备跨实例写串行化。
2. `shared/canvas-operations.ts` 当前没有基线：`patch_node` 仅 `set: [{path,value}]` / `unset: string[][]`；`remove_node` / `replace_edge` / `remove_edge` 缺失即 `canvas.object_missing`；`create_*` 同 id 一律 `canvas.object_conflict`；`set_field` 无基线。`remove_node` 不自动删边，批内不变量要求客户端显式先删关联边。
3. 错误码：`canvas.editor_lease_lost`、`canvas.project_revision_conflict`、`canvas.mutation_id_reused`、`canvas.object_missing`、`canvas.object_conflict`、`canvas.invalid_operation`。客户端 `save-manager.ts` 的 `NON_LEASE_REJECTION_REASONS` 将除租约外的上述原因送入恢复流程。
4. 客户端 `persistence/canvas-operations.ts` 的 `diffCanvasDocuments(before, after)` 已按 JSON 值语义生成最小 operations（对象下钻到叶子、数组整值、固定顺序「节点新增/修改 → 连线新增/替换 → 连线删除 → 节点删除 → 顶层字段」），并可在保存器中将 operations 应用到已确认基线得到 `pending.snapshot`。`normalizeCanvasDocument` 始终写出顶层 `agentModel` 键（未设置为 `null`）。
5. 节点模型无 `metadata` 包装、无节点顶层 `updatedAt`、无 `taskUpdatedAt`；任务绑定在前端写入 `data.taskBinding`，当前没有服务端任务写入方。不存在的字段不进入协议。
6. 数据库为 PostgreSQL 单方言（[postgres-dialect-unification.md](../platform/postgres-dialect-unification.md)），Prisma 交互式事务可使用 `SELECT ... FOR UPDATE` 行锁。

## 范围

### 新增 / 修改

- `shared/canvas-operations.ts`：`CanvasOperation` 新形状（`before` / `expected`、`unset` 对象条目）、请求移除 `baseRevision`、`applyCanvasOperations` 返回应用结果（是否实际变更）并实现目标值收敛、新增 `canvas.field_conflict` 拒绝原因、`remove_node` 级联清理关联边。
- `server/schemas/canvas.ts`：operations 严格 schema（新形状；旧形状 / 多余字段 422）；信封 `{ mutationId, lease, operations }`。
- `server/services/canvas/project-write.ts`：删除 `CanvasRevisionConflictError` 与全局版本校验；事务内先锁行再处理回执 / 应用；无变化批次不写项目行；实际变化才递增 revision；`CanvasFieldConflictError` 映射。
- `server/crud/canvas.ts`：新增事务内 `SELECT ... FOR UPDATE` 项目行读取原语；内容写不再以历史 revision 作 where 条件；元数据写仍走既有路径（不递增 revision、不加内容行锁语义之外的变更）。
- `server/utils/canvas-operations.ts`：摘要改为 `{ operations }` 的规范化 JSON SHA-256。
- `server/http/routes/canvas.ts`、`server/core/errors/codes.ts`、`web/src/lib/i18n/zh-CN.json` / `en-US.json`：移除 `canvas.project_revision_conflict` 映射与文案；登记 `canvas.field_conflict`。
- `web/src/features/canvas/persistence/canvas-operations.ts`：diff 为每个条目附带基线；`remove_node` 不再额外生成其关联边的 `remove_edge`（由节点删除级联表达）。
- `web/src/features/canvas/persistence/save-manager.ts`、`save-journal.ts`：请求体、pending 批次与本地记录校验移除 `baseRevision`；响应 revision 校验按规则 6.2；拒绝原因集合更新为 `canvas.field_conflict` 并移除旧原因；恢复流程重建 diff 时基线取自握手快照。
- 相关服务端 / 共享 / 前端测试与现有 Spec 同步。

### 非目标

1. 不做客户端自动合并、字符级合并、自动 rebase 重提；真实 `canvas.field_conflict` 仍进入既有恢复流程（刷新后由用户选择恢复本地修改或放弃）。
2. 不引入节点 / 字段级编辑租约、在线设备 presence、多端实时协作、服务端推送冲突；编辑权仍由画布级租约唯一裁决。
3. 不改变 `mutationId` 回执表结构、7 天 TTL、请求条数上限（500）与 `/api/canvas/*` 10 MiB 请求体上限。
4. 不改变画布文档保存形状、引用账本字段清单、摘要列派生与 `isValidCanvasDocument` 校验范围。
5. 不为尚不存在的字段或写入方预留协议（不新增 `taskUpdatedAt`、节点 `updatedAt`、任务围栏合并规则）；引入服务端任务 / Agent 写入方时另立 Spec，定义其字段与并发语义。

## 业务规则

### 1. 请求信封、revision 与事务

1.1 请求：`PATCH /api/canvas/projects/:id/operations`，严格信封 `{ mutationId, lease, operations }`：

   - `mutationId`：8–128 字符，客户端每批生成一次，重试 / 重放复用同一值；
   - `lease`：正整数，当前会话 SSE 握手签发的编辑权令牌（不参与摘要）；
   - `operations`：1–500 条，按数组顺序在同一数据库事务内应用；
   - 不接受 `baseRevision` 或任何未知顶层字段（422 `common.invalid_request`）。

1.2 成功响应 `{ revision, mutationId }`：`revision` 为项目当前内容版本。实际内容变化时 `revision = 原 revision + 1`；全部操作已满足（无实际内容变化）时不写项目行，`revision` 保持当前值。幂等回执命中时返回回执登记的首次结果 `revision`。

1.3 任一条操作拒绝或最终文档校验失败：整批回滚，不写内容、不递增 revision、不写回执、不改引用账本 / 摘要列。

1.4 租约校验在项目写临界区内先于数据库事务；`canvas.editor_lease_lost` 优先于一切操作结果，目标值已满足也不能绕过租约。

1.5 跨实例写串行化：项目写事务取得项目行锁（`SELECT ... FROM canvas_projects WHERE id = ? AND user_id = ? FOR UPDATE`）后再查回执与读取文档；同项目所有内容写入在数据库层串行。事务内更新行按已锁定行写 `revision = locked.revision + 1`，不再以历史 revision 作条件写失败路径；行锁即并发控制，不保留 CAS 失败重试 / 二次查询分支。`withProjectGate` 与用户写锁继续作为同实例内的临界区保护，不替代数据库行锁。

### 2. 基线编码与操作形状

2.1 基线区分「路径不存在」与「JSON `null`」：条目中省略 `before` 表示基线时不存在该路径 / 对象；显式 `before: null` 表示基线值为 `null`。`expected` 为生成操作时客户端已确认基线中的完整对象。

2.2 操作形状（无向后兼容；旧形状按 422 `canvas.invalid_operation` 拒绝，未知 `type` 或多余字段同样拒绝）：

   | type | 字段 | 说明 |
   | --- | --- | --- |
   | `create_node` | `node` | `node` 为合法节点对象（非空字符串 `id`）；追加到 `nodes` 末尾 |
   | `patch_node` | `id`、`set?: [{ path, before?, value }]`、`unset?: [{ path, before? }]` | `set` / `unset` 至少一项；`set` 值必填；`before` 省略=基线不存在；同一操作内所有条目的 `path` 不得重复，也不得互为祖先 / 后代；路径规则沿用现行（非空字符串段、禁止 `__proto__` / `constructor` / `prototype`、首段不得为 `id`、不穿过数组） |
   | `remove_node` | `id`、`expected` | `expected` 为基线完整节点对象（必填）；删除节点并级联删除所有以其为端点的边 |
   | `create_edge` | `edge` | `edge` 含 `id` / `source` / `target` 非空字符串；追加到 `edges` 末尾 |
   | `replace_edge` | `id`、`edge`、`expected` | `edge.id === id`；`expected` 为基线完整旧边对象 |
   | `remove_edge` | `id`、`expected` | `expected` 为基线完整旧边对象 |
   | `set_field` | `field`、`value`、`before?` | `field` 限 `viewport` / `minimapVisible` / `snapEnabled` / `agentModel`；值校验沿用现行；`before` 编码同 2.1 |

2.3 文档值比较统一使用规范 JSON 语义（对象键序无关、数组有序、无 `undefined` / 非有限数）；节点 / 边对象按规范文档的完整 JSON 比较，不忽略任何字段（运行态 / 上传瞬态在规范化边界剥离，不进入比较与存储）。应用前顶层字段统一补齐规范化默认值（`viewport` `{x:0,y:0,zoom:1}`、`minimapVisible: true`、`snapEnabled: true`、`agentModel: null`），保证服务端历史空文档 / 缺字段文档与客户端规范化基线收敛；`set_field.before` 省略仍按「原始文档不存在该键」判定，不因默认值补齐改变语义；同一批内该字段一旦实际写入，后续省略 `before` 的写入不再按原始缺失放行（服务端先规范存储文档供全对象比较，应用输入保留原始缺失顶层键集合供该语义判定，结果再归一化落库；服务端 `changed` 以原始存储文档与规范化结果按规范 JSON 比较，规范化清理本身也计入实际变化）。`agentModel` 缺失与 `null` 等价：`set_field` 的 `before` 省略按 `null` 判定。

2.4 客户端 `diffCanvasDocuments(before, after)`：

   - `patch_node.set` / `unset` 条目从 `before` 同路径取值生成 `before`（存在则带值含 `null`，不存在则省略）；`unset` 生成对象条目 `{ path, before? }`；
   - `remove_node.expected` 取 `before` 节点整对象；`replace_edge.expected` / `remove_edge.expected` 取 `before` 旧边整对象；`set_field.before` 取 `before` 顶层字段；
   - 输出顺序保持「节点新增 / 修改 → 连线新增 / 替换 → 连线删除 → 节点删除 → 顶层字段」；节点删除内部成员先于组（先显式校验成员 `expected` 再删除组，避免组级联绕过并发编辑冲突检测）；被删除节点的关联边不生成 `remove_edge`（节点删除级联覆盖），因此「连线删除」只包含删除后两端节点仍保留的边；
   - 每个条目基线相对同一已确认基线文档；前批只改其他路径 / 对象，分批后后续批次基线仍有效；同一路径 / 对象在一个 diff 中只出现一次（`patch_node` 内部路径无重叠）。

2.5 **规范文档唯一实现**：`shared/canvas-document.ts` 的 `canonicalizeCanvasDocument` / `canonicalizeCanvasDocumentValue` 是客户端握手、本地记录恢复、前端 store 归一化与服务端项目写入 / 新建项目共用的唯一规范口径：JSON 克隆、剥离运行态键（含 `style.transition` 动画瞬态）与 `data.upload` 瞬态、移除遗留 `data.upload` 未解决上传占位及其关联边、清理空组及其关联边、归一化组节点与无效成员归属的 `parentId`、组先于成员排序、按节点连接能力裁剪无效边（组节点不具输入 / 输出连接能力）、补齐顶层默认字段并只保留 viewport 的 `x` / `y` / `zoom`（`set_field.viewport` 值同样只允许 `x` / `y` / `zoom`）。运行态上传占位（当前上传会话，无 `data.upload`）由保存器 `savableDocument` 在调用规范归一化前按运行态上传表剔除。节点类型常量与连接能力（`CANVAS_NODE_TYPES` / `acceptsCanvasNodeInput` / `acceptsCanvasNodeOutput` / `isCanvasGroupNode`）同文件共享，web 常量与节点注册表委托该口径，不保留第二份规范化或能力判断。

### 3. 逐操作应用与目标值收敛

按数组顺序逐个应用；每个操作先读当前文档，再按以下规则：

3.0 应用结果 `changed` 由最终文档与补齐默认值后的输入文档按规范 JSON 比较决定：同批内相互抵消的写入（如 create 后 remove）不算实际变化，不递增 revision。

3.1 **`patch_node`**：节点不存在 → `canvas.object_missing`（不复活）。按列出顺序处理条目；写入规则沿用现行（中间层缺失逐级建普通对象、非普通对象 → `canvas.invalid_operation`）。

   - `set(path, before?, value)`：
     1. 当前路径存在且值与 `value` 规范 JSON 相等 → 已满足（no-op），不检查 `before`；
     2. 否则当前路径存在性与值符合 `before` 编码（省略=不存在；提供=存在且相等）→ 写入 `value`；
     3. 否则 → `canvas.field_conflict`（ctx 记录 `id`、`path`）。
   - `unset(path, before?)`：
     1. 当前路径不存在 → 已满足，不检查 `before`；
     2. 当前路径存在且符合 `before` 编码 → 删除该键；
     3. 否则 → `canvas.field_conflict`。

3.2 **`create_node` / `create_edge`**：目标 id 不存在 → 追加并记为实际变更。目标 id 已存在：已存在对象与提交对象规范 JSON 相等 → 已满足（不覆盖、不改顺序）；不相等 → `canvas.object_conflict`。`create_edge` 的端点存在性由规则 4.2 最终不变量校验。

3.3 **`set_field`**：当前字段值（缺失按规范化默认值）与 `value` 规范 JSON 相等 → 已满足；否则当前字段符合 `before` 编码（省略=原始文档缺失该键，`agentModel` 省略按 `null`；提供=规范化当前值相等）→ 写入；否则 → `canvas.field_conflict`（ctx 记录 `field`）。

3.4 **`remove_node`**：

   - 节点不存在 → 已满足（幂等删除）；
   - 节点存在且与 `expected` 规范 JSON 相等 → 按文档容器语义删除节点：目标为组时连带删除其全部成员；随后清理因本次删除失去全部成员的组（空组即删）；并级联删除所有以被移除节点为端点的边；
   - 节点存在但与 `expected` 不相等 → `canvas.field_conflict`（ctx 记录 `id`）。
   - 级联删除不要求客户端显式删边；并发新增到该节点的边随节点删除一并清理，不阻塞删除。

3.5 **`replace_edge`**：边不存在 → `canvas.object_missing`；当前边与目标 `edge` 相等 → 已满足；当前边与 `expected` 相等 → 原位替换；否则 → `canvas.field_conflict`（ctx 记录 `id`）。

3.6 **`remove_edge`**：边不存在 → 已满足；当前边与 `expected` 相等 → 删除；否则 → `canvas.field_conflict`（ctx 记录 `id`）。

3.7 同一批内允许先 `remove_node` 再 `create_node` 同 id（后者追加到末尾）；也允许 `create_node` 后 `patch_node` 同 id。操作顺序决定结果。删除节点后再对其 `patch_node` 因节点不存在报 `object_missing`。

### 4. 文档校验与批内约束

4.1 全部操作应用后，最终文档必须通过 `@leosa/shared/canvas-document` 的 `isValidCanvasDocument`；不通过 → 422 `canvas.invalid_operation` 整批回滚。

4.2 批内约束：`create_edge` / `replace_edge` 的端点必须存在于应用后的节点集合；节点 / 边 id 唯一；`set_field` 白名单与值校验（422）。不保留「`remove_node` 后不得有端点残留边」的约束（3.4 级联后恒满足，存量悬空边不阻断写入）。

4.3 已满足（no-op）的操作仍参与最终不变量检查（例如重复 `create_edge` 对象相同，但端点节点已被同批删除 → 最终校验拒绝）。

### 5. 事务内校验顺序、回执与错误码

5.1 校验 / 写入顺序：项目写临界区 → 租约校验 → 数据库事务 → 锁项目行（不存在返回 null / 404 语义同现行）→ 查询 `mutationId` 回执 → 同摘要直接返回回执 `revision`、不同摘要 `canvas.mutation_id_reused` → 按顺序应用 operations → `isValidCanvasDocument` →
   - 实际内容变化：同事务写 `canvasData`、`revision + 1`、摘要列（`deriveCanvasSummary`）、引用账本 diff、回执；
   - 无实际内容变化：不写项目行、不写摘要 / 账本，只创建回执（登记当前 `revision`）。

5.2 回执：`(projectId, mutationId)` 唯一，保存 `{ payloadDigest, revision, createdAt }`；`payloadDigest` 为 `{ operations }` 规范 JSON 的 SHA-256。行锁使同项目同 `mutationId` 的并发请求串行，后到者在锁释放后命中回执；唯一约束仅作为数据库完整性兜底，不设「P2002 后重读」业务分支。回执 7 天 TTL / 清理 / 删除项目级联不变。

5.3 错误码：新增 `canvas.field_conflict`（HTTP 409，ctx 含 `{ revision, id?, path?, field? }`，不回显字段值 / 提示词）；删除 `canvas.project_revision_conflict` 及其错误类、路由映射、客户端原因集合与文案。其余：`canvas.editor_lease_lost` 409、`canvas.mutation_id_reused` 409、`canvas.object_missing` 409、`canvas.object_conflict` 409、`canvas.invalid_operation` 422。请求信封 / schema 错误为 422 `common.invalid_request`。

5.4 超过 7 天回执被清理后重放：仍按逐操作收敛判定；已满足的操作成功，基线不匹配且目标不同的操作返回 `field_conflict` / `object_conflict`；无旧全局冲突原因。

5.5 真实 `field_conflict` / `object_conflict` / `object_missing` / `mutation_id_reused` / `invalid_operation`：客户端保留本地记录与文档，停止自动提交，按现有恢复流程处理（会话开始重放时 `restore`；会话内 `refresh`）；恢复本地修改时以握手快照为基线重新 diff（生成新 `mutationId` 与新的 `before` / `expected`）。

### 6. 客户端协议变化

6.1 请求构造：批次 `{ mutationId, lease, operations }`；待同步批次本地记录 `{ version: 2, mutationId, operations, snapshot, createdAt }`（移除 `baseRevision`；协议版本缺失的旧记录按无效 pending 处理）。旧版本本地记录中的 `pending` 因形状不符按现行校验规则视为无效 `pending`（保留本地 `document` 按当前基线重新 diff），不实现迁移 / 兼容解析。

6.2 响应处理：校验 `revision` 为正整数、`mutationId` 回显一致；不要求 `revision > baseRevision`。
   - 第一次成功且 `revision > baselineRevision`：以 `pending.snapshot` 更新已确认基线文档与版本（沿用现行）；
   - `revision <= baselineRevision`：按旧回执处理（保留现行规则：本地文档已等于当前基线 → 清除 pending / 记录；本地文档等于该批 snapshot → 采纳服务端基线并清除；本地有额外修改 → 恢复流程），不得回退基线或用旧快照覆盖更新的服务端内容；
   - 无实际变化批次（服务端 no-op，`revision` 可能等于 `baselineRevision`）在正常单写者顺序下其 `pending.snapshot` 已等于服务端当前文档；若与基线文档相同则清除 pending / 记录，若有额外本地编辑则继续下一轮 diff。实现必须用文档比较决定，不凭 revision 相等误判 stale。

6.3 本地文档应用：`applyCanvasOperations(baseline, operations)` 用于生成 `pending.snapshot`，与服务器共用同一收敛语义；客户端生成的 diff 在自身基线上一定走「基线匹配」分支（不会触发 conflict），`remove_node` 级联删除与服务器一致。

## 技术影响

- 单一应用语义继续只存在于 `shared/canvas-operations.ts`，服务端与客户端共用；不得在服务端另写一套收敛实现。
- `applyCanvasOperations(document, operations)` 返回值包含 `{ document, changed }`（或等价结果对象），不改变调用方模板的输入克隆责任；内部需跟踪每个操作是否实际写入以决定 revision 是否递增。
- `server/schemas/canvas.ts`：`before` 省略与 `null` 必须可区分；条目严格对象，拒绝未知字段；`expected` 至少为普通对象（字段内容由纯函数按规范 JSON 比较）。
- 行锁 SQL 放在 `server/crud/canvas.ts` 的事务内读取原语；服务层不直接写 Prisma 查询。移除 `updateProjectRowTx` 依赖旧 revision 做内容 CAS 的分支与调用方重读逻辑；元数据写继续使用原有条件更新或按实际需要调整，但不递增 revision。
- 摘要 / 账本只在内容实际变化时计算；无变化时跳过 `extractHashCountsFromCanvas` 与摘要派生，减少写放大。
- 客户端 `splitCanvasOperations` 仍按 500 条与 9 MiB 序列化预算拆分；`before` / `expected` 增大单条体积由字节预算自动处理，不改常量。单条超限走既有 413 超限分流。
- 测试：shared 纯函数、schema、服务端真实 PostgreSQL 集成（行锁 / 无变化 / 租约优先 / 回执）、客户端 diff / 保存器 / 本地记录 / 恢复流程、架构边界与既有保存回归。

## 异常与边界

- 并发第三值：`canvas.field_conflict`，整批回滚；不覆盖、不静默丢失。
- 并发删除后迟到 `patch_node` / `replace_edge`：`object_missing`；迟到 `remove_node` / `remove_edge`：幂等成功；迟到 `create_*` 同内容幂等、异内容 `object_conflict`。
- 删除节点时并发新增了关联边：节点删除级联清理该边，不报冲突；该边的写入方若随后重试其 `create_edge`，因端点已不存在最终校验拒绝或对象冲突，属于真实失败，由写入方处理。
- 同一批重复创建同 id：第一次创建生效后第二次若内容相同 → no-op；不同 → `object_conflict`。重复删除同 id：第二次不存在 → no-op。
- 全部操作 no-op：事务只写回执；并发同 `mutationId` 由行锁串行，回执唯一约束兜底。
- 7 天回执过期后重放：能收敛的操作成功；真正第三值 / 不同对象才冲突。
- 请求体 / 单条操作超限：沿用 413 分流。
- `remove_node.expected` / `replace_edge.expected` 来自已确认基线清洗后的规范化对象；若客户端快照未规范化导致字段顺序差异，规范 JSON 比较不受影响；值不同则冲突，必须在生成 diff 前与基线使用同一清洗 / 规范化（现行链路已保证）。

## 验收标准

1. shared 单测：`patch_node` 目标已满足（即使 `before` 不匹配）no-op、基线匹配写入、第三值 `field_conflict`；`unset` 缺失 no-op、匹配删除、第三值 / 错误 `before` 冲突；`create_node` / `create_edge` 相同对象 no-op、不同对象 `object_conflict`；`remove_node` 缺失 no-op、expected 匹配删除并级联清理所有关联边、expected 不匹配冲突；`replace_edge` 目标相等 no-op、expected 匹配替换、缺失 `object_missing`；`remove_edge` 缺失 no-op、匹配删除、否则冲突；`set_field` no-op / 写入 / 冲突、`agentModel` 缺失与 null 等价；`before` 省略 vs `null`；路径重复 / 祖先重叠拒绝；`changed` 标记与实际内容变化一致。
2. 服务端集成（真实 PostgreSQL）：锁行后应用；无 `baseRevision` 请求成功；基线匹配 / 目标已满足均可成功；全部 no-op 时项目行内容、revision、摘要、账本不变但回执写入并返回当前 revision；实际变化时 revision + 1；第三值返回 409 `canvas.field_conflict` 且全批回滚（内容 / revision / 摘要 / 账本 / 回执均不变）；租约失效优先 `editor_lease_lost`；同 `mutationId` 同摘要重放返回原 revision、不同摘要 `mutation_id_reused`；多连接并发写同项目由行锁串行且不产生丢失 / 错误 revision；7 天过期回执重放。
3. 客户端：diff 输出完整 `before` / `expected`（缺失、null、数组、对象增删、级联删除不生成关联 `remove_edge`）；基线应用结果与服务器一致；分批后逐批成功；SaveManager 请求体与本地记录无 `baseRevision`；`canvas.field_conflict` 进入恢复流程，`canvas.project_revision_conflict` 及 `CanvasRevisionConflictError` 全仓无残留；旧形状 pending 记录按无效 pending 处理且保留本地文档。
4. 既有保存、回执、账本、摘要、恢复流程、上传 / 生成回填回归通过；`npm run check:spec-links`、typecheck、相关 lint、相关滚动 / 生成测试通过。
5. 浏览器走查：模拟落后客户端但操作目标已满足可成功且不误报版本冲突；构造真正基线不匹配且第三值冲突进入恢复流程；刷新后本地记录重放、离线重试不重复写 / 不递增 revision；无 `baseRevision` 的旧本地 pending 记录场景本地文档仍可恢复保存。

## 已确认事项

以下 3 项于 2026-12-29 随用户回复「确认方案」确认（均按本文推荐方案）：

1. **删除全局 `baseRevision` 与 `canvas.project_revision_conflict` / `CanvasRevisionConflictError`**：采用逐操作基线 + 目标值收敛；无实际内容变化的批次不递增 revision、只写回执。实现时同步修订 [canvas-save-operations-sync.md](canvas-save-operations-sync.md) 与客户端本地记录 shape。
2. **`remove_node` 无条件级联删除关联边**：删除节点语义包含其全部连线；客户端 diff 不再为被删节点生成关联 `remove_edge`，并同步修订现有「不得残留端点边」规则与测试。
3. **真实冲突不自动合并 / rebase**：保持单写者与画布级租约，真实 `field_conflict` 交用户恢复 / 放弃；该边界不在本 Spec 扩展。

## 当前状态

- 2026-12-29 用户确认方案（状态「已确认」），按确认版本完成实现，代码在工作区、**尚未提交**（按规则提交前保持「已确认」，提交并验收后再改「已实现」）：
  - 共享契约：`shared/canvas-operations.ts` 新操作形状、`canvasJsonEqual`、`applyCanvasOperations` 目标值收敛与 `changed` 结果、`field_conflict` detail、`remove_node` 级联 / `create_*` 幂等 / `set_field` 收敛；移除请求 `baseRevision`；`server/utils/canvas-operations.ts` 摘要只覆盖 `{ operations }`。
  - 服务端：`server/schemas/canvas.ts` 严格新形状；`server/crud/canvas.ts` 新增 `lockProjectRowForContentWriteTx`（`FOR UPDATE`），`updateProjectRowTx` 移除历史 revision CAS；`server/services/canvas/project-write.ts` 重写为租约校验 → 行锁 → 回执 → 应用 → 校验 → 实际变化才写内容 / revision+1 / 摘要 / 账本 → 写回执（no-op 只写回执），新增 `CanvasFieldConflictError`，移除 `CanvasRevisionConflictError` / P2002 重读分支；路由 / 错误码 / i18n 删除 `project_revision_conflict`、增加 `field_conflict`。
  - 客户端：`save-journal.ts` 待同步批次移除 `baseRevision`；`canvas-operations.ts` diff 输出 `before` / `expected`，删除节点不生成关联 `remove_edge`；`save-manager.ts` 请求 / 校验 / 响应按新协议，拒绝原因集合更新，`applyCanvasOperations` 返回解构。
  - 测试更新：`server/__tests__/utils/canvas-operations.test.ts`、`schemas/canvas.test.ts`、`services/canvas/project-write.test.ts` + 真实 PostgreSQL 集成（含并发行锁）、路由测试、`app-json-limits.test.ts`；web 持久化 4 文件（diff / save-manager / journal / concurrency）全部通过。typecheck 通过；定向服务端测试与集成测试通过。全量回归与浏览器走查按收口时执行。
  - 2026-12-29 复审修复：补齐待同步批次 `version: 2` 字段与本地记录校验（缺少版本号的旧 pending 按无效处理，不重放旧批次，保留本地文档重新 diff），与规则 6.1 对齐；删除服务端未被调用的 `findCanvasMutationReceipt` 死代码；客户端保存器继续拒绝旧形状 pending。
  - 已同步修订 [canvas-save-operations-sync.md](canvas-save-operations-sync.md) 规则 3–6 / 7 相关形状、[canvas-file-ref-ledger-coverage.md](canvas-file-ref-ledger-coverage.md)、[canvas-save-status.md](canvas-save-status.md) 的交叉引用。
  - 2026-12-30 复审修复：共享 `applyCanvasOperations` 应用前补齐顶层默认字段（修复新建项目 `{}` 首次 `set_field` 假冲突）、`changed` 改为最终文档比较（同批抵消不递增 revision）；`SaveManager` 校验响应 `mutationId` 回显、同版本 no-op 且本地有额外编辑时清除 pending 继续下一轮 diff（不再误入恢复提示）；删除客户端重复 `jsonValueEqual` 改用 shared `canvasJsonEqual`，服务端复用 `CanvasApplyResult`，清理死字段 / 过时校验与注释；补充共享与服务端回归测试。
  - 2026-12-30 预览走查（既有 77 节点画布 `mw8q2s4crl1nxe`，拦截 `PATCH /api/canvas/projects/{id}/operations` 与本地记录写入避免修改数据）：右键「创建副本」触发保存请求体含 `mutationId` / `lease` / `operations`（`create_node` 目标对象），Ctrl+Z 触发 `remove_node` 携带 `expected` 基线；请求节点对象不含选中 / 实测等运行态字段；保存状态「已保存」，本地保存记录确认后删除，刷新后恢复服务端 77 节点且无重复 / 缺失。浏览器未逐项复现冲突恢复 / 离线重放 / 旧 pending 记录场景（由服务端与持久化自动化测试覆盖）。按用户 2026-12-30 指示状态改为已实现（代码仍在工作区未提交）。
  - 2026-12-30 根因改造：新增共享规范文档唯一实现 `canonicalizeCanvasDocumentValue` / `canonicalizeCanvasDocument`（运行态键与上传瞬态剥离、未解决上传占位与关联边移除、空组清理、组先于成员排序、按连接能力裁剪边、顶层默认字段补齐、viewport 仅保留 x/y/zoom）；前端握手、本地记录解析、保存器规范化、document store 归一化与服务端项目写入 / 新建项目统一接入，删除 web 侧重复的规范化与 JSON 比较实现；节点类型常量与输入 / 输出能力谓词下沉 `shared/canvas-document.ts`，web 常量与节点注册表委托共享口径；同步共享 / 服务端测试期望。
  - 2026-12-30 复审根因修复：服务端写入在应用 operations 前保留原始存储文档缺失顶层键集合（应用输入先删除原始缺失键再交由共享 apply 补齐并记录 missingTopFields），修复历史 `{}` 文档 `set_field` 省略 before 误判冲突；应用结果再次共享规范化后落库并按规范 JSON 比较 changed；共享规范化新增剥离 `style.transition` 动画瞬态；`canonicalizeCanvasDocumentValue` 对非法 viewport 回落默认（校验入口仍拒绝非法文档）；补充服务端历史空文档 / 运行态字段落库与共享规范化回归测试。
  - 2026-12-30 二次复审修复：服务端 `changed` 改为原始存储文档与规范化结果比较，与引用账本 diff 共用同一基线（规范化清理也计入实际变化并落库）；`applyInput` 保留原始缺失顶层键供 before 省略语义；补充历史空文档 / 非规范存储回归测试。 2026-12-30 复审根因修复：规范化跟踪全部被移除节点（上传占位与空组）并清理关联边；组节点无输入 / 输出连接能力，规范化删除组自身及无效成员归属的 `parentId`；同批 `set_field` 实际写入后消费缺失键标记，阻止后续省略 `before` 覆盖；`set_field.viewport` 拒绝 `x/y/zoom` 之外的键；同步修正服务端 CRUD Spec 的 revision CAS 旧描述。
  - 2026-12-30 三次复审根因修复：`remove_node` 与文档容器语义对齐（删组连带成员、删除导致成员清空的组一并移除、级联清理全部被移除节点的关联边），避免服务端规范化校验因残留成员 `parentId` / 空组拒绝整批操作或分批删除失败；客户端与共享默认值统一取自 `CANVAS_DOCUMENT_DEFAULTS`。
  - 2026-12-30 四次复审根因修复：`splitCanvasOperations` 增加最小依赖聚类（只链接新建组与首个成员挂入、空组移除与最后一个成员解绑 / 删除及传递依赖，使用并查集合并），避免中间批次出现空组 / 悬空 `parentId` 被服务端规范化校验拒绝，同时不把大组全部成员操作聚成超过协议上限的批次；`remove_node` 空组清理延迟到批末且限定为本次删除影响到的组，同批显式删组仍校验 `expected`、后续新建成员可重新填满该组，也不误删同批新建的空组；客户端 diff 节点删除改为成员先于组，保证并发编辑冲突按成员与组 `expected` 检出。
