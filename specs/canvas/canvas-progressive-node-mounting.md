# Canvas Progressive Node Mounting & Frame Budget Rendering（渐进挂载与帧预算渲染）

状态：已实现

决策记录：2026-12-29 起草；同日架构复审定稿：取消节点数启用阈值与「收益不足则关闭」双路径，改为始终生效的内容分级 + 帧预算调度；预算按节点类型渲染成本权重而非等权计数；离屏内容只在视口邻域内预热，不做全图后台挂载；连线按视口与预算投影渲染，不设 5000 条硬开关。2026-12-29 用户回复「确认方案」，确认本文与文末四项已确认事项，状态由待确认改为已确认；本轮先完成 [canvas-operations-convergence.md](canvas-operations-convergence.md) 的实现，本文待后续实现。2026-12-30 按用户明确指示完成预览走查后状态改为已实现。

## 目标

1. 画布打开、平移、缩放与批量变化时，节点内容挂载与渲染量由视口和帧预算决定，不随文档节点总数线性增长，不出现一次性挂载全部重型内容导致的长任务。
2. 始终保留 React Flow 节点外壳以维持几何、Handle、连线、命中与选区语义；只对节点**内容区**分级（`full` / `preview` / `shell`），并让编辑中、选中交互、生成中、面板宿主等节点始终 `full`。
3. 所有非强制节点内容升级由单一渲染控制器按优先级在 rAF 中分批提交；批大小受实测帧耗时调节；手势期间只保证强制集与进入视口的预览，不做后台补充挂载。
4. 连线渲染只投影视口邻域且预算内的边到 React Flow；文档 store 始终保留完整边集，交互与保存语义不变。
5. 不在「小画布走旧路径 / 大画布走新路径」之间分叉：所有画布使用同一渲染路径；参数可按实测校准，但不存在关闭开关或回退旧全量挂载路径。

## 背景（只读调查事实，2026-12-29）

1. **现状**：`CanvasSurface` 将完整 `nodes` / `edges` 传给 `<ReactFlow>`，无内容挂载控制；所有节点内容与 React Flow 节点组件一同挂载。`memoCanvasNode` 仅忽略位置 / 选中 / 拖拽 / zIndex 变化；`useCanvasImageLod` 已有图片分辨率 LOD 与 `ImageLoadScheduler`（12 档、200ms 稳定、25% 降档滞回、4 权重槽位、240px 视口优先级），但节点内其他内容（视频元素、Tiptap 编辑器、音频与波形、时间线媒体会话、生成遮罩）仍随节点整体挂载。
2. **既有手势与测量机制**：`DragPreviewSession` / `MarqueeSession` / `ResizeSession` 在手势中绕过 store 仅写 DOM / rAF；`CanvasFlowLayer` 是独立 rAF 画布层。React Flow 需要全部节点在 store / `nodeLookup` 中才能计算边、Handle 位置、吸附、框选命中与连线；直接过滤 `nodes` prop 或使用 `onlyRenderVisibleElements` 会丢失未渲染节点的 Handle 测量并让跨视口连线 / 命中失效。
3. **参考实现（只取机制，不照搬）**：参考项目有内容 LOD（full / preview / shell、概览滞回 0.23 / 0.27）、视口边距（新 192px / 保留 384px）、节点 / 边硬上限（720 / 5000）、rAF 渐进挂载与按帧耗时升降档的 render-governor、手势期间暂停与页面隐藏暂停。其「按节点数阈值启用」「超过 5000 才限制」「全图离屏候选按距离挂载」均被视为折中，本文不采用。
4. **节点类型差异大**：文本 / 图片 / 视频 / 音频 / 时间线 / 导演台 / 分组的内容重量与可预览形态不同；按节点数等权预算会让轻量文本与重型时间线消耗同一额度，无法稳定帧耗时。节点静态能力与渲染策略应由 [canvas-node-tool-registry.md](canvas-node-tool-registry.md) 的节点定义承载。

## 范围

### 新增（`web/src/features/canvas/rendering/`）

- `render-types.ts`：`NodeRenderLevel = "full" | "preview" | "shell"`、强制原因、节点渲染成本样例、渲染快照与统计类型。
- `render-model.ts`：纯函数渲染模型。输入视口、节点几何 / 成本、强制集、宽高比 / 缩放状态、边清单、上一帧保留集、预算与 governor 档位；输出每节点目标层级 / 几何排序元数据、边投影集、是否发生变化。无 React / store 依赖，可单测。
- `render-controller.ts`：唯一渲染编排器。订阅 React Flow 视口、文档几何、手势状态、编辑 / 生成 / 面板宿主强制集与页面可见性；以 rAF 合并计算，驱动队列与 governor，写入外部渲染 store；不产生第二套手势或布局真相。
- `render-store.ts`：外部 store（`useSyncExternalStore`）；按 `nodeId` 提供原子层级订阅，单独提供稳定边投影快照。节点组件只订阅自己的层级，视口变化未改变层级时不触发节点重渲染。
- `render-governor.ts`：基于交互帧与挂载提交耗时的帧预算档位（四档，全部启用）；含自适应批大小与滞回升降档。
- `render-projection.ts`：视口几何、边包围盒与优先排序纯函数（可并入 render-model，但不得在组件中散落计算）。
- 测试：模型纯函数、控制器 / store 订阅粒度、手势暂停与恢复、边投影、governor 升降档、各节点 preview / shell 渲染与既有交互回归。

### 修改

- `web/src/features/canvas/root/CanvasSurface.tsx`：装配 render-controller / render-store；`nodes` 仍为文档 store 原始数组（不裁剪）；`edges` 改为渲染 store 的稳定投影快照；接入 React Flow 视口变化信号（只通知 controller，不进入组件 state）。
- `web/src/features/canvas/nodes/*`：节点组件保留现有 wrapper 结构与 `memoCanvasNode` 边界；内容区读取自身渲染层级：`full` 挂载现有 JSX；`preview` / `shell` 挂载各类型轻量组件（`nodes/previews/`）。共享 `NodeFrameShell` 处理轮廓 / 标题 / 图标 / 状态角标，不在每个节点复制。
- `web/src/features/canvas/shared/memo-canvas-node.ts`、`nodes/canvas-node-types.ts`：保持模块级稳定组件映射；层级订阅放在节点内容叶组件，不改变 `nodeTypes` 引用。
- `web/src/features/canvas/hooks/use-canvas-image-lod.ts`、`shared/CanvasMediaLoadingProvider.tsx`：`preview` 图片复用现有低档位与调度器；层级切换不绕过既有 zoom/settle 状态机；不新建图片缓存。
- 各强制来源接入手势 / 选择 / 编辑宿主 / 生成任务 / 视频 hover 的既有状态源（见规则 1.3），不复制条件判断到节点组件。
- 删除或调整依赖「全部节点始终挂载完整内容」的测试假设；补充浏览器性能走查。

### 非目标

1. 不替换 React Flow，不实现自研世界层 / 虚拟 DOM 画布；不从 `nodes` prop 删除节点，不使用 `onlyRenderVisibleElements`。
2. 不改变文档模型、保存协议、撤销历史、生成 / 上传 / 时间线数据语义；不新增节点持久化字段。
3. 不延迟生成面板 / 节点工具条点击响应：宿主节点始终 `full`，挂载不等待渐进队列。
4. 不做设备 / 跨会话配置；governor 档位与预算为本机运行时策略，不落库。
5. 不把预览做成第二套编辑器或交互 UI；预览无编辑 / 播放 / 拖拽内部元素，只展示静态摘要或图像。

## 业务规则

### 1. 内容分级与节点渲染定义

1.1 每个文档节点始终挂载 React Flow 节点 wrapper（Handle、外框、选中框、拖拽 / 缩放 / 框选命中、组框几何、状态角标所在外壳）。层级只控制 wrapper 内的**内容区**挂载什么；`shell` 也保留外壳、标题 / 类型图标 / 轮廓与必要状态（生成中 / 上传中进度遮罩等，若节点未强制 `full`）。

1.2 三级内容：

   - `full`：现有完整节点内容（媒体元素、编辑器、生成设置 / 遮罩、时间线媒体会话、hover 播放等）。
   - `preview`：无交互的轻量静态内容，禁止挂载 `<video>` / `<audio>` 元素、音频波形解码、Tiptap 编辑器、时间线编辑器 / 媒体会话、视频 hover 会话。按类型：
     - 图片：现有 `CanvasImage` 低分辨率档位（复用 `ImageLoadScheduler` 与派生产物）；无图时类型占位。
     - 视频：现有首帧海报 / 封面（`ResolvedImage` / poster 派生，不创建视频元素）；无海报时占位。
     - 音频：图标 + 标题 / 时长 / 文件名等轻量摘要（取自已有文档字段，不解码）。
     - 文本：纯文本摘要（前若干行，溢出省略，不做 HTML / 富文本渲染、不挂 Tiptap）。
     - 时间线：标题 + 轨道 / 片段数量或现有轻量摘要，不初始化编辑器 / 预览 / 媒体引擎。
     - 导演台 / 其他重节点：现有场景摘要或类型占位；不初始化 3D / 全屏编辑器等交互实例。
     - 分组节点：轻量容器（背景 / 标题 / 边框）即完整文档语义，无重型内容，定义 `preview = full` 且不作为 `shell` 降级对象（始终 `full`）。
   - `shell`：类型图标 + 标题 + 外轮廓 / 占位背景；不渲染内容 DOM 与媒体请求（无图片 / 海报请求）。用于视口外保留区之外或预算外的节点。

1.3 强制 `full` 集（由 controller 从既有状态源计算，节点组件不自行判断）：当前选中节点（含多选成员）、拖拽 / 缩放中的节点、框选 hover / 连线起止节点、节点工具条或编辑面板（生成设置、文本检查器、媒体编辑、时间线编辑器等）宿主、`taskBinding` 非终态节点、视频 hover 预览目标、节点内容内焦点（输入 / 编辑）节点、最近一次交互目标（短保留窗口）。手势 / hover 类瞬时原因由运行态仓库 `forcedFullReasons` 按节点显式登记与释放（`dragging` / `resizing` / `connecting` / `connection-target` / `marquee-hover` / `video-hover` / `recent-interaction`），手势结束 / 指针移出窗口（`pointerout` 无 relatedTarget / 窗口 blur）/ 卸载时释放；同节点多原因独立计数，节点删除与运行态重置清理。强制集同步挂载，不受预算与队列延迟，可突破软预算。

1.4 节点定义（[canvas-node-tool-registry.md](canvas-node-tool-registry.md)）声明 `renderProfile`：支持的层级、`preview` 渲染键 / 摘要配置、`fullWeight` / `previewWeight` 成本权重。渲染模块从节点注册表读取，不另建类型 switch 或策略表；节点注册表不导入渲染组件，`preview` 组件由静态 `NODE_PREVIEW_RENDERERS` 映射按渲染键绑定（测试校验定义与渲染映射齐全）。

1.5 降级前完整写回：`full → preview/shell` 前若内容存在未提交编辑器状态，必须先按既有规则 flush / 提交；无法安全写回的节点（编辑器聚焦、面板打开）在强制集中，不降级。节点重新升级 `full` 时从文档数据重建实例，不继承旧预览状态。

### 2. 视口分区、预算与层级分配

2.1 每个渲染评估帧（rAF 合并后）：以当前视口外扩 `upgradeMargin = 192px`（屏幕像素）作为升级 / 可见区，外扩 `retainMargin = 384px` 作为保留区；节点几何索引按文档 nodes 引用与运行态实测表引用以 WeakMap 缓存（随文档释放），视口平移 / 缩放帧在渲染计划与边投影间共用，并为每个节点产出 distance / insideViewport / prevRank 元数据供升级与降级排序；离开升级区但仍在保留区内的节点最多降为 `preview`（不再保持 `full`，受 `previewBudget` 约束，概览态同样最多 `preview`），超出保留区才降回 `shell`。坐标换算按当前 zoom 转为世界坐标，节点几何取文档几何（位置 / 尺寸；已测量值优先，缺失用定义默认尺寸，不等待 DOM 测量）。

2.2 缩放概览带滞回：进入概览（zoom < 0.23）后视口内非强制节点只分配 `preview`（强制集仍 `full`）；退出概览（zoom > 0.27）后按预算升级 `full`；带内维持上一次概览状态。概览状态下不发起非强制 `full` 升级。

2.3 内容预算使用成本单位（`fullWeight` / `previewWeight` 来自节点定义，2026-12-30 已按实测校准，取值见规则 4.1）。每个 governor 档位提供两个预算：`previewBudget` 与 `fullBudget`；初始值（balanced）：preview 420 单位、full 720 单位；pressure / conservative / high 按规则 4 系数或表给出。强制节点不计入预算。预算约束的是同时挂载的预览内容与完整内容总量，不限制 wrapper 数。

2.4 分配顺序（纯函数，结果确定可测；计划为全部节点输出 `meta`（distance / insideViewport / prevRank），控制器升级与降级队列使用同一排序依据）：
   1. 强制集 → `full`（同步，无预算限制）。
   2. 升级区（视口 + upgradeMargin）非强制节点按「视口内优先于边距内 → 距视口中心近优先 → 最近交互 / 保留层级优先」排序；非概览态先按 `fullBudget` 分配 `full`（不占用 `previewBudget`），未获 `full` 且支持 preview 的节点按 `previewBudget` 分配 `preview`，其余保持 `shell`；概览态不分配 `full`，只在 `previewBudget` 内分配 `preview`。
   3. 视口外但保留区内的节点只允许 `preview`（不保持 / 不升级 `full`），按距离占用剩余 `previewBudget`，作为平移方向的预热；远离视口的节点不挂载任何内容（`shell`），不做全图后台挂载。
   4. 预算 / 档位变化或视口移动导致分配变化时只改变真正变化的节点层级；保持层级节点不写 store。

2.5 分帧预览先行：节点首次进入升级区时先以 `preview` 挂载（受 preview 预算），不得直接同步挂载大量 `full`。初始打开画布：强制集与视口内可容纳于 preview 预算的节点在首帧提交 `preview` / `full`（强制集），其余 `full` 升级进入 rAF 队列；节点层级到达目标前展示已挂载的较低层级（`shell` / `preview`），不出现空白 wrapper。视口快速平移 / 缩放时新进入升级区的节点同样先分配 `preview`。

### 3. 渐进调度与手势

3.1 单一调度器：`render-controller` 每帧最多执行一个任务；有待评估的视口 / 文档 / 运行态变化时先重算计划（`evaluate`），否则执行一个挂载批次；批次内容 = 规则 2.4 队列中优先级最高的预览 / 完整升级项（按成本权重装填至档位 `batchUnits` 或帧时间片 `sliceMs` 先到者）。文档变化时在通知边界同步为新节点写入计划初始层级（视口内预算内 full、超预算 preview、离屏 shell；手势期非强制新节点先落 shell 交由队列），避免批量 / 离屏新节点先全量挂载 full；强制集只包含当前文档仍存在的节点，并在订阅 / 焦点回调中同步落 full，不等 rAF（页面隐藏也生效）；首帧 prime 在页面隐藏时 preview 预算为 0；降级（full→preview / →shell）作为最低优先级项进入同一队列，使用全节点几何元数据排序并受批预算约束，不抢占新视口 preview，且计入批成本采样；governor 窗口从首个样本起算，样本间隔超过窗口时长先收口旧窗口并打断良好窗口连续性（同一批最多收口 / 改档一次），队列排空时收敛窗口，避免空闲 / 手势阻塞时长污染窗口与升档饥饿；手势预览计划（`gesturePreviewOnly`）中已 full 节点保持 full 且不占 previewBudget。低优先级 `full` 升级可跨多帧完成。所有层级变更一次性提交到 render-store，节点按 id 收到通知；不得每节点独立定时器 / rAF。

3.2 手势期（拖拽节点、框选、缩放 session、批量连线 / 连线拖拽、整理动画等既有交互状态）：暂停 `full` 升级与保留区预热（计划关闭保留区 preview 分配）；强制集变化同步 `full`；手势中视口进入升级区的新节点允许在 preview 预算内挂载 `preview`（仍经同一 rAF 队列与批预算逐帧放行，预算不足保持 `shell`，不得挤占手势帧），不做其他非强制层级提升。整理动画开始 / 结束写入运行态仓库 `tidyAnimating` 并由订阅通知控制器重算；手势期间只消费手势预览计划生成的队列，已排队的非手势（含保留区预热）队列不得继续挂载。手势结束（状态机回到 idle）后立即恢复队列：先补齐视口内 `preview`，再按预算升级 `full`。

3.3 视口连续变化：以 rAF 合并，基于最新视口重算队列；已离开升级区 / 保留区的候选从队列移除；不在旧位置预取。离开保留区的节点降回 `shell` 作为低优先级任务，与升级任务共同受帧预算约束，且不得挤占强制集或新视口 preview。

3.4 页面隐藏（`document.hidden`）暂停非强制批次；重新可见后以当前视口重建队列并恢复。`prefers-reduced-motion` 不影响内容层级，仅沿用既有动效降级。

3.5 自适应：每批记录 `applyRenderLevels` 后微任务读取的实测提交耗时（含同步 React 渲染 / 挂载）；超过 `sliceMs` 时批成本上限减半（不低于 1 个最轻节点），低于半预算时逐步回升至档位上限；连续多帧无剩余任务不调度。同一节点每批最多提升一级（先 preview，下一批才允许 full），队列中 preview 项先于 full 项处理。

### 4. 帧预算 governor

4.1 四档始终可用，由实测帧耗时驱动，不以节点数或是否开启作为条件：

   | 档位 | sliceMs | batchUnits | previewBudget | fullBudget | 初始场景 |
   | --- | --- | --- | --- | --- | --- |
   | pressure | 4 | 2 | 210 | 280 | 持续慢帧 / 页面隐藏恢复后仍卡顿 |
   | conservative | 6 | 4 | 280 | 420 | 低端 / 慢帧偏高 |
   | balanced | 10 | 6 | 420 | 720 | 默认初始档 |
   | high | 14 | 8 | 560 | 960 | 连续良好且任务积压（预算升档不超前于实测） |

   预算数值为成本单位；2026-12-30 按开发环境实测校准后的权重：文本 full 6 / preview 1、图片 2 / 1、视频 2 / 1、音频 2 / 0.5、导演台 1 / 0.5、时间线 1 / 0.5、分组 1 / 不适用（1 单位约 1.5ms 主线程提交成本；sliceMs 为对应档位的批量成本目标）。数值与权重必须经实测校准并记录在 Spec 状态，但档位机制、预算类别与调度路径不改。

4.2 采样挂载批次的实测提交耗时（`applyRenderLevels` 后的微任务读取，包含同步 React 渲染 / 挂载）；以滚动窗口（近 30 批或 2s）统计超过 12ms 的帧比例与超过 33ms 的慢帧比例，采用滞回阈值与最短驻留（降档立即并至少驻留 2s；升档需连续两个窗口良好且完成当前队列后，避免升降抖动）。设备 `deviceMemory` / `hardwareConcurrency` 仅用于初始档上限（低端 / 2 线程初始封顶 conservative），之后完全由实测帧决定。

4.3 档位变化只重算预算与批大小，并立即重新评估分配（新预算低于当前分配时按规则 2.4 降级低优先级节点），不清空已有内容层级；强制集永不被降级。初始档位不设 2s 驻留门槛（首个窗口可立即降档），之后档位变化至少驻留 2s。

### 5. 连线渲染投影

5.1 React Flow 的 `edges` prop 改为渲染 store 提供的稳定投影数组：文档 store 的全量边仍是唯一数据源（保存、撤销、复制、生成、校验、边操作均读文档）。投影只决定 React Flow 挂载哪些边视觉与命中。

5.2 投影条件：边的屏幕包围盒与视口 + `edgeMargin`（初值 128px）相交，或边任一端点属于强制集 / 当前选中 / 正在连接；排序优先级为「选中 / hover 边 → 端点强制边 → 与视口相交边 → 仅与边距相交边」，同级按距视口中心由近到远，装入 `edgeBudget`（初值 5000 条等权边；超过预算时丢弃最远且无视口交集的边）。`edgeMargin` 与预算为可校准常量，不设「≤ N 条全量、> N 才启用」阈值，所有画布走同一投影路径。

5.3 边投影变化仅在候选集合 / 优先级结果变化时发布新快照；视口逐帧平移但集合未变时保持同一数组引用，避免 `CanvasSurface` 与 React Flow 边层无意义重渲染 / 重算。计算不得进入 React 组件 state 或依赖每帧 setState。

5.4 所有节点 wrapper 始终存在，因此投影边的 Handle 锚点、`isValidConnection`、吸附、连线拖拽与新建连接不受影响；未投影的边不可见也不可命中（符合其位于视口外 / 超预算的语义），其文档记录与操作入口（节点级联删除、脚本 / Agent、复制）保持不变。选中边即使暂时在视口外也保留在投影中。若某类交互必须依赖不可见边，例如「选择全部边」操作，由文档 store 直接处理，不依赖 React Flow 已渲染边。

5.5 删除「连线 > 5000 才过滤」及「退化到边组件返回空渲染」方案；`edges` 投影是唯一实现。验收必须覆盖连线创建、删除、hover、选中、跨视口长边、两端在视口外但穿过视口的长边。

### 6. 与既有模块的边界

6.1 图片分辨率 LOD（[canvas-media-resolution-lod.md](canvas-media-resolution-lod.md)）规则不变；`preview` 图片复用其档位与调度器，不修改 12 档表、25% 降档或调度权重模型。预览层级切换引起的图片档位请求仍由既有调度器按视口优先级排队。

6.2 手势会话（[canvas-drag-preview-session.md](canvas-drag-preview-session.md)、[canvas-marquee-gesture-session.md](canvas-marquee-gesture-session.md)、[canvas-resize-gesture-session.md](canvas-resize-gesture-session.md)）不改写；内容层级不替换文档 store 节点数组，不重建 session 基线。

6.3 选中与工具条调度（[canvas-selection-chrome-scheduling.md](canvas-selection-chrome-scheduling.md)）的 memo 边界保持；层级订阅在内容叶组件，`memoCanvasNode` 的位置 / 选中 bail 继续有效。工具条宿主强制 `full`。

6.4 生成 / 上传：`taskBinding` 非终态节点强制 `full`，状态遮罩与进度不因层级缺失；终态后按普通规则重新评估。上传中的瞬态节点按现有规则强制 `full`（直到成功 / 失败清理），不使用 `preview` 替代进度状态。

6.5 文本 / 提示词 / 时间线 / 媒体编辑面板：宿主打开或输入聚焦即强制 `full` 且不进入延迟队列；失焦提交后按规则 1.5 才允许降级。渲染层级不影响撤销历史与保存：历史与保存都读文档 store。

## 技术影响

- 文档 store 不感知层级；render-controller 读取文档几何 / 节点类型与既有交互状态，渲染结果仅存于 `render-store`。外部 store 按节点 id 保存层级与按 id 订阅，`useSyncExternalStore` 的 `getSnapshot` 返回该节点稳定层级字符串；边投影为单独快照，不触发节点订阅。
- 视口信号直接来自 React Flow 内部 store 订阅（沿用 `CanvasFlowLayer` / `CanvasMediaLoadingProvider` 方式），controller 内以 rAF 合并，不把 viewport 放进 `CanvasSurface` React state，不每帧重算整棵 React 树。
- 节点内容组件分三层渲染：`full` 直接渲染现有 JSX；`preview` / `shell` 为 `nodes/previews` 中按渲染键注册的轻量组件。`NodeFrameShell` 统一外壳与占位样式；现有节点 UI 不做第二套复制。
- 成本权重与 preview 渲染键进入节点定义 `renderProfile`（节点注册表 Spec）；preview 渲染器以静态映射绑定，不将 React 组件放进纯注册数据，避免循环依赖与引用不稳定。
- `CanvasSurface` 的 `edges` 变为稳定投影；需要从文档 store / geometry 建立节点几何索引（位置、尺寸、类型），几何只在文档变化时更新；边 bbox 优先用两端节点几何计算，无需等待 DOM 测量。投影快照引用稳定，React Flow 对 edges 的受控同步仅在集合变化时发生。
- 性能埋点：统计每帧 controller 计算耗时、提交耗时、层级切换次数、当前各层级节点数 / 成本、队列积压；验收时输出并在完成后移除不必要调试代码。
- 测试：render-model / projection / governor 纯函数单测；controller 在 fake rAF 下验证预览先行、手势暂停、队列取消、降级、页面隐藏；render-store 订阅粒度测试；各节点 preview / shell 组件测试（不挂载视频 / 音频 / Tiptap / 时间线会话）；边投影交互测试；架构边界、既有图片 LOD / 手势 / 选区 / 生成 / 保存回归。
- 性能验证：在真实画布（170 / 271 节点）与合成 300 / 600 / 1000 节点（含重型时间线 / 视频）画布上记录开 / 关实现前后（A/B 通过构建开关或测试对照，不保留产品开关）：首屏可交互时间、长任务（≥50ms）数量、平移缩放帧耗时 p95 / 慢帧比例、内容挂载成本峰值、React 提交次数与内存。

## 异常与边界

- 缩放跨概览阈值：0.23 / 0.27 滞回；处于带内维持原状态，避免层级抖动。
- 节点在视口边缘：upgradeMargin 192 / retainMargin 384 滞回；平移速度很快时只按最新视口计算，不补挂已划过的节点。手势期间视口变化按规则 3.2 处理（强制集同步 `full`、进入升级区的新节点可在剩余预算内先 `preview`，帧预算不足保持 `shell` 并在手势结束后立即补齐；不做 `full` 升级与保留区预热）。
- 强制集超过预算（大量选中 / 生成中）：强制集全部 `full` 可突破预算；controller 降低后台队列与预览预算，优先保证金帧；若仍卡顿由 governor 降档，不拒绝强制节点。
- 视口内节点超过 preview 预算：按优先级保留视口中心附近预览，其余 `shell`；pan / zoom 停止后随预算释放或优先级变化升级。所有节点 wrapper / 命中始终存在。
- 编辑中降级：1.3 强制集覆盖；失焦提交与面板关闭由既有动作顺序保证先写文档再释放强制，不允许卸载时丢失未提交输入或播放中的时间线状态。
- 图片 / 视频海报加载失败：沿用现有失败占位，不在层级切换时指数重试；预览失败不阻塞 `full` 升级后的正常请求。
- 边投影交互：跨视口长边（bbox 与视口相交）必须渲染；边删除 / hover / 选中 / 正在连接边不因投影丢失。投影导致的 React Flow 边集合更新必须保持节点 `nodeLookup` 完整（只变更 edges prop，不过滤 nodes）。
- 页面隐藏 / 低端设备：隐藏暂停后台队列并保留强制集；恢复后重算队列；低端初始 conservative，之后按实测升降；缺失设备 API 时初始 balanced。
- 层级变化不改变节点几何：所有预览 / shell 外层尺寸等于节点文档尺寸；内容裁切不得使 wrapper 高度塌缩（固定宽高由 wrapper / 定义尺寸保证）。

## 验收标准

1. 所有画布（从 5 节点到 1000+ 节点）均使用同一路径，无节点数启用阈值或回退全量分支；小画布首屏可见节点仍完整显示，无持续闪烁或额外后台调度。
2. 初始打开：强制集首帧 `full`；视口内非强制节点首帧 `preview`（与保留区共用同一 `previewBudget`，超出预算落 `shell`）；`full` 在后续 rAF 分批升级；视口外保留区最多 `preview`，远离视口始终 `shell` 且无媒体请求；不存在一次性挂载全部内容的长任务。
3. 手势期间（拖拽 / 框选 / 缩放 / 连线）不发起 `full` 升级与保留区预热；手势结束恢复队列；离开保留区的节点降级，重新进入先 `preview` 后按预算 `full`。
4. 预算 / 档位按规则 2、4 生效：强制集不受裁剪；预算按节点权重计算；governor 在模拟慢帧下立即降档、稳定良好后升档并遵守驻留；档位变化不丢强制态、不触发布局位移。
5. 节点类型渲染：`preview` / `shell` 不挂载 `<video>`、`<audio>`、Tiptap、时间线编辑 / 媒体会话、音频解码；图片预览复用现有分辨率 LOD 与加载调度器；生成中 / 上传中 / 编辑中 / 选中 / hover 节点保持正确内容与交互；各类型 preview 内容符合规则 1.2。
6. 连线投影：所有画布走投影路径；视口外 / 超预算边不挂载，跨视口可见边、选中边、正在连接边始终在投影中；节点全量在 React Flow，连线创建 / 删除 / hover / 选中 / 跨视口长边 / 边两端离屏但穿越视口均验证通过；投影集合未变时 edges 引用保持不变。
7. 既有功能回归：拖拽 / 框选 / 缩放 / 撤销重做、选中外框与工具条、图片加载与失败重试、视频 hover、生成回填、文本编辑、时间线编辑 / 保存、Agent 均通过；typecheck、相关 lint、定向与全量测试（串行）通过。
8. 性能证据：真实与合成画布记录首屏长任务、可交互时间、平移缩放帧 p95 / 慢帧比例、内容成本峰值、React 提交次数、内存；达到约定目标（300–600 节点画布首屏内容挂载不产生 ≥50ms 长任务；交互帧相对现状无退化，p95 明显改善；平衡档下距手势结束 1s 内视口内节点完成 `full`），数值与设备信息写入 Spec 状态；参数校准不改变机制。
9. 浏览器走查：真实画布完成打开、快速平移缩放、拖拽 / 框选、文本 / 视频 / 时间线编辑、生成中节点查看与结果回填、连线增删；控制台无应用错误；截图 / 指标记录留存。

## 已确认事项

以下 4 项于 2026-12-29 随用户回复「确认方案」确认（均按本文推荐方案）：

1. **渲染始终生效，取消节点数阈值与关闭开关**：所有画布走内容分级 + 帧预算路径，仅保留构建期性能对照用于验收。
2. **各节点类型的 `preview` / `shell` 展示形态**（规则 1.2）：图片低清、视频海报、音频摘要、文本纯文本摘要、时间线轻量摘要、导演台摘要、分组始终完整。
3. **React Flow `edges` 改为视口 + 预算投影**：文档仍全量保留边，仅渲染层裁剪；未渲染边不可命中，跨视口可见边与选中边强制保留。
4. **初始打开「预览先行」体验**：首帧可见非强制节点先 `preview`，随后 rAF 分批 `full`；强制集（选中 / 编辑 / 生成）首帧即 `full`。

## 当前状态

- 2026-12-29 用户确认方案（状态「已确认」）。已按确认版本完成首版实现（工作区改动，**尚未提交**；未做真实性能校准，状态保持「已确认」）：
  - 渲染模型：`rendering/render-model.ts`（三级内容 LOD、强制集不占预算、视口升级区 192px / 保留区 384px、概览缩放滞回 0.23/0.27、按节点定义成本权重的 preview/full 预算、距离排序候选、视口尺寸未就绪时全量 full 保护、几何排序元数据与渐进队列；连线按视口 + 128px 边距 / 端点强制 / 选中优先 / 5000 预算投影并保持原数组顺序）。
  - 渲染 store / 控制器：`rendering/render-store.ts`（启用后按 nodeId 订阅层级，未启用恒 full；边投影稳定快照引用）；`rendering/use-canvas-rendering.ts`（CanvasSurface 内 rAF 合并订阅 React Flow 视口 / 文档 store / focusin-focusout / resize，首帧同步 prime：强制集 full + 其余可见先 preview / 邻域 shell，随后按 rAF 批预算渐进升级；手势期间暂停非强制升级；四档 governor 初值 + 实测批耗时升降档；强制集 = 选中 / 节点 UI 编辑宿主 / 生成中任务 / 焦点所在节点 / 组等轻量节点）。参数（权重已写入节点定义、预算 280/420/720 等、边距、阈值）为初始值，尚未做性能阈值校准。
  - 节点内容渲染：`nodes/CanvasNodeTypes.tsx` 以 `useNodeRenderLevel` 门控每个节点组件；full 渲染现有节点组件，preview / shell 渲染 `rendering/NodeLodFallback.tsx` 轻量外壳（标题 / 类型图标 / 连接轨道 / LimeRing）。preview 内容由 `rendering/NodePreviews.tsx` 的静态 `NODE_PREVIEW_RENDERERS` 映射按节点定义 `renderProfile.previewKey` 绑定（文本摘要、图片 CanvasImage 低档 LOD、视频仅海报 CanvasImage、音频摘要、时间线摘要、导演台摘要）；非 full 不挂载 video/audio 元素、Tiptap、波形、时间线媒体会话或节点专属 hooks。`CanvasImage` 的 nodeId + 逻辑 src 最近已就绪 URL LRU 缓存保证 full↔preview / shell→preview 重挂先显示旧图，不闪骨架；shell 不发起媒体请求。分组等 `previewKey: null` 且不支持 shell 的节点始终 full。
  - CanvasSurface 将 React Flow `edges` 接入投影快照，`nodes` 保持文档全量（不裁剪、不使用 onlyRenderVisibleElements）；节点仍由 `memoCanvasNode` 包裹，层级订阅在节点内容叶层。控制器在 `document.hidden`、拖拽 / 框选 / 连线、缩放会话、整理动画期间暂停非强制层级升级与队列，恢复后重新评估；已删除未使用的 preview 队列分支与冗余投影订阅。轨道宽度与关联边高亮经合并订阅 hook 仅按原语变化重渲染，避免选区订阅退化为整表订阅。
  - 测试：新增 `web/src/__tests__/features/canvas/rendering/render-model.test.ts`（10 例：预算 / 权重 / 保留区 / 强制集 / 概览滞回 / 边投影 / store 通知）；最终 web 全量 Vitest 421 文件 / 4295 用例通过，typecheck 与变更文件 ESLint 通过；真实浏览器仅完成 170 节点既有画布加载 sanity 检查（节点 normal 渲染、无当前运行时报错），尚未运行真实画布性能 A/B 与逐控件视觉走查，帧耗时 / 预算权重仍为初值待校准。
  - 2026-12-29 复查清理：首帧视口尺寸未就绪时全部 full（修复首帧误 preview 闪壳）；控制器未评估的新节点默认 full（避免新建瞬间闪外壳）；评估时清理已删除节点层级；强制集补充 Agent 幻影蒙层宿主；焦点节点定位限定 `.react-flow__node[data-id]`；删除 `NodeLodFallback` 不可达的图片/视频 preview 分支及未使用渲染 store 导出。
  - 2026-12-29 缩放闪烁修复与预览语义收口：根因是 full↔preview 换外壳卸载重挂 CanvasImage，以及 shell→preview 重挂时 `useCanvasImage` 本地 loaded 状态丢失；`CanvasImage.tsx` 增加按 nodeId + 逻辑 src 的最近已就绪 URL 有界缓存（500 条 LRU），重挂先显示旧图再由 LOD 换档；图片 / 视频 preview 改为 `NodePreviews` 真正的静态轻量渲染（视频仅海报、不创建 video 元素），删除媒体 preview 保留完整组件的特殊门控；强制集补充运行态上传占位 / 失败节点（与生成中同样始终 full）。真实浏览器在既有 170 节点画布（拦截保存 / 本地记录写入避免改数据）从 0.15→0.61→0.15 连续缩放 20 步：可见视口内 pending 骨架始终为 0，缩放前已就绪的 37 个图片/视频海报重挂后全部直接显示旧图；仅 5 个此前从未加载且位于视口外的边缘节点保持 pending（不在可见视口内）。2026-12-29 运行态分离后再次在既有 172 节点画布加载、选中节点、工具条「信息」打开检查器、刷新后「已保存」，无当前运行时报错；最终 web 全量 Vitest 421 文件 / 4297 用例通过（4 workers 串行任务内执行）、typecheck、ESLint 通过。
  - 2026-12-30 复审修复：首帧宽高未就绪时以实时视口 + 窗口尺寸做保守预览计划（不再首帧全量 full）；preview 升级进入统一 rAF 队列按成本分批；governor 改为采样相邻 rAF 帧间隔的滚动窗口（30 帧 / 2s、慢帧比例、2s 驻留、队列清空后升档）并限制低端设备初始档；保留区节点计入 preview/full 预算且概览态最多 preview；升级排序加入视口内优先 / 保留层级优先；边投影排序加入视口相交层级；未评估节点按 shell 参与计划、渲染 store 清理与通知修正；`CanvasImage` 缓存增加 15 分钟 TTL、访问失败不再被缓存旧图掩盖、同实例切回旧 src 复用缓存；`NodeLodFallback` 无内容节点回退图标、导演台输入轨修正；`projectFlowNodes` 按引用 + 运行态缓存投影对象；补充 render-model 回归测试。
  - 2026-12-30 预览走查（既有 77 节点画布，拦截保存）：10% 概览缩放时 11 个分组完整渲染、63 个图片 / 视频节点为静态 preview（均有已就绪图片，0 个 `<video>` / `<audio>` 元素）、3 个音频节点无媒体元素，0 pending / 0 failed；缩放至 50% 后视口内 20 个媒体节点升级 full、其余 46 个降为 shell，仍 0 pending / 0 failed；适应屏幕回到 10% 概览采样期间 pending 始终为 0 并稳定恢复 63 个 preview；全程无当前运行时报错。真实性能指标校准（验收 8）与拖拽 / 框选 / 文本 / 时间线 / 生成回填 / 连线增删等专项浏览器走查未在本次预览覆盖；按用户 2026-12-30 指示状态改为已实现（代码仍在工作区未提交）。
  - 2026-12-30 根因改造与性能校准：强制 full 来源改为运行态仓库 `forcedFullReasons` 显式登记表（手势 / hover 原因由拖拽、缩放、连线、连线目标、框选、渲染控制器 hover / 最近交互登记与卸载释放，节点删除 / 重置清理），控制器强制集合并该表；新增 `scripts/perf/canvas-render-benchmark.mjs` 可复现基准（临时项目 + 合成文档 + Chrome CDP，采集 rAF / longtask / 层级计数 / 强制全量挂载耗时）；开发环境 24 节点实测（2026-12-30）：全量挂载（扣选择基线约 57ms）文本约 9.8ms/节点、图片 3.4、视频 2.5、音频 2.9、导演台 1.6、时间线 1.2，preview 重挂文本 / 图片约 2ms、视频约 1.2ms、其余约 0.3–0.5ms；据此校准权重为文本 6/1、图片 2/1、视频 2/1、音频 2/0.5、导演台 1/0.5、时间线 1/0.5，档位 sliceMs 4/6/10/14；修复 governor 原按相邻 rAF 间隔（60Hz 恒 16.7ms 必误判 >12ms）与未使用的 sliceMs，改为微任务读取批次实际提交成本，按 sliceMs 自适应减半 / 回升批上限，并按 12ms / 33ms 滚动窗口驱动档位；校准后复测 24 节点全量升级全部保持 p95 16.8ms、升级期间无慢帧，600 节点概览首屏 562 preview / 38 shell、p95 16.8ms（首屏长任务来自 wrapper 与预览同步挂载）；基准脚本仅开发环境使用，未在生产构建复测。
  - 2026-12-30 复审根因修复：修复新加入节点在控制器中以未评估默认 full 绕过队列（evaluate 的 shell 落位与 pump 的当前层级均改按 `getStoredNodeRenderLevel ?? shell`）；同一节点每批最多提升一级且 preview 项先于 full 项排序，修复 preview 与 full 同批覆盖直接挂 full；保留区不再保持 / 升级 full，统一降为 preview（受预算约束）且升级排序改为视口内 → 距离 → 保留层级；手势期间允许新进入升级区的 shell 节点在 preview 预算内挂载 preview（不做 full 升级）；视频 hover 增加 pointerout（无 relatedTarget）/ 窗口 blur 释放；`resetRenderStore` 卸载清理不再通知订阅者，避免卸载期重渲染再次 prime 的更新循环；新增 controller 渐进升级 / shell / 手势 preview 与 retain 回归测试。
  - 2026-12-30 二次复审修复：档位变化后立即 `scheduleEvaluate` 重算预算分配，初始档位取消 2s 降档驻留门槛；概览态保留区未评估节点也按 preview 预算预热；pump 对同批已变更节点的第二层级项改为延后而非截断整批；手势期 preview 改走同一 rAF 队列 + 批预算逐帧放行（不再在 evaluate 同步批量挂载）；pointermove 视频 hover 查询改为随文档节点表同步的 Map；新增 tier/保留区/手势队列回归覆盖。
  - 2026-12-30 三次复审根因修复：统一帧调度（evaluate 优先于 pump，消除旧队列先挂载再被新视口降级的无效挂载）；未评估新节点按实际默认 full 处理（视口内不再 full→preview→full 闪动，视口外仍立即落 shell）；手势计划关闭保留区 preview 分配；优先级项携带 `insideViewport` / `prevRank` 并用于控制器排序；手势期间同步更新概览滞回状态；`useNodeRenderLevel` 订阅回调稳定化。
  - 2026-12-30 四次复审根因修复：文档变化订阅同步为新节点写入计划初始层级（批量 / 离屏节点不再先全量挂载 full）；降级改为最低优先级队列项经 pump 受批预算与成本采样，不再在 evaluate 同步批量降级；首帧 prime 改为单一 preview 预算计划（不再把 target-full 节点无预算转 preview）；节点几何索引按 nodes 引用 + 实测表引用缓存并在计划 / 边投影间共享。
  - 2026-12-30 五次复审根因修复：governor 窗口从首个样本起算并在队列排空时收敛（修复空闲时长污染与升档饥饿）；手势期新节点同步种子只落 shell（非强制），preview 仍经手势队列按批预算挂载；渲染计划为全部节点输出几何元数据，降级队列获得真实距离 / 视口元数据排序；强制集变化在 store / runtime / focus 订阅中同步落 full；移除不可达的 dragSession 历史来源分支；`CanvasImage` 已就绪缓存命中移到 MRU；签名 URL 按解析出的绝对过期时间判定（清理不延长签名寿命），非签名 URL 卸载 / 换结果时刷新 TTL；失败回退按逻辑 displayUrl 判定档位切换，同档位重签失败不掩盖失败态。
  - 2026-12-30 六次复审根因修复：隐藏标签页 prime 使用零 preview 预算；governor 对超时样本间隙先收口旧窗口；手势预览计划排除已 full 节点的 previewBudget 占用；几何缓存改 WeakMap 避免持有已离开文档；强制集过滤为仍存在的节点并按缺失 id 种子。
  - 2026-12-30 七次复审根因修复：governor 改档驻留锚定真实收口时刻，空闲间隙收口后新样本另起窗口（同一批最多改档一次并打断良好窗口连续性）；整理动画状态迁入运行态仓库 `tidyAnimating` 触发控制器重算，手势期间仅允许消费手势计划队列；上传预览 `previewSize` 同时覆盖投影 `measured`，预览期 dimensions 不写运行态 measured；`CanvasImage` 已就绪缓存与 stale 改用访问描述 `expiresAt` 绝对过期（覆盖非 S3 签名 URL，清理不延长寿命，到期主动清除 stale）。
  - 2026-12-30 八次复审根因修复：视频 hover 强制在节点删除 / 撤销恢复后重新登记（本地 hover 镜像不再仅凭 id 相等跳过，文档订阅在节点恢复时补登）；`CanvasImage` 清理缓存仅在条目仍匹配时刷新，读取不再在渲染期重排 / 删除缓存。
  - 2026-12-30 九次复审根因修复：渲染几何缓存同时读取运行态上传 `previewSize`（与 React Flow 投影 / 视口裁剪 / 边投影同口径）；`CanvasImage` 新档位访问描述解析失败时保留上一档旧图，不进入失败态；账号切换整棵图片子树重挂（覆盖非托管 URL）；`replaceRenderLevels` 恢复仅通知真正变化的节点。
  - 2026-12-30 低缩放点击回归根因修复：概览缩放下 `preview` / `shell` 节点原在 `pointerdown` 即登记 `recent-interaction` 强制 `full`，内容 DOM 在 `pointerdown` 与 `mouseup` 之间被替换，浏览器因按下 / 抬起目标不一致不再派发 `click`，节点无法选中、工具栏与生成面板不出现；改为 `click` 冒泡阶段（React 选中处理之后）登记最近交互，事件定位改用 `composedPath()` 以兼容选中后已替换的旧 target；回归测试覆盖低缩放 `pointerdown` 不升级、`click` 后升级；真实浏览器复验 16.9% 概览下真实鼠标点击图片 / 视频节点均正常选中、升级 `full` 并显示节点工具栏与生成面板。
