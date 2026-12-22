"use client";

import {
  CUSTOM_PARAM_TYPES,
  type CustomParamField,
  type CustomParamFieldType,
  isCustomParamFieldType,
  type ValidationIssue,
} from "@leosa/shared/channels";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { DeleteOutlined, PlusOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import { AdminFieldError } from "../components/AdminFieldError";
import {
  changeCustomParamType,
  type CustomParamFieldFormDraft,
  customParamFieldFormDraftOf,
  type CustomParamFormIssueTarget,
  locateCustomParamFormIssue,
  newCustomParamFieldFormDraft,
  newCustomParamOptionRow,
  normalizeCustomParamFieldForm,
  validateCustomParamFieldForm,
} from "./channel-custom-param-form";
import { customParamTypeLabel, validationMessage } from "./channels-meta";

const FIELD_IDS = {
  key: "cm-custom-param-key",
  labelZh: "cm-custom-param-label-zh",
  labelEn: "cm-custom-param-label-en",
  type: "cm-custom-param-type",
  options: "cm-custom-param-options",
  defaultOption: "cm-custom-param-default-option",
  defaultSwitch: "cm-custom-param-default-switch",
  min: "cm-custom-param-min",
  max: "cm-custom-param-max",
  step: "cm-custom-param-step",
  defaultNumber: "cm-custom-param-default-number",
  unit: "cm-custom-param-unit",
  maxLength: "cm-custom-param-max-length",
  defaultText: "cm-custom-param-default-text",
} as const;

function errorId(target: string): string {
  return `${target}-error`;
}

function optionFieldId(prefix: string, rowId: string, suffix: string): string {
  return `cm-custom-${prefix}-${rowId}-${suffix}`;
}

interface ChannelCustomParamDialogProps {
  mode: "create" | "edit";
  initialField: CustomParamField | null;
  otherKeys: readonly string[];
  onCancel: () => void;
  onSave: (field: CustomParamField) => void;
}

/** 渠道模型抽屉内的本地自定义参数编辑对话框（新增 / 编辑）。 */
export function ChannelCustomParamDialog({
  mode,
  initialField,
  otherKeys,
  onCancel,
  onSave,
}: ChannelCustomParamDialogProps) {
  const { t, i18n } = useTranslation();
  const locale = String(i18n.language || "zh").toLowerCase().startsWith("en") ? "en" : "zh";
  const [form, setForm] = useState<CustomParamFieldFormDraft>(() =>
    initialField ? customParamFieldFormDraftOf(initialField) : newCustomParamFieldFormDraft(),
  );
  const [issues, setIssues] = useState<ValidationIssue[]>([]);

  const located = issues.map((issue) => locateCustomParamFormIssue(issue, form.type));

  const updateForm = (updater: (prev: CustomParamFieldFormDraft) => CustomParamFieldFormDraft) => {
    setForm(updater);
    setIssues([]);
  };

  const errorFor = (target: CustomParamFormIssueTarget, optionIndex?: number): string | null => {
    const hit = located.find(
      (item) =>
        item.target === target &&
        (optionIndex === undefined ? item.optionIndex === undefined : item.optionIndex === optionIndex),
    );
    return hit ? validationMessage(t, hit.issue) : null;
  };

  const optionErrorFor = (index: number): string | null => {
    const hit = located.find(
      (item) =>
        item.optionIndex === index &&
        (item.target === "optionValue" ||
          item.target === "optionLabelZh" ||
          item.target === "optionLabelEn"),
    );
    return hit ? validationMessage(t, hit.issue) : null;
  };

  const invalidProps = (message: string | null, id: string) => ({
    "aria-invalid": message ? true : undefined,
    "aria-describedby": message ? id : undefined,
  });

  const focusFirstIssue = (issue: ValidationIssue) => {
    const target = locateCustomParamFormIssue(issue, form.type);
    let id: string;
    switch (target.target) {
      case "key":
        id = FIELD_IDS.key;
        break;
      case "labelZh":
        id = FIELD_IDS.labelZh;
        break;
      case "labelEn":
        id = FIELD_IDS.labelEn;
        break;
      case "type":
        id = FIELD_IDS.type;
        break;
      case "optionValue":
      case "optionLabelZh":
      case "optionLabelEn": {
        const row = target.optionIndex !== undefined ? form.options[target.optionIndex] : undefined;
        if (!row) {
          id = FIELD_IDS.options;
          break;
        }
        id =
          target.target === "optionValue"
            ? optionFieldId("option", row.id, "value")
            : target.target === "optionLabelZh"
              ? optionFieldId("option", row.id, "label-zh")
              : optionFieldId("option", row.id, "label-en");
        break;
      }
      case "defaultOption":
        id = FIELD_IDS.defaultOption;
        break;
      case "defaultSwitch":
        id = FIELD_IDS.defaultSwitch;
        break;
      case "range":
      case "min":
        id = FIELD_IDS.min;
        break;
      case "max":
        id = FIELD_IDS.max;
        break;
      case "step":
        id = FIELD_IDS.step;
        break;
      case "defaultNumber":
        id = FIELD_IDS.defaultNumber;
        break;
      case "unit":
        id = FIELD_IDS.unit;
        break;
      case "maxLength":
        id = FIELD_IDS.maxLength;
        break;
      case "defaultText":
        id = FIELD_IDS.defaultText;
        break;
      case "options":
      default:
        id = FIELD_IDS.options;
        break;
    }
    requestAnimationFrame(() => {
      document.getElementById(id)?.focus();
    });
  };

  const handleSave = () => {
    const nextIssues = validateCustomParamFieldForm(form, otherKeys);
    if (nextIssues.length > 0) {
      setIssues(nextIssues);
      focusFirstIssue(nextIssues[0]!);
      return;
    }
    onSave(normalizeCustomParamFieldForm(form));
  };

  const keyError = errorFor("key");
  const labelZhError = errorFor("labelZh");
  const labelEnError = errorFor("labelEn");
  const typeError = errorFor("type");
  const defaultOptionError = errorFor("defaultOption");
  const defaultSwitchError = errorFor("defaultSwitch");
  const rangeError = errorFor("range");
  const stepError = errorFor("step");
  const unitError = errorFor("unit");
  const maxLengthError = errorFor("maxLength");
  const defaultTextError = errorFor("defaultText");

  const defaultOptionDisplay = (row: CustomParamFieldFormDraft["options"][number], index: number) => {
    const zh = row.labelZh.trim();
    const en = row.labelEn.trim();
    const value = row.value.trim();
    return (locale === "en" ? en || zh : zh || en) || value || String(
      t("admin.channels.schemaEditor.custom.form.optionFallback", { index: index + 1 }),
    );
  };

  const textCount = Array.from(form.defaultText).length;
  const numberClassName =
    "h-8 w-full [&>input]:h-8 [&>input]:font-mono [&>input]:text-xs [&>input]:tabular-nums";

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent className="gap-4 sm:max-w-[620px]">
        <DialogHeader className="gap-1">
          <DialogTitle className="text-base">
            {t(
              mode === "create"
                ? "admin.channels.schemaEditor.custom.form.titleCreate"
                : "admin.channels.schemaEditor.custom.form.titleEdit",
            )}
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            {t("admin.channels.schemaEditor.custom.form.description")}
          </DialogDescription>
        </DialogHeader>

        <div className="scrollbar-ui max-h-[68vh] space-y-4 overflow-y-auto py-1 pr-1">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field className="gap-1.5" data-invalid={keyError ? true : undefined}>
              <FieldLabel htmlFor={FIELD_IDS.key} className="text-xs font-medium">
                {t("admin.channels.schemaEditor.custom.form.key")}
              </FieldLabel>
              <Input
                id={FIELD_IDS.key}
                type="text"
                className="h-8 font-mono text-xs"
                autoComplete="off"
                spellCheck={false}
                placeholder={String(t("admin.channels.schemaEditor.custom.form.keyPlaceholder"))}
                value={form.key}
                {...invalidProps(keyError, errorId("cm-custom-param-key"))}
                onChange={(event) => {
                  const value = event.target.value;
                  updateForm((prev) => ({ ...prev, key: value }));
                }}
              />
              <AdminFieldError id={errorId("cm-custom-param-key")} message={keyError} />
              <FieldDescription className="text-xs leading-relaxed">
                {t("admin.channels.schemaEditor.custom.form.keyHint")}
              </FieldDescription>
            </Field>
            <Field className="gap-1.5" data-invalid={typeError ? true : undefined}>
              <FieldLabel htmlFor={FIELD_IDS.type} className="text-xs font-medium">
                {t("admin.channels.schemaEditor.custom.form.type")}
              </FieldLabel>
              <Select
                value={form.type}
                onValueChange={(value) => {
                  if (!isCustomParamFieldType(value)) return;
                  updateForm((prev) => changeCustomParamType(prev, value as CustomParamFieldType));
                }}
              >
                <SelectTrigger
                  id={FIELD_IDS.type}
                  className="h-8 w-full text-xs"
                  aria-label={String(t("admin.channels.schemaEditor.custom.form.type"))}
                  {...invalidProps(typeError, errorId("cm-custom-param-type"))}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CUSTOM_PARAM_TYPES.map((type) => (
                    <SelectItem key={type} value={type}>
                      {customParamTypeLabel(t, type)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <AdminFieldError id={errorId("cm-custom-param-type")} message={typeError} />
              <FieldDescription className="text-xs leading-relaxed">
                {t("admin.channels.schemaEditor.custom.form.typeHint")}
              </FieldDescription>
            </Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field className="gap-1.5" data-invalid={labelZhError ? true : undefined}>
              <FieldLabel htmlFor={FIELD_IDS.labelZh} className="text-xs font-medium">
                {t("admin.channels.schemaEditor.custom.form.labelZh")}
              </FieldLabel>
              <Input
                id={FIELD_IDS.labelZh}
                type="text"
                className="h-8 text-xs"
                placeholder={String(t("admin.channels.schemaEditor.custom.form.labelZhPlaceholder"))}
                value={form.labelZh}
                {...invalidProps(labelZhError, errorId("cm-custom-param-label-zh"))}
                onChange={(event) => {
                  const value = event.target.value;
                  updateForm((prev) => ({ ...prev, labelZh: value }));
                }}
              />
              <AdminFieldError id={errorId("cm-custom-param-label-zh")} message={labelZhError} />
            </Field>
            <Field className="gap-1.5" data-invalid={labelEnError ? true : undefined}>
              <FieldLabel htmlFor={FIELD_IDS.labelEn} className="text-xs font-medium">
                {t("admin.channels.schemaEditor.custom.form.labelEn")}
              </FieldLabel>
              <Input
                id={FIELD_IDS.labelEn}
                type="text"
                className="h-8 text-xs"
                placeholder={String(t("admin.channels.schemaEditor.custom.form.labelEnPlaceholder"))}
                value={form.labelEn}
                {...invalidProps(labelEnError, errorId("cm-custom-param-label-en"))}
                onChange={(event) => {
                  const value = event.target.value;
                  updateForm((prev) => ({ ...prev, labelEn: value }));
                }}
              />
              <AdminFieldError id={errorId("cm-custom-param-label-en")} message={labelEnError} />
            </Field>
          </div>
          <FieldDescription className="text-xs leading-relaxed">
            {t("admin.channels.schemaEditor.custom.form.labelHint")}
          </FieldDescription>

          {(form.type === "select" || form.type === "segmented") && (
            <div className="space-y-3 rounded-lg border bg-muted/20 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-medium">
                  {t("admin.channels.schemaEditor.custom.form.optionsLabel")}
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                  <Switch
                    size="sm"
                    checked={form.optionsNumeric}
                    aria-label={String(t("admin.channels.schemaEditor.custom.form.optionsNumeric"))}
                    onCheckedChange={(checked) =>
                      updateForm((prev) => ({ ...prev, optionsNumeric: Boolean(checked) }))
                    }
                  />
                  <span>{t("admin.channels.schemaEditor.custom.form.optionsNumeric")}</span>
                </label>
              </div>

              <div id={FIELD_IDS.options} tabIndex={-1} className="space-y-2 outline-none">
                {form.options.map((row, index) => {
                  const rowError = optionErrorFor(index);
                  const rowErrorId = optionFieldId("option", row.id, "error");
                  return (
                    <div
                      key={row.id}
                      className={cn(
                        "rounded-lg border bg-background p-2.5",
                        rowError && "border-destructive/50",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-muted-foreground">
                          {t("admin.channels.schemaEditor.custom.form.optionIndex", { index: index + 1 })}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          disabled={form.options.length <= 1}
                          aria-label={String(
                            t("admin.channels.schemaEditor.custom.form.removeOption", { index: index + 1 }),
                          )}
                          onClick={() =>
                            updateForm((prev) => {
                              if (prev.options.length <= 1) return prev;
                              const options = prev.options.filter((item) => item.id !== row.id);
                              const defaultOptionId =
                                prev.defaultOptionId === row.id
                                  ? (options[0]?.id ?? "")
                                  : prev.defaultOptionId;
                              return { ...prev, options, defaultOptionId };
                            })
                          }
                        >
                          <DeleteOutlined className="size-3.5" />
                        </Button>
                      </div>
                      <div className="mt-1.5 grid gap-2 sm:grid-cols-[minmax(0,120px)_minmax(0,1fr)_minmax(0,1fr)]">
                        <Field className="gap-1">
                          <FieldLabel
                            htmlFor={optionFieldId("option", row.id, "value")}
                            className="text-[11px] font-normal text-muted-foreground"
                          >
                            {t("admin.channels.schemaEditor.custom.form.optionValue")}
                          </FieldLabel>
                          <Input
                            id={optionFieldId("option", row.id, "value")}
                            type="text"
                            className="h-7 font-mono text-xs"
                            autoComplete="off"
                            inputMode={form.optionsNumeric ? "numeric" : "text"}
                            placeholder={String(
                              t("admin.channels.schemaEditor.custom.form.optionValuePlaceholder"),
                            )}
                            value={row.value}
                            aria-invalid={rowError ? true : undefined}
                            aria-describedby={rowError ? rowErrorId : undefined}
                            onChange={(event) => {
                              const value = event.target.value;
                              updateForm((prev) => ({
                                ...prev,
                                options: prev.options.map((item) =>
                                  item.id === row.id ? { ...item, value } : item,
                                ),
                              }));
                            }}
                          />
                        </Field>
                        <Field className="gap-1">
                          <FieldLabel
                            htmlFor={optionFieldId("option", row.id, "label-zh")}
                            className="text-[11px] font-normal text-muted-foreground"
                          >
                            {t("admin.channels.schemaEditor.custom.form.optionLabelZh")}
                          </FieldLabel>
                          <Input
                            id={optionFieldId("option", row.id, "label-zh")}
                            type="text"
                            className="h-7 text-xs"
                            placeholder={String(
                              t("admin.channels.schemaEditor.custom.form.optionLabelZhPlaceholder"),
                            )}
                            value={row.labelZh}
                            onChange={(event) => {
                              const value = event.target.value;
                              updateForm((prev) => ({
                                ...prev,
                                options: prev.options.map((item) =>
                                  item.id === row.id ? { ...item, labelZh: value } : item,
                                ),
                              }));
                            }}
                          />
                        </Field>
                        <Field className="gap-1">
                          <FieldLabel
                            htmlFor={optionFieldId("option", row.id, "label-en")}
                            className="text-[11px] font-normal text-muted-foreground"
                          >
                            {t("admin.channels.schemaEditor.custom.form.optionLabelEn")}
                          </FieldLabel>
                          <Input
                            id={optionFieldId("option", row.id, "label-en")}
                            type="text"
                            className="h-7 text-xs"
                            placeholder={String(
                              t("admin.channels.schemaEditor.custom.form.optionLabelEnPlaceholder"),
                            )}
                            value={row.labelEn}
                            onChange={(event) => {
                              const value = event.target.value;
                              updateForm((prev) => ({
                                ...prev,
                                options: prev.options.map((item) =>
                                  item.id === row.id ? { ...item, labelEn: value } : item,
                                ),
                              }));
                            }}
                          />
                        </Field>
                      </div>
                      <AdminFieldError id={rowErrorId} message={rowError} />
                    </div>
                  );
                })}
                <AdminFieldError
                  id={errorId("cm-custom-param-options")}
                  message={errorFor("options")}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() =>
                    updateForm((prev) => {
                      const row = newCustomParamOptionRow();
                      return {
                        ...prev,
                        options: [...prev.options, row],
                        defaultOptionId: prev.defaultOptionId || row.id,
                      };
                    })
                  }
                >
                  <PlusOutlined className="size-3" />
                  {t("admin.channels.schemaEditor.custom.form.addOption")}
                </Button>
              </div>

              <FieldDescription className="text-xs leading-relaxed">
                {t("admin.channels.schemaEditor.custom.form.optionsHint")}
              </FieldDescription>

              <Field className="gap-1.5" data-invalid={defaultOptionError ? true : undefined}>
                <FieldLabel htmlFor={FIELD_IDS.defaultOption} className="text-xs font-medium">
                  {t("admin.channels.schemaEditor.custom.form.defaultOption")}
                </FieldLabel>
                <Select
                  value={form.defaultOptionId}
                  onValueChange={(value) =>
                    updateForm((prev) => ({ ...prev, defaultOptionId: value }))
                  }
                >
                  <SelectTrigger
                    id={FIELD_IDS.defaultOption}
                    size="sm"
                    className="h-8 w-full text-xs sm:max-w-[280px]"
                    aria-label={String(t("admin.channels.schemaEditor.custom.form.defaultOption"))}
                    {...invalidProps(defaultOptionError, errorId("cm-custom-param-default-option"))}
                  >
                    <SelectValue
                      placeholder={String(t("admin.channels.schemaEditor.custom.form.defaultOptionPlaceholder"))}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {form.options.map((row, index) => (
                      <SelectItem key={row.id} value={row.id}>
                        {defaultOptionDisplay(row, index)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <AdminFieldError
                  id={errorId("cm-custom-param-default-option")}
                  message={defaultOptionError}
                />
              </Field>
            </div>
          )}

          {form.type === "switch" && (
            <div className="space-y-1.5 rounded-lg border bg-muted/20 p-3">
              <div className="flex items-center gap-2">
                <Switch
                  id={FIELD_IDS.defaultSwitch}
                  checked={form.defaultBoolean}
                  aria-label={String(t("admin.channels.schemaEditor.custom.form.switchDefault"))}
                  {...invalidProps(defaultSwitchError, errorId("cm-custom-param-default-switch"))}
                  onCheckedChange={(checked) =>
                    updateForm((prev) => ({ ...prev, defaultBoolean: Boolean(checked) }))
                  }
                />
                <span className="text-xs font-medium">
                  {form.defaultBoolean
                    ? t("admin.channels.schemaEditor.custom.form.switchOn")
                    : t("admin.channels.schemaEditor.custom.form.switchOff")}
                </span>
              </div>
              <AdminFieldError
                id={errorId("cm-custom-param-default-switch")}
                message={defaultSwitchError}
              />
              <FieldDescription className="text-xs leading-relaxed">
                {t("admin.channels.schemaEditor.custom.form.switchHint")}
              </FieldDescription>
            </div>
          )}

          {(form.type === "number" || form.type === "slider") && (
            <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Field className="gap-1" data-invalid={rangeError ? true : undefined}>
                  <FieldLabel htmlFor={FIELD_IDS.min} className="text-[11px] font-normal text-muted-foreground">
                    {t("admin.channels.schemaEditor.custom.form.min")}
                  </FieldLabel>
                  <NumberInput
                    id={FIELD_IDS.min}
                    controls={false}
                    className={numberClassName}
                    aria-label={String(t("admin.channels.schemaEditor.custom.form.min"))}
                    {...invalidProps(rangeError, errorId("cm-custom-param-min"))}
                    value={form.min}
                    onDraftChange={() => setIssues([])}
                    onChange={(parsed) =>
                      updateForm((prev) => ({ ...prev, min: parsed }))
                    }
                  />
                </Field>
                <Field className="gap-1" data-invalid={rangeError ? true : undefined}>
                  <FieldLabel htmlFor={FIELD_IDS.max} className="text-[11px] font-normal text-muted-foreground">
                    {t("admin.channels.schemaEditor.custom.form.max")}
                  </FieldLabel>
                  <NumberInput
                    id={FIELD_IDS.max}
                    controls={false}
                    className={numberClassName}
                    aria-label={String(t("admin.channels.schemaEditor.custom.form.max"))}
                    {...invalidProps(rangeError, errorId("cm-custom-param-max"))}
                    value={form.max}
                    onDraftChange={() => setIssues([])}
                    onChange={(parsed) =>
                      updateForm((prev) => ({ ...prev, max: parsed }))
                    }
                  />
                </Field>
                <Field className="gap-1" data-invalid={stepError ? true : undefined}>
                  <FieldLabel htmlFor={FIELD_IDS.step} className="text-[11px] font-normal text-muted-foreground">
                    {t("admin.channels.schemaEditor.custom.form.step")}
                  </FieldLabel>
                  <NumberInput
                    id={FIELD_IDS.step}
                    controls={false}
                    className={numberClassName}
                    aria-label={String(t("admin.channels.schemaEditor.custom.form.step"))}
                    {...invalidProps(stepError, errorId("cm-custom-param-step"))}
                    value={form.step}
                    onDraftChange={() => setIssues([])}
                    onChange={(parsed) =>
                      updateForm((prev) => ({ ...prev, step: parsed }))
                    }
                  />
                </Field>
                <Field className="gap-1" data-invalid={rangeError ? true : undefined}>
                  <FieldLabel
                    htmlFor={FIELD_IDS.defaultNumber}
                    className="text-[11px] font-normal text-muted-foreground"
                  >
                    {t("admin.channels.schemaEditor.custom.form.defaultNumber")}
                  </FieldLabel>
                  <NumberInput
                    id={FIELD_IDS.defaultNumber}
                    controls={false}
                    className={numberClassName}
                    aria-label={String(t("admin.channels.schemaEditor.custom.form.defaultNumber"))}
                    {...invalidProps(rangeError, errorId("cm-custom-param-default-number"))}
                    value={form.defaultNumber}
                    onDraftChange={() => setIssues([])}
                    onChange={(parsed) =>
                      updateForm((prev) => ({ ...prev, defaultNumber: parsed }))
                    }
                  />
                </Field>
              </div>
              <AdminFieldError id={errorId("cm-custom-param-min")} message={rangeError} />
              <AdminFieldError id={errorId("cm-custom-param-step")} message={stepError} />
              <Field className="max-w-[220px] gap-1" data-invalid={unitError ? true : undefined}>
                <FieldLabel htmlFor={FIELD_IDS.unit} className="text-[11px] font-normal text-muted-foreground">
                  {t("admin.channels.schemaEditor.custom.form.unit")}
                </FieldLabel>
                <Input
                  id={FIELD_IDS.unit}
                  type="text"
                  className="h-8 text-xs"
                  placeholder={String(t("admin.channels.schemaEditor.custom.form.unitPlaceholder"))}
                  value={form.unit}
                  {...invalidProps(unitError, errorId("cm-custom-param-unit"))}
                  onChange={(event) => {
                    const value = event.target.value;
                    updateForm((prev) => ({ ...prev, unit: value }));
                  }}
                />
                <AdminFieldError id={errorId("cm-custom-param-unit")} message={unitError} />
              </Field>
              <FieldDescription className="text-xs leading-relaxed">
                {t("admin.channels.schemaEditor.custom.form.numericHint")}
              </FieldDescription>
            </div>
          )}

          {(form.type === "text" || form.type === "textarea") && (
            <div className="space-y-3 rounded-lg border bg-muted/20 p-3">
              <Field className="max-w-[220px] gap-1.5" data-invalid={maxLengthError ? true : undefined}>
                <FieldLabel htmlFor={FIELD_IDS.maxLength} className="text-xs font-medium">
                  {t("admin.channels.schemaEditor.custom.form.maxLength")}
                </FieldLabel>
                <NumberInput
                  id={FIELD_IDS.maxLength}
                  controls={false}
                  className={numberClassName}
                  min={1}
                  max={8192}
                  step={1}
                  precision={0}
                  aria-label={String(t("admin.channels.schemaEditor.custom.form.maxLength"))}
                  {...invalidProps(maxLengthError, errorId("cm-custom-param-max-length"))}
                  value={form.maxLength}
                  onDraftChange={() => setIssues([])}
                  onChange={(parsed) => updateForm((prev) => ({ ...prev, maxLength: parsed }))}
                />
                <AdminFieldError id={errorId("cm-custom-param-max-length")} message={maxLengthError} />
                <FieldDescription className="text-xs leading-relaxed">
                  {t("admin.channels.schemaEditor.custom.form.maxLengthHint")}
                </FieldDescription>
              </Field>
              <Field className="gap-1.5" data-invalid={defaultTextError ? true : undefined}>
                <FieldLabel htmlFor={FIELD_IDS.defaultText} className="text-xs font-medium">
                  {t("admin.channels.schemaEditor.custom.form.defaultText")}
                </FieldLabel>
                {form.type === "textarea" ? (
                  <Textarea
                    id={FIELD_IDS.defaultText}
                    rows={3}
                    className="min-h-[84px] text-xs"
                    placeholder={String(
                      t("admin.channels.schemaEditor.custom.form.defaultTextareaPlaceholder"),
                    )}
                    value={form.defaultText}
                    {...invalidProps(defaultTextError, errorId("cm-custom-param-default-text"))}
                    onChange={(event) => {
                      const value = event.target.value;
                      updateForm((prev) => ({ ...prev, defaultText: value }));
                    }}
                  />
                ) : (
                  <Input
                    id={FIELD_IDS.defaultText}
                    type="text"
                    className="h-8 text-xs"
                    placeholder={String(
                      t("admin.channels.schemaEditor.custom.form.defaultTextPlaceholder"),
                    )}
                    value={form.defaultText}
                    {...invalidProps(defaultTextError, errorId("cm-custom-param-default-text"))}
                    onChange={(event) => {
                      const value = event.target.value;
                      updateForm((prev) => ({ ...prev, defaultText: value }));
                    }}
                  />
                )}
                <AdminFieldError
                  id={errorId("cm-custom-param-default-text")}
                  message={defaultTextError}
                />
                <FieldDescription className="text-xs leading-relaxed">
                  {t("admin.channels.schemaEditor.custom.form.textCount", {
                    count: textCount,
                    maxLength: form.maxLength ?? "—",
                  })}
                  {" · "}
                  {t("admin.channels.schemaEditor.custom.form.defaultHint")}
                </FieldDescription>
              </Field>
            </div>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={onCancel}>
            {t("admin.channels.schemaEditor.custom.form.cancel")}
          </Button>
          <Button type="button" onClick={handleSave}>
            {t(
              mode === "create"
                ? "admin.channels.schemaEditor.custom.form.saveCreate"
                : "admin.channels.schemaEditor.custom.form.saveEdit",
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
