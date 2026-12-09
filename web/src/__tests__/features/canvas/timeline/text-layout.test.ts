import { describe, expect, it } from "vitest";

import { createTimelineTextStyle } from "@/features/canvas/timeline/model";
import {
  cachedTimelineTextLayout,
  clearTimelineTextLayoutCache,
  layoutTimelineText,
} from "@/features/canvas/timeline/text/text-layout";

/**
 * 测试运行在 node 环境：`getTextMeasureContext` 返回 null，排版使用固定宽度估算
 * （拉丁字符 fontSize × 0.55，CJK 字符 fontSize），因此断行结果可精确断言。
 */
function styleOf(overrides: Partial<ReturnType<typeof createTimelineTextStyle>> = {}) {
  return { ...createTimelineTextStyle(1000), ...overrides };
}

const DOC = { documentWidth: 1000, documentHeight: 1000 };

describe("时间线文本排版", () => {
  it("显式换行按段落分行并保留空行", () => {
    const layout = layoutTimelineText({ text: "a\n\nb", style: styleOf(), ...DOC });
    expect(layout.lines).toHaveLength(3);
    expect(layout.lines[0]?.runs.map((run) => run.text)).toEqual(["a"]);
    expect(layout.lines[1]?.runs).toEqual([]);
    expect(layout.lines[2]?.runs.map((run) => run.text)).toEqual(["b"]);
    expect(layout.lines[1]?.height).toBe(96);
  });

  it("拉丁文本在 90% 列宽内按空格断行，超出的 token 换行", () => {
    const style = styleOf({ fontSize: 100, lineHeight: 1 });
    const layout = layoutTimelineText({
      text: "aaaa bbbb cccc dddd",
      style,
      ...DOC,
    });
    expect(layout.columnWidth).toBe(900);
    // 每字符 55px：5 字符 + 空格共 330px；四个 token 总宽 1295px，必须换行。
    expect(layout.lines.length).toBeGreaterThan(1);
    const joined = layout.lines
      .map((line) => line.runs.map((run) => run.text).join(""))
      .join("");
    expect(joined.replace(/ /g, "")).toBe("aaaabbbbccccdddd");
  });

  it("CJK 可在字符间断行", () => {
    const style = styleOf({ fontSize: 100, lineHeight: 1 });
    const layout = layoutTimelineText({ text: "中".repeat(10), style, ...DOC });
    expect(layout.lines).toHaveLength(2);
    expect(layout.lines[0]?.runs.map((run) => run.text)).toEqual(["中".repeat(9)]);
    expect(layout.lines[1]?.runs.map((run) => run.text)).toEqual(["中"]);
  });

  it("不可断 token 按码点回退断行且 run 偏移连续", () => {
    const style = styleOf({ fontSize: 100, lineHeight: 1 });
    const text = "a".repeat(20);
    const layout = layoutTimelineText({ text, style, ...DOC });
    expect(layout.lines).toHaveLength(2);
    expect(layout.lines[0]?.runs).toHaveLength(1);
    expect(layout.lines[1]?.runs).toHaveLength(1);
    const first = layout.lines[0]!.runs[0]!;
    const second = layout.lines[1]!.runs[0]!;
    expect(first.start).toBe(0);
    expect(first.end).toBe(16);
    expect(second.start).toBe(16);
    expect(second.end).toBe(20);
    expect(second.text).toBe("a".repeat(4));
  });

  it("背景内边距与同向偏移计入位图留白，文本列保持居中", () => {
    const style = styleOf({
      fontSize: 100,
      textAlign: "left",
      backgroundPaddingX: 50,
      backgroundOffsetX: 50,
    });
    const layout = layoutTimelineText({ text: "abc", style, ...DOC });
    // 安全内缩后的列宽 = 900 - 2×50 = 800，列左 = (1000 - 800) / 2 = 100。
    expect(layout.left).toBe(100);
    // 背景右移 50 且左右各扩 50：右侧需要 100 的留白。
    expect(layout.margin).toBe(100);
    expect(layout.bitmap.x).toBe(0);
    expect(layout.bitmap.width).toBeGreaterThanOrEqual(layout.blockWidth + 200);
  });

  it("选区样式把一行切成多个 run，并继承块级样式", () => {
    const style = styleOf({ fontSize: 100, textAlign: "left" });
    const layout = layoutTimelineText({
      text: "abcd",
      style,
      ranges: [{ start: 1, end: 3, style: { color: "#ff0000" } }],
      ...DOC,
    });
    const runs = layout.lines[0]!.runs;
    expect(runs.map((run) => run.text)).toEqual(["a", "bc", "d"]);
    expect(runs.map((run) => run.style.color)).toEqual(["#ffffff", "#ff0000", "#ffffff"]);
    expect(runs.map((run) => run.start)).toEqual([0, 1, 3]);
  });

  it("行高取行内最大字号与行高，对齐在列宽内计算", () => {
    const style = styleOf({ fontSize: 100, lineHeight: 1.5, textAlign: "center" });
    const layout = layoutTimelineText({ text: "ab", style, ...DOC });
    const line = layout.lines[0]!;
    expect(line.height).toBe(150);
    expect(line.x).toBe((900 - 110) / 2);
  });

  it("显式盒宽固定居中文档的块宽并更早断行，加宽不重排", () => {
    const style = styleOf({ fontSize: 100, lineHeight: 1 });
    const text = "中".repeat(10);
    const narrow = layoutTimelineText({ text, style, ...DOC, boxWidth: 600 });
    const wider = layoutTimelineText({ text, style, ...DOC, boxWidth: 650 });
    const narrower = layoutTimelineText({ text, style, ...DOC, boxWidth: 500 });

    expect(narrow.columnWidth).toBe(600);
    expect(narrow.lines[0]!.runs.map((run) => run.text).join("")).toBe("中".repeat(6));
    expect(wider.columnWidth).toBe(650);
    expect(wider.lines[0]!.runs.map((run) => run.text).join("")).toBe("中".repeat(6));
    expect(narrower.lines[0]!.runs.map((run) => run.text).join("")).toBe("中".repeat(5));

    expect(narrow.blockWidth).toBe(600);
    expect(narrow.left).toBe(200);
    expect(wider.blockWidth).toBe(650);
    expect(wider.left).toBe(175);
    expect(narrower.blockWidth).toBe(500);
    expect(narrower.left).toBe(250);
  });

  it("自动模式贴合内容，显式盒宽不随内容收缩且内对齐在盒内计算", () => {
    const base = styleOf({ fontSize: 100, lineHeight: 1, textAlign: "left" });
    const auto = layoutTimelineText({ text: "abc", style: base, ...DOC });
    const explicit = layoutTimelineText({ text: "abc", style: base, ...DOC, boxWidth: 600 });
    expect(auto.columnWidth).toBe(900);
    expect(auto.blockWidth).toBeCloseTo(165, 9);
    expect(auto.left).toBeCloseTo(50, 9);
    expect(explicit.blockWidth).toBe(600);
    expect(explicit.left).toBe(200);
    expect(explicit.bitmap.width).toBeGreaterThan(auto.bitmap.width);

    const center = layoutTimelineText({
      text: "abc",
      style: { ...base, textAlign: "center" },
      ...DOC,
      boxWidth: 600,
    });
    const right = layoutTimelineText({
      text: "abc",
      style: { ...base, textAlign: "right" },
      ...DOC,
      boxWidth: 600,
    });
    expect(explicit.lines[0]!.x).toBe(0);
    expect(center.lines[0]!.x).toBeCloseTo((600 - 165) / 2, 9);
    expect(right.lines[0]!.x).toBeCloseTo(600 - 165, 9);
  });

  it("盒宽缩到字形以下时仍按盒断行，单字形溢出扩大位图而不被裁剪", () => {
    const style = styleOf({ fontSize: 100, lineHeight: 1, textAlign: "left" });
    const wrapped = layoutTimelineText({ text: "a".repeat(6), style, ...DOC, boxWidth: 300 });
    expect(wrapped.lines).toHaveLength(2);
    expect(wrapped.lines[0]!.runs.map((run) => run.text).join("")).toBe("a".repeat(5));
    expect(wrapped.blockWidth).toBe(300);

    const overflowStyle = styleOf({ fontSize: 400, lineHeight: 1, textAlign: "left" });
    const overflow = layoutTimelineText({ text: "aa", style: overflowStyle, ...DOC, boxWidth: 100 });
    expect(overflow.columnWidth).toBe(100);
    // 单个字形 220px 超出 100px 盒宽：块宽扩到字形宽度，位图同步扩大。
    expect(overflow.blockWidth).toBe(220);
    expect(overflow.bitmap.width).toBeGreaterThanOrEqual(overflow.blockWidth);
  });

  it("显式盒宽不受文档宽度限制，宽于文档时两侧出画", () => {
    const style = styleOf({ fontSize: 100, lineHeight: 1 });
    const layout = layoutTimelineText({ text: "abc", style, ...DOC, boxWidth: 1500 });
    expect(layout.columnWidth).toBe(1500);
    expect(layout.blockWidth).toBe(1500);
    // 盒仍以文档中心居中：盒左 = (1000 - 1500) / 2 = -250。
    expect(layout.left).toBe(-250);
  });

  it("布局缓存按输入复用，boxWidth 参与缓存键", () => {
    clearTimelineTextLayoutCache();
    const input = { text: "缓存", style: styleOf(), ...DOC };
    const first = cachedTimelineTextLayout(input);
    expect(cachedTimelineTextLayout(input)).toBe(first);

    const explicit = cachedTimelineTextLayout({ ...input, boxWidth: 600 });
    expect(explicit).not.toBe(first);
    expect(cachedTimelineTextLayout({ ...input, boxWidth: 600 })).toBe(explicit);
    expect(explicit.columnWidth).toBe(600);

    clearTimelineTextLayoutCache();
    expect(cachedTimelineTextLayout(input)).not.toBe(first);
  });
});
