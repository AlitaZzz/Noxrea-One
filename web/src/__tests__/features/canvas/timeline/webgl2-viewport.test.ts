import { describe, expect, it } from "vitest";

import { layerQuad } from "@/features/canvas/timeline/compositor/backends/webgl2-viewport";
import type { VideoLayer } from "@/features/canvas/timeline/compositor/types";

function layer(
  targetRect: VideoLayer["targetRect"],
  transform: Partial<VideoLayer["transform"]> = {},
): VideoLayer {
  return {
    kind: "video",
    frameKey: { mediaId: "media", tick: 0, quality: "exact" } as unknown as VideoLayer["frameKey"],
    bitmap: { width: 1080, height: 1920 } as ImageBitmap,
    sourceRect: { x: 0, y: 0, width: 1080, height: 1920 },
    targetRect,
    transform: { positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotate: 0, ...transform },
    opacity: 1,
    blendMode: "normal",
    alpha: false,
    clipId: "clip",
    trackId: "track",
  };
}

describe("layerQuad（预览编辑 Spec §2.7）", () => {
  it("基础矩形中心加上位置偏移作为四边形中心", () => {
    expect(layerQuad(layer(
      { x: 656.25, y: 0, width: 607.5, height: 1080 },
      { positionX: 10, positionY: -20 },
    ))).toEqual({
      centerX: 970,
      centerY: 520,
      halfWidth: 303.75,
      halfHeight: 540,
      scaleX: 1,
      scaleY: 1,
      rotate: 0,
    });
  });

  it("缩放与旋转原样传递，半尺寸只取基础矩形", () => {
    expect(layerQuad(layer(
      { x: 100, y: 50, width: 800, height: 400 },
      { scaleX: 2, scaleY: 0.5, rotate: 45 },
    ))).toEqual({
      centerX: 500,
      centerY: 250,
      halfWidth: 400,
      halfHeight: 200,
      scaleX: 2,
      scaleY: 0.5,
      rotate: 45,
    });
  });
});
