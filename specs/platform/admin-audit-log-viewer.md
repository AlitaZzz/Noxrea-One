# 管理后台审计日志查看（Admin Audit Log Viewer）

状态：已实现


> 2026-12-24 修订（[user-id-uuidv7.md](user-id-uuidv7.md)）：`operatorId` 为 UUID 字符串；统一搜索框仅在输入为规范小写 UUID 时精确匹配操作者 ID，其余输入仍按 `targetId` 文本包含匹配。

## 目标

为管理后台增加 `admin_audit_logs` 的只读查看能力，使管理员能按操作者、动作、目标类型、目标 ID 与时间范围检索审计记录，并查看每条记录已脱敏的前后值摘要与 IP、时间；首期只做原型，不改变既有审计写入口径。

## 范围

- 在 `specs/platform/admin-console.md` 规则 8「审计」定义的写入能力之上，新增只读审计日志列表页与详情查看。
- 通过 `GET /api/admin/audit-logs` 查询 `admin_audit_logs`；管理员鉴权沿用 [admin-console.md](admin-console.md) 规则 1「访问控制」，查询接口不写审计。
- 页面位于 `/admin/audit-logs`，加入「运营」组导航，位于「概览」之后、「系统健康」之前；面包屑与侧栏导航共用 `NAV_GROUPS`。
- 列表支持服务端分页、排序（固定 `createdAt DESC, id DESC`）、筛选：动作 `action`、目标类型 `targetType`、时间范围 `from` / `to`（按半开区间 `[from, to)` 解释，时区口径见规则 4）、搜索仅匹配 `targetId` 与操作者 ID 文本。显式筛选取交集；不提供独立操作者 ID 输入框或精确目标 ID 输入框。搜索框可输入目标 ID 片段定位记录。
- 详情以只读抽屉呈现：动作、目标类型 / ID、操作者、IP、时间、已脱敏的 `before` / `after` JSON 摘要；动作与目标类型按界面语言显示，并保留原始机器码供审计核查。
- 数据表沿用 [admin-console.md](admin-console.md) 规则 8「审计」与 `prisma/schema.prisma` 中的 `AdminAuditLog` 模型，不新增列、索引或迁移。
- 所有管理写操作的既有审计行为保持不变；本原型不变更 `writeAdminAuditTx` 的脱敏规则、事务语义或动作枚举。动作与目标类型枚举下沉到 `@leosa/shared/admin` 供前后端共用，`server/services/admin/audit.ts` 仅改为从共享契约重导出类型。

## 非目标

- 不导出审计日志、不删除 / 修改 / 归档审计记录。
- 不提供实时自动刷新；仅手动刷新与常规页面加载。
- 本功能不新增审计动作、目标类型、操作者展示字段或审计表字段；其他功能按各自 Spec 新增的审计动作与目标类型（如 [inspiration-hub.md](inspiration-hub.md) 规则 7「管理接口契约与审计」）由共享枚举同步出现在本页筛选项与展示中。
- 不实现审计报表、趋势图、异常检测、告警规则或报表订阅。
- 不把审计日志写入 localStorage / sessionStorage，不在 URL 中保存敏感字段。
- 不返回用户 email、密码哈希、供应商密钥、`METRICS_TOKEN` 或任何未脱敏的密钥值。
- 不将静态原型视为正式运营能力上线；用户已于 2026-12-19 明确确认本功能 Spec 状态为「已实现」，该状态只表示功能实现与验收口径已确认，不表示生产部署。

## 业务规则

1. 审计日志列表仅管理员可访问：未登录 401、非 admin 403；数据库不可达时沿用全局 5xx，不降级放行。
2. 审计日志为只读历史记录：列表、详情、筛选、刷新均不写 `admin_audit_logs`，也不触发任何业务写操作；成功响应与错误响应统一 `Cache-Control: no-store`，禁止浏览器或中间缓存留存审计摘要。
3. 列表按 `createdAt DESC, id DESC` 排序；分页参数 `page`、`pageSize` 遵守管理后台共享分页契约；页码越界时前端回退到末页，服务端不因越界返回错误。
4. 筛选条件：
   - `action`、`targetType` 为精确匹配，空字符串按未提供处理。查询接口仍支持 `targetId` 精确匹配，但当前页面不提供独立输入框；页面以统一搜索框按 `targetId` 片段定位记录。
   - `from` / `to` 为可选 ISO 8601 时间，必须为完整且真实存在的日期时间，带 `Z` 或 `+/-HH:mm` 偏移量；服务端用共享严格解析器换算后取 UTC 年月日时分秒毫秒作为无时区 `created_at` 的边界值，按半开区间 `[from, to)` 解释；非法时间格式返回 422 `common.invalid_request`。
   - `search` 去除首尾空白后不超过 100 字符；空白视为未提供；仅匹配 `targetId` 与 `operatorId`（规范小写 UUID 精确匹配），不做动作名 / IP / JSON 摘要搜索；与精确 `targetId` 同时传入时取交集，不静默丢弃任一条件。
   - `action` / `targetType` 取值限定在 `@leosa/shared/admin` 导出的 `ADMIN_AUDIT_ACTIONS` / `ADMIN_AUDIT_TARGET_TYPES`；未知值返回 422，不静默忽略。
5. 详情展示 `before` / `after` 时按 JSON 原样只读展示，不解析为可执行内容、不生成 HTML；密钥摘要沿用写入时 `[redacted]` 占位符，接口不尝试还原或解密。
6. 操作者显示为 `operatorId` 对应的 `username`；用户不存在时显示 `未知用户（ID）`，不得回退 email 或其他账号字段。
7. 页面交互遵循管理后台现有骨架：搜索防抖 300ms、列表与详情请求携带 `AbortSignal`、手动刷新请求单飞、首次加载骨架 / 空态 / 错误态 / 刷新失败保留旧数据并用共享 `AdminAlert` 提示重试。
8. 页面不包含原生 `title` 属性；操作者、目标 ID 等被截断的信息由详情提供完整值，列表不额外挂载 Tooltip；详情抽屉以打开记录 ID 作为 `key` 重挂载，切换记录即更换查询键，关闭时在 `onCloseAutoFocus` 中阻止默认焦点并将焦点恢复到本次打开详情的触发按钮；亮 / 暗主题与 1280px / 窄屏下无页面级横向溢出。
9. 时间筛选使用单个 UTC 日期范围选择器（纯日期，无时间输入）：触发按钮显示范围摘要（起止同日显示单日），弹层为双月并排（窄屏堆叠）的日历范围选择及清空、确认操作，弹层高度限制在视口可用高度内，日历区域可滚动且操作栏保持可见；页面只允许选择完整起止日期，不支持单边范围；起止日期均按 UTC 日历日解释，查询时 `from` 取开始日期 `00:00:00.000` UTC，`to` 取结束日期次日 `00:00:00.000` UTC（半开区间下结束日期含当天）；日历日期按浏览器本地日历日投影，避免负 UTC 偏移时区下高亮偏移；页面级重置同时清空范围；服务端 `from` / `to` 各自可选及 `from > to` 返回 422 的契约不变。

## 技术影响

- 服务端：
  - `server/services/admin/audit-log-viewer.ts` 新增只读查询服务（列表与详情），复用 `DbTx`/Prisma 读路径；查询只投影列表所需字段，不读取整表 JSON 到列表响应。
  - `server/schemas/admin.ts` 新增审计查询 schema，复用共享分页、搜索长度与动作 / 目标类型枚举；时间解析统一在服务端完成。
  - `server/http/routes/admin.ts` 新增 `GET /api/admin/audit-logs` 与 `GET /api/admin/audit-logs/:id`，`requireAdmin` 与既有 admin 路由一致；注册顺序先静态后 `:id` 避免路由冲突。
  - 错误码 `common.invalid_request` 与 `admin.audit_log_not_found`（或复用现有 404 契约）用于非法参数与不存在记录；不新增与业务写入审计相关的动作。
- 前端：
  - 新增 `/admin/audit-logs` 路由页与 `AdminAuditLogsPage` 组件，导航加入「运营」组；`features/admin` 的 `api.ts` / `types.ts` / `index.ts` / `format.ts` 按最小契约同步。
  - 复用 `AdminListSearchField`、`AdminListPagination`、`useAdminPagination`、`AdminAlert`、`AdminDetailSheetPrimitives` 与现有 `components/ui`；不引入新 UI 库或第三方图标依赖。
  - i18n 在中英文 `admin.audit.*` 下新增文案；列表与详情日期时间统一 `YYYY-MM-DD HH:mm`（UTC），JSON 使用可滚动只读代码块；动作与目标类型在列表、筛选和详情按界面语言显示，详情次级文字保留原始机器码，提交给服务端的枚举值不变；时间筛选由单个纯日期范围选择器承载，日期按 `YYYY-MM-DD` 展示，结束日期含当天并在提交时转换为次日 `00:00` UTC 的排他 `to`；无时间输入与非法日期文本分支。
- 数据：不新增表、列、索引或迁移；不修改 `admin_audit_logs` 既有索引与写入事务。
- 测试：server 端补路由鉴权 / 参数校验 / 列表与详情查询测试；web 端补页面筛选、分页、抽屉、刷新失败保留旧数据、空态与非法参数展示测试。

## 异常与边界

- 审计表为空、筛选无结果时列表返回空数组并由页面展示空态；不伪造示例数据。
- `from > to` 返回 422 `common.invalid_request`，避免把配置错误伪装成空数据；页面日历只产生 `from <= to` 的日期范围，并在提交时将结束日期转换为次日 `00:00` UTC 的排他 `to`。
- `before` / `after` 为 `null` 或任意合法 JSON 时均可展示；JSON 解析失败按服务端原值字符串展示（若驱动层已解析为对象，则按对象序列化展示）。
- 操作者用户被删除 / 不存在时仅显示 ID 与「未知用户」，不中断列表返回。
- 精确筛选字段传空串按未提供处理；数组值、重复值、非字符串值均返回 422。
- 审计表 `created_at` 当前为无时区 `timestamp`；查询与原型展示统一按 UTC 解释。前端使用 UTC 格式化，避免把无时区值误当成浏览器本地时间；日历控件按浏览器本地日历日渲染，选中值从 UTC 年月日投影到同年月日，避免负 UTC 偏移时区下高亮前一天。
- 列表接口只返回摘要字段，详情接口返回 JSON 摘要；任何接口不得返回 `hashedPassword`、email、未脱敏密钥、连接串或 Token。
- 审计日志只读页面不提供删除、导出、实时刷新或跳转到业务对象（目标 ID 是否可点击待确认）。

## 验收标准

- `GET /api/admin/audit-logs` 未登录 401、非 admin 403；管理员可查询真实审计数据；数据库不可达时 5xx。
- 列表按 `createdAt DESC, id DESC` 排序；分页参数与共享契约一致；`action` / `targetType` / `from` / `to` / `search` 页面筛选生效，`targetId` 查询参数由服务端测试验证，非法参数返回 422 `common.invalid_request`。
- `GET /api/admin/audit-logs/:id` 返回单条完整只读摘要；不存在时 404 `admin.audit_log_not_found`；所有响应不含 email / 密码哈希 / 未脱敏密钥 / Token / 连接串，且带 `Cache-Control: no-store`。
- `/admin/audit-logs` 出现在运营组导航，面包屑为「运营 / 审计日志」；页面有搜索、筛选、分页、手动刷新、详情抽屉；加载 / 空 / 错误 / 刷新失败态完整；时间筛选为单个 UTC 纯日期范围选择器，支持双月日历范围选择、单日范围、结束日期含当天语义、弹层清空与页面重置。
- 浏览器预览走查真实审计数据：列表与详情显示真实 `username`、`action`、`targetType`、`targetId`、IP、时间与脱敏 JSON 摘要；`action` / `targetType` 按界面语言显示，详情可查看原始机器码；筛选与分页请求正确；刷新失败保留旧数据并可重试；关闭详情后焦点回到原触发按钮；亮 / 暗主题与 1280px / 窄屏无页面级横向溢出。
- 相关 server / web 测试、`typecheck`、`lint`、`check:spec-links` 通过；未新增数据库迁移。

## 待确认事项

1. 审计日志页面的目标用户与优先级：仅管理员排障用，还是合规审计用？若是合规用途，是否需要保留期限、导出与不可篡改能力（本原型均不包含）。
2. 时间显示口径：原型已按默认口径统一为 UTC；若运营需要改为浏览器本地时区，需确认后同步调整查询边界解释与页面文案。
3. 是否需要在列表中点击操作者 / 目标 ID 跳转到用户管理或对应资源页？本原型默认不跳转。
4. 是否需要增加 `admin.audit_log_not_found` 错误码，还是复用通用 404 契约；本原型按新增错误码实现。
5. ~~是否同步把 `admin-console.md` 的信息架构表加入审计日志入口；代码导航已实现，后台总览 Spec 待用户确认后同步。~~ 已于 2026-12-20 用户确认后同步完成。

## 当前状态

2026-12-19：用户要求「先做一个审计日志的原型」。按项目规则，新能力先起草 Spec，状态为「草稿」，草稿阶段仅调查范围与待确认事项。起草时已核实：`admin_audit_logs` 为无时区 `timestamp(3)`，有 `created_at` 与 `(target_type, target_id)` 索引，无外键与保留策略；审计动作与目标类型代码枚举当时位于 `server/services/admin/audit.ts`，当前无读取 API 或页面。服务端表结构与写入链为已验证事实；前端最小改动清单为初步影响评估，实现前需逐文件复核。该阶段尚未修改业务代码、未新增迁移。

2026-12-19（实现完成，待用户验收）：用户要求「按默认口径实现审计日志原型」。已按 Spec 默认口径确定：无时区 `created_at` 按 UTC 解释；审计动作 / 目标类型枚举下沉到 `@leosa/shared/admin`，`writeAdminAuditTx` 继续从共享契约重导出类型且写入逻辑不变；新增错误码 `admin.audit_log_not_found` 与中英文文案；服务端新增只读查询服务与 `GET /api/admin/audit-logs`、`GET /api/admin/audit-logs/:id`；前端新增 `/admin/audit-logs` 列表页、详情抽屉、导航、API 封装与 i18n。前端 `datetime-local` 输入先按 UTC 转换为带 `Z` 的 ISO 8601 再提交，避免界面值结构与接口契约不一致。

收到「删除输入框」反馈后，独立操作者 ID 输入框及 `operatorId` 查询参数已从前端页面、API 类型、服务端 schema / 路由 pickQuery / 查询服务与测试中移除；数字搜索仍由统一搜索框承担，服务端按 `targetId` 文本包含与操作者 ID 精确匹配处理。i18n 中不再保留该输入框的标签和占位文案。

收到「用日历控件」反馈后，原生 `datetime-local` 已替换为 shadcn `Calendar` + `Popover` 封装的只读 UTC 日期时间选择器：按钮使用 shadcn `Button`，日历支持中文本地化，弹层内可按 `YYYY-MM-DD HH:mm` 精确编辑，提交前统一转换为 ISO 8601 UTC。新增共享 UI `Calendar` 组件与 `react-day-picker` / `date-fns` 依赖；新增 `CalendarOutlined` 仅作为 `components/ui` 内部图标映射，业务层不直接依赖图标库。预览发现月份导航按钮点击不生效，根因是把 `Calendar` 的 `month` 受控为当前选值，导航状态被持续回写覆盖；已改为 `defaultMonth`，仅设置初始展示月份，导航由日历自身管理。

收到「改成多语言」反馈后，列表、筛选与详情中的 `action` / `targetType` 均按界面语言显示，详情次级文字保留原始机器码，提交给服务端的枚举值不变；中英文文案与页面测试已同步，英文界面由单元测试验证，中文界面由浏览器预览验证。收到「动作那一列不用 tooltip，目标 id 也不用」反馈后，移除了动作列 Tooltip，目标 ID 保持仅列表截断、详情显示完整值；完整机器码仍在详情保留。

2026-12-20 再次复审：① Hono `c.req.queries()` 只识别精确键，`?action[]=a` 会被白名单过滤静默忽略；已将 `pickQuery` 改为读取全部查询参数键，白名单外键、数组式参数与重复键统一返回 422，审计路由测试覆盖。② 共享严格 ISO 解析器对公元 0000–0099 年的 `Date.UTC` 映射与跨年偏移修正错误；已改为先 `setUTCFullYear` 再设置月日时间和偏移，补四位年份与闰年回归测试。③ 数字搜索把 `0000000001` 当成 ID `1`，且安全整数但超过 PostgreSQL `int4` 的值会生成不可能匹配；已限制为规范十进制且不超过 `int4` 上限，补真实库回归测试。④ 前端 UTC 输入解析存在相同的 0–99 年映射问题；已同步修复并补测试。⑤ 删除审计表头重复定义，日历按钮显示非法输入原文并以错误色提示。⑥ 修正本 Spec 中范围、规则 4/8、枚举权威、状态记录与提交事实的失真描述；`admin-console.md` 信息架构同步已由用户确认后完成。以上均属于复审修复，不做局部兼容补丁。

2026-12-20 再次复审最终检查：串行运行 `npm run typecheck`、`npm run lint`（9 条既有警告、0 错误）、server 定向测试 3 文件 / 101 用例（含共享 ISO 边界、路由数组式参数、真实库 `from > to` / 前导零 / `int4` 越界 / 动作筛选）、web 定向测试 2 文件 / 29 用例、`npm run check:spec-links` 与 `git diff --check` 均通过。浏览器复核 `?action[]=...` 与混合数组式参数均返回 422 且带 `no-store`；非法日期按钮显示原文与错误色提示；最后一行详情关闭后焦点回到原「查看」按钮。以下数字为此前阶段性记录，保留作历史。

2026-12-19/20 复审发现并修复以下确认问题：① admin 路由共享 `pickQuery` 原先使用 `c.req.query()`，重复参数如 `?action=user.disable&action=user.enable` 只会取第一个值，和本 Spec「异常与边界」中数组值、重复值均返回 422 的要求不一致。根因修复为继续按白名单读取参数、对重复键返回 `null`，并显式拒绝 `key[]` 数组式写法，避免筛选被静默丢弃；由概览、审计日志、用户、任务列表 / 摘要路由统一返回 422；同步补充审计、用户、任务三类重复参数回归测试。② 审计时间 ISO 校验此前依赖宽松 `Date.parse` 与重复解析，非法日期会被静默改写；已把严格 ISO 8601 解析下沉到 `@leosa/shared/admin`，schema 与查询服务共用同一解析器，非法 `YYYY-MM-DD`、`24:00` 等返回 422。③ 审计列表 / 详情成功响应缺少 `no-store`，已按设置接口口径补缓存禁止头。④ `search` 与精确 `targetId` 同时传入时原先静默丢弃搜索，已恢复为所有显式条件取交集。⑤ 前端日历选中态在负 UTC 偏移时区会偏移一天，已按本地日历日投影 UTC 年月日；非法日期文本现在显示就地错误提示；结束时间占位文案明确不含该时刻；UTCPicker 的 OK 按钮使用 `common.confirm` 本地化。⑥ 删除 `CalendarDayButton` 无调用方的公共导出。⑦ 浏览器走查发现关闭详情后焦点未回到触发按钮；尝试保持 Sheet 挂载时，Radix 的焦点恢复并不指向行内「查看」按钮，点击行打开时也没有可绑定的 Trigger。最终保持调用方以 `key={detailId ?? "closed"}` 重挂载，并在页面内补焦点恢复测试，验证关闭抽屉后焦点回到原「查看」按钮、重新打开仍加载正确记录。⑧ 详情标题加载中不再显示裸 ID，改为与加载完成后一致的本地化「审计记录 #ID」。⑨ 删除前端 `AdminAuditLogListQuery.targetId` 未使用字段，页面筛选契约与 UI 对齐；服务端仍保留该精确查询参数并保留回归测试。以上均属于复审修复，不做局部兼容补丁。

2026-12-19（用户确认转为已实现）：验收标准中的鉴权、参数校验、排序/分页/筛选、详情 JSON 与 404、页面导航/状态、真实数据预览与检查命令均已核对；唯一未单独构造的失败注入是「数据库不可达时 5xx」，该路径沿用全部 admin 路由共用的 `requireAdmin` 与全局错误处理，未为本原型新增特殊分支。用户明确要求将本 Spec 状态改为「已实现」。

2026-12-22（用户确认交互调整）：用户反馈两个独立时间筛选控件改为 Range Picker 更好，并参考 shadcn `DatePickerWithRange` 示例确认采用纯日期范围选择：单个 `UtcDateRangePicker` 承载 UTC 日期范围，双月并排（窄屏堆叠）日历、无时间输入、仅完整起止日期；结束日期含当天并在提交时转换为次日 `00:00` UTC 的排他 `to`。已同步更新规则 9、技术影响、异常与边界与验收标准；API 契约与服务端校验不变。

2026-12-22 已实现修订验证：定向测试 `format.test.ts` 与 `AdminAuditLogsPage.test.tsx` 共 2 文件 / 30 用例通过，全量 web 测试 391 文件 / 4030 用例通过；`npm run typecheck`、`npm run lint`（9 条既有警告、0 错误）、`npm run check:spec-links` 与 `git diff --check` 通过。浏览器预览验证：桌面双月并排；选择 2026-12-10 单日请求携带 `from=2026-12-10T00:00:00.000Z&to=2026-12-11T00:00:00.000Z`；选择 10–15 日触发按钮摘要正确；弹层清空后恢复占位并禁用清空按钮、页面重置清除范围；375px 窄屏双月纵向堆叠、无页面级横向溢出，弹层受视口可用高度约束（日历区域可滚动、清空/确认栏保持可见）；1280px 无页面级横向溢出，明暗主题下界面与日历样式正常。未新增数据库迁移，未修改生产数据。

已验证事实：`npm run typecheck` 通过；`npm run lint` 通过（9 条既有警告，0 错误）；复审全部修复后 server 定向测试 2 文件 / 92 用例通过，web 定向测试 5 文件 / 86 用例通过（含模块边界与 UI 边界），其中新增重复参数、非法日期、`no-store`、交集筛选与非法日期 UI 反馈断言；月份导航修复后重跑 4 文件 / 67 用例通过；`npm run check:spec-links` 与 `git diff --check` 通过。浏览器预览走查真实数据：列表 17 条、审计记录 #38 详情含操作者 `@noxrea`、IP、UTC 时间与 `before/after` JSON；统一搜索输入 `26` 返回 2 条；新日期选择器可打开中文日历与 UTC 文本输入，输入 `2026-12-18 00:00` 后请求携带 `from=2026-12-18T00:00:00.000Z`；375px 窄屏无页面级横向溢出；明暗主题截图检查无异常。中文界面预览显示 `启用用户` / `禁用用户` / `用户` 等本地化标签，详情保留 `user.enable` / `user` 机器码；英文界面由单元测试验证为 `Disable user` / `User`。列表动作列不挂载 Tooltip，目标 ID 亦不挂载 Tooltip，完整值由详情展示。补做浏览器走查：审计列表与详情响应均带 `Cache-Control: no-store`；重复参数、非法 `2026-02-30` / `24:00` 日期返回 422；中文日历可前后翻月，选中 12 月 18 日后突出显示同日并发出 `to=2026-12-18T00:00:00.000Z`；非法日期输入显示就地提示且不提交；详情关闭后焦点恢复到原「查看」按钮。预览控制台中的旧 HMR `useEffect is not defined` / `operatorId is not defined` / `Tooltip is not defined` 报错来自之前被中止的中间版本，刷新后页面与请求未再出现这些错误。未新增数据库迁移，未修改生产数据，功能已随 `1ac9bd7d` 提交并推送至 `origin/main`；是否部署无法从仓库证明。`admin-console.md` 信息架构已于 2026-12-20 用户确认后同步加入审计日志入口。
