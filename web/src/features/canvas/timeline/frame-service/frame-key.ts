/**
 * 帧身份键（Spec: timeline-media-engine-architecture 规则 1、2）。
 *
 * 源时间统一量化为固定 1/120000 秒的整数 tick，与项目帧率无关；
 * 不同质量级别互不覆盖。
 */
import type { FrameKey } from "./types";

export function frameKeyString(key: FrameKey): string {
  return `${key.mediaId}|${key.tick}|${key.quality}`;
}
