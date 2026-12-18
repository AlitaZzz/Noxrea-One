/**
 * 管理后台生成任务只读查询（specs/platform/admin-console.md 规则 12 / D15）。
 *
 * 列表 / 筛选 / 搜索 / 分页、按状态与失败分类统计、任务详情均为只读；
 * 不提供取消 / 重试 / 删除，不写审计，不触碰任务状态机、队列与 SSE。
 */
import { TASK_STATUSES, type TaskStatus } from "@leosa/shared";

import { parseJsonArray, parseJsonObject } from "@server/crud/json-column";
import { prisma } from "@server/core/database/client";
import type { Prisma } from "@server/core/database/generated/client";

import { AdminError } from "./errors";
import { utcDayStart, utcInclusiveRangeStart } from "./time";

export type AdminTaskType = "image" | "video" | "llm";
export type AdminTaskRange = "all" | "today" | "7" | "30";
export type AdminTaskUpstreamMode = "sync" | "async" | "unknown";

const PROMPT_PREVIEW_MAX_LENGTH = 120;
const FAILURE_CODE_LIMIT = 10;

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
  userId: number;
  username: string;
  type: string;
  model: string | null;
  status: string;
  errorCode: string | null;
  retryCount: number;
  promptPreview: string;
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
}

export interface AdminTaskListResponse {
  items: AdminTaskListItem[];
  total: number;
  page: number;
  pageSize: number;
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
  userId: number;
  username: string;
  displayName: string;
  nodeId: string;
  type: string;
  model: string | null;
  protocol: string | null;
  prompt: string;
  config: Record<string, unknown>;
  refImages: string[];
  refAudios: string[];
  refVideos: string[];
  resultUrls: string[];
  resultText: string | null;
  status: string;
  error: string | null;
  errorCode: string | null;
  retryCount: number;
  upstreamMode: AdminTaskUpstreamMode;
  upstreamTaskId: string | null;
  nextPollAt: Date | null;
  asyncPollAttempts: number;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const LIST_TASK_SELECT = {
  id: true,
  userId: true,
  type: true,
  model: true,
  status: true,
  errorCode: true,
  retryCount: true,
  prompt: true,
  createdAt: true,
  startedAt: true,
  completedAt: true,
  user: { select: { username: true } },
} as const satisfies Prisma.GenerationTaskSelect;

const DETAIL_TASK_SELECT = {
  id: true,
  userId: true,
  nodeId: true,
  type: true,
  model: true,
  protocol: true,
  prompt: true,
  config: true,
  refImages: true,
  refAudios: true,
  refVideos: true,
  resultUrls: true,
  resultText: true,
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
  if (chars.length <= PROMPT_PREVIEW_MAX_LENGTH) return normalized;
  return `${chars.slice(0, PROMPT_PREVIEW_MAX_LENGTH).join("")}…`;
}

function compareFailureCodes(a: AdminTaskFailureCode, b: AdminTaskFailureCode): number {
  if (a.count !== b.count) return b.count - a.count;
  if (a.errorCode === b.errorCode) return 0;
  if (a.errorCode === null) return 1;
  if (b.errorCode === null) return -1;
  return a.errorCode < b.errorCode ? -1 : 1;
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

  return {
    items: rows.map((row): AdminTaskListItem => ({
      id: row.id,
      userId: row.userId,
      username: row.user.username,
      type: row.type,
      model: row.model,
      status: row.status,
      errorCode: row.errorCode,
      retryCount: row.retryCount,
      promptPreview: promptPreview(row.prompt),
      createdAt: row.createdAt,
      startedAt: row.startedAt,
      completedAt: row.completedAt,
    })),
    total,
    page: params.page,
    pageSize: params.pageSize,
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
  const total = TASK_STATUSES.reduce((sum, status) => sum + byStatus[status], 0);

  const failureCodes = failureRows
    .map((row): AdminTaskFailureCode => ({
      errorCode: row.errorCode ?? null,
      count: row._count._all,
    }))
    .sort(compareFailureCodes)
    .slice(0, FAILURE_CODE_LIMIT);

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

export async function getAdminTaskDetail(taskId: string): Promise<AdminTaskDetail> {
  const row = await prisma.generationTask.findUnique({
    where: { id: taskId },
    select: DETAIL_TASK_SELECT,
  });
  if (!row) throw new AdminError(404, "admin.task_not_found");

  return {
    id: row.id,
    userId: row.userId,
    username: row.user.username,
    displayName: row.user.displayName ?? row.user.username,
    nodeId: row.nodeId,
    type: row.type,
    model: row.model,
    protocol: row.protocol,
    prompt: row.prompt,
    config: parseJsonObject(row.config),
    refImages: parseJsonArray(row.refImages),
    refAudios: parseJsonArray(row.refAudios),
    refVideos: parseJsonArray(row.refVideos),
    resultUrls: parseJsonArray(row.resultUrls),
    resultText: row.resultText,
    status: row.status,
    error: row.error,
    errorCode: row.errorCode,
    retryCount: row.retryCount,
    upstreamMode: taskUpstreamMode(row.status, row.upstreamTaskId),
    upstreamTaskId: row.upstreamTaskId,
    nextPollAt: row.nextPollAt,
    asyncPollAttempts: row.asyncPollAttempts,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
