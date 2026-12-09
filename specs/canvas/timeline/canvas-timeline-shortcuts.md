# Canvas Timeline Shortcuts（画布时间线快捷键）

状态：已实现（2026-12-01 用户确认补齐走查后完成剩余浏览器复验并把本文改为「已实现」；代码已随 b8baf050/e361f0f2 提交。2026-11-30 用户指示“按推荐确认并实现”，确认的是下列推荐决策。2026-12-02 追加 `Ctrl/Cmd+Y` 等价重做键，规则与帮助文案已同步，状态保持已实现，新增走查与验证记录见「当前状态」）

> 本文件为画布时间线编辑器定义快捷键集合、按键映射、作用目标判定与帮助展示。本文件不复制其它 Spec 的通用规则；对仍需保留的既有条款只按「文件名 + 规则编号 + 规则标题」引用。被本文件显式取代的条款不得再作为实现依据。
>
> 用户 2026-11-30 在与 OpenCut classic 对比后确认「多选、快捷键更重要」，并明确要求先写 Spec、不写代码。本文件与 `specs/canvas/timeline/canvas-timeline-multi-selection.md` 分拆：该文件定义选择模型与 `Ctrl/Cmd+A`、Escape、Delete 的语义；本文件只定义按键映射、目标判定与帮助面板，不重复这些语义正文。

## 目标

1. 在不改变时间线文档、数据模型与导出语义的前提下，把编辑器内快捷键补齐到常用 NLE 操作覆盖：播放/定位、逐帧/跳秒、分割/左右切、吸附开关、删除/撤销重做。
2. 保持现有“交互控件优先、文本输入不穿透、导出/确认/拖动会话早退”的键盘契约，新快捷键不抢走 Radix/Button/Slider 等控件的原生键盘行为。
3. 提供一个与时间线编辑器上下文绑定的快捷键速查入口，避免用户只能依赖外部文档或记忆。
4. 不引入可自定义绑定、全局事件总线或跨 feature 隐式通信。

## 范围

- `TimelineShortcut` 动作集合与 `resolveTimelineShortcut` 映射。
- `Ctrl/Cmd+A` 与 Escape/Delete 的映射归属（语义引用多选 Spec）。
- 左右切、吸附开关的新键位与启用条件。
- 目标判定、事件优先级与早退条件。
- 编辑器内快捷键帮助 UI 与中英文案。
- 相关单测、i18n 键一致性测试与浏览器走查。

## 非目标

- 修改画布全局快捷键映射；画布快捷键沿用 `specs/canvas/canvas-root-decomposition.md` 与现有 `use-canvas-keyboard`。
- 片段焦点式键盘选区（方向键在片段间移动焦点）；语义由 `specs/canvas/timeline/canvas-timeline-multi-selection.md` 定义。
- 剪贴板（复制/粘贴/剪切）与关键帧/书签快捷键。
- 快捷键自定义、持久化、冲突编辑器与高峰值内存的输入法场景。
- 修改播放引擎、预览渲染、导出流程或保存模型。

## 术语

| 术语 | 定义 |
| --- | --- |
| 时间线快捷键 | 仅在时间线编辑器打开且其内部状态允许时解析的键盘动作 |
| 交互目标 | 原生可编辑元素、可聚焦控件或带 ARIA role 的交互元素；判定沿用 `specs/canvas/timeline/canvas-timeline-node.md` 10.8.3.7「快捷键作用目标」 |
| 文本选择上下文 | 文本类 `input`、`textarea`、`contenteditable`、`[role="textbox"]`；滑杆/复选框等非文本 input 不属于文本选择上下文 |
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

### 2. 解析优先级与目标判定

1. `resolveTimelineShortcut` 的判定顺序保持为：`defaultPrevented` → `Ctrl/Cmd+Z` 撤销、`Ctrl/Cmd+Shift+Z` / `Ctrl/Cmd+Y` 重做优先 → 其他 Ctrl/Meta/Alt 组合不处理 → 交互目标不处理 → 无修饰键映射。新增键位不得改变该顺序。
2. `Ctrl/Cmd+A` 的文本上下文守卫必须在所有早退条件之前执行，沿用 `specs/canvas/timeline/canvas-timeline-node.md` 10.9.3「文本选择」第 2 条；非文本目标仍消费事件，防止浏览器全选编辑器 chrome。
3. 撤销/重做在聚焦按钮、标签、滑杆等交互目标时仍生效；其余新键位在交互目标内一律不触发。
4. Shift+方向键的换位/±1 秒分流继续由调用方按选区计算 `reorderVisualClip`；`J/L` 不走该分流。
5. 新键位统一大小写：`event.key.toLowerCase()`，不依赖 `event.code`；输入法组合期间不处理——`KeyboardEvent.isComposing` 为 true 或 `keyCode` 为 229 时早退。现有 `TimelineShortcutEvent` 只保留键名与修饰键字段，实现时须把组合状态纳入事件判定或前置守卫，不得据此吞掉输入法候选键。

### 3. 早退与冲突

1. `exporting`、`dragSessionActive`、`confirmDiscard`、`confirmSourceRemoval` 与框选会话进行中：全部时间线快捷键早退（文本上下文 `Ctrl/Cmd+A` 守卫除外）。
2. 画布宿主在媒体编辑器打开期间整体让位（`web/src/features/canvas/hooks/use-canvas-keyboard.ts:123-126`），因此同一按键不会双触发；时间线不得依赖“让位缺失”来接管快捷键。
3. Dialog 的 Escape 由 Radix `onEscapeKeyDown` 分层处理，不进入 `resolveTimelineShortcut`；沿用 `specs/canvas/timeline/canvas-timeline-node.md` 10.6.7 与 10.8.9 第 9 条。
4. 键盘事件只挂在时间线编辑器的 window 监听上；编辑器卸载必须清理，不新增第二套 window 监听。沿用 `specs/canvas/timeline/canvas-timeline-node.md` 4.10 与现有 `TimelineEditor.tsx:869-977`。

### 4. 帮助展示

1. 时间线编辑器头部新增一个快捷键帮助按钮，用 `Popover` 展示分组表：播放/定位、编辑、选择、通用。图标按钮只保留 `aria-label`，不额外挂 Tooltip；入口与 `PopoverContent` 遵循 `web/AGENTS.md` 八.6「第三方 UI 库使用规范」中 Popover 焦点与 Portal 契约，不自定义 z-index/Portal。
2. 帮助内容是静态速查，不做键位录制或冲突检测；表中展示的按键必须与 `resolveTimelineShortcut` 的实际映射一致，并由测试锁定。
3. 修饰键展示复用 `lib/platform.ts` 的 `modKey`（Windows/Linux 显示 `Ctrl`，Apple 显示 `⌘`）；不硬编码平台符号。
4. 帮助文案放在 `timeline.shortcuts.*` i18n 子树，中英键集合与内容一致性由 `web/src/__tests__/lib/i18n/timeline-keys.test.ts` 覆盖。
5. 编辑器内的帮助按钮不接入画布 `?` port；画布页面壳的快捷键 Dialog 继续只显示画布键位。跨上下文帮助合并是待确认项。

## 异常与边界

- 播放中：`Q/W/S` 按现有按钮启用条件处理（播放中禁用），`J/L/Space/方向键` 仍可用于定位/播放控制。
- 导出中：所有时间线快捷键早退，包括撤销/重做；仅文本上下文 `Ctrl/Cmd+A` 守卫仍执行。
- 拖动/框选会话中：快捷键早退；Esc 由会话本身取消，按 `specs/canvas/canvas-editing-panel-pointer-sessions.md` 规则 3「取消收尾」与 `specs/canvas/timeline/canvas-timeline-node.md` 10.11.3.4 执行。
- 无选中片段：`S/Q/W/Delete` 早退或命令自身禁用，不改变播放头、不产生历史。
- 交互控件聚焦：Sliders、Buttons、Tabs、Radix 菜单等保持原生键盘行为；撤销/重做例外。
- 文本输入聚焦：`Ctrl/Cmd+A` 保留原生全选；其他键不触发时间线动作；Esc 只结束编辑（blur/提交），按 10.6.7 执行。

## 技术影响

### 前端

- 必改：`web/src/features/canvas/timeline/editor/shortcut-target.ts`（动作联合与映射）、`TimelineEditor.tsx`（keydown 分流、命令调用）、`TimelineHeader.tsx` 或编辑器头部（帮助按钮）、`components/ui/AppIcon` 的现有图标出口、i18n 中英文案。
- 复用：`TimelineEditor.tsx` 现有的 `splitSelected` / `cutClipLeft` / `cutClipRight` / `setSnapEnabled` / `draft.undo` / `draft.redo` / `seek` 命令，不新增第二套业务动作；`lib/platform.ts` 的 `modKey`；`components/ui` 的 `Popover`/`Button`。
- 模块与控件边界遵循 `web/AGENTS.md` 八.4「领域层规范」、八.5「UI 基础层规范」、八.6「第三方 UI 库使用规范」与九.2「重构后的维护约束」。
- 不新增跨 feature 依赖；帮助面板属于 `features/canvas/timeline/editor/` 内部组合，不通过全局事件总线通信。

### 测试

- 扩充 `web/src/__tests__/features/canvas/timeline/shortcut-target.test.ts`：新键位映射、大小写、`isComposing`、修饰键组合、交互目标与早退优先级。
- 新增/扩充编辑器编排测试：window keydown 到命令的端到端行为、一次历史、与 `dragSessionActive`/确认框的互斥、帮助按钮可访问性与映射一致性。
- i18n：`timeline-keys.test.ts` 自动覆盖中英键集合。
- 浏览器走查：1557×745 与 1024×768、明暗主题、焦点在按钮/滑杆/输入框、播放/导出/拖动会话、Apple/Windows 修饰键展示。

## 与现有 Spec 的关系

- `specs/canvas/timeline/canvas-timeline-node.md` 4.10「快捷键（编辑器内）」由本文件取代；其余条款继续有效。
- `specs/canvas/timeline/canvas-timeline-node.md` 10.8.1.3「4.10 快捷键集合与 4.9 语义不变」仅就快捷键集合部分由本文件取代；4.9「选中为单选」/Esc 语义由 `specs/canvas/timeline/canvas-timeline-multi-selection.md` 与该 Spec 10.6.7 权威定义。
- `specs/canvas/timeline/canvas-timeline-node.md` 10.8.3.7「快捷键作用目标」、10.6.7「Dialog Escape 分流」、10.9.3「文本选择」、10.11.4「键盘与播放」、10.8.9 第 9 条「交互目标键盘例外」只引用，不复制正文。
- `specs/canvas/timeline/canvas-timeline-multi-selection.md`：业务规则 1–4「选择模型/点选与追加/框选/多选下的编辑语义」定义选择行为；其中业务规则 2.7「全选命令」、2.8「取消选择命令」与 Delete 语义由该文件权威定义，本文件只引用。
- `specs/canvas/canvas-root-decomposition.md`：画布快捷键说明弹窗归属页面壳、输入阻断折算与不写 canvas store 的规则只引用；本文件不修改画布页面壳 port。
- `specs/canvas/canvas-editing-panel-pointer-sessions.md`：拖动会话的取消收尾规则只引用。
- `web/AGENTS.md` 八.6、九.2：组件焦点、Portal、主题 token 与明暗主题约束只引用，不复制。

## 验收标准

1. 表中所有键位在实际编辑器中可触发对应动作，且大小写与平台修饰键展示一致。
2. `J/L` 的定位与既有 `Shift+←/→` 在非可视片段场景完全一致；`Q/W` 的启用条件与工具栏按钮一致。
3. `N` 切换吸附开关，视觉与 `aria-pressed` 状态同步，不产生历史。
4. 交互目标内只有撤销/重做生效；文本输入内 `Ctrl/Cmd+A` 保持原生全选，其他键不穿透。
5. 导出中、确认框、拖动/框选会话进行中快捷键早退（文本上下文 `Ctrl/Cmd+A` 守卫除外）。
6. 帮助按钮可聚焦、打开/关闭遵循 Popover 契约，列出的按键与实际映射一致，明暗主题可读。
7. 快捷键单测、编辑器编排测试、i18n 键一致性、类型检查与变更文件 lint 串行通过；真实浏览器走查覆盖 1557×745 与 1024×768、明暗主题、Apple/Windows 平台展示（可用模拟展示验证）。

## 已确认决策

2026-11-30 用户指示“按推荐确认并实现”；以下推荐项视为用户确认，其余规则按本文件既有正文执行：

1. 第一批加入 `J/K/L`、`Q/W`、`N` 全部键位。
2. 帮助入口采用时间线编辑器头部独立静态 `Popover`，不并入画布页面壳全局 Dialog。
3. 时间线编辑器内不恢复 `?` 帮助热键。
4. `Ctrl/Cmd+Y` 作为 `Ctrl/Cmd+Shift+Z` 的等价重做键；键位优先级与交互目标例外沿用本文规则 2「解析优先级与目标判定」对撤销/重做的既有约定。
5. 只做静态键位说明，不实现绑定录制与持久化。

## 待确认事项

无规则性待确认事项。自动化、浏览器走查、用户验收与 commit/push 按项目规则另行进行。

## 当前状态

- 2026-12-02：新增 `Ctrl/Cmd+Y` 等价重做键与快捷键帮助文案；自动化已覆盖 `Ctrl+Y`、Shift+Y 不处理及帮助面板的中英文键位。浏览器预览已确认快捷键面板显示 `Ctrl+Shift+Z / Ctrl+Y` 且 `Ctrl+Y` 可触发重做；自动保存改造的重做写回节点走查由 `specs/canvas/canvas-autosave-history-semantics.md` 记录。用户追加确认快捷键图标按钮不需要 Tooltip，4.1 已同步；本次验证记录见 `specs/canvas/timeline/canvas-timeline-node.md` 10.26。未重复提交本 Spec 的旧验收记录。
- 2026-12-01：补齐走查并回写状态。预览标签页（localhost:3000，画布 `mtxij9lscl5m0a`，未保存草稿）复核快捷键帮助 Popover：按钮「时间线快捷键」可点击，面板列出空格/K/←/→/J/L/Home/End/S/Q/W/Delete·Backspace/Ctrl+Z/Ctrl+Shift+Z/Ctrl+A/Esc/Ctrl·Shift+点击/拖拽/N，与键位表和 i18n 一致；1557×745 与 1024×768 下编辑器无横向溢出；明暗主题切换后快捷键面板与编辑器保持可用，暗色已恢复。Apple/Windows 平台展示口径由 `modKey` 共用实现与 i18n 键测试约束，当前浏览器环境仅验证 Windows 展示（Ctrl）。代码已提交；push 未进行。用户确认按现有证据验收后，本文状态改为「已实现」。
- 2026-11-30：用户按推荐确认；状态由草稿转为已确认并进入实现。此前仅调研 OpenCut classic（`cf5e79e`）与本地源码；自动化与浏览器验收尚未完成。
- 2026-11-30：实现已完成；`tsc --noEmit`、web lint 与 timeline/i18n/架构测试（35 文件、610 用例）通过；浏览器已走查 1557×745 与 1024×768 的快捷键面板、全选/追加切换、框选与批量删除/撤销；修复全选键被前置 `preventDefault` 阻断后，复核 Ctrl+A 全选、非文本快捷键目标消费与文本输入保留原生全选。仍待用户人工验收与单独授权的 commit/push，故状态保持“已确认”。
