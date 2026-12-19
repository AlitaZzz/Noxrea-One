/**
 * 时间线文本样式求值唯一实现回归测试：
 * 检查器选区样式、排版测量与 Canvas2D 绘制共用 styleAt / timelineTextFontString。
 */
import { describe, expect, it } from "vitest";

import {
  createTimelineTextStyle,
  type TimelineTextRangeStyle,
} from "@/features/canvas/timeline/model";
import {
  styleAt,
  timelineTextFontString,
} from "@/features/canvas/timeline/text/text-style";
import { fontStack } from "@/lib/fonts";

const BASE = createTimelineTextStyle(1000);

describe("styleAt", () => {
  it("无覆盖区间时原样返回块级样式引用", () => {
    expect(styleAt(0, BASE, [])).toBe(BASE);
    expect(styleAt(9999, BASE, [])).toBe(BASE);
  });

  it("区间为左闭右开：start 生效，end 不生效", () => {
    const ranges: TimelineTextRangeStyle[] = [
      { start: 2, end: 5, style: { color: "#ff0000", fontSize: 50 } },
    ];

    expect(styleAt(1, BASE, ranges)).toBe(BASE);
    expect(styleAt(2, BASE, ranges)).toMatchObject({ color: "#ff0000", fontSize: 50 });
    expect(styleAt(4, BASE, ranges)).toMatchObject({ color: "#ff0000", fontSize: 50 });
    expect(styleAt(5, BASE, ranges)).toBe(BASE);
  });

  it("多个区间重叠时第一个命中的区间定案", () => {
    const ranges: TimelineTextRangeStyle[] = [
      { start: 2, end: 6, style: { color: "#ff0000" } },
      { start: 4, end: 8, style: { fontWeight: 700, color: "#00ff00" } },
    ];

    expect(styleAt(4, BASE, ranges)).toMatchObject({ color: "#ff0000", fontWeight: BASE.fontWeight });
    expect(styleAt(6, BASE, ranges)).toMatchObject({ color: "#00ff00", fontWeight: 700 });
  });

  it("合并结果不修改块级样式对象", () => {
    const snapshot = { ...BASE };
    const ranges: TimelineTextRangeStyle[] = [
      { start: 0, end: 10, style: { color: "#123456", fontSize: 12 } },
    ];

    styleAt(1, BASE, ranges);

    expect(BASE).toEqual(snapshot);
  });
});

describe("timelineTextFontString", () => {
  it("由样式字段与共享字体栈拼出 Canvas2D font 字符串", () => {
    expect(timelineTextFontString(BASE)).toBe(
      `${BASE.fontStyle} ${BASE.fontWeight} ${BASE.fontSize}px ${fontStack(BASE.fontFamily)}`,
    );

    const custom = {
      ...BASE,
      fontStyle: "italic" as const,
      fontWeight: 700 as const,
      fontSize: 42,
    };
    expect(timelineTextFontString(custom)).toBe(
      `italic 700 42px ${fontStack(BASE.fontFamily)}`,
    );
  });
});
