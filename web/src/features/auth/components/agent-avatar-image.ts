/**
 * Agent 角色入口图片的前端预处理。
 * - 静态图片（PNG / WebP / JPG 等）：保持原始宽高比将长边缩到上限内，编码为带透明通道的 WebP；
 * - GIF 动图：逐帧转码需要额外库且会丢帧，改为保留原文件直传，仅在上传前校验大小与尺寸上限。
 * 裁剪、落库与上传由调用方负责（上传复用 entities/asset.uploadOne）。
 */
import { canvasToBlob } from "@/lib/utils/image-utils";

/** 静态图片压缩后的长边上限（px）：入口显示高度约 140px，512 足以覆盖 3x 屏 */
export const AGENT_AVATAR_IMAGE_MAX_EDGE = 512;
/** GIF 原文件直传的体积上限（字节） */
export const AGENT_AVATAR_GIF_MAX_BYTES = 2 * 1024 * 1024;
/** GIF 原文件直传的长边上限（px） */
export const AGENT_AVATAR_GIF_MAX_EDGE = 1024;

export type AgentAvatarImageErrorCode = "decode_failed" | "gif_too_large" | "gif_dimensions_too_large";

export class AgentAvatarImageError extends Error {
  readonly code: AgentAvatarImageErrorCode;
  constructor(code: AgentAvatarImageErrorCode) {
    super(`agent avatar image: ${code}`);
    this.name = "AgentAvatarImageError";
    this.code = code;
  }
}

export interface PreparedAgentAvatarImage {
  blob: Blob;
  filename: string;
}

function isGifFile(file: File): boolean {
  return file.type === "image/gif" || /\.gif$/i.test(file.name);
}

function loadFileImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    const cleanup = () => URL.revokeObjectURL(url);
    img.onload = () => {
      cleanup();
      resolve(img);
    };
    img.onerror = () => {
      cleanup();
      reject(new AgentAvatarImageError("decode_failed"));
    };
    img.src = url;
  });
}

/** 预处理用户选择的角色图片：静态图压缩为 WebP，GIF 保留原动图直传。 */
export async function prepareAgentAvatarFile(file: File): Promise<PreparedAgentAvatarImage> {
  const gif = isGifFile(file);
  if (gif && file.size > AGENT_AVATAR_GIF_MAX_BYTES) {
    throw new AgentAvatarImageError("gif_too_large");
  }
  const img = await loadFileImage(file);
  const { naturalWidth, naturalHeight } = img;
  if (!(naturalWidth > 0 && naturalHeight > 0)) {
    throw new AgentAvatarImageError("decode_failed");
  }
  if (gif) {
    if (Math.max(naturalWidth, naturalHeight) > AGENT_AVATAR_GIF_MAX_EDGE) {
      throw new AgentAvatarImageError("gif_dimensions_too_large");
    }
    return { blob: file, filename: "agent-avatar.gif" };
  }
  const scale = Math.min(1, AGENT_AVATAR_IMAGE_MAX_EDGE / Math.max(naturalWidth, naturalHeight));
  const width = Math.max(1, Math.round(naturalWidth * scale));
  const height = Math.max(1, Math.round(naturalHeight * scale));
  const blob = await canvasToBlob(
    width,
    height,
    (ctx) => {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, width, height);
    },
    "image/webp",
    0.9,
  );
  return { blob, filename: "agent-avatar.webp" };
}
