/**
 * 管理后台生成任务只读查询（specs/platform/admin-console.md 规则 12 / D15）。
 *
 * 列表 / 筛选 / 搜索 / 分页、按状态与失败分类统计、任务详情均为只读；
 * 不提供取消 / 重试 / 删除，不写审计，不触碰任务状态机、队列与 SSE。
 */
import { TASK_STATUSES, type TaskStatus } from "@leosa/shared";
import {
  ADMIN_FAILURE_CODE_LIMIT,
  ADMIN_PROMPT_PREVIEW_MAX_LENGTH,
  type AdminTaskRange,
  type AdminTaskType,
  type AdminTaskUpstreamMode,
  type AdminTaskUpstreamRequest,
  type AdminTaskUpstreamResponse,
  type AdminTaskUpstreamResponseKind,
} from "@leosa/shared/admin";

import { parseJsonArray, parseJsonObject } from "@server/crud/json-column";
import { prisma } from "@server/core/database/client";
import { projectExecutionSnapshotChannel } from "@server/services/platform/snapshot";
import { publicTaskConfig } from "@server/utils/task-config";
import type { Prisma } from "@server/core/database/generated/client";

import { AdminError } from "./errors";
import { utcDayStart, utcInclusiveRangeStart } from "./time";

export interface AdminTaskScopeParams {
  search?: string;
  type?: AdminTaskType;
  range: AdminTaskRange;
}

export interface AdminTaskListParams extends AdminTaskScopeParams {
  page: number;
  pageSize: number;
  status?: TaskStatus;
}

export interface AdminTaskListItem {
  id: string;
  username: string;
  type: string;
  model: string | null;
  /** 任务执行快照冻结的渠道名；旧快照回退当前渠道名，无法解析时为 null */
  channelName: string | null;
  status: string;
  retryCount: number;
  promptPreview: string;
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
}

export interface AdminTaskListResponse {
  items: AdminTaskListItem[];
  total: number;
}

export type AdminTaskStatusCounts = Record<TaskStatus, number>;

export interface AdminTaskFailureCode {
  errorCode: string | null;
  count: number;
}

export interface AdminTaskSummaryResponse {
  generatedAt: Date;
  total: number;
  byStatus: AdminTaskStatusCounts;
  failureCodes: AdminTaskFailureCode[];
}

export interface AdminTaskDetail {
  id: string;
  username: string;
  displayName: string;
  nodeId: string;
  type: string;
  model: string | null;
  /** 任务执行快照冻结的渠道名；旧快照回退当前渠道名，无法解析时为 null */
  channelName: string | null;
  protocol: string | null;
  prompt: string;
  config: Record<string, unknown>;
  refImages: string[];
  refAudios: string[];
  refVideos: string[];
  resultUrls: string[];
  resultText: string | null;
  /** 上游返回的结果下载链接（http(s) 原样保留，仅管理员可见；旧任务为空数组） */
  upstreamResultUrls: string[];
  /** 上游响应记录（提交返回 / 最终轮询返回；仅管理员可见，旧任务为空数组） */
  upstreamResponses: AdminTaskUpstreamResponse[];
  status: string;
  error: string | null;
  errorCode: string | null;
  retryCount: number;
  upstreamMode: AdminTaskUpstreamMode;
  upstreamTaskId: string | null;
  nextPollAt: Date | null;
  /** 当轮异步轮询已执行次数（重入队时归零，不是任务累计轮询次数） */
  asyncPollRoundAttempts: number;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  upstreamRequests: AdminTaskUpstreamRequest[];
}

const LIST_TASK_SELECT = {
  id: true,
  type: true,
  model: true,
  executionSnapshot: true,
  status: true,
  retryCount: true,
  prompt: true,
  createdAt: true,
  startedAt: true,
  completedAt: true,
  user: { select: { username: true } },
} as const satisfies Prisma.GenerationTaskSelect;

const DETAIL_TASK_SELECT = {
  id: true,
  nodeId: true,
  type: true,
  model: true,
  executionSnapshot: true,
  protocol: true,
  prompt: true,
  config: true,
  refImages: true,
  refAudios: true,
  refVideos: true,
  resultUrls: true,
  resultText: true,
  upstreamResultUrls: true,
  status: true,
  error: true,
  errorCode: true,
  retryCount: true,
  upstreamTaskId: true,
  nextPollAt: true,
  asyncPollAttempts: true,
  startedAt: true,
  completedAt: true,
  createdAt: true,
  updatedAt: true,
  user: { select: { username: true, displayName: true } },
  upstreamRequests: {
    select: { attemptIndex: true, method: true, url: true, body: true },
    orderBy: { attemptIndex: "asc" },
  },
  upstreamResponses: {
    select: {
      kind: true,
      attemptIndex: true,
      statusCode: true,
      body: true,
      createdAt: true,
    },
    orderBy: { createdAt: "asc" },
  },
} as const satisfies Prisma.GenerationTaskSelect;

function taskRangeStart(range: AdminTaskRange, now: Date): Date | null {
  switch (range) {
    case "today":
      return utcDayStart(now);
    case "7":
      return utcInclusiveRangeStart(7, now);
    case "30":
      return utcInclusiveRangeStart(30, now);
    case "all":
      return null;
  }
}

/**
 * 列表与统计共用的筛选条件构造器（不含 status / 分页）。
 * 搜索不区分大小写匹配任务 ID、提示词、模型与用户 username / displayName。
 */
function taskScopeWhere(
  params: AdminTaskScopeParams,
  now: Date,
): Prisma.GenerationTaskWhereInput {
  const where: Prisma.GenerationTaskWhereInput = {};
  const search = params.search?.trim();
  if (search) {
    where.OR = [
      { id: { contains: search, mode: "insensitive" } },
      { prompt: { contains: search, mode: "insensitive" } },
      { model: { contains: search, mode: "insensitive" } },
      { user: { is: { username: { contains: search, mode: "insensitive" } } } },
      { user: { is: { displayName: { contains: search, mode: "insensitive" } } } },
    ];
  }
  if (params.type) where.type = params.type;
  const rangeStart = taskRangeStart(params.range, now);
  if (rangeStart) where.createdAt = { gte: rangeStart };
  return where;
}

/** 列表摘要：空白折叠并按 Unicode 码点截断，最多 120 字符 + 省略号。 */
function promptPreview(prompt: string): string {
  const normalized = prompt.replace(/\s+/g, " ").trim();
  const chars = Array.from(normalized);
  if (chars.length <= ADMIN_PROMPT_PREVIEW_MAX_LENGTH) return normalized;
  return `${chars.slice(0, ADMIN_PROMPT_PREVIEW_MAX_LENGTH).join("")}…`;
}

function compareFailureCodes(a: AdminTaskFailureCode, b: AdminTaskFailureCode): number {
  if (a.count !== b.count) return b.count - a.count;
  if (a.errorCode === b.errorCode) return 0;
  if (a.errorCode === null) return 1;
  if (b.errorCode === null) return -1;
  return a.errorCode < b.errorCode ? -1 : 1;
}

/**
 * 投影任务渠道名：优先使用快照冻结的 channel.name；
 * 旧快照缺少 name 时按 channelId 批量回查当前渠道名，缺失 / 已删除为 null。
 */
async function resolveTaskChannelNames(
  snapshots: readonly (string | null)[],
): Promise<(string | null)[]> {
  const refs = snapshots.map((snapshot) => projectExecutionSnapshotChannel(snapshot));
  const missingIds = [
    ...new Set(
      refs.flatMap((ref) =>
        !ref.channelName && ref.channelId ? [ref.channelId] : [],
      ),
    ),
  ];
  const namesById = new Map<string, string>();
  if (missingIds.length > 0) {
    const channels = await prisma.channel.findMany({
      where: { id: { in: missingIds } },
      select: { id: true, name: true },
    });
    for (const channel of channels) namesById.set(channel.id, channel.name);
  }
  return refs.map(
    (ref) => ref.channelName ?? (ref.channelId ? namesById.get(ref.channelId) ?? null : null),
  );
}

export async function listAdminTasks(
  params: AdminTaskListParams,
): Promise<AdminTaskListResponse> {
  const where = taskScopeWhere(params, new Date());
  if (params.status) where.status = params.status;

  const skip = (params.page - 1) * params.pageSize;
  const [total, rows] = await Promise.all([
    prisma.generationTask.count({ where }),
    prisma.generationTask.findMany({
      where,
      select: LIST_TASK_SELECT,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take: params.pageSize,
    }),
  ]);

  const channelNames = await resolveTaskChannelNames(
    rows.map((row) => row.executionSnapshot),
  );

  return {
    items: rows.map((row, index): AdminTaskListItem => ({
      id: row.id,
      username: row.user.username,
      type: row.type,
      model: row.model,
      channelName: channelNames[index] ?? null,
      status: row.status,
      retryCount: row.retryCount,
      promptPreview: promptPreview(row.prompt),
      createdAt: row.createdAt,
      startedAt: row.startedAt,
      completedAt: row.completedAt,
    })),
    total,
  };
}

export async function getAdminTaskSummary(
  params: AdminTaskScopeParams,
): Promise<AdminTaskSummaryResponse> {
  const now = new Date();
  const where = taskScopeWhere(params, now);

  const [statusRows, failureRows] = await Promise.all([
    prisma.generationTask.groupBy({
      by: ["status"],
      where,
      _count: { _all: true },
    }),
    prisma.generationTask.groupBy({
      by: ["errorCode"],
      where: { ...where, status: "failed" },
      _count: { _all: true },
    }),
  ]);

  const byStatus = Object.fromEntries(
    TASK_STATUSES.map((status) => [status, 0]),
  ) as AdminTaskStatusCounts;
  for (const row of statusRows) {
    if ((TASK_STATUSES as readonly string[]).includes(row.status)) {
      byStatus[row.status as TaskStatus] = row._count._all;
    }
  }
  // total 取全部状态行（含历史 / 未知状态），避免新增状态未登记时与列表 total 口径不一致
  const total = statusRows.reduce((sum, row) => sum + row._count._all, 0);

  const failureCodes = failureRows
    .map((row): AdminTaskFailureCode => ({
      errorCode: row.errorCode ?? null,
      count: row._count._all,
    }))
    .sort(compareFailureCodes)
    .slice(0, ADMIN_FAILURE_CODE_LIMIT);

  return {
    generatedAt: now,
    total,
    byStatus,
    failureCodes,
  };
}

/**
 * 上游调用方式（查询时派生，不落库）：
 * - upstreamTaskId 非空 ⇒ 上游已受理异步任务（含终态与重入队等待）；
 * - 否则仅 completed 可认定为同步返回（未进入异步轮询的终态含失败 / 取消，无法判定）。
 */
function taskUpstreamMode(
  status: string,
  upstreamTaskId: string | null,
): AdminTaskUpstreamMode {
  if (upstreamTaskId) return "async";
  if (status === "completed") return "sync";
  return "unknown";
}

/**
 * 上游请求记录读取侧白名单投影（specs/platform/admin-task-upstream-request.md 规则 3/6）：
 * 只输出契约字段；结构异常条目（缺失 / 类型不符 / 非对象）跳过，避免详情接口 500，
 * 也不把数据库原始行或未知字段透传给前端。
 */
export function projectAdminTaskUpstreamRequests(
  rows: readonly unknown[] | null | undefined,
): AdminTaskUpstreamRequest[] {
  if (!Array.isArray(rows)) return [];
  const projected: AdminTaskUpstreamRequest[] = [];
  for (const entry of rows) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const row = entry as Record<string, unknown>;
    const { attemptIndex, method, url } = row;
    if (
      typeof attemptIndex !== "number" ||
      !Number.isInteger(attemptIndex) ||
      attemptIndex < 0 ||
      typeof method !== "string" ||
      method.length === 0 ||
      typeof url !== "string" ||
      url.length === 0 ||
      !("body" in row) ||
      row.body === undefined
    ) {
      continue;
    }
    projected.push({ attemptIndex, method, url, body: row.body });
  }
  projected.sort((a, b) => a.attemptIndex - b.attemptIndex);
  return projected;
}

/**
 * 上游响应记录读取侧白名单投影（specs/platform/generation-download-recovery.md 规则 3）：
 * 只输出契约字段；结构异常条目跳过，避免详情 500；同一时间 submit 先于 poll。
 */
export function projectAdminTaskUpstreamResponses(
  rows: readonly unknown[] | null | undefined,
): AdminTaskUpstreamResponse[] {
  if (!Array.isArray(rows)) return [];
  const projected: AdminTaskUpstreamResponse[] = [];
  for (const entry of rows) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const row = entry as Record<string, unknown>;
    const { kind, attemptIndex, statusCode, body, createdAt } = row;
    if (kind !== "submit" && kind !== "poll") continue;
    if (
      typeof attemptIndex !== "number" ||
      !Number.isInteger(attemptIndex) ||
      attemptIndex < 0 ||
      typeof statusCode !== "number" ||
      !Number.isInteger(statusCode) ||
      !("body" in row) ||
      body === undefined ||
      !(createdAt instanceof Date) ||
      Number.isNaN(createdAt.getTime())
    ) {
      continue;
    }
    projected.push({
      kind: kind as AdminTaskUpstreamResponseKind,
      attemptIndex,
      statusCode,
      body,
      createdAt: createdAt.toISOString(),
    });
  }
  const kindOrder: Record<AdminTaskUpstreamResponseKind, number> = { submit: 0, poll: 1 };
  projected.sort((a, b) => {
    const byTime = a.createdAt.localeCompare(b.createdAt);
    if (byTime !== 0) return byTime;
    const byKind = kindOrder[a.kind] - kindOrder[b.kind];
    if (byKind !== 0) return byKind;
    return a.attemptIndex - b.attemptIndex;
  });
  return projected;
}

export async function getAdminTaskDetail(taskId: string): Promise<AdminTaskDetail> {
  const row = await prisma.generationTask.findUnique({
    where: { id: taskId },
    select: DETAIL_TASK_SELECT,
  });
  if (!row) throw new AdminError(404, "admin.task_not_found");

  const [channelName] = await resolveTaskChannelNames([row.executionSnapshot]);

  return {
    id: row.id,
    username: row.user.username,
    displayName: row.user.displayName ?? row.user.username,
    nodeId: row.nodeId,
    type: row.type,
    model: row.model,
    channelName: channelName ?? null,
    protocol: row.protocol,
    prompt: row.prompt,
    config: publicTaskConfig(parseJsonObject(row.config)) ?? {},
    refImages: parseJsonArray(row.refImages),
    refAudios: parseJsonArray(row.refAudios),
    refVideos: parseJsonArray(row.refVideos),
    resultUrls: parseJsonArray(row.resultUrls),
    resultText: row.resultText,
    upstreamResultUrls: parseJsonArray(row.upstreamResultUrls),
    upstreamResponses: projectAdminTaskUpstreamResponses(row.upstreamResponses),
    status: row.status,
    error: row.error,
    errorCode: row.errorCode,
    retryCount: row.retryCount,
    upstreamMode: taskUpstreamMode(row.status, row.upstreamTaskId),
    upstreamTaskId: row.upstreamTaskId,
    nextPollAt: row.nextPollAt,
    asyncPollRoundAttempts: row.asyncPollAttempts,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    upstreamRequests: projectAdminTaskUpstreamRequests(row.upstreamRequests),
  };
}
