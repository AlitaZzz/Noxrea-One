/**
 * 错误码字典（服务端唯一真源）。
 *
 * 命名采用「点分域前缀 + snake_case」，与前端 i18n 中 error 命名空间的嵌套 key
 * 一一对应：错误码 `generation.upstream_http_error` 对应文案 key
 * `error.generation.upstream_http_error`。
 *
 * 新增错误码流程：先在此登记 → 再补充 zh-CN / en-US 双语文案。
 * 未登记的错误码会因类型约束无法通过编译，避免漏翻。
 */
import {
  GENERATION_ERROR_PREFIX,
  VIDEO_PREVIEW_ERROR_PREFIX,
} from "@leosa/shared/admin";

export const ERROR_CODES = [
  // ── 通用 ──
  /** 请求体不是合法 JSON */
  "common.invalid_json",
  /** 服务端返回内容为空 */
  "common.empty_response",
  /** 服务端响应格式异常 */
  "common.unexpected_response",
  /** 未登录或凭证无效 */
  "common.unauthorized",
  /** 请求参数不合法（字段校验未通过） */
  "common.invalid_request",
  /** 无访问权限 */
  "common.forbidden",
  /** 资源不存在 */
  "common.not_found",
  /** 资源冲突（如重名） */
  "common.conflict",
  /** 触发限流 */
  "common.rate_limited",
  /** 服务端内部错误 */
  "common.internal_error",
  /** 请求体超过体积上限 */
  "common.body_too_large",

  // ── 画布 ──
  /** 缺少 type 查询参数 */
  "canvas.missing_type_param",
  /** 提示词模板不存在 */
  "canvas.template_not_found",
  /** 项目 ID 非法 */
  "canvas.invalid_project_id",
  /** 项目不存在 */
  "canvas.project_not_found",
  /** 画布中不存在指定的时间线节点 */
  "canvas.node_not_found",
  /** 编辑权租约令牌已失效（被其他页面实例抢占 / 握手轮换） */
  "canvas.editor_lease_lost",
  /** 操作基线既不是当前值也不是目标值（字段 / 对象已被第三方改写） */
  "canvas.field_conflict",
  "canvas.snapshot_stale",
  /** 同一 mutationId 携带了不同的请求内容 */
  "canvas.mutation_id_reused",
  /** operations 的目标节点/连线不存在 */
  "canvas.object_missing",
  /** operations 新增的节点/连线 id 已存在 */
  "canvas.object_conflict",
  /** operations 结构、路径、字段值非法或应用后校验失败 */
  "canvas.invalid_operation",

  // ── 素材 ──
  /** 素材分类 ID 非法 */
  "assets.invalid_folder_id",
  /** 素材分类不存在 */
  "assets.folder_not_found",
  /** 素材 ID 非法 */
  "assets.invalid_asset_id",
  /** 素材不存在 */
  "assets.asset_not_found",
  /** 相同来源素材已保存 */
  "assets.duplicate_file_key",
  /** 素材来源引用值域非法：托管引用须为存储 key 严格形态，或外部 http(s) URL */
  "assets.invalid_file_key",
  /** 系统「未分类」目录不可修改或删除 */
  "assets.uncategorized_folder_protected",
  /** 同级目录下已存在同名目录（大小写不敏感） */
  "assets.folder_name_conflict",
  /** 目录层级超过两层上限 */
  "assets.folder_depth_exceeded",
  /** 单次提交的素材数量超过上限 */
  "assets.batch_too_large",

  // ── Agent ──
  /** 会话不存在 */
  "agent.session_not_found",
  /** 会话不属于请求声明的项目：项目级会话不允许跨项目使用 */
  "agent.session_project_mismatch",
  /** 缺少 sessionId */
  "agent.session_id_required",
  /** 所选或默认模型 / 线路不可用 */
  "agent.model_unavailable",
  /** 所选文本模型未开启图片 / 视频 / 音频输入或素材数量超出限制 */
  "agent.input_unavailable",
  /** 当前需求与必要上下文超出模型输入预算 */
  "agent.context_exceeded",
  /** 上游模型调用失败 */
  "agent.upstream_failed",

  // ── 生成任务执行（异步，错误码经 SSE 传给前端并落库用于失败分类） ──
  /** 调用上游超时 */
  `${GENERATION_ERROR_PREFIX}timeout`,
  /** 轮询上游任务超时 */
  `${GENERATION_ERROR_PREFIX}poll_timeout`,
  /** 无法连接上游服务 */
  `${GENERATION_ERROR_PREFIX}network_error`,
  /** 上游返回 HTTP 错误且未给出可读说明 */
  `${GENERATION_ERROR_PREFIX}upstream_http_error`,
  /** 上游既未返回结果也未返回任务 ID，且未给出可读说明 */
  `${GENERATION_ERROR_PREFIX}upstream_no_result`,
  /** 任务已被取消 */
  `${GENERATION_ERROR_PREFIX}cancelled`,
  /** 执行时对外模型 / 选项 / 渠道或渠道模型已停用或不可用 */
  `${GENERATION_ERROR_PREFIX}model_unavailable`,
  /** 执行时选项内无未冷却的用户可用线路 */
  `${GENERATION_ERROR_PREFIX}route_unavailable`,
  /** 渠道模型未配置所需生成端点 */
  `${GENERATION_ERROR_PREFIX}endpoint_missing`,
  /** 旧格式任务（无平台选项）不再支持执行 */
  `${GENERATION_ERROR_PREFIX}legacy_task_unsupported`,
  /** 供应商地址被 SSRF 防护拦截 */
  `${GENERATION_ERROR_PREFIX}ssrf_blocked`,
  /** 未知的生成能力类型 */
  `${GENERATION_ERROR_PREFIX}unknown_capability`,
  /** 上游提交结果不确定（无法确认是否已受理），不自动重发 */
  `${GENERATION_ERROR_PREFIX}submission_uncertain`,
  /** 任务多次中断，重试预算已耗尽 */
  `${GENERATION_ERROR_PREFIX}interrupted_retry_exhausted`,
  /** 生成结果下载失败 */
  `${GENERATION_ERROR_PREFIX}download_failed`,
  /** 生成结果下载超时（下载阶段总预算耗尽或重试耗尽时仍为超时） */
  `${GENERATION_ERROR_PREFIX}download_timeout`,
  /** 上游返回的结果下载链接已失效（不可重试 4xx） */
  `${GENERATION_ERROR_PREFIX}download_expired`,
  /** 参考素材无法读取或已失效 */
  `${GENERATION_ERROR_PREFIX}reference_unavailable`,
  /** 文本输入超出模型上下文预算 */
  `${GENERATION_ERROR_PREFIX}context_exceeded`,

  // ── 生成任务接口（同步 HTTP） ──
  /** 所选模型或前台选项当前不可用 */
  "generate.model_unavailable",
  /** 参数字段、视频模式或参考素材不合法 */
  "generate.invalid_params",
  /** 文本输入超出模型上下文预算 */
  "generate.context_exceeded",
  /** 任务不存在 */
  "generate.task_not_found",
  /** 任务已处于终态 */
  "generate.task_already_finished",
  /** 任务当前状态不允许重试下载（非下载失败、缺少上游链接或状态已变化） */
  "generate.task_not_retryable",
  /** 用户存储配额已满，无法发起新的生成任务 */
  "generate.quota_exceeded",

  // ── 参数配置 ──
  /** 参数选项值不合法（如图片比例只允许正数 W:H 或 auto） */
  "param.options_invalid",

  // ── 上传 ──
  /** 表单数据解析失败 */
  "upload.invalid_form_data",
  /** 未携带文件 */
  "upload.no_file",
  /** 文件体积超过上限 */
  "upload.file_too_large",
  /** 文件类型不受支持 */
  "upload.unsupported_type",
  /** 上传处理失败（落盘或持久化异常） */
  "upload.upload_failed",
  /** 单次批量上传超过文件数或总大小上限 */
  "upload.batch_too_large",
  /** 该用户上传批次等待队列已满，稍后重试 */
  "upload.too_many_pending",
  /** 客户端在批次排队等待期间断开，处理已中止 */
  "upload.cancelled",
  /** 直传 staging 对象不存在（未上传或已被清扫） */
  "upload.staging_missing",
  /** 直传复验失败：内容与申报不符（哈希 / 尺寸 / XML），未验证内容不提升（staging 保留供排查，超龄清扫回收） */
  "upload.verify_failed",
  /** 当前存储后端不支持直传（mode=relay） */
  "upload.direct_unavailable",
  /** 用户存储配额已满，无法接收新内容 */
  "upload.quota_exceeded",
  /** 直传配额预占服务暂不可用，票据不得绕过配额签发 */
  "upload.reservation_unavailable",
  /** derived 上传授权缺失、失效或与文件不匹配 */
  "upload.authorization_invalid",
  /** 授权服务暂不可用，上传不得绕过提权 */
  "upload.authorization_unavailable",

  // ── 文件 ──
  /** 文件路径非法 */
  "files.invalid_path",
  /** 无权访问该文件 */
  "files.access_denied",
  /** 文件不存在 */
  "files.file_not_found",
  /** 预签名失败：存储凭据/配置异常，无法生成直连 URL */
  "files.signing_failed",
  /** 读取失败：该条描述在存储读数/派生阶段遇到意外故障（批量中只影响这一条） */
  "files.read_failed",

  // ── 媒体编辑路由共享错误码（抽帧/裁剪/截取/分离/变速）──
  /** 源文件不存在 */
  "media.source_not_found",
  /** 客户端提前断开，处理已中止 */
  "media.cancelled",
  /** 未安装 ffmpeg */
  "media.ffmpeg_missing",
  /** 处理超时 */
  "media.timeout",
  /** 媒体处理并发池过载（队列满或等待超时），稍后重试 */
  "media.busy",
  /** 该用户超出了自己的重型媒体处理名额（已有任务在运行 / 个人队列满） */
  "media.user_busy",
  /** 用户存储配额已满，无法发起产出类媒体编辑 */
  "media.quota_exceeded",

  // ── 视频抽帧 ──
  /** 抽帧处理失败 */
  "capture_frame.capture_failed",

  // ── 视频预览产物（代理 / 雪碧图登记表）──
  /** 源键不是合法内容键（外部 URL、派生键或畸形值） */
  `${VIDEO_PREVIEW_ERROR_PREFIX}invalid_source`,
  /** 源文件不是视频（MIME 与扩展名均不指向视频） */
  `${VIDEO_PREVIEW_ERROR_PREFIX}source_not_video`,
  /** 活跃媒体配方缺失或非法（部署/播种异常，非用户输入问题） */
  `${VIDEO_PREVIEW_ERROR_PREFIX}profile_invalid`,
  /** 登记行的 rendererVersion 与当前代码不一致，旧任务不得继续渲染 */
  `${VIDEO_PREVIEW_ERROR_PREFIX}renderer_changed`,
  /** 代理渲染失败（ffmpeg 异常或输出探测失败） */
  `${VIDEO_PREVIEW_ERROR_PREFIX}proxy_failed`,
  /** ready 行的元数据缺失或非法，无法给出可用地址 */
  `${VIDEO_PREVIEW_ERROR_PREFIX}metadata_invalid`,
  /** 源对象已不可读（被删除或存储故障） */
  `${VIDEO_PREVIEW_ERROR_PREFIX}source_unavailable`,
  /** 代理对象缺失：重新排队生成 */
  `${VIDEO_PREVIEW_ERROR_PREFIX}proxy_missing`,
  /** 单次渲染超过配方超时 */
  `${VIDEO_PREVIEW_ERROR_PREFIX}render_timeout`,
  /** 渲染失败（雪碧图或未分类的渲染异常） */
  `${VIDEO_PREVIEW_ERROR_PREFIX}render_failed`,

  // ── 音视频分离 ──
  /** 源视频不含音轨，无法分离 */
  "detach_audio.no_audio_track",
  /** 分离处理失败 */
  "detach_audio.extract_failed",

  // ── 片段截取（视频 / 音频共用）──
  /** 片段范围无效（起点不早于终点，或不足 0.5 秒） */
  "clip.invalid_range",
  /** 片段超过单次截取时长上限 */
  "clip.range_too_long",
  /** 截取处理失败 */
  "clip.extract_failed",

  // ── 视频画面裁剪 ──
  /** 裁剪矩形无效（退化或超出画面） */
  "crop.invalid_rect",
  /** 裁剪处理失败 */
  "crop.failed",

  // ── 音频变速 ──
  /** 变速处理失败 */
  "speed.failed",

  // ── 灵感大厅（specs/platform/inspiration-hub.md） ──
  /** 灵感来源表单校验未通过（ctx.fields 列出 field:code） */
  "inspiration.validation_failed",
  /** 灵感来源不存在 */
  "inspiration.source_not_found",
  /** 来源已有排队中或运行中的同步 */
  "inspiration.source_busy",
  /** 灵感条目不存在或所属来源已停用 */
  "inspiration.entry_not_found",
  /** 封面不存在或未就绪 */
  "inspiration.cover_not_found",
  /** 试抓取请求过于频繁（每管理员每分钟 10 次） */
  "inspiration.test_fetch_rate_limited",
  /** 抓取地址非法（非 http(s) 或包含凭据） */
  "inspiration.invalid_url",
  /** 出站抓取超时 */
  "inspiration.fetch_timeout",
  /** 出站抓取失败（网络错误或上游非 2xx） */
  "inspiration.fetch_failed",
  /** 出站目标被 SSRF 防护拒绝 */
  "inspiration.fetch_blocked",
  /** 上游响应体超过大小上限 */
  "inspiration.response_too_large",
  /** 上游响应格式无法解析 */
  "inspiration.invalid_payload",
  /** XML 文档包含 DOCTYPE / ENTITY，拒绝解析 */
  "inspiration.xml_unsafe",
  /** 重定向次数超过上限 */
  "inspiration.too_many_redirects",

  // ── 管理后台 ──
  /** 需要管理员权限 */
  "admin.forbidden",
  /** 目标用户不存在 */
  "admin.user_not_found",
  /** 不能禁用或降级当前登录的管理员账号 */
  "admin.protected_self",
  /** 不能禁用或降级最后一个启用状态的管理员 */
  "admin.last_admin_protected",
  /** 设置值非法（ctx.keys 列出非法键名） */
  "admin.settings_invalid",
  /** S3 必填配置缺失（ctx.keys 列出缺失键名） */
  "admin.s3_settings_missing",
  /** 配额覆盖值非法（ctx.max 为 MB 上限） */
  "admin.quota_invalid",
  /** 生成任务不存在 */
  "admin.task_not_found",
  /** 审计日志不存在 */
  "admin.audit_log_not_found",
  /** 画布提示词模板不存在 */
  "admin.prompt_template_not_found",
  /** 内置画布提示词模板不可删除 */
  "admin.prompt_template_builtin_protected",
  /** 提示词模板分组不存在 */
  "admin.prompt_template_group_not_found",
  /** 内置提示词模板分组不可删除 */
  "admin.prompt_template_group_builtin_protected",
  /** 提示词模板分组仍有模板引用，不可删除 */
  "admin.prompt_template_group_in_use",
  /** 功能提示词不存在 */
  "admin.prompt_feature_prompt_not_found",
  /** 渠道不存在 */
  "admin.channel_not_found",
  /** 渠道下仍有被执行的线路引用的渠道模型，不可删除 */
  "admin.channel_in_use",
  /** 拉取上游模型目录失败 */
  "admin.channel_catalog_failed",
  /** 渠道模型不存在 */
  "admin.channel_model_not_found",
  /** 渠道模型仍被执行线路引用，不可移出或删除 */
  "admin.channel_model_in_use",
  /** 同一渠道下已存在相同上游模型 ID 的渠道模型 */
  "admin.channel_model_key_conflict",
  /** 渠道模型已绑定执行线路，不可变更能力 */
  "admin.channel_model_capability_locked",
  /** 对外模型不存在 */
  "admin.public_model_not_found",
  /** 对外模型编码已存在 */
  "admin.public_model_code_conflict",
  /** 同一对外模型下前台选项名称重复（大小写不敏感） */
  "admin.public_model_option_conflict",
  /** 对外模型存在执行线路，不可变更能力 */
  "admin.public_model_capability_locked",
  /** 同一对外模型中同一渠道模型只能绑定一条执行线路 */
  "admin.route_model_conflict",
  /** 执行线路绑定的渠道模型不存在或能力与对外模型不一致 */
  "admin.route_capability_mismatch",

  // ── 认证 ──
  /** 未携带登录凭证 */
  "auth.not_authenticated",
  /** 登录凭证无效或已过期 */
  "auth.token_invalid",
  /** 用户不存在或已被停用 */
  "auth.user_inactive",
  /** 用户名或密码错误 */
  "auth.invalid_credentials",
  /** 注册功能已关闭 */
  "auth.registration_disabled",
  /** 用户名已被占用 */
  "auth.username_taken",
  /** 登录尝试过于频繁 */
  "auth.login_rate_limited",
  /** 注册尝试过于频繁 */
  "auth.register_rate_limited",
  /** 当前密码不正确 */
  "auth.current_password_incorrect",
  /** 密码超过 bcrypt 72 字节上限 */
  "auth.password_too_long",
  /** 用户不存在 */
  "auth.user_not_found",
] as const;

/** 错误码联合类型，用于约束 failCode 调用，防止拼写错误与漏登记 */
export type ErrorCode = (typeof ERROR_CODES)[number];
