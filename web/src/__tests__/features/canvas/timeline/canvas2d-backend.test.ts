import { describe, expect, it, vi } from "vitest";

import { Canvas2DBackend } from "@/features/canvas/timeline/compositor/backends/canvas2d-backend";
import type {
  LayerTransform,
  RenderDescriptor,
  VideoLayer,
} from "@/features/canvas/timeline/compositor/types";

const DEFAULT_TRANSFORM: LayerTransform = {
  positionX: 0,
  positionY: 0,
  scaleX: 1,
  scaleY: 1,
  rotate: 0,
};

function createContext() {
  return {
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    fillStyle: "",
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    drawImage: vi.fn(),
  };
}

function createCanvas(
  context: ReturnType<typeof createContext>,
  width = 960,
  height = 540,
): HTMLCanvasElement {
  return {
    width,
    height,
    style: {},
    getContext: () => context,
  } as unknown as HTMLCanvasElement;
}

function descriptor(
  targetRect: VideoLayer["targetRect"],
  transform: LayerTransform = DEFAULT_TRANSFORM,
  opacity = 1,
  blendMode: VideoLayer["blendMode"] = "normal",
): RenderDescriptor {
  return {
    tick: 0,
    revision: 1,
    width: 1920,
    height: 1080,
    background: "#000000",
    layers: [{
      kind: "video",
      frameKey: { mediaId: "media", tick: 0, quality: "exact" } as unknown as VideoLayer["frameKey"],
      bitmap: { width: 1920, height: 1080 } as ImageBitmap,
      sourceRect: { x: 0, y: 0, width: 1920, height: 1080 },
      targetRect,
      transform,
      opacity,
      blendMode,
      alpha: opacity < 1,
      clipId: "clip",
      trackId: "track",
    }],
  };
}

describe("Canvas2DBackend 图层绘制（预览编辑 Spec §2.7）", () => {
  it("resize 只重建 backing，不写画布 CSS 几何", () => {
    const context = createContext();
    const canvas = createCanvas(context);

    new Canvas2DBackend({ canvas }).resize(640, 360);

    expect(canvas.width).toBe(640);
    expect(canvas.height).toBe(360);
    expect(canvas.style.width).toBeUndefined();
    expect(canvas.style.height).toBeUndefined();
  });

  it("descriptor→backing 按比例映射，以元素中心应用平移/旋转/缩放", () => {
    const context = createContext();
    const backend = new Canvas2DBackend({ canvas: createCanvas(context) });
    const targetRect = { x: 100, y: 50, width: 800, height: 800 };
    const transform: LayerTransform = {
      positionX: 30,
      positionY: -20,
      scaleX: 1.5,
      scaleY: 0.5,
      rotate: 90,
    };

    backend.render(descriptor(targetRect, transform, 0.25));

    expect(context.setTransform).toHaveBeenCalledWith(0.5, 0, 0, 0.5, 0, 0);
    expect(context.translate).toHaveBeenCalledWith(530, 430);
    expect(context.rotate).toHaveBeenCalledWith(Math.PI / 2);
    expect(context.scale).toHaveBeenCalledWith(1.5, 0.5);
    expect(context.globalAlpha).toBe(0.25);
    expect(context.drawImage).toHaveBeenCalledWith(
      expect.anything(),
      -400,
      -400,
      800,
      800,
    );
    expect(context.save).toHaveBeenCalledTimes(1);
    expect(context.restore).toHaveBeenCalledTimes(1);
  });

  it("每个图层在 save/restore 内应用自己的混合模式", () => {
    const context = createContext();
    const applied: string[] = [];
    context.drawImage.mockImplementation(() => {
      applied.push(context.globalCompositeOperation);
    });
    const backend = new Canvas2DBackend({ canvas: createCanvas(context) });
    const base = descriptor({ x: 0, y: 0, width: 1920, height: 1080 }, DEFAULT_TRANSFORM, 1, "multiply");
    const layer = base.layers[0]!;

    backend.render({
      ...base,
      layers: [
        { ...layer, clipId: "bottom", blendMode: "screen" },
        { ...layer, clipId: "top", blendMode: "normal" },
      ],
    });

    expect(applied).toEqual(["screen", "source-over"]);
    expect(context.save).toHaveBeenCalledTimes(2);
    expect(context.restore).toHaveBeenCalledTimes(2);
  });

  it("调用方给出的 9:16 contain 矩形原样作为元素基础尺寸", () => {
    const context = createContext();
    const backend = new Canvas2DBackend({ canvas: createCanvas(context, 540, 960) });
    const targetRect = { x: 328.125, y: 0, width: 303.75, height: 540 };

    backend.render(descriptor(targetRect));

    expect(context.translate).toHaveBeenCalledWith(480, 270);
    expect(context.drawImage).toHaveBeenCalledWith(
      expect.anything(),
      -151.875,
      -270,
      303.75,
      540,
    );
  });
});
