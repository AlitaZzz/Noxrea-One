/**
 * 管理后台提示词模板目录管理服务
 * （specs/canvas/prompt-template-catalog.md 规则 1、2、4、7）。
 *
 * - 画布模板与全局分组的创建/更新/删除、功能提示词正文读写。
 * - 所有写操作与审计同事务；审计失败业务回滚。
 * - 四项投放入口均为普通多对多关系，保存只替换当前模板自身的 placements，不修改其它模板。
 * - 组内位置写入按 group + position 插入目标分组有序列表，并将该组 sort_order 稠密重排为 1..N；
 *   顺序变化的同组模板写 prompt_template.reorder 审计（不改动其投放）。
 * - 目录结构写操作在事务级 advisory lock 内串行化，保证分组存在性/引用计数校验、位置重排与写入一致。
 * - 内置保护由应用层（409 错误码）与数据库触发器双重保障。
 */
import { randomBytes, randomUUID } from "node:crypto";

import {
  analyzePromptPlaceholders,
  comparePromptCatalogGroups,
  comparePromptCatalogTemplates,
  isPromptMenuSurface,
  normalizePromptPlacements,
  type PromptIconKey,
  type PromptOutputType,
  type PromptSurface,
} from "@leosa/shared/prompt-catalog";
import { Prisma } from "@server/core/database/generated/client";
import { prisma } from "@server/core/database/client";
import { withTransaction, type DbTx } from "@server/core/database/transaction";
import {
  getFeaturePromptDefinition,
  listFeaturePromptRows,
  type BilingualPromptText,
} from "@server/services/canvas/feature-prompts";
import { writeAdminAuditTx } from "./audit";
import { AdminError } from "./errors";

export interface AdminWriteContext {
  operatorId: number;
  ip: string | null;
}

export type AdminBilingualText = BilingualPromptText;

// ── API 类型 ──

export type AdminPromptTemplateGroupFields = {
  id: string;
  label: AdminBilingualText;
  column: number;
  order: number;
  isBuiltin: boolean;
};

export interface AdminPromptTemplateGroup extends AdminPromptTemplateGroupFields {
  templateCount: number;
  updatedAt: string;
}

export type AdminPromptTemplateFields = {
  id: string;
  outputType: PromptOutputType;
  /** 预设菜单分组；仅投放到预设菜单时非空 */
  group: string | null;
  label: AdminBilingualText;
  description: AdminBilingualText;
  /** 组内排序；仅投放到预设菜单时非空 */
  order: number | null;
  template: string;
  iconKey: string;
  placements: PromptSurface[];
  isBuiltin: boolean;
};

export interface AdminPromptTemplate extends AdminPromptTemplateFields {
  updatedAt: string;
}

export interface AdminFeaturePromptItem {
  id: string;
  name: AdminBilingualText;
  description: AdminBilingualText;
  consumer: AdminBilingualText;
  required: string[];
  template: string;
  updatedAt: string;
}

// ── 输入类型 ──

export interface AdminPromptTemplateWriteInput {
  group: string | null;
  label: AdminBilingualText;
  description: AdminBilingualText;
  iconKey: PromptIconKey;
  /** 组内插入位置（0 起始）；仅投放到预设菜单时非空 */
  position: number | null;
  placements: PromptSurface[];
  template: string;
}

export interface AdminPromptTemplateCreateInput extends AdminPromptTemplateWriteInput {
  outputType: PromptOutputType;
}

export interface AdminPromptTemplateGroupInput {
  label: AdminBilingualText;
  column: number;
  order: number;
}

// ── 数据行形态 ──

interface PromptTemplateRow {
  id: string;
  outputType: string;
  groupId: string | null;
  labelZh: string;
  labelEn: string;
  descriptionZh: string;
  descriptionEn: string;
  iconKey: string;
  sortOrder: number | null;
  template: string;
  isBuiltin: boolean;
  updatedAt: Date;
  placements: Array<{ surface: string }>;
}

interface PromptTemplateGroupRow {
  id: string;
  labelZh: string;
  labelEn: string;
  column: number;
  sortOrder: number;
  isBuiltin: boolean;
  updatedAt: Date;
}

const templatePlacementsInclude = {
  placements: { select: { surface: true } },
} as const;

/** 自定义模板 ID：128-bit 随机、URL 安全、创建后不可变；内置模板保留播种的稳定 ID。 */
function generatePromptTemplateId(): string {
  return `tpl_${randomBytes(16).toString("base64url")}`;
}

async function lockPromptCatalogTx(tx: DbTx): Promise<void> {
  // 串行化模板/分组的目录结构写操作，保证分组存在性/引用计数校验与写入一致；
  // 锁键包含 current_database()，避免开发/测试/生产库互相阻塞。
  await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended('leosa:prompt-template-catalog:' || current_database(), 0))) AS prompt_catalog_lock`;
}

function serializeTemplate(row: PromptTemplateRow): AdminPromptTemplate {
  return { ...templateSnapshot(row), updatedAt: row.updatedAt.toISOString() };
}

function templateSnapshot(row: PromptTemplateRow): AdminPromptTemplateFields {
  return {
    id: row.id,
    outputType: row.outputType as PromptOutputType,
    group: row.groupId,
    label: { zh: row.labelZh, en: row.labelEn },
    description: { zh: row.descriptionZh, en: row.descriptionEn },
    order: row.sortOrder,
    template: row.template,
    iconKey: row.iconKey,
    placements: normalizePromptPlacements(
      row.placements.map((placement) => placement.surface as PromptSurface),
    ),
    isBuiltin: row.isBuiltin,
  };
}

function groupSnapshot(row: PromptTemplateGroupRow): AdminPromptTemplateGroupFields {
  return {
    id: row.id,
    label: { zh: row.labelZh, en: row.labelEn },
    column: row.column,
    order: row.sortOrder,
    isBuiltin: row.isBuiltin,
  };
}

function serializeGroup(row: PromptTemplateGroupRow, templateCount: number): AdminPromptTemplateGroup {
  return {
    ...groupSnapshot(row),
    templateCount,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * 分组与组内位置只在投放到预设菜单入口时有意义：
 * 有任一菜单投放时必须同时提供 group 与 position；仅工具栏/未投放时必须同时为 null。
 */
function assertGroupPositionConsistency(
  placements: readonly PromptSurface[],
  group: string | null,
  position: number | null,
): void {
  const needsMenuGroup = placements.some((surface) => isPromptMenuSurface(surface));
  if (needsMenuGroup) {
    if (group === null || position === null) throw new AdminError(422, "common.invalid_request");
    return;
  }
  if (group !== null || position !== null) throw new AdminError(422, "common.invalid_request");
}

async function assertGroupExistsTx(tx: DbTx, groupId: string | null): Promise<void> {
  if (groupId === null) return;
  const group = await tx.promptTemplateGroup.findUnique({
    where: { id: groupId },
    select: { id: true },
  });
  if (!group) throw new AdminError(422, "common.invalid_request");
}

async function writePlacementsTx(
  tx: DbTx,
  templateId: string,
  placements: readonly PromptSurface[],
): Promise<void> {
  await tx.promptTemplatePlacement.deleteMany({ where: { templateId } });
  if (placements.length > 0) {
    await tx.promptTemplatePlacement.createMany({
      data: placements.map((surface) => ({ templateId, surface })),
    });
  }
}

function sortGroupSiblingRows(
  rows: readonly PromptTemplateRow[],
  groupId: string,
): PromptTemplateRow[] {
  const groupRank = new Map([[groupId, 0]]);
  return [...rows].sort((a, b) =>
    comparePromptCatalogTemplates(templateSnapshot(a), templateSnapshot(b), groupRank),
  );
}

interface SiblingReorderAudit {
  targetId: string;
  before: AdminPromptTemplateFields;
  after: AdminPromptTemplateFields;
}

/**
 * 把 templateId 插入目标分组有序列表的 position 位置（越界按末尾追加），
 * 将该组全部模板 sort_order 稠密重排为 1..N，并返回顺序变化的同组模板审计快照。
 * siblings 必须已按当前组内排序（order ASC, id ASC）排列且不含 templateId。
 */
async function reorderGroupForTemplateTx(
  tx: DbTx,
  params: {
    templateId: string;
    position: number;
    siblings: readonly PromptTemplateRow[];
  },
): Promise<{ sortOrder: number; siblingAudits: SiblingReorderAudit[] }> {
  const insertIndex = Math.min(Math.max(params.position, 0), params.siblings.length);
  const orderedIds = [
    ...params.siblings.slice(0, insertIndex).map((row) => row.id),
    params.templateId,
    ...params.siblings.slice(insertIndex).map((row) => row.id),
  ];
  const desiredOrder = new Map(orderedIds.map((id, index) => [id, index + 1]));
  const siblingAudits: SiblingReorderAudit[] = [];
  for (const row of params.siblings) {
    const nextOrder = desiredOrder.get(row.id)!;
    if (row.sortOrder === nextOrder) continue;
    const before = templateSnapshot(row);
    const after = { ...before, order: nextOrder };
    await tx.promptTemplate.update({
      where: { id: row.id },
      data: { sortOrder: nextOrder },
    });
    siblingAudits.push({ targetId: row.id, before, after });
  }
  siblingAudits.sort((a, b) => (a.after.order ?? 0) - (b.after.order ?? 0));
  return { sortOrder: desiredOrder.get(params.templateId)!, siblingAudits };
}

async function writeSiblingReorderAuditsTx(
  tx: DbTx,
  ctx: AdminWriteContext,
  audits: readonly SiblingReorderAudit[],
): Promise<void> {
  for (const audit of audits) {
    await writeAdminAuditTx(tx, {
      operatorId: ctx.operatorId,
      action: "prompt_template.reorder",
      targetType: "prompt_template",
      targetId: audit.targetId,
      before: { ...audit.before },
      after: { ...audit.after },
      ip: ctx.ip,
    });
  }
}

// ── 画布模板 ──

export interface AdminPromptTemplatesListResult {
  groups: AdminPromptTemplateGroup[];
  templates: AdminPromptTemplate[];
}

export async function listAdminPromptTemplates(): Promise<AdminPromptTemplatesListResult> {
  // 分组与模板在同一可重复读快照内读取，模板计数由同一批模板派生，
  // 避免两条独立查询跨快照导致分组计数与模板列表短暂不一致。
  const [groups, templates] = await prisma.$transaction(
    async (tx) => {
      const groupRows = await tx.promptTemplateGroup.findMany();
      const templateRows = await tx.promptTemplate.findMany({
        include: templatePlacementsInclude,
      });
      return [groupRows, templateRows] as const;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
  // 分组排序在应用层按共享契约统一比较（含 id 码点兜底），不依赖数据库排序规则。
  const sortedGroups = [...groups].sort((a, b) =>
    comparePromptCatalogGroups(
      { id: a.id, column: a.column, order: a.sortOrder },
      { id: b.id, column: b.column, order: b.sortOrder },
    ),
  );
  const groupRank = new Map(sortedGroups.map((group, index) => [group.id, index]));
  const ordered = templates
    .map((row) => ({ row, key: templateSnapshot(row) }))
    .sort((a, b) => comparePromptCatalogTemplates(a.key, b.key, groupRank));
  const templateCounts = new Map<string, number>();
  for (const template of templates) {
    if (template.groupId === null) continue;
    templateCounts.set(template.groupId, (templateCounts.get(template.groupId) ?? 0) + 1);
  }
  return {
    groups: sortedGroups.map((group) =>
      serializeGroup(group, templateCounts.get(group.id) ?? 0),
    ),
    templates: ordered.map(({ row }) => serializeTemplate(row)),
  };
}

export async function createAdminPromptTemplate(
  ctx: AdminWriteContext,
  input: AdminPromptTemplateCreateInput,
): Promise<{ template: AdminPromptTemplate }> {
  assertGroupPositionConsistency(input.placements, input.group, input.position);
  const templateId = generatePromptTemplateId();

  let created: AdminPromptTemplate | null = null;

  await withTransaction(async (tx) => {
    await lockPromptCatalogTx(tx);
    await assertGroupExistsTx(tx, input.group);

    let sortOrder: number | null = null;
    let siblingAudits: SiblingReorderAudit[] = [];
    if (input.group !== null) {
      const siblings = await tx.promptTemplate.findMany({
        where: { groupId: input.group },
        include: templatePlacementsInclude,
      });
      const orderedSiblings = sortGroupSiblingRows(siblings, input.group);
      const reordered = await reorderGroupForTemplateTx(tx, {
        templateId,
        position: input.position!,
        siblings: orderedSiblings,
      });
      sortOrder = reordered.sortOrder;
      siblingAudits = reordered.siblingAudits;
    }

    await tx.promptTemplate.create({
      data: {
        id: templateId,
        outputType: input.outputType,
        groupId: input.group,
        labelZh: input.label.zh,
        labelEn: input.label.en,
        descriptionZh: input.description.zh,
        descriptionEn: input.description.en,
        iconKey: input.iconKey,
        sortOrder,
        template: input.template,
        isBuiltin: false,
      },
    });
    await writePlacementsTx(tx, templateId, input.placements);

    const saved = await tx.promptTemplate.findUniqueOrThrow({
      where: { id: templateId },
      include: templatePlacementsInclude,
    });
    const after = templateSnapshot(saved);
    await writeAdminAuditTx(tx, {
      operatorId: ctx.operatorId,
      action: "prompt_template.create",
      targetType: "prompt_template",
      targetId: templateId,
      before: {},
      after: { ...after },
      ip: ctx.ip,
    });
    await writeSiblingReorderAuditsTx(tx, ctx, siblingAudits);
    created = serializeTemplate(saved);
  });

  return { template: created! };
}

export async function updateAdminPromptTemplate(
  ctx: AdminWriteContext,
  id: string,
  input: AdminPromptTemplateWriteInput,
): Promise<{ template: AdminPromptTemplate }> {
  assertGroupPositionConsistency(input.placements, input.group, input.position);
  let updated: AdminPromptTemplate | null = null;

  await withTransaction(async (tx) => {
    await lockPromptCatalogTx(tx);

    const existing = await tx.promptTemplate.findUnique({
      where: { id },
      include: templatePlacementsInclude,
    });
    if (!existing) throw new AdminError(404, "admin.prompt_template_not_found");

    await assertGroupExistsTx(tx, input.group);

    const before = templateSnapshot(existing);
    let sortOrder: number | null = null;
    let siblingAudits: SiblingReorderAudit[] = [];
    if (input.group !== null) {
      const siblings = await tx.promptTemplate.findMany({
        where: { groupId: input.group, id: { not: id } },
        include: templatePlacementsInclude,
      });
      const orderedSiblings = sortGroupSiblingRows(siblings, input.group);
      const reordered = await reorderGroupForTemplateTx(tx, {
        templateId: id,
        position: input.position!,
        siblings: orderedSiblings,
      });
      sortOrder = reordered.sortOrder;
      siblingAudits = reordered.siblingAudits;
    }

    await tx.promptTemplate.update({
      where: { id },
      data: {
        groupId: input.group,
        labelZh: input.label.zh,
        labelEn: input.label.en,
        descriptionZh: input.description.zh,
        descriptionEn: input.description.en,
        iconKey: input.iconKey,
        sortOrder,
        template: input.template,
      },
    });
    await writePlacementsTx(tx, id, input.placements);

    const saved = await tx.promptTemplate.findUniqueOrThrow({
      where: { id },
      include: templatePlacementsInclude,
    });
    const after = templateSnapshot(saved);
    await writeAdminAuditTx(tx, {
      operatorId: ctx.operatorId,
      action: "prompt_template.update",
      targetType: "prompt_template",
      targetId: id,
      before: { ...before },
      after: { ...after },
      ip: ctx.ip,
    });
    await writeSiblingReorderAuditsTx(tx, ctx, siblingAudits);
    updated = serializeTemplate(saved);
  });

  return { template: updated! };
}

export async function deleteAdminPromptTemplate(
  ctx: AdminWriteContext,
  id: string,
): Promise<{ id: string }> {
  await withTransaction(async (tx) => {
    await lockPromptCatalogTx(tx);
    const existing = await tx.promptTemplate.findUnique({
      where: { id },
      include: templatePlacementsInclude,
    });
    if (!existing) throw new AdminError(404, "admin.prompt_template_not_found");
    if (existing.isBuiltin) {
      throw new AdminError(409, "admin.prompt_template_builtin_protected");
    }

    const before = templateSnapshot(existing);
    await tx.promptTemplate.delete({ where: { id } });
    await writeAdminAuditTx(tx, {
      operatorId: ctx.operatorId,
      action: "prompt_template.delete",
      targetType: "prompt_template",
      targetId: id,
      before: { ...before },
      after: {},
      ip: ctx.ip,
    });
  });
  return { id };
}

// ── 分组 ──

export async function createAdminPromptTemplateGroup(
  ctx: AdminWriteContext,
  input: AdminPromptTemplateGroupInput,
): Promise<{ group: AdminPromptTemplateGroup }> {
  let group: AdminPromptTemplateGroup | null = null;
  await withTransaction(async (tx) => {
    await lockPromptCatalogTx(tx);
    const created = await tx.promptTemplateGroup.create({
      data: {
        id: `grp_${randomUUID()}`,
        labelZh: input.label.zh,
        labelEn: input.label.en,
        column: input.column,
        sortOrder: input.order,
        isBuiltin: false,
      },
    });
    const snapshot = groupSnapshot(created);
    await writeAdminAuditTx(tx, {
      operatorId: ctx.operatorId,
      action: "prompt_template_group.create",
      targetType: "prompt_template_group",
      targetId: created.id,
      before: {},
      after: { ...snapshot },
      ip: ctx.ip,
    });
    group = serializeGroup(created, 0);
  });
  return { group: group! };
}

export async function updateAdminPromptTemplateGroup(
  ctx: AdminWriteContext,
  id: string,
  input: AdminPromptTemplateGroupInput,
): Promise<{ group: AdminPromptTemplateGroup }> {
  let group: AdminPromptTemplateGroup | null = null;
  await withTransaction(async (tx) => {
    await lockPromptCatalogTx(tx);
    const existing = await tx.promptTemplateGroup.findUnique({ where: { id } });
    if (!existing) throw new AdminError(404, "admin.prompt_template_group_not_found");

    const before = groupSnapshot(existing);
    const saved = await tx.promptTemplateGroup.update({
      where: { id },
      data: {
        labelZh: input.label.zh,
        labelEn: input.label.en,
        column: input.column,
        sortOrder: input.order,
      },
      include: { _count: { select: { templates: true } } },
    });
    const after = groupSnapshot(saved);
    await writeAdminAuditTx(tx, {
      operatorId: ctx.operatorId,
      action: "prompt_template_group.update",
      targetType: "prompt_template_group",
      targetId: id,
      before: { ...before },
      after: { ...after },
      ip: ctx.ip,
    });
    group = serializeGroup(saved, saved._count.templates);
  });
  return { group: group! };
}

export async function deleteAdminPromptTemplateGroup(
  ctx: AdminWriteContext,
  id: string,
): Promise<{ id: string }> {
  try {
    await withTransaction(async (tx) => {
      await lockPromptCatalogTx(tx);
      const existing = await tx.promptTemplateGroup.findUnique({
        where: { id },
        include: { _count: { select: { templates: true } } },
      });
      if (!existing) throw new AdminError(404, "admin.prompt_template_group_not_found");
      if (existing.isBuiltin) {
        throw new AdminError(409, "admin.prompt_template_group_builtin_protected");
      }
      if (existing._count.templates > 0) {
        throw new AdminError(409, "admin.prompt_template_group_in_use");
      }

      const before = groupSnapshot(existing);
      await tx.promptTemplateGroup.delete({ where: { id } });
      await writeAdminAuditTx(tx, {
        operatorId: ctx.operatorId,
        action: "prompt_template_group.delete",
        targetType: "prompt_template_group",
        targetId: id,
        before: { ...before },
        after: {},
        ip: ctx.ip,
      });
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") {
      throw new AdminError(409, "admin.prompt_template_group_in_use");
    }
    throw err;
  }
  return { id };
}

// ── 功能提示词 ──

export async function listAdminFeaturePrompts(): Promise<{ prompts: AdminFeaturePromptItem[] }> {
  const rows = await listFeaturePromptRows();
  return {
    prompts: rows.map(({ definition, template, updatedAt }) => ({
      id: definition.id,
      name: definition.name,
      description: definition.description,
      consumer: definition.consumer,
      required: [...definition.required],
      template,
      updatedAt: updatedAt.toISOString(),
    })),
  };
}

export async function updateAdminFeaturePrompt(
  ctx: AdminWriteContext,
  id: string,
  input: { template: string },
): Promise<{ prompt: AdminFeaturePromptItem }> {
  const definition = getFeaturePromptDefinition(id);
  if (!definition) throw new AdminError(404, "admin.prompt_feature_prompt_not_found");

  const analysis = analyzePromptPlaceholders(input.template, definition.required);
  if (!analysis.valid) throw new AdminError(422, "common.invalid_request");

  let prompt: AdminFeaturePromptItem | null = null;
  await withTransaction(async (tx) => {
    const existing = await tx.featurePrompt.findUnique({
      where: { id: definition.id },
      select: { template: true },
    });
    if (!existing) throw new Error(`feature_prompts 缺少内置行：${definition.id}`);

    const saved = await tx.featurePrompt.update({
      where: { id: definition.id },
      data: { template: input.template },
      select: { template: true, updatedAt: true },
    });
    await writeAdminAuditTx(tx, {
      operatorId: ctx.operatorId,
      action: "prompt_feature_prompt.update",
      targetType: "prompt_feature_prompt",
      targetId: definition.id,
      before: { id: definition.id, template: existing.template },
      after: { id: definition.id, template: saved.template },
      ip: ctx.ip,
    });
    prompt = {
      id: definition.id,
      name: definition.name,
      description: definition.description,
      consumer: definition.consumer,
      required: [...definition.required],
      template: saved.template,
      updatedAt: saved.updatedAt.toISOString(),
    };
  });
  return { prompt: prompt! };
}
