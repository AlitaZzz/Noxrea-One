import { describe, expect, it } from "vitest";

import { createTimelineTextStyle, type TimelineTextStyle } from "@/features/canvas/timeline/model";
import { layoutTimelineText } from "@/features/canvas/timeline/text/text-layout";
import { renderTimelineTextLayout } from "@/features/canvas/timeline/text/text-renderer";

interface EventRecord {
  readonly type: "fill" | "rect" | "roundRect" | "fillText" | "strokeText" | "fillRect";
  readonly fillStyle: string;
  readonly text?: string;
  readonly strokeStyle: string;
  readonly lineWidth: number;
  readonly shadowBlur: number;
  readonly shadowColor: string;
  readonly args?: readonly number[];
}

function recordingContext() {
  const events: EventRecord[] = [];
  const context = {
    textBaseline: "",
    textAlign: "",
    font: "",
    letterSpacing: "",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 0,
    lineJoin: "",
    shadowColor: "",
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    beginPath() {},
    rect(...args: number[]) {
      events.push({
        type: "rect",
        fillStyle: this.fillStyle,
        strokeStyle: this.strokeStyle,
        lineWidth: this.lineWidth,
        shadowBlur: this.shadowBlur,
        shadowColor: this.shadowColor,
        args,
      });
    },
    roundRect(...args: number[]) {
      events.push({
        type: "roundRect",
        fillStyle: this.fillStyle,
        strokeStyle: this.strokeStyle,
        lineWidth: this.lineWidth,
        shadowBlur: this.shadowBlur,
        shadowColor: this.shadowColor,
        args,
      });
    },
    fill() {
      events.push({
        type: "fill",
        fillStyle: this.fillStyle,
        strokeStyle: this.strokeStyle,
        lineWidth: this.lineWidth,
        shadowBlur: this.shadowBlur,
        shadowColor: this.shadowColor,
      });
    },
    fillText(text: string, ...args: number[]) {
      events.push({
        type: "fillText",
        text,
        fillStyle: this.fillStyle,
        strokeStyle: this.strokeStyle,
        lineWidth: this.lineWidth,
        shadowBlur: this.shadowBlur,
        shadowColor: this.shadowColor,
        args,
      });
    },
    strokeText(text: string, ...args: number[]) {
      events.push({
        type: "strokeText",
        text,
        fillStyle: this.fillStyle,
        strokeStyle: this.strokeStyle,
        lineWidth: this.lineWidth,
        shadowBlur: this.shadowBlur,
        shadowColor: this.shadowColor,
        args,
      });
    },
    fillRect(...args: number[]) {
      events.push({
        type: "fillRect",
        fillStyle: this.fillStyle,
        strokeStyle: this.strokeStyle,
        lineWidth: this.lineWidth,
        shadowBlur: this.shadowBlur,
        shadowColor: this.shadowColor,
        args,
      });
    },
  };
  return { context: context as unknown as CanvasRenderingContext2D, events };
}

function styleOf(overrides: Partial<TimelineTextStyle> = {}): TimelineTextStyle {
  return {
    ...createTimelineTextStyle(1000),
    fontSize: 100,
    lineHeight: 1,
    textAlign: "left",
    ...overrides,
  };
}

describe("时间线文本绘制", () => {
  it("选区背景只覆盖对应 run，并在所有字形之前绘制", () => {
    const style = styleOf({ backgroundColor: "transparent" });
    const layout = layoutTimelineText({
      text: "abcdef",
      style,
      ranges: [
        { start: 0, end: 2, style: { backgroundColor: "#ff0000" } },
        { start: 4, end: 6, style: { backgroundColor: "#0000ff" } },
      ],
      documentWidth: 1000,
      documentHeight: 1000,
    });
    const { context, events } = recordingContext();
    renderTimelineTextLayout(context, layout);

    const fills = events.filter((event) => event.type === "fill");
    expect(fills.map((event) => event.fillStyle)).toEqual(["#ff0000", "#0000ff"]);
    const firstGlyph = events.findIndex((event) => event.type === "fillText");
    const lastBackground = events.reduce(
      (last, event, index) => (event.type === "fill" ? index : last),
      -1,
    );
    expect(lastBackground).toBeLessThan(firstGlyph);

    const glyphs = events.filter((event) => event.type === "fillText");
    expect(glyphs.map((event) => event.text)).toEqual(["ab", "cd", "ef"]);
  });

  it("块级背景保持整行一块，圆角按行高与宽度收敛", () => {
    const style = styleOf({
      backgroundColor: "#112233",
      backgroundPaddingX: 10,
      backgroundPaddingY: 5,
      backgroundRadius: 500,
    });
    const layout = layoutTimelineText({
      text: "ab",
      style,
      documentWidth: 1000,
      documentHeight: 1000,
    });
    const { context, events } = recordingContext();
    renderTimelineTextLayout(context, layout);
    const backgrounds = events.filter((event) => event.type === "roundRect");
    expect(backgrounds).toHaveLength(1);
    const args = backgrounds[0]!.args!;
    // x, y, width, height, radius；圆角不得超过高度的一半（行高 100 + 上下 5）。
    expect(args[2]).toBe(110 + 20);
    expect(args[3]).toBe(100 + 10);
    expect(args[4]).toBe(55);
  });

  it("每个 run 的描边、阴影与装饰线按自身样式绘制", () => {
    const style = styleOf();
    const layout = layoutTimelineText({
      text: "abcd",
      style,
      ranges: [{
        start: 1,
        end: 3,
        style: {
          color: "#00ff00",
          strokeColor: "#ff00ff",
          strokeWidth: 2,
          shadowColor: "#123456",
          shadowBlur: 4,
          shadowOffsetX: 1,
          shadowOffsetY: 2,
          textDecoration: "underline",
        },
      }],
      documentWidth: 1000,
      documentHeight: 1000,
    });
    const { context, events } = recordingContext();
    renderTimelineTextLayout(context, layout);

    const glyph = events.find((event) => event.type === "fillText" && event.text === "bc");
    expect(glyph).toMatchObject({
      fillStyle: "#00ff00",
      strokeStyle: "#ff00ff",
      lineWidth: 4,
      shadowColor: "#123456",
      shadowBlur: 4,
    });
    const strokes = events.filter((event) => event.type === "strokeText");
    expect(strokes.map((event) => event.text)).toEqual(["bc"]);
    const decorations = events.filter((event) => event.type === "fillRect");
    expect(decorations).toHaveLength(1);
    expect(decorations[0]!.fillStyle).toBe("#00ff00");
  });

  it("透明背景不绘制背景矩形，仅 alpha 为 00 的 8 位颜色视为透明", () => {
    for (const backgroundColor of ["transparent", "#12345600"]) {
      const layout = layoutTimelineText({
        text: "ab",
        style: styleOf({ backgroundColor }),
        documentWidth: 1000,
        documentHeight: 1000,
      });
      const { context, events } = recordingContext();
      renderTimelineTextLayout(context, layout);
      expect(events.some((event) => event.type === "fill"), backgroundColor).toBe(false);
      expect(events.filter((event) => event.type === "fillText")).toHaveLength(1);
    }

    // 6 位颜色即使以 "00" 结尾也必须绘制背景。
    const layout = layoutTimelineText({
      text: "ab",
      style: styleOf({ backgroundColor: "#ff0000" }),
      documentWidth: 1000,
      documentHeight: 1000,
    });
    const { context, events } = recordingContext();
    renderTimelineTextLayout(context, layout);
    expect(events.filter((event) => event.type === "fill").map((event) => event.fillStyle))
      .toEqual(["#ff0000"]);
  });

  it("居中/右对齐不重复叠加行偏移，字形与背景保持在位图内", () => {
    for (const textAlign of ["center", "right"] as const) {
      const style = styleOf({ textAlign, backgroundColor: "#112233" });
      const layout = layoutTimelineText({
        text: "abcdef",
        style,
        documentWidth: 1000,
        documentHeight: 1000,
      });
      const line = layout.lines[0]!;
      const { context, events } = recordingContext();
      renderTimelineTextLayout(context, layout);

      const glyph = events.find((event) => event.type === "fillText")!;
      // run.x 已含行对齐偏移；位图内部坐标只加 originX。
      expect(glyph.args![0], textAlign).toBe(layout.originX + line.runs[0]!.x);
      expect(glyph.args![0]!, textAlign).toBeGreaterThanOrEqual(0);
      expect(glyph.args![0]! + line.width, textAlign)
        .toBeLessThanOrEqual(layout.bitmap.width + 1e-6);

      const background = events.find(
        (event) => event.type === "rect" || event.type === "roundRect",
      )!;
      expect(background.args![0], textAlign)
        .toBe(layout.originX + line.runs[0]!.x - style.backgroundPaddingX);
      expect(background.args![0]!, textAlign).toBeGreaterThanOrEqual(0);
    }
  });

  it("竖排按列绘制：直立字素在单元格居中，拉丁整段旋转，列背景先于字形", () => {
    const style = styleOf({
      writingMode: "vertical",
      verticalAlign: "top",
      backgroundColor: "#112233",
      backgroundPaddingX: 4,
      backgroundPaddingY: 6,
    });
    const layout = layoutTimelineText({
      text: "中abc",
      style,
      documentWidth: 1000,
      documentHeight: 1000,
    });
    const { context, events } = recordingContext();
    renderTimelineTextLayout(context, layout);

    const column = layout.columns[0]!;
    const columnLeft = layout.originX + column.left;
    const backgrounds = events.filter(
      (event) => event.type === "rect" || event.type === "roundRect",
    );
    expect(backgrounds).toHaveLength(1);
    expect(backgrounds[0]!.args).toEqual([
      columnLeft - 4,
      layout.originY - 6,
      column.width + 8,
      column.length + 12,
    ]);

    const glyphs = events.filter((event) => event.type === "fillText");
    expect(glyphs.map((event) => event.text)).toEqual(["中", "abc"]);
    // 直立 cluster：列内水平居中、沿列按单元格居中。
    expect(glyphs[0]!.args).toEqual([
      columnLeft + column.width / 2,
      layout.originY + 50,
    ]);
    // 旋转 run 在 translate/rotate 后的局部坐标原点绘制。
    expect(glyphs[1]!.args).toEqual([0, 0]);

    const firstGlyphIndex = events.findIndex((event) => event.type === "fillText");
    const lastBackgroundIndex = events.reduce(
      (last, event, index) => (event.type === "rect" || event.type === "roundRect" ? index : last),
      -1,
    );
    expect(lastBackgroundIndex).toBeLessThan(firstGlyphIndex);
  });

  it("竖排装饰线沿列方向绘制在字形侧边", () => {
    const style = styleOf({
      writingMode: "vertical",
      verticalAlign: "top",
      textDecoration: "underline",
    });
    const layout = layoutTimelineText({
      text: "中",
      style,
      documentWidth: 1000,
      documentHeight: 1000,
    });
    const { context, events } = recordingContext();
    renderTimelineTextLayout(context, layout);
    const column = layout.columns[0]!;
    const columnLeft = layout.originX + column.left;
    const decoration = events.find((event) => event.type === "fillRect")!;
    expect(decoration.args).toEqual([
      columnLeft + column.width / 2 + 42,
      layout.originY,
      6,
      100,
    ]);
  });

  it("按文档坐标绘制时以位图左上角为绘制原点（导出路径）", () => {
    const layout = layoutTimelineText({
      text: "ab",
      style: styleOf({ textAlign: "center" }),
      documentWidth: 1000,
      documentHeight: 1000,
    });
    const { context, events } = recordingContext();
    renderTimelineTextLayout(context, layout, {
      originX: layout.originX + layout.bitmap.x,
      originY: layout.originY + layout.bitmap.y,
    });

    const glyph = events.find((event) => event.type === "fillText")!;
    expect(glyph.args![0]).toBe(layout.left);
    expect(glyph.args![1]).toBe(layout.top + layout.lines[0]!.baseline);
  });
});
