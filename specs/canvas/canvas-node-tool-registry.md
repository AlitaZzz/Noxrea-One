# Canvas Node & Tool Registry（声明式节点与工具注册表）

状态：已实现

决策记录：2026-12-29 起草；同日架构复审定稿：节点能力全部收敛为一份 `CanvasNodeDefinition`（含创建工厂、尺寸 / 连接策略、生成类别、渲染策略），工具改为「命令定义 + 各界面 placement」两层，避免同一动作在多个工具条重复声明；全部工具条 / 菜单 / 视图控制条（含缩放控件）均经注册表解析；持久化排序 / 显隐与自定义 UI 一并纳入，不保留部分迁移、可选后续或兼容转发层。2026-12-29 用户回复「确认方案」，确认本文与文末四项已确认事项，状态由待确认改为已确认；本轮先完成 [canvas-operations-convergence.md](canvas-operations-convergence.md) 的实现，本文待后续实现。2026-12-30 按用户明确指示完成预览走查后状态改为已实现。

## 目标

1. 每种节点类型只在一处声明完整能力：类型标识、标题 / 图标 / 顺序、创建默认值、默认 / 最小尺寸、生成类别、内容存在判定、连接策略、渲染成本与预览能力。节点创建、创建菜单、尺寸查询 / 最小尺寸、Handle 与连线校验、生成设置映射、画布探索器 / Agent 展示、渲染 LOD 全部从该定义查询，删除散落在 `lib/constants.ts`、`NodeTypeDisplayMeta`、`node-defaults`、`connection-rules`、`gen-settings-node` 与各节点组件中的重复定义与 switch。
2. 每个用户动作只声明一次命令语义（`CanvasCommandDefinition`），再通过 placement 绑定到节点工具条、多选聚合工具条、右键菜单、画布视图控制条等界面；同一动作在不同入口的适用条件、禁用原因、危险标记、执行逻辑完全一致，不再各组件各自维护一份按钮和 switch。
3. 工具条 / 菜单的呈现顺序、分组、分隔、危险隔离与隐藏由注册表解析统一决定；本设备可持久化每个界面的排序与显隐，并提供产品内自定义入口，使该能力可被用户实际使用。
4. 不引入运行时插件 / 动态脚本 / 用户自定义节点；注册表在模块初始化时登记全部内置定义，构建期静态确定。新增节点类型或动作只增加对应定义（及节点静态渲染器映射），不修改工具条 / 菜单渲染组件。

## 背景（只读调查事实，2026-12-29）

1. **节点元数据分散**：`web/src/lib/constants.ts` 定义 `NODE_TYPE`（7 类：text / image / video / audio / director / group / timeline）、`DEFAULT_NODE_WIDTH` 等尺寸、颜色、`NODE_TYPE_CONNECTION` 连接矩阵与 `canConnect` / `canConnectToInput`。`features/canvas/NodeTypeDisplayMeta.tsx` 另存 i18n key、`NODE_TYPE_ORDER`、图标 switch 与颜色查询，消费者包括 `CanvasExplorer`、`agent/tools/Meta`、`agent/ConfirmCard` 及 canvas 内部。
2. **创建 / 默认值 / 生成类别分散**：`node-defaults.ts` 按 7 类节点写工厂（硬编码 style 宽高、data 初始形状、`genSettings.kind`）并另存重复 id 前缀表；`shared/gen-settings-node.ts` 保存 `GEN_KIND_BY_NODE_TYPE`；`shared/connection-rules.ts` 维护能力覆盖规则；各节点组件重复谓词调用决定 Handle / 连接轨道。
3. **工具 / 菜单分散**：
   - `nodes/NodeToolbar.tsx` 按 `nodeType` 内联不同 JSX 分支、按钮、禁用条件、分隔符与快捷模板 / 创建预设槽，通过 `dispatchNodeAction` / 面板回调 / `window` CustomEvent 分发；
   - `controls/SelectionToolbar.tsx` 固定 JSX 顺序（编组 / 解组、布局模式菜单、创建副本、更多中的复制 / 删除），重复维护布局模式列表与节点工具条逻辑；
   - `controls/CanvasContextMenu.tsx` 维护 `CanvasMenuItem` 树（`divider` / `group` / `danger` / `disabled` / `children` / `title`）与 `create` / `canvas` / `node` 三套静态数组；创建菜单手工遍历 `NODE_TYPE` 并通过 6 个 `onAdd*` 回调分发；
   - `controls/CanvasControls.tsx` 静态 JSX 视图开关与缩放菜单；
   - `shared/canvas-derived.ts` 派生 `hidden` / `aggregate` / `per-node` 工具条呈现模式，`CanvasSurface` 传入浮层。
4. **稳定边界**：`nodes/canvas-node-types.ts` 的 `CANVAS_NODE_TYPES` 必须保持模块级稳定对象供 React Flow `nodeTypes`；`memoCanvasNode` 与架构测试锁定渲染边界。节点数据是区分类型联合，不是平铺 metadata。
5. **参考实现**：参考项目以 `NodeDefinition` 描述 label / icon / defaultSize / minSize / keepAspectRatio / resourceKind / generationMode / 连接能力 / 是否显示在创建菜单；以 `ToolDefinition` 描述 toolbar 面、类别、默认显隐 / 顺序、分组、适用 / 禁用 / 危险 / 展开 / 子开关与执行；registry 负责过滤 / 排序 / 分组 / 溢出；`tool-persistence` 使用带版本的 localStorage 保存 `{order, hidden}` 并容错解析。本仓需要在此基础上消除同一动作多入口重复定义，并覆盖创建菜单与视图控制条。

## 范围

### 新增（`web/src/features/canvas/registry/`，避免与无关的 `flow/flow-registry.ts` 混淆）

- `node-definition.ts`：`CanvasNodeDefinition`、节点创建上下文、连接策略、尺寸策略、`NodeRenderProfile`、与节点类型联合的型别约束。
- `node-registry.ts`：节点定义存储与查询：`getNodeDefinition(type)`、`listNodeDefinitions()`、`listCreatableNodeDefinitions()`、默认 / 最小尺寸查询、`getNodeGenerationKind`、连接判定入口、`getNodeRenderProfile` 等；重复注册 / 非法定义在模块初始化抛出。
- `definitions/builtin-nodes.tsx`（或 `.ts`，按是否需要图标组件）：7 类节点唯一一份定义；可引用纯创建辅助或把创建工厂移入定义，禁止定义之间循环导入。
- `command-definition.ts`：`CanvasCommandDefinition`、`CanvasCommandContext`、命令执行结果 / 子菜单项类型。
- `placement.ts`：`CanvasToolPlacement`（界面 + 命令 id + 分组 + 默认顺序 + 默认显隐 + 局部显示条件）。
- `tool-registry.ts`：命令与 placement 存储；`resolveSurface(surface, ctx)` 输出各界面分组后的渲染清单（含分隔、危险区、子菜单、禁用原因、溢出更多）；重复命令 id / 重复 placement 初始化报错。
- `definitions/node-toolbar-commands.tsx`、`selection-toolbar-commands.tsx`、`context-menu-commands.tsx`、`canvas-control-commands.tsx`（可按动作域拆分）：命令实现与各界面 placement 声明。
- `tool-persistence.ts`：单键版本化本机偏好（排序 / 隐藏），容错读取、静默写入失败、未知 id 忽略、新项按默认补齐；对外提供订阅（`useSyncExternalStore`）与更新 API。
- `registry completeness` 测试：节点定义与静态渲染器映射 / preview 渲染器齐全、命令 / placement 唯一、每个界面解析不产生悬空引用。

### 修改

- 删除 `NodeTypeDisplayMeta.tsx`（无转发层）；所有调用方（`CanvasExplorer`、`agent/tools/Meta`、`agent/ConfirmCard`、canvas 内部展示）改查 `node-registry`。
- `lib/constants.ts`：只保留 `NODE_TYPE`（及 lib 内部算法确需的纯标识 / 布局常量）；尺寸、连接矩阵、可连接判定迁入节点注册表并更新所有调用方；节点类型不定义颜色。`lib` 不导入 feature。
- `node-defaults.ts`、`shared/gen-settings-node.ts`、`shared/connection-rules.ts`、`shared/ref-order.ts`、`shared/prompt-shaping-prewarm.ts`、`shared/gen-settings*.ts`、`shared/canvas-derived.ts`、`nodes/*`、`resize/*`、`explorer/*`、`agent/*` 等改为经节点注册表读取元数据 / 工厂 / 连接 / 内容门 / 渲染配置；删除重复映射与不必要转发。
- 新增共享 `nodes/NodeHandles.tsx`（或等价）按节点定义连接策略统一渲染输入 / 输出 Handle 与连接轨道，节点组件不再各自重复判定。
- `nodes/NodeToolbar.tsx`：只作为节点工具条渲染器，读取对应 surface 解析结果；动态目录快捷模板 / 创建预设注册为带 `render` 的命令，不再在组件内按 `nodeType` 拼 JSX。
- `controls/SelectionToolbar.tsx`：按 `selection-toolbar` placement 渲染（含更多 / 危险区 / 子菜单），保持现有顺序、图标名称与交互。
- `controls/CanvasContextMenu.tsx`：只保留菜单渲染器（定位、焦点、Esc、子菜单、Tooltip、危险样式）；`create` 子菜单由 `listCreatableNodeDefinitions()` 生成并调用通用创建命令；`canvas` / `node` 菜单由 placement 解析；删除 6 个 `onAdd*` props，改为通用创建命令上下文。
- `controls/CanvasControls.tsx`：所有视图开关与缩放控件（含百分比 / 适应 / 重置菜单）注册为 `canvas-controls` 界面的命令 / placement，控件本体由命令 `render` 提供；保持缩放菜单与状态逻辑。
- `root/CanvasOverlays.tsx`、`root/CanvasSurface.tsx`、`root/CanvasRoot.tsx`、`hooks/use-add-node.ts`：统一通用创建节点动作与命令上下文注入；不再逐个透传 `onAdd*`。
- 画布账号设置菜单提供「自定义工具栏」入口与自定义对话框（见规则 3）。
- 节点组件渲染按节点定义 `renderProfile` 消费（与 [canvas-progressive-node-mounting.md](canvas-progressive-node-mounting.md) 联动）；`NODE_PREVIEW_RENDERERS` 静态映射校验齐全。
- i18n 复用既有 key；新增文案中英文同步；测试。

### 非目标

1. 不引入运行时插件系统、外部 manifest、动态脚本加载、用户自定义节点或远程注册表；无插件权限 / 沙箱模型。
2. 不新增节点类型；默认情况下不改变任何节点视觉、菜单文案 / 顺序、快捷键、禁用条件、动作语义或默认尺寸；仅按待确认事项确认的变更调整。
3. 不改变 React Flow `nodeTypes` 静态映射与 `memoCanvasNode` 渲染边界、文档模型、保存 / 撤销 / 生成 / 连接语义。
4. 不做跨设备 / 服务端配置同步；偏好仅本设备 localStorage。
5. 不搬入参考项目的主工具条 / 命令面板 / 权限类别等本仓不存在的产品面；本仓界面为节点工具条、多选工具条、右键菜单（create / canvas / node）、画布视图控制条。

## 业务规则

### 1. 节点定义（唯一来源）

1.1 `CanvasNodeDefinition`（以 `NODE_TYPE` 为 `type`，字段完整必填或明确可选）至少声明：

   - **展示**：`labelKey`、`icon`（组件或图标键，由单一图标出口解析）、`displayOrder`；图标统一中性（继承 `currentColor`），节点类型不定义颜色。
   - **创建**：`showInCreateMenu`、`createNode(ctx)` 返回完整初始节点（id、type、position、style 宽高、data 初始形状、genSettings）；重复 id 前缀等由创建辅助统一提供。`ctx` 含 position、默认比例 / 模型默认值、id 生成器、标题等必要输入，不依赖 React 或全局 store。
   - **尺寸**：`defaultSize`、`minSize`；缩放手柄与自由缩放交互沿用各节点现有组件（文本 / 分组可缩放，其余固定尺寸），不引入未消费的元数据字段。
   - **生成**：`generationKind: "text" | "image" | "video" | null`（取代 `GEN_KIND_BY_NODE_TYPE` 与 `genSettings.kind` 第二份映射；工厂写入 `genSettings.kind` 时从定义取值）。
   - **内容与状态**：`hasContent(node)`（工具条 / 内容门）、必要能力谓词。
   - **连接**：`inputKind` / `outputKind` / `acceptsInput(node, ctx)` / `allowsConnection(ctx)` / `maxInputCount?` 等完整策略（覆盖 upload 源节点输入抑制、时间线无连线、导演台仅输出等现行规则）。`canConnect` / `canConnectToInput` 与新 Handle 渲染共用该策略，不再维护矩阵 + 覆盖规则两份。
   - **渲染**：`renderProfile`（支持层级、preview 渲染键 / 摘要配置、full / preview 成本权重；与渐进挂载 Spec 规则 1.4 一致）。

1.2 定义文件（`definitions/builtin-nodes`）是唯一允许出现 7 种节点专属元数据 / 工厂分支的地方；其他模块一律查询注册表，禁止 `switch(nodeType)` 复制能力。定义不导入节点 React 组件或注册表实现；图标组件可经图标出口导入。节点工厂需要共享纯辅助时由定义文件导入辅助模块，辅助模块不反向导入注册表 / 定义。

1.3 Node 渲染器映射：`nodes/canvas-node-types.ts` 继续维护模块级稳定 `CANVAS_NODE_TYPES`（React Flow 节点组件），`nodes/previews` 维护 `NODE_PREVIEW_RENDERERS`；测试断言每个定义的 type / preview 渲染键都有对应渲染器、无多余项。注册表只存静态元数据与工厂，不存组件实例，避免循环依赖和 React Flow `nodeTypes` 引用不稳定。

1.4 创建链路：唯一通用创建动作 `createNodeOfType(type, ctx)` 调 `getNodeDefinition(type).createNode(ctx)` 并经既有 `use-add-node` / 文档 store 写入；创建菜单由 `listCreatableNodeDefinitions()` 按 `displayOrder` 生成；拖拽连线到空白处的「创建连接节点」菜单由节点定义 `connectionCreateOrder` 过滤排序（保持文本 → 图片 → 视频 → 音频）；快捷键 / Agent / 资产插入等入口同样调用通用创建动作。新增节点类型 = 新增定义 + 组件映射 + 必要文案，不修改菜单 / 工具条渲染组件。

1.5 Handle / 连接：共享 `NodeHandles` 读取定义策略；节点定义与 `node-registry` 连接判定成为唯一连接规则来源，删除 `shared/connection-rules.ts` 的独立规则表并迁移全部调用方；React Flow 校验与节点视觉 Handle 显隐来自同一函数，测试覆盖 upload 源、时间线、导演台及常规类型。节点类型常量与输入 / 输出能力谓词（`CANVAS_NODE_TYPES` / `acceptsCanvasNodeInput` / `acceptsCanvasNodeOutput` / `isCanvasGroupNode`）由 `shared/canvas-document.ts` 提供，`lib/constants.ts` 与 `builtin-nodes` 委托该共享口径，前后端不保留第二份类型 / 能力判断。

1.6 `lib/constants.ts` 完成收口后只含 lib 内无可替代的纯标识（如 `NODE_TYPE`）；尺寸 / 连接矩阵 / 展示顺序全部由节点注册表提供；节点类型不定义颜色，菜单 / 外壳 / 资源管理器图标统一中性；组节点的用户配色属于文档 `data.color`，不进入类型定义；调用方（含 agent / explorer）同步迁移，不留兼容导出。

### 2. 命令与 placement（单一动作定义，多界面绑定）

2.1 `CanvasCommandDefinition`：

   - `id`：全局唯一稳定标识（英文 kebab-case）；
   - `label(ctx)` / `labelKey`、`icon(ctx)`（可选）；
   - `applicable(ctx): boolean`：命令在该上下文是否存在；
   - `disabled(ctx): false | { reasonKey }`：存在但不可用的原因（用于 `aria-disabled` / Tooltip，继承现有视觉与焦点约定）；
   - `danger: boolean`：危险操作标记（删除等）；
   - `children?(ctx): CanvasCommandMenuItem[] | undefined`：子菜单项（如布局模式、创建节点列表）；子项也可引用其他命令；
   - `run(ctx, event): void | Promise<void>`：调用 `shared/canvas-edit-actions` 或 `CanvasPorts` / `CanvasSlots` 注入的面板回调；
   - 可选 `render?(ctx): ReactNode`：仅用于非按钮类复合控件（模板快捷槽、创建预设、缩放百分比菜单等），组件自行读取其所需 hooks / store；渲染槽仍受适用性 / 隐藏 / 排序控制，不绕过注册表；
   - 命令不声明界面归属；同一命令可由多个 placement 呈现在不同界面。

2.2 `CanvasToolPlacement`：

   - `surface`：`"node-toolbar" | "selection-toolbar" | "context-menu" | "canvas-controls"`；
   - `command`：命令 id；
   - `category`：分组（工具条分组 / 菜单 group 由渲染器按界面语义呈现）；
   - `defaultOrder`：默认顺序（同一分区内统一序号；适用条件互斥的命令可共享区间）；
   - `defaultVisible`：默认显隐（默认 true；次要 / 调试动作可默认 false 并出现在自定义中）；
   - `nodeType?`：node-toolbar 必需，placement 所属节点类型；节点工具条按节点类型独立解析与配置；
   - `scope?`：界面局部适用条件（如 context-menu 的 `"create" | "canvas" | "node"`）；`section` / `overflow` 由界面渲染策略决定，不重复声明；
   - `customizable?`：是否进入自定义工具栏与偏好体系（默认 true）；瞬态状态控件（如变速调节态内联控件）置 false，不暴露给用户；
   - 偏好 key：优先显式 `placementId`（唯一字符串）；node-toolbar 缺省 `${surface}:${nodeType}:${command}`；其余缺省 `${surface}:${command}`。同一命令同界面需多个位置时必须提供 `placementId`。同一命令在不同界面的偏好互相独立，但共享同一 `applicable` / `disabled` / `danger` / `children` / `run` 逻辑。
   - 偏好分区 scope：node-toolbar 为 `node-toolbar:${nodeType}`；selection-toolbar 为 `selection-toolbar:primary` / `selection-toolbar:more`；context-menu 为 `context-menu:canvas` / `context-menu:node`；canvas-controls 为 `canvas-controls`。同一分区内共享 order / hidden / shown。

2.3 `CanvasCommandContext`（按界面构建最小上下文）：当前节点 / 选中节点集合 / 选中边、节点状态、是否生成中、面板宿主与可编辑状态、剪贴板 / 上传 / 撤销守卫状态、`translate`、以及动作能力端口（打开生成 / 文本 / 媒体 / 时间线面板、复制、粘贴、创建副本、编组 / 解组、布局、上传、导出等由 `CanvasRoot` / `CanvasOverlays` 注入）。命令与 `applicable` / `disabled` 为纯函数，不直接读全局 store、路由、通知或网络；外部副作用集中在注入端口与既有编辑动作。上下文按需构造。

2.4 解析 `resolveSurface(surface, ctx)`：取该界面 placements → 查命令 → `scope` / `applicable` 过滤 → 应用用户隐藏偏好 → 按用户排序（未配置项按 `defaultOrder` 与稳定 id 次序）排序 → 按 `category` 分组并插入分隔符 → 危险项按界面策略隔离（工具条中置入更多 / 破坏区；菜单中 `danger` 样式 + 底部或独立 section；危险项无论用户如何排序都保持 `danger` 语义与样式）→ 生成清单（含 `disabled.reasonKey`、子菜单、`render` 控件）。`run` 仅在未禁用时触发；禁用项不接收指针事件，沿用现有可悬停包裹层显示原因。

2.5 界面映射（保持当前 DOM 顺序、图标可访问名称、Tooltip 与键盘行为，迁移后默认解析结果与现状一致）：

   - **节点工具条**：按节点类型独立解析，按钮按用户顺序平铺（不再按 category 插入分类分隔线）；信息 / 节点类型动作（生成、编辑、下载、裁剪 / 抠图等现有动作）→ 命令 + placement，按节点 `applicable` / `disabled` 过滤；快捷模板 / 创建预设 → `render` 命令；保持图标模式、Tooltip、焦点与 Esc。组节点配色 / 整理等类型专属动作同样通过命令条件表达。全部按钮被隐藏时不渲染节点工具条（不挂 `NodeToolbar` 空容器）。
   - **多选聚合工具条**：编组 / 解组（互斥 `applicable` 或同一命令分支）、布局子菜单、创建副本、更多（复制、危险删除）→ placements；布局模式列表由共享命令子项生成，节点工具条中的组布局入口复用同一命令，不再各写一份。
   - **右键菜单**：`create` 子菜单由节点定义生成（含可创建节点顺序与图标）；`canvas`（上传 / 粘贴 / 全选 / 整理 / 适应屏幕 / 撤销 / 重做）、`node`（复制 / 复制图片 / 创建副本 / 粘贴 / 删除等）由 context-menu placements + 命令过滤；菜单渲染器只负责定位 / 焦点 / 子菜单 / 键盘 / 危险样式；删除固定 `danger`。
   - **画布视图控制条**：面板 / 小地图 / 吸附等开关为普通命令；缩放控件（百分比菜单、适应 / 重置等）为 `render` 命令控件，保持现有菜单结构与状态逻辑；全部经 `canvas-controls` 解析并可参与自定义排序 / 显隐。
   - **动作互通**：组 / 布局等原有 `window` CustomEvent 通信删除，改为直接调用统一编辑动作 / 注入端口；节点工具条、多选工具条、菜单对同一动作的行为必须来自同一命令定义与同一共享实现，测试断言各入口的适用 / 禁用 / 执行结果一致。

### 3. 用户偏好持久化与自定义界面

3.1 存储：单键 `noxrea-canvas-toolbar-prefs`，值 `{ version: 1, surfaces: { [scope]: { order: string[], hidden: string[], shown: string[] } } }`（scope 为规则 2.2 的偏好分区 key，键为 placement 偏好 key；`hidden` 为显式隐藏，`shown` 为显式显示，用于覆盖 `defaultVisible: false`）。读写集中在 `tool-persistence.ts`：JSON 损坏 / 字段类型错误 / localStorage 不可用（隐私模式、配额）一律回退默认并静默忽略；写入失败不弹通知、不阻断画布，仅本期界面沿用内存值。只接受已注册 placement key 与已注册 scope；旧版全局 `node-toolbar` 等未注册分区 / key 在加载时清理，不做迁移。

3.2 解析偏好：未知 / 已删除 id 忽略；新注册但不在 `order` 的 placement 按默认顺序插入（相对已有顺序按 `defaultOrder` 归并，不追加到用户排序末尾造成突兀）；`hidden` 中的新项默认仍可见；`defaultVisible: false` 且用户未显式设置时隐藏，用户显式设为可见后记入 `shown` 并覆盖默认隐藏。重置按钮恢复该界面默认。

3.3 偏好只影响呈现顺序与显隐：不改变 `applicable` / `disabled` / `danger` 语义；隐藏工具不影响快捷键 / 右键菜单等其他入口（各 placement 偏好独立）；全部工具被隐藏时通过账号菜单「自定义工具栏」入口恢复。

3.4 自定义界面：在画布账号设置菜单中提供「自定义工具栏」入口（画布右键菜单不再重复放置），打开对话框先按界面页签、再按上下文分区：

   - **节点工具条**：上下文为节点类型（按节点定义 `displayOrder`：文本 / 图片 / 视频 / 音频 / 导演台 / 时间线 / 分组，仅列出有可自定义 placement 的类型）；只显示该类型的可自定义 placement，每个节点类型独立 order / hidden / shown；
   - **多选工具条**：上下文为 `primary` / `more`（主按钮 / 更多菜单）；
   - **右键菜单**：上下文为 `canvas` / `node`（画布菜单 / 节点菜单）；
   - **画布控制条**：单一上下文；
   - 上下文内列表平铺展示，不显示 category 分类标题；使用拖放排序（拖拽手柄 + 浮层，无上下移动按钮）与显隐开关，`customizable: false` 项不参与自定义 / 不可隐藏；placement 可用 `displayLabelKey` 覆盖上下文相关命令文案（如节点工具条的「解组」）；变更即时生效并持久化，拖拽取消恢复起始顺序，「恢复默认」只重置当前上下文的 scope。对话框与注册表解析共用同一份 placement 元数据与偏好 store；不复制第二份命令列表。
   - 空工具栏隐藏：某界面当前上下文解析结果为空时，不渲染空容器——节点工具条不挂 `NodeToolbar` 包装、多选工具条不渲染工具条卡片、右键菜单不弹出空菜单、画布控制条不渲染空控制条；自定义工具栏入口仍从账号菜单可达。

3.5 跨标签页同步非目标；同设备刷新 / 重新打开后生效。无登录 / 跨设备同步。

### 4. 注册表不变式与类型

4.1 内置定义在模块加载时完成注册；`getNodeDefinition` 对未知类型返回 `undefined`，调用方按现行安全回退 / 不渲染，不抛未捕获异常。`listNodeDefinitions` 返回稳定排序副本；重复 `type` / 命令 `id` / placement 偏好 key 在初始化时抛出明确错误（fail-fast，测试可捕获）。

4.2 节点创建工厂的 `ctx` 与 `CanvasNodeDefinition` 保持与节点类型联合类型的静态契约；各节点 `data` / `genSettings` 形状仍由现有类型约束，不在注册表中扁平化 metadata。

4.3 节点定义不包含 React 节点组件引用；预览组件 / 图标等由静态映射与统一图标出口解析。注册表不依赖其他 feature、app、路由或网络；`features/canvas/index.ts` 不新增公共导出（仅 feature 内使用）。

4.4 工具 / 菜单组件只负责 UI 渲染与交互（定位、焦点、Esc、Tooltip、更多菜单、子菜单展开、危险样式）；不自行过滤节点类型、不复制按钮清单、不维护第二套顺序表。节点工具栏呈现模式（`selectCanvasToolbarMode`）继续决定浮层模式，不改变注册表解析。

## 技术影响

- `features/canvas/registry/` 为 feature 内纯基础设施：仅依赖 `lib` 纯常量、`components/ui` 图标出口、类型；命令定义可导入 `shared/canvas-edit-actions` 的类型与注入端口接口（不直接调用全局 store）。定义文件与注册表实现单向：definitions 只导出定义 / placement 数组，registry 导入并注册；定义不导入 registry 查询函数，避免初始化循环。
- 迁移调用方：`lib/constants.ts` 的尺寸 / 连接导出删除后逐一更新 `nodes/*`、`resize/*`、`explorer/*`、`agent/tools/*`、`shared/*`、`hooks/*`；禁止保留同名 re-export 兼容层。`NODE_TYPE` 常量保留在 lib 并作为类型联合来源。
- `CANVAS_NODE_TYPES` / `NODE_PREVIEW_RENDERERS` 保持静态引用；`NodeRenderProfile` 成本权重与 preview 渲染键供渲染模块使用。`CanvasSurface` / `CanvasOverlays` 的 props 边界尽量不变，创建回调由注册表通用动作替换 `onAdd*`；命令执行所需的面板打开 / 导出等回调经现有 `CanvasPorts` / `CanvasSlots` 注入，不把 store 对象透传为组件 props。
- 测试面：节点注册表查询 / 工厂 / 连接策略单测；命令与 placement 解析（适用 / 禁用 / 危险 / 分组 / 排序 / 偏好 / 未知 id / 损坏数据）单测；持久化容错与订阅单测；各界面 DOM / 顺序 / 图标可访问名 / Tooltip / 禁用 / 焦点 / 子菜单 / 危险布局回归；统一动作入口行为一致性测试；节点创建菜单完整性；架构边界、memo 渲染边界、`nodeTypes` 稳定性测试。
- i18n：复用现有 `node.*` / `common.*` / 工具 / 布局 key；新增自定义工具栏、排序 / 显示开关 / 重置文案，中英文同步（locale 键一致测试）。

## 异常与边界

- 未知节点类型（损坏文档 / 未来节点）：查询返回 `undefined`，调用方走现有安全回退或禁用；`isValidCanvasDocument` 校验不变。
- 禁用命令：`disabled` 返回原因 key，沿用现有 Tooltip / `aria-disabled` / 包裹层机制；禁用项不触发 `run`；键盘、Esc、焦点恢复沿用现有菜单 / Tooltip 原语，不手写焦点管理。
- 目录 / 预设缺失：模板 / 创建预设 render 命令的 `applicable` 为 false，自动隐藏；其他工具不受影响。
- 偏好损坏 / 版本不匹配：整体回退默认；版本号变化时按不识别处理（重置为默认），不实现旧版本迁移解析。未知 placement key 忽略；`order` 内重复 id 去重；`hidden` 与 `order` 冲突以 hidden 为准。
- 全部工具隐藏 / 自定义入口：自定义入口不参与隐藏；偏好可通过对话框恢复默认。
- 初始化循环依赖：定义数组不导入 registry；测试在导入 registry 后断言全部内置定义与 placement 已注册，且无缺失预览 / 节点渲染器。
- 旧版 `window` CustomEvent 动作桥删除后，组操作 / 布局等调用方全部迁移至共享动作 / 注入端口，grep 验收无残留事件名与监听器。

## 验收标准

1. 节点单一来源：7 类节点的 label / icon / order / 默认与最小尺寸 / 创建工厂 / 生成类别 / 内容门 / 连接策略 / 渲染配置均来自 `node-registry`；`NodeTypeDisplayMeta.tsx`、`GEN_KIND_BY_NODE_TYPE`、连接矩阵 / 尺寸 / 类型颜色等重复定义删除且无兼容 re-export；单测注册一个新增测试节点定义即可出现在可创建列表并走通用创建路径，无需改菜单 / 工具条。
2. 命令统一：节点工具条、多选工具条、右键三上下文、视图控制条全部由 `resolveSurface` 输出渲染；同一动作（复制 / 删除 / 布局 / 组等）在多个入口共享单一命令定义，适用 / 禁用 / 执行一致；新增 / 修改动作只改定义文件；删除 `NodeToolbar` / `CanvasContextMenu` / `SelectionToolbar` 的类型 switch、静态按钮数组与 6 个 `onAdd*` 回调。
3. 交互回归：现有 `NodeToolbar` / `CanvasContextMenu` / `SelectionToolbar` / `CanvasControls` / 连接规则 / 节点创建 / 尺寸缩放 / React Flow 渲染边界 / 架构边界测试通过（顺序、图标名称、Tooltip、禁用、焦点 / Esc、更多菜单、子菜单、危险隔离）；无 `window` 自定义事件通信残留。
4. 偏好与自定义：在自定义对话框调整界面排序 / 显隐并刷新后保持生效；恢复默认有效；损坏 JSON、缺字段、未知 id、重复 id、localStorage 不可用均回退默认不抛错；新注册 placement 按规则 3.2 插入；隐藏某项不影响其他界面与快捷键；`danger` 项始终按危险区 / 样式呈现。
5. 类型检查、相关 lint、定向及串行全量测试通过；浏览器走查覆盖节点工具条、多选工具条、右键三菜单、视图控制条、自定义对话框排序 / 显隐 / 刷新保持与各动作执行；无控制台应用错误。

## 已确认事项

以下 4 项于 2026-12-29 随用户回复「确认方案」确认（均按本文推荐方案）：

1. **节点能力全部迁入 feature 注册表并删除 `NodeTypeDisplayMeta` 与 `lib/constants` 中的节点元数据**（`lib` 仅留 `NODE_TYPE` 等纯标识）；调用方（agent / explorer 等）同步迁移，不保留兼容导出。
2. **命令 + placement 两层模型与全界面覆盖**：同一动作跨工具条 / 菜单共享命令；`canvas-controls` 的视图开关与缩放控件也纳入注册表解析并参与自定义（缩放控件可按用户偏好排序 / 隐藏，通过自定义入口恢复）。
3. **自定义工具栏 UI 纳入本期**：账号设置菜单提供入口，按界面页签排序（拖放）与显隐开关、即时生效、单键本机持久化与恢复默认；不做跨设备同步。
4. **节点创建工厂与渲染配置进入 `CanvasNodeDefinition`**：preview / 成本权重由节点定义声明、静态映射绑定；与渐进挂载 Spec 联动，避免两处维护。

## 当前状态

- 2026-12-29 用户确认方案（状态「已确认」）。本轮按确认版本完成实现（工作区改动，**尚未提交**）：
  - 节点定义：新增 `registry/node-definition.ts`、`registry/builtin-nodes.ts`（7 类节点展示 / 创建工厂 / 尺寸 / 生成类别 / 内容门 / 连接策略 / renderProfile）、`registry/node-registry.ts`、`registry/NodeDisplay.tsx`；删除 `NodeTypeDisplayMeta.tsx` 与 `lib/constants.ts` 中的节点颜色 / 连接矩阵 / 节点专属尺寸与 canConnect；节点类型颜色定义最终一并删除（`color` 字段 / `getNodeTypeColor`），右键菜单、渐进外壳与资源管理器图标中性化；调用方（ConfirmCard / Meta / CanvasExplorer / canvas-derived / executors / ConnectionCreateMenu / clipboard / edit-actions / nodes / upload / group 几何）全部迁到注册表；`node-defaults` 改为委托 `createNodeOfType`，空媒体占位尺寸由调用方预解析经 ctx 传入（不读全局 store）；新增纯 `shared/ratio-size-pure.ts` 打破 registry→store 循环；`gen-settings-node` 生成类别、ConnectionSideRail / connection-rules 连接能力统一查询注册表。
  - 命令 / placement：新增 `command-definition.ts`、`tool-registry.ts`、`tool-persistence.ts`、`toolbar-customizer-store.ts`、`definitions/CommonCommands.tsx` / `NodeToolbarCommands.tsx` / `ContextMenuCommands.tsx` / `CanvasControlCommands.tsx`；NodeToolbar 拆为纯渲染器 + `nodes/NodeToolbarControls.tsx` 复合控件；SelectionToolbar / CanvasContextMenu / CanvasControls 均改为 `resolveSurface` 渲染；`use-add-node` 改为 kind → registry 工厂；创建菜单由 `listCreatableNodeDefinitions()` 生成；CanvasContextMenu 移除 6 个 onAdd* props。
  - 偏好 / 自定义：`noxrea-canvas-toolbar-prefs` 版本化单键存储、容错读取、未知 id 忽略、必需入口不可隐藏；新增 `controls/ToolbarCustomizer.tsx`（画布菜单与画布账号设置菜单「自定义工具栏」入口、四界面页签、按 category 分组标题、上下移动排序、显隐开关、恢复默认），挂载于 CanvasPanels；画布页经公共入口 `openToolbarCustomizer` 注入账号菜单；新注册 placement 按 defaultOrder 归并进已有顺序（不追加末尾）。
  - 事件桥与节点动作：编组 / 解组 / 组内布局改为 `use-group-operations` 导出的直接动作（`groupSelectedNodes` / `ungroupSelectedNodes` / `arrangeGroupLayout`），删除 hook 监听与 `CANVAS_GROUP_NODES` / `CANVAS_UNGROUP_NODES`；节点专属动作（下载 / 模板 / 裁剪面板动作 / 抽帧 / 分离音频 / 变速等）改为强类型直连端口 `shared/node-action.ts`（`NodeAction` 判别联合、`useNodeActionHandler` 按节点生命周期注册、`dispatchNodeAction(nodeId, action)` 直接调用），删除 `CANVAS_NODE_ACTION` 与 `EventNames` 及节点侧 window 监听；打开编辑面板类动作（全景 / 裁剪 / 标注 / 多角度）由命令直接写 store 编辑态，面板内动作走类型化派发。
  - 2026-12-29 节点类型颜色删除：移除 `CanvasNodeDefinition.color`、`builtin-nodes` 7 个类型色值与 `getNodeTypeColor`；`getNodeTypeIcon` 改为中性 `currentColor` 图标，右键菜单创建项、渐进外壳、Explorer 图标 / 占位底块全部中性化（Explorer 使用 `bg-muted` / `text-muted-foreground`）；组节点 `data.color` 用户配色保留。
  - 2026-12-29 复审修复：CanvasContextMenu 命令端口补齐 `duplicateSelection` / `deleteSelection` / 编组 / 布局端口（此前缺失导致右键菜单「删除」「创建副本」落入 NOOP 无反应），新增右键删除回归测试；同一轮还修复了 RF select 变更过滤已删实体、运行态上传条目消失时同步释放上传重试上下文。
  - 复查清理（2026-12-29）：删除未消费的 `resizable` / `keepAspectRatio` 节点定义字段与 `isNodeResizable` / `shouldKeepAspectRatio` / `setSurfaceHidden` / `getRegisteredPlacements` 死导出；`use-add-node` 改走 `node-defaults.createDefaultNode` 补齐模型默认比例占位尺寸（修复菜单创建空图片/视频节点丢失默认比例）；`group-toggle` 增加 `canGroup`（≥2 节点才显示编组）；修复 `canConnectToInput` 错误使用输入节点而非源节点的输出能力判定；自定义对话框补齐分组标题与 i18n；`registerNodeActionHandler` 收为模块内部。
  - 测试与验证：新增 `web/src/__tests__/features/canvas/registry/node-tool-registry.test.ts`（9 例）；NodeToolbar / SelectionToolbar / CanvasContextMenu / 面板 / 节点动作 / 注册表 / 架构测试通过；最终 web 全量 Vitest 421 文件 / 4297 用例通过（4 workers 串行任务内执行）、typecheck 通过、变更文件 ESLint 通过；真实浏览器在既有 172 节点画布验证选中节点工具条渲染与「信息」命令打开检查器；未提交。
  - 2026-12-30 复审修复：解组保留原选中非组节点；导演台连接策略 `acceptsInput` 为 false（预览外壳不再出现虚假输入轨）；无目录时快捷模板 / 创建预设命令 `applicable=false`（消除空控件与相邻分隔符）；右键菜单整理 / 适应屏幕归入视图分组；`defaultVisible: false` 支持显式显示（`shown`）；自定义对话框按实际渲染分区（右键 scope、多选主/更多）移动；合并组解组命令为共享 `group-toggle`；连接创建菜单与 Agent 节点创建工厂改由注册表派生；组节点创建尺寸使用定义默认值；工具条子菜单布局关闭动画抑制、控件显示名、未使用端口 / 导出与过时注释清理；补充回归测试。
  - 2026-12-30 预览走查（拦截保存）：空白画布双击空白处打开创建菜单（导演台 / 图片 / 视频 / 文本 / 音频 / 时间线），选择文本 / 图片可创建节点；既有 77 节点画布选中图片节点后节点工具条渲染注册表命令（信息 / 全景 / 裁剪 / 标注 / 多角度 / 打光 / 反推提示词 / 下载 / 预览），点击「信息」打开检查器；节点右键菜单含复制节点 / 复制图片 / 创建副本 / 粘贴 / 删除，「删除」「创建副本」均生效；画布右键菜单含上传 / 粘贴 / 全选 / 整理画布 / 适应屏幕 / 撤销 / 重做 / 自定义工具栏；自定义工具栏对话框四页签（节点工具条 / 多选工具条 / 右键菜单 / 画布控制条）可切换显隐并写入 `noxrea-canvas-toolbar-prefs`，恢复默认后回默认；账号设置菜单含「自定义工具栏」入口；缩放百分比菜单（放大 / 缩小 / 适应屏幕 / 缩放到 50% / 缩放到 100%）与多选工具条（更多操作）由注册表渲染；资源管理器节点图标为中性色、无类型色；组节点 `data.color` 保留。按用户 2026-12-30 指示状态改为已实现（代码仍在工作区未提交）。
  - 2026-12-30 根因改造：节点类型常量与输入 / 输出能力谓词收敛到 `shared/canvas-document.ts`，web `NODE_TYPE` 与节点注册表连接策略委托共享实现；`renderProfile` 成本权重按渐进渲染基准校准（文本 6/1、图片 2/1、视频 2/1、音频 2/0.5、导演台 1/0.5、时间线 1/0.5，详见 [canvas-progressive-node-mounting.md](canvas-progressive-node-mounting.md) 规则 4.1）。
  - 2026-12-30 二次复审修复：Agent `create_node` 工具 kind 枚举移除 `group`（与「空组即删」不变量冲突：agent 无法给新组挂成员，空组在保存 / 加载规范化时被清理；编组统一经选区编组动作创建），服务端 definitions 与前端 executors 同步移除并保持一致性测试通过。
  - 2026-12-30 三次复审根因修复：Agent 系统提示移除「编组节点」创建能力并说明编组由用户选区操作完成；`delete_nodes` 描述改为删除组连带删除全部成员；自定义工具栏按实际渲染分区展示并加分区标题，placement 支持 `displayLabelKey`（节点工具条组命令显示「解组」、多选工具条显示「编组 / 解组」）；节点工具条仅在图片 / 视频节点启用快捷模板 / 创建预设查询；连线创建菜单以节点定义 `connectionCreateOrder` 保持既有顺序；新增一致性测试锁定提示 / 工具描述。 连线创建后的新节点工厂统一经节点注册表 `createDefaultNode`（移除连接 hook 的按类型 switch），布局命令组判断使用 `NODE_TYPE.GROUP` 常量；连线创建菜单按参与节点实际输入能力（含 upload 素材不可作 target）门控输入方向选项；`useAddNode` 移除不可达的 `group` kind（空组即删）。
  - 2026-12-30 四次复审根因修复：持久化偏好通过 registry 注入的 placement key 白名单过滤加载 / 写入 / 清理未知与已删除 key；批量连线拖拽在捕获阶段监听 Escape 取消会话，组轨道拖拽不再依赖清空选区卸载；替换上传把图片 / 视频 source 切为 upload 时同事务移除入边，实时文档与规范保存 / 服务端裁剪一致。
  - 2026-12-30 自定义工具栏重构：修正节点工具条所有节点类型共用单一 surface / 偏好导致自定义列表混入所有节点按钮与重复文案的问题；placement 新增 `nodeType` 与 `customizable`，偏好改为按分区 scope 存储（node-toolbar 按节点类型、selection-toolbar 按 primary/more、context-menu 按 canvas/node），旧全局偏好不迁移并被清理；新增 `customizer-contexts.ts` 生成上下文分区，对话框增加二级上下文选择器、按 category 分区与分区内移动、瞬态变速控件不进入自定义；测试覆盖按类型独立偏好、瞬态排除、分区上下文。
  - 2026-12-30 自定义工具栏体验修订（用户反馈）：移除自定义列表的 category 分类标题与上下移动按钮，改为列表平铺 + 共享 `Sortable` 组件拖放排序（取消拖拽恢复原顺序）；节点工具条移除分类分隔线，顺序与自定义列表一致；所有可自定义界面在全部项隐藏时不渲染空容器（节点工具条由 UI 自持 `NodeToolbar` 包装并在无工具时返回 null，多选工具条 / 画布控制条 / 右键菜单同样短路）；i18n 移除分类 / 上移 / 下移文案并新增拖拽手柄文案。
  - 2026-12-31 节点显示顺序调整：节点定义 `displayOrder` 调整为 文本 → 图片 → 视频 → 音频 → 导演台 → 时间线 → 分组，画布双击创建菜单、连接创建菜单外的节点展示顺序与自定义工具栏节点类型选择器统一按该顺序派生（连接创建菜单继续使用独立 `connectionCreateOrder`）。
  - 2026-12-31 移除画布右键菜单「自定义工具栏」入口（账号设置菜单已提供，不再重复），同步移除不再使用的 `required` placement 标记与测试；右键菜单全部项隐藏时保持空菜单短路。
