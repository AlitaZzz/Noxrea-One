/**
 * `/api/files/video-previews` 响应的运行时形状校验。
 *
 * 编辑面板 Hook 与时间线胶片条代理状态共享同一份契约，避免两处各写一套
 * 字段判断；只校验结构，不解析 URL、不触发请求。
 */
import type {
  VideoPreviewProxy,
  VideoPreviewsPayload,
  VideoPreviewSprite,
  VideoPreviewStatus,
} from "./file-api";

function isStatus(value: unknown): value is VideoPreviewStatus {
  return value === "pending" || value === "running" || value === "ready" || value === "failed";
}

export function isVideoPreviewProxy(value: unknown): value is VideoPreviewProxy {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  if (!isStatus(item.status)) return false;
  if (item.status === "ready") {
    return (
      typeof item.url === "string" &&
      typeof item.duration === "number" &&
      typeof item.width === "number" &&
      typeof item.height === "number" &&
      (item.fps === null || typeof item.fps === "number")
    );
  }
  if (item.status === "failed") {
    return typeof item.error === "string" && typeof item.retryable === "boolean";
  }
  return typeof item.retry_after_ms === "number";
}

export function isVideoPreviewSprite(value: unknown): value is VideoPreviewSprite {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  if (!isStatus(item.status)) return false;
  if (item.status === "ready") {
    return (
      typeof item.url === "string" &&
      typeof item.count === "number" &&
      typeof item.cell_width === "number" &&
      typeof item.cell_height === "number" &&
      typeof item.columns === "number" &&
      typeof item.rows === "number" &&
      typeof item.duration === "number" &&
      (item.fps === null || typeof item.fps === "number") &&
      typeof item.truncated === "boolean" &&
      typeof item.declared_duration === "number"
    );
  }
  if (item.status === "failed") {
    return typeof item.error === "string" && typeof item.retryable === "boolean";
  }
  return typeof item.retry_after_ms === "number";
}

export function isVideoPreviewsPayload(value: unknown): value is VideoPreviewsPayload {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  return isVideoPreviewProxy(item.proxy) && isVideoPreviewSprite(item.sprite);
}
