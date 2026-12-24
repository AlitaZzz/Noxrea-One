# 账号菜单主题与语言二级菜单（Account Menu Theme & Language Submenus）

状态：已实现（2026-12-24 用户确认「开始实现」并按 D1–D5 完成实现与验收；D1–D4 随 `4455ead6` 提交推送，D5 图标配色随本次提交收口。）（2026-12-24 按 [public-home-login-modal.md](public-home-login-modal.md) 规则 4.4「主题跟随系统」修订未登录主题口径。）

## 目标

在创作台右上角账号菜单中把「主题」与「语言」统一为带图标的二级单选菜单，分别提供「浅色模式 / 深色模式」与「简体中文 / English」显式选择，复用账号偏好保存与全局主题/语言同步链路，保持现有前台外观与其他页面主题控件不发生冲突。

## 范围

### 业务规则

> 规则编号供其他 Spec 引用（格式：`规则 N「标题」`）。

#### 1. 创作台账号菜单主题与语言入口

- 仅 `/project` 与 `/inspirations` 共用的创作台账号菜单（`StudioAccountMenu`）将「语言」与「主题」统一为带图标的二级单选菜单；菜单结构沿用 [web-studio-home-shell.md](web-studio-home-shell.md) 规则 1「侧栏与页面壳」定义的右上角固定账号浮层与触发按钮样式，不改变按钮形状、位置与其他入口。
- 一级菜单保留现有「账号设置」及管理员的「管理后台」「退出登录」，每个一级项均在文字左侧带图标；语言与主题一级项分别显示当前语言 / 当前模式与对应图标，最右侧为展开箭头；悬停或键盘展开二级菜单，二级菜单为 Radix `DropdownMenuSub` + `DropdownMenuRadioGroup` / `DropdownMenuRadioItem` 单选，每项带对应图标，当前项显示勾选标记。
  - **语言二级菜单**：一级显示当前语言名 + 语言缩写徽标（`CN` / `EN`）；二级为「简体中文」（`CN` 徽标）与「English」（`EN` 徽标），选择语言通过 `savePreference("language", "zh" | "en")` 保存，与当前语言相同时不触发保存。语言名称为固定语言名（不随界面语言翻译），复用现有 `i18n.language` 判定（`"zh"` 以外均视为 `"en"`）。
  - **主题二级菜单**：一级显示当前模式名 + 对应主题图标（浅色太阳、深色月亮，复用 `components/ui/AppIcon` 现有图标出口）；二级为「浅色模式」（太阳图标）与「深色模式」（月亮图标）。
- 主题权威来源仍为用户偏好 `user.theme`（由 `entities/user` 的 `savePreference("theme", value)` 保存并由 `AppProviders` 的 `ThemeModeSync` 同步 `<html>` 与 `ThemeModeProvider`）；语言权威来源为 `user.language`（由 `savePreference("language", value)` 保存并由 `entities/user` 订阅同步 i18n 与 `<html lang>`）；选择当前已生效的值时不触发保存请求。
- 文案复用现有 i18n 键 `theme.light`「浅色模式 / Light Mode」与 `theme.dark`「深色模式 / Dark Mode」，语言名沿用既有「简体中文」「English」，不新增 i18n 键，不硬编码其他用户可见文案。
- 画布页左上角 `UserMenuPopover` 与画布工具栏 `ThemeToggle`、管理后台 `AdminShell` 的主题切换入口均保持不变，本次不调整其交互。

### 技术影响

- `web/src/types/user-menu.ts`：在 `UserMenuItem` 联合中新增可选子菜单条目形态 `{ key: string; label: ReactNode; children: Array<{ key: string; label: ReactNode; icon?: ReactNode; extra?: ReactNode }>; selectedChildKey?: string }`，与现有平铺条目互斥（`type?: never`），复用 `onItemClick(key)` 回调；平铺条目新增可选 `icon?: ReactNode` 供一级项渲染左侧图标；`children` 的选项 key 以子菜单选择值传给 `onItemClick`，例如 `theme:light` / `theme:dark` / `lang:zh` / `lang:en`。保持最小契约，不引入领域数据或状态到类型层。
- `web/src/features/auth/components/UserMenuPopover.tsx`：对带 `children` 的条目渲染 `DropdownMenuSub` / `DropdownMenuSubTrigger` / `DropdownMenuSubContent` / `DropdownMenuRadioGroup` / `DropdownMenuRadioItem`，由调用方通过 `selectedChildKey` 表达当前选中项、通过 `label` 提供「左侧图标 + 文案」的一级内容、通过子项 `icon` 渲染二级图标；对平铺条目与共享的「管理后台」「退出登录」入口统一渲染 `item.icon` 于文字左侧（由调用方或共享外壳提供图标）；`DropdownMenuSubTrigger` 自带右向箭头，`DropdownMenuRadioItem` 自带勾选指示；不在此组件内读写用户偏好或主题状态，保持共享薄壳职责。
- `web/src/components/layout/StudioAccountMenu.tsx`：`items` 中「账号设置」「语言」「主题」三个一级项均带文字左侧图标；语言与主题为子菜单条目（一级显示当前语言 / 模式名 + 对应图标，二级「简体中文 / English」带 `CN` / `EN` 徽标、「浅色模式 / 深色模式」带太阳/月亮图标与当前选中值）；在 `onItemClick` 的 `lang:zh` / `lang:en` 与 `theme:light` / `theme:dark` 分支分别调用 `savePreference("language", ...)` / `savePreference("theme", ...)`（与当前值相同时不保存）；触发按钮与设置弹窗不变。
- `web/src/components/ui/AppIcon.tsx`：导出 `SunOutlined`、`ThemeModeOutlined`、`DashboardOutlined`（Lucide `LayoutDashboard`）、`LogoutOutlined`（Lucide `LogOut`），复用 Lucide 适配，业务层不直接依赖图标库；账号设置复用已有 `UserOutlined`。
- 中英文 i18n：不新增键，复用现有 `theme.light` / `theme.dark`。
- 测试：新增 `web/src/__tests__/components/layout/StudioAccountMenu.test.tsx`，断言一级项图标、语言与主题当前值展示、子菜单两项与当前勾选、点击切换触发 `savePreference`、点击当前值不重复保存；`UserMenuPopover.test.tsx` 覆盖共享外壳一级项图标与「管理后台」「退出登录」入口行为。
- 遵守 `web/AGENTS.md` 八.1 / 八.2 / 八.5：`components/ui` 承载 Radix 实现，features 与 app 层仅组合 `components/ui` 的 `DropdownMenu` 系列与 `entities/user` 的偏好命令；不新增图标库或第三方依赖。

## 异常与边界

- 未登录（无用户主题）时不再显示账号菜单（右上角为「登录」按钮），主题按系统 `prefers-color-scheme` 跟随，登录后以账号主题为准（见 [public-home-login-modal.md](public-home-login-modal.md) 规则 4.4「主题跟随系统」；本条取代原「未登录固定深色模式」口径）。展示缓存占位用户仍按账号缓存主题显示；`savePreference` 在无用户时提前返回，不报错。
- 服务端偏好保存失败时沿用 `entities/user/store.ts` 现有回滚与失败通知机制，子菜单勾选态随 `user.theme` / `user.language` 回滚，界面语言与 `<html lang>` 随订阅回滚。
- 语言切换后子菜单文案随 i18n 实时更新，无需刷新。
- 键盘操作：一级项可通过方向键 / Enter 展开子菜单，子项可上下选择与勾选，Escape 与焦点恢复沿用 `components/ui/dropdown-menu` 与 Radix 原生行为；不传递 `onCloseAutoFocus` / `onInteractOutside` / `onPointerDown`。
- 主题切换影响 Canvas、Card、Popover 等主题 token 与渲染实例，沿用 `AppProviders` 的全局同步链路；浏览器走查需覆盖明暗两套主题。

## 验收标准

1. `/project` 与 `/inspirations` 右上角账号菜单中，语言与主题均为当前值一级项（文字左侧带图标、最右侧带展开箭头）；展开后分别显示「简体中文 / English」（`CN` / `EN` 缩写徽标）与「浅色模式 / 深色模式」（太阳 / 月亮图标）两个单选项，当前项显示勾选标记。
2. 点击另一语言时通过 `savePreference("language", "zh" | "en")` 保存并实时切换界面语言与 `<html lang>`；点击另一主题时通过 `savePreference("theme", value)` 保存并切换 `<html>` 的 `dark` / `light` class 与主题 token；点击当前值不发起保存请求。
3. 中英文文案完整，复用 `theme.light` / `theme.dark` 与既有语言名；画布左上角菜单、画布工具栏主题按钮与管理后台主题入口保持原行为。
4. 键盘展开、选择、Escape 关闭与焦点恢复正常；明暗主题下一级项图标与语言缩写徽标文字跟随 `text-popover-foreground`（深色模式下为白色，浅色模式下为深色前景），二级项图标保持 `text-muted-foreground`，对比度正常；一级项与二级项图标均位于文字左侧，一级右向箭头与二级勾选标记位于最右。
5. 相关 Vitest、`npm run typecheck`、`npm run lint`、`npm run check:spec-links` 通过（按项目规则串行、单 worker 执行）。

## 已确认决策

- D1（2026-12-24，用户提供参考图并明确「如图中这样」）：一级项直接展示当前主题模式名 + 对应图标 + 右向箭头（如「深色模式」），展开后显示「浅色模式 / 深色模式」两项，每项带对应图标，当前项显示勾选标记；不新增「主题」通用一级文案与 i18n 键。
- D2（2026-12-24，用户反馈「一级菜单里，图标显示在左侧」「二级菜单也要图标」）：一级项的图标位于文字左侧，右向箭头位于最右侧；二级各选项同样带对应图标（文字左侧），勾选标记位于最右侧。
- D3（2026-12-24，用户要求「简体中文那里也是这么改，加图标，加二级菜单，图标可以用语言缩写吧，比如ZH，或者CN，英语用EN？」）：语言入口改为与主题一致的二级单选菜单，一级与二级语言项均带 `CN` / `EN` 缩写徽标图标；选择 `简体中文` / `English` 经 `savePreference("language", "zh" | "en")` 保存，点击当前语言不重复保存。采用 `CN` 而非 `ZH` 以对应「简体中文 / Chinese」的常见两字母地区缩写习惯。
- D4（2026-12-24，用户反馈「一级里每个选项都加个图标」「退出登录换一个图标…后台管理也换」）：账号菜单一级所有选项均带文字左侧图标——「账号设置」用 `UserOutlined`（个人图标），共享外壳的「管理后台」用 `DashboardOutlined`（Lucide `LayoutDashboard`）、「退出登录」用 `LogoutOutlined`（Lucide `LogOut`），语言与主题沿用各自徽标/月亮太阳图标；二级与右侧箭头/勾选布局不变。
- D5（2026-12-24，用户反馈「一级菜单改下图标，白色」「深色模式下是白色，现在是灰色吧」）：一级项的图标与语言缩写徽标文字统一改用 `text-popover-foreground`（深色模式白色、浅色模式深色前景），不再使用 `text-muted-foreground`；二级主题/语言图标仍保持 `text-muted-foreground`，触发按钮箭头未调整。

## 待确认事项

- 无（按参考图与 D1–D5 定稿并全部实现、提交）。

## 当前状态

- 状态：**已实现**（2026-12-24 用户确认「开始实现」并确认「spec 可以改为已实现了吧」，按 D1–D5 完成实现与验收；D1–D4 随 `4455ead6` 提交并推送，D5 随本次提交收口）。
- 已实现内容：
  - `4455ead6`：`web/src/types/user-menu.ts` 的 `UserMenuItem` 可选子菜单与 `icon` 契约；`web/src/features/auth/components/UserMenuPopover.tsx` 的 `DropdownMenuSub` 单选渲染与平铺项图标；`web/src/components/layout/StudioAccountMenu.tsx` 的语言/主题当前值一级入口与二级单选、`savePreference` 同步；`web/src/components/ui/AppIcon.tsx` 新增 `SunOutlined` / `ThemeModeOutlined` / `LogoutOutlined` / `DashboardOutlined`；`web/src/__tests__/components/layout/StudioAccountMenu.test.tsx`（4 用例）与 `web/src/__tests__/features/auth/UserMenuPopover.test.tsx`（2 用例）。
  - 本次提交（D5）：`web/src/components/layout/StudioAccountMenu.tsx` 一级项图标与一级 `CN`/`EN` 徽标文字改用 `text-popover-foreground`；`web/src/features/auth/components/UserMenuPopover.tsx` 共享「管理后台」「退出登录」图标改用 `text-popover-foreground`。
- 已验证事实（2026-12-24）：定向 6 用例通过；`npm run typecheck`、`npm run lint`（0 error / 9 既有 web warning）、`npm run check:spec-links` 通过；浏览器预览 `/project` 与 `/inspirations`：一级五项均带左侧图标（个人 / CN 徽标 / 太阳或月亮 / 仪表盘 / 出门箭头），语言与主题带右侧箭头；展开语言显示「简体中文（CN）/ English（EN）」勾选当前项，点击 English 后 `<html lang>` 切为 `en` 且重开显示 `EN English` 勾选，切回简体中文恢复 `zh`；展开主题显示「浅色模式（太阳）/ 深色模式（月亮）」勾选当前项，点击浅色后 `<html>` 从 `dark` 切为 `light`，重开显示「浅色模式」勾选，切回深色恢复 `dark`。
- 已验证事实（D5 明暗配色，2026-12-24）：浏览器预览 `/project` 计算样式确认深色模式一级五项图标、SVG 与 `CN` 徽标文字均为白色 `lab(98.26 0 0)`，二级主题图标保持 `text-muted-foreground`；切换浅色模式后一级五项图标与 `CN` 徽标文字均为深色 `lab(2.75381 0 0)`，二级未选中图标为 `lab(48.496 0 0)`；切回深色模式正常。
- 已验证事实（既有链路）：`AppProviders` 的 `ThemeModeSync` 由 `user.theme` 同步 `<html>` class 与 `ThemeModeProvider`，`entities/user` 订阅由 `user.language` 同步 i18n 与 `<html lang>`；`savePreference` 乐观更新并在失败时回滚。
- 已验证（全量 web Vitest，单 worker，2026-12-24）：398 个测试文件 / 4105 个用例全部通过（450.11s）。
