"use client";

import {
  comparePromptCatalogTemplates,
  isPromptMenuSurface,
  isPromptOutputType,
  normalizePromptPlacements,
  PROMPT_CATALOG_ORDER_MAX,
  PROMPT_ICON_KEYS,
  PROMPT_OUTPUT_TYPES,
  PROMPT_SURFACE_IDS,
  type PromptIconKey,
  type PromptOutputType,
  type PromptSurface,
} from "@leosa/shared/prompt-catalog";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  InfoCircleOutlined,
  LockOutlined,
  PROMPT_TEMPLATE_ICON_COMPONENTS,
  promptTemplateIconOf,
  SwapOutlined,
  Wand2,
  WarningOutlined,
} from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import { adminApi, adminErrorMessage } from "../api";
import { formatCount, parseFiniteNumber } from "../format";
import {
  comparePromptGroups,
  createDefaultDraft,
  createDuplicateDraft,
  draftFromTemplate,
  draftSignature,
  draftToWriteInput,
  firstPromptTemplateValidationField,
  hasMenuPlacement,
  iconLabelOf,
  localizeBilingual,
  nextTemplateOrder,
  normalizePromptTemplateDraft,
  outputLabelOf,
  type PromptTemplateDraft,
  type PromptTemplateEditorMode,
  type PromptTemplateValidationField,
  sortPromptGroups,
  validateTemplateDraft,
} from "../prompt-templates-meta";
import type {
  AdminPromptBilingualText,
  AdminPromptTemplate,
  AdminPromptTemplateGroup,
} from "../types";

interface Props {
  mode: PromptTemplateEditorMode;
  sourceId: string | null;
  groups: readonly AdminPromptTemplateGroup[];
  templates: readonly AdminPromptTemplate[];
  onClose: () => void;
  onSaved: (template: AdminPromptTemplate) => Promise<void> | void;
}

type AsideTab = "display" | "preview" | "usage";

const FIELD_ELEMENT_IDS: Record<PromptTemplateValidationField, string> = {
  outputType: "prompt-editor-output",
  group: "prompt-editor-group",
  order: "prompt-editor-order",
  labelZh: "prompt-editor-label-zh",
  labelEn: "prompt-editor-label-en",
  descriptionZh: "prompt-editor-desc-zh",
  descriptionEn: "prompt-editor-desc-en",
  iconKey: "prompt-editor-icon-group",
  template: "prompt-editor-template",
};

/** 展示信息字段位于右侧「展示信息」页签，校验失败时先切回该页签再定位。 */
const DISPLAY_TAB_FIELDS: ReadonlySet<PromptTemplateValidationField> = new Set([
  "iconKey",
  "labelZh",
  "labelEn",
  "descriptionZh",
  "descriptionEn",
]);

const FIELD_ERROR_CLASS = "mt-1 text-[11px] leading-snug text-destructive";

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className={FIELD_ERROR_CLASS}>
      {message}
    </p>
  );
}

interface PreviewTemplate {
  id: string;
  outputType: PromptOutputType;
  group: string | null;
  label: AdminPromptBilingualText;
  description: AdminPromptBilingualText;
  order: number | null;
  iconKey: string;
  placements: PromptSurface[];
  isDraft: boolean;
}

function contentLines(text: string): number {
  return text ? text.split("\n").length : 0;
}

interface PreviewMenuColumn {
  column: number;
  groups: Array<{ group: AdminPromptTemplateGroup; entries: PreviewTemplate[] }>;
}

function buildMenuColumns(
  templates: readonly PreviewTemplate[],
  surface: PromptSurface,
  groups: readonly AdminPromptTemplateGroup[],
  groupRank: ReadonlyMap<string, number>,
): PreviewMenuColumn[] {
  const groupById = new Map(groups.map((group) => [group.id, group]));
  const columnMap = new Map<
    number,
    Map<string, { group: AdminPromptTemplateGroup; entries: PreviewTemplate[] }>
  >();
  for (const entry of templates) {
    if (!entry.placements.includes(surface)) continue;
    // 菜单条目只按投放入口过滤，不按产物类型限制；未分组条目（异常）不进入菜单
    if (entry.group === null) continue;
    const group = groupById.get(entry.group);
    if (!group) continue;
    if (!columnMap.has(group.column)) columnMap.set(group.column, new Map());
    const columnGroups = columnMap.get(group.column)!;
    if (!columnGroups.has(group.id)) columnGroups.set(group.id, { group, entries: [] });
    columnGroups.get(group.id)!.entries.push(entry);
  }
  return [...columnMap.entries()]
    .sort(([a], [b]) => a - b)
    .map(([column, columnGroups]) => ({
      column,
      groups: [...columnGroups.values()]
        .sort((a, b) => comparePromptGroups(a.group, b.group))
        .map((item) => ({
          group: item.group,
          // 与服务端公开目录共用同一排序规则，避免非法/未填排序时预览顺序分叉
          entries: [...item.entries].sort((a, b) =>
            comparePromptCatalogTemplates(a, b, groupRank),
          ),
        })),
    }));
}

/** 画布模板编辑抽屉：元信息、投放位置、正文与展示信息/入口预览/引用方式三页签。 */
export function AdminPromptTemplateEditorSheet({
  mode,
  sourceId,
  groups,
  templates,
  onClose,
  onSaved,
}: Props) {
  const { t, i18n } = useTranslation();

  const source =
    mode !== "create" && sourceId
      ? templates.find((template) => template.id === sourceId) ?? null
      : null;

  const [draft, setDraft] = useState<PromptTemplateDraft>(() => {
    if (mode === "edit" && source) return draftFromTemplate(source);
    if (mode === "duplicate" && source) return createDuplicateDraft(source, templates);
    return createDefaultDraft(groups, templates);
  });
  const [baseline] = useState(() => draftSignature(draft));
  // 编辑目标由挂载时固定的 sourceId 决定：后台刷新导致模板从实时列表消失时，
  // 保存仍应更新原 ID 并暴露服务端 404，而不是退化为新建。
  const originalId = mode === "edit" ? sourceId : null;
  const baseName = source ? localizeBilingual(source.label, i18n.language) : "";

  const [asideTab, setAsideTab] = useState<AsideTab>("display");
  const [saveAttempted, setSaveAttempted] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{
    field: PromptTemplateValidationField;
    seq: number;
  } | null>(null);
  const [handledFocusSeq, setHandledFocusSeq] = useState(0);
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);

  const dirty = draftSignature(draft) !== baseline;
  const validationErrors = validateTemplateDraft(draft, groups, t);
  const fieldError = (field: PromptTemplateValidationField) =>
    saveAttempted ? validationErrors[field] : undefined;
  const outputTypeError = fieldError("outputType");
  const groupError = fieldError("group");
  const orderError = fieldError("order");
  const labelZhError = fieldError("labelZh");
  const labelEnError = fieldError("labelEn");
  const descriptionZhError = fieldError("descriptionZh");
  const descriptionEnError = fieldError("descriptionEn");
  const iconKeyError = fieldError("iconKey");
  const templateError = fieldError("template");
  const sortedGroups = sortPromptGroups(groups);
  const outputLabel = outputLabelOf(draft.outputType, t);
  const identityLabel = t(
    draft.isBuiltin
      ? "admin.promptTemplates.editor.builtinIdentity"
      : "admin.promptTemplates.editor.customIdentity",
  );
  const draftDisplayName =
    localizeBilingual(draft.label, i18n.language).trim() ||
    t("admin.promptTemplates.editor.preview.unnamed");
  const tokenId = draft.id.trim();
  const tokenDisplay = tokenId
    ? `@[preset:${tokenId}]`
    : t("admin.promptTemplates.editor.tokenPending");
  const draftHasMenuPlacement = hasMenuPlacement(draft.placements);

  const titleKey =
    mode === "edit"
      ? "admin.promptTemplates.editor.editTitle"
      : mode === "duplicate"
        ? "admin.promptTemplates.editor.duplicateTitle"
        : "admin.promptTemplates.editor.createTitle";
  const description =
    mode === "edit"
      ? t("admin.promptTemplates.editor.editDesc", {
          name: draftDisplayName,
          output: outputLabel,
          identity: identityLabel,
        })
      : mode === "duplicate"
        ? t("admin.promptTemplates.editor.duplicateDesc", { name: baseName })
        : t("admin.promptTemplates.editor.createDesc");

  // 校验失败定位：页签内容由 Radix Tabs 延迟挂载，通过回调 ref 在目标字段出现时/请求更新时聚焦并滚动。
  const focusHandler =
    (field: PromptTemplateValidationField) => (node: HTMLElement | null) => {
      if (!node || !focusRequest || focusRequest.field !== field) return;
      if (handledFocusSeq >= focusRequest.seq) return;
      setHandledFocusSeq(focusRequest.seq);
      const target =
        node.querySelector<HTMLElement>(`#${FIELD_ELEMENT_IDS[field]}`) ?? node;
      target.scrollIntoView?.({ block: "center" });
      target.focus();
    };

  const updateDraft = (updater: (prev: PromptTemplateDraft) => PromptTemplateDraft) => {
    setDraft((prev) => updater(prev));
    setServerError(null);
  };

  const setField = <K extends keyof PromptTemplateDraft>(
    key: K,
    value: PromptTemplateDraft[K],
  ) => {
    updateDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleOutputTypeChange = (value: string) => {
    if (!isPromptOutputType(value)) return;
    // 产物类型只决定画布使用形态/派生节点类型，不限制投放位置，切换时保留已选投放
    updateDraft((prev) => ({ ...prev, outputType: value }));
  };

  const handleGroupChange = (value: string) => {
    if (!groups.some((group) => group.id === value)) return;
    updateDraft((prev) => ({
      ...prev,
      group: value,
      order:
        prev.group === value
          ? prev.order
          : String(nextTemplateOrder(templates, value, originalId)),
    }));
  };

  const togglePlacement = (surface: PromptSurface, checked: boolean) => {
    updateDraft((prev) => {
      const placements = checked
        ? normalizePromptPlacements([...prev.placements, surface])
        : prev.placements.filter((item) => item !== surface);
      // 取消全部预设菜单投放后分组与排序立即置空（与写入契约一致，避免隐藏字段导致 dirty 误判）
      if (!hasMenuPlacement(placements)) {
        return normalizePromptTemplateDraft({ ...prev, placements });
      }
      if (checked && isPromptMenuSurface(surface)) {
        // 首次勾选预设菜单时补齐默认分组与下一个排序，避免出现空白必填项
        if (!prev.group) {
          const firstGroup = sortedGroups[0];
          if (firstGroup) {
            return normalizePromptTemplateDraft({
              ...prev,
              placements,
              group: firstGroup.id,
              order: String(nextTemplateOrder(templates, firstGroup.id, originalId)),
            });
          }
        } else if (!prev.order.trim()) {
          return normalizePromptTemplateDraft({
            ...prev,
            placements,
            order: String(nextTemplateOrder(templates, prev.group, originalId)),
          });
        }
      }
      return normalizePromptTemplateDraft({ ...prev, placements });
    });
  };

  const requestClose = () => {
    if (saving) return;
    if (dirty) {
      setDiscardOpen(true);
      return;
    }
    onClose();
  };

  const handleSave = async () => {
    if (saving) return;
    setSaveAttempted(true);
    setServerError(null);
    const firstInvalidField = firstPromptTemplateValidationField(validationErrors);
    if (firstInvalidField) {
      if (DISPLAY_TAB_FIELDS.has(firstInvalidField)) setAsideTab("display");
      setFocusRequest((prev) => ({
        field: firstInvalidField,
        seq: (prev?.seq ?? 0) + 1,
      }));
      return;
    }
    setSaving(true);
    try {
      const writeInput = draftToWriteInput(draft);
      const result =
        mode === "edit" && originalId
          ? await adminApi.updatePromptTemplate(originalId, writeInput)
          : await adminApi.createPromptTemplate({
              ...writeInput,
              outputType: draft.outputType,
            });
      await onSaved(result.template);
    } catch (error) {
      setServerError(adminErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  // 入口预览：按当前草稿实时构建
  const previewTemplates: PreviewTemplate[] = [
    ...templates
      .filter((template) => template.id !== draft.id.trim())
      .map((template) => ({
        id: template.id,
        outputType: template.outputType,
        group: template.group,
        label: template.label,
        description: template.description,
        order: template.order,
        iconKey: template.iconKey,
        placements: template.placements,
        isDraft: false,
      })),
    {
      id: draft.id.trim(),
      outputType: draft.outputType,
      group: draftHasMenuPlacement && draft.group ? draft.group : null,
      label: draft.label,
      description: draft.description,
      order:
        draftHasMenuPlacement && draft.order.trim() ? Number(draft.order) || 0 : null,
      iconKey: draft.iconKey,
      placements: draft.placements,
      isDraft: true,
    },
  ];
  const previewGroupRank = new Map(sortedGroups.map((group, index) => [group.id, index]));
  const orderedPreviewTemplates = [...previewTemplates].sort((a, b) =>
    comparePromptCatalogTemplates(a, b, previewGroupRank),
  );
  const menuColumnsBySurface = new Map<PromptSurface, PreviewMenuColumn[]>();
  for (const surface of PROMPT_SURFACE_IDS) {
    if (!isPromptMenuSurface(surface)) continue;
    menuColumnsBySurface.set(
      surface,
      buildMenuColumns(orderedPreviewTemplates, surface, groups, previewGroupRank),
    );
  }

  const surfaceTitle = (surface: PromptSurface) =>
    t(`admin.promptTemplates.surfaces.${surface}.title`);
  const surfaceBehavior = (surface: PromptSurface) =>
    t(`admin.promptTemplates.surfaces.${surface}.behavior`, { output: outputLabel });
  const surfaceUsage = (surface: PromptSurface) =>
    t(`admin.promptTemplates.surfaces.${surface}.usage`);
  const listSeparator = i18n.language.toLowerCase().startsWith("en") ? ", " : "、";

  const groupById = new Map(groups.map((group) => [group.id, group]));
  const selectedGroup = draft.group ? groupById.get(draft.group) : undefined;
  const usagePlacements = normalizePromptPlacements(draft.placements).map(surfaceUsage);
  const orderText = draft.order.trim();
  const usageGroupOrderText = !draftHasMenuPlacement
    ? t("admin.promptTemplates.editor.usage.noMenuGroup")
    : `${
        selectedGroup
          ? t("admin.promptTemplates.editor.usage.groupValue", {
              group: localizeBilingual(selectedGroup.label, i18n.language),
              column: selectedGroup.column,
              groupOrder: selectedGroup.order,
            })
          : t("admin.promptTemplates.editor.usage.noGroup")
      }${
        orderText
          ? t("admin.promptTemplates.editor.usage.templateOrder", { order: orderText })
          : ""
      }${t("admin.promptTemplates.editor.usage.orderSuffix")}`;

  return (
    <>
      <Sheet
        open
        onOpenChange={(nextOpen) => {
          if (!nextOpen) requestClose();
        }}
      >
        <SheetContent side="right" width="min(980px, 96vw)" className="gap-0 p-0">
          <SheetHeader className="gap-1 border-b px-5 py-4 pr-12">
            <SheetTitle className="text-base">{t(titleKey)}</SheetTitle>
            <SheetDescription>{description}</SheetDescription>
          </SheetHeader>

          <div className="scrollbar-ui scrollbar-ui-stable min-h-0 flex-1 overflow-y-auto px-5 py-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <div className="min-w-0" ref={focusHandler("outputType")}>
                <label htmlFor="prompt-editor-output" className="mb-1 block text-xs font-medium">
                  {t("admin.promptTemplates.editor.outputType")}
                </label>
                <Select
                  value={draft.outputType}
                  disabled={mode === "edit" || saving}
                  onValueChange={handleOutputTypeChange}
                >
                  <SelectTrigger
                    id="prompt-editor-output"
                    size="sm"
                    className="w-full text-[13px]"
                    aria-label={t("admin.promptTemplates.editor.outputType")}
                    aria-invalid={outputTypeError ? true : undefined}
                    aria-describedby={
                      outputTypeError ? "prompt-editor-output-error" : undefined
                    }
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PROMPT_OUTPUT_TYPES.map((value) => (
                      <SelectItem key={value} value={value} className="text-[13px]">
                        {t("admin.promptTemplates.editor.outputTypeOption", {
                          label: outputLabelOf(value, t),
                          value,
                        })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError id="prompt-editor-output-error" message={outputTypeError} />
                <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
                  {t("admin.promptTemplates.editor.outputTypeHint")}
                </p>
              </div>

              {draftHasMenuPlacement ? (
                <>
                  <div className="min-w-0" ref={focusHandler("group")}>
                    <label htmlFor="prompt-editor-group" className="mb-1 block text-xs font-medium">
                      {t("admin.promptTemplates.editor.group")}
                    </label>
                    <Select
                      value={draft.group || undefined}
                      disabled={saving || sortedGroups.length === 0}
                      onValueChange={handleGroupChange}
                    >
                      <SelectTrigger
                        id="prompt-editor-group"
                        size="sm"
                        className="w-full text-[13px]"
                        aria-label={t("admin.promptTemplates.editor.group")}
                        aria-invalid={groupError ? true : undefined}
                        aria-describedby={groupError ? "prompt-editor-group-error" : undefined}
                      >
                        <SelectValue placeholder={t("admin.promptTemplates.editor.groupPlaceholder")} />
                      </SelectTrigger>
                      <SelectContent>
                        {sortedGroups.map((group) => (
                          <SelectItem key={group.id} value={group.id} className="text-[13px]">
                            {group.label.zh} · {group.label.en}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FieldError id="prompt-editor-group-error" message={groupError} />
                  </div>

                  <div className="min-w-0" ref={focusHandler("order")}>
                    <label htmlFor="prompt-editor-order" className="mb-1 block text-xs font-medium">
                      {t("admin.promptTemplates.editor.order")}
                    </label>
                    <NumberInput
                      id="prompt-editor-order"
                      value={parseFiniteNumber(draft.order)}
                      min={1}
                      max={PROMPT_CATALOG_ORDER_MAX}
                      step={1}
                      precision={0}
                      aria-label={t("admin.promptTemplates.editor.order")}
                      aria-invalid={orderError ? true : undefined}
                      aria-describedby={orderError ? "prompt-editor-order-error" : undefined}
                      className="h-8 w-full [&>input]:h-8 [&>input]:text-[13px] [&>input]:tabular-nums"
                      onChange={(next) => setField("order", next === null ? "" : String(next))}
                    />
                    <FieldError id="prompt-editor-order-error" message={orderError} />
                  </div>
                </>
              ) : (
                <div className="flex items-start gap-2 rounded-lg border border-dashed px-3 py-2 text-[11px] leading-relaxed text-muted-foreground sm:col-span-1 xl:col-span-3">
                  <InfoCircleOutlined className="mt-0.5 size-3.5 shrink-0" />
                  <span className="min-w-0">{t("admin.promptTemplates.editor.noMenuGroupHint")}</span>
                </div>
              )}
            </div>

            <section className="mt-4 rounded-lg border p-3.5">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h3 className="text-[13px] font-medium">
                  {t("admin.promptTemplates.editor.placementTitle")}
                </h3>
                <span className="text-[11px] text-muted-foreground">
                  {t("admin.promptTemplates.editor.placementDesc")}
                </span>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {PROMPT_SURFACE_IDS.map((surface) => {
                  const checked = draft.placements.includes(surface);
                  const SurfaceIcon = isPromptMenuSurface(surface) ? Wand2 : SwapOutlined;
                  return (
                    <label
                      key={surface}
                      className={cn(
                        "flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 transition-colors",
                        checked ? "border-primary/45 bg-primary/[0.03]" : "hover:bg-muted/30",
                      )}
                    >
                      <Checkbox
                        checked={checked}
                        aria-label={surfaceTitle(surface)}
                        className="mt-0.5"
                        onCheckedChange={(next) => togglePlacement(surface, next === true)}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <SurfaceIcon className="size-3.5 shrink-0 text-muted-foreground" />
                          <span className="text-[13px] font-medium">{surfaceTitle(surface)}</span>
                        </span>
                        <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">
                          {surfaceBehavior(surface)}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
              <p className="mt-2.5 text-[11px] leading-relaxed text-muted-foreground">
                {t("admin.promptTemplates.editor.placementHint")}
              </p>
            </section>

            <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
              <section className="min-w-0" ref={focusHandler("template")}>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[13px] font-medium">
                      {t("admin.promptTemplates.editor.bodyTitle")}
                    </h3>
                    {dirty && (
                      <span className="rounded-md bg-primary/10 px-1.5 text-[10px] leading-4 font-medium text-primary">
                        {t("admin.promptTemplates.editor.dirtyTag")}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-muted-foreground">
                    {t("admin.promptTemplates.editor.tokenLabel")}{" "}
                    {tokenId ? (
                      <code className="rounded bg-muted px-1 py-0.5 font-mono break-all text-foreground">
                        {tokenDisplay}
                      </code>
                    ) : (
                      <span>{tokenDisplay}</span>
                    )}
                  </span>
                </div>
                <div className="overflow-hidden rounded-lg border">
                  <Textarea
                    id="prompt-editor-template"
                    value={draft.template}
                    spellCheck={false}
                    aria-label={t("admin.promptTemplates.editor.bodyTitle")}
                    aria-invalid={templateError ? true : undefined}
                    aria-describedby={
                      templateError ? "prompt-editor-template-error" : undefined
                    }
                    className="min-h-[360px] resize-y rounded-none border-0 font-mono text-[13px] leading-relaxed shadow-none focus-visible:ring-0"
                    onChange={(event) => setField("template", event.target.value)}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground">
                    <span className="tabular-nums">
                      {t("admin.promptTemplates.editor.bodyStats", {
                        chars: formatCount(draft.template.length),
                        lines: formatCount(contentLines(draft.template)),
                      })}
                    </span>
                    <span>{t("admin.promptTemplates.editor.bodyFootnote")}</span>
                  </div>
                </div>
                <FieldError id="prompt-editor-template-error" message={templateError} />
              </section>

              <aside className="min-w-0">
                <Tabs
                  value={asideTab}
                  onValueChange={(value) => {
                    if (value === "display" || value === "preview" || value === "usage") {
                      setAsideTab(value);
                    }
                  }}
                  className="gap-2"
                >
                  <TabsList
                    aria-label={t("admin.promptTemplates.editor.asideTabsLabel")}
                    className="w-full"
                  >
                    {(["display", "preview", "usage"] as const).map((tab) => (
                      <TabsTrigger key={tab} value={tab} className="px-2 text-xs">
                        {t(`admin.promptTemplates.editor.asideTabs.${tab}`)}
                      </TabsTrigger>
                    ))}
                  </TabsList>

                  <TabsContent value="display" className="mt-0 min-w-0">
                    <div className="flex flex-col gap-3">
                      <div ref={focusHandler("iconKey")}>
                        <div className="text-xs font-medium">
                          {t("admin.promptTemplates.editor.display.iconLabel")}
                        </div>
                        <div
                          id="prompt-editor-icon-group"
                          tabIndex={-1}
                          aria-invalid={iconKeyError ? true : undefined}
                          aria-describedby={
                            iconKeyError ? "prompt-editor-icon-error" : undefined
                          }
                          className={cn(
                            "mt-1.5 rounded-lg border p-2.5 outline-none",
                            iconKeyError && "border-destructive",
                          )}
                        >
                          <div className="text-[11px] leading-snug text-muted-foreground">
                            {t("admin.promptTemplates.editor.display.iconGroupLabel")}
                          </div>
                          <div className="mt-2 grid grid-cols-3 gap-1.5">
                            {PROMPT_ICON_KEYS.map((key: PromptIconKey) => {
                              const Icon = PROMPT_TEMPLATE_ICON_COMPONENTS[key];
                              const label = t(`admin.promptTemplates.icons.${key}`);
                              const selected = draft.iconKey === key;
                              return (
                                <button
                                  key={key}
                                  type="button"
                                  aria-pressed={selected}
                                  aria-label={t(
                                    "admin.promptTemplates.editor.display.selectIconAria",
                                    { label },
                                  )}
                                  onClick={() => setField("iconKey", key)}
                                  className={cn(
                                    "flex cursor-pointer flex-col items-center gap-1 rounded-md border px-1 py-2 text-[10px] transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                                    selected
                                      ? "border-primary bg-primary/10 text-primary"
                                      : "border-transparent bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground",
                                  )}
                                >
                                  <Icon className="shrink-0" style={{ fontSize: 18 }} />
                                  <span className="max-w-full truncate">{label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                        <FieldError id="prompt-editor-icon-error" message={iconKeyError} />
                        <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                          {t("admin.promptTemplates.editor.display.iconHint")}
                        </p>
                      </div>

                      <div className="min-w-0" ref={focusHandler("labelZh")}>
                        <label
                          htmlFor="prompt-editor-label-zh"
                          className="mb-1 block text-xs font-medium"
                        >
                          {t("admin.promptTemplates.editor.display.labelZh")}
                        </label>
                        <Input
                          id="prompt-editor-label-zh"
                          value={draft.label.zh}
                          autoComplete="off"
                          placeholder={t("admin.promptTemplates.editor.display.labelZhPlaceholder")}
                          aria-invalid={labelZhError ? true : undefined}
                          aria-describedby={
                            labelZhError ? "prompt-editor-label-zh-error" : undefined
                          }
                          className="h-8 text-[13px]"
                          onChange={(event) =>
                            setField("label", { ...draft.label, zh: event.target.value })
                          }
                        />
                        <FieldError id="prompt-editor-label-zh-error" message={labelZhError} />
                      </div>
                      <div className="min-w-0" ref={focusHandler("labelEn")}>
                        <label
                          htmlFor="prompt-editor-label-en"
                          className="mb-1 block text-xs font-medium"
                        >
                          {t("admin.promptTemplates.editor.display.labelEn")}
                        </label>
                        <Input
                          id="prompt-editor-label-en"
                          value={draft.label.en}
                          autoComplete="off"
                          placeholder={t("admin.promptTemplates.editor.display.labelEnPlaceholder")}
                          aria-invalid={labelEnError ? true : undefined}
                          aria-describedby={
                            labelEnError ? "prompt-editor-label-en-error" : undefined
                          }
                          className="h-8 text-[13px]"
                          onChange={(event) =>
                            setField("label", { ...draft.label, en: event.target.value })
                          }
                        />
                        <FieldError id="prompt-editor-label-en-error" message={labelEnError} />
                      </div>
                      <div className="min-w-0" ref={focusHandler("descriptionZh")}>
                        <label
                          htmlFor="prompt-editor-desc-zh"
                          className="mb-1 block text-xs font-medium"
                        >
                          {t("admin.promptTemplates.editor.display.descZh")}
                        </label>
                        <Textarea
                          id="prompt-editor-desc-zh"
                          rows={2}
                          value={draft.description.zh}
                          placeholder={t("admin.promptTemplates.editor.display.descZhPlaceholder")}
                          aria-invalid={descriptionZhError ? true : undefined}
                          aria-describedby={
                            descriptionZhError ? "prompt-editor-desc-zh-error" : undefined
                          }
                          className="min-h-[60px] resize-y text-[13px]"
                          onChange={(event) =>
                            setField("description", {
                              ...draft.description,
                              zh: event.target.value,
                            })
                          }
                        />
                        <FieldError
                          id="prompt-editor-desc-zh-error"
                          message={descriptionZhError}
                        />
                      </div>
                      <div className="min-w-0" ref={focusHandler("descriptionEn")}>
                        <label
                          htmlFor="prompt-editor-desc-en"
                          className="mb-1 block text-xs font-medium"
                        >
                          {t("admin.promptTemplates.editor.display.descEn")}
                        </label>
                        <Textarea
                          id="prompt-editor-desc-en"
                          rows={2}
                          value={draft.description.en}
                          placeholder={t("admin.promptTemplates.editor.display.descEnPlaceholder")}
                          aria-invalid={descriptionEnError ? true : undefined}
                          aria-describedby={
                            descriptionEnError ? "prompt-editor-desc-en-error" : undefined
                          }
                          className="min-h-[60px] resize-y text-[13px]"
                          onChange={(event) =>
                            setField("description", {
                              ...draft.description,
                              en: event.target.value,
                            })
                          }
                        />
                        <FieldError
                          id="prompt-editor-desc-en-error"
                          message={descriptionEnError}
                        />
                      </div>
                    </div>
                  </TabsContent>

                  <TabsContent value="preview" className="mt-0 min-w-0">
                    <div className="flex flex-col gap-2.5">
                      <div className="flex items-start gap-2 rounded-lg border bg-muted/30 px-2.5 py-2 text-[11px] leading-relaxed">
                        <InfoCircleOutlined className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                        <div className="min-w-0">
                          <div className="font-medium">
                            {t("admin.promptTemplates.editor.preview.noteTitle")}
                          </div>
                          <div className="mt-0.5 text-muted-foreground">
                            {t("admin.promptTemplates.editor.preview.noteBody")}
                          </div>
                        </div>
                      </div>

                      {PROMPT_SURFACE_IDS.map((surface) => {
                        const placed = draft.placements.includes(surface);
                        const isQuick = !isPromptMenuSurface(surface);
                        const menuColumns = menuColumnsBySurface.get(surface) ?? [];
                        const quickTemplates = isQuick
                          ? orderedPreviewTemplates.filter((entry) =>
                              entry.placements.includes(surface),
                            )
                          : [];
                        const SurfaceIcon = isQuick ? SwapOutlined : Wand2;
                        return (
                          <div
                            key={surface}
                            className={cn(
                              "rounded-lg border p-2.5",
                              !placed && "border-dashed bg-muted/20",
                            )}
                          >
                            <div className="flex items-start gap-2">
                              <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                                <SurfaceIcon className="size-3.5" />
                              </span>
                              <div className="min-w-0">
                                <div className="text-xs font-medium">{surfaceTitle(surface)}</div>
                                <div className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                                  {surfaceBehavior(surface)}
                                </div>
                              </div>
                            </div>

                            {!placed ? (
                              <div className="mt-2 rounded-md border border-dashed bg-background/60 px-2.5 py-2 text-[11px] text-muted-foreground">
                                {t("admin.promptTemplates.editor.preview.unplaced")}
                              </div>
                            ) : isQuick ? (
                              <div className="mt-2.5 rounded-md border bg-background p-2.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {quickTemplates.map((entry) => {
                                    const EntryIcon = promptTemplateIconOf(entry.iconKey);
                                    const entryLabel =
                                      localizeBilingual(entry.label, i18n.language).trim() ||
                                      entry.id ||
                                      t("admin.promptTemplates.editor.preview.unnamed");
                                    return (
                                      <span
                                        key={`${entry.id}-${entry.isDraft ? "draft" : "saved"}`}
                                        aria-label={entryLabel}
                                        title={entryLabel}
                                        className={cn(
                                          "inline-flex size-8 shrink-0 items-center justify-center rounded-md border bg-background shadow-xs",
                                          entry.isDraft &&
                                            "border-primary bg-primary/5 text-primary",
                                        )}
                                      >
                                        <EntryIcon style={{ fontSize: 16 }} />
                                      </span>
                                    );
                                  })}
                                </div>
                                <div className="mt-2 flex flex-col gap-1 text-[11px] leading-relaxed">
                                  {quickTemplates.map((entry) => {
                                    const entryLabel =
                                      localizeBilingual(entry.label, i18n.language).trim() ||
                                      entry.id ||
                                      t("admin.promptTemplates.editor.preview.unnamed");
                                    return (
                                      <div
                                        key={`${entry.id}-${entry.isDraft ? "draft" : "saved"}-label`}
                                        className="min-w-0"
                                      >
                                        <span className="font-medium">
                                          {t("admin.promptTemplates.editor.preview.quickHoverLabel")}
                                        </span>{" "}
                                        <span
                                          className={cn(
                                            "text-muted-foreground",
                                            entry.isDraft && "font-medium text-primary",
                                          )}
                                        >
                                          {entryLabel}
                                        </span>
                                      </div>
                                    );
                                  })}
                                </div>
                                <div className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                                  {t("admin.promptTemplates.editor.preview.quickBehavior")}
                                </div>
                              </div>
                            ) : (
                              <div className="mt-2.5 rounded-md border bg-background p-2">
                                {menuColumns.length === 0 ? (
                                  <div className="px-1 py-2 text-[11px] text-muted-foreground">
                                    {t("admin.promptTemplates.editor.preview.menuEmpty")}
                                  </div>
                                ) : (
                                  <div
                                    className="grid gap-2"
                                    style={{
                                      gridTemplateColumns: `repeat(${menuColumns.length}, minmax(0, 1fr))`,
                                    }}
                                  >
                                    {menuColumns.map((column) => (
                                      <div
                                        key={column.column}
                                        className="flex min-w-0 flex-col gap-2"
                                      >
                                        {column.groups.map(({ group, entries }) => (
                                          <div key={group.id} className="min-w-0">
                                            <div className="mb-1 px-1 text-[11px] font-medium text-muted-foreground">
                                              {localizeBilingual(group.label, i18n.language)}
                                            </div>
                                            <div className="flex flex-col gap-1">
                                              {entries.map((entry) => {
                                                const ItemIcon = promptTemplateIconOf(
                                                  entry.iconKey,
                                                );
                                                const itemLabel =
                                                  localizeBilingual(
                                                    entry.label,
                                                    i18n.language,
                                                  ).trim() ||
                                                  entry.id ||
                                                  t("admin.promptTemplates.editor.preview.unnamed");
                                                const itemDesc = localizeBilingual(
                                                  entry.description,
                                                  i18n.language,
                                                ).trim();
                                                return (
                                                  <div
                                                    key={`${entry.id}-${entry.isDraft ? "draft" : "saved"}`}
                                                    className={cn(
                                                      "flex min-w-0 items-start gap-1.5 rounded-md border px-1.5 py-1.5",
                                                      entry.isDraft
                                                        ? "border-primary bg-primary/5"
                                                        : "border-transparent",
                                                    )}
                                                  >
                                                    <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded bg-muted text-muted-foreground">
                                                      <ItemIcon style={{ fontSize: 14 }} />
                                                    </span>
                                                    <div className="min-w-0">
                                                      <div className="truncate text-[11px] font-medium">
                                                        {itemLabel}
                                                      </div>
                                                      {itemDesc && (
                                                        <div className="line-clamp-2 text-[10px] leading-snug break-words text-muted-foreground">
                                                          {itemDesc}
                                                        </div>
                                                      )}
                                                    </div>
                                                  </div>
                                                );
                                              })}
                                            </div>
                                          </div>
                                        ))}
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </TabsContent>

                  <TabsContent value="usage" className="mt-0 min-w-0">
                    <div className="flex flex-col gap-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-medium">
                          <LockOutlined className="size-3.5 text-muted-foreground" />
                          {t("admin.promptTemplates.editor.usage.title")}
                        </div>
                        <span className="rounded-md border px-1.5 text-[10px] leading-4 text-muted-foreground">
                          {t("admin.promptTemplates.editor.usage.readonly")}
                        </span>
                      </div>

                      <dl className="flex flex-col gap-2.5">
                        <div>
                          <dt className="text-[11px] text-muted-foreground">
                            {t("admin.promptTemplates.editor.usage.tokenFormat")}
                          </dt>
                          <dd className="mt-0.5">
                            {tokenId ? (
                              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] break-all">
                                {tokenDisplay}
                              </code>
                            ) : (
                              <span className="text-[11px] leading-relaxed text-muted-foreground">
                                {tokenDisplay}
                              </span>
                            )}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-muted-foreground">
                            {t("admin.promptTemplates.editor.usage.expandById")}
                          </dt>
                          <dd className="mt-0.5 text-[11px] leading-relaxed">
                            {t("admin.promptTemplates.editor.usage.expandByIdValue")}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-muted-foreground">
                            {t("admin.promptTemplates.editor.usage.groupAndOrder")}
                          </dt>
                          <dd className="mt-0.5 text-[11px] leading-relaxed break-words">
                            {usageGroupOrderText}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-muted-foreground">
                            {t("admin.promptTemplates.editor.usage.placements")}
                          </dt>
                          <dd className="mt-0.5 text-[11px] leading-relaxed break-words">
                            {usagePlacements.length > 0
                              ? usagePlacements.join(listSeparator)
                              : t("admin.promptTemplates.editor.usage.noPlacements")}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-muted-foreground">
                            {t("admin.promptTemplates.editor.usage.iconResolution")}
                          </dt>
                          <dd className="mt-0.5 text-[11px] leading-relaxed break-words">
                            {t("admin.promptTemplates.editor.usage.iconResolutionValue", {
                              iconKey: draft.iconKey,
                              label: iconLabelOf(draft.iconKey, t),
                            })}
                          </dd>
                        </div>
                      </dl>

                      <div className="flex items-start gap-2 rounded-lg border bg-muted/30 p-2.5 text-[11px] leading-relaxed text-muted-foreground">
                        <InfoCircleOutlined className="mt-0.5 size-3.5 shrink-0" />
                        <div className="min-w-0">{t("admin.promptTemplates.editor.usage.note")}</div>
                      </div>
                    </div>
                  </TabsContent>
                </Tabs>
              </aside>
            </div>
          </div>

          {serverError && (
            <div
              role="alert"
              className="flex items-start gap-2 border-t border-destructive/30 bg-destructive/5 px-5 py-2.5 text-xs text-destructive"
            >
              <WarningOutlined className="mt-0.5 size-4 shrink-0" />
              <span className="min-w-0 break-words">{serverError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t px-5 py-3">
            <span className={cn("text-xs", dirty ? "text-primary" : "text-muted-foreground")}>
              {t(
                dirty
                  ? "admin.promptTemplates.editor.footerDirty"
                  : "admin.promptTemplates.editor.footerClean",
              )}
            </span>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={saving} onClick={requestClose}>
                {t("admin.promptTemplates.editor.close")}
              </Button>
              <Button
                size="sm"
                loading={saving}
                disabled={saving}
                onClick={() => void handleSave()}
              >
                {t("admin.promptTemplates.editor.save")}
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>

      <ConfirmModal
        global
        open={discardOpen}
        title={t("admin.promptTemplates.editor.discardTitle")}
        content={t("admin.promptTemplates.editor.discardContent")}
        okText={t("admin.promptTemplates.editor.discardConfirm")}
        cancelText={t("admin.promptTemplates.editor.keepEditing")}
        confirmVariant="destructive"
        onOk={() => {
          setDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setDiscardOpen(false)}
      />
    </>
  );
}
