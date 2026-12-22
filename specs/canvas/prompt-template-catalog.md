# 画布提示词模板库与功能提示词管理（Prompt Template Catalog & Feature Prompts）

状态：已实现（2026-12-18 用户确认整体方案并指示开始实施；画布模板新模型、全局分组、显式投放入口、现有画布图标、功能提示词独立；已下线文本模板的 `preset-menu` 投放；已按用户确认方案扩展 `video` 产物类型与图片/视频预设菜单、图片/视频节点工具栏四项入口，并接入视频生成面板与视频节点工具栏；已按用户确认方案完成 D15 调整：自定义模板 ID 由服务端生成、产物类型与投放位置解耦、分组与组内排序仅在预设菜单投放时必填且可空；已按用户确认方案完成 D16 调整：节点工具栏快捷按钮仅图标、tooltip 动态读取目录条目的中英文名称；已按用户确认方案完成 D17 调整：移除节点工具栏单模板限制与保存替换，四项入口统一为普通多对多投放，同一工具栏可投放多个模板并各渲染一个仅图标快捷按钮，按目录顺序展示；已按用户确认方案完成 D18 调整：移除内置「扩写提示词」模板 `expand`，建库默认与既有库升级后均不再包含；已按用户反馈完成 D19 调整：编辑器校验错误改为字段级内联展示，保存失败时切回所需页签、滚动并聚焦首个无效字段，服务端错误移至底部提示区；已按用户要求完成 D20 根因修复：目录读取快照一致、排序列号统一整数上界、占位符单遍扫描覆盖畸形括号、取消全部菜单投放时草稿归一清除分组/排序，并清理死代码与死文案；已按用户「全部根因修复」要求完成 D21 复审问题根因修复：公开目录改为 `REPEATABLE READ` 事务内读取（Prisma `include` 实际拆多条 SQL）、编辑器保存固定使用挂载时的源模板 ID、前端分组排序 id 兜底统一码点比较，并同步修正过期注释与 Spec 表述；已按用户「全部根因修复」要求完成 D22 复审观察项根因修复：共享契约新增 `comparePromptCatalogGroups` 统一公开目录、管理目录与前端分组排序（管理目录不再依赖数据库排序规则）；`AdminAuditTargetType` 经复核为导出接口 `AdminAuditInput` 的公开字段类型，保留导出；已按用户确认完成 D23 调整：图片/视频生成面板预设入口与图片/视频节点工具栏「创作」入口在该入口投影后的菜单目录为空时不渲染（面板前置分隔符一并隐藏），目录刷新变空时关闭已打开浮层且恢复后不自动重开；已按用户确认完成 D24 调整：移除编辑器「组内排序」数字输入，入口预览的图片/视频预设菜单支持拖拽当前草稿条目组内/跨分组调整位置并提供上移/下移键盘按钮，保存接口以 `position`（0 起始插入索引）替代 `order`，服务端在 advisory lock 事务内按位置插入并稠密重排目标组 `sort_order` 为 `1..N`、为顺序变化的同组模板写 `prompt_template.reorder` 审计；已按用户确认完成 D25 调整：移除编辑器「引用方式」页签，侧栏仅保留「展示信息」「入口预览」两页签并将令牌按模板 ID 展开说明合并至正文脚注；已按用户确认完成 D26 调整：入口预览预设菜单改用 dnd-kit 实时拖拽排序（拖动中越过条目中线立即插入/换组并平滑让位、无落点条、Esc 取消还原），拖拽能力以 shadcn 风格通用排序基础层封装在 `components/ui`，工具栏预览保持只读；已按用户反馈完成 D27 调整：移除入口预览草稿条目的上移/下移按钮，仅保留拖拽调整位置；并已完成 D26 多列拖拽碰撞根因修复（先按浮层中心横向位置选定目标列，再在列内选最近条目，消除列间隙拖动触发 React「Maximum update depth exceeded」的循环更新），并完成实现代码审查清理（死代码、未使用导出/字段与过期注释，无新增行为变更）。实现已提交（46e32d81、1633a327），2026-12-19 用户确认验收，状态更新为「已实现」。）

## 目标

- 将画布提示词模板与功能提示词的运行时来源从 `server/resources/prompt-template.json` 迁移到 PostgreSQL，删除 JSON 运行时读取与文件依赖，不保留双读、回退或旧结构兼容。
- 保证任意环境（全新生产库与既有库升级）执行数据库迁移后即包含 5 个全局内置分组、11 个内置画布模板与 2 条内置功能提示词；内置分组与内置画布模板不可删除，功能提示词只可编辑正文。
- 画布模板采用明确的新模型：不可变 `id` 与 `outputType`（`image` / `text` / `video`）、双语名称/说明、`iconKey`、可选全局分组与组内排序（仅在投放到预设菜单入口时必填）、正文、`placements`。自定义模板 `id` 由服务端生成，管理员不填写；`outputType` 只决定画布使用形态与派生节点类型，不限制投放位置。模板出现位置只由显式投放入口决定，不存在 `systemRef` 或按模板 ID 硬编码的隐藏入口。
- 提供独立管理页 `/admin/prompt-templates`（画布模板 / 功能提示词两个页签）与对应管理接口，支持画布模板、全局分组与功能提示词正文的管理；管理员写操作纳入既有审计。
- 画布侧改为读库并按投放位置投影：图片/视频模板的预设菜单分别同时用于对应生成面板与对应节点工具栏「创作」菜单；图片/视频节点工具栏快捷按钮各自由对应工具栏入口驱动（可投放多个模板，每个模板一个仅图标按钮，按目录顺序渲染），不再是硬编码反推按钮；令牌 `@[preset:id]` 继续按模板 ID 展开，与投放位置无关。

## 范围

- 数据库：新增 `prompt_template_groups`、`prompt_templates`、`prompt_template_placements`、`feature_prompts` 表与同一迁移内的建表、约束、索引、内置保护触发器及全部内置数据播种；追加迁移清理既有文本模板的 `preset-menu` 投放；追加迁移扩展 `output_type` 允许 `video`，拆分为四项投放入口（旧投放按语义映射），并为内置 `reverse` 补种视频节点工具栏初始占用；追加迁移将 `group_id` / `sort_order` 改为可空并清理无预设菜单投放模板的分组与排序；追加迁移移除单模板入口条件唯一索引并更新表注释，四项入口统一为普通多对多投放；追加迁移移除内置「扩写提示词」模板 `expand`（临时停用内置保护触发器删除并恢复）。
- 服务端：
  - 新增提示词模板目录读取/序列化服务与功能提示词注册/读取模块，更新 `GET /api/canvas/prompt-templates`、`GET /api/canvas/prompt-template` 为读库。
  - 新增管理接口：画布模板列表/创建/更新/删除，分组创建/更新/删除，功能提示词列表/更新正文；兼容 D15 调整：自定义模板 ID 服务端生成、分组/排序条件校验、投放不按产物类型限制；兼容 D17 调整：`placements` 保存只作用于当前模板，不修改其它模板入口、不产生被替换模板审计，保存响应仅返回 `{ template }`。
  - 删除 `server/resources/prompt-template.json` 与 `server/http/routes/canvas.ts` 对 `loadJson` 的提示词读取；更新相关服务注释。
- 前端：
  - 画布运行时改为消费新目录契约：菜单只按 `placements` 入口过滤（不按 `outputType`），图片与视频节点工具栏快捷按钮分别由对应工具栏入口的全部已投放模板按目录顺序驱动（每个模板一个独立仅图标按钮），节点工具栏派生的节点类型按模板 `outputType` 选择，图标按 `iconKey` 解析；视频生成面板预设菜单与提交前令牌展开、视频节点工具栏快捷按钮与「创作」菜单、视频节点 `create-template` 派生一并接入。
  - 新增管理后台页面 `/admin/prompt-templates`（导航「配置」组，位于「系统设置」之后）、画布模板列表/筛选/编辑器、分组管理抽屉、功能提示词列表与正文编辑器、API 与中英文文案；产物类型、筛选、编辑器与入口预览支持 `video` 与四项投放；四项入口均为普通多对多勾选，无「单模板」标签、替换冲突提示或替换结果提示，快捷按钮预览展示该入口全部已投放模板的仅图标 mock；编辑器无模板 ID 输入，分组与排序仅在预设菜单投放时显示并必填，切换产物类型保留投放，列表/筛选支持未分组。原型交互见 `.claude/admin-console-prototype/`（仅作参考，不进入产品代码）。
- 测试与文档：更新服务端目录/路由/提示词测试与前端画布测试，新增迁移、管理服务、管理路由、管理页与导航测试；实现时同步修订受影响的既有 Spec。

## 非目标

- 不保留 `server/resources/prompt-template.json` 运行时读取、文件修改热更新或 JSON 容错回退；不迁移旧 JSON 中的 `kind`、`target`、分组 `target`、动态条目结构或任何旧字段；不保留 `systemRef` 以及原型迭代中出现过的 `image-generation-panel` / `text-generation-panel` / `image-node-toolbar-menu` 临时入口 ID。
- 不把提示词模板放进模型资源页 `/admin/resources`；模型配置与模型资源已迁至管理后台渠道与模型（PostgreSQL，见 [admin-channels-models.md](../platform/admin-channels-models.md)），原 `model-ui.json` 与 `provider-presets.json` 已删除。
- 首期不做模板/分组的启用与停用、版本历史、回滚、审批、A/B 测试、按用户自定义或按用户覆盖；不支持普通画布用户保存个人模板（所有模板均为管理员维护的全局目录）。
- 不提供投放入口的增删改；投放入口集合由代码固定为四项（图片预设菜单、图片节点工具栏、视频预设菜单、视频节点工具栏），不新增其它节点类型或入口。
- 不新增图标库、图标上传或自定义图标；模板图标只能从项目现有画布图标中选择。
- 不将功能提示词作为画布模板创建、删除、复制、转换或配置分组/入口/图标；功能提示词仅保留 `lighting`、`angle` 且只可编辑正文。
- 不改变令牌格式 `@[preset:id]`、图片生成面板既有预设替换语义、生成提交链路（视频面板接入提交前令牌展开除外）或模型参数。

## 术语与已验证事实

- 迁移前的原目录文件 `server/resources/prompt-template.json`（已随实现删除）共 5 个分组、14 个条目：
  - 分组：`view`（多视图 / Multi-View，column 1，order 1）、`storyboard`（分镜 / Storyboard，column 1，order 2）、`light`（光影 / Lighting，column 2，order 3）、`timeline`（画面推演 / Frame Prediction，column 2，order 4）、`prompt`（提示词 / Prompt，column 1，order 5）。
  - 12 个预设（`kind: "preset"`）：10 个 `target: "image"`（`characterFaceThreeView`、`characterThreeView`、`characterFourView`、`productThreeView`、`cinematicLightCorrection`、`nineGridScene`、`storyboard25`、`storyboard4`、`forward3s`、`back5s`）与 2 个 `target: "text"`（`reverse`、`expand`；其中 `expand` 已由 D18 移除，最终内置模板为 11 个）。
  - 2 个动态模板（`kind: "dynamic"`、`target: "image"`，无分组与展示文案）：`lighting`（占位符 `direction`、`elevation`、`color`、`strength`）、`angle`（占位符 `viewpoint`、`pitch`、`distance`、`note`）。
- 现有服务端路由 [server/http/routes/canvas.ts](../../server/http/routes/canvas.ts)：
  - `GET /api/canvas/prompt-templates` 经 `authenticateRequest` 鉴权，经 `loadJson("prompt-template.json")` 读取并筛选 `kind === "preset"`，按条目 `order` 返回 `{ groups, entries }`；分组只保留含预设的分组；条目字段为 `id / kind / target / group / label / description / order / template`。
  - `GET /api/canvas/prompt-template?type=...` 经 `authenticateRequest` 鉴权；缺 `type` 返回 400 `canvas.missing_type_param`，条目不存在返回 404 `canvas.template_not_found`；仅 `type === "lighting"` 调用 `renderLightingTemplate`、`type === "angle"` 调用 `renderAngleTemplate`，其余条目返回原模板。
- `loadJson`（[server/services/json-loader.ts](../../server/services/json-loader.ts)）按文件 mtime 缓存；部署入口 `docker-entrypoint.sh` 以 `cp -rn` 将 `server/resources/` 播种到 `/data/resources`。
- 前端画布现状：
  - [web/src/features/canvas/panels/ImageGenerationPanel.tsx](../../web/src/features/canvas/panels/ImageGenerationPanel.tsx) 与 [web/src/features/canvas/nodes/NodeToolbar.tsx](../../web/src/features/canvas/nodes/NodeToolbar.tsx) 的「创作」菜单都使用 `usePromptTemplateCatalog("image")` 并渲染同一个 [PresetMenuContent.tsx](../../web/src/features/canvas/shared/PresetMenuContent.tsx)，二者本质上是同一份图片预设面板；[TextGenerationPanel.tsx](../../web/src/features/canvas/panels/TextGenerationPanel.tsx) 使用 `usePromptTemplateCatalog("text")` 渲染同一组件。
  - `NodeToolbar.tsx` 图片节点操作区存在硬编码反推按钮 `dispatchNodeAction(nodeId, "create-template", { templateId: "reverse" })`，直接使用 `ImageToPromptIcon`；该按钮不受目录配置控制。
  - [prompt-presets.ts](../../web/src/features/canvas/shared/prompt-presets.ts) 的 `presetIcons` 仅按 10 个图片模板 ID 映射图标，`presetIconOf` 兜底 `Wand2`；迁移前 `reverse` 与 `expand` 均走该兜底（`expand` 已由 D18 移除）。令牌格式 `@[preset:<id>]`；`expandPresetTokens` 提交前重新拉取目录，缺失/停用/空模板抛错拒绝提交。`ImageNode.handleApplyTemplate` 按条目 `target` 选择派生节点类型。
  - 10 个图片预设对应图标与 `ImageToPromptIcon`（反推按钮）位于 `web/src/components/ui/icons/canvas`；`Wand2`（现有兜底）由 `AppIcon` 现有导出提供；图标统一经 `AppIcon` 导出使用。
- `lighting` 与 `angle` 当前由画布编辑面板按参数调用，服务端经 `renderLightingTemplate` / `renderAngleTemplate`（[server/services/canvas/lighting-prompt.ts](../../server/services/canvas/lighting-prompt.ts)、[angle-prompt.ts](../../server/services/canvas/angle-prompt.ts)）将参数转换为摄影语言并填入占位符；它们无分组、无展示元数据、不进入预设目录、不使用 `@[preset:id]` 令牌。
- 管理后台审计与鉴权：[admin-console.md](../platform/admin-console.md) 规则 1「访问控制」定义 `/api/admin/*` 的 admin 鉴权；规则 8「审计」定义 `admin_audit_logs` 与同事务审计；`writeAdminAuditTx` 位于 `server/services/admin/audit.ts`，当前动作枚举与 `targetType` 不含提示词模板、分组或功能提示词。
- 迁移由部署侧 `prisma migrate deploy` 在应用启动前执行，当前项目为单一方言 PostgreSQL；现有媒体配方通过启动时 seed 播种，不适用于「建库即有」的内置目录。
- 原型 `.claude/admin-console-prototype/` 已完成最终方案走查：12 条画布模板、2 条功能提示词、12 个现有图标、两个投放入口、快捷按钮（原型阶段为单模板替换，已由 D17 改为多模板投放）、新建/复制、分组管理与功能提示词占位符校验；原型中的 `expand` 模板已由 D18 从建库默认数据移除，现为 11 条内置画布模板。
- 已验证相关 Spec 现状：`specs/platform/admin-console.md` 的「范围·后续版本」「现状盘点」仍把 `prompt-template.json` 归入模型资源；`canvas-character-four-view-preset.md` 仍以 `server/resources/prompt-template.json` 为数据源。

## 业务规则

### 1. 数据模型、迁移播种与内置保护

- 新增表结构（Prisma 字段 camelCase、`@map` snake_case，表名 `@@map`）：
  - `prompt_template_groups`：`id`（文本主键，稳定 slug 或服务端生成 ID，不可变）、`label_zh`、`label_en`（非空）、`column`（整数 ≥ 1，菜单列号）、`sort_order`（整数 ≥ 1，列内顺序）、`is_builtin`（布尔，默认 `false`）、`created_at`、`updated_at`。分组是全局分组，不含 `target` 或任何产物类型、入口绑定。
  - `prompt_templates`：`id`（文本主键，不可变；内置模板为迁移播种的稳定 slug，自定义模板为服务端生成 `tpl_<22 位 base64url>` 随机串）、`output_type`（`image` | `text` | `video`，创建后不可变）、`group_id`（可空，外键引用 `prompt_template_groups.id`，`ON DELETE RESTRICT`）、`label_zh` / `label_en` / `description_zh` / `description_en`（非空）、`icon_key`（非空文本）、`sort_order`（可空整数，非空时 ≥ 1，组内排序）、`template`（非空文本）、`is_builtin`（布尔，默认 `false`）、`created_at`、`updated_at`。
  - `prompt_template_placements`：`template_id`（外键引用 `prompt_templates.id`，`ON DELETE CASCADE`）、`surface`（`image-preset-menu` | `image-node-toolbar` | `video-preset-menu` | `video-node-toolbar`）；主键 `(template_id, surface)`。同一模板在同一入口最多一条记录；四项入口均为普通多对多投放，同一入口可被任意多个模板同时投放，不存在单模板唯一约束或条件唯一索引。
  - `feature_prompts`：`id`（文本主键，固定为 `lighting` / `angle`）、`template`（非空文本）、`created_at`、`updated_at`。功能提示词的名称、说明、调用入口与占位符契约由代码注册表定义（规则 4），数据库只持久化当前正文。
- 数据库约束：`output_type`、`surface` 使用 `CHECK` 限制取值；分组 `column` / `sort_order` 与模板 `sort_order` 使用 `CHECK (>= 1)`；`prompt_templates_group_order_pair_check` 要求模板 `group_id` 与 `sort_order` 同时为空或同时非空；模板正文与功能提示词正文使用去空白后非空的 `CHECK`。
- 创建表与内置播种在同一个 Prisma 迁移中完成；迁移直接写入全部内置数据并全部标记 `is_builtin = true`，不依赖应用启动、`prisma db seed` 或环境变量。全新库迁移后、应用启动前数据即存在；既有库升级执行该迁移时同样写入。`server/resources/prompt-template.json` 随实现删除，迁移 SQL 成为内置数据唯一事实源。
- 内置分组（5 个）：

| id | 中文名 | 英文名 | column | order |
| --- | --- | --- | --- | --- |
| `view` | 多视图 | Multi-View | 1 | 1 |
| `storyboard` | 分镜 | Storyboard | 1 | 2 |
| `light` | 光影 | Lighting | 2 | 3 |
| `timeline` | 画面推演 | Frame Prediction | 2 | 4 |
| `prompt` | 提示词 | Prompt | 1 | 5 |

- 内置画布模板（11 个）：双语 `label` / `description` 与 `template` 正文逐字保留现有 `server/resources/prompt-template.json` 对应条目的当前内容；`characterFourView` 正文以 [canvas-character-four-view-preset.md](canvas-character-four-view-preset.md) 规则 1「四视图定义」为准；原内置 `expand` 已由 D18 移除。新增字段按下表播种（表头 `order` 对应数据库 `sort_order`、接口 `order`）：

| id | outputType | group | order | iconKey | placements（迁移后） |
| --- | --- | --- | --- | --- | --- |
| `characterFaceThreeView` | `image` | `view` | 1 | `character-face` | `["image-preset-menu"]` |
| `characterThreeView` | `image` | `view` | 2 | `character-three-view` | `["image-preset-menu"]` |
| `characterFourView` | `image` | `view` | 3 | `character-four-view` | `["image-preset-menu"]` |
| `productThreeView` | `image` | `view` | 4 | `product-three-view` | `["image-preset-menu"]` |
| `cinematicLightCorrection` | `image` | `light` | 5 | `light-correction` | `["image-preset-menu"]` |
| `nineGridScene` | `image` | `storyboard` | 6 | `nine-grid` | `["image-preset-menu"]` |
| `storyboard25` | `image` | `storyboard` | 7 | `storyboard-25` | `["image-preset-menu"]` |
| `storyboard4` | `image` | `storyboard` | 8 | `storyboard-4` | `["image-preset-menu"]` |
| `forward3s` | `image` | `timeline` | 9 | `predict-forward` | `["image-preset-menu"]` |
| `back5s` | `image` | `timeline` | 10 | `predict-back` | `["image-preset-menu"]` |
| `reverse` | `text` | —（null） | —（null） | `reverse-prompt` | `["image-node-toolbar", "video-node-toolbar"]` |

- 迁移链与最终投放：
  - 初始迁移 `20261217191511_prompt-template-catalog` 按原型数据播种 13 条投放（含内置 `expand` 及其 `preset-menu` 投放；历史事实，不修改已应用迁移）。
  - 追加迁移 `20261218090000_retire_text_preset_menu` 清理所有 `output_type = 'text'` 模板的 `preset-menu` 投放（包含内置 `reverse` / `expand` 及既有库中的自定义文本模板）。
  - 追加迁移 `20261218100000_video_prompt_surfaces` 扩展 `output_type` CHECK 允许 `video`；将既有 `preset-menu` 映射为 `image-preset-menu`、`image-node-toolbar-quick` 映射为 `image-node-toolbar`；为内置 `reverse` 补种 `video-node-toolbar` 初始占用；重建四项 `surface` CHECK 与 `prompt_template_placements_single_surface_key` 条件唯一索引（两个节点工具栏各自唯一）。
  - 追加迁移 `20261218110000_optional_prompt_template_group` 将 `group_id`、`sort_order` 改为可空；将当前没有任何预设菜单入口（`image-preset-menu` / `video-preset-menu`）投放的模板（内置 `reverse`、`expand` 及既有库中仅工具栏/未投放的自定义模板）的 `group_id` 与 `sort_order` 清空；新增 `prompt_templates_group_order_pair_check`（两者同时为空或同时非空），更新列/表注释；既有 `sort_order >= 1` 对非空值继续生效。
  - 追加迁移 `20261218120000_multi_template_toolbars` 删除条件唯一索引 `prompt_template_placements_single_surface_key`，并更新 `prompt_template_placements` 表注释为四项入口普通多对多投放；不修改已应用的既有迁移文件。
  - 追加迁移 `20261218130000_remove_expand_prompt_template` 清理内置「扩写提示词」模板：在事务内临时 `DISABLE TRIGGER "prompt_templates_guard_trigger"`，仅删除 `id = 'expand' AND is_builtin = true` 的行（其 `placements` 由外键级联清理），随后立即 `ENABLE TRIGGER` 恢复内置保护；不修改已应用的初始迁移。全新库与既有库执行全部迁移后均不再包含 `expand` 模板。
  - 最终为 11 个内置模板、12 条投放：10 个图片模板各一条 `image-preset-menu`，`reverse` 同时占用 `image-node-toolbar` 与 `video-node-toolbar`；`reverse` 的 `group_id` / `sort_order` 均为空（不占用 `prompt` 分组引用），无内置 `video` 模板，无 `expand` 模板。不可修改已应用的初始迁移，后续调整均以追加迁移完成。

- 内置功能提示词（2 条）：`lighting`、`angle`，正文按规则 4 播种。
- 内置保护（应用层 + 数据库触发器双重保障）：
  - 内置画布模板不可删除：管理接口返回 409 `admin.prompt_template_builtin_protected`，管理端不提供可执行删除；`BEFORE DELETE` 触发器对 `OLD.is_builtin = true` 抛错。
  - 内置分组不可删除：管理接口返回 409 `admin.prompt_template_group_builtin_protected`，管理端不提供可执行删除；`BEFORE DELETE` 触发器拒绝。
  - `BEFORE UPDATE` 触发器禁止修改任何分组/模板行的 `id` 与 `is_builtin`、禁止修改任何模板行的 `output_type`；功能提示词触发器禁止修改 `id` 与删除任意行。触发器不得阻止允许的业务字段更新。
  - 新建自定义模板与自定义分组一律由服务端设置 `is_builtin = false`，忽略请求体中的同名字段。
- 可编辑范围：
  - 内置分组允许编辑双语名称、`column`、`sort_order`；不可删除、不可改 `id` / `isBuiltin`。
  - 内置画布模板允许编辑双语名称/说明、`iconKey`、按规则条件选择/清空的所属分组与组内位置、正文与 `placements`；不可删除、不可改 `id` / `outputType` / `isBuiltin`。
  - 自定义画布模板可创建、编辑全部可编辑字段、删除；自定义分组可创建、编辑，且仅在无任何画布模板引用时删除。
- 分组/排序语义：`group` 与组内位置只在模板投放到至少一个预设菜单入口（`image-preset-menu` / `video-preset-menu`）时有意义；此时写入必须同时提供 `group`（引用存在的分组）与 `position`（组内插入位置，0 起始非负整数；超出目标组现有模板数量时按追加到末尾处理）。服务端在同一事务内按位置把模板插入该分组的有序模板列表，并将该分组全部模板的 `sort_order` 稠密重排为 `1..N`（组内排序值 = 位置 + 1）；无任何预设菜单投放（仅节点工具栏或完全未投放）时 `group` 与 `position` 必须为 `null`，存储的 `group_id` / `sort_order` 为 `null`。投放到预设菜单要求至少选择一个分组（不要求特定分组或产物类型）；取消全部预设菜单投放后分组与排序置空。
- 分组删除：仅允许删除自定义分组，且引用它的画布模板数量必须为 0（新规则下只有投放到预设菜单的模板会引用分组，仅工具栏/未投放模板 `group_id` 为空、不占用分组引用）；存在引用返回 409 `admin.prompt_template_group_in_use`，不级联删除或自动迁移模板；数据库外键 `ON DELETE RESTRICT` 兜底并发场景。删除空自定义分组不影响任何模板 ID 或令牌。
- 模板删除：仅允许删除自定义模板；删除同时级联清理其 `placements`，不保留墓碑；该模板从所有入口撤下，不影响其它模板的投放；若某工具栏入口因此不再有模板，对应快捷按钮全部消失。画布中引用被删除模板 ID 的 `@[preset:id]` 在下次展开时按缺失拒绝提交（沿用现有 `expandPresetTokens` 行为）。
- 分组排序允许相同整数值，展示与接口按 `id` 稳定兜底（`id` 按码点升序比较，不依赖数据库或区域排序规则）；模板组内排序经管理接口写入时由服务端稠密重排为 `1..N`（历史/直接写入的相同或离散值仍按 `order ASC, id ASC` 兜底）；未分组模板排在所有分组之后并按 `id` 升序。新建自定义分组由服务端生成全局唯一且不可变的 `id`（不要求管理员填写，不提供重复 ID 分支）；新建/复制自定义模板的 `id` 由服务端生成 `tpl_<128-bit 随机 base64url>`（不可变、URL 安全，管理员不填写），内置模板保留迁移播种的稳定 ID；创建接口忽略调用方传入的 `id`。
- `lighting`、`angle` 是功能提示词固定 ID，与画布模板 ID 空间分离；画布模板 ID 不再接收管理员输入或进行保留字/格式/重复校验，`GET /api/canvas/prompt-template?type=` 先解析功能提示词再按画布模板 ID 查询。

### 2. 投放位置与入口行为

- 投放入口集合由代码固定（共享契约 `shared/prompt-catalog.ts` 的 `PROMPT_SURFACE_IDS`，服务端校验、管理端展示与画布投影共用），不存表、不提供管理接口：

| surface | 界面标题 / 列表短标签 | 产物类型限制 | 行为 |
| --- | --- | --- | --- |
| `image-preset-menu` | 图片预设菜单 / 图片预设菜单 | 无（任意 outputType） | 已投放到该入口的模板同时出现在图片生成面板预设菜单与图片节点工具栏「创作」菜单（同一份图片菜单目录、同一个 `PresetMenuContent`，不可分开配置）；面板选中后写入/替换令牌，节点工具栏「创作」菜单选中后按模板 `outputType` 派生节点 |
| `image-node-toolbar` | 图片节点工具栏 / 图片节点工具栏 | 无（任意 outputType） | 图片节点工具栏上的独立快捷按钮集合：入口可投放任意多个模板，每个模板渲染一个仅图标快捷按钮（按目录顺序排列，悬停显示该模板名称）；点击后从来源节点按模板 `outputType` 派生新节点（`image` → 图片节点，`text` → 文本节点，`video` → 视频节点）并写入 `@[preset:<id>]` 令牌 |
| `video-preset-menu` | 视频预设菜单 / 视频预设菜单 | 无（任意 outputType） | 已投放到该入口的模板同时出现在视频生成面板预设菜单与视频节点工具栏「创作」菜单（同一份视频菜单目录、同一个 `PresetMenuContent`，不可分开配置）；面板选中后写入/替换令牌，节点工具栏「创作」菜单选中后按模板 `outputType` 派生节点 |
| `video-node-toolbar` | 视频节点工具栏 / 视频节点工具栏 | 无（任意 outputType） | 视频节点工具栏上的独立快捷按钮集合：入口可投放任意多个模板，每个模板渲染一个仅图标快捷按钮（按目录顺序排列，悬停显示该模板名称）；点击后从来源节点按模板 `outputType` 派生新节点（`video` → 视频节点，`text` → 文本节点，`image` → 图片节点）并写入 `@[preset:<id>]` 令牌 |

- 产物的 `outputType` 与投放位置解耦：`image-preset-menu` 与 `video-preset-menu` 分别覆盖图片/视频生成面板与对应节点工具栏「创作」菜单，二者仍是独立入口（投放到哪个菜单只由 `placements` 决定，图片与视频菜单不因 `outputType` 自动混入）；但任意 `outputType` 的模板都可投放到四个入口中的任意组合（例如视频模板投放到图片预设菜单、文本模板投放到视频节点工具栏）。预设菜单投影只按 `placements` 过滤，不按 `outputType` 过滤；文本节点生成面板不显示预设菜单，即使有文本模板投放到预设菜单也不会在文本面板出现。文本模板仍保留在目录中并支持 `@[preset:id]` 令牌按 ID 展开。服务端不再校验入口与 `outputType` 的兼容性。
- 模板的 `placements` 是入口 ID 集合：可同时勾选多个入口（任意组合，如文本模板同时占用两个节点工具栏、图片模板同时投放到图片与视频预设菜单），也可全部不勾选（仅在后台模板库中保留，不进入任何菜单或按钮，但仍可被既有令牌按 ID 展开）。保存时只校验入口为四项已知 ID 并去重规范化，允许为空；不存在 `accepts` 字段或类型兼容限制。
- 模板出现在哪里只由其 `placements` 决定：不存在 `systemRef`、系统引用标识或按固定模板 ID 写死的按钮。图片/视频节点工具栏快捷按钮必须从目录中当前投放到对应工具栏入口（`image-node-toolbar` / `video-node-toolbar`）的全部条目生成，按目录统一排序顺序（规则 5）依次渲染；对应入口没有任何模板时不渲染任何快捷按钮。
- 预设菜单入口可见性：图片/视频生成面板的预设入口与图片/视频节点工具栏「创作」入口仅在该入口投影后的菜单目录（`image-preset-menu` / `video-preset-menu`）至少有一个条目时渲染（共享判定 `hasPromptMenuEntries`）；无预设时不渲染触发器（生成面板连同其前置竖向分隔符一并隐藏），也不挂载空浮层；若菜单打开期间目录刷新使该入口变空，同步关闭浮层且预设恢复后不自动重开。工具栏快捷按钮与预设菜单入口各自按对应入口判定，互不影响。
- 多模板投放规则（四项入口统一，无单模板限制）：
  - 保存模板只替换当前模板自身的 `placements` 集合：写入勾选的入口、移除未勾选的入口；不读取或修改其它模板的投放，不触发替换逻辑、不返回 `displacedTemplates`、不为其它模板写审计。同一入口可被任意多个模板同时投放；同一模板可同时投放多个入口（任意组合）。
  - 取消勾选并保存或删除模板时，只撤下当前模板在这些入口的投放；同一入口的其它模板与其它入口的投放均不受影响。若某工具栏入口的所有模板均被撤下，下次画布获取目录后该入口不渲染快捷按钮；取消全部预设菜单投放时当前模板的分组与排序清空（不再占用分组引用）。
- 撤销投放不删除模板，也不影响画布已有令牌；令牌展开与投放无关（规则 5）。`reverse` 初始同时占用图片节点工具栏与视频节点工具栏只是播种数据（任意 `outputType` 模板均可投放到工具栏），管理员可继续向任一工具栏添投任意模板（不限制 `outputType`）而不影响 `reverse` 或其它模板的投放。

### 3. 图标库与解析

- 模板图标只使用项目现有画布图标；`iconKey` 是稳定语义键，固定映射到现有图标组件（统一放在 `web/src/components/ui` 的图标出口，管理端与画布端共用，不在各自 feature 中重复维护）：

| iconKey | 现有图标组件 | 管理端选择器名称 |
| --- | --- | --- |
| `character-face` | `CharacterFaceThreeViewIcon` | 面部三视图 |
| `character-three-view` | `CharacterThreeViewIcon` | 角色三视图 |
| `character-four-view` | `CharacterFourViewIcon` | 角色四视图 |
| `product-three-view` | `ProductThreeViewIcon` | 产品三视图 |
| `nine-grid` | `NineGridIcon` | 多机位九宫格 |
| `storyboard-25` | `Storyboard25Icon` | 25宫格分镜 |
| `storyboard-4` | `Storyboard4Icon` | 四宫格分镜 |
| `light-correction` | `LightCorrectionIcon` | 光影校正 |
| `predict-forward` | `Forward3sIcon` | 推演 3S 后 |
| `predict-back` | `Back5sIcon` | 推演 5S 前 |
| `reverse-prompt` | `ImageToPromptIcon` | 反推提示词 |
| `wand` | `Wand2` | 魔法棒 |

- 不新增图标库、不手绘新图标、不接入第三方通用图标集。`reverse` 初始使用 `reverse-prompt`（即现有 `ImageToPromptIcon`）；`wand` 保留为可选图标与未知/为空 `iconKey` 的渲染回退（原内置 `expand` 已由 D18 移除）。
- 模板卡片、预设菜单、快捷按钮、令牌 chip、管理端表格/图标选择器/入口预览全部按 `iconKey` 解析，不允许再按模板 `id` 维护图标映射（移除现有 `presetIcons` 的 ID→组件映射及 `presetIconOf(id)` 语义）。
- 管理端保存时 `iconKey` 必须属于上表 12 个键，缺失或未知返回 422 `common.invalid_request`；管理端图标选择器展示单组 12 个现有图标及名称。

### 4. 功能提示词（`lighting` / `angle`）

- 功能提示词与画布模板完全分离：不进入 `prompt_templates`、分组、`placements`、图标、预设菜单或 `GET /api/canvas/prompt-templates`，也不使用 `@[preset:id]` 令牌。
- 固定条目与契约（名称、说明、调用入口、必需占位符定义在服务端代码注册表中；数据库 `feature_prompts` 只保存 `template` 正文）：

| id | 中文名 / 英文名 | 调用入口 | 必需占位符 | 说明 |
| --- | --- | --- | --- | --- |
| `lighting` | 光影重建 / Lighting | 画布「打光」面板 | `direction`、`elevation`、`color`、`strength` | 按光线方位、仰角、颜色与强度生成提示词 |
| `angle` | 多角度重拍 / Multi-Angle | 画布「多角度」编辑器 | `viewpoint`、`pitch`、`distance`、`note` | 按机位方位、俯仰、景别与补全说明生成提示词 |

- 只能编辑正文：不可新建、复制、删除、修改 ID、改名称/说明/调用入口/占位符集合，也不提供分组、图标、投放位置配置。
- 占位符语法为 `{{name}}`（`name` 匹配 `[A-Za-z0-9_]+`）。保存（前后端均校验）必须满足：正文去除首尾空白后非空；正文中的占位符集合与上表必需集合完全一致——不得缺失任一必需占位符，也不得包含未声明占位符；同一占位符出现多次允许；除精确 `{{name}}` 外的任何花括号片段（三花括号、多余/孤立括号、非法字符、未闭合等）均视为畸形占位符片段，阻止保存并展示畸形片段。校验失败阻止保存并展示缺失/未声明/畸形占位符；服务端返回 422 `common.invalid_request`。
- `GET /api/canvas/prompt-template?type=lighting|angle` 从 `feature_prompts` 读取当前正文并经 `renderLightingTemplate` / `renderAngleTemplate` 插值，不保留代码内或 JSON 模板回退；数据库行缺失时记录错误并返回 5xx。保存后下一次请求即读到新正文并生效。
- 管理端「功能提示词」页签仅提供正文编辑、占位符契约展示、点击插入占位符与实时缺失/完整提示；不提供新建、删除、分组、投放或图标入口。占位符存在态按解析出的合法占位符集合判定；保存按钮在正文为空或占位符校验未通过时禁用。

### 5. 公开画布读取接口与前端运行时

- `GET /api/canvas/prompt-templates`：
  - 沿用 `authenticateRequest` 鉴权，未登录 401；从数据库读取。
  - 返回全部画布模板（无论 `placements` 是否为空或投放到哪个入口），以便未投放模板的既有 `@[preset:id]` 令牌仍可展开；不返回功能提示词。
  - 响应形状为：
    ```text
    {
      groups: [{ id, label: { zh, en }, column, order }],
      entries: [{
        id, outputType, group, label: { zh, en }, description: { zh, en },
        order, template, iconKey, placements
      }]
    }
    ```
    `group` 与 `order` 可空：仅投放到预设菜单的条目有值，仅工具栏/未投放模板为 `null`。`groups` 只包含有至少一个画布模板的分组（仅工具栏/未投放模板不归属分组，故 `prompt` 等无菜单条目的分组不出现）；不返回 `isBuiltin`、`createdAt`、`updatedAt`、`templateCount` 等管理字段，不保留 `kind`、`target`。
  - 排序确定：分组按 `column ASC, sort_order ASC, id ASC`（`id` 按码点升序，应用层使用共享 `comparePromptCatalogGroups` 比较，不依赖数据库排序规则）；已分组条目按所属分组的同一顺序、再按条目 `sort_order ASC, id ASC`；未分组条目排在所有分组之后，按 `id ASC`。单次请求在 `REPEATABLE READ` 事务内读取全部模板及其分组、投放关联（Prisma 的 `include` 会拆成多条 SQL，事务保证同一快照）并派生分组与排序，避免并发写入时关联与主表跨快照产生不一致。
- `GET /api/canvas/prompt-template?type=...`：
  - 沿用鉴权；缺 `type` 返回 400 `canvas.missing_type_param`。
  - `type` 为 `lighting` / `angle` 时从 `feature_prompts` 读正文并插值；其余按 `prompt_templates.id` 返回原正文 `{ type, template }`，不受该模板是否投放影响；不存在返回 404 `canvas.template_not_found`。
- 不引入服务端进程内缓存：管理保存后其他实例下一请求即读到新值；读取数据库失败返回 5xx 并记录日志，不返回空目录或回退文件。
- 前端目录查询与投影（[prompt-presets.ts](../../web/src/features/canvas/shared/prompt-presets.ts) 及调用方）：
  - Query 缓存仍保存接口返回的完整目录（沿用现有 `gcTime: Infinity` 与 `staleTime`）；选择器按用途投影，不能把未投放模板误当菜单项。
  - 不提供管理端保存后的跨页面/跨标签页实时推送或缓存主动失效：画布菜单等目录界面在页面刷新、缓存过期后重新挂载或窗口重新获得焦点时后台重拉更新；已插入的 `@[preset:<id>]` 令牌在提交时由 `expandPresetTokens` 直连最新目录展开，`lighting` / `angle` 在调用时直连最新正文，均不依赖菜单缓存。
  - 菜单投影：`projectPromptMenu(catalog, surface)` 只按指定预设菜单入口过滤 `placements.includes(surface) && entry.group !== null && catalog.groups 中存在该分组`，不按 `outputType` 过滤（任意产物类型的模板投放到该入口即出现，如文本/视频模板可出现在图片预设菜单）；引用不存在分组的异常条目不进入菜单；`groups` 只保留仍有条目的分组。图片生成面板与图片节点工具栏「创作」菜单共用同一份图片菜单投影与同一个 `PresetMenuContent`；视频生成面板与视频节点工具栏「创作」菜单共用同一份视频菜单投影与同一个 `PresetMenuContent`；文本节点生成面板不渲染预设菜单，也不订阅目录。`PresetMenuContent` 按分组 `column` / `order` 分列，条目图标按 `iconKey` 解析。
  - 快捷按钮投影：按工具栏入口分别选择——`selectQuickToolbarTemplates(catalog, surface)` 返回完整目录中所有 `placements.includes(surface)` 的模板数组，保持目录顺序（不按 `outputType` 过滤，不重新排序；任意类型模板均可投放到任一工具栏，初始均为 `[reverse]`）。`useToolbarQuickTemplates(surface)` 使用固定模块级选择器，分别驱动图片节点工具栏与视频节点工具栏的快捷按钮集合：每个模板渲染一个独立按钮，仅显示模板图标（`size="icon"`，不渲染文字标签），无障碍名称与悬停提示均取该目录条目当前语言的中英文名称（随管理端修改与语言切换更新，不使用硬编码文案）；点击以模板 ID 派发 `create-template`。对应入口无模板时返回空数组、不渲染任何快捷按钮；存在多个模板时按数组顺序渲染多个按钮。删除图片节点工具栏中硬编码的反推按钮与固定图标分支，并移除视频节点工具栏原有占位反推按钮。
  - 派生节点（`create-template` 处理）：节点工具栏快捷按钮与「创作」菜单点击后，按模板 `outputType` 通过 `promptNodeFactoryForType` 派生对应节点（`image` → 图片节点、`text` → 文本节点、`video` → 视频节点），不限制来源节点类型，也不限制模板投放到哪个工具栏入口；未知模板 ID 忽略不派生。派生统一走 `spawnPromptDerivedNode`，继续写入 `@[preset:<id>]` 令牌与本地化名称并标记画布已修改。
  - 视频生成面板预设菜单：工具栏提供视频预设入口，消费视频预设菜单投影（只按 `video-preset-menu` 过滤，不按 `outputType` 限制）。点击预设时，节点尚无视频媒体则向提示词写入/替换 `@[preset:<id>]` 令牌；节点已有视频媒体则从原视频派生新的视频节点并写入令牌与本地化名称；提交生成前调用 `expandPresetTokens` 展开提示词中的预设令牌（模板缺失或正文为空时展示错误并拒绝提交，与图片生成面板一致）。
  - 令牌展开：`expandPresetTokens` 使用完整目录按 ID 查找模板并展开，与 `placements` 无关；模板不存在、正文为空时继续拒绝提交。令牌格式 `@[preset:<id>]`、替换与插入逻辑保持不变。
  - 移除旧模型字段与 ID 硬编码，同步更新所有调用方与类型（无兼容层）。

### 6. 管理后台页面

- 路由 `/admin/prompt-templates`，导航归属「配置」组（位于「系统设置」之后），面包屑「配置 / 提示词模板」；独立于模型资源页。页面包含「画布模板」「功能提示词」两个页签（带条目数量），沿用管理后台现有 shadcn neutral 组件、设计 token、亮暗主题与 `.scrollbar-ui` 滚动约定；1280px 与窄屏无页面级横向溢出。
- 「画布模板」页签：
  - 工具栏：搜索（名称、英文名、ID、说明、正文、入口名称/行为关键词）、分组筛选（全部 / 未分组 / 各全局分组）、产物类型筛选（全部 / 图片 / 文本 / 视频）、投放入口筛选（全部入口 / 图片预设菜单 / 图片节点工具栏 / 视频预设菜单 / 视频节点工具栏 / 未投放）、重置与计数；右侧「管理分组」「新建模板」。无结果提供重置筛选。
  - 表格列：展开、模板（图标、中文名、ID · 英文名）、产物（图片 / 文本 / 视频徽章）、分组（已分组的「分组名 + 第 N 列 / 顺序」；未分组显示「未分组」与「无需分组与排序」）、投放入口（chips「图片预设菜单」「图片节点工具栏」「视频预设菜单」「视频节点工具栏」或「未投放」）、标识（内置 / 自定义）、操作（编辑 / 新建副本 / 删除；内置模板删除禁用）。行展开显示模板正文、字符/行数与 `@[preset:<id>]` 令牌；不展示「系统引用」列或徽标。
  - 加载骨架、空库、筛选无结果、加载失败重试状态与其他管理页一致；空模板库时「新建模板」仍可用。
- 画布模板编辑器（抽屉）：
  - 元信息区：产物类型（图片 / 文本 / 视频；新建可选，编辑只读并提示「决定画布中的使用形态与派生节点类型，创建后不可修改」）；不提供模板 ID 输入（新建/副本的 ID 由保存后服务端生成；编辑态不提供 ID 输入，仅在主区令牌处展示已有 ID）。仅当勾选了至少一个预设菜单入口时显示所属分组（全部全局分组，不按产物类型过滤；新建/切换分组时位置默认追加到该组末尾）；组内位置不使用数字输入框，改由入口预览拖放调整（原「组内排序」`NumberInput` 移除）。无任何预设菜单投放时隐藏分组并提示「未选择预设菜单投放：无需分组与排序（仅工具栏/未投放模板不占用分组）。」。取消全部预设菜单投放时草稿立即清空分组与位置（与写入契约一致，勾选后再取消不产生未保存改动）。
  - 投放位置区：全部四项入口卡片（图片预设菜单、图片节点工具栏、视频预设菜单、视频节点工具栏）对所有产物类型均可勾选，均为普通多选投放，不存在兼容性限制、无「单模板」标签、无替换冲突提示；切换产物类型只更新 `outputType`，不移除或改动已选投放；首次勾选预设菜单时自动补齐首个可用分组并追加到该组末尾。图片/视频预设菜单分别说明其同时覆盖对应生成面板与对应节点工具栏「创作」菜单；图片/视频节点工具栏卡片说明可投放多个模板，每个模板在节点工具栏显示为一个独立仅图标快捷按钮（按目录顺序排列）；底部说明全部不勾选时仅保留在模板库，取消勾选某入口只撤下当前模板在该入口的投放、不影响其它模板。
  - 主区：模板正文文本域，实时统计字符数/行数，显示当前令牌 `@[preset:<id>]`（编辑已有模板显示实际令牌；新建/副本显示「保存后自动生成」）；正文区脚注说明提交前按令牌展开为当前正文，且令牌按模板 ID 解析、撤下入口不影响画布中已有令牌。侧栏两页签：
    - 展示信息：单组 12 个现有画布图标选择器、中英文名称与说明。
    - 入口预览：固定实时预览全部四项入口，不按 `outputType` 过滤；未勾选入口显示「未投放」；图片预设菜单与视频预设菜单分别按当前草稿加入并只显示已投放到对应菜单且已分组的模板（任意产物类型，按列/分组/顺序，使用共享 `comparePromptCatalogTemplates` 排序），未分组条目跳过；当前草稿按草稿分组与组内位置插入对应分组的有序列表（两个预设菜单共用同一分组与位置）。预设菜单预览支持直接拖拽高亮的当前草稿条目：使用 dnd-kit 实时排序，多列布局下先按浮层中心横向位置确定目标列（列范围取同列候选条目横向包围盒；位于列内距离为 0，位于列间按到列边界的最小水平距离选列，距离相等取列号较小列以保持确定），再仅在目标列内按条目中心距离选择最近条目，拖动中越过条目中线立即插入到对应位置（组内调整），进入其它已显示分组范围即实时切换分组与位置；拖动条目浮起跟随指针，其它条目平滑让位，不显示独立落点条；落点位置按目标分组完整有序列表换算，兼容仅投放到另一预设菜单的组内模板；同一草稿同时投放到两个预设菜单时两处预览实时同步；`Esc` 取消拖动并还原拖动前的分组与位置；当前草稿条目不提供上移/下移按钮，仅通过拖拽调整；拖动结果只修改当前草稿（分组 + 0 起始位置），保存前不改变其它模板。工具栏预览保持只读，其快捷按钮顺序随目录顺序（含草稿位置）自动变化；仅工具栏模板不参与拖拽。快捷按钮预览展示该入口全部已投放模板（已有模板 + 当前草稿，按目录顺序）的仅图标快捷按钮 mock，悬停提示显示对应模板名称（草稿按当前编辑名称），并说明按模板产物类型派生的节点类型（图片/文本/视频）；不存在替换冲突提示。
    - 侧栏不提供「引用方式」独立页签：原只读页签内容与主区令牌、投放位置卡片、展示信息提示、入口预览及分组管理重复；令牌按 ID 展开且与投放无关的说明合并到正文区脚注。
  - 保存：前端即时校验并按字段在对应控件旁展示内联错误（`role="alert"` 并通过 `aria-invalid` / `aria-describedby` 与控件关联），修正后对应错误清除；保存校验失败时按表单顺序自动切回所需页签（展示信息字段切回「展示信息」，组内位置异常切回「入口预览」）、滚动并聚焦首个无效字段；后端为最终边界，服务端/保存失败错误固定显示在滚动区下方、底部操作栏上方，修改字段时清除；存在未保存修改时关闭需二次确认；保存后刷新列表并统一提示已保存模板名称（无替换结果提示）。表单校验与保存失败不关闭编辑器。
  - 新建默认：无 ID；`outputType: "image"`、`iconKey: "wand"`、`builtin: false`；有分组时默认首个分组、位置追加到该组末尾、`placements: ["image-preset-menu"]`，无任何分组时默认无分组/空位置、`placements: []`（仍可勾选仅工具栏或保持未投放）。新建副本：无 ID、名称追加中文「（副本）」/ 英文 ` Copy`、`builtin: false`、若源模板有分组则保留分组并追加到同组末尾，源模板未分组时分组/位置为空，复制其余字段与投放位置；副本说明提示保存后自动生成新模板 ID。
- 分组管理（同一页签工具栏入口打开抽屉）：
  - 列出全部分组（内置与自定义），按 `column ASC, order ASC, id ASC` 排序（`id` 按码点升序，服务端在应用层按共享 `comparePromptCatalogGroups` 排序，不依赖数据库排序规则）；卡片显示中英文名称、分组 ID、内置/自定义标识、第 N 列、列内顺序、模板数量（仅统计投放到预设菜单并引用该分组的模板）、组内模板涉及入口 chips。
  - 新建分组不填写 ID（由服务端生成），表单为中文名、英文名、所在列（1–2147483647 的整数）、列内顺序（1–2147483647 的整数）；编辑表单字段相同并展示只读 ID；分组不绑定产物类型或入口。
  - 内置分组可编辑但删除禁用（原因「内置分组不可删除」）；自定义分组在模板数量为 0 时可删除（需二次确认），仍有模板时删除禁用并提示「分组内仍有投放到预设菜单的模板，迁移这些模板后才可删除分组」。仅工具栏/未投放模板不占用分组引用、不阻止删除分组。保存/删除后刷新分组、模板列表筛选、编辑器分组选项与入口预览。
  - 空自定义分组只在管理端出现；公开目录只返回至少含一个画布模板的分组，菜单只展示其中有模板投放到当前入口的分组。
- 「功能提示词」页签：
  - 顶部说明「由画布功能按固定参数调用」，不提供新建按钮（显示「系统固定」标识）。表格列：展开、功能提示词（图标/中文名/ID · 英文名）、调用入口、占位符 chips、正文（字符数/行数）、标识（系统固定）、操作（编辑正文）。行展开显示完整正文并高亮 `{{占位符}}`。
  - 正文编辑器：展示固定说明与占位符契约；每个必需占位符可点击插入到光标位置，并实时标记存在/缺失（按解析出的合法占位符集合判定）；文本域实时统计字符/行数/占位符数量并显示契约校验结果（缺失、未声明或畸形占位符错误、完整提示）；保存按钮在正文为空或占位符校验未通过时禁用，服务端校验失败显示错误且不关闭；保存成功刷新列表并提示。

### 7. 管理接口、校验与审计

- 全部 `/api/admin/*` 接口使用 admin 鉴权（[admin-console.md](../platform/admin-console.md) 规则 1「访问控制」），未登录 401、非 admin 403。
- 画布模板接口：
  - `GET /api/admin/prompt-templates`：返回 `{ groups, templates }`。分组含 `id / label / column / order / isBuiltin / templateCount / updatedAt`；模板含 `id / outputType / group / label / description / order / template / iconKey / placements / isBuiltin / updatedAt`（`group` 与 `order` 可空）。排序同公开目录（已分组在前、未分组按 `id` 排在最后），`templateCount` 由同一批模板按分组派生（统计引用该分组的画布模板，仅预设菜单投放模板会引用分组）。分组与模板在同一 `REPEATABLE READ` 只读事务快照内读取，保证计数与列表一致。
  - `POST /api/admin/prompt-templates`：创建自定义模板（`isBuiltin = false` 由服务端设置，`id` 由服务端生成 `tpl_<128-bit 随机 base64url>` 且不可变）；请求体含 `outputType / group / label / description / iconKey / position / placements / template`（不接收 `id`，未知字段被剥离并忽略）；`position` 为组内插入位置（0 起始索引），服务端在事务内插入并按位置重排该组 `sort_order` 为 `1..N`；成功返回 `{ template }`（含存储后的 `order` = 位置 + 1）。
  - `PUT /api/admin/prompt-templates/:id`：以完整可编辑字段更新模板，返回 `{ template }`；不存在返回 404 `admin.prompt_template_not_found`；请求体仅接受可编辑字段（`group / label / description / iconKey / position / placements / template`），`id`、`outputType`、`isBuiltin` 不是可写字段，提交也不会改变库中值；`position` 语义与创建一致（插入目标分组有序列表并稠密重排该组 `sort_order`；跨分组移动时旧分组其它模板顺序不变）。
  - `DELETE /api/admin/prompt-templates/:id`：仅删除自定义模板；不存在 404；内置返回 409 `admin.prompt_template_builtin_protected`。
  - 投放保存只作用于当前模板：写入或删除当前模板自身的 `placements` 记录，不查询、不修改其它模板的投放，不返回 `displacedTemplates`；四项入口均为普通多对多关系，无单模板替换或唯一索引冲突重试。组内位置写入会同步重排目标分组内模板的 `sort_order`（不改动其它模板的投放与其它字段），并为顺序发生变化的同组模板追加 `prompt_template.reorder` 审计。
- 分组接口：
  - `POST /api/admin/prompt-template-groups`：创建自定义分组，请求体 `{ label, column, order }`；服务端生成唯一 `id` 并设置 `isBuiltin = false`，返回 `{ group }`。
  - `PUT /api/admin/prompt-template-groups/:id`：更新 `{ label, column, order }`，返回 `{ group }`；不存在返回 404 `admin.prompt_template_group_not_found`；不可修改 `id`、`isBuiltin`。
  - `DELETE /api/admin/prompt-template-groups/:id`：不存在 404；内置返回 409 `admin.prompt_template_group_builtin_protected`；仍有引用该分组的画布模板（即预设菜单投放模板）返回 409 `admin.prompt_template_group_in_use`；仅工具栏/未投放模板 `group_id` 为空，不阻止删除；成功仅删除无引用自定义分组。
- 功能提示词接口：
  - `GET /api/admin/prompt-feature-prompts`：返回 `{ prompts }`，按代码注册表顺序合并数据库正文；每项含 `id / name / description / consumer / required / template / updatedAt`。
  - `PUT /api/admin/prompt-feature-prompts/:id`：请求体仅接受 `{ template }`；不存在返回 404 `admin.prompt_feature_prompt_not_found`；校验失败 422 `common.invalid_request`；成功返回 `{ prompt }`。不提供 POST/DELETE 路由。
- 字段校验（服务端 zod 为最终边界；字段校验失败统一 422 `common.invalid_request`）：
  - 画布模板 ID 不由调用方提供：创建时服务端生成并返回，忽略请求体中的 `id`；不再校验 ID 格式、保留字或重复 ID，不保留 `admin.prompt_template_duplicate_id` 错误码。
  - `outputType` 仅 `image` / `text` / `video`（仅创建时设置，更新不可改）；双语名称与说明均非空（保存时去除首尾空白）；`iconKey` 必须属于规则 3 的 12 项；`template` 去空白后非空（保留原文换行与空白）；`placements` 为去重规范化后的已知入口集合（`image-preset-menu` / `image-node-toolbar` / `video-preset-menu` / `video-node-toolbar`，允许为空），不校验入口与 `outputType` 兼容性；旧入口 ID `preset-menu`、`image-node-toolbar-quick` 不再被接受。
  - 分组/位置条件校验：当 `placements` 包含任一预设菜单入口（`image-preset-menu` / `video-preset-menu`）时，`group` 必须非空且引用存在的分组，`position` 必须为 0–2147483647 的非负整数（0 起始插入索引；超出目标组当前模板数量时按追加到末尾处理），缺失任一项返回 422 `common.invalid_request`；当没有任何预设菜单入口（仅节点工具栏或未投放）时，`group` 与 `position` 必须均为 `null`，任一非空返回 422 `common.invalid_request`；不落库、不写审计。数据库 `prompt_templates_group_order_pair_check` 兜底 `group_id` / `sort_order` 成对非空/为空约束。
  - 分组双语名称非空；`column`、`order` 均为 1–2147483647 的整数（前后端共用共享契约 `PROMPT_CATALOG_ORDER_MAX`，与 PostgreSQL INTEGER 列容量一致，超界在校验层返回 422 而非写库溢出 500）。
  - 功能提示词正文非空、占位符集合与规则 4 契约完全一致。
  - 不限制模板正文语言；内置模板初始正文保持现有英文内容。
- 错误码登记到 `server/core/errors/codes.ts` 并补中英文文案：`admin.prompt_template_not_found`、`admin.prompt_template_builtin_protected`、`admin.prompt_template_group_not_found`、`admin.prompt_template_group_builtin_protected`、`admin.prompt_template_group_in_use`、`admin.prompt_feature_prompt_not_found`。
- 写操作与审计（`writeAdminAuditTx`，与业务写入同一事务，审计失败业务回滚）：
  - 画布模板：`prompt_template.create` / `prompt_template.update` / `prompt_template.delete`，`targetType = "prompt_template"`，`targetId` 为模板 ID（创建时为服务端生成的 `tpl_` ID），`before` / `after` 为模板完整字段快照（含 `placements`，无预设菜单投放时 `group` / `order` 为 null）。
  - 组内重排：`prompt_template.reorder`，`targetType = "prompt_template"`，`targetId` 为顺序因同组插入/移动而变化的其它模板 ID，`before` / `after` 为模板完整字段快照（仅 `order` 变化）；顺序未变化的同组模板不写审计。
  - 分组：`prompt_template_group.create` / `prompt_template_group.update` / `prompt_template_group.delete`，`targetType = "prompt_template_group"`，`targetId` 为分组 ID，快照为分组完整字段。
  - 功能提示词：`prompt_feature_prompt.update`，`targetType = "prompt_feature_prompt"`，`targetId` 为功能提示词 ID，`before` / `after` 为 `{ id, template }`。
  - 保存模板的投放变化只记录当前模板本身的一条 `prompt_template.create` / `prompt_template.update` 审计；组内位置写入导致同组其它模板 `sort_order` 变化时，按受影响模板逐条追加 `prompt_template.reorder` 审计，不产生其它模板的投放审计。
  - 快照不含密钥字段（本域无密钥）。
- 并发：同一条模板/分组并发更新首期不做乐观锁，后写覆盖先写，每次成功写入记录审计；目录结构写操作（模板与分组创建/更新/删除）继续在事务级 advisory lock 内串行化，保证分组存在性/引用计数校验、位置插入与稠密重排的一致性（避免并发删除空分组与新增/引用分组产生 500，也保证并发重排基于同一最新组内列表），不再用于单模板占用切换。

### 8. 运行时文件与部署清理

- 删除 `server/resources/prompt-template.json`；`server/http/routes/canvas.ts` 不再导入或调用 `loadJson` 读取提示词；当时保留的模型资源文件 `model-ui.json`、`provider-presets.json` 已随阶段 B 迁至数据库管理后台并删除（[admin-channels-models.md](../platform/admin-channels-models.md) 规则 18「旧体系下线与切换」），`server/resources/` 已不存在。
- 更新提及 `prompt-template.json` 的注释（`server/services/canvas/lighting-prompt.ts`、`angle-prompt.ts`、`web/src/features/canvas/shared/prompt-presets.ts` 等），改为说明模板来自数据库；不保留过时路径。
- 模型资源页不展示提示词模板；`docker-entrypoint.sh` 的资源播种逻辑保持不变，仅因文件删除不再复制提示词模板；已部署数据卷中的旧 `prompt-template.json` 不再被代码读取，不做兼容或清理脚本。
- 迁移 SQL 是内置数据唯一事实源；全新环境与既有环境必须在 `prisma migrate deploy` 成功后启动应用，迁移失败不得启动。

## 技术影响

- 数据库与迁移：
  - `prisma/schema.prisma` 新增 `PromptTemplateGroup`、`PromptTemplate`、`PromptTemplatePlacement`、`FeaturePrompt` 模型（映射上述四表）。
  - 新增迁移：建表、CHECK 约束、外键、内置保护触发器、播种 5 个内置分组 + 初版 12 个内置画布模板 + 对应 placements + 2 条功能提示词正文（初版曾创建单模板条件唯一索引，由后续追加迁移移除）；追加迁移 `20261218090000_retire_text_preset_menu` 清理数据库中既有文本模板的 `preset-menu` 投放；再追加迁移 `20261218100000_video_prompt_surfaces`：扩展 `output_type` CHECK 允许 `video`，将现有投放 `preset-menu` → `image-preset-menu`、`image-node-toolbar-quick` → `image-node-toolbar`，为内置 `reverse`（`text`）补种 `video-node-toolbar` 占用（保留其 `image-node-toolbar` 占用），重建四项 `surface` CHECK 与覆盖两个工具栏的条件唯一索引，并更新列注释；再追加迁移 `20261218110000_optional_prompt_template_group`：`group_id` / `sort_order` 改可空，清空无预设菜单投放模板的分组与排序，新增成对 check (`prompt_templates_group_order_pair_check`)，更新列注释；再追加迁移 `20261218120000_multi_template_toolbars`：删除 `prompt_template_placements_single_surface_key` 并更新表注释；再追加迁移 `20261218130000_remove_expand_prompt_template`：临时停用内置保护触发器删除内置 `expand` 并恢复触发器。D24 的组内稠密重排复用现有 `prompt_templates.sort_order` 整数列，不新增数据库迁移。
- 服务端：
  - 新增画布目录读取服务（公开目录与单条查询、排序、序列化）与功能提示词注册模块（固定元数据/占位符契约 + 读取数据库正文）；`canvas.ts` 两个提示词接口改异步读库并移除提示词相关的 `loadJson` 导入。公开目录在 `REPEATABLE READ` 事务内读取并派生分组与排序；管理目录在 `REPEATABLE READ` 事务内读取分组与模板并派生 `templateCount`；共享 `analyzePromptPlaceholders` 单遍扫描精确识别 `{{name}}` 并把其余花括号片段计入畸形。
  - 新增 `server/services/admin/prompt-templates.ts`（模板/分组/功能提示词的管理列表、校验、事务写入与审计；D17 后移除单模板替换逻辑，保存响应仅 `{ template }`；D24 后模板写入按 `group` + `position` 插入并在事务内稠密重排目标组 `sort_order`、为顺序变化的同组模板写 `prompt_template.reorder` 审计）及对应 schema；`admin.ts` 注册模板 4 个、分组 3 个、功能提示词 2 个接口。自定义模板 ID 由 `randomBytes(16).toString("base64url")` 生成；schema 对 `group` / `position` 做可空与预设菜单投放条件 superRefine，服务层 `assertGroupPositionConsistency` 再次校验。
  - `server/services/admin/audit.ts` 扩展 `AdminAuditAction` 与 `targetType`；`server/core/errors/codes.ts`、中英文错误文案与响应 ctx 补充新错误码（不包含 `admin.prompt_template_duplicate_id`）；功能提示词更新复用 `renderLightingTemplate` / `renderAngleTemplate` 的参数语义不变。
- 前端画布：
  - `web/src/components/ui` 图标出口提供 `iconKey` → 现有图标组件的共享映射（含 `wand` 回退），类型与解析函数供画布和管理端复用；不新增图标文件。
  - `prompt-presets.ts` 更新目录类型（`outputType`、nullable `group` / `order`、`iconKey`、`placements`，移除 `kind` / `target`）与选择器：`projectPromptMenu(catalog, surface: PromptMenuSurface)` 只按入口过滤（不按 `outputType`）、要求 `group !== null`，`usePromptTemplateCatalog(surface)` 仅接受预设菜单入口；按 `surface` 的快捷条目数组选择（`selectQuickToolbarTemplates` / `useToolbarQuickTemplates`，D17 前为单模板 `selectQuickToolbarTemplate` / `useToolbarQuickTemplate`）、完整目录令牌展开；`PresetMenuContent` 改用 `iconKey`；`ImageGenerationPanel`、`VideoGenerationPanel`（新增预设菜单 + 提交前令牌展开）、`TextGenerationPanel`、`NodeToolbar`、`ImageNode`、`use-video-node-actions.ts`（视频节点工具栏快捷派生）及 `use-generation-panel-state.ts`（独立 `presetMenuOpen`）同步更新；`NodeToolbar` 硬编码反推按钮与视频节点占位反推按钮删除，D17 后按数组渲染多个 `QuickTemplateButton`；`derived-node.ts` 新增 `promptNodeFactoryForType(outputType)` 并导出，统一供图片/视频节点工具栏按模板产物类型派生节点。
  - `canvas-api.ts` 及使用 `PromptTemplateResult` 的调用方同步类型；`reference.ts` 等注释更新。
- 前端管理后台：
  - 新增 `web/src/app/(admin)/admin/prompt-templates/page.tsx`、`web/src/features/admin/components/AdminPromptTemplatesPage.tsx`（页签、表格、筛选含未分组、模板编辑器、分组管理抽屉、功能提示词编辑器、删除/未保存确认、预览与图标选择器）及管理端 API/类型/导航入口（配置组，系统设置之后）与 `zh-CN.json` / `en-US.json` 文案；`prompt-templates-meta.ts` 提供 `hasMenuPlacement`、`sortPromptTemplates`（复用共享 `comparePromptCatalogTemplates`）与条件校验/转换，D17 后移除 `singleSurfaceOccupant` 与 `AdminPromptTemplateDisplaced`；编辑器移除 ID 输入与组内排序数字输入，按菜单投放条件显示分组，四项入口均为普通多选，入口预览按目录顺序渲染全部已投放模板的仅图标 mock；D24 后草稿记录 `group` + `position`，预设菜单预览支持拖拽当前草稿条目调整位置，D25 后移除「引用方式」页签并将令牌展开说明合并至正文脚注；D26 后在 `web/src/components/ui/sortable.tsx` 新增 shadcn 风格通用排序基础层封装 dnd-kit（`@dnd-kit/core` / `@dnd-kit/sortable` / `@dnd-kit/utilities`），编辑器移除原生 HTML5 拖拽与落点条，改为拖动中实时插入/换组、平滑让位与 `DragOverlay` 浮起，工具栏预览保持只读；D27 后移除上移/下移按钮，拖拽碰撞判定先按浮层中心横向位置选定目标列（列间隙按到列边界最近距离、等距归较小列号），再在目标列内按条目距离选择最近条目。
- 测试：
  - 迁移测试：全新库与既有库升级后的完整内置数据（11 个内置模板，不含 `expand`，内置保护触发器在移除迁移后仍生效）、`is_builtin`、placements（含旧入口映射与 `reverse` 双工具栏占用、无预设菜单投放模板分组/排序清空）、无分组 `target`/模板 `kind` 列、`video` 产物 CHECK 接受、可选分组迁移后 `group_id`/`sort_order` 可空且成对约束生效、D17 迁移后不存在单模板条件唯一索引且同一工具栏入口允许多个模板并存、同一模板同入口重复记录仍受主键约束；触发器拒绝删除/篡改内置行与功能提示词。
  - 服务端测试：公开目录字段/排序（未分组排最后按 id）/包含未投放模板、单条接口读库与插值、管理接口鉴权/校验/错误码/内置保护/分组引用保护（仅工具栏模板不占分组引用仍可删组）/服务端生成 `tpl_` ID 且忽略调用方 id/分组与位置条件 422（菜单缺失或非菜单带值）/按位置插入与组内稠密重排（含跨分组移动、位置越界追加、同组顺序变化写 `prompt_template.reorder` 审计、未变化不写）/产物类型不限制投放/四项入口多模板共存且保存不修改其它模板投放、不写其它模板投放审计/保存响应仅含 `template`/审计同事务回滚/并发保存均保留、功能提示词占位符校验。
  - 前端测试：目录投影（按 surface 过滤、不按 `outputType` 限制、未分组与仅工具栏不进入菜单、按 surface 返回全部快捷模板并保持目录顺序、令牌展开与投放无关）、图标 `iconKey` 解析与回退、图片/视频节点工具栏动态多快捷按钮（仅图标 + 悬停显示模板名称 + 多模板顺序）与无模板隐藏、点击按模板 `outputType` 派生任意对应节点（图片/文本/视频）、图片/视频面板同目录与视频面板令牌展开、管理页两页签交互、无 ID 输入与条件分组/位置校验、未分组筛选与展示、四项入口对任意产物类型可用且切换产物类型保留投放、无单模板标签/替换提示、预览全部四项入口与全部快捷按钮 mock、入口预览拖放调整草稿位置、列间隙防振荡及跨分组同步、两页签侧栏无「引用方式」页签、管理页两页签交互与导航。
- 既有 Spec 同步修订（实现时执行，实现前不改写其已实现事实）：
  - [admin-console.md](../platform/admin-console.md)：模型资源页移除提示词模板（范围、现状盘点、信息架构表、后续版本）；配置组导航加入「提示词模板」；规则 8「审计」补充本 Spec 审计动作与目标类型。
  - [canvas-character-four-view-preset.md](canvas-character-four-view-preset.md)：数据源由 `server/resources/prompt-template.json` 更新为数据库迁移播种，字段表述按本 Spec 新模型同步；规则 1「四视图定义」仍为正文权威。
- 文档：`specs/README.md` 索引描述同步更新（已完成）。

## 异常与边界

- 内置保护是应用层与数据库触发器双重保障：即使通过 Prisma 或直接 SQL 执行 `DELETE`、改 `is_builtin`、改 `id` / `output_type` 也必须失败；触发器不阻止允许的编辑。功能提示词行缺失或数据库不可用返回 5xx 并记录日志，不回退 JSON。
- 全新环境执行迁移后数据立即可查；迁移内播种或触发器创建失败整体回滚，不存在「表存在但内置数据缺失」的中间状态。
- 删除自定义模板后既有令牌拒绝提交；删除空自定义分组不影响任何模板与令牌；删除有引用分组返回 409 且不级联；仅工具栏/未投放模板 `group_id` 为空，不阻止删除分组。
- 分组为全局分组：任意 `outputType` 的模板可归入任意分组，且只要投放到预设菜单就必须有分组与排序；`image-preset-menu` 与 `video-preset-menu` 分别只为已投放到对应入口且已分组的条目生成分组与列（不按 `outputType` 过滤），因此未投放到该菜单的分组/条目不在该菜单出现，仅含工具栏/未投放模板的 `prompt` 分组不进入公开目录；文本节点生成面板不显示预设菜单。
- 分组/排序边界：有任一预设菜单投放时 `group`、`position` 必填且 `group` 必须存在（缺失/不存在/位置非法 → 422）；无预设菜单投放时两者必须为 `null`（带值 → 422），服务端统一置空输出；数据库 check 保证 `group_id` / `sort_order` 成对；`position` 为 0 起始插入索引，超过目标组当前模板数量按末尾追加，写入后目标组 `sort_order` 稠密为 `1..N`；`position` 与分组 `column` / `order` 上限均为 2147483647（共享 `PROMPT_CATALOG_ORDER_MAX`），超界在前后端校验层拒绝（422 / 内联错误），`nextColumnOrder` 默认值不超过上界；迁移 `20261218110000_optional_prompt_template_group` 清理既有无菜单投放模板的分组与排序，之后仅工具栏/未投放模板不再占用分组引用。
- 模板 ID 边界：自定义模板 ID 由服务端生成 128-bit 随机 base64url（`tpl_` 前缀 22 字符，URL/令牌安全），客户端提交的 `id` 被忽略；创建后不可修改，编辑接口不接受 `id`；内置模板保留迁移播种稳定 ID；不再存在管理员填写 ID 的格式/保留字/重复校验或 409 分支。
- 未投放模板不进入任何菜单或快捷按钮，但仍通过公开目录返回，保证 `@[preset:id]` 可展开；仅工具栏模板同理不进入菜单/公开分组但保留在公开目录（`group`/`order` 为 null），并可通过工具栏派生节点；若模板正文为空（管理接口已禁止，但异常数据场景）仍按既有逻辑拒绝提交。
- 多模板工具栏入口：四项入口均为普通多对多投放，无单模板唯一索引或替换逻辑；同一入口任意多个模板可共存，同一模板可同时投放到多个入口；保存/删除一个模板只改变其自身投放，不影响其它模板。目录结构写入经 advisory lock 串行化以避免并发结构写冲突，取消勾选、删除模板或删除空分组等并发场景不得产生 500 或错误数据。
- 图标 `iconKey` 在管理保存时严格校验；若代码调整导致历史数据存在未知键，渲染时回退 `wand`，不使整份目录失败。
- 功能提示词占位符集合严格匹配：任何缺失、未声明或畸形占位符片段（如三花括号 `{{{name}}}`、尾随多余括号 `{{name}}}`、非法字符 `{{bad-name}}`、未闭合 `{{name`、孤立 `{`/`}`）都会在保存时被拒绝，避免插值后残留花括号或空字段；`angle` 的 `note` 仍允许插值为空字符串，但正文必须保留该占位符。
- 目录读取一致性：公开目录在 `REPEATABLE READ` 事务内读取并派生分组与排序；管理目录在 `REPEATABLE READ` 事务内读取分组与模板并由同一批模板派生 `templateCount`；两处分组与模板排序均由应用层按共享契约比较（`id` 码点兜底），不依赖数据库排序规则；引用不存在分组的异常条目在公开目录中不进入预设菜单。
- 公开目录数据量小，不引入分页；管理列表返回全部模板正文用于预览与编辑。模板与目录内容为管理员可见的非敏感数据，无脱敏需求。
- 旧数据卷中的 `prompt-template.json` 残留不会被读取，不需要清理脚本；仓库内该文件必须删除，避免误用。

## 验收标准

1. 全新数据库仅执行全部迁移（应用未启动）后：`prompt_template_groups` 有 5 行且全部 `is_builtin = true`、`column` / `sort_order` 与规则 1 表一致且无 `target` 列；`prompt_templates` 有 11 行且全部 `is_builtin = true`（不含已移除的 `expand`），`id / output_type / icon_key` 与规则 1 表一致，`group_id` / `sort_order` 可空且 10 个图片模板分组/排序有值、`reverse` 为空，双语名称/说明/正文与迁移前 JSON 逐条一致（`characterFourView` 满足 `canvas-character-four-view-preset.md` 规则 1）；`prompt_templates_group_order_pair_check` 拒绝仅一项有值；`prompt_template_placements` 共 12 条：10 个图片模板为 `image-preset-menu`，`reverse`（`text`）同时为 `image-node-toolbar` 与 `video-node-toolbar`，无 `expand` 行或投放；`output_type` CHECK 接受 `video`；`surface` CHECK 仅接受四个新入口，旧值 `preset-menu` / `image-node-toolbar-quick` 被拒绝；`prompt_template_placements_single_surface_key` 已被 D17 迁移删除，四项入口均可插入多个模板（同一模板同一入口重复仍受主键约束）；既有库依次应用清理、映射、可选分组、多模板与移除 `expand` 迁移后：文本模板的旧 `preset-menu` 投放被移除（含自定义文本模板），既有图片模板 `preset-menu` → `image-preset-menu`、`image-node-toolbar-quick` → `image-node-toolbar`，`reverse` 补种 `video-node-toolbar` 且保留 `image-node-toolbar`，无任何预设菜单投放的模板（含仅工具栏/未投放的自定义模板）`group_id` / `sort_order` 被清空，内置 `expand` 行被删除且其投放级联清理、触发器恢复启用，原业务数据其余不受影响；`feature_prompts` 有 `lighting`、`angle` 两行。
2. 管理接口删除内置模板返回 409 `admin.prompt_template_builtin_protected`，删除内置分组返回 409 `admin.prompt_template_group_builtin_protected`；直接 SQL 删除内置行、修改任意行的 `is_builtin` / `id` / 模板 `output_type`、删除功能提示词均失败；允许的字段更新不受触发器影响。
3. 仓库中不再存在 `server/resources/prompt-template.json`（模型资源文件 `model-ui.json`、`provider-presets.json` 亦已随 [admin-channels-models.md](../platform/admin-channels-models.md) 规则 18「旧体系下线与切换」删除）；`server/http/routes/canvas.ts` 不再通过 `loadJson` 读取提示词；不再存在 `systemRef`、`kind`、`target`（模板/分组）旧契约字段。
4. `GET /api/canvas/prompt-templates` 从数据库返回全部 11 条内置画布模板（含管理员创建但未投放的模板；不含已移除的 `expand`）、含至少一个模板的 4 个分组（`view` / `storyboard` / `light` / `timeline`，`prompt` 无菜单条目不出现）、按规则 5 排序及新字段形状（`outputType / placements / iconKey`，`reverse` 的 `group` / `order` 为 `null` 且排在末尾），不返回功能提示词与管理字段；通过管理接口修改某模板或分组后下一次请求返回新内容；未登录 401。
5. `GET /api/canvas/prompt-template?type=lighting` / `angle` 从数据库正文插值且无残留 `{{...}}`；`type=reverse`、`type=characterFourView` 及任一管理员创建但未投放的模板返回原正文，已移除的 `type=expand` 返回 404 `canvas.template_not_found`；缺 `type` 返回 400 `canvas.missing_type_param`，不存在返回 404 `canvas.template_not_found`；未登录 401；创建自定义模板时无需也不接收调用方 ID，服务端返回 `tpl_<22 位 base64url>` 且不可通过更新修改，请求体伪造的 `id`（含 `lighting` / `angle` 或已有内置 ID）被忽略。
6. 画布菜单投影只按 `placements` 入口过滤、不按 `outputType` 限制：`image-preset-menu` 在图片生成面板与图片节点工具栏「创作」菜单显示完全相同的目录（任意产物类型，已投放到该入口且已分组），`video-preset-menu` 在视频生成面板与视频节点工具栏「创作」菜单显示完全相同的目录（各自同一选择器与 `PresetMenuContent`）；例如文本或视频模板投放到图片预设菜单会出现在该菜单，但文本节点生成面板不渲染预设菜单、不订阅目录；图片与视频菜单互不自动混入，管理端四项入口对任意产物类型均可勾选且切换产物类型保留投放；视频生成面板提供视频预设菜单（空节点写入本节点提示词，有视频源时派生视频子节点承载 `@[preset:<id>]`），提交前展开令牌（图片/文本面板保持既有行为）；对应入口投影后无预设时不渲染预设入口（生成面板连同前置分隔符隐藏，节点工具栏「创作」入口隐藏，不挂载空浮层；目录刷新变空时关闭已打开菜单且预设恢复后不自动重开），工具栏快捷按钮与预设菜单入口各自按对应入口独立判定；未投放模板、只占用工具栏的模板、未分组异常条目与引用不存在分组的异常条目不进入预设菜单；图标按 `iconKey` 显示现有项目图标，未知键回退 `wand`。
7. 图片节点工具栏快捷按钮初始由 `reverse` 渲染、视频节点工具栏快捷按钮初始同样由占用 `video-node-toolbar` 的 `reverse` 渲染（仅图标 + 悬停显示当前语言模板名称；tooltip 取自目录条目的 `label`（中英文名），不是硬编码），点击分别从来源节点按模板 `outputType`（text）派生文本节点并写入 `@[preset:reverse]`；向任一工具栏入口增投任意多个模板（不限制 `outputType`）保存后，该入口与已有模板共存，保存响应仅含 `{ template }`、无替换提示，工具栏按目录顺序渲染全部快捷按钮，每个按钮仅显示对应模板图标且悬停名称随模板更新、点击按各模板 `outputType` 派生对应节点（图片/文本/视频均可，不限制来源节点类型）；取消某一模板勾选或删除该模板只移除其自身按钮，同一入口其它模板的按钮保留；撤下入口全部模板后对应快捷按钮全部消失；图片与视频工具栏中均不存在硬编码反推/占位按钮；撤下 `reverse` 的全部投放后其既有令牌仍可展开。
8. 画布模板管理接口：未登录 401、非 admin 403；支持创建/更新/删除自定义模板；创建由服务端生成不可变 `tpl_` ID 并忽略请求体 `id`，更新/创建不再校验 ID 格式、保留字或重复 ID（无 409 重复 ID 分支）；校验 `outputType`（仅创建：image/text/video，更新不可改）/双语字段/12 个图标/正文非空/入口为四项已知 ID（允许为空）/旧入口 ID 拒绝；分组与位置条件校验：有任一预设菜单投放时 `group` 必须存在且 `position` 为 0–2147483647 的非负整数，缺失/不存在/非法/超过 2147483647 返回 422，无任何预设菜单投放时 `group` 与 `position` 必须为 `null`，带值返回 422（创建与更新均不落库不写审计）；按 `position` 插入目标分组有序列表并将该组 `sort_order` 稠密重排为 `1..N`（位置越界按末尾追加，跨分组移动不改动旧分组顺序），同组顺序变化的其它模板追加 `prompt_template.reorder` 审计且不改动其投放；`outputType` 不限制投放，任意类型模板可投放到任意入口组合且可与其它模板共存；保存响应仅 `{ template }`（含新 `order`），保存/删除一个模板不修改其它模板投放、不写其它模板投放审计；并发保存不同模板到同一工具栏入口后两者投放均保留；ID、`outputType`、`isBuiltin` 不可修改；内置模板可改允许字段但不可删除；每次写入同事务写审计，审计失败业务回滚。
9. 分组管理接口：未登录 401、非 admin 403；创建分组由服务端生成 ID、`isBuiltin = false`，无 `target`；更新不存在 404、内置/存在模板引用删除分别返回 409 对应错误码、无引用自定义分组删除成功且不级联模板；仅有预设菜单投放模板引用分组时阻止删除，将模板改为仅工具栏/未投放（`group`/`order` 置空）后可删除分组且模板保留；内置分组可改名称/列/顺序，`column` / `order` 为 1–2147483647 的整数（0 或超过 2147483647 返回 422）；每次写操作同事务审计，字段校验失败 422。
10. 功能提示词：`GET /api/admin/prompt-feature-prompts` 返回两条固定条目与数据库正文；`PUT` 仅允许修改正文，缺失必需占位符、包含未知占位符或畸形占位符片段（含三花括号、多余括号、非法字符、未闭合等）返回 422 且不落库，合法修改后下一次 `GET /api/canvas/prompt-template?type=` 返回新正文并保持插值；未知 ID 返回 404；不存在新建/删除接口；合法更新写入 `prompt_feature_prompt.update` 审计，审计失败回滚。
11. `/admin/prompt-templates` 出现在「配置」组导航（系统设置之后），面包屑正确；「画布模板」页签具有规则 6 的列、搜索与分组（含未分组）/产物（含视频）/四项入口/未投放筛选、展开正文、内置删除禁用、新建默认值（含无分组时仅工具栏/未投放）与复制规则、编辑器无模板 ID 输入（主区令牌显示已有令牌或「保存后自动生成」）、元信息区仅菜单投放时显示分组且无数字排序输入、无菜单时提示无需分组排序、四项投放对任意产物类型可用且切换产物类型保留投放、无「单模板」标签与替换冲突/替换结果提示（发送保存不再携带 `displacedTemplates` 依赖）、两页签侧栏（展示信息 / 入口预览，无「引用方式」页签）实时预览全部四项入口（不按产物类型过滤，快捷按钮按目录顺序展示该入口全部已投放模板的仅图标 mock 与悬停名称，并按模板产物类型说明派生节点）、入口预览中拖拽草稿条目组内/跨分组调整位置（拖动中实时重排与平滑让位、无落点条、`Esc` 取消还原，草稿条目不提供上移/下移按钮，列间隙拖动保持稳定不触发循环更新）并保存 `group` + `position`、12 个图标选择器、未保存关闭确认与统一保存/校验提示；列表分组列未分组显示「未分组」与「无需分组与排序」；列表中无「系统引用」。
12. 分组管理抽屉按列/顺序展示分组、内置/自定义标识、模板数量（仅预设菜单投放模板）与入口 chips，支持新建/编辑/删除空自定义分组，禁用内置与有引用分组删除并显示原因（仅工具栏/未投放模板不阻止删除）；功能提示词页签展示两条固定条目、占位符契约、点击插入与实时存在/缺失校验（畸形占位符如三花括号不计为存在并阻止保存）、仅正文编辑与保存；两页签加载/空/错误态、亮暗主题、1280px 与窄屏无页面级横向溢出。
13. 既有服务端提示词测试更新后通过；新增迁移/管理/前端测试通过；根与 web 类型检查、改动文件 ESLint、根 Vitest（单 worker 串行）、web 相关 Vitest 与 `npm run check:spec-links` 通过；受影响的 `admin-console.md` 与 `canvas-character-four-view-preset.md` 已按技术影响同步且无矛盾。

## 已确认决策

- **D1（2026-12-18）直接入库、不做向后兼容**：提示词模板与功能提示词不再使用 JSON，不保留旧 JSON 结构、运行时文件回退或兼容层。
- **D2（2026-12-18）默认内置且不可删除**：生产环境建库即带全部内置数据，内置画布模板与分组不可删除；迁移播种并由数据库层保护，不依赖应用启动或人工 seed。
- **D3（2026-12-18）独立页面**：提示词模板从模型资源中拆出为独立管理页 `/admin/prompt-templates`，模型资源页只保留模型参数模板与供应商预设。
- **D4（2026-12-18）内置可编辑范围**：内置画布模板与内置分组允许编辑除身份/保护字段外的业务字段（模板含投放、分组、图标、正文；分组含名称、列、顺序），禁止删除及修改 `id` / `isBuiltin`，模板的 `outputType` 创建后不可修改。
- **D5（2026-12-18）功能提示词独立且仅改正文**：`lighting`、`angle` 从画布模板中独立为「功能提示词」页签，调用入口、占位符契约与元数据由代码固定，只可编辑正文，不可新建/删除/改占位符/分组/投放/图标。
- **D6（2026-12-18）首期不做启用/停用与版本历史**：仅单条当前内容 + 内置保护 + 审计日志。
- **D7（2026-12-18）全局分组**：现有 5 个分组为系统内置且在管理端可调整（名称、列、顺序、不可删除）；自定义分组可新建、编辑，仅无模板引用时可删除（D15 后仅预设菜单投放模板引用分组，仅工具栏/未投放模板不占用引用）；分组不绑定产物类型或入口。
- **D8（2026-12-18）显式投放与入口合并**：模板投放只由 `placements` 决定，删除 `systemRef`；图片生成面板预设菜单与图片节点工具栏「创作」菜单是同一份图片目录，合并为单一 `preset-menu` 入口；图片节点工具栏快捷按钮为独立单模板入口 `image-node-toolbar-quick`，保存新占用时替换原模板且同事务审计。`preset-menu` 的文本模板范围已由 D13 收窄为仅图片模板；入口拆分与重命名已由 D14 取代。
- **D9（2026-12-18）使用现有画布图标**：模板图标只从项目现有 12 个画布图标（10 个图片预设图标 + `ImageToPromptIcon` + `Wand2`）中选择，按 `iconKey` 解析并统一回退 `wand`，不新增图标库或自定义图标。
- **D10（2026-12-18）初始投放**：10 个图片模板投放到 `preset-menu`；`reverse` 投放到 `image-node-toolbar-quick`（初始占用快捷按钮）；`expand` 保持未投放（按 D13 清理后口径；`expand` 已由 D18 移除）。最终入口 ID 与 `reverse` 双工具栏占用见 D14。
- **D11（2026-12-18）前台缓存与刷新口径**：不做管理端保存后的实时推送或主动失效；菜单等目录界面沿用现有前端 Query 缓存，刷新页面或缓存过期后的重新挂载/窗口聚焦时更新；令牌展开与功能提示词在提交/调用时直连最新数据。
- **D12（2026-12-18）服务端目录缓存暂缓**：接受每次画布页面刷新查询数据库；跨实例服务端缓存留待后续与其他配置项统一实现，本期不为提示词目录单独引入缓存。内置数据由迁移播种、数据库触发器保护，自定义分组 ID 由服务端生成，`lighting` / `angle` 为画布模板保留 ID，单模板替换同事务串行化并追加审计。
- **D13（2026-12-18）下线文本模板预设菜单投放**：按用户要求文本节点生成面板不再显示预设菜单（入口组件与文本目录查询已移除），并同步下线后台文本模板的 `preset-menu` 投放：共享契约中 `preset-menu` 仅接受 `image`；新增迁移 `20261218090000_retire_text_preset_menu` 清理数据库中既有文本模板（内置 `reverse` / `expand` 与自定义模板）的 `preset-menu` 投放；文本模板仅可投放到 `image-node-toolbar-quick` 或保持未投放，仍保留在目录、管理后台与 `@[preset:id]` 令牌展开中。入口 ID 已由 D14 调整，文本模板可投放到两个工具栏。
- **D14（2026-12-18）产物类型扩展 `video` 与四项投放入口**：按用户确认的方案，保留「产物类型」概念并增加 `video`（`image` / `text` / `video`）；投放位置拆分为四项：`image-preset-menu`（图片预设菜单，接受 `image`）、`image-node-toolbar`（图片节点工具栏，接受 `image`/`text`，单模板）、`video-preset-menu`（视频预设菜单，接受 `video`）、`video-node-toolbar`（视频节点工具栏，接受 `video`/`text`，单模板）。图片/视频预设菜单入口分别覆盖对应生成面板与对应节点工具栏「创作」菜单；两个工具栏各自独立替换原占用模板并同事务审计。本次一并接入视频生成面板预设菜单与视频节点工具栏快捷按钮（`text` 派生文本节点、`video` 派生视频节点），删除原占位反推按钮。新增迁移 `20261218100000_video_prompt_surfaces` 将既有 `preset-menu` 映射为 `image-preset-menu`、`image-node-toolbar-quick` 映射为 `image-node-toolbar`，为内置 `reverse`（`text`）补种 `video-node-toolbar` 占用（保留其 `image-node-toolbar` 占用），重建四项 CHECK 与覆盖两个工具栏的条件唯一索引；管理端「组内排序」改用项目共享 `NumberInput`。其中「入口按 `outputType` 声明 accepts」的限定已由 D15 取消。
- **D15（2026-12-18）ID 服务端生成、产物类型与投放解耦、分组/排序可空**：按用户确认方案以最优/长期可维护方式调整三项契约，不考虑向后兼容：① 自定义画布模板由服务端生成不可变 URL 安全随机 ID（`tpl_` + 128-bit base64url，22 字符），创建接口不接收/忽略 `id`，复制自动获得新 ID，内置模板保留迁移播种稳定 ID；编辑表单无 ID 输入；删除管理员侧 ID 格式/保留字/重复 409 校验与 `admin.prompt_template_duplicate_id` 错误码，共享契约删除 `PROMPT_TEMPLATE_ID_PATTERN`、`RESERVED_PROMPT_TEMPLATE_IDS`、`isReservedPromptTemplateId`（保留 `FEATURE_PROMPT_IDS` 功能提示词注册）。② 删除投放入口的 `accepts` 字段与 `promptSurfaceAccepts` 及全部产物类型兼容校验/422；四项入口对所有 `outputType` 可勾选，切换产物类型不移除投放；菜单投影只按 `surface` 过滤，文本模板投放到菜单也可出现（文本面板自身不渲染/不订阅菜单）；节点工具栏「创作」菜单与快捷按钮按模板 `outputType` 派生节点（image/text/video）。③ `group_id` 与 `sort_order` 可空，仅在至少一个预设菜单投放（`image-preset-menu`/`video-preset-menu`）时必填（`group` 引用存在分组、`order ≥ 1`），无任何预设菜单投放（仅工具栏/未投放）时必须为空（服务端 422 拒绝非空并统一输出 null）；管理端编辑器无菜单投放时隐藏分组/排序并提示无需分组排序，列表/筛选支持未分组，未分组模板排在公开/管理目录最后按 `id` 升序且不占用分组引用、不阻止删除分组；新增迁移 `20261218110000_optional_prompt_template_group` 将 `group_id`/`sort_order` 改可空、清空无预设菜单投放模板（内置 `reverse`、`expand` 与纯工具栏/未投放自定义模板）的分组/排序、新增 `prompt_templates_group_order_pair_check` 成对非空/为空约束并更新注释。
- **D16（2026-12-18）快捷按钮仅图标、tooltip 动态取模板名称**：节点工具栏快捷按钮只显示模板图标（`size="icon"`，无文字标签）；无障碍名称与悬停提示均取目录条目当前语言的中英文名称（`label`），不写死反推文案，管理端修改模板后随目录刷新生效。管理端入口预览的快捷按钮 mock 同步仅显示图标并展示悬停提示名称。
- **D17（2026-12-18）工具栏移除单模板限制、支持多模板投放**：按用户确认方案，图片/视频节点工具栏入口不再限制只投放一个模板；任意多个模板可同时投放到同一工具栏入口，每个模板在节点工具栏渲染一个仅图标快捷按钮，按目录统一排序顺序（服务端 `comparePromptCatalogTemplates` 排序结果，即分组模板按分组/组内顺序、未分组按 `id`）稳定排列；点击各按钮按该模板 `outputType` 派生节点。移除单模板限制及替换逻辑：删除共享契约 `PromptSurfaceDefinition.single`、删除条件唯一索引 `prompt_template_placements_single_surface_key`（新增迁移 `20261218120000_multi_template_toolbars` 并更新表注释）、删除服务端 `SINGLE_SURFACES` / 单模板替换与被替换模板审计、保存接口响应改为仅 `{ template }`；管理端移除「单模板」标签、替换冲突提示、`displacedTemplates` 与替换结果提示，四项入口统一为普通多选，入口预览展示该入口全部已投放模板（已有模板 + 当前草稿）的仅图标 mock 与悬停名称。若未来需要管理员单独调整工具栏按钮顺序，再新增工具栏专用排序字段，不重新耦合预设菜单的 `group` / `order`。
- **D18（2026-12-18）移除内置扩写提示词模板 `expand`**：按用户要求删除不再需要的内置「扩写提示词」模板，建库默认不再包含：新增追加迁移 `20261218130000_remove_expand_prompt_template`，在事务内临时停用 `prompt_templates_guard_trigger`，仅删除 `id = 'expand' AND is_builtin = true` 的行（投放由外键级联清理），随后恢复触发器；不修改已应用的初始迁移，全新库与既有库完成全部迁移后均为 11 个内置画布模板、12 条投放（10 条 `image-preset-menu` + `reverse` 两条工具栏）。
- **D19（2026-12-18）编辑器校验错误字段级展示与定位**：按用户反馈移除编辑器顶部全局校验横幅；`validateTemplateDraft` 改为返回字段错误映射并一次收集全部字段错误，编辑器在各控件旁内联展示对应错误（`role="alert"`，`aria-invalid` / `aria-describedby` 关联），文案拆分为中英文名称与说明的逐字段提示；保存校验失败时按 `PROMPT_TEMPLATE_VALIDATION_ORDER` 顺序定位首个无效字段，位于「展示信息」页签时自动切回该页签并滚动居中、聚焦目标控件（通过回调 ref 适配 Radix Tabs 延迟挂载）；服务端/保存失败错误固定显示在滚动区下方与底部操作栏之间，编辑字段时清除。
- **D20（2026-12-18）审查问题根因修复**：按用户「全部根因修复，禁止补丁式修复」要求修复审查发现的问题：① 目录读取一致性——公开目录在 `REPEATABLE READ` 事务内读取模板及分组/投放关联并派生分组与排序（D21 更正：Prisma `include` 实际拆成多条 SQL，须显式事务快照），管理目录在 `REPEATABLE READ` 事务内读取分组与模板并由同一批模板派生 `templateCount`；② 排序列号统一上界——共享契约导出 `PROMPT_CATALOG_ORDER_MAX = 2147483647`（与 INTEGER 容量一致），服务端 zod 与前端校验/`NumberInput` 同步限制，`nextTemplateOrder` / `nextColumnOrder` 默认值钳制不超过上界；③ 占位符解析重写——`analyzePromptPlaceholders` 改为单遍扫描器，仅精确 `{{name}}` 计为占位符，其余任何花括号片段（三花括号、多余/孤立括号、非法字符、未闭合）计入 `malformed` 并阻止保存，前端占位符存在态按解析结果判定且无效时禁用保存按钮；④ 编辑器草稿不变量——`normalizePromptTemplateDraft` 在无预设菜单投放时清空隐藏的分组/排序，取消全部菜单投放时草稿立即清空且 `draftSignature` 归一，勾选后再取消不产生未保存状态；入口预览排序复用共享 `comparePromptCatalogTemplates`；公开菜单投影忽略引用不存在分组的异常条目；⑤ 清理死代码与死文案——删除冗余 `PROMPT_SURFACES` 包装（直接使用 `PROMPT_SURFACE_IDS`）、无调用方导出与未使用 i18n 键，修正过期注释，测试夹具 `expand` 改名以消除与已移除内置模板的混淆。

- **D21（2026-12-18）复审问题根因修复**：按用户「全部根因修复」要求修复复审发现的问题：① 公开目录快照一致性——Prisma `include` 实际拆成主表、分组、投放多条 SQL，非单条查询；`listPublicPromptTemplateCatalog` 改为在 `prisma.$transaction(..., { isolationLevel: RepeatableRead })` 内读取，保证关联与主表处于同一事务快照；② 编辑器保存目标——`originalId` 改为编辑模式下挂载时固定的 `sourceId`，后台刷新移除源模板后保存仍按原 ID 更新并暴露服务端错误，不静默退化为新建；③ 排序一致性——管理端 `comparePromptGroups` 的 id 兜底由 `localeCompare` 改为码点比较，与共享契约及服务端目录一致；④ 修正 `server/http/routes/canvas.ts` 过期注释（目录为完整目录、前端按 `placements` 过滤）与 `MentionChip.tsx` import 格式；⑤ Spec 同步更正 D20「单条查询同快照」表述并移除 `admin-console.md` 中已下线的单模板替换审计描述。
- **D22（2026-12-18）复审观察项根因修复**：按用户「全部根因修复」要求修复复审发现的两处观察项：① 分组排序单一实现——共享契约新增 `comparePromptCatalogGroups`（`column`、`order`、`id` 码点），公开目录、管理目录与前端 `comparePromptGroups` 统一复用；`listAdminPromptTemplates` 不再使用数据库 `ORDER BY id`（其排序规则可能与码点比较不一致），改为在 `REPEATABLE READ` 事务内读取后在应用层按共享契约排序；② 复核 `AdminAuditTargetType` 导出——该类型是导出接口 `AdminAuditInput` 的公开字段类型，移除导出会被导出签名架构测试判定为公开契约引用未导出类型，故保留导出。
- **D23（2026-12-18）无预设时隐藏预设菜单入口**：按用户确认，图片/视频生成面板的预设入口与图片/视频节点工具栏「创作」入口仅在该入口投影后的菜单目录至少有一个条目时渲染；无预设时不渲染触发器（生成面板连同前置分隔符一并隐藏），不挂载空浮层；目录刷新导致当前入口变空时关闭已打开浮层且预设恢复后不自动重开。共享 `hasPromptMenuEntries` 作为唯一判定；抽取 `PanelPresetMenu` 统一图片/视频面板的预设入口实现。
- **D24（2026-12-18）组内排序改为入口预览拖放 + 服务端按位置稠密重排**：按用户确认的推荐方案，移除编辑器「组内排序」`NumberInput`，保留预设菜单分组选择器（与拖拽同步）；仅在图片/视频预设菜单预览中支持拖拽当前草稿条目（组内调整位置、拖入其它已显示分组同时改分组与位置；两个预设菜单共用同一分组/位置并同步），当前草稿条目同时提供按当前菜单可见条目移动的上移/下移按钮作为键盘等价操作；工具栏预览保持只读，其顺序随目录排序自动变化，仅工具栏模板不参与拖拽。草稿记录 `group` + `position`（0 起始组内插入位置）；保存请求将原 `order` 字段替换为 `position`（有预设菜单投放时必填非负整数、无菜单投放时为 null），服务端在 advisory lock 事务内读取目标组最新有序模板、按位置插入并把该组 `sort_order` 稠密重排为 `1..N`（位置越界按末尾追加；跨分组移动不改动旧分组顺序；新建模板在同一事务内先按位置计算排序值并重排同组已有模板，再写入新模板行），顺序变化的同组模板写 `prompt_template.reorder` 审计。公开目录结构、比较器、整数 `order` 输出与表结构不变；分组管理中的分组列/列内顺序仍保持数字输入，不在本次范围。
- **D25（2026-12-18）移除编辑器「引用方式」页签**：按用户确认的推荐方案，侧栏只保留「展示信息」「入口预览」两个页签；原「引用方式」页签的令牌格式已在主区令牌与列表展开行展示，投放位置、图标解析、分组与排序与投放区/展示信息提示/预览/分组管理重复，删除该页签及对应中英文文案与不再使用的导入；将唯一有价值的规则「令牌按模板 ID 展开、撤下入口不影响画布中已有令牌」合并到正文区脚注。
- **D26（2026-12-18）入口预览改用 dnd-kit 实时拖拽排序**：按用户确认，取代 D24 中「原生 HTML5 拖拽 + 虚线落点条、松手才排序」的交互实现（D24 的草稿模型、保存接口、服务端重排与审计契约不变）。引入 dnd-kit（`@dnd-kit/core`、`@dnd-kit/sortable`、`@dnd-kit/utilities`），按 shadcn 风格在 `components/ui` 新增通用排序基础层（headless、不承载业务语义，业务侧只从 `components/ui` 使用，符合前端分层与第三方 UI 隔离规范）。交互为拖动中实时排序：拖动草稿条目浮起跟随指针（`DragOverlay`），指针越过条目中线或进入其它已显示分组范围时立即更新草稿 `group` + `position`，同组条目通过 transform 平滑让位，两个预设菜单实时同步，不再显示独立落点条；`Esc` 取消并还原拖动前位置；使用 PointerSensor 与激活距离阈值，保留上移/下移按钮作为键盘等价操作（该按钮约定已由 D27 取代）；工具栏预览保持只读。测试同步改为覆盖实时排序、跨分组、双菜单同步与取消还原，并删除旧 HTML5 拖拽/落点条实现与用例。

- **D27（2026-12-18）移除入口预览草稿条目的上移/下移按钮**：按用户反馈，草稿条目已支持直接拖拽实时排序，上移/下移按钮无额外价值；移除按钮及其专属的可见条目位置换算逻辑与 `moveUp` / `moveDown` 文案，草稿位置与分组仅通过拖拽（及展示信息中的分组选择器）调整，工具栏预览保持只读。D24/D26 中关于保留上移/下移按钮的约定由本条取代。

## 待确认事项

1. 无。用户已于 2026-12-18 确认整体方案并指示开始实施；同日确认 D24（入口预览拖放排序 + 服务端按位置稠密重排）、D25（移除「引用方式」页签）与 D26（入口预览改用 dnd-kit 实时拖拽排序）。

## 当前状态

- 2026-12-19：用户确认验收，状态由「已确认」更新为「已实现」。实现提交：46e32d81（提示词模板目录入库、迁移播种、管理接口/页面与画布投影）、1633a327（入口预览拖拽排序与按 `position` 重排）。本节下方 2026-12-18 各条中的「未提交、未推送」「待用户人工验收与提交确认」「状态保持『已确认』」均为当时阶段记录，现以本条目及顶部状态为准，历史实现与验证记录保留。
- 2026-12-18：已按用户确认的最终原型方案重写本 Spec（画布模板新模型、全局分组、两个显式投放入口、现有画布图标、移除系统引用并合并预设菜单入口、`lighting` / `angle` 独立为功能提示词），补充数据库播种清单、公开/管理接口契约、前端运行时投影与验收标准。状态保持「待确认」。未修改任何业务代码、数据库结构或既有已实现 Spec；`specs/README.md` 索引描述已同步更新。待用户确认后将状态改为「已确认」，再进入实现并在实现时同步修订 `admin-console.md` 与 `canvas-character-four-view-preset.md`。
- 2026-12-18：用户确认前台缓存与刷新口径（不做实时推送，菜单靠刷新或缓存过期后重取更新，令牌展开与功能提示词调用时直连最新数据），已回写规则 5 与 D11；Spec 状态仍为「待确认」。未修改业务代码或数据库。
- 2026-12-18：已按本 Spec 完成实现，状态保持「已确认」，等待用户人工验收与提交确认后再更新为「已实现」。已完成内容：
  - 数据库：新增 4 张表与迁移 `prisma/migrations/20261217191511_prompt-template-catalog`（建表、CHECK、外键、单模板入口条件唯一索引、内置保护触发器、5 分组 / 12 模板 / 13 投放 / 2 功能提示词播种、表列注释）；本地开发库（10.10.10.2:9832 `leosa`）已执行 `npm run db:migrate:deploy`（测试库由 global setup 自动迁移）。迁移 SQL 为内置数据唯一事实源。
  - 服务端：新增共享契约 `shared/prompt-catalog.ts`、目录与功能提示词服务、管理接口与校验/审计/错误码；公开接口读库；删除 `server/resources/prompt-template.json`；修复快捷按钮替换仅在勾选单模板入口时执行的缺陷；同步更新 `specs/README.md`、`specs/platform/admin-console.md`、`specs/canvas/canvas-character-four-view-preset.md`。
  - 前端：画布目录投影、令牌展开、功能提示词调用、12 图标解析、图片节点派生与工具栏快捷按钮改造；新增管理页 `/admin/prompt-templates`（画布模板 / 功能提示词页签、筛选、编辑器抽屉、分组管理抽屉、功能提示词正文编辑器）与导航、类型、API、中英文文案；路由壳移除无必要的 `Suspense` 包裹（与其它后台路由壳一致，修复页面 hydration 后停留在空 fallback 的问题）。
  - 自动化校验：`npm run typecheck`、`npm run lint:server`、`npm -w web run lint`、`npm run check:spec-links`、`git diff --check` 通过；根 `npm run test:server` 140 文件 / 1588 用例通过，1 个既有失败（`server/__tests__/architecture/exported-signatures.test.ts` 指向未修改的 `server/services/admin/storage.ts:69`，与本次无关），3 个文件跳过（14 用例 skipped）；web 受影响测试 14 文件 / 126 用例通过，另 `TextGenerationPanel.test.tsx` 1 用例通过。
  - 浏览器走查（本地 dev 3000 端口）：确认 `/admin/prompt-templates` 正常加载，画布模板页签显示 5 分组 / 12 模板、分组与入口 chips、内置标识，功能提示词页签显示 2 条固定条目与占位符契约，展开正文、新建模板抽屉、功能提示词正文编辑抽屉、分组管理抽屉均可打开，控制台无错误。
  - 尚未覆盖：完整人工 UI 验收（含亮暗主题、1280px 与窄屏无页面级横向溢出、编辑器未保存关闭确认与保存/校验/替换交互的实际浏览器走查）、画布侧菜单与快捷按钮在真实画布中的端到端走查；未提交、未推送（等待用户确认）。
- 2026-12-18：按用户调整要求，文本节点生成面板（`TextGenerationPanel`）移除预设菜单入口与文本目录查询，不再显示预设面板；随后按用户「同步下线」要求完成文本模板 `preset-menu` 投放下线：共享契约收窄 `preset-menu` 仅接受 `image`，新增迁移 `20261218090000_retire_text_preset_menu` 清理全部文本模板的 `preset-menu` 投放（内置 `reverse` 仅保留 `image-node-toolbar-quick`、`expand` 未投放），管理端移除文本模板预设菜单文案/选项、切换文本自动移除该投放，服务端创建/更新文本模板携带 `preset-menu` 返回 422，并同步更新迁移/服务端/前端测试夹具与 Spec 规则、验收、D8/D10/D13。文本模板仍保留在目录、管理后台与令牌展开中；状态仍为「已确认」。
- 2026-12-18：按用户确认方案（D15）完成三项契约调整：自定义模板 ID 改为服务端生成 `tpl_` 不可变随机 ID 并移除管理员 ID 输入/校验/重复错误码；删除入口 `accepts` 与产物类型兼容校验，四项入口对任意产物类型可用、切换产物类型保留投放，菜单只按 `placements` 过滤，节点工具栏按模板 `outputType` 派生节点（`promptNodeFactoryForType`）；`group_id`/`sort_order` 可空且仅预设菜单投放时必填，无菜单投放统一置空并拒绝非空，新增迁移 `20261218110000_optional_prompt_template_group`（已对本地开发库执行 `npm run db:migrate:deploy`，测试库由测试链自动迁移），公开/管理目录未分组排最后按 id，管理端无条件分组/排序字段与提示、未分组筛选与展示。同步更新共享契约、Prisma schema、服务层/路由/错误码、画布投影/派生、管理端页面/编辑器/文案与迁移/服务端/前端测试，更新本 Spec 规则/验收/D15 及受影响 Spec。状态保持「已确认」，待用户人工验收与提交确认；未提交、未推送。
- 2026-12-18：按用户反馈（D16）将节点工具栏快捷按钮改为仅图标（无文字标签），并抽出共享 `QuickTemplateButton` 组件；按钮 `aria-label` 与悬停 tooltip 均取目录条目当前语言的中英文名称（`label`），管理端入口预览快捷按钮 mock 同步改为仅图标并展示悬停提示名称，同步更新中英文文案、NodeToolbar / AdminPromptTemplateEditorSheet 测试与本 Spec。状态保持「已确认」，未提交、未推送。
- 2026-12-18：按用户确认方案（D17）移除节点工具栏单模板限制并支持多模板投放：共享契约删除 `single`，新增迁移移除单模板条件唯一索引并更新表注释，服务端移除替换逻辑/`displacedTemplates`/被替换模板审计、保存响应仅返回 `{ template }`，画布快捷投影改为多模板数组（目录顺序）、节点工具栏渲染多个仅图标按钮，管理端移除「单模板」标签/冲突/替换提示、入口预览展示该入口全部已投放图标 mock，同步更新中英文文案、服务端/前端测试与本 Spec。状态保持「已确认」，待用户人工验收与提交确认；未提交、未推送。
- 2026-12-18：按用户要求（D18）移除内置「扩写提示词」模板 `expand`：新增追加迁移 `20261218130000_remove_expand_prompt_template`（临时停用内置保护触发器，仅删除 `id = 'expand' AND is_builtin = true` 行后恢复，不修改已应用的初始迁移），同步更新测试夹具的迁移数据重放、迁移/公开目录/管理服务测试（未投放模板场景改用自定义模板并断言 `expand` 不存在、`getCanvasPromptTemplateText("expand")` 为 `null`）与本 Spec。已验证：`npm run typecheck`、`npm run lint`（0 errors，9 条既有 warnings）、相关服务端 5 文件 140 用例、`npm run check:spec-links`（632 条链接 / 1470 处路径引用）、`git diff --check` 通过；测试库自动应用新迁移（全新库最终 5 分组 / 11 模板 / 12 投放及 2 条功能提示词，触发器仍保护内置行）；本地开发库 `leosa` 已执行 `npm run db:migrate:deploy` 应用新迁移；浏览器 `/admin/prompt-templates` 显示「5 个全局分组 · 11 个模板」、画布模板页签 11 行且不含扩写提示词。状态保持「已确认」，待用户人工验收与提交确认；未提交、未推送。
- 2026-12-18：按用户反馈（D19）将画布模板编辑器校验错误由顶部全局横幅改为字段级内联展示与定位：`validateTemplateDraft` 返回字段错误映射并新增 `PROMPT_TEMPLATE_VALIDATION_ORDER` / `firstPromptTemplateValidationField`，中英文文案拆分为名称与说明逐字段提示；编辑器为各字段关联 `aria-invalid` / `aria-describedby` 并在控件旁渲染 `role="alert"` 错误，保存校验失败时自动切回「展示信息」页签（如需要）、滚动居中并聚焦首个无效字段，服务端失败提示移至滚动区与底部操作栏之间；同步更新 `AdminPromptTemplateEditorSheet.test.tsx` 与 `prompt-templates-meta.test.ts`。已验证：`npm run typecheck`、`npm run lint`（0 errors，9 条既有 warnings）、web 相关 2 文件 33 用例通过；浏览器 `/admin/prompt-templates` 新建模板直接保存时 5 条字段错误就近显示、聚焦「中文名称」并滚动可见；切到「入口预览」再保存会自动切回「展示信息」且目标字段聚焦可见。服务端错误底部提示位置由单元测试覆盖，未在浏览器触发真实保存失败。状态保持「已确认」，未提交、未推送。
- 2026-12-18：按用户「全部根因修复，禁止以打补丁的方式修复」要求完成 D20 审查问题根因修复：公开目录改为在 `REPEATABLE READ` 事务内读取并派生分组与排序（D21 更正：Prisma `include` 拆多条 SQL，须显式事务快照）；管理目录改为 `REPEATABLE READ` 事务内读取并由同一批模板派生 `templateCount`；共享契约新增 `PROMPT_CATALOG_ORDER_MAX = 2147483647`，服务端 zod 与前端校验/`NumberInput`/默认下一排序统一上界；`analyzePromptPlaceholders` 重写为单遍扫描器（三花括号、尾随/孤立括号、非法字符、未闭合均计为畸形），功能提示词编辑器按解析结果判定占位符存在态并在校验未通过时禁用保存按钮；`normalizePromptTemplateDraft` 在无预设菜单投放时清空隐藏的分组/排序，取消全部菜单投放立即归一且 `draftSignature` 归一，入口预览排序改用共享 `comparePromptCatalogTemplates`；公开菜单投影忽略引用不存在分组的异常条目；清理冗余 `PROMPT_SURFACES` 包装、无调用方导出、未使用 i18n 键与过期注释，测试夹具 `expand` 改名 `textGuide`/`sample`。新增/更新回归测试（占位符扫描器边界、模板/分组排序上限 422、编辑器勾选再取消不 dirty、超上限内联错误、功能提示词三花括号与禁用保存、孤儿分组不进入菜单、`draftSignature` 归一）。已验证：`npm run typecheck`、`npm run lint`（0 errors，9 条既有 warnings）、服务端相关 4 文件 140 用例（含真实 PostgreSQL 的 `REPEATABLE READ` 目录查询）、web 相关 13 文件 169 用例、web 架构边界 2 文件 41 用例、server `layer-boundaries` 通过（`exported-signatures` 仍为未修改文件 `server/services/admin/storage.ts:69` 的既有失败）、`npm run check:spec-links`（632 条链接 / 1470 处路径引用）、`git diff --check` 通过。未做浏览器走查；状态保持「已确认」，待用户人工验收与提交确认；未提交、未推送。
- 2026-12-18：按用户「全部根因修复」要求完成 D21 复审问题根因修复：`listPublicPromptTemplateCatalog` 改为在 `REPEATABLE READ` 事务内读取模板及分组/投放关联（更正 D20「单条查询同快照」表述，Prisma `include` 实际拆多条 SQL）；`AdminPromptTemplateEditorSheet` 的 `originalId` 改为编辑模式挂载时固定的 `sourceId`，刷新移除源模板后仍按原 ID 更新并暴露服务端错误；`comparePromptGroups` id 兜底改为码点比较；修正 `canvas.ts` 过期注释与 `MentionChip.tsx` import 格式；移除 `admin-console.md` 单模板替换审计过期描述。新增/更新回归测试：`prompt-catalog-snapshot.test.ts`（事务隔离级别与关联读取）、`AdminPromptTemplateEditorSheet.test.tsx`（刷新移除源模板后仍按原 ID 更新且不新建）、`prompt-templates-meta.test.ts`（分组 id 码点排序）。已验证：`npm run typecheck`、`npm run lint`（0 errors，9 条既有 warnings）、服务端相关 5 文件 141 用例、web 相关 10 文件 125 用例（含架构边界 2 文件 41 用例）、`npm run check:spec-links`（632 条链接 / 1471 处路径引用）、`git diff --check` 通过。未做浏览器走查；状态保持「已确认」，待用户人工验收与提交确认；未提交、未推送。
- 2026-12-18：按用户「全部根因修复」要求完成 D22 复审观察项根因修复：共享契约新增 `comparePromptCatalogGroups`（`column`、`order`、`id` 码点），公开目录、管理目录与前端 `comparePromptGroups` 统一复用；`listAdminPromptTemplates` 移除数据库 `orderBy`（不再依赖数据库排序规则），改为在 `REPEATABLE READ` 事务内读取分组与模板后在应用层排序；`AdminAuditTargetType` 经复核为导出接口 `AdminAuditInput` 的公开字段类型，保留导出（尝试移除会被 `exported-signatures` 架构测试判定违规）。新增回归测试 `server/__tests__/services/admin/prompt-templates-order.test.ts`（模拟数据库乱序返回，验证事务隔离级别、分组无 `orderBy`、按 column/order/id 码点排序及模板顺序与 `templateCount` 派生）。已验证：`npm run typecheck`、`npm run lint`（0 errors，9 条既有 warnings）、服务端相关 6 文件 142 用例、web 相关 8 文件 84 用例、`npm run check:spec-links`（632 条链接 / 1472 处路径引用）、`git diff --check` 通过；`exported-signatures` 仍为未修改文件 `server/services/admin/storage.ts:69` 的既有失败。未做浏览器走查；状态保持「已确认」，待用户人工验收与提交确认；未提交、未推送。
- 2026-12-18：按用户确认（D23）实现无预设时隐藏预设菜单入口：共享 `hasPromptMenuEntries` 判定入口投影目录是否至少有一个条目；抽取 `PanelPresetMenu` 统一图片/视频生成面板预设入口（无预设时不渲染触发器与前置分隔符）；`NodeToolbar` 图片/视频节点「创作」入口按对应入口投影目录为空时不渲染；目录刷新变空时关闭已打开浮层且预设恢复后不自动重开；工具栏快捷按钮与预设菜单入口各自按对应入口独立判定。新增/更新测试：`PanelPresetMenu.test.tsx`（空目录不渲染含分隔符、有预设渲染触发器并先关闭再选择）、`prompt-presets.test.ts`（`hasPromptMenuEntries` 判定）、`VideoGenerationPanel.test.tsx`（无预设隐藏入口、目录变空关闭已打开菜单且恢复后不重开）、`NodeToolbar.test.tsx`（图片/视频节点各自按入口隐藏创作入口、目录变空关闭且恢复后不重开）。已验证：`npm run typecheck`、`npm run lint`（0 errors，9 条既有 warnings）、web 相关 4 文件 47 用例、架构边界与相关画布 4 文件 50 用例、`npm run check:spec-links`（632 条链接 / 1472 处路径引用）、`git diff --check` 通过。未做浏览器走查；状态保持「已确认」，待用户人工验收与提交确认；未提交、未推送。
- 2026-12-18：按用户确认的推荐方案完成 D24（入口预览拖放排序 + 服务端按位置稠密重排）与 D25（移除「引用方式」页签）：
  - 服务端：`server/schemas/admin.ts` 写入 schema 以 `position`（0–2147483647 可空整数）替代 `order` 并保持预设菜单投放条件校验；`server/services/admin/prompt-templates.ts` 新增 `assertGroupPositionConsistency`、组内有序读取与 `reorderGroupForTemplateTx`（按位置插入、目标组 `sort_order` 稠密重排 `1..N`、返回顺序变化同组模板的 before/after 快照）及 `writeSiblingReorderAuditsTx`，创建/更新在 advisory lock 事务内执行并对顺序变化的同组模板逐条写 `prompt_template.reorder` 审计（`server/services/admin/audit.ts` 新增该 action）；响应仍输出存储后的整数 `order`；公开目录、共享比较器与表结构不变。
  - 前端：`web/src/features/admin/prompt-templates-meta.ts` 草稿以 `position: number | null` 记录 0 起始插入位置，新增 `appendTemplatePosition` / `templatePosition`，校验字段改为 `position`（`validation.positionInvalid`），无菜单投放归一清空分组与位置，`draftToWriteInput` 提交 `position`；`AdminPromptTemplateEditorSheet.tsx` 移除「组内排序」`NumberInput` 与「引用方式」页签，入口预览按分组构建含草稿的完整有序列表并在图片/视频预设菜单渲染可拖拽草稿条目（组内与跨分组落点按完整兄弟列表换算、两菜单共用同一分组/位置并同步）及上移/下移按钮，工具栏预览保持只读，位置校验失败切回「入口预览」并聚焦容器；中英文文案删除 `editor.order` / `editor.usage` / `asideTabs.usage` / `surfaces.*.usage`，新增 `reorderHint` / `moveUp` / `moveDown` / `positionInvalid` 并更新正文脚注与预览说明。
  - 测试：更新并新增服务端（`server/__tests__/services/admin/prompt-templates.test.ts` 29 用例、`server/__tests__/http/routes/admin.test.ts` 81 用例，共 110 通过，含按位置插入/越界追加/稠密重排、位置不变不写 reorder、跨分组移动与移出菜单不改旧组顺序、并发按位置创建最终稠密、schema 与路由校验）与前端（`prompt-templates-meta.test.ts` 18、`AdminPromptTemplateEditorSheet.test.tsx` 21、`AdminPromptTemplatesPage.test.tsx` 15，共 54 通过，含上移/下移隐藏兄弟换算、组内/跨分组拖放、两菜单同步、工具栏只读、无数字排序输入与无「引用方式」页签）。
  - 自动化校验：`npm run typecheck`、`npm run lint`（0 errors，9 条既有 warnings）、web 架构边界 2 文件与 admin 目录测试共 17 文件 / 195 用例、server `layer-boundaries` 通过（`exported-signatures` 仍为未修改文件 `server/services/admin/storage.ts:69` 的既有失败）、`npm run check:spec-links`（632 条链接 / 1472 处路径引用）、`git diff --check` 通过。
  - 浏览器走查（本地 dev 3000 端口，临时无头 Chrome 注入本地管理员会话）：`/admin/prompt-templates` 新建模板抽屉显示两页签且无「组内排序」输入、正文脚注为合并后的令牌说明；「入口预览」图片预设菜单中草稿可拖拽、上移/下移可用且顺序变化正确；模拟拖拽可组内调整到首位、跨分组拖入「分镜」组后分组选择器同步为「分镜」且草稿落在该组末尾；同时勾选视频预设菜单后两处菜单分组同步；拖拽中落点区正常显示、松手/结束后清除；工具栏预览无落点与可拖拽项；控制台无错误。未在浏览器执行真实保存写入（避免修改开发库数据），保存 payload 由单元测试覆盖。状态保持「已确认」，待用户人工验收与提交确认；未提交、未推送。
- 2026-12-18：按用户确认（D26）将入口预览预设菜单改为 dnd-kit 实时拖拽排序：
  - 通用排序层：新增 `web/src/components/ui/sortable.tsx`（shadcn 风格源码组件，封装 `@dnd-kit/core` / `@dnd-kit/sortable` / `@dnd-kit/utilities`，不承载业务语义、不向业务层泄露 dnd-kit 类型）；`SortableProvider` 使用 PointerSensor（默认 4px 激活距离区分点击与拖拽）、自定义碰撞只透传业务命中的 droppable，并在拖拽期间于 `window` 捕获阶段对 Escape `preventDefault`，确保先于 Radix DismissableLayer 的 document 捕获监听（取消拖拽时不触发 Sheet 关闭确认框）同时保留传感器取消路径；`SortableGroup` 使用无位移策略（顺序由外部状态实时驱动，仅由 `useDerivedTransform` 做布局变化动画），`SortableItem` 仅暴露指针监听为 `handleProps`、不启用 dnd-kit 默认键盘/ARIA 拖拽属性（无键盘等价拖拽操作）；`SortableOverlay` 将 `DragOverlay` Portal 到 body，并按 `useLayerZIndex()` 设置层级。
  - 编辑器：`AdminPromptTemplateEditorSheet` 移除原生 HTML5 拖拽与虚线落点条实现，改为拖动中实时更新草稿 `group` + `position`：碰撞判定先按浮层中心横向位置选定目标列（列范围为同列候选条目横向包围盒，列内距离 0、列间取到列边界最小水平距离，等距取较小列号），再仅在目标列内选择距浮层中心最近的已保存条目，草稿中心越过该条目中线即插入其后、否则插入其前；同组/跨组条目平滑让位，图片/视频预设菜单共用草稿状态实时同步，拖拽中分组选择器随目标分组切换，`Esc` 取消并还原拖动前分组与位置；D27 已移除上移/下移按钮；工具栏预览保持只读；浮层在 Sheet（z-index 1000）之上（1001），不再渲染落点条。更新中英文 `noteBody` / `reorderHint` 文案，D27 移除 `moveUp` / `moveDown` 文案。
  - 测试：`AdminPromptTemplateEditorSheet.test.tsx` 更新并新增实时拖拽用例（拖动中越过中线实时重排、跨分组迁移并同步图片/视频菜单、松手后保存提交 `position`；`Esc` 取消还原且不弹出放弃修改确认框；小于激活距离与按钮上按下不启动拖拽），共 23 用例通过。
  - 自动化校验：`npm run typecheck`、`npm run lint`（0 errors，9 条既有 warnings）、web admin 目录测试与架构边界/图标测试共 18 文件 / 199 用例、服务端受影响 2 文件 / 110 用例通过；`npm run check:spec-links`、`git diff --check` 通过。
  - 浏览器走查（本地 dev 3000 端口，临时无头 Chrome 注入本地管理员会话，浏览器内拦截 `GET /api/admin/prompt-templates` 仅为走查让图片预设模板同时具有视频预设投放，未改开发库数据）：编辑「角色面部三视图」并打开入口预览，真实鼠标事件驱动拖拽：浮层 Portal 到 body、`position: fixed`、z-index 1001 高于 Sheet 1000 且内容/位置随指针移动；越过「角色三视图」中线时图片与视频预设菜单同时实时重排，跨分组拖入「分镜」首位时两菜单同步且分组选择器变为「分镜」；布局动画采样到 `transform 200ms` 与中间位移帧（802.6 → 767.3 → 746 → 741.4）；按 `Esc` 后浮层消失、Sheet 保持打开、无「放弃未保存的修改？」弹窗、草稿还原到原「多视图」组原位且后续移动不再改序；工具栏预览无可拖拽项；暗色/亮色主题下浮层卡片均使用 `popover` / `foreground` 主题 token 清晰可辨；控制台/运行时错误 0。未执行真实保存写入。状态保持「已确认」，待用户人工验收与提交确认；未提交、未推送。
  - 2026-12-18 修复与 D27 调整：
    - 根因：旧碰撞判定在整个预设菜单内按欧氏距离取最近已保存条目；浮层中心位于两列横向间隙等距处时，草稿插入使原列条目下移后最近目标跳到另一列，跨列移动又使原列条目回弹并跳回，草稿在两列间逐帧往复；保存条目组内 `index` 随草稿跨组移动逐帧变化，触发 dnd-kit `useDerivedTransform` 的 layout effect setState 与 passive effect 清理循环，最终触发 React「Maximum update depth exceeded」（真实浏览器异常堆栈命中 `useDerivedTransform.useIsomorphicLayoutEffect`）。修复为碰撞判定先按浮层中心横向位置确定目标列，再仅在目标列内选择最近条目；已保存条目排序数据增加整数 `column` 校验。
    - 实现与测试：`AdminPromptTemplateEditorSheet` 按上述列定位碰撞实现并对同列条目纵向中线换算草稿位置；按 D27 移除草稿条目上的上移/下移按钮及仅为其服务的可见前驱/后继位置换算与 `moveUp` / `moveDown` 文案，更新中英文 `noteBody`；`AdminPromptTemplateEditorSheet.test.tsx` 新增回归用例「列间隙上方拖动按横向列定位，不会在等距的两列之间反复切换」，删除上移/下移专属用例，工具栏顺序随草稿位置变化改由真实拖拽驱动。
    - 浏览器复验：临时无头 Chrome 在 1440×900 视口对图片预设菜单做真实鼠标网格扫描（列中心、列间隙中线及纵向各位置，含同一间隙位置驻留）、横向扫描与列间隙驻留拖动，修复后控制台与运行时错误 0（修复前同脚本稳定复现 2 条错误）；移除按钮后再次复验。状态保持「已确认」，待用户人工验收与提交确认；未提交、未推送。
- 2026-12-18 审查清理：
  - 编辑器：`moveDraftTo` 移除基于渲染闭包的外层同位置提前返回，仅由函数式更新内部判断，避免同批次多次更新时用过期草稿丢弃后续位置变化；删除 `PreviewTemplate` 未使用的 `outputType` 字段。
  - 通用排序层：删除无调用方的 `SortablePoint`、碰撞参数 `pointer`、拖拽事件 `activeId` / `overId` / `delta`、`SortableItemState.isSorting`、`SortableGroup` 的 `strategy` 属性与多余策略导入（固定无位移策略）、`SortableProvider.collisionDetection` 可选回退（改为必填，移除 `closestCenter` 回退）、`activationDistance` 属性（固定 4px 激活距离并提升为模块级稳定选项，避免每次渲染重建传感器）及 `SortableOverlay.className` 与 `cn` 导入；删除碰撞收集循环中冗余的 `container.disabled` 判断（dnd-kit 传入的 `droppableContainers` 已由 `getEnabled()` 过滤）；更正注释为仅支持指针拖拽、无键盘等价拖拽操作。
  - 死代码与文档：删除仅测试引用的 `iconLabelOf` 导出及对应测试断言；更正 `hasMenuPlacement` 注释「分组与位置」；`specs/platform/admin-console.md` 规则 8 审计动作补充 `prompt_template.reorder`，`prisma/schema.prisma` 审计动作注释同步补充（无数据库迁移）。
  - 自动化校验：`npm run typecheck`、`npm run lint`（0 errors，9 条既有 warnings）、web 相关 3 文件 56 用例、web 架构边界 7 文件 56 用例、服务端相关 2 文件 110 用例、`npm run check:spec-links`（632 条链接 / 1473 处路径引用）、`git diff --check` 通过。浏览器复验（本地 dev 3000，临时无头 Chrome 编辑模板打开入口预览）：拖动草稿条目浮层出现并实时重排，`Esc` 取消后恢复原位且 Sheet 保持打开、未弹出放弃修改确认框，控制台错误 0；未执行真实保存写入。状态保持「已确认」，待用户人工验收与提交确认；未提交、未推送。
