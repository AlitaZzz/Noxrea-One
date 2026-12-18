"use client";

import {
  comparePromptCatalogTemplates,
  isPromptMenuSurface,
  isPromptOutputType,
  normalizePromptPlacements,
  PROMPT_ICON_KEYS,
  PROMPT_OUTPUT_TYPES,
  PROMPT_SURFACE_IDS,
  type PromptIconKey,
  type PromptSurface,
} from "@leosa/shared/prompt-catalog";
import { createElement, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  InfoCircleOutlined,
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  type SortableCollisionDetection,
  type SortableDragEvent,
  SortableGroup,
  SortableItem,
  SortableOverlay,
  SortableProvider,
  type SortableRect,
} from "@/components/ui/sortable";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import { adminApi, adminErrorMessage } from "../api";
import { formatCount } from "../format";
import {
  appendTemplatePosition,
  createDefaultDraft,
  createDuplicateDraft,
  draftFromTemplate,
  draftSignature,
  draftToWriteInput,
  firstPromptTemplateValidationField,
  hasMenuPlacement,
  localizeBilingual,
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

type AsideTab = "display" | "preview";

const FIELD_ELEMENT_IDS: Record<PromptTemplateValidationField, string> = {
  outputType: "prompt-editor-output",
  group: "prompt-editor-group",
  position: "prompt-editor-preview",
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

function previewEntryLabel(
  entry: Pick<PreviewTemplate, "id" | "label">,
  language: string,
  unnamed: string,
): string {
  return localizeBilingual(entry.label, language).trim() || entry.id || unnamed;
}

function previewEntryDescription(
  entry: Pick<PreviewTemplate, "description">,
  language: string,
): string {
  return localizeBilingual(entry.description, language).trim();
}

function MenuEntryBody({
  iconKey,
  label,
  description,
}: {
  iconKey: string;
  label: string;
  description: string;
}) {
  return (
    <>
      <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded bg-muted text-muted-foreground">
        {createElement(promptTemplateIconOf(iconKey), { style: { fontSize: 14 } })}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[11px] font-medium">{label}</div>
        {description && (
          <div className="line-clamp-2 text-[10px] leading-snug break-words text-muted-foreground">
            {description}
          </div>
        )}
      </div>
    </>
  );
}

function draftSortableId(surface: PromptSurface): string {
  return `draft:${surface}`;
}

function entrySortableId(
  surface: PromptSurface,
  groupId: string,
  templateId: string,
): string {
  return `entry:${surface}:${groupId}:${templateId}`;
}

interface MenuEntrySortableData {
  groupId: string;
  fullIndex: number;
  column: number;
}

function menuEntrySortableData(
  data: Record<string, unknown> | undefined,
): MenuEntrySortableData | null {
  if (!data || data.kind !== "entry") return null;
  const { groupId, fullIndex, column } = data;
  if (
    typeof groupId !== "string" ||
    typeof fullIndex !== "number" ||
    !Number.isInteger(fullIndex) ||
    typeof column !== "number" ||
    !Number.isInteger(column)
  ) {
    return null;
  }
  return { groupId, fullIndex, column };
}

function draftSortableSurface(data: Record<string, unknown> | undefined): PromptSurface | null {
  if (!data || data.kind !== "draft") return null;
  const surface = data.surface;
  return typeof surface === "string" && isPromptMenuSurface(surface) ? surface : null;
}

/**
 * 同一预设菜单内先按浮层中心的横向位置确定目标列，再在该列内选择中心最近的条目。
 * 列范围只由横向布局决定，不会因草稿实时插入而移动，避免跨列等距时目标来回切换；
 * 同列内条目仅受草稿占位影响产生纵向位移，目标位置保持稳定。
 */
const detectMenuEntryOver: SortableCollisionDetection = ({
  activeId,
  activeData,
  activeRect,
  droppables,
}) => {
  const surface = draftSortableSurface(activeData);
  if (!surface || !activeRect) return null;
  const candidates: Array<{
    id: string;
    rect: SortableRect;
    data: MenuEntrySortableData;
  }> = [];
  for (const droppable of droppables) {
    if (droppable.id === activeId) continue;
    if (droppable.data?.surface !== surface) continue;
    const data = menuEntrySortableData(droppable.data);
    if (!data) continue;
    candidates.push({ id: droppable.id, rect: droppable.rect, data });
  }
  if (candidates.length === 0) return null;
  const activeCenterX = activeRect.left + activeRect.width / 2;
  const activeCenterY = activeRect.top + activeRect.height / 2;
  const columnBounds = new Map<number, { left: number; right: number }>();
  for (const candidate of candidates) {
    const bounds = columnBounds.get(candidate.data.column);
    if (!bounds) {
      columnBounds.set(candidate.data.column, {
        left: candidate.rect.left,
        right: candidate.rect.right,
      });
    } else {
      bounds.left = Math.min(bounds.left, candidate.rect.left);
      bounds.right = Math.max(bounds.right, candidate.rect.right);
    }
  }
  let targetColumn: number | null = null;
  let bestColumnDistance = Number.POSITIVE_INFINITY;
  for (const [column, bounds] of columnBounds) {
    const distance =
      activeCenterX < bounds.left
        ? bounds.left - activeCenterX
        : activeCenterX > bounds.right
          ? activeCenterX - bounds.right
          : 0;
    if (
      distance < bestColumnDistance ||
      (distance === bestColumnDistance && (targetColumn === null || column < targetColumn))
    ) {
      bestColumnDistance = distance;
      targetColumn = column;
    }
  }
  let bestId: string | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    if (candidate.data.column !== targetColumn) continue;
    const centerX = candidate.rect.left + candidate.rect.width / 2;
    const centerY = candidate.rect.top + candidate.rect.height / 2;
    const dx = centerX - activeCenterX;
    const dy = centerY - activeCenterY;
    const distance = dx * dx + dy * dy;
    if (distance < bestDistance) {
      bestDistance = distance;
      bestId = candidate.id;
    }
  }
  return bestId;
};

/**
 * 拖动中实时换算目标位置：草稿中心越过参照条目中线即插入其后，否则插入其前；
 * fullIndex 为参照条目在完整分组有序列表（不含草稿）中的索引。
 */
function resolveMenuDropTarget(
  event: SortableDragEvent,
): { groupId: string; position: number } | null {
  const surface = draftSortableSurface(event.activeData);
  if (!surface || !event.activeRect || !event.overRect) return null;
  if (event.overData?.surface !== surface) return null;
  const over = menuEntrySortableData(event.overData);
  if (!over) return null;
  const activeCenterY = event.activeRect.top + event.activeRect.height / 2;
  const overCenterY = event.overRect.top + event.overRect.height / 2;
  return {
    groupId: over.groupId,
    position: activeCenterY < overCenterY ? over.fullIndex : over.fullIndex + 1,
  };
}

interface PreviewGroupList {
  group: AdminPromptTemplateGroup;
  /** 目标分组完整有序兄弟列表（不含当前草稿） */
  siblings: PreviewTemplate[];
  /** 含当前草稿按位置插入后的完整有序列表 */
  entries: PreviewTemplate[];
}

/**
 * 按分组构建完整有序列表：已保存模板按共享目录比较器排序，
 * 当前草稿按草稿位置（0 起始插入索引，越界钳制到末尾）插入所属分组。
 */
function buildPreviewGroupLists(
  sortedGroups: readonly AdminPromptTemplateGroup[],
  savedEntries: readonly PreviewTemplate[],
  draftEntry: PreviewTemplate,
  draftPosition: number | null,
): PreviewGroupList[] {
  return sortedGroups.map((group) => {
    const groupRank = new Map([[group.id, 0]]);
    const siblings = savedEntries
      .filter((entry) => entry.group === group.id)
      .sort((a, b) => comparePromptCatalogTemplates(a, b, groupRank));
    const entries = [...siblings];
    if (draftEntry.group === group.id) {
      const insertIndex = Math.min(
        Math.max(draftPosition ?? siblings.length, 0),
        siblings.length,
      );
      entries.splice(insertIndex, 0, draftEntry);
    }
    return { group, siblings, entries };
  });
}

interface PreviewMenuGroup {
  group: AdminPromptTemplateGroup;
  /** 该预设菜单可见条目（含当前草稿，按目录顺序） */
  entries: PreviewTemplate[];
  /** 目标分组完整有序兄弟列表（不含当前草稿），用于把可见落点换算为插入位置 */
  siblings: PreviewTemplate[];
}

interface PreviewMenuColumn {
  column: number;
  groups: PreviewMenuGroup[];
}

function buildMenuColumns(
  groupLists: readonly PreviewGroupList[],
  surface: PromptSurface,
): PreviewMenuColumn[] {
  const columnMap = new Map<number, PreviewMenuGroup[]>();
  for (const list of groupLists) {
    const entries = list.entries.filter((entry) => entry.placements.includes(surface));
    if (entries.length === 0) continue;
    const columnGroups = columnMap.get(list.group.column) ?? [];
    columnGroups.push({ group: list.group, entries, siblings: list.siblings });
    columnMap.set(list.group.column, columnGroups);
  }
  return [...columnMap.entries()]
    .sort(([a], [b]) => a - b)
    .map(([column, groups]) => ({ column, groups }));
}

/** 画布模板编辑抽屉：元信息、投放位置、正文与展示信息/入口预览两页签。 */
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
    if (mode === "edit" && source) return draftFromTemplate(source, templates);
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
  const dragOriginRef = useRef<{ group: string; position: number | null } | null>(null);

  const dirty = draftSignature(draft) !== baseline;
  const validationErrors = validateTemplateDraft(draft, groups, t);
  const fieldError = (field: PromptTemplateValidationField) =>
    saveAttempted ? validationErrors[field] : undefined;
  const outputTypeError = fieldError("outputType");
  const groupError = fieldError("group");
  const positionError = fieldError("position");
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
  const unnamedPreviewLabel = t("admin.promptTemplates.editor.preview.unnamed");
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
      position:
        prev.group === value && prev.position !== null
          ? prev.position
          : appendTemplatePosition(templates, value, originalId),
    }));
  };

  const togglePlacement = (surface: PromptSurface, checked: boolean) => {
    updateDraft((prev) => {
      const placements = checked
        ? normalizePromptPlacements([...prev.placements, surface])
        : prev.placements.filter((item) => item !== surface);
      // 取消全部预设菜单投放后分组与位置立即置空（与写入契约一致，避免隐藏字段导致 dirty 误判）
      if (!hasMenuPlacement(placements)) {
        return normalizePromptTemplateDraft({ ...prev, placements });
      }
      if (checked && isPromptMenuSurface(surface)) {
        // 首次勾选预设菜单时补齐默认分组与末尾位置，避免出现空白必填项
        if (!prev.group) {
          const firstGroup = sortedGroups[0];
          if (firstGroup) {
            return normalizePromptTemplateDraft({
              ...prev,
              placements,
              group: firstGroup.id,
              position: appendTemplatePosition(templates, firstGroup.id, originalId),
            });
          }
        } else if (prev.position === null) {
          return normalizePromptTemplateDraft({
            ...prev,
            placements,
            position: appendTemplatePosition(templates, prev.group, originalId),
          });
        }
      }
      return normalizePromptTemplateDraft({ ...prev, placements });
    });
  };

  /** 入口预览拖放只修改当前草稿的分组与 0 起始位置，不改变其它模板。 */
  const moveDraftTo = (groupId: string, position: number) => {
    updateDraft((prev) => {
      if (!hasMenuPlacement(prev.placements)) return prev;
      if (prev.group === groupId && prev.position === position) return prev;
      return normalizePromptTemplateDraft({ ...prev, group: groupId, position });
    });
  };

  const handleSortableDragStart = (event: SortableDragEvent) => {
    if (!draftSortableSurface(event.activeData)) return;
    dragOriginRef.current = { group: draft.group, position: draft.position };
  };

  const handleSortableMove = (event: SortableDragEvent) => {
    const target = resolveMenuDropTarget(event);
    if (!target) return;
    moveDraftTo(target.groupId, target.position);
  };

  const handleSortableDragEnd = () => {
    dragOriginRef.current = null;
  };

  const handleSortableDragCancel = () => {
    const origin = dragOriginRef.current;
    dragOriginRef.current = null;
    if (!origin || !origin.group || origin.position === null) return;
    moveDraftTo(origin.group, origin.position);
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
      else if (firstInvalidField === "position") setAsideTab("preview");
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

  // 入口预览：按当前草稿实时构建。两个预设菜单共用同一分组与位置，工具栏快捷按钮只读。
  const draftId = draft.id.trim();
  const draftGroupId = draftHasMenuPlacement && draft.group ? draft.group : null;
  const savedPreviewTemplates: PreviewTemplate[] = templates
    .filter((template) => template.id !== draftId)
    .map((template) => ({
      id: template.id,
      group: template.group,
      label: template.label,
      description: template.description,
      order: template.order,
      iconKey: template.iconKey,
      placements: template.placements,
      isDraft: false,
    }));
  const draftPreviewEntry: PreviewTemplate = {
    id: draftId,
    group: draftGroupId,
    label: draft.label,
    description: draft.description,
    order: null,
    iconKey: draft.iconKey,
    placements: draft.placements,
    isDraft: true,
  };
  const previewGroupLists = buildPreviewGroupLists(
    sortedGroups,
    savedPreviewTemplates,
    draftPreviewEntry,
    draft.position,
  );
  const knownGroupIds = new Set(sortedGroups.map((group) => group.id));
  // 未分组/未知分组模板排在所有分组之后按 id；仅工具栏模板只出现在工具栏预览
  const fallbackPreviewTemplates = [
    ...savedPreviewTemplates.filter(
      (entry) => entry.group === null || !knownGroupIds.has(entry.group),
    ),
    ...(draftPreviewEntry.group === null || !knownGroupIds.has(draftPreviewEntry.group)
      ? [draftPreviewEntry]
      : []),
  ].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const orderedPreviewTemplates: PreviewTemplate[] = [
    ...previewGroupLists.flatMap((list) => list.entries),
    ...fallbackPreviewTemplates,
  ];
  const menuColumnsBySurface = new Map<PromptSurface, PreviewMenuColumn[]>();
  for (const surface of PROMPT_SURFACE_IDS) {
    if (!isPromptMenuSurface(surface)) continue;
    menuColumnsBySurface.set(surface, buildMenuColumns(previewGroupLists, surface));
  }

  const surfaceTitle = (surface: PromptSurface) =>
    t(`admin.promptTemplates.surfaces.${surface}.title`);
  const surfaceBehavior = (surface: PromptSurface) =>
    t(`admin.promptTemplates.surfaces.${surface}.behavior`, { output: outputLabel });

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
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                </>
              ) : (
                <div className="flex items-start gap-2 rounded-lg border border-dashed px-3 py-2 text-[11px] leading-relaxed text-muted-foreground sm:col-span-1">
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
                    if (value === "display" || value === "preview") {
                      setAsideTab(value);
                    }
                  }}
                  className="gap-2"
                >
                  <TabsList
                    aria-label={t("admin.promptTemplates.editor.asideTabsLabel")}
                    className="w-full"
                  >
                    {(["display", "preview"] as const).map((tab) => (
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
                    <SortableProvider
                      collisionDetection={detectMenuEntryOver}
                      onDragStart={handleSortableDragStart}
                      onDragMove={handleSortableMove}
                      onDragOver={handleSortableMove}
                      onDragEnd={handleSortableDragEnd}
                      onDragCancel={handleSortableDragCancel}
                    >
                      <div
                        ref={focusHandler("position")}
                        id="prompt-editor-preview"
                        tabIndex={-1}
                        aria-invalid={positionError ? true : undefined}
                        aria-describedby={
                          positionError ? "prompt-editor-position-error" : undefined
                        }
                        className="flex flex-col gap-2.5 outline-none"
                      >
                        <FieldError
                          id="prompt-editor-position-error"
                          message={positionError}
                        />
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
                              data-preview-surface={surface}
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
                                      const entryLabel = previewEntryLabel(
                                        entry,
                                        i18n.language,
                                        unnamedPreviewLabel,
                                      );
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
                                      const entryLabel = previewEntryLabel(
                                        entry,
                                        i18n.language,
                                        unnamedPreviewLabel,
                                      );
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
                                          data-preview-column={column.column}
                                          className="flex min-w-0 flex-col gap-2"
                                        >
                                          {column.groups.map(({ group, entries, siblings }) => {
                                            const sortableItems = entries.map((entry) =>
                                              entry.isDraft
                                                ? draftSortableId(surface)
                                                : entrySortableId(surface, group.id, entry.id),
                                            );
                                            return (
                                              <div
                                                key={group.id}
                                                data-preview-group={group.id}
                                                className="min-w-0"
                                              >
                                                <div className="mb-1 px-1 text-[11px] font-medium text-muted-foreground">
                                                  {localizeBilingual(group.label, i18n.language)}
                                                </div>
                                                <SortableGroup items={sortableItems}>
                                                  <div className="flex flex-col gap-1">
                                                    {entries.map((entry) => {
                                                      const itemLabel = previewEntryLabel(
                                                        entry,
                                                        i18n.language,
                                                        unnamedPreviewLabel,
                                                      );
                                                      const itemDesc = previewEntryDescription(
                                                        entry,
                                                        i18n.language,
                                                      );
                                                      if (entry.isDraft) {
                                                        return (
                                                          <SortableItem
                                                            key={draftSortableId(surface)}
                                                            id={draftSortableId(surface)}
                                                            data={{
                                                              surface,
                                                              kind: "draft",
                                                              groupId: group.id,
                                                            }}
                                                            disabled={
                                                              saving ? true : { droppable: true }
                                                            }
                                                          >
                                                            {({
                                                              setNodeRef,
                                                              style,
                                                              handleProps,
                                                              isDragging,
                                                            }) => (
                                                              <div
                                                                ref={setNodeRef}
                                                                style={style}
                                                                {...handleProps}
                                                                data-draft-entry="true"
                                                                title={t(
                                                                  "admin.promptTemplates.editor.preview.reorderHint",
                                                                )}
                                                                className={cn(
                                                                  "flex min-w-0 touch-none items-start gap-1.5 rounded-md border border-primary bg-primary/5 px-1.5 py-1.5",
                                                                  saving
                                                                    ? "cursor-default"
                                                                    : "cursor-grab active:cursor-grabbing",
                                                                  isDragging && "invisible",
                                                                )}
                                                              >
                                                                <MenuEntryBody
                                                                  iconKey={entry.iconKey}
                                                                  label={itemLabel}
                                                                  description={itemDesc}
                                                                />
                                                              </div>
                                                            )}
                                                          </SortableItem>
                                                        );
                                                      }
                                                      return (
                                                        <SortableItem
                                                          key={entrySortableId(
                                                            surface,
                                                            group.id,
                                                            entry.id,
                                                          )}
                                                          id={entrySortableId(
                                                            surface,
                                                            group.id,
                                                            entry.id,
                                                          )}
                                                          data={{
                                                            surface,
                                                            kind: "entry",
                                                            groupId: group.id,
                                                            column: group.column,
                                                            fullIndex: siblings.indexOf(entry),
                                                          }}
                                                          disabled={{ draggable: true }}
                                                        >
                                                          {({ setNodeRef, style }) => (
                                                            <div
                                                              ref={setNodeRef}
                                                              style={style}
                                                              data-sortable-entry={entry.id}
                                                              className="flex min-w-0 items-start gap-1.5 rounded-md border border-transparent px-1.5 py-1.5"
                                                            >
                                                              <MenuEntryBody
                                                                iconKey={entry.iconKey}
                                                                label={itemLabel}
                                                                description={itemDesc}
                                                              />
                                                            </div>
                                                          )}
                                                        </SortableItem>
                                                      );
                                                    })}
                                                  </div>
                                                </SortableGroup>
                                              </div>
                                            );
                                          })}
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
                      <SortableOverlay>
                        <div
                          data-sortable-overlay="true"
                          className="flex h-full w-full min-w-0 items-start gap-1.5 rounded-md border border-primary bg-popover px-1.5 py-1.5 text-foreground shadow-lg"
                        >
                          <MenuEntryBody
                            iconKey={draftPreviewEntry.iconKey}
                            label={previewEntryLabel(
                              draftPreviewEntry,
                              i18n.language,
                              unnamedPreviewLabel,
                            )}
                            description={previewEntryDescription(
                              draftPreviewEntry,
                              i18n.language,
                            )}
                          />
                        </div>
                      </SortableOverlay>
                    </SortableProvider>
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
