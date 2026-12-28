# Canvas Save Operations Sync（画布保存操作同步与本地记录）

状态：已实现

决策记录：2026-12-28 依据用户讨论结论「按照参考项目（影策 open-ai-canvas）的方向，只是不做多人编辑的保存」起草。调查方式为只读代码与既有 Spec；本文取代现行整快照保存协议与「不新增本地 journal」的非目标，提出本地记录（本地先写）、operations 增量写入、`mutationId` 幂等回执三类机制，保留单编辑器（画布级租约）与「所有写入经前端 store」的单写者前提。2026-12-28 用户回复「好的，有问题就全部根因修复，然后实施吧，我确认方案」，确认本文方案与已确认事项 1–4（均采用推荐 A），状态由待确认改为已确认并开始实现。

## 目标

1. 已进入本地记录的画布改动不因刷新、关闭标签页、崩溃、断网、登录失效、编辑权被抢占或内部导航而丢失；下次进入画布时自动恢复并同步到服务端。
2. 保存协议由「整份画布快照 PUT」改为「相对已确认基线的 operations 增量 PATCH」，并以 `mutationId` + 事务内回执实现幂等重放：响应丢失、重试、刷新后重放同一请求不会重复应用，也不再被误判为编辑权失效。
3. 不再把页面卸载时的 `keepalive` 网络请求当作兜底：移除 64KB 请求体依赖与卸载增量回落，本地持久化（IndexedDB）成为「不丢」的根。
4. 保持单编辑器模型：编辑权仍由现有 SSE 握手与画布级租约令牌裁决；不引入同账号多窗口并发编辑所需的节点级租约、客户端合并与实时协作。
5. 保持既有撤销/重做、拖动预览、时间线自动写回、引用账本与保存状态指示器的产品语义不变，只替换其下的保存管线。

## 范围

- 画布内容保存协议：新增 `PATCH /api/canvas/projects/:id/operations`（operations 应用、`mutationId` 回执、错误原因拆分）；下线 `PUT` 的 `canvasData` 分支与旧卸载增量 `PATCH`。
- 客户端保存管线：以已确认基线生成 operations diff、分批（≤500 条且不超请求体上限）、写前落盘本地记录、回执确认、退避重试。
- 本地记录（IndexedDB）与会话开始时的重放/恢复流程；不可重放拒绝的恢复提示。
- 保存相位在 `CanvasSavePhase` 枚举不变前提下的语义适配；新增恢复提示与 i18n 文案。
- 服务端 `canvas_mutation_receipts` 表、周期清理、项目删除联动；引用账本与项目摘要列沿用现有事务内计算，入口改为 operations 写入。
- 受影响 Spec 条款的同步修订与测试。

## 非目标

1. **不做同账号多窗口/多设备并发编辑**：不引入 WebSocket 实时通知、在线设备 presence、节点/字段级编辑租约、客户端自动合并或文字字符级合并；不做跨账号协同编辑（参考项目的同步合同同样不提供跨账号协同）。
2. **不引入服务端画布写入方**：服务端执行 Agent、服务端生成终态回写等都不在本期。所有画布写入经前端 store 是本方案的前提；若将来引入服务端写入方，须另立 Spec 并重新评估合并与冲突收敛。
3. **不提供离线打开**：不新增本地文档缓存首屏/断网打开能力；页面打开仍须经 SSE 握手取得服务端快照。本地记录只覆盖已打开会话产生的未确认改动。
4. 不提供版本历史、手动重试按钮、加载云端版、覆盖云端、另存副本等用户入口。
5. 不改变撤销/重做历史语义、拖动预览不保存语义、时间线自动写回与生成护栏语义、媒体上传与生成任务绑定语义。
6. 不改变 SSE 握手与编辑权租约（`server/services/canvas/editor-lease.ts`）的签发、抢占、驱逐机制；不改变项目元数据写（改名、封面）契约。
7. 不改变 `createProject` 与 `deleteProject` 的既有契约（项目删除时追加回执清理，见规则 5.5）。

## 与现有 Spec 的关系

本文是画布保存协议、本地记录、operations 同步、错误分流与恢复流程的单一权威。下列既有条款被本文取代或修订（实现时同步更新原文，未列出的条款继续有效）：

- [canvas-save-status.md](canvas-save-status.md)
  - 非目标 1「不实现本地 journal / outbox、离线编辑副本、关闭后重放」被本文取代（规则 7 引入本地记录）。
  - 「范围 → 不改动」与「技术影响 → SaveManager」中关于保存协议（请求形状、`baseRevision`、keepalive 64KB 与增量回落）与 409 处理的描述由本文规则 1–6 取代；`runProjectWrite` 串行写通道、revision 单调推进与三档防抖保持不变。
  - 规则 4「状态转换」中的 409 行、以及所属「异常与边界」表中的 keepalive / 409 / 内部路由切换结论，按本文规则 6「错误原因拆分」与规则 7「本地记录、重放与恢复」执行。
  - 规则 13「卸载提示与 flush 的关系」中关于 `flushOnUnload` keepalive 的描述被本文规则 11 取代（不再存在卸载网络请求）。
  - 规则 12「卸载提示条件」由本文规则 11.4 与 [canvas-save-status.md](canvas-save-status.md) 修订为按本地记录覆盖状态判断：仅在本地记录未安全覆盖当前改动（写入失败 / IndexedDB 不可用 / 最新编辑尚未落盘）或存在编辑器草稿时提示。
  - 规则 1–3、5–11、14–18（单一状态源、相位枚举、归属过滤、状态通知、显示矩阵、防闪烁、离线/过期、项目切换、通知分工、「已保存」语义边界、视觉、窄视口、i18n）继续有效；规则 19「分层与公共 API」的分层与无环约束继续有效，其中「`saveManager` 只新增只读方法与观察字段」仅限该 Spec 当时的增量，本文新增的保存管线入口按本文规则 12 约束。
- [canvas-autosave-history-semantics.md](canvas-autosave-history-semantics.md)
  - 非目标 2「不新增本地 journal、outbox、离线编辑副本或关闭后重放；服务端仍是内容唯一真相源」被本文取代：引入本地记录；服务端仍是**已确认内容**的唯一权威。
  - 非目标 3「不改变现有保存协议、baseRevision、租约、写互斥、增量保存、keepalive 或 401/409/SSE 处置」被本文取代。
  - 规则 1「内容与历史是两条独立生命周期」、规则 2「保存意图与历史动作一一对应，但不保存历史本身」、规则 3「画布撤销/重做与自动保存」、规则 4「时间线自动写回、草稿历史与画布历史的边界」继续有效。
- [canvas-file-ref-ledger-coverage.md](canvas-file-ref-ledger-coverage.md)
  - 「范围」中「画布内容保存（`updateProject` / `updateProjectDelta`）的引用提取与账本 diff」的实现入口改为 operations 写入（规则 4.4 复用同一提取器与账本 diff）；规则 1（账本字段清单）至规则 5 的字段清单、计数粒度、排除字段与 diff 语义不变。
- [web-module-contracts.md](../web/web-module-contracts.md)
  - 规则 1「项目写互斥与项目 API 拆分」中 `saveProjectRaw` / `saveProjectDeltaRaw`（含 keepalive 语义）的传输契约由本文取代（改为 operations 传输函数）；`runProjectWrite` 互斥语义保持不变。
  - 规则 2「画布文档与保存的静态分层」继续有效：保存管线的本地记录与 diff 模块归 `features/canvas/persistence/`，依赖方向仍为 `save-manager → canvas-document-store` 与 `save-intent`。
  - 规则 3「`adoptProject` 拆分」的握手采纳顺序不变；本地记录的读取、重放与恢复在采纳完成之后由保存器处理（本文规则 7）。
- [canvas-root-decomposition.md](canvas-root-decomposition.md) 规则 16「写通道与采纳顺序」所引用的保存传输名称随上述同步更新，其余不变。
- [canvas-undo-redo-integrity.md](canvas-undo-redo-integrity.md)、[canvas-drag-preview-session.md](canvas-drag-preview-session.md)（规则 6.2 拖动期不 markDirty）不受影响。

## 已确认事实（2026-12-28 只读调查）

1. **客户端保存现状**：`web/src/features/canvas/persistence/save-manager.ts` 是保存唯一入口。正常保存发送整份画布快照 `PUT`（`saveProjectRaw`）；仅卸载阶段 `keepalive` 请求体超过 64KB（`KEEPALIVE_BODY_LIMIT`）时改发增量 `PATCH`（`createCanvasDataDelta` / `saveProjectDeltaRaw`）。不变量 3 明确「未落库的改动只存在于内存（dirty），不写入任何本地持久化副本」。三档保存意图为 `debounced` 2000ms / `immediate` 100ms / `undo` 500ms，`MAX_SAVE_WAIT=10000ms`。
2. **客户端失败处理现状**：保存失败（5xx / 网络）置回 `dirty` 后按固定 `SAVE_DELAY=2000ms` 无限重试；`409` 一律 `markExpired()`（`dirty=false`，过期弹窗引导刷新）；`401` 保留 `dirty` 并置 `authBlocked`；`flushAndWait` 失败或超时只记录日志并返回 void。`canvas-save-status.md`「异常与边界」已把内部路由切换记为已知丢数据窗口。
3. **服务端保存现状**：`server/http/routes/canvas.ts` 提供 `PUT /api/canvas/projects/:id`（带 `canvasData` 时强制 `baseRevision + lease`）与 `PATCH /api/canvas/projects/:id`（旧卸载增量）。`server/services/canvas/project-write.ts` 的 `withContentWriteTx` 在项目写临界区内先校验租约（`isCurrentLease`），再在事务内要求 `row.revision === baseRevision`；`CanvasRevisionConflictError` 与 `CanvasLeaseLostError` 都被路由映射为同一个 `canvas.project_revision_conflict`（409）。内容写入、`revision + 1`、摘要列（`nodeCount` / `thumbnailSrc`）与引用账本 diff 在同一事务内完成。
4. **会话与租约现状**：`GET /api/canvas/projects/:id/events` 在 `withProjectGate` 临界区内原子执行「轮换租约 + 读取权威快照」，下发 `handshake { project, lease }`；全新 `sid` 抢占并广播 `evict`，已见 `sid` 回归不抢占。客户端采纳顺序（`web/src/features/canvas/session/session-events.ts`）为：载荷校验 → 摘要 upsert → `restoreFromProject` → `setBaselineFromCurrent` → `setCanvasLease`；`expired` 后保存全部停用。
5. **单写者前提成立**：全仓检索确认 `canvasData` 只由 `server/http/routes/canvas.ts` 的 `updateProject` / `updateProjectDelta` 写入，没有其他服务端写入方；所有画布修改都经前端 store 再走保存器。
6. **请求体上限**：`server/http/app.ts` 对 `/api/canvas/*` 施加 10 MiB JSON 请求体上限；`nginx.conf` 全局 `client_max_body_size 16m`。
7. **工程基础**：`web` 已依赖 `idb`（`web/src/lib/idb-cache.ts` 用 `openDB` 建缓存库，其「写入失败吞掉」骨架不适用于恢复数据源）；错误码统一登记在 `server/core/errors/codes.ts`，对应 `web/src/lib/i18n/zh-CN.json` / `en-US.json` 的 `error.*` 文案；服务启动组装在 `server/bootstrap.ts`（已有周期任务先例 `startStorageGc`）。
8. **现有规范约束**：`canvas-save-status.md` 非目标 1、`canvas-autosave-history-semantics.md` 非目标 2/3 明确不引入本地 journal、不改保存协议；`web-module-contracts.md` 规则 1 固定了 `saveProjectRaw` / `saveProjectDeltaRaw` 名称；`canvas-file-ref-ledger-coverage.md`「范围」以 `updateProject` / `updateProjectDelta` 为入口。
9. **Agent 工具写入现状（已核实缺口）**：画布 Agent 的工具由前端 `web/src/features/canvas/agent/tools/executors.ts` 直接调用同一文档 store 的动作（`addNodes` / `updateNodeData` / `removeNodes` / `removeEdges` 等自带保存意图）。其中 `connect_nodes` 只调用 `setEdges`（不发送保存意图），`create_node` 因同一同步流程先调用 `addNodes` 已触发保存；`arrange_canvas` 经 `applyTidyLayout` 在落位完成时 `markDirtyImmediate`；`move_node` 手动 `markDirtyImmediate`；`set_viewport` 预期经 React Flow 视口回调 `syncLiveViewport` 触发（未在浏览器验证）。因此仅调用 `connect_nodes` 的 Agent 回合不会触发保存，需按规则 2.7 修复。

## 术语

- **已确认基线（confirmed baseline）**：客户端最近一次收到服务端成功回执（或握手快照）对应的画布文档，是下一批 operations diff 的比较起点。
- **本地记录（local record）**：IndexedDB 中按账号 + 项目保存的一份记录：本地文档 `document`、当前未确认批次 `pending`（可为空）、写入时间 `updatedAt`（7 天有效期判定）。
- **待同步批次（pending batch）**：已写入本地记录、尚未收到服务端成功回执的一个请求：`{ mutationId, baseRevision, operations, snapshot, createdAt }`，其中 `snapshot` 是「已确认基线 + operations」所得的文档，用于确认后推进基线；`createdAt` 用于 7 天有效期判定。
- **服务端基线**：本次会话 SSE 握手快照或回执确认后的服务端文档。

## 已确认事项

以下 4 项于 2026-12-28 由用户确认方案时按推荐 A 裁定：

1. **viewport 继续远端保存**：`viewport` 仍作为 `canvasData` 顶层字段经 `set_field` 写入 operations；仅平移/缩放沿用既有 `syncLiveViewport` → `debounced` 保存语义，跨设备恢复视口的行为不变。
2. **卸载提示随本地记录覆盖状态调整**（2026-12-28 后续优化更新）：`beforeunload` 仅当存在离开后确实可能丢失的改动时提示——`transientUnsaved` 编辑器草稿，或当前内存 `document` / `pending` 未被最近一次成功落盘 / 读取的本地记录覆盖（写入失败、IndexedDB 不可用、最新编辑尚未落盘）；本地记录已安全覆盖当前改动时不提示，刷新/关闭后由本地记录恢复并自动重放 / 补存。
3. **基线校验强度**：只保留 `baseRevision` 全局 CAS（`row.revision === baseRevision`，内容写 `updateProjectRowTx` 的 where 同时附带读取时 revision 作数据库层 CAS）+ 对象存在性/存在冲突校验；不引入字段级 `before` 基线（单写者前提下足够）。
4. **回执保留期与本地记录有效期**：服务端回执保留 7 天后周期清理；超过 7 天的本地记录（`updatedAt`）或待同步批次（`pending.createdAt`）不再自动恢复 / 重放，按规则 7.4 进入恢复提示。

## 业务规则

### 1. 唯一内容写接口与单写者前提

1. 画布内容的唯一服务端写接口为 `PATCH /api/canvas/projects/:id/operations`（下称 operations 接口）。请求与响应契约见规则 3。
2. `PUT /api/canvas/projects/:id` 只再接受项目元数据（`name`、`coverKey`）；携带 `canvasData` 的请求返回 422 `common.invalid_request`。旧卸载增量路径（`canvasDeltaSchema`、`applyCanvasDelta`、`saveProjectDeltaRaw`、旧 `PATCH` 路由）与整快照内容保存路径整体删除，不保留兼容层；旧 `updateProjectDelta` 与 `createCanvasDataDelta` 一并删除。
3. 所有画布内容写入仍经前端画布文档 store 与 SaveManager；服务端没有其他 `canvasData` 写入方。该单写者前提是本方案不做客户端合并、字段级编辑租约与实时协作的原因；引入服务端写入方必须另立 Spec（非目标 2）。
4. 编辑权仍由 SSE 握手与画布级租约令牌裁决：operations 写入必须在项目写临界区（`withProjectGate`）内校验租约（`isCurrentLease`），失效返回 409 `canvas.editor_lease_lost`；不新增节点/字段级租约。
5. 元数据写（改名、封面）语义不变：不递增 revision、不携带 `baseRevision` / `lease`、不产生 operations；`runProjectWrite` 继续串行化同页的项目写请求（元数据写与 operations 写共用同一串行通道）。

### 2. operations 生成（客户端 diff）

1. 保存器以「已确认基线文档」与「当前待保存快照」比较生成 operations。待保存快照沿用现有清洗规则（剔除 React Flow 运行时字段、连线 `style` / `markerEnd`、未解决上传占位节点及其悬空连线等）：未解决上传占位指带瞬时 `data.upload`（上传中或失败）且没有有效 `src` 的节点，不进入快照且其连线一并剔除；保留节点上的 `data.upload`（`blob:` 预览 URL、进度版本、失败上下文）属于会话运行时状态，保存与加载归一化时一律整体剥离，不得进入快照、本地记录或服务端文档。清理剔除的内容不产生 operations。比较与提交均按 JSON 值语义：对象键序无关、数组有序、`undefined` 与缺失键等价（快照在比较前按 JSON 序列化语义规范化，丢弃 `undefined` 值与函数）；值域内不得出现非有限数。
2. 差异按对象生成，不提交整批画布快照：
   - **节点**：基线不存在的节点 → `create_node`；存在的节点按叶子字段比较，有差异 → `patch_node`（对象逐层下钻比较；数组与非对象按叶子整值替换，不进入数组内部；仅重排数组元素属于叶子整值变化，按整数组替换提交）；基线存在而当前不存在的节点 → `remove_node`。
   - **边**：基线不存在 → `create_edge`；对象有任何差异 → `replace_edge`；基线存在而当前不存在 → `remove_edge`。
   - **顶层字段**（白名单 `viewport`、`minimapVisible`、`snapEnabled`、`agentModel`）：值变化 → `set_field`。
   - 无变化的字段不产生操作；一次 diff 中同一对象至多一个节点/边操作。
3. 一次 diff 内同一节点/边的 `patch_node` 条目覆盖该对象全部叶子差异；客户端在生成时保证最终文档满足服务端约束：`create_edge` 的端点存在于应用后的节点集合、`remove_node` 的节点不被任何残留边引用（客户端删除节点时同时生成受影响的 `remove_edge`；服务端不自动级联）。操作输出顺序固定为「节点新增/修改 → 连线新增/替换 → 连线删除 → 节点删除 → 顶层字段」，使分批后的任意批次前缀本身满足服务端对象约束（先有节点再有连线、先删连线再删节点）。
4. 视口变化在移动期间沿用现有 `syncLiveViewport` → `debounced` 意图；视口移动结束（React Flow `onMoveEnd` 且本次确实发生过视口变化）、文本节点退出编辑（本次编辑确实产生过内容更新）、生成面板提示词结束交互（失焦 / 面板隐藏 / 提交生成，且本次编辑会话确有输入）、时间线合法提交（含检查器 / 就地文本输入失焦或 Enter 提交、离散编辑与内部撤销重做，且草稿确有变化）与 Director 全屏编辑器关闭写回（确有场景状态写回）额外触发一次 `immediate`（100ms）保存意图，使停止交互后尽快落库；连续移动 / 输入期间仍由 `debounced`（2s）与 `MAX_SAVE_WAIT`（10s）兜底。生成面板提示词连续输入走 `debounced`；模型 / 参数 / 视频模式 / 参考排序等离散设置与引用增删/序号变化触发的提示词程序化同步仍走 `immediate`；提示词编辑保留 `skipHistory`（不进入画布撤销栈）。`viewport` 仍进入远端 `set_field`（已确认事项 1）。
5. 撤销/重做恢复出的文档仍经同一 diff 路径保存，不保存历史本身；拖动预览、时间线草稿不进入保存的既有规则不变。
6. 空 diff：当前待保存快照与已确认基线没有任何 operations 差异时（例如只有选中态、面板开关等不进入快照的字段变化，或清洗后与基线一致），不发送请求、不写 `pending`；若本地记录存在且 `document` 与已确认基线一致则删除记录，相位为 `saved`。
7. Agent 工具写入：服务端下发的画布 Agent 工具经前端执行器写入同一份画布文档 store，与用户编辑走同一保存意图、diff、本地记录与 operations 链路，不另设通道。每个工具轮次只要有任一工具产生画布变更（`mutated`），即触发一次 `immediate` 保存意图（无论工具内部是否已触发）：自动执行类工具在**执行完成后立即触发**，需用户确认的删除/整理类工具在**确认并执行完成后立即触发**；不等待等待确认窗口或后续流式续轮结束，避免等待期间停止 / 异常中断丢失保存意图。由此修复既有缺口：`connect_nodes` 只调用 `setEdges`、未发保存意图，单独调用时不会触发保存。Agent 回合合并为一次撤销的既有历史语义不变。

### 3. 请求合同与分批

1. 请求：`PATCH /api/canvas/projects/:id/operations`，请求体：

   ```json
   {
     "mutationId": "客户端生成的一次请求身份",
     "baseRevision": 12,
     "lease": 42,
     "operations": [
       { "type": "patch_node", "id": "node-1",
         "set": [{ "path": ["data", "prompt"], "value": "新的提示词" }],
         "unset": [["data", "taskBinding"]] }
     ]
   }
   ```

   - `mutationId`：非空字符串，长度 8–128，客户端为每个批次生成一次（如 `crypto.randomUUID()`）；重试、重放必须复用同一个值。
   - `baseRevision`：正整数，必填，等于生成该批次时的已确认 revision。
   - `lease`：正整数，必填，当前会话 SSE 握手签发的编辑权租约令牌（重放时使用当前会话租约；租约令牌不参与 `payloadDigest`）。
   - `operations`：数组，长度 1–500。
   - 请求体沿用 `/api/canvas/*` 既有 10 MiB 上限（`server/http/app.ts`）。
2. 分批：一次保存的 operations 超过 500 条，或序列化后请求体将超过 10 MiB 上限（留余量）时，客户端按原顺序拆成多个批次；批次之间串行提交——前一批确认后才发送下一批，并以下一批的 `baseRevision = 上一批响应 revision`、新的 `mutationId` 发送。若单条 operation 自身就使请求体超过 10 MiB 上限，该请求按 `common.body_too_large` 失败，按规则 6.2 的超限分流处理（不自动拆分单条操作、不进入恢复循环）。
3. 成功响应：统一成功信封 `{ code: 200, data: { revision, mutationId }, msg }`（`ok()`）。`revision` 为该批提交后的项目版本（幂等重放时为首次提交的结果版本）；`data` 不包含 `canvasData` 正文与 `operations`。
4. 每批确认后，客户端以响应 `revision` 更新本地版本，并把该批的 `snapshot` 设为新的已确认基线（不是当前本地文档——确认期间的新编辑进入下一轮 diff）。响应 `revision` 必须大于该批 `baseRevision`（否则按协议异常处理：保留批次与本地记录，按可重试失败退避）；仅当响应 `revision` 大于当前已确认 revision 时才推进基线与内容。握手已给出更新版本时（如基线 rev 10），重放旧批次命中的较早回执（如 rev 8）不得把已确认内容与版本回退，也不得用旧本地快照覆盖服务端更新的内容：本地文档已与当前基线一致时直接清除 `pending` 与记录；本地文档等于该批 `snapshot` 时直接采纳服务端基线并清除记录；本地文档有额外修改时保留该批 `pending`（供下次进入再次命中旧回执并提示）并进入规则 7.4 的恢复流程，由用户选择恢复或放弃。

### 4. 操作语义与服务端应用

1. 操作类型（JSON 对象，未知 `type` 或多余字段按 422 拒绝）：

   | type | 字段 | 语义 |
   | --- | --- | --- |
   | `create_node` | `node` | 追加到 `nodes` 末尾；`node` 必须为 JSON 对象且 `id` 为非空字符串，当前节点集合中不存在同 id；最终文档须满足规则 4.3 文档最小结构 |
   | `patch_node` | `id`、`set?`、`unset?`（至少一个非空） | 节点必须存在；`set` 为 `[{ path: string[], value }]` 列表，沿 `path` 下钻，中间层缺失时逐级创建普通对象，末段赋值为 `value`（可为 `null`，按 JSON 原样保存）；`unset` 为 `string[][]` 列表，删除末段键（路径不存在视为无操作）；`path` 不得为空数组或含非字符串/空字符串段；中间层不是普通对象时按 422 `canvas.invalid_operation` 拒绝（不得穿过数组）；末段的旧值可为任意 JSON 值（set 直接覆盖，unset 删除）；`set` 与 `unset` 不能同时为空（`canvas.invalid_operation`） |
   | `remove_node` | `id` | 节点必须存在；不自动删除关联边；应用后不得存在以该节点为端点的边 |
   | `create_edge` | `edge` | 追加到 `edges` 末尾；`edge` 必须为 JSON 对象且 `id`、`source`、`target` 为非空字符串、当前边集合中不存在同 id；最终文档须满足规则 4.3 文档最小结构，端点校验见规则 4.3 |
   | `replace_edge` | `id`、`edge` | 边必须存在；`edge.id` 必须等于 `id`；整对象原位替换 |
   | `remove_edge` | `id` | 边必须存在；从 `edges` 移除 |
   | `set_field` | `field`、`value` | `field` 仅限 `viewport`（`{x,y,zoom}` 均为有限数且 `zoom > 0`）、`minimapVisible`（boolean）、`snapEnabled`（boolean）、`agentModel`（string 或 `null` 清空）；其他字段 422 |

   `create_node` / `create_edge` 追加到数组末尾；`patch_node` 与 `replace_edge` 原位修改；`remove_*` 原位删除；数组顺序是文档的一部分。
2. 一批 operations 在同一数据库事务内按数组顺序应用到当前 `canvasData`（缺失的 `nodes` / `edges` 视为空数组；白名单以外的存量顶层字段原样保留，不校验、不修改）。任何一条失败（对象缺失 `canvas.object_missing`、对象已存在 `canvas.object_conflict`、非法操作/字段值/路径 `canvas.invalid_operation`）整批回滚：不写内容、不递增 revision、不写回执、不更新账本。
3. 应用后的校验：
   - 最终文档必须通过 `@leosa/shared/canvas-document` 的 `isValidCanvasDocument`（客户端握手 / 本地记录解析与服务端写入共用同一信任边界）：节点 `id` / `type` 非空字符串、`position.x` / `position.y` 有限数、`data` 为对象、`parentId` 为字符串或缺省、节点 id 唯一；边 `id` / `source` / `target` 非空字符串且 id 唯一；`viewport` 为有限 `x` / `y` 且 `zoom > 0`；`minimapVisible` / `snapEnabled` 为布尔；`agentModel` 为字符串、`null` 或缺省。不满足（含 `create_node` 初始形状非法、`patch_node` 把节点字段改为非法形状）按 422 `canvas.invalid_operation` 拒绝整批，保证写入的任何文档都能被前端加载。
   - 批内对象约束（只约束本批引入或改变的约束，不对存量悬空边等语义做全量重校验）：`create_edge` 的 `source`、`target` 必须存在于应用后的节点 id 集合；`remove_node` / `replace_edge` / `remove_edge` 的目标存在性；`replace_edge` 的 id 一致性；`remove_node` 后不得存在引用该节点的残留边（本批未一并移除则整批拒绝）；`set_field` 的值与字段白名单（规则 4.1）。
4. 校验通过后在同一事务内：写 `canvasData`、`revision + 1`、派生摘要列（`deriveCanvasSummary`，`nodeCount` / `thumbnailSrc`）、按现有 `extractHashCountsFromCanvas` / `hashCountsEqual` 比较新旧文件引用计数并调用 `replaceSourceFileRefsTx` 更新账本（字段清单与语义按 [canvas-file-ref-ledger-coverage.md](canvas-file-ref-ledger-coverage.md) 规则 1–5，不在此复制）、写入回执（规则 5）。

### 5. `mutationId` 幂等回执

1. 新表 `canvas_mutation_receipts`（Prisma 模型 + 迁移）按 `(projectId, mutationId)` 唯一，保存：`projectId`、`mutationId`、`payloadDigest`、`revision`、`createdAt`。`payloadDigest` 取请求 `{ baseRevision, operations }` 规范化 JSON 的 SHA-256（对象键递归按字典序排序、数组保序、无多余空白；只要求同一请求内容得到同一摘要）；回执不保存 `canvasData` 正文、`operations` 正文或用户提示词内容。
2. 回执与画布内容、`revision + 1`、摘要列、引用账本在**同一事务**内创建；事务失败不留下可重放回执。
3. 校验顺序（均在项目写临界区内）：租约校验 → 事务内查询回执 →
   - 同 `(projectId, mutationId)` 且 `payloadDigest` 相同：直接返回首次提交的成功结果（首次提交的 `revision` 与 `mutationId`），不重复应用、不递增 revision、不报错；
   - 同 `(projectId, mutationId)` 但 `payloadDigest` 不同：409 `canvas.mutation_id_reused`；
   - 无回执：`row.revision === baseRevision` 才应用（规则 4）；不等则 409 `canvas.project_revision_conflict`（ctx 带当前 `revision`）。
4. 相同 `mutationId` 的并发请求由 `(projectId, mutationId)` 唯一约束兜底：唯一冲突后重读回执按规则 5.3 判定，不重复应用。
5. 回执保留 7 天，由服务端周期任务（随服务启动注册，分批删除，单次上限例如 1000 行）清理；超过 7 天的重复请求不再命中回执，按规则 5.3 的 revision 冲突处理。删除项目时在同一事务内删除该项目的全部回执。

### 6. 错误原因拆分与客户端分流

1. 错误码在 `server/core/errors/codes.ts` 登记并补齐 `zh-CN` / `en-US` 文案：

   | 原因 | HTTP | 含义 |
   | --- | --- | --- |
   | `canvas.editor_lease_lost` | 409 | 租约令牌不再有效（被其他页面实例抢占 / 握手轮换）；ctx 可带 `revision`；**取代**旧实现里与版本冲突共用的 `canvas.project_revision_conflict` |
   | `canvas.project_revision_conflict` | 409 | `baseRevision` 与当前 revision 不一致，且非回执重放；ctx 带 `revision` |
   | `canvas.mutation_id_reused` | 409 | 同 `mutationId` 不同请求内容 |
   | `canvas.object_missing` | 409 | `patch_node` / `replace_edge` / `remove_node` / `remove_edge` 目标不存在 |
   | `canvas.object_conflict` | 409 | `create_node` / `create_edge` 的 id 已存在 |
   | `canvas.invalid_operation` | 422 | 操作结构、路径、字段值非法，或应用后校验失败（含悬空边） |

   请求信封校验（`mutationId` 长度 / `baseRevision` / `lease` / `operations` 数组与 1–500 条上限 / 未知顶层字段）失败属请求契约错误，返回 422 `common.invalid_request`；`canvas.invalid_operation` 只表示逐条操作的结构 / 路径 / 字段值非法或应用后校验失败。客户端按响应错误码字段（`error`，即本文所称的机器可读原因）分流，不解析 `msg`。
2. 客户端分流：
   - `canvas.editor_lease_lost`，或 SSE `evict` / 握手令牌轮换 → 既有 `expired` 态（过期弹窗，唯一出口刷新）；本地记录保留，刷新后按规则 7.3 重放。
   - `canvas.project_revision_conflict` / `canvas.object_missing` / `canvas.object_conflict` / `canvas.mutation_id_reused` / `canvas.invalid_operation` → **不进入 `expired`**；保留本地记录与本地文档，停止该页后续自动提交，按规则 7.4 处理。
   - `common.body_too_large`（413 语义的请求体超限）→ 无法通过重试解决，停止自动提交、保留本地记录（清掉 `pending`、保留本地文档）并告知用户（不进入恢复循环弹窗）；新的编辑解除暂停并按当前文档重新 diff。
  - 请求发出前的门控：批次在写前落盘本地记录之后、真正发出前再次校验「仍属当前会话代际、未过期、未离线、未被 401 暂停、仍持有派发时的同一租约令牌」；不满足时不发请求，保留待同步批次，由会话仍存活时按退避重排或由 `online` / 新编辑 / 握手解除阻塞后继续。
  - 408 / 429 → 不进入恢复提示；保留批次按规则 9.1 退避重试（429 优先遵守 `Retry-After`，上限 30s）。
  - 除 408 / 429 外其余未列出的 4xx 明确拒绝 → 同样不自动重试（规则 9.2），按非租约类拒绝进入规则 7.4 的恢复流程。
   - 401 → 既有 `blocked`（保留本地记录，清除阻塞后不自动派发；由下一次编辑 / `flushOnHide` / `flushAndWait` 重放同一待同步批次）。若 401 走全局登录失效流程并触发账号会话切换，SaveManager 按规则 7 账号边界先以旧账号落盘当前文档并在旧会话内收尾；跳转登录页后重新进入画布由新会话按规则 7.3 恢复 / 重放。
   - 5xx / 网络错误 / 超时 → 保留记录，按规则 9 退避重试。

### 7. 本地记录、重放与恢复

1. **存储**：
   - IndexedDB（复用 `web` 既有 `idb` 依赖），独立数据库/对象 store；记录按当前登录账号（`userId`）+ `projectId` 隔离。不得复用 `web/src/lib/idb-cache.ts` 的「写入失败吞掉」骨架：本地记录是恢复数据源，写入/删除结果必须如实反馈给调用方。
   - 每条记录：`{ userId, projectId, document, pending, updatedAt }`。`document` 为最近本地画布文档（结构同保存快照的清洗后 `CanvasData`）；`pending` 为当前唯一未确认批次 `{ mutationId, baseRevision, operations, snapshot, createdAt }` 或 `null`（同一时刻至多一个在途批次）；记录整体一次 `put` 原子落盘。读写通过串行队列执行，状态在队列任务执行时即时读取，后写覆盖前写且总是最新。
   - 只有当前持有编辑权租约的页面可以写本地记录与重放；`expired` 后停止本地记录写入与网络提交（既有「过期后本地改动不保留」语义不变，记录中已有内容留待刷新后处理）。
2. **写入时机**：
   - `document`：任何保存意图（`debounced` / `immediate` / `undo`）后节流写入（窗口 ≤500ms），并在 `visibilitychange(hidden)` / `pagehide` 时尝试 flush 本地记录（只写 IndexedDB，不发网络请求）。
   - `pending`（write-ahead）：每批发送**前**先写入 `pending` 与该时刻的 `document` 并落盘成功，再发 HTTP 请求。发送失败、超时、冲突、刷新重试都不改写该批内容与 `mutationId`。
   - 回执确认后：清除 `pending`，已确认基线推进为 `pending.snapshot`（遵循规则 3.4：仅当回执版本领先当前基线）；`pending` 为空且 `document` 与已确认基线一致时删除记录；仍有差异（确认期间的新编辑或本地文档已前进）时保留记录并继续下一轮 diff。
   - 写入统一走一个本地记录同步入口（无 pending 且与基线一致 → 删除，否则写入最新 document 与 pending）；过期 / 本地记录检查中 / 读取失败降级 / 恢复待决策 / 未持有租约 / 未登录时不写。进入恢复提示前先按当前内存文档与 pending 快照落盘一次（过期记录进入恢复流程除外，保留原记录内容与时间戳），随后恢复待决策期间（含提示被关闭后）冻结记录写入：保留触发恢复提示时的内容，不被卸载 / `flush` / 新编辑覆盖，确保下次进入仍按原记录提示。
   - 切换项目 / 重置会话（`resetForProjectSwitch`）前：把旧项目离开时的状态同步入队——有尚未落盘的本地文档或在途批次则写入，干净时删除记录（即使内存已干净也入队，避免排队中的旧写入因代际递增被跳过而留下残留记录；离线、节流窗口内切走不丢），随后再递增代际清理内存状态。
   - 读取 / 写入 / 删除通过同一串行队列执行。写入 / 删除失败（IndexedDB 不可用、配额不足）：不阻断在线保存（照常发 operations 与重试），保持既有内存 dirty 行为；只记日志，不新增保存相位。
   - 读取失败（IndexedDB 不可用、打开超时、读取异常）：与「无记录」严格区分——无法判断是否存在未同步改动，本页停用本地记录读写（不写入、不删除，避免用服务端快照覆盖已有待同步记录），以握手快照为基线照常在线保存；只记日志，不新增保存相位；下一次新会话重新尝试读取。IndexedDB 打开带超时（3s）且失败不永久缓存，超时后迟到的连接直接关闭；已打开连接被浏览器关闭（terminated）或阻塞其他标签页升级（blocking）时丢弃缓存连接，后续读写重新打开；仅清理当前连接，旧连接迟到的回调不得清掉新连接缓存。
3. **会话开始时的重放**（SSE 握手采纳完成之后）：
   - 读取当前账号 + 项目的本地记录（经本地记录串行队列）。不存在 → 现状（以握手快照为基线，`saved`）。记录 `updatedAt` 或 `pending.createdAt` 距当前超过 7 天（与回执保留期一致，已确认事项 4）→ 不自动恢复 / 重放；若没有有效 `pending` 且本地文档与已确认基线一致（无可恢复差异），直接删除记录并保持 `saved`，否则按规则 7.4 进入恢复流程。检查期间若已被驱逐（`expired`）→ 保留记录、停止写入，等刷新后的新会话处理。
   - 记录校验（本地记录与握手快照共用同一文档解析 / 校验信任边界）：`document` 无法通过校验 → 视为损坏记录，警告并删除记录，按服务端快照继续；`pending` 形状非法（`mutationId` 长度 8–128、`baseRevision` 正整数、`createdAt` 有限数、`operations` 为 1–500 条含字符串 `type` 的对象、`snapshot` 可通过文档校验）→ 警告并按无 `pending` 处理（保留本地 `document`，按当前基线重新 diff 保存）；`document` 合法但归一化落位失败同样按损坏记录处理。
   - 存在 → 页面会话在本地记录检查（恢复本地文档或进入恢复提示）完成前停在加载门、不暴露画布（`useCanvasSession` 等待保存器 `waitForHydration` 完成才进入 `ready`；会话在检查挂起期间进入终态（missing / error / 过期 / 401）时，检查迟到完成不得把状态改为 `ready`）；检查期间不发布 `saved` 相位。加载门只等待读取与本地决策（恢复文档 / 设置状态 / 打开恢复提示），不等待本地记录写入或删除完成（异步执行）；以握手快照为本会话的已确认基线，以记录的 `document` 作为当前画布文档（替代握手恢复的服务端快照内容；撤销历史保持清空，整份文档替换时同步清空旧文档节点的编辑态宿主），然后：
     1. `pending` 非空：用原 `mutationId`、`baseRevision`、`operations` 携带当前会话租约重发该批（先于任何新 diff；本地阶段完成后加载门即放行，网络重放不阻塞页面就绪）。
     2. 成功（含同 ID 幂等回执）→ 清除 `pending`；回执版本领先当前基线时基线推进到 `pending.snapshot` 与响应 `revision`；命中不领先当前基线的较早回执时按规则 3.4 处理（本地无额外修改则采纳服务端基线并清除记录，否则进入恢复流程）。
     3. `canvas.editor_lease_lost` → 进入 `expired`，停止重放。
     4. 其他明确拒绝（规则 6.2 所列非租约、非超限原因）→ 停止自动重放，保留记录与本地文档，进入规则 7.4 恢复流程。
     5. 网络失败 / 超时 / 5xx → 停止自动重放，保留记录与本地文档，按规则 9 退避重试原请求（不换 `mutationId`）。
   - `pending` 处理完成（或本来就为空）后：若本地 `document` 与已确认基线存在差异（最后一个批次之后的编辑或未派发的改动），按正常保存流程生成新的 diff 批次提交；否则删除记录并进入 `saved`。
   - 本地记录检查完成前发生的驱逐：保留记录、不恢复不重放、停止写入。
4. **不可重放拒绝的恢复流程**：
   - 会话开始重放被拒（规则 7.3 第 4 步）：画面上保持本地 `document`，弹出恢复提示（`expired` 过期弹窗之外的新弹窗/对话框），两个动作：
     - **恢复本地修改**：以本次握手快照为基线，把本地 `document` 与该基线重新 diff 生成新的批次（全新 `mutationId`，`baseRevision = 握手 revision`），先用新批次替换 `pending` 落盘（write-ahead）再提交，成功后回到正常流程。再次被拒时重新显示同一 `restore` 提示（不降级为刷新提示），不自动循环。
     - **放弃本地修改**：删除本地记录，以服务端快照替换当前画布文档（撤销历史清空、节点编辑态宿主清空），回到正常保存。
   - 会话内正常提交收到非租约类拒绝：保留记录与本地文档，停止自动提交，提示刷新页面；刷新后由规则 7.3 / 7.4 处理（不自动丢记录）。
   - 恢复提示可关闭但不算作出选择：本地记录与本地文档保留、不自动提交、本地记录冻结（规则 7.2），下次进入该画布时再次按规则 7.3 处理并提示。关闭后保存状态指示器显示「处理未保存修改」入口，可重新打开同一恢复提示（不改变冻结记录与不自动提交语义）。
5. 握手终态为项目不存在 / 无权访问（404 `missing`）时：清除该项目本地记录。若当前画布正是该项目，同时立即结束本页保存会话（清定时器、递增代际、清空派发状态），使已排队的节流 / 卸载本地记录写入全部失效，避免删除之后又写回该项目的记录；删除写入在队列中位于已排队写入之后。删除项目由现有流程完成，服务端同事务删除回执（规则 5.5）。
6. 账号退出 / 切换：不读写、不重放、不删除其他账号的记录（只按当前账号 scope 读写）。SaveManager 在建立基线时捕获 `ownerUserId`；账号会话切换（含 401 触发的全局登出）时，先按 `ownerUserId` 将当前 `document` / `pending` 快照写入旧账号本地记录，再结束旧会话（中止在途保存、清定时器、递增代际、清基线 / pending / 恢复态并清旧项目租约），避免新账号继承旧画布状态、写旧项目记录或继续重试；未建立基线的登录 / 登出不触碰保存状态。
7. 同一浏览器同账号多标签页：只有持有租约的页面写本地记录；新的页面握手抢占后读取同一本地记录并重放旧页未确认的批次（视为同账号顺序接管，不是并发编辑）；被抢占的旧页进入 `expired` 并停止写入。

### 8. 保存相位与界面

1. `CanvasSavePhase` 枚举与显示矩阵、防闪烁规则继续按 [canvas-save-status.md](canvas-save-status.md) 规则 2「相位枚举与推导」、规则 5–8、规则 15–17：
   - `saving`：存在在途批次、待发送批次或待重放批次；
   - `unsaved`：存在本地尚未确认的差异（`document` ≠ 已确认基线）或待重试批次且不在途；
   - `saved`：仅当 `pending` 为空且本地文档与已确认基线一致（服务端已确认当前文档）；
   - `blocked` / `offline` / `expired` 语义按 [canvas-save-status.md](canvas-save-status.md) 规则 2「相位枚举与推导」不变；本文规则 6.2 只约束错误原因如何进入这些相位。
2. 「已保存」语义边界不变：只表示当前画布文档快照已写入服务端，不表示媒体上传完成、生成任务结束或文件引用全部就绪。
3. 恢复提示（规则 7.4）与 `expired` 过期弹窗是两个不同语义的提示，不得复用过期弹窗；`expired` 的唯一出口仍是刷新。
4. 新增恢复提示及相关文案的 i18n 键，`zh-CN.json` 与 `en-US.json` 同时提供；既有 `canvas.save.*` 键保持不变。
5. `flushAndWait` 契约保持不变（等待当前保存收敛并有截止时间，失败/超时不阻塞调用方）；它不再是防丢手段（本地记录才是）。进入等待循环前先经本地记录同步入口写入最新本地文档（离线 / 登录失效 / 冲突 / 超限暂停时同样落盘，且同样有截止时间保护）；内部导航（返回列表 / 新建 / 删除前）的 `await flushCanvasSave()` 继续保留。
6. 通知与徽标分工继续按 [canvas-save-status.md](canvas-save-status.md) 规则 14「通知与徽标分工」：5xx 重试不发通知、由 `unsaved` 常驻表达；恢复提示是用户必须决策的事件，单独弹窗。

### 9. 重试与退避

1. 可重试失败（网络错误、超时、408、429、5xx）：保持当前批次（同一 `mutationId`、同一请求体）在本地记录中，按指数退避重试：2s、4s、8s、16s、30s 上限（带抖动）；成功、`online` 事件、显式 flush、新会话开始时重置退避。408 按普通退避重试；429 若携带有效 `Retry-After`（秒数或 HTTP 日期）则等待至少该值（上限 30s），否则按普通退避。单次保存请求 30s 超时中止（`AbortController`），超时按可重试失败处理；项目切换 / 过期时中止在途请求（服务端可能已提交，重放由同 `mutationId` 回执保证幂等）。共用写通道的项目元数据写请求同样必须有界超时，避免挂起请求阻塞画布保存（见 [web-module-contracts.md](../web/web-module-contracts.md) 规则 1「项目写互斥与项目 API 拆分」）。取代现行固定 2s 无限重试。
2. 服务端明确拒绝（除 408 / 429 外的其他 4xx，含各 409 原因与 422）不自动重试，按规则 6.2 分流。
3. 新编辑不修改正在重试或已入 `pending` 的批次内容；该批确认后新差异进入下一轮 diff。
4. `online` 事件立即触发待同步批次的发送（提前结束退避等待）。

### 10. 保存意图、防抖与历史（不变部分）

1. 三档保存意图与延迟（`debounced` 2000ms、`immediate` 100ms、`undo` 500ms）与 `MAX_SAVE_WAIT=10000ms` 保持不变；批次生成仍在既有防抖到点之后。视口移动结束、文本退出编辑、生成面板提示词结束交互、时间线合法提交与 Director 关闭写回在确实发生实际编辑时额外触发 `immediate`（规则 2.4），连续交互期间仍以 `debounced` 与 `MAX_SAVE_WAIT` 为准。
2. `project-restored` 语义保持：真正切换项目清空上一项目未派发的内存编辑与基线（本地记录已落盘，不随切换删除）；同项目恢复保留 `expired`。
3. 拖动预览、时间线草稿不进入保存的既有边界不变（[canvas-autosave-history-semantics.md](canvas-autosave-history-semantics.md) 规则 5）。
4. 节点写入入口显式携带保存意图：`canvas-document-store` 的 `updateNodeData` 与 `updateNodeVisual` 接受 `saveIntent: "debounced" | "immediate"`（默认 `debounced`），一次节点写入只发出一次对应保存意图；`updateNodeVisual` 不再接受独立 `immediate` 布尔参数，position 合并写分支同样按 `saveIntent` 单次发出意图。规则 2.4 的停止交互立即写回由写入口直接声明 `saveIntent: "immediate"`，不得先发 `debounced` 再由调用方补发 `immediate`；`markDirtyImmediate()` 仅保留给无直接节点写入的交互收尾（视口移动结束、文本退出编辑、提示词 flush）、派生 / 异步 / 批量写入聚合以及 `setNodes` / `applySelection` 等整体写回路径。

### 11. 页面生命周期（替代 keepalive）

1. 不再使用 `fetch(..., { keepalive: true })`；删除 `KEEPALIVE_BODY_LIMIT`、`KeepaliveBodyTooLargeError`、卸载 `keepalive` 网络请求与卸载增量回落（`createCanvasDataDelta` / `saveProjectDeltaRaw`）。
2. `visibilitychange(hidden)`：先 flush 本地记录，再经普通请求触发一次保存（页面存活，不设 keepalive）。
3. `pagehide` / `beforeunload`：只尝试 flush 本地记录到 IndexedDB，不发网络请求。
4. `beforeunload` 离开确认按本地记录覆盖状态判断：`transientUnsaved` 或本地记录未成功覆盖当前内存 `document` / `pending`（写入失败 / IndexedDB 不可用 / 最新编辑尚未落盘）时提示；当前改动已被最近一次成功落盘或 hydration 恢复的本地记录覆盖时不提示（刷新后可恢复并自动重放 / 补存）。判定仍先于 `flushOnUnload`。

### 12. 不变量与分层

1. 依赖方向保持 `save-manager → canvas-document-store` 与 `save-intent`；本地记录与 diff 模块位于 `features/canvas/persistence/` 内，不导入 React、不导入其他 feature；文档 store 保持叶子地位（不导入保存器）。
2. `features/canvas/index.ts` 公共出口不新增导出（无外部消费方）；`canvas-store` 仅作为 React 适配层转发。
3. 服务端分层继续遵守 [server-crud-service-boundary.md](../platform/server-crud-service-boundary.md) 的既有约束：路由负责解析、校验与错误码映射；`services/canvas/project-write` 负责租约、事务、回执、版本与账本编排；operations 应用与摘要为纯函数模块（不读库、不写库）。
4. 操作类型、字段白名单与上限常量（`500` / `mutationId` 长度等）在 `shared/` 定义并同时服务前端 diff 与服务端校验（新增 `shared/canvas-operations.ts` 与对应 `@leosa/shared/canvas-operations` 导出），避免前后端各写一份常量。

## 技术影响

### 前端（`web/src/features/canvas/`）

- `persistence/save-manager.ts`：重写保存管线——diff 生成、批次队列、`mutationId`、本地记录读写、退避重试、错误分流、握手后的记录重放与恢复、相位适配；删除 keepalive / 增量 / 固定 2s 重试 / 409 一刀切 `expired` 逻辑。
- 新增 `persistence/save-journal.ts`：IndexedDB 记录读写、flush、清理与按账号/项目查询；写入失败结果向上返回。
- 新增 operations 类型与 diff 纯函数（如 `persistence/canvas-operations.ts`，类型/常量来自 `@leosa/shared/canvas-operations`）。
- `persistence/project-transport.ts`：以 `saveProjectOperationsRaw` 替换 `saveProjectRaw` / `saveProjectDeltaRaw`（保留 `apiRaw` 的未授权跳过语义）。
- `session/session-events.ts`：握手采纳后触发保存器的本地记录检查/重放，记录处理完成前不发布 `saved`；`session/use-canvas-session.ts` 配合会话状态门。
- `stores/canvas-document-store.ts`：新增从本地记录恢复文档的命令（保持叶子定位与「不导入保存器」约束）。
- 新增恢复提示组件（例如 `root/CanvasSaveRecoveryDialog.tsx`，由 `CanvasRoot` 挂载）与 i18n 键；`root/CanvasSaveStatusIndicator.tsx` 不新增相位。
- 删除 `CanvasDataDelta` 类型、`createCanvasDataDelta` 等旧协议产物与相关测试。
- `agent/hooks/use-canvas-agent-stream.ts`（或执行器收口）：工具轮次有 `mutated` 时触发一次 `markDirtyImmediate`（规则 2.7），补齐 `connect_nodes` 等「只写 store 未发保存意图」的路径。
- 测试：重写/扩展 `web/src/__tests__/features/canvas/persistence/save-manager*.test.ts`，新增 journal、diff、重放与恢复用例（IndexedDB 以 stub 或内存实现替身，沿用现有测试对 `indexedDB` 的处理方式）；`session` 测试补握手后的记录恢复 wiring。

### 服务端（`server/`、`shared/`、`prisma/`）

- `server/http/routes/canvas.ts`：新增 `PATCH /api/canvas/projects/:id/operations`；`PUT` 拒绝 `canvasData`；删除旧 `PATCH` 增量路由；错误映射按原因拆分（`editor_lease_lost` 与 `project_revision_conflict` 分开）。
- `server/schemas/canvas.ts`：新增 operations 请求 zod schema（1–500 条、`mutationId` 长度、各操作结构）；删除 `canvasDeltaSchema`；`canvasUpdateSchema` 移除 `canvasData` / `baseRevision` / `lease`。
- 新增 `server/utils/canvas-operations.ts`：请求摘要 `canvasOperationsDigest`（对 `{ baseRevision, operations }` 规范化 JSON 取 SHA-256）；`applyCanvasOperations(document, operations)` 纯函数位于 `shared/canvas-operations.ts`（失败抛出带 `reason` 的 `CanvasOperationRejectedError` 供路由映射），规范化 JSON 位于 `shared/canonical-json.ts`。
- `server/services/canvas/project-write.ts`：新增 operations 写用例（临界区租约校验 → 事务内回执/版本校验 → 应用 → 写行/摘要/账本/回执 → 返回 `revision`）；删除 `updateProject` 的 `canvasData` 分支与 `updateProjectDelta`；新增对象缺失/存在冲突/无效操作/回执复用错误类型。
- `prisma/schema.prisma` 新增 `CanvasMutationReceipt` 与迁移（唯一索引 `(projectId, mutationId)`）；`deleteProject` 事务内删除回执。
- `server/core/errors/codes.ts` 登记规则 6 的新错误码；`web/src/lib/i18n/zh-CN.json` 与 `en-US.json` 补 `error.canvas.*` 文案。
- `server/bootstrap.ts`：注册回执清理周期任务（例如每小时分批删除创建超过 7 天的回执，单次 1000 行）。
- 测试：`server/__tests__/http/routes/canvas.test.ts`、`server/__tests__/services/canvas/project-write.test.ts`、`server/__tests__/schemas/canvas.test.ts`、新增 `server/__tests__/utils/canvas-operations.test.ts`；删除 `server/__tests__/utils/canvas-delta.test.ts`。
- `shared/canvas-operations.ts` 与 `shared/package.json` 的导出项（操作类型、字段白名单、上限常量）。

### 文档与 Spec 同步

- 实现时按「与现有 Spec 的关系」修订 `canvas-save-status.md`、`canvas-autosave-history-semantics.md`、`canvas-file-ref-ledger-coverage.md`、`web-module-contracts.md`、`canvas-root-decomposition.md` 的对应条款；`specs/README.md` 已加入本文条目。
- `web/src/features/canvas/persistence/save-manager.ts` 头部注释中的不变量（「服务端是唯一真相源 / 不写入任何本地持久化副本」）随实现更新为本文规则。

## 异常与边界

| 场景 | 语义 |
| --- | --- |
| 请求在途时刷新 / 关闭标签页 / 崩溃 | `pagehide` / `visibilitychange(hidden)` 尝试 flush 本地记录；记录已落盘则下次进入重放同一批次。边界：崩溃发生在本地记录节流窗口（≤500ms）内时，窗口内的最后编辑可能未落盘（已知边界，与参考实现同量级） |
| 保存响应丢失后重试 / 刷新 | 同 `mutationId` 重放命中回执，返回首次结果，不重复应用、revision 不变 |
| 5xx / 断网 / 超时 | 保留记录，按 2/4/8/16/30s±抖动退避重试同一批次；`online` 立即重试；相位 `unsaved` / `offline` |
| 408 / 429 | 保留记录按退避重试同一批次；429 遵守 `Retry-After`（上限 30s）；不进入恢复提示 / 过期 |
| 401 | `blocked`；本地记录保留；重新登录或同租约握手清除阻塞后不自动派发，由下一次编辑 / `flushOnHide` / `flushAndWait` 重放同一待同步批次 |
| 409 `canvas.editor_lease_lost` / SSE `evict` | `expired` 过期弹窗（唯一出口刷新）；本地记录保留，刷新后进入规则 7.3 重放 |
| 409 `canvas.project_revision_conflict` / `object_missing` / `object_conflict` / `mutation_id_reused` / 422 `invalid_operation` | 不进入 `expired`；保留记录与本地文档，停止自动提交，进入规则 7.4 恢复流程 |
| 恢复提示出现时用户离开页面（或关闭提示后继续编辑 / 卸载） | 记录冻结、保持触发提示时的原始内容；下次进入画布按规则 7.3 再走一遍并在被拒时再次提示 |
| 本地记录写入失败（IndexedDB 不可用 / 配额不足） | 不阻断在线保存与重试；保持内存 dirty 与既有离开提示；只记日志，不新增相位 |
| 本地记录读取失败（会话开始 IndexedDB 不可用 / 打开超时 / 读取异常） | 本页停用本地记录读写（不覆盖已有记录），以握手快照为基线照常在线保存；只记日志，不新增相位；下一次新会话重新尝试读取 |
| 握手 404 清除记录时本页仍有待写记录 | 立即结束本页保存会话并递增代际，已排队的写入失效；队列中删除位于先前写入之后，项目记录不会复活 |
| 同账号第二个标签页打开 | 新页握手抢占 → 旧页 `expired` 且停止写记录；新页读取同账号同浏览器记录并重放旧页未确认批次（顺序接管）；旧页刷新后按新会话处理 |
| 项目被删除 / 无权访问（握手 404） | 清除该项目本地记录；页面走既有 `missing` 终态 |
| 账号退出 / 切换 | 只读写当前账号 scope 的记录；不重放、不删除其他账号记录；先按旧账号落盘旧会话当前文档 / pending 并结束旧会话（清定时器 / 基线 / 在途请求），新账号不继承旧状态 |
| 单条操作使请求体超过 10 MiB 上限 | 按 `common.body_too_large` 拒绝：停止自动提交、保留记录、告知用户（不循环恢复弹窗）；正常多操作变更由客户端按条数与字节预算提前拆批 |
| 带 `canvasData` 的旧 `PUT` | 422 `common.invalid_request`；旧 `PATCH` 增量路由不存在（404） |
| 批次内某条操作失败 | 整批回滚：无内容写入、revision 不变、无回执、账本不变 |
| 时间线等大数组字段变化 | diff 以叶子值整值替换该数组，可能产生较大的 `patch_node`；在单批 500 条与 10 MiB 上限内正常提交（更细粒度时间线路径不在本期） |
| 首次进入空画布 / 无本地记录 | 与现状一致：握手快照为基线，`saved` |
| 画布含历史遗留悬空边 | 服务端只校验本批引入/改变的约束（规则 4.3），不因存量数据阻断保存 |
| 回执超过 7 天被清理后的旧请求重放 | 不再命中回执 → 按 revision 冲突进入恢复流程 |
| Agent 回合只调用 `connect_nodes` 等当前未触发保存意图的路径 | 规则 2.7 要求工具轮次有 `mutated` 即触发一次 `immediate` 保存意图（修复既有缺口），随后按正常 diff/保存流程入库 |

## 验收标准

### 服务端（单元 / 路由测试）

1. operations 应用纯函数：`create_node` / `patch_node`（set 下钻、unset、null 值、路径穿数组拒绝、空 set+unset 拒绝、不得修改或删除节点 id）/ `remove_node` / `create_edge` / `replace_edge` / `remove_edge` / `set_field`（白名单与值校验）逐项通过；数组顺序、原位修改与追加语义正确；同批删后重建同一 id 时边引用不被误判。
2. 批内任一条失败（对象缺失、对象已存在、非法操作、悬空边）整批回滚：内容、revision、摘要列、账本、回执均不变，返回对应原因（`canvas.object_missing` / `canvas.object_conflict` / `canvas.invalid_operation`）。
3. 成功写入在同一事务内完成：`canvasData`、`revision + 1`、`nodeCount` / `thumbnailSrc`、引用账本、回执；注入写入失败时事务回滚且无回执。
4. 幂等：同 `mutationId` 同 `payloadDigest` 重放返回首次 `revision`、不重复应用、revision 不递增；同 `mutationId` 不同请求内容返回 409 `canvas.mutation_id_reused`。
5. 错误分流：无效租约 → 409 `canvas.editor_lease_lost`；新 `mutationId` + 旧 `baseRevision` → 409 `canvas.project_revision_conflict`（ctx 带当前 revision）；请求信封非法（`baseRevision` 缺失、`operations` 为空或超过 500、缺 `lease` 等）→ 422 `common.invalid_request`；未知操作类型 / 路径 / 字段值非法 → 422 `canvas.invalid_operation`。
6. `PUT` 携带 `canvasData` → 422；`PUT` 仅元数据（改名 / 封面）成功且不递增 revision；旧 `PATCH` 增量路由不存在。
7. 回执清理：创建超过 7 天的回执被清理任务按批删除；未超期回执保留；回执行不含 `canvasData` / `operations` 正文；删除项目删除该项目全部回执。
8. `/api/canvas/*` 10 MiB 上限对超限 operations 请求返回既有超限错误。

### 客户端（单元 / 组件测试）

9. diff：节点增删改、边增删改、顶层字段变化分别生成正确的 operations；无变化不生成；清洗剔除的运行时字段/未解决上传节点不产生操作；同一对象一次 diff 至多一个节点/边操作；空 diff 时不发请求、不写 `pending`。
10. 分批：超过 500 条或超字节上限时按原顺序拆批、串行发送，前一批确认后才发下一批；每批 `mutationId` 唯一、`baseRevision` 取自上一批响应；确认期间的新编辑进入下一轮 diff。
11. 本地记录：编辑后 ≤500ms 节流写入 `document`；发送前写入 `pending`（write-ahead）并先于请求落盘；回执确认后清除 `pending` 并推进基线；全部一致后删除记录；写入失败不阻断在线保存。
12. 会话开始重放：存在记录时以 `document` 为当前内容、先重放 `pending`（同 `mutationId`/`baseRevision`/`operations`），成功后同步剩余差异或进入 `saved`；不存在记录时行为与现状一致；记录处理完成前不发布 `saved`。
13. 响应丢失/刷新：已提交但响应丢失的批次重放命中回执后不重复应用，客户端正确推进 revision 与基线；断网编辑后关闭重开在恢复网络后成功提交。
14. 抢占：第二标签页握手后旧页 `expired` 且不再写本地记录/发请求；新页读取同账号同浏览器记录并重放；旧页刷新后不丢本地改动（以记录为准恢复）。
15. 401 `blocked` 保留记录；重新登录/同租约握手清除阻塞后不自动派发，下一次编辑 / `flushOnHide` / `flushAndWait` 重放同一待同步批次。
16. 非租约拒绝进入恢复提示：「恢复本地修改」以握手快照重新 diff 新 `mutationId` 提交成功；「放弃本地修改」删除记录并以服务端快照替换；再次被拒不自动循环；提示关闭后记录保留。
17. 退避：5xx/网络失败按 2/4/8/16/30s 调度的退避重试同 `mutationId` 同请求体；`online` 立即重试；成功/新会话重置。
18. 相位：存在 `pending` 或未确认差异为 `unsaved` / `saving`；全部确认且一致才 `saved`；`expired` / `blocked` / `offline` 语义不变；`canvas-save-status.md` 既有显示矩阵、防闪烁与相位测试保持通过。
19. 404 终态清除该项目记录；账号切换不读写其他账号记录。
20. Agent 工具写入：任一工具轮次有 `mutated` 即触发一次 `immediate` 保存意图；仅调用 `connect_nodes`（只 `setEdges`）也能生成边差异并保存；Agent 批量操作仍合并为一次撤销，不与用户编辑冲突。
21. 既有测试保持通过：撤销/重做、拖动预览、时间线自动写回、生成护栏、`CanvasRoot` 契约等不回归。

### 静态检查与命令（串行）

22. `npm run check:spec-links` 通过；`npm run typecheck`；`npm run lint`；相关 Vitest（根 `npm run test:server -- server/__tests__/...`、web 定向用例 `npm -w web run test -- ...`，单 worker 串行）；全量测试在阶段收口时执行。
23. 代码检索：`web/src` 与 `server` 中不再存在 `keepalive` 保存路径、`saveProjectRaw` / `saveProjectDeltaRaw` / `applyCanvasDelta` / `createCanvasDataDelta` 引用；`features/canvas/index.ts` 无新增导出。

### 手工走查（用户确认）

24. 快速连续编辑后立即刷新/关闭标签页重开：改动恢复并最终落库。
25. 断网编辑 → 关闭标签页 → 恢复网络重开：本地记录自动重放成功。
26. 两个标签页打开同一画布：旧页过期弹窗且刷新后改动可恢复（若新页未覆盖）；新页承接旧页未确认改动。
27. 恢复提示：模拟冲突后「恢复本地修改」与「放弃本地修改」两条路径的结果符合规则 7.4。

## 当前状态

- 状态：已实现（2026-12-28 用户确认方案与已确认事项 1–4；实现代码已提交为 `ce7ca8ed`、`7c017fcc`，全部验收标准通过，含用户授权在预览环境完成的验收 24–27 走查）。
- 实现内容（2026-12-28）：
  - 共享契约 `shared/canvas-operations.ts`（操作类型 / 白名单 / 上限 / 回执保留期 / `applyCanvasOperations` 纯函数 / `CanvasJsonValue`，前后端共用同一应用语义；`shared/canonical-json.ts` 承载稳定 canonical JSON；服务端 `server/utils/canvas-operations.ts` 只提供 SHA-256 摘要）。
  - 服务端：`PATCH /api/canvas/projects/:id/operations` 路由；`server/schemas/canvas.ts` operations 严格 schema（含必填 `lease`，规则 3.1 的请求体示例已同步补上 `lease`；信封与逐条操作分开校验，分别返回 `common.invalid_request` / `canvas.invalid_operation`）与元数据严格 schema；`project-write.applyCanvasProjectOperations`（临界区租约校验 → 事务内回执查询/回放（读取时校验 7 天 TTL）→ `baseRevision` 校验 → 克隆后应用 operations → 同事务写内容/revision/摘要列/账本/回执；内容写 `updateProjectRowTx` 在 UPDATE where 附带读取时 revision 做数据库层 CAS，空结果重读区分删除/冲突；唯一约束冲突 P2002 回滚后按已提交回执判定）；`CanvasMutationReceipt` 模型 + 迁移 `20261228120000_add-canvas-mutation-receipts`（`ON DELETE CASCADE`）；回执清理任务 `receipt-cleanup.ts`（每小时分批删除 >7 天，`bootstrap.ts` 注册）；新错误码与 `zh-CN` / `en-US` 文案；删除 `canvas-delta` 工具、旧 `PATCH` 增量路由、`updateProjectDelta`。
  - 前端：`persistence/canvas-operations.ts`（diff：JSON 值语义、叶子路径 `set`/`unset`、固定顺序「节点新增修改→连线新增替换→连线删除→节点删除→顶层字段」使批次前缀合法；`normalizeCanvasDocument` 始终写出 `agentModel` 键（未设置时 `null`）；按 500 条与 9 MiB 字节预算分批）；`persistence/save-journal.ts`（IndexedDB 按 `userId:projectId` 落盘；写入 / 删除如实返回布尔，读取失败抛错以区分「无记录」与「读失败」；打开超时 3s、失败不缓存且迟到连接关闭）；`persistence/save-manager.ts` 重写（operations 差分、write-ahead 本地记录、`mutationId`、退避 2/4/8/16/30s±20% 抖动、401/409/413/422 分流、`editor_lease_lost` → expired、非租约拒绝 → 恢复提示、会话开始记录校验与重放 / 恢复（文档经 `parseCanvasDocument` 信任边界校验、`pending` 形状校验、7 天过期判定）、读取失败降级停用本页本地记录读写、恢复待决策期间冻结记录、项目切换前 flush 旧项目记录、发送前会话 / 离线 / 鉴权 / 租约门控、回执 revision 前进校验与基线不回退、404 终态终止本页会话并清记录、`flushAndWait` 先落盘本地记录且有截止时间、`flushOnHide` 普通请求 / `flushOnUnload` 仅本地 flush、无 keepalive）；`session/save-recovery-store.ts` + `root/CanvasSaveRecoveryDialog.tsx`（restore / refresh 两种模式；由 `CanvasRoot` 挂载）；`canvas-document-store.replaceDocumentFromLocalRecord`（同一套归一化、清空撤销历史、不派发 project-restored）；`use-canvas-session` 404 终态清除本地记录，握手采纳后等待 `waitForHydration` 才进入 `ready`（终态标志防止检查迟到完成覆盖 missing / error / 过期）；`use-canvas-agent-stream` 工具轮次 `mutated` 即触发 `markDirtyImmediate`（自动工具执行后立即触发、确认类工具确认并执行后立即触发，不等确认窗口或续轮；修复 `connect_nodes` 只 `setEdges` 漏保存）。
  - 同步修订：`canvas-save-status.md`、`canvas-autosave-history-semantics.md`、`canvas-file-ref-ledger-coverage.md`、`web-module-contracts.md` 的对应条款已注明被本文取代 / 修订；`web/eslint.config.mjs` 通知 wrapper 白名单加入 `save-manager.ts`（非 React 模块）。
- 实现中根因修复记录：① 服务端 apply 原地修改导致引用账本 diff 恒等 → 克隆后应用；② 401 响应原先落入可重试分支未置 `authBlocked` → 显式 401 分支保留待同步批次并暂停；③ 401 后新编辑因 `pendingBatch` 存在未排定时器 → `setDirty` 在 `wasAuthBlocked && pendingBatch` 时按防抖重试；④ A→B→A 时上一会话在途请求占用单飞，会话开始重放被阻塞后未及时补跑 → `afterAttemptSettled` 在退避计次为 0 时立即补跑；⑤ 规则 3.1 请求体示例漏 `lease` → 已补入契约与 schema；⑥ 新表 `canvas_mutation_receipts` 漏 `id` 列 `COMMENT ON COLUMN`（服务端全量 `schema-comments` 真库用例发现）→ 已补入迁移并对测试库同步注释与迁移校验值，定向复验通过。
- 复查轮根因修复记录（2026-12-28，用户要求检查 bug / 死代码并根因修复）：
  - 服务端 / 共享：`patch_node` 路径首段禁止 `id`（不得改 / 删节点身份），同批删后重建同一 id 取消删除标记，空 `patch_node` 拒绝，`set` 值必填；回执读取校验 7 天 TTL；唯一约束 P2002 后读回已提交回执判定；请求信封与逐条操作校验错误码拆分；`updateProjectRowTx` 数据库层 CAS；`canonicalJson` 挪至 `shared/canonical-json.ts` 去重；`CanvasJsonValue` 移入共享导出修复导出签名测试；删除未使用的导出 / 本地写类型；新表 `id` 列补注释；补充真实 PostgreSQL 集成测试与 10 MiB 请求体限制用例。
  - 客户端：恢复提示待决策 / 关闭后冻结本地记录，防卸载 / flush / 新编辑覆盖导致下次不再提示；`runAttempt` 传入派发时租约并在写前落盘后、`runProjectWrite` 回调内统一门控（代际 / 过期 / 离线 / 鉴权 / 租约），跳过时仅当前代际按退避重排；过期态迟到响应不再推进基线或弹出恢复提示，`markExpired` 清理恢复状态与加载门；404 清除记录先终止本页保存会话，已排写入失效且队列中删除位于写入之后；本地记录读取失败与「无记录」区分并降级停用本页记录读写，IndexedDB 打开超时且迟到连接关闭；本地文档与 `pending.snapshot` 复用 `parseCanvasDocument` 校验，`pending` 形状非法按无 pending 处理（保留本地文档重 diff），损坏记录删除并按服务端快照继续；切换项目前 flush 旧项目记录；`flushAndWait` 先落盘最新本地文档并有截止时间；回执 `revision` 必须大于批次 `baseRevision`，仅领先当前基线才推进（握手 rev 10 + 较早回执 rev 8 不回退）；`normalizeCanvasDocument` 强制 `agentModel` 键并在文档 store 类型允许 `null`，修复清除 agentModel 的假差异；删除 `pendingDelay` 死状态并修正 `dirtySince` 重置；本地记录读取走串行队列、加载门只等读取与本地决策；`useCanvasSession` 增加终态标志及等待加载门测试；工具批次来源在快照投影前确定；写入 / 删除结果检查布尔并告警；Agent 自动工具保存意图在工具执行后立即触发（不等确认 / 续轮），确认类工具执行后立即触发；更新过时注释（`session-events.ts`、`session-expired-store.ts`）。
- 第二轮复查根因修复记录（2026-12-28）：
  - 服务端 / 共享：过期回执在事务内删除过期行以释放 `(projectId, mutationId)` 唯一键（修复超过 7 天后复用同 `mutationId` 且 `baseRevision` 等于当前 revision 时撞唯一约束返回 500）；`canonicalJson` 拒绝非有限数、稀疏数组与非普通对象并补测试；移除仅测试使用的 `canvasOperationsSchema` 导出（schema 测试改为按路由同序校验信封 + 列表）；补充真实库集成用例（过期回执复用 mutationId 成功写入）。
  - 客户端：`useCanvasSession` 收到 `evict` 即进入终态并停止重连（防止挂起的本地记录检查迟到把状态改为 `ready`）；单次保存请求 30s 超时中止，项目切换 / 过期时中止在途请求（同 `mutationId` 重放幂等），补超时与切换中止用例；重放旧批次命中不领先当前基线的较早回执时，不再用旧本地快照自动 diff 覆盖服务端新内容——本地无额外修改则采纳服务端基线并清除记录，本地有额外修改则进入 `restore` 恢复提示（同步修订规则 3.4、7.3 第 2 步）；`resolveSaveRecovery("discard")` 检查文档替换结果，`restore` 在提交新批次前先同步清除旧 `pending` 的本地记录。
  - 本轮修订了规则 3.4（旧回执覆盖保护）、7.3 第 2 步与 9.1（30s 超时中止）；已由用户于 2026-12-28 确认，Spec 状态保持「已确认」。
- 第三轮复查根因修复记录（2026-12-28）：
  - 项目元数据写请求（`entities/project/api.ts` 的 `updateProject`）增加 30s 超时中止：该请求与画布保存共用 `runProjectWrite` 串行通道，挂起时曾会长期占用通道阻塞后续保存；超时按普通请求失败回滚并提示（同步修订 [web-module-contracts.md](../web/web-module-contracts.md) 规则 1「项目写互斥与项目 API 拆分」）。
  - 本地记录检查：过期的 `pending` 在进入过期判定前即挂回内存 `pendingBatch`（恢复提示期间相位保持 `unsaved` 而非 `saved`）；过期记录没有有效 `pending` 且本地文档与基线一致（无可恢复差异）时直接删除记录并保持 `saved`，不再弹出无意义的恢复提示（同步修订规则 7.3）。
  - IndexedDB 连接生命周期：`blocking` / `terminated` 回调触发时丢弃缓存连接，后续读写重新打开；连接被浏览器关闭后不再持续命中已关闭连接（同步修订规则 7.2）。
  - `useCanvasSession` 握手判定过期 / 首帧拒绝时同时中止当前 SSE 连接，避免终态后仍占用连接。
  - 本轮修订了规则 7.2（连接生命周期）、7.3（过期且无差异记录直接清理）、9.1（引用写通道元数据超时）与 web-module-contracts 规则 1；已由用户于 2026-12-28 确认，Spec 状态保持「已确认」。
- 第四轮复查根因修复记录（2026-12-28）：
  - `canvas-document-store.replaceDocumentFromLocalRecord` 整份替换文档时清空节点编辑态宿主（inspector / 时间线等不再残留指向已不存在节点），覆盖恢复本地文档、放弃本地修改与旧回执采纳服务端基线三条路径（同步修订规则 7.3、7.4）。
  - `save-journal` 的 `blocking` / `terminated` 只清理当前连接缓存；旧连接迟到的回调不再误清新连接缓存（修复连接生命周期回调竞态，补用例；同步修订规则 7.2）。
  - `flushJournalBeforeReset` 即使内存已干净也入队一次同步（干净时删除旧项目记录），避免排队中的旧写入任务因代际递增被跳过而留下旧项目残留记录；补回归用例（同步修订规则 7.2）。
  - 本轮修订了规则 7.2（重置前总是同步旧项目记录、连接回调作用域）、7.3 / 7.4（整份文档替换清空节点编辑态宿主）；已由用户于 2026-12-28 确认，Spec 状态保持「已确认」。
- 第五轮复查根因修复记录（2026-12-28）：
  - 进入恢复提示前把当前内存文档与 `pending` 快照落盘一次后再冻结记录（`persistJournalSnapshotForRecovery` 与 `flushJournalBeforeReset` 共用 `enqueueJournalSnapshot`）：修复在途保存期间产生、尚在 400ms 本地文档节流窗口内的编辑，在恢复提示出现后刷新 / 关闭时丢失的问题；过期记录进入恢复流程仍保留原记录内容与时间戳。旧回执且本地有额外修改时保留 `pending` 批次（供下次进入再次命中旧回执并提示）并落盘当前文档，补回归用例。
  - 本轮修订了规则 7.2（恢复提示前落盘一次触发时快照）；已由用户于 2026-12-28 确认，Spec 状态保持「已确认」。
- 第六轮复查根因修复记录（2026-12-28）：
  - 将「进入恢复提示前落盘一次最新文档与 pending」收敛到 `enterRecovery` 统一入口（默认落盘；过期记录进入恢复流程显式传 `persist: false` 保留原记录与时间戳），修复 `attemptSave` 本地快照投影失败直接进入恢复提示时未落盘最新编辑的缺口，并移除各调用点重复的落盘调用。实现与已确认规则 7.2 对齐，未新增规则修订。
- 第七轮复查根因修复记录（2026-12-28）：
  - `flushJournalBeforeReset` 去掉租约非空前置判断：同项目重新进入画布时 `useCanvasSession` 在握手前已先清空本地租约，原判断会跳过重置前快照，导致旧内存文档 / pending 未写入本地记录而在重置时丢失；现按规则 7.2 始终把旧项目离开时状态入队（过期 / 恢复待决策 / 读取失败降级仍保持原保护）。补同项目重进且租约已清空的回归用例。实现与已确认规则 7.2 对齐，未新增规则修订。
- 第八轮复查根因修复记录（2026-12-28）：
  - 旧回执命中（revision 不领先当前基线）时先检查本地文档是否已与当前服务端基线一致：一致则直接清除 `pending` 与记录并保持 `saved`，不再弹出无意义的恢复提示；补回归用例。同步修订规则 3.4，将「本地文档已与基线一致」与「本地有额外修改时保留 pending 供下次再次提示」的既有行为写明；已由用户于 2026-12-28 确认，Spec 状态保持「已确认」。
- 已验证事实（2026-12-28）：
  - 静态检查：`npm run typecheck`（root + web）通过；`npx prisma validate` 通过；变更文件 ESLint（server / shared / web）通过；`npm run check:spec-links` 通过（946 条链接 / 1636 处路径引用）。
  - 服务端定向测试：13 文件 / 142 用例通过（含真实 PostgreSQL 集成 `project-write.integration.test.ts` 8 例、`app-json-limits.test.ts` 10 例、`schema-comments` 真库 1 例、`exported-signatures` / `layer-boundaries` 架构测试、`project-write` 18、路由 28、schema 5、crud canvas 17、operations 12、cleanup 3、profiles 11、renditions 15）。
  - 服务端全量套件（`npm run test:server`，单 worker，216.75s）：193 文件通过 / 3 跳过（196），2588 用例通过 / 14 跳过（2602）；此前偶发的 `services/inspiration/sync.test.ts` 真实库 5 秒超时本轮未复现。
  - 客户端定向测试：33 文件 / 359 用例通过（architecture、persistence、session、agent、root、stores）；web 全量套件（`--maxWorkers=1 --minWorkers=1`，473.26s）：409 文件 / 4219 用例通过。
  - 第二轮复查后验证（2026-12-28）：`npm run typecheck` 通过；变更文件 ESLint（server / shared / web）通过；`npx prisma validate` 与 `npm run check:spec-links`（946 条链接 / 1636 处路径引用）通过；服务端定向 6 文件 / 84 用例、服务端全量（单 worker，222.33s）193 文件通过 + 3 跳过，2590 用例通过 + 14 跳过；web 定向 9 文件 / 104 用例、web 全量（`--maxWorkers=1 --minWorkers=1`，470.32s）409 文件 / 4223 用例通过。
  - 第三轮复查后验证（2026-12-28）：`npm run typecheck` 通过；变更文件 ESLint 通过；`npx prisma validate` 与 `npm run check:spec-links`（948 条链接 / 1636 处路径引用）通过；web 定向 7 文件 / 107 用例、web 全量（`--maxWorkers=1 --minWorkers=1`，465.52s）410 文件 / 4226 用例通过；服务端本轮无代码改动，未重跑服务端套件。
  - 第四轮复查后验证（2026-12-28）：`npm run typecheck` 通过；变更文件 ESLint 通过；`npm run check:spec-links`（948 条链接 / 1636 处路径引用）通过；web 定向 3 文件 / 86 用例、web 全量（`--maxWorkers=1 --minWorkers=1`，469.84s）410 文件 / 4228 用例通过；服务端本轮无代码改动，未重跑服务端套件。
  - 第五轮复查后验证（2026-12-28）：`npm run typecheck` 通过；变更文件 ESLint 通过；`npm run check:spec-links`（948 条链接 / 1636 处路径引用）通过；web 定向 3 文件 / 49 用例、web 全量（`--maxWorkers=1 --minWorkers=1`，468.61s）410 文件 / 4229 用例通过；服务端本轮无代码改动，未重跑服务端套件。
  - 第六轮复查后验证（2026-12-28）：`npm run typecheck` 通过；变更文件 ESLint 通过；`npm run check:spec-links`（948 条链接 / 1636 处路径引用）通过；web 定向 3 文件 / 49 用例、web 全量（`--maxWorkers=1 --minWorkers=1`，472.45s）410 文件 / 4229 用例通过；服务端本轮无代码改动，未重跑服务端套件。
  - 第七轮复查后验证（2026-12-28）：`npm run typecheck` 通过；变更文件 ESLint 通过；`npm run check:spec-links`（948 条链接 / 1636 处路径引用）通过；web 定向 1 文件 / 25 用例、web 全量（`--maxWorkers=1 --minWorkers=1`，477.77s）410 文件 / 4230 用例通过；服务端本轮无代码改动，未重跑服务端套件。
  - 第八轮复查后验证（2026-12-28）：`npm run typecheck` 通过；变更文件 ESLint 通过；`npm run check:spec-links`（948 条链接 / 1636 处路径引用）通过；web 定向 1 文件 / 26 用例、web 全量（`--maxWorkers=1 --minWorkers=1`，472.54s）410 文件 / 4231 用例通过；服务端本轮无代码改动，未重跑服务端套件。
- 收口验收（2026-12-28）：
  - 浏览器走查（dev 预览 `localhost:3000`，临时项目 `my7dqafhjahcmu` 已删除，未改动既有画布）：验收 24 连续缩放编辑后 520ms 本地记录已落盘（`pending=null`、`document.viewport` 已更新），立即刷新后视口恢复并最终 `saved`；验收 25 模拟 operations 请求失败形成 pending 批次（含 `mutationId` / `baseRevision`），刷新后自动重放成功、revision 4→5、记录删除、`saved`；验收 26 用同源新页面（iframe 模拟第二标签页）加入，旧页出现「会话已过期」弹窗，新页读取并重放旧页 pending 改动保存成功（revision 5→6），旧页刷新后恢复该改动；验收 27 构造旧 `baseRevision` 的 pending 批次触发 409 冲突，restore 路径保存本地修改成功（revision 7→8、本地节点保留），discard 路径丢弃本地追加节点并以服务端快照覆盖、记录清除、revision 9 不变。
  - 数据库迁移：`npm run db:migrate:deploy` 在开发库 `leosa`（10.10.10.2:9832）执行，19 个迁移无待应用（含新回执迁移）；`.claude/qnap-app.yml` 生产编排与开发 `.env` 指向同一 PostgreSQL 账号 / 库 / 密码（`postgres:5432/leosa`），该库迁移状态一致；测试库 19 个迁移已应用。
  - 提交：实现代码分两批提交：`ce7ca8ed`（服务端 / 共享契约与 Prisma 迁移）、`7c017fcc`（前端 operations 保存与本地记录恢复），随后提交 Spec 与相关文档更新。
- 后续优化（2026-12-28，用户确认「继续优化三项」）：
  - **408 / 429 可重试**：`onBatchRejected` 将 408 / 429 归入可重试失败（保留 pending 批次按 2/4/8/16/30s±抖动退避重试），429 解析 `Retry-After`（秒数 / HTTP 日期）并至少等待该值（上限 30s）；不再进入恢复提示（同步修订规则 6.2、9.1、9.2 与异常表）。
  - **恢复提示页内重开入口**：`CanvasSaveStatusIndicator` 在恢复提示被关闭后显示「处理未保存修改」按钮，调用 `saveManager.reopenSaveRecovery()` 重新打开同一恢复提示；保持冻结记录与不自动提交语义（同步修订规则 7.4），补充中英文文案与组件测试。
  - **服务端文档最小结构校验**：新增 `@leosa/shared/canvas-document` 的 `isValidCanvasDocument`（节点 id/type/position/data、边 id/source/target、唯一 id、viewport 与顶层字段类型），web `parseCanvasDocument` 与服务端 `applyCanvasProjectOperations` 应用后共用同一校验；不符合客户端加载信任边界的写入按 422 `canvas.invalid_operation` 拒绝整批（同步修订规则 4.1、4.3），补充共享校验与服务端写入测试。
  - 验证：`npm run typecheck`、变更文件 ESLint、`npx prisma validate`、`npm run check:spec-links`（948 条链接 / 1636 处路径引用）通过；服务端定向 5 文件 / 70 用例通过；服务端全量（单 worker，217.34s）194 文件通过 + 3 跳过，2593 用例通过 + 14 跳过（首次运行出现 PostgreSQL 连接槽位 53300 的 4 个 admin overview 用例资源性失败，隔离重跑通过，整轮重跑全绿）；web 全量（`--maxWorkers=1 --minWorkers=1`，470.31s）410 文件 / 4234 用例通过。
- 离开确认按本地记录覆盖状态收敛（2026-12-28，用户确认「按方案实现」）：
  - `save-manager.ts` 增加 `persistedJournalState`：本地记录成功写入 / 删除或 hydration 读取恢复后更新；写入失败、读取失败降级、reset / expired 清空。`hasUnsafeLocalChanges` 仅在 `transientUnsaved`，或存在本地未确认改动且当前内存 `document` / `pending` 未被最近落盘状态覆盖（含 400ms 节流窗口内尚未落盘、写入失败、`journalSyncDisabled`）时返回 true；已被本地记录覆盖时不再触发浏览器离开提示。
  - 同步修订 [canvas-save-status.md](canvas-save-status.md) 规则 12 与本文规则 11.4、已确认事项 2；补生命周期测试（未落盘提示、flush 落盘后不提示、写入失败提示、在途 pending write-ahead 落盘后不提示）。
  - 验证：`npm run typecheck`、变更文件 ESLint、`npm run check:spec-links`（950 条链接 / 1636 处路径引用）通过；web 定向 3 文件 / 52 用例、web 全量（单 worker，468.65s）411 文件 / 4238 用例通过；真实浏览器验证：刚编辑后合成 `beforeunload` 被阻止，等待 550ms 本地文档写入后同一事件不再被阻止且状态仍为「未保存」（2s 防抖服务端保存尚未触发），临时项目已删除。
- 停止即存优化（2026-12-28，用户确认「优化停止即存」）：
  - 视口：`syncLiveViewport` 返回是否实际变化；`useCanvasViewportActions` 在 React Flow `onMoveEnd` 且本次实际变化时触发 `markDirtyImmediate()`（100ms），`CanvasSurface` 接入 `onMoveEnd`；连续移动期间仍由 `debounced` 2s / `MAX_SAVE_WAIT` 10s 兜底。
  - 文本：`TextNode` 记录本次编辑是否发生实际 `onUpdate`；退出编辑（失焦 / 完成）且实际编辑过时触发 `markDirtyImmediate()`，未发生编辑直接退出不触发。
  - 同步修订规则 2.4、10.1；补 `use-canvas-viewport-actions.test.ts` 与 `TextNode.test.tsx` 回归测试。
  - 验证：`npm run typecheck`、变更文件 ESLint、`npm run check:spec-links`（950 条链接 / 1636 处路径引用）通过；web 定向 2 文件 / 2 用例、web 全量（单 worker，470.01s）413 文件 / 4240 用例通过；真实浏览器验证：新建项目滚轮缩放后 884ms 内状态为「已保存」且项目 revision 1→2（原先需等 2s 防抖），临时项目已删除。
- 文本退出编辑 2s 覆盖修复与生成面板提示词保存统一（2026-12-28，用户确认「统一向文本节点的保存逻辑」）：
  - 根因：`TextNode` 切换编辑态调用 Tiptap `editor.setEditable(editingContent)` 默认 `emitUpdate=true`，退出编辑时伪造一次 `update` 事件，经 `onUpdate` 回写 store 并排入 2s `debounced` 保存，覆盖刚触发的 100ms `immediate` 保存意图（浏览器计时观测到 click 后先排 100ms、随后同帧 `onUpdate` 重排 2000ms，实际保存发生在输入后 2137ms）。改为 `setEditable(editingContent, false)`，进入/退出编辑不再产生伪更新。
  - 生成面板提示词：新增 `useGenPromptSave`（图片 / 文本 / 视频三面板共用），连续输入经 `writeGenSettings(..., { saveIntent: "debounced" })` 走 2s 防抖；`MentionPrompt` 新增 `onBlur` 回调并在编辑器失焦时通知宿主，失焦 / 面板隐藏（`active=false`）/ 提交生成前调用 `flushPromptSave`，本次编辑会话确有输入才触发 `markDirtyImmediate()`；`MentionPrompt` 以变更来源 `"input" | "sync"` 区分用户输入与引用增删 / 序号变化的程序化同步，后者抑制 Tiptap `update` 事件后以 `"sync"` 来源回写一次，由 Hook 映射为立即保存；模型 / 参数 / 视频模式 / 参考排序等离散设置保持默认 `immediate`，提示词保留 `skipHistory`。
  - 同类问题修复：节点标题改名（失焦 / Enter）属于离散操作，`useEditableTitle` 写入补充 `immediate: true`，不再等待 2s 防抖（随后在节点写入口 `saveIntent` 收口中迁移为 `saveIntent: "immediate"`）。
  - 同步修订规则 2.4、10.1 与 [canvas-autosave-history-semantics.md](canvas-autosave-history-semantics.md) 规则 2.1；补 `use-gen-prompt-save.test.ts`、`MentionPrompt.test.tsx`、`TextNode.test.tsx`、`use-editable-title.test.ts` 回归测试并更新视频面板预设断言。
  - 验证：`npm run typecheck` 通过；变更文件 ESLint 通过；`npm run check:spec-links`（952 条链接 / 1636 处路径引用）通过；架构边界测试 3 文件 / 43 用例通过；web 定向 9 文件 / 46 用例通过；真实浏览器验证（dev 预览 `localhost:3000` 项目 `mtxij9lscl5m0a` 既有文本节点 `t-OEKPKZ4816yy4`，测试内容均已恢复并保存）：文本节点与生成面板提示词分别连续输入后等待 800ms 均无保存请求，点击画布 / 提示词失焦后均在约 100–150ms 内发起 `PATCH /operations` 并返回 200；修复前计时观测记录已附于上文根因。
- 其它输入框保存触发排查与同类修复（2026-12-28，用户询问「其它输入框的保存触发是否也有同样问题」）：
  - 时间线：检查器 / 就地文本输入失焦或 Enter 提交、NumberInput 失焦 / Enter 提交、离散编辑与内部撤销重做均经 `syncToNode` 只调用 `updateNodeData`（仅发 `debounced` 2s）；`syncToNode` 在写回节点后补充 `markDirtyImmediate()`，所有合法提交统一触发 100ms 立即保存。连续拖动预览不写节点、不单独触发保存，仍由草稿提交点与 `MAX_SAVE_WAIT` 约束。
  - Director：全屏编辑器关闭时 `useDirectorBridge.onSaveState` 写回整份 `directorState` 原仅触发 `debounced`，补充 `markDirtyImmediate()`（节点已删除时仍为 no-op、不触发保存）。
  - 其余输入框核查结果：生成参数（`ParamFields` 的 text / textarea / number / slider / select / switch）经 `writeGenSettings` 默认 `immediate` 保存；`AnnotationPanel`、`AudioSpeedPanel`、`LightingPanel`、`MultiAngleEditor` 等面板输入只写本地草稿，确认动作经派生节点 / 上传管道写回并已触发 `markDirtyImmediate`；`ProjectToolbar` 项目名与 `AgentDrawer` 会话标题不属于画布文档保存链路（项目 / 会话 API）。
  - 同步修订规则 2.4、10.1 与 [canvas-autosave-history-semantics.md](canvas-autosave-history-semantics.md) 规则 4.1；补 `TimelineEditorTrimPreview.test.tsx` 立即保存意图断言与 `PublicApi.test.tsx` Director 关闭写回断言。
  - 验证：`npm run typecheck` 通过；变更文件 ESLint 通过（`TimelineEditor.tsx` 仅保留 2 条既有 hooks 警告）；`npm run check:spec-links`（954 条链接 / 1636 处路径引用）通过；web 定向 4 文件 / 87 用例（TimelineEditorTrimPreview、PublicApi、TextInlineEditor、TimelineInspector）通过；`TimelineEditor*.test.tsx` 全套 8 文件 / 39 用例通过。
- 节点写入口显式 `saveIntent` 契约收口（2026-12-28，用户确认按该方案实现）：
  - `canvas-document-store` 新增 `NodeSaveIntent`（经 `canvas-store` 导出）与内部 `NodeWriteOptions` / `NodeVisualPatch`；`updateNodeData` 与 `updateNodeVisual` 接受 `saveIntent` 并只发出一次对应意图（默认 `debounced`）；`updateNodeVisual` 的 `immediate` 布尔参数删除，position 合并分支与非 position 委托分支统一走 `saveIntent`。
  - 迁移直接组合：`gen-settings`、`ratio-size`（含动画结束清理写回，避免立即保存被压回 2s）、`ref-order`、`ImageNode` 主图切换与尺寸回填、`GenerationDownloadFailedOverlay`、`generation-cancel`、`use-sse-task-monitor`、`TimelineEditor.syncToNode`、`useDirectorBridge.onSaveState`、`useEditableTitle`、`NodeToolbar` 分组配色、`upload-pipeline` replace sink 与重试成功回填、视频分离音频后的音轨结论、Agent `update_node`、提交阶段任务绑定写回。
  - 清理派生节点写入后的重复 `markDirtyImmediate()`：`commitDerivedNodes` 的 `addNodes` / `addEdges` 已发出 immediate，派生动作不再额外补发。`markDirtyImmediate()` 仅保留用于无直接节点写入的交互收尾（视口移动结束、文本退出编辑、提示词 flush）、异步 / 批量聚合（上传批次收尾、Agent 工具轮次）以及 `setNodes` / `applySelection` 等整体写回路径。
  - 补 `save-intent.test.ts` 单次意图断言（`updateNodeData` 与 `updateNodeVisual` 的 position / 非 position 分支）并更新 `use-editable-title.test.ts`、`PublicApi.test.tsx` 的写入参数与 no-debounced 断言。
  - 验证：`npm run typecheck` 通过；变更文件 ESLint 通过（`TimelineEditor.tsx` 仅保留 2 条既有 hooks 警告）；`npm run check:spec-links`（954 条链接 / 1636 处路径引用）通过；web 定向 20 文件 / 216 用例通过（含 store / save-intent、标题 / Director 桥、提示词与参数、上传管道、SSE 监控、时间线裁剪预览、节点测试、三生成面板与架构分层）；`TimelineEditor*.test.tsx` 全套 8 文件 / 39 用例通过；后续复核清理后再跑 11 文件 / 84 用例通过（Agent 执行器、生成提交、上传管道、打光 / 多视角、音频 / 图片节点、三生成面板）。
- 整条保存链路复查与根因修复（2026-12-28）：
  - 上传瞬时态污染：原清洗仅剔除「有 error 且无 src」的失败占位，上传中占位（无 src、带 `blob:` 预览）与原地替换节点的 `data.upload` 会进入保存快照 / 本地记录，刷新后可能带着失效 blob 预览卡在上传遮罩（进度版本与重试上下文均已丢失）。修复新增 `shared/upload-state.ts` 统一 `isUnresolvedUploadNode` / `withoutUploadState`：`save-manager.stripRuntimeFields` 剔除全部未解决上传占位（上传中或失败且无有效 src）及其悬空连线，保留节点剥离 `data.upload`；`canvas-document-store.normalizeDocumentPayload` 在握手 / 本地记录加载时执行同一清洗，历史或本地记录中的失效上传会话也不会复活；规则 2.1 同步补充。
  - 视口重置与死代码：`resetViewport` 在 `fitView` 前直接改 `store.viewport` / `_liveViewport` 且不发保存意图；当 `fitView` 目标恰为默认视口时 `syncLiveViewport` 同值守卫会吞掉全部保存意图，且 store `viewport` 与 React Flow 实际视口脱节。`setViewport` store 写入无生产调用方（仅测试使用）。已删除两方法，Ctrl+0 / 重置视图只调用 React Flow `fitView`，由 `onViewportChange`（debounced）与 `onMoveEnd`（immediate）统一驱动保存。
  - 401 响应体未释放：`onBatchRejected` 的 401 分支补充 `res.body?.cancel()`，与 408 / 429 分支一致。
  - 同步更新测试：`save-manager.test.ts` 覆盖上传中 / 失败占位剔除与保留节点剥离 `upload` 状态；`canvas-store.test.ts` 覆盖加载归一化丢弃未解决占位 / 连线并剥离 `upload`；`use-canvas-viewport-actions.test.ts` 覆盖重置视图不预改 live viewport 且后续视口事件仍正常保存；`canvas-edit-actions.test.ts` 改用 `syncLiveViewport` 模拟用户视角。
  - 验证：`npm run typecheck` 通过；变更文件 ESLint 通过；`npm run check:spec-links`（954 条链接 / 1636 处路径引用）通过；save-manager / journal 全套 8 文件 / 73 用例通过；store / 操作 / 视口 / 键盘 / 上传 / 架构 8 文件 / 161 用例通过；会话测试 1 文件 / 40 用例通过。
- 401 账号会话边界修复（2026-12-28）：
  - 根因：SaveManager 未订阅账号会话变化。401 全局处理会立即登出并切换账号会话（`changeSession(null)`），旧画布的 `ownerUserId` 未记录、旧会话未收尾——400ms 本地文档节流写入因当前账号已变 null 被跳过，或在新账号登录后以新账号 key 写入旧项目记录；旧 pending / 定时器 / 基线残留还可能在新账号下重试旧项目保存。
  - 修复：`SaveManager` 建立基线时捕获 `ownerUserId`，订阅 `onSessionChange` 调用 `handleSessionChange`：先经 `flushJournalBeforeReset` 按 `ownerUserId` 将当前 `document` / `pending` 快照写入旧账号本地记录，再执行 `resetForProjectSwitch` 收尾（中止在途保存、清定时器、递增代际、清基线 / pending / 恢复态）并清旧项目租约；本地记录读写统一优先使用 `ownerUserId`。未建立基线时账号变化不触碰状态；测试内普通 `changeSession` 初始化不产生副作用。
  - 规则 6.2、7.6 与异常表同步更新；新增 `save-manager.test.ts` 用例覆盖：账号退出 / 切换按旧账号落盘最新文档且新账号不写旧项目记录；在途保存遇到 401 全局登出时旧账号记录保留最新文档与 pending、迟到响应不污染新账号。
  - 验证：`npm run typecheck`、变更文件 ESLint、`npm run check:spec-links`（954 条链接 / 1636 处路径引用）通过；`save-manager.test.ts` 20 用例通过；save-manager / journal 全套 8 文件 / 75 用例通过。
- 未验证 / 未完成：本期无阻断性缺口；未在生产容器内单独执行迁移命令（开发 / 生产配置指向同一 PostgreSQL 库，`migrate deploy` 已确认无待应用迁移，部署 entrypoint 仍会幂等执行）。「处理未保存修改」重开按钮、恢复提示链路、beforeunload 覆盖判断、视口停止即存、文本退出编辑即存与生成面板提示词保存均已在真实浏览器验证；时间线与 Director 的立即保存意图及写入口 `saveIntent` 契约由组件 / 公共 API 测试覆盖，未做本轮浏览器走查。
