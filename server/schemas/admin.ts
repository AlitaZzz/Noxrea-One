/**
 * 管理后台 HTTP 请求校验 schema（specs/platform/admin-console.md）。
 * 仅约束传输形态；业务边界（配额整数范围、设置值域、管理员保护）由服务层判定。
 */
import { taskStatusSchema } from "@leosa/shared";
import {
  ADMIN_AUDIT_ACTIONS,
  ADMIN_AUDIT_TARGET_TYPES,
  ADMIN_LIST_DEFAULT_PAGE_SIZE,
  ADMIN_LIST_MAX_PAGE,
  ADMIN_LIST_MAX_PAGE_SIZE,
  ADMIN_LIST_SEARCH_MAX_LENGTH,
  ADMIN_OVERVIEW_DEFAULT_RANGE,
  ADMIN_OVERVIEW_RANGE_QUERIES,
  ADMIN_ROLES,
  ADMIN_TASK_RANGES,
  ADMIN_TASK_RANGE_DEFAULT,
  ADMIN_TASK_TYPES,
  ADMIN_USER_STATUSES,
  adminOverviewRangeQuery,
  parseUtcIsoDateTime,
} from "@leosa/shared/admin";
import {
  PROMPT_CATALOG_ORDER_MAX,
  PROMPT_ICON_KEYS,
  PROMPT_OUTPUT_TYPES,
  PROMPT_SURFACE_IDS,
  normalizePromptPlacements,
  promptMenuPlacementViolation,
} from "@leosa/shared/prompt-catalog";
import { MODEL_CAPABILITIES } from "@leosa/shared/channels";
import { z } from "zod";

import { strictPositiveIntQuerySchema } from "@server/schemas/primitives";

export const adminOverviewQuerySchema = z.object({
  range: z
    .enum(ADMIN_OVERVIEW_RANGE_QUERIES)
    .default(adminOverviewRangeQuery(ADMIN_OVERVIEW_DEFAULT_RANGE)),
});

const adminTaskTypeSchema = z.enum(ADMIN_TASK_TYPES);
const adminTaskRangeSchema = z.enum(ADMIN_TASK_RANGES).default(ADMIN_TASK_RANGE_DEFAULT);

// 严格十进制文本解析：z.coerce.number 会把 "0x10"、"1e2"、" 2 " 等宽松形态接受为整数
const adminListPageSchema = strictPositiveIntQuerySchema(ADMIN_LIST_MAX_PAGE, 1);
const adminListPageSizeSchema = strictPositiveIntQuerySchema(
  ADMIN_LIST_MAX_PAGE_SIZE,
  ADMIN_LIST_DEFAULT_PAGE_SIZE,
);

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
  role: z.enum(ADMIN_ROLES).optional(),
  status: z.enum(ADMIN_USER_STATUSES).optional(),
});

/** 审计日志查询：日期为严格 ISO 8601 字符串，服务端解析并统一按 UTC 解释无时区时间戳。 */
const auditDateQuerySchema = z.string().refine(
  (value) => parseUtcIsoDateTime(value) !== null,
  "invalid ISO 8601 datetime",
);

export const adminAuditLogListQuerySchema = z.object({
  page: adminListPageSchema,
  pageSize: adminListPageSizeSchema,
  search: z.string().trim().max(ADMIN_LIST_SEARCH_MAX_LENGTH).optional(),
  action: z.enum(ADMIN_AUDIT_ACTIONS).optional(),
  targetType: z.enum(ADMIN_AUDIT_TARGET_TYPES).optional(),
  targetId: z.string().trim().min(1).max(256).optional(),
  from: auditDateQuerySchema.optional(),
  to: auditDateQuerySchema.optional(),
});

export const adminUserActiveSchema = z.object({
  active: z.boolean(),
});

export const adminUserRoleSchema = z.object({
  role: z.enum(ADMIN_ROLES),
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
    const violation = promptMenuPlacementViolation(value.placements, value.group, value.position);
    if (violation === "group_required") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["group"],
        message: "投放到预设菜单时必须选择预设菜单分组",
      });
    } else if (violation === "position_required") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["position"],
        message: "投放到预设菜单时必须提供组内位置",
      });
    } else if (violation === "unexpected") {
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

// ── 渠道与模型（specs/platform/admin-channels-models.md 规则 5–7、9） ──
// 仅约束传输形态；字段长度 / 取值域 / 结构约束由共享校验函数在服务层复核（失败统一 422）。

const channelCapabilitySchema = z.enum(MODEL_CAPABILITIES);

const channelHeaderInputSchema = z.object({
  name: z.string(),
  value: z.string(),
});

export const adminChannelCreateSchema = z.object({
  name: z.string(),
  baseUrl: z.string(),
  apiKey: z.string().optional(),
  enabled: z.boolean().optional(),
  proxyUrl: z.string().optional(),
  headers: z.array(channelHeaderInputSchema).optional(),
});

export const adminChannelUpdateSchema = z.object({
  name: z.string(),
  baseUrl: z.string(),
  apiKey: z.string().optional(),
  enabled: z.boolean(),
  proxyUrl: z.string(),
  headers: z.array(channelHeaderInputSchema),
});

export const adminCatalogSelectionSchema = z.object({
  protocols: z.record(z.string(), z.string()).optional(),
  add: z.array(
    z.object({
      key: z.string(),
      capability: channelCapabilitySchema,
    }),
  ),
  remove: z.array(z.string()),
});

export const adminChannelModelSaveSchema = z.object({
  upstreamModelKey: z.string(),
  capability: channelCapabilitySchema,
  protocol: z.string(),
  enabled: z.boolean(),
  paramSchema: z.unknown(),
  videoModes: z.unknown().optional(),
  executionConfig: z.unknown(),
});

export const adminPublicModelCreateSchema = z.object({
  code: z.string(),
  name: z.string(),
  capability: channelCapabilitySchema,
  enabled: z.boolean().optional(),
  description: z.string().optional(),
});

const publicRouteInputSchema = z.object({
  id: z.string().optional(),
  channelModelId: z.string(),
  priority: z.number(),
  weight: z.number(),
  enabled: z.boolean(),
});

const publicOptionInputSchema = z.object({
  id: z.string().optional(),
  name: z.string(),
  description: z.string(),
  tags: z.array(z.string()),
  sortOrder: z.number(),
  enabled: z.boolean(),
  routes: z.array(publicRouteInputSchema),
});

export const adminPublicModelUpdateSchema = z.object({
  name: z.string(),
  capability: channelCapabilitySchema,
  enabled: z.boolean(),
  description: z.string(),
  options: z.array(publicOptionInputSchema),
});
