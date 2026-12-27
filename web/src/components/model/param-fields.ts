import { localizedFieldLabel, localizedOptionLabel } from "@leosa/shared/channels";
import type { TFunction } from "i18next";

import type { ParamFieldView, ParamOptionView } from "@/components/ui/ParamFields";
import type { ParamField } from "@/lib/types/models";

/** 提取参数默认值（仅 schema 中声明了 default 的字段） */
export function fieldDefaults(fields: readonly ParamField[]): Record<string, unknown> {
  return Object.fromEntries(
    fields.filter((field) => field.default !== undefined).map((field) => [field.key, field.default]),
  );
}

/**
 * 按 schema 字段语义归一化参数值：选项字段不在 options → 默认值；
 * switch 非布尔 → 默认值；slider / number 非有限数字 → 默认值，越界夹取到 min / max。
 */
export function normalizeParamFieldValue(field: ParamField, value: unknown): unknown {
  if (value === undefined) return undefined;
  const declaredOptions = field.options ?? [];
  if (declaredOptions.length > 0) {
    return (declaredOptions as readonly unknown[]).includes(value) ? value : field.default;
  }
  if (field.type === "switch") {
    return typeof value === "boolean" ? value : field.default;
  }
  if (field.type === "slider" || field.type === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) return field.default;
    if (field.min !== undefined && value < field.min) return field.min;
    if (field.max !== undefined && value > field.max) return field.max;
    return value;
  }
  if (isRefFieldType(field.type)) {
    return Array.isArray(value) && value.every((item) => typeof item === "string")
      ? value
      : field.default;
  }
  if (field.type === "select" || field.type === "segmented") {
    return field.default;
  }
  if (field.type === "text" || field.type === "textarea") {
    if (typeof value !== "string") return field.default;
    if (field.maxLength !== undefined && Array.from(value).length > field.maxLength) return field.default;
    return value;
  }
  if (typeof value === "string" || (typeof value === "number" && Number.isFinite(value))) {
    return value;
  }
  return field.default;
}

/** 按 schema 字段白名单构建提交参数：只收 schema 声明且已有值的字段 */
export function buildParamSubmission(
  fields: readonly ParamField[],
  values: Record<string, unknown>,
): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  for (const field of fields) {
    const value = values[field.key];
    if (value !== undefined) params[field.key] = value;
  }
  return params;
}

function isRefFieldType(type: ParamField["type"]): boolean {
  return type === "refImages" || type === "refVideos" || type === "refAudios";
}

/**
 * 前台参数控件视图类型：
 * - ratio（画幅比例）固定为比例图标分段网格；
 * - resolution（清晰度）固定为分段选择按钮，不受选项数量与文案长度影响；
 * - 其余字段沿用 schema 字段类型（自定义 select 仍由 ParamFields 按选项数量 / 文案长度自适应）。
 */
export function paramFieldViewType(field: Pick<ParamField, "key" | "type">): ParamFieldView["type"] {
  if (field.type === "select" && field.key === "ratio") return "ratio";
  if (field.key === "resolution") return "segmented";
  return field.type as Exclude<ParamField["type"], "refImages" | "refVideos" | "refAudios">;
}

/** Resolve the model schema into UI data, including translation and adaptive ratio semantics. */
export function toParamFieldViews(
  fields: readonly ParamField[],
  t: TFunction,
  locale = "zh",
): ParamFieldView[] {
  return fields.flatMap((field) => {
    if (isRefFieldType(field.type)) return [];
    const isRatio = field.key === "ratio";
    const unit = !isRatio
      ? field.unit !== undefined
        ? String(t(`param.unit.${field.key}`, { defaultValue: field.unit }))
        : field.type === "slider" || field.type === "number"
          ? String(t(`param.unit.${field.key}`, { defaultValue: "" }))
          : ""
      : "";
    const declaredOptions = field.options ?? [];
    const prefix = !isRatio
      && field.type === "segmented"
      && declaredOptions.length > 0
      && declaredOptions.every((value) => typeof value === "string")
      ? `param.options.${field.key}`
      : undefined;
    const formatValue = (value: unknown): string => {
      if (field.type === "switch") return String(value ? t("param.on") : t("param.off"));
      const dataLabel = localizedOptionLabel(field, value, locale);
      if (dataLabel !== undefined) return dataLabel;
      if (field.type === "slider") return `${String(value)}${unit}`;
      if (prefix) return String(t(`${prefix}.${String(value)}`, { defaultValue: String(value) }));
      if (isRatio && value === "adaptive") return String(t("param.adaptive"));
      if (isRatio && value === "auto") return String(t("param.auto"));
      return `${String(value)}${unit && !isRatio ? unit : ""}`;
    };
    const options: ParamOptionView[] = field.type === "switch"
      ? [
        { value: true, label: String(t("param.on")) },
        { value: false, label: String(t("param.off")) },
      ]
      : declaredOptions.map((value) => {
        const dataLabel = localizedOptionLabel(field, value, locale);
        const label = dataLabel ?? (field.type === "select" && !isRatio ? String(value) : formatValue(value));
        if (!isRatio) return { value, label };
        if (value === "auto") {
          return {
            value,
            label,
            ratioIcon: "auto",
            description: String(t("param.autoHint")),
          };
        }
        const [width, height] = (value === "adaptive" ? "1:1" : String(value)).split(":").map(Number);
        const aspectRatio = Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
          ? { width, height }
          : { width: 1, height: 1 };
        return { value, label, aspectRatio };
      });
    return [{
      name: field.key,
      type: paramFieldViewType(field),
      label: field.labels
        ? localizedFieldLabel(field, locale)
        : String(t(`param.${field.key}`, { defaultValue: field.label })),
      options,
      defaultValue: field.default,
      min: field.min ?? (field.type === "slider" ? 1 : undefined),
      max: field.max ?? (field.type === "slider" ? 15 : undefined),
      step: field.step ?? (field.type === "slider" ? 1 : undefined),
      maxLength: field.maxLength,
      unit,
      formatValue,
    }];
  });
}
