/**
 * 帧身份键（Spec: timeline-media-engine-architecture 规则 1、2）。
 *
 * 源时间统一量化为固定 1/120000 秒的整数 tick，与项目帧率无关；
 * 不同质量级别互不覆盖。
 */
import { timelineTicks } from "@/features/canvas/timeline/model";

import type { FrameKey, FrameQuality, FrameTick, MediaId } from "./types";

export function frameTickOf(sourceTime: number): FrameTick {
  return timelineTicks(sourceTime) as FrameTick;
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
