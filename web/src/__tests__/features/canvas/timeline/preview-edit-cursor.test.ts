import { describe, expect, it } from "vitest";

import { previewCursorForHandle } from "@/features/canvas/timeline/editor/preview-edit/cursor";

describe("预览编辑手柄光标", () => {
  it("未旋转时四角与边手柄使用对应的缩放光标", () => {
    expect(previewCursorForHandle("corner-nw", 0)).toBe("nwse-resize");
    expect(previewCursorForHandle("corner-ne", 0)).toBe("nesw-resize");
    expect(previewCursorForHandle("corner-se", 0)).toBe("nwse-resize");
    expect(previewCursorForHandle("corner-sw", 0)).toBe("nesw-resize");
    expect(previewCursorForHandle("edge-left", 0)).toBe("ew-resize");
    expect(previewCursorForHandle("edge-right", 0)).toBe("ew-resize");
    expect(previewCursorForHandle("edge-top", 0)).toBe("ns-resize");
    expect(previewCursorForHandle("edge-bottom", 0)).toBe("ns-resize");
    expect(previewCursorForHandle("rotate", 0)).toBe("grab");
  });

  it("旋转 90° 后光标方向随外法线旋转", () => {
    // 左上角旋转后位于右上，外法线朝右上。
    expect(previewCursorForHandle("corner-nw", 90)).toBe("nesw-resize");
    expect(previewCursorForHandle("corner-ne", 90)).toBe("nwse-resize");
    // 左右边旋转后变为上下方向，底边变为水平方向。
    expect(previewCursorForHandle("edge-left", 90)).toBe("ns-resize");
    expect(previewCursorForHandle("edge-right", 90)).toBe("ns-resize");
    expect(previewCursorForHandle("edge-top", 90)).toBe("ew-resize");
    expect(previewCursorForHandle("edge-bottom", 90)).toBe("ew-resize");
  });

  it("旋转 45° 时对角手柄落到轴向光标", () => {
    expect(previewCursorForHandle("corner-nw", 45)).toBe("ns-resize");
    expect(previewCursorForHandle("edge-top", 45)).toBe("nesw-resize");
    expect(previewCursorForHandle("edge-bottom", 45)).toBe("nesw-resize");
  });

  it("负数与超过 360° 的旋转同样归一化", () => {
    expect(previewCursorForHandle("corner-ne", -90)).toBe("nwse-resize");
    expect(previewCursorForHandle("corner-ne", 450)).toBe("nwse-resize");
  });
});
