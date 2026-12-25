/**
 * 生成任务上游请求记录的脱敏与截断（specs/platform/admin-task-upstream-request.md 规则 4）。
 *
 * 在提交闸门事务前对最终出站请求做纯函数转换：存储 key 的解析结果替换为占位符、
 * data URL 省略、敏感字段与 URL 凭据脱敏、超长字符串与请求体截断。任何异常都降级为
 * 不含请求内容与凭据的安全占位记录，不阻断提交。
 */
import { isRecord } from "@leosa/shared/object";
import { isStorageKey } from "@leosa/shared/url";

import type { Prisma } from "@server/core/database/generated/client";

import type { SnapshotRefDelivery } from "./snapshot";
import {
  enforceCaptureBodyByteLimit,
  isSensitiveCaptureKey,
  truncateCaptureString,
  UPSTREAM_CAPTURE_DATA_URL,
  UPSTREAM_CAPTURE_REDACTED,
} from "./upstream-capture";

const UPSTREAM_REQUEST_INVALID_URL = "[invalid-url omitted]";

export interface TaskUpstreamRequestRefs {
  images: readonly string[];
  videos: readonly string[];
  audios: readonly string[];
}

export interface TaskUpstreamRequestCaptureInput {
  attemptIndex: number;
  method: string;
  url: string;
  body: unknown;
  /** 任务原始参考列表（存储 key / 外链 / data URL） */
  taskRefs: TaskUpstreamRequestRefs;
  /** 本次线路按 refDelivery 解析后的参考列表（与 taskRefs 同序等长） */
  resolvedRefs: TaskUpstreamRequestRefs;
  refDelivery: SnapshotRefDelivery;
  /** multipart 文件 Part 的脱敏描述（按 Part 顺序与 file Part 一一对应） */
  multipartFileParts?: Array<{ name: string; filename: string; contentType: string; source: string }>;
  onCaptureError?: (error: unknown) => void;
}

export interface CapturedUpstreamRequestRecord {
  attemptIndex: number;
  method: string;
  url: string;
  body: Prisma.InputJsonValue | null;
}

const SENSITIVE_QUERY_KEYS = new Set(["key", "signature", "sig"]);

const SENSITIVE_QUERY_KEY_SUFFIXES = ["_signature", "_sig", "_token"];

function isSensitiveQueryKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/-/g, "_");
  return isSensitiveCaptureKey(key)
    || SENSITIVE_QUERY_KEYS.has(normalized)
    || SENSITIVE_QUERY_KEY_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

/** 仅替换敏感查询参数值，保留原始 query 编码与普通参数顺序 */
function redactQueryPreservingEncoding(search: string): string {
  const raw = search.startsWith("?") ? search.slice(1) : search;
  if (!raw) return "";
  return raw.split("&").map((segment) => {
    if (!segment) return segment;
    const eq = segment.indexOf("=");
    const rawKey = eq >= 0 ? segment.slice(0, eq) : segment;
    let decodedKey: string;
    try {
      decodedKey = decodeURIComponent(rawKey.replace(/\+/g, " "));
    } catch {
      decodedKey = rawKey;
    }
    if (!isSensitiveQueryKey(decodedKey)) return segment;
    return `${rawKey}=${encodeURIComponent(UPSTREAM_CAPTURE_REDACTED)}`;
  }).join("&");
}

/** 脱敏单个 URL；不可解析返回固定占位。 */
function sanitizeUpstreamRequestUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return UPSTREAM_REQUEST_INVALID_URL;
  }
  if (parsed.username || parsed.password) {
    parsed.username = "";
    parsed.password = "";
  }
  if (parsed.search) {
    const redacted = redactQueryPreservingEncoding(parsed.search);
    parsed.search = redacted ? `?${redacted}` : "";
  }
  return parsed.toString();
}

interface StorageRefPlaceholder {
  resolved: string;
  placeholder: string;
}

function collectStorageRefPlaceholders(input: TaskUpstreamRequestCaptureInput): StorageRefPlaceholder[] {
  const groups: Array<{
    kind: "image" | "video" | "audio";
    raw: readonly string[];
    resolved: readonly string[];
    delivery: "url" | "base64";
  }> = [
    { kind: "image", raw: input.taskRefs.images, resolved: input.resolvedRefs.images, delivery: input.refDelivery.image },
    { kind: "video", raw: input.taskRefs.videos, resolved: input.resolvedRefs.videos, delivery: input.refDelivery.video },
    { kind: "audio", raw: input.taskRefs.audios, resolved: input.resolvedRefs.audios, delivery: input.refDelivery.audio },
  ];
  const placeholders: StorageRefPlaceholder[] = [];
  const seenResolved = new Set<string>();
  for (const group of groups) {
    const count = Math.min(group.raw.length, group.resolved.length);
    for (let index = 0; index < count; index += 1) {
      const raw = group.raw[index];
      const resolved = group.resolved[index];
      if (!isStorageKey(raw) || typeof resolved !== "string" || resolved.length === 0) continue;
      // 同一解析结果重复出现时统一使用首次编号，保证精确替换与子串替换结果一致
      if (seenResolved.has(resolved)) continue;
      seenResolved.add(resolved);
      const omitted =
        group.delivery === "url" ? "signed-url omitted" : "base64 omitted";
      placeholders.push({
        resolved,
        placeholder: `[storage-ref ${group.kind} #${index + 1}: ${omitted}]`,
      });
    }
  }
  // 长值优先，避免较短的解析结果先替换长值的前缀片段
  return placeholders.sort((a, b) => b.resolved.length - a.resolved.length);
}

interface SanitizeContext {
  placeholders: StorageRefPlaceholder[];
  placeholderByResolved: Map<string, string>;
}

function sanitizeString(value: string, context: SanitizeContext): string {
  const exact = context.placeholderByResolved.get(value);
  if (exact) return exact;
  if (/^data:/i.test(value)) return UPSTREAM_CAPTURE_DATA_URL;
  let sanitized = value;
  for (const { resolved, placeholder } of context.placeholders) {
    if (sanitized.includes(resolved)) {
      sanitized = sanitized.split(resolved).join(placeholder);
    }
  }
  if (/^https?:\/\//i.test(sanitized)) {
    sanitized = sanitizeUpstreamRequestUrl(sanitized);
  }
  return truncateCaptureString(sanitized);
}

function sanitizeValue(value: unknown, key: string | null, context: SanitizeContext): unknown {
  if (key !== null && isSensitiveCaptureKey(key)) {
    return UPSTREAM_CAPTURE_REDACTED;
  }
  if (typeof value === "string") return sanitizeString(value, context);
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, key, context));
  }
  if (isRecord(value)) {
    const result: Record<string, unknown> = {};
    for (const [childKey, childValue] of Object.entries(value)) {
      const sanitized = sanitizeValue(childValue, childKey, context);
      if (sanitized !== undefined) {
        Object.defineProperty(result, childKey, {
          value: sanitized,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      }
    }
    return result;
  }
  return value;
}

export interface UpstreamRequestFallbackInput {
  attemptIndex: number;
  method: string;
  url: string;
}

/** 构造不含请求内容与凭据的安全占位记录（URL 仍按规则脱敏，不可解析则省略）。 */
export function buildFallbackUpstreamRequestRecord(
  input: UpstreamRequestFallbackInput,
): CapturedUpstreamRequestRecord {
  let url = UPSTREAM_REQUEST_INVALID_URL;
  try {
    url = sanitizeUpstreamRequestUrl(input.url);
  } catch {
    url = UPSTREAM_REQUEST_INVALID_URL;
  }
  return {
    attemptIndex: input.attemptIndex,
    method: input.method,
    url,
    body: { __capture_failed__: true },
  };
}

/** multipart 请求体脱敏：文本 Part 沿用既有字符串 / 敏感键 / 截断规则，文件 Part 仅记录元数据与脱敏来源 */
function sanitizeMultipartBody(
  parts: unknown,
  fileParts: Array<{ name: string; filename: string; contentType: string; source: string }>,
  context: SanitizeContext,
): unknown {
  if (!Array.isArray(parts)) return { parts: [] };
  let fileIndex = 0;
  const out: Array<Record<string, unknown>> = [];
  for (const part of parts) {
    if (!isRecord(part)) continue;
    const name = typeof part.name === "string" ? sanitizeString(truncateCaptureString(part.name), context) : "";
    if (part.type === "file") {
      const meta = fileParts[fileIndex];
      fileIndex += 1;
      if (!meta) continue;
      out.push({
        name: isSensitiveCaptureKey(typeof part.name === "string" ? part.name : "") ? UPSTREAM_CAPTURE_REDACTED : name,
        type: "file",
        filename: truncateCaptureString(meta.filename),
        contentType: truncateCaptureString(meta.contentType),
        source: sanitizeString(meta.source, context),
      });
    } else if (part.type === "text") {
      const value = part.value === undefined || part.value === null
        ? ""
        : sanitizeValue(String(part.value), typeof part.name === "string" ? part.name : null, context);
      out.push({
        name: isSensitiveCaptureKey(typeof part.name === "string" ? part.name : "") ? UPSTREAM_CAPTURE_REDACTED : name,
        type: "text",
        value,
      });
    }
  }
  return { parts: out };
}

/**
 * 构造写入 `generation_task_upstream_requests` 的脱敏记录。
 * 纯函数且不抛错：任何异常（含回调失败）都回退为安全占位记录。
 */
export function buildTaskUpstreamRequestRecord(
  input: TaskUpstreamRequestCaptureInput,
): CapturedUpstreamRequestRecord {
  try {
    const placeholders = collectStorageRefPlaceholders(input);
    const context: SanitizeContext = {
      placeholders,
      placeholderByResolved: new Map(placeholders.map((item) => [item.resolved, item.placeholder])),
    };
    const sanitizedBody = input.multipartFileParts
      ? sanitizeMultipartBody(input.body, input.multipartFileParts, context)
      : sanitizeValue(input.body, null, context);
    return {
      attemptIndex: input.attemptIndex,
      method: input.method,
      url: sanitizeUpstreamRequestUrl(input.url),
      body: enforceCaptureBodyByteLimit(
        sanitizedBody,
        "request body exceeds capture limit",
      ) as Prisma.InputJsonValue | null,
    };
  } catch (error) {
    try {
      input.onCaptureError?.(error);
    } catch {
      // 错误回调自身失败不得影响占位记录返回
    }
    return buildFallbackUpstreamRequestRecord(input);
  }
}
