/**
 * 管理后台 HTTP 请求校验 schema（specs/platform/admin-console.md）。
 * 仅约束传输形态；业务边界（配额整数范围、设置值域、管理员保护）由服务层判定。
 */
import { taskStatusSchema } from "@leosa/shared";
import { z } from "zod";

export const adminOverviewQuerySchema = z.object({
  range: z.enum(["7", "30"]).default("7"),
});

export const adminTaskTypeSchema = z.enum(["image", "video", "llm"]);
export const adminTaskRangeSchema = z.enum(["all", "today", "7", "30"]).default("all");

const ADMIN_LIST_MAX_PAGE_SIZE = 100;
/**
 * 列表页码上限：保证 skip = (page - 1) * pageSize 的最大值仍落在 JS 安全整数内
 * （pageSize 上限 100），避免超大页码溢出 Prisma skip 参数导致 500。
 */
const ADMIN_LIST_MAX_PAGE = Math.floor(Number.MAX_SAFE_INTEGER / ADMIN_LIST_MAX_PAGE_SIZE) + 1;
const adminListPageSchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(ADMIN_LIST_MAX_PAGE)
  .default(1);
const adminListPageSizeSchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(ADMIN_LIST_MAX_PAGE_SIZE)
  .default(20);

export const adminTaskListQuerySchema = z.object({
  page: adminListPageSchema,
  pageSize: adminListPageSizeSchema,
  search: z.string().trim().max(100).optional(),
  status: taskStatusSchema.optional(),
  type: adminTaskTypeSchema.optional(),
  range: adminTaskRangeSchema,
});

export const adminTaskSummaryQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  type: adminTaskTypeSchema.optional(),
  range: adminTaskRangeSchema,
});

export const adminUserListQuerySchema = z.object({
  page: adminListPageSchema,
  pageSize: adminListPageSizeSchema,
  search: z.string().trim().max(100).optional(),
  role: z.enum(["admin", "user"]).optional(),
  status: z.enum(["active", "disabled"]).optional(),
});

export const adminUserActiveSchema = z.object({
  active: z.boolean(),
});

export const adminUserRoleSchema = z.object({
  role: z.enum(["admin", "user"]),
});

export const adminUserQuotaSchema = z.object({
  quotaMb: z.number().finite().nullable(),
});

export const adminSettingsSaveSchema = z.object({
  changes: z.record(z.string(), z.string()),
});
