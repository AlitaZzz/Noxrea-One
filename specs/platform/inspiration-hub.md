# 灵感订阅来源与灵感大厅（Inspiration Hub）

状态：已实现（2026-12-22 起草；同日用户确认「都按你建议的来，回写 Spec」，D1–D11 与同步 Worker 启动方式均按推荐方案确认并回写规则；同日按「开始实现」完成实现与验证；同日用户确认「扩展并实现」新增 `haohaoxue_prompts` 与 `youmind_readmes` 两类来源适配器并完成实现（D12）；2026-12-23 完成人工验收走查，实现随提交 `86e34c5f` 合并推送至 `main`，同日用户将状态设为「已实现」；2026-12-24 按 [public-home-login-modal.md](../web/public-home-login-modal.md) 规则 2「公开灵感大厅与公开接口」修订公开访问、缓存头与限流，实现与验收见该 Spec 当前状态；2026-12-25 按 [inspiration-hall-layout.md](../web/inspiration-hall-layout.md) 规则 3「卡片与网格」D16 瀑布流修订补充封面宽高字段与公开投影（实现 `437c0c95` / `310c9fc1` 已推送，状态修改 `d4a38567`）；2026-12-25 用户确认详情弹窗改版（D13「就按这个方案，先更新 Spec」），规则 8「前台灵感大厅」与验收标准 7 已同步，代码随 `7edfd016` 提交并推送，2026-12-25 用户将状态设为「已实现」；2026-12-29 用户确认详情弹窗提示词标题行改为纯图标复制按钮、「查看原帖」移入「更多」Popover，并更新规则 8 与 D13，进度见「当前状态」。）

## 目标

为管理员提供可配置的外部灵感订阅：后台维护来源（名称、类型、抓取地址、间隔、默认值、启停），定时或手动抓取并归一化为统一灵感条目；为已登录用户提供前台「灵感大厅」，按来源、分类、类型与关键词浏览，查看详情、复制提示词、跳转原帖。

图片只镜像封面缩略图到自有对象存储，不依赖上游图片直出；不下载视频、原图大图与源站页面；封面独立于用户文件账本与现有用户文件 GC，由灵感域自行管理生命周期。

## 范围

### 首版范围（已确认）

- 后台「灵感来源」页 `/admin/inspirations`：来源列表、新建 / 编辑 / 启停 / 删除、只读试抓取、立即同步、同步运行记录与错误展示、只读「条目」视图。
- 五类来源适配器：`seedance_cases`、`json_feed`、`rss_atom`、`haohaoxue_prompts`、`youmind_readmes`；不做自定义字段映射。新增两类为特定来源的专用解析（好好学 AI 页面内嵌 JSON、YouMind README Markdown，D12）。
- 同步：按来源间隔定时 + 手动触发；单来源单飞；新增独立 BullMQ 队列 `inspiration-sync` 与 Worker 实例，按现有 `generation-tasks`、`media-renditions` 相同的方式在 `server/index.ts` 同进程启动（不新增独立进程或容器）；失败保留既有条目与错误信息；运行记录有界保留。
- 条目归一化、`(sourceId, externalId)` 去重与基于内容哈希的增量更新；上游缺失条目保留展示。
- 仅镜像封面（已确认方向）：受控下载、`sharp` 转 WebP 缩略图、独立前缀 `inspirations/covers/...` 存储、失败占位与有限重试、自有封面读取接口、来源删除 / 封面替换 / 孤立封面清理。
- 前台灵感大厅 `/inspirations`：公开可读（游客无需登录即可访问；访问权限与公开只读接口见 [public-home-login-modal.md](../web/public-home-login-modal.md) 规则 2「公开灵感大厅与公开接口」）；仅启用来源条目；搜索、来源 / 分类 / 类型分面筛选、固定排序、服务端分页、空状态、详情弹窗、复制提示词、「查看原帖」、移动端与明暗主题；前台导航入口见 [web-studio-home-shell.md](../web/web-studio-home-shell.md) 规则 1「侧栏与页面壳」。
- 管理写操作写审计；管理端与前台接口分别鉴权；出站沿用项目 SSRF 与超时防护；原文语言原样展示。

### 非目标

- 不做「填入创作」/ 跳转画布生成 / 草稿条。
- 不下载或转存视频、原图大图、源站 HTML；不做全文存档或站内渲染。
- 不做自定义字段映射脚本、可视化抓取规则或任意网页爬虫；`haohaoxue_prompts` 与 `youmind_readmes` 仅解析特定来源的固定结构。
- 不做收藏、隐藏、点赞、评论、投稿、个性化推荐（首版）；不做条目级隐藏 / 删除与审核 / 置顶。
- 不改动现有用户文件存储、配额、`file_objects` / `file_refs` 账本、现有文件 GC；不新增对象存储后端类型。
- 不做内容翻译（原文原样展示）。
- 不新增独立进程 / 容器的 Worker 部署形态（未来量级需要时可拆分，不改变数据模型与接口）。
- 不复用参考项目 open-ai-canvas 的静态内容包、ZIP 校验更新器与公共 GitHub 清单更新器（本项目为动态订阅场景）。

## 术语

| 术语 | 定义 |
| --- | --- |
| 来源 source | 后台配置的一条订阅：名称、类型、抓取配置、间隔、默认值、启用状态、调度与错误状态 |
| 适配器 adapter | 某种来源类型的拉取、解析与归一化实现（`seedance_cases` / `json_feed` / `rss_atom` / `haohaoxue_prompts` / `youmind_readmes`） |
| 同步运行 sync run | 某来源一次同步执行的记录：触发方式、状态、计数、耗时与错误摘要 |
| 条目 entry | 归一化后的一条灵感内容：提示词、标题、描述、分类、标签、署名、来源链接、封面状态等 |
| 试抓取 | 后台保存前 / 时的只读预览：抓取并规范化后返回摘要与样本，不写条目、不落盘封面 |
| 封面镜像 | 将条目封面下载并转码为 WebP 缩略图存入自有存储，由自有接口读取 |
| 外部标识 externalId | 来源内条目的稳定 ID：Seedance `slug`、JSON Feed `id`、RSS/Atom `guid` / `id`（缺失时回退 `link` / `url`）、好好学 AI `id`、YouMind README 条目链接 `id` 数字 |

## 现状盘点（已验证事实，2026-12-22）

- 生产代码中当前无任何灵感相关表、接口、后台页面或前台路由：
  - [prisma/schema.prisma](../../prisma/schema.prisma) 现有模型为 `User`、`GenerationTask`、`CanvasProject`、`ModelProvider`、`ModelInfo`、`AssetFolder`、`AssetItem`、`FileObject`、`FileRef`、`MediaProfile`、`MediaRendition`、`AgentSession`、`AgentMessage`、`SystemSetting`、`AdminAuditLog`、`PromptTemplateGroup`、`PromptTemplate`、`PromptTemplatePlacement`、`FeaturePrompt`、`Channel`、`ChannelModel`、`PublicModel`、`ModelOption`、`ExecutionRoute`、`GenerationTaskUpstreamRequest`（无 `inspiration*` 表）。
  - 管理后台现有页面 `web/src/app/(admin)/admin/`：`page`、`audit-logs`、`channels`、`health`、`prompt-templates`、`settings`、`storage`、`tasks`、`users`；`AdminShell.tsx` 的 `NAV_GROUPS` 为运营（概览、审计日志、系统健康）、资源（用户管理、生成任务、存储与文件）、配置（系统设置、渠道与模型、提示词模板）；无「灵感来源」入口。
  - 用户端路由组 `web/src/app/(app)/` 当前只有 `project` 与 `canvas/[projectId]`，`(app)/layout.tsx` 无全局顶部导航；`ProjectListPage` 顶部为标题 + 数量与右侧 `AccountMenu`。无 `/inspirations` 路由或入口。
  - [server/http/app.ts](../../server/http/app.ts) 路由装配现有 health、metrics、auth、canvas、assets、generate、agent、models、capture-frame、video-previews、detach / extract / apply / crop、upload、upload-direct、files、admin；除白名单外要求鉴权。现有 BullMQ 队列 `generation-tasks`、`media-renditions`，前缀均为 `leosa:queue:`（`server/services/worker/queue.ts` 的 `TASK_QUEUE_PREFIX`）。
  - Worker 启动方式（源码核实）：[server/index.ts](../../server/index.ts) 文件头注明「HTTP 服务 + BullMQ Worker（同进程）」，`main()` 在 `startServer()` 后启动 `startTaskWorker()`、`startReconcileSweep()`、`startMediaRenderWorker()`、`startMediaRenderSweep()`；Worker 自持专用 Redis 连接、独立队列与并发；`shutdown()` 中先停 HTTP 与清扫，再排空 Worker，最后关闭队列连接与数据库。[server/bootstrap.ts](../../server/bootstrap.ts) 启动流程含 `initTaskQueue`、`startStorageGc` 等。
  - 依赖（[package.json](../../package.json)）：已有 `sharp ^0.35.5`、`undici ^7.0.0`、`zod ^3.24.0`、`bullmq`、`ioredis`、`ipaddr.js`、`@aws-sdk/client-s3`；**未安装 XML 解析依赖**（实现 `rss_atom` 需新增 `fast-xml-parser`，见规则 1 / 技术影响）。
- 用户文件存储与 GC 边界（源码核实）：
  - [server/services/storage/gc.ts](../../server/services/storage/gc.ts) 的 `runStorageGc` 候选仅来自 `file_objects` 表（`ref_count <= 0 AND updated_at < now - storage.gc_grace_hours`，默认 48h；排除 `file_refs` 与 `agent_messages.ref_images` 引用），key 形态为 `{userId}/{hash[:2]}/{hash}{ext}`。
  - `runGcCycle` 另仅清扫固定前缀：`staging/`（`storage.staging_max_age_hours`，默认 24h）、`_cache/` 与 `_posters/`（`storage.derived_ttl_hours`，默认 720h）、`_probe/`（固定 24h）；`_renditions` 由 `media_renditions` 表管理，不参与 TTL。
  - 结论：独立前缀（如 `inspirations/covers/...`）不在任何现有清扫范围；不写入 `file_objects` / `file_refs` 就不会被引用回收选中，也不计入用户配额。该前缀生命周期必须由灵感域自行管理。
- 出站安全与超时原语：`server/core/ssrf/index.ts` 的 `resolveAndValidate(hostname)`、`server/core/http-client/index.ts` 的 `fetchWithTimeout`；`server/services/storage/download.ts`、`server/services/platform/outbound.ts` 已有组合用法。现有 `http.download_timeout_seconds`=45、`http.download_total_timeout_seconds`=600 等设置（`server/core/settings/registry.ts`）。
- 管理与审计既有契约：`requireAdmin`（`server/http/middleware/admin-auth.ts`，未登录 401、非 admin 403；[admin-console.md](admin-console.md) 规则 1「访问控制」）；`writeAdminAuditTx`（`server/services/admin/audit.ts`）与业务写入同事务；审计动作与目标类型枚举集中在 `shared/admin.ts` 的 `ADMIN_AUDIT_ACTIONS` / `ADMIN_AUDIT_TARGET_TYPES`，审计查看页的筛选、标签与校验依赖这两个枚举（[admin-audit-log-viewer.md](admin-audit-log-viewer.md)）。
- 原型（已验证证据，非生产代码）：`.claude/prototype-inspiration/` 为纯静态原型（`index.html`、`prototype.css`、`app.js`、`data/sample-data.js`、`assets/covers/`、`shots/`、`README.md`）。数据 3 个来源（`src-seedance` 真实样本 20 条、`src-design-feed` 演示 8 条、`src-weekly-rss` 停用 0 条）、28 条目、4 条运行记录；25 条有图（20 条真实 Seedance 样本本地 JPG 封面 + 5 条演示 SVG），3 条纯文本；浏览器 DOM 实测 25 张 `<img>` 全部本地、0 外链；20 条 `originalImageUrl` 仅作来源记录。

## 参考项目对照（open-ai-canvas / 影策）

- 可借鉴：后台灵感来源 / 灵感上新开关、定时与手动同步、运行错误展示；前台卡片网格 + 来源 / 分类 / 模式筛选 + 详情弹窗 + 复制提示词 + 外链原帖；本地缩略图降低首屏外链依赖。
- 不照搬：
  - 随包只读内容包（`inspiration-content-v1.zip`，以大小 / SHA-256 / 包结构校验后写入数据卷）与公共 GitHub 版本清单更新器属于静态内容随镜像分发场景，不适用于后台动态订阅。
  - 参考项目首包 1,319 条中仅等距抽样 355 条（`import-inspirations.mjs` 默认 `thumbs: 120`）下载本地 WebP 封面，其余 964 条仍引用上游 CDN；本项目按已确认的「仅镜像封面」方向对可获取封面的条目全部镜像（失败占位）。
  - 参考项目的动态「灵感上新」只入库远程图片 URL，不下载封面；本项目同步时即镜像封面。
- 本项目重点：动态订阅、全部条目封面镜像、封面独立生命周期、多实例可扩展。

## 业务规则

> 规则编号供其他 Spec 引用（格式：`规则 N「标题」`）。D1–D13 决策记录见「已确认决策」。

### 1. 来源模型、类型与配置

- **来源记录**：`id`（服务端生成 `src_` 前缀）、`name`（1–60 字符，不要求唯一，展示时转义）、`kind`（`seedance_cases | json_feed | rss_atom | haohaoxue_prompts | youmind_readmes`）、`config`（JSON）、`enabled`、`interval_minutes`（默认 360，允许 60 / 360 / 720 / 1440）、`defaults`（`mode` 默认 `image`、`category`、`tags[]`、`credit`、`license`）、`last_attempt_at`、`last_success_at`、`next_sync_at`、`last_error`（当前错误的结构化摘要，最多一条）、`created_at` / `updated_at`。
- **五类适配器**（D1 首版三类 + D12 扩展两类，不做自定义字段映射）：
  - `seedance_cases`：配置 `casesUrl` 与 `taxonomyUrl`（均须 http / https；可预填公开 awesome-seedance 数据地址作默认提示，不强制）。读取 `cases` 数组与分类映射。`taxonomy.assignments` 须同时兼容上游两种形态：`[slug, templateId]` 二元数组列表与 `slug → code` 对象映射；未知 code 记「未分类」。分类 code → 中文标签沿用原型 23 项映射并作为适配器常量单一来源。**收录口径（D1a）**：收录全部 `slug` 非空且 `promptFull` 非空的案例，不要求有封面（无封面用占位 / 无图布局）；单次同步最多处理 500 条有效条目（超出按上游顺序截断并计入跳过 / 日志）。原型的「中文 title + 有封面 + 每分类最多 2 条取 20」只是原型样本策略，不是正式同步规则。
  - `json_feed`：配置 `feedUrl`；读取顶层 `items`，字段映射见规则 2。
  - `rss_atom`：配置 `feedUrl`；解析 RSS 2.0 与 Atom，字段映射见规则 2；须使用 `fast-xml-parser` 并在解析前拒绝包含 `<!DOCTYPE` 或 `<!ENTITY` 的文档，禁用外部实体（XXE）与实体扩展，防止实体攻击。
  - `haohaoxue_prompts`：配置 `pageUrl`（须 http / https；默认提示 `https://www.haohaoxue.com/prompts/`）。受控抓取 HTML 文本，仅解析 `<script type="application/json">` 内嵌 JSON（不执行页面脚本），取首个包含候选提示词对象的 JSON 块；仅收集 `prompt` 为字符串且长度 > 60 的对象作为候选（沿用参考项目解析口径），无候选抛 `invalid_payload`。字段映射见规则 2。
  - `youmind_readmes`：配置 `readmeUrls`（1–5 个 http / https 地址；默认提示 `YouMind-OpenLab/awesome-nano-banana-pro-prompts` 与 `YouMind-OpenLab/awesome-gpt-image-2` 的 `README_zh.md` 原始地址）。每个 URL 受控抓取文本并解析其中 `### No. N:` 条目块；任一 URL 抓取失败按抓取错误上抛（不静默跳过该 URL），任一 URL 未解析出任何有效条目抛 `invalid_payload`；跨 URL 按 `id` 与标题去重（先出现为准）。字段映射见规则 2。
- **表单校验**：`name` 必填且 ≤ 60；URL 必须为 http / https、不含用户名密码且 ≤ 2048 字符；`kind` 与必填配置字段匹配（`seedance_cases`：`casesUrl` + `taxonomyUrl`；`json_feed` / `rss_atom`：`feedUrl`；`haohaoxue_prompts`：`pageUrl`；`youmind_readmes`：`readmeUrls` 1–`INSPIRATION_README_URLS_MAX_COUNT`（5）个且逐条校验）；`readmeUrls` 另定义 `readmeUrls_required` / `readmeUrls_too_many` / `readmeUrls_invalid`，单条地址沿用 `url_too_long` / `url_invalid`；`interval_minutes` 在白名单内；`defaults.mode ∈ {image, video, text}`；`tags` 去重且 ≤ 20 项、单项 ≤ 32 字符；`credit` / `license` ≤ 120 字符；失败返回 422 与字段级错误。
- **启停与删除**：新建且启用保存后立即创建 `trigger = create` 运行并入队；停用来源（`enabled = false`）立即从前台大厅隐藏其全部条目（不删除数据），取消待执行调度；已存在来源从停用改为启用时不立即入队，置 `next_sync_at = now` 由调度器在下一个 tick（≤ 60s）认领；新建未启用不调度。删除来源须二次确认，级联删除同步运行记录与条目，并清理其封面对象（先删 DB，提交后回收对象，失败由孤立封面清理兜底，见规则 5）。

### 2. 解析、归一化与内容安全

- **统一条目字段**：`externalId`、`mode`（`image | video | text`）、`title`、`description`、`prompt`（全文）、`originalImageUrl`（上游封面地址，仅记录与诊断，不直接下发给前台 `<img>`）、`cover_key`、`cover_status`、`cover_attempts`、`cover_width`、`cover_height`（镜像封面转码后的实际像素宽高，仅 `cover_status = ready` 时有效，供前台瀑布流在图片加载前确定比例；无封面 / 未就绪 / 比例缺失为空）、`category`（缺省取来源 `defaults.category`，空则「未分类」）、`tags`（上游 tags + 适配器派生，去重 ≤ 6）、`ratio`（由 prompt / 元数据推断的宽高比，仅展示）、`credit`（缺省取来源 `defaults.credit`）、`license`（缺省取来源 `defaults.license`）、`source_url`（仅接受 http / https，无效置空）、`published_at`（ISO 8601，无法解析置空）、`first_seen_at`、`last_seen_at`、`content_hash`、`source_id`。
- **内容哈希**：对规范化后的 `title`、`prompt`、`originalImageUrl` 计算 SHA-256 并截取前 16 位，仅用于判断内容是否变化与生成封面 key，不作为展示字段。
- **文本归一化**：上游文本一律视为不可信数据。HTML 实体解码后转纯文本：`title` / `description` 去标签并折叠空白，`prompt` 去标签与脚本但保留换行；不存储或渲染上游 HTML、脚本、内联样式；前台按纯文本渲染。存储保留完整清洗文本并设安全上限（超限截断）：`title` ≤ 200、`description` ≤ 1000、`prompt` ≤ 20000 字符；前台展示层再做视觉截断。编码以响应头 / XML / JSON 声明为准，缺省 UTF-8，转码失败按解析失败处理。
- **字段映射（D7）**：
  - `seedance_cases`：`externalId = slug`；`mode = video`；`prompt = promptFull`；`title = title → titleEn → {category}视频提示词`；`description = summary → summaryEn → {category}视频提示词，来自 {creator} 的真实案例。`；`originalImageUrl = posterUrl`；`source_url = sourceUrl || goodcaseUrl`；`published_at = sourcePublishedAt`；`tags = 上游 tags + models[0] 去重`；`credit = creator || defaults.credit`；`category` 由 `taxonomy` 映射。缺 `promptFull` 或 `slug` 的案例跳过并计数。
  - `json_feed`：`externalId = id → url`（均缺跳过）；`title = title → 清洗后 prompt 首行 → 来源名`；`prompt = content_text → 去标签后的 content_html → summary`（保留换行，空则跳过该条）；`description = summary → prompt 前段`；`originalImageUrl = image → attachments 中首个 type 以 image/ 开头项的 url`；`tags = tags` 去重 ≤ 6；`credit = authors[0].name → defaults.credit`；`source_url = url → external_url`；`published_at = date_published → date_modified`；`mode = 来源 defaults.mode`。
  - `rss_atom`：RSS `externalId = guid → link`，Atom `externalId = id → link`（均缺跳过）；`title = title → 清洗后 prompt 首行 → 来源名`；`prompt` 取 RSS `content:encoded → description`、Atom `content → summary`（去标签纯文本，保留换行，空则跳过该条）；`description` 取 RSS `description` / Atom `summary` 清洗；`originalImageUrl` 取 RSS 首个 type 以 image/ 开头的 `enclosure`、Atom 首个 type 为图片的 `link rel="enclosure"`；`tags` 取 RSS `category` / Atom `category@term` 去重 ≤ 6；`credit = author / dc:creator → defaults.credit`；`source_url` 取 RSS `link` / Atom `link rel="alternate"` 的 href；`published_at` 取 RSS `pubDate → dc:date`、Atom `published → updated`；`mode = 来源 defaults.mode`。
  - `haohaoxue_prompts`：`externalId = id`（缺失或重复跳过）；`mode = image`；`title = title_zh → title → id`；`description = description_zh → title → id`；`prompt = 清洗后 prompt_zh（非空）→ prompt`；`originalImageUrl = https://www.haohaoxue.com/images/prompts/{encodeURIComponent(id)}.webp`；`category` 按 11 项分类码映射（`poster` 海报设计、`portrait` 人像摄影、`illustration` 插画创作、`product` 产品拍摄、`anime` 动漫风格、`3d` 3D 渲染、`japan` 日式美学、`brand` 品牌设计、`fashion` 时尚编辑、`social` 社交媒体、`other` 其他），缺失或未知 code 回退 `defaults.category` / 未分类；`tags = tags` 去重 ≤ 6；`ratio = 合法显式比例 item.ratio → inferRatio(prompt)`；`credit = author → defaults.credit`；`license = defaults.license`；`source_url = pageUrl`；`published_at = null`。
  - `youmind_readmes`：解析 `### No. N:` 条目块；同文件分类链接 `[标签](https://youmind.com/…?categories=code)` 建立标签映射，标题 `分类标签 - 标题` 仅当前缀命中已知分类标签时拆分，否则整行作为标题、分类回退 `defaults.category` / 未分类；`externalId = 条目链接 youmind.com/…?id=<数字>` 的数字部分（缺失跳过）；`mode = image`；`title = 拆分后的标题`；`description = 描述段落 → 清洗后 prompt 前段`；`prompt = 提示词代码块正文（保留换行，空则跳过）`；`originalImageUrl = <img src>` 的安全 http / https 地址（非法跳过）；`category = 命中分类标签`；`tags = []`；`ratio = inferRatio(prompt)`；`credit = 作者 → defaults.credit`；`license = defaults.license`；`source_url = 来源链接（仅安全 http / https）`；`published_at = 发布时间 YYYY年M月D日 按 UTC 零点转为 ISO 8601（非法置空）`。缺标题 / prompt / 图片 / id 的块跳过并计数；跨 README 按 `externalId` 与标题去重（先出现为准）。
- **类型判定**：`seedance_cases` 恒为 `video`，`haohaoxue_prompts` / `youmind_readmes` 恒为 `image`；`json_feed` / `rss_atom` 由来源 `defaults.mode` 决定，不做自动推断。
- **语言**：条目内容原文原样存储与展示，不翻译，不做语言检测或过滤；界面固定文案按中英文 i18n 本地化。
- **容错**：单条缺字段、非法 URL / 日期、重复 `externalId` 时跳过或置空并计数，不中断整批；日志只记录计数与脱敏样例，不落原始 HTML / 响应正文。

### 3. 同步调度、并发与运行生命周期

- **触发方式**：`schedule`（定时）、`manual`（后台立即同步）、`create`（新建启用后的首次同步，保存后立即创建并入队）。
- **运行记录（单一真源）**：`inspiration_sync_runs` 字段为 `id`（`run_` 前缀）、`source_id`、`trigger`、`status`（`queued | running | success | failed | skipped`）、`started_at`、`finished_at`、`duration_ms`、`created`、`updated`、`skipped`、`absent`（本次上游未出现的已有条目数）、`error_code`、`error_message`、`created_at`。同一来源同一时刻最多一条 `queued / running` 运行（部分唯一索引兜底）。
- **部署与 Worker 形态**：与现有 `generation-tasks`、`media-renditions` 相同——不新增独立进程或容器；在 `server/index.ts` 中与现有 Worker 并列启动 `startInspirationWorker()` 与 `startInspirationSweep()`，停机在 `shutdown()` 中停止调度 / 清扫并排空 Worker（超时用 `AbortController` 中止在途抓取 / 转码）；Worker 自持专用 Redis 连接。使用独立队列 `inspiration-sync`（前缀 `leosa:queue:`）与独立并发：同时最多 2 个来源同步，封面下载与转码共享并发上限 4；不读 `worker.max_concurrency` 或 `media.rendition_worker_concurrency`。全局参数（tick、超时、上限、并发等）为服务端代码常量，不新增 `system_settings` 键。
- **调度与派发**：周期调度器每 60s 扫描 `enabled AND next_sync_at <= now()` 的来源，在事务内以 `FOR UPDATE SKIP LOCKED` 认领到期来源、创建 `queued` 运行并推进 `next_sync_at = now + interval`，随后向 `inspiration-sync` 入队（载荷 `{ runId }`，jobId = runId 去重）。多实例各自运行调度，只有认领成功的实例入队；入队失败不回滚 DB 运行记录，由对账清扫重新入队。
- **单飞、超时与恢复**：Worker 执行前 CAS 将运行从 `queued` 置为 `running` 成功才执行；重复投递的 job 若运行已非 `queued` 直接结束。单次运行总超时 5 分钟（feed 拉取单请求超时 30s、封面单图下载超时 15s），由 handler 自身超时与 `AbortController` 控制。抓取、解析、封面下载 / 转码、条目 upsert 完成后写运行终态与来源状态（`last_attempt_at`、`last_success_at`、`last_error`、`next_sync_at`）。封面阶段逐张即时持久化：每张封面下载 / 转码 / 写对象完成后立即更新对应条目（成功切 `cover_key` 并删旧 key，失败记录 `cover_attempts`），不等待整批结束；运行总超时或中断时已完成的封面结果保留，未完成条目按规则 5 在后续同步（含手动同步）继续，运行自身仍记 `failed`。对账清扫将滞留超过 10 分钟（2 × 运行超时）的 `running` 运行判失败并写错误，将滞留超过 10 分钟的 `queued` 运行重新入队；业务失败一律写 DB `failed` 终态并正常完成 job，不依赖 BullMQ 重试；重跑幂等由 `(source_id, external_id)` upsert 与封面替换保证。
- **上限**：feed 响应体 ≤ 10 MiB（含 HTML 页面与 Markdown README）；单次同步最多处理 500 条有效条目；封面下载与转码共享并发 4。
- **手动同步**：与定时同步共用同一队列任务与单飞约束；已有活跃运行时返回 409 `inspiration.source_busy`。手动同步会重置并重试 `failed` 封面（见规则 5）；运行结束后若 `finished_at + interval` 晚于当前 `next_sync_at` 则推进 `next_sync_at`。停用来源提交的待执行运行在执行前复查 `enabled`，已停用则标记为 `skipped`（`error_code = source_disabled`）；来源删除后 Worker 落库前复查来源仍存在。
- **失败语义**：任何阶段失败保留该来源既有条目与封面，不清空前台内容；运行记 `failed`、错误摘要脱敏（不含堆栈、上游 HTML、含 token 的 URL）；按下一常规调度周期重试，不做自动指数退避与主动告警推送；`last_error` 展示当前错误，下次成功后清空。
- **运行记录保留**：每来源保留最近 50 条或 30 天（先到为准），来源同步结束后与周期任务清理超限记录。

### 4. 条目生命周期与去重

- **唯一键**：`(source_id, external_id)`。`externalId` 缺失时使用稳定回退（规则 2）；仍无法确定则跳过该条。
- **增量更新**：一次成功同步得到来源当前完整条目集合。已存在条目比较 `content_hash`：变化则更新归一化字段与 `last_seen_at`（封面地址变化按规则 5 处理），未变化仅更新 `last_seen_at`；新条目写入并置 `first_seen_at = last_seen_at = now`。
- **上游缺失条目（D3）**：本次同步未出现的既有条目**保留且保持展示**，不自动删除、不软隐藏；记录 `last_seen_at` 与运行 `absent` 计数以便后续治理；首版不提供条目级隐藏 / 删除。来源删除时整源条目清理。
- **跨来源去重（D4）**：不做全局去重，不同来源可各自收录相同内容；`(source_id, external_id)` 保证同步幂等，`content_hash` 仅判断是否变化。
- **封面更新**：`originalImageUrl` 变化或首次出现时生成新封面对象，新封面 `ready` 后再切换 `cover_key` 并删除旧对象；新封面失败时保留已有可用封面，不把已有封面降级为占位。重试策略见规则 5。

### 5. 封面镜像与存储生命周期

- **只镜像封面**（已确认方向）：对具备 `originalImageUrl` 的条目，在同步阶段由受控下载器拉取封面：仅 http / https，经 SSRF 校验，重定向逐跳校验且最多 3 跳；单图响应体 ≤ 8 MiB、单图超时 15s、像素总数 ≤ 32,000,000；接受 JPEG / PNG / WebP / GIF / AVIF 等可解码位图，GIF / APNG / 动态 WebP 取首帧转静态 WebP，拒绝 SVG、HTML、非图片与不可解码数据。使用已有 `sharp` 转码为 WebP 缩略图：限宽 640px、不放大、quality 80、去除元数据，并记录输出 WebP 的实际像素宽高作为 `cover_width` / `cover_height`。视频本身不下载，只存封面缩略图。
- **存储位置与隔离**：对象 key 为 `inspirations/covers/{sourceId}/{hash}.webp`，`hash` 为条目当前 `originalImageUrl` 的稳定哈希（SHA-256 前 16 位），因此可由条目当前地址直接推算目标 key。**不写入 `file_objects` / `file_refs`**，不计入任何用户配额与用量统计，不使用 `{userId}/...` 形态。现有用户文件 GC 的引用回收及 `staging/`、`_cache/`、`_posters/`、`_probe/` 清扫均不覆盖该前缀；部署文档须明确生产桶（MinIO / S3）的 lifecycle 规则排除或对齐 `inspirations/` 前缀，避免过期策略误删。
- **封面状态与重试**：`cover_status ∈ { none, pending, ready, failed }`；`none` 用于无封面来源或纯文本条目，`cover_key` 仅在 `ready` 时有效，`cover_attempts` 记录目标封面连续失败次数。同步时若条目当前地址对应的目标 key 与现有 `cover_key` 不同（首次出现或 `originalImageUrl` 变化），抓取新封面：成功则更新 `cover_key` 为新 key、`cover_status = ready`、`cover_attempts = 0`，同时写入本次转码输出的 `cover_width` / `cover_height`，提交后删除旧 key；失败时若已有旧可用封面则保留旧 `cover_key`、`ready` 状态与旧宽高（不降级为占位），无旧封面则 `cover_status = failed`、`cover_attempts + 1` 并清空 `cover_width` / `cover_height`。封面被清空（`originalImageUrl` 移除或封面对象缺失兜底置回 `failed`）时同步清空 `cover_width` / `cover_height`。封面结果逐张即时持久化（不等待整批运行结束），运行超时 / 中断保留已完成封面且不为中止导致的失败累加 attempts。封面失败不阻塞条目入库与其它条目同步，前台使用占位图。定时同步对目标 key 未就绪且 `cover_attempts < 3` 的条目重试一次；连续失败 3 次后暂停自动重试，直到 `originalImageUrl` 变化（计数清零）或管理员手动同步（计数清零并重试）；成功时 `cover_attempts` 清零。下载 / 转码共享全局有界并发 4。
- **读取**：前台不输出 `originalImageUrl` 或存储内部 key，仅通过自有接口读取封面：`GET /api/inspirations/covers/:entryId?v=<coverKeyHash>`，仅当所属来源启用且 `cover_status = ready` 时返回 `Content-Type: image/webp` 流，带公开不可变缓存头（见 [public-home-login-modal.md](../web/public-home-login-modal.md) 规则 2「公开灵感大厅与公开接口」）与 `X-Content-Type-Options: nosniff`，否则 404；`v` 仅用于缓存失效（封面变化后 URL 变化），查找以 `entryId` 当前 `cover_key` 为准。不向浏览器暴露上游图片 URL。
- **生命周期与回收**（不依赖用户文件 GC，D5）：
  - 来源删除：DB 级联删除条目与运行记录后，删除该来源前缀下全部对象；删除失败交给孤立封面清理。
  - 封面替换 / 清空：先更新 DB 指向新 key，再删除旧 key；对象删除失败不阻塞条目更新。
  - 孤立封面清理：灵感域进程内周期任务每 24 小时运行一次，列出 `inspirations/covers/` 前缀对象，与 DB 中被 `inspiration_entries.cover_key` 引用的集合比对，删除无引用且 `lastModifiedMs` 超过 24 小时宽限期的对象；不触碰其它前缀，仅记录日志，不新增系统设置键与 Prometheus 指标。另兜底处理 `cover_status = ready` 但对象缺失的记录（置回 `failed` 并按重试策略处理）。
- **安全**：封面请求使用受控 User-Agent 与 `Accept: image/*`，不携带凭据；响应超限立即中止；每一跳重新 `resolveAndValidate` 防 DNS 重绑定 / 重定向进内网；错误信息不回显上游 HTML；禁止 `file:`、`data:` 等非 http(s) 协议。

### 6. 管理后台「灵感来源」页面

- **路由与导航（D6）**：`/admin/inspirations`，在 `AdminShell.tsx` 的配置组加入「灵感来源」（位于提示词模板之后）；沿用独立 `(admin)` 布局、shadcn neutral 组件、共享抽屉 / 确认框 / 分页 / `AdminAlert` 与中英文 i18n。不接入健康页或存储页观测，同步状态与错误在本页展示。
- **来源列表**：展示名称、类型、启用状态、同步间隔、最近同步时间与结果、当前错误摘要（脱敏）、最近运行计数；行操作含立即同步、编辑、运行记录 / 详情、删除。停用来源的错误状态仍可见。
- **新建 / 编辑**：字段为名称、类型（切换类型时展示对应配置项：Seedance 案例列表与分类表地址、JSON / RSS 订阅地址、好好学 AI 页面地址、YouMind 多行 README 地址）、同步间隔、启用开关、默认值（mode / category / tags / credit / license）；字段级校验，错误提示固定显示在抽屉标题下方（沿用管理后台交互约定）。保存前可「试抓取」：服务端只读抓取并返回规范化摘要、条目总数、3 条迷你预览与首条规范化字段 JSON；不写库、不下载 / 不落盘封面；为同步请求，受超时与响应体限制，并按每管理员每分钟 10 次限频。
- **立即同步**：调用同步接口，排队 / 运行中禁用按钮并展示状态提示；完成后刷新来源状态与运行记录；不自动重试（[admin-console.md](admin-console.md) 规则 7「写操作确认与不自动重试」）。
- **删除**：二次确认，文案明确提示移除的条目数量与前台不再展示；确认后执行。
- **运行记录**：展示时间、触发方式（定时 / 手动 / 首次）、状态、耗时、新增 / 更新 / 跳过 / 上游缺失计数与错误摘要；不提供原始日志或上游响应下载。
- **只读「条目」视图（D6）**：分页展示已收录条目，支持按来源、类型、封面状态筛选，展示标题、分类、标签、署名、封面状态、发布时间与首次 / 最近发现时间、来源链接；仅只读，不提供条目级隐藏 / 删除（D3）。
- **页面状态**：加载骨架、空态（尚无来源）、错误态与重试、刷新失败保留旧数据；亮暗主题与窄屏单列不溢出。

### 7. 管理接口契约与审计

- **路由与鉴权**：挂载于 `server/http/routes/admin.ts`（或等价 admin 路由装配），全部经 `requireAdmin`（[admin-console.md](admin-console.md) 规则 1「访问控制」），响应 `Cache-Control: no-store`；请求经 Zod schema 校验，响应沿用 `ok(...)` 包装与既有错误码格式（`inspiration.*` 命名空间与中英文文案）。接口：
  - `GET /api/admin/inspirations/sources`：来源列表（含状态、条目计数与最近运行摘要）。
  - `POST /api/admin/inspirations/sources`：新建来源；新建且启用时创建 `create` 运行并入队。
  - `PATCH /api/admin/inspirations/sources/:id`：编辑 / 启停。
  - `DELETE /api/admin/inspirations/sources/:id`：删除来源（级联清理条目、运行记录与封面）。
  - `POST /api/admin/inspirations/sources/:id/sync`：手动同步，返回 202 与运行 id；已有活跃运行返回 409 `inspiration.source_busy`。
  - `POST /api/admin/inspirations/sources/test-fetch`：只读试抓取，请求体为待测配置，不落库、不写审计；每管理员每分钟 10 次，超限返回 429。
  - `GET /api/admin/inspirations/sources/:id/runs`：同步运行记录分页（沿用共享分页契约）。
  - `GET /api/admin/inspirations/entries`：只读条目视图，分页并支持 `source` / `mode` / `coverStatus` 筛选。
- **出站安全**：试抓取与同步的所有出站请求（feed 页面、HTML 页面、Markdown README、JSON、XML、图片与重定向目标）必须先经 `resolveAndValidate(hostname)` 拒绝私网 / 回环 / 链路本地 / 保留地址，再经 `fetchWithTimeout` 或等价带超时客户端发起；限制重定向次数（≤ 3）并每跳校验；限制响应体大小（feed / HTML / Markdown ≤ 10 MiB、图片 ≤ 8 MiB）；遵循项目出站代理行为（若现有下载工具有统一代理封装则复用）。XML 文档含 `<!DOCTYPE` / `<!ENTITY` 时直接拒绝解析；HTML 只做文本解析、不执行页面脚本；Markdown 按纯文本解析。URL 不允许含凭据；日志与错误信息对查询串脱敏。出站原语沿用既有实现（参考 [admin-channels-models.md](admin-channels-models.md) 规则 1「权限、响应与凭据边界」中的现有用法）。
- **审计（D10）**：管理写操作（新建、编辑、启停、删除、手动同步）与业务写入同事务写入 `admin_audit_logs`（[admin-console.md](admin-console.md) 规则 8「审计」）。新增动作 `inspiration_source.create` / `inspiration_source.update` / `inspiration_source.enable` / `inspiration_source.disable` / `inspiration_source.delete` / `inspiration_source.sync`，`targetType = inspiration_source`，`targetId = 来源 id`；`before` / `after` 摘要含名称、类型、启用状态、间隔、默认值与当前类型配置 URL 的主机与路径（`pageUrl` 为单个脱敏值，`readmeUrls` 为逐条脱敏数组；均去除用户信息与查询串），不记录抓取正文或响应内容；试抓取与只读查询不写审计。同步更新 `shared/admin.ts` 枚举及审计查看页中英文标签；[admin-audit-log-viewer.md](admin-audit-log-viewer.md) 的只读查询契约不变。
- **响应边界**：不返回来源响应正文、堆栈或凭据；运行错误为脱敏摘要；不返回其他用户信息。

### 8. 前台灵感大厅

- **路由与入口（D8）**：`web/src/app/(app)/inspirations/page.tsx`（`/inspirations`），公开可读（游客无需登录即可访问；`proxy.ts` 不拦截 `/inspirations`；游客态前台壳与登录弹窗见 [public-home-login-modal.md](../web/public-home-login-modal.md) 规则 4「游客态前台壳」；公开接口鉴权、缓存头与限流见同文件规则 2「公开灵感大厅与公开接口」）。前台导航入口与账号菜单位置由 [web-studio-home-shell.md](../web/web-studio-home-shell.md) 规则 1「侧栏与页面壳」定义（左侧「灵感 / 画布」导航 + 页面右上角账号菜单）；大厅搜索、分面、卡片与详情业务规则仍归本 Spec，不影响画布与生成链路。
- **内容范围**：仅展示 `enabled = true` 来源的条目；来源停用即隐藏。前台响应包含公开的来源标识与名称（`sourceId`、`sourceName` / 来源分面 `id`、`name`）供筛选使用，但不包含内部字段（来源配置、`cover_key`、`content_hash`、`originalImageUrl`、错误信息）。
- **列表、搜索与分面（D8 / D9）**：
  - 搜索匹配标题、描述、提示词、标签、署名、来源名与分类，不区分大小写；查询去首尾空白且限制长度 ≤ 100 字符。
  - 来源、分类、类型（全部 / 图片 / 视频 / 文本）分面含计数；各分面计数在「除自身维度外的其余筛选条件（含搜索）」下统计（来源分面应用 `q + category + mode`，分类分面应用 `q + source + mode`，类型分面应用 `q + source + category`）；「全部」计数应用全部其它筛选；当前选中项始终可见。
  - 排序固定为 `COALESCE(published_at, first_seen_at) DESC, id DESC`。
  - 服务端分页：`page` ≥ 1、`pageSize` 1–100（默认 20）；响应返回 `total` 与 `sourceCount`，前台是否展示由 [inspiration-hall-layout.md](../web/inspiration-hall-layout.md) 规则 2「筛选带结构」与规则 4「无限滚动与骨架」定义。
  - 空状态区分「无启用来源」「已启用但暂无内容」「筛选无结果（提供重置）」。
  - 移动端单列、筛选芯片横向滚动；亮暗主题沿用现有主题机制，刷新保持。
- **卡片、加载与详情入口**：前台卡片展示、筛选带布局与滚动加载由 [inspiration-hall-layout.md](../web/inspiration-hall-layout.md) 规则 2「筛选带结构」、规则 3「卡片与网格」与规则 4「无限滚动与骨架」定义（封面展示与无图回退仍按本条下方「封面展示」执行）；点击卡片打开详情弹窗。
- **详情弹窗（D13，2026-12-25 改版，参考即梦 explore 图片详情结构）**：
  - **面板与布局**：桌面端为左右两栏大面板弹窗（整体接近全屏，宽约 1200–1360px、高约 `min(90dvh, 880px)` 级；继续使用 `components/ui` 的 Dialog，保留 Esc、遮罩、关闭按钮与既有焦点约定）。左栏为媒体舞台（`flex-1`，约占宽 62%–65%），封面居中完整展示（`object-contain`，不裁切、不限 360px，不加多余边框；无封面 / 加载失败沿用封面展示规则的占位与无图布局）。右栏为固定宽约 400–440px 的信息面板（`border-l` 分隔），采用「固定头部 + 固定「提示词」标题行 + 提示词正文独立滚动」结构：仅提示词正文区纵向滚动，窗口不出现整窗第二条滚动条。移动端（<768px）改为上下结构：左栏媒体在上（宽 100%，高度自适应并限制最大高度约 45–50dvh，居中完整展示），右栏信息面板在下占满剩余高度，内部固定头部 / 提示词标题行 / 正文滚动结构不变，不横向溢出。
  - **固定头部**（右栏顶部，不随正文滚动）：`DialogTitle` 展示完整标题（允许换行、不截断）；下方一行弱化元信息，依次为类型图标（嵌入行内，不再使用独立描边胶囊）、来源名、分类、日期（`publishedAt` 优先，缺失回退 `firstSeenAt`，`formatDateYmd`，无日期时省略），来源 / 分类只在此出现一次；元信息行右侧放「更多」触发按钮（见下）。`DialogDescription` 仅作简短说明（可为屏幕阅读器隐藏文本）。
  - **「提示词」标题行**（右栏，固定不随正文滚动）：左侧为小标题「提示词」；右侧只放「复制提示词」纯图标操作按钮（`icon-xs` 幽灵按钮带复制图标，`aria-label` 为「复制提示词」；复制提示词全文并保留成功 / 失败反馈；详情未就绪或无提示词时禁用）。不显示按钮文字、不设 Tooltip。**不设底部固定操作栏**，不重复渲染复制按钮、**不渲染**「填入创作」与草稿条。
  - **提示词正文区**（右栏唯一滚动区）：展示 `prompt` 全文（`whitespace-pre-wrap`、`break-words`、可选中）；打开弹窗时按需请求详情接口获取 `prompt` 全文，加载中显示骨架、失败显示错误说明与「重试」按钮、无提示词显示空态文案（沿用 `inspirations.detail.loading` / `loadError` / `retry` / `promptEmpty`）。
  - **「更多信息」**：元信息行右侧触发按钮（带信息图标 + 文字，中文「更多」/ 英文 `More`），以 `components/ui` 的 Popover 按需展示附加信息：描述（如有，保留换行）、标签（如有，展示全部标签并可换行）、署名（如有）、许可（如有），以及底部「查看原帖」链接（仅 `source_url` 为安全 http / https 时渲染，带外链图标，`target="_blank" rel="noopener noreferrer"`）；来源 / 分类 / 日期已在固定头部展示，不在此重复；原帖链接与四项附加信息全部为空时不渲染该触发按钮。描述、标签、署名、许可与原帖链接不再出现在主视图，移除当前两列元信息字段网格、标签墙与独立描述块。
  - **交互与边界**：详情接口契约与公开字段不变（规则 9）；复制仅复制提示词纯文本；无安全链接不渲染「查看原帖」；封面只走自有带版本参数 URL 与长缓存；明暗主题沿用主题 token（媒体舞台背景可用 `bg-muted/20` 等主题 token，封面占位沿用现有样式）；不引入即梦的关注、点赞、收藏、做同款、在画布中编辑等本产品不存在的交互。
- **封面展示**：`<img>` 仅指向自有封面读取 URL（规则 5 / 9，含版本参数）；加载失败按占位处理，不回退请求上游地址；纯文本或 `cover_status = none` 的条目使用无图布局，不伪造封面。
- **展示控制**：启用来源即展示其全部合格条目，不做条目级审核 / 隐藏 / 置顶；原文语言原样展示，不翻译。

### 9. 前台接口与性能

- **接口**（公开只读路由，前缀 `/api/inspirations`，不要求登录；D9；缓存头与按 IP 限流见 [public-home-login-modal.md](../web/public-home-login-modal.md) 规则 2「公开灵感大厅与公开接口」）：
  - `GET /api/inspirations/entries`：查询参数 `q`、`source`、`category`、`mode`、`page`、`pageSize`；返回 `items`（列表公开投影：`id`、`mode`、`title`、`description`、`category`、`tags`、`ratio`、`credit`、`license`、`sourceId`、`sourceName`、`sourceUrl`、`publishedAt`、`firstSeenAt`、`coverUrl`（含版本参数）、`coverWidth`、`coverHeight`（封面就绪时为镜像封面的实际像素宽高，否则 `null`）；**不含 `prompt` 全文**）、`total`、`sourceCount`（去重来源数）、`page`、`pageSize` 与 `facets`（`sources: { id, name, count }[]`、`categories: { name, count }[]`、`modes` 各类型计数）。
  - `GET /api/inspirations/entries/:id`：详情，返回完整公开字段（含 `prompt`）；条目不存在或所属来源停用返回 404。
  - `GET /api/inspirations/covers/:entryId?v=<coverKeyHash>`：封面 WebP 流，仅所属来源启用且封面就绪时返回，缓存头与 404 条件见规则 5。
- **服务端化**：搜索、筛选、分面聚合、排序与分页均在服务端执行；非法参数按既有约定返回 422 或回退；不使用 SSE；同步写入与前台读取解耦，同步期间前台继续展示既有数据。
- **性能与索引**：按公网多用户规模设计。迁移建立 `inspiration_entries (source_id, external_id)` 唯一索引、`source_id`、`category`、`mode` 索引，以及排序表达式索引 `COALESCE(published_at, first_seen_at) DESC, id DESC`（原始 SQL）；搜索首版使用 `ILIKE` 配合上述筛选索引，暂不引入 PostgreSQL 全文索引或 `pg_trgm`，当条目规模达到十万级或搜索明显变慢时再评估升级。

### 10. 权限、安全与数据边界

- 管理接口全部经 `requireAdmin`（[admin-console.md](admin-console.md) 规则 1「访问控制」）；前台接口与封面接口公开只读、不要求登录（按 IP 限流见 [public-home-login-modal.md](../web/public-home-login-modal.md) 规则 2「公开灵感大厅与公开接口」）。
- 所有出站抓取（试抓取、定时 / 手动同步、封面下载与重定向）经 SSRF 校验与超时控制；XML 拒绝 DOCTYPE / 实体；上游内容视为不可信数据，统一纯文本化，不执行上游脚本或指令；上游返回的 HTML 不得注入前台。
- 错误、日志、审计只保留脱敏摘要与结构化错误码；不记录响应正文、堆栈或含凭据 / token 的完整 URL；前端不展示异常堆栈。
- 灵感数据是平台共享内容，不归属用户、不进入用户存储配额统计与用户删除 / 文件 GC 逻辑；不因现有用户文件清理而被回收。
- 版权与署名（D11）：条目保留 `credit` 与 `license`（如有）；详情弹窗在「更多信息」中展示署名与许可（如有，D13）；无安全链接时不渲染「查看原帖」；首版不做独立版权下架流程，通过后台删除来源处理（后续确有需要再补条目级删除）；原文语言原样展示。

## 技术影响（实现前逐文件复核）

- **数据库与迁移**（Prisma / PostgreSQL，`npm run db:migrate:new` + `db:migrate:deploy`）：新增三张表及索引——`inspiration_sources`、`inspiration_entries`（`@@unique([sourceId, externalId])`，`cover_attempts` INTEGER 默认 0，封面宽高 `cover_width` / `cover_height` 可空 INTEGER（2026-12-25 瀑布流修订 D16 新增，现有就绪封面按存储对象元数据回填一次），筛选 / 排序索引，`source_id` 外键 `ON DELETE CASCADE`）、`inspiration_sync_runs`（`@@index([sourceId, createdAt])`，`source_id` 外键 `ON DELETE CASCADE`）；迁移追加同来源活跃运行部分唯一索引与排序表达式索引。不修改既有表结构。
- **服务端新增模块**：灵感域 Service（来源 CRUD、五类适配器、同步 handler、封面下载 / 转码 / 存储、孤立封面清理、前台查询与分面、封面读取）；新增 BullMQ 队列 `inspiration-sync`、Worker 与周期调度 / 对账清扫，按现有 Worker 模式在 [server/index.ts](../../server/index.ts) 同进程启动并在 `shutdown()` 中优雅停机（自持 Redis 连接；独立并发：来源同步 2、封面并发 4）；同步封面阶段按条目即时落库，运行超时 / 中断保留已完成封面。不新增独立进程 / 容器，不修改 `worker.max_concurrency` 与媒体并发设置。新增依赖 `fast-xml-parser`（拒绝 DOCTYPE / ENTITY 的安全配置）；复用已有 `sharp`、`resolveAndValidate`、`fetchWithTimeout`、存储后端 `put / get / delete / list`、`writeAdminAuditTx`、`requireAdmin`、Zod schema、共享分页契约；好好学 AI 解析只做内嵌 JSON 文本解析、不执行页面脚本，YouMind 解析 Markdown 纯文本。不修改现有用户文件 GC / 配额 / 账本代码。
- **服务端常量（不进 `system_settings`）**：调度 tick 60s；feed 单请求超时 30s、运行总超时 5 分钟；feed 响应体 ≤ 10 MiB；单次有效条目上限 500；封面单图超时 15s、≤ 8 MiB、≤ 32MP、宽 640px、WebP quality 80、并发 4；连续封面失败上限 3；滞留运行判定 10 分钟；孤立封面清理周期与宽限期均为 24h；运行记录每来源 50 条 / 30 天；试抓取限频每管理员 10 次/分钟。
- **管理端前端**：新增 `web/src/app/(admin)/admin/inspirations/page.tsx`、`features/admin` 下类型 / API / 页面组件（来源管理 + 只读条目视图）/ i18n；`AdminShell.tsx` 的 `NAV_GROUPS` 配置组在提示词模板之后加入「灵感来源」；`AppIcon` 增补图标；复用现有 `AdminAlert`、分页、抽屉、确认框；`shared/admin.ts` 新增 `inspiration_source.*` 审计动作、`inspiration_source` 目标类型及审计查看页中英文标签。
- **前台前端**：新增 `web/src/app/(app)/inspirations/page.tsx` 与大厅页面组件（搜索、分面、卡片、详情弹窗、复制、响应式、i18n）；前台导航壳与账号菜单位置见 [web-studio-home-shell.md](../web/web-studio-home-shell.md) 技术影响；`proxy.ts` 不拦截 `/inspirations`（公开页，见 [public-home-login-modal.md](../web/public-home-login-modal.md) 规则 1「首页与访问分流」）；新增 API 客户端与类型；不修改 `(app)/layout.tsx` 全局顶栏、画布与生成链路；实现遵守 `web/AGENTS.md`。
- **前台详情弹窗改版（D13）**：修改 `web/src/features/inspiration/components/InspirationDetailDialog.tsx`（左右两栏大面板、固定头部与「提示词」标题行、提示词正文独立滚动、「更多信息」Popover）；新增「更多」/「更多信息」等中英文 i18n 文案；按新结构调整详情相关测试；不改动接口与列表。
- **存储与部署**：封面对象位于 `inspirations/` 前缀；部署文档说明生产桶 lifecycle 必须排除或对齐该前缀、备份与清理责任；孤立封面清理为进程内 24h 周期任务（仅日志、无新指标）；现有用户文件 GC 与配额无需改动。
- **文档**：实现时同步 [admin-console.md](admin-console.md) 的信息架构 / 导航与 [admin-audit-log-viewer.md](admin-audit-log-viewer.md) 的审计动作 / 目标类型；`specs/README.md` 索引已更新。

## 异常与边界

- 上游不可达、超时、限流、非预期格式、含 DOCTYPE / ENTITY 的 XML 或空结果：同步失败或成功但 0 条均分类记录；既有条目保持可见；不删除来源与旧条目。
- 单条缺字段、超长（超安全上限截断）、非法 URL / 日期、重复 `externalId`：跳过或截断并计数，不中断整批；单次超过 500 条有效条目按上游顺序截断并计数。
- 封面：防盗链、返回 HTML / 非图片 / 超大图 / 超像素 / SVG / 损坏图 → 标记 `failed` 占位；GIF / 动态图取首帧静态 WebP；重定向至内网被拒绝；新封面失败时保留旧封面；连续 3 次失败后暂停自动重试，手动同步或地址变更后重试；对象删除失败由孤立清理兜底；对象缺失的 `ready` 记录置回 `failed` 按策略重试。
- 参数非法（页码越界、未知 `mode` / `source` / `category`、查询过长）→ 422 或约定回退；筛选无结果、无启用来源、有来源无内容分别展示对应空态与重置入口。
- 停用来源条目与封面不进入前台接口但保留数据；删除来源后其条目与封面不可访问（404）；不存在的条目详情 404；`source_url` 非法或不安全时不渲染「查看原帖」。
- 并发：多实例调度重复认领、手动与定时同时触发、停用 / 删除与同步并发、Worker 崩溃遗留 `running` 运行，均由唯一索引 + CAS + 对账清扫收口，不产生重复条目或旧封面泄漏（旧封面须被回收）。
- 安全：上游文本不得以 HTML 注入前台；复制只复制纯文本；外链仅安全协议且 `noopener noreferrer`；封面接口只按 `entryId` 当前 `cover_key` 读取，不能用于任意对象访问；试抓取超限返回 429。
- 容量：大厅列表 / 分面 / 封面读取需索引与缓存策略；单次同步条目上限与封面并发有界，不阻塞用户请求或其他队列。

## 验收标准（首版，实现后逐项验证）

1. 迁移生成并应用成功：三张表、字段（含 `cover_attempts`）、唯一 / 外键 / 部分唯一 / 排序表达式索引与规则一致；既有表结构与数据不变。
2. 后台 `/admin/inspirations` 仅 admin 可访问（接口 401 / 403 与前端门）；配置组导航在提示词模板之后出现「灵感来源」；来源列表、新建、编辑、启停、删除、试抓取、立即同步、运行记录与只读条目视图全链路可用；校验与错误提示符合规则 6 / 7；写操作与审计同事务且审计摘要脱敏，失败不产生部分状态。
3. 五类适配器使用 fixture / 模拟上游验证：`seedance_cases`（`assignments` 两种结构、真实样本结构、全部有效案例含缺封面、500 条截断）、`json_feed`、`rss_atom`（RSS 2.0 与 Atom）、`haohaoxue_prompts`（内嵌 JSON 块提取、11 项分类映射、固定封面 URL、tags / ratio / credit、缺 id / 短 prompt / 重复跳过、无数据 `invalid_payload`）、`youmind_readmes`（分类前缀拆分、代码块 / 描述 / 作者 / 来源 / 日期解析、多 README 按 ID 与标题去重、缺字段跳过、空 README `invalid_payload`）解析、字段映射、回退、类型与长度上限符合规则 2；非法 JSON、含 DOCTYPE / ENTITY 的 XML、超限响应、SSRF 地址、含凭据 URL 被拒绝且错误可读。
4. 同步：新建启用立即触发 `create` 并成功；重新启用后在 tick 内被认领；定时到点自动触发；手动触发、重复触发返回 409；多实例只认领 / 执行一次；上游失败保留旧条目与原错误；滞留运行由清扫收口；Worker 崩溃 / 停机后可恢复且重跑幂等；停用 / 删除来源后前台与调度行为符合规则 1 / 3 / 4；Worker 与调度 / 清扫在 `server/index.ts` 同进程启动并在停机时优雅退出。
5. 仅镜像封面：封面下载、WebP 转码（宽 ≤ 640、quality 80、去元数据、动图取首帧）、独立前缀存储、不写 `file_objects` / `file_refs`、不计入配额、不被现有用户文件 GC 清理；失败占位、3 次上限与手动同步 / 地址变化重试生效；替换封面后旧对象被清理；来源删除后对象清理与 24h 孤立封面清理任务（日志验证）生效。
6. 前台大厅：公开可读（游客无需登录即可访问列表、筛选 / 搜索、详情与封面，访问权限、缓存头与限流见 [public-home-login-modal.md](../web/public-home-login-modal.md) 规则 2「公开灵感大厅与公开接口」）；仅展示启用来源条目；搜索、来源 / 分类 / 类型分面计数与联动、固定排序、服务端分页、三种空态符合规则 8 / 9；前台导航入口可用（见 [web-studio-home-shell.md](../web/web-studio-home-shell.md) 规则 1「侧栏与页面壳」）；移动端单列、筛选横向滚动、明暗主题切换正常。
7. 详情弹窗：桌面为左右两栏大面板（左栏媒体舞台居中完整展示封面、右栏 400–440px 信息面板），窄屏为上下布局且无横向溢出；右栏固定头部展示完整标题与一行元信息（类型图标、来源、分类、日期，无重复字段），「更多」触发按钮以 Popover 展示描述、标签、署名、许可与「查看原帖」（无安全链接时不渲染，原帖链接与其余附加信息均为空时不渲染「更多」）；「提示词」标题行右侧仅为「复制提示词」纯图标按钮，仅提示词正文区纵向滚动、标题行常驻；无底部操作栏与重复复制、无「填入创作」与草稿条；按需获取 `prompt` 全文，加载 / 失败 / 空态正确；Esc / 遮罩 / 关闭可用；复制成功反馈；封面只走自有带版本参数的 URL 且命中长缓存，无上游图片外链请求。
8. 接口与安全：前台只读接口公开（无需登录，超限 429）；非 admin 管理接口 403；非法参数 422；重复手动同步 409；试抓取超限 429；封面接口对不存在 / 未就绪 / 来源停用条目 404；公开接口响应不含内部 key、上游图片原地址或敏感配置；管理接口不含响应正文与凭据；出站全部经 SSRF 校验及超时 / 大小 / 重定向限制。
9. 类型检查、lint 与相关测试通过（按项目规则串行、单 worker 执行）；错误码与中英文 i18n 完整。

## 原型与调研证据（已验证事实）

- 原型路径：`.claude/prototype-inspiration/`，含 `README.md`（行为说明、11 项决策问题记录、验证记录）、`shots/` 01–11 截图、`data/sample-data.js`、`assets/covers/`。
- 已验证：20 条真实 Seedance 样本解析并镜像为本地 JPG 封面；页面 25 张图片全部本地、0 外链；详情弹窗操作调整在真实浏览器走查并更新 07 / 08 截图（显示「查看原帖 + 复制」，无底部按钮）；参考项目 open-ai-canvas 实读：内容包 1,319 条中 355 条本地 WebP 封面（seedance 115 / 767、haohaoxue 120 / 297、youmind 120 / 255），964 条远程；`import-inspirations.mjs` 默认 `thumbs: 120` 等距抽样；动态源只入库远程 `Image` URL。
- 原型数据与 localStorage（`noxrea-inspiration-prototype-v1`）仅用于原型，不代表生产数据；原型的 20 条样本筛选不是正式收录口径。

## 已确认决策

- D-A：采用 B 方案——后台订阅来源管理 + 前台灵感大厅 + 至少一个真实来源的只读解析试跑；原型隔离于 `.claude/prototype-inspiration/`，不接入生产、不做数据库迁移、不改生产 API / 配置 / 数据、不提交。
- D-B：详情弹窗操作调整——移除底部重复的「复制提示词」；本期不做「填入创作」及草稿条；「查看原帖」放到提示词卡片头部右上角与「复制」并列。
- D-C：媒体策略采用**仅镜像封面**——只下载并存储每条案例的封面缩略图到自有对象存储，不下载视频 / 原图大图 / 源站页面；封面失败可占位重试，由内容域管理生命周期；封面独立命名空间，不写入 `file_objects` / `file_refs`，不被现有用户文件 GC 回收。
- D1–D11（2026-12-22 用户确认「都按你建议的来，回写 Spec」，全部按推荐方案确认）：
  - **D1 来源类型**：首版只做 `seedance_cases` + `json_feed` + `rss_atom`，不做自定义字段映射。
  - **D1a Seedance 收录口径**：收录全部 `slug` 与 `promptFull` 非空的案例，不要求封面，单次上限 500 条；不沿用原型的演示筛选。
  - **D2 同步参数**：默认间隔 360 分钟（60 / 360 / 720 / 1440）；新建启用立即触发首次同步；手动重复触发返回 409；tick 60s；失败按下一常规周期重试，不做指数退避与主动告警；运行记录每来源 50 条或 30 天；全局参数为代码常量，不新增 `system_settings` 键。
  - **D3 条目下架**：上游缺失条目保留展示；首版不做条目级隐藏 / 删除；来源删除二次确认并级联清理条目、运行记录与封面。
  - **D4 去重**：`(sourceId, externalId)` 唯一 + `contentHash` 判变化；不做跨来源全局去重。
  - **D5 封面与运维**：宽 640px、WebP quality 80、去元数据、静态位图（GIF / 动态图取首帧，拒绝 SVG / HTML）；单图 ≤ 8 MiB、≤ 32MP、超时 15s；连续失败 3 次后暂停自动重试，地址变化或手动同步时重试；孤立封面清理为灵感域 24h 周期任务（宽限期 24h，仅日志）；XML 解析使用 `fast-xml-parser` 并拒绝 DOCTYPE / ENTITY；生产桶 lifecycle 须排除 / 对齐 `inspirations/` 前缀。
  - **D6 后台**：路由 `/admin/inspirations`，导航名「灵感来源」（配置组提示词模板之后）；首版含只读条目视图；不接入健康页 / 存储页观测。
  - **D7 解析与归一化**：`seedance_cases` 恒 `video`，`json_feed` / `rss_atom` 类型由来源 `defaults.mode` 决定；存储完整清洗文本（title ≤ 200、description ≤ 1000、prompt ≤ 20000，超限截断），展示层再截断；JSON Feed / RSS / Atom 字段映射与 Seedance 标题 / 描述回退按规则 2；原文不翻译。
  - **D8 前台**：路由 `/inspirations`，公开可读（2026-12-24 按 [public-home-login-modal.md](../web/public-home-login-modal.md) 规则 2「公开灵感大厅与公开接口」修订）；前台导航入口见 [web-studio-home-shell.md](../web/web-studio-home-shell.md) 规则 1「侧栏与页面壳」（不加全局顶栏）；固定按发布时间 / 首次发现时间倒序；卡片与详情展示署名，详情在有 `license` 时展示；不做条目级审核 / 隐藏 / 置顶。
  - **D9 接口与性能**：服务端分页 + 分面聚合；搜索首版 `ILIKE` + 索引（暂不引入 FTS / `pg_trgm`）；列表不下发 `prompt` 全文、详情接口返回；封面 URL 为 `/api/inspirations/covers/:entryId?v=<coverKeyHash>` 并长缓存；条目 / 封面公开缓存头与限流按 [public-home-login-modal.md](../web/public-home-login-modal.md) 规则 2「公开灵感大厅与公开接口」执行。
  - **D10 权限与审计**：审计动作 `inspiration_source.create / update / enable / disable / delete / sync`，`targetType = inspiration_source`；试抓取不写审计但限频每管理员 10 次/分钟；审计摘要 URL 仅保留 host + path。
  - **D11 版权与展示**：署名 / 许可有则展示；无安全链接不渲染「查看原帖」；原文原样展示；首版不做独立版权下架流程，通过后台删除来源处理。
  - **Worker 启动方式**：新增独立 BullMQ 队列 `inspiration-sync` 与 Worker 实例，按现有 `generation-tasks`、`media-renditions` 相同方式在 `server/index.ts` 同进程启动，不新增独立进程 / 容器；独立并发（来源同步 2、封面共享 4），不共用生成 / 媒体并发设置。
  - **D12 来源扩展（2026-12-22 用户确认「扩展并实现」）**：对齐参考项目 open-ai-canvas 的三个外部来源，`awesome-seedance` 继续使用 `seedance_cases`；新增 `haohaoxue_prompts`（配置 `pageUrl`，默认提示 `https://www.haohaoxue.com/prompts/`）与 `youmind_readmes`（配置 `readmeUrls` 1–5 个，默认提示 `YouMind-OpenLab/awesome-nano-banana-pro-prompts` 与 `YouMind-OpenLab/awesome-gpt-image-2` 的 `README_zh.md` 原始地址）；两者 `mode` 恒为 `image`，原文原样展示、不做语言过滤与翻译（好好学 AI 优先使用 `prompt_zh` 中文译稿，缺失回退 `prompt`）；好好学 AI 站点公开数据权利归原作者、未列开放再分发许可，后台 `license` 仅作署名登记，接入前由管理员确认合规。
- D13（2026-12-25，用户确认「就按这个方案，先更新 Spec」，参考 https://jimeng.jianying.com/ai-tool/explore 图片作品详情实测：左侧约 840px 媒体舞台 + 右侧约 440px 信息面板，标题 / 日期、提示词主体、次要规格收进「更多」、底部生成操作）：详情弹窗改为左右两栏大面板（左栏媒体居中完整展示、右栏 400–440px 信息面板），右栏固定头部（标题 + 一行元信息）与固定「提示词」标题行（仅右侧一个纯图标「复制提示词」按钮，不设底部操作栏），仅提示词正文区纵向滚动；描述、标签、署名、许可与「查看原帖」收进「更多信息」Popover，不显示重复的来源 / 分类字段网格、标签墙与独立描述块；不引入即梦的关注 / 点赞 / 收藏 / 做同款 / 在画布中编辑；移动端改为上下结构；本轮只调整详情弹窗，不改接口与列表。（2026-12-25 用户反馈「复制提示词」按钮与「查看原帖」保持同一样式：改为幽灵 / 文本小按钮，替换原次级实心按钮设计。2026-12-29 用户确认详情页文案冗余、且「查看原帖」放在「更多」里更好：提示词标题行只留纯图标「复制提示词」（`icon-xs` 幽灵按钮 + `aria-label`，不加 Tooltip），「查看原帖」移入「更多」Popover 底部并保留带文字外链样式与安全链接门控；「更多」仍保留文字。）

## 待确认事项

目前无阻塞实现的待确认事项。2026-12-22 用户确认「都按你建议的来，回写 Spec」，D1–D11 全部按推荐方案确认并回写为正式规则与决策记录。实现中如发现与代码、技术约束或业务逻辑冲突，按 `AGENTS.md` 十二.4 暂停受影响部分并更新 Spec 重新确认。

- 实现中调整（已确认）：`haohaoxue_prompts` 297 条封面在已确认的「封面并发 4、运行总超时 5 分钟」下，原「整批封面完成后统一 Tx2 落库」会在 5 分钟超时后丢失全部已完成进度（297 条保持 `pending`，下次重试重复全量下载）。未改动已确认常量，已将封面结果改为逐张即时持久化（运行超时 / 中断保留已完成封面，未完成条目由后续同步继续），并补充中断回归测试；同步更新规则 3 / 5 与技术影响。

## 当前状态

- 状态：**已实现**（原实现：2026-12-22 起草；同日用户确认后回写规则；同日用户指示「开始实现」完成实现与自检；同日用户确认「扩展并实现」后按 D12 扩展并实现 `haohaoxue_prompts` / `youmind_readmes`；2026-12-23 完成人工验收走查，实现随提交 `86e34c5f` 合并推送至 `main`，同日用户将状态设为「已实现」。2026-12-25 用户确认详情弹窗改版 D13 并更新 Spec，代码随 `7edfd016` 提交并推送，2026-12-25 用户将状态设为「已实现」。）
- 2026-12-25 详情弹窗改版（D13，规则 8「前台灵感大厅」与验收标准 7）：**代码已实现并随 `7edfd016` 提交推送，2026-12-25 用户将状态设为「已实现」**；改动 `web/src/features/inspiration/components/InspirationDetailDialog.tsx`（1280px 两栏大面板：左媒体舞台 / 右 440px 信息面板、固定头部 + 固定提示词标题行 + 正文独立滚动、「更多」Popover）、中英文 i18n（新增 `inspirations.detail.more` / `moreInfo` / `description`，`copyPrompt` 文案改为「复制提示词 / Copy prompt」，移除已不用的 `source` / `category` / `publishedAt`）、测试 `InspirationHallPage.test.tsx`；「复制提示词」按用户反馈改为与「查看原帖」一致的幽灵按钮；定向测试 34 通过、`npm run typecheck` / `npm run lint` / `npm run check:spec-links` 通过，浏览器走查桌面（1280 / 840+440）与移动端上下布局、明暗主题、Popover 通过。
- 2026-12-25 瀑布流修订（D16，规则 2 / 5 / 9，布局与展示见 [inspiration-hall-layout.md](../web/inspiration-hall-layout.md) D16–D19）：`inspiration_entries` 新增 `cover_width` / `cover_height`（迁移 `20261224172617_add-inspiration-cover-dimensions`，开发库已 `db:migrate:deploy`），转码返回输出 WebP 实际宽高并在封面成功 / 清空 / 置回 `failed` 时同步维护；前台公开投影新增 `coverWidth` / `coverHeight`（仅封面就绪时非空）；新增维护脚本 `scripts/inspirations/backfill-cover-dimensions.mts`（`npm run inspirations:backfill-cover-dims`），开发库回填 1057 个封面 / 1057 条条目，失败 0（`cover_status = ready` 宽高缺失 0）。
- 已完成实现（提交 `86e34c5f`，已合并推送至 `main`）：三张表与迁移 `20261222132924_add-inspiration-hub`；共享契约（`shared/inspirations.ts`、审计动作与目标类型）；五类适配器（含 `haohaoxue_prompts` 与 `youmind_readmes`）、文本清洗、受控 HTTP / SSRF 校验、封面转码与生命周期、同步服务（封面逐张即时持久化）、队列 `inspiration-sync`、调度器、Worker 与孤立封面清理；管理接口与管理后台 `/admin/inspirations`（来源管理、试抓取、立即同步、运行记录、只读条目视图）；前台接口与 `/inspirations` 灵感大厅、项目页入口及 `proxy.ts` 鉴权匹配；README 与管理后台 / 存储切换文档同步。
- 已验证事实：
  - 开发库已执行 `npm run db:migrate:deploy`，应用 `20261222132924_add-inspiration-hub`（15 migrations）。
  - 串行检查通过：`npm run typecheck`；`npm run lint`（0 error，9 条既有 warning）；`npm run test:server`（184 passed / 3 skipped，2454 passed / 14 skipped）；web 全量测试（395 files / 4077 tests passed）；`npm run check:spec-links`；`git diff --check`；扩展两类适配器与逐张即时持久化的定向测试通过（adapters 20、shared 10、admin service 11、route 11、architecture 5、sync 11、web 3 文件 39）。
  - 2026-12-23 代码审查修正（随提交 `86e34c5f` 合入 `main`，不改变已确认业务规则）：共享封面 key 删除前检查 DB 引用；无封面运行同样检查中止并在适配器返回后检查中止；RSS / Atom 署名只解码一次、Atom `source_url` 不再回退 enclosure 链接；YouMind 逐 README 校验至少产生一条有效条目；滞留运行清扫按 id 游标分页处理全部记录（>500 条不再饥饿）；默认 tags / readmeUrls 先按归一化口径去重再校验数量；清理未使用导出、统一 id 前缀与间隔选项常量来源；补充对应回归测试（adapters 23、shared 11、sync 14）。
  - 真实上游试抓取（管理 API，2026-12-22）：`haohaoxue_prompts`（`https://www.haohaoxue.com/prompts/`）`total=297 accepted=297 skipped=0`；`youmind_readmes`（2 个 README_zh.md）`total=255 accepted=255 skipped=0`；两者与参考项目静态目录的 297 / 255 条计数一致。
  - 开发库真实同步（开发环境 NAS PostgreSQL / MinIO 桶 `leosa`，未触碰生产数据）：启用来源 3 个——`awesome-seedance`（`src_CzL4d2hD8qHrQ_t8`，500 条，封面 ready 497 / none 3）；好好学 AI（`src_q_QdCoPTYblY903f`，`haohaoxue_prompts`，297 条，封面 ready 297 / failed 0 / pending 0，成功运行约 240s，曾 2 次 300s 超时后由逐张即时持久化修复收敛）；YouMind 提示词库（`src_zyRt_lQEskM-uhkZ`，`youmind_readmes`，255 条，封面 ready 254 / failed 1 / pending 0，失败条目 externalId `6847` 重试后仍上游 `fetch_timeout`，保留占位）。
  - 真实浏览器走查（开发环境，MinIO 桶 `leosa`；使用公开 RSS 源 designboom 10 条与镜像封面）：管理端新建校验、RSS 试抓取（只读摘要 / 预览 / 首条 JSON）、创建触发同步、10 条条目与 10 个 WebP 封面就绪、运行记录（新建 / 手动各 1 条成功）、条目只读筛选、编辑保存、停用后前台隐藏（无启用来源空态）、重新启用恢复展示、删除二次确认（取消 / 确认）、删除后条目与 `inspirations/` 前缀对象清空、封面接口 `image/webp` / `Cache-Control: private, max-age=31536000, immutable` / `X-Content-Type-Options: nosniff`、未登录 401、删除后封面 404；审计日志产生 `inspiration_source.create/update/disable/enable/sync/delete` 且摘要仅 host + path。
  - 前台走查：桌面明暗主题、卡片 / 来源 / 分类 / 类型分面、搜索防抖与筛选空态重置、详情按需加载 prompt、许可与署名展示、单复制按钮与复制成功反馈、查看原帖 `target=_blank` + `rel=noopener noreferrer`、无「填入创作」、Esc 关闭、移动端 390px 单列与筛选行横向滚动且页面无横向溢出、项目页「灵感大厅」入口。
  - 2026-12-23 人工验收走查（开发环境，未修改代码）：管理端验证新建校验、RSS 只读试抓取（designboom）、保存后自动 `create` 同步、并发手动同步 409、立即同步、编辑保存、停用立即隐藏与重新启用后 tick 自动调度、删除二次确认与级联清理、运行记录、只读条目筛选、参数 422、试抓取第 11 次 429、未登录 401 与审计详情脱敏（仅 host + path）；前台验证 1,052 条 / 3 个来源加载、搜索「京都」11 条且来源 / 分类 / 类型分面联动、来源筛选、空态重置、服务端分页第 2 页、详情按需请求 `prompt`、「查看原帖 + 复制」顺序、纯文本复制与约 3 秒成功反馈、Esc / 关闭按钮 / 遮罩关闭、仅自有封面 URL 且停用来源 / 未就绪封面返回 404、项目页入口与返回、明暗主题切换、390px 移动端单列与筛选横向滚动且页面无横向溢出；公开列表 / 详情响应仅含公开投影字段（无 `cover_key` / `content_hash` / `originalImageUrl` / 来源配置，列表不含 `prompt`），列表 / 详情缓存头 `private, max-age=30`，封面 `private, max-age=31536000, immutable`。验收用临时来源已删除，开发库保留原有 3 个来源 / 1,052 条（验收产生的审计日志按审计不可变留存）。
- 验收与交付说明：2026-12-23 用户将状态设为「已实现」；实现代码随提交 `86e34c5f` 合并推送至 `main`。本轮验收使用运行中的开发前后端服务（未重启或终止用户进程）；`seedance_cases` 与 `json_feed` 真实远端抓取未在浏览器逐类走查（由服务端单元 / 集成测试覆盖），扩展两类已完成真实试抓取与开发库同步，管理后台新建两类来源表单由前端测试覆盖，未在浏览器逐类点按走查。
- 存储工具说明（2026-12-23 修复）：`npm run storage:audit` 已识别 `inspirations/covers/` 前缀并与 `inspiration_entries.cover_key` 只读对账（对象无引用属孤儿、条目 `cover_key` 缺对象属缺失，计入异常；`inspirations/` 下其它路径仍按未知列出）。存储迁移工具仍将该前缀按未知形态列入人工清单（只读列举、不自动删除），是否纳入迁移对账需另行确认。
- 2026-12-25（状态更新）：详情弹窗改版（D13）已随 `7edfd016` 提交并推送，`npm run check:spec-links` 与 `git diff --check` 通过；用户指示「改为已实现」，Spec 状态更新为「已实现」。
- 2026-12-29 图标按钮调整（D13，规则 8「前台灵感大厅」与验收标准 7）：用户反馈「这里面不用写文字，只放图标就行了吧，毕竟那么明显」并确认「查看原贴放在更多里比较好」，不加 Tooltip、「更多」保持文字；提示词标题行仅留 `icon-xs` 幽灵纯图标「复制提示词」按钮（`aria-label` 提供可访问名称），「查看原帖」移入「更多」Popover 底部并保留带文字外链样式与安全链接门控，`hasMoreInfo` 纳入安全原帖链接；同步更新规则 8、D13、验收标准 7 与定向测试。
