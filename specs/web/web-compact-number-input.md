# Web 共享紧凑数字输入框（Compact NumberInput）

状态：已实现（2026-12-11 起草；同日用户回复「定稿」确认按本文内容定稿，焦点环调整为 1px、30% 透明度后用户确认验收并指示改为「已实现」。实现已随 d05604ac、58bdde2c 与 ce3ff74f 提交并推送至 origin/main；验收证据与已知缺口见「当前状态」。）

> 本文是共享 `NumberInput` 紧凑变体与聚焦滚轮交互的权威 Spec。`variant="compact"` 的外观、滚轮行为与调用约束以本文为准；`default` 变体的拖拽手柄、重置按钮及检查器字段的提交语义仍以 [canvas-timeline-inspector-opencut-alignment.md](../canvas/timeline/canvas-timeline-inspector-opencut-alignment.md) 业务规则 §4「数值字段与提交语义」为权威，本文不复制其正文。

## 目标

1. 在现有共享 `NumberInput` 上提供紧凑变体，供滑杆旁数值框、编辑面板窄字段等场景复用，消除各处手写的紧凑数字框。
2. 紧凑形态保持项目输入控件的共同基线：8px 圆角、主题 token、单位内置、右对齐。
3. 统一鼠标滚轮调值：仅在输入框聚焦时生效，与键盘步进共用精度和钳制规则，避免鼠标划过面板时误改参数。
4. 将现有多角度、打光与模型参数面板的紧凑数字框迁移到同一实现，业务范围、步长、默认值与单位文案不变。

## 范围

### 本 Spec 覆盖

1. `web/src/components/ui/number-input.tsx`：新增 `variant="compact"`、`wheel` 属性、聚焦门控的原生滚轮监听。
2. 调用方迁移：
   - `web/src/features/canvas/editing/MultiAngleEditor.tsx`：方位角、俯仰角。
   - `web/src/features/canvas/editing/LightingPanel.tsx`：亮度、色温。
   - `web/src/components/ui/ParamFields.tsx`：类型为 `slider` 的字段数值框（经 `ModelParamFields` 服务图片/视频生成面板）。
3. 相关测试与浏览器走查。

### 非目标

1. 不新建独立的紧凑数字输入组件、别名组件或转发层。
2. 不改变 `default` 变体的外观与既有交互，不改变检查器的拖拽/重置契约。
3. 不改变字段的业务范围、步长、精度、默认值、单位文案或提交时机；这些仍由各调用方与对应 Spec 决定。
4. 不支持横向滚轮、触控板捏合或触屏滑动调值。
5. 不在未聚焦状态监听或拦截滚轮，不改变页面/外层容器的正常滚动。
6. 不新增 i18n key；单位沿用调用方已提供的文本（`°`、`%`、`K`、字段 `unit` 等）。

## 业务规则

### 1. 共享归属与调用边界

1. `compact` 是 `NumberInput` 的一个变体，唯一实现位于 `web/src/components/ui/number-input.tsx`；禁止在 feature 内复制第二份紧凑数字框或样式。
2. 适用场景为滑杆旁的数值框与编辑面板内的窄字段；整行表单数字字段继续使用 `default` 变体。
3. 调用方只传业务参数（`value` / `min` / `max` / `step` / `precision` / `onChange` / `suffix` / `aria-label` 等）与必要的宽度类；不得重写高度、边框、背景、对齐、单位 addon 或内部结构。
4. 单位必须通过 `suffix` 传入并由组件内置在输入框右缘；调用方不得再附加外部单位 `span` 或竖分隔线。
5. 组件不内置业务规则：字段范围、默认值、单位选择、是否回退非法值以及提交后的业务动作由调用方决定。

### 2. 紧凑外观

1. 组容器高度固定 28px（`h-7`），无边框、无阴影、无内边距；圆角沿用 `InputGroup` 的 `rounded-md`（当前主题下为 8px），与普通 `Input`、`ToggleGroup` 项一致。
2. 背景：暗色主题使用 `InputGroup` 基类的 `dark:bg-control-surface`（独立控件底色 token，不再复用边框 token `--input`），不得以 `dark:bg-transparent` 覆盖；亮色主题保持透明（与迁移前的紧凑输入一致）。
3. 输入文本高度 `h-7`、水平内边距 0、字号 12px、右对齐；数字右对齐便于与相邻滑杆读数对照。
4. 单位使用 `InputGroupText` 渲染，字号 12px、muted 色；单位不进入输入值，不参与步进、校验或提交。
5. `compact` 不渲染上下步进按钮、拖拽手柄与重置按钮；键盘 ↑/↓ 与聚焦滚轮仍可用于调值。
6. 宽度由调用方按场景给定，组件不设固定宽度；调用方必须保证数值与单位完整可见，不横向裁切。当前调用方：多角度方位角/俯仰角 `w-11`；打光亮度和色温 `w-11` / `w-14`；参数面板 `min-w-12` 且输入区 `w-9`。
7. 键入、聚焦与失焦沿用 `NumberInput` 的受控草稿行为；检查器字段的提交/取消/只读语义以 inspector Spec 业务规则 §4 为准，本文不重复定义。

### 3. 数值与键盘

1. 键盘 ↑/↓ 每次增减一个 `step`，与步进按钮、滚轮共用同一 `stepValue` 计算（精度取整、`min` / `max` 钳制）。
2. 当前值为空时，以 `min ?? 0` 为基准再增减一个 `step`。
3. `step` 的小数位数决定结果精度；结果按该精度取整后钳制到 `min` / `max`。
4. `compact` 不得引入额外的提交路径或历史步骤；滚轮与 ↑/↓ 调值后立即更新显示并触发 `onChange`，最终提交仍由调用方的失焦/Enter 语义处理。
5. 禁用或只读时，↑/↓ 与滚轮均不改变值。

### 4. 聚焦门控滚轮

1. 仅当输入框自身拥有焦点（`document.activeElement === input`）时响应滚轮；鼠标悬停但未聚焦时不调值，也不拦截页面滚动。
2. 聚焦且可编辑时，滚轮事件一律 `preventDefault()` 并 `stopPropagation()`，包括已到达边界、数值不再变化的情况，避免外层页面或滑杆同时滚动。
3. `deltaY < 0` 增加一个 `step`，`deltaY > 0` 减少一个 `step`，`deltaY === 0` 忽略。
4. 每次滚轮事件只调整一个 `step`，不按 `deltaY` 大小加速。
5. 滚轮与 ↑/↓、步进按钮共用 `stepValue` 的精度与钳制；边界上吞掉滚动但不触发 `onChange`。
6. 滚轮调值走与 ↑/↓ 相同的 `adjust` 路径：立即更新草稿显示、触发 `onChange`，并纳入调用方既有的提交语义。
7. `disabled` 或 `readOnly` 时不处理，也不拦截滚轮。
8. 默认开关：`compact` 默认启用滚轮；`default` 变体默认关闭，须显式 `wheel` 开启；显式 `wheel={false}` 可关闭 `compact` 滚轮。
9. 必须使用原生 `addEventListener("wheel", handler, { passive: false })` 以获得可靠的 `preventDefault`；不得依赖 React `onWheel`（passive）。监听在 `variant` / `wheel` 变化与组件卸载时移除。

### 5. 可访问性与主题

1. 输入框保留 `role="spinbutton"`、`aria-valuenow` / `aria-valuemin` / `aria-valuemax` 与 `aria-invalid` 语义；`aria-label` 由调用方提供。
2. 单位只作为视觉文本，读屏读取的数值不包含单位后缀。
3. 颜色、背景、边框与焦点样式全部使用主题 token，不新增硬编码颜色。
4. 明暗主题下数值、单位与键盘焦点均须可见；无边框形态不得导致焦点指示消失。

## 接口契约

```ts
export interface NumberInputProps {
  // 既有属性省略
  /** 外观形态：default 为带边框输入组；compact 为滑杆旁的紧凑数字框 */
  variant?: "default" | "compact"
  /** 滚轮步进（每次一个 step，聚焦后生效）；compact 默认开启，default 默认关闭 */
  wheel?: boolean
  /** 单位内容，紧凑形态内置在输入框右缘 */
  suffix?: React.ReactNode
}
```

1. `variant` 默认 `"default"`，既有调用方不传时行为不变。
2. `wheel` 未传时：`compact` 为 `true`，`default` 为 `false`；显式值优先。
3. 不新增平行组件、别名导出或第二套样式表。

## 技术影响

| 模块 | 变更 |
| --- | --- |
| `web/src/components/ui/number-input.tsx` | 新增 `variant` / `wheel`；紧凑样式；原生聚焦门控滚轮监听 |
| `web/src/features/canvas/editing/MultiAngleEditor.tsx` | 方位角/俯仰角改用 compact NumberInput，单位 `°` 内置，移除分隔线与外部单位 |
| `web/src/features/canvas/editing/LightingPanel.tsx` | 亮度（`%`）与色温（`K`）改用 compact NumberInput，移除分隔线与外部单位 |
| `web/src/components/ui/ParamFields.tsx` | `slider` 字段右侧数值框改为 compact NumberInput，单位内置，删除 `bg-secondary` 胶囊 |
| `web/src/__tests__/components/NumberInput.test.tsx` | 新增 compact 外观、单位、控件隐藏与滚轮用例 |
| `web/src/__tests__/features/canvas/editing/MultiAngleEditor.test.tsx` | 新增 compact 字段、预设、滚轮与非法输入用例 |
| `web/src/__tests__/features/canvas/editing/LightingPanel.test.tsx` | 新增亮度/色温 compact、单位、滚轮与越界用例 |
| `web/src/__tests__/components/ParamFields.test.tsx` | 新增 slider 字段 compact、单位与滚轮用例 |

不涉及：i18n、数据模型、schema、服务端、持久化、生成业务规则、时间线检查器逻辑。

## 异常与边界

1. 未聚焦滚轮：值不变，事件不拦截，页面正常滚动。
2. 聚焦且到达边界：吞掉滚轮（`preventDefault` + `stopPropagation`），不触发 `onChange`，不产生历史或提交。
3. 快速连续滚轮：按事件顺序每个事件一步；不合并、不加速。
4. `disabled` / `readOnly`：不调值、不拦截；由调用方维护只读时的可访问名称与提示。
5. 组件卸载或 `variant` / `wheel` 切换：移除原生滚轮监听，不得残留全局副作用。
6. 单位为空：只渲染数值输入，不保留空白单位占位。
7. 宽度不足：由调用方负责；验收时数值与单位不得被裁切。
8. 空值调值：以 `min ?? 0` 为基准，按方向加减一个 `step` 后再钳制。

## 验收标准

1. **组件外观**：compact 组高度 28px、无边框、`rounded-md`（8px）、暗色有输入底色、文本右对齐 12px、单位内置且不进入值、不渲染步进/拖拽/重置。
2. **滚轮**：聚焦后每事件一步；未聚焦悬停不调值且页面可滚动；边界吞滚不调值；`disabled` / `readOnly` 不响应；`default` 变体默认不响应，`wheel` 可显式开启或关闭。
3. **调用方**：多角度方位角/俯仰角、打光亮度/色温、参数面板 `slider` 字段均使用同一 compact 实现；单位、宽度、范围、步长与迁移前业务行为一致。
4. **回归**：`NumberInput` 既有用例、时间线检查器既有用例、参数面板与生成面板相关用例通过；`tsc --noEmit`、变更文件 ESLint 通过。
5. **浏览器走查**：明暗主题下检查外观、焦点可见性、滚轮聚焦/未聚焦、边界钳制、单位与数值不裁切；至少覆盖多角度/打光面板与视频参数弹层。
6. **规范校验**：`npm run check:spec-links` 通过。

## 确认决策（2026-12-11）

1. 用户回复「定稿」，确认按本文内容定稿；状态设为「已确认」。
2. 亮色主题下 compact 保持透明，与迁移前的紧凑输入一致；暗色使用共享输入底色，不要求亮色补底色。
3. 无边框 compact 的键盘焦点可见性按验收标准 5 执行：走查不通过时补充焦点样式并回归，不作为新的产品决策。

## 待确认事项

无（2026-12-11 定稿）。原「亮色背景」已确认保持透明；「焦点可见性」转为验收项，见验收标准 5 与当前状态。

## 当前状态

- 2026-12-11 起草本文，状态「待确认」；同日用户回复「定稿」，状态改为「已确认」；随后用户确认补充焦点样式，修改 `number-input.tsx` 与 `NumberInput.test.tsx`，并随 58bdde2c 提交推送。用户验收后指示将状态改为「已实现」。
- 已验证事实：
  - `number-input.tsx` 已实现 `variant="compact"`、`wheel` 与原生聚焦门控滚轮（d05604ac）。
  - 三处调用方已完成迁移：多角度方位角/俯仰角（`°`、`w-11`）、打光亮度（`%`、`w-11`）与色温（`K`、`w-14`）、`ParamFields` 的 `slider` 字段（单位内置、`min-w-12`）。
  - 单测：`NumberInput.test.tsx` 19 项（含新增 compact 与焦点环用例）、`MultiAngleEditor.test.tsx` 4 项、`LightingPanel.test.tsx` 3 项、`ParamFields.test.tsx` 6 项；`tsc --noEmit` 与变更文件 ESLint（`--max-warnings=0`）通过。
  - 2026-12-11 焦点补充（58bdde2c）：compact 组增加 `has-[[data-slot=input-group-control]:focus-visible]:ring-1` 与 `has-[[data-slot=input-group-control]:focus-visible]:ring-ring/50`（初版为 `ring-2`，用户反馈偏粗后改为 1px）；`tailwind-merge` 已移除 `InputGroup` 基类的 `has-[[data-slot=input-group-control]:focus-visible]:ring-0`。真实多角度面板 DOM 中 compact 组类名已包含 ring 规则；浏览器同源复刻已验证 1px ring 与 ring token 在明暗主题下的渲染。
  - 2026-12-11 用户要求将 focus ring 调淡（ce3ff74f）：`ring-ring/50` → `ring-ring/40` → `ring-ring/20` → `ring-ring/30`（用户逐次调淡后定为 30%）；单测断言同步更新，相关测试、`tsc --noEmit` 与变更文件 ESLint 通过。本次透明度调整尚未重复浏览器走查（预览端口由另一会话占用）。
  - 浏览器走查（dev 项目 `mtxij9lscl5m0a`，视频参数弹层 agnes-video-2.5-flash）：时长字段 50×28、圆角 8px、单位「秒」在框内、输入文本右对齐（文本区 36px）；滚轮在 `max=12` 时钳位吞滚，下滚为 11，上滚恢复 12，参数摘要同步。
  - 暗色主题下 compact 计算背景非透明（2026-12-24 起由 `InputGroup` 基类的 `dark:bg-control-surface` 提供，原 `dark:bg-input/30` 随控件底色 token 拆分迁移）；圆角实测 8px，与普通 `Input`、`ToggleGroup` 项一致。
  - 提交 `d05604ac`（2026-12-11 22:57 +0800，`feat(web): 新增紧凑数字输入框并统一三处参数面板`），8 个文件、462+/87-，已推送至 `origin/main`；工作区干净。
- 未验证 / 缺口：
  - 明暗两套主题下多角度与打光面板的完整浏览器走查（单位、焦点、溢出）未逐项记录；两处由组件测试覆盖。
  - 亮色主题 compact 背景按透明实现，未取得浏览器证据（亮色透明已由确认决策 2 定稿）。
  - 无边框 compact 曾缺少可见键盘焦点：`InputGroup` 的 focus-visible 规则只把边框颜色改为 `ring`，compact 的 `border-0` 使边框宽度为 0；输入框自身为 `focus-visible:ring-0` 且无 outline。该缺口已于 2026-12-11 按用户确认补充组级 ring，单测与同源复刻样式验证通过。
  - 真实键盘 Tab 聚焦未在自动化环境中执行（未注入按键）；当前证据为真实组件类名核对与 `:focus-visible` 命中时的同源 DOM 计算样式。2026-12-11 用户已验收并确认焦点环视觉，该项关闭。
  - 触控板/触屏手势不在范围内，未验证。
  - focus ring 透明度调整为 30% 后尚未在浏览器复验（本侧会话无法访问另一会话占用的 3000 端口）；运行中的预览页会通过 HMR 应用该改动。
- 2026-12-11 用户确认验收并指示将本文状态改为「已实现」；实现代码已随 d05604ac、58bdde2c 与 ce3ff74f 提交并推送至 origin/main。

## 相关文档与 Spec

- [canvas-timeline-inspector-opencut-alignment.md](../canvas/timeline/canvas-timeline-inspector-opencut-alignment.md)：`default` 变体的拖拽手柄、重置按钮及检查器字段提交语义的权威 Spec（业务规则 §4「数值字段与提交语义」）。
- [web-module-contracts.md](web-module-contracts.md)：前端模块契约与依赖边界。
- [web/AGENTS.md](../../web/AGENTS.md)：UI 基础层与通用控件规范（§8.5）。
