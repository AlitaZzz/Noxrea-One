import { prisma } from "@server/core/database/client";
import { withTransaction, type DbTx } from "@server/core/database/transaction";
import { Prisma } from "@server/core/database/generated/client";
import { TASK_TERMINAL_STATUSES, type TerminalTaskStatus } from "@leosa/shared";
import { GENERATION_DOWNLOAD_RETRY_ERROR_CODES } from "@leosa/shared/admin";
import { stringifyJson, parseJsonObject, parseJsonArray } from "./json-column";
import { logEvent, errText } from "@server/core/logger/utils";
import { minutesToMs } from "@server/core/duration";
import { getSetting } from "@server/core/settings";
import crypto from "crypto";
/**
 * 生成任务 CRUD。
 * 提供异步生成任务的创建、状态更新与查询等数据库操作。
 */
import type { GenerationTask } from "@server/core/database/generated/client";

export type HydratedGenerationTask = Omit<
  GenerationTask,
  "config" | "refImages" | "refAudios" | "refVideos" | "resultUrls" | "upstreamResultUrls"
> & {
  config: Record<string, unknown>;
  refImages: string[];
  refAudios: string[];
  refVideos: string[];
  resultUrls: string[];
  upstreamResultUrls: string[];
};

export async function createTask(data: {
  userId: string;
  type?: string;
  protocol?: string;
  model?: string;
  optionId?: string;
  prompt?: string;
  config?: Record<string, unknown>;
  thinkingLevel?: string | null;
  refImages?: string[];
  refAudios?: string[];
  refVideos?: string[];
  nodeId?: string;
}) {
  const id = crypto.randomUUID();

  const task = await prisma.generationTask.create({
    data: {
      id,
      userId: data.userId,
      type: data.type ?? "image",
      protocol: data.protocol ?? null,
      model: data.model ?? null,
      optionId: data.optionId ?? null,
      prompt: data.prompt ?? "",
      config: stringifyJson(data.config ?? {}),
      thinkingLevel: data.thinkingLevel ?? null,
      refImages: data.refImages ? stringifyJson(data.refImages) : null,
      refAudios: data.refAudios ? stringifyJson(data.refAudios) : null,
      refVideos: data.refVideos ? stringifyJson(data.refVideos) : null,
      nodeId: data.nodeId ?? "",
    },
  });
  return deserializeTask(task);
}

/**
 * 固化本次提交的执行快照与协议 id（规则 14）：所有权 + 闸门守卫下写入，
 * submissionState 保持 not_sent，随后由 takeSubmissionGate 抢闸后才发送上游请求。
 */
export async function stageTaskSnapshot(
  id: string,
  startedAt: Date | null,
  snapshot: string,
  protocol: string
): Promise<boolean> {
  const res = await prisma.generationTask.updateMany({
    where: { id, status: "processing", startedAt, submissionState: "not_sent" },
    data: { executionSnapshot: snapshot, protocol, updatedAt: new Date() },
  });
  return res.count === 1;
}

/**
 * 明确拒绝后同事务换路（规则 14）：在同一带所有权与 in_flight 守卫的更新中写入
 * 新线路快照与协议、把 submissionState 重置为 not_sent，成功后调用方才可发起下一次提交。
 * 更新前中断保持 in_flight（恢复按 submission_uncertain 失败，绝不重复提交）。
 */
export async function advanceTaskRoute(
  id: string,
  startedAt: Date | null,
  snapshot: string,
  protocol: string
): Promise<boolean> {
  const res = await prisma.generationTask.updateMany({
    where: {
      id,
      status: "processing",
      startedAt,
      submissionState: "in_flight",
      upstreamTaskId: null,
    },
    data: {
      executionSnapshot: snapshot,
      protocol,
      submissionState: "not_sent",
      updatedAt: new Date(),
    },
  });
  return res.count === 1;
}

export async function getTask(id: string) {
  const task = await prisma.generationTask.findUnique({ where: { id } });
  return task ? deserializeTask(task) : null;
}

/** 读取任务状态（供 service 层判断取消/状态机，避免直调 Prisma） */
export async function getTaskStatus(id: string): Promise<string | null> {
  const task = await prisma.generationTask.findUnique({
    where: { id },
    select: { status: true },
  });
  return task?.status ?? null;
}

/** 判断任务是否已取消（cancelled 终态） */
export async function isTaskCancelled(id: string): Promise<boolean> {
  try {
    const task = await prisma.generationTask.findUnique({
      where: { id },
      select: { status: true },
    });
    if (!task) return false;
    return task.status === "cancelled";
  } catch (err: unknown) {
    // DB 抖动时视为未取消：取消检查抛错会让轮询循环整体死亡、心跳停止，
    // 僵尸清理随后重置并重复提交上游（重复计费）。DB 恢复后下一次检查
    // 自然能读到取消标记
    logEvent("task", {
      level: "warn",
      stage: "cancelled_check_failed",
      taskId: id,
      error: errText(err),
    });
    return false;
  }
}

/**
 * 固化上游受理结果：upstreamTaskId + 首个轮询到期时间 + 当轮尝试计数归零。
 * 带双重守卫：status=processing 且 startedAt 与认领时一致——任务已被取消/终态、
 * 被重入队重置、或已被重新认领（startedAt 变化）时写入被丢弃。无守卫的写会把
 * 已取消任务复活回 processing；只查 status 的守卫则会让失去所有权的旧执行者
 * 覆盖新执行者刚写入的 upstreamTaskId（重复轮询、孤儿上游任务）。
 * 返回 false 表示写入被丢弃。
 */
export async function acceptUpstreamTask(
  id: string,
  upstreamTaskId: string,
  expectedStartedAt: Date | null,
  nextPollAt: Date
): Promise<boolean> {
  const now = new Date();
  const res = await prisma.generationTask.updateMany({
    where: { id, status: "processing", startedAt: expectedStartedAt },
    data: {
      upstreamTaskId,
      nextPollAt,
      asyncPollAttempts: 0,
      updatedAt: now,
    },
  });
  return res.count === 1;
}

// 原子领取任务

/**
 * 单任务 CAS 认领：pending → processing，返回携带新 startedAt 令牌的完整任务。
 * CAS 失败（已被他实例认领）返回 null。
 */
export async function claimPendingTask(id: string): Promise<HydratedGenerationTask | null> {
  const now = new Date();
  const res = await prisma.generationTask.updateMany({
    where: { id, status: "pending" },
    data: { status: "processing", startedAt: now, updatedAt: now },
  });
  if (res.count !== 1) return null;
  return getTask(id);
}

// 中断重入队
// 轮询预算耗尽等场景把任务重置为 pending 并递增 retryCount

/** 异步任务重入队列的统一写入口径：轮询预算耗尽重入队共用，
    保证「重置 pending + retryCount+1 + 当轮轮询计数归零 + 清空当轮执行态」只有一处实现。
    startedAt 是当轮认领令牌，nextPollAt 仅对 processing 轮询等待有意义；pending 行不得
    残留上一轮的字段（重新认领会写入新的 startedAt，首个轮询 tick 会写入新的 nextPollAt） */
function asyncRequeueData() {
  return {
    status: "pending",
    error: null,
    retryCount: { increment: 1 },
    startedAt: null,
    nextPollAt: null,
    asyncPollAttempts: 0,
    downloadRetryPending: false,
    updatedAt: new Date(),
  };
}

/**
 * 轮询预算耗尽的重入队：把仍持有所有权的 processing 异步任务重置 pending，
 * 重新认领后走恢复轮询（upstreamTaskId 已固化，绝不重提上游）。
 * 原子守卫：startedAt 所有权令牌 + retryCount 预算（>= maxRetries 时拒绝，
 * 预算烧完由调用方落 poll_timeout 终态）。
 */
export async function requeueProcessingAsyncTask(
  taskId: string,
  startedAt: Date | null,
  maxRetries: number
): Promise<boolean> {
  const { count } = await prisma.generationTask.updateMany({
    where: { id: taskId, status: "processing", startedAt, retryCount: { lt: maxRetries } },
    data: asyncRequeueData(),
  });
  return count > 0;
}

export interface TaskUpstreamRequestRecordInput {
  attemptIndex: number;
  method: string;
  url: string;
  body: Prisma.InputJsonValue | null;
}

/**
 * 事务内原语：写入一条通过提交闸门的尝试请求记录
 * （specs/platform/admin-task-upstream-request.md 规则 3）。
 * 只允许与闸门更新处于同一事务，不在事务外单独调用。
 */
export async function createTaskUpstreamRequestTx(
  tx: DbTx,
  taskId: string,
  record: TaskUpstreamRequestRecordInput
): Promise<void> {
  await tx.generationTaskUpstreamRequest.create({
    data: {
      taskId,
      attemptIndex: record.attemptIndex,
      method: record.method,
      url: record.url,
      body: record.body === null ? Prisma.JsonNull : record.body,
    },
  });
}

/**
 * 提交闸门（唯一位置 = 上游提交所有路径的单点，位于请求发出前的同步段）。
 * 条件更新同时回答两个问题：本执行者认领时写入的 startedAt 令牌是否仍然有效
 * （所有权），以及本次提交是否已被派发（submissionState 仍是 not_sent）。CAS
 * 失败 = 已失权或闸门已被占——终止且不提交上游。双提交被结构性排除：第二个
 * 执行者不可能通过同一道闸门。
 *
 * 闸门通过时在同一事务内插入本次上游请求记录（规则 3）：更新命中后才插入，
 * 插入失败或提交失败整体回滚为 not_sent，调用方不发送上游请求。
 */
export async function takeSubmissionGate(
  id: string,
  expectedStartedAt: Date | null,
  upstreamRequest: TaskUpstreamRequestRecordInput
): Promise<boolean> {
  return withTransaction(async (tx) => {
    const res = await tx.generationTask.updateMany({
      where: {
        id,
        status: "processing",
        startedAt: expectedStartedAt,
        submissionState: "not_sent",
      },
      data: { submissionState: "in_flight", updatedAt: new Date() },
    });
    if (res.count !== 1) return false;
    await createTaskUpstreamRequestTx(tx, id, upstreamRequest);
    return true;
  });
}

/**
 * 闸门通过后、fetch 发起前被中止：此时上游请求确定未发出，回退闸门并删除同事务
 * 写入的请求记录，让任务保持 not_sent 由恢复扫描安全接管（不按 submission_uncertain 失败）。
 * 所有权条件仍守卫 startedAt：任务已被取消或转移时不做回退。
 */
export async function releaseUnsentSubmission(
  id: string,
  expectedStartedAt: Date | null,
  attemptIndex: number
): Promise<boolean> {
  return withTransaction(async (tx) => {
    const res = await tx.generationTask.updateMany({
      where: {
        id,
        status: "processing",
        startedAt: expectedStartedAt,
        submissionState: "in_flight",
        upstreamTaskId: null,
      },
      data: { submissionState: "not_sent", updatedAt: new Date() },
    });
    if (res.count !== 1) return false;
    await tx.generationTaskUpstreamRequest.deleteMany({
      where: { taskId: id, attemptIndex },
    });
    return true;
  });
}

/**
 * 执行租约截止时刻（统一口径，规则 1/4）：updatedAt 早于该值的 processing 行视为
 * 执行者失联。handler 的接管/判失败与对账清扫的候选窗口共用同一实现，禁止各自换算。
 */
export function stuckLeaseCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - minutesToMs(getSetting("worker.stuck_timeout_minutes")));
}

/**
 * 中断接管 CAS：提交前中断（无 upstreamTaskId、闸门未占）且租约过期的行，
 * 由重激活后的 handler 以新令牌接管重执行。谓词含 retryCount 预算：
 * `retryCount >= maxRetries` 时 CAS 拒绝，调用方复读分类出 budget_exhausted
 * 判失败（提交从未发生，重试预算烧完即终态）。竞态（已被重置/取消/重新认领）
 * 归类 lost，本轮跳过。
 */
export type TakeoverInterruptedResult =
  | { kind: "taken"; task: HydratedGenerationTask }
  | { kind: "budget_exhausted" }
  | { kind: "lost" };

export async function takeOverInterruptedTask(
  id: string,
  leaseCutoff: Date,
  maxRetries: number
): Promise<TakeoverInterruptedResult> {
  const now = new Date();
  const res = await prisma.generationTask.updateMany({
    where: {
      id,
      status: "processing",
      submissionState: "not_sent",
      updatedAt: { lt: leaseCutoff },
      retryCount: { lt: maxRetries },
    },
    data: { startedAt: now, retryCount: { increment: 1 }, updatedAt: now },
  });
  if (res.count === 1) {
    const task = await getTask(id);
    if (task) return { kind: "taken", task };
  }
  // CAS 拒绝：复读分类（预算烧完 vs 已被他方改动）。复读间隙仍有竞态可能，
  // 一律按 lost 跳过——语义收敛由下一轮清扫/重激活保证
  const row = await prisma.generationTask.findUnique({
    where: { id },
    select: { status: true, submissionState: true, updatedAt: true, retryCount: true },
  });
  if (
    row &&
    row.status === "processing" &&
    row.submissionState === "not_sent" &&
    row.updatedAt < leaseCutoff &&
    row.retryCount >= maxRetries
  ) {
    return { kind: "budget_exhausted" };
  }
  return { kind: "lost" };
}

/**
 * 轮询 tick 落点：单次轮询尝试后未到终态时写入下一次到期时间与累计尝试数。
 * startedAt 令牌守卫：失权执行者的迟写被拒绝（不调度下一次 tick）。
 * 轮询段不持有租约（对上游是只读 GET），nextPollAt 未到期 = 正常等待。
 */
export async function deferPollTick(
  id: string,
  expectedStartedAt: Date | null,
  nextPollAt: Date,
  attempts: number
): Promise<boolean> {
  const res = await prisma.generationTask.updateMany({
    where: { id, status: "processing", startedAt: expectedStartedAt },
    data: { nextPollAt, asyncPollAttempts: attempts, updatedAt: new Date() },
  });
  return res.count === 1;
}

/**
 * 进入结果下载阶段（specs/platform/generation-download-recovery.md 规则 2/5）。
 * 写入上游返回的结果下载链接（仅 http(s)）并置 downloadRetryPending = true：
 * - 正常同步结果 / 轮询完成进入下载时调用，供停机 / 崩溃后按仅下载路径恢复；
 * - 终态写入清零该标记；所有权守卫与轮询 tick 一致；返回 false 表示失权 / 已取消 / 终态。
 */
export async function beginTaskDownload(
  id: string,
  expectedStartedAt: Date | null,
  urls: string[],
): Promise<boolean> {
  const res = await prisma.generationTask.updateMany({
    where: { id, status: "processing", startedAt: expectedStartedAt },
    data: {
      downloadRetryPending: true,
      ...(urls.length > 0 ? { upstreamResultUrls: stringifyJson(urls) } : {}),
      updatedAt: new Date(),
    },
  });
  return res.count === 1;
}

export interface TaskUpstreamResponseRecordInput {
  taskId: string;
  kind: string;
  attemptIndex: number;
  statusCode: number;
  body: Prisma.InputJsonValue | null;
}

/**
 * 上游响应记录幂等写入（规则 1/7）：同一 (task_id, kind, attempt_index) 重复处理覆盖。
 */
export async function upsertTaskUpstreamResponse(
  input: TaskUpstreamResponseRecordInput,
): Promise<void> {
  const body = input.body === null ? Prisma.JsonNull : input.body;
  await prisma.generationTaskUpstreamResponse.upsert({
    where: {
      taskId_kind_attemptIndex: {
        taskId: input.taskId,
        kind: input.kind,
        attemptIndex: input.attemptIndex,
      },
    },
    create: {
      taskId: input.taskId,
      kind: input.kind,
      attemptIndex: input.attemptIndex,
      statusCode: input.statusCode,
      body,
    },
    update: {
      statusCode: input.statusCode,
      body,
    },
  });
}

/**
 * 重试下载原子切换（规则 5）：仅下载失败三码之一、仍有上游结果链接且处于 failed 的任务
 * 切回 processing 并标记仅下载路径；新 startedAt 作为所有权令牌。返回是否切换成功。
 */
export async function retryTaskDownload(id: string): Promise<boolean> {
  const now = new Date();
  const res = await prisma.generationTask.updateMany({
    where: {
      id,
      status: "failed",
      errorCode: { in: [...GENERATION_DOWNLOAD_RETRY_ERROR_CODES] },
      upstreamResultUrls: { not: null, notIn: ["", "[]"] },
    },
    data: {
      status: "processing",
      startedAt: now,
      completedAt: null,
      error: null,
      errorCode: null,
      nextPollAt: null,
      downloadRetryPending: true,
      updatedAt: now,
    },
  });
  return res.count === 1;
}

/**
 * 对账清扫候选查询（specs/platform/task-queue-bullmq.md 规则 4；
 * specs/platform/generation-download-recovery.md 规则 5）。
 * 只选 ID 与分类所需最小列，处置全部由 handler 按状态分派完成：
 * - pendingStaleIds：停留超阈值的 pending 行（enqueue 丢失窗口，重激活兜底）
 * - executionExpiredIds：执行段租约过期的 processing 行（无 upstreamTaskId，
 *   含提交前中断的 not_sent 与提交在途中断的 in_flight，handler 分类处置）
 * - pollOverdueIds：轮询 tick 逾期的 processing 行（有 upstreamTaskId 且
 *   nextPollAt 已到期或异常缺失——tick job 丢失的自愈入口）
 * - downloadRetryIds：处于仅下载重试路径的 processing 行（重试切换瞬间旧 job 仍 active
 *   会被重激活原语跳过，旧 job 结束后由本类候选重新入队；stalled 恢复同理）
 */
export async function findReconcileCandidates(
  pendingCutoff: Date,
  leaseCutoff: Date,
  now: Date,
): Promise<{
  pendingStaleIds: string[];
  executionExpiredIds: string[];
  pollOverdueIds: string[];
  downloadRetryIds: string[];
}> {
  const [pendingStale, executionExpired, pollOverdue, downloadRetry] = await Promise.all([
    prisma.generationTask.findMany({
      where: { status: "pending", updatedAt: { lt: pendingCutoff } },
      select: { id: true },
    }),
    prisma.generationTask.findMany({
      where: {
        status: "processing",
        upstreamTaskId: null,
        updatedAt: { lt: leaseCutoff },
      },
      select: { id: true },
    }),
    prisma.generationTask.findMany({
      where: {
        status: "processing",
        upstreamTaskId: { not: null },
        OR: [{ nextPollAt: { lte: now } }, { nextPollAt: null }],
      },
      select: { id: true },
    }),
    prisma.generationTask.findMany({
      where: { status: "processing", downloadRetryPending: true },
      select: { id: true },
    }),
  ]);
  return {
    pendingStaleIds: pendingStale.map((t) => t.id),
    executionExpiredIds: executionExpired.map((t) => t.id),
    pollOverdueIds: pollOverdue.map((t) => t.id),
    downloadRetryIds: downloadRetry.map((t) => t.id),
  };
}

/** 心跳间隔（ms）：轮询期间推进 updatedAt 的频率，须远小于 worker.stuck_timeout_minutes */
export const TASK_HEARTBEAT_INTERVAL_MS = 30_000;

/**
 * 轮询心跳：只推进 updatedAt，不触碰任何业务字段。
 *
 * 僵尸清理以 updatedAt 判定任务是否卡死，而异步轮询可能持续十几分钟（视频生成很
 * 常见）。轮询期间不心跳的话，updatedAt 会一直停在「保存 upstreamTaskId」那一刻，
 * 长任务必然被误判为僵尸并重置重跑——上游于是重复生成、重复计费，旧任务还沦为
 * 无人接收的孤儿。
 *
 * 双重守卫：只在任务仍为 processing 且 startedAt 与认领时一致时更新——
 * 失去所有权的旧执行者（任务被僵尸重置后重新认领）不能推进新所有者认领行的
 * updatedAt，否则新执行者真挂死时僵尸清理会因时间戳新鲜而迟迟发现不了。
 */
export async function touchTaskHeartbeat(
  id: string,
  expectedStartedAt: Date | null
): Promise<boolean> {
  try {
    const result = await prisma.generationTask.updateMany({
      where: { id, status: "processing", startedAt: expectedStartedAt },
      data: { updatedAt: new Date() },
    });
    return result.count === 1;
  } catch (err: unknown) {
    // DB 错误不能被解释为所有权丢失；继续轮询，等下一次心跳恢复后重试。
    logEvent("task", {
      level: "warn",
      stage: "heartbeat_write_failed",
      taskId: id,
      error: errText(err),
    });
    return true;
  }
}

// 终态写入（completed / failed / cancelled）

/** 终态事件映射所需的字段集：完整任务行与对账投影查询的行均满足此结构 */
export type TaskTerminalFields = Pick<
  HydratedGenerationTask,
  "id" | "status" | "resultUrls" | "resultText" | "error" | "errorCode" | "prompt" | "config" | "upstreamResultUrls"
>;

/** 终态回填/广播所需的投影列：避免拉取 refImages/refAudios/refVideos 等大 JSON 列后丢弃 */
const TERMINAL_FIELDS_SELECT = {
  id: true,
  status: true,
  resultUrls: true,
  resultText: true,
  error: true,
  errorCode: true,
  prompt: true,
  config: true,
  upstreamResultUrls: true,
  userId: true,
} as const;

function deserializeTerminalRow(
  t: { [K in keyof typeof TERMINAL_FIELDS_SELECT]: unknown }
): TaskTerminalFields & { userId: string } {
  return {
    id: t.id as string,
    status: t.status as string,
    resultUrls: parseJsonArray(t.resultUrls as string | null),
    resultText: t.resultText as string | null,
    error: t.error as string | null,
    errorCode: t.errorCode as string | null,
    prompt: t.prompt as string,
    config: parseJsonObject(t.config as string),
    upstreamResultUrls: parseJsonArray(t.upstreamResultUrls as string | null),
    userId: t.userId as string,
  };
}

/**
 * 对账接口专用投影：只查终态回填需要的字段，
 * 避免把 refImages/refAudios/refVideos 等大 JSON 列整批拉出后丢弃。
 * 只返回终态行（watcher 兜底与对账接口都只消费终态，过滤下推 SQL，
 * 免得先拉取并反序列化 config/resultUrls 再在内存中丢弃）；
 * opts.userId 可进一步在 SQL 层限定归属。
 */
export async function getTaskTerminalByIds(
  ids: string[],
  opts?: { userId?: string }
): Promise<(TaskTerminalFields & { userId: string })[]> {
  const tasks = await prisma.generationTask.findMany({
    where: {
      id: { in: ids },
      status: { in: [...TASK_TERMINAL_STATUSES] },
      ...(opts?.userId !== undefined ? { userId: opts.userId } : {}),
    },
    select: TERMINAL_FIELDS_SELECT,
  });
  return tasks.map(deserializeTerminalRow);
}

/**
 * 终态写库原语（specs/platform/server-crud-service-boundary.md 规则 4）。
 * 单条语句完成「守卫写入 + 返回同一行」：守卫命中返回本次写入的终态投影，
 * 未命中（行不存在或守卫字段不匹配）由 Prisma P2025 映射为 null。
 * 禁止 updateMany + 无条件重读——守卫命中后行可能已被并发改写，重读结果
 * 不能冒充本次写入；事件发布与异常兜底属于 service 用例，不在 crud 内。
 *
 * 守卫规则：
 * - completed/failed 只更新 status=processing 且 startedAt 与认领令牌一致的行；
 *   令牌为 null 时按 IS NULL 过滤，匹配不到已认领行（宁可拒绝也不无守卫覆盖）。
 * - cancelled 来自用户操作，pending 的排队任务同样可以取消，故只匹配
 *   pending|processing，不使用 startedAt 过滤。
 */
export async function writeTaskTerminal(
  id: string,
  status: TerminalTaskStatus,
  data: { resultUrls?: string[]; resultText?: string; error?: string; errorCode?: string },
  startedAt: Date | null,
): Promise<TaskTerminalFields | null> {
  const now = new Date();
  const where: Prisma.GenerationTaskWhereUniqueInput = status === "cancelled"
    ? { id, status: { in: ["pending", "processing"] } }
    : { id, status: "processing", startedAt };
  try {
    const row = await prisma.generationTask.update({
      where,
      data: {
        status,
        completedAt: now,
        // 终态不再等待轮询：清空 nextPollAt，保持「null = 未进入轮询等待」的字段不变量
        nextPollAt: null,
        downloadRetryPending: false,
        updatedAt: now,
        ...(data.resultUrls !== undefined ? { resultUrls: stringifyJson(data.resultUrls) } : {}),
        ...(data.resultText !== undefined ? { resultText: data.resultText } : {}),
        ...(data.error !== undefined ? { error: data.error } : {}),
        ...(data.errorCode !== undefined ? { errorCode: data.errorCode } : {}),
      },
      select: TERMINAL_FIELDS_SELECT,
    });
    return deserializeTerminalRow(row);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
      return null;
    }
    throw error;
  }
}

// 反序列化工具：将 TEXT 列中的 JSON 字符串解析为对象

function deserializeTask(task: GenerationTask): HydratedGenerationTask {
  return {
    ...task,
    config: parseJsonObject(task.config),
    refImages: parseJsonArray(task.refImages),
    refAudios: parseJsonArray(task.refAudios),
    refVideos: parseJsonArray(task.refVideos),
    resultUrls: parseJsonArray(task.resultUrls),
    upstreamResultUrls: parseJsonArray(task.upstreamResultUrls),
  };
}
