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

  it("布局缓存按输入复用，清空后重新构建", () => {
    clearTimelineTextLayoutCache();
    const input = { text: "缓存", style: styleOf(), ...DOC };
    const first = cachedTimelineTextLayout(input);
    expect(cachedTimelineTextLayout(input)).toBe(first);
    clearTimelineTextLayoutCache();
    expect(cachedTimelineTextLayout(input)).not.toBe(first);
  });
});
