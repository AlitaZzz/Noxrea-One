/**
 * 适配器公共类型与归一化片段（specs/platform/inspiration-hub.md 规则 2）。
 * 适配器只做纯解析 / 归一化，不访问数据库、不下载封面。
 */
import {
  INSPIRATION_DEFAULT_CATEGORY,
  INSPIRATION_DEFAULT_CATEGORY_MAX_LENGTH,
  INSPIRATION_CREDIT_MAX_LENGTH,
  INSPIRATION_LICENSE_MAX_LENGTH,
  INSPIRATION_SYNC_MAX_ENTRIES,
  isSafeHttpUrl,
  type InspirationNormalizedEntry,
  type InspirationSourceConfig,
  type InspirationSourceKind,
  type InspirationSourceDefaults,
} from "@leosa/shared/inspirations";
import { truncateUtf16 } from "@leosa/shared/text";

import { htmlToPlainTextInline } from "../text";

export interface AdapterFetchDeps {
  /** 拉取 JSON 并解析（非法 JSON 抛 invalid_payload） */
  fetchJson(url: string): Promise<unknown>;
  /** 拉取 XML 文本（编码已按响应头 / 声明解码） */
  fetchXml(url: string): Promise<string>;
  /** 拉取 HTML 文本（不执行脚本，只做文本解析） */
  fetchHtml(url: string): Promise<string>;
  /** 拉取纯文本 / Markdown 文本 */
  fetchText(url: string): Promise<string>;
}

export interface AdapterContext {
  kind: InspirationSourceKind;
  sourceName: string;
  config: InspirationSourceConfig;
  defaults: InspirationSourceDefaults;
  deps: AdapterFetchDeps;
}

export interface AdapterResult {
  /** 上游原始条目数 */
  total: number;
  /** 通过归一化的有效条目数（截断前） */
  accepted: number;
  /** 跳过数（缺字段 / 重复 / 超出单次上限） */
  skipped: number;
  truncated: boolean;
  /** 按上游顺序截断至单次上限的有效归一化条目 */
  entries: InspirationNormalizedEntry[];
}

/** 仅保留安全的 http / https 无凭据地址，其余返回 null */
export function safeHttpUrlOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return isSafeHttpUrl(trimmed) ? trimmed : null;
}

export function cleanInlineText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  return truncateUtf16(htmlToPlainTextInline(value), maxLength).trim();
}

export function resolveCategory(raw: unknown, defaultsCategory: string): string {
  const fromRaw = cleanInlineText(raw, INSPIRATION_DEFAULT_CATEGORY_MAX_LENGTH);
  if (fromRaw) return fromRaw;
  const fromDefaults = cleanInlineText(defaultsCategory, INSPIRATION_DEFAULT_CATEGORY_MAX_LENGTH);
  return fromDefaults || INSPIRATION_DEFAULT_CATEGORY;
}

export function resolveCredit(raw: unknown, defaultsCredit: string): string | null {
  const fromRaw = cleanInlineText(raw, INSPIRATION_CREDIT_MAX_LENGTH);
  if (fromRaw) return fromRaw;
  const fromDefaults = cleanInlineText(defaultsCredit, INSPIRATION_CREDIT_MAX_LENGTH);
  return fromDefaults || null;
}

export function resolveLicense(defaultsLicense: string): string | null {
  const cleaned = cleanInlineText(defaultsLicense, INSPIRATION_LICENSE_MAX_LENGTH);
  return cleaned || null;
}

/** 按上游顺序截断至单次有效条目上限；skipped = total - 保留数 */
export function finalizeEntries(
  total: number,
  validUniqueEntries: InspirationNormalizedEntry[],
): AdapterResult {
  const truncated = validUniqueEntries.length > INSPIRATION_SYNC_MAX_ENTRIES;
  const entries = truncated
    ? validUniqueEntries.slice(0, INSPIRATION_SYNC_MAX_ENTRIES)
    : validUniqueEntries;
  return {
    total,
    accepted: validUniqueEntries.length,
    skipped: Math.max(0, total - entries.length),
    truncated,
    entries,
  };
}

export function asArray<T>(value: T | T[] | null | undefined): T[] {
  if (value === null || value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
