/**
 * 管理后台前端类型（对齐 server/services/admin 响应契约，specs/platform/admin-console.md）。
 * 传输层日期均为 ISO 字符串。
 */
import type { TaskStatus } from "@leosa/shared";
import type {
  AdminAuditAction,
  AdminAuditTargetType,
  AdminMediaPoolName,
  AdminOverviewRange,
  AdminQueueBreakdown,
  AdminRole,
  AdminStorageBackend,
  AdminStorageGcResult,
  AdminStorageRenditionCounts,
  AdminStorageUpstreamRefDelivery,
  AdminTaskRange,
  AdminTaskType,
  AdminTaskUpstreamMode,
  AdminTaskUpstreamRequest,
  AdminTaskUpstreamResponse,
  AdminUserStatus,
} from "@leosa/shared/admin";
import type {
  ChannelCapability,
  ChannelCatalogEntry,
  ChannelHeader,
  ChannelModelRecord,
  ChannelRecord,
  PublicModelRecord,
  PublicOptionInput,
} from "@leosa/shared/channels";
import type { PromptIconKey, PromptOutputType, PromptSurface } from "@leosa/shared/prompt-catalog";

export type {
  AdminAuditAction,
  AdminAuditTargetType,
  AdminOverviewRange,
  AdminRole,
  AdminStorageBackend,
  AdminStorageGcResult,
  AdminStorageRenditionCounts,
  AdminStorageUpstreamRefDelivery,
  AdminTaskRange,
  AdminTaskType,
  AdminTaskUpstreamMode,
  AdminTaskUpstreamRequest,
  AdminTaskUpstreamResponse,
  AdminUserStatus,
};
export type AdminTaskStatus = TaskStatus;

export interface AdminAuditLogListItem {
  id: number;
  operatorId: string;
  /** null = 用户已不存在或非管理员；不回退 email 等账号字段 */
  operatorUsername: string | null;
  action: string;
  targetType: string;
  targetId: string;
  ip: string | null;
  createdAt: string;
}

export interface AdminAuditLogListResponse {
  items: AdminAuditLogListItem[];
  total: number;
}

export interface AdminAuditLogDetail extends AdminAuditLogListItem {
  before: unknown;
  after: unknown;
}

export interface AdminAuditLogListQuery {
  page: number;
  pageSize: number;
  search?: string;
  action?: AdminAuditAction;
  targetType?: AdminAuditTargetType;
  from?: string;
  to?: string;
}

export interface AdminUserListItem {
  id: string;
  username: string;
  displayName: string;
  email: string | null;
  role: string;
  isActive: boolean;
  /** 专属配额覆盖（字节）；null = 跟随全局默认 */
  quotaOverrideBytes: number | null;
  /** 生效配额（字节）；null = 不限量 */
  effectiveQuotaBytes: number | null;
  quotaSource: "override" | "global";
  usedBytes: number;
  projectCount: number;
  taskCount: number;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface AdminUserListResponse {
  items: AdminUserListItem[];
  total: number;
}

export interface AdminUserDetail extends AdminUserListItem {
  globalQuotaMb: number;
  fileCount: number;
  completedTaskCount: number;
}

export interface AdminUserListQuery {
  page: number;
  pageSize: number;
  search?: string;
  role?: AdminRole;
  status?: AdminUserStatus;
}

export interface AdminOverviewTrendPoint {
  date: string;
  total: number;
  succeeded: number;
  failed: number;
}

export interface AdminHealthChecks {
  database: boolean;
  redis: boolean;
  worker: boolean;
  queueDepth: number | null;
  mediaWorker: boolean;
  mediaQueueDepth: number | null;
  storage: boolean;
}

export interface AdminHealthStorageProbe {
  /** 启动探测是否通过；null = 当前后端未写入探测（如 local 后端） */
  ok: boolean | null;
  addressing: string | null;
  responseOverrides: boolean | null;
  browserCors: boolean | null;
  /** 端点时钟偏差（秒）；无探测数据时为 null */
  clockSkewSeconds: number | null;
}

export interface AdminHealthProcess {
  startedAt: string | null;
  uptimeSeconds: number | null;
  rssBytes: number | null;
  nodeVersion: string;
}

export interface AdminHealthLatencies {
  /** 与就绪检查同一次探测内记录的 SELECT 1 耗时（毫秒） */
  databaseMs: number | null;
  /** 与就绪检查同一次探测内记录的 PING 耗时（毫秒） */
  redisMs: number | null;
}

export interface AdminHealthHost {
  hostname: string;
  pid: number;
  platform: string;
  arch: string;
  cpuCount: number;
  /** 进程启动以来平均 CPU 占用（单核百分比，多核可超过 100） */
  cpuPercent: number | null;
  /** 平台不支持时为 null（如 Windows） */
  loadAverage: [number, number, number] | null;
  memoryTotalBytes: number | null;
  memoryAvailableBytes: number | null;
  heapUsedBytes: number | null;
  heapTotalBytes: number | null;
  externalBytes: number | null;
}

export interface AdminHealthDatabase {
  version: string | null;
  sizeBytes: number | null;
  /** pg_stat_activity 全库口径（含其他实例与运维连接） */
  connectionsTotal: number | null;
  connectionsActive: number | null;
  connectionsIdle: number | null;
  connectionsIdleInTransaction: number | null;
  /** 本实例连接池上限（DATABASE_POOL_MAX） */
  poolMax: number | null;
  /** pg_stat_database 累计口径 */
  transactions: number | null;
  rollbacks: number | null;
  deadlocks: number | null;
}

export interface AdminHealthRedis {
  version: string | null;
  uptimeSeconds: number | null;
  usedMemoryBytes: number | null;
  peakMemoryBytes: number | null;
  /** INFO maxmemory 为 0（未设上限）或字段不可用时为 null */
  maxMemoryBytes: number | null;
  maxMemoryPolicy: string | null;
  connectedClients: number | null;
  blockedClients: number | null;
  keys: number | null;
  opsPerSecond: number | null;
  /** keyspace_hits / (keyspace_hits + keyspace_misses)；无访问样本时为 null */
  hitRate: number | null;
  expiredKeys: number | null;
  evictedKeys: number | null;
}

export type AdminHealthQueueBreakdown = AdminQueueBreakdown;

export type AdminHealthMediaPoolName = AdminMediaPoolName;

export interface AdminHealthMediaPool {
  pool: AdminHealthMediaPoolName;
  active: number;
  pending: number;
  capacity: number;
}

export interface AdminHealthStorageGc {
  runsOk: number;
  runsPartial: number;
  runsFailed: number;
  reclaimedBytes: number;
  /** 进程内最近一次 GC 周期；进程重启后为 null */
  lastRunAt: string | null;
  lastResult: AdminStorageGcResult | null;
}

export interface AdminHealthProcessing {
  taskQueue: AdminHealthQueueBreakdown | null;
  mediaQueue: AdminHealthQueueBreakdown | null;
  mediaPools: AdminHealthMediaPool[];
  mediaRejectedTotal: number | null;
  storageGc: AdminHealthStorageGc;
}

export interface AdminHealthStorage {
  backend: AdminStorageBackend | null;
  /** 仅 local 后端提供数据目录所在磁盘；s3 后端或读取失败时为 null */
  disk: AdminStorageDisk | null;
}

export interface AdminHealthResponse {
  generatedAt: string;
  ready: boolean;
  checks: AdminHealthChecks;
  latencies: AdminHealthLatencies;
  process: AdminHealthProcess;
  host: AdminHealthHost;
  database: AdminHealthDatabase;
  redis: AdminHealthRedis;
  processing: AdminHealthProcessing;
  storage: AdminHealthStorage;
  storageProbe: AdminHealthStorageProbe;
}

export interface AdminOverviewResponse {
  rangeDays: AdminOverviewRange;
  generatedAt: string;
  users: {
    total: number;
    active: number;
    disabled: number;
    newInRange: number;
  };
  tasks: {
    totalInRange: number;
    previousTotal: number;
    failed: number;
    inFlight: number;
    /** succeeded / (succeeded + failed)；无终态样本时为 null */
    successRate: number | null;
    trend: AdminOverviewTrendPoint[];
  };
  storage: {
    usedBytes: number;
    fileCount: number;
  };
  capability: Array<{ type: string; count: number }>;
  attention: {
    failedTasks24h: number;
    topErrorCode: string | null;
    failedRenditions: number;
    gcDryRun: boolean;
  };
  health: {
    status: "ready" | "not_ready";
    checks: AdminHealthChecks;
  };
  recentTasks: Array<{
    id: string;
    type: string;
    status: string;
    username: string;
    createdAt: string;
  }>;
}

export interface AdminSettingNumericConstraints {
  /** 是否只接受整数（安全整数） */
  integer: boolean;
  min: number;
  /** true 时下界为开区间（value > min），默认闭区间（value >= min） */
  minExclusive?: boolean;
  max: number;
}

export interface AdminSettingItem {
  key: string;
  /** 库中当前文本（密钥键亦返回原值，默认掩码展示） */
  value: string;
  configured: boolean;
  default: string;
  apply: "hot" | "restart";
  secret: boolean;
  kind: "boolean" | "number" | "enum" | "text";
  options?: string[];
  numeric?: AdminSettingNumericConstraints;
}

export interface AdminSettingsResponse {
  items: AdminSettingItem[];
  hotCount: number;
  restartCount: number;
}

export interface AdminSettingsSaveResponse {
  saved: string[];
  restartRequired: boolean;
}

export interface AdminStorageDisk {
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  usagePercent: number | null;
}

export interface AdminStorageTopUser {
  userId: string;
  username: string;
  displayName: string;
  usedBytes: number;
  fileCount: number;
}

export interface AdminStorageFailedRendition {
  id: string;
  sourceKey: string;
  kind: string;
  errorCode: string | null;
  attempts: number;
  updatedAt: string;
}

export interface AdminStorageRenditions {
  total: number;
  byStatus: AdminStorageRenditionCounts;
  failedRecent: AdminStorageFailedRendition[];
}

export interface AdminStoragePolicy {
  /** 已保存配置（storage.backend）；重启生效 */
  backend: AdminStorageBackend;
  upstreamRefDelivery: AdminStorageUpstreamRefDelivery;
  /** 0 表示不限量 */
  defaultQuotaMb: number;
  gcDryRun: boolean;
  gcGraceHours: number;
  gcIntervalSeconds: number;
  gcStartupDelaySeconds: number;
  gcBatchSize: number;
  derivedTtlHours: number;
  stagingMaxAgeHours: number;
}

export interface AdminStorageGc {
  /** 进程内最近一次 GC 周期；进程重启后为 null */
  lastRunAt: string | null;
  lastResult: AdminStorageGcResult | null;
  runsOk: number;
  runsPartial: number;
  runsFailed: number;
  reclaimedBytes: number;
}

export interface AdminStorageResponse {
  generatedAt: string;
  /** 当前运行后端；尚未初始化时为 null */
  backend: AdminStorageBackend | null;
  /** 仅 local 后端且磁盘读取成功时返回 */
  disk: AdminStorageDisk | null;
  totals: {
    usedBytes: number;
    fileCount: number;
  };
  topUsers: AdminStorageTopUser[];
  renditions: AdminStorageRenditions;
  policy: AdminStoragePolicy;
  gc: AdminStorageGc;
}

export interface AdminTaskListItem {
  id: string;
  username: string;
  type: string;
  model: string | null;
  channelName: string | null;
  status: string;
  retryCount: number;
  /** 空白折叠、最多 120 字符（超长追加 …）的提示词摘要 */
  promptPreview: string;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface AdminTaskListResponse {
  items: AdminTaskListItem[];
  total: number;
}

export interface AdminTaskListQuery {
  page: number;
  pageSize: number;
  search?: string;
  status?: AdminTaskStatus;
  type?: AdminTaskType;
  range: AdminTaskRange;
}

export type AdminTaskStatusCounts = Record<AdminTaskStatus, number>;

export interface AdminTaskFailureCode {
  errorCode: string | null;
  count: number;
}

export interface AdminTaskSummary {
  generatedAt: string;
  total: number;
  byStatus: AdminTaskStatusCounts;
  failureCodes: AdminTaskFailureCode[];
}

export interface AdminTaskSummaryQuery {
  search?: string;
  type?: AdminTaskType;
  range: AdminTaskRange;
}

export interface AdminTaskDetail {
  id: string;
  username: string;
  displayName: string;
  nodeId: string;
  type: string;
  model: string | null;
  channelName: string | null;
  protocol: string | null;
  prompt: string;
  config: Record<string, unknown>;
  refImages: string[];
  refAudios: string[];
  refVideos: string[];
  /** 存储 key 原值（管理端不签发访问 URL） */
  resultUrls: string[];
  resultText: string | null;
  /** 上游返回的结果下载链接（http(s) 原样保留，仅管理员可见） */
  upstreamResultUrls: string[];
  /** 上游响应记录（提交返回 / 最终轮询返回） */
  upstreamResponses: AdminTaskUpstreamResponse[];
  status: string;
  error: string | null;
  errorCode: string | null;
  retryCount: number;
  upstreamMode: AdminTaskUpstreamMode;
  upstreamTaskId: string | null;
  nextPollAt: string | null;
  /** 当轮异步轮询已执行次数（重入队时归零） */
  asyncPollRoundAttempts: number;
  /** 已脱敏的提交尝试请求记录（按 attemptIndex 升序，旧任务为空数组） */
  upstreamRequests: AdminTaskUpstreamRequest[];
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

// ── 提示词模板与功能提示词（specs/canvas/prompt-template-catalog.md） ──

export interface AdminPromptBilingualText {
  zh: string;
  en: string;
}

export interface AdminPromptTemplateGroup {
  id: string;
  label: AdminPromptBilingualText;
  column: number;
  order: number;
  isBuiltin: boolean;
  templateCount: number;
  updatedAt: string;
}

export interface AdminPromptTemplate {
  id: string;
  outputType: PromptOutputType;
  /** 预设菜单分组；仅投放到预设菜单时非空 */
  group: string | null;
  label: AdminPromptBilingualText;
  description: AdminPromptBilingualText;
  /** 组内排序；仅投放到预设菜单时非空 */
  order: number | null;
  template: string;
  iconKey: string;
  placements: PromptSurface[];
  isBuiltin: boolean;
  updatedAt: string;
}

export interface AdminPromptTemplatesResponse {
  groups: AdminPromptTemplateGroup[];
  templates: AdminPromptTemplate[];
}

export interface AdminPromptTemplateWriteInput {
  group: string | null;
  label: AdminPromptBilingualText;
  description: AdminPromptBilingualText;
  iconKey: PromptIconKey;
  /** 组内插入位置（0 起始）；仅投放到预设菜单时非空 */
  position: number | null;
  placements: PromptSurface[];
  template: string;
}

export interface AdminPromptTemplateCreateInput extends AdminPromptTemplateWriteInput {
  outputType: PromptOutputType;
}

export interface AdminPromptTemplateSaveResponse {
  template: AdminPromptTemplate;
}

export interface AdminPromptTemplateGroupInput {
  label: AdminPromptBilingualText;
  column: number;
  order: number;
}

export interface AdminPromptTemplateGroupResponse {
  group: AdminPromptTemplateGroup;
}

export interface AdminPromptTemplateDeleteResponse {
  id: string;
}

export interface AdminFeaturePromptItem {
  id: string;
  name: AdminPromptBilingualText;
  description: AdminPromptBilingualText;
  consumer: AdminPromptBilingualText;
  required: string[];
  template: string;
  updatedAt: string;
}

export interface AdminFeaturePromptsResponse {
  prompts: AdminFeaturePromptItem[];
}

export interface AdminFeaturePromptResponse {
  prompt: AdminFeaturePromptItem;
}

// ── 渠道与模型（specs/platform/admin-channels-models.md） ──

export interface AdminChannelCreateInput {
  name: string;
  baseUrl: string;
  apiKey?: string;
  enabled?: boolean;
  proxyUrl?: string;
  headers?: ChannelHeader[];
}

export interface AdminChannelUpdateInput {
  name: string;
  baseUrl: string;
  /** 留空保持原值 */
  apiKey?: string;
  enabled: boolean;
  proxyUrl: string;
  headers: ChannelHeader[];
}

export interface AdminChannelResponse {
  channel: ChannelRecord;
}

export interface AdminChannelCatalogRefreshResponse {
  catalog: ChannelCatalogEntry[];
  catalogSyncedAt: string;
}

export interface AdminCatalogSelectionResponse {
  added: ChannelModelRecord[];
  removedIds: string[];
}

export interface AdminChannelModelResponse {
  channelModel: ChannelModelRecord;
}

export interface AdminPublicModelCreateInput {
  code: string;
  name: string;
  capability: ChannelCapability;
  enabled?: boolean;
  description?: string;
}

export interface AdminPublicModelUpdateInput {
  name: string;
  capability: ChannelCapability;
  enabled: boolean;
  description: string;
  options: PublicOptionInput[];
}

export interface AdminPublicModelResponse {
  publicModel: PublicModelRecord;
}

export interface AdminEntityDeleteResponse {
  id: string;
}
