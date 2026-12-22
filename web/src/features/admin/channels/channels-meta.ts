import {
  canonicalField,
  type ChannelCapability,
  type CustomParamFieldType,
  isImageAutoRatio,
  localizedFieldLabel,
  localizedOptionLabel,
  MODEL_CAPABILITY_META,
  type ParamField,
  type ParamFieldType,
  type ParamSchema,
  PROTOCOL_EXECUTION_LABELS,
  type ProtocolDefinition,
  type ProtocolEndpointDefinition,
  protocolExecutionHint,
  REF_DELIVERY_SHORT_LABELS,
  REF_KIND_LABELS,
  type RefDeliveryKind,
  type RefKind,
  type ValidationIssue,
  VIDEO_INPUT_ROLES,
  VIDEO_MODES,
  type VideoInputRoleKey,
  videoModeByKey,
  type VideoModes,
  type VideoSourceKey,
  videoSourceLabel,
} from "@leosa/shared/channels";
import type { TFunction } from "i18next";

export const CAPABILITIES: readonly ChannelCapability[] = ["image", "video", "text"];

/** 管理端 schema 选项显示文案：自定义选项标签优先，其次图片 ratio 的 auto 特判，其余原值。 */
export function schemaOptionLabel(
  t: TFunction,
  capability: ChannelCapability,
  fieldKey: string,
  option: unknown,
  field?: Pick<ParamField, "optionLabels"> | null,
  locale = "zh",
): string {
  const dataLabel = localizedOptionLabel(field ?? {}, option, locale);
  if (dataLabel !== undefined) return dataLabel;
  if (capability === "image" && fieldKey === "ratio" && isImageAutoRatio(option)) {
    return String(t("param.auto", { defaultValue: "自动" }));
  }
  return String(option);
}

/** 字段显示名称：带数据标签的自定义字段按当前语言解析，其余沿用内置 i18n 约定。 */
export function schemaFieldLabel(
  t: TFunction,
  capability: ChannelCapability,
  field: Pick<ParamField, "key" | "label" | "labels">,
  locale = "zh",
): string {
  if (field.labels) return localizedFieldLabel(field, locale);
  return canonicalFieldLabel(t, capability, field.key) || field.label || field.key;
}

/** 自定义参数控件类型显示名。 */
export function customParamTypeLabel(t: TFunction, type: CustomParamFieldType | ParamFieldType): string {
  const fallback: Record<string, string> = {
    select: "下拉选择",
    segmented: "分段选择",
    switch: "开关",
    number: "数字",
    slider: "滑块",
    text: "单行文本",
    textarea: "多行文本",
  };
  return String(
    t(`admin.channels.customParamTypes.${type}`, {
      defaultValue: fallback[type] ?? type,
    }),
  );
}

/** 能力中文名（i18n 优先，缺省回落共享元数据）。 */
export function capabilityLabel(t: TFunction, capability: ChannelCapability): string {
  return String(
    t(`admin.channels.capability.${capability}`, {
      defaultValue: MODEL_CAPABILITY_META[capability]?.label ?? capability,
    }),
  );
}

/** 共享校验错误码 → 本地化文案（code 非字母数字替换为下划线，如 `name.too_long` → `name_too_long`）。 */
export function validationMessage(t: TFunction, issue: ValidationIssue): string {
  const suffix = issue.code.replace(/[^a-zA-Z0-9]+/g, "_");
  return String(
    t(`admin.channels.validation.${suffix}`, {
      ...(issue.params ?? {}),
      defaultValue: t("admin.channels.validation.fallback"),
    }),
  );
}

const MAPPING_KIND_I18N: Record<string, string> = {
  single: "single",
  array: "array",
  "array[].image_url": "imageUrl",
  "array[].video_url": "videoUrl",
  "array[].audio_url": "audioUrl",
  "slot:first": "slotFirst",
  "slot:last": "slotLast",
  pair: "pair",
  "role:first-last": "roleFirstLast",
  byVideoMode: "byVideoMode",
  "content[]": "content",
};

/** 映射结构标签；image 能力的 refImages + slot:first 是「单张图片（取第一张）」。 */
export function mappingKindLabel(
  t: TFunction,
  kind: string,
  fieldKey?: string | null,
  capability?: ChannelCapability | null,
): string {
  if (kind === "slot:first" && fieldKey === "refImages" && capability === "image") {
    return String(t("admin.channels.mapping.kinds.imageSlotFirst", { defaultValue: "单张图片（取第一张）" }));
  }
  const suffix = MAPPING_KIND_I18N[kind];
  if (suffix) return String(t(`admin.channels.mapping.kinds.${suffix}`, { defaultValue: kind }));
  return kind;
}

export function videoModeLabelOf(t: TFunction, key: string): string {
  const mode = videoModeByKey(key);
  return String(t(`admin.channels.videoModes.${key}.label`, { defaultValue: mode?.label ?? key }));
}

export function videoModeDescOf(t: TFunction, key: string): string {
  const mode = videoModeByKey(key);
  return String(t(`admin.channels.videoModes.${key}.desc`, { defaultValue: mode?.description ?? "" }));
}

export function videoModeIsPlanned(key: string): boolean {
  const mode = videoModeByKey(key);
  return !mode || mode.status !== "live";
}

export function videoRoleLabel(t: TFunction, key: VideoInputRoleKey): string {
  const role = VIDEO_INPUT_ROLES[key];
  return String(t(`admin.channels.videoRoles.${key}`, { defaultValue: role?.label ?? key }));
}

export function videoSourceLabelOf(t: TFunction, key: VideoSourceKey): string {
  return String(t(`admin.channels.videoSources.${key}`, { defaultValue: videoSourceLabel(key) }));
}

export function refKindLabel(t: TFunction, kind: RefKind): string {
  return String(t(`admin.channels.refKinds.${kind}`, { defaultValue: REF_KIND_LABELS[kind] }));
}

export function refKindShortLabel(t: TFunction, kind: RefKind): string {
  const short = kind === "image" ? "图片" : kind === "video" ? "视频" : "音频";
  return String(t(`admin.channels.refKindShort.${kind}`, { defaultValue: short }));
}

export function refDeliveryShortLabel(t: TFunction, value: RefDeliveryKind): string {
  return String(t(`admin.channels.refDeliveryShort.${value}`, { defaultValue: REF_DELIVERY_SHORT_LABELS[value] }));
}

export function protocolLabelOf(t: TFunction, protocol: ProtocolDefinition): string {
  return String(t(`admin.channels.protocolCatalog.${protocol.id}.label`, { defaultValue: protocol.label }));
}

export function protocolVendorOf(t: TFunction, protocol: ProtocolDefinition): string {
  return String(t(`admin.channels.protocolCatalog.${protocol.id}.vendor`, { defaultValue: protocol.vendor }));
}

export function protocolSummaryOf(t: TFunction, protocol: ProtocolDefinition | null): string {
  if (!protocol) return "";
  return String(t(`admin.channels.protocolCatalog.${protocol.id}.summary`, { defaultValue: protocol.summary }));
}

export function protocolExecutionLabel(t: TFunction, protocol: ProtocolDefinition): string {
  return String(
    t(`admin.channels.protocol.execution.${protocol.execution}`, {
      defaultValue: PROTOCOL_EXECUTION_LABELS[protocol.execution],
    }),
  );
}

export function protocolLayoutLabel(t: TFunction, protocol: ProtocolDefinition): string {
  return String(
    t(`admin.channels.protocol.layout.${protocol.referenceLayout}`, {
      defaultValue: protocol.referenceLayout === "content" ? "content[] 项式" : "字段式",
    }),
  );
}

/** 协议下拉选项文案：`标签（id）`，规划中追加 ` · 规划中`。 */
export function protocolOptionLabel(t: TFunction, protocol: ProtocolDefinition): string {
  const label = protocolLabelOf(t, protocol);
  const base = String(
    t("admin.channels.protocol.optionBase", {
      label,
      id: protocol.id,
      defaultValue: `${label}（${protocol.id}）`,
    }),
  );
  if (protocol.status !== "planned") return base;
  return String(t("admin.channels.protocol.optionPlanned", { base, defaultValue: `${base} · 规划中` }));
}

export function protocolEndpointLabelOf(
  t: TFunction,
  protocolId: string,
  endpoint: ProtocolEndpointDefinition,
): string {
  return String(
    t(`admin.channels.protocolCatalog.${protocolId}.endpoints.${endpoint.key}.label`, {
      defaultValue: endpoint.label,
    }),
  );
}

export function protocolEndpointHintOf(
  t: TFunction,
  protocolId: string,
  endpoint: ProtocolEndpointDefinition,
): string {
  return String(
    t(`admin.channels.protocolCatalog.${protocolId}.endpoints.${endpoint.key}.hint`, {
      defaultValue: endpoint.hint ?? "",
    }),
  );
}

export function protocolExecutionHintOf(t: TFunction, protocol: ProtocolDefinition | null): string {
  if (!protocol) return "";
  return String(
    t(`admin.channels.protocol.executionHint.${protocol.execution}`, {
      defaultValue: protocolExecutionHint(protocol.id),
    }),
  );
}

/** 视频模式中「前台规划中」的模式名单（用于视频模式编辑器说明）。 */
export function plannedVideoModeLabels(t: TFunction): string[] {
  return VIDEO_MODES.filter((mode) => mode.status !== "live").map((mode) => videoModeLabelOf(t, mode.key));
}

/** 规范字段标签（映射表行的「前台字段」列）；字段 key 跨能力唯一。 */
export function canonicalFieldLabel(t: TFunction, capability: ChannelCapability, key: string): string {
  const canonical = canonicalField(capability, key);
  return String(t(`admin.channels.fieldLabels.${key}`, { defaultValue: canonical?.label ?? key }));
}

/** 前台能力字段摘要（逐项）：用于列表与解析面板的交集能力展示。 */
export function capabilityFieldParts(
  t: TFunction,
  capability: ChannelCapability,
  fields: readonly ParamField[] | null | undefined,
  locale = "zh",
): string[] {
  return (fields ?? []).map((field) => {
    const label = schemaFieldLabel(t, capability, field, locale) || field.label || field.key;
    if (field.type === "slider" || field.type === "number") {
      return `${label} ${field.min ?? "—"}–${field.max ?? "—"}${field.unit ?? ""}`;
    }
    if (field.type === "select" || field.type === "segmented") {
      return `${label} ×${(field.options ?? []).length}`;
    }
    return label;
  });
}

/** 前台能力摘要文本（交集字段 + 视频模式）；前后台共用同一格式。 */
export function capabilitySummaryText(
  t: TFunction,
  report: { schema: ParamSchema | null | undefined; videoModes: VideoModes | null | undefined },
  capability: ChannelCapability,
  locale = "zh",
): string {
  const parts: string[] = [];
  const fieldText = capabilityFieldParts(t, capability, report.schema?.fields, locale).join(" · ");
  if (fieldText) parts.push(fieldText);
  const modes = capability === "video" ? report.videoModes : null;
  if (modes) {
    parts.push(
      modes.supported.length
        ? String(
            t("admin.channels.capabilitySummary.videoModes", {
              count: modes.supported.length,
              modes: modes.supported.map((key) => videoModeLabelOf(t, key)).join("、"),
              defaultMode: videoModeLabelOf(t, modes.default),
            }),
          )
        : String(t("admin.channels.capabilitySummary.noCommonModes")),
    );
  }
  return parts.join(" · ") || String(t("admin.channels.capabilitySummary.noParams"));
}

/** 对外模型删除确认正文：列出将一并删除的前台选项与执行线路数量；均为 0 时只返回不可恢复提示。 */
export function publicModelDeleteContent(t: TFunction, optionCount: number, routeCount: number): string {
  const prefix = String(t("admin.channels.publicModelSheet.deletePrefix"));
  const suffix = String(t("admin.channels.publicModelSheet.deleteSuffix"));
  const parts: string[] = [];
  if (optionCount > 0) {
    parts.push(String(t("admin.channels.publicModelSheet.deleteOptionsPart", { count: optionCount })));
  }
  if (routeCount > 0) {
    parts.push(String(t("admin.channels.publicModelSheet.deleteRoutesPart", { count: routeCount })));
  }
  if (!parts.length) return prefix;
  return `${prefix}${parts.join(String(t("admin.channels.common.listSeparator")))}${suffix}`;
}
