// ============================================================
// 模型目录类型（与平台目录 API 契约一致，camelCase）
// 共享契约（能力词表、字段、视频模式、目录 DTO 等）以 @leosa/shared/channels 为单一来源，此处仅做显式转发。
// ============================================================

export type {
  CatalogOption,
  ChannelCapability,
  ModelCapability,
  ParamField,
  ParamFieldType,
  ParamFieldValue,
  ParamSchema,
  PublicModelCatalogEntry,
  VideoInputRoleKey,
  VideoModeDefinition,
  VideoModes,
  VideoSourceKey,
} from "@leosa/shared/channels";
