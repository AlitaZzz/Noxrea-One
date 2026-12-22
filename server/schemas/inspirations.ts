/**
 * 灵感大厅 HTTP 请求校验 schema（specs/platform/inspiration-hub.md 规则 1 / 7 / 9）。
 * 传输层只约束 JSON 形态；业务边界（URL 安全、白名单、长度、标签去重）统一由
 * 共享校验 `validateInspirationSourceInput` 在服务层产出字段级错误。
 */
import {
  ADMIN_LIST_DEFAULT_PAGE_SIZE,
  ADMIN_LIST_MAX_PAGE,
  ADMIN_LIST_MAX_PAGE_SIZE,
} from "@leosa/shared/admin";
import {
  INSPIRATION_COVER_STATUSES,
  INSPIRATION_DEFAULT_CATEGORY_MAX_LENGTH,
  INSPIRATION_MODES,
  INSPIRATION_PAGE_MAX,
  INSPIRATION_PAGE_SIZE_DEFAULT,
  INSPIRATION_PAGE_SIZE_MAX,
  INSPIRATION_SEARCH_MAX_LENGTH,
} from "@leosa/shared/inspirations";
import { z } from "zod";

import { strictPositiveIntQuerySchema } from "@server/schemas/primitives";

const SOURCE_ID_QUERY_MAX_LENGTH = 64;

// ── 管理端来源写入 / 试抓取 ──

const inspirationSourceConfigInputSchema = z.object({
  casesUrl: z.string().optional(),
  taxonomyUrl: z.string().optional(),
  feedUrl: z.string().optional(),
  pageUrl: z.string().optional(),
  readmeUrls: z.array(z.string()).optional(),
});

const inspirationSourceDefaultsInputSchema = z.object({
  // mode 保留未知值，交给共享校验产出字段级 default_mode_invalid（缺省为 image）
  mode: z.unknown().optional(),
  category: z.string().optional(),
  tags: z.array(z.string()).optional(),
  credit: z.string().optional(),
  license: z.string().optional(),
});

/** 新建 / 编辑 / 试抓取共用请求体；enabled 缺省 true，intervalMinutes 缺省 360 */
export const adminInspirationSourceWriteSchema = z.object({
  name: z.string().optional(),
  kind: z.string().optional(),
  config: inspirationSourceConfigInputSchema.optional(),
  enabled: z.boolean().optional(),
  intervalMinutes: z.unknown().optional(),
  defaults: inspirationSourceDefaultsInputSchema.optional(),
});

export type AdminInspirationSourceWriteBody = z.infer<typeof adminInspirationSourceWriteSchema>;

// ── 管理端运行记录 / 条目视图 ──

export const adminInspirationSourceRunsQuerySchema = z.object({
  page: strictPositiveIntQuerySchema(ADMIN_LIST_MAX_PAGE, 1),
  pageSize: strictPositiveIntQuerySchema(
    ADMIN_LIST_MAX_PAGE_SIZE,
    ADMIN_LIST_DEFAULT_PAGE_SIZE,
  ),
});

export const adminInspirationEntriesQuerySchema = z.object({
  page: strictPositiveIntQuerySchema(ADMIN_LIST_MAX_PAGE, 1),
  pageSize: strictPositiveIntQuerySchema(
    ADMIN_LIST_MAX_PAGE_SIZE,
    ADMIN_LIST_DEFAULT_PAGE_SIZE,
  ),
  source: z.string().trim().min(1).max(SOURCE_ID_QUERY_MAX_LENGTH).optional(),
  mode: z.enum(INSPIRATION_MODES).optional(),
  coverStatus: z.enum(INSPIRATION_COVER_STATUSES).optional(),
});

export type AdminInspirationEntriesQuery = z.infer<typeof adminInspirationEntriesQuerySchema>;

// ── 前台灵感大厅 ──

export const inspirationEntriesQuerySchema = z.object({
  q: z.string().trim().max(INSPIRATION_SEARCH_MAX_LENGTH).optional(),
  source: z.string().trim().min(1).max(SOURCE_ID_QUERY_MAX_LENGTH).optional(),
  category: z
    .string()
    .trim()
    .min(1)
    .max(INSPIRATION_DEFAULT_CATEGORY_MAX_LENGTH)
    .optional(),
  mode: z.enum(INSPIRATION_MODES).optional(),
  page: strictPositiveIntQuerySchema(INSPIRATION_PAGE_MAX, 1),
  pageSize: strictPositiveIntQuerySchema(
    INSPIRATION_PAGE_SIZE_MAX,
    INSPIRATION_PAGE_SIZE_DEFAULT,
  ),
});

export type InspirationEntriesQueryParsed = z.infer<typeof inspirationEntriesQuerySchema>;
