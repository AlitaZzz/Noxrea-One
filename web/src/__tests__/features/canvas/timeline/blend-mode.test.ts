import { describe, expect, it } from "vitest";

import {
  blendModeToCompositeOperation,
  isTimelineBlendMode,
  setCanvasCompositeOperation,
  TIMELINE_BLEND_MODES,
  timelineBlendModeToShaderCode,
} from "@/features/canvas/timeline/blend-mode";

describe("时间线混合模式契约", () => {
  it("模式集合与顺序对齐 OpenCut classic，共 17 种", () => {
    expect(TIMELINE_BLEND_MODES).toEqual([
      "normal",
      "darken",
      "multiply",
      "color-burn",
      "lighten",
      "screen",
      "plus-lighter",
      "color-dodge",
      "overlay",
      "soft-light",
      "hard-light",
      "difference",
      "exclusion",
      "hue",
      "saturation",
      "color",
      "luminosity",
    ]);
  });

  it("只接受精确匹配的模式名", () => {
    for (const mode of TIMELINE_BLEND_MODES) {
      expect(isTimelineBlendMode(mode)).toBe(true);
    }
    for (const value of [
      undefined,
      null,
      0,
      "",
      "Normal",
      "plus_lighter",
      " source-over",
      "softLight",
    ]) {
      expect(isTimelineBlendMode(value)).toBe(false);
    }
  });

  it("Canvas2D 映射把 normal 归一化为 source-over、plus-lighter 映射为 lighter，其余名称原样使用", () => {
    expect(blendModeToCompositeOperation("normal")).toBe("source-over");
    expect(blendModeToCompositeOperation("plus-lighter")).toBe("lighter");
    for (const mode of TIMELINE_BLEND_MODES) {
      if (mode === "normal" || mode === "plus-lighter") continue;
      expect(blendModeToCompositeOperation(mode)).toBe(mode);
    }
  });

  it("shader 数值码覆盖 0–16 且与模式顺序一致", () => {
    expect(TIMELINE_BLEND_MODES.map(timelineBlendModeToShaderCode))
      .toEqual(TIMELINE_BLEND_MODES.map((_, index) => index));
    expect(new Set(TIMELINE_BLEND_MODES.map(timelineBlendModeToShaderCode)).size)
      .toBe(TIMELINE_BLEND_MODES.length);
  });

  it("设置 Canvas2D 合成操作时回读校验，浏览器不支持则显式失败", () => {
    const context = { globalCompositeOperation: "source-over" } as unknown as
      CanvasRenderingContext2D;
    setCanvasCompositeOperation(context, "multiply");
    expect(context.globalCompositeOperation).toBe("multiply");

    const ignoring = {
      get globalCompositeOperation() {
        return "source-over";
      },
      set globalCompositeOperation(_value: GlobalCompositeOperation) {
        // 模拟浏览器静默忽略未知操作。
      },
    } as unknown as CanvasRenderingContext2D;
    expect(() => setCanvasCompositeOperation(ignoring, "plus-lighter"))
      .toThrow('Canvas2D does not support composite operation "plus-lighter"');
  });
});
