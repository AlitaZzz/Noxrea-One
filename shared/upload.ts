/**
 * 上传格式与默认限制的前后端共享契约（值契约，不依赖任何运行环境）。
 * 服务端准入规则、upload-limits 端点与前端兜底值共用同一份定义，避免两端漂移。
 */

/** 上传格式白名单（扩展名不含点）；视频 / 音频允许同名 webm 容器 */
export const UPLOAD_FORMATS = {
  image: ["png", "jpg", "jpeg", "gif", "webp", "avif"],
  video: ["mp4", "webm", "mov", "avi", "mkv"],
  audio: ["mp3", "wav", "ogg", "m4a", "aac", "flac", "webm"],
} as const;

export type UploadMediaCategory = keyof typeof UPLOAD_FORMATS;

/** 上传默认限制：与系统设置注册表 / 引导配置的默认值一致；运行值以服务端接口与当前配置为准 */
export const DEFAULT_UPLOAD_MAX_FILE_MB = 100;
export const DEFAULT_UPLOAD_MAX_BATCH_FILES = 20;
export const DEFAULT_UPLOAD_BATCH_MAX_MB = 128;

/** derived 上传授权凭据的传输头（服务端认证与前端请求层共用） */
export const DERIVED_AUTH_HEADER = "x-leosa-derived-authorization";

/** derived 上传授权用途标识（服务端签发校验与前端导出会话共用） */
export const DERIVED_UPLOAD_PURPOSE = "timeline-export" as const;
export type DerivedUploadPurpose = typeof DERIVED_UPLOAD_PURPOSE;

/** derived 上传授权请求字段约束：请求 schema 与授权服务共用同一份校验规则 */
export const DERIVED_INTENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
export const DERIVED_TIMELINE_NODE_ID_MAX_LENGTH = 200;
export const DERIVED_PROJECT_ID_MAX_LENGTH = 100;

export function isValidDerivedIntentId(value: string): boolean {
  return DERIVED_INTENT_ID_PATTERN.test(value);
}

export function isValidDerivedTimelineNodeId(value: string): boolean {
  return value.length > 0 && value.length <= DERIVED_TIMELINE_NODE_ID_MAX_LENGTH;
}

export function isValidDerivedProjectId(value: string): boolean {
  return value.length > 0 && value.length <= DERIVED_PROJECT_ID_MAX_LENGTH;
}
