import { describe, expect, it, vi } from "vitest";

import { Canvas2DBackend } from "@/features/canvas/timeline/compositor/backends/canvas2d-backend";
import type { RenderDescriptor, VideoLayer } from "@/features/canvas/timeline/compositor/types";

function createContext() {
  return {
    globalAlpha: 1,
    fillStyle: "",
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    drawImage: vi.fn(),
  };
}

function createCanvas(context: ReturnType<typeof createContext>): HTMLCanvasElement {
  return {
    width: 0,
    height: 0,
    style: {},
    getContext: () => context,
  } as unknown as HTMLCanvasElement;
}

function descriptor(targetRect: VideoLayer["targetRect"]): RenderDescriptor {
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
      opacity: 1,
      alpha: false,
    }],
  };
}

describe("Canvas2DBackend 图层绘制（10.31 / 媒体引擎 §6 第 7 条）", () => {
  it("resize 只重建 backing，不写画布 CSS 几何", () => {
    const context = createContext();
    const canvas = createCanvas(context);
    const backend = new Canvas2DBackend({ canvas, dpr: 2 });

    backend.resize(640, 360);

    expect(canvas.width).toBe(1280);
    expect(canvas.height).toBe(720);
    expect(canvas.style.width).toBeUndefined();
    expect(canvas.style.height).toBeUndefined();
  });

  it("直接按 targetRect 绘制，不在后端内二次 contain", () => {
    const context = createContext();
    const backend = new Canvas2DBackend({ canvas: createCanvas(context), dpr: 1 });
    const targetRect = { x: 100, y: 50, width: 800, height: 800 };

    backend.render(descriptor(targetRect));

    expect(context.drawImage).toHaveBeenCalledWith(
      expect.anything(),
      targetRect.x,
      targetRect.y,
      targetRect.width,
      targetRect.height,
    );
  });

  it("调用方给出的 9:16 contain 矩形原样绘制", () => {
    const context = createContext();
    const backend = new Canvas2DBackend({ canvas: createCanvas(context), dpr: 1 });
    const targetRect = { x: 656.25, y: 0, width: 607.5, height: 1080 };

    backend.render(descriptor(targetRect));

    expect(context.drawImage).toHaveBeenCalledWith(
      expect.anything(),
      656.25,
      0,
      607.5,
      1080,
    );
  });
});
