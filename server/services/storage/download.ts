/**
 * 远端生成结果取字节与落盘。
 *
 * 三段分离（specs/media/generation-artifact-identity.md 规则 5/6）：
 * 1. fetchMediaBytes：候选地址 → 字节（data URL 本地解码 / 远端 SSRF 校验后下载）；
 * 2. identifyMediaBytes：字节 → 内容身份（SHA256 + magic bytes 嗅探 → 存储 key）；
 * 3. persistMediaBytes：身份 → 落盘 + file_objects 登记。
 *
 * 拆分的目的是让调用方在「落盘前」拿到身份，从而对同一身份只落盘一次；
 * 合并成单个 downloadAndSave 时，重复候选必然重复 put / 重复媒体探测。
 *
 * 下载预算（specs/platform/generation-download-recovery.md 规则 4）：
 * 每次进入结果下载阶段使用一个共享截止时间（http.download_total_timeout_seconds），
 * 所有候选与重试共用；单次请求 overall 不超过剩余预算，取消信号立即中止在途请求。
 */

import { resolveAndValidate } from "@server/core/ssrf";
import { fetchWithTimeout } from "@server/core/http-client";
import { isTimeoutError } from "@server/core/abort";
import { secondsToMs } from "@server/core/duration";
import { logEvent } from "@server/core/logger/utils";
import { logger } from "@server/core/logger";
import { getSetting } from "@server/core/settings";
import { buildStorageKey, getStorageBackend } from "./service";
import { computeBufferHash } from "./hash";
import { sniffMime, normalizeExt, SNIFF_WINDOW_BYTES } from "./mime";
import { persistFileObject } from "./persist";
import { reserveAndWriteFileObject } from "./file-object-reservation";

/** 产物内容身份：key 是其唯一编码（{userId}/{hash[:2]}/{hash}{ext}） */
export interface MediaIdentity {
  key: string;
  hash: string;
  mimeType: string;
  ext: string;
}

export interface MediaFetchFailure {
  kind:
    | "timeout"
    | "http_error"
    | "network"
    | "size_limit"
    | "ssrf_blocked"
    | "invalid_url"
    | "decode_failed"
    | "storage"
    | "aborted";
  httpStatus?: number;
  message?: string;
}

export type MediaFetchResult =
  | { ok: true; bytes: Buffer }
  | { ok: false; failure: MediaFetchFailure };

export interface FetchMediaBytesOptions {
  taskId?: string;
  /** 下载阶段总预算的绝对截止时间（ms）；缺省使用 http.download_total_timeout_seconds 从现在起算 */
  deadlineAt?: number;
  /** 外部中止信号（任务取消 / worker 停机） */
  signal?: AbortSignal;
}

/**
 * 解析 base64 data: URL 为原始字节。
 * mime 部分不做校验（真实类型由 sniffMime 从 magic bytes 探测），
 * 仅要求 `data:<任意 mime>;base64,<payload>` 结构；非 base64 data: URL 返回 null。
 */
export function decodeDataUrl(url: string): Buffer | null {
  const match = url.match(/^data:[^,]*;base64,([\s\S]+)$/);
  if (!match) return null;
  // 载荷中的空白（MIME 式回溯换行）不是数据本身，解码前剔除；
  // 其余字符必须落在 base64 / base64url 字母表内——Buffer.from 会静默丢弃
  // 非法字符，不校验就会把粘连的后续文本当成载荷解成垃圾字节并落盘。
  const payload = match[1].replace(/\s+/g, "");
  if (!payload || !/^[A-Za-z0-9+/=_-]+$/.test(payload)) return null;
  return Buffer.from(payload, "base64");
}

function isRetryableHttpStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

const DOWNLOAD_TIMEOUT_CODES = new Set([
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_CONNECT_TIMEOUT",
]);
const DOWNLOAD_TIMEOUT_NAMES = new Set([
  "TimeoutError",
  "HeadersTimeoutError",
  "BodyTimeoutError",
  "ConnectTimeoutError",
]);

/** 识别本模块 / undici / fetch cause 链上的超时错误（连接、响应头、body idle、overall） */
function isDownloadTimeoutError(err: unknown, depth = 0): boolean {
  if (isTimeoutError(err)) return true;
  if (!(err instanceof Error) || depth > 3) return false;
  if (DOWNLOAD_TIMEOUT_NAMES.has(err.name)) return true;
  const code = (err as { code?: unknown }).code;
  if (typeof code === "string" && DOWNLOAD_TIMEOUT_CODES.has(code)) return true;
  const cause = (err as { cause?: unknown }).cause;
  return cause !== undefined && isDownloadTimeoutError(cause, depth + 1);
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      cleanup();
      resolve();
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * 让不可中止的前置异步操作（如 DNS 解析）响应取消信号与下载总预算：
 * 信号中止以 `aborted` 拒绝，超时以 name=TimeoutError 拒绝；底层 Promise 仍被消费，不产生未处理拒绝。
 */
function awaitWithAbort<T>(
  promise: Promise<T>,
  signal?: AbortSignal,
  timeoutMs?: number,
): Promise<T> {
  if (!signal && timeoutMs === undefined) return promise;
  if (signal?.aborted) return Promise.reject(new Error("aborted"));
  if (timeoutMs !== undefined && timeoutMs <= 0) {
    const err = new Error("download deadline exceeded");
    err.name = "TimeoutError";
    return Promise.reject(err);
  }
  return new Promise<T>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
      if (timer) clearTimeout(timer);
    };
    const onAbort = () => {
      cleanup();
      reject(new Error("aborted"));
    };
    const onTimeout = () => {
      cleanup();
      const err = new Error("download deadline exceeded during DNS resolution");
      err.name = "TimeoutError";
      reject(err);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    if (timeoutMs !== undefined) timer = setTimeout(onTimeout, timeoutMs);
    promise.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (err: unknown) => {
        cleanup();
        reject(err);
      },
    );
  });
}

/**
 * 候选地址 → 字节（已记日志，确定性失败不重试）。
 * - data: URL → 本地 base64 解码（零网络成本，同一字节只解码一次由调用方保证）；
 * - 远端 URL → SSRF 校验 → 下载（连接/body idle/总预算超时、尺寸上限、429/5xx 重试）。
 * 所有尝试共享同一个 deadlineAt；超时 / 网络 / 5xx 在剩余预算内最多重试 3 次。
 */
export async function fetchMediaBytes(
  candidate: string,
  options: FetchMediaBytesOptions = {},
): Promise<MediaFetchResult> {
  const taskId = options.taskId ?? "";
  const signal = options.signal;
  const maxSize = getSetting("upload.max_file_mb") * 1024 * 1024;
  const deadlineAt =
    options.deadlineAt ?? Date.now() + secondsToMs(getSetting("http.download_total_timeout_seconds"));
  const failed = (failure: MediaFetchFailure): MediaFetchResult => ({ ok: false, failure });

  try {
    if (signal?.aborted) return failed({ kind: "aborted" });
    if (deadlineAt - Date.now() <= 0) {
      return failed({ kind: "timeout", message: "download deadline exceeded" });
    }

    // data: URL
    if (candidate.startsWith("data:")) {
      const decoded = decodeDataUrl(candidate);
      if (!decoded) {
        logger.warn({ taskId }, "Invalid data: URL format");
        return failed({ kind: "decode_failed", message: "Invalid data: URL format" });
      }
      // 与远端下载同样的体积上限：上游给的 data URL 不受 HTTP Content-Length 约束，
      // 没有这道闸门时超大载荷会绕开 upload.max_file_mb 直接落盘。
      if (decoded.length > maxSize) {
        logger.warn({ taskId, size: decoded.length, max: maxSize }, "data: URL exceeds size limit");
        return failed({ kind: "size_limit", message: "data URL exceeds size limit" });
      }
      logEvent("storage.download", { stage: "decoded_data_url", taskId, size: decoded.length });
      return { ok: true, bytes: decoded };
    }

    // URL 解析与 SSRF 校验（确定性失败，不重试）；DNS 解析同时受剩余预算约束
    let hostname: string;
    try {
      hostname = new URL(candidate).hostname;
    } catch {
      logger.warn({ taskId }, "Invalid download URL");
      return failed({ kind: "invalid_url", message: "Invalid download URL" });
    }
    const remainingForResolve = deadlineAt - Date.now();
    if (remainingForResolve <= 0) {
      return failed({ kind: "timeout", message: "download deadline exceeded" });
    }
    try {
      await awaitWithAbort(resolveAndValidate(hostname), signal, remainingForResolve);
    } catch (err: unknown) {
      if (signal?.aborted) return failed({ kind: "aborted" });
      if (isDownloadTimeoutError(err) || deadlineAt - Date.now() <= 0) {
        return failed({
          kind: "timeout",
          message: "download deadline exceeded during DNS resolution",
        });
      }
      logger.warn({ taskId }, "SSRF validation failed for download URL");
      return failed({ kind: "ssrf_blocked", message: "SSRF validation failed for download URL" });
    }
    if (signal?.aborted) return failed({ kind: "aborted" });

    // TCP 建连阶段超时（内置 15s，绕过 undici 默认的 10s 连接超时）
    const CONNECT_TIMEOUT_MS = 15_000;
    /** body 相邻数据块最大空闲：CDN 正常传输 chunk 间隔远小于此，超时即视为传输停摆 */
    const DOWNLOAD_BODY_IDLE_MS = 30_000;
    const MAX_DL_RETRIES = 3;

    let lastFailure: MediaFetchFailure = { kind: "timeout", message: "download deadline exceeded" };

    for (let attempt = 1; attempt <= MAX_DL_RETRIES; attempt += 1) {
      if (signal?.aborted) return failed({ kind: "aborted" });
      const remainingMs = deadlineAt - Date.now();
      if (remainingMs <= 0) {
        return failed({
          kind: "timeout",
          message: `download deadline exceeded after ${attempt - 1} attempt(s)`,
        });
      }

      let retryableFailure: MediaFetchFailure | null = null;
      try {
        const response = await fetchWithTimeout(candidate, {
          scene: "dl",
          connectTimeoutMs: CONNECT_TIMEOUT_MS,
          // body idle：传输停摆及时终止；overall：不超过本次下载阶段剩余总预算
          bodyIdleTimeoutMs: DOWNLOAD_BODY_IDLE_MS,
          overallTimeoutMs: remainingMs,
          ...(signal ? { signal } : {}),
        });

        if (isRetryableHttpStatus(response.status)) {
          await response.body?.cancel().catch(() => {});
          retryableFailure = { kind: "http_error", httpStatus: response.status };
        } else if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          logger.warn({ taskId, status: response.status }, "Download non-retryable HTTP error");
          return failed({ kind: "http_error", httpStatus: response.status });
        } else {
          // 流式读取 + 限流，避免大文件 OOM
          const contentLength = response.headers.get("content-length");
          const size = contentLength ? parseInt(contentLength, 10) : 0;
          if (size > maxSize) {
            await response.body?.cancel().catch(() => {});
            logger.warn({ taskId, size, max: maxSize }, "Download exceeds size limit (via Content-Length)");
            return failed({ kind: "size_limit", message: "Download exceeds size limit" });
          }

          const chunks: Buffer[] = [];
          let totalSize = 0;
          const reader = response.body?.getReader();
          if (!reader) {
            logger.warn({ taskId }, "Download response has no readable body");
            return failed({ kind: "network", message: "Download response has no readable body" });
          }

          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              totalSize += value.byteLength;
              if (totalSize > maxSize) {
                await reader.cancel().catch(() => {});
                logger.warn({ taskId, size: totalSize, max: maxSize }, "Download exceeds size limit (stream)");
                return failed({ kind: "size_limit", message: "Download exceeds size limit" });
              }
              chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
            }
          } finally {
            reader.releaseLock();
          }

          return { ok: true, bytes: Buffer.concat(chunks) };
        }
      } catch (err) {
        if (signal?.aborted) return failed({ kind: "aborted" });
        if (isDownloadTimeoutError(err)) {
          lastFailure = {
            kind: "timeout",
            message: err instanceof Error ? err.message : "download timeout",
          };
        } else {
          lastFailure = {
            kind: "network",
            message: err instanceof Error ? err.message : String(err),
          };
        }
        retryableFailure = lastFailure;
      }

      if (retryableFailure) {
        lastFailure = retryableFailure;
        if (attempt < MAX_DL_RETRIES) {
          const remainingAfter = deadlineAt - Date.now();
          if (remainingAfter <= 0) {
            return failed({
              kind: "timeout",
              message: `download deadline exceeded after ${attempt} attempt(s)`,
            });
          }
          const backoffMs = Math.min(1000 * 2 ** (attempt - 1), 8000);
          const waitMs = Math.min(backoffMs, remainingAfter);
          logger.warn(
            { taskId, attempt, backoffMs, failure: retryableFailure },
            "Download retryable failure, backing off",
          );
          await sleepWithSignal(waitMs, signal);
          if (signal?.aborted) return failed({ kind: "aborted" });
          continue;
        }
      }
    }

    if (lastFailure.kind === "timeout") {
      logger.error({ taskId, failure: lastFailure }, "fetchMediaBytes timed out after retries");
      return failed(lastFailure);
    }
    logger.error({ taskId, failure: lastFailure }, "fetchMediaBytes failed after retries");
    return failed(lastFailure);
  } catch (err) {
    logger.error({ err, taskId }, "fetchMediaBytes failed");
    return failed({ kind: "network", message: err instanceof Error ? err.message : String(err) });
  }
}

/**
 * 字节 → 内容身份。key 由 SHA256 与 magic bytes 嗅探确定，
 * 因此「同用户同字节」必得同 key（与上游 URL、字段名无关）。
 */
export async function identifyMediaBytes(buffer: Buffer, userId: string): Promise<MediaIdentity> {
  const fileHash = await computeBufferHash(buffer);
  const { mime, ext: sniffedExt } = sniffMime(buffer.subarray(0, SNIFF_WINDOW_BYTES));
  const fileExt = normalizeExt(sniffedExt);
  return {
    key: buildStorageKey(userId, fileHash, fileExt),
    hash: fileHash,
    mimeType: mime,
    ext: fileExt,
  };
}

/**
 * 身份 → 落盘 + file_objects 登记。
 * 同一身份在一个任务内只应调用一次（重复调用是对同一对象的重复写入与重复媒体探测）。
 */
export async function persistMediaBytes(
  buffer: Buffer,
  identity: MediaIdentity,
  userId: string
): Promise<void> {
  const writeInput = {
    userId,
    hash: identity.hash,
    size: buffer.length,
    mimeType: identity.mimeType,
    ext: identity.ext,
    source: "generated",
  };
  // 落盘统一交给存储后端：临时文件 + 原子 rename，目标被外部句柄短暂占用时自动退避重试。
  // 旧实现直接 writeFile 最终路径，且只按 EPERM 判定「文件被锁」——
  // 而 Windows 的共享冲突实际以 code=UNKNOWN（errno -4094）抛出，那个兜底从未生效过。
  // 先预留 file_objects 行再写内容对象，避免写字节期间被 GC 当作孤儿删除。
  await reserveAndWriteFileObject(writeInput, () => getStorageBackend().put(identity.key, buffer));

  await persistFileObject(writeInput);
}
