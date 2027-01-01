# 画布连线显隐（Canvas Connection Visibility）

状态：已实现

决策记录：2026-12-30 起草。机制以参考项目 `G:\open-ai-canvas-main` 为准：`web/src/lib/canvas/canvas-connection-visibility.ts` 使用浏览器本地开关 + 聚焦揭示过滤，同一份可见连线集合同时驱动视觉层与命中层。2026-12-30 用户确认简化文案，其余设计由 Agent 按参考机制定稿。

## 目标

1. 在画布左下角视图控制条提供连线显隐开关，降低密集画布的视觉噪音。
2. 隐藏模式下保留当前关注节点（悬停 / 选中 / 活动编辑）的直接连线与已选连线，兼顾画布可读性与连线操作可达性。
3. 开关只是个人视图偏好，不修改文档 `edges`、保存协议、撤销历史或协作数据。

## 范围

### 新增

- `web/src/features/canvas/shared/connection-visibility.ts`（名称可按模块边界微调）：
  - 浏览器本地偏好读写：`localStorage` 单键 `noxrea-canvas-hide-connections`，默认 `false`（显示全部连线）；读写异常回退默认 / 仅内存。
  - 可见连线纯函数：按隐藏模式、聚焦节点集合、已选连线集合计算可见边；同一结果供渲染与命中使用。
- 画布视图控制条命令：`hide-connections-toggle`（`canvas-controls`，`category: "view"`，`defaultOrder: 35`，`defaultVisible: true`），位于吸附之后、资源库之前。
- i18n 文案（中英文同步）：关闭态「隐藏连线」/ `Hide connections`，开启态「显示全部连线」/ `Show all connections`；图标采用连线带斜线的线性图标。

### 修改

- `web/src/features/canvas/root/CanvasSurface.tsx`：读取隐藏偏好与悬停节点，过滤传给 React Flow 的边；隐藏模式下维护节点悬停揭示。
- `web/src/features/canvas/controls/CanvasControlItems.tsx`、`registry/definitions/CanvasControlCommands.tsx`：新增开关控件与注册表 placement。
- 相关测试与 i18n 资源。

### 非目标

- 不做「只看角色 / 场景」、按节点类型筛选节点。
- 不做按连线方向、类型或创建时间分别隐藏。
- 不做跨设备 / 跨账号同步，不做跨标签页同步（与工具栏偏好一致）。
- 不修改小地图、缩放视口、吸附的现有持久化方式（小地图 `minimapVisible` 与视口 `viewport` 仍随项目文档保存）。
- 不改变连线创建、生成参考、复制粘贴、删除节点连带删边、Agent 等业务对文档 `edges` 的语义。

## 业务规则

### 1. 开关状态与持久化

1.1 开关状态为布尔值 `hideConnections`，默认 `false`（显示全部连线）；`true` 表示开启隐藏模式。

1.2 状态按浏览器保存在 `localStorage` 键 `noxrea-canvas-hide-connections`，全局作用于该浏览器打开的所有画布项目，不随项目文档保存，不写入服务端，不进入撤销 / 重做历史。

1.3 `localStorage` 读取失败、值不是 `"true"` / `"false"` 或不可用时，回退 `false`；写入失败不阻断画布，本次会话内继续使用内存值。

1.4 开关为普通 `canvas-controls` 命令，遵循 [canvas-node-tool-registry.md](canvas-node-tool-registry.md) 规则 2「命令与 placement（单一动作定义，多界面绑定）」与规则 3「用户偏好持久化与自定义界面」：可被自定义工具栏排序 / 隐藏，不提供快捷键。

### 2. 可见性过滤（聚焦揭示）

2.1 开启隐藏模式时，一条文档连线可见当且仅当满足任一条件：

- 该连线在已选连线集合中（`selectedEdgeIds`）；
- 任一端点属于聚焦节点集合。

2.2 聚焦节点集合 = 当前选中节点（`selectedNodeIds`）∪ 当前悬停节点 ∪ 当前活动编辑宿主节点（`NODE_UI_STATE_KEYS` 中任一非空节点 id，包括文本编辑、裁剪、标注、选帧、片段截取、音频截取、打光、多视角、全景、时间线编辑器、多图展开）。

2.3 隐藏模式关闭时，所有文档连线可见，与现状一致。

2.4 悬停节点只在隐藏模式开启时跟踪：节点 `mouseenter` 登记、`mouseleave` 清除；关闭隐藏模式、节点删除、项目切换、画布卸载时清空悬停状态。悬停状态是瞬态，不持久化、不进入文档或历史。

2.5 已选连线不因开启隐藏模式而清空或隐藏；选中连线集合与文档连线集合保持原状。

### 3. 渲染与命中

3.1 可见连线集合是渲染与命中的唯一输入：隐藏连线不传给 React Flow `edges`，因此不渲染、不参与连线命中 / 悬停 / 右键 / 选中；可见连线保持现有渲染、选中、悬停、右键与删除行为。

3.2 流光层跟随可见连线：隐藏连线不挂载边组件，不产生流光登记；可见连线的既有流光逻辑不变。

3.3 框选不需要额外连线过滤：按 [canvas-marquee-gesture-session.md](canvas-marquee-gesture-session.md) 规则 8「提交」第 2 条，框选只选中任一端点属于最终节点集合的边，而这些边在提交后因端点属于选中节点集合必然可见；隐藏连线不会通过框选被选中。

3.4 连线创建能力不受影响：节点连接手柄 / 连接轨道、组批量连线轨道、拖拽中的待创建连线、连线创建菜单继续按现状显示与工作；隐藏模式下新建的连线写入文档后按规则 2.1 计算可见性，满足条件即显示，否则保持隐藏，待聚焦或关闭隐藏模式后出现。

3.5 节点工具栏、生成面板参考列表、复制 / 粘贴、删除节点连带删边、撤销 / 重做、Agent 等一律读取文档 `edges`，不受可见性过滤影响。

### 4. 开关控件

4.1 控件为 toggle 按钮：`aria-pressed={hideConnections}`，`aria-label` 与 Tooltip 动态显示关闭态「隐藏连线」、开启态「显示全部连线」。

4.2 点击切换 `hideConnections` 并立即持久化；切换不改变节点选区、连线选区、文档脏状态或保存状态。

4.3 控件默认可见，位于视图控制条「吸附」之后、「资源库」之前；通过自定义工具栏隐藏后，可从自定义对话框恢复。

## 技术影响

- 新增本地偏好模块与纯过滤函数；偏好状态可由小型外部 store / hook 提供，`CanvasSurface` 与控件共享，避免把视图偏好写入文档 store。
- `CanvasSurface` 在投影后的边集合上应用可见性过滤，再交给 `projectFlowEdges` 与 React Flow；`selectedEdgeIds` 原样参与过滤与投影。隐藏模式下 `useCanvasRendering` 的边投影可继续运行，过滤只决定最终渲染 / 命中集合。
- 悬停节点状态仅服务过滤，避免隐藏模式关闭时产生额外整画布重渲染；节点删除 / 项目切换时清理悬停 id。
- 不修改 `shared/canvas-document.ts`、`shared/canvas-document-ops.ts`、服务端 project-write、保存管理器或数据库；不新增迁移。
- 测试：偏好读写与异常回退、可见性纯函数（默认 / 隐藏 / 悬停 / 选中 / 活动编辑 / 已选连线）、控件 pressed 与文案、自定义工具栏注册、CanvasSurface 过滤接线回归。

## 异常与边界

1. 隐藏模式开启且无选中节点、无悬停节点、无活动编辑节点、无已选连线：全部连线隐藏；节点与连接手柄仍可操作，连线创建仍可用。
2. 悬停节点被删除或项目切换：悬停 id 清理；聚焦集合只保留仍存在的节点。
3. 多选连线：所有已选连线均保持可见，不因端点是否聚焦而变化。
4. 组节点作为连线端点时按普通端点处理；组被选中 / 悬停时其关联连线可见。
5. 关闭隐藏模式后所有连线恢复，不恢复任何隐藏期间的悬停状态。
6. 本开关为浏览器本地偏好，不随项目保存、不跨设备同步；同一浏览器内不同项目共享同一开关值。
7. 小地图与缩放级别维持现状：`minimapVisible` 与 `viewport` 属于项目文档持久化，不在本 Spec 中改动。

## 验收标准

1. 默认进入画布：所有连线显示；开关为关闭态，文案「隐藏连线」。
2. 开启隐藏：仅已选连线、选中节点关联连线、悬停节点关联连线、活动编辑节点关联连线可见；其余连线不渲染且不可点击 / 悬停 / 右键 / 选中。
3. 悬停节点显示其关联连线，移出后隐藏（选中 / 活动编辑 / 已选连线除外）；选中节点后其关联连线保持可见。
4. 开启隐藏时已选连线保持选中且可见；关闭隐藏后全部连线恢复，选区不丢失。
5. 隐藏模式下框选不会选中隐藏连线；节点手柄 / 轨道 / 批量连线 / 待创建连线正常，连线创建、生成参考、删除节点连带删边、复制粘贴、撤销重做行为不变。
6. 开关位于左下角视图控制条吸附之后、资源库之前；文案 / `aria-pressed` 随状态切换；自定义工具栏可排序 / 隐藏 / 恢复。
7. 刷新后开关状态按浏览器 `localStorage` 保留；存储值损坏或不可用时回退默认且不报错。
8. 定向测试、typecheck、lint 通过；浏览器走查覆盖悬停揭示、选中节点揭示、已选连线、隐藏连线不可点击、框选、连线创建、明暗主题。

## 已确认事项

1. 2026-12-30 用户确认简化文案（「隐藏连线」/「显示全部连线」），并授权其余设计按参考机制定稿；同日用户复核 Spec 后指示确认并开始实现。

## 待确认事项

无。

## 当前状态

- 2026-12-30 用户确认 Spec，状态改为「已确认」，已开始并完成主体实现（工作区改动，尚未提交；状态保持「已确认」，待用户验收与提交后再评估是否改为「已实现」）：
  - 新增 `web/src/features/canvas/shared/connection-visibility.ts`（`localStorage` 单键 `noxrea-canvas-hide-connections`、外部 store、`filterVisibleConnections` 纯函数）；新增 `HideConnectionsIcon` 并导出。
  - `CanvasControlCommands.tsx` / `CanvasControlItems.tsx` 注册 `hide-connections-toggle`（order 35，吸附与资源库之间），文案「隐藏连线」/「显示全部连线」，`aria-pressed` 反映隐藏模式；中英文 i18n 已补。
  - `CanvasSurface.tsx` 接入隐藏偏好、悬停节点与活动编辑宿主（`NODE_UI_STATE_KEYS`）聚焦集合，过滤投影后的边再交给 `projectFlowEdges` / React Flow；隐藏时边不渲染、不参与命中，流光随边组件自然消失；关闭隐藏时原样透传投影结果。
  - 测试：新增 `connection-visibility.test.ts`（5 例：默认 / 持久化 / 写入失败 / 关闭透传 / 聚焦与已选连线过滤）；更新 `node-tool-registry.test.ts` 的 `canvas-controls` 默认顺序与数量；定向 2 文件 16 例通过；`npm run typecheck`、变更文件 ESLint 通过。
  - 预览走查（既有 196 节点画布，原始视口）：默认 8 条可见边；开启隐藏后按钮文案「显示全部连线」/`aria-pressed=true`、无选中时 8 条边全部消失且 `localStorage=true`；选中视频节点后其关联 8 条边显示；清除选区后恢复 0 条；悬停该节点 8 条边显示、移出后 0 条；刷新后开关保持开启且边隐藏；恢复关闭后 8 条边显示、`localStorage=false`。未覆盖：已选连线保持可见的浏览器交互、框选/连线创建、明暗主题与键盘走查（已由纯函数测试覆盖已选连线分支）。

- 2027-01-01 验收走查（预览浏览器，`mtjjlqurx1qj8f` / `mtxij9lscl5m0a` 与临时项目，临时项目已删除）：
  - 默认关闭态：199 节点画布显示 14 条可见边，按钮文案「隐藏连线」/`aria-pressed=false`；开启隐藏后 0 条边、文案「显示全部连线」/`aria-pressed=true`，`localStorage` 持久化为 `true`；刷新后保持开启，恢复关闭后 14 条边恢复。
  - 聚焦揭示：悬停节点显示其关联边，移出后 0 条；选中节点显示其关联边；已选边在开启隐藏后仍保留且可见，关闭隐藏后选区不丢失；明暗主题切换后隐藏模式与控件状态正常。
  - 框选：隐藏模式下框选 6 个节点，提交后选中 6 条关联边且这 6 条边因端点选中而可见，隐藏边未被选中（规则 3.3）；此前对框选结果的误判已复核并回退，未改动既有框选实现。
  - 连线创建：临时项目隐藏模式下从节点连接手柄拖到目标节点，拖动期间 `data-connecting=true` 且待创建连线存在；松手后新边写入文档，在无聚焦时保持隐藏，关闭隐藏后显示 `walk_n1 → walk_n2`，符合规则 3.4。
  - 隐藏边命中：隐藏边不在 DOM 中，沿原边路径位置 `elementFromPoint` 命中 `.react-flow__pane`（或连接轨道），不可点击/悬停/右键/选中。
  - 存储损坏：将 `noxrea-canvas-hide-connections` 改为 `garbage` 后刷新，控件回退 `aria-pressed=false`/「隐藏连线」，所有边恢复可见且无报错。
  - 自动化：`connection-visibility.test.ts` 5 例、`CanvasImage.test.tsx` 26 例通过；web 全量 427 文件 / 4410 用例通过；`npm run typecheck`、`npm run lint`（0 error / 9 warning）通过。
  - 自定义工具栏的排序/隐藏/恢复由 `node-tool-registry` 注册表测试覆盖，本轮未在浏览器逐项操作；其余验收项均已满足，状态更新为「已实现」。
