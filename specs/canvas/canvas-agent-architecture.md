# 画布 Agent 能力与工具架构（Canvas Agent Capability Architecture）

状态：待确认

决策记录：2026-12-31 起草。目标是用一份共享的节点能力注册表统一驱动 UI 命令、Agent 工具 schema 与执行层；工具按策略注册、按上下文过滤；简单节点操作走通用写工具，复杂动作走领域命令 / 专用工具；写操作带画布快照校验，付费媒体生成由生成方式确认。用户已明确：不考虑向后兼容、不考虑工作量，以成熟架构重构，旧 Agent 相关 Spec 可修改或删除。2026-12-31 用户补充：增加只读 / 审批 / 自动生成权限开关，并参考 shadcn 新增的 Agent 相关 UI 组件；随后明确前台 Agent UI 全部使用 shadcn 组件、不再复用现有自定义实现，且不使用 AgentDrawer 抽屉形态；同日先确认权限控制改为「权限模式 + 生成方式」两个控件，随后进一步收敛：前台只保留一个「生成方式（手动生成 / 自动生成）」控件，因为只有生成会产生付费且不可撤销；其余画布写操作均可通过回合撤销恢复，直接执行并纳入撤销历史。随后用户明确：协议名可改，现有画布架构可抛弃，按纯重构处理，不保留旧操作 / 保存协议兼容层。本 Spec 只接管 Agent 能力 / 工具 / 执行架构；模型选路、调度与计费仍由 [admin-channels-models.md](../platform/admin-channels-models.md) 约束，不在此重复定义。2027-01-01 用户要求按**工具按领域命名并分组、渐进披露（`load_tool_group`）与工具 schema 体积预算测试**方案更新 Spec（见规则 2.7 / 3.6 / 6.4）；方案方向已明确，Spec 整体状态仍为「待确认」，代码实现待确认后开始。

## 目标

1. 建立**单一事实源**：节点类型、可读 / 可写字段、可执行动作、连接能力、Agent 是否可见及是否需要确认，只在共享能力注册表中声明一次。
2. UI 与 Agent 共用同一套领域命令执行路径：Agent 不模拟点击 UI、不依赖当前选中 / 面板开合，也不维护第二套写画布逻辑。
3. Agent 工具定义由能力注册表 + 工具策略派生，工具 schema、校验、权限过滤、确认元数据与执行绑定一一对应，删除手写双份工具与按工具名 switch。
4. 写操作具备快照并发保护、必要的生成授权确认与结构化结果，避免旧状态覆盖、越权与不可解释的副作用。
5. 以后新增视频 / 图片 / 音频等节点功能时：字段类自动进入通用读写工具；动作类只在能力注册表登记一次并声明 Agent 暴露策略，不需要分别改服务端工具定义与前端执行器。

## 范围

### 新增

- `shared/canvas-capabilities.ts`（共享节点能力注册表）：节点类型、连接策略、可读 / 可写字段（含路径、类型、约束、说明）、可执行动作（含参数 schema、副作用分类、确认要求、Agent 暴露元数据）、创建默认值；能力集版本 / 哈希。
- 统一协议层（取代现有 `shared/canvas-operations.ts` 操作协议，不保留兼容层）：
  - `shared/canvas-commands.ts`：领域命令契约（命令 id 采用点分命名空间，如 `node.create` / `node.update` / `node.connect` / `node.delete` / `media.generate`，含输入 / 结果 schema、副作用、确认要求、能力绑定）；
  - `shared/canvas-document-ops.ts`：确定性文档补丁操作（`create_node` / `patch_node` / `remove_node` / `create_edge` / `replace_edge` / `remove_edge` / `set_field` 等；`set_field` 覆盖 viewport / 视图偏好等文档级字段），由命令处理器产出并交给保存 / 历史层；旧 `shared/canvas-operations.ts` 删除。
  - Agent 工具操作（`add_node` / `update_node` / `connect_nodes`）映射到领域命令，由命令处理器转换为文档补丁操作，不另建第二套文档写协议。
- 服务端 `server/services/agent/tools/`：
  - 工具策略注册表（工具类别、可见条件、只读 / 写入 / 媒体 / 准备分类、确认要求、缓存范围）；
  - 工具定义从能力注册表与领域专用定义派生，工具与策略绑定校验；
  - 工具定义按领域拆分文件（`canvas_core` / `canvas_ops` / `media` / `control`），工具元数据携带领域分组；`load_tool_group` 按需加载未激活工具组；Scope 由统一解析函数按会话历史推导；
  - 工具 schema 体积预算测试：按默认 / 只读收敛 / 加载工具组后的完整集钉住字节上限；
  - 通用写工具、通用节点动作工具、只读 / 发现工具、媒体生成专用工具与少量专用领域工具；
  - 用户级 / 会话级生成方式设置（手动生成 / 自动生成）与服务端作用域冻结；只读等高级权限由账号 / 服务端 Scope 控制，不作为画布 Agent 主界面控件。
- 客户端 `web/src/features/canvas/commands/` 无头领域命令层：校验、执行、事务 / 历史 origin、保存意图、结构化结果、确认元数据；UI 工具条 / 快捷键 / 右键菜单与 Agent 执行适配器共用。
- Agent 前台 UI：全部采用 shadcn 组件（Radix 版本）重构；取消现有自定义 Agent UI 组件与 AgentDrawer 抽屉，改为画布右侧悬浮 Card 形态的可调整宽度非模态面板。

### 修改

- `web/src/features/canvas/registry/`：节点类型 / 字段 / 动作元数据改为消费共享能力注册表；UI 专属 placement（工具条位置、图标、偏好）保留在 Web 层，不再复制节点能力。
- `web/src/features/canvas/agent/`：工具执行器改为薄适配器（工具调用 → 领域命令），不再按工具名直接写 store；前台组件改为 shadcn 组件组合，状态 / 流式 / 会话逻辑保留在 hooks / 领域层。
- 服务端 Agent 路由 / 上下文构建：按服务端 Scope、生成方式与已加载工具组下发过滤后的工具清单；统一 Scope 解析函数从会话历史恢复已加载组与读取收敛状态；注入能力集摘要与快照版本，不把全部工具 / 全部节点细节无差别塞进 prompt；服务端工具按策略直接执行并回填结果，客户端工具继续走工具调用 / 结果回传；移除旧删除 / 整理确认轮次的专用流程。
- `web/src/features/canvas/root/`（`CanvasRoot` / `CanvasPanels` / `CanvasShellContext`）：以右侧悬浮 Card 非模态面板替代 AgentDrawer 的开关 / 挂载与布局接线。
- `web/src/features/canvas/agent/hooks/use-canvas-agent-stream.ts`：移除旧写操作确认 / 拒绝状态机（`pendingConfirm` / `respondToConfirm`），保留会话、流式、取消、撤销此轮与 `ask_user` / 生成授权结果处理。

### 删除

- `server/services/agent/tools/definitions.ts` 中手写的旧工具清单与 `web/src/features/canvas/agent/tools/executors.ts` 中按工具名分发的旧执行 switch（迁移完成后删除，不保留兼容层）。
- 服务端 `NODE_KINDS` 与前端 `TOOL_NODE_KINDS` 等重复节点类型列表。
- 旧 Agent 工具相关的重复 i18n、手写 schema 与死代码；不为旧工具名保留别名；旧会话中已落库的旧工具调用 / 旧工具名不迁移、不保证新 Trace 文案，历史只保留文本对话回放，旧工具轮不再执行。
- 现有自定义 Agent 展示组件（`ChatSectionView`、`ChatToolRound`、`ConfirmCard`、`Markdown` 等）与 `AgentDrawer` 抽屉外壳在迁移完成后删除，不保留兼容层。

### 非目标

- 不改变 Agent 的模型选择、调度、冷却、计费与平台协议（仍按 [admin-channels-models.md](../platform/admin-channels-models.md) 规则 16 等执行）。
- 不改变生成任务的模型选路、报价、计费、队列与配额实现；本 Spec 只定义 Agent 侧媒体工具的权限门控与接入方式。
- 不重写画布文档模型与实体补丁历史语义本身，但允许重构操作 / 保存协议以统一到新的命令与文档补丁契约；旧操作协议、旧字段名与兼容分支全部删除（历史语义参考 [canvas-entity-patch-history.md](canvas-entity-patch-history.md) 规则 4「与保存、上传、生成、时间线、Agent 的边界」）。
- 不实现多人实时协作的服务端画布命令服务；本 Spec 的命令契约保持传输无关，为后续服务端执行留出适配边界。
- 不把纯 UI 交互（展开面板、切换预览、视图控件开关等）自动暴露为 Agent 工具。

## 现状与问题（已验证事实）

- 服务端工具定义集中在 `server/services/agent/tools/definitions.ts`，使用 zod 手写每个工具的 schema 与描述；`NODE_KINDS` 与前端 `TOOL_NODE_KINDS` 重复维护。
- 前端 `web/src/features/canvas/agent/tools/executors.ts` 按工具名 switch 直接读写画布 store / 调用零散编辑动作；没有统一领域命令层。
- 节点类型、可读 / 可写字段、动作能力分散在 Web 节点定义、UI 命令注册表、Agent 工具定义与执行器之间，没有单一能力注册表。
- 工具没有策略分类（控制 / 只读 / 写 / 媒体 / 准备）、上下文过滤、确认元数据或缓存范围；工具全部下发。
- 写工具没有基于画布 revision / snapshotHash 的并发保护；Agent 基于历史或旧快照的写操作可能覆盖用户刚做的修改。
- 现有 UI 工具注册表（[canvas-node-tool-registry.md](canvas-node-tool-registry.md) 规则 1「节点定义（唯一来源）」与规则 2「命令与 placement（单一动作定义，多界面绑定）」）只服务 UI，与 Agent 工具不共享能力元数据。

## 业务规则

### 1. 共享节点能力注册表

1.1 每种节点类型在 `shared/canvas-capabilities.ts` 注册一个 `CanvasNodeCapability` 描述符，至少包含：

- `type`、展示名 / 描述、连接策略（可作源 / 可作目标 / 可作参考、接受的输入类型 / 输出类型）；
- 可读字段（`readableFields`）与可写字段（`writableFields`：字段路径、类型 / JSON Schema、范围 / 长度 / 枚举约束、给模型看的说明、是否支持空值清除、可选显式归一化规则）；
- 可执行动作（`actions`：动作 id、绑定领域命令 id、展示名、参数 schema、副作用类别 `read` / `write` / `media` / `prepare`、是否需要确认、`agent` 暴露元数据）；
- 创建默认值 / 默认尺寸（创建节点时由领域工厂使用）；
- 能力版本（用于能力集哈希与上下文缓存失效）。

1.2 Agent 暴露是显式元数据：

- `readableFields` / `writableFields` 中声明的字段自动进入通用读 / 写工具；未声明字段一律不可被 Agent 读写。
- `actions` 默认不暴露给 Agent；只有 `agent.exposed: true` 的动作才进入 Agent 能力面，且必须同时提供 `agent.description` 与可验证的参数 schema；缺少说明 / schema 的暴露声明视为注册表错误（启动 / 测试失败）。
- 纯 UI 动作（展开面板、切换视图、瞬时编辑态等）明确 `agent.exposed: false` 或不注册为能力动作。
- 收费 / 媒体类动作必须在描述符中声明 `sideEffect: media`；真正不可撤销或需要用户明确确认的动作声明 `requiresConfirmation`，不能依赖工具名或前端分支判断。可撤销的普通画布写操作（含删除 / 批量）不要求逐次确认。

1.3 单一来源：服务端 Agent 工具 schema（节点类型枚举、patch 字段、动作枚举与参数校验）、Web 节点定义 / 能力卡、状态投影与文档校验均从该注册表派生或引用；禁止维护 Agent 专属节点白名单或重复节点类型数组。Web UI 命令 / placement 注册表只保留展示、placement 与端口适配；涉及画布文档修改的命令执行转调共享领域命令，纯 UI 命令（视图开关等）留在 Web 层，不复制画布动作语义。

1.4 能力集暴露版本 / 哈希（例如 `capabilitySetHash`）；`canvas_list_capabilities` 返回节点类型、用途、连接约束、可读 / 可写字段与已暴露动作，供模型按需查询，不把所有能力细节常驻 prompt。

### 2. 工具策略注册表与上下文过滤

2.1 服务端每个 Agent 工具必须注册工具策略，至少包含：`kind`（`control` / `read` / `write` / `media` / `prepare`）、执行位置（`client` 客户端命令适配器 / `server` 服务端领域服务）、所属工具组（`canvas_core` / `canvas_ops` / `media` / `control`，见规则 3.6）、可见条件（是否需要画布上下文、是否需要特定能力 / 权限、工具组是否默认激活或已加载）、确认要求、缓存范围、终止性 / 回复提升等行为标记。工具定义与策略必须一一绑定，漏策略或漏绑定在注册 / 测试阶段直接失败。

2.2 工具列表按服务端推导的 `Scope`（画布是否存在、只读 / 写权限、生成方式、可用能力集、读取收敛状态、已加载工具组）过滤后下发给模型；业务代码禁止用工具名字符串做类别判断（确认、只读循环、终止性等均读策略 / 元数据）。

2.3 工具 schema 单一来源：参数校验与传给上游的 JSON Schema 从同一份 zod / 共享 schema 派生；服务端校验失败返回可纠正的错误信息，不把未校验参数直接透传给客户端执行。

2.4 工具结果结构化、简洁、可恢复：成功返回变更摘要、必要 id / revision 与新的 `snapshotHash`（写操作后模型可直接继续写入）；失败返回错误码与可操作原因；大对象（完整画布、长文本）通过只读工具分页 / 按需读取，不塞进写工具结果。
2.5 执行位置分流：`execute: client` 工具由服务端下发 tool_call、客户端命令适配器执行并回传 tool result；`execute: server` 工具（如 `media_get_task`、`load_tool_group`）由服务端直接调用领域服务执行，无需客户端往返；两类工具共享同一策略校验、结果格式、超时与错误处理，路由不得按工具名字符串特判。
2.6 所有工具调用的公共参数包含 `intent`（10~30 字操作说明），用于 Trace / 操作行向用户展示本次动作；`intent` 不进入领域命令执行，缺失按参数错误处理，模型每次调用必须提供。

2.7 **工具组渐进披露与 Scope 推导**：画布上下文中默认激活 `canvas_core`、`media`、`control` 组（无画布上下文时 `canvas_core` 工具仍受 `requiresCanvas` 过滤）；`canvas_ops` 默认不发送，模型调用 `load_tool_group` 后激活（规则 3.6）。不新增数据库字段或独立内存会话状态：加载动作作为普通工具调用 / 结果持久化在会话消息历史中，统一由 `server/services/agent/tools/tool-scope.ts` 提供的纯函数 `resolveLoadedToolGroups(history)` 扫描 `load_tool_group` 调用及对应成功 tool 结果推导；`resolveAgentToolScope(baseScope, history)` 同时计算已加载组与读取收敛隐藏（`hideReadTools`），并在 `/stream`、`/tool-result` 与服务端递归续轮三处统一使用，禁止各自实现。传入的 `history` 必须包含当前用户消息（初始 `/stream` 需在用户消息落库后重新读取，或显式合并当前 user 消息），避免把上一轮的读取收敛状态误用于新回合。同一会话内后续用户回合继续沿用已加载组（从会话历史恢复）；新会话、切换会话与页面刷新分别从空历史或对应会话历史恢复，不跨会话继承已加载组。工具注册顺序固定，加载组只在默认前缀之后追加，保持上游 prompt cache 前缀稳定。

2.8 非法 / 不可见工具调用（含调用未加载组中的已注册工具）返回结构化 `invalid_tool_arguments`；属于未加载组的工具必须附带 `suggestedGroups` 与「先调用 `load_tool_group`」的可操作提示，不执行、不静默忽略。

### 3. 工具面（通用写 + 专用领域工具）

3.1 **只读 / 发现 / 控制工具**：

- `ask_user`（`kind: control`）：缺少必要信息或需要用户选择时提出结构化问题（单选 / 多选 / 自由输入 / 可跳过）；客户端用 `Questionnaire` 展示，答案作为工具结果回传；不修改画布，不替代 `message_user` 的终态回复。
- `canvas_get_state`：返回当前画布 revision / `snapshotHash`、节点名册、连线、选区与视口；不返回节点完整正文 / 提示词。
- `canvas_get_node_detail`：按节点 id 批量读取能力注册表声明的可读字段与完整内容。
- `canvas_list_capabilities`：返回能力集版本 / 哈希、节点类型与用途、连接策略、可读写字段、Agent 已暴露动作及参数说明。
- `media_get_task`（`execute: server`）：按任务 id 查询当前用户 / 当前画布有权访问的媒体生成任务状态、结果或失败原因；只读工具，不修改画布。

3.2 **通用写工具 `canvas_apply_ops`**：用于简单节点数据修改与连线，支持 `add_node` / `update_node` / `connect_nodes` 等基础操作；工具层操作映射到领域命令（如 `node.create` / `node.update` / `node.connect`），由命令处理器产出 `shared/canvas-document-ops.ts` 文档补丁操作，参数 schema 由能力注册表派生：

- `update_node` 只允许能力注册表的可写字段，禁止任意 metadata、媒体 URL、任务状态等未声明字段；字段类型 / 范围 / 枚举按共享 schema 严格校验，非法值默认拒绝并返回错误；只有字段描述符显式声明的归一化规则（如比例就近档位）才可收敛并在结果中说明，不静默修改。
- 批量操作有上限（默认 50 个操作，超限拒绝并提示分批）并整批事务执行；任一操作不合法则整批失败，不产生半成品。
- 连线 `connect_nodes` 使用显式 `fromNodeId`（来源）→ `toNodeId`（目标）表达数据流方向（参考图节点 → 新生成节点），不提供方向含糊的 `connectTo` 便捷字段；`add_node` 不承担连线；ops 条目使用严格 schema，未声明字段（含旧 `connectTo` / `edges`）直接拒绝。
- 必须携带 `snapshotHash`；过期返回 `canvas.snapshot_stale`，模型需重新读取画布后再操作。
- 通用写工具不承担复杂工作流（批量结构化编辑、收费媒体生成、长任务）；这些走专用工具。

3.3 **通用节点动作工具 `canvas_node_action`**（归入 `canvas_ops` 工具组，默认隐藏，需经 `load_tool_group` 加载后可见）：用于执行能力注册表中 `agent.exposed: true` 且 `sideEffect` 为 `read` / `write` / `prepare` 的动作；参数为 `nodeId`、`action`、`params`，写类动作另需 `snapshotHash`；`action` 枚举与参数 schema 从能力注册表派生。`sideEffect: media` 动作不得经本工具执行，必须走媒体生成专用工具与生成方式 / Scope 校验。未声明暴露、未注册、缺少命令绑定或前置条件不满足的动作被拒绝，不执行。写类动作要求快照校验与（按描述符）`requiresConfirmation` 确认；`prepare` / `read` 动作按策略返回结果，不修改画布。

3.4 **专用领域工具**：仅在通用写 / 动作工具无法自然表达时新增（如复杂结构化文档编辑、批量生成、媒体生成、长任务控制）；必须走同一工具策略注册表与领域命令层，拥有明确参数 schema、确认与结果格式；不得为每个 UI 按钮新增工具。本期保留的语义工具（统一按领域命名，归入 `canvas_ops` 组，除注明外）：`canvas_delete_nodes`（删除节点）、`canvas_delete_edges`（删除连线）、`canvas_duplicate_node`、`canvas_move_node`、`canvas_arrange`、`canvas_set_viewport`、`canvas_select_nodes` 与 `canvas_node_action`；均直接执行、可随回合撤销。`message_user`（`control` 组，终态）与 `load_tool_group`（`control` 组，见 3.6）不属于画布操作组。

3.5 **媒体生成专用工具 `media_generate`**（`kind: media`，`execute: client`）：仅当生成方式为「自动生成」且服务端 Scope 允许媒体生成时可见；映射到 `media.generate` 领域命令；必须携带 `snapshotHash`，由客户端命令适配器校验当前画布快照与引用节点，按平台模型目录校验模型 / 参数 / 数量后调用平台生成提交接口（服务端做权限 / 配额 / 参数复核），提交生成任务并返回异步任务 id；结果与失败可通过 `media_get_task` 读取。支持可选 `referenceNodeIds`（按引用顺序的已有图片节点 id 列表）：执行层校验后自动建立「参考节点 → 当前生成节点」的连线并写入参考顺序，提交失败不留下半成品边；未传时按当前节点已有上游图片连线 + `refOrder` 派生参考图。生成方式为「手动生成」时工具不可见，Agent 只能通过通用写工具预填提示词。自动提交仍受平台配额、并发、超时与失败保护约束；模型选路、报价 / 计费、任务队列仍由平台生成链路负责，本工具只做 Agent 侧入口与权限校验。

3.6 **工具分域命名、分组与渐进披露**：

画布 / 媒体工具名按领域统一前缀（不做旧工具名兼容）；全局控制工具 `ask_user` / `message_user` / `load_tool_group` 保持无领域前缀。分组与默认激活范围固定如下：

| 工具组 | 默认激活 | 工具 |
| --- | --- | --- |
| `canvas_core` | 是（`canvas: true`） | `canvas_get_state`、`canvas_get_node_detail`、`canvas_list_capabilities`、`canvas_apply_ops` |
| `canvas_ops` | 否（按需加载） | `canvas_delete_nodes`、`canvas_delete_edges`、`canvas_duplicate_node`、`canvas_move_node`、`canvas_arrange`、`canvas_set_viewport`、`canvas_select_nodes`、`canvas_node_action` |
| `media` | 是 | `media_generate`（受 `requiresAutoGeneration` 过滤，仅自动生成模式可见）、`media_get_task` |
| `control` | 是 | `ask_user`、`message_user`、`load_tool_group` |

- 工具定义按领域拆分为 `server/services/agent/tools/definitions/` 下的 `canvas-core` / `canvas-ops` / `media` / `control` 模块与 `index.ts` 注册入口，原 `server/services/agent/tools/definitions.ts` 迁移后删除；注册顺序固定（`control` 基础工具 `ask_user` / `message_user` → `canvas_core` → `media` → `load_tool_group` → 已加载的 `canvas_ops` 追加在末尾），保证默认工具列表构成稳定的上游 prompt cache 前缀。
- 默认自动生成模式只发送核心画布、媒体、控制组（约 9 个工具，目标 schema 体积约 12–13KB，预算上限见规则 6.4）；手动模式隐藏 `media_generate`；`canvas_ops` 工具在加载前不发送。
- 新增 `load_tool_group`（`kind: control`，`execute: server`，`requiresCanvas: false`）：参数 `intent` + `groups`（至少 1 个，枚举当前可加载组 `canvas_ops` / `media`，未知组由 schema 拒绝）；执行层对每组校验当前 Scope 可加载性，全部可加载时返回 `{ loaded, alreadyLoaded }` 并持久化调用 / 结果，任一请求组在当前 Scope 不可加载则整次调用失败，返回 `{ error: "tool_group_unavailable", unavailable }` 且不激活任何组；幂等，重复加载返回 `alreadyLoaded` 不报错。不可在无画布上下文加载 `canvas_ops`；`media` 组默认已激活，加载时进入 `alreadyLoaded`，组内 `media_generate` 仍受自动生成模式过滤。
- 已加载组从会话持久化历史推导（规则 2.7）；模型需要删除 / 删除连线 / 复制 / 移动 / 整理 / 视口聚焦 / 选中 / 节点动作时，系统提示与 `load_tool_group` 描述必须明确要求先加载 `canvas_ops`；未加载时调用对应工具返回 `invalid_tool_arguments` 并带 `suggestedGroups`，不执行。

3.7 工具名称、描述、分组与动作枚举从注册表生成；新增可暴露动作时不再手写服务端工具定义与前端执行 switch。

### 4. 领域命令层（UI 与 Agent 单一执行路径）

4.1 画布修改统一经领域命令：每个命令声明 id、参数 schema、前置条件、校验、执行、结果、历史 origin / 撤销分组、保存意图、副作用类别与确认要求。UI 工具条 / 快捷键 / 右键菜单与 Agent 适配器调用同一命令实现。

4.2 Agent 执行器只做薄适配：校验工具参数 → 校验快照 / 权限 / 能力暴露 → 调用命令 → 把命令结果整理为工具结果；禁止在 Agent 执行器中直接改 store 或复制节点专属业务逻辑。

4.3 命令不依赖 React 组件、选中状态、当前打开的面板或 DOM；输入必须由显式节点 id 与参数决定，输出结构化结果；需要编辑器的动作必须通过命令显式打开对应编辑态或拒绝，不得假设 UI 已处于某状态。

4.4 同一 Agent 回合内的多次命令写入共用回合事务 / 历史 origin，用户一次撤销可回退整轮变更；命令失败不污染历史与保存状态。

4.5 命令契约保持传输无关：当前由客户端命令层执行；未来若画布切换为服务端权威执行，只替换 Agent 工具适配器 / 命令传输，不改变能力注册表、工具 schema 与 UI 调用面。
4.6 统一写协议信封：命令产生的文档补丁操作以统一批次提交，信封包含 `mutationId`（幂等回执）、`baseRevision`（文档 revision，服务端保存 / 并发校验）、`snapshotHash`（Agent 读取快照令牌，Agent 写工具必填）与 `operations`；整批事务应用，成功返回新 revision 与逐操作结果，失败返回结构化错误且不产生部分写入。UI 保存与 Agent 命令共用同一提交路径，不维护两套 revision / 回执逻辑。
4.7 文档补丁操作为目标值 / 幂等语义：字段使用 set / unset 目标值而非增量 delta，实体操作为 create / remove / replace；字段目标值重复应用结果一致，实体操作按 `mutationId` 回执重放幂等，重复创建同 id / 字段冲突 / 基线不匹配 / 非法文档结构返回结构化错误且不部分写入。客户端与服务端共用同一纯应用函数，不保留旧协议的 delta / 字段映射。

### 5. 权限与生成方式、快照并发

5.1 权限来源与冻结：画布 Agent 主界面只提供一个「生成方式」控件（手动生成 / 自动生成，默认手动生成），用户级默认 + 会话级覆盖；服务端在创建 / 续跑一轮时校验并冻结为 `Scope`，客户端不能自授或通过请求参数伪造。只读、媒体白名单等高级权限由账号策略 / 服务端 `Scope` 控制，不占主界面。权限变更即时影响下一轮调用，不追溯已冻结的当前轮。

5.2 生成方式（二选一）：

- **手动生成（默认）**：`media_generate` 不可见（`media_get_task` 仍可见用于查询已有任务）；Agent 只能通过通用写工具预填提示词 / 参数，用户自行点击生成。
- **自动生成**：允许 Agent 调用 `media_generate` 自动提交生成任务，受模型目录、配额、并发、超时与失败保护约束；仅服务端 Scope 允许媒体生成时可用；开启后仍展示使用的模型 / 参数 / 数量，执行结果异步可查。开启自动生成本身作为付费授权确认（首次开启或切换时展示费用提示 / 确认），不需要每次生成重复确认。

5.3 写工具（`canvas_apply_ops`、写类 `canvas_node_action`、`canvas_delete_nodes` / `canvas_delete_edges` / `canvas_move_node` / `canvas_arrange` / `canvas_duplicate_node` 等）与媒体生成工具 `media_generate` 必须携带最近一次读取得到的 `snapshotHash`；`snapshotHash` 由当前规范画布的 revision / 内容哈希派生，由只读工具返回。执行前由命令层比较当前画布与快照值；不一致拒绝执行并返回 `canvas.snapshot_stale`，不自动合并、不静默覆盖用户编辑。命令契约与文档补丁操作均使用同一 `snapshotHash` / 文档 revision 语义，不保留旧协议的字段映射。

5.4 画布写操作直接执行并纳入回合历史：创建 / 更新 / 移动 / 连线 / 复制 / 删除 / 整理等均可通过「撤销此轮」恢复，不设全局写审批或删除确认；只有付费媒体生成（不可撤销）由生成方式控制。用户拒绝开启自动生成时不得调用媒体工具；开启后失败 / 超时按平台任务语义处理。确认结果、工具调用与执行结果在同一会话中可追溯。

5.5 权限执行：Agent 不能调用未暴露动作、不能写不可写字段、不能越过生成方式 / 服务端 Scope 限制；服务端拒绝不可见工具调用，客户端命令层再次校验能力暴露、快照与业务规则。

5.6 幂等与重放：工具调用按调用 id / 快照校验结果处理重复回执；同一批操作失败不部分应用；批量写入不产生重复实体。

### 6. 上下文与模型协作

6.1 System 提示只保留 Agent 身份、工具使用规则与能力集摘要 / 版本，不枚举所有节点字段与动作细节；模型通过 `canvas_list_capabilities` / `canvas_get_node_detail` 按需发现。

6.2 工具描述与字段 / 动作说明是能力注册表的一部分；暴露动作必须写清楚「做什么、什么时候用、参数含义、是否需确认」；仅靠自动生成标签不足以作为高质量工具描述。

6.3 工具按 Scope + 工具组渐进披露：默认只发送核心工具，未加载的 `canvas_ops` 不进入请求；需要时由 `load_tool_group` 加载。不将全量能力 / 全量工具无差别塞入上下文；工具结果与画布快照遵守现有上下文预算。

6.4 **工具 schema 体积预算**：新增 `server/__tests__/services/agent/tools/schema-budget.test.ts` 按真实 `agentToolRegistry.getOpenAiTools(scope)` 输出的 `JSON.stringify` 字节数钉住预算，覆盖四类 Scope：默认自动生成、默认手动生成、读取收敛（`hideReadTools`）、加载 `canvas_ops` 后的完整工具集（`media` 组默认激活，不重复列“全部组”）。超出预算测试直接失败；预算常量必须显式修改并在注释说明构成与原因。改造前实测基线：自动生成 16 工具 / 18,638 字节，手动生成 15 / 16,238 字节，读取收敛 12 / 15,430 字节。实现常量（保留约 5% 余量）：默认自动生成 13,500 字节（实测 12,766 / 9 工具），默认手动 11,000（10,350 / 8 工具），读取收敛 10,000（9,547 / 5 工具），加载 `canvas_ops` 完整工具集 21,000（20,055 / 17 工具）；均不超过目标上限（14,000 / 22,000）。

### 7. 新功能接入约定

7.1 新增节点字段 / 生成参数：在共享能力注册表声明字段与约束（以及共享模型参数 schema）；通用 `canvas_get_node_detail` / `canvas_apply_ops` 自动支持，不需要新增工具或前端执行器分支。

7.2 新增节点动作：实现一次领域命令；在能力注册表声明动作、参数 schema、副作用与 `agent.exposed` 决策；若 `agent.exposed: true`，`canvas_node_action` 在加载 `canvas_ops` 组后自动可用（无需新增服务端工具定义 / 前端工具 switch）；复杂工作流才新增专用领域工具。

7.3 新增节点类型：在共享能力注册表声明节点能力与默认值；节点类型枚举、能力卡、通用创建 / 更新校验自动生效；Web 节点组件与 UI placement 仍由 Web 层实现，但不再复制字段 / 连接 / Agent 能力元数据。

7.4 纯 UI 功能不登记为可暴露动作；测试校验能力注册表完整性（字段说明、动作 schema、暴露动作必须有命令与确认元数据）、工具策略覆盖、服务端与客户端 schema 一致性。

### 8. Agent 前台 UI

8.1 全部采用 shadcn/ui 组件（采用 Radix 版本源码组件，不引入 Base UI 依赖）：不保留现有自定义 Agent 展示组件（`ChatSectionView`、`ChatToolRound`、`ConfirmCard`、`Markdown` 等），仅保留领域 hooks / 流式与会话状态逻辑；组件复制到 `web/src/components/ui` 并按本项目主题 token 适配，不直接依赖远端运行时；如组件需要额外的小型运行时依赖，先单独确认再引入。

8.2 布局形态：不使用 `AgentDrawer` / `Sheet` 抽屉；画布保持全宽，右侧悬浮一个 shadcn `Card` 形态的非模态 Agent 面板（顶部避开画布工具栏），左侧以自绘拖拽 / 键盘可调的竖向分隔条调整宽度（宽度范围 320–720px、桌面不超过视口 55%，记忆在本地 `localStorage`），打开时画布仍可交互；收起时保持组件挂载与会话状态，仅隐藏面板并显示角色入口。窄屏（移动端）改为全屏覆盖的 `Card`，不使用模态抽屉。面板内不再叠加遮罩，不再使用旧抽屉的绝对定位浮层。

8.3 组件映射：

- 会话布局与滚动：`MessageScroller`（流式跟随、历史锚点、加载历史不跳动、跳转消息）；
- 消息：`Message` + `Bubble`（消息头 / 尾、分组、折叠内容、对齐）；
- 工具调用 / 推理 / 状态轨迹：`Trace`（替代旧工具轮操作行，展示工具名、intent、参数 / 结果折叠、状态）；
- 系统提示 / 内联状态 / 分隔：`Marker`；
- 参考素材通过节点连线 / `media_generate` 的 `referenceNodeIds` 传递，不提供独立附件组件；
- `ask_user` 与多步选择：`Questionnaire`；
- 需要用户确认的动作（自动生成付费授权、声明 `requiresConfirmation` 的动作）：shadcn `AlertDialog`（展示变更摘要 / 参数 / 确认与取消）；
- 代码 / JSON 预览：`CodeBlock`；
- 输入区：`InputGroup` + `InputGroupTextarea` + `InputGroupButton`；模型选择使用 `ModelSelector`（保留的独立模型选择组件）；会话切换使用 `DropdownMenu`；
- 生成方式控件：一个 `DropdownMenu` 图标触发器（按当前模式显示手动 / 自动图标），菜单列出「手动生成 / 自动生成」两行选项（标题 + 说明 + 当前勾选）；切换为自动生成时用 `AlertDialog` 提示付费授权（展示将使用的模型 / 参数 / 数量与费用说明）；不再使用 `ConfirmCard`；
- 回合撤销：消息 `Message` footer 行内 `Button`。

8.4 生成方式在面板头部或输入区显式可见：只保留手动生成 / 自动生成一个控件；自动生成时提示会产生费用并展示服务端确认后的生效状态；切换自动生成使用 `AlertDialog` 做付费授权确认；`ask_user` 使用 `Questionnaire`。画布写操作不弹确认，直接执行并通过回合「撤销此轮」恢复；业务状态、生成方式与确认逻辑仍由 Agent 领域层持有，UI 只负责展示与交互，不复制工具策略判断。

8.5 所有替换组件需满足键盘操作、焦点恢复、屏幕阅读器标签与明暗主题；替换过程保持现有对话历史 / 会话切换 / 取消 / 撤销此轮行为；删除旧组件前须用浏览器走查覆盖桌面悬浮 Card 面板、窄屏全屏、流式滚动、历史加载、生成授权确认 / 拒绝、生成方式控件与模型选择。
8.6 消息正文 Markdown 使用 shadcn `Message` / `Bubble` 内容容器与 shadcn Typeset 样式体系（搭配受控 Markdown 渲染器）呈现，沿用现有安全清洗 / 白名单，禁止未清洗 HTML；流式增量更新不得整段重排导致跳动；旧自定义 `Markdown` 组件不保留。

8.7 **Agent 角色入口与账号角色图片**：画布右下角默认显示 Agent 角色入口（静态资源 `/agent/launcher-default.webp`），可拖拽或用方向键微调位置，位置按画布容器边界钳制并记忆在设备本地 `localStorage`；点击打开 Agent 面板，面板打开期间入口隐藏、收起后恢复上次位置。入口默认 `cursor: pointer`、拖动中 `cursor: grabbing`，无原生 `title` 悬浮提示，不随 hover / 拖动缩放。用户可在账号设置中上传自定义角色图片或恢复默认：静态图按原比例压缩至长边 ≤ 512px 并转 WebP；GIF 保留原文件直传，限制 ≤ 2MB 且长边 ≤ 1024px；账号级字段 `agentAvatarKey` 存储 key 并跨设备同步，通过 `ResolvedImage` 解析展示；引用登记到 `agent_avatar` 账本来源，恢复默认（`null`）时清空该来源账本。

### 9. 新增工具接入规范

9.1 **新增门槛**：优先复用 `canvas_apply_ops`、`canvas_node_action` 与共享能力注册表字段；仅当通用工具无法自然表达（复杂结构化工作流）、需要服务端直接执行（如 `media_get_task` / `load_tool_group`）、具备独立异步 / 长任务语义、需要权限门控或需要确认的动作时，才新增专用工具。禁止为单个 UI 按钮新增工具；纯 UI 功能不登记为工具或可暴露动作。

9.2 **工具元数据与命名**：新增工具必须在注册定义中声明 `name`、`group`（`canvas_core` / `canvas_ops` / `media` / `control`；新工具组须先更新本 Spec）、`kind`、`execute`、`requiresCanvas` / `requiresAutoGeneration` / `requiresConfirmation`（如适用）、`terminal` / `promoteTextToContent`（如适用）、`label`、`description` 与 `zodSchema`。命名统一 snake_case：画布工具 `canvas_<action>`（snake_case 动作名，如 `canvas_get_state` / `canvas_apply_ops` / `canvas_arrange`）、媒体工具 `media_<action>`，全局控制工具（`ask_user` / `message_user` / `load_tool_group`）不加领域前缀；禁止保留旧名别名。高级能力工具原则上归入 `canvas_ops` 或独立按需组，经 `load_tool_group` 加载；确需默认激活到默认工具组的工具必须在 Spec 中说明理由。

9.3 **描述与参数 Schema**：每个参数字段必须提供 `.describe()`，写清含义、类型 / 格式、范围 / 默认值与是否可选；`description` 必须说明工具做什么、何时使用、何时不使用、关键限制与必要示例。参数 schema 优先扁平、严格（`.strict()`），未声明字段直接拒绝；公共参数遵循 `intent` / `snapshotHash` 约定。新增或修改工具必须同步评估 schema 体积预算，不得无说明地膨胀或直接调高预算常量。

9.4 **执行、权限与结果**：`execute: client` 工具必须映射到领域命令层，前端执行器只做薄适配，禁止直接写 store；`execute: server` 工具必须在 `server-executor.ts` 注册并校验用户归属、会话 / 项目归属（如适用）与当前 Scope。客户端不能自授权限，服务端在工具可见性与执行时再次校验；付费 / 不可逆 / 需确认的动作必须写入策略元数据，不能按工具名判断。工具结果必须结构化、简洁，成功包含必要 id / 变更摘要 / 新 `snapshotHash`，失败包含可操作原因与错误码。

9.5 **同步修改清单**：新增或修改工具时必须一次性同步：
1. `server/services/agent/tools/definitions/` 对应领域模块与注册入口；
2. `server/services/agent/tools/server-executor.ts`（`execute: server` 工具）；
3. `web/src/features/canvas/agent/tools/executors.ts`（`execute: client` 工具的命令映射）；
4. `web/src/features/canvas/agent/tools/Meta.tsx`（图标、标题、`describe`、`terminal` / `promoteTextToContent` 集合如适用）；
5. 系统提示词与示例（模型使用方式有变化时）；
6. `server/__tests__/services/agent/tools/consistency.test.ts` 一致性测试；
7. `server/__tests__/services/agent/tools/schema-budget.test.ts` 工具 schema 体积预算测试；
8. 本 Spec 的工具表、分组表与验收项；
9. 权限、Scope、快照、失败与边界回归测试。

9.6 **禁止事项**：禁止按工具名字符串做业务类别判断（确认、只读收敛、终止性等统一读取策略元数据）；禁止服务端与前端维护两套参数 schema；禁止保留旧工具名兼容别名或双份执行路径；禁止绕过能力注册表 / 领域命令层直接操作节点数据；禁止未经说明提高 schema 预算上限。

## 技术影响

- 新增共享能力注册表与统一命令 / 文档补丁契约（`shared/canvas-commands.ts`、`shared/canvas-document-ops.ts`）；现有 `shared/canvas-operations.ts`、客户端保存链路与服务端 project-write 同步迁移，删除旧协议兼容层；服务端 Agent 工具定义改为派生式注册，工具策略成为确认 / 权限 / 过滤的单一来源。实现完成时同步更新 / 废弃旧操作与保存协议相关 Spec（[canvas-operations-convergence.md](canvas-operations-convergence.md)、[canvas-save-operations-sync.md](canvas-save-operations-sync.md)），注明本 Spec 为替代；未实现前不改动旧 Spec 状态。
- Web 节点注册表与 UI 命令注册表保留 UI 职责（图标、placement、偏好），节点能力元数据改为引用共享注册表，删除重复节点类型 / 字段定义。
- 客户端新增无头命令层，现有画布编辑动作逐步迁移；`executors.ts` 最终只保留工具调用适配，不保留旧工具名 switch。
- 上下文构建器注入能力集哈希与版本；工具结果增加快照版本与结构化错误码。
- 工具定义按 `definitions/` 领域模块拆分并注册领域分组；新增 `tool-scope.ts` 统一从历史推导已加载组与读取收敛，`/stream`、`/tool-result` 与服务端递归续轮共用；`server-executor` 支持 `load_tool_group`；新增 schema 体积预算测试（默认自动 / 默认手动 / 读取收敛 / 加载 canvas_ops 完整集）与分组一致性测试。
- 生成方式持久化（用户默认 + 会话覆盖：手动 / 自动），服务端按 Scope 与生成方式过滤工具并在工具调用时复核；Agent 前台全部改用 shadcn 组件，采用右侧悬浮 Card 可调整宽度非模态面板替代 AgentDrawer，删除旧自定义展示组件。
- 测试：能力注册表完整性、工具策略与分组覆盖、Scope / 已加载组历史推导、schema 体积预算与服务端 / 客户端一致性、快照冲突、生成授权拒绝、命令层回归、UI 与 Agent 同命令一致性。

## 异常与边界

1. 模型传入未声明字段、未暴露动作、不可写字段或未知节点：拒绝并返回可纠正错误，不忽略后继续执行。
2. 画布在 Agent 读取后被用户修改：写工具返回 `canvas.snapshot_stale`，模型重新读取后重试；不自动覆盖。
3. 动作需要编辑器或交互态（如打开裁剪 / 标注面板）：命令按自身能力执行或返回「需要用户操作」；不得依赖 UI 当前选中 / 面板状态。
4. 能力集升级导致工具 schema 变化：能力集版本 / 哈希变化使旧上下文失效；同一轮内以服务端当前注册表为准。
5. 自动生成授权 / 需确认动作被用户拒绝：结果明确为拒绝，模型不得重试或改用其他工具绕过。
6. 无画布上下文或只读模式：只暴露允许的只读 / 控制工具；写工具不可见，即使模型猜测工具名也被服务端拒绝。
7. 工具执行失败 / 超时：返回结构化错误，不留下部分写入或脏历史；命令层负责回滚。
8. 模型调用未加载组中的工具：不执行，返回 `invalid_tool_arguments` 并附带 `suggestedGroups` 与「先调用 `load_tool_group`」提示；模型加载后下一轮才可见。
9. `load_tool_group` 传入未知组由参数 schema 拒绝；合法但当前 Scope 不可加载的组使整次调用失败（返回 `tool_group_unavailable` 与 `unavailable`）且不激活任何组；只有成功持久化的加载结果（含 `loaded` 数组）才参与历史推导，失败或被中断的调用不生效。
10. 工具 schema 超出预算：预算测试失败并阻止合入；新增工具 / 字段必须精简描述或显式调整预算并说明理由。

## 验收标准

1. 能力注册表：所有内置节点类型均有能力描述；字段 / 动作元数据完整；暴露动作均有参数 schema、说明、命令绑定与确认 / 副作用声明；服务端与客户端不再存在重复 `NODE_KINDS` 列表。
2. 工具策略：所有注册工具均有策略与绑定；按 Scope（含已加载工具组）/ 只读权限 / 生成方式过滤后下发；client / server 执行位置按策略分流且不按工具名特判；无按工具名硬编码类别判断。
3. 通用写工具与协议：`add_node` / `update_node` / `connect_nodes` 映射到统一领域命令并产出新的文档补丁操作；`connect_nodes` 仅接受显式 `fromNodeId` → `toNodeId`，`add_node` 不承担连线；批量操作写前整体校验，任一操作不合法整批失败且无部分写入；UI 保存与 Agent 命令共用同一写协议信封（`mutationId` / `baseRevision` / `snapshotHash` / `operations`）；按能力注册表校验字段与连接规则；未声明字段 / URL / metadata 被拒绝；过期 `snapshotHash` 被拒绝且无部分写入。
4. 节点动作：只有 `agent.exposed: true` 动作可经 `canvas_node_action` 执行；未暴露动作被拒绝；UI-only 动作不出现在工具 / 能力卡中。
5. 命令层：UI 与 Agent 对同一动作调用同一命令实现；Agent 执行器无直接 store 写逻辑；同一回合操作可一次撤销。
6. 生成方式与权限：手动生成时 `media_generate` 不可见（`media_get_task` 仍可见），Agent 只能预填提示词；自动生成时媒体任务可提交并受配额 / 模型约束；切换自动生成有付费授权确认；画布写操作（含删除 / 整理）直接执行且可通过「撤销此轮」恢复；服务端 Scope 仍可拒绝未授权媒体 / 写调用。
7. 上下文：工具列表按上下文与工具组渐进披露过滤；能力发现工具返回版本 / 哈希与字段 / 动作说明；不把全量工具 / 全量能力无差别注入 prompt。
8. 前台 UI：会话、工具 Trace、问答、输入区、生成方式控件全部使用 shadcn 组件且无旧自定义展示组件 / 无 AgentDrawer；桌面为右侧悬浮 Card 可调整宽度非模态面板，窄屏为全屏；流式跟随、历史加载、生成授权确认 / 拒绝、键盘与屏幕阅读器行为通过走查。
9. 新功能接入演练：新增一个视频节点可写字段只需补能力注册表即可被 Agent 读写；新增一个视频节点动作只需实现命令并登记能力描述即可自动进入 `canvas_node_action`（或明确标记仅 UI 后不暴露）。
10. 旧 Agent 手写工具定义 / 执行 switch / 重复节点类型列表、旧 `shared/canvas-operations.ts` 操作协议与兼容字段全部删除，无兼容别名；相关测试、typecheck、lint、定向与全量回归通过。
11. 工具分域与渐进披露：画布 / 媒体工具名按领域前缀命名（全局控制工具除外）；`canvas_ops` 默认不发送，`load_tool_group` 加载后下一轮可见，且已加载组能从持久化历史跨请求恢复；未加载组调用返回 `suggestedGroups`；无画布上下文不可加载 `canvas_ops`；相关提示词、Meta、执行器与前后端测试同步更新。
12. Schema 体积预算：默认自动 / 默认手动 / 读取收敛 / 加载 `canvas_ops` 完整集四类 Scope 均有字节预算断言；超过预算测试失败；工具名与分组前缀规则有一致性测试。
13. 新增工具接入规范：每个新工具均符合规则 9（门槛、命名与分组、描述 / 严格 schema、执行与权限、同步清单与禁止事项）；一致性测试、Meta、执行器、提示词、预算测试与本 Spec 工具表同步更新，无旧名兼容别名。
14. Agent 角色入口与账号角色图片：默认角色图显示在画布右下角，可拖拽 / 方向键移动并按边界钳制、记忆本地位置；面板打开时隐藏、收起后恢复；账号设置支持上传 / 恢复默认；静态图压缩为 WebP、GIF 直传满足 2MB / 1024px 限制；`agentAvatarKey` 跨设备同步并登记 `agent_avatar` 引用账本。

## 待确认事项

1. 生成方式存储位置与管理员策略：规则按默认手动生成；用户级默认 + 会话级覆盖是否满足需求，是否需要管理员强制关闭自动生成。
2. 自动生成方式下是否需要单次 / 每日费用上限或预算提醒；开启自动生成时的付费授权确认文案与范围。
3. 确认 UI 采用 shadcn `AlertDialog`（自动生成付费授权 / 真正不可逆操作）与 `Questionnaire`（ask_user）；Agent 面板默认宽度 / 收起状态与会话状态保持、窄屏断点按实现阶段确定。
4. 画布是否长期保持客户端权威执行；若计划多人实时协作，应在何时把命令层迁到服务端权威执行（本 Spec 已保留传输无关边界）。
5. 工具 schema 预算的具体常量数值在实现后按实测结果写入测试并保留约 3–5% 余量；工具组默认激活范围按规则 3.6 执行，后续新增组需在规格中补充。

## 当前状态

- 2026-12-31 起草，状态「待确认」；同日按用户反馈收敛为只保留一个「生成方式（手动生成 / 自动生成）」控件（仅付费生成需要开关，其他画布写操作直接执行并可撤销）、补充媒体生成专用工具与 shadcn Agent UI 组件规范；未修改业务代码。待用户确认上述架构与待确认事项后，再拆分实现任务。

- 2026-12-31 实现进行中（未提交）：
  - 已完成：共享能力注册表、命令契约、文档操作模块迁移（旧 `shared/canvas-operations.ts` 删除）、工具策略 Scope 过滤、新工具面（`canvas_apply_ops` / `canvas_node_action` / `ask_user` / `generate_media` / `get_generation_task`）、客户端领域命令层与薄执行适配、`snapshotHash` 并发校验、服务端工具执行分流、生成方式控件与付费授权 AlertDialog、shadcn Agent 组件与右侧停靠可调整宽度面板；旧 AgentDrawer / 旧确认组件与旧工具名已删除。
  - 验证：根目录全量 Vitest（197 文件 / 2614 用例）通过；web 全量 Vitest 仅剩 `canvas-save-layering` 一项已修复，定向 agent / 架构测试 94 用例通过；`npm run typecheck` 与改动文件定向 ESLint 通过；浏览器已确认停靠面板渲染。
  - 2026-12-31 续完成：生成方式改为服务端持久化（`users.agent_generation_mode` 默认 + `agent_sessions.agent_generation_mode` 覆盖，迁移 `20261231130000_add-agent-generation-mode`），流式 / 续轮由服务端解析 Scope、忽略客户端伪造字段；保存链路统一信封新增 `baseRevision` / `snapshotHash`，过期返回 `canvas.snapshot_stale`（幂等 no-op 重放放行）；`text.copy` 作为首个 `agent.exposed` 动作接入 `canvas_node_action`；补充生成方式 / 服务端工具 / 快照 / 节点动作测试；`canvas-operations-convergence.md` 标为已废弃并注明替代，`canvas-save-operations-sync.md` 补充信封说明。
  - 浏览器走查：桌面右侧停靠面板渲染、生成方式切换与付费授权 AlertDialog（确认 / 取消、服务端持久化回读）、窄屏 375px 全屏面板已走查通过；ask_user 问卷、流式滚动 / 历史加载与真实 LLM 全链路未在浏览器走查（由组件与 hook 单测覆盖）。
  - 最终验证：根目录全量 Vitest 198 文件 / 2622 用例通过（3 文件跳过）；web 全量 Vitest 425 文件 / 4385 用例通过；`npm run typecheck`、改动文件定向 ESLint、`npm run check:spec-links` 通过；迁移 `20261231130000_add-agent-generation-mode` 与 `20261231130100-add-agent-generation-mode-comments` 已应用到开发库与测试库。
  - 2026-12-31 参照 `open-ai-canvas-main` 修复模型循环：同轮工具历史改为保留（此前每轮只保留当前工具结果，模型会“忘记”刚读到的内容而重复读取）；`canvas_apply_ops` 的 ops 条目改为扁平对象（去掉 anyOf 分支）；非法 / 不可见参数不再下发客户端执行，返回含 parameters / guidance / exampleArguments 的 invalid_tool_arguments 结果；新增同参只读缓存、读取预算与读取收敛（下一步临时隐藏只读工具）；系统提示补全手动生成流程、字段示例与纠错规则；同一回合工具调用聚合为一个 Trace。验证：根目录全量 198 文件 / 2628 用例通过，web 全量 425 文件 / 4386 用例通过，typecheck 与定向 ESLint 通过。同日修复自动生成对新建节点 `genSettings.modelKey` 为空的失败：根因是模型选择停留在展示层回退、未写入节点 JSON；现改为创建边界（`createNodeOfType`）与归一化边界把生效模型物化进 `genSettings.modelKey`（空 / 失效值写回），生成面板与 `generate_media` 只读节点持久化模型、不再各自回退。`generate_media` 提交成功后与生成面板共用 `finalizeSubmittedGeneration` 收尾（写 `taskBinding`、登记预生成历史事务、接入全局任务跟踪），任务监控据此连接 SSE 并在终态回填结果；新增 `generate-media.test.ts` 覆盖模型物化、拒绝空模型提交与 taskBinding 写入。同日补充：写命令成功结果回传最新 `snapshotHash`（避免更新提示词后继续用旧哈希提交失败）；`generate_media` 在节点已有 pending/processing 绑定时拒绝重复提交；工具描述与系统提示明确生成参数键名（image quality/resolution/ratio/n；video resolution/ratio/seconds/generateAudio/videoMode；text temperature/maxTokens/stream），修正模型误用 `duration` 导致 5s 时长被跳过的问题。另将停靠面板布局从 `ResizablePanelGroup` 改为画布 `flex-1` + 可拖拽 / 键盘调整的宽度分隔条（宽度记忆 localStorage），消除 React Flow 因 Panel 初始尺寸未定导致的 `error#004` 警告；窄屏仍为全屏覆盖。2026-12-31 接入思维链：服务端解析上游 `reasoning_content` / `reasoning` / `thinking` 增量，SSE 新增 `reasoning` 事件并持久化到 `agent_messages.reasoning`（迁移 `20261231160000_add-agent-message-reasoning`）；前端用官方 `Trace` / `TraceCollapsible` 展示流式与历史思维链。
  - 2026-12-31 修复参考图连线方向（参照 `open-ai-canvas-main`）：去掉 `canvas_apply_ops` 的 `add_node.connectTo` 与旧 `edges` 数组，`connect_nodes` 改为显式 `fromNodeId` / `toNodeId`，ops 条目严格拒绝未声明字段；`generate_media` 新增 `referenceNodeIds`，由执行层按「参考节点 → 当前生成节点」自动建边并维护 `refOrder`，未传时按上游连线 + `refOrder` 正确派生参考图（修正原先把 src 当节点 id 的问题）；同步更新系统提示、工具描述与回归测试。
  - 2027-01-01 方案更新（仅更新 Spec，未修改业务代码）：确定工具按领域前缀命名并分为 `canvas_core` / `canvas_ops` / `media` / `control` 四组；默认发送 `canvas_core` / `media` / `control` 三组，`canvas_ops` 通过新增服务端工具 `load_tool_group` 按需加载；已加载组由 `resolveLoadedToolGroups(history)` 从会话持久化历史推导，不新增数据库字段；新增 schema 体积预算测试与分组一致性测试要求。改造前实测基线：自动生成 16 工具 / 18,638 字节，手动 15 / 16,238 字节，读取收敛 12 / 15,430 字节；按旧工具名估算核心 + 媒体约 11.5KB，`canvas_ops` 约 7.2KB；改造后目标默认约 12–13KB（预算上限 14,000 字节），预算常量待实现后按实测写入。
  - 2027-01-01 补充规则 9「新增工具接入规范」与验收标准第 13 条：明确新增工具门槛、命名与分组、描述 / 严格 schema、执行与权限、同步修改清单与禁止事项（仅更新 Spec，未改业务代码）。
  - 2026-12-31 实现 Agent 角色入口与账号级自定义角色图片（未提交）：新增默认角色图资源、`users.agent_avatar_key` 迁移与 `agent_avatar` 引用账本来源；设置页支持静态图压缩 / GIF 直传与恢复默认；角色入口支持拖拽 / 方向键定位、边界钳制、本地位置记忆与面板打开隐藏。
  - 2027-01-01 实现工具分域、渐进披露与 schema 预算（未提交）：工具定义拆分至 `server/services/agent/tools/definitions/`（`canvas-core` / `canvas-ops` / `media` / `control` + `index.ts` 固定注册顺序），注册器增加 `group` 元数据与工具组过滤；工具名统一改为 `canvas_*` / `media_*` 前缀（`ask_user` / `message_user` / `load_tool_group` 保持无前缀）；新增 `load_tool_group` 服务端工具（全有或全无加载，失败返回 `tool_group_unavailable`）；新增 `tool-scope.ts` 从历史推导已加载组与读取收敛并在 `/stream`、`/tool-result`、递归续轮共用；未加载组工具调用返回 `suggestedGroups`；系统提示、工具描述、Meta、执行器、所有测试同步更新；新增 `tool-scope.test.ts`、`schema-budget.test.ts` 及分组/一致性/路由回归测试。验证：根目录 server 全量 200 文件 / 2653 用例通过（3 文件跳过）；web 全量 426/427 文件、4406 用例通过，唯一失败为与本次无关的既有 `AdminAuditLogsPage.test.tsx` 日期单元格选择问题（隔离复跑仍失败）；`npm run typecheck`、定向 ESLint、`check:spec-links` 通过；工具 schema 实测 9/12,766、8/10,350、5/9,547、17/20,055 bytes。
  - 仍待用户确认：Spec 状态保持「待确认」，未自行改为「已确认 / 已实现」；自动生成是否需要管理员强制关闭与费用上限（待确认事项 1、2）未实现；工具分域 / 渐进披露 / 预算测试已实现但尚未完成人工验收与提交。
