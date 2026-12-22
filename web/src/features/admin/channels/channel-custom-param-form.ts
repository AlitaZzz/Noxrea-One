import {
  type CustomParamField,
  type CustomParamFieldInputLike,
  type CustomParamFieldType,
  type CustomParamOption,
  normalizeCustomParamField,
  sameOption,
  validateCustomParamField,
  type ValidationIssue,
} from "@leosa/shared/channels";
import type { TFunction } from "i18next";

export interface CustomParamOptionRow {
  id: string;
  value: string;
  labelZh: string;
  labelEn: string;
}

export interface CustomParamFieldFormDraft {
  key: string;
  labelZh: string;
  labelEn: string;
  type: CustomParamFieldType;
  optionsNumeric: boolean;
  options: CustomParamOptionRow[];
  defaultOptionId: string;
  defaultBoolean: boolean;
  min: number | null;
  max: number | null;
  step: number | null;
  unit: string;
  defaultNumber: number | null;
  maxLength: number | null;
  defaultText: string;
}

export type CustomParamFormIssueTarget =
  | "key"
  | "labelZh"
  | "labelEn"
  | "type"
  | "options"
  | "optionValue"
  | "optionLabelZh"
  | "optionLabelEn"
  | "defaultOption"
  | "defaultSwitch"
  | "range"
  | "min"
  | "max"
  | "step"
  | "defaultNumber"
  | "unit"
  | "maxLength"
  | "defaultText";

export interface CustomParamFormIssue {
  issue: ValidationIssue;
  target: CustomParamFormIssueTarget;
  optionIndex?: number;
}

let optionRowSequence = 0;

export function newCustomParamOptionRow(
  value = "",
  labelZh = "",
  labelEn = "",
): CustomParamOptionRow {
  optionRowSequence += 1;
  return { id: `custom-param-option-${optionRowSequence}`, value, labelZh, labelEn };
}

function emptyTypeConfig(type: CustomParamFieldType): Partial<CustomParamFieldFormDraft> {
  if (type === "select" || type === "segmented") {
    const row = newCustomParamOptionRow();
    return { optionsNumeric: false, options: [row], defaultOptionId: row.id };
  }
  if (type === "switch") return { defaultBoolean: false };
  if (type === "number" || type === "slider") {
    return { min: null, max: null, step: 1, unit: "", defaultNumber: null };
  }
  return { maxLength: null, defaultText: "" };
}

export function newCustomParamFieldFormDraft(
  type: CustomParamFieldType = "select",
): CustomParamFieldFormDraft {
  return {
    key: "",
    labelZh: "",
    labelEn: "",
    type,
    optionsNumeric: false,
    options: [],
    defaultOptionId: "",
    defaultBoolean: false,
    min: null,
    max: null,
    step: 1,
    unit: "",
    defaultNumber: null,
    maxLength: null,
    defaultText: "",
    ...emptyTypeConfig(type),
  };
}

/** 切换控件类型时重置为新类型适用配置，保留字段键与双语名称。 */
export function changeCustomParamType(
  form: CustomParamFieldFormDraft,
  type: CustomParamFieldType,
): CustomParamFieldFormDraft {
  if (form.type === type) return form;
  return {
    ...form,
    optionsNumeric: false,
    options: [],
    defaultOptionId: "",
    defaultBoolean: false,
    min: null,
    max: null,
    step: 1,
    unit: "",
    defaultNumber: null,
    maxLength: null,
    defaultText: "",
    ...emptyTypeConfig(type),
    type,
  };
}

export function customParamFieldFormDraftOf(field: CustomParamField): CustomParamFieldFormDraft {
  const base = newCustomParamFieldFormDraft(field.type);
  const next: CustomParamFieldFormDraft = {
    ...base,
    key: field.key,
    labelZh: field.labelZh,
    labelEn: field.labelEn,
  };
  if (field.type === "select" || field.type === "segmented") {
    const options = field.options ?? [];
    next.optionsNumeric = options.length > 0 && typeof options[0]!.value === "number";
    next.options = options.map((option) =>
      newCustomParamOptionRow(String(option.value), option.labelZh ?? "", option.labelEn ?? ""),
    );
    const matched = options.findIndex((option) => sameOption(option.value, field.default));
    next.defaultOptionId = matched >= 0 ? next.options[matched]!.id : (next.options[0]?.id ?? "");
  } else if (field.type === "switch") {
    next.defaultBoolean = Boolean(field.default);
  } else if (field.type === "number" || field.type === "slider") {
    next.min = typeof field.min === "number" ? field.min : null;
    next.max = typeof field.max === "number" ? field.max : null;
    next.step = typeof field.step === "number" ? field.step : 1;
    next.unit = field.unit ?? "";
    next.defaultNumber = typeof field.default === "number" ? field.default : null;
  } else {
    next.maxLength = typeof field.maxLength === "number" ? field.maxLength : null;
    next.defaultText = typeof field.default === "string" ? field.default : "";
  }
  return next;
}

export function customParamFieldInputOf(form: CustomParamFieldFormDraft): CustomParamFieldInputLike {
  const base: CustomParamFieldInputLike = {
    key: form.key.trim(),
    labelZh: form.labelZh.trim(),
    labelEn: form.labelEn.trim(),
    type: form.type,
  };
  if (form.type === "select" || form.type === "segmented") {
    const options = form.options.map((row) => {
      const rawValue = row.value.trim();
      let value: unknown;
      if (form.optionsNumeric) value = rawValue === "" ? Number.NaN : Number(rawValue);
      else value = row.value;
      const labelZh = row.labelZh.trim();
      const labelEn = row.labelEn.trim();
      if (!labelZh && !labelEn) {
        return { value };
      }
      return { value, labelZh, labelEn };
    });
    const matched = form.options.find((row) => row.id === form.defaultOptionId);
    let defaultValue: unknown;
    if (matched) {
      const rawValue = matched.value.trim();
      defaultValue = form.optionsNumeric
        ? rawValue === ""
          ? undefined
          : Number(rawValue)
        : matched.value;
    }
    return { ...base, options, default: defaultValue };
  }
  if (form.type === "switch") return { ...base, default: form.defaultBoolean };
  if (form.type === "number" || form.type === "slider") {
    return {
      ...base,
      min: form.min ?? undefined,
      max: form.max ?? undefined,
      step: form.step ?? undefined,
      default: form.defaultNumber ?? undefined,
      unit: form.unit.trim() === "" ? undefined : form.unit,
    };
  }
  return {
    ...base,
    maxLength: form.maxLength ?? undefined,
    default: form.defaultText,
  };
}

/** 校验本地自定义参数表单；除共享字段校验外补充当前模型内重复 key 检查。 */
export function validateCustomParamFieldForm(
  form: CustomParamFieldFormDraft,
  otherKeys: readonly string[],
): ValidationIssue[] {
  const issues = validateCustomParamField(customParamFieldInputOf(form));
  const key = form.key.trim();
  if (key && otherKeys.includes(key) && !issues.some((issue) => issue.code === "param.field_duplicate")) {
    issues.push({ code: "param.field_duplicate", params: { key } });
  }
  return issues;
}

export function normalizeCustomParamFieldForm(form: CustomParamFieldFormDraft): CustomParamField {
  return normalizeCustomParamField(customParamFieldInputOf(form));
}

export function locateCustomParamFormIssue(
  issue: ValidationIssue,
  type: CustomParamFieldType,
): CustomParamFormIssue {
  const params = issue.params ?? {};
  const rawIndex = params.index;
  const optionIndex = typeof rawIndex === "number" ? rawIndex : undefined;
  if (
    issue.code === "custom_param.key_invalid" ||
    issue.code === "custom_param.key_reserved" ||
    issue.code === "custom_param.key_conflict" ||
    issue.code === "param.field_duplicate"
  ) {
    return { issue, target: "key" };
  }
  if (issue.code === "custom_param.label_invalid") {
    return { issue, target: params.field === "labelEn" ? "labelEn" : "labelZh" };
  }
  if (issue.code === "custom_param.option_label_invalid") {
    return {
      issue,
      target: params.field === "labelEn" ? "optionLabelEn" : "optionLabelZh",
      ...(optionIndex !== undefined ? { optionIndex } : {}),
    };
  }
  if (issue.code === "param.options_empty") return { issue, target: "options" };
  if (issue.code === "param.options_invalid" || issue.code === "param.options_duplicate") {
    return {
      issue,
      target: optionIndex !== undefined ? "optionValue" : "options",
      ...(optionIndex !== undefined ? { optionIndex } : {}),
    };
  }
  if (issue.code === "param.default_invalid") {
    if (type === "select" || type === "segmented") return { issue, target: "defaultOption" };
    if (type === "switch") return { issue, target: "defaultSwitch" };
    if (type === "number" || type === "slider") return { issue, target: "defaultNumber" };
    return { issue, target: "defaultText" };
  }
  if (issue.code === "param.range_invalid") return { issue, target: "range" };
  if (issue.code === "param.step_invalid") return { issue, target: "step" };
  if (issue.code === "custom_param.max_length_invalid") return { issue, target: "maxLength" };
  if (issue.code === "param.type_invalid") return { issue, target: "type" };
  if (issue.code === "param.schema_invalid") return { issue, target: "unit" };
  return { issue, target: "options" };
}

export function customParamOptionName(option: CustomParamOption, locale: string): string {
  const en = String(locale || "").toLowerCase().startsWith("en");
  const localized = en ? option.labelEn : option.labelZh;
  return localized || option.labelZh || option.labelEn || String(option.value);
}

export function customParamFieldName(
  field: Pick<CustomParamField, "key" | "labelZh" | "labelEn">,
  locale: string,
): string {
  const en = String(locale || "").toLowerCase().startsWith("en");
  return (en ? field.labelEn : field.labelZh) || field.labelZh || field.labelEn || field.key;
}

export function customParamFieldSummary(
  t: TFunction,
  field: CustomParamField,
  locale: string,
): string[] {
  const parts: string[] = [];
  if (field.type === "select" || field.type === "segmented") {
    const options = field.options ?? [];
    parts.push(
      String(
        t("admin.channels.schemaEditor.custom.summary.options", {
          options: options
            .map((option) => {
              const label = customParamOptionName(option, locale);
              return label === String(option.value) ? label : `${label} (${String(option.value)})`;
            })
            .join(" / "),
        }),
      ),
    );
    const matched = options.find((option) => sameOption(option.value, field.default));
    if (matched) {
      parts.push(
        String(
          t("admin.channels.schemaEditor.custom.summary.default", {
            value: customParamOptionName(matched, locale),
          }),
        ),
      );
    }
    return parts;
  }
  if (field.type === "switch") {
    parts.push(
      String(
        field.default
          ? t("admin.channels.schemaEditor.custom.summary.switchOn")
          : t("admin.channels.schemaEditor.custom.summary.switchOff"),
      ),
    );
    return parts;
  }
  if (field.type === "number" || field.type === "slider") {
    parts.push(
      String(
        t("admin.channels.schemaEditor.custom.summary.numeric", {
          min: field.min ?? "—",
          max: field.max ?? "—",
          unit: field.unit ? ` ${field.unit}` : "",
          step: field.step ?? "—",
          defaultValue: field.default,
        }),
      ),
    );
    return parts;
  }
  parts.push(
    String(
      t("admin.channels.schemaEditor.custom.summary.maxLength", {
        maxLength: field.maxLength ?? "—",
      }),
    ),
  );
  return parts;
}
