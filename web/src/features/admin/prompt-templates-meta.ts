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
  /** 输入框草稿（字符串），保存前校验并转为整数 */
  order: string;
  iconKey: PromptIconKey;
  placements: PromptSurface[];
  template: string;
  isBuiltin: boolean;
}

export type PromptTemplateEditorMode = "create" | "edit" | "duplicate";

export type PromptTemplateValidationField =
  | "outputType"
  | "group"
  | "order"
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
  "order",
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

/** 是否存在任一预设菜单投放（决定分组与排序是否必填/有效）。 */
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

export function nextTemplateOrder(
  templates: readonly Pick<AdminPromptTemplate, "id" | "group" | "order">[],
  groupId: string,
  excludeId?: string | null,
): number {
  const max = templates
    .filter((template) => template.group === groupId && template.id !== excludeId)
    .reduce((current, template) => Math.max(current, template.order ?? 0), 0);
  return Math.min(max + 1, PROMPT_CATALOG_ORDER_MAX);
}

/**
 * 草稿不变量：无任何预设菜单投放时，分组与排序必须为空。
 * 编辑器切换投放与草稿签名都经过这里，避免隐藏字段残留导致 dirty 误判或写入不一致。
 */
export function normalizePromptTemplateDraft(draft: PromptTemplateDraft): PromptTemplateDraft {
  if (hasMenuPlacement(draft.placements)) return draft;
  if (draft.group === "" && draft.order === "") return draft;
  return { ...draft, group: "", order: "" };
}

export function draftFromTemplate(template: AdminPromptTemplate): PromptTemplateDraft {
  return {
    id: template.id,
    outputType: template.outputType,
    group: template.group ?? "",
    label: { ...template.label },
    description: { ...template.description },
    order: template.order === null ? "" : String(template.order),
    iconKey: isPromptIconKey(template.iconKey) ? template.iconKey : DEFAULT_PROMPT_ICON_KEY,
    placements: normalizePromptPlacements(template.placements),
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
    order: hasGroups ? String(nextTemplateOrder(templates, groupId)) : "",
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
  const draft = draftFromTemplate(source);
  return {
    ...draft,
    id: "",
    label: { zh: `${source.label.zh}（副本）`, en: `${source.label.en} Copy` },
    order: source.group
      ? String(nextTemplateOrder(templates, source.group))
      : "",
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
    order: normalized.order,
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
    const order = Number(draft.order);
    if (
      !draft.order.trim() ||
      !Number.isInteger(order) ||
      order < 1 ||
      order > PROMPT_CATALOG_ORDER_MAX
    ) {
      errors.order = t("admin.promptTemplates.validation.orderInvalid");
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
    order: needsMenuGroup ? Number(draft.order) : null,
    placements: normalizePromptPlacements(draft.placements),
    template: draft.template,
  };
}

export function iconLabelOf(iconKey: string, t: TFunction): string {
  const key = isPromptIconKey(iconKey) ? iconKey : DEFAULT_PROMPT_ICON_KEY;
  return t(`admin.promptTemplates.icons.${key}`);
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
