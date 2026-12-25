/**
 * 灵感订阅来源与灵感大厅前后端共享契约（specs/platform/inspiration-hub.md）。
 * 只包含值契约与纯函数，不依赖任何运行环境。
 */

// ── 枚举与白名单 ──

export const INSPIRATION_SOURCE_KINDS = [
  "seedance_cases",
  "json_feed",
  "rss_atom",
  "haohaoxue_prompts",
  "youmind_readmes",
] as const;
export type InspirationSourceKind = (typeof INSPIRATION_SOURCE_KINDS)[number];
export function isInspirationSourceKind(value: string): value is InspirationSourceKind {
  return (INSPIRATION_SOURCE_KINDS as readonly string[]).includes(value);
}

export const INSPIRATION_MODES = ["image", "video", "text"] as const;
export type InspirationMode = (typeof INSPIRATION_MODES)[number];
export function isInspirationMode(value: string): value is InspirationMode {
  return (INSPIRATION_MODES as readonly string[]).includes(value);
}

export const INSPIRATION_INTERVAL_MINUTES = [60, 360, 720, 1440] as const;
export type InspirationIntervalMinutes = (typeof INSPIRATION_INTERVAL_MINUTES)[number];
export const INSPIRATION_DEFAULT_INTERVAL_MINUTES: InspirationIntervalMinutes = 360;
export function isInspirationIntervalMinutes(value: number): value is InspirationIntervalMinutes {
  return (INSPIRATION_INTERVAL_MINUTES as readonly number[]).includes(value);
}

export const INSPIRATION_COVER_STATUSES = ["none", "pending", "ready", "failed"] as const;
export type InspirationCoverStatus = (typeof INSPIRATION_COVER_STATUSES)[number];
export function isInspirationCoverStatus(value: string): value is InspirationCoverStatus {
  return (INSPIRATION_COVER_STATUSES as readonly string[]).includes(value);
}

export const INSPIRATION_RUN_TRIGGERS = ["schedule", "manual", "create"] as const;
export type InspirationRunTrigger = (typeof INSPIRATION_RUN_TRIGGERS)[number];
export function isInspirationRunTrigger(value: string): value is InspirationRunTrigger {
  return (INSPIRATION_RUN_TRIGGERS as readonly string[]).includes(value);
}

export const INSPIRATION_RUN_STATUSES = ["queued", "running", "success", "failed", "skipped"] as const;
export type InspirationRunStatus = (typeof INSPIRATION_RUN_STATUSES)[number];
export function isInspirationRunStatus(value: string): value is InspirationRunStatus {
  return (INSPIRATION_RUN_STATUSES as readonly string[]).includes(value);
}

// ── 标识前缀、存储前缀与默认值 ──

export const INSPIRATION_SOURCE_ID_PREFIX = "src_";
export const INSPIRATION_ENTRY_ID_PREFIX = "ent_";
export const INSPIRATION_RUN_ID_PREFIX = "run_";
/** 封面对象独立前缀：不与用户文件 key、现有 GC 清扫前缀重叠 */
export const INSPIRATION_COVER_PREFIX = "inspirations/covers/";
export const INSPIRATION_DEFAULT_CATEGORY = "未分类";
/** 来源停用导致运行被跳过时的错误码 */
export const INSPIRATION_SOURCE_DISABLED_CODE = "source_disabled";

// ── 输入与内容上限 ──

export const INSPIRATION_NAME_MAX_LENGTH = 60;
export const INSPIRATION_URL_MAX_LENGTH = 2048;
export const INSPIRATION_README_URLS_MAX_COUNT = 5;
export const INSPIRATION_DEFAULT_CATEGORY_MAX_LENGTH = 40;
export const INSPIRATION_CREDIT_MAX_LENGTH = 120;
export const INSPIRATION_LICENSE_MAX_LENGTH = 120;
export const INSPIRATION_DEFAULT_TAGS_MAX_COUNT = 20;
export const INSPIRATION_TAG_MAX_LENGTH = 32;
export const INSPIRATION_ENTRY_TAGS_MAX_COUNT = 6;

export const INSPIRATION_ENTRY_TITLE_MAX_LENGTH = 200;
export const INSPIRATION_ENTRY_DESCRIPTION_MAX_LENGTH = 1000;
export const INSPIRATION_ENTRY_PROMPT_MAX_LENGTH = 20000;

export const INSPIRATION_SEARCH_MAX_LENGTH = 100;
export const INSPIRATION_PAGE_SIZE_DEFAULT = 20;
export const INSPIRATION_PAGE_SIZE_MAX = 100;
export const INSPIRATION_PAGE_MAX = 1_000_000;

export const INSPIRATION_SYNC_MAX_ENTRIES = 500;
export const INSPIRATION_FEED_MAX_BYTES = 10 * 1024 * 1024;
export const INSPIRATION_COVER_MAX_BYTES = 8 * 1024 * 1024;
export const INSPIRATION_COVER_MAX_PIXELS = 32_000_000;
export const INSPIRATION_COVER_WIDTH = 640;
export const INSPIRATION_COVER_WEBP_QUALITY = 80;
export const INSPIRATION_COVER_MAX_ATTEMPTS = 3;
export const INSPIRATION_TEST_FETCH_PREVIEW_COUNT = 3;

// ── 来源配置与默认值 ──

export interface InspirationSourceConfig {
  casesUrl?: string;
  taxonomyUrl?: string;
  feedUrl?: string;
  pageUrl?: string;
  readmeUrls?: string[];
}

export interface InspirationSourceDefaults {
  mode: InspirationMode;
  category: string;
  tags: string[];
  credit: string;
  license: string;
}

export function emptyInspirationSourceDefaults(): InspirationSourceDefaults {
  return { mode: "image", category: "", tags: [], credit: "", license: "" };
}

export interface InspirationSourceWriteInput {
  name: string;
  kind: InspirationSourceKind;
  config: InspirationSourceConfig;
  enabled: boolean;
  intervalMinutes: number;
  defaults: InspirationSourceDefaults;
}

/** 是否 http / https 绝对地址且不含用户名密码 */
export function isSafeHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    if (url.username !== "" || url.password !== "") return false;
    return url.hostname.length > 0;
  } catch {
    return false;
  }
}

export function isSafeInspirationSourceUrl(value: string | null | undefined): value is string {
  return typeof value === "string" && value.length > 0 && isSafeHttpUrl(value);
}

/** 标签归一：去首尾空白、折叠空白、去空、大小写不敏感去重、按码元截断与数量截断 */
export function normalizeInspirationTags(
  raw: unknown,
  maxCount: number,
  maxLength: number = INSPIRATION_TAG_MAX_LENGTH,
): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of raw) {
    if (typeof value !== "string") continue;
    const cleaned = value.replace(/\s+/g, " ").trim();
    if (!cleaned) continue;
    const truncated = cleaned.length > maxLength ? cleaned.slice(0, maxLength).trimEnd() : cleaned;
    if (!truncated) continue;
    const key = truncated.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(truncated);
    if (result.length >= maxCount) break;
  }
  return result;
}

export interface InspirationValidationIssue {
  /** 字段路径（与表单字段一一对应，如 name / config.casesUrl / defaults.tags） */
  field: string;
  /** 字段级错误码（前端按此查 i18n） */
  code: string;
  params?: Record<string, string | number>;
}

/** 表单 / 服务层共用的来源输入校验；空数组表示通过 */
export function validateInspirationSourceInput(
  input: InspirationSourceWriteInput,
): InspirationValidationIssue[] {
  const issues: InspirationValidationIssue[] = [];
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) {
    issues.push({ field: "name", code: "name_required" });
  } else if (name.length > INSPIRATION_NAME_MAX_LENGTH) {
    issues.push({ field: "name", code: "name_too_long", params: { max: INSPIRATION_NAME_MAX_LENGTH } });
  }

  if (!isInspirationSourceKind(input.kind)) {
    issues.push({ field: "kind", code: "kind_invalid" });
    return issues;
  }

  const config = input.config ?? {};

  const validateUrl = (field: string, raw: unknown): void => {
    const value = typeof raw === "string" ? raw.trim() : "";
    const shortName = field.slice("config.".length);
    if (!value) {
      issues.push({ field, code: `${shortName}_required` });
      return;
    }
    if (value.length > INSPIRATION_URL_MAX_LENGTH) {
      issues.push({
        field,
        code: "url_too_long",
        params: { max: INSPIRATION_URL_MAX_LENGTH },
      });
    } else if (!isSafeHttpUrl(value)) {
      issues.push({ field, code: "url_invalid" });
    }
  };

  if (input.kind === "seedance_cases") {
    validateUrl("config.casesUrl", config.casesUrl);
    validateUrl("config.taxonomyUrl", config.taxonomyUrl);
  } else if (input.kind === "haohaoxue_prompts") {
    validateUrl("config.pageUrl", config.pageUrl);
  } else if (input.kind === "youmind_readmes") {
    const rawReadmeUrls: unknown = config.readmeUrls;
    if (rawReadmeUrls !== undefined && !Array.isArray(rawReadmeUrls)) {
      issues.push({ field: "config.readmeUrls", code: "readmeUrls_invalid" });
    } else if (
      Array.isArray(rawReadmeUrls) &&
      rawReadmeUrls.some((item) => typeof item !== "string")
    ) {
      issues.push({ field: "config.readmeUrls", code: "readmeUrls_invalid" });
    } else {
      const readmeUrls = Array.from(
        new Set(
          (Array.isArray(rawReadmeUrls) ? rawReadmeUrls : [])
            .filter((item): item is string => typeof item === "string")
            .map((item) => item.trim())
            .filter((item) => item.length > 0),
        ),
      );
      if (readmeUrls.length === 0) {
        issues.push({ field: "config.readmeUrls", code: "readmeUrls_required" });
      } else {
        if (readmeUrls.length > INSPIRATION_README_URLS_MAX_COUNT) {
          issues.push({
            field: "config.readmeUrls",
            code: "readmeUrls_too_many",
            params: { max: INSPIRATION_README_URLS_MAX_COUNT },
          });
        }
        for (const url of readmeUrls) {
          if (url.length > INSPIRATION_URL_MAX_LENGTH) {
            issues.push({
              field: "config.readmeUrls",
              code: "url_too_long",
              params: { max: INSPIRATION_URL_MAX_LENGTH },
            });
          } else if (!isSafeHttpUrl(url)) {
            issues.push({ field: "config.readmeUrls", code: "url_invalid" });
          }
        }
      }
    }
  } else {
    validateUrl("config.feedUrl", config.feedUrl);
  }

  if (!isInspirationIntervalMinutes(input.intervalMinutes)) {
    issues.push({ field: "intervalMinutes", code: "interval_invalid" });
  }

  const defaults = input.defaults;
  if (!defaults || !isInspirationMode(defaults.mode)) {
    issues.push({ field: "defaults.mode", code: "default_mode_invalid" });
  }
  const category = typeof defaults?.category === "string" ? defaults.category.trim() : "";
  if (category.length > INSPIRATION_DEFAULT_CATEGORY_MAX_LENGTH) {
    issues.push({
      field: "defaults.category",
      code: "default_category_too_long",
      params: { max: INSPIRATION_DEFAULT_CATEGORY_MAX_LENGTH },
    });
  }
  const rawTags = defaults?.tags;
  if (rawTags !== undefined && !Array.isArray(rawTags)) {
    issues.push({ field: "defaults.tags", code: "default_tags_invalid" });
  } else {
    // 与 normalizeInspirationTags 同口径：折叠空白后按小写去重，再校验数量与长度
    const tags = (rawTags ?? [])
      .filter((tag): tag is string => typeof tag === "string")
      .map((tag) => tag.replace(/\s+/g, " ").trim())
      .filter((tag) => tag.length > 0);
    const uniqueTags = Array.from(
      new Map(tags.map((tag) => [tag.toLowerCase(), tag])).values(),
    );
    if (uniqueTags.length > INSPIRATION_DEFAULT_TAGS_MAX_COUNT) {
      issues.push({
        field: "defaults.tags",
        code: "default_tags_too_many",
        params: { max: INSPIRATION_DEFAULT_TAGS_MAX_COUNT },
      });
    }
    if (uniqueTags.some((tag) => tag.length > INSPIRATION_TAG_MAX_LENGTH)) {
      issues.push({
        field: "defaults.tags",
        code: "default_tag_too_long",
        params: { max: INSPIRATION_TAG_MAX_LENGTH },
      });
    }
  }
  const credit = typeof defaults?.credit === "string" ? defaults.credit.trim() : "";
  if (credit.length > INSPIRATION_CREDIT_MAX_LENGTH) {
    issues.push({
      field: "defaults.credit",
      code: "default_credit_too_long",
      params: { max: INSPIRATION_CREDIT_MAX_LENGTH },
    });
  }
  const license = typeof defaults?.license === "string" ? defaults.license.trim() : "";
  if (license.length > INSPIRATION_LICENSE_MAX_LENGTH) {
    issues.push({
      field: "defaults.license",
      code: "default_license_too_long",
      params: { max: INSPIRATION_LICENSE_MAX_LENGTH },
    });
  }
  return issues;
}

/** 规范化保存值：仅保留当前类型所需地址并去除首尾空白 */
export function normalizeInspirationSourceConfig(
  kind: InspirationSourceKind,
  config: InspirationSourceConfig,
): InspirationSourceConfig {
  if (kind === "seedance_cases") {
    return {
      casesUrl: String(config.casesUrl ?? "").trim(),
      taxonomyUrl: String(config.taxonomyUrl ?? "").trim(),
    };
  }
  if (kind === "haohaoxue_prompts") {
    return { pageUrl: String(config.pageUrl ?? "").trim() };
  }
  if (kind === "youmind_readmes") {
    const seen = new Set<string>();
    const readmeUrls: string[] = [];
    for (const value of config.readmeUrls ?? []) {
      if (typeof value !== "string") continue;
      const trimmed = value.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      readmeUrls.push(trimmed);
    }
    return { readmeUrls };
  }
  return { feedUrl: String(config.feedUrl ?? "").trim() };
}

export function normalizeInspirationSourceDefaults(
  defaults: InspirationSourceDefaults,
): InspirationSourceDefaults {
  return {
    mode: defaults.mode,
    category: String(defaults.category ?? "").trim(),
    tags: normalizeInspirationTags(defaults.tags, INSPIRATION_DEFAULT_TAGS_MAX_COUNT),
    credit: String(defaults.credit ?? "").trim(),
    license: String(defaults.license ?? "").trim(),
  };
}

// ── 管理端接口记录 ──

export interface InspirationSourceErrorSummary {
  code: string;
  message: string;
  at: string;
}

export interface InspirationSyncRunRecord {
  id: string;
  sourceId: string;
  trigger: InspirationRunTrigger;
  status: InspirationRunStatus;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  created: number;
  updated: number;
  skipped: number;
  absent: number;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface InspirationSourceRecord {
  id: string;
  name: string;
  kind: InspirationSourceKind;
  config: InspirationSourceConfig;
  enabled: boolean;
  intervalMinutes: number;
  defaults: InspirationSourceDefaults;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  nextSyncAt: string | null;
  lastError: InspirationSourceErrorSummary | null;
  entryCount: number;
  lastRun: InspirationSyncRunRecord | null;
  createdAt: string;
  updatedAt: string;
}

export interface InspirationSourceListResponse {
  sources: InspirationSourceRecord[];
}

export interface InspirationSourceDeleteResponse {
  id: string;
  removedEntries: number;
}

export interface InspirationSyncStartResponse {
  runId: string;
}

export interface InspirationSyncRunListResponse {
  items: InspirationSyncRunRecord[];
  total: number;
  page: number;
  pageSize: number;
}

export interface InspirationAdminEntryRecord {
  id: string;
  sourceId: string;
  sourceName: string;
  mode: InspirationMode;
  title: string;
  category: string;
  tags: string[];
  ratio: string | null;
  credit: string | null;
  license: string | null;
  sourceUrl: string | null;
  coverStatus: InspirationCoverStatus;
  coverAttempts: number;
  coverUrl: string | null;
  publishedAt: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface InspirationAdminEntryListResponse {
  items: InspirationAdminEntryRecord[];
  total: number;
  page: number;
  pageSize: number;
}

/** 适配器统一归一化后的条目（试抓取首条 JSON 即此结构） */
export interface InspirationNormalizedEntry {
  externalId: string;
  mode: InspirationMode;
  title: string;
  description: string;
  prompt: string;
  originalImageUrl: string | null;
  category: string;
  tags: string[];
  ratio: string | null;
  credit: string | null;
  license: string | null;
  sourceUrl: string | null;
  publishedAt: string | null;
}

export interface InspirationTestFetchPreview {
  externalId: string;
  title: string;
  mode: InspirationMode;
  category: string;
  tags: string[];
  credit: string | null;
  sourceUrl: string | null;
  hasCover: boolean;
}

export interface InspirationTestFetchResult {
  kind: InspirationSourceKind;
  /** 上游原始条目数 */
  total: number;
  /** 通过归一化的有效条目数（截断前） */
  accepted: number;
  /** 跳过条数（缺字段、重复、超限截断等） */
  skipped: number;
  truncated: boolean;
  previews: InspirationTestFetchPreview[];
  first: InspirationNormalizedEntry | null;
}

// ── 前台公开接口 ──

export interface InspirationPublicEntry {
  id: string;
  mode: InspirationMode;
  title: string;
  description: string;
  category: string;
  tags: string[];
  ratio: string | null;
  credit: string | null;
  license: string | null;
  sourceId: string;
  sourceName: string;
  sourceUrl: string | null;
  publishedAt: string | null;
  firstSeenAt: string;
  coverUrl: string | null;
  /** 封面就绪时为镜像封面的实际像素宽高；无封面或未就绪为 null */
  coverWidth: number | null;
  coverHeight: number | null;
}

export interface InspirationPublicEntryDetail extends InspirationPublicEntry {
  prompt: string;
}

export interface InspirationSourceFacet {
  id: string;
  name: string;
  count: number;
}

export interface InspirationCategoryFacet {
  name: string;
  count: number;
}

export interface InspirationModeFacets {
  image: number;
  video: number;
  text: number;
}

export interface InspirationEntriesResponse {
  items: InspirationPublicEntry[];
  total: number;
  sourceCount: number;
  page: number;
  pageSize: number;
  facets: {
    sources: InspirationSourceFacet[];
    categories: InspirationCategoryFacet[];
    modes: InspirationModeFacets;
  };
}

export interface InspirationEntriesQuery {
  q?: string;
  source?: string;
  category?: string;
  mode?: InspirationMode;
  page?: number;
  pageSize?: number;
}

/** 前台封面读取 URL（v 仅用于封面替换后的缓存失效） */
export function inspirationCoverUrl(entryId: string, coverKeyHash: string): string {
  return `/api/inspirations/covers/${encodeURIComponent(entryId)}?v=${encodeURIComponent(coverKeyHash)}`;
}
