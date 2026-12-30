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

1.3 每个条目描述两个文档状态之间的实体差异：`before` / `after` 直接持有规范文档实体对象引用（对象不可变，存储层不原地修改）；不克隆、不做深拷贝 / 深比较；`before === after`（引用相同）视为未变化，引用不同时仅做 `data` 一层浅比较与 `position` / `style` 等小对象结构比较，等价重建不产生补丁。删除 / 新增以缺失一侧表达。未出现在 `changes` 的实体与顺序原样保留。

1.4 顺序补丁：仅当 `nodes` / `edges` 的 id 序列相对基线变化（新增 / 删除 / 重排 / 组归位）时输出 `beforeOrder` / `afterOrder`；应用时按目标顺序恢复这些实体，其他实体按现有相对顺序补位；无顺序补丁不改当前顺序。组节点「先于成员」规范化仍由文档 store 既有规则保证。

1.5 补丁生成 `diffHistoryStates(before, after)`：按 id 建索引（O(n + m) 引用扫描）；`before` 无 `after` 有 → 新增 `after`；`after` 无 `before` 有 → 删除 `before`；两侧均有且引用不同且不满足上述浅层等价 → 记录 `before` + `after`；顺序按 id 序列比较；只返回有变化的实体。纯函数不读 store、不做深比较。

1.6 历史只覆盖文档内容（`nodes` / `edges`）。`minimapVisible`、`snapEnabled` 是视图 / 环境开关，不作为历史内容，撤销 / 重做不改变它们；`viewport` 不进入历史且始终不恢复。视图开关变化继续通过保存链路写入文档顶层字段（`set_field`），与撤销互不影响。

1.7 历史应用 `applyHistoryPatch(document, patch, direction)`：`undo` 以 `before` 为目标、`redo` 以 `after` 为目标；生成新的 `nodes` / `edges` 数组，未涉及实体保持当前对象引用（最大化 React Flow / `memoCanvasNode` bail），涉及实体按目标引用替换 / 插入 / 删除并按顺序补丁排位；只提交规范文档状态，运行态 overlay 不变（选中清空由恢复动作显式执行）。`before` / `after` 缺失对应删除 / 插入；对已处于目标状态的实体幂等。应用不写历史、不触碰保存意图以外内容。

1.8 栈深上限 50：push 截断最旧条目并清空 redo；`undo` / `redo` 在双栈间移动同一 `HistoryEntry`（同一 token 与 patch，不重新 diff）；`cancelEntry` / `clear` 正常清理；`version` 在栈内容变化（push / 成功 undo / 成功 redo / 非空 cancel / clear）时递增。空差异不 push、不递增 `version`。

### 2. 统一记录器与历史策略

2.1 所有规范文档写入经 document store 的提交入口完成，由 `history-recorder` 观察状态转换并生成 / 更新条目；调用点不再自行构造快照或直接 push。提交入口接收显式历史来源 `{ history: HistoryOrigin }`（缺省按 `coalesce`；不再依赖时间窗口 / token 栈推断归属）：

   - `skip`：瞬态 / 非历史写入（上传瞬态、任务绑定反馈、保存回填、AI 内部中间态、后台归一化等由既有规则明确 skip 的写入）；不进入任何活动条目，也不改变活动条目的基线。
   - `step`：离散动作（创建 / 删除 / 粘贴 / 连线 / 改名 / 配色 / 排列 / 方向键离散调整 / 上传替换 / 离散生成动作等）；提交后立即生成一个条目，并先定稿任何未结束的连续合并条目。
   - `coalesce`：连续写入（打字、方向键长按微调等）；首个转换开启待定条目并捕获基线；300ms 窗口内的后续转换继续写文档并由记录器在定稿时按基线→当前文档生成一份补丁，窗口到期 / 遇到 `step` / 事务开始 / undo / redo / 项目切换时定稿。合并窗口不吞并离散动作。
   - `batch`：由 `withHistoryBatch(fn)` 创建同步批量 token，回调内所有写入显式传该 token，整批只生成一个条目（空批不占栈）。
   - `scope`：时间线编辑会话等长期合并作用域；会话激活时同一 scope 的写入始终累积为一个条目（忽略 `force`）；无活动会话时 `force` 按独立 `step` 处理，否则按 `coalesce`。
   - `transaction`：由调用方显式 `beginHistoryTransaction()` 创建 token 并注册活动条目；只有显式携带该 token 的写入才归属该条目（`skip` 写入永不进入任何条目，即使发生在事务执行期间）。拖拽 / 整理也以预留事务占位并逐帧携带 transaction token；条目在 begin 时占据撤销栈顶（保留时间序），后续用户条目压在其上；事务 commit 时按该条目累积的实体变化定稿，cancel 时若条目无净变化则按 token 从栈中移除（见 2.4）。

2.2 事务内累积规则：活动条目按**字段路径级归属**记录本事务写入——每次显式 transaction 写入比较本次转换的 before/after 实体，按路径把变化累积到 owned 实体（以事务基线实体为起点，只应用本事务写入路径，不吸收同一实体上的并发用户编辑）；`coalesce` / `batch` / `scope` 条目同样按各自 origin 的转换累积 owned 实体（不按整份文档 diff 重建补丁），`skip` 写入不进入任何活动条目，但会把本次转换同步进已定稿历史快照与活动 coalesce / scope / batch / transaction 累积器的 before/after（不进入补丁差异），避免撤销任意条目回退异步尺寸 / 元数据 / 归一化等结果；历史恢复写入使用独立 `restore` origin，不进入历史也不反向改写历史快照；提交时用「事务基线实体 → owned 实体」生成该实体补丁。重叠事务按开启顺序叠加快照：先开启事务的并发写入会同步叠加到后开启活动事务的基线 / owned 快照（不进入其补丁差异），后开启事务位于栈上方；位于活动事务上方的已有条目由预留事务写入的快照同步更新；`skip` 写入同步叠加到所有活动事务快照，避免撤销事务回退异步结果。事务基线之后由其他来源新建的实体不归本事务所有（忽略本事务对它的修改 / 删除），顺序补丁只由本条目自身创建 / 删除的实体决定。事务在用户步骤之后写入同一实体时，将本次写入差异同步进该事务之后创建的历史快照（含 redoStack，节点与边采用同一实体快照同步语义）；事务删除实体时从这些快照移除对应节点、边与关联连线。用户条目与事务条目各自保留自身变化，撤销/重做顺序保持线性；与基线无差异（空补丁）视为无变化并移除空条目。

2.3 各类动作的条目边界（统一由事务 / 策略表达，不再有散落 push）：

   - 拖拽节点：手势开始 `beginHistoryTransaction`；松手提交文档位置（一次提交）后 commit；手势取消 / 无位置变化 cancel，不产生条目。
   - 缩放：session 开始时 begin；提交尺寸时一次文档写入后 commit；取消不产生条目。
   - 整理动画：独立入口以预留事务逐帧写入（显式 transaction origin，不产生多条历史），正常落位后 commit 为一条补丁；被打断 / 取消时先恢复动画起点、把起点同步进事务之后的历史快照（含动画期间被删除节点的删除步骤快照）并强制取消预留事务，绝不残留 pending 占位。调用方已持有外层历史事务（Agent 回合）时改为同步落位一次写入，避免动画帧晚于外层事务定稿。
   - 编组 / 解组 / 组内布局 / 排列 / 粘贴 / 删除 / 连线：动作内所有同步写入包在一个事务（或 `withHistoryBatch` 转译为事务）后 commit 为一条目；重复写入同一实体合并。
   - 微调 / 连续输入：`coalesce`，一次连续会话一个条目。
   - 时间线编辑会话：以时间线宿主会话为 key 的长事务，首次合法写回开启 / 接入条目（会话内所有后续写回、内部撤销重做合并同一 `after`）；会话结束 / 换宿主 / 项目切换 / undo / redo 前定稿；历史恢复引起的写回标记 `skip` 不进入条目。
   - Agent 回合：首个画布工具前 begin 并立即占栈位（记录 `pushVersion`）；执行器写入以该 token 的事务作用域累积；正常结束 / 出错 / 停止 commit；无净变化时 cancel（按 token 移除空条目，无论用户条目是否压在其上）；用户中途编辑按 `step` 压在其上；「撤销此轮」version 门控语义不变。Agent 回合结束定稿时若期间有后续用户条目，只更新事务条目自身的 patch（位于栈中其原位置），不调整栈序。
   - 生成预生成快照：提交生成任务前 begin 并占位（基线为生成前文档）；绑定写入 / 结果回填（成功）以事务 scope 累积或 `skip` 后由 commit 定稿（成功时条目保留，撤销移除结果）；失败 / 取消且文档回到基线时 cancel，按 token 移除空条目（无论是否栈顶）；若失败时文档已有其他变化导致非空，只保留净变化（通常为绑定清理后为空）。可重试下载失败：首次生成定稿失败步；重试下载事务基线已是失败态，再次可重试失败取消重试事务不压入额外撤销步。终态结果写入后通过历史快照同步更新引用本轮生成中绑定的全部条目（不依赖内存 token，刷新后无 token 的 pending 任务同样生效）；终态按 `taskId:startedAt` 去重（SSE / 对账重复送达只落地一次；成功清空绑定后同 taskId 的迟到重复终态同样忽略）；节点删除期间终态到达保留预生成事务与快照，撤销删除恢复绑定后终态重新落地；完成结果已写入事务后即使探测期间节点被删除 / 重新生成也定稿保留结果步；`taskBinding` 快照更新按 taskId 作用于双栈全部同任务条目（含更早失败条目），不按当前 token 截断；终态历史快照变换只作用于仍登记的活动预生成 token，不因 token 缺失而改写全部历史。预生成 token 按 taskId 登记在模块级注册表，项目切换 `clear` 时清空。
   - 上传结果只写异步派生字段（`src` / 尺寸 / `fileSize` / `source` 等），不覆盖用户在途修改的标题；标题只在占位创建时初始化。上传替换 / 更换内容：上传前 begin 占位；上传预览 URL / 预览尺寸只写运行态 overlay（投影到 React Flow 节点样式与 measured 覆盖；预览期的 DOM 尺寸回传不写入运行态 measured），不写规范文档与历史；成功后以事务 origin 回填最终 data/style 并 commit 作为独立撤销步（撤销回替换前；空节点首次上传后撤销回到空节点）；失败 / 放弃时文档从未被瞬态污染，直接 cancel 移除空条目（期间用户编辑保留）。
   - 新建节点上传（create / derived sink）：占位节点与连线创建为一条 step；异步上传结果到达时同步刷新所有引用该节点的历史快照（创建条目与期间的用户编辑条目），撤销中间编辑不回退结果、重做恢复最终内容；失败 / 中止时移除对应占位节点条目。失败占位的重试上下文（原始 File、本地预览、失败运行态、在途重试版本）绑定占位创建历史条目 token：撤销只摘除运行态并保留上下文，重做 / 撤销删除恢复节点时按在途状态重新挂载上传中态或失败遮罩与重试入口；条目被淘汰 / 清空后若节点仍在画布则转为节点生命周期，节点消失或丢弃 / 重试成功 / 会话切换时释放资源。
   - 视图开关 / 视口：`skip` 且不进历史（规则 1.6）。
   - undo / redo 应用：以 `skip` 写文档并抑制记录器，防止编辑器同步回调再入栈（沿用 runSuppressed 并增加 recorder applying 标志；同步恢复期间标记，微任务 / 下一个宏任务前保持抑制，覆盖 Tiptap / 时间线迟到 `onUpdate`）。

2.4 **按 token 取消**：`cancelEntry(token)` 仅在活动条目净变化为空（无补丁差异）时允许；栈深上限淘汰最旧已定稿条目，活动事务的 `pending` 占位不参与淘汰（避免异步定稿失去栈位）：从 undo 栈中按 token 移除该条目（可在栈中任意位置，不要求栈顶），不影响其余条目的补丁与相对顺序；若 `token` 对应条目已有净变化，则拒绝取消（调用方应先按业务逻辑提交或回滚文档至基线后再 cancel；禁止静默丢弃有变化的条目）。预留事务（预生成 / 上传替换）在终态清理时允许显式 `force` 移除自身占位：并发用户编辑由各自历史条目承载且终态会同步清理旧快照中的进行中绑定，force 仅丢弃该预留占位不丢失用户变更。`popIfTop` 旧 API 与引用比对删除，不再存在「非栈顶残留无效步」。若条目已因 undo/redo 离开活动态，`cancelEntry` 返回 false 不操作。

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

4.3 上传瞬态（`data.upload`、替换上传的预览尺寸 / 预览 URL）与运行态测量不属于规范文档实体，既不入补丁也不出现在保存快照；上传事务的条目只包含最终文档内容变化（新增媒体字段 / 节点等）。`data.taskBinding` 属于持久化文档数据，按生成业务事务进入预生成条目（绑定写入 / 结果回填以事务 scope 累积，成功 commit；失败回滚至基线后 cancel）。规范文档投影对字段的取舍与保存清洗使用同一字段域定义，历史侧不另做特例。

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
  - 2026-12-30 复审修复：整理动画取消恢复动画起点并释放 absorbAll 事务（不再残留插值位置）、帧写入纳入事务作用域；移除 absorbSkip「唯一活动事务」猜测兜底，未显式 token 的 skipHistory 写入不再被吸收；absorbAll 记录被写实体并过滤并发 scoped 实体；同步批量 / 会话合并 / forceHistory 空步关闭连续合并窗口；上传新建占位条目在成功 / 重试 / 丢弃 / 中止后刷新 after（撤销重做恢复最终内容）；替换上传节点在途删除 / 换绑时释放预留事务；可重试下载失败先定稿预生成条目、重试点击开启新事务；后台 genSettings 归一化改 skipHistory；手势期间键盘与撤销重做守卫；补充对应回归测试。
  - 2026-12-30 预览走查（既有 77 节点画布，拦截保存）：点击节点标题选中后运行态选区生效并出现工具条；工具条「信息」打开检查器，显示节点规范 JSON（不含 `selected` / `measured` / 上传等运行态字段）；右键「删除」后节点 77→76 且选区清空，Ctrl+Z 恢复至 77；右键「创建副本」后 78 并选中新节点 id，Ctrl+Z 恢复 77；Ctrl+A 多选 77 个节点出现多选工具条，Esc 清空选区；刷新后仍为「已保存」。拖拽取消 / Agent 回合 / 生成失败 / 上传替换 / 时间线会话未在本次预览专项走查（自动化回归覆盖）；按用户 2026-12-30 指示状态改为已实现（代码仍在工作区未提交）。
  - 2026-12-30 根因改造：文档写入历史来源改为显式 `HistoryOrigin`（`coalesce` / `step` / `skip` / `scope` / `batch` / `transaction`），document store 写入统一经 `{ history }` 选项传给记录器，移除 `withHistoryToken` / `absorbSkip` / 活动写入 token 栈等隐式推断；拖拽会话 / 整理动画 / Agent 工具调用 / 预生成绑定与回填 / 上传占位与替换 / 批量动作 / 时间线 scope 全部由调用方显式标注来源；`withHistoryBatch` 回调直接接收 batch origin；测试同步迁移并补充事务归属与合并窗口回归。
  - 2026-12-30 复审根因修复：新建上传占位历史条目支持在 undoStack / redoStack 双栈刷新 after（上传在途撤销后成功：重做条目写入最终节点内容；失败：移除失效占位条目）；重试上传在撤销 / 重做占位节点上同样可接管结果或失败态；比例切换动画 transition 改只写节点 DOM wrapper，不再进入文档 / 历史（修复异步清理与 Agent 事务定稿竞态）；Agent 持有外层事务时整理画布改为同步落位，避免动画帧晚于事务 commit；时间线 scope 的 `force` 语义与代码对齐（活动会话内始终合并）；新增上传在途撤销重做、Agent 比例切换与整理落位回归测试。
  - 2026-12-30 二次复审修复：新增 `transformNodeSnapshots` / `removeNodeSnapshots`，异步生成结果 / 尺寸回填 / 上传结果 / 终态绑定清理会同步进所有引用节点的 undoStack / redoStack 快照（含中间用户编辑条目），失败 / 丢弃 / 中止的占位节点从所有历史快照与关联连线移除；预生成终态在节点删除 / 换绑时改为取消占位不再 commit 吸收删除 / 新绑定，异步尺寸定稿要求当前节点 src 匹配且无新 taskBinding；事务提交的顺序补丁仅在增删实体均属于本事务触达时携带，避免并发顺序变化泄漏；`cancelTidyAnimation` 恢复起点后重新标脏立即保存；规范补齐浅层实体等价、预留事务 force 清理与新建上传占位条目规则；新增上传 / 生成期间用户编辑撤销重做回归测试。
  - 2026-12-30 二次复审补充：预生成终态清理按 taskId 作用域清除历史快照中的进行中绑定（不误伤其他任务的可重试失败态）；预生成条目在节点删除 / 换绑时直接取消占位；上传 / 生成结果同步与占位失败移除统一走 `transformNodeSnapshots` / `removeNodeSnapshots`，删除占位节点同时移除关联连线快照；整理取消恢复起点后 `markDirtyImmediate` 重新标脏保存。
  - 2026-12-30 二次复审补充二：`transformNodeSnapshots` 支持 `sinceToken` 限定只更新预生成事务条目及其后创建的条目（含 redoStack），不污染更早历史快照；taskBinding 补丁只作用于匹配当前 taskId 的快照（保留上一轮可重试失败状态）；生成终态 / 取消 / 尺寸回填 / 结果回填均按此作用域同步。
  - 2026-12-30 根因改造二：事务提交改为字段路径级 owned 实体（每次 transaction 写入按路径 diff 累积，提交不吸收并发用户编辑），并把事务写入差异同步进其后创建的历史快照 / 从快照移除被事务删除的节点；失败上传重试上下文绑定占位创建条目 token（撤销保留、重做/撤销删除重挂失败运行态、条目淘汰后转节点生命周期、丢弃/成功/会话切换释放），新增并发事务归属与失败占位撤销重做回归测试。 边级快照同步与节点共用 `transformEntitySnapshotsInStacks` 实现（`transformEdgeSnapshots` / `removeEdgeSnapshots`），事务写边与删边按同一 `sinceToken` 规则同步。
  - 2026-12-30 三次复审根因修复：`coalesce` / `batch` / `scope` 改为与事务相同的 owned 实体累积，补丁不再由整份文档基线 diff 重建，期间 `skip` 写入不进入任何活动条目；撤销 / 重做先取消整理动画（并移除其预留占位）再从收敛后的历史栈弹出条目；替换上传瞬态全部迁入运行态 `previewSize` 并通过 flow 投影覆盖节点尺寸，不再写规范文档 / 历史快照，失败 / 放弃不再回滚覆盖并发用户编辑；重试上下文增加 `inFlight`，撤销 / 重做恢复节点时保持上传中态且阻止并发重复重试；历史栈上限淘汰跳过活动事务 `pending` 占位，避免异步定稿静默丢失；边级快照同步与节点共用 `transformEntitySnapshotsInStacks` 实现（`transformEdgeSnapshots` / `removeEdgeSnapshots`），事务写边与删边按同一 `sinceToken` 规则同步。
  - 2026-12-30 四次复审根因修复：移除 `absorbAll` 排除实体机制与已无意义的 `absorbAll` 选项（拖拽改为预留事务）；重叠事务改为按开启顺序把先开启事务的并发写入叠加到后开启事务快照（基线 + owned），不再整实体排除导致手势字段丢失，并保留 `skip` 写入叠加；`applyJsonTransition` 目标缺少嵌套对象且存在新增 / 修改时写入完整 after，修复生成中用户编辑 + 可重试失败产生半截 `taskBinding`；终态结果写入后通过历史快照同步更新引用本轮生成中绑定的全部条目（不依赖内存 token，刷新后无 token 的 pending 任务同样生效）；终态按 `taskId:startedAt` 去重且快照变换要求活动 token；重试下载再次可重试失败取消重试事务（不产生额外撤销步）并登记运行中任务完成提醒。
  - 2026-12-30 五次复审根因修复：事务增加自身 created / deleted 集合，顺序补丁仅归属自身增删，其他来源在本事务期间新建的实体不归事务所有（撤销事务不删除 / 复活它）；整理取消对动画期间被删除节点同步起点快照并强制释放预留事务；生成终态在节点删除期间保留事务与绑定快照，撤销复活后终态重新落地；完成结果探测期间节点删除 / 重新生成改为定稿结果事务（字段级补丁不吸收其他条目）；可重试失败 / 取消 / 进行中绑定清理按 taskId 作用于双栈全部同任务条目；`applyJsonTransition` 嵌套只删除时不向缺失目标写 `undefined` own key；`flushAndWait` 本地记录异常不再 reject，避免调用方回滚绑定 / 事务造成状态不一致。
  - 2026-12-30 六次复审根因修复：`skip` 写入同步进全部已定稿历史快照与活动累积器，修复连续微调重算丢弃上传结果与撤销回退视频元数据 / 尺寸等异步字段；历史恢复使用独立 `restore` origin 防止恢复写入反向覆盖历史；快照变换后重新判定实体等价并丢弃空变化 / 空条目（递增 version）；上传结果补丁移除 `label` 写入，保留用户上传期间改名。
  - 2026-12-30 七次复审根因修复：事务删除前把并发用户编辑折叠进删除 before（外来新建实体以实时状态作为删除 before）；替换上传期间入边被用户删除时同事务清理当前入边并同步历史边快照；新建上传在途撤销 / 重做恢复上传中态且旧上传迟到结果不覆盖接管占位的新上传；整理动画完成时把已删除节点推进到目标位置；SSE 重试 / 换绑期间节点删除仍观察终态并清理；上传 `previewSize` 同时覆盖投影 `measured` 且预览期 dimensions 不回写 measured。
  - 2026-12-30 八次复审根因修复：事务写入同步叠加进晚于该事务创建的 `coalesce` / `scope` / `batch` 累积器（含后续合并写入的 owned 快照，避免退回旧位置 / 字段）；上传占位失败时按历史条目是否仍保留该节点判断重试上下文生命周期并释放泄漏上下文；移除未使用 `ownedPatch` 参数与重复的占位节点快照清理；连接取消会话增加闩锁拦截松手后的建边 / 菜单；卸载 / 切换项目复位拖拽、框选、连接交互状态；删除失效的 `canConnectToInput` 导出；`CanvasImage` 缓存读取无副作用且清理不覆盖更新条目、账号切换清空已就绪缓存。
  - 2026-12-30 九次复审根因修复：已取消 / 已定稿事务的迟到写入按 `skip` 同步历史快照（不再静默丢弃）；移除生成下载重试对 `flushAndWait` 的无效取消回滚（避免预生成 token 失活）与 `flushAndWait` 不可达 journal catch；上传管道意外异常只清理未结算占位 / 上下文 / 进度，不误删已结算成功节点或已失败重试上下文；Agent 回合撤销改以历史条目 token 位于 undo 栈顶判定，不再依赖全局 version；上传延迟结果按版本释放重试上下文，避免误删新上传上下文。
  - 2026-12-30 十次复审根因修复：会话采纳前取消进行中的整理动画（避免旧目标位置写入新文档）；生成下载重试在节点失去所有权时取消后端任务避免孤儿；批量连线拖拽补充 pointerout 出窗取消；拖拽卸载丢弃预览并复位 dragOverGroup / dragSession 会话；客户端 diff 删除组时成员先于组提交，保证成员 `expected` 冲突校验不被组级联绕过。
  - 2026-12-30 十一次复审根因修复：会话 scope 条目被撤销到 redoStack 后再次写入新建 undo 条目（不改写 redo）；生成下载重试在移交预生成注册表前异常时取消预留占位；单节点连接 Escape 在捕获阶段取消并阻止清空选区；上传重试成功按版本释放上下文、节点替换时同步清理匹配的失败上传运行态；客户端 diff `set_field` 恒显式携带规范化 before。
  - 2026-12-30 十二次复审根因修复：scope / coalesce 累积器条目离开 undoStack 后重置基线新建步（不改写 redo / 不吸收期间其它编辑）；整理动画完成 / 取消同步变换所有活动事务与合并累积器快照；异步生成 / 取消 / 上传结果的历史快照同步同时更新活动事务快照；连接取消派发合成 mouseup 终止 React Flow XYHandle 旧拖拽监听，避免新连接被过期回调误触发。
