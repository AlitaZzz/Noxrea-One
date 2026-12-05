import { describe, expect, it } from "vitest";

import { layerViewportRect } from "@/features/canvas/timeline/compositor/backends/webgl2-viewport";

describe("layerViewportRect（10.31 / 媒体引擎 §6 第 7 条）", () => {
  it("16:9 画框中的 9:16 层映射到 backing 中间，不铺满整框", () => {
    const viewport = layerViewportRect(
      { x: 656.25, y: 0, width: 607.5, height: 1080 },
      1920,
      1080,
      1920,
      1080,
    );
    expect(viewport).toEqual({ x: 656, y: 0, width: 608, height: 1080 });
  });

  it("9:16 画框中的 16:9 层在 backing 内上下留边", () => {
    const viewport = layerViewportRect(
      { x: 0, y: 656.25, width: 1080, height: 607.5 },
      1080,
      1920,
      1080,
      1920,
    );
    expect(viewport).toEqual({ x: 0, y: 656, width: 1080, height: 608 });
  });

  it("DPR 放大 backing 时按同一逻辑矩形映射", () => {
    const viewport = layerViewportRect(
      { x: 656.25, y: 0, width: 607.5, height: 1080 },
      1920,
      1080,
      3840,
      2160,
    );
    expect(viewport).toEqual({ x: 1313, y: 0, width: 1215, height: 2160 });
  });

  it("铺满画框的层映射到整个 backing", () => {
    expect(layerViewportRect(
      { x: 0, y: 0, width: 1080, height: 1920 },
      1080,
      1920,
      2160,
      3840,
    )).toEqual({ x: 0, y: 0, width: 2160, height: 3840 });
  });
});
