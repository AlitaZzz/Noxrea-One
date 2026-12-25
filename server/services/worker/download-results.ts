/**
 * 生成结果下载落盘与终态编排（specs/platform/generation-download-recovery.md 规则 4）。
 *
 * downloadResultsWithHeartbeat：下载阶段没有轮询心跳，大文件下载可能远超心跳间隔，
 * 不推进 updatedAt 的话僵尸清理会把下载中的任务误判为卡死、重置重跑并再次提交
 * 上游（重复生成、重复计费）。心跳只负责在合法长下载期间标记执行者存活；
 * 下载本身受任务级总预算（所有候选与重试共享）+ body idle 约束，取消信号立即中止在途请求。
 *
 * finalizeGeneratedResult：「下载落盘 → 空结果判失败 → safe 终态写入 → 收尾日志」
 * 的单源编排——executor（首次执行）、恢复轮询与前台重试下载共用同一实现。
 */
import { logger } from "@server/core/logger";
import { logEvent } from "@server/core/logger/utils";
import { secondsToMs } from "@server/core/duration";
import { getSetting } from "@server/core/settings";
import {
  getTaskStatus,
  touchTaskHeartbeat,
  TASK_HEARTBEAT_INTERVAL_MS,
} from "@server/crud/task";
import { safeCompleteTask, safeFailTask } from "@server/services/tasks/terminal";
import {
  fetchMediaBytes,
  identifyMediaBytes,
  persistMediaBytes,
  type MediaFetchFailure,
} from "@server/services/storage/download";

/** 下载阶段取消监听间隔：跨实例取消后最迟在该窗口内中止在途请求 */
const DOWNLOAD_CANCEL_POLL_INTERVAL_MS = 2_000;

/** 下载阶段结果与计数（candidates 原始候选 / attempted 实际取字节 / merged 被合并） */
interface DownloadOutcome {
  /** 以身份为键、首现顺序的产物 key */
  urls: string[];
  /** 上游给出的候选总数（含重复） */
  candidates: number;
  /** 实际发起取字节的候选数（含失败） */
  attempted: number;
  /** 被合并掉的候选数（已完成原串的重复 + 同字节不同表示） */
  merged: number;
  /** 是否因取消 / 外部中止提前结束（不写终态） */
  aborted: boolean;
  /** 最后一个失败候选的失败分类（全部失败时用于判定终态错误码） */
  lastFailure: MediaFetchFailure | null;
}

interface DownloadPhaseOptions {
  /** 下载阶段总预算截止时间（ms，所有候选与重试共享） */
  deadlineAt: number;
  /** 外部中止信号（任务取消 / worker 停机） */
  signal?: AbortSignal;
}

/**
 * 候选 → 产物身份集合（specs/media/generation-artifact-identity.md 规则 4–6）：
 * - L0：同一原串只发起一次取字节（廉价剪枝，零网络成本）；
 * - L1：data URL 解码后即得身份，不必走到落盘；
 * - L2：身份 = 内容 key，同字节不同表示在这里必然合并（跨 URL 也能兜住）。
 * 结果按首现顺序输出，且同一身份自始至终只落盘一次。
 * 剪枝只针对**已完成**的候选：取字节/落盘失败的候选不登记，后续同串候选仍可重试
 * （若在尝试前就登记，剪枝会把一次失败固化成不可重试，错误地丢掉可恢复的产物）。
 */
async function downloadResultsWithHeartbeat(
  taskId: string,
  userId: string,
  urls: string[],
  logLabel: string,
  startedAt: Date | null,
  options: DownloadPhaseOptions,
): Promise<DownloadOutcome> {
  const abortController = new AbortController();
  const onExternalAbort = () => abortController.abort(options.signal?.reason);
  if (options.signal?.aborted) {
    abortController.abort(options.signal.reason);
  } else {
    options.signal?.addEventListener("abort", onExternalAbort, { once: true });
  }

  const heartbeat = setInterval(() => {
    void touchTaskHeartbeat(taskId, startedAt);
  }, TASK_HEARTBEAT_INTERVAL_MS);
  // 跨实例取消监听：任务被取消（或行被删除）时中止在途 HTTP 请求并停止后续候选 / 重试
  const cancelPoll = setInterval(() => {
    void getTaskStatus(taskId)
      .then((status) => {
        if (status === "cancelled" || status === null) {
          abortController.abort(new Error("task cancelled"));
        }
      })
      .catch(() => {
        // 状态读取失败不中止下载：下个周期重试，避免瞬时 DB 抖动误杀合法下载
      });
  }, DOWNLOAD_CANCEL_POLL_INTERVAL_MS);

  const resultUrls: string[] = [];
  const seenCandidates = new Set<string>();
  const seenKeys = new Set<string>();
  let attempted = 0;
  let merged = 0;
  let lastFailure: MediaFetchFailure | null = null;
  let aborted = false;
  try {
    for (const candidate of urls) {
      if (abortController.signal.aborted) {
        aborted = true;
        break;
      }
      if (Date.now() >= options.deadlineAt) {
        lastFailure = { kind: "timeout", message: "download deadline exceeded" };
        break;
      }
      if (seenCandidates.has(candidate)) {
        merged += 1;
        continue;
      }
      try {
        attempted += 1;
        const result = await fetchMediaBytes(candidate, {
          taskId,
          deadlineAt: options.deadlineAt,
          signal: abortController.signal,
        });
        if (!result.ok) {
          if (result.failure.kind === "aborted") {
            aborted = true;
            break;
          }
          lastFailure = result.failure;
          continue;
        }
        const buffer = result.bytes;
        const identity = await identifyMediaBytes(buffer, userId);
        // 同字节不同表示（url + b64、不同签名地址）：合并，不重复落盘
        if (seenKeys.has(identity.key)) {
          merged += 1;
          seenCandidates.add(candidate);
          continue;
        }
        await persistMediaBytes(buffer, identity, userId);
        seenKeys.add(identity.key);
        seenCandidates.add(candidate);
        resultUrls.push(identity.key);
      } catch (err) {
        lastFailure = {
          kind: "storage",
          message: err instanceof Error ? err.message : String(err),
        };
        logger.error({ err, taskId }, logLabel);
      }
    }
  } finally {
    clearInterval(heartbeat);
    clearInterval(cancelPoll);
    options.signal?.removeEventListener("abort", onExternalAbort);
  }
  if (abortController.signal.aborted) aborted = true;

  const outcome: DownloadOutcome = {
    urls: resultUrls,
    candidates: urls.length,
    attempted,
    merged,
    aborted,
    lastFailure,
  };
  if (merged > 0) {
    logEvent("storage.download", {
      stage: "candidate_merged",
      taskId,
      candidates: outcome.candidates,
      unique: resultUrls.length,
      merged,
    });
  }
  return outcome;
}

export interface FinalizeGeneratedResultInput {
  taskId: string;
  userId: string;
  startedAt: Date | null;
  /** 上游产物 URL 列表 */
  urls: string[];
  /** 上游文本产物（如有） */
  text?: string;
  /** 下载失败日志标签 */
  logLabel: string;
  /** 收尾日志频道（调用方指定；executor / poll_tick / download_retry 分别使用） */
  logChannel: string;
  /** 外部中止信号（任务取消 / worker 停机）；中止时不再写终态 */
  signal?: AbortSignal;
}

/** 上游对结果 URL 返回的不可重试 4xx（排除可重试的 408 / 425 / 429） */
function isExpiredHttpStatus(status: number): boolean {
  return status >= 400 && status < 500 && ![408, 425, 429].includes(status);
}

/** 下载失败分类 → 终态 errorCode / error 文本（规则 4） */
function classifyDownloadFailure(
  failure: MediaFetchFailure | null,
): { error: string; errorCode: string } {
  if (failure?.kind === "timeout") {
    return { error: "生成结果下载超时", errorCode: "generation.download_timeout" };
  }
  if (
    failure?.kind === "http_error" &&
    failure.httpStatus !== undefined &&
    isExpiredHttpStatus(failure.httpStatus)
  ) {
    return {
      error: `上游下载链接已失效（HTTP ${failure.httpStatus}）`,
      errorCode: "generation.download_expired",
    };
  }
  if (failure?.kind === "http_error" && failure.httpStatus !== undefined) {
    return {
      error: `生成结果下载失败（HTTP ${failure.httpStatus}）`,
      errorCode: "generation.download_failed",
    };
  }
  return { error: "生成结果下载失败", errorCode: "generation.download_failed" };
}

/**
 * 生成结果终态编排（单源）。返回 true = completed 写入成功；
 * false = 已取消 / 下载中止 / 下载全失败 / 终态写入被守卫拒绝（均已记日志，不抛错）。
 */
export async function finalizeGeneratedResult(
  input: FinalizeGeneratedResultInput
): Promise<boolean> {
  const { taskId, userId, startedAt, urls, text, logLabel, logChannel, signal } = input;

  // 已被取消：不再下载（终态守卫本会拒绝写入，提前结束省去无谓下载）
  const currentStatus = await getTaskStatus(taskId);
  if (currentStatus === "cancelled") {
    logEvent(logChannel, { stage: "cancelled_before_download", taskId });
    return false;
  }
  if (signal?.aborted) {
    logEvent(logChannel, { stage: "download_aborted", taskId });
    return false;
  }

  // 下载落盘并保持心跳（大文件下载可能远超心跳间隔，防止僵尸清理误判重跑）
  const deadlineAt = Date.now() + secondsToMs(getSetting("http.download_total_timeout_seconds"));
  const outcome = await downloadResultsWithHeartbeat(
    taskId,
    userId,
    urls,
    logLabel,
    startedAt,
    { deadlineAt, signal },
  );
  if (outcome.aborted) {
    logEvent(logChannel, { stage: "download_aborted", taskId });
    return false;
  }
  const resultUrls = outcome.urls;

  // 上游有产物但全部候选都没落盘：显式失败，不能空结果标记 completed。
  // 计数口径由下载阶段给出：原始候选 / 实际取字节 / 被合并，不用原始列表长度冒充预期数
  if (outcome.candidates > 0 && resultUrls.length === 0) {
    const classified = classifyDownloadFailure(outcome.lastFailure);
    logEvent(logChannel, {
      level: "warn",
      stage: "download_failed",
      taskId,
      candidates: outcome.candidates,
      attempted: outcome.attempted,
      merged: outcome.merged,
      failureKind: outcome.lastFailure?.kind ?? null,
      httpStatus: outcome.lastFailure?.httpStatus ?? null,
      errorCode: classified.errorCode,
    });
    // 所有权守卫：执行期间被僵尸清理重置 / 重新认领时写入被拒绝，重试属于新执行者
    await safeFailTask(taskId, classified, startedAt);
    return false;
  }

  // 终态守卫：期间被取消的话写入会被丢弃，保留 cancelled。
  // safeCompleteTask 自身不抛：写库失败已记日志，任务停留 processing 交僵尸清理
  const finalized = await safeCompleteTask(taskId, { resultUrls, resultText: text }, startedAt);
  if (!finalized) return false;

  // 全部动作（保存 + 状态更新 + 媒体处理）完成后再输出收尾节点
  const saved = resultUrls.length > 0;
  logEvent(logChannel, {
    banner: true,
    bannerAtEnd: true,
    bannerTitle: saved ? "生成结束，已下载并保存" : "生成结束，但无结果保存",
    stage: "completed",
    taskId,
    saved,
    urls: resultUrls,
    text,
  });
  return true;
}
