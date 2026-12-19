import { describe, expect, it } from "vitest";

import { resizeBackingPixels } from "@/features/canvas/timeline/compositor/backends/backing";

function fakeCanvas(): HTMLCanvasElement {
  return { width: 0, height: 0, style: {} } as unknown as HTMLCanvasElement;
}

describe("resizeBackingPixels（10.31 第 7 条）", () => {
  it("重建 backing 像素，不写画布 CSS 几何", () => {
    const canvas = fakeCanvas();

    const result = resizeBackingPixels(canvas, 1280, 720);

    expect(result).toEqual({ width: 1280, height: 720, changed: true });
    expect(canvas.width).toBe(1280);
    expect(canvas.height).toBe(720);
    expect(canvas.style).toEqual({});
  });

  it("相同尺寸不重复分配，changed 为 false", () => {
    const canvas = fakeCanvas();
    resizeBackingPixels(canvas, 640, 360);

    const result = resizeBackingPixels(canvas, 640, 360);

    expect(result).toEqual({ width: 640, height: 360, changed: false });
  });

  it("0 尺寸钳制到至少 1 像素", () => {
    const canvas = fakeCanvas();

    const result = resizeBackingPixels(canvas, 0, 0);

    expect(result).toEqual({ width: 1, height: 1, changed: true });
  });
});
