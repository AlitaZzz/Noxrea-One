/**
 * 公开画布提示词目录读取与序列化（specs/canvas/prompt-template-catalog.md 规则 5）。
 *
 * 目录每次请求直接读库（不设进程内缓存），返回全部画布模板（无论是否投放），
 * 以保证未投放模板的既有 @[preset:id] 令牌仍可展开；功能提示词不在此目录中。
 */
import {
  comparePromptCatalogGroups,
  comparePromptCatalogTemplates,
  normalizePromptPlacements,
  type PromptOutputType,
  type PromptSurface,
} from "@leosa/shared/prompt-catalog";
import { Prisma } from "@server/core/database/generated/client";
import { prisma } from "@server/core/database/client";

export interface BilingualCatalogText {
  zh: string;
  en: string;
}

export interface PublicPromptTemplateGroup {
  id: string;
  label: BilingualCatalogText;
  /** 菜单列号（从 1 起）：同列分组纵向堆叠，列按序从左到右 */
  column: number;
  order: number;
}

export interface PublicPromptTemplateEntry {
  id: string;
  outputType: PromptOutputType;
  /** 预设菜单分组；仅工具栏/未投放模板为 null */
  group: string | null;
  label: BilingualCatalogText;
  description: BilingualCatalogText;
  /** 组内排序；仅工具栏/未投放模板为 null */
  order: number | null;
  template: string;
  iconKey: string;
  placements: PromptSurface[];
}

export interface PublicPromptTemplateCatalog {
  groups: PublicPromptTemplateGroup[];
  entries: PublicPromptTemplateEntry[];
}

export async function listPublicPromptTemplateCatalog(): Promise<PublicPromptTemplateCatalog> {
  // Prisma 的 include 会拆成多条语句（主表、分组、投放），必须在同一 REPEATABLE READ
  // 事务快照内读取：避免分组/投放关联与主表跨快照时，模板在「菜单分组 ↔ 仅工具栏」
  // 切换瞬间返回不一致的 group / placements。空分组不进入公开目录，分组列表由非空分组关系派生。
  const rows = await prisma.$transaction(
    (tx) =>
      tx.promptTemplate.findMany({
        include: {
          group: true,
          placements: { select: { surface: true } },
        },
      }),
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );

  const groupById = new Map<string, PublicPromptTemplateGroup>();
  for (const row of rows) {
    if (!row.group || groupById.has(row.group.id)) continue;
    groupById.set(row.group.id, {
      id: row.group.id,
      label: { zh: row.group.labelZh, en: row.group.labelEn },
      column: row.group.column,
      order: row.group.sortOrder,
    });
  }
  const publicGroups = [...groupById.values()].sort(comparePromptCatalogGroups);
  const groupRank = new Map(publicGroups.map((group, index) => [group.id, index]));
  const entries = rows
    .map(
      (template): PublicPromptTemplateEntry => ({
        id: template.id,
        outputType: template.outputType as PromptOutputType,
        group: template.groupId,
        label: { zh: template.labelZh, en: template.labelEn },
        description: { zh: template.descriptionZh, en: template.descriptionEn },
        order: template.sortOrder,
        template: template.template,
        iconKey: template.iconKey,
        placements: normalizePromptPlacements(
          template.placements.map((placement) => placement.surface as PromptSurface),
        ),
      }),
    )
    .sort((a, b) => comparePromptCatalogTemplates(a, b, groupRank));
  return { groups: publicGroups, entries };
}

/** 按模板 ID 读取正文（与是否投放无关）；不存在返回 null。 */
export async function getCanvasPromptTemplateText(id: string): Promise<string | null> {
  const row = await prisma.promptTemplate.findUnique({
    where: { id },
    select: { template: true },
  });
  return row?.template ?? null;
}
