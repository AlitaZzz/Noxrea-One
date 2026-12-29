# Canvas Generation Completion Notice（生成完成提醒与标签页标题计数）

状态：已实现（2026-12-29 用户指示「生成完成提醒 + 标签页标题计数，做这个，写spec，不要提交，不要推送」后完成实现；同日用户确认「改为已实现了吧可以」，状态由用户设为「已实现」；实现代码已提交 `e7cbf094`）

决策记录：2026-12-29 基于 `G:\open-ai-canvas-main` 的 `generation-success-notifier` 与 `tab-attention` 设计，结合本仓「画布节点 taskBinding + SSE 监控 + 全局 FeedbackHost 通知」现状起草并实施。用户已明确要求直接实现且不提交、不推送。设计取舍：成功提醒由全局通知器统一发出，画布任务监控不再单独弹成功 toast（失败通知保持不变）；完成跟踪为本标签页内存态（不持久化、不跨账号）；提醒偏好为设备级 localStorage；不做浏览器系统通知、favicon 角标与页面标题管理。

## 目标

1. 生成任务成功完成时，用户无论停留在画布、切到站内其它页面，还是把标签页置于后台，都能收到完成提醒：
   - 页面可见：弹出通知（缩略图、画布名、提示词摘要，含同批合并）；
   - 标签页后台：播放提示音，并在浏览器标签页标题前累计完成数量「(2) 生成完成 · 」；回到标签页后恢复原标题并补一条汇总通知。
2. 只对「本标签页实际见过运行中」的任务发出完成提醒：打开页面时已经结束的任务不补发，避免历史任务刷屏。
3. 提供设备级设置开关：生成完成提醒总开关、提示音开关，默认开启，只保存在本设备。
4. 不新增服务端接口、数据库结构或持久化数据格式；不改变任务终态回填、撤销历史、保存链路与租约语义。

## 范围

### 新增

- `web/src/features/canvas/notifications/generation-completion-tracker.ts`：本标签页运行中任务登记、终态观察、成功事件订阅、离开画布后的 stale 任务查询与账号切换清空。
- `web/src/features/canvas/notifications/GenerationSuccessNotifier.tsx`：全局提醒组件（订阅成功事件、600ms 合批、提示音、后台标题计数、回到页面汇总、低频轮询终态、通知渲染）。
- `web/src/lib/tab-attention.ts`：标签页标题的计数前缀与恢复（`composeDocumentTitle` / `remindHiddenTab` / `clearTabAttention`）。
- `web/src/lib/notification-sound.ts`：Web Audio 合成提示音与首次手势解锁（无音频文件）。
- `web/src/lib/notification-preferences.ts`：设备级通知偏好 zustand persist store（key `noxrea-notification-preferences`）。
- 测试：
  - `web/src/__tests__/features/canvas/notifications/generation-completion-tracker.test.ts`
  - `web/src/__tests__/features/canvas/notifications/GenerationSuccessNotifier.test.tsx`
  - `web/src/__tests__/lib/tab-attention.test.ts`
  - `web/src/__tests__/lib/notification-preferences.test.ts`

### 修改

- `web/src/features/canvas/panels/use-generation-submit.ts`：提交成功并写绑定后，把任务登记为本标签页运行中任务（防止下一轮扫描前离开画布导致漏记）。
- `web/src/features/canvas/hooks/use-sse-task-monitor.ts`：
  - 扫描到 pending/processing 的 taskBinding 时刷新全局跟踪（含 reload 恢复的运行中任务）；
  - 终态统一先喂给全局跟踪；
  - 移除成功 toast（由全局提醒统一发出），失败/取消错误通知保持不变；hook 入参收窄为 `Pick<NotificationApi, "error">`。
- `web/src/features/auth/components/SettingsModal.tsx`：增加「通知」分区与两个开关（总开关、提示音；总开关关闭时提示音禁用）。
- `web/src/app/(app)/layout.tsx`：挂载 `GenerationSuccessNotifier`（覆盖画布、项目页、灵感页，SPA 路由切换存活）。
- `web/src/features/canvas/index.ts`：导出 `GenerationSuccessNotifier` 公共组件。
- `web/src/lib/i18n/zh-CN.json`、`web/src/lib/i18n/en-US.json`：新增 `notifications.*` 键。
- 既有测试：`web/src/__tests__/features/canvas/hooks/use-sse-task-monitor.test.ts`（成功提醒改由 tracker 断言）、`web/src/__tests__/features/auth/AccountModals.test.tsx`（通知开关）。
- `specs/README.md`：登记本 Spec。

### 非目标

1. 不做跨标签页共享的运行中任务跟踪（每个标签页独立追踪自己见过的任务）；不持久化 tracker，刷新后仅能通过仍处于 pending/processing 的 taskBinding 重新观察。
2. 不做浏览器系统通知（Notification API）、favicon 角标、音效试听按钮、通知内「查看画布」动作按钮。
3. 不新增页面标题管理体系：无计数时标题保持现有 `metadata.title`（`APP_NAME`，默认 `Leosa`），只叠加/恢复计数前缀。
4. 不改变失败 / 取消通知的既有语义（仍只由画布内 `useSseTaskMonitor` 弹出 error 通知，不进入全局完成提醒）。
5. 不新增服务端接口、数据库表或迁移；不改任务提交、SSE、batch-status 的请求/响应契约。
6. 不改变「GEN-02 删除节点不取消任务」语义：节点删除后的任务仍由全局跟踪（轮询终态）按「本标签页见过」处理。

## 业务规则

### 1. 完成跟踪（本标签页范围、只提醒新完成）

1.1 只有本标签页观察到处于 `pending` / `processing` 的任务才登记为「运行中」候选。观察来源：
   - 提交成功并写入 `taskBinding` 时登记（`useGenerationSubmit.submitWithOwner`，携带 taskId、节点类型映射的 kind、当前画布 projectId、节点提示词）；
   - `useSseTaskMonitor` 每次扫描到 pending/processing 的 `taskBinding` 时刷新（同时刷新 `seenAt`），覆盖刷新页面 / 恢复画布后的运行中任务与重试下载重新进入 processing 的同一 taskId；
   - 终态事件由 `useSseTaskMonitor`（SSE 与对账 `handleTerminal`，在节点存在性守卫之前）和全局轮询（batch-status）统一调用 `observeTerminalGenerationTask`。
1.2 终态规则：
   - 未登记过的 taskId 收到终态：直接忽略，不提醒；
   - `failed` / `cancelled`：移除运行中记录，不提醒；
   - `completed` 且 `resultKeys` 非空或 `resultText` 非空：若同账号、此前登记过且未提醒过，则发出一次成功提醒并记入已提醒集合（上限 500，淘汰最早项）；`completed` 但无任何产出按既有监控语义视为失败，不提醒；
   - 同一 taskId 的重复终态（SSE 与对账先后到达）只提醒一次；失败后经重试下载重新进入 processing 再成功时 taskId 未进入已提醒集合，仍可提醒一次。
1.3 账号作用域：运行中记录与已提醒集合仅在当前账号（`currentAccountKey()`）下有效；账号退出/切换（`onSessionChange`）时全部清空，列表监听器保留。
1.4 离开画布后的兜底：`GenerationSuccessNotifier` 每 10s 查询一次「超过 12s 未被观察且首见未超过 3h」的运行中任务（单次最多 8 个），调用 `generationApi.fetchTasksStatus(ids)`（只返回终态）：
   - 返回的终态交给跟踪器按规则 1.2 处理；
   - 查询成功后调用 `touchActiveGenerationTasks(ids)` 推进 `seenAt`（未终态任务下一周期再查）；
   - 查询失败静默忽略，保留记录等下个周期；
   - 画布页在岗时 3s 扫描持续刷新 `seenAt`，因此不会触发轮询；离开画布或页面卸载后进入轮询。

### 2. 提醒合并与内容

2.1 成功事件先进入 buffer，首次事件起 600ms 后统一 flush；窗口内完成的多个任务合并为一条通知、一声提示音（按首个任务的 taskId 生成去重键 `generation-success:<taskId>`）。
2.2 通知通过 `useAppFeedback().notification.success` 发出，`placement: "bottomRight"`、`duration: 6`。
2.3 标题：
   - 单任务：按 kind 复用既有成功文案（`generation.imageSuccess` / `generation.videoSuccess` / `generation.textSuccess`）；后台返回补发时仍用单任务标题；
   - 多任务：`notifications.batchDone`（`{{count}} 项生成已完成`）；后台返回补发：`notifications.awayDone`（`离开期间完成了 {{count}} 项生成`）。
2.4 描述（有内容才传）：
   - 缩略图：首个任务有 `thumbnailKey`（图片/视频产物首个存储 key）时以 `ResolvedImage`（`width=96`，失败不显示）渲染；视频 key 经服务端 `?w=` 派生海报；文本任务无缩略图；
   - 画布名：仅当同批任务同属一个 `projectId` 且能在项目列表中找到该摘要时显示（名称为空回退 `project.untitled`）；
   - 提示词摘要：仅单任务显示，空白折叠为单空格并截断至 48 字符加省略号。
2.5 成功提醒的唯一发出点是全局 `GenerationSuccessNotifier`；`useSseTaskMonitor` 不再发成功 toast，避免可见画布页双通知。失败 / 取消错误通知仍由画布监控原样发出。

### 3. 后台标签页与标题计数

3.1 `flush` 时若 `document.hidden` 为真且偏好开启：播放提示音（提示音开关开启时）、不弹站内通知；调用 `remindHiddenTab(count, t("notifications.tabTitle"))` 将未读完成数累加并写入标题前缀，把本批任务记入 away 列表。
3.2 标题组合：`(N) 生成完成 · <原标题>`；`N > 99` 显示 `99+`；原标题为空时省略 ` · `。首次进入后台计数时捕获当前 `document.title` 作为基础标题，清除时严格恢复。
3.3 回到标签页（`visibilitychange` 变为 visible 或 `window focus`）时立即清除计数并恢复基础标题；同时全局提醒把后台期间积累的 away 任务合并为一条汇总通知（标题按 2.3 的 away 规则，描述沿用 2.4）。
3.4 会话切换时无论标签页是否在后台都恢复原标题并归零计数。

### 4. 提示音与设备偏好

4.1 提示音：纯 Web Audio 合成（两个上行正弦音 784Hz / 1175Hz，总音量 0.16，时长约 0.5s，不引入音频资源）；首次 `pointerdown` / `keydown`（捕获阶段，一次）尝试解锁并恢复 AudioContext；未解锁时 `resume` 失败静默跳过，不弹授权提示；无 AudioContext 环境静默跳过。
4.2 偏好：设备级 localStorage（`noxrea-notification-preferences`），字段 `generationNotice`（默认 true，总开关）、`generationSound`（默认 true，提示音）；存储值缺失或非 `false` 一律视为开启；损坏/不可用存储回退默认值。
4.3 开关语义：总开关关闭 → 不弹通知、不播放提示音、不累计标题计数；总开关开启且提示音开启 → 每次 flush 播放一声；提示音开关只影响声音。开关在每次 flush / 回到前台补发时即时读取，无需刷新页面。
4.4 设置入口：`SettingsModal`（账号设置弹窗）新增「通知」分区，显示总开关与提示音开关；提示音开关在总开关关闭时显示为关闭且禁用，总开关重新开启后恢复原提示音偏好。

## 技术影响

- 纯前端：新增 `features/canvas/notifications/` 与 3 个 `lib/` 通用能力模块；无服务端、数据库、存储格式变更。
- 分层：`GenerationSuccessNotifier` 由 `(app)/layout.tsx`（app）经 `@/features/canvas` 公共入口挂载；feature 内部模块互引与 `entities/project`（`useProjects`）、`components/media`（`ResolvedImage`）、`components/ui`（`useAppFeedback` / `Switch`）、`lib/*` 依赖均符合 app → features → entities → shared 方向。
- 通知依赖现有 `FeedbackHost` 的 `description: ReactNode` 能力，不扩展其 API。
- `useSseTaskMonitor` 入参收窄为 `Pick<NotificationApi, "error">`；`CanvasSurface` 继续传入 `notif`（结构兼容），调用方无需改动。
- 任务跟踪状态为模块级内存 Map（本标签页），生命周期绑定页面；账号切换由 `lib/session-lifecycle` 的 `onSessionChange` 清理。

## 异常与边界

- 页面刷新：tracker 内存丢失；若画布中仍存在 pending/processing 的 taskBinding，重新加载后由画布监控扫描重新登记，属于本标签页重新「见过运行中」，完成后正常提醒；已结束任务不补发。
- 浏览器后台定时器节流：画布在岗时以 SSE 终态为主路径（直接触发提醒），轮询只是离开画布/SSE 失效时的兜底；回到页面时补发 away 汇总。
- 多画布同批完成：`projectId` 不一致时不显示画布名，缩略图与提示词按首个任务；单任务归属画布找不到摘要时省略画布名。
- 缩略图解析/加载失败：`ResolvedImage` 不渲染（fallback null），不影响文字内容。
- 提示音：未解锁、无 AudioContext、`resume` 被拒或创建异常时静默跳过；记账/通知照常。
- 监听器异常：跟踪器逐个通知订阅者并捕获异常，避免通知失败破坏任务终态回填与快照清理。
- 删除节点：不取消任务（GEN-02）；tracker 记录保留，终态到达或轮询兜底后按规则提醒一次。
- 偏好存储异常：localStorage 抛错按默认开启处理（zustand persist 内部兜底）；无跨标签页同步（各标签页各自读取）。

## 验收标准

1. 画布内生成成功：可见页面出现一条通知（含缩略图/画布名/提示词摘要）并播放一声提示音；同 600ms 内完成多任务合并为一条「N 项生成已完成」通知。
2. 画布页切到后台标签页后生成完成：无站内弹窗；标题变为「(1) 生成完成 · Leosa」并提示音响起；多个完成后累计为「(N) 生成完成 · …」；回到标签页标题恢复且出现一条「离开期间完成了 N 项生成」汇总通知。
3. 离开画布（切到项目页/灵感页）后任务完成：10s 级低频查询（stale ≥12s）捕获终态，弹出完成通知（缩略图/画布名/提示词）。
4. 打开页面时已完成的旧任务、本标签页从未见过运行中的任务不产生提醒。
5. 失败 / 取消任务不产生完成提醒；画布内失败仍保留原有 error 通知。
6. `SettingsModal` 的通知开关可即时关闭/开启提醒与提示音；关闭总开关后既不通知也不计数标题；刷新页面后偏好保持（本设备）。
7. 账号切换/登出后，旧账号的运行中跟踪被清空、标题计数被恢复。
8. 既有画布任务监控、撤销快照、尺寸回填与失败重试回归通过；`npm run typecheck`、相关 lint 与定向 Vitest 通过。

## 待确认事项

（无——2026-12-29 用户已明确指示按盘点第 2 项实施，且要求不提交、不推送；关键实现口径见「决策记录」与「当前状态」。）

## 当前状态

- 2026-12-29 已完成实现（工作区未提交、未推送）：完成跟踪器、全局 `GenerationSuccessNotifier`、标签页标题计数、Web Audio 提示音、设备偏好 store、设置弹窗开关、i18n 文案（中英文）、`(app)` 布局挂载；`useSseTaskMonitor` 成功提醒迁出到全局通知器、失败通知保持不变。
- 已完成验证（2026-12-29，工作区）：`npm run typecheck` 通过；改动文件定向 ESLint 通过；定向 Vitest 8 文件 / 66 用例通过（新增 tracker / notifier / tab-attention / notification-preferences 测试，更新 monitor 与设置弹窗测试、i18n 词典键集合测试）；生成面板与 `AppUiProvider` 回归 4 文件 / 28 用例通过；架构边界测试 3 文件 / 47 用例通过；`npm run check:spec-links` 通过（Markdown 链接 955 条，路径引用 1637 处）。
- 尚未完成：真实浏览器中的生成完成 / 后台标签页 / 离开画布走查（需要真实生成任务与多标签页操作）；2026-12-29 用户确认将本 Spec 状态设为「已实现」，实现代码已提交（`e7cbf094`）。
