/**
 * 管理后台 HTTP 请求校验 schema（specs/platform/admin-console.md）。
 * 仅约束传输形态；业务边界（配额整数范围、设置值域、管理员保护）由服务层判定。
 */
import { ADMIN_LIST_SEARCH_MAX_LENGTH } from "@leosa/shared/admin";
import { taskStatusSchema } from "@leosa/shared";
import {
  PROMPT_CATALOG_ORDER_MAX,
  PROMPT_ICON_KEYS,
  PROMPT_OUTPUT_TYPES,
  PROMPT_SURFACE_IDS,
  isPromptMenuSurface,
  normalizePromptPlacements,
} from "@leosa/shared/prompt-catalog";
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
  search: z.string().trim().max(ADMIN_LIST_SEARCH_MAX_LENGTH).optional(),
  status: taskStatusSchema.optional(),
  type: adminTaskTypeSchema.optional(),
  range: adminTaskRangeSchema,
});

export const adminTaskSummaryQuerySchema = z.object({
  search: z.string().trim().max(ADMIN_LIST_SEARCH_MAX_LENGTH).optional(),
  type: adminTaskTypeSchema.optional(),
  range: adminTaskRangeSchema,
});

export const adminUserListQuerySchema = z.object({
  page: adminListPageSchema,
  pageSize: adminListPageSizeSchema,
  search: z.string().trim().max(ADMIN_LIST_SEARCH_MAX_LENGTH).optional(),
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

// ── 画布提示词模板 / 分组 / 功能提示词（specs/canvas/prompt-template-catalog.md） ──

const promptBilingualTextSchema = z.object({
  zh: z.string().trim().min(1),
  en: z.string().trim().min(1),
});

const promptTemplateEditableSchema = z
  .object({
    // 预设菜单分组与组内位置仅在投放到预设菜单入口时需要；仅工具栏/未投放时必须为 null。
    group: z.string().min(1).nullable(),
    label: promptBilingualTextSchema,
    description: promptBilingualTextSchema,
    iconKey: z.enum(PROMPT_ICON_KEYS),
    // 组内插入位置（0 起始）；服务端按位置插入并对目标分组 sort_order 稠密重排。
    position: z.number().int().min(0).max(PROMPT_CATALOG_ORDER_MAX).nullable(),
    placements: z
      .array(z.enum(PROMPT_SURFACE_IDS))
      .transform((placements) => normalizePromptPlacements(placements)),
    // 正文保留原始换行与空白，仅要求去空白后非空
    template: z.string().refine((value) => value.trim().length > 0),
  })
  .superRefine((value, ctx) => {
    const needsMenuGroup = value.placements.some((surface) => isPromptMenuSurface(surface));
    if (needsMenuGroup) {
      if (value.group === null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["group"],
          message: "投放到预设菜单时必须选择预设菜单分组",
        });
      }
      if (value.position === null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["position"],
          message: "投放到预设菜单时必须提供组内位置",
        });
      }
      return;
    }
    if (value.group !== null || value.position !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["group"],
        message: "未投放到预设菜单时分组与位置必须为空",
      });
    }
  });

export const adminPromptTemplateCreateSchema = promptTemplateEditableSchema.and(
  z.object({
    outputType: z.enum(PROMPT_OUTPUT_TYPES),
  }),
);

export const adminPromptTemplateUpdateSchema = promptTemplateEditableSchema;

export const adminPromptTemplateGroupSchema = z.object({
  label: promptBilingualTextSchema,
  column: z.number().int().min(1).max(PROMPT_CATALOG_ORDER_MAX),
  order: z.number().int().min(1).max(PROMPT_CATALOG_ORDER_MAX),
});

export const adminFeaturePromptUpdateSchema = z.object({
  template: z.string().refine((value) => value.trim().length > 0),
});
