# 账号菜单主题与语言二级菜单（Account Menu Theme & Language Submenus）

状态：已实现（2026-12-24 用户确认「开始实现」并按 D1–D6 完成实现与验收；D1–D4 随 `4455ead6` 提交推送，D5 图标配色随本次提交收口；2026-12-24 按 [public-home-login-modal.md](public-home-login-modal.md) 规则 4.4「主题跟随系统」修订未登录主题口径；同日暗色页面底色 `--background` 调整为 `#121212`（D6），浮层底色 `--popover` 调整为 `#262626` 并同步抬升暗色 `--muted` / `--accent` / `--secondary`（D7）；抽屉保持 `bg-card` 默认（D8）；按即梦实测继续对齐组件色值（D9）；暗色卡片底色调整为 `#1a1a1a`（D10）；筛选 chip 选中色按反馈回退 `bg-muted`（D11）；账号药丸暗色 hover 改为实心 `bg-muted`（D12）；输入框等控件底色拆为独立 `--control-surface` token（D13）；暗色 `--accent` 调整为 `#353535` 恢复 shadcn 菜单 hover 层次（D14）；完成剩余 token 角色审计并固化「主题 Token 基线」作为色值单一权威（D15）；自定义 Popover 菜单项 hover / selected 统一使用 `--accent`（D16）；审计其余自定义菜单并修复 ghost hover 覆盖（D17）；移除画布工具栏重复主题 / 语言按钮（D18）；画布页通过 extraItems 在头像菜单注入仅画布可见的快捷键入口（D19）；一级语言项改用地球图标（D20）；2026-12-25 用户选定方案一新增表面无关的 `--hover-overlay` 并统一 ghost 按钮 hover（D21），代码随 `feef02bf` 提交并推送，2026-12-25 用户将状态设为「已实现」。）

## 目标

在创作台右上角账号菜单中把「主题」与「语言」统一为带图标的二级单选菜单，分别提供「浅色模式 / 深色模式」与「简体中文 / English」显式选择，复用账号偏好保存与全局主题/语言同步链路，保持现有前台外观与其他页面主题控件不发生冲突。

## 范围

### 业务规则

> 规则编号供其他 Spec 引用（格式：`规则 N「标题」`）。

#### 1. 创作台账号菜单主题与语言入口

- 仅 `/project` 与 `/inspirations` 共用的创作台账号菜单（`StudioAccountMenu`）将「语言」与「主题」统一为带图标的二级单选菜单；菜单结构沿用 [web-studio-home-shell.md](web-studio-home-shell.md) 规则 1「侧栏与页面壳」定义的右上角固定账号浮层与触发按钮样式，不改变按钮形状、位置与其他入口。
- 一级菜单保留现有「账号设置」及管理员的「管理后台」「退出登录」，每个一级项均在文字左侧带图标；语言与主题一级项分别显示当前语言 / 当前模式与对应图标（语言为地球图标），最右侧为展开箭头；悬停或键盘展开二级菜单，二级菜单为 Radix `DropdownMenuSub` + `DropdownMenuRadioGroup` / `DropdownMenuRadioItem` 单选，每项带对应图标，当前项显示勾选标记。
  - **语言二级菜单**：一级显示地球图标 + 当前语言名（不再显示 `CN` / `EN` 缩写徽标）；二级为「简体中文」（`CN` 徽标）与「English」（`EN` 徽标），选择语言通过 `savePreference("language", "zh" | "en")` 保存，与当前语言相同时不触发保存。语言名称为固定语言名（不随界面语言翻译），复用现有 `i18n.language` 判定（`"zh"` 以外均视为 `"en"`）。
  - **主题二级菜单**：一级显示当前模式名 + 对应主题图标（浅色太阳、深色月亮，复用 `components/ui/AppIcon` 现有图标出口）；二级为「浅色模式」（太阳图标）与「深色模式」（月亮图标）。
- 主题权威来源仍为用户偏好 `user.theme`（由 `entities/user` 的 `savePreference("theme", value)` 保存并由 `AppProviders` 的 `ThemeModeSync` 同步 `<html>` 与 `ThemeModeProvider`）；语言权威来源为 `user.language`（由 `savePreference("language", value)` 保存并由 `entities/user` 订阅同步 i18n 与 `<html lang>`）；选择当前已生效的值时不触发保存请求。
- 文案复用现有 i18n 键 `theme.light`「浅色模式 / Light Mode」与 `theme.dark`「深色模式 / Dark Mode」，语言名沿用既有「简体中文」「English」，不新增 i18n 键，不硬编码其他用户可见文案。
- 画布页左上角项目菜单与管理后台 `AdminShell` 的主题切换入口保持不变；画布工具栏原 `ThemeToggle` / `LanguageToggle` 因右上角账号头像菜单已提供主题与语言二级菜单而移除（D18）。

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
3. 中英文文案完整，复用 `theme.light` / `theme.dark` 与既有语言名；画布左上角项目菜单与管理后台主题入口保持原行为；画布工具栏不再重复提供主题 / 语言按钮（D18）。
4. 键盘展开、选择、Escape 关闭与焦点恢复正常；明暗主题下一级项图标与语言缩写徽标文字跟随 `text-popover-foreground`（深色模式下为白色，浅色模式下为深色前景），二级项图标保持 `text-muted-foreground`，对比度正常；一级项与二级项图标均位于文字左侧，一级右向箭头与二级勾选标记位于最右。
5. 相关 Vitest、`npm run typecheck`、`npm run lint`、`npm run check:spec-links` 通过（按项目规则串行、单 worker 执行）。

## 已确认决策

- D1（2026-12-24，用户提供参考图并明确「如图中这样」）：一级项直接展示当前主题模式名 + 对应图标 + 右向箭头（如「深色模式」），展开后显示「浅色模式 / 深色模式」两项，每项带对应图标，当前项显示勾选标记；不新增「主题」通用一级文案与 i18n 键。
- D2（2026-12-24，用户反馈「一级菜单里，图标显示在左侧」「二级菜单也要图标」）：一级项的图标位于文字左侧，右向箭头位于最右侧；二级各选项同样带对应图标（文字左侧），勾选标记位于最右侧。
- D3（2026-12-24，用户要求「简体中文那里也是这么改，加图标，加二级菜单，图标可以用语言缩写吧，比如ZH，或者CN，英语用EN？」）：语言入口改为与主题一致的二级单选菜单，一级与二级语言项均带 `CN` / `EN` 缩写徽标图标；选择 `简体中文` / `English` 经 `savePreference("language", "zh" | "en")` 保存，点击当前语言不重复保存。采用 `CN` 而非 `ZH` 以对应「简体中文 / Chinese」的常见两字母地区缩写习惯。
- D4（2026-12-24，用户反馈「一级里每个选项都加个图标」「退出登录换一个图标…后台管理也换」）：账号菜单一级所有选项均带文字左侧图标——「账号设置」用 `UserOutlined`（个人图标），共享外壳的「管理后台」用 `DashboardOutlined`（Lucide `LayoutDashboard`）、「退出登录」用 `LogoutOutlined`（Lucide `LogOut`），语言与主题沿用各自徽标/月亮太阳图标；二级与右侧箭头/勾选布局不变。
- D5（2026-12-24，用户反馈「一级菜单改下图标，白色」「深色模式下是白色，现在是灰色吧」）：一级项的图标与语言缩写徽标文字统一改用 `text-popover-foreground`（深色模式白色、浅色模式深色前景），不再使用 `text-muted-foreground`；二级主题/语言图标仍保持 `text-muted-foreground`，触发按钮箭头未调整。
- D6（2026-12-24，用户反馈整体页面背景过深并询问 `#121212`）：暗色主题 `--background` 由 `oklch(0.145 0 0)` 调整为 `#121212`（仅页面底色，不改画布专用 `--canvas-bg` `#0d0d0d` 与 `--card` / `--popover` / `--sidebar` 约 `#171717`；卡片与浮层继续通过 `border-border/40`、`ring-border/40` 与阴影保持层次）。
- D7（2026-12-24，用户反馈账号菜单底色改为参考图底色更好）：暗色主题 `--popover` 由 `oklch(0.205 0 0)`（约 `#171717`）调整为 `#262626`，`bg-popover` 浮层（账号菜单 / Dropdown / Popover / Dialog / AlertDialog / Select / ContextMenu / HoverCard / TreeSelect / FeedbackHost 通知等）同步采用参考图面板底色；因原 `--muted` / `--accent` / `--secondary`（约 `#262626`）会与浮层底色同值导致悬停 / 选中背景不可见，同步将三者暗色值调整为 `#2f2f2f`（对齐参考图卡片 / 悬停面）；存储用量卡背景改用 `bg-muted`（`#2f2f2f`）；`--background` 保持 `#121212`，`--card` / `--sidebar` 保持约 `#171717`。
- D8（2026-12-24，用户反馈抽屉颜色太浅，要求保持 shadcn 默认）：新增 `--sheet` 令牌（亮色白色 / 暗色 `oklch(0.205 0 0)` ≈ `#171717`，即原 shadcn 默认浮层 / 抽屉底色），`SheetContent` 使用 `bg-sheet text-foreground`，独立于 `--card`（`#1a1a1a`）与 `--popover`（`#262626`）；移动端侧栏抽屉（`Sidebar`）使用 `bg-sidebar`（`#171717`），不受影响。
- D9（2026-12-24，用户确认按即梦实测继续对齐组件颜色）：暗色 `--secondary` 改为 `#1a1a1a` 且 `Button` secondary 增加 `border-border/40`（对齐即梦次级胶囊 `#1a1a1a` + 4% 白边）；`Toggle` `chip` 变体 hover / 选中 / aria-pressed 背景保持 `bg-muted`（`#2f2f2f`，见 D11），`ToggleGroupItem` 基础 `data-[state=on]:bg-muted` 保持；`--primary` `#fafafa`、`--primary-foreground` `#1a1a1a`；`--input` 白 8%；新增 `--placeholder`（亮色沿用 muted-foreground，暗色白 35%），`Input` / `Textarea` / `Select` 占位改用 `text-placeholder`；`--sidebar-accent` `#2a2a2a`（白 8% 叠 `#171717` 的等效值）；生成提示词面板（Image / Text / VideoGenerationPanel）暗色改用共享 `.generation-panel-surface`（`#181818 → #232323` 渐变 + 8% 内描边 + 24px 圆角，亮色保持 Card 默认）。
- D10（2026-12-24，用户追问卡片是否对齐）：暗色 `--card` 由 `oklch(0.205 0 0)`（约 `#171717`）调整为 `#1a1a1a`，对齐即梦实测的基础卡片 / 胶囊表面 `rgb(26,26,26)`；`--sidebar` 保持 `#171717`、`--background` `#121212`、`--popover` `#262626`、`--muted` / `--accent` `#2f2f2f` 不变。
- D11（2026-12-24，用户反馈筛选 chip 选中底色与背景太近）：将 `Toggle` `chip` 变体与 `ToggleGroupItem` 基础选中 / hover 背景改回 `bg-muted`（`#2f2f2f`），并恢复 `ToggleGroupItem` 的 `data-[state=on]:bg-muted`；即梦筛选 tab 带图标所以 4% 白仍清晰，本项目 chip 为纯文字，需要更高的选中对比度。
- D12（2026-12-24，用户反馈账号药丸 hover 变透明不合适）：`StudioAccountMenu` 已登录账号药丸与游客态「登录」按钮补 `dark:hover:bg-muted`，暗色 hover 使用实心 `bg-muted`（`#2f2f2f`）覆盖 ghost 变体默认的 `dark:hover:bg-muted/50`，避免药丸覆盖在滚动内容 / 图片上时透出底色；展开态 `aria-expanded:bg-muted` 不变。
- D13（2026-12-24，用户追问输入框底色是否受影响并要求拆成独立 token）：`--input` 只保留边框色（暗色白 8%）；新增独立控件底色 `--control-surface`（亮色透明，暗色 `oklch(1 0 0 / 4.5%)`，即 shadcn 原 `15% × 30%` 等效值）与 `--control-surface-hover`（亮色透明，暗色 `oklch(1 0 0 / 7.5%)`，原 `15% × 50%` 等效值），并在 `@theme inline` 映射 `--color-control-surface` / `--color-control-surface-hover`。原使用 `dark:bg-input/30` / `dark:hover:bg-input/50` 的共享控件（`Input`、`Textarea`、`InputGroup`、`SelectTrigger`、`TreeSelect` 触发按钮、`Button` outline 变体、`Tabs` 激活项、`Checkbox`）统一迁移到新底色 token，避免调整边框时连带压暗输入框底色。
- D14（2026-12-24，用户选择「恢复 shadcn 层次」）：暗色 `--popover` 保持 `#262626`，`--accent` 由 `#2f2f2f` 调整为 `#353535`，使 `focus:bg-accent` / `bg-accent` 的菜单项 hover / 选中背景与浮层面板差值恢复为 shadcn 默认的 +15（原 `#262626` 叠 `#171717` 为 +15，D7 的 `#2f2f2f` 仅 +9）；覆盖 `DropdownMenu`、`ContextMenu`、`Select`、`TreeSelect`、`Toggle` 默认选中态及业务中使用 `bg-accent` 的菜单 / 悬停面。
- D15（2026-12-24，用户确认按主题收口建议执行）：完成剩余共享 token 的角色审计并收口为「主题 Token 基线」（见下节）。`Switch` 未选中轨道改用新增 `--control-track`（亮色 `oklch(0.922 0 0)`、暗色 `oklch(1 0 0 / 6.4%)`，等效原 `--input` 8% × 80% 旧观感），滚动条滑块改用新增 `--scrollbar-thumb`（亮色 `oklch(0.922 0 0)`、暗色 8% 白，等效旧 `--input`）；Markdown 与文本编辑器引用左线改用 `--border`；`--accent` 仅保留交互 hover / focus / selected / pressed 用途，Markdown 代码块、AssetInspector 标签与提示词块、ChatActionRow 工具块、ChatSectionView 确认结果块、MentionDropdown 缩略占位及四类引用卡（Audio / Image / Text / VideoRefCard）底色迁回 `--muted`，避免 `--accent` 抬升导致静态中性面连带变亮。
- D16（2026-12-24，用户指出模型选择器与预设菜单的 hover 颜色与其它菜单不一致）：自定义 Popover 菜单项统一走 `--accent`（暗色 `#353535`，与 DropdownMenu / Select / ContextMenu / TreeSelect 的 `focus:bg-accent` 一致）。`ModelSelector` 分组激活/选项选中由 `bg-muted` / `bg-primary/5` 改为 `bg-accent text-accent-foreground`，未选中项由 `hover:bg-muted/50` 改为 `hover:bg-accent hover:text-accent-foreground`；`ChannelsPreviewSection` 同构两级选择器同步；`PresetMenuContent` 的 ghost 菜单项覆盖 `hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent`，避免继承 ghost 默认的 `dark:hover:bg-muted/50`。
- D17（2026-12-24，用户要求继续检查其他自定义菜单 hover 与选中态）：审计其余自定义 Popover 菜单并修复 ghost 默认 `dark:hover:bg-muted/50` 覆盖 accent 的问题：`MentionDropdown` 选项显式补 `hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent`（与 `data-[selected=true]:bg-accent` 一致）；`MentionPrompt` 智能引用候选按钮补同样覆盖；`AgentDrawer` 历史会话行统一由行容器 `hover:bg-accent focus-within:bg-accent` 提供底色，行内标题与删除按钮改 `hover:bg-transparent dark:hover:bg-transparent`；`TreeSelect` 行内展开按钮补 `hover:bg-accent dark:hover:bg-accent`；`NodeToolbar` 宫格选择器快捷按钮与自定义格补 `dark:hover:bg-accent`（覆盖 outline 的 `control-surface-hover` 与 ghost 的 `muted/50`）。其余检查项保持现状：GroupColorPicker 色块由内联背景与缩放 / 选中环表达；CanvasExplorer / Outliner 属列表面板（选中 accent、普通 hover muted 的层级保留）；共享 DropdownMenu / Select / ContextMenu、AssetToolbar / Dock `aria-pressed`、VideoGenerationPanel 模式选中已使用 accent。

- D18（2026-12-25，用户要求删除画布工具栏重复的主题 / 语言按钮）：画布右上角账号头像菜单与项目页共用 `StudioAccountMenu`，已提供主题与语言二级菜单；移除 `CanvasControls` 的 `ThemeToggle` 与 `LanguageToggle`，`CanvasControls` 不再读取 `entities/user` 偏好，并删除不再使用的 `common.switchLanguage` i18n 键。

- D19（2026-12-25，用户要求将快捷键入口移入右侧头像菜单且仅画布出现）：`StudioAccountMenu` 增加可选 `extraItems` / `onExtraItemClick`；仅画布页通过 `CanvasSlots.accountMenu({ openShortcuts })` 注入「快捷键」菜单项（`KeyboardOutlined` + `shortcuts.title`），打开后由 `CanvasRoot` 的 `shortcutsOpen` 在右上角渲染快捷键面板；项目页 / 灵感大厅不传 `extraItems`，菜单中不出现该项。

- D20（2026-12-25，用户反馈一级语言项用地球图标更合适）：`StudioAccountMenu` 语言一级项由 `CN` / `EN` 缩写徽标改为 `GlobeOutlined` 地球图标，文案保留当前语言名；二级「简体中文 / English」继续保留 `CN` / `EN` 缩写徽标。默认新增 `GlobeOutlined`（Lucide `Globe`）图标出口。

- D21（2026-12-25，用户反馈详情弹窗 ghost 按钮 hover 与卡片底色太接近并选定「方案一：统一叠加 token」）：新增表面无关的 `--hover-overlay`（亮色 `oklch(0 0 0 / 5%)`、暗色 `oklch(1 0 0 / 8%)`，`@theme inline` 映射 `--color-hover-overlay`），`Button` ghost 变体 hover 与 `aria-expanded` 由 `bg-muted` / `dark:hover:bg-muted/50` 改为 `bg-hover-overlay`：叠在页面（`#121212`）、卡片（`#1a1a1a`）、浮层 / 弹窗（`#262626`）上稳定提亮约 +17～19 级（即梦实测面板 `#121212`，文本按钮 hover 不加背景仅文字 0.6→0.85 白，次级实心按钮白 8%→12%）。`StudioAccountMenu`（D12 药丸）、`FolderCard`、`CanvasExplorer` 为补偿 ghost 暗色 hover 而加的 `dark:hover:bg-muted` 覆盖移除并回收为统一行为；`--accent` 菜单项 hover（D16 / D17）与 `Toggle` / `ToggleGroup`（D11）保持不变，媒体覆盖层固定白叠加不动；不修改 `--muted` / `--popover` / `--card` 与 `Card`。

## 主题 Token 基线

> 2026-12-24 按「自有语义 token + 高曝光区域参考即梦 + 可用性优先」收口；本表是 Web 主题色值的单一权威，D6–D15 的最终结果以本表为准。

| Token | 亮色 | 暗色 | 语义职责与主要使用方 |
| --- | --- | --- | --- |
| `--background` | `oklch(1 0 0)` | `#121212` | 页面 / body 底色；画布使用独立 `--canvas-bg`（`#0d0d0d`） |
| `--sidebar` | `oklch(0.985 0 0)` | `oklch(0.205 0 0)`（≈ `#171717`） | 侧栏底；`--sidebar-accent` 暗色 `#2a2a2a` |
| `--sheet` | `oklch(1 0 0)` | `oklch(0.205 0 0)`（≈ `#171717`） | Sheet / 抽屉 |
| `--card` | `oklch(1 0 0)` | `#1a1a1a` | Card 卡片表面 |
| `--popover` | `oklch(1 0 0)` | `#262626` | 菜单 / Dropdown / Select / Popover / Dialog / AlertDialog / ContextMenu / HoverCard / FeedbackHost 等浮层 |
| `--muted` | `oklch(0.97 0 0)` | `#2f2f2f` | 静态中性面：Tabs 轨道、Toggle chip 选中、Skeleton / Progress / Slider 轨道、设置分组标题 `bg-muted/30`、存储用量卡、代码块 / 标签 / 引用卡占位等 |
| `--accent` | `oklch(0.97 0 0)` | `#353535` | 仅交互 hover / focus / selected / pressed / 选中态（菜单项、Select / ContextMenu 选项、列表选中行、Toggle 默认选中、`aria-pressed` 等），不得用于静态中性面 |
| `--border` | `oklch(0.922 0 0)` | 白 10% | 通用边框、分隔线、文本引用左线 |
| `--input` | `oklch(0.922 0 0)` | 白 8% | 仅表单 / 控件边框（Input / Textarea / Select / InputGroup / Checkbox / Toggle outline / Button outline 深色边框 / ColorPicker 等），不承担填充 |
| `--control-surface` | `transparent` | 白 4.5% | 深色输入类控件填充（Input / Textarea / InputGroup / SelectTrigger / TreeSelect / Button outline / Tabs 激活项 / Checkbox） |
| `--control-surface-hover` | `transparent` | 白 7.5% | SelectTrigger / TreeSelect / Button outline 深色 hover 填充 |
| `--hover-overlay` | `oklch(0 0 0 / 5%)` | `oklch(1 0 0 / 8%)` | 表面无关 hover 叠加：`Button` ghost 变体 hover / `aria-expanded`（页面 / 卡片 / 浮层一致提亮，暗色 `#262626` → 约 `#373737`） |
| `--control-track` | `oklch(0.922 0 0)` | 白 6.4% | Switch 未选中轨道 |
| `--scrollbar-thumb` | `oklch(0.922 0 0)` | 白 8% | 全局与 `.scrollbar-ui` 滚动条滑块；compact 变体使用 `--border` |
| `--placeholder` | `oklch(0.556 0 0)` | 白 35% | Input / Textarea / Select 占位文本 |
| `--primary` / `--primary-foreground` | `oklch(0.205 0 0)` / `oklch(0.985 0 0)` | `#fafafa` / `#1a1a1a` | 主按钮、Checkbox / Switch 选中、主色状态 |
| `--secondary` | `oklch(0.97 0 0)` | `#1a1a1a` | secondary Button / Badge 表面 |
| `--composer-surface` / `--composer-ring` | 未定义（沿用 Card 默认） | `#181818 → #232323` 渐变 / 8% 白内描边 | 生成提示词面板 `.generation-panel-surface` |

使用规则：

1. 一个 token 只承担一个视觉角色；新增填充需求优先使用已有语义 token，确需新增时先定义独立 token 并同步本表，禁止用 opacity 特判绕过。
2. `--input` 只做边框；控件填充使用 `--control-surface` / `--control-surface-hover` / `--control-track`；滚动条使用 `--scrollbar-thumb`。
3. `--accent` 只表达交互状态；静态中性面使用 `--muted`；所有菜单项（含自定义 Popover 菜单：ModelSelector / 预设菜单 / 渠道预览）的 hover / focus / selected 统一使用 `--accent`。
4. 浅色主题保持 shadcn 默认；即梦校准仅用于暗色高曝光表面，后台 / 画布 / 时间线以信息清晰优先，不逐组件抄色。
5. 修改任一 token 必须审计全部消费方、更新本表，并在明暗主题下验证 hover / focus / selected / disabled 对比度；菜单 hover 与浮层的层次差保持与 shadcn 默认一致（+15）。
6. 表面无关的 ghost / 文本按钮 hover 使用 `--hover-overlay`；不透明固定色（`--muted` / `--accent`）仅用于表达选中或菜单项语义。


## 待确认事项

- 无（D1–D21 均已按确认实现并提交）。

## 当前状态

- 状态：**已实现**（2026-12-24 用户确认「开始实现」并确认「spec 可以改为已实现了吧」，按 D1–D5 完成实现与验收；D1–D4 随 `4455ead6` 提交并推送，D5 随本次提交收口；D6–D20 已实现并提交；2026-12-25 新增 D21 hover 叠加 token 已实现并随 `feef02bf` 提交推送，2026-12-25 用户将状态设为「已实现」）。
- 已实现内容：
  - `4455ead6`：`web/src/types/user-menu.ts` 的 `UserMenuItem` 可选子菜单与 `icon` 契约；`web/src/features/auth/components/UserMenuPopover.tsx` 的 `DropdownMenuSub` 单选渲染与平铺项图标；`web/src/components/layout/StudioAccountMenu.tsx` 的语言/主题当前值一级入口与二级单选、`savePreference` 同步；`web/src/components/ui/AppIcon.tsx` 新增 `SunOutlined` / `ThemeModeOutlined` / `LogoutOutlined` / `DashboardOutlined`；`web/src/__tests__/components/layout/StudioAccountMenu.test.tsx`（4 用例）与 `web/src/__tests__/features/auth/UserMenuPopover.test.tsx`（2 用例）。
  - 本次提交（D5）：`web/src/components/layout/StudioAccountMenu.tsx` 一级项图标与一级 `CN`/`EN` 徽标文字改用 `text-popover-foreground`；`web/src/features/auth/components/UserMenuPopover.tsx` 共享「管理后台」「退出登录」图标改用 `text-popover-foreground`。
- 已验证事实（2026-12-24）：定向 6 用例通过；`npm run typecheck`、`npm run lint`（0 error / 9 既有 web warning）、`npm run check:spec-links` 通过；浏览器预览 `/project` 与 `/inspirations`：一级五项均带左侧图标（个人 / CN 徽标 / 太阳或月亮 / 仪表盘 / 出门箭头），语言与主题带右侧箭头；展开语言显示「简体中文（CN）/ English（EN）」勾选当前项，点击 English 后 `<html lang>` 切为 `en` 且重开显示 `EN English` 勾选，切回简体中文恢复 `zh`；展开主题显示「浅色模式（太阳）/ 深色模式（月亮）」勾选当前项，点击浅色后 `<html>` 从 `dark` 切为 `light`，重开显示「浅色模式」勾选，切回深色恢复 `dark`。
- 已验证事实（D5 明暗配色，2026-12-24）：浏览器预览 `/project` 计算样式确认深色模式一级五项图标、SVG 与 `CN` 徽标文字均为白色 `lab(98.26 0 0)`，二级主题图标保持 `text-muted-foreground`；切换浅色模式后一级五项图标与 `CN` 徽标文字均为深色 `lab(2.75381 0 0)`，二级未选中图标为 `lab(48.496 0 0)`；切回深色模式正常。
- 已验证事实（既有链路）：`AppProviders` 的 `ThemeModeSync` 由 `user.theme` 同步 `<html>` class 与 `ThemeModeProvider`，`entities/user` 订阅由 `user.language` 同步 i18n 与 `<html lang>`；`savePreference` 乐观更新并在失败时回滚。
- 已验证（全量 web Vitest，单 worker，2026-12-24）：398 个测试文件 / 4105 个用例全部通过（450.11s）。

2026-12-24（D6 暗色页面底色）：`web/src/styles/globals.css` 的 `.dark --background` 改为 `#121212`；浏览器预览计算样式确认 body 背景 `rgb(18, 18, 18)`、卡片 / 浮层 / 侧栏仍为 `rgb(23, 23, 23)`，卡片与浮层由 `border-border/40` / `ring-border/40` 与阴影保持层次；`npm run typecheck`、`npm run lint:web`、`npm run check:spec-links` 通过。

2026-12-24（D7 浮层底色 `#262626`）：`web/src/styles/globals.css` 暗色 `--popover: #262626`、`--muted` / `--accent` / `--secondary: #2f2f2f`；浏览器预览确认账号菜单面板 `rgb(38, 38, 38)`、存储用量卡 / 悬停面 `rgb(47, 47, 47)`、分隔线在菜单上约 `rgb(47, 47, 47)`、页面 `#121212`、卡片 `#171717`；`npm run typecheck`、`npm run lint:web`、`npm run check:spec-links` 通过。

2026-12-24（D8 抽屉底色 + D9 组件色值对齐）：`SheetContent` 背景使用新增 `--sheet` 令牌（暗色 `#171717`，独立于 `--card` / `--popover`）；暗色 `--secondary` `#1a1a1a`、`--primary` `#fafafa` / `--primary-foreground` `#1a1a1a`、`--input` 白 8%、`--placeholder` 白 35%、`--sidebar-accent` `#2a2a2a`；`Toggle` chip 选中/悬停 `bg-foreground/4`、`Button` secondary 增加 `border-border/40`；生成提示词面板暗色 `.generation-panel-surface` 渐变 + 8% 内描边 + 24px 圆角；定向测试、`npm run typecheck`、`npm run lint:web`、`npm run check:spec-links` 通过。

2026-12-24（D10 暗色卡片底色 `#1a1a1a`）：`web/src/styles/globals.css` `.dark --card: #1a1a1a`；预览确认卡片 `rgb(26, 26, 26)`、侧栏 `rgb(23, 23, 23)`、页面 `rgb(18, 18, 18)`、浮层 `rgb(38, 38, 38)`、菜单卡片 / 选中面 `rgb(47, 47, 47)`；`npm run typecheck`、`npm run lint:web`、`npm run check:spec-links` 通过。

2026-12-24（D11 筛选 chip 选中色回退）：`Toggle` `chip` 与 `ToggleGroupItem` 恢复 `bg-muted`（`#2f2f2f`）选中 / hover 背景；预览确认灵感大厅筛选选中 chip 计算背景 `rgb(47, 47, 47)`；`ToggleGroup.test.tsx`、`InspirationHallPage.test.tsx` 通过，`npm run typecheck`、`npm run lint:web`、`npm run check:spec-links` 通过。

2026-12-24（D12 账号药丸暗色 hover 实心化）：`StudioAccountMenu` 两条触发按钮补 `dark:hover:bg-muted`，`StudioAccountMenu.test.tsx` 断言不再残留 `dark:hover:bg-muted/50` 并通过；`npm run typecheck`、`npm run lint:web`、`npm run check:spec-links` 通过。

2026-12-24（D13 控件底色独立 token）：`web/src/styles/globals.css` 新增 `--control-surface`（亮色透明，暗色 `oklch(1 0 0 / 4.5%)`）与 `--control-surface-hover`（亮色透明，暗色 `oklch(1 0 0 / 7.5%)`）并映射到 Tailwind 颜色；`Input`、`Textarea`、`InputGroup`、`SelectTrigger`、`TreeSelect`、`Button` outline、`Tabs` 激活项、`Checkbox` 由 `dark:bg-input/30`（及 `dark:hover:bg-input/50`）迁移到 `dark:bg-control-surface`（及 `dark:hover:bg-control-surface-hover`），`--input` 仅承担边框色。定向 6 个测试文件 47 用例通过；`npm run typecheck`、`npm run lint:web`（0 error / 9 既有 warning）、`npm run check:spec-links` 通过；浏览器预览 `/inspirations` 暗色下 `InputGroup` 计算背景 `lab(100 0 0 / 0.045)`、边框 `lab(100 0 0 / 0.08)`，内层 input 保持透明，亮色探测背景透明。

2026-12-24（D14 暗色 `--accent` 恢复 shadcn 菜单 hover 层次）：`web/src/styles/globals.css` 暗色 `--accent` 由 `#2f2f2f` 调整为 `#353535`，`--popover` 保持 `#262626`；预览确认 `--accent` 计算值 `rgb(53, 53, 53)`、`bg-popover` `rgb(38, 38, 38)`，hover/focus 差值 +15 恢复 shadcn 默认层次，`--control-surface` 与 `--input` 不受影响。定向 5 个测试文件 18 用例（Select、Toggle、ToggleGroup、ContextMenu、StudioAccountMenu）通过；`npm run typecheck`、`npm run lint:web`（0 error / 9 既有 warning）、`npm run check:spec-links` 通过。

2026-12-24（D15 token 角色审计与基线收口）：`Switch` 未选中轨道迁移到 `data-[state=unchecked]:bg-control-track`，滚动条 CSS 改用 `var(--scrollbar-thumb)`，Markdown / 文本编辑器引用左线改用 `var(--border)`；静态 `bg-accent` 面迁回 `bg-muted`。浏览器明暗探测：暗色 `--control-track` `lab(100 0 0 / 0.064)`、`--scrollbar-thumb` `lab(100 0 0 / 0.08)`、`--input` `lab(100 0 0 / 0.08)`、`--control-surface` `lab(100 0 0 / 0.045)`；亮色 `--control-track` / `--scrollbar-thumb` / `--input` 均为 `rgb(229, 229, 229)`，`--control-surface` 透明；CSSOM 确认全局与 `.scrollbar-ui` 规则均引用 `var(--scrollbar-thumb)`，compact 仍为 `var(--border)`。定向 9 个测试文件 56 用例通过；全量 Web Vitest（单 worker，402 文件 / 4158 用例，477.62s）全部通过；`npm run typecheck`、`npm run lint:web`（0 error / 9 既有 warning）、`npm run check:spec-links` 通过。

2026-12-24（D16 自定义 Popover 菜单 hover 统一）：`ModelSelector` 分组激活与选项选中改为 `bg-accent text-accent-foreground`、未选中项改为 `hover:bg-accent hover:text-accent-foreground`；`ChannelsPreviewSection` 同构选择器同步（选中项保留 `border-primary/40` 并改 `bg-accent`）；`PresetMenuContent` 的 ghost 菜单项覆盖 `hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent`，移除 ghost 默认 `hover:bg-muted` / `dark:hover:bg-muted/50`。定向 4 个测试文件 61 用例（ModelSelector、PanelPresetMenu、GenerationPanelActionBar、AdminChannelsPage）通过；`npm run typecheck`、`npm run lint:web`（0 error / 9 既有 warning）、`npm run check:spec-links` 通过；浏览器 `--accent` 计算值 `rgb(53, 53, 53)`，与其它菜单一致。

2026-12-24（D17 其余自定义菜单 hover/选中态审计）：`MentionDropdown` 与 `MentionPrompt` 候选按钮显式覆盖 `hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent`；`AgentDrawer` 历史行容器使用 `hover:bg-accent focus-within:bg-accent`，行内标题 / 删除按钮 hover 透明；`TreeSelect` 行内展开按钮与 `NodeToolbar` 宫格选择器快捷按钮 / 自定义格补齐 `dark:hover:bg-accent`。定向 5 个测试文件 43 用例（MentionDropdown、MentionPromptAutoLink、TreeSelect、NodeToolbar、AgentDrawer.send）通过；`npm run typecheck`、`npm run lint:web`（0 error / 9 既有 warning）、`npm run check:spec-links` 通过。

2026-12-25（D21 表面无关 hover 叠加 token）：`web/src/styles/globals.css` 新增 `--hover-overlay`（亮色 `oklch(0 0 0 / 5%)`、暗色 `oklch(1 0 0 / 8%)`）并在 `@theme inline` 映射 `--color-hover-overlay`；`Button` ghost 变体改为 `hover:bg-hover-overlay hover:text-foreground aria-expanded:bg-hover-overlay aria-expanded:text-foreground`（移除 `hover:bg-muted` / `aria-expanded:bg-muted` / `dark:hover:bg-muted/50`）；移除 `StudioAccountMenu`（D12 药丸）、`FolderCard`、`CanvasExplorer` 中为补偿 ghost 暗色 hover 而加的 `dark:hover:bg-muted` 覆盖，`dark:hover:bg-accent` 菜单项覆盖（D16 / D17）保持。定向 11 个测试文件 114 用例（含新增 `Button.test.tsx` ghost overlay 断言与 `StudioAccountMenu.test.tsx` 更新）通过；`npm run typecheck`、`npm run lint`（0 error / 9 既有 warning）、`npm run check:spec-links` 通过。浏览器实测（headless Chrome + CDP，明暗系统主题，`/inspirations` 详情弹窗）：暗色 `--hover-overlay` 计算值 `lab(100% 0 0 / .08)`、弹窗底色 `rgb(38, 38, 38)`，复制提示词与关闭按钮 hover 计算背景 `lab(100 0 0 / 0.08)`（约 `#373737`）；亮色 `--hover-overlay` `lab(0% 0 0 / .05)`、弹窗底色白色，两按钮 hover 背景 `lab(0 0 0 / 0.05)`（约 `#f2f2f2`）；预览页 reload 后复制提示词 / 关闭按钮 className 含 `hover:bg-hover-overlay`，无控制台错误。

2026-12-25（状态更新）：D21 已随 `feef02bf` 提交并推送；用户指示「改为已实现」，Spec 状态更新为「已实现」。
