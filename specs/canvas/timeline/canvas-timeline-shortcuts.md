# Canvas Timeline Shortcuts（画布时间线快捷键）

状态：已实现（2026-12-01 用户确认补齐走查后完成剩余浏览器复验并把本文改为「已实现」；代码已随 b8baf050/e361f0f2 提交。2026-11-30 用户指示“按推荐确认并实现”，确认的是下列推荐决策。2026-12-02 追加 `Ctrl/Cmd+Y` 等价重做键，规则与帮助文案已同步，状态保持已实现，新增走查与验证记录见「当前状态」。2026-12-11 焦点与键位所有权根因修订稿（规则 2、5 及 node spec 同步改写）已获用户确认并完成实现与浏览器复验；同日追加「动作按钮的指针点击不保留键盘焦点」修订（用户“按你的来”确认）并完成实现与复验；用户随后确认验收并指示标记「已实现」，代码随 `efb2d59b` 提交并推送，详见「当前状态」）

> 本文件为画布时间线编辑器定义快捷键集合、按键映射、键位所有权、焦点归属与帮助展示。本文件不复制其它 Spec 的通用规则；对仍需保留的既有条款只按「文件名 + 规则编号 + 规则标题」引用。被本文件显式取代的条款不得再作为实现依据。
>
> 用户 2026-11-30 在与 OpenCut classic 对比后确认「多选、快捷键更重要」，并明确要求先写 Spec、不写代码。本文件与 `specs/canvas/timeline/canvas-timeline-multi-selection.md` 分拆：该文件定义选择模型与 `Ctrl/Cmd+A`、Escape、Delete 的语义；本文件只定义按键映射、键位所有权、焦点归属与帮助面板，不重复这些语义正文。

## 目标

1. 在不改变时间线文档、数据模型与导出语义的前提下，把编辑器内快捷键补齐到常用 NLE 操作覆盖：播放/定位、逐帧/跳秒、分割/左右切、吸附开关、删除/撤销重做。
2. 把 DOM 焦点、键位所有权与编辑器命令上下文分离：文本编辑与复合控件保留原生键盘行为；普通按钮/链接只拥有激活键（Space/Enter），方向键等编辑键归时间线；指针交互后焦点进入对应编辑分区，而不是停留在上一个按钮。
3. 提供一个与时间线编辑器上下文绑定的快捷键速查入口，避免用户只能依赖外部文档或记忆。
4. 不引入可自定义绑定、全局事件总线或跨 feature 隐式通信。

## 范围

- `TimelineShortcut` 动作集合、统一键位路由与键位所有权分类。
- `Ctrl/Cmd+A` 与 Escape/Delete 的映射归属（语义引用多选 Spec）。
- 左右切、吸附开关的新键位与启用条件。
- 键位所有权、事件优先级与早退条件。
- 时间线、预览、检查器、素材面板四个焦点分区，指针按下焦点交接与键盘进入路径。
- 编辑器内快捷键帮助 UI 与中英文案。
- 相关单测、i18n 键一致性测试与浏览器走查。

## 非目标

- 修改画布全局快捷键映射；画布快捷键沿用 `specs/canvas/canvas-root-decomposition.md` 与现有 `use-canvas-keyboard`。
- 片段焦点式键盘选区（方向键在片段间移动焦点）；语义由 `specs/canvas/timeline/canvas-timeline-multi-selection.md` 定义。
- 剪贴板（复制/粘贴/剪切）与关键帧/书签快捷键。
- 快捷键自定义、持久化、冲突编辑器与高峰值内存的输入法场景。
- 修改播放引擎、预览渲染、导出流程或保存模型。
- 新增 F6/面板轮换快捷键；纯键盘进入主编辑区使用既有 Tab 顺序。

## 术语

| 术语 | 定义 |
| --- | --- |
| 时间线快捷键 | 仅在时间线编辑器打开且其内部状态允许时解析的键盘动作 |
| 键位所有者 | 键盘事件目标按角色归入文本编辑、复合控件、激活控件、编辑器表面或阻断态，决定其是否拥有当前按键 |
| 文本编辑上下文 | 文本类 `input`、`textarea`、`contenteditable`、`[role="textbox"]`；拥有全部原生编辑键，包括 `Ctrl/Cmd+A`、撤销/重做与 `Delete/Backspace`。滑杆/复选框等非文本 input 不属于文本编辑上下文 |
| 复合控件 | `select`、菜单、Tabs、Radio、Checkbox、Slider、分隔条、列表/树/选项等需要方向键、Home/End、Space/Enter 或字母 typeahead 的控件；保留其原生键位 |
| 激活控件 | 原生 `button`、`a[href]`、`[role="button"]` 等；只拥有激活键（`button` 为 Space/Enter，链接为 Enter），其余键归时间线 |
| 编辑器表面 | 时间线、预览、检查器、素材面板等分区中的非控件区域；拥有全部时间线命令 |
| 焦点分区 | 编辑器内可程序化聚焦的四个区域根：时间线、预览、检查器、素材面板；指针按下非控件区域时焦点转移到最近分区根 |
| 早退状态 | `exporting`、`dragSessionActive`、`confirmDiscard`、`confirmSourceRemoval` 以及框选会话进行中，其中选中态相关早退不得阻止文本上下文的原生全选 |

## 业务规则

### 1. 键位映射

1. 保留现有映射（`specs/canvas/timeline/canvas-timeline-node.md` 4.10「快捷键（编辑器内）」与 10.11.4「键盘与播放」）：
   - `Space`：播放/暂停；
   - `←` / `→`：逐帧后退/前进；
   - `Shift+←` / `Shift+→`：可视片段选中时换位，其他情况 ±1 秒；
   - `Home` / `End`：跳到 0 / 合成末尾；
   - `S` / `s`：在播放头分割；
   - `Delete` / `Backspace`：删除有效选中片段；
   - `Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z`（以及 `Ctrl/Cmd+Y`）：撤销/重做；
   - `Esc`：分层取消，见 `specs/canvas/timeline/canvas-timeline-node.md` 10.6.7「Dialog Escape 分流」。
2. 新增映射：
   - `J` / `j`：后退 1 秒；`K` / `k`：播放/暂停；`L` / `l`：前进 1 秒；其中 `J/L` 的语义与既有 `Shift+←/→` 的 ±1 秒一致，但不受可视片段换位分流影响；
   - `Q` / `q`：左切；`W` / `w`：右切；仅主选区片段可操作，启用条件复用工具栏 `canCutLeft/canCutRight`；
   - `N` / `n`：切换吸附开关；开关本身是会话内状态，沿用 `specs/canvas/timeline/canvas-timeline-node.md` 4.6「吸附开关」。
3. `Ctrl/Cmd+A`：键位归属时间线编辑器（文本选择上下文除外），选择结果由 `specs/canvas/timeline/canvas-timeline-multi-selection.md` 业务规则 2.7「全选命令」定义。
4. `?`：在时间线编辑器内暂不新增全局帮助热键；帮助入口按规则 4 的显式按钮触发。理由：画布 `?` 在编辑器打开时已让位，恢复会引入跨 feature 注入（待确认项见文末）。
5. 不新增：`Ctrl+C/X/V/D`、时间线内的数字/标记快捷键。需要时另立修订。

### 2. 解析优先级与键位所有权

1. `resolveTimelineShortcut` 仍是唯一解析入口；判定顺序固定为：`defaultPrevented` / 输入法组合 → 早退状态 → 文本编辑目标（全部让位）→ `Ctrl/Cmd+Z` 撤销、`Ctrl/Cmd+Shift+Z` / `Ctrl/Cmd+Y` 重做 → `Ctrl/Cmd+A`（不含 Alt/Shift）→ 其他 Ctrl/Meta/Alt 组合不处理 → `Delete/Backspace` 选区级命令 → 复合控件让位 → 激活控件的激活键让位 → 无修饰键映射。新增键位不得改变该顺序。
2. 文本编辑目标拥有全部原生编辑键：`Ctrl/Cmd+A`、`Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z` / `Ctrl/Cmd+Y`、`Delete/Backspace`、Space、方向键等一律不进入时间线命令；文本片段就地编辑期间同样按文本编辑目标处理。
3. 复合控件拥有其原生键盘交互：`select`、菜单、Tabs、Radio、Checkbox、Slider、列表/树/选项、分隔条等不进入时间线映射。`Delete/Backspace` 是选区级命令，除文本编辑目标与分隔条外继续执行删除（沿用 2026-12-02 修订）。
4. 激活控件只拥有激活键：原生 `button` / `[role="button"]` 的 Space/Enter、`a[href]` 的 Enter 保留原生；其余按键（方向键、Home/End、J/K/L、S/Q/W/N、Delete 等）按时间线命令处理。Enter 在按钮/链接上必须激活控件，不得触发文本片段就地编辑。该所有权以控件当前持有键盘焦点为前提：指针点击动作按钮时按规则 5.2 把焦点交回分区，因此鼠标操作后 Space 归时间线；Tab 聚焦按钮时 Space/Enter 仍按本条原生激活。
5. 编辑器表面（分区根、片段、标尺、空白等非控件区域）拥有全部时间线命令。
6. `Ctrl/Cmd+A`：文本编辑目标保留原生全选；其他目标进入 `select-all`；早退状态下由 `shouldSuppressTimelineSelectAll` 阻止浏览器全选编辑器 chrome。
7. Shift+方向键的换位/±1 秒分流继续由调用方按选区计算 `reorderVisualClip`；`J/L` 不走该分流。
8. 新键位统一大小写：`event.key.toLowerCase()`，不依赖 `event.code`；输入法组合期间不处理——`KeyboardEvent.isComposing` 为 true 或 `keyCode` 为 229 时早退。`TimelineShortcutEvent` 只保留键名与修饰键字段，实现时须把组合状态纳入事件判定或前置守卫，不得据此吞掉输入法候选键。
9. 判定只基于元素语义角色与原生元素类型，不为单个控件叠加标记或分支；删除 `isTimelineShortcutTarget` 的“交互目标一律让位”语义。`data-editor-pane` 只用于指针焦点交接（规则 5），不参与快捷键判定；焦点跳过只用于指针交接，不参与快捷键判定。

### 3. 早退与冲突

1. `exporting`、`dragSessionActive`、`confirmDiscard`、`confirmSourceRemoval` 与框选会话进行中：全部时间线快捷键早退（文本上下文 `Ctrl/Cmd+A` 守卫除外）。
2. 画布宿主在媒体编辑器打开期间整体让位（`web/src/features/canvas/hooks/use-canvas-keyboard.ts:123-126`），因此同一按键不会双触发；时间线不得依赖“让位缺失”来接管快捷键。
3. Dialog 的 Escape 由 Radix `onEscapeKeyDown` 分层处理，不进入 `resolveTimelineShortcut`；沿用 `specs/canvas/timeline/canvas-timeline-node.md` 10.6.7 与 10.8.9 第 9 条。
4. 键盘事件只挂在时间线编辑器的 window 监听上；编辑器卸载必须清理，不新增第二套 window 监听。沿用 `specs/canvas/timeline/canvas-timeline-node.md` 4.10 与现有 `TimelineEditor.tsx:869-977`。
5. 早退状态优先于键位所有权；早退时不执行任何时间线命令，仅文本编辑上下文的 `Ctrl/Cmd+A` 守卫仍按规则 2.6 执行。

### 4. 帮助展示

1. 时间线编辑器头部新增一个快捷键帮助按钮，用 `Popover` 展示分组表：播放/定位、编辑、选择、通用。图标按钮只保留 `aria-label`，不额外挂 Tooltip；入口与 `PopoverContent` 遵循 `web/AGENTS.md` 八.6「第三方 UI 库使用规范」中 Popover 焦点与 Portal 契约，不自定义 z-index/Portal。
2. 帮助内容是静态速查，不做键位录制或冲突检测；表中展示的按键必须与 `resolveTimelineShortcut` 的实际映射一致，并由测试锁定。
3. 修饰键展示复用 `lib/platform.ts` 的 `modKey`（Windows/Linux 显示 `Ctrl`，Apple 显示 `⌘`）；不硬编码平台符号。
4. 帮助文案放在 `timeline.shortcuts.*` i18n 子树，中英键集合与内容一致性由 `web/src/__tests__/lib/i18n/timeline-keys.test.ts` 覆盖。
5. 编辑器内的帮助按钮不接入画布 `?` port；画布页面壳的快捷键 Dialog 继续只显示画布键位。跨上下文帮助合并是待确认项。

### 5. 焦点归属与编辑区

1. 编辑器划分为四个焦点分区：时间线（轨道视口）、预览（预览舞台）、检查器（属性面板）、素材面板。分区根使用 `data-editor-pane` 标记；每个分区提供一个 `data-editor-pane-focus` 焦点锚点（可为分区根本身），由该锚点承载 `aria-label` 与焦点：
   - 时间线：分区根为轨道卡片，锚点为轨道视口，`aria-label=timeline.tracks.region`，`tabIndex={0}`；
   - 预览：分区根为预览列卡片（含传输条与舞台），锚点为预览舞台，`aria-label=timeline.preview.stage`，`tabIndex={0}`；
   - 检查器：锚点为属性面板，`aria-label=timeline.inspector.title`，`tabIndex={-1}`；
   - 素材面板：锚点为素材卡片，`aria-label=timeline.bin.region`，`tabIndex={-1}`。
   时间线与预览提供 `tabIndex={0}` 作为纯键盘进入点；检查器与素材面板沿用内部可聚焦控件，不新增第二个 Tab 停靠点。
2. 编辑器根在 `pointerdown` 捕获阶段处理非控件区域：若按下目标位于某个分区内，且不在文本/复合/激活控件内，则找到最近的分区根及其焦点锚点，调用锚点的 `focus({ preventScroll: true })`。动作按钮（`button` / `summary` / `a[href]` / `role="button"` / `role="link"`）的指针主键按下不走此路径，而是在 `mousedown` 捕获阶段阻止浏览器默认的“按下即聚焦”，把焦点交给最近分区锚点，再让 click 照常派发；这样鼠标点过的按钮不保留焦点，后续 Space 归时间线而不是再次激活按钮。动作按钮位于任一分区之外（如编辑器头部）时回退到时间线锚点。浮层已接管焦点（焦点位于菜单/列表/对话框等浮层内）、按下目标位于嵌套对话框内，或目标为文本/复合控件时不交接。交接不得 `stopPropagation`，不得改变 click 激活、链接导航、选区、拖动、指针捕获或滚动位置。
3. 文本输入与复合控件按下时保持原生焦点；动作按钮的指针按下不保留焦点（按 5.2 交接），键盘 Tab 聚焦动作按钮时保持焦点并按规则 2.4 激活。原生禁用控件不接收焦点，按编辑器表面处理。焦点仍在按钮上是正常状态，方向键等编辑键由规则 2 的键位所有权决定，不依赖焦点位置。
4. 分区根仅在 `focus-visible` 时显示焦点环；指针按下与程序化焦点交接不显示焦点环，且该指针焦点锚点即使随后使用键盘快捷键也不显示焦点环（通过指针焦点标记抑制）；Tab 进入获得的焦点正常显示键盘焦点环。时间线/预览的 `tabIndex={0}` 必须保留可见的键盘焦点样式。
5. 指针按下片段、标尺、播放头、预览画布/空白、检查器空白、素材卡片空白均落入上述规则；动作按钮按 5.2 交回分区；分隔条、浮层、菜单以及文本/复合控件内部不交接焦点。
6. 素材面板添加成功后的焦点交接继续按 `canvas-timeline-node.md` 10.8.2.12；其目标即时间线分区根，程序化聚焦使用 `preventScroll` 且不显示焦点环。
7. 文本就地编辑、Dialog、Popover 的焦点恢复沿用现有 Radix/组件契约；本条不新增第二套焦点恢复逻辑，也不新增全局焦点管理器或事件总线。

## 异常与边界

- 播放中：`Q/W/S` 按现有按钮启用条件处理（播放中禁用），`J/L/Space/方向键` 仍可用于定位/播放控制。
- 导出中：所有时间线快捷键早退，包括撤销/重做；仅文本上下文 `Ctrl/Cmd+A` 守卫仍执行。
- 拖动/框选会话中：快捷键早退；Esc 由会话本身取消，按 `specs/canvas/canvas-editing-panel-pointer-sessions.md` 规则 3「取消收尾」与 `specs/canvas/timeline/canvas-timeline-node.md` 10.11.3.4 执行。
- 无选中片段：`S/Q/W/Delete` 早退或命令自身禁用，不改变播放头、不产生历史。
- 文本编辑目标聚焦：全部按键原生，包括 `Ctrl/Cmd+A`、撤销/重做、`Delete/Backspace`、Space 与方向键；时间线不穿透。Esc 只结束编辑（blur/提交），按 10.6.7 执行。
- 复合控件聚焦：`select`、Tabs、ToggleGroup/Radio、Slider、Checkbox、菜单、分隔条等保留原生键位；`Delete/Backspace` 仅按规则 2.3 的选区级例外处理，分隔条全部让位。
- 激活控件聚焦：普通按钮/链接的 Space/Enter 保留原生；方向键、Home/End、J/K/L、S/Q/W/N 等仍归时间线；Enter 不触发文本片段就地编辑。
- 指针交互后：时间线/预览/检查器/素材面板的非控件区域按下后焦点进入对应分区根；按钮、输入框、菜单、滑杆等控件保持焦点。

## 技术影响

### 前端

- 必改：`web/src/features/canvas/timeline/editor/shortcut-target.ts`（键位所有权分类、动作联合与映射，删除 `isTimelineShortcutTarget` 的交互目标一律让位语义）、`TimelineEditor.tsx`（keydown 分流、命令调用、编辑器根 `pointerdown` 捕获与分区焦点交接、Enter 就地编辑守卫）、`TimelineTracks.tsx` / `TimelineInspector.tsx` / `TimelineSourceBin.tsx` / 预览舞台（`data-editor-pane`、`tabIndex`、区域名称与 `focus-visible` 样式）、`TimelineHeader.tsx` 或编辑器头部（帮助按钮）、`components/ui/AppIcon` 的现有图标出口、i18n 中英文案。
- 复用：`TimelineEditor.tsx` 现有的 `splitSelected` / `cutClipLeft` / `cutClipRight` / `setSnapEnabled` / `draft.undo` / `draft.redo` / `seek` 命令，不新增第二套业务动作；`lib/platform.ts` 的 `modKey`；`components/ui` 的 `Popover`/`Button`。
- 焦点交接只通过编辑器根的一次 `pointerdown` 捕获与分区根属性实现，不新增全局焦点管理器、模块级单例或跨 feature 事件总线。
- 模块与控件边界遵循 `web/AGENTS.md` 八.4「领域层规范」、八.5「UI 基础层规范」、八.6「第三方 UI 库使用规范」与九.2「重构后的维护约束」。
- 不新增跨 feature 依赖；帮助面板属于 `features/canvas/timeline/editor/` 内部组合，不通过全局事件总线通信。

### 测试

- 扩充 `web/src/__tests__/features/canvas/timeline/shortcut-target.test.ts`：新键位映射、大小写、`isComposing`、修饰键组合、键位所有权矩阵（文本/复合/激活/编辑器表面/阻断）与早退优先级。
- 新增/扩充编辑器编排测试：window keydown 到命令的端到端行为、一次历史、与 `dragSessionActive`/确认框的互斥、帮助按钮可访问性与映射一致性。
- 新增编辑器级焦点测试：按钮聚焦时方向键逐帧、Space/Enter 原生激活；指针按下时间线/预览/检查器/素材面板后焦点进入分区根；`preventScroll` 不改写时间线横向滚动；指针焦点不显示焦点环；Enter 在按钮上激活、在编辑器表面进入文本就地编辑。
- i18n：`timeline-keys.test.ts` 自动覆盖中英键集合。
- 浏览器走查：1557×745 与 1024×768、明暗主题、焦点在按钮/滑杆/输入框、指针焦点交接、播放/导出/拖动会话、Apple/Windows 修饰键展示。

## 与现有 Spec 的关系

- `specs/canvas/timeline/canvas-timeline-node.md` 4.10「快捷键（编辑器内）」由本文件取代；其余条款继续有效。
- `specs/canvas/timeline/canvas-timeline-node.md` 10.8.1.3「4.10 快捷键集合与 4.9 语义不变」仅就快捷键集合部分由本文件取代；4.9「选中为单选」/Esc 语义由 `specs/canvas/timeline/canvas-timeline-multi-selection.md` 与该 Spec 10.6.7 权威定义。
- `specs/canvas/timeline/canvas-timeline-node.md` 10.8.3.7「快捷键作用目标」由本文件规则 2「解析优先级与键位所有权」与规则 5「焦点归属与编辑区」取代；10.8.9 第 9 条「交互目标键盘例外」、10.11.4「键盘与播放」、10.11.10 第 41 条按本文件同步改写；10.6.7「Dialog Escape 分流」、10.9.3「文本选择」、10.8.2.12「添加后的焦点交接」只引用，不复制正文。
- `specs/canvas/timeline/canvas-timeline-multi-selection.md`：业务规则 1–4「选择模型/点选与追加/框选/多选下的编辑语义」定义选择行为；其中业务规则 2.7「全选命令」、2.8「取消选择命令」与 Delete 语义由该文件权威定义，本文件只引用。
- `specs/canvas/timeline/canvas-timeline-preview-editing.md`：预览舞台的指针交互与手势语义仍由该文件定义；焦点分区与按键所有权按本文件规则 2/5，不重复定义。
- `specs/canvas/timeline/canvas-timeline-text-track.md`：文本就地编辑的 Enter/Escape/失焦语义仍由该文件定义；Enter 是否进入就地编辑取决于本文件规则 2 的键位所有权。
- `specs/canvas/canvas-root-decomposition.md`：画布快捷键说明弹窗归属页面壳、输入阻断折算与不写 canvas store 的规则只引用；本文件不修改画布页面壳 port。
- `specs/canvas/canvas-editing-panel-pointer-sessions.md`：拖动会话的取消收尾规则只引用。
- `web/AGENTS.md` 八.6、九.2：组件焦点、Portal、主题 token 与明暗主题约束只引用，不复制。

## 验收标准

1. 表中所有键位在实际编辑器中可触发对应动作，且大小写与平台修饰键展示一致。
2. `J/L` 的定位与既有 `Shift+←/→` 在非可视片段场景完全一致；`Q/W` 的启用条件与工具栏按钮一致。
3. `N` 切换吸附开关，视觉与 `aria-pressed` 状态同步，不产生历史。
4. 文本编辑目标内全部按键原生（含 `Ctrl/Cmd+A`、撤销/重做、`Delete/Backspace`）；复合控件保留原生键位；普通按钮/链接只拥有 Space/Enter，方向键等编辑键归时间线；分隔条全部时间线快捷键让位。
5. 导出中、确认框、拖动/框选会话进行中快捷键早退（文本上下文 `Ctrl/Cmd+A` 守卫除外）。
6. 帮助按钮可聚焦、打开/关闭遵循 Popover 契约，列出的按键与实际映射一致，明暗主题可读。
7. 快捷键单测、编辑器编排测试、i18n 键一致性、类型检查与变更文件 lint 串行通过；真实浏览器走查覆盖 1557×745 与 1024×768、明暗主题、焦点在按钮/滑杆/输入框、指针焦点交接、Apple/Windows 平台展示（可用模拟展示验证）。
8. 用户操作序列：点击播放 → 暂停 → 指针拖动时间线播放头 → 按 `→`/`←` 逐帧；播放按钮在指针按下后不保留焦点，焦点位于所属分区锚点；焦点在播放按钮上时按 `→` 也逐帧。鼠标点击任意动作按钮后按 Space 执行播放/暂停，不再次激活该按钮。
9. 指针按下时间线、预览、检查器与素材面板的非控件区域后焦点进入对应分区锚点；按下动作按钮后焦点进入其所属分区（编辑器头部回退到时间线）；文本输入、菜单、滑杆保持原生焦点；`preventScroll` 不改写时间线横向滚动位置；指针焦点与随后的快捷键不显示焦点环，Tab 进入显示焦点环；键盘 Tab 聚焦按钮时 Space/Enter 仍原生激活。
10. 选中文本片段后，键盘聚焦的普通按钮上按 Enter 激活按钮而非进入就地编辑；焦点在编辑器表面（含指针点击按钮后的分区锚点）时 Enter 进入就地编辑。
11. 键盘所有权矩阵覆盖文本/复合/激活/编辑器表面/阻断态；现有 Delete、焦点交接、文本全选与帮助面板用例同步通过。

## 已确认决策

2026-11-30 用户指示“按推荐确认并实现”；以下推荐项视为用户确认，其余规则按本文件既有正文执行：

1. 第一批加入 `J/K/L`、`Q/W`、`N` 全部键位。
2. 帮助入口采用时间线编辑器头部独立静态 `Popover`，不并入画布页面壳全局 Dialog。
3. 时间线编辑器内不恢复 `?` 帮助热键。
4. `Ctrl/Cmd+Y` 作为 `Ctrl/Cmd+Shift+Z` 的等价重做键；键位优先级与普通按钮/链接的键位例外沿用本文规则 2「解析优先级与键位所有权」。
5. 只做静态键位说明，不实现绑定录制与持久化。
6. 2026-12-11 用户确认根因方向与行为契约：DOM 焦点、键位所有权、编辑器命令上下文分离；普通按钮聚焦时方向键等编辑键归时间线，Space/Enter 保留按钮原生；不接受兼容层。用户于同日指示“开始实现”，修订稿进入实现。
7. 2026-12-11 用户追加确认（“按你的来”）：动作按钮的指针点击不保留焦点，焦点交给所属分区锚点，鼠标操作后 Space 归时间线且不显示按钮焦点环；键盘 Tab 聚焦按钮时保留原生 Space/Enter 与焦点环；浮层关闭后的 WAI-ARIA 焦点归还保持标准行为。
8. 2026-12-11 用户确认验收并指示标记「已实现」；实现代码随 `efb2d59b` 提交并推送到 `origin/main`。

## 待确认事项

1. 纯键盘进入主编辑区只使用 Tab 顺序，不新增 F6/面板轮换；如需要更快的分区切换，另立修订。

## 当前状态

- 2026-12-11（追加修订）：用户反馈“点击任意按钮后按钮仍显示焦点框，且 Space 直接激活按钮而不是快捷键”；确认“按你的来”，采用动作按钮指针点击不保留焦点、焦点交回所属分区锚点、键盘 Tab 聚焦按钮时保留原生 Space/Enter 与焦点环、浮层关闭焦点归还保持标准的方案。实现：新增 `pane-focus.ts`（`findPaneFocusAnchor` / `focusPaneAnchor` / `isPointerFocusedElement`）；`TimelineEditor` 在 `mousedown` 捕获阶段对动作按钮阻止默认聚焦并交回分区（编辑器头部回退时间线），预览分区根改为预览列卡片；`TimelineTracks` 视口控制器与素材添加后的焦点交接复用指针焦点标记；`globals.css` 以 `[data-pointer-focus]:focus-visible { box-shadow: none }` 抑制指针焦点的焦点环。自动化验证：`TimelineEditorFocusShortcut.test.tsx` 7 项（含键盘聚焦 Space 原生、指针点击后 Space 播放/暂停、头部按钮回退时间线、指针添加后交回时间线）、新增 `pane-focus.test.ts` 3 项、`TimelineSourceBin.test.tsx` 27 项与 `shortcut-target.test.ts` 73 项，共 110 项通过；另 `TimelineTracks` 195 项及关联编辑器套件 94 项通过；web `tsc --noEmit` 与变更文件 ESLint 通过。浏览器复验（localhost:3000 现有 dev server，`mtxij9lscl5m0a` 未保存草稿）：真实指针点击播放后播放开始，活动元素为「预览编辑区」而非按钮，带 `data-pointer-focus`、`:focus-visible` 为 false、无 box-shadow；键盘事件 Space 被时间线消费并切回暂停；点击缩放菜单后 Radix 菜单打开且焦点在菜单内；点击标尺后焦点为「轨道编辑区」，Home/ArrowRight 使时间从 00:00:00 前进到 00:00:01；帮助 Popover 与预览静音按钮的焦点交接正常；CSSOM 确认抑制规则存在且位于 utilities 层之外（优先于 `focus-visible:ring-2`）。未验证项：浏览器真实键盘按键（仅有合成 KeyboardEvent）与键盘输入后 `:focus-visible` 翻转的逐像素走查。用户随后确认验收并指示标记「已实现」；代码随 `efb2d59b` 提交并推送到 `origin/main`。
- 2026-12-11：用户反馈“点击播放/暂停后拖动播放头，再按方向键仍被按钮焦点截断”，并要求从根因解决、不考虑工作量、不向后兼容。根因是 `isTimelineShortcutTarget` 把 `button` 等激活控件当作全键所有者，且时间线非控件区域不接收焦点。已按确认稿实现统一键位所有权（`text` / `widget` / `activation` / `editor`）、四个焦点分区与 `pointerdown` 焦点交接、普通按钮只拥有 Space/Enter、文本/复合控件原生、Enter 就地编辑受所有权约束。自动化验证：`shortcut-target.test.ts` 73 项、新增 `TimelineEditorFocusShortcut.test.tsx` 4 项（用户序列、四分区焦点、按钮 Enter 与编辑器表面 Enter）、`TimelineTracks.test.tsx` 195 项及素材箱/检查器/预览布局/预览缩放/时间线 i18n 共 108 项通过；web `tsc --noEmit` 与变更文件 ESLint 通过。浏览器复验（localhost:3000 现有 dev server）：真实指针按“播放 → 暂停 → 点击标尺”后活动元素为「轨道编辑区」，`ArrowRight` 被消费且时间前进一帧（00:22:13 → 00:22:14），播放按钮聚焦时 Space 未被阻止；素材面板/属性/预览编辑区/轨道编辑区四分区 pointerdown 焦点交接、文本检查器 textarea 保留原生方向键与 Ctrl+A、按钮 pointerdown 保留焦点均通过（其中“按钮 pointerdown 保留焦点”已被同日追加修订取代：动作按钮指针点击改为把焦点交回分区）；真实指针聚焦后 `:focus-visible` 为 false、无描边或阴影，键盘可见焦点环未受破坏；缩放 Slider 与 Tab 页签的方向键由控件原生处理且不触发跳转。后续同上条追加修订：用户已验收，代码随 `efb2d59b` 提交并推送。
- 2026-12-02：新增 `Ctrl/Cmd+Y` 等价重做键与快捷键帮助文案；自动化已覆盖 `Ctrl+Y`、Shift+Y 不处理及帮助面板的中英文键位。浏览器预览已确认快捷键面板显示 `Ctrl+Shift+Z / Ctrl+Y` 且 `Ctrl+Y` 可触发重做；自动保存改造的重做写回节点走查由 `specs/canvas/canvas-autosave-history-semantics.md` 记录。用户追加确认快捷键图标按钮不需要 Tooltip，4.1 已同步；本次验证记录见 `specs/canvas/timeline/canvas-timeline-node.md` 10.26。未重复提交本 Spec 的旧验收记录。
- 2026-12-01：补齐走查并回写状态。预览标签页（localhost:3000，画布 `mtxij9lscl5m0a`，未保存草稿）复核快捷键帮助 Popover：按钮「时间线快捷键」可点击，面板列出空格/K/←/→/J/L/Home/End/S/Q/W/Delete·Backspace/Ctrl+Z/Ctrl+Shift+Z/Ctrl+A/Esc/Ctrl·Shift+点击/拖拽/N，与键位表和 i18n 一致；1557×745 与 1024×768 下编辑器无横向溢出；明暗主题切换后快捷键面板与编辑器保持可用，暗色已恢复。Apple/Windows 平台展示口径由 `modKey` 共用实现与 i18n 键测试约束，当前浏览器环境仅验证 Windows 展示（Ctrl）。代码已提交；push 未进行。用户确认按现有证据验收后，本文状态改为「已实现」。
- 2026-11-30：用户按推荐确认；状态由草稿转为已确认并进入实现。此前仅调研 OpenCut classic（`cf5e79e`）与本地源码；自动化与浏览器验收尚未完成。
- 2026-11-30：实现已完成；`tsc --noEmit`、web lint 与 timeline/i18n/架构测试（35 文件、610 用例）通过；浏览器已走查 1557×745 与 1024×768 的快捷键面板、全选/追加切换、框选与批量删除/撤销；修复全选键被前置 `preventDefault` 阻断后，复核 Ctrl+A 全选、非文本快捷键目标消费与文本输入保留原生全选。仍待用户人工验收与单独授权的 commit/push，故状态保持“已确认”。
