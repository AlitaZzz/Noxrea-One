import { describe, expect, it } from "vitest";

import { frameKeyString } from "@/features/canvas/timeline/frame-service/frame-key";
import { playheadVideoFrame } from "@/features/canvas/timeline/playback-engine/playhead-video-frame";

describe("playheadVideoFrame", () => {
  it("按实际帧时间毫秒量化，60fps 相邻帧不会共用纹理键", () => {
    const first = playheadVideoFrame("video:1", 1.5167);
    const second = playheadVideoFrame("video:1", 1.5333);
    expect(frameKeyString(first)).not.toBe(frameKeyString(second));
    expect(frameKeyString(playheadVideoFrame("video:1", 1.5167))).toBe(frameKeyString(first));
  });

  it("不同素材即使时间相同也互不覆盖", () => {
    const a = playheadVideoFrame("video:1", 2);
    const b = playheadVideoFrame("video:2", 2);
    expect(frameKeyString(a)).not.toBe(frameKeyString(b));
  });
});
