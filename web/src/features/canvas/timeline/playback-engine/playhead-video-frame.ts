/**
 * 播放头帧身份：把解码结果映射为 compositor 所需的 VideoLayer.frameKey。
 *
 * 必须以实际解码帧时间区分纹理：anchor 与请求目标时间不同；高帧率源的两个
 * 相邻真实帧也可能落在同一个低帧率项目帧，按项目帧量化会让后一帧复用
 * 前一帧纹理。这里按毫秒量化，实际帧时间仍是稳定的身份，与项目帧率无关。
 */
import type { FrameKey, FrameTick, MediaId } from "../frame-service/types";

export function playheadVideoFrame(mediaId: string, sourceTime: number): FrameKey {
  return {
    mediaId: mediaId as MediaId,
    tick: Math.round(sourceTime * 1000) as FrameTick,
    quality: "exact",
  };
}
