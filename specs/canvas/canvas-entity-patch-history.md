# Canvas Entity Patch History（实体级 patch 撤销 / 重做）

状态：已实现

决策记录：2026-12-29 起草；同日架构复审定稿：运行态字段从文档实体分离、历史只覆盖文档内容（移除 `minimapVisible` / `snapEnabled`）、统一状态转换记录器、空条目可按 token 从任意栈位移除、手势在提交时成步且取消不产生条目。2026-12-29 用户回复「确认方案」，确认本文与文末四项已确认事项，状态由待确认改为已确认；本轮先完成 [canvas-operations-convergence.md](canvas-operations-convergence.md) 的实现，本文待后续实现，实现完成后按本文修订 [canvas-undo-redo-integrity.md](canvas-undo-redo-integrity.md) 与 [canvas-autosave-history-semantics.md](canvas-autosave-history-semantics.md) 的对应条款。2026-12-30 按用户明确指示完成预览走查后状态改为已实现。

## 目标

1. 撤销 / 重做历史从「双栈整份画布快照」改为「实体级 before/after 引用补丁 + 顺序补丁」：每个条目只持有发生变化的文档实体引用和变化时的顺序 id 列表，不持有整份 `nodes` / `edges`，不克隆、不做深比较。
2. 把文档内容实体与运行态 / UI 状态从根上分离：历史只观察文档内容转换，不靠字段黑名单修补引用差异；选中、测量、拖拽 / 缩放瞬态、上传瞬态等不进入文档实体。
3. 用单一历史记录器接管所有文档写入转换：离散动作、连续写入合并、显式事务（拖拽 / 缩放 / 上传 / 生成 / Agent / 时间线会话）都由同一套状态转换与补丁累积机制产生条目，不允许多套压栈栈帧散落在调用点。
4. 保留现行产品语义：一步撤销粒度、300ms 连续输入合并、同步批量合并、时间线会话一条、Agent 回合整撤 / 无变更补偿、预生成快照、上传替换独立步、统一撤销守卫、撤销不恢复视口、选中清空、悬空编辑宿主清理、`markDirtyUndo`、项目切换清空历史、栈深 50。
5. 不引入服务端历史 / 跨刷新持久化；文件生命周期仍由服务端引用账本管理，不做客户端资源 retain。

## 与现有 Spec 的关系

本文获确认后修订：

- [canvas-undo-redo-integrity.md](canvas-undo-redo-integrity.md)：数据结构、`HistorySnapshot` / 双栈 / `popIfTop` 引用语义由本文的补丁条目、token 与统一记录器替代；规则 1（不恢复视口）、2（Agent 回合即时占位与无变更补偿）、3（方向键微调）、4（离散必成步 + 批量守卫）、5（预生成快照）、6（统一守卫 + 编辑态清理）、7（replace 上传撤销链）的产品语义保留，数据承载与记录入口按本文实现；「`minimapVisible` / `snapEnabled` 随快照恢复」被本文规则 1.6 取代为不进入历史（环境 / 视图开关不随撤销变化）。
- [canvas-autosave-history-semantics.md](canvas-autosave-history-semantics.md)：规则 1–4 继续有效（保存意图、防抖、撤销与自动保存延迟、本地记录）；本文只替换历史条目存储与恢复，不改变保存链路与 `markDirtyUndo`。保存快照从历史类型拆出，独立命名为 `CanvasSaveSnapshot`，仍含 `viewport`。
- [canvas-save-operations-sync.md](canvas-save-operations-sync.md)：保存链路使用的 `HistorySnapshot` 类型引用改为独立保存快照类型 `CanvasSaveSnapshot`；其余不变。

未获确认前现行实现与 Spec 保持原状。

## 背景（只读调查事实，2026-12-29）

1. 现行 `history-store.ts` 以 `undoStack` / `redoStack` 保存完整 `HistorySnapshot`（`{ nodes, edges, viewport, minimapVisible, snapEnabled }`），上限 50；`popIfTop(snapshot)` 按引用相等判断栈顶；`version` 单调递增。`restoreSnapshot()` 用旧数组整体 `setNodes` / `setEdges`，恢复 `minimapVisible` / `snapEnabled` 而非 viewport。
2. 现行压栈点分散：`canvas-document-store` 的 `maybePushHistory`（`skipHistory` / `forceHistory` / 同步 `withHistoryBatch` / 300ms 节流 / 时间线 scope）+ 显式调用（拖拽开始、缩放提交、编组 / 解组 / 布局、整理动画前、排列、方向键微调、Agent 首个工具前直接 `push`、生成提交预生成快照、上传替换前）。
3. 运行态字段（`selected`、`dragging`、`resizing`、`measured`、React Flow 测量字段）直接挂在文档节点上；快照与 restore 清选中来消除污染。保存链路另有 `stripRuntimeFields` 清理。历史若直接比较原始实体引用会把选中 / 测量变化误判为文档变化。
4. 参考实现 `use-canvas-history.ts` 用按 id 的 before/after 引用（缺失表示不存在）、仅顺序变化时记录 `beforeOrder/afterOrder`、引用不等即变化；它有全局 180ms 去抖，本仓不能采用（离散操作必须独立成步，不可被去抖吞并）。
5. 现行已知小代价：Agent 回合无变更而用户中途编辑时 `popIfTop` 失败残留无效步；生成失败时若预生成快照不在栈顶则残留无效步。根因是「只能按引用弹栈顶」；token 条目化后可在无净变化时按 token 移除任意位置的空条目（不影响其上方条目与 redo 栈顺序）。
6. Agent 回合语义：首个画布工具前占栈位并立即 `push`（记录 `pushVersion`），用户中途编辑压在其上，回合结束无变更 `popIfTop`；用户中途编辑使 `version` 增长导致「撤销此轮」按钮置灰（现行正确语义）。预生成 / 上传 / 生成守卫均依赖单一栈与 `version`。

## 范围

### 新增 / 修改

- `web/src/features/canvas/stores/history-store.ts`：`HistoryEntry { token, patch }`、双栈、`version`、`push(entry)`、`undo()/redo()`、`cancelEntry(token)`、`clear()`；不再保存完整快照。
- `web/src/features/canvas/stores/history-patch.ts`（纯模块）：`EntityChange<T> { id, before?, after? }`、`EntityPatch<T> { changes, beforeOrder?, afterOrder? }`、`CanvasHistoryPatch { nodes?, edges? }`；`diffHistoryStates(before, after)`、`applyHistoryPatch(document, patch, direction)`、顺序 / 稳定引用合并辅助。
- 新增 `web/src/features/canvas/stores/history-recorder.ts`（或与 document store 同层的记录器）：统一接收文档状态转换与历史策略（`skip` / `step` / `coalesce` / `transaction`），维护活动条目、300ms 连续窗口、token 与净变化判定；对 document store 暴露事务 API。
- `web/src/features/canvas/stores/canvas-document-store.ts`：文档状态分为「规范文档实体」与「运行态 overlay」；所有写入经统一提交入口携带历史策略与原因；提供事务 API（见规则 2）；保存 / 历史都从规范文档投影取数，不共享可变对象。
- 视图 / React Flow 投影层：`root/CanvasSurface.tsx`、`nodes/*`、`shared/memo-canvas-node.ts` 等从规范文档 + overlay 投影得到 React Flow 节点（保留 `selected` / `measured` / `dragging` 等字段供现有组件使用）；React Flow 的 `onNodesChange` 将 position / dimensions 等文档变化写回文档 store，将 select / measure / drag 瞬态写 overlay，不再污染文档实体。
- 调用点迁移（全部改用统一记录器 / 事务 API，删除直接 `push(snapshot)`）：拖拽 `use-canvas-pointer.ts`、缩放 `resize-session.ts`、`use-group-operations.ts`、`use-tidy-animation.ts`、`canvas-edit-actions.ts`（排列 / 微调）、`use-canvas-agent-stream.ts`、`use-generation-submit.ts`、`upload-pipeline.ts`、`use-sse-task-monitor.ts`、`use-editable-title.ts`、时间线编辑器 scope、`use-canvas-keyboard.ts` 等。
- `shared/canvas-edit-actions.ts`：`undoAction` / `redoAction` / 恢复入口改为 `applyHistoryPatch`；保留守卫、取消整理动画、悬空编辑态清理、时间线同步 `unknown`、清选中、`markDirtyUndo`、被删时间线宿主清理。
- 相关测试与浏览器走查。

### 非目标

1. 不持久化撤销栈到 IndexedDB / 服务端，不跨刷新 / 跨设备恢复历史。
2. 不引入字段级字符 diff / 三方合并 / 协同历史 / 版本历史；补丁粒度是文档节点 / 边实体及顺序，不逐字段合并并发写入。
3. 不改变 `HISTORY_MAX_SIZE = 50`、`markDirtyUndo` 保存延迟、生成中 / 媒体编辑面板打开的撤销统一拦截。
4. 不把 `viewport`、`minimapVisible`、`snapEnabled`、选中等视图 / 环境状态纳入历史；它们继续走保存 / 本地偏好链路（见规则 1.6）。
5. 不做参考项目的 `retainNodeHistory` 外部资源保留：本仓媒体字段为存储 key / URL 字符串，文件保留由服务端引用账本管理。

## 业务规则

### 1. 文档实体与历史补丁模型

1.1 **文档实体与运行态分离**：document store 的 `nodes` / `edges` 只保存规范文档实体（与保存 / 加载规范化后的持久化内容同域，节点 / 边对象不可变、无 `selected` / `dragging` / `resizing` / `measured` / `positionAbsolute` 等运行态字段，无 `data.upload` 瞬态；连线外观 `style` / `markerEnd` 等非文档展示字段仍在规范投影中剔除）。运行态由独立 overlay / session / RF 投影层持有，投影到节点组件时合并，不写回文档实体。历史、保存、撤销应用都只面向规范文档实体，从而引用不等即文档变化，不需要运行态字段黑名单。

1.2 历史补丁类型：

```ts
type EntityChange<T> = { id: string; before?: T; after?: T }; // 缺失表示该状态不存在
type EntityPatch<T> = {
  changes: EntityChange<T>[];
  beforeOrder?: string[]; // 仅当文档实体 id 顺序变化时记录
  afterOrder?: string[];
};
interface CanvasHistoryPatch {
  nodes?: EntityPatch<AnyNode>;
  edges?: EntityPatch<AnyEdge>;
}
interface HistoryEntry {
  token: object; // 稳定身份（事务 / 补偿凭证）；对象引用即身份
  patch: CanvasHistoryPatch;
}
```

1.3 每个条目描述两个文档状态之间的实体差异：`before` / `after` 直接持有规范文档实体对象引用（对象不可变，存储层不原地修改）；不克隆、不做深拷贝 / 深比较；`before === after`（引用相同）视为未变化。删除 / 新增以缺失一侧表达。未出现在 `changes` 的实体与顺序原样保留。

1.4 顺序补丁：仅当 `nodes` / `edges` 的 id 序列相对基线变化（新增 / 删除 / 重排 / 组归位）时输出 `beforeOrder` / `afterOrder`；应用时按目标顺序恢复这些实体，其他实体按现有相对顺序补位；无顺序补丁不改当前顺序。组节点「先于成员」规范化仍由文档 store 既有规则保证。

1.5 补丁生成 `diffHistoryStates(before, after)`：按 id 建索引（O(n + m) 引用扫描）；`before` 无 `after` 有 → 新增 `after`；`after` 无 `before` 有 → 删除 `before`；两侧均有且引用不同 → 记录 `before` + `after`；顺序按 id 序列比较；只返回有变化的实体。纯函数不读 store、不做结构深比较。

1.6 历史只覆盖文档内容（`nodes` / `edges`）。`minimapVisible`、`snapEnabled` 是视图 / 环境开关，不作为历史内容，撤销 / 重做不改变它们；`viewport` 不进入历史且始终不恢复。视图开关变化继续通过保存链路写入文档顶层字段（`set_field`），与撤销互不影响。

1.7 历史应用 `applyHistoryPatch(document, patch, direction)`：`undo` 以 `before` 为目标、`redo` 以 `after` 为目标；生成新的 `nodes` / `edges` 数组，未涉及实体保持当前对象引用（最大化 React Flow / `memoCanvasNode` bail），涉及实体按目标引用替换 / 插入 / 删除并按顺序补丁排位；只提交规范文档状态，运行态 overlay 不变（选中清空由恢复动作显式执行）。`before` / `after` 缺失对应删除 / 插入；对已处于目标状态的实体幂等。应用不写历史、不触碰保存意图以外内容。

1.8 栈深上限 50：push 截断最旧条目并清空 redo；`undo` / `redo` 在双栈间移动同一 `HistoryEntry`（同一 token 与 patch，不重新 diff）；`cancelEntry` / `clear` 正常清理；`version` 在栈内容变化（push / 成功 undo / 成功 redo / 非空 cancel / clear）时递增。空差异不 push、不递增 `version`。

### 2. 统一记录器与历史策略

2.1 所有规范文档写入经 document store 的提交入口完成，由 `history-recorder` 观察状态转换并生成 / 更新条目；调用点不再自行构造快照或直接 push。提交入口接收历史策略（事务作用域写入携带 token）：

   - `skip`：瞬态 / 非历史写入（上传瞬态、任务绑定反馈、保存回填、AI 内部中间态等由既有规则明确 skip 的写入）；不进入任何活动条目，也不改变活动条目的基线。
   - `step`：离散动作（创建 / 删除 / 粘贴 / 连线 / 改名 / 配色 / 排列 / 方向键离散调整 / 上传替换 / 离散生成动作等）；提交后立即生成一个条目，并先定稿任何未结束的连续合并条目。
   - `coalesce(key)`：连续写入（打字、方向键长按微调等）；首个转换开启待定条目并捕获基线；同一 key 在 300ms 窗口内的后续转换继续写文档并由记录器在定稿时按基线→当前文档生成一份补丁，窗口到期 / 遇到 `step` / 事务开始 / undo / redo / 项目切换时定稿。合并窗口不吞并离散动作。
   - `transaction`：由调用方显式 `beginHistoryTransaction()` 创建 token 并注册活动条目；该事务通过专用作用域写入方法标记归属的文档写入累积到该条目（`skip` 写入永不进入任何条目，即使发生在事务执行期间）。条目在 begin 时占据撤销栈顶（保留 Agent 回合即时占位的时间序），后续用户 `step` 条目压在其上；事务 commit 时按该条目累积的实体变化定稿，cancel 时若条目无净变化则按 token 从栈中移除（见 2.4）。

2.2 事务内累积规则：活动条目为每个被本事务修改的实体记录首次 `before`（事务基线中该实体状态）与最新 `after`（该实体当前规范引用）；只记录被本事务作用域写入的实体，不把期间其他用户 `step` 写入的实体并入本事务条目（同一实体被双方先后修改时，按线性顺序：用户条目记录其 before/after，事务条目对同一实体保留首次 before 与事务最后 after；撤销栈自上而下回滚仍保持时间序，用户中途编辑导致 `version` 增长使「撤销此轮」置灰的既有门控不变）。事务 commit 生成 `CanvasHistoryPatch`；与基线无差异（空补丁）视为无变化并移除空条目。

2.3 各类动作的条目边界（统一由事务 / 策略表达，不再有散落 push）：

   - 拖拽节点：手势开始 `beginHistoryTransaction`；松手提交文档位置（一次提交）后 commit；手势取消 / 无位置变化 cancel，不产生条目。
   - 缩放：session 开始时 begin；提交尺寸时一次文档写入后 commit；取消不产生条目。
   - 整理动画：动画期间只做预览（DOM / rAF 或既有 session），不逐帧写文档；落位时一次写入文档并 commit；被打断 / 取消时放弃动画预览与事务，不产生条目（统一为「动画不写文档、提交才成步」）。若整理在取消时已不可逆写入了部分位置，必须先按基线恢复文档再 cancel，使文档与历史一致。
   - 编组 / 解组 / 组内布局 / 排列 / 粘贴 / 删除 / 连线：动作内所有同步写入包在一个事务（或 `withHistoryBatch` 转译为事务）后 commit 为一条目；重复写入同一实体合并。
   - 微调 / 连续输入：`coalesce`，一次连续会话一个条目。
   - 时间线编辑会话：以时间线宿主会话为 key 的长事务，首次合法写回开启 / 接入条目（会话内所有后续写回、内部撤销重做合并同一 `after`）；会话结束 / 换宿主 / 项目切换 / undo / redo 前定稿；历史恢复引起的写回标记 `skip` 不进入条目。
   - Agent 回合：首个画布工具前 begin 并立即占栈位（记录 `pushVersion`）；执行器写入以该 token 的事务作用域累积；正常结束 / 出错 / 停止 commit；无净变化时 cancel（按 token 移除空条目，无论用户条目是否压在其上）；用户中途编辑按 `step` 压在其上；「撤销此轮」version 门控语义不变。Agent 回合结束定稿时若期间有后续用户条目，只更新事务条目自身的 patch（位于栈中其原位置），不调整栈序。
   - 生成预生成快照：提交生成任务前 begin 并占位（基线为生成前文档）；绑定写入 / 结果回填（成功）以事务 scope 累积或 `skip` 后由 commit 定稿（成功时条目保留，撤销移除结果）；失败 / 取消且文档回到基线时 cancel，按 token 移除空条目（无论是否栈顶）；若失败时文档已有其他变化导致非空，只保留净变化（通常为绑定清理后为空）。预生成 token 按 taskId 登记在模块级注册表，项目切换 `clear` 时清空。
   - 上传替换 / 更换内容：写入上传瞬态前 begin 占位；瞬态与成功回填的中间写入以事务 scope 更新（条目 after 随最终结果定稿，瞬态字段不属于规范实体，不污染补丁）；成功后 commit 作为独立撤销步（撤销回替换前；空节点首次上传后撤销回到空节点）；失败回滚后文档回到基线时 cancel 移除空条目。
   - 视图开关 / 视口：`skip` 且不进历史（规则 1.6）。
   - undo / redo 应用：以 `skip` 写文档并抑制记录器，防止编辑器同步回调再入栈（沿用 runSuppressed 并增加 recorder applying 标志；同步恢复期间标记，微任务 / 下一个宏任务前保持抑制，覆盖 Tiptap / 时间线迟到 `onUpdate`）。

2.4 **按 token 取消**：`cancelEntry(token)` 仅在活动条目净变化为空（无补丁差异）时允许：从 undo 栈中按 token 移除该条目（可在栈中任意位置，不要求栈顶），不影响其余条目的补丁与相对顺序；若 `token` 对应条目已有净变化，则拒绝取消（调用方应先按业务逻辑提交或回滚文档至基线后再 cancel；禁止静默丢弃有变化的条目）。`popIfTop` 旧 API 与引用比对删除，不再存在「非栈顶残留无效步」。若条目已因 undo/redo 离开活动态，`cancelEntry` 返回 false 不操作。

2.5 恢复后的抑制：`applyHistoryPatch` 直接以 `skip` 提交规范文档；记录器在恢复调用栈与后续微任务 / 定时器抑制窗口内忽略编辑器 / 时间线同步写回产生的转换；窗口结束后以当前文档作为后续条目基线。抑制不是吞异常：任何真实用户输入在窗口后写入仍正常成步。

2.6 `clear()`：项目采纳 / 项目切换 / 断线重连清空历史（沿用现行规则）清空双栈、所有活动 / 待定条目与预生成 token 注册表、递增 `version`、释放文档实体引用；旧项目 token 迟到的 commit / cancel 必须因世代 / 项目 id 不匹配而拒绝。

### 3. 撤销 / 重做恢复语义

3.1 统一入口：`undoAction()` / `redoAction()` 先过既有统一守卫（有生成中节点或媒体编辑面板打开时不可用；菜单 / 键盘 / AgentDrawer 入口同源）；通过后：

   1. 取消正在进行的整理动画；
   2. 弹出条目取目标补丁（undo 取 before / redo 取 after），双栈移动同一 `HistoryEntry`；
   3. 清理因本次恢复将消失的实体对应的编辑态宿主（`NODE_UI_STATE_KEYS`，时间线宿主被删同时清 `timelineNodeId`）；
   4. 时间线同步状态置 `unknown`（宿主被删则清空）；
   5. `applyHistoryPatch`（`skip`）写规范文档；
   6. 清空选中 overlay（不改文档实体）；
   7. `markDirtyUndo()`（保存延迟沿用）；
   8. `version` 按实际栈变化递增。
   不恢复 viewport、minimap、snap、面板开关、选中态或运行态 overlay（编辑态仅清理悬空宿主）。

3.2 部分回滚：只回滚条目 `changes` 覆盖的实体及受影响的顺序；条目创建后到达的其他实体写入（例如异步生成结果回填到无关节点、尺寸测量等文档写入）不被撤销覆盖。对同一实体在条目之后的写入会被该条目的 before/after 覆盖（实体级撤销语义）；此类写入应通过对应生成 / 上传 / Agent 事务进入同一逻辑动作或由守卫 / 线性栈序表达，不引入字段级合并。

3.3 恢复结果对象引用稳定：未在补丁中的实体保持当前引用；`before` / `after` 中的对象直接复用历史持有的不可变引用，历史栈与新文档共享对象但不允许后续原地修改（store 不可变写边界保证）；被选节点因 overlay 清空可能产生投影对象更新，不改变文档实体引用。

3.4 顺序与重复应用：补丁按 id 查找当前实体；目标状态为不存在则删除（不存在则忽略）；目标存在则放入 / 替换（按顺序补丁定位，无顺序补丁时已有实体保持原相对位置，新增追加到目标顺序中由 id 列表指定的位置或末尾）。应用后必须满足 `isValidCanvasDocument`；应用中发现非法状态（重复 id / 非法对象）属于历史或文档写入缺陷，记录错误并回滚本次恢复而不吞掉。

### 4. 与保存、上传、生成、时间线、Agent 的边界

4.1 保存链路使用独立的保存快照（当前文档规范实体 + viewport + minimapVisible + snapEnabled + agentModel，经清洗 / 规范化），不依赖历史条目；撤销后保存意图仍由 `markDirtyUndo` 触发，历史不直接调保存器。

4.2 文档 store 只暴露规范文档读取给保存与历史；运行态 overlay 不被保存、不被历史、不被 `applyHistoryPatch` 触碰。节点组件需要 `selected` 等字段时由 React Flow 投影层合并；投影层不把运行态写回文档。

4.3 上传瞬态（`data.upload`）与运行态测量不属于规范文档实体，既不入补丁也不出现在保存快照；上传事务的条目只包含最终文档内容变化（新增媒体字段 / 节点等）。`data.taskBinding` 属于持久化文档数据，按生成业务事务进入预生成条目（绑定写入 / 结果回填以事务 scope 累积，成功 commit；失败回滚至基线后 cancel）。规范文档投影对字段的取舍与保存清洗使用同一字段域定义，历史侧不另做特例。

4.4 时间线 scope：用户 / 编辑器合法写回进入时间线事务条目；历史恢复导致的时间线内容变化置同步 `unknown` 并按 `skip` 不新开条目；项目切换清活动条目与时间线 scope。

4.5 编辑面板 / 选中态不进历史；恢复后仅清理失效宿主，不重新打开面板、不恢复输入焦点。

## 技术影响

- 规范文档与运行态 overlay 分离是核心前提：document store 的 `nodes` / `edges` 类型为规范实体，不包含选中 / 测量 / 拖拽 / 上传瞬态字段；`CanvasSurface` / 节点组件使用投影层生成的 React Flow 节点（保留现有字段名与组件契约，避免大改节点 UI）。`onNodesChange` 按 change 类型分流：position / dimensions 等可持久化字段写文档（带历史策略 / 事务），select / measure / drag 等只写 overlay；React Flow 投影节点的引用稳定，只有文档实体或对应 overlay 变化时才变化。
- `normalizeCanvasDocument` / 保存清洗与规范文档投影共用同一字段域定义，避免「文档实体」出现第二套字段名单；历史补丁不依赖字段黑名单。运行态 overlay 与文档拆分的具体 store 形态（独立小 store 或 document store 内分离字段）以实现时最小职责边界为准，但规范文档实体不允许含运行态字段。
- `history-recorder` 与 document store 同层并作为唯一写入转换观察者；历史 store 保持纯数据结构（双栈 / version / token 查询），不导入 React、保存器或节点组件。事务 / coalesce 调度只依赖状态转换，不复制各动作业务逻辑。
- 外部不再导出 `HistorySnapshot` 给历史；保存快照类型独立为 `CanvasSaveSnapshot`，仅由保存链路使用。`features/canvas/index.ts` 不导出历史内部结构。
- 迁移所有 `historyStore.push(snapshot)` / `popIfTop(snapshot)` / `takeCanvasSnapshot` 历史用途调用点；grep 验收无残留快照式历史 API。测试覆盖 `history-store` 新 API、`history-patch` 纯函数、记录器 / 事务 / coalesce / cancelEntry、文档 overlay 分离、所有既有撤销产品用例、保存 / 时间线 / Agent / 生成 / 上传回归、浏览器走查。
- 性能：补丁 diff 只在每次提交 / 定稿对本次转换的实体索引做 O(n) 扫描；`applyHistoryPatch` 只创建新数组并替换涉及引用，不整表克隆；拖拽 / 缩放预览不写文档 store、不触发 diff。

## 异常与边界

- 条目覆盖的实体在条目之后又被写入：撤销按条目 before / after 恢复该实体（实体级语义），无关实体保留；依赖既有守卫与业务事务保证同一逻辑动作内的连续写入进入同一条目或按线性栈序处理。
- 空差异提交（只有 overlay / 标记 skip 写入）：不 push、不清 redo、不递增 version；活动条目定稿为空时丢弃并释放 token。
- 事务内先改后回基线：commit 生成空补丁 → 视为无变化并移除占位条目，不消耗撤销步 / 不改变 version（视同 cancel）。
- `cancelEntry(token)` 调用时条目已有非空补丁：拒绝并告警，由调用方按业务处理（不得悄悄改变栈序）；调用时 token 不存在 / 已非活动：返回 false 无副作用。
- 项目切换 / 会话过期：`clear()` 清空双栈、活动事务、coalesce 定时器、预生成 token 注册表并递增世代；迟到提交 / 取消因世代不符丢弃。迟到编辑器回调在抑制窗口内被忽略，窗口后不再能对应旧项目 token。
- 恢复期间编辑器 / 时间线回写：统一 `skip` + applying 抑制；恢复完成后若编辑器产生真实用户修改，正常按新转换记录。
- 历史恢复使 `nodes` / `edges` 中实体非法：`applyHistoryPatch` 与 document store 校验拒绝，恢复动作回滚到应用前状态并记录错误，不留下半套文档。
- 补丁恢复遇到缺失 id 的删除 / 已存在的新增：按目标状态幂等处理（删除缺失忽略、新增已存在则替换为 after），属于正常线性历史结果，不视为异常。
- 50 条上限淘汰旧条目：释放 before/after 引用，旧实体可被 GC；被当前文档仍引用的对象继续由文档持有。

## 验收标准

1. 纯函数：`diffHistoryStates` 正确生成新增 / 删除 / 修改节点与边、顺序变化 / 不变化补丁，引用未变不产生变更；`applyHistoryPatch` 正反应用得到精确前后文档，未涉及实体引用保持不变，顺序恢复符合规则 1.4；空补丁 / 重复应用正确；不克隆 / 不深比较（可通过引用相等与 spy 验证）。
2. 文档与运行态分离：选中、测量、拖拽 / 缩放瞬态、上传瞬态写入不改变规范文档实体、不产生历史条目；保存快照与历史都不含运行态字段；React Flow 投影仍提供现有节点组件所需字段，既有节点交互 / 选中 / 拖拽 / 缩放测试通过。
3. 记录器语义：离散动作在连续窗口内仍独立成步；连续输入 / 方向键微调 300ms 内合并为一步；同步批量合并为一条目；时间线会话一条；事务 commit 生成单补丁、cancel 无条目、空 commit 自动移除；`cancelEntry` 可移除任意栈位的空条目且不改变其余条目顺序，非空条目拒绝取消；`version` 仅在真实栈变化时递增。
4. Agent / 生成 / 上传：Agent 回合即时占位（首个工具前）、用户中途编辑压其上、无净变化按 token 移除空条目、「撤销此轮」version 门控不变；预生成成功保留为一步、失败 / 取消不残留无效步；上传替换独立撤销链（空节点上传 → 撤销回空节点；更换内容 → 撤销回替换前），中间瞬态不入补丁；以上场景不依赖栈顶也能正确清理空占位。
5. 恢复语义：统一守卫拦截 / 置灰；撤销不恢复 viewport / minimapVisible / snapEnabled / 面板 / 选中；只回滚补丁覆盖实体，保留无关异步写入；恢复后编辑态宿主无悬空、时间线同步 `unknown`；`markDirtyUndo` 保存触发不变。
6. 所有现有画布 / 时间线 / Agent / 生成 / 上传 / 保存测试、类型检查、lint 与串行全量测试通过；grep 无旧快照历史压栈 / `popIfTop` 生产调用；浏览器走查关键路径（连续编辑、拖拽取消、Agent 回合、生成失败、上传替换、时间线）记录通过。

## 已确认事项

以下 4 项于 2026-12-29 随用户回复「确认方案」确认（均按本文推荐方案）：

1. **规范文档实体与运行态 overlay 分离**：文档 store 不再把 `selected` / `measured` / 拖拽 / 上传瞬态写入文档实体，React Flow 投影层合并运行态；历史因此只需引用比较、无需字段黑名单。
2. **历史只覆盖文档内容**：`minimapVisible` / `snapEnabled` 不再随撤销恢复（视图 / 环境开关与文档内容分离）；`viewport` 继续不恢复。
3. **手势与整理动画只在提交时成步**：拖拽 / 缩放取消不产生条目；整理动画不逐帧写文档、落位一次提交，打断 / 取消不产生条目。
4. **事务内用户中途编辑的线性化语义**：Agent / 生成 / 上传事务占位后用户可继续编辑；空事务条目可按 token 移除（即使不在栈顶），同一实体冲突按线性栈序回滚（实体级，不做字段级合并）。

## 当前状态

- 2026-12-29 用户确认方案（状态「已确认」）。已按确认版本完成实现（工作区改动，**尚未提交**；状态保持「已确认」）：
  - 数据模型：`stores/history-patch.ts`（`HistoryEntry { token, patch }`、`EntityPatch` / `CanvasHistoryPatch`、`diffHistoryStates` / `applyHistoryPatch`；直接比较规范文档实体，无运行态字段黑名单、无应用期运行态合并；引用比较 + 小对象结构比较；应用只替换涉及实体、保持未变化引用）；`stores/history-store.ts` 改为补丁双栈（`pushEntry` / `reserveEntry` / `updateEntryPatch` / `cancelEntry(token)`（空补丁任意栈位移除）/ `undo` / `redo` / `clear`，版本号仅在真实栈变化递增）。
  - 规范文档实体与运行态彻底分离：`types.ts` 的 `CanvasDocumentNode` / `AnyEdge` 在类型层剥离 `selected` / `dragging` / `resizing` / `measured` / `className` 与连线外观；`stores/canvas-runtime-store.ts` 独立持有选区（节点 / 边）、React Flow 实测尺寸与上传会话态（原 `data.upload` 迁出文档）；`shared/flow-projection.ts` 在 CanvasSurface 边界生成 `FlowNode` / `FlowEdge`，未变化实体保持引用；`canvas-document-store` 的节点 / 连线恒为规范实体，加载归一化边界剥离运行态键与旧上传瞬态；`normalizeDocumentPayload` / 保存器 / 历史 / 剪贴板共用同一规范字段域，保存器只剔除未解决上传占位，不再二次清洗运行态字段；`CanvasSaveSnapshot` 独立命名并由 `takeCanvasSnapshot` 返回。
  - 上传运行态：`upload-pipeline` 经 `canvas-runtime-store.setUpload` 维护占位 / 失败 / 原地替换会话态；节点组件与资源管理器订阅运行态；`isUnresolvedUploadNode` 依据运行态上传表判定保存占位剔除；撤销 / 重做恢复内容时清空被改动节点的在途上传会话，迟到的版本化回填不再写入。
  - 记录器：`stores/history-recorder.ts` 统一观察 document store 写入转换：step / 300ms coalesce / `withHistoryBatch` 同步批量 / `historyScope` 会话合并 / 显式事务 `beginHistoryTransaction`（reserve、absorbAll、absorbSkip）、`withHistoryToken`、`commitHistoryTransaction`、`cancelHistoryTransaction`；空补丁不占栈；事务 commit 读取实时文档过滤本事务触达实体；Agent / 预生成 / 上传替换 / 拖拽 / 缩放 / 整理全部迁移到事务或自动写入记录。
  - 写入整合：`canvas-document-store` 的 setNodes / setEdges / addNodes / addEdges / updateNodeData / updateNodeVisual / removeNodes / removeEdges 统一捕获 before/after 调记录器，并暴露实时文档读取给事务；`canvas-edit-actions` 的 undo / redo 改为应用补丁并保留取消整理动画、清选中、清理悬空编辑宿主、时间线同步 unknown、不恢复视口与 `markDirtyUndo`；`minimapVisible` / `snapEnabled` 不再进入历史。
  - 调用点迁移：`use-group-operations`（直接动作 + withHistoryBatch / forceHistory）、`use-canvas-pointer`（拖拽 absorbAll 事务，松手含归属变化的成员移动合并为一条）、`resize-session`（移除快照依赖，提交时写运行态 measured + 文档 style）、`use-tidy-animation`（整理 absorbAll 事务、取消不产生条目）、`use-canvas-agent-stream`（回合预留条目 + withHistoryToken 吸收工具写入）、`use-generation-submit` / `use-sse-task-monitor` / `generation-cancel`（预生成事务 token，成功定稿、失败/取消回滚绑定后取消占位）、`upload-pipeline`（replace 上传事务 token，瞬态与回填吸收、成功定稿、失败回滚取消）、`session-events` 项目采纳清空并重置记录器。
  - 测试与验证：新增 `history-patch.test.ts`（4 例）与重写 `history-store.test.ts`；更新 canvas-store / canvas-edit-actions / resize / agent undo / generation submit / SSE monitor / upload replace / derived-node history / 选区 / 几何 / 渲染 / 上传管道等测试；最终 web 全量 Vitest 421 文件 / 4297 用例通过（4 workers 串行任务内执行）、typecheck 通过、变更文件 ESLint 通过；真实浏览器在既有 172 节点画布完成加载 → 选中节点（运行态选区、工具条出现）→ 点击工具条「信息」打开检查器 → 刷新后仍为「已保存」的 sanity 检查，无当前运行时报错。
  - 2026-12-29 复审修复：删除未使用的边选区 API（`setEdgeSelection` / `applyEdgeSelection`）与运行时 `pruneNodes`，统一为 `pruneEntities(nodeIds, edgeIds)`（删除节点 / 连线时同步清理选区、实测、上传态）；撤销 / 重做同时丢弃被改动节点的实测尺寸；上传替换失败改为精确替换 data / style（避免 merge 回写残留上传期新增字段）；上传管道会话切换清空运行态上传表；修复 ContextMenu / ConnectionSideRail / DeletableEdge 跨 store 读取选区导致的过期闭包；新增删除实体运行态清理与关联边高亮动态回归测试。
  - 2026-12-29 第三轮复审修复：absorbAll 手势期间并发的 scoped 事务 / 时间线会话（historyScope）写入从手势补丁中排除，避免同一实体被两个条目重复回滚；skipHistory 写入仍不进入同步批量，吸收顺序固定为显式 token → 会话 scope → absorbAll → skipHistory → 同步批量 → 连续合并；预留事务条目增加 pending 标记，未定稿前 undo / redo 与菜单可用态均不消费空占位（定稿经 `commitEntry` 解除）；运行态清理下沉到 document store `setNodes` / `setEdges` 写入边界（所有删除路径统一覆盖）；整理动画无可动画节点时释放预留 absorbAll token；新增对应回归测试。
  - 2026-12-29 第五轮复审修复：上传会话中止时删除未完成占位节点、精确回滚原地替换内容并取消其预留历史事务（避免空占位节点残留为普通节点）；新增合并订阅 hook `hooks/use-canvas-derived.ts`，ConnectionSideRail / DeletableEdge 仅订阅各自宽度 / 高亮布尔原语，CanvasContextMenu 仅订阅选区布尔 / 单选图片 src 原语，恢复逐项渲染粒度并避免常驻菜单随节点变化重渲染。
  - 2026-12-29 第六轮复审修复：框选取消 / 恢复快照写选区前按当前文档过滤已删除节点与连线，避免运行态选区复活已删实体并挂载幽灵工具条；合并订阅 hook 仅监听选区变化，实测尺寸 / 上传态变化不再唤醒全部轨道、连线与常驻菜单订阅者。
  - 2026-12-29 第七轮复审修复：React Flow select 变更写运行态选区前按当前文档节点 / 连线过滤，避免渲染器迟到变更复活已删实体；上传管道订阅运行态上传表，节点删除 / 撤销 / 会话清空后同步释放失败重试上下文（File 与本地预览 URL 不再等下一次上传惰性回收）。
  - 未覆盖：未做针对撤销 / 重做、拖拽取消、Agent 回合、生成失败、上传替换、时间线会话的专项真机交互走查（相关自动化回归通过）；`canvas-undo-redo-integrity.md` 正文产品规则未逐条改写，仅由本文与实现承接。
  - 2026-12-30 预览走查（既有 77 节点画布，拦截保存）：点击节点标题选中后运行态选区生效并出现工具条；工具条「信息」打开检查器，显示节点规范 JSON（不含 `selected` / `measured` / 上传等运行态字段）；右键「删除」后节点 77→76 且选区清空，Ctrl+Z 恢复至 77；右键「创建副本」后 78 并选中新节点 id，Ctrl+Z 恢复 77；Ctrl+A 多选 77 个节点出现多选工具条，Esc 清空选区；刷新后仍为「已保存」。拖拽取消 / Agent 回合 / 生成失败 / 上传替换 / 时间线会话未在本次预览专项走查（自动化回归覆盖）；按用户 2026-12-30 指示状态改为已实现（代码仍在工作区未提交）。
