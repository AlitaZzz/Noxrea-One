import { describe, expect, it } from "vitest";

import {
  inlineTextGeometry,
  inlineTextKeyAction,
  inlineTextScreenBox,
} from "@/features/canvas/timeline/editor/preview-edit/text-inline-edit";
import { createTimelineClipTransform, createTimelineTextStyle } from "@/features/canvas/timeline/model";
import { layoutTimelineText } from "@/features/canvas/timeline/text/text-layout";

const DOCUMENT = { documentWidth: 1000, documentHeight: 1000 };

describe("预览文本就地编辑", () => {
  it("键盘语义：Enter 提交、Shift+Enter 换行、Escape 取消，输入法组合期间不拦截", () => {
    expect(inlineTextKeyAction({ key: "Enter", shiftKey: false })).toBe("commit");
    expect(inlineTextKeyAction({ key: "Enter", shiftKey: true })).toBe("newline");
    expect(inlineTextKeyAction({ key: "Escape", shiftKey: false })).toBe("cancel");
    expect(inlineTextKeyAction({ key: "a", shiftKey: false })).toBeNull();
    expect(inlineTextKeyAction({ key: "Enter", shiftKey: false, isComposing: true })).toBeNull();
    expect(inlineTextKeyAction({ key: "Escape", shiftKey: false, isComposing: true })).toBeNull();
  });

  it("编辑框几何与排版列一致，并叠加 transform.position", () => {
    const style = {
      ...createTimelineTextStyle(1000),
      fontSize: 100,
      lineHeight: 1,
      textAlign: "left" as const,
      backgroundPaddingX: 20,
      strokeWidth: 5,
    };
    const layout = layoutTimelineText({ text: "abc", style, ...DOCUMENT });
    const transform = {
      ...createTimelineClipTransform(),
      positionX: 30,
      positionY: -40,
      scaleX: 2,
      scaleY: 2,
    };
    const geometry = inlineTextGeometry(layout, style, transform, DOCUMENT.documentWidth);

    expect(geometry.centerX).toBe(layout.bitmap.x + layout.bitmap.width / 2 + 30);
    expect(geometry.centerY).toBe(layout.bitmap.y + layout.bitmap.height / 2 - 40);
    expect(geometry.width).toBe(layout.bitmap.width);
    expect(geometry.height).toBe(layout.bitmap.height);
    // 内容列 = 文档 90% 列宽减去背景/描边安全量，仍以文档中心对齐。
    const inset = style.backgroundPaddingX + style.strokeWidth * 2;
    const contentWidth = layout.columnWidth - inset * 2;
    expect(geometry.contentWidth).toBe(contentWidth);
    expect(geometry.contentLeft).toBe((DOCUMENT.documentWidth - contentWidth) / 2 - layout.bitmap.x);
    expect(geometry.contentTop).toBe(layout.top - layout.bitmap.y);
  });

  it("竖排编辑框覆盖文本块内容区：列总宽为宽、最长列长为高", () => {
    const style = {
      ...createTimelineTextStyle(1000),
      fontSize: 100,
      lineHeight: 1,
      writingMode: "vertical" as const,
      verticalAlign: "top" as const,
      backgroundPaddingX: 20,
      strokeWidth: 5,
    };
    const layout = layoutTimelineText({ text: "中中", style, ...DOCUMENT });
    const geometry = inlineTextGeometry(
      layout,
      style,
      createTimelineClipTransform(),
      DOCUMENT.documentWidth,
    );
    expect(geometry.contentLeft).toBe(layout.left - layout.bitmap.x);
    expect(geometry.contentTop).toBe(layout.top - layout.bitmap.y);
    expect(geometry.contentWidth).toBe(100);
    expect(geometry.contentMinHeight).toBe(200);
    expect(geometry.width).toBe(layout.bitmap.width);
    expect(geometry.height).toBe(layout.bitmap.height);
  });

  it("屏幕盒按预览画布缩放换算", () => {
    const style = { ...createTimelineTextStyle(1000), fontSize: 100, lineHeight: 1 };
    const layout = layoutTimelineText({ text: "abc", style, ...DOCUMENT });
    const geometry = inlineTextGeometry(layout, style, createTimelineClipTransform(), 1000);
    const box = inlineTextScreenBox(geometry, { x: 10, y: 20, width: 500, height: 500 }, 1000);
    expect(box.left).toBe(10 + geometry.centerX * 0.5);
    expect(box.top).toBe(20 + geometry.centerY * 0.5);
    expect(box.width).toBe(geometry.width * 0.5);
    expect(box.height).toBe(geometry.height * 0.5);
    expect(box.contentLeft).toBe(geometry.contentLeft * 0.5);
    expect(box.contentWidth).toBe(geometry.contentWidth * 0.5);
  });
});
