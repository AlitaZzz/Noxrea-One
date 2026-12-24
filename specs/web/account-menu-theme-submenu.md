# 账号菜单主题二级菜单（Account Menu Theme Submenu）

状态：已确认（2026-12-24 用户确认「开始实现」并按反馈补充一级项图标位置，实现工作区改动尚未提交；待用户验收后由用户设为「已实现」，「已实现」仅由用户明确设置。）

## 目标

在创作台右上角账号菜单中增加「主题」二级菜单，提供「浅色模式 / 深色模式」显式选择，复用账号偏好保存与全局主题同步链路，保持现有前台外观与其他页面主题控件不发生冲突。

## 范围

### 业务规则

> 规则编号供其他 Spec 引用（格式：`规则 N「标题」`）。

#### 1. 创作台账号菜单主题入口

- 仅 `/project` 与 `/inspirations` 共用的创作台账号菜单（`StudioAccountMenu`）新增「主题」二级菜单；菜单结构沿用 [web-studio-home-shell.md](web-studio-home-shell.md) 规则 1「侧栏与页面壳」定义的右上角固定账号浮层与触发按钮样式，不改变按钮形状、位置与其他入口。
- 一级菜单保留现有「账号设置」「语言」及管理员的「管理后台」「退出登录」；新增当前主题入口项，文案为当前模式名（如「深色模式」/「浅色模式」）并带对应主题图标（浅色太阳、深色月亮，复用 `components/ui/AppIcon` 现有图标出口）与右向箭头；悬停或键盘展开二级菜单，二级菜单包含「浅色模式」「深色模式」两个选项（Radix `DropdownMenuSub` + `DropdownMenuRadioGroup` / `DropdownMenuRadioItem`），每项带对应主题图标，当前模式显示勾选标记（与用户参考图一致）。
- 主题权威来源仍为用户偏好 `user.theme`（由 `entities/user` 的 `savePreference("theme", value)` 保存并由 `AppProviders` 的 `ThemeModeSync` 同步 `<html>` 与 `ThemeModeProvider`）；选择当前已生效的模式时不触发保存请求。
- 文案复用现有 i18n 键 `theme.light`「浅色模式 / Light Mode」与 `theme.dark`「深色模式 / Dark Mode」，不新增 i18n 键，不硬编码用户可见文案。
- 画布页左上角 `UserMenuPopover` 与画布工具栏 `ThemeToggle`、管理后台 `AdminShell` 的主题切换入口均保持不变，本次不调整其交互。

### 技术影响

- `web/src/types/user-menu.ts`：在 `UserMenuItem` 联合中新增可选子菜单条目形态 `{ key: string; label: ReactNode; children: Array<{ key: string; label: ReactNode; icon?: ReactNode; extra?: ReactNode }>; selectedChildKey?: string }`，与现有平铺条目互斥（`type?: never`），复用 `onItemClick(key)` 回调；`children` 的选项 key 以子菜单选择值传给 `onItemClick`，例如 `theme:light` / `theme:dark`。保持最小契约，不引入领域数据或状态到类型层。
- `web/src/features/auth/components/UserMenuPopover.tsx`：对带 `children` 的条目渲染 `DropdownMenuSub` / `DropdownMenuSubTrigger` / `DropdownMenuSubContent` / `DropdownMenuRadioGroup` / `DropdownMenuRadioItem`，由调用方通过 `selectedChildKey` 表达当前选中项、通过 `label` 提供「左侧图标 + 文案」的一级内容、通过子项 `icon` 渲染二级图标；`DropdownMenuSubTrigger` 自带右向箭头，`DropdownMenuRadioItem` 自带勾选指示；不在此组件内读写用户偏好或主题状态，保持共享薄壳职责。
- `web/src/components/layout/StudioAccountMenu.tsx`：新增 `items` 中的当前主题子菜单条目（一级为当前模式名 + 文字左侧对应主题图标，二级浅色/深色两项均带对应图标与当前选中值），在 `onItemClick` 的 `theme:light` / `theme:dark` 分支调用 `savePreference("theme", ...)`（与当前模式相同时不保存），与 `lang` 偏好保存一致；触发按钮与设置弹窗不变。
- `web/src/components/ui/AppIcon.tsx`：导出 `SunOutlined` 与 `ThemeModeOutlined`（月亮/主题月亮图标），复用 Lucide 适配，业务层不直接依赖图标库。
- 中英文 i18n：不新增键，复用现有 `theme.light` / `theme.dark`。
- 测试：新增 `web/src/__tests__/components/layout/StudioAccountMenu.test.tsx`，断言当前主题一级项、子菜单两项与当前勾选、点击切换触发 `savePreference("theme", ...)`、点击当前模式不重复保存；`UserMenuPopover.test.tsx` 保持原行为覆盖。
- 遵守 `web/AGENTS.md` 八.1 / 八.2 / 八.5：`components/ui` 承载 Radix 实现，features 与 app 层仅组合 `components/ui` 的 `DropdownMenu` 系列与 `entities/user` 的偏好命令；不新增图标库或第三方依赖。

## 异常与边界

- 未登录/展示缓存占位用户（`user === undefined`）仍按 `AppProviders` 现有 `user?.theme === "light" ? "light" : "dark"` 口径显示深色模式；`savePreference` 在无用户时提前返回，不报错。
- 服务端偏好保存失败时沿用 `entities/user/store.ts` 现有回滚与失败通知机制，子菜单勾选态随 `user.theme` 回滚。
- 语言切换后子菜单文案随 i18n 实时更新，无需刷新。
- 键盘操作：一级项可通过方向键 / Enter 展开子菜单，子项可上下选择与勾选，Escape 与焦点恢复沿用 `components/ui/dropdown-menu` 与 Radix 原生行为；不传递 `onCloseAutoFocus` / `onInteractOutside` / `onPointerDown`。
- 主题切换影响 Canvas、Card、Popover 等主题 token 与渲染实例，沿用 `AppProviders` 的全局同步链路；浏览器走查需覆盖明暗两套主题。

## 验收标准

1. `/project` 与 `/inspirations` 右上角账号菜单新增当前主题模式一级项（如「深色模式」，文字左侧带对应图标、最右侧带展开箭头）；展开后显示「浅色模式」「深色模式」两个带对应图标的单选项，当前模式显示勾选标记。
2. 点击另一模式时通过 `savePreference("theme", value)` 保存，页面 `<html>` 的 `dark` / `light` class 与主题 token 随之切换；点击当前模式不发起保存请求。
3. 中英文文案完整，复用 `theme.light` / `theme.dark`；画布左上角菜单、画布工具栏主题按钮与管理后台主题入口保持原行为。
4. 键盘展开、选择、Escape 关闭与焦点恢复正常；明暗主题下子菜单对比度正常；一级项与二级项图标均位于文字左侧，一级右向箭头与二级勾选标记位于最右。
5. 相关 Vitest、`npm run typecheck`、`npm run lint`、`npm run check:spec-links` 通过（按项目规则串行、单 worker 执行）。

## 已确认决策

- D1（2026-12-24，用户提供参考图并明确「如图中这样」）：一级项直接展示当前主题模式名 + 对应图标 + 右向箭头（如「深色模式」），展开后显示「浅色模式 / 深色模式」两项，每项带对应图标，当前项显示勾选标记；不新增「主题」通用一级文案与 i18n 键。
- D2（2026-12-24，用户反馈「一级菜单里，图标显示在左侧」「二级菜单也要图标」）：一级项的主题图标位于文字左侧，右向箭头位于最右侧；二级浅色/深色两项同样带对应图标（文字左侧），勾选标记位于最右侧。

## 待确认事项

- 无（按参考图定稿，等待用户确认状态后实现）。

## 当前状态

- 状态：**已确认**（2026-12-24 用户确认实现，按 D1/D2 完成并验证，工作区改动尚未提交；待用户验收后由用户设为「已实现」）。
- 已实现内容（工作区未提交）：
  - `web/src/types/user-menu.ts`：`UserMenuItem` 联合新增可选子菜单条目 `{ key、label、children、selectedChildKey }`，与平铺条目互斥，复用 `onItemClick(key)`。
  - `web/src/features/auth/components/UserMenuPopover.tsx`：带 `children` 的条目以 `DropdownMenuSub` / `DropdownMenuSubTrigger` / `DropdownMenuSubContent` / `DropdownMenuRadioGroup` / `DropdownMenuRadioItem` 渲染，由调用方提供一级「图标 + 文案」与当前选中子项；不读写主题或偏好状态。
  - `web/src/components/layout/StudioAccountMenu.tsx`：新增当前主题一级入口（当前模式名 + 左侧太阳/月亮图标 + 右向箭头）与浅色/深色子菜单；`onItemClick` 在非当前模式时调用 `savePreference("theme", next)`。
  - `web/src/components/ui/AppIcon.tsx`：导出 `SunOutlined` 与 `ThemeModeOutlined`，业务层不直接依赖图标库。
  - `web/src/__tests__/components/layout/StudioAccountMenu.test.tsx`：新增 2 用例，覆盖当前模式展示、二级单选勾选、切换保存与点击当前模式不重复保存。
- 已验证事实（2026-12-24）：`StudioAccountMenu.test.tsx` 2 用例与 `UserMenuPopover.test.tsx` 2 用例通过（断言二级项均带图标）；`npm run typecheck`、`npm run lint`（0 error / 9 既有 web warning）、`npm run check:spec-links` 通过；浏览器预览 `/project`：一级项深色模式下显示「深色模式」+ 左侧月亮图标 + 右侧箭头，展开后二级菜单「浅色模式」「深色模式」两项文字左侧均带图标（太阳/月亮），勾选位于最右且当前项勾选；键盘 ArrowRight 展开、点击「浅色模式」后 `<html>` 从 `dark` 切换为 `light` 并触发偏好保存，重开显示「浅色模式」且勾选浅色项，切回「深色模式」后 `<html>` 恢复 `dark`；明暗主题下菜单对比度正常。
- 已验证事实（既有链路）：`AppProviders` 的 `ThemeModeSync` 由 `user.theme` 同步 `<html>` class 与 `ThemeModeProvider`，`entities/user` 的 `savePreference` 乐观更新并在失败时回滚。
- 已验证（全量 web Vitest，单 worker，2026-12-24）：398 个测试文件 / 4103 个用例全部通过（436.94s）。
