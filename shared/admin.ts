/**
 * 管理后台前后端共享契约。
 * 只包含值契约，不依赖任何运行环境。
 */

/** 管理列表（用户 / 任务）搜索关键词长度上限；输入限制与服务端校验共用 */
export const ADMIN_LIST_SEARCH_MAX_LENGTH = 100;

/** 严格 ISO 8601 时间文本解析：要求完整日期时间与 UTC 标记（Z 或 ±HH:mm），且日期时间真实存在。 */
export function parseUtcIsoDateTime(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) return null;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, fraction, zone] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const millisecond = Number((fraction ?? "0").padEnd(3, "0"));
  const maxDay = month >= 1 && month <= 12 ? daysInMonth(year, month) : 0;
  if (
    month < 1 || month > 12 ||
    day < 1 || day > maxDay ||
    hour > 23 || minute > 59 || second > 59
  ) {
    return null;
  }
  const offsetMinutes = zone === "Z" ? 0 : (() => {
    const offsetHour = Number(zone.slice(1, 3));
    const offsetMinute = Number(zone.slice(4, 6));
    if (offsetHour > 23 || offsetMinute > 59) return null;
    const sign = zone[0] === "-" ? -1 : 1;
    return sign * (offsetHour * 60 + offsetMinute);
  })();
  if (offsetMinutes === null) return null;
  const date = new Date(0);
  // Date.UTC(0..99) 会被解释为 1900..1999；先构造当年的本地日历时间，再按四位年份修正。
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, millisecond);
  date.setTime(date.getTime() - offsetMinutes * 60_000);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

/** 四位年份的真实当月天数，避免 Date.UTC(0..99) 的 1900 年映射。 */
function daysInMonth(year: number, month: number): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month, 0);
  date.setUTCHours(0, 0, 0, 0);
  return date.getUTCDate();
}

// ── 管理后台审计日志（只读查看） ──

/** 审计动作：与服务端 admin_audit_logs 写入动作一致（specs/platform/admin-console.md 规则 8） */
export const ADMIN_AUDIT_ACTIONS = [
  "settings.save",
  "user.disable",
  "user.enable",
  "user.role_change",
  "user.quota_override_set",
  "user.quota_override_clear",
  "user.revoke_sessions",
  "prompt_template.create",
  "prompt_template.update",
  "prompt_template.reorder",
  "prompt_template.delete",
  "prompt_template_group.create",
  "prompt_template_group.update",
  "prompt_template_group.delete",
  "prompt_feature_prompt.update",
  "channel.create",
  "channel.update",
  "channel.delete",
  "channel_model.create",
  "channel_model.update",
  "channel_model.delete",
  "public_model.create",
  "public_model.update",
  "public_model.delete",
  "inspiration_source.create",
  "inspiration_source.update",
  "inspiration_source.enable",
  "inspiration_source.disable",
  "inspiration_source.delete",
  "inspiration_source.sync",
] as const;
export type AdminAuditAction = (typeof ADMIN_AUDIT_ACTIONS)[number];
export function isAdminAuditAction(value: string): value is AdminAuditAction {
  return (ADMIN_AUDIT_ACTIONS as readonly string[]).includes(value);
}

/** 审计目标类型：与服务端 admin_audit_logs 写入目标类型一致 */
export const ADMIN_AUDIT_TARGET_TYPES = [
  "settings",
  "user",
  "prompt_template",
  "prompt_template_group",
  "prompt_feature_prompt",
  "channel",
  "channel_model",
  "public_model",
  "inspiration_source",
] as const;
export type AdminAuditTargetType = (typeof ADMIN_AUDIT_TARGET_TYPES)[number];
export function isAdminAuditTargetType(value: string): value is AdminAuditTargetType {
  return (ADMIN_AUDIT_TARGET_TYPES as readonly string[]).includes(value);
}

/** 管理列表分页：可选项、默认页大小、单页上限与安全页码上限 */
export const ADMIN_LIST_PAGE_SIZES = [10, 20, 50] as const;
export type AdminListPageSize = (typeof ADMIN_LIST_PAGE_SIZES)[number];
export function isAdminListPageSize(value: number): value is AdminListPageSize {
  return (ADMIN_LIST_PAGE_SIZES as readonly number[]).includes(value);
}
export const ADMIN_LIST_DEFAULT_PAGE_SIZE: AdminListPageSize = 20;
export const ADMIN_LIST_MAX_PAGE_SIZE = 100;
/** 保证 skip = (page - 1) * pageSize 的最大值仍落在 JS 安全整数内 */
export const ADMIN_LIST_MAX_PAGE = Math.floor(Number.MAX_SAFE_INTEGER / ADMIN_LIST_MAX_PAGE_SIZE) + 1;

// ── 用户管理 ──

export const ADMIN_ROLES = ["admin", "user"] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];
export function isAdminRole(value: string): value is AdminRole {
  return (ADMIN_ROLES as readonly string[]).includes(value);
}

export const ADMIN_USER_STATUSES = ["active", "disabled"] as const;
export type AdminUserStatus = (typeof ADMIN_USER_STATUSES)[number];
export function isAdminUserStatus(value: string): value is AdminUserStatus {
  return (ADMIN_USER_STATUSES as readonly string[]).includes(value);
}

// ── 概览 ──

/** 概览统计范围（天） */
export const ADMIN_OVERVIEW_RANGES = [7, 30] as const;
export type AdminOverviewRange = (typeof ADMIN_OVERVIEW_RANGES)[number];
export const ADMIN_OVERVIEW_DEFAULT_RANGE: AdminOverviewRange = 7;
/** 概览查询参数 range 的字符串取值（与 ADMIN_OVERVIEW_RANGES 一一对应） */
export const ADMIN_OVERVIEW_RANGE_QUERIES = ["7", "30"] as const;
export type AdminOverviewRangeQuery = (typeof ADMIN_OVERVIEW_RANGE_QUERIES)[number];
export function parseAdminOverviewRange(value: string): AdminOverviewRange | null {
  return ADMIN_OVERVIEW_RANGES.find((range) => String(range) === value) ?? null;
}
export function adminOverviewRangeQuery(range: AdminOverviewRange): AdminOverviewRangeQuery {
  return String(range) as AdminOverviewRangeQuery;
}

// ── 生成任务（只读） ──

export const ADMIN_TASK_TYPES = ["image", "video", "llm"] as const;
export type AdminTaskType = (typeof ADMIN_TASK_TYPES)[number];
export function isAdminTaskType(value: string): value is AdminTaskType {
  return (ADMIN_TASK_TYPES as readonly string[]).includes(value);
}

export const ADMIN_TASK_RANGES = ["all", "today", "7", "30"] as const;
export type AdminTaskRange = (typeof ADMIN_TASK_RANGES)[number];
export function isAdminTaskRange(value: string): value is AdminTaskRange {
  return (ADMIN_TASK_RANGES as readonly string[]).includes(value);
}
export const ADMIN_TASK_RANGE_DEFAULT: AdminTaskRange = "all";

export type AdminTaskUpstreamMode = "sync" | "async" | "unknown";

/** 生成任务一次提交尝试的上游请求（已脱敏；specs/platform/admin-task-upstream-request.md） */
export interface AdminTaskUpstreamRequest {
  attemptIndex: number;
  method: string;
  url: string;
  body: unknown;
}

/** 生成任务上游响应记录类别（specs/platform/generation-download-recovery.md 规则 1/3） */
export type AdminTaskUpstreamResponseKind = "submit" | "poll";

/** 生成任务上游响应记录（已脱敏截断；仅管理员只读诊断使用） */
export interface AdminTaskUpstreamResponse {
  kind: AdminTaskUpstreamResponseKind;
  attemptIndex: number;
  statusCode: number;
  body: unknown;
  createdAt: string;
}

/** 任务摘要失败分类返回条数上限 */
export const ADMIN_FAILURE_CODE_LIMIT = 10;
/** 任务列表提示词摘要长度上限（Unicode 码点，超长追加 …） */
export const ADMIN_PROMPT_PREVIEW_MAX_LENGTH = 120;

// ── 系统健康 / 存储与文件 ──

export const ADMIN_STORAGE_BACKENDS = ["local", "s3"] as const;
export type AdminStorageBackend = (typeof ADMIN_STORAGE_BACKENDS)[number];

export const ADMIN_STORAGE_UPSTREAM_REF_DELIVERIES = ["signed-url", "base64"] as const;
export type AdminStorageUpstreamRefDelivery = (typeof ADMIN_STORAGE_UPSTREAM_REF_DELIVERIES)[number];

export type AdminStorageGcResult = "ok" | "partial" | "failed";

export const ADMIN_RENDITION_STATUSES = ["pending", "running", "ready", "failed"] as const;
export type AdminRenditionStatus = (typeof ADMIN_RENDITION_STATUSES)[number];
export type AdminStorageRenditionCounts = Record<AdminRenditionStatus, number>;
export function isAdminRenditionStatus(value: string): value is AdminRenditionStatus {
  return (ADMIN_RENDITION_STATUSES as readonly string[]).includes(value);
}

export const ADMIN_MEDIA_POOL_NAMES = ["ffmpeg_heavy", "ffmpeg_light", "sharp"] as const;
export type AdminMediaPoolName = (typeof ADMIN_MEDIA_POOL_NAMES)[number];

export const ADMIN_QUEUE_STATUSES = ["waiting", "active", "delayed", "failed", "completed"] as const;
export type AdminQueueStatus = (typeof ADMIN_QUEUE_STATUSES)[number];
export type AdminQueueBreakdown = Record<AdminQueueStatus, number | null>;

/** 存储策略展示与保存相关的设置键（server 注册表与 web 页面共用字面量） */
export const ADMIN_SETTING_KEYS = {
  storageBackend: "storage.backend",
  storageUpstreamRefDelivery: "storage.upstream_ref_delivery",
  storageQuotaDefaultMb: "storage.quota.default_mb",
  storageGcDryRun: "storage.gc_dry_run",
  storageGcGraceHours: "storage.gc_grace_hours",
  storageGcIntervalSeconds: "storage.gc_interval_seconds",
  storageGcStartupDelaySeconds: "storage.gc_startup_delay_seconds",
  storageGcBatchSize: "storage.gc_batch_size",
  storageDerivedTtlHours: "storage.derived_ttl_hours",
  storageStagingMaxAgeHours: "storage.staging_max_age_hours",
  storageS3Endpoint: "storage.s3.endpoint",
  storageS3Bucket: "storage.s3.bucket",
  storageS3Region: "storage.s3.region",
  storageS3Provider: "storage.s3.provider",
  storageS3Prefix: "storage.s3.prefix",
  storageS3AccessKeyId: "storage.s3.access_key_id",
  storageS3SecretAccessKey: "storage.s3.secret_access_key",
} as const;

/** 存储页策略摘要涵盖的全部设置键 */
export const ADMIN_STORAGE_POLICY_KEYS = [
  ADMIN_SETTING_KEYS.storageBackend,
  ADMIN_SETTING_KEYS.storageUpstreamRefDelivery,
  ADMIN_SETTING_KEYS.storageQuotaDefaultMb,
  ADMIN_SETTING_KEYS.storageGcDryRun,
  ADMIN_SETTING_KEYS.storageGcGraceHours,
  ADMIN_SETTING_KEYS.storageGcIntervalSeconds,
  ADMIN_SETTING_KEYS.storageGcStartupDelaySeconds,
  ADMIN_SETTING_KEYS.storageGcBatchSize,
  ADMIN_SETTING_KEYS.storageDerivedTtlHours,
  ADMIN_SETTING_KEYS.storageStagingMaxAgeHours,
] as const;

// ── 失败分类错误码命名空间（任务失败分类 / 媒体预览失败） ──

export const GENERATION_ERROR_PREFIX = "generation.";
export const VIDEO_PREVIEW_ERROR_PREFIX = "video_previews.";

/** 允许前台重试下载的失败错误码（specs/platform/generation-download-recovery.md 规则 5） */
export const GENERATION_DOWNLOAD_RETRY_ERROR_CODES = [
  `${GENERATION_ERROR_PREFIX}download_failed`,
  `${GENERATION_ERROR_PREFIX}download_timeout`,
  `${GENERATION_ERROR_PREFIX}download_expired`,
] as const;

export function isGenerationDownloadRetryErrorCode(
  value: string | null | undefined,
): boolean {
  return (
    value != null &&
    (GENERATION_DOWNLOAD_RETRY_ERROR_CODES as readonly string[]).includes(value)
  );
}
const ADMIN_ERROR_CODE_SUFFIX_PATTERN = /^[a-z0-9_]+$/;

/** 取指定前缀后的 a-z0-9_ 后缀；不匹配返回 null（调用方回退原始错误码展示）。 */
export function adminErrorCodeSuffix(
  errorCode: string | null | undefined,
  prefix: string,
): string | null {
  if (!errorCode || !errorCode.startsWith(prefix)) return null;
  const suffix = errorCode.slice(prefix.length);
  return ADMIN_ERROR_CODE_SUFFIX_PATTERN.test(suffix) ? suffix : null;
}
