import { describe, expect, it } from "vitest";

import { descriptorKey } from "@/features/canvas/timeline/compositor/descriptor";
import { buildPreviewDescriptor } from "@/features/canvas/timeline/editor/preview-descriptor";
import type { MediaSourceHandle } from "@/features/canvas/timeline/media-session";
import {
  TIMELINE_TICKS_PER_SECOND,
  type TimelineClipTransform,
} from "@/features/canvas/timeline/model";
import type { PresentedFrame } from "@/features/canvas/timeline/playback-engine/types";
import type {
  PreviewLayerTarget,
  PreviewTarget,
} from "@/features/canvas/timeline/preview/preview-scheduler";

const DEFAULT_TRANSFORM: TimelineClipTransform = {
  positionX: 0,
  positionY: 0,
  scaleX: 1,
  scaleY: 1,
  rotate: 0,
};

function presented(width: number, height: number, sourceTime = 0): PresentedFrame {
  return { bitmap: { width, height } as ImageBitmap, sourceTime };
}

function handle(id: string, kind: "video" | "image" = "video"): MediaSourceHandle {
  return { id, kind, source: {} } as unknown as MediaSourceHandle;
}

function layer(
  source: MediaSourceHandle,
  displayWidth: number,
  displayHeight: number,
  transform: TimelineClipTransform = DEFAULT_TRANSFORM,
  opacity = 1,
  blendMode: PreviewLayerTarget["blendMode"] = "normal",
): PreviewLayerTarget {
  return {
    sourceTime: 0,
    source,
    clipId: `${source.id}-clip`,
    trackId: "track",
    displayWidth,
    displayHeight,
    transform,
    opacity,
    blendMode,
  };
}

function target(time: number, layers: readonly PreviewLayerTarget[]): PreviewTarget {
  return {
    time,
    frame: Math.round(time * 30),
    quality: "exact",
    layers,
  };
}

describe("buildPreviewDescriptor（预览编辑 Spec §2）", () => {
  it("16:9 画框中的 9:16 源按源显示尺寸 contain 居中，左右留边", () => {
    const descriptor = buildPreviewDescriptor({
      frames: [presented(1080, 1920)],
      target: target(1, [layer(handle("portrait"), 1080, 1920)]),
      width: 1920,
      height: 1080,
      documentWidth: 1920,
      revision: 7,
    });

    expect(descriptor).toMatchObject({
      tick: TIMELINE_TICKS_PER_SECOND,
      revision: 7,
      width: 1920,
      height: 1080,
      background: "#000000",
    });
    expect(descriptor.layers).toHaveLength(1);
    const value = descriptor.layers[0]!;
    expect(value.sourceRect).toEqual({ x: 0, y: 0, width: 1080, height: 1920 });
    expect(value.targetRect.height).toBeCloseTo(1080, 6);
    expect(value.targetRect.width).toBeCloseTo(607.5, 6);
    expect(value.targetRect.x).toBeCloseTo(656.25, 6);
    expect(value.targetRect.y).toBeCloseTo(0, 6);
    expect(value.frameKey).toEqual({ mediaId: "portrait", tick: 0, quality: "exact" });
    expect(value.clipId).toBe("portrait-clip");
    expect(value.trackId).toBe("track");
  });

  it("基础矩形由源显示尺寸决定，不依赖当前解码帧尺寸", () => {
    const descriptor = buildPreviewDescriptor({
      frames: [presented(640, 360)],
      target: target(0, [layer(handle("landscape"), 1920, 1080)]),
      width: 1920,
      height: 1080,
      documentWidth: 1920,
      revision: 0,
    });

    expect(descriptor.layers[0]!.targetRect).toEqual({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
    });
  });

  it("位置按 descriptor/document 宽度换算，缩放与旋转保持不变", () => {
    const transform: TimelineClipTransform = {
      positionX: 120,
      positionY: -60,
      scaleX: 1.5,
      scaleY: 0.75,
      rotate: 30,
    };
    const descriptor = buildPreviewDescriptor({
      frames: [presented(1920, 1080)],
      target: target(0, [layer(handle("landscape"), 1920, 1080, transform, 0.4)]),
      width: 960,
      height: 540,
      documentWidth: 1920,
      revision: 0,
    });

    expect(descriptor.layers[0]!.transform).toEqual({
      positionX: 60,
      positionY: -30,
      scaleX: 1.5,
      scaleY: 0.75,
      rotate: 30,
    });
    expect(descriptor.layers[0]!.opacity).toBe(0.4);
    expect(descriptor.layers[0]!.alpha).toBe(true);
  });

  it("混合模式从目标快照透传，瞬态覆盖可单独替换", () => {
    const source = handle("top");
    const layerTarget = layer(source, 1920, 1080, DEFAULT_TRANSFORM, 1, "multiply");
    const descriptor = buildPreviewDescriptor({
      frames: [presented(1920, 1080)],
      target: target(0, [layerTarget]),
      width: 1920,
      height: 1080,
      documentWidth: 1920,
      revision: 0,
    });
    expect(descriptor.layers[0]!.blendMode).toBe("multiply");

    const overridden = buildPreviewDescriptor({
      frames: [presented(1920, 1080)],
      target: target(0, [layerTarget]),
      width: 1920,
      height: 1080,
      documentWidth: 1920,
      revision: 0,
      overrides: new Map([["top-clip", {
        transform: DEFAULT_TRANSFORM,
        opacity: 1,
        blendMode: "hue",
      }]]),
    });
    expect(overridden.layers[0]!.blendMode).toBe("hue");
    expect(layerTarget.blendMode).toBe("multiply");

    // 只改混合模式也必须生成新的 descriptor key，避免合成器去重。
    const changed = {
      ...descriptor,
      layers: [{ ...descriptor.layers[0]!, blendMode: "hue" as const }],
    };
    expect(descriptorKey(changed)).not.toBe(descriptorKey(descriptor));
  });

  it("瞬态覆盖按 clipId 替换变换与不透明度，不修改目标快照", () => {
    const source = handle("top");
    const layerTarget = layer(source, 1920, 1080);
    const descriptor = buildPreviewDescriptor({
      frames: [presented(1920, 1080)],
      target: target(0, [layerTarget]),
      width: 1920,
      height: 1080,
      documentWidth: 1920,
      revision: 0,
      overrides: new Map([["top-clip", {
        transform: { ...DEFAULT_TRANSFORM, positionX: 222, rotate: 90 },
        opacity: 0.25,
        blendMode: "normal",
      }]]),
    });

    expect(descriptor.layers[0]!.transform).toMatchObject({ positionX: 222, rotate: 90 });
    expect(descriptor.layers[0]!.opacity).toBe(0.25);
    expect(layerTarget.transform.positionX).toBe(0);
  });

  it("跳过解码失败的层，仍按 target.layers 索引对齐并保留实际帧时间", () => {
    const descriptor = buildPreviewDescriptor({
      frames: [null, presented(1080, 1920, 0.5)],
      target: target(2, [
        layer(handle("bottom"), 1920, 1080),
        layer(handle("top"), 1080, 1920),
      ]),
      width: 1920,
      height: 1080,
      documentWidth: 1920,
      revision: 1,
    });

    expect(descriptor.layers).toHaveLength(1);
    expect(descriptor.layers[0]!.frameKey).toEqual({
      mediaId: "top",
      tick: 500,
      quality: "exact",
    });
    expect(descriptor.tick).toBe(2 * TIMELINE_TICKS_PER_SECOND);
  });
});
