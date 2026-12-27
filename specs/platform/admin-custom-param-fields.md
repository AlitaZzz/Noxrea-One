# 模型本地自定义参数与顶层透传（Model Local Custom Params）

状态：已实现（2026-12-22 用户指示「把 Spec 状态改为已实现」；实现与审查修复随 `c3fd442d` 提交并推送。2026-12-22 用户回复「确认，三项都按你说的做」确认改为模型本地完整定义与顶层原样透传，并移除全局定义 / 表 / 页面 / 映射与两份迁移；实现进度与验证结果见「当前状态」）

## 目标

让管理员在渠道模型配置中直接为单个模型定义额外的前台参数，前台参数面板自动展示、提交校验并**按字段名原样透传到上游请求体顶层**，无需修改代码，也不需要全局定义、绑定或字段映射。以「图片输出格式（png / jpg → `output_format`）」和「文本思考级别（low / medium / high → `reasoning_effort`）」作为必须通过的验收样例。

## 范围

### 范围内

- 渠道模型本地自定义参数定义：`ParamSchema.customFields` 直接保存该模型完整、自包含的字段定义（`key`、中英文名称、控件类型、选项与双语选项标签、默认值及类型专属配置）。不同模型可各自定义同名但配置不同的字段，互不影响；修改立即作用于该模型自身。
- 顶层原样透传：自定义参数 `key` 即上游请求体顶层字段名；用户提交的值（规范化后的字符串 / 数值 / 布尔）以 `body[key] = value` 原样写入上游请求体顶层，不做选项值改写、不写嵌套路径、不支持省略分支。
- 移除全局自定义参数定义：移除全局定义表 / 页面 / API / service / 快照字段 / 审计动作 / Admin 错误码 / 相关共享类型与 i18n / 两份迁移，并回收开发库与测试库中的 `custom_param_fields` 表及迁移记录。
- 前台链路沿用同一份生效 schema：目录交集与标签、生成面板控件、参数归一化、提交校验、任务 `config` 与运行时请求构建。
- 管理端：在渠道模型抽屉「前台能力」页签内新增 / 编辑 / 删除本地自定义参数；参数映射页签不再包含自定义字段映射；请求预览与请求体包含自定义字段顶层透传结果。
- 执行快照冻结生效 `paramSchema`，运行时按快照顶层透传自定义字段。

### 非目标

- 不提供全局自定义参数定义、跨模型复用、独立管理页面 `/admin/custom-param-fields`、绑定 / 定义引用或定义修改的引用保护。
- 自定义参数不进入 `executionConfig.mappings`：不支持「映射到其他上游字段名」、嵌套 `target`、`valueMap`、`omitFalse`、`sizeMode` / `sizeTable` / `pair` / `byVideoMode`；自定义参数行不再出现在参数映射编辑器。
- 仅支持七种标量控件 `select` / `segmented` / `switch` / `number` / `slider` / `text` / `textarea`；不包含多选、对象、数组、文件、颜色、富文本、日期时间等新控件。
- 自定义字段不能替代或修改内置规范字段语义（含 `ratio` / `resolution` / `videoMode` / 参考素材字段 / 图片 `auto` 等特殊逻辑）；不能使用素材字段类型，也不能设置 `managedByModes`。
- 不提供按表达式的条件映射、参数联动 / 显隐依赖、字段分组、字段或选项说明文案、按对外模型或线路覆盖 schema；不支持按渠道模型覆盖自定义字段文案（字段定义本身即模型本地）。
- 不改变协议运行时对上游响应、轮询、取消、流式解析的行为；不改变选路冷却规则。
- 不将自定义参数用于密钥、Token 等敏感值：参数值会进入任务 `config`、上游请求体与管理端预览，不属于秘密存储。
- 不保留旧全局定义 / 绑定 / 自定义映射数据与旧执行快照兼容；不迁移旧模型或旧任务。
- 不为内置字段新增数据化标签体系；内置字段继续使用现有 i18n 文案。

## 术语

- 本地自定义参数（`CustomParamField`）：渠道模型 `paramSchema.customFields` 中的条目，完整保存字段的全部元数据；归属当前渠道模型，不跨模型共享。
- 生效 schema：共享物化函数 `materializeParamSchema(capability, schema)` 将 `schema.fields`（内置规范字段）与 `schema.customFields`（本地自定义参数）按统一字段顺序合成的完整 `ParamSchema`（`{ version: 1, fields }`）。目录、预览、交集、提交校验与请求构建均消费生效 schema。
- 顶层透传：请求构建读取生效 schema 中自定义字段的 `key`，将 `values[key]`（`undefined` 除外）原样写入上游请求体顶层同名字段。

## 与既有 Spec 的关系

- 渠道、渠道模型、对外模型、选项、线路的基础管理规则、校验框架、交集 / 映射覆盖 / 请求预览、审计写入、用户目录与生成提交、平台执行与出站安全继续由 [admin-channels-models.md](admin-channels-models.md) 规则 1–20 约束，本 Spec 不重复其正文。
- 本 Spec 规则 1–9 定义模型本地自定义参数的新增规则，并扩展以下既有条款：
  - 规则 4「前台语义字段与视频模式」：`ParamSchema.customFields` 为本地完整定义；生效 schema 物化与统一字段顺序包含本地自定义字段。
  - 规则 6「渠道模型（加入、移出、保存、删除）」：保存校验校验本地自定义字段结构、`key` 冲突（内置字段 / `constants` / 内置映射顶层目标）；`mappings.source` 仍仅允许内置规范字段。
  - 规则 8「前台能力交集、映射覆盖与请求预览」：交集处理本地自定义字段及其标签 / 类型差异；自定义字段不计入映射缺失；预览包含自定义字段样例值与顶层透传。
  - 规则 11「管理页面（`/admin/channels`）与交互」与规则 20「渠道模型抽屉重设计与组件化」：移除自定义参数独立页面与导航；自定义参数在渠道模型抽屉内管理，映射页签仅含内置字段。
  - 规则 13「用户模型目录与生成提交契约」：目录 `schema` 可包含物化后的本地自定义字段及其标签；生成提交沿用通用 schema 校验。
  - 规则 15「平台请求构建、协议运行时、出站与参考素材」：执行快照冻结生效 `paramSchema`；请求构建对自定义字段执行顶层原样透传。
- 上述扩展在用户确认本 Spec 后同步把 [admin-channels-models.md](admin-channels-models.md) 对应条款改为引用本 Spec 规则编号与标题。

## 业务规则

1. 模型本地自定义参数契约与范围：
   - 共享类型：
     - `ParamFieldType` 增加 `text`、`textarea`；`ParamField` 增加可选 `labels?: { zh: string; en: string }`、`optionLabels?: Record<string, { zh: string; en: string }>`、`maxLength?: number`。
     - `CUSTOM_PARAM_TYPES = ["select", "segmented", "switch", "number", "slider", "text", "textarea"]`，`CustomParamFieldType` 取其中值；`isCustomParamFieldType` 保留用于校验。
     - `CustomParamOption = { value: string | number; labelZh?: string; labelEn?: string }`。
     - `CustomParamField = { key: string; labelZh: string; labelEn: string; type: CustomParamFieldType; options?: CustomParamOption[]; default: ParamFieldValue; maxLength?: number; min?: number; max?: number; step?: number; unit?: string }`。
     - `ParamSchema = { version: 1; fields: ParamField[]; customFields?: CustomParamField[]; fieldOrder?: string[] }`；`fields` 仍只保存内置规范字段，`customFields` 保存本地完整定义（可选，缺省等价于空数组），`fieldOrder` 同时覆盖内置字段与自定义字段。
   - 移除共享的全局类型与字段：`CustomParamBinding`、`CustomParamFieldRecord`、`CustomParamFieldCreateInput`、`CustomParamFieldUpdateInput`、`CustomParamFieldConfig`，以及 `ChannelsSnapshot.customParamFields`、`ChannelsGraph.customParamFields`。`ChannelsSnapshot` / `ChannelsGraph` 不再返回或携带全局自定义参数定义。
   - `customFields` 中每个条目的 `key` 在本地 `customFields` 内唯一，且不得与任一能力的 `CANONICAL_FIELDS` 字段键、保留结构字段或不安全段名冲突（规则 3）；`customFields` 为空或全部为有效定义时不影响内置字段行为。
   - 本地自定义字段全部包含在渠道模型记录 `channel_models.param_schema` JSON 中，无独立表、无 id、无 `createdAt` / `updatedAt`，按 `customFields` 数组顺序（默认追加顺序）保存；字段定义随渠道模型保存事务一起写入，无单独 CRUD 接口与审计动作。
   - 变更或删除渠道模型本地自定义字段仅影响该模型后续的新任务；已提交任务的执行快照与 `config` 不变。

2. 字段类型与配置约束（共享校验函数，客户端与服务端使用同一实现，不依赖外部定义）：
   - `key` 约束见规则 3；`labelZh` 与 `labelEn` 均为必填，去首尾空白后 1–32 字符，否则 `custom_param.label_invalid`；保存时 trim。
   - 类型值仅为 `select | segmented | switch | number | slider | text | textarea`；其他类型（含 `refImages` 等素材类型）返回 `param.type_invalid`。
   - `select` / `segmented`：
     - `options` 为 1–50 项数组；每一项包含 `value` 与可选的显示标签对 `labelZh` / `labelEn`。`value` 必须同为字符串或同为整数：字符串去首尾空白后 1–64 字符（不得为 `__proto__` / `prototype` / `constructor`），整数为 1–2147483647 的正安全整数；数组内按 `String(value)` 比较不得重复（沿用 `sameOption` 口径）。`labelZh` / `labelEn` 若填写则都必须为去空白后 1–32 字符（可同时省略）。`labelZh` 与 `labelEn` 只填写其一返回 `custom_param.option_label_invalid`。
     - `default` 必填且必须与某一选项相等（按实际选项值归一，保存时写入匹配到的实际选项值）；选项为空 / 值非法 / 重复 / 默认值不在选项中分别返回 `param.options_empty`、`param.options_invalid`、`param.options_duplicate`、`param.default_invalid`。
     - 类型专属配置仅保留 `options` 与其选项标签、`default`；不适用属性丢弃（如 `maxLength` / `min` / `unit`）。
   - `switch`：`default` 必须为布尔值，否则 `param.default_invalid`；不适用属性丢弃。
   - `number` / `slider`：`min`、`max`、`step`、`default` 必须为有限数值，`min ≤ max`，`default ∈ [min, max]`，`step > 0`；否则 `param.range_invalid` / `param.step_invalid`。`unit` 可选，若提供则去首尾空白后 1–16 字符的字符串，否则 `param.schema_invalid`；不适用属性丢弃。
   - `text` / `textarea`：
     - `maxLength` 必填，为正整数且 1–8192，否则 `custom_param.max_length_invalid`。
     - `default` 必填，必须为字符串，可为空字符串 `""`，长度（按字符数）不得超过 `maxLength`，保存时不去除首尾空白；否则 `param.default_invalid`。
     - 类型专属配置仅保留 `maxLength` 与 `default`；不适用属性丢弃（如 `options` / `min` / `max` / `step` / `unit`）。
   - 保存时按类型仅落库适用属性，丢弃未知 / 不适用属性；校验函数返回 `ValidationIssue[]`，管理端按既有 `validationMessage` 机制本地化展示，服务端映射为 422 `common.invalid_request`。
   - 新增客户端与服务端共用函数：本地自定义字段校验（可暂定 `validateCustomParamField(field, context?)`，返回 `ValidationIssue[]` 并带字段内定位信息）、归一化（`normalizeCustomParamField`）与 `CustomParamField` 结构解析；均不查询或引用任何全局定义。

3. `key` 约束与冲突校验（`key` = 上游请求体顶层字段名）：
   - 格式：去首尾空白后不做额外改写，匹配 `^[a-z][a-zA-Z0-9_]{0,39}$`（1–40 字符：小写字母开头，可含大写 / 小写字母、数字与下划线，支持 `output_format`、`reasoning_effort` 等上游蛇形字段名；不含点、方括号、连字符等路径字符）；违规返回 `custom_param.key_invalid`。
   - 保留名：不得等于任一能力 `CANONICAL_FIELDS` 的字段键（含仅用于映射的 `videoMode` / `refImages` / `refVideos` / `refAudios`），不得为 `model`、`prompt`、`messages`、`content` 等结构保留名，也不得为 `__proto__` / `prototype` / `constructor` 等不安全段名；违规返回 `custom_param.key_reserved`。
   - 同一 `paramSchema.customFields` 内 `key` 重复返回 `param.field_duplicate`；`schema.fields` 内重复或内部非法沿用既有 `validateParamSchema` 规则。
   - 与执行配置冲突（在保存渠道模型时由 `validateChannelModelFields` 统一校验）：
     - 自定义 `key` 不得与 `executionConfig.constants` 的顶层键同名（自有属性比较，空键忽略），否则返回 `custom_param.key_conflict`。
     - 自定义 `key` 不得与内置规范字段映射写入的请求体顶层字段名冲突：对每条内置字段映射，取其 `target` 的首个路径段（`single` / `array` / `array[]` / 协议目标 / `slot:*` 等；`pair` 取两个目标各自首段；`byVideoMode` 取每个分支的 `target` 或 `pair` 首段）；空 `target` 跳过；`content[]` 的 `target` 是 `content[]` 项内字段名，不占请求体顶层，不参与本冲突。命中返回 `custom_param.key_conflict`。
   - 新增 / 调整的校验问题码（`shared/channels.ts` 与中英文 `validation.*` 文案）：`custom_param.key_invalid`、`custom_param.key_reserved`、`custom_param.key_conflict`、`custom_param.label_invalid`、`custom_param.option_label_invalid`、`custom_param.max_length_invalid`；沿用既有 `param.type_invalid`、`param.options_empty`、`param.options_invalid`、`param.options_duplicate`、`param.default_invalid`、`param.range_invalid`、`param.step_invalid`、`param.schema_invalid`、`param.field_duplicate`、`param.field_order_invalid`。

4. 生效 schema、预设与统一字段顺序：
   - 统一字段顺序契约、校验、归一化与预设匹配以 [admin-channels-models.md](admin-channels-models.md) 规则 4「前台语义字段与视频模式 · 统一字段顺序」为准：`fieldOrder` 同时覆盖 `schema.fields` 与 `schema.customFields` 的 key；保存归一化恒写出覆盖全部启用 key 的完整顺序；未提供时默认顺序为内置规范字段（按规范顺序）在前、本地自定义字段按 `customFields` 数组顺序在后；`validateParamSchema` 对重复 / 未知 / 缺失 / 未启用 key 返回 `param.field_order_invalid`。
   - `schemaPresetKeyFor(schema, capability)`：在 `customFields` 非空、内置字段内容与预设不一致或生效顺序与预设字段 key 顺序不一致时返回 `custom`。
   - `storedSchemaFieldOrder(schema)` 读取 `schema.fields` 与 `schema.customFields` 的 key（按当前顺序推算默认顺序）；`withPreservedSchemaSelections(presetSchema, currentSchema)` 在切换内置预设时保留当前 `customFields` 完整定义的克隆（含相对顺序）与仍启用字段的相对顺序，新增内置字段按预设顺序追加到末尾；预设切换不丢失自定义字段，也不生成自定义映射行。
   - 共享物化函数 `materializeParamSchema(capability, schema)`（移除 `definitions` 参数）：输出 `{ version: 1, fields }`，按 `fieldOrder`（失效 / 重复 key 丢弃后按默认顺序补齐）排序；每个本地自定义字段转换为完整 `ParamField`：
     - `key`、`type`、`label = labelZh`、`labels = { zh: labelZh, en: labelEn }`、`default`、`options`（仅 `select` / `segmented`，为实际选项 `value` 数组）与 `optionLabels`（仅当选项配置了双语标签时按 `String(value)` 建立 `{ zh, en }` 映射；校验保证 `labelZh` / `labelEn` 成对存在且非空，未配置标签的选项不写入）、`maxLength`、`min`、`max`、`step`、`unit` 按类型输出；不设置 `managedByModes`。
     - 不再存在物化时按全局定义合并标签或裁剪选项的步骤；本地定义即最终配置。
   - 移除 `effectiveParamSchemaFieldOrder` / `sortCustomParamFields` / `channelCapabilityOf` / `optionCapabilityReport` 等函数中的 `definitions` 参数或全局 `customParamFields` 上下文；相关函数只根据模型自身 `paramSchema` 工作。
   - 所有需要完整 `ParamField` 的共享函数（`intersectCapabilitySchema`、`buildChannelModelPreview`、目录、提交校验、管理端展示 / 预览）消费物化后的生效 schema；不得把 `CustomParamField` 直接当作 `ParamField` 参与交集或渲染。
   - 保存读取：服务端 `parseParamSchema` 解析本地完整 `customFields` 与 `fieldOrder`，仅接受符合规则 1 / 2 结构的条目；旧全局绑定格式（缺 `labelZh` / `labelEn` / `type` 等完整定义属性）或非法条目不物化、不导致读取崩溃（读取时忽略），保存时重新按规则 2 / 3 严格校验并写入归一化结果；`normalizeParamSchemaForSave(schema, capability)` 保留 `customFields` 输入顺序，按类型剥离不适用属性，`default` 对齐实际选项值，trim 标签与 key，内置 `fields` 仍按规范顺序归一。

5. 顶层透传、执行快照与请求预览：
   - `validateMapping`、`validateExecutionConfigInput`、`validateChannelModelFields` 移除 `customSources` / `definitions` 参数：`executionConfig.mappings` 的 `source` 仅允许 `CANONICAL_FIELDS[capability]` 的内置字段键（含 `videoMode` / 参考素材）；以自定义字段 key 或其他未知键作为 `source` 返回 `exec.mapping_source_invalid`。映射结构、`valueMap`、`omitFalse`、嵌套 `target` 内置字段逻辑保持不变。
   - 请求体构建（管理端预览与运行时共用 `buildChannelModelRequestBody`，入参 `paramSchema` 为生效 schema）：
     - 读取 `paramSchema` 中带 `labels` 的自定义字段（或等价的本地自定义字段列表），按 `key` 读取 `values[key]`；`undefined` 跳过；否则以自有属性安全写入请求体顶层 `body[key] = value`，**原样保留类型与值**（`select` / `segmented` 发送选项 `value`，`switch` 发送布尔，`number` / `slider` 发送数值，`text` / `textarea` 发送字符串），不查映射、不做 `valueMap`、不拆分嵌套路径、不提供 `omitFalse`。
     - 写入顺序：自定义字段顶层值先写入；随后写入 `constants`、`model` 与结构字段（`prompt` / `messages` / `content`）及内置规范字段映射；后写覆盖先写，保证即使在未通过校验的草稿预览中，保留结构字段、`constants` 与内置映射也不会被冲突的自定义 key 覆盖。保存时冲突已由规则 3 拒绝，正常运行期不存在冲突。
     - 内置字段映射遍历保持既有行为；删除原「自定义字段走 single + valueMap + omitFalse + setNestedValue」分支；内置字段未消费警告只检查 `schema.fields`（内置字段），不把自定义字段误判为未消费 / 未映射。
     - 不新增 `paramSchema` 时（如直接调用且未传）不输出自定义字段，仅按内置逻辑构建。
   - 执行快照（`server/services/platform/snapshot.ts`）：
     - `ExecutionSnapshot` 新增 `paramSchema`，在 `buildExecutionSnapshot` 时冻结提交那一刻渠道模型的**生效 schema**（`materializeParamSchema(cm.capability, cm.paramSchema)` 的 clone，含自定义字段完整 `ParamField`）。
     - `parseExecutionSnapshot` 校验并返回 `paramSchema`（形状合法：`version = 1`、`fields` 数组、字段结构基本合法）；缺少 `paramSchema` 的旧快照按既有旧格式任务失败 `generation.legacy_task_unsupported` 处理，不做兼容分支。
     - 运行时 `server/services/platform/protocols.ts` 的 `buildTaskUpstreamRequest` 从 `snapshot.paramSchema` 传入 `buildChannelModelRequestBody`（`paramSchema: snapshot.paramSchema`），使用快照冻结的定义对新任务顶层透传自定义字段；不读取渠道模型实时记录。
   - 请求预览（`buildChannelModelPreview` / `ChannelRequestPreview.tsx`）：先物化当前草稿的生效 schema（含本地自定义字段），样例值包含自定义字段默认值，再按同一请求构建函数输出顶层透传后的请求体；请求预览与 JSON schema 展示生效 schema 的顺序与标签；自定义字段不产生「未配置映射」警告。
   - 映射覆盖：`mappingCoverage` 与 `coverageForChannelModel` 仅检查内置规范字段（`schema.fields` / `CANONICAL_FIELDS`），自定义字段不参与缺失映射统计与警告；自定义字段仅配置在 `paramSchema` 中，不写入 `normalizeExecutionConfig` / `buildExecutionTemplate` 的默认映射，切换协议重建模板不影响自定义字段与既有无冲突内置映射。
   - 从其他渠道模型复制执行配置沿用既有行为：只复制 `executionConfig` 并按目标模型草稿过滤非法 / 未启用内置字段映射（自定义字段没有映射，无需过滤）；`ChannelMappingEditor` 不接收也不渲染自定义字段行。

6. 前台展示、目录交集与生成提交：
   - 用户目录 `GET /api/models` 继续由各前台选项的用户可用线路渠道模型的生效 schema 经 `intersectCapabilitySchema` 求交集：
     - 本地自定义字段与内置字段按同一规则参与：某来源未启用（`customFields` 无此 key）则字段不出现在交集；各来源 `type` 不一致时弃用该字段（模型本地定义不再保证同 key 同类型）。
     - `select` / `segmented` 取选项交集（空交集弃用字段）并沿用默认值回退规则；`number` / `slider` 取最窄区间与步长对齐；`switch` 默认值不一致取 `false`；`text` / `textarea` 取各来源最小 `maxLength`，默认值优先取首个来源，超出交集上限时按来源顺序取首个长度不超过上限的来源默认值，均超出时按字符（code point）截断至上限。
     - `labels` 与 `optionLabels` 取基准来源（首个来源）并裁剪掉不在交集选项中的 `optionLabels` 键；类型不一致被弃用的字段不输出。内置字段无 `labels` 时继续走 i18n。
   - 目录 schema 中的自定义字段仅包括对应前台选项实际可见的字段及其当前本地定义标签 / 选项，不返回未启用模型的定义、映射目标、渠道 / 线路或协议信息，也不存在全局定义数据。
   - 标签解析沿用既有共享 / 前端约定：字段显示名称按当前界面语言（`zh` / `en`，未知语言回落 `zh`）优先取 `field.labels[locale]`，缺失时回落 `t("param.<key>", { defaultValue: field.label })`；选项显示名称在 `field.optionLabels[String(option)]` 存在时按当前语言取值，缺失时沿用既有行为（图片 `ratio` 的 `auto` 特判、内置 `segmented` 的 `param.options.<key>.<value>` i18n、`select` 的原始值）。本地自定义字段带 `labels` 时优先使用数据标签，不依赖 `param.<key>` i18n 键。`toParamFieldViews`、`ParamFields` / `ParamSummary`、管理端 `channels-meta` 与各预览使用同一解析规则。
   - 用户端图片 / 视频 / 文本生成参数浮层经 `GenerationParamsPopover` → `ModelParamFields` 按生效 schema 字段渲染，本地自定义字段自动出现并按类型展示（`segmented` 始终使用按钮组；`select` 在选项 ≤4 项且标签 ≤12 字时用按钮组，否则使用下拉，沿用现有阈值；`slider` / `number` 使用共享 `NumberInput`；`switch` 使用开关；`text` 使用单行输入框，`textarea` 使用多行文本域，均受 `maxLength` 限制并保留输入值原样）。`fieldDefaults`、`normalizeParamFieldValue`、`buildParamSubmission`、`gen-settings-normalize` 按 schema 通用处理自定义字段：缺省取 `default`，切换模型 / 选项时移除不在新 schema 的键，自定义字段值随节点生成设置持久化。
   - 生成提交 `POST /api/generate/task` 沿用 `normalizeSchemaParams`：`params` 允许键为目录交集生效 schema 的非 `managedByModes` 标量字段（含本地自定义字段）；未知键、类型不符、不在选项内、越界、非布尔、非字符串或超 `maxLength` 均返回 422 `generate.invalid_params`；缺省字段填入默认值；规范化后的用户参数写入任务 `config`（含自定义字段）。提交后执行按规则 5 从任务 `config` 取值并顶层原样透传上游，执行期不读取任何全局定义表。
   - 视频模型上的自定义字段为普通标量参数，与 `videoMode` 及参考素材约束相互独立，参与相同的 schema 交集、展示、提交校验与顶层透传。

7. 管理界面（渠道模型抽屉内本地管理）：
   - 移除独立管理页面 `/admin/custom-param-fields`、其路由、AdminShell「配置」分组中的自定义参数导航项、`features/admin/custom-param-fields/*` 页面组件与 `features/admin/index.ts` 导出、`features/admin/api.ts` 的全局定义 CRUD 方法、`features/admin/types.ts` 的全局定义响应类型与 `AdminShell` / i18n 中的导航与页面文案。
   - 渠道模型抽屉「前台能力」页签（布局与组件约定以 [admin-channels-models.md](admin-channels-models.md) 规则 20「渠道模型抽屉重设计与组件化」为准）：
     - 已开放参数列表继续统一排序内置与本地自定义字段（拖拽手柄、展开配置折叠、错误定位均沿用；上移 / 下移按钮已按 [admin-channels-models.md](admin-channels-models.md) D17 移除）；本地自定义字段摘要展示当前语言名称、`key`、类型与选项 / 范围 / 长度摘要。
     - 已开放参数中的内置字段配置保持既有规则；本地自定义字段展开后直接编辑完整定义（字段名 `key`、`labelZh`、`labelEn`、类型；`select` / `segmented` 选项与双语选项标签及默认值；`number` / `slider` 的 `min` / `max` / `step` / `unit` / `default`；`switch` 默认值；`text` / `textarea` 的 `maxLength` 与默认值），或通过抽屉内编辑表单（`Dialog` 或同页签内表单，使用 `components/ui` 的 `Field` / `Input` / `Select` / `Switch` / `NumberInput` / `Textarea` / `Button` 等 shadcn 组件，不使用原生 `title`）修改并实时写入草稿。修改 `type` 时重置为新类型适用配置，修改 `key` 时同步更新 `fieldOrder` 中对应位置并清除旧 key 的自定义错误状态。
     - 「可添加参数」Card 保留内置参数可添加区（未开放内置规范字段，点击添加按既有规则生成字段种子并追加到 `fieldOrder` 末尾、展开配置）；不再有全局自定义参数列表、`/admin/custom-param-fields` 链接或「管理自定义参数」入口。新增「自定义参数」区：展示当前模型的本地自定义字段（按 `customFields` 顺序，显示名称 / `key` / 类型 / 摘要）与「新增自定义参数」按钮；点击打开本地新增表单，保存后把完整定义追加到 `customFields` 末尾、把 `key` 追加到 `fieldOrder` 末尾并展开该字段；无自定义字段时给出简短 `Empty` / 说明。
     - 删除本地自定义字段（展开区删除按钮或取消勾选）从草稿 `customFields` 与 `fieldOrder` 中移除该 key 并关闭展开状态；不再需要清理自定义映射行（自定义字段不产生映射）。
     - 草稿阶段的本地新增 / 编辑使用与保存相同的共享校验（规则 2 / 3），保存时服务端再次完整校验；字段校验错误内联展示于对应输入（`AdminFieldError` / 字段错误态）并支持跨页签定位与聚焦；名称 / 选项 / 范围等错误不丢失草稿输入。
   - 渠道模型抽屉「参数映射」页签：
     - 映射行只包含内置规范字段：已开放内置字段按统一字段顺序排在前面，未开放的内置规范字段与 `managedByModes` 字段按 `CANONICAL_FIELDS[capability]` 顺序排在后面；不再显示自定义字段映射行、`valueMap` 自定义面板或 `omitFalse` 自定义开关。
     - 映射页签顶部或映射区提供简短说明：自定义参数按字段名原样透传到上游请求体顶层，无需映射配置。
   - 渠道模型抽屉「请求预览」页签：
     - 样例请求体包含生效 schema 中自定义字段默认值的顶层透传结果，修改自定义默认值 / 选项后预览实时更新；JSON schema 展开显示生效 schema（含 `customFields` 已物化的完整字段及标签）。
     - 字段摘要、渠道模型列表「开放 N 个参数」、映射缺项 Tooltip 使用生效 schema 与当前语言显示本地自定义标签与选项标签；映射缺项不把自定义字段计为缺失。
   - `SCHEMA_PRESETS` 与 `defaultChannelSchema` 仍只包含内置规范字段；预设下拉在含自定义字段或字段顺序与预设不一致时显示自定义；切换预设按规则 4 保留本地自定义字段与仍启用字段相对顺序。
   - 审计日志查看器移除 `custom_param.*` 动作与 `custom_param` 目标类型筛选项及中英文标签；渠道模型保存仍写既有 `channel_model.update` 审计（`before` / `after` 包含本地 `paramSchema.customFields` 定义摘要）。
   - 前台界面不新增按字段 key 编写的专用组件或管理员可见配置；标签按规则 6 解析，亮 / 暗主题与现有控件一致。

8. 全局实现移除、迁移删除与数据清理：
   - 代码移除：删除 `server/services/admin/custom-param-fields.ts`（全局定义 service）、`server/crud` 中相关全局 CRUD（如有）、`server/http/routes/admin.ts` 中 `/api/admin/custom-param-fields*` 路由、`server/schemas/admin.ts` 中全局定义请求 schema、`server/core/errors/codes.ts` 中 `admin.custom_param_not_found` / `admin.custom_param_key_conflict` / `admin.custom_param_in_use`、`server/core/database/constraint-names.ts` 中 `CUSTOM_PARAM_FIELDS_CAPABILITY_KEY_KEY`、`shared/admin.ts` 中 `custom_param.create` / `custom_param.update` / `custom_param.delete` 与 `custom_param` 目标类型、`prisma/schema.prisma` 中 `CustomParamField` 模型（并更新 `ChannelModel.paramSchema` 注释）后重新生成 Prisma Client。
   - 快照与读取：`getAdminChannelsSnapshot` 不再查询 / 返回 `customParamFields`；`updateAdminChannelModel` 移除定义读取 / 加锁（`lockReferencedCustomParamFieldsTx` / `loadCustomParamDefinitionsTx` / `referencedCustomParamKeys`）与 409 引用冲突逻辑，直接调用 `validateChannelModelFields(raw)` 与 `normalizeParamSchemaForSave(raw.paramSchema, capability)`；`server/utils/channel-config.ts` 删除全局定义解析函数（`parseCustomParamFieldConfig` / `toCustomParamFieldRecord` 等），保留本地 `paramSchema` 解析。
   - 删除迁移目录：删除 `prisma/migrations/20261222053010_add-custom-param-fields/` 与 `prisma/migrations/20261222061000_add-custom-param-fields-comments/`（不保留建表迁移，不新增删除表迁移）。
   - 数据回收（已获用户明确同意）：清理开发库 `leosa` 与测试库 `leosa_test` 中的 `custom_param_fields` 表（`DROP TABLE IF EXISTS "custom_param_fields"`）及 `_prisma_migrations` 中上述两条迁移记录；不修改其他表结构与无关数据。顺带清理开发库中上一轮走查 / 测试遗留的旧全局绑定格式 `channel_models.param_schema.customFields` 与以自定义字段为 `source` 的残留映射（仅移除无效旧格式条目，不触碰内置字段、映射与模型其他配置）；清理后 `prisma migrate status` 无待应用 / 已删除迁移差异。
   - 删除相关测试与 i18n：删除全局自定义参数页面 / 共享 / 服务端 / 路由测试文件与已无引用的 `admin.customParamFields`、`admin.customParamTypes`（若仍被本地类型标签使用则保留 `customParamTypes`）、导航 `customParamFields`、`admin.errors.custom_param_*`、审计 `custom_param.*` 等中英文文案；新增 `admin.channels.schemaEditor.custom.*` 本地编辑所需中英文文案；更新 `validation.*` 问题码文案。
   - 相关模块（`server/services/platform/catalog.ts`、`server/services/platform/protocols.ts`、`server/services/platform/snapshot.ts`、`server/services/agent/completion.ts` 等）同步移除全局定义参数 / 字段引用，改为消费模型自身 `paramSchema`。

9. 安全与边界约束：
   - 自定义 `key`、字符串选项值受规则 2 / 3 限制，避免 `__proto__` / `prototype` / `constructor` 等原型污染键；顶层透传写入请求体时使用自有属性安全写入（`Object.defineProperty` / 安全赋值，防止 `__proto__` 污染）；`constants` 与内置映射保持既有安全实现；参数值仅作为 JSON 数据写请求体，不拼接模板、不作为表达式求值、不渲染为 HTML。
   - 选项数量、字符串与文本长度（`maxLength`）、标签长度、数值有限性、请求体大小均受规则 2 限制；服务端始终重新校验，不信任管理端预校验或历史数据中的异常值。
   - 管理端接口仅 admin 可访问且 `no-store`；用户目录只暴露生效字段的展示所需 schema 信息（key、类型、选项、默认值、标签、范围、最大长度），不暴露映射目标、渠道 / 线路或后台信息；审计与日志不包含凭据（自定义参数不承载凭据）。
   - 自定义参数值随任务 `config` 保存并可能展示在任务详情中，不应用于密钥 / Token / 隐私数据；需要秘密传递的参数不在本功能范围。
   - 自定义字段定义随渠道模型保存，单个模型 `customFields` 数量与长度受请求体 256 KiB 上限整体约束；生效 schema 物化、目录交集与提交校验按模型数量线性处理，无全局定义表查询。

## 异常与边界

- 未登录 401、非 admin 403；`/api/admin/custom-param-fields*` 接口与 `/admin/custom-param-fields` 页面已移除（404），导航不再出现自定义参数入口。
- 字段校验：`key` 格式非法 `custom_param.key_invalid`；与任一内置字段键 / 保留结构名 / 不安全段名冲突 `custom_param.key_reserved`；本地自定义字段间重复 `param.field_duplicate`；标签缺失 / 超长 `custom_param.label_invalid`；选项空 / 非法 / 重复 / 默认值不在选项 / 选项标签只填一种语言分别 `param.options_empty`、`param.options_invalid`、`param.options_duplicate`、`param.default_invalid`、`custom_param.option_label_invalid`；`number` / `slider` 的 `min > max`、默认值越界、`step ≤ 0`、`NaN` / `Infinity` 拒绝；`switch` 默认值非布尔拒绝；`text` / `textarea` 的 `maxLength` 非正整数或超上限、默认值为非字符串或超 `maxLength` 拒绝，空字符串默认值允许。
- 执行配置冲突：自定义 `key` 与 `executionConfig.constants` 顶层键同名，或与任一内置映射写入的请求体顶层字段名同名（含 `pair` 两个目标与 `byVideoMode` 分支目标首段）返回 `custom_param.key_conflict`；空 `target` 不参与冲突；`content[]` 项内 target 不参与顶层冲突；保存失败返回 422 `common.invalid_request`，管理端跨页签定位到前台能力对应字段并内联提示。
- 映射边界：以自定义字段 key 作为映射 `source` 保存返回 `exec.mapping_source_invalid`；内置字段映射的既有校验、`valueMap`、`omitFalse`、嵌套 `target`、像素对照与 `byVideoMode` 行为不变。
- 顶层透传边界：值为 `undefined` 时不下发；值为 `false` / `0` / `""` 时按原值下发（不省略假值）；`text` / `textarea` 保留首尾空白原样发送；请求体顶层只写入自定义字段本身，不创建嵌套对象；未通过校验的草稿预览中若冲突，`constants`、结构字段与内置映射后写覆盖自定义值。
- 交集边界：某条生效线路未启用该自定义字段时，交集 schema 不包含该字段，前端不展示，直接提交返回 422 `generate.invalid_params`；同 key 在各来源类型不一致时弃用该字段；选项交集为空弃用；缺省自定义参数由服务端 / 前端按默认值补齐；非法类型 / 非法选项 / 越界数值 / 超长文本返回 422。
- 快照与切换：快照冻结生效 `paramSchema`；提交后修改或删除自定义字段不影响进行中任务的透传；缺少 `paramSchema` 的旧快照任务按 `generation.legacy_task_unsupported` 失败；切换能力 / 协议按既有规则重置映射模板，不删除 `paramSchema.customFields` 与 `fieldOrder`（草稿内保留本地自定义字段）；切换预设保留自定义字段；`customFields` 全部删除后 `fieldOrder` 仅含内置字段。
- 统一字段顺序边界：未提供 `fieldOrder` 时按默认顺序（内置在前、自定义按 `customFields` 数组顺序在后）；`fieldOrder` 含未知 / 未启用 / 重复 key 保存返回 `param.field_order_invalid`；物化时丢弃失效 / 重复 key 并按默认顺序补齐，不崩溃；仅调整顺序不改变定义、映射或值。
- 历史数据：旧全局绑定格式的自定义字段条目与残留自定义映射不被物化、不进入生效 schema；保存时按新校验拒绝并需管理员移除 / 修正；测试库与开发库按规则 8 清理旧表与迁移记录。

## 验收标准

以下验收样例为必须通过的端到端场景；数据值与名称以样例为准，实际文案遵循中英文 i18n 与保存值。

### 样例 A：图片输出格式（`output_format`）

- 渠道模型 A（image）本地自定义字段：`key = "output_format"`（即上游请求体顶层字段名）；`labelZh = "输出格式"`，`labelEn = "Output format"`；`type = "segmented"`；选项 `png`（中文 / 英文标签 `PNG`）、`jpg`（中文 / 英文标签 `JPG`）；默认 `png`。
- 渠道模型 B（image）本地自定义字段：同名字段 `key = "output_format"`，但仅需选项 `png`（或自定义另一套选项 / 标签，互不影响），默认 `png`。
- 管理端与服务端：A、B 保存后 `channel_models.param_schema.customFields` 各自保存完整定义（无全局定义 ID、无绑定 / 映射）；请求预览默认请求体顶层含 `"output_format": "png"`，切换样例值为 `jpg` 后含 `"output_format": "jpg"`；`executionConfig.mappings` 中不存在 `source = "output_format"` 的行，若手动提交该映射返回 `exec.mapping_source_invalid`；若内置映射 `target` 顶层段或 `constants` 含 `output_format`，保存返回 `custom_param.key_conflict`。
- 前台与提交：关联到的图片前台选项 `GET /api/models` 返回的交集 schema 含 `output_format` 及双语标签；中文界面图片参数浮层显示「输出格式」分段 / 下拉控件与「PNG」「JPG」选项，英文界面显示 `Output format` 与 `PNG` / `JPG`；默认选中 `png`；选择 `jpg` 提交后请求 `params` 与任务 `config` 含 `output_format: "jpg"`，模拟上游请求体顶层收到 `"output_format": "jpg"`（选项 `value` 原样透传，不经过 `valueMap`）；A / B 同 key 但选项不同时交集仅保留共同选项（如仅 A 支持 `jpg` 时仅保留 `png`）；任一线路未定义该字段时目录不返回该字段，直接提交返回 422 `generate.invalid_params`。
- 模型隔离：修改或删除模型 A 的自定义字段不影响模型 B 的目录、预览与新任务；已提交任务按执行快照冻结的生效 schema 继续透传。

### 样例 B：文本思考级别（`reasoning_effort`）

- 渠道模型 C（text）本地自定义字段：`key = "reasoning_effort"`；`labelZh = "思考级别"`，`labelEn = "Thinking level"`；`type = "segmented"`；选项 `low`（中文「低」/ 英文 `Low`）、`medium`（中文「中」/ 英文 `Medium`）、`high`（中文「高」/ 英文 `High`）；默认 `medium`。
- 渠道模型 D（text）本地自定义字段：`key = "reasoning_effort"`；同名字段但可配置不同选项子集 / 标签（至少 `medium` / `high`，默认 `medium`），无需映射配置。
- 前台与提交：文本模型参数浮层显示「思考级别」/ `Thinking level`，中文界面选项显示「低 / 中 / 高」，英文界面显示 `Low / Medium / High`，默认「中」；选择「高」提交后 `params` 与任务 `config` 含 `reasoning_effort: "high"`，模拟上游 C 与 D 的请求体顶层均收到 `"reasoning_effort": "high"`（值原样透传，无 `valueMap`）；思考级别字段在一条线路未定义时从目录交集隐藏；模型 C / D 定义同时包含 `output_format`（类型不一致）时交集按类型不一致弃用该字段。

### 验收条目

1. **契约与本地定义**：`ParamSchema.customFields` 保存完整 `CustomParamField[]`；共享类型、快照、目录、交集、物化、预览、映射校验与请求构建全部改为模型本地定义；全局类型 `CustomParamBinding` / `CustomParamFieldRecord` / `CustomParamFieldCreateInput` / `CustomParamFieldUpdateInput` 与 `ChannelsSnapshot.customParamFields` 已删除；不会查询或返回全局定义。
2. **字段与 key 校验**：覆盖规则 2 / 3：非法 key（含大写开头、点号、方括号、下划线开头）、保留名 / 与任一内置字段重名（含 `videoMode` / 参考素材）、重复自定义 key、缺失或超长中英文标签、空 / 非法 / 重复选项、默认值不在选项、数值范围 / 步长非法、`switch` 默认非布尔、`text` / `textarea` 的 `maxLength` 与默认值非法、选项标签只填一种语言均返回对应问题码（中英文文案同步）；与 `constants` 顶层键或内置映射顶层目标（含 `pair` 与 `byVideoMode` 分支，排除 `content[]` 项内 target）冲突返回 `custom_param.key_conflict`；管理端内联错误并聚焦，服务端统一 422。
3. **输出格式样例（样例 A）**：在渠道模型抽屉内为模型 A、B 定义 `output_format` 完整字段 → 保存 → 前台图片面板展示（中英文标签、默认值）→ 提交 → 任务 `config` → 模拟上游请求体顶层收到原样值；`GET /api/models` 交集隐藏 / 选项交集 / 类型不一致弃用均验证；管理端请求预览与运行时请求体一致；自定义字段映射请求被 `exec.mapping_source_invalid` 拒绝。
4. **思考级别样例（样例 B）**：在抽屉内定义 `reasoning_effort` → 保存 → 文本参数浮层展示「低/中/高」与 `Low/Medium/High`、默认值 → 选择提交 → 模拟上游请求体顶层收到 `reasoning_effort` 原样值；中英文界面切换与目录交集验证通过。
5. **其他类型与顶层透传行为**：同一套共享实现覆盖 `select` / `segmented` / `switch` / `number` / `slider` / `text` / `textarea` 七种类型；`text` / `textarea` 验证单行输入框与多行文本域、`maxLength` 限制、默认值与空字符串、提交字符串原样透传和超长拒绝；`switch` 验证布尔 `true` / `false` 原样透传（`false` 不省略）、`number` / `slider` 数值原样透传与默认 / 越界 / 非法值校验；改字段 `key` 同步更新 `fieldOrder`；无映射行仍正常透传；运行时快照缺少 `paramSchema` 的旧任务按 `generation.legacy_task_unsupported` 失败。
6. **抽屉内管理与映射回归**：渠道模型抽屉「前台能力」页签内新增 / 编辑 / 删除本地自定义参数（无跳转链接、无全局定义列表），新增追加到 `fieldOrder` 末尾并展开，删除同时移除 `customFields` 与 `fieldOrder`；已开放参数中内置与自定义字段混合拖拽 / 上移 / 下移排序并立即反映到 `fieldOrder`、前台预览与 JSON schema；内置字段配置与预设切换保留自定义字段与相对顺序；`schemaPresetKeyFor` 在含自定义字段或顺序与预设不一致时返回 `custom`；参数映射页签只显示内置字段行，按已开放内置字段生效顺序在前、未开放内置字段在后，无自定义字段行 / 自定义 `valueMap` / `omitFalse`；从其他模型复制执行配置不产生自定义映射；切换协议后自定义字段仍在；请求预览、映射覆盖、未映射警告不把自定义字段计为缺失；管理端标签按当前语言显示；表单错误跨页签定位 / 聚焦；1280 宽度无横向溢出；亮暗主题正常；浏览器控制台无页面错误。
7. **全局实现移除与数据清理**：`/admin/custom-param-fields` 页面、导航、API 路由、service、Prisma 模型、约束常量、错误码、审计动作 / 目标类型与共享类型已删除；两份迁移目录已删除；开发库 `leosa` 与测试库 `leosa_test` 中 `custom_param_fields` 表及两条 `_prisma_migrations` 记录已回收，开发库旧全局绑定 / 自定义映射残留已清理，`prisma migrate status` 一致；中英文 i18n 无残留全局页面文案，校验文案完整。
8. **回归与隔离**：不创建自定义字段时，`defaultChannelSchema`、`SCHEMA_PRESETS`、内置字段、既有渠道 / 渠道模型 / 对外模型、目录交集、生成提交、执行快照、选路冷却与协议运行时行为不变；没有 `customFields` 的既有模型正常读取、保存与执行；自定义字段仅在同能力模型可见、不暴露映射 / 渠道信息；内置 `ratio` / 图片 `auto` / 素材字段 / `videoMode` / 视频模式约束不受影响；未知参数、非法参数仍返回 422 `generate.invalid_params`；既有内置测试全部通过。
9. **测试与检查**：共享、服务端（路由 / 服务 / 快照 / 运行时请求构建）、Web（`param-fields` / `ParamFields` / `AdminChannelsPage` / 抽屉本地自定义参数编辑 / 请求预览）测试覆盖规则 1–9、物化、冲突校验与样例 A / B；`npm run typecheck`、`npm run lint`、根 Vitest（`--maxWorkers=1`）与 `cd web` 的 Web 全量 Vitest（`--maxWorkers=1`）串行执行通过；`npm run check:spec-links` 通过；人工浏览器走查由用户确认。
10. **参数统一排序（沿用 2026-12-22 增补，已确认）**：`ParamSchema.fieldOrder` 覆盖内置与本地自定义字段混排；共享校验对重复 / 未知 / 缺失 / 未启用 key 返回 `param.field_order_invalid`（中英文文案），归一化恒写覆盖全部已启用字段的 `fieldOrder` 且按规范顺序存储内置字段；`materializeParamSchema`、`intersectCapabilitySchema`、目录、前台参数浮层顺序、管理端前台预览 / 请求预览 / JSON schema 均按生效顺序输出；未提供 `fieldOrder` 的既有模型默认顺序兼容；仅重排内置字段后 `schemaPresetKeyFor` 返回 `custom`；抽屉「前台能力」页签可拖拽移动任一已开放字段（内置与自定义混排；上移 / 下移按钮已按 [admin-channels-models.md](admin-channels-models.md) D17 移除），保存后刷新顺序持久；映射行按已开放内置字段生效顺序在前、未开放内置字段在后（引用 [admin-channels-models.md](admin-channels-models.md) 规则 4「前台语义字段与视频模式 · 统一字段顺序」与规则 20「渠道模型抽屉重设计与组件化」）；共享 / 服务端 / Web 回归测试覆盖上述行为；关闭页签或重新打开抽屉后草稿顺序保留。

## 决策记录

- 2026-12-22（前一版，已被本节后续决策取代）：用户确认全局定义 + 模型绑定 + 映射方案、独立页面、文本类型与双语选项标签；实现完成后，用户认为全局自定义参数定义、绑定与映射无必要，因为自定义参数跟随模型、不同模型差异大且定义什么就透传什么，公用场景少。
- 2026-12-22（当前有效，用户明确回复「确认，三项都按你说的做」）：
  1. 彻底移除全局自定义参数定义及表 / 页面 / API / service / 快照字段 / 审计动作 / 错误码 / 相关共享类型与文案，改为渠道模型本地完整定义（`ParamSchema.customFields: CustomParamField[]`）。
  2. 自定义参数严格 `key = 上游请求体字段名`，值作为请求体顶层字段原样透传；不做任何字段映射，不保留 `target` / `valueMap` / `omitFalse` 或自定义映射行；参数映射仅服务内置规范字段。
  3. 删除两份自定义参数迁移目录，并在开发库 `leosa` 回收 `custom_param_fields` 表与对应迁移记录（用户已同意开发库结构变更），同步清理测试库 `leosa_test`。

## 当前状态

2026-12-22（实现与验证进度，工作区未提交、未推送，状态保持「已确认」，待用户验收）：
- 已实现（已验证事实）：① 共享契约 `shared/channels.ts` 完成 `ParamSchema.customFields: CustomParamField[]` 本地完整定义、`materializeParamSchema`（输出含标签与选项标签的生效 schema）、`validateCustomParamField` / `normalizeCustomParamField` / `parseCustomParamField`、统一 `fieldOrder`、`validateChannelModelFields` 冲突校验（constants / 内置映射顶层目标）、仅内置字段的映射校验与 `mappingCoverage`、`buildChannelModelPreview` / `buildChannelModelRequestBody` 自定义字段顶层安全原样透传（先于 constants / model / 结构字段 / 内置映射写入），并删除全局自定义参数共享类型与 `ChannelsSnapshot.customParamFields`。② 服务端移除全局自定义参数 service / 路由 / schema / crud / 错误码 / 约束常量 / 审计动作 / i18n，`getAdminChannelsSnapshot` 不再返回全局定义，`updateAdminChannelModel` 直接按本地定义校验与归一化；执行快照冻结生效 `paramSchema`，`parseExecutionSnapshotResult` 将缺少 `paramSchema` 的旧快照判定为 `legacy_missing_param_schema`，生成与轮询按 `generation.legacy_task_unsupported` / 旧任务失败收口，`buildTaskUpstreamRequest` 使用快照 `paramSchema` 顶层透传。③ Web 移除 `/admin/custom-param-fields` 页面、导航、导出与 API 方法；渠道模型抽屉「前台能力」页签内提供本地自定义参数新增 / 编辑 / 删除与内联校验（`ChannelCustomParamDialog` / `ChannelSchemaEditor`），`channels-drafts.ts` 提供 `addCustomParamField` / `updateCustomParamField` / `removeCustomParamField` / `replaceSchemaForCapability` / `filterMappingsForDraft` 等草稿操作；修改 key 同步 `fieldOrder`，删除同时移除 `customFields` 与 `fieldOrder`；参数映射页签仅保留内置字段并展示顶层透传说明，请求预览与 JSON schema 实时反映本地自定义字段；中英文 `admin.channels.schemaEditor.custom.*`、`admin.channels.mapping.customParamsInfo` 与 `validation.custom_param_key_*` 等文案已补齐。④ 已删除两份自定义参数迁移目录；开发库 `leosa` 与测试库 `leosa_test` 的 `custom_param_fields` 表及对应 `_prisma_migrations` 记录已回收（当前两库均无该表），开发库旧全局绑定 / 自定义映射残留已清理。
- 自动化检查结果（已验证事实，均串行执行通过）：`npm run typecheck` 无诊断；`npm run lint` 0 errors（9 条既有无关 warnings）；根 Vitest（`--maxWorkers=1`）176 文件 / 2357 用例通过，3 个需外部依赖的集成文件 14 用例按既有配置跳过；Web 全量 Vitest（`--maxWorkers=1`）392 文件 / 4050 用例通过；`npm run check:spec-links` 通过（Markdown 链接 718 条，路径引用 1524 处）。两库 `prisma migrate status` 均报告 schema 已最新（14 条迁移全部已应用、无待执行、无已删除迁移残留）。测试覆盖共享契约与本地字段校验 / 物化 / 顶层透传、服务端保存 / 快照 / 轮询 / 请求构建与旧快照失败收口、Web 抽屉内新增 / 编辑（改 key 同步顺序）/ 删除 / 冲突内联错误 / 请求预览 / 映射页签仅内置字段。
- 浏览器走查（验证事实，开发环境 3000 Web / 9211 API，复用运行中 dev server；仅草稿操作，未点击保存以不改动开发库现有配置）：在现有图片渠道模型抽屉「前台能力」页签新增本地自定义参数 `output_format`（分段选择，PNG / JPG 选项，默认 JPG），草稿已开放参数变为 7 项并展开新字段卡；「请求预览」JSON 请求体顶层出现 `"output_format": "jpg"`，展开 JSON schema 可见物化后的 `labels` / `optionLabels` / `default`；「参数映射」页签显示「自定义参数按字段名原样透传到上游请求体顶层，无需映射配置。」说明且映射行仅 `quality` / `resolution` / `ratio` / `n` / `refImages`，无自定义字段行。随后编辑字段键为 `image_format`，字段卡与列表同步更新且无旧 key 残留；删除该字段后已开放参数回到 6 项；新增弹窗提交保留键 `quality` 时字段内联显示「字段键与内置字段或保留名冲突，请更换」，字段键 `aria-invalid=true` 并自动聚焦。走查结束关闭抽屉未保存，模型列表仍显示原有 6 项参数；当前页面加载后的控制台无新增错误（缓冲中较早的 HMR 编译错误均标注 from an earlier page load）。
- 未验证 / 待确认：本轮浏览器走查仅覆盖管理端抽屉草稿交互与预览，未在开发库保存新配置，也未执行前台参数浮层 / 提交 / 模拟上游端到端浏览器走查（由共享、服务端、Web 自动化测试覆盖）；需人工确认的验收项与最终用户验收待完成。代码未提交、未推送，Spec 状态保持「已确认」，全部验收通过、实现代码提交后再由用户确认是否设为「已实现」。

2026-12-22（后台审查修复补充）：按用户「检查一下后台，有没有bug，死代码，不需要向后兼容」完成审查并修复：① `shared/channels.ts` 将自定义字段校验 / 归一化 / 读取的多次解析合并为单次 `parseCustomParamFieldDefinition`（外部行为与问题码顺序不变）；② 移除 `customParamFieldToParamField` 中选项标签 `??` 回退与空标签跳过分支（规则 2 校验已保证选项标签成对存在且非空），同步修订规则 4 物化说明；③ 修复 `intersectCapabilitySchema` 文本类字段最小 `maxLength` 收缩后默认值可能超限的问题，同步修订规则 6 表述（优先首个来源默认值，超出交集上限时按来源顺序取首个合法默认值，均超出时按 code point 截断）；④ `PublicModelSheet` 能力锁定同时依据已保存线路与草稿线路。新增共享回归测试（文本交集默认值回退 / 截断与 `normalizeSchemaParams` 缺省通过）与 Web 回归测试；串行检查全部通过（`npm run typecheck`、`npm run lint` 0 errors / 9 条既有 warning、根 Vitest 176 文件 / 2358 用例、Web Vitest 392 文件 / 4051 用例、`npm run check:spec-links`）。规则 4 / 6 修订文字已于 2026-12-22 经用户确认；工作区未提交、未推送。

2026-12-22（状态更新）：用户指示「把 Spec 状态改为已实现」；全部实现与审查修复已随 `c3fd442d feat(platform): 切换用户端模型网关并完善渠道模型配置` 提交并推送至 `origin/main`，Spec 状态更新为「已实现」。
