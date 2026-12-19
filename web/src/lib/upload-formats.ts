/**
 * 上传格式白名单的前端单源。
 *
 * 权威来源是服务端 /api/files/upload-limits（UPLOAD_FORMATS），
 * 应用启动时拉取并缓存；缓存未就绪的窗口内用共享契约的默认值兜底。
 * 格式白名单与默认限制定义在 `shared/upload`，前后端共用同一份定义。
 * 所有「按扩展名判定媒体类型 / 构造 accept」的代码都必须经过本模块，
 * 禁止再各自维护扩展名列表。
 */
import {
  DEFAULT_UPLOAD_BATCH_MAX_MB,
  DEFAULT_UPLOAD_MAX_BATCH_FILES,
  DEFAULT_UPLOAD_MAX_FILE_MB,
  UPLOAD_FORMATS,
  type UploadMediaCategory,
} from "@leosa/shared/upload";

import { api } from "@/lib/api/client";

export type MediaCategory = UploadMediaCategory;

export interface UploadFormats {
  image: string[];
  video: string[];
  audio: string[];
}

export interface UploadLimits {
  maxSizeMb: number;
  maxBatchFiles: number;
  maxBatchBytes: number;
  formats: UploadFormats;
  /** 上传链路模式（specs/storage/storage-s3-backend.md 规则 6）：direct=预签名直传，relay=服务器中转 */
  mode: "direct" | "relay";
}

const FALLBACK_UPLOAD_FORMATS: UploadFormats = {
  image: [...UPLOAD_FORMATS.image],
  video: [...UPLOAD_FORMATS.video],
  audio: [...UPLOAD_FORMATS.audio],
};

/**
 * 服务端限制未就绪时的兜底值（来自 @leosa/shared/upload 的共享默认值，与服务端默认配置同源）。
 * 与 FALLBACK_UPLOAD_FORMATS 同源：所有「服务端限制拿不到时」的代码都经过这里，
 * 不再各自散落半形状的兜底对象。
 */
export const FALLBACK_UPLOAD_LIMITS: UploadLimits = {
  maxSizeMb: DEFAULT_UPLOAD_MAX_FILE_MB,
  maxBatchFiles: DEFAULT_UPLOAD_MAX_BATCH_FILES,
  maxBatchBytes: DEFAULT_UPLOAD_BATCH_MAX_MB * 1024 * 1024,
  formats: FALLBACK_UPLOAD_FORMATS,
  mode: "relay",
};

let cachedLimits: UploadLimits | null = null;

/**
 * loadUploadLimits 的在途 promise：并发调用（StrictMode 双挂载的启动预热 /
 * 弹窗打开）共享同一次请求。失败时清空以允许后续重试；成功后写入 cachedLimits。
 */
let limitsInFlight: Promise<UploadLimits> | null = null;

/**
 * 同步读取上传链路模式：未拉取到服务端数据时按 relay（行为与旧版一致）。
 * 由上传入口 uploadBatchWithRetry 读取做模式分派。
 */
export function getUploadMode(): "direct" | "relay" {
  return cachedLimits?.mode ?? "relay";
}

/** 清除限制缓存（直传不可用等服务端能力变化后下次拉取新值） */
export function invalidateUploadLimits(): void {
  cachedLimits = null;
}

/** 同步读取当前白名单（未拉取到服务端数据时返回兜底值） */
export function getUploadFormats(): UploadFormats {
  return cachedLimits?.formats ?? FALLBACK_UPLOAD_FORMATS;
}

/**
 * 拉取并缓存服务端白名单；失败时抛出，由调用方决定兜底方式。
 * 成功后 getUploadFormats() 返回服务端数据。
 */
export function loadUploadLimits(): Promise<UploadLimits> {
  if (cachedLimits) return Promise.resolve(cachedLimits);
  limitsInFlight ??= api<UploadLimits>("/api/files/upload-limits")
    .then((limits) => {
      cachedLimits = limits;
      return limits;
    })
    .finally(() => {
      limitsInFlight = null;
    })
    .catch((err: unknown) => {
      // 兜底值会让本次上传按旧限制执行，留开发期日志便于发现配置端点故障
      if (process.env.NODE_ENV !== "production") {
        console.warn("[upload] 拉取 upload-limits 失败，使用兜底限制", err);
      }
      throw err;
    });
  return limitsInFlight;
}

/** 应用启动预热：失败时静默回落兜底值（上传校验仍由服务端把关） */
export async function loadUploadFormats(): Promise<UploadFormats> {
  try {
    return (await loadUploadLimits()).formats;
  } catch {
    return FALLBACK_UPLOAD_FORMATS;
  }
}

/**
 * 通配类型的扩展名兜底。
 * 系统文件选择器按注册表匹配 MIME，而 mkv / mov / avi 等容器在部分系统上
 * 未注册为 video/*，只写 "video/*" 会让这些文件在对话框里选不到，故补上扩展名。
 * 扩展名清单来自本模块的上传格式单源。
 */
const WILDCARD_CATEGORY: Record<string, MediaCategory> = {
  "image/*": "image",
  "video/*": "video",
  "audio/*": "audio",
};

/** 给 accept 中的通配类型补齐常见扩展名（已显式列出的保持不变） */
export function expandAccept(accept: string): string {
  const parts = accept.split(",").map((s) => s.trim()).filter(Boolean);
  const formats = getUploadFormats();
  const extras = parts.map((p) => {
    const category = WILDCARD_CATEGORY[p];
    return category ? formats[category].map((e) => `.${e}`).join(",") : undefined;
  }).filter((v): v is string => Boolean(v));
  return Array.from(new Set([...parts, ...extras])).join(",");
}

/** 按扩展名判定媒体类别；不在白名单内返回 null */
function kindByExtension(ext: string): MediaCategory | null {
  const e = ext.toLowerCase();
  const f = getUploadFormats();
  if (f.image.includes(e)) return "image";
  if (f.video.includes(e)) return "video";
  if (f.audio.includes(e)) return "audio";
  return null;
}

/** 判定 Blob 的媒体类别：优先 MIME，缺失时按文件名扩展名兜底 */
export function kindOfBlob(blob: { type: string }, filename?: string): MediaCategory | null {
  const type = blob.type;
  if (type === "image/svg+xml") return null;
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";

  if (!filename) return null;
  const dot = filename.lastIndexOf(".");
  if (dot < 0) return null;
  return kindByExtension(filename.slice(dot + 1));
}
