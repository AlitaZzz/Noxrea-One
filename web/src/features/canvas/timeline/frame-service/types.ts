/**
 * 时间线帧身份与预算类型（Spec: timeline-media-engine-architecture 规则 1）。
 *
 * 本模块属于 features/canvas 内部，不对外导出。帧身份只由受管媒体身份、
 * 源时间帧号与质量级别组成；签名 URL、blob URL 和会话凭据不得进入身份。
 *
 * 解码请求/租约契约已由 media-session/types.ts 承担；这里只保留合成器与
 * 内存预算继续使用的通用身份/预算概念。
 */

export type FrameQuality = "thumbnail" | "anchor" | "scrub" | "exact";

export type MediaId = string & { readonly __brand: "MediaId" };
export type FrameTick = number & { readonly __brand: "FrameTick" };

export interface FrameKey {
  readonly mediaId: MediaId;
  readonly tick: FrameTick;
  readonly quality: FrameQuality;
}

export interface MemoryBudget {
  thumbnailBytes: number;
  anchorBytes: number;
  scrubBytes: number;
  exactAndTextureBytes: number;
  hardLimitBytes: number;
}
