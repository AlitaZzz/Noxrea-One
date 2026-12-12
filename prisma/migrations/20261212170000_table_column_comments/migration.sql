-- 表与列注释：表结构是业务语义的权威真相，注释随迁移进入所有环境。
-- media_profiles / media_renditions 的注释已随各自建表迁移落库，此处不重复。
-- 覆盖率由 server/__tests__/core/database/schema-comments.test.ts 守护：
-- public 下不以 "_" 开头的表，必须表注释与全部列注释齐全。

-- ── users ──
COMMENT ON TABLE "users" IS '用户账户。一行一个账号；username 全局唯一；密码只存 bcrypt 哈希；role=admin|user，首个注册用户在注册事务内自动成为 admin；token_version 用于 JWT 吊销。';
COMMENT ON COLUMN "users"."id" IS '自增主键。';
COMMENT ON COLUMN "users"."username" IS '登录用户名，全局唯一；格式与大小写规则由应用层校验。';
COMMENT ON COLUMN "users"."password_hash" IS '密码的 bcrypt 哈希（含盐与代价参数），不存明文。';
COMMENT ON COLUMN "users"."role" IS '角色：admin（管理员）| user（普通用户）；首个注册用户由注册事务判定为 admin。';
COMMENT ON COLUMN "users"."email" IS '可选邮箱，全局唯一；当前仅作存储，不用于登录或找回密码（邮箱验证流程未落地）。';
COMMENT ON COLUMN "users"."email_verified_at" IS '邮箱验证完成时间；NULL 表示未验证；验证流程启用前恒为 NULL。';
COMMENT ON COLUMN "users"."display_name" IS '展示名；NULL 或空串时序列化按 username 回退（toPublicUser 单点）。';
COMMENT ON COLUMN "users"."last_login_at" IS '最近一次登录成功的时间；从未登录为 NULL。';
COMMENT ON COLUMN "users"."avatar" IS '头像存储 key（内容寻址，形如 {userId}/{hash[:2]}/{hash}{ext}）；NULL 表示无自定义头像；引用登记在 file_refs（source_type=avatar）。';
COMMENT ON COLUMN "users"."theme" IS '界面主题偏好：dark | light。';
COMMENT ON COLUMN "users"."lang" IS '界面语言偏好：zh | en。';
COMMENT ON COLUMN "users"."is_active" IS '账户是否启用；false 表示账号被停用，不可登录。';
COMMENT ON COLUMN "users"."token_version" IS '凭据版本号，默认 0；修改密码时递增；JWT 携带签发时的值，与库中不一致即视为已吊销。';
COMMENT ON COLUMN "users"."created_at" IS '账户创建时间。';
COMMENT ON COLUMN "users"."updated_at" IS '最近更新时间（Prisma @updatedAt 自动维护）。';

-- ── generation_tasks ──
COMMENT ON TABLE "generation_tasks" IS '生成任务。一行一次提交给上游模型的生成请求；状态机 pending → processing → completed/failed；submission_state 是防重复提交的闸门；异步任务按 next_poll_at 调度轮询；产物下载落盘后以内容寻址 key 记录。';
COMMENT ON COLUMN "generation_tasks"."id" IS '任务 id（UUID 字符串），创建时生成，贯穿提交、轮询与终态写入。';
COMMENT ON COLUMN "generation_tasks"."user_id" IS '发起任务的用户，外键 users.id。';
COMMENT ON COLUMN "generation_tasks"."node_id" IS '发起任务的画布节点 id；结果按此回填到对应节点。';
COMMENT ON COLUMN "generation_tasks"."type" IS '任务模态（权威字段）：image | video | llm；决定执行能力、结果形态与导出方式。';
COMMENT ON COLUMN "generation_tasks"."model" IS '请求的模型标识（写入时的模型名）；为空表示请求未显式指定模型。';
COMMENT ON COLUMN "generation_tasks"."protocol" IS '上游协议适配器：openai | ark；写入时取自渠道配置，仅作记录与恢复轮询回退链使用。';
COMMENT ON COLUMN "generation_tasks"."prompt" IS '生成提示词。';
COMMENT ON COLUMN "generation_tasks"."config" IS '生成参数 JSON 文本：经渠道 model-ui allowedFields 白名单过滤后的请求参数（如尺寸、数量、时长）；参考素材另存 ref_* 列，不在其中。';
COMMENT ON COLUMN "generation_tasks"."ref_images" IS '参考图存储 key 数组 JSON 文本；入库前已 key 化，无参考为 NULL。';
COMMENT ON COLUMN "generation_tasks"."ref_audios" IS '参考音频存储 key 数组 JSON 文本；无参考为 NULL。';
COMMENT ON COLUMN "generation_tasks"."ref_videos" IS '参考视频存储 key 数组 JSON 文本；无参考为 NULL。';
COMMENT ON COLUMN "generation_tasks"."result_urls" IS '产物存储 key 数组 JSON 文本；下载落盘后写入内容寻址 key（同字节不同上游表示会合并），不是上游临时 URL；无产物为 NULL。';
COMMENT ON COLUMN "generation_tasks"."result_text" IS 'LLM 任务的文本结果；非 LLM 任务为 NULL。';
COMMENT ON COLUMN "generation_tasks"."status" IS '任务状态：pending（待执行）| processing（执行或轮询中）| completed（成功终态）| failed（失败终态）。';
COMMENT ON COLUMN "generation_tasks"."error" IS '失败原因文本（含上游原始错误），面向用户展示。';
COMMENT ON COLUMN "generation_tasks"."error_code" IS '机器可读失败分类码（前端据此查 i18n、按码统计失败分布），不存上游原文。';
COMMENT ON COLUMN "generation_tasks"."retry_count" IS '已重试次数；受 worker.max_retries 限制，进入失败终态后不再增加。';
COMMENT ON COLUMN "generation_tasks"."upstream_task_id" IS '上游异步任务的 id，轮询与恢复依据；同步任务或尚未提交为 NULL。';
COMMENT ON COLUMN "generation_tasks"."started_at" IS '最近一次开始执行的时间。';
COMMENT ON COLUMN "generation_tasks"."completed_at" IS '进入终态（completed 或 failed）的时间；未终态为 NULL。';
COMMENT ON COLUMN "generation_tasks"."submission_state" IS '提交闸门标记：not_sent（尚未进入上游发送路径）| in_flight（闸门 CAS 独占成功，上游请求可能已在途）；in_flight 中断后绝不重发。';
COMMENT ON COLUMN "generation_tasks"."next_poll_at" IS '下一次轮询到期时间；NULL 表示未进入轮询等待；僵尸清扫据此判定 tick 逾期。';
COMMENT ON COLUMN "generation_tasks"."async_poll_attempts" IS '当轮轮询已执行次数；重入队（预算耗尽）时归零，与退避和 worker.async_poll_max_attempts 判定共用。';
COMMENT ON COLUMN "generation_tasks"."created_at" IS '任务创建时间。';
COMMENT ON COLUMN "generation_tasks"."updated_at" IS '最近更新时间；执行段心跳与租约判定依赖该列的持续推进。';

-- ── canvas_projects ──
COMMENT ON TABLE "canvas_projects" IS '画布项目。一行一个画布，canvas_data 是完整画布 JSON；revision 提供乐观并发；node_count 与 thumbnail_src 是列表摘要冗余列，在内容保存事务内派生，列表查询不再读取 canvas_data。';
COMMENT ON COLUMN "canvas_projects"."id" IS '项目 id：14 字符时间有序短 id，应用层生成（server/utils/id.ts）。';
COMMENT ON COLUMN "canvas_projects"."user_id" IS '归属用户，外键 users.id。';
COMMENT ON COLUMN "canvas_projects"."name" IS '项目名称。';
COMMENT ON COLUMN "canvas_projects"."canvas_data" IS '画布完整 JSON 文本（节点、连线、视口等）；只供打开画布时整替读取，列表查询不读取本列。';
COMMENT ON COLUMN "canvas_projects"."cover_key" IS '用户自定义封面存储 key；NULL 时列表页回退首图预览；引用登记在 file_refs（source_type=canvas_cover），防 GC 回收。';
COMMENT ON COLUMN "canvas_projects"."revision" IS '乐观并发版本号，从 1 起；内容保存成功时原子递增；改名、改封面等元数据更新不递增。';
COMMENT ON COLUMN "canvas_projects"."node_count" IS '列表摘要：画布节点数；内容保存事务内由 canvas_data 派生；坏数据降级为 0。';
COMMENT ON COLUMN "canvas_projects"."thumbnail_src" IS '列表摘要：首个带 src 的图片节点 src（与封面无关）；内容保存事务内派生；无可用图片降级为 NULL。';
COMMENT ON COLUMN "canvas_projects"."created_at" IS '项目创建时间。';
COMMENT ON COLUMN "canvas_projects"."updated_at" IS '最近更新时间。';

-- ── model_providers ──
COMMENT ON TABLE "model_providers" IS '模型供应商渠道。一行一个用户配置的上游渠道；protocol 决定协议适配器；api_key 明文存库（项目已确认的密钥处理基准），列表接口掩码下发。';
COMMENT ON COLUMN "model_providers"."id" IS '自增主键。';
COMMENT ON COLUMN "model_providers"."user_id" IS '渠道归属用户，外键 users.id；删除用户时级联删除。';
COMMENT ON COLUMN "model_providers"."name" IS '渠道显示名。';
COMMENT ON COLUMN "model_providers"."base_url" IS '上游 API 根地址；用于请求 URL 拼接与厂商匹配。';
COMMENT ON COLUMN "model_providers"."api_key" IS '上游 API 密钥，明文存储；列表接口掩码展示，明文仅通过专用接口返回。';
COMMENT ON COLUMN "model_providers"."protocol" IS '协议适配器：openai | ark；决定请求构建、响应解析与异步轮询方式。';
COMMENT ON COLUMN "model_providers"."created_at" IS '渠道创建时间。';
COMMENT ON COLUMN "model_providers"."updated_at" IS '最近更新时间。';

-- ── model_infos ──
COMMENT ON TABLE "model_infos" IS '渠道下的模型条目。一行一个可用模型及能力声明；随渠道删除级联删除。';
COMMENT ON COLUMN "model_infos"."id" IS '自增主键。';
COMMENT ON COLUMN "model_infos"."provider_id" IS '所属渠道，外键 model_providers.id；渠道删除时级联删除。';
COMMENT ON COLUMN "model_infos"."name" IS '模型标识：提交给上游的 model 名。';
COMMENT ON COLUMN "model_infos"."capabilities" IS '能力列表 JSON 数组文本（如 image / video / llm）；决定该模型可承载的生成能力与前端字段白名单。';
COMMENT ON COLUMN "model_infos"."created_at" IS '条目创建时间。';

-- ── asset_folders ──
COMMENT ON TABLE "asset_folders" IS '资产文件夹（个人素材库目录树）。每个用户每个 scope 恰有一个 kind=uncategorized 的系统未分类目录（部分唯一索引约束）；direct_count 冗余直接条目数。';
COMMENT ON COLUMN "asset_folders"."id" IS '自增主键。';
COMMENT ON COLUMN "asset_folders"."user_id" IS '文件夹归属用户，外键 users.id；删除用户时级联删除。';
COMMENT ON COLUMN "asset_folders"."name" IS '文件夹名。';
COMMENT ON COLUMN "asset_folders"."scope" IS '资产域；当前仅 personal。';
COMMENT ON COLUMN "asset_folders"."kind" IS '目录类型：normal（普通目录）| uncategorized（系统未分类目录，每用户每 scope 唯一，由部分唯一索引约束）。';
COMMENT ON COLUMN "asset_folders"."parent_id" IS '父目录 id；NULL 表示根目录；删除目录时级联删除子树。';
COMMENT ON COLUMN "asset_folders"."direct_count" IS '直接子条目数（不含子目录）；条目新增、删除、移动时维护。';
COMMENT ON COLUMN "asset_folders"."created_at" IS '文件夹创建时间。';

-- ── asset_items ──
COMMENT ON TABLE "asset_items" IS '资产条目（个人素材库）。file_key 为托管存储 key 或外部 http(s) URL；托管 key 通过 (user_id, scope, file_key) 唯一并关联 file_objects；引用登记在 file_refs（source_type=asset_item）。宽高等媒体元数据不在此表，以 file_objects 探测值为准。';
COMMENT ON COLUMN "asset_items"."id" IS '自增主键。';
COMMENT ON COLUMN "asset_items"."user_id" IS '条目归属用户，外键 users.id；删除用户时级联删除。';
COMMENT ON COLUMN "asset_items"."folder_id" IS '所在文件夹，外键 asset_folders.id；文件夹存在条目时禁止删除（RESTRICT），条目需先移动。';
COMMENT ON COLUMN "asset_items"."scope" IS '资产域；当前仅 personal。';
COMMENT ON COLUMN "asset_items"."file_key" IS '来源引用：托管存储 key（内容寻址，形如 {userId}/{hash[:2]}/{hash}{ext}）或外部 http(s) URL；同一用户同一 scope 下唯一。';
COMMENT ON COLUMN "asset_items"."source_type" IS '来源类型（自由文本，可空串）：upload | generate | derived，由创建入口（画布节点来源等）传入，仅作展示与追溯。';
COMMENT ON COLUMN "asset_items"."name" IS '条目名称。';
COMMENT ON COLUMN "asset_items"."type" IS '条目类型（自由文本）；画布保存入口当前写 other，媒体大类由 media_type 表达。';
COMMENT ON COLUMN "asset_items"."media_type" IS '媒体大类：image | video | audio；空串表示未知；用于预览与筛选。';
COMMENT ON COLUMN "asset_items"."description" IS '用户描述。';
COMMENT ON COLUMN "asset_items"."tags" IS '标签 JSON 数组文本。';
COMMENT ON COLUMN "asset_items"."prompt" IS '生成该素材所用的提示词；非生成来源为空串。';
COMMENT ON COLUMN "asset_items"."created_at" IS '条目创建时间。';
COMMENT ON COLUMN "asset_items"."updated_at" IS '最近更新时间。';

-- ── file_objects ──
COMMENT ON TABLE "file_objects" IS '内容寻址文件对象登记。每行一个 (user_id, hash) 对象；file_refs 账本是引用事实来源，本表 ref_count 只是聚合；引用归零并超过宽限期后由 GC 回收对象与本行。';
COMMENT ON COLUMN "file_objects"."user_id" IS '对象归属用户；与 hash 组成复合主键。';
COMMENT ON COLUMN "file_objects"."hash" IS '内容 SHA256（十六进制）；对象键按 {userId}/{hash[:2]}/{hash}{ext} 派生。';
COMMENT ON COLUMN "file_objects"."size" IS '对象字节数。';
COMMENT ON COLUMN "file_objects"."mime_type" IS '探测得到的 MIME 类型；未知为空串。';
COMMENT ON COLUMN "file_objects"."ext" IS '扩展名（含前导点，如 .png）；随 MIME 探测确定。';
COMMENT ON COLUMN "file_objects"."source" IS '登记来源：upload（用户上传）| derived（服务端派生）| generated（模型生成）| unknown；同一对象再次登记时更新为最近一次写入来源。';
COMMENT ON COLUMN "file_objects"."width" IS '媒体像素宽；非图片/视频或探测失败为 NULL。';
COMMENT ON COLUMN "file_objects"."height" IS '媒体像素高；非图片/视频或探测失败为 NULL。';
COMMENT ON COLUMN "file_objects"."duration" IS '时长（秒，视频/音频）；其他类型或探测失败为 NULL。';
COMMENT ON COLUMN "file_objects"."ref_count" IS '引用计数聚合值（由 file_refs 账本汇总）；归零后超过 storage.gc_grace_hours 宽限期可被 GC。';
COMMENT ON COLUMN "file_objects"."created_at" IS '对象首次登记时间。';
COMMENT ON COLUMN "file_objects"."updated_at" IS '最近更新时间。';

-- ── file_refs ──
COMMENT ON TABLE "file_refs" IS '文件引用账本。每行表示一个业务来源（画布内容、画布封面、资产条目或头像）对某内容哈希的引用数量；是删除、复制与对账的事实来源，file_objects.ref_count 由账本聚合。';
COMMENT ON COLUMN "file_refs"."id" IS '自增主键。';
COMMENT ON COLUMN "file_refs"."user_id" IS '引用归属用户。';
COMMENT ON COLUMN "file_refs"."source_type" IS '来源类型：canvas（画布内容）| canvas_cover（项目封面）| asset_item（资产条目）| avatar（用户头像）。';
COMMENT ON COLUMN "file_refs"."source_id" IS '来源 id，统一存字符串：画布/项目短 id、资产条目 id 或用户 id。';
COMMENT ON COLUMN "file_refs"."hash" IS '被引用内容的 SHA256（十六进制）。';
COMMENT ON COLUMN "file_refs"."count" IS '该来源内部对同一内容的引用数量（按节点/条目计）。';
COMMENT ON COLUMN "file_refs"."created_at" IS '账本行创建时间。';
COMMENT ON COLUMN "file_refs"."updated_at" IS '最近更新时间。';

-- ── agent_sessions ──
COMMENT ON TABLE "agent_sessions" IS 'Agent 会话。一行一个聊天会话，可绑定一个画布项目；随用户或项目删除级联删除。';
COMMENT ON COLUMN "agent_sessions"."id" IS '自增主键。';
COMMENT ON COLUMN "agent_sessions"."user_id" IS '会话归属用户，外键 users.id；删除用户时级联删除。';
COMMENT ON COLUMN "agent_sessions"."project_id" IS '绑定的画布项目短 id；NULL 表示未绑定画布；项目删除时级联删除会话。';
COMMENT ON COLUMN "agent_sessions"."title" IS '会话标题；默认 New Chat。';
COMMENT ON COLUMN "agent_sessions"."created_at" IS '会话创建时间。';
COMMENT ON COLUMN "agent_sessions"."updated_at" IS '最近更新时间。';

-- ── agent_messages ──
COMMENT ON TABLE "agent_messages" IS 'Agent 会话消息。按创建时间升序构成对话；随会话删除级联删除。';
COMMENT ON COLUMN "agent_messages"."id" IS '自增主键。';
COMMENT ON COLUMN "agent_messages"."session_id" IS '所属会话，外键 agent_sessions.id；会话删除时级联删除。';
COMMENT ON COLUMN "agent_messages"."role" IS '消息角色：user | assistant | tool。';
COMMENT ON COLUMN "agent_messages"."content" IS '消息文本内容；纯工具调用消息可为空串。';
COMMENT ON COLUMN "agent_messages"."tool_call_id" IS 'tool 消息对应的工具调用 id；非 tool 消息为 NULL。';
COMMENT ON COLUMN "agent_messages"."tool_name" IS 'tool 消息的工具名称；非 tool 消息为 NULL。';
COMMENT ON COLUMN "agent_messages"."tool_calls" IS 'assistant 消息发起的工具调用数组 JSON 文本；无工具调用为 NULL。';
COMMENT ON COLUMN "agent_messages"."ref_images" IS '参考图存储 key 数组 JSON 文本；无参考为 NULL。';
COMMENT ON COLUMN "agent_messages"."created_at" IS '消息创建时间。';

-- ── system_settings ──
COMMENT ON TABLE "system_settings" IS '运行期系统设置。键集合、类型与默认值由 server/core/settings/registry.ts 的 SETTING_DEFS 唯一定义；启动时补齐缺失键并读入进程内不可变快照，运行期不回库，修改库值需重启生效。';
COMMENT ON COLUMN "system_settings"."key" IS '设置键（如 auth.registration_enabled）；必须存在于 SETTING_DEFS，库中多余的键被忽略。';
COMMENT ON COLUMN "system_settings"."value" IS '规范化文本值；启动时按注册表 schema 校验与解析，非法值导致启动失败。';
COMMENT ON COLUMN "system_settings"."created_at" IS '行创建时间。';
COMMENT ON COLUMN "system_settings"."updated_at" IS '最近修改时间。';
