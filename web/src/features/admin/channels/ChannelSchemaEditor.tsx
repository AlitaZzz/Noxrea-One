"use client";

import {
  CANONICAL_FIELDS,
  type ChannelCapability,
  cloneData,
  type CustomParamField,
  draftVideoModes,
  effectiveParamSchemaFieldOrder,
  materializeParamSchema,
  normalizeVideoModes,
  optionValueForSchema,
  type ParamField,
  type ParamFieldValue,
  sameOption,
  SCHEMA_PRESETS,
  schemaCanonicalFields,
  schemaFieldByKey,
  schemaFromPreset,
  schemaOptionSuggestions,
  schemaPresetKeyFor,
  sortSchemaOptionValues,
  uniqueValues,
  VIDEO_MODES,
  videoModeByKey,
  type VideoModeDefinition,
  videoModeMaxImages,
  videoModeRoles,
  withPreservedSchemaSelections,
} from "@leosa/shared/channels";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  CaretDownOutlined,
  CaretUpOutlined,
  CheckOutlined,
  DeleteOutlined,
  EditOutlined,
  HolderOutlined,
  PlusOutlined,
  SettingOutlined,
} from "@/components/ui/AppIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  type SortableCollisionDetection,
  type SortableDragEvent,
  SortableGroup,
  SortableItem,
  SortableOverlay,
  SortableProvider,
} from "@/components/ui/sortable";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { AdminFieldError } from "../components/AdminFieldError";
import {
  customParamFieldName,
  customParamFieldSummary,
} from "./channel-custom-param-form";
import { ChannelCustomParamDialog } from "./ChannelCustomParamDialog";
import {
  addCustomParamField,
  type ChannelModelDraft,
  moveSchemaField,
  removeCustomParamField,
  schemaFieldOrderOf,
  toggleCanonicalField,
  updateCustomParamField,
} from "./channels-drafts";
import {
  canonicalFieldLabel,
  capabilityFieldParts,
  customParamTypeLabel,
  plannedVideoModeLabels,
  schemaOptionLabel,
  videoModeDescOf,
  videoModeLabelOf,
  videoRoleLabel,
} from "./channels-meta";
import { ChannelSchemaPreview } from "./ChannelSchemaPreview";
import { PlannedBadge } from "./ChannelsUi";

export type DraftUpdater = (updater: (prev: ChannelModelDraft) => ChannelModelDraft) => void;

export interface ChannelSchemaFieldError {
  fieldKey: string | null;
  message: string;
}

export interface ChannelVideoModesError {
  modeKey: string | null;
  message: string;
}

interface Props {
  draft: ChannelModelDraft;
  updateDraft: DraftUpdater;
  schemaFieldError: ChannelSchemaFieldError | null;
  videoModesError: ChannelVideoModesError | null;
  localError: LocalSchemaError | null;
  onLocalErrorChange: (error: LocalSchemaError | null) => void;
  openFields: ReadonlySet<string>;
  onOpenFieldsChange: (updater: (prev: Set<string>) => Set<string>) => void;
}

export type LocalSchemaError =
  | { scope: "field"; fieldKey: string; message: string }
  | { scope: "videoModes"; modeKey: string | null; message: string };

const SCHEMA_FIELD_DRAG_KIND = "schema-field";

function schemaFieldErrorId(fieldKey: string): string {
  return `cm-schema-field-${fieldKey}-error`;
}

function schemaFieldDragKey(data: Record<string, unknown> | undefined): string | null {
  if (!data || data.kind !== SCHEMA_FIELD_DRAG_KIND) return null;
  return typeof data.key === "string" && data.key ? data.key : null;
}

/** 拖拽时选择浮层垂直中心最近的已开放字段卡（排除自身）。 */
const detectSchemaFieldOver: SortableCollisionDetection = ({ activeId, activeRect, droppables }) => {
  if (!activeRect) return null;
  const activeCenterY = activeRect.top + activeRect.height / 2;
  let bestId: string | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const droppable of droppables) {
    if (droppable.id === activeId) continue;
    if (droppable.data?.kind !== SCHEMA_FIELD_DRAG_KIND) continue;
    const centerY = droppable.rect.top + droppable.rect.height / 2;
    const distance = Math.abs(centerY - activeCenterY);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestId = droppable.id;
    }
  }
  return bestId;
};

function coerceFieldValue(field: Pick<ParamField, "type" | "options" | "default">, raw: string | boolean): ParamFieldValue {
  if (field.type === "switch") return Boolean(raw);
  if (field.type === "slider" || field.type === "number") {
    const n = Number(raw);
    if (String(raw).trim() !== "" && Number.isFinite(n)) return n;
    return typeof field.default === "number" ? field.default : 0;
  }
  const options = Array.isArray(field.options) ? field.options : [];
  if (options.length && typeof options[0] === "number") {
    const n = Number(raw);
    return Number.isFinite(n) ? n : String(raw);
  }
  return String(raw);
}

/** 选项编辑器（select / segmented 字段）：可选项勾选、默认值、自定义值添加。 */
function SchemaOptionsEditor({
  capability,
  canonical,
  field,
  updateField,
  error,
  onError,
  onClearError,
}: {
  capability: ChannelCapability;
  canonical: ParamField;
  field: ParamField;
  updateField: (key: string, mutate: (field: ParamField) => void) => void;
  error: string | null;
  onError: (message: string) => void;
  onClearError: () => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const [addText, setAddText] = useState("");
  const selected = Array.isArray(field.options) ? field.options : [];
  const suggestions = schemaOptionSuggestions(canonical, capability);
  const choices = uniqueValues([
    ...suggestions,
    ...selected.filter((value) => !suggestions.some((item) => sameOption(item, value))),
  ]);
  const label = canonicalFieldLabel(t, capability, canonical.key) || canonical.label || canonical.key;
  const defaultOption = selected.find((value) => sameOption(value, field.default)) ?? selected[0];
  const errorId = schemaFieldErrorId(field.key);

  const toggleOption = (value: string | number) => {
    updateField(field.key, (target) => {
      const list = Array.isArray(target.options) ? target.options.slice() : [];
      const index = list.findIndex((item) => sameOption(item, value));
      if (index >= 0) list.splice(index, 1);
      else list.push(value);
      target.options = sortSchemaOptionValues(canonical, list, capability);
      if (!target.options.length) delete target.default;
      else if (!target.options.some((item) => sameOption(item, target.default))) target.default = target.options[0];
    });
  };

  const addOptions = () => {
    const parts = addText
      .split(/[,，\n]/)
      .map((part) => part.trim())
      .filter(Boolean);
    if (!parts.length) return;
    const current = Array.isArray(field.options) ? field.options.slice() : [];
    const additions: (string | number)[] = [];
    for (const part of parts) {
      const value = optionValueForSchema(canonical, field, part);
      if (value === "") {
        onError(
          canonical.key === "ratio"
            ? String(t("admin.channels.schemaEditor.ratioInvalid"))
            : String(t("admin.channels.schemaEditor.optionInvalid")),
        );
        return;
      }
      if (!current.some((item) => sameOption(item, value)) && !additions.some((item) => sameOption(item, value))) {
        additions.push(value);
      }
    }
    if (!additions.length) return;
    updateField(field.key, (target) => {
      target.options = sortSchemaOptionValues(canonical, [...current, ...additions], capability);
      if (!target.options.some((item) => sameOption(item, target.default))) target.default = target.options[0];
    });
    onClearError();
    setAddText("");
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-muted-foreground">
          {t("admin.channels.schemaEditor.optionsLabel")}
        </span>
        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <span>{t("admin.channels.schemaEditor.defaultPrefix")}</span>
          {selected.length ? (
            <Select
              value={String(defaultOption ?? "")}
              onValueChange={(value) => {
                const picked = selected.find((item) => sameOption(item, value)) ?? value;
                updateField(field.key, (target) => {
                  target.default = picked;
                });
              }}
            >
              <SelectTrigger
                size="sm"
                className="h-7 min-w-[90px] text-xs"
                aria-label={t("admin.channels.schemaEditor.defaultAria", { label })}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {selected.map((option) => (
                  <SelectItem key={String(option)} value={String(option)}>
                    {schemaOptionLabel(t, capability, canonical.key, option, canonical, locale)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <span className="text-muted-foreground">{t("admin.channels.schemaEditor.pickOptionsFirst")}</span>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("admin.channels.schemaEditor.optionsAria", { label })}>
        {choices.map((value) => {
          const isSelected = selected.some((item) => sameOption(item, value));
          const text = schemaOptionLabel(t, capability, canonical.key, value, canonical, locale);
          return (
            <Tooltip key={`${typeof value}:${String(value)}`}>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="xs"
                  variant={isSelected ? "default" : "outline"}
                  aria-pressed={isSelected}
                  className="h-6 gap-1 px-1.5 font-normal"
                  onClick={() => toggleOption(value)}
                >
                  {isSelected ? <CheckOutlined className="size-3" /> : <PlusOutlined className="size-3" />}
                  <span>{text}</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {isSelected
                  ? t("admin.channels.schemaEditor.removeOption", { value: text })
                  : t("admin.channels.schemaEditor.addOption", { value: text })}
              </TooltipContent>
            </Tooltip>
          );
        })}
      </div>
      <div className="flex items-center gap-1.5">
        <Input
          id={`cm-schema-${field.key}-add`}
          type="text"
          value={addText}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => {
            setAddText(event.target.value);
            onClearError();
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            addOptions();
          }}
          placeholder={
            canonical.key === "ratio"
              ? String(t("admin.channels.schemaEditor.addRatioPlaceholder"))
              : String(t("admin.channels.schemaEditor.addOptionPlaceholder"))
          }
          aria-label={t("admin.channels.schemaEditor.addOptionAria", { label })}
          autoComplete="off"
          className="h-7 max-w-[220px] font-mono text-xs"
        />
        <Button type="button" variant="outline" size="xs" className="h-7" onClick={addOptions}>
          <PlusOutlined className="size-3" />
          {t("admin.channels.schemaEditor.add")}
        </Button>
      </div>
      <FieldDescription className="text-xs leading-relaxed">
        {t("admin.channels.schemaEditor.optionsHint")}
      </FieldDescription>
    </div>
  );
}

function SchemaFieldConfig({
  capability,
  canonical,
  field,
  updateField,
  error,
  onError,
  onClearError,
}: {
  capability: ChannelCapability;
  canonical: ParamField;
  field: ParamField;
  updateField: (key: string, mutate: (field: ParamField) => void) => void;
  error: string | null;
  onError: (message: string) => void;
  onClearError: () => void;
}) {
  const { t } = useTranslation();
  const errorId = schemaFieldErrorId(field.key);
  const errorProps = {
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? errorId : undefined,
  };
  if (canonical.type === "refImages" || canonical.type === "refVideos" || canonical.type === "refAudios") {
    return (
      <FieldDescription className="text-xs leading-relaxed">
        {t("admin.channels.schemaEditor.refHint")}
      </FieldDescription>
    );
  }
  if (canonical.type === "select" || canonical.type === "segmented") {
    return (
      <SchemaOptionsEditor
        capability={capability}
        canonical={canonical}
        field={field}
        updateField={updateField}
        error={error}
        onError={onError}
        onClearError={onClearError}
      />
    );
  }
  if (canonical.type === "slider" || canonical.type === "number") {
    const label = canonicalFieldLabel(t, capability, canonical.key) || canonical.label || canonical.key;
    const numberClassName = "h-8 w-full [&>input]:h-8 [&>input]:font-mono [&>input]:text-xs [&>input]:tabular-nums";
    const step = typeof field.step === "number" && field.step > 0 ? field.step : 1;
    return (
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div>
          <FieldLabel className="text-[11px] text-muted-foreground">{t("admin.channels.schemaEditor.min")}</FieldLabel>
          <NumberInput
            controls={false}
            className={numberClassName}
            step={step}
            aria-label={`${label} ${String(t("admin.channels.schemaEditor.min"))}`}
            {...errorProps}
            value={typeof field.min === "number" ? field.min : null}
            onChange={(parsed) =>
              updateField(field.key, (target) => {
                if (parsed === null) delete target.min;
                else target.min = parsed;
              })
            }
          />
        </div>
        <div>
          <FieldLabel className="text-[11px] text-muted-foreground">{t("admin.channels.schemaEditor.max")}</FieldLabel>
          <NumberInput
            controls={false}
            className={numberClassName}
            step={step}
            aria-label={`${label} ${String(t("admin.channels.schemaEditor.max"))}`}
            {...errorProps}
            value={typeof field.max === "number" ? field.max : null}
            onChange={(parsed) =>
              updateField(field.key, (target) => {
                if (parsed === null) delete target.max;
                else target.max = parsed;
              })
            }
          />
        </div>
        <div>
          <FieldLabel className="text-[11px] text-muted-foreground">{t("admin.channels.schemaEditor.step")}</FieldLabel>
          <NumberInput
            controls={false}
            className={numberClassName}
            aria-label={`${label} ${String(t("admin.channels.schemaEditor.step"))}`}
            {...errorProps}
            value={typeof field.step === "number" ? field.step : null}
            onChange={(parsed) =>
              updateField(field.key, (target) => {
                if (parsed === null) delete target.step;
                else target.step = parsed;
              })
            }
          />
        </div>
        <div>
          <FieldLabel className="text-[11px] text-muted-foreground">{t("admin.channels.schemaEditor.defaultValue")}</FieldLabel>
          <NumberInput
            controls={false}
            className={numberClassName}
            step={step}
            aria-label={`${label} ${String(t("admin.channels.schemaEditor.defaultValue"))}`}
            {...errorProps}
            value={typeof field.default === "number" ? field.default : null}
            onChange={(parsed) =>
              updateField(field.key, (target) => {
                if (parsed === null) delete target.default;
                else target.default = parsed;
              })
            }
          />
        </div>
      </div>
    );
  }
  if (canonical.type === "switch") {
    const on = Boolean(field.default);
    return (
      <div className="flex items-center gap-2">
        <Switch
          checked={on}
          aria-label={t("admin.channels.schemaEditor.defaultOnAria")}
          {...errorProps}
          onCheckedChange={(checked) =>
            updateField(field.key, (target) => {
              target.default = coerceFieldValue(target, Boolean(checked));
            })
          }
        />
        <span className="text-xs text-muted-foreground">
          {on ? t("admin.channels.schemaEditor.defaultOn") : t("admin.channels.schemaEditor.defaultOff")}
        </span>
      </div>
    );
  }
  return null;
}

function VideoModesEditor({
  draft,
  updateDraft,
  error,
  onError,
}: {
  draft: ChannelModelDraft;
  updateDraft: DraftUpdater;
  error: ChannelVideoModesError | null;
  onError: (message: string, modeKey: string | null) => void;
}) {
  const { t } = useTranslation();
  const vm = draftVideoModes(draft) ?? normalizeVideoModes(draft.videoModes);
  const generalError = error && error.modeKey === null ? error.message : null;

  const toggleMode = (key: string, checked: boolean) => {
    const mode = videoModeByKey(key);
    if (!mode) return;
    const next = draftVideoModes(draft) ?? normalizeVideoModes(draft.videoModes);
    if (checked) {
      if (!next.supported.includes(key)) next.supported.push(key);
      const order = VIDEO_MODES.map((item) => item.key);
      next.supported.sort((a, b) => order.indexOf(a) - order.indexOf(b));
      if (mode.imageLimit.kind === "configurable" && !next.limits[key]) {
        next.limits[key] = { maxImages: mode.imageLimit.default };
      }
    } else {
      if (next.supported.length <= 1 && next.supported.includes(key)) {
        onError(String(t("admin.channels.schemaEditor.keepOneMode")), null);
        return;
      }
      next.supported = next.supported.filter((item) => item !== key);
      delete next.limits[key];
      if (next.default === key) next.default = next.supported[0] ?? "";
    }
    updateDraft((prev) => ({ ...prev, videoModes: next }));
  };

  const commitMaxImages = (mode: VideoModeDefinition, parsed: number | null) => {
    if (mode.imageLimit.kind !== "configurable") return;
    if (
      parsed === null ||
      !Number.isInteger(parsed) ||
      parsed < mode.imageLimit.min ||
      parsed > mode.imageLimit.max
    ) {
      onError(
        String(
          t("admin.channels.schemaEditor.maxImagesInvalid", {
            label: videoModeLabelOf(t, mode.key),
            min: mode.imageLimit.min,
            max: mode.imageLimit.max,
          }),
        ),
        mode.key,
      );
      return;
    }
    updateDraft((prev) => {
      const current = draftVideoModes(prev);
      if (!current) return prev;
      current.limits[mode.key] = { maxImages: parsed };
      return { ...prev, videoModes: current };
    });
  };

  return (
    <Card
      id="cm-video-modes"
      tabIndex={-1}
      className="gap-4 py-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <CardHeader className="gap-1 px-4">
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle className="text-sm">{t("admin.channels.schemaEditor.videoModesTitle")}</CardTitle>
          <Badge variant="secondary" className="font-normal">
            {vm.supported.length}
          </Badge>
        </div>
        <CardDescription className="text-xs leading-relaxed">
          {t("admin.channels.schemaEditor.videoModesHint", {
            planned: plannedVideoModeLabels(t).join("、"),
          })}
        </CardDescription>
      </CardHeader>
      <CardContent className="px-4">
        <AdminFieldError id="cm-video-modes-error" message={generalError} />
        <div className="space-y-1.5">
          {VIDEO_MODES.map((mode) => {
            const on = vm.supported.includes(mode.key);
            const isDefault = vm.default === mode.key;
            const limit = mode.imageLimit;
            const label = videoModeLabelOf(t, mode.key);
            const modeError = error?.modeKey === mode.key ? error.message : null;
            const modeErrorId = `cm-video-mode-${mode.key}-error`;
            const rolesText = mode.roles.length
              ? videoModeRoles(mode.key)
                  .map((role) => `${videoRoleLabel(t, role.key)}${role.required ? String(t("admin.channels.schemaEditor.requiredSuffix")) : ""}`)
                  .join("、")
              : String(t("admin.channels.schemaEditor.promptOnly"));
            return (
              <div
                key={mode.key}
                className={
                  on
                    ? "flex flex-wrap items-start justify-between gap-2 rounded-lg border bg-muted/30 px-3 py-2"
                    : "flex flex-wrap items-start justify-between gap-2 rounded-lg border border-dashed px-3 py-2"
                }
              >
                <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2">
                  <Checkbox
                    className="mt-0.5"
                    checked={on}
                    aria-label={label}
                    onCheckedChange={(checked) => toggleMode(mode.key, checked === true)}
                  />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-1.5 text-xs font-medium">
                      {label} <span className="font-mono text-[10px] font-normal text-muted-foreground">{mode.key}</span>
                      {mode.status !== "live" ? (
                        <PlannedBadge>{t("admin.channels.videoModes.plannedBadge")}</PlannedBadge>
                      ) : null}
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">
                      {videoModeDescOf(t, mode.key)} · {t("admin.channels.schemaEditor.materialPrefix")}
                      {rolesText}
                    </span>
                  </span>
                </label>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {on && limit.kind === "configurable" ? (
                    <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <FieldLabel
                        htmlFor={`cm-video-mode-${mode.key}-max`}
                        className="text-[11px] font-normal text-muted-foreground"
                      >
                        {t("admin.channels.schemaEditor.maxRefImages")}
                      </FieldLabel>
                      <NumberInput
                        id={`cm-video-mode-${mode.key}-max`}
                        controls={false}
                        className="h-7 w-[68px] [&>input]:h-7 [&>input]:font-mono [&>input]:text-xs [&>input]:tabular-nums"
                        min={limit.min}
                        max={limit.max}
                        step={1}
                        precision={0}
                        value={videoModeMaxImages(vm, mode.key)}
                        aria-label={t("admin.channels.schemaEditor.maxRefImagesAria", { label })}
                        aria-invalid={modeError ? true : undefined}
                        aria-describedby={modeError ? modeErrorId : undefined}
                        onChange={(parsed) => commitMaxImages(mode, parsed)}
                      />
                      <span className="font-mono">
                        {limit.min}–{limit.max}
                      </span>
                    </div>
                  ) : null}
                  {on && limit.kind === "fixed" ? (
                    <span className="text-[11px] text-muted-foreground">
                      {t("admin.channels.schemaEditor.fixedImages", { count: limit.value })}
                    </span>
                  ) : null}
                  {on ? (
                    isDefault ? (
                      <Badge
                        variant="outline"
                        className="gap-0.5 border-sky-500/30 bg-sky-500/10 px-1.5 font-normal text-sky-700 dark:text-sky-300"
                      >
                        <CheckOutlined className="size-3" />
                        {t("admin.channels.schemaEditor.defaultMode")}
                      </Badge>
                    ) : (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() =>
                          updateDraft((prev) => {
                            const current = draftVideoModes(prev);
                            if (!current || !current.supported.includes(mode.key)) return prev;
                            current.default = mode.key;
                            return { ...prev, videoModes: current };
                          })
                        }
                      >
                        {t("admin.channels.schemaEditor.setDefaultMode")}
                      </Button>
                    )
                  ) : null}
                </div>
                <AdminFieldError
                  id={modeErrorId}
                  message={modeError}
                  className="basis-full"
                />
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

interface OpenFieldItem {
  key: string;
  kind: "canonical" | "custom";
  label: string;
  typeLabel: string;
  summary: string;
  field: ParamField | null;
  canonical: ParamField | null;
  definition: CustomParamField | null;
}

type CustomDialogState =
  | { mode: "create" }
  | { mode: "edit"; key: string }
  | null;

/** 前台能力编辑器：视频模式、参数预设、可排序的已开放参数、可添加参数与前台表单预览。 */
export function ChannelSchemaEditor({
  draft,
  updateDraft,
  schemaFieldError,
  videoModesError,
  localError,
  onLocalErrorChange,
  openFields,
  onOpenFieldsChange,
}: Props) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const capability = draft.capability;
  const canonicalList = schemaCanonicalFields(capability);
  const canonicalByKey = new Map(canonicalList.map((item) => [item.key, item]));
  const managedKeys = new Set(
    (CANONICAL_FIELDS[capability] ?? []).filter((field) => field.managedByModes).map((field) => field.key),
  );
  const customFields = Array.isArray(draft.paramSchema.customFields) ? draft.paramSchema.customFields : [];
  const customByKey = new Map(customFields.map((definition) => [definition.key, definition]));
  const effectiveSchema = materializeParamSchema(capability, draft.paramSchema);
  const orderKeys = schemaFieldOrderOf(draft).filter((key) => !managedKeys.has(key));
  const presetKey = schemaPresetKeyFor(draft.paramSchema, capability);
  const presets = Object.entries(SCHEMA_PRESETS).filter(([, preset]) => preset.capability === capability);
  const draftVm = capability === "video" ? draftVideoModes(draft) : null;
  const presetLabel =
    presetKey === "custom"
      ? String(t("admin.channels.schemaEditor.presetCustom"))
      : (SCHEMA_PRESETS[presetKey]?.label ?? presetKey);
  const schemaHint = draftVm
    ? String(
        t("admin.channels.channelModelSheet.schemaHintWithModes", {
          preset: presetLabel,
          defaultMode: videoModeLabelOf(t, draftVm.default),
        }),
      )
    : String(t("admin.channels.channelModelSheet.schemaHint", { preset: presetLabel }));

  const dragOriginRef = useRef<string[] | null>(null);
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [customDialog, setCustomDialog] = useState<CustomDialogState>(null);

  const clearFieldLocalError = (key: string) => {
    if (localError?.scope === "field" && localError.fieldKey === key) onLocalErrorChange(null);
  };

  const applyDraft: DraftUpdater = (updater) => {
    onLocalErrorChange(null);
    updateDraft(updater);
  };

  const updateField = (key: string, mutate: (field: ParamField) => void) => {
    clearFieldLocalError(key);
    updateDraft((prev) => {
      const schema = cloneData(prev.paramSchema);
      const field = schemaFieldByKey(schema, key);
      if (field) mutate(field);
      return { ...prev, paramSchema: schema };
    });
  };

  const setFieldOpen = (key: string, open: boolean) => {
    onOpenFieldsChange((prev) => {
      if (prev.has(key) === open) return prev;
      const next = new Set(prev);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const removeSchemaField = (item: OpenFieldItem) => {
    clearFieldLocalError(item.key);
    setFieldOpen(item.key, false);
    if (item.kind === "canonical") {
      updateDraft((prev) => toggleCanonicalField(prev, item.key, false));
    } else {
      updateDraft((prev) => removeCustomParamField(prev, item.key));
    }
  };

  const addCanonicalField = (key: string) => {
    clearFieldLocalError(key);
    updateDraft((prev) => toggleCanonicalField(prev, key, true));
    setFieldOpen(key, true);
  };

  const openEditCustomField = (key: string) => {
    clearFieldLocalError(key);
    setCustomDialog({ mode: "edit", key });
  };

  const saveCustomField = (field: CustomParamField) => {
    if (!customDialog) return;
    if (customDialog.mode === "create") {
      clearFieldLocalError(field.key);
      updateDraft((prev) => addCustomParamField(prev, field));
      setFieldOpen(field.key, true);
      setCustomDialog(null);
      return;
    }
    const previousKey = customDialog.key;
    if (field.key !== previousKey) {
      clearFieldLocalError(previousKey);
      clearFieldLocalError(field.key);
      setFieldOpen(previousKey, false);
    }
    updateDraft((prev) => updateCustomParamField(prev, previousKey, field));
    setFieldOpen(field.key, true);
    setCustomDialog(null);
  };

  const moveField = (key: string, targetIndex: number) => {
    updateDraft((prev) => moveSchemaField(prev, key, targetIndex));
  };

  const openItems: OpenFieldItem[] = [];
  for (const key of orderKeys) {
    const canonicalItem = canonicalByKey.get(key) ?? null;
    if (canonicalItem) {
      const field = schemaFieldByKey(draft.paramSchema, key) ?? canonicalItem;
      openItems.push({
        key,
        kind: "canonical",
        label: canonicalFieldLabel(t, capability, key) || canonicalItem.label || key,
        typeLabel: customParamTypeLabel(t, canonicalItem.type),
        summary: capabilityFieldParts(t, capability, [field], locale)[0] ?? "",
        field,
        canonical: canonicalItem,
        definition: null,
      });
      continue;
    }
    const definition = customByKey.get(key);
    if (!definition) continue;
    openItems.push({
      key,
      kind: "custom",
      label: customParamFieldName(definition, locale),
      typeLabel: customParamTypeLabel(t, definition.type),
      summary: customParamFieldSummary(t, definition, locale).join(" · "),
      field: null,
      canonical: null,
      definition,
    });
  }

  const enabledCanonicalKeys = new Set(draft.paramSchema.fields.map((field) => field.key));
  const availableCanonical = canonicalList.filter((item) => !enabledCanonicalKeys.has(item.key));

  const fieldErrorFor = (key: string): string | null => {
    if (schemaFieldError?.fieldKey === key) return schemaFieldError.message;
    if (localError?.scope === "field" && localError.fieldKey === key) return localError.message;
    return null;
  };

  const effectiveVideoError: ChannelVideoModesError | null =
    localError?.scope === "videoModes"
      ? { modeKey: localError.modeKey, message: localError.message }
      : videoModesError;

  const schemaLevelError = schemaFieldError?.fieldKey === null ? schemaFieldError.message : null;
  const draggedItem = draggingKey ? openItems.find((item) => item.key === draggingKey) ?? null : null;

  const handleDragStart = (event: SortableDragEvent) => {
    const key = schemaFieldDragKey(event.activeData);
    if (!key) return;
    dragOriginRef.current = effectiveParamSchemaFieldOrder(capability, draft.paramSchema);
    setDraggingKey(key);
  };

  const handleDragMove = (event: SortableDragEvent) => {
    const activeKey = schemaFieldDragKey(event.activeData);
    const overKey = schemaFieldDragKey(event.overData);
    if (!activeKey || !overKey || activeKey === overKey || !event.activeRect || !event.overRect) return;
    const activeCenterY = event.activeRect.top + event.activeRect.height / 2;
    const overCenterY = event.overRect.top + event.overRect.height / 2;
    updateDraft((prev) => {
      const current = effectiveParamSchemaFieldOrder(prev.capability, prev.paramSchema);
      const currentIndex = current.indexOf(activeKey);
      const overIndex = current.indexOf(overKey);
      if (currentIndex < 0 || overIndex < 0) return prev;
      const targetIndex =
        activeCenterY < overCenterY
          ? overIndex > currentIndex
            ? overIndex - 1
            : overIndex
          : overIndex > currentIndex
            ? overIndex
            : overIndex + 1;
      if (targetIndex === currentIndex) return prev;
      return moveSchemaField(prev, activeKey, targetIndex);
    });
  };

  const handleDragEnd = () => {
    dragOriginRef.current = null;
    setDraggingKey(null);
  };

  const handleDragCancel = () => {
    const origin = dragOriginRef.current;
    dragOriginRef.current = null;
    setDraggingKey(null);
    if (!origin) return;
    updateDraft((prev) => {
      const current = effectiveParamSchemaFieldOrder(prev.capability, prev.paramSchema);
      if (origin.length === current.length && origin.every((key, index) => key === current[index])) return prev;
      const next = cloneData(prev);
      next.paramSchema.fieldOrder = origin.slice();
      return next;
    });
  };

  const editingDefinition =
    customDialog?.mode === "edit" ? (customByKey.get(customDialog.key) ?? null) : null;
  const customDialogOtherKeys = customFields
    .filter((field) => customDialog?.mode !== "edit" || field.key !== customDialog.key)
    .map((field) => field.key);

  return (
    <div className="space-y-4">
      {capability === "video" ? (
        <VideoModesEditor
          draft={draft}
          updateDraft={applyDraft}
          error={effectiveVideoError}
          onError={(message, modeKey) => onLocalErrorChange({ scope: "videoModes", modeKey, message })}
        />
      ) : null}

      <Card className="gap-3 py-4">
        <CardContent className="px-4">
          <Field
            className="max-w-[320px] gap-1.5"
            data-invalid={schemaLevelError ? true : undefined}
          >
            <FieldLabel htmlFor="cm-schema-preset" className="text-xs font-medium">
              {t("admin.channels.schemaEditor.presetLabel")}
            </FieldLabel>
            <Select
              value={presetKey}
              onValueChange={(value) => {
                if (value === "custom") return;
                applyDraft((prev) => ({
                  ...prev,
                  paramSchema: withPreservedSchemaSelections(schemaFromPreset(value), prev.paramSchema),
                }));
              }}
            >
              <SelectTrigger
                id="cm-schema-preset"
                className="h-9 w-full text-[13px]"
                aria-label={String(t("admin.channels.schemaEditor.presetLabel"))}
                aria-invalid={schemaLevelError ? true : undefined}
                aria-describedby={schemaLevelError ? "cm-schema-preset-error" : undefined}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {presets.map(([key, preset]) => (
                  <SelectItem key={key} value={key}>
                    {preset.label}
                  </SelectItem>
                ))}
                <SelectItem value="custom">{t("admin.channels.schemaEditor.presetCustom")}</SelectItem>
              </SelectContent>
            </Select>
            <AdminFieldError id="cm-schema-preset-error" message={schemaLevelError} />
            <FieldDescription className="text-xs leading-relaxed">{schemaHint}</FieldDescription>
          </Field>
        </CardContent>
      </Card>

      <Card className="gap-4 py-4">
        <CardHeader className="gap-1 px-4">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-sm">
              {t("admin.channels.channelModelSheet.capabilityTitle")}
            </CardTitle>
            <Badge variant="secondary" className="font-normal">
              {t("admin.channels.channelModelSheet.capabilityCount", { count: openItems.length })}
            </Badge>
          </div>
          <CardDescription className="text-xs leading-relaxed">
            {t("admin.channels.channelModelSheet.openFieldsHint")}
          </CardDescription>
        </CardHeader>
        <CardContent className="px-4">
          {openItems.length === 0 ? (
            <Empty className="border border-dashed p-6">
              <EmptyHeader className="gap-1">
                <EmptyTitle className="text-sm font-medium">
                  {t("admin.channels.channelModelSheet.openFieldsEmptyTitle")}
                </EmptyTitle>
                <EmptyDescription className="text-xs">
                  {t("admin.channels.channelModelSheet.openFieldsEmptyDesc")}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <SortableProvider
              collisionDetection={detectSchemaFieldOver}
              onDragStart={handleDragStart}
              onDragMove={handleDragMove}
              onDragOver={handleDragMove}
              onDragEnd={handleDragEnd}
              onDragCancel={handleDragCancel}
            >
              <SortableGroup items={openItems.map((item) => item.key)}>
                <div className="space-y-1.5">
                  {openItems.map((item, index) => {
                    const fieldError = fieldErrorFor(item.key);
                    const isOpen = openFields.has(item.key);
                    return (
                      <SortableItem
                        key={item.key}
                        id={item.key}
                        data={{ kind: SCHEMA_FIELD_DRAG_KIND, key: item.key }}
                      >
                        {({ setNodeRef, style, handleProps, isDragging }) => (
                          <Card
                            ref={setNodeRef}
                            id={`cm-schema-field-${item.key}`}
                            tabIndex={-1}
                            style={style}
                            aria-describedby={fieldError ? schemaFieldErrorId(item.key) : undefined}
                            className={cn(
                              "gap-0 py-0 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                              isDragging && "invisible",
                              fieldError && "border-destructive/50",
                            )}
                          >
                            <Collapsible
                              open={isOpen}
                              onOpenChange={(open) => setFieldOpen(item.key, open)}
                            >
                              <div className="flex flex-wrap items-center gap-2 px-2.5 py-2">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-sm"
                                  {...handleProps}
                                  aria-label={t("admin.channels.channelModelSheet.dragHandleAria", {
                                    label: item.label,
                                  })}
                                  className="shrink-0 touch-none cursor-grab active:cursor-grabbing"
                                >
                                  <HolderOutlined className="size-3.5" />
                                </Button>
                                <Checkbox
                                  checked
                                  aria-label={item.label}
                                  onCheckedChange={(next) => {
                                    if (next === false) removeSchemaField(item);
                                  }}
                                />
                                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                  <span className="text-xs font-medium">{item.label}</span>
                                  <span className="font-mono text-[10px] text-muted-foreground">{item.key}</span>
                                  <Badge
                                    variant="outline"
                                    className="h-4 px-1.5 font-mono text-[10px] font-normal"
                                  >
                                    {item.typeLabel}
                                  </Badge>
                                  {item.summary ? (
                                    <span className="min-w-0 truncate text-[11px] text-muted-foreground">
                                      {item.summary}
                                    </span>
                                  ) : null}
                                </div>
                                <div className="flex shrink-0 items-center gap-0.5">
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon-xs"
                                        disabled={index === 0}
                                        aria-label={t("admin.channels.channelModelSheet.moveUpAria", {
                                          label: item.label,
                                        })}
                                        onClick={() => moveField(item.key, index - 1)}
                                      >
                                        <CaretUpOutlined className="size-3.5" />
                                      </Button>
                                    </TooltipTrigger>
                                    <TooltipContent>
                                      {t("admin.channels.channelModelSheet.moveUpAria", {
                                        label: item.label,
                                      })}
                                    </TooltipContent>
                                  </Tooltip>
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon-xs"
                                        disabled={index === openItems.length - 1}
                                        aria-label={t("admin.channels.channelModelSheet.moveDownAria", {
                                          label: item.label,
                                        })}
                                        onClick={() => moveField(item.key, index + 1)}
                                      >
                                        <CaretDownOutlined className="size-3.5" />
                                      </Button>
                                    </TooltipTrigger>
                                    <TooltipContent>
                                      {t("admin.channels.channelModelSheet.moveDownAria", {
                                        label: item.label,
                                      })}
                                    </TooltipContent>
                                  </Tooltip>
                                  <CollapsibleTrigger asChild>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="xs"
                                      aria-expanded={isOpen}
                                      aria-label={t("admin.channels.channelModelSheet.fieldConfigAria", {
                                        label: item.label,
                                      })}
                                      className="gap-1 text-xs text-muted-foreground"
                                    >
                                      {t("admin.channels.channelModelSheet.fieldConfigToggle")}
                                      <CaretDownOutlined
                                        className={cn(
                                          "size-3 transition-transform",
                                          isOpen && "rotate-180",
                                        )}
                                      />
                                    </Button>
                                  </CollapsibleTrigger>
                                </div>
                              </div>
                              <CollapsibleContent>
                                <div className="space-y-2 border-t px-3 py-2.5">
                                  {item.kind === "canonical" && item.canonical && item.field ? (
                                    <SchemaFieldConfig
                                      capability={capability}
                                      canonical={item.canonical}
                                      field={item.field}
                                      updateField={updateField}
                                      error={fieldError}
                                      onError={(message) =>
                                        onLocalErrorChange({ scope: "field", fieldKey: item.key, message })
                                      }
                                      onClearError={() => clearFieldLocalError(item.key)}
                                    />
                                  ) : null}
                                  {item.kind === "custom" && item.definition ? (
                                    <>
                                      <FieldDescription className="text-xs leading-relaxed">
                                        {item.summary}
                                        {" · "}
                                        {t("admin.channels.schemaEditor.custom.transparentHint")}
                                      </FieldDescription>
                                      <div className="flex flex-wrap items-center gap-2">
                                        <Button
                                          type="button"
                                          variant="outline"
                                          size="xs"
                                          onClick={() => openEditCustomField(item.key)}
                                        >
                                          <EditOutlined className="size-3" />
                                          {t("admin.channels.schemaEditor.custom.edit")}
                                        </Button>
                                        <Button
                                          type="button"
                                          variant="ghost"
                                          size="xs"
                                          className="text-destructive hover:text-destructive"
                                          onClick={() => removeSchemaField(item)}
                                        >
                                          <DeleteOutlined className="size-3" />
                                          {t("admin.channels.schemaEditor.custom.delete")}
                                        </Button>
                                      </div>
                                    </>
                                  ) : null}
                                  <AdminFieldError id={schemaFieldErrorId(item.key)} message={fieldError} />
                                </div>
                              </CollapsibleContent>
                            </Collapsible>
                          </Card>
                        )}
                      </SortableItem>
                    );
                  })}
                </div>
              </SortableGroup>
              <SortableOverlay>
                {draggedItem ? (
                  <div className="flex h-full w-full items-center gap-2 rounded-xl border border-border/40 bg-popover px-3 py-2.5 text-foreground shadow-lg">
                    <HolderOutlined className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="text-xs font-medium">{draggedItem.label}</span>
                    <span className="font-mono text-[10px] text-muted-foreground">{draggedItem.key}</span>
                  </div>
                ) : null}
              </SortableOverlay>
            </SortableProvider>
          )}
        </CardContent>
      </Card>

      <Card className="gap-4 py-4">
        <CardHeader className="gap-1 px-4">
          <CardTitle className="text-sm">{t("admin.channels.channelModelSheet.addParamsTitle")}</CardTitle>
          <CardDescription className="text-xs leading-relaxed">
            {t("admin.channels.channelModelSheet.addParamsHint")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 px-4">
          <div className="space-y-2">
            <div className="text-xs font-medium text-muted-foreground">
              {t("admin.channels.channelModelSheet.addParamsBuiltin")}
            </div>
            {availableCanonical.length ? (
              <div className="divide-y rounded-lg border">
                {availableCanonical.map((item) => {
                  const label = canonicalFieldLabel(t, capability, item.key) || item.label || item.key;
                  const summary = capabilityFieldParts(t, capability, [item], locale)[0] ?? "";
                  return (
                    <div key={item.key} className="flex flex-wrap items-center gap-2 px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium">
                          {label}
                          <span className="font-mono text-[10px] font-normal text-muted-foreground">
                            {item.key}
                          </span>
                          <Badge
                            variant="outline"
                            className="h-4 px-1.5 font-mono text-[10px] font-normal"
                          >
                            {customParamTypeLabel(t, item.type)}
                          </Badge>
                        </div>
                        {summary ? (
                          <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{summary}</div>
                        ) : null}
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        aria-label={String(
                          t("admin.channels.channelModelSheet.addParamsAria", { label }),
                        )}
                        onClick={() => addCanonicalField(item.key)}
                      >
                        <PlusOutlined className="size-3" />
                        {t("admin.channels.schemaEditor.add")}
                      </Button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <FieldDescription className="text-xs leading-relaxed">
                {t("admin.channels.channelModelSheet.addParamsBuiltinEmpty")}
              </FieldDescription>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-medium text-muted-foreground">
                {t("admin.channels.channelModelSheet.addParamsCustom")}
              </div>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => {
                  onLocalErrorChange(null);
                  setCustomDialog({ mode: "create" });
                }}
              >
                <PlusOutlined className="size-3" />
                {t("admin.channels.schemaEditor.custom.new")}
              </Button>
            </div>
            {customFields.length === 0 ? (
              <Empty className="border border-dashed p-6">
                <EmptyHeader className="gap-1">
                  <EmptyMedia variant="icon">
                    <SettingOutlined className="size-4" />
                  </EmptyMedia>
                  <EmptyTitle className="text-sm font-medium">
                    {t("admin.channels.channelModelSheet.addParamsCustomEmptyTitle")}
                  </EmptyTitle>
                  <EmptyDescription className="text-xs">
                    {t("admin.channels.schemaEditor.custom.emptyDesc")}
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <div className="divide-y rounded-lg border">
                {customFields.map((definition) => {
                  const label = customParamFieldName(definition, locale);
                  const summary = customParamFieldSummary(t, definition, locale).join(" · ");
                  return (
                    <div key={definition.key} className="flex flex-wrap items-center gap-2 px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium">
                          {label}
                          <span className="font-mono text-[10px] font-normal text-muted-foreground">
                            {definition.key}
                          </span>
                          <Badge
                            variant="outline"
                            className="h-4 px-1.5 font-mono text-[10px] font-normal"
                          >
                            {customParamTypeLabel(t, definition.type)}
                          </Badge>
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{summary}</div>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => openEditCustomField(definition.key)}
                      >
                        <EditOutlined className="size-3" />
                        {t("admin.channels.schemaEditor.custom.edit")}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <Card className="gap-4 py-4">
        <CardHeader className="gap-1 px-4">
          <CardTitle className="text-sm">{t("admin.channels.schemaEditor.previewTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="px-4">
          <ChannelSchemaPreview
            capability={capability}
            schema={effectiveSchema}
            videoModes={draft.videoModes}
          />
        </CardContent>
      </Card>

      {customDialog?.mode === "create" ? (
        <ChannelCustomParamDialog
          key="create"
          mode="create"
          initialField={null}
          otherKeys={customDialogOtherKeys}
          onCancel={() => setCustomDialog(null)}
          onSave={saveCustomField}
        />
      ) : null}
      {customDialog?.mode === "edit" && editingDefinition ? (
        <ChannelCustomParamDialog
          key={`edit-${editingDefinition.key}`}
          mode="edit"
          initialField={editingDefinition}
          otherKeys={customDialogOtherKeys}
          onCancel={() => setCustomDialog(null)}
          onSave={saveCustomField}
        />
      ) : null}
    </div>
  );
}
