/**
 * 帧身份键（Spec: timeline-media-engine-architecture 规则 1、2）。
 *
 * 源时间统一量化为整数帧号；不同质量级别互不覆盖。
 */
import { TIMELINE_FPS } from "@/features/canvas/timeline/model";

import type { FrameKey, FrameQuality, FrameTick, MediaId } from "./types";

export function frameTickOf(sourceTime: number): FrameTick {
  return Math.round(sourceTime * TIMELINE_FPS) as FrameTick;
}

export function frameKeyOf(
  mediaId: MediaId,
  sourceTime: number,
  quality: FrameQuality,
): FrameKey {
  return { mediaId, tick: frameTickOf(sourceTime), quality };
}

export function frameKeyString(key: FrameKey): string {
  return `${key.mediaId}|${key.tick}|${key.quality}`;
}
