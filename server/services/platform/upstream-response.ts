/**
 * 生成任务上游响应记录（specs/platform/generation-download-recovery.md 规则 1/2）。
 *
 * 纯函数负责响应正文的解析、脱敏截断与结果链接提取；记录写入 best-effort，
 * 任何异常只记 warn，不阻断提交 / 轮询 / 下载链路。
 */
import { isRecord } from "@leosa/shared/object";

import { logEvent, errText } from "@server/core/logger/utils";
import { beginTaskDownload, upsertTaskUpstreamResponse } from "@server/crud/task";
import type { Prisma } from "@server/core/database/generated/client";

import {
  enforceCaptureBodyByteLimit,
  isSensitiveCaptureKey,
  truncateCaptureString,
  UPSTREAM_CAPTURE_DATA_URL,
  UPSTREAM_CAPTURE_REDACTED,
} from "./upstream-capture";

export type UpstreamResponseKind = "submit" | "poll";

/** 非 JSON 响应正文包装键；读取侧与展示侧按普通 JSON 展示 */
const UPSTREAM_RESPONSE_RAW_KEY = "raw";

function sanitizeResponseValue(value: unknown, key: string | null): unknown {
  if (key !== null && isSensitiveCaptureKey(key)) {
    return UPSTREAM_CAPTURE_REDACTED;
  }
  if (typeof value === "string") {
    if (/^data:/i.test(value)) return UPSTREAM_CAPTURE_DATA_URL;
    return truncateCaptureString(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeResponseValue(item, key));
  }
  if (isRecord(value)) {
    const result: Record<string, unknown> = {};
    for (const [childKey, childValue] of Object.entries(value)) {
      Object.defineProperty(result, childKey, {
        value: sanitizeResponseValue(childValue, childKey),
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
    return result;
  }
  return value;
}

/**
 * 响应正文脱敏与截断：敏感键替换为 `[redacted]`、data URL 替换为占位、
 * 单字符串 4096 字符 / 整条 64 KiB 上限；http(s) 结果链接原样保留（不做 URL 脱敏）。
 */
export function sanitizeUpstreamResponseBody(value: unknown): Prisma.InputJsonValue | null {
  const sanitized = sanitizeResponseValue(value, null);
  const bounded = enforceCaptureBodyByteLimit(sanitized, "response body exceeds capture limit");
  return (bounded === undefined ? null : bounded) as Prisma.InputJsonValue | null;
}

/** 原始响应文本 → 待脱敏 JSON 值：合法 JSON 直接解析，否则包装为 `{ raw }`。 */
export function parseRawResponseText(rawText: string): unknown {
  try {
    return JSON.parse(rawText) as unknown;
  } catch {
    return { [UPSTREAM_RESPONSE_RAW_KEY]: rawText };
  }
}

/** 从解析出的候选 URL 中提取 http(s) 结果链接（排除 data URL，首现顺序去重）。 */
export function extractHttpResultUrls(urls: readonly string[]): string[] {
  const result: string[] = [];
  for (const url of urls) {
    if (!/^https?:\/\//i.test(url)) continue;
    if (!result.includes(url)) result.push(url);
  }
  return result;
}

export interface RecordTaskUpstreamResponseInput {
  taskId: string;
  kind: UpstreamResponseKind;
  attemptIndex: number;
  statusCode: number;
  /** 已解析的响应 JSON 值（非 JSON 正文用 parseRawResponseText 包装） */
  body: unknown;
}

/**
 * best-effort 写入一条上游响应记录；脱敏 / 截断 / 写库异常只记 warn，不向上抛出。
 * 返回是否写入成功（测试与调用方诊断用）。
 */
export async function recordTaskUpstreamResponse(
  input: RecordTaskUpstreamResponseInput,
): Promise<boolean> {
  try {
    const sanitized = sanitizeUpstreamResponseBody(input.body);
    await upsertTaskUpstreamResponse({
      taskId: input.taskId,
      kind: input.kind,
      attemptIndex: input.attemptIndex,
      statusCode: input.statusCode,
      body: sanitized,
    });
    return true;
  } catch (err: unknown) {
    logEvent("upstream_response", {
      level: "warn",
      stage: "capture_failed",
      taskId: input.taskId,
      kind: input.kind,
      attemptIndex: input.attemptIndex,
      error: errText(err),
    });
    return false;
  }
}

/**
 * best-effort 进入结果下载阶段（规则 2/5）：保存 http(s) 上游结果链接并置仅下载阶段标记。
 * 无 http(s) 链接时仍置标记（仅下载阶段事实）；写入失败只记 warn，不阻断下载 / 终态流程。
 */
export async function beginTaskDownloadBestEffort(
  taskId: string,
  startedAt: Date | null,
  urls: readonly string[],
): Promise<void> {
  const httpUrls = extractHttpResultUrls(urls);
  try {
    await beginTaskDownload(taskId, startedAt, httpUrls);
  } catch (err: unknown) {
    logEvent("upstream_response", {
      level: "warn",
      stage: "download_begin_failed",
      taskId,
      error: errText(err),
    });
  }
}

/** 执行快照当前尝试序号（与上游请求记录的 attemptIndex 口径一致） */
export function currentAttemptIndexFromSnapshot(snapshot: {
  attempts?: Array<{ index?: number }>;
}): number {
  const attempts = snapshot.attempts ?? [];
  const last = attempts[attempts.length - 1];
  return typeof last?.index === "number" ? last.index : 0;
}
