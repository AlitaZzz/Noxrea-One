/**
 * 上游请求 / 响应记录共用的脱敏与截断原语
 * （specs/platform/admin-task-upstream-request.md 规则 4、
 * specs/platform/generation-download-recovery.md 规则 1）。
 */
import { isRecord } from "@leosa/shared/object";

const UPSTREAM_CAPTURE_MAX_STRING_CHARS = 4096;
const UPSTREAM_CAPTURE_MAX_BODY_BYTES = 64 * 1024;
export const UPSTREAM_CAPTURE_DATA_URL = "[data-url omitted]";
export const UPSTREAM_CAPTURE_REDACTED = "[redacted]";

const SENSITIVE_KEYS = new Set([
  "authorization",
  "proxy_authorization",
  "cookie",
  "set_cookie",
  "token",
  "secret",
  "password",
  "passwd",
  "api_key",
  "apikey",
  "x_api_key",
  "client_secret",
  "access_token",
  "refresh_token",
  "id_token",
  "auth_token",
  "credential",
  "credentials",
  "session",
]);

const SENSITIVE_KEY_SUFFIXES = [
  "_api_key",
  "_secret",
  "_password",
  "_access_token",
  "_refresh_token",
  "_id_token",
  "_auth_token",
  "_credential",
  "_credentials",
];

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/-/g, "_");
}

export function isSensitiveCaptureKey(key: string): boolean {
  const normalized = normalizeKey(key);
  if (SENSITIVE_KEYS.has(normalized)) return true;
  return SENSITIVE_KEY_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

export function truncateCaptureString(value: string): string {
  const chars = Array.from(value);
  if (chars.length <= UPSTREAM_CAPTURE_MAX_STRING_CHARS) return value;
  const omitted = chars.length - UPSTREAM_CAPTURE_MAX_STRING_CHARS;
  return `${chars.slice(0, UPSTREAM_CAPTURE_MAX_STRING_CHARS).join("")}…[truncated, ${omitted} chars omitted]`;
}

interface StringSlot {
  get: () => string;
  set: (value: string) => void;
}

function collectStringSlots(value: unknown, slots: StringSlot[]): void {
  if (typeof value === "string") return;
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      if (typeof item === "string") {
        slots.push({
          get: () => value[index] as string,
          set: (next) => { value[index] = next; },
        });
      } else {
        collectStringSlots(item, slots);
      }
    });
    return;
  }
  if (isRecord(value)) {
    for (const key of Object.keys(value)) {
      const child = value[key];
      if (typeof child === "string") {
        slots.push({ get: () => value[key] as string, set: (next) => { value[key] = next; } });
      } else {
        collectStringSlots(child, slots);
      }
    }
  }
}

function serializedBodyBytes(body: unknown): number {
  const serialized = JSON.stringify(body);
  return Buffer.byteLength(serialized ?? "null", "utf8");
}

/**
 * 序列化超过 64 KiB 时反复缩短最长字符串；字符串已无法继续缩短仍超限则
 * 整体替换为固定截断标记，保证单条记录有界且结构合法。
 */
export function enforceCaptureBodyByteLimit(body: unknown, marker: string): unknown {
  if (serializedBodyBytes(body) <= UPSTREAM_CAPTURE_MAX_BODY_BYTES) return body;
  if (!Array.isArray(body) && !isRecord(body)) {
    return { __truncated__: marker };
  }
  const slots: StringSlot[] = [];
  collectStringSlots(body, slots);
  let guard = 0;
  while (serializedBodyBytes(body) > UPSTREAM_CAPTURE_MAX_BODY_BYTES) {
    guard += 1;
    if (guard > 64 || slots.length === 0) {
      return { __truncated__: marker };
    }
    const entries = slots.map((slot) => ({ slot, chars: Array.from(slot.get()) }));
    const maxLength = entries.reduce((max, entry) => Math.max(max, entry.chars.length), 0);
    if (maxLength === 0) {
      return { __truncated__: marker };
    }
    const nextLength = Math.floor(maxLength / 2);
    for (const entry of entries) {
      if (entry.chars.length === maxLength) {
        entry.slot.set(entry.chars.slice(0, nextLength).join(""));
      }
    }
  }
  return body;
}
