"use client";

import {
  type ChannelCapability,
  cloneData,
  draftVideoModes,
  normalizeVideoModes,
  optionValueForSchema,
  type ParamField,
  type ParamFieldValue,
  sameOption,
  SCHEMA_PRESETS,
  schemaCanonicalFields,
  schemaFieldByKey,
  schemaFieldSeed,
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
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { CaretUpOutlined, CheckOutlined, PlusOutlined } from "@/components/ui/AppIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import type { ChannelModelDraft } from "./channels-drafts";
import {
  canonicalFieldLabel,
  plannedVideoModeLabels,
  videoModeDescOf,
  videoModeLabelOf,
  videoRoleLabel,
} from "./channels-meta";
import { ChannelSchemaPreview } from "./ChannelSchemaPreview";
import {
  FieldLabel,
  FormHint,
  PlannedBadge,
  SheetSectionHead,
} from "./ChannelsUi";

export type DraftUpdater = (updater: (prev: ChannelModelDraft) => ChannelModelDraft) => void;

interface Props {
  draft: ChannelModelDraft;
  updateDraft: DraftUpdater;
  onError: (message: string) => void;
  onCollapse: () => void;
}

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
  onError,
}: {
  capability: ChannelCapability;
  canonical: ParamField;
  field: ParamField;
  updateField: (key: string, mutate: (field: ParamField) => void) => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const [addText, setAddText] = useState("");
  const selected = Array.isArray(field.options) ? field.options : [];
  const suggestions = schemaOptionSuggestions(canonical);
  const choices = uniqueValues([
    ...suggestions,
    ...selected.filter((value) => !suggestions.some((item) => sameOption(item, value))),
  ]);
  const label = canonicalFieldLabel(t, capability, canonical.key) || canonical.label || canonical.key;
  const defaultOption = selected.find((value) => sameOption(value, field.default)) ?? selected[0];

  const toggleOption = (value: string | number) => {
    updateField(field.key, (target) => {
      const list = Array.isArray(target.options) ? target.options.slice() : [];
      const index = list.findIndex((item) => sameOption(item, value));
      if (index >= 0) list.splice(index, 1);
      else list.push(value);
      target.options = sortSchemaOptionValues(canonical, list);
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
      target.options = sortSchemaOptionValues(canonical, [...current, ...additions]);
      if (!target.options.some((item) => sameOption(item, target.default))) target.default = target.options[0];
    });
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
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {selected.map((option) => (
                  <SelectItem key={String(option)} value={String(option)}>
                    {String(option)}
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
          const text = String(value);
          return (
            <Tooltip key={`${typeof value}:${text}`}>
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
          type="text"
          value={addText}
          onChange={(event) => setAddText(event.target.value)}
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
      <FormHint>{t("admin.channels.schemaEditor.optionsHint")}</FormHint>
    </div>
  );
}

function SchemaFieldConfig({
  capability,
  canonical,
  field,
  updateField,
  onError,
}: {
  capability: ChannelCapability;
  canonical: ParamField;
  field: ParamField;
  updateField: (key: string, mutate: (field: ParamField) => void) => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  if (canonical.type === "refImages" || canonical.type === "refVideos" || canonical.type === "refAudios") {
    return <FormHint>{t("admin.channels.schemaEditor.refHint")}</FormHint>;
  }
  if (canonical.type === "select" || canonical.type === "segmented") {
    return (
      <SchemaOptionsEditor
        capability={capability}
        canonical={canonical}
        field={field}
        updateField={updateField}
        onError={onError}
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
  onError,
}: {
  draft: ChannelModelDraft;
  updateDraft: DraftUpdater;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const vm = draftVideoModes(draft) ?? normalizeVideoModes(draft.videoModes);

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
        onError(String(t("admin.channels.schemaEditor.keepOneMode")));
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
    <div className="space-y-2.5">
      <SheetSectionHead
        label={t("admin.channels.schemaEditor.videoModesLabel")}
        title={
          <>
            {t("admin.channels.schemaEditor.videoModesTitle")}{" "}
            <span className="text-xs font-normal text-muted-foreground">{vm.supported.length}</span>
          </>
        }
      />
      <FormHint>
        {t("admin.channels.schemaEditor.videoModesHint", {
          planned: plannedVideoModeLabels(t).join("、"),
        })}
      </FormHint>
      <div className="space-y-1.5">
        {VIDEO_MODES.map((mode) => {
          const on = vm.supported.includes(mode.key);
          const isDefault = vm.default === mode.key;
          const limit = mode.imageLimit;
          const label = videoModeLabelOf(t, mode.key);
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
                  <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <span>{t("admin.channels.schemaEditor.maxRefImages")}</span>
                    <NumberInput
                      controls={false}
                      className="h-7 w-[68px] [&>input]:h-7 [&>input]:font-mono [&>input]:text-xs [&>input]:tabular-nums"
                      min={limit.min}
                      max={limit.max}
                      step={1}
                      precision={0}
                      value={videoModeMaxImages(vm, mode.key)}
                      aria-label={t("admin.channels.schemaEditor.maxRefImagesAria", { label })}
                      onChange={(parsed) => commitMaxImages(mode, parsed)}
                    />
                    <span className="font-mono">
                      {limit.min}–{limit.max}
                    </span>
                  </label>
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
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** 前台能力编辑器：视频模式、预设、字段勾选与配置，以及前台表单预览。 */
export function ChannelSchemaEditor({ draft, updateDraft, onError, onCollapse }: Props) {
  const { t } = useTranslation();
  const capability = draft.capability;
  const canonical = schemaCanonicalFields(capability);
  const presetKey = schemaPresetKeyFor(draft.paramSchema, capability);
  const presets = Object.entries(SCHEMA_PRESETS).filter(([, preset]) => preset.capability === capability);

  const updateField = (key: string, mutate: (field: ParamField) => void) => {
    updateDraft((prev) => {
      const schema = cloneData(prev.paramSchema);
      const field = schemaFieldByKey(schema, key);
      if (field) mutate(field);
      return { ...prev, paramSchema: schema };
    });
  };

  const toggleField = (key: string, checked: boolean) => {
    updateDraft((prev) => {
      const schema = cloneData(prev.paramSchema);
      const index = schema.fields.findIndex((field) => field.key === key);
      if (checked && index < 0) {
        const seed = schemaFieldSeed(prev.capability, key);
        if (seed) {
          schema.fields.push(seed);
          const order = schemaCanonicalFields(prev.capability).map((field) => field.key);
          schema.fields.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
        }
      } else if (!checked && index >= 0) {
        schema.fields.splice(index, 1);
      }
      return { ...prev, paramSchema: schema };
    });
  };

  return (
    <div className="space-y-4">
      {capability === "video" ? <VideoModesEditor draft={draft} updateDraft={updateDraft} onError={onError} /> : null}

      <div>
        <FieldLabel htmlFor="cm-schema-preset">{t("admin.channels.schemaEditor.presetLabel")}</FieldLabel>
        <Select
          value={presetKey}
          onValueChange={(value) => {
            if (value === "custom") return;
            updateDraft((prev) => ({
              ...prev,
              paramSchema: withPreservedSchemaSelections(schemaFromPreset(value), prev.paramSchema),
            }));
          }}
        >
          <SelectTrigger id="cm-schema-preset" className="h-8 w-full max-w-[280px] text-[13px]" aria-label={t("admin.channels.schemaEditor.presetLabel")}>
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
        <FormHint className="mt-1">{t("admin.channels.schemaEditor.fieldsHint")}</FormHint>
      </div>

      <div className="space-y-1.5">
        {canonical.map((item) => {
          const field = schemaFieldByKey(draft.paramSchema, item.key);
          const checked = Boolean(field);
          const label = canonicalFieldLabel(t, capability, item.key) || item.label || item.key;
          return (
            <div
              key={item.key}
              className={
                checked
                  ? "space-y-2 rounded-lg border bg-muted/20 px-3 py-2"
                  : "rounded-lg border border-dashed px-3 py-2"
              }
            >
              <label className="flex cursor-pointer items-center gap-2">
                <Checkbox
                  checked={checked}
                  aria-label={label}
                  onCheckedChange={(next) => toggleField(item.key, next === true)}
                />
                <span className="min-w-0 flex-1 text-xs font-medium">
                  {label} <span className="font-mono text-[10px] font-normal text-muted-foreground">{item.key}</span>
                </span>
                <span className="font-mono text-[10px] text-muted-foreground">{item.type}</span>
              </label>
              {field ? (
                <SchemaFieldConfig
                  capability={capability}
                  canonical={item}
                  field={field}
                  updateField={updateField}
                  onError={onError}
                />
              ) : null}
            </div>
          );
        })}
      </div>

      <div>
        <SheetSectionHead
          label={t("admin.channels.schemaEditor.previewLabel")}
          title={t("admin.channels.schemaEditor.previewTitle")}
        />
        <ChannelSchemaPreview
          capability={capability}
          schema={draft.paramSchema}
          videoModes={draft.videoModes}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <FormHint>{t("admin.channels.schemaEditor.footHint")}</FormHint>
        <Button type="button" variant="outline" size="sm" aria-expanded="true" onClick={onCollapse}>
          <CaretUpOutlined className="size-3.5" />
          {t("admin.channels.schemaEditor.collapse")}
        </Button>
      </div>
    </div>
  );
}

