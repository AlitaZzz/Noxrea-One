import { describe, expect, it } from "vitest";

import { buildPreviewDescriptor } from "@/features/canvas/timeline/editor/preview-descriptor";
import type { MediaSourceHandle } from "@/features/canvas/timeline/media-session";
import { TIMELINE_FPS } from "@/features/canvas/timeline/model";
import type { PresentedFrame } from "@/features/canvas/timeline/playback-engine/types";
import type { PreviewTarget } from "@/features/canvas/timeline/preview/preview-scheduler";

function presented(width: number, height: number, sourceTime = 0): PresentedFrame {
  return { bitmap: { width, height } as ImageBitmap, sourceTime };
}

function handle(id: string, kind: "video" | "image" = "video"): MediaSourceHandle {
  return { id, kind, source: {} } as unknown as MediaSourceHandle;
}

function target(time: number, handles: readonly MediaSourceHandle[]): PreviewTarget {
  return {
    time,
    frame: Math.round(time * TIMELINE_FPS),
    quality: "exact",
    layers: handles.map((source) => ({ sourceTime: time, source })),
  };
}

describe("buildPreviewDescriptor（10.31 / 媒体引擎 §6 第 7 条）", () => {
  it("16:9 画框中的 9:16 源在画框内 contain 居中，左右留边", () => {
    const descriptor = buildPreviewDescriptor({
      frames: [presented(1080, 1920)],
      target: target(1, [handle("portrait")]),
      width: 1920,
      height: 1080,
      revision: 7,
    });

    expect(descriptor).toMatchObject({
      tick: Math.round(1 * TIMELINE_FPS),
      revision: 7,
      width: 1920,
      height: 1080,
      background: "#000000",
    });
    expect(descriptor.layers).toHaveLength(1);
    const layer = descriptor.layers[0];
    expect(layer.sourceRect).toEqual({ x: 0, y: 0, width: 1080, height: 1920 });
    expect(layer.targetRect.height).toBeCloseTo(1080, 6);
    expect(layer.targetRect.width).toBeCloseTo(607.5, 6);
    expect(layer.targetRect.x).toBeCloseTo(656.25, 6);
    expect(layer.targetRect.y).toBeCloseTo(0, 6);
    expect(layer.frameKey).toEqual({ mediaId: "portrait", tick: 0, quality: "exact" });
  });

  it("16:9 画框中的 16:9 源铺满画框", () => {
    const descriptor = buildPreviewDescriptor({
      frames: [presented(1920, 1080)],
      target: target(0, [handle("landscape")]),
      width: 1920,
      height: 1080,
      revision: 0,
    });

    expect(descriptor.layers[0].targetRect).toEqual({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
    });
  });

  it("9:16 画框中的 16:9 源上下留边", () => {
    const descriptor = buildPreviewDescriptor({
      frames: [presented(1920, 1080)],
      target: target(0, [handle("landscape")]),
      width: 1080,
      height: 1920,
      revision: 0,
    });

    const rect = descriptor.layers[0].targetRect;
    expect(rect.width).toBeCloseTo(1080, 6);
    expect(rect.height).toBeCloseTo(607.5, 6);
    expect(rect.x).toBeCloseTo(0, 6);
    expect(rect.y).toBeCloseTo(656.25, 6);
  });

  it("跳过解码失败的层，仍按 target.layers 索引对齐并保留实际帧时间", () => {
    const descriptor = buildPreviewDescriptor({
      frames: [null, presented(1080, 1920, 0.5)],
      target: target(2, [handle("bottom"), handle("top")]),
      width: 1920,
      height: 1080,
      revision: 1,
    });

    expect(descriptor.layers).toHaveLength(1);
    expect(descriptor.layers[0].frameKey).toEqual({
      mediaId: "top",
      tick: 500,
      quality: "exact",
    });
    expect(descriptor.tick).toBe(Math.round(2 * TIMELINE_FPS));
  });
});
