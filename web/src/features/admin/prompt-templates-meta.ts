/**
 * 提示词模板管理页的纯函数与草稿转换
 * （specs/canvas/prompt-template-catalog.md 规则 6）。
 */
import {
  comparePromptCatalogGroups,
  comparePromptCatalogTemplates,
  DEFAULT_PROMPT_ICON_KEY,
  isPromptIconKey,
  isPromptMenuSurface,
  isPromptOutputType,
  isPromptSurface,
  normalizePromptPlacements,
  PROMPT_CATALOG_ORDER_MAX,
  type PromptIconKey,
  type PromptOutputType,
  type PromptSurface,
} from "@leosa/shared/prompt-catalog";
import type { TFunction } from "i18next";

import i18n from "@/lib/i18n/config";

import type {
  AdminPromptBilingualText,
  AdminPromptTemplate,
  AdminPromptTemplateGroup,
  AdminPromptTemplateWriteInput,
} from "./types";

export interface PromptTemplateDraft {
  id: string;
  outputType: PromptOutputType;
  group: string;
  label: AdminPromptBilingualText;
  description: AdminPromptBilingualText;
  /** 组内位置（0 起始插入索引）；无预设菜单投放时为 null */
  position: number | null;
  iconKey: PromptIconKey;
  placements: PromptSurface[];
  template: string;
  isBuiltin: boolean;
}

export type PromptTemplateEditorMode = "create" | "edit" | "duplicate";

export type PromptTemplateValidationField =
  | "outputType"
  | "group"
  | "position"
  | "labelZh"
  | "labelEn"
  | "descriptionZh"
  | "descriptionEn"
  | "iconKey"
  | "template";

type PromptTemplateDraftErrors = Partial<
  Record<PromptTemplateValidationField, string>
>;

/** 校验错误的定位顺序：顶部元信息 → 展示信息页签字段 → 模板正文。 */
const PROMPT_TEMPLATE_VALIDATION_ORDER: readonly PromptTemplateValidationField[] = [
  "outputType",
  "group",
  "position",
  "iconKey",
  "labelZh",
  "labelEn",
  "descriptionZh",
  "descriptionEn",
  "template",
];

export function localizeBilingual(text: AdminPromptBilingualText, language: string): string {
  if (language.toLowerCase().startsWith("en")) return text.en || text.zh;
  return text.zh || text.en;
}

/** 提示词正文行数：空文本记 0 行，否则按换行符计行。 */
export function contentLines(text: string): number {
  return text ? text.split("\n").length : 0;
}

export function comparePromptGroups(
  a: Pick<AdminPromptTemplateGroup, "id" | "column" | "order">,
  b: Pick<AdminPromptTemplateGroup, "id" | "column" | "order">,
): number {
  // 复用共享契约的分组排序规则（column、order、id 码点），与服务端目录一致。
  return comparePromptCatalogGroups(a, b);
}

export function sortPromptGroups(
  groups: readonly AdminPromptTemplateGroup[],
): AdminPromptTemplateGroup[] {
  return [...groups].sort(comparePromptGroups);
}

/** 是否存在任一预设菜单投放（决定分组与位置是否必填/有效）。 */
export function hasMenuPlacement(placements: readonly PromptSurface[]): boolean {
  return placements.some((surface) => isPromptMenuSurface(surface));
}

/** 按统一目录规则排序模板：分组顺序 → 组内 order/id → 未分组按 id 排在最后。 */
export function sortPromptTemplates(
  templates: readonly AdminPromptTemplate[],
  groups: readonly AdminPromptTemplateGroup[],
): AdminPromptTemplate[] {
  const groupRank = new Map(sortPromptGroups(groups).map((group, index) => [group.id, index]));
  return [...templates].sort((a, b) => comparePromptCatalogTemplates(a, b, groupRank));
}

function sortGroupMembers<T extends Pick<AdminPromptTemplate, "id" | "group" | "order">>(
  templates: readonly T[],
  groupId: string,
): T[] {
  const groupRank = new Map([[groupId, 0]]);
  return [...templates].sort((a, b) => comparePromptCatalogTemplates(a, b, groupRank));
}

/** 目标分组内除 excludeId 外的模板数量，即追加到该组末尾时的插入位置。 */
export function appendTemplatePosition(
  templates: readonly Pick<AdminPromptTemplate, "id" | "group">[],
  groupId: string,
  excludeId?: string | null,
): number {
  return templates.filter(
    (template) => template.group === groupId && template.id !== excludeId,
  ).length;
}

/** 模板在其所属分组有序列表中的位置（0 起始）；未分组返回 null。 */
export function templatePosition(
  template: Pick<AdminPromptTemplate, "id" | "group" | "order">,
  templates: readonly Pick<AdminPromptTemplate, "id" | "group" | "order">[],
): number | null {
  if (template.group === null) return null;
  const members = sortGroupMembers(
    templates.filter((item) => item.group === template.group),
    template.group,
  );
  const index = members.findIndex((item) => item.id === template.id);
  return index >= 0 ? index : members.length;
}

/**
 * 草稿不变量：无任何预设菜单投放时，分组与位置必须为空。
 * 编辑器切换投放与草稿签名都经过这里，避免隐藏字段残留导致 dirty 误判或写入不一致。
 */
export function normalizePromptTemplateDraft(draft: PromptTemplateDraft): PromptTemplateDraft {
  if (hasMenuPlacement(draft.placements)) return draft;
  if (draft.group === "" && draft.position === null) return draft;
  return { ...draft, group: "", position: null };
}

export function draftFromTemplate(
  template: AdminPromptTemplate,
  templates: readonly Pick<AdminPromptTemplate, "id" | "group" | "order">[],
): PromptTemplateDraft {
  const placements = normalizePromptPlacements(template.placements);
  const hasMenu = hasMenuPlacement(placements);
  const group = hasMenu ? (template.group ?? "") : "";
  const position =
    hasMenu && group
      ? templatePosition(
          { id: template.id, group, order: template.order },
          templates,
        )
      : null;
  return {
    id: template.id,
    outputType: template.outputType,
    group,
    label: { ...template.label },
    description: { ...template.description },
    position,
    iconKey: isPromptIconKey(template.iconKey) ? template.iconKey : DEFAULT_PROMPT_ICON_KEY,
    placements,
    template: template.template,
    isBuiltin: template.isBuiltin,
  };
}

export function createDefaultDraft(
  groups: readonly AdminPromptTemplateGroup[],
  templates: readonly AdminPromptTemplate[],
): PromptTemplateDraft {
  const sorted = sortPromptGroups(groups);
  const groupId = sorted[0]?.id ?? "";
  const hasGroups = groupId !== "";
  return {
    id: "",
    outputType: "image",
    group: groupId,
    label: { zh: "", en: "" },
    description: { zh: "", en: "" },
    position: hasGroups ? appendTemplatePosition(templates, groupId) : null,
    iconKey: DEFAULT_PROMPT_ICON_KEY,
    // 无任何分组时默认不投放菜单，仍可创建仅工具栏/未投放模板
    placements: hasGroups ? ["image-preset-menu"] : [],
    template: "",
    isBuiltin: false,
  };
}

export function createDuplicateDraft(
  source: AdminPromptTemplate,
  templates: readonly AdminPromptTemplate[],
): PromptTemplateDraft {
  const draft = draftFromTemplate(source, templates);
  const zhSuffix = i18n.getFixedT("zh")("admin.promptTemplates.duplicateLabelSuffix");
  const enSuffix = i18n.getFixedT("en")("admin.promptTemplates.duplicateLabelSuffix");
  return {
    ...draft,
    id: "",
    label: { zh: `${source.label.zh}${zhSuffix}`, en: `${source.label.en}${enSuffix}` },
    position: draft.group ? appendTemplatePosition(templates, draft.group) : null,
    isBuiltin: false,
  };
}

export function draftSignature(draft: PromptTemplateDraft): string {
  const normalized = normalizePromptTemplateDraft(draft);
  return JSON.stringify({
    id: normalized.id,
    outputType: normalized.outputType,
    group: normalized.group,
    label: normalized.label,
    description: normalized.description,
    position: normalized.position,
    iconKey: normalized.iconKey,
    placements: normalizePromptPlacements(normalized.placements),
    template: normalized.template,
    isBuiltin: normalized.isBuiltin,
  });
}

export function validateTemplateDraft(
  draft: PromptTemplateDraft,
  groups: readonly AdminPromptTemplateGroup[],
  t: TFunction,
): PromptTemplateDraftErrors {
  const errors: PromptTemplateDraftErrors = {};
  if (!isPromptOutputType(draft.outputType)) {
    errors.outputType = t("admin.promptTemplates.validation.outputType");
  }
  const needsMenuGroup = hasMenuPlacement(draft.placements);
  if (needsMenuGroup) {
    if (!draft.group || !groups.some((group) => group.id === draft.group)) {
      errors.group = t("admin.promptTemplates.validation.groupRequired");
    }
    if (
      draft.position === null ||
      !Number.isInteger(draft.position) ||
      draft.position < 0 ||
      draft.position > PROMPT_CATALOG_ORDER_MAX
    ) {
      errors.position = t("admin.promptTemplates.validation.positionInvalid");
    }
  }
  if (!draft.label.zh.trim()) {
    errors.labelZh = t("admin.promptTemplates.validation.labelZhRequired");
  }
  if (!draft.label.en.trim()) {
    errors.labelEn = t("admin.promptTemplates.validation.labelEnRequired");
  }
  if (!draft.description.zh.trim()) {
    errors.descriptionZh = t("admin.promptTemplates.validation.descriptionZhRequired");
  }
  if (!draft.description.en.trim()) {
    errors.descriptionEn = t("admin.promptTemplates.validation.descriptionEnRequired");
  }
  if (!isPromptIconKey(draft.iconKey)) {
    errors.iconKey = t("admin.promptTemplates.validation.iconRequired");
  }
  if (!draft.template.trim()) {
    errors.template = t("admin.promptTemplates.validation.templateRequired");
  }
  return errors;
}

export function firstPromptTemplateValidationField(
  errors: PromptTemplateDraftErrors,
): PromptTemplateValidationField | null {
  return PROMPT_TEMPLATE_VALIDATION_ORDER.find((field) => errors[field]) ?? null;
}

export function draftToWriteInput(draft: PromptTemplateDraft): AdminPromptTemplateWriteInput {
  const iconKey = isPromptIconKey(draft.iconKey) ? draft.iconKey : DEFAULT_PROMPT_ICON_KEY;
  const needsMenuGroup = hasMenuPlacement(draft.placements);
  return {
    group: needsMenuGroup ? draft.group : null,
    label: { zh: draft.label.zh.trim(), en: draft.label.en.trim() },
    description: { zh: draft.description.zh.trim(), en: draft.description.en.trim() },
    iconKey,
    position: needsMenuGroup ? draft.position : null,
    placements: normalizePromptPlacements(draft.placements),
    template: draft.template,
  };
}

export function placeholderLabelOf(key: string, t: TFunction): string {
  const translationKey = `admin.promptTemplates.placeholders.${key}`;
  return t(translationKey, { defaultValue: key });
}

export function outputLabelOf(outputType: PromptOutputType, t: TFunction): string {
  return t(`admin.promptTemplates.output.${outputType}`);
}

/** 搜索匹配：名称/英文名/ID/说明/正文/分组名/产物与图标/已投放入口名称与行为关键词（中英文）。 */
export function templateMatchesQuery(
  template: AdminPromptTemplate,
  group: AdminPromptTemplateGroup | undefined,
  query: string,
  t: TFunction,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const outputLabel = outputLabelOf(template.outputType, t);
  const surfaceKeywords = template.placements.flatMap((surfaceId) => {
    if (!isPromptSurface(surfaceId)) return [surfaceId];
    const base = `admin.promptTemplates.surfaces.${surfaceId}`;
    return [
      t(`${base}.title`),
      t(`${base}.short`),
      t(`${base}.menu`),
      t(`${base}.behavior`, { output: outputLabel }),
      t(`${base}.keywords`),
    ];
  });
  const haystack = [
    template.id,
    template.outputType,
    outputLabel,
    template.iconKey,
    template.label.zh,
    template.label.en,
    template.description.zh,
    template.description.en,
    template.template,
    group?.label.zh ?? "",
    group?.label.en ?? "",
    ...surfaceKeywords,
  ]
    .filter(Boolean)
    .join("\n")
    .toLowerCase();
  return haystack.includes(q);
}
