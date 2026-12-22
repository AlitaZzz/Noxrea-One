/**
 * 灵感域数据库 JSON 列（config / defaults / last_error / tags）的解析与序列化。
 * 解析一律容错：损坏或缺失字段回退默认值，不抛错阻塞前台读取。
 */
import {
  INSPIRATION_DEFAULT_TAGS_MAX_COUNT,
  emptyInspirationSourceDefaults,
  isInspirationMode,
  normalizeInspirationSourceConfig,
  normalizeInspirationSourceDefaults,
  normalizeInspirationTags,
  type InspirationSourceConfig,
  type InspirationSourceDefaults,
  type InspirationSourceErrorSummary,
  type InspirationSourceKind,
} from "@leosa/shared/inspirations";

function safeJsonParse(raw: string | null | undefined): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseSourceConfig(
  raw: string | null | undefined,
  kind?: InspirationSourceKind,
): InspirationSourceConfig {
  const value = safeJsonParse(raw);
  const obj = isRecord(value) ? value : {};
  const config: InspirationSourceConfig = {
    ...(typeof obj.casesUrl === "string" ? { casesUrl: obj.casesUrl } : {}),
    ...(typeof obj.taxonomyUrl === "string" ? { taxonomyUrl: obj.taxonomyUrl } : {}),
    ...(typeof obj.feedUrl === "string" ? { feedUrl: obj.feedUrl } : {}),
    ...(typeof obj.pageUrl === "string" ? { pageUrl: obj.pageUrl } : {}),
    ...(Array.isArray(obj.readmeUrls)
      ? { readmeUrls: obj.readmeUrls.filter((item): item is string => typeof item === "string") }
      : {}),
  };
  if (kind) return normalizeInspirationSourceConfig(kind, config);
  return config;
}

export function serializeSourceConfig(config: InspirationSourceConfig): string {
  return JSON.stringify(config);
}

export function parseSourceDefaults(raw: string | null | undefined): InspirationSourceDefaults {
  const value = safeJsonParse(raw);
  if (!isRecord(value)) return emptyInspirationSourceDefaults();
  const mode = typeof value.mode === "string" && isInspirationMode(value.mode) ? value.mode : "image";
  return normalizeInspirationSourceDefaults({
    mode,
    category: typeof value.category === "string" ? value.category : "",
    tags: Array.isArray(value.tags)
      ? normalizeInspirationTags(value.tags, INSPIRATION_DEFAULT_TAGS_MAX_COUNT)
      : [],
    credit: typeof value.credit === "string" ? value.credit : "",
    license: typeof value.license === "string" ? value.license : "",
  });
}

export function serializeSourceDefaults(defaults: InspirationSourceDefaults): string {
  return JSON.stringify(defaults);
}

export function parseLastError(raw: string | null | undefined): InspirationSourceErrorSummary | null {
  const value = safeJsonParse(raw);
  if (!isRecord(value)) return null;
  if (typeof value.code !== "string" || typeof value.message !== "string" || typeof value.at !== "string") {
    return null;
  }
  return { code: value.code, message: value.message, at: value.at };
}

export function parseEntryTags(raw: string | null | undefined): string[] {
  const value = safeJsonParse(raw);
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}
