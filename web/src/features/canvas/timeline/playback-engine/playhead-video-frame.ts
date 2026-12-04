/** 播放头帧身份：把解码结果映射为 compositor 所需的 VideoLayer.frameKey。 */
import { frameKeyOf } from "../frame-service/frame-key";
import type { MediaId } from "../frame-service/types";

export function playheadVideoFrame(mediaId: string, sourceTime: number) {
  return frameKeyOf(mediaId as MediaId, sourceTime, "exact");
}
