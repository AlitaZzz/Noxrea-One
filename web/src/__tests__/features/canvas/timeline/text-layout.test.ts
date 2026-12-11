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

  it("自动高度下垂直对齐在文本框内生效，三档重合且文本随盒居中", () => {
    const style = styleOf({ fontSize: 100, lineHeight: 1 });
    const top = layoutTimelineText({
      text: "abc",
      style: { ...style, verticalAlign: "top" },
      ...DOC,
    });
    const middle = layoutTimelineText({
      text: "abc",
      style: { ...style, verticalAlign: "middle" },
      ...DOC,
    });
    const bottom = layoutTimelineText({
      text: "abc",
      style: { ...style, verticalAlign: "bottom" },
      ...DOC,
    });

    expect(top.contentHeight).toBe(100);
    // 自动高度位图/选择框贴合内容，不覆盖整份文档。
    expect(top.bitmap.height).toBe(Math.ceil(100 + top.margin * 2));
    expect(top.originY).toBe(top.margin);
    // 盒高贴合内容，盒内没有可移动空间：三档结果一致，文本随盒垂直居中。
    expect(top.top).toBe(450);
    expect(middle.top).toBe(450);
    expect(bottom.top).toBe(450);
    expect(top.bitmap.y).toBe(450 - top.margin);
    expect(middle.bitmap.y).toBe(450 - middle.margin);
    expect(bottom.bitmap.y).toBe(450 - bottom.margin);
  });

  it("自动高度的盒高含上下安全内缩，垂直对齐仍三档重合", () => {
    const style = styleOf({
      fontSize: 100,
      lineHeight: 1,
      backgroundPaddingY: 50,
      strokeWidth: 5,
    });
    // verticalInset = 50 + 5×2 = 60；盒高 = 100 + 120 = 220；
    // 盒顶 = (1000 - 220) / 2 = 390；文本块顶 = 390 + 60 = 450，三档一致。
    const top = layoutTimelineText({
      text: "abc",
      style: { ...style, verticalAlign: "top" },
      ...DOC,
    });
    const bottom = layoutTimelineText({
      text: "abc",
      style: { ...style, verticalAlign: "bottom" },
      ...DOC,
    });
    expect(top.top).toBe(450);
    expect(bottom.top).toBe(450);
    expect(bottom.originY).toBe(bottom.margin);
    expect(bottom.bitmap.height).toBe(Math.ceil(100 + bottom.margin * 2));
  });

  it("水平文本始终在盒内垂直居中，verticalAlign 不再产生上/下位移", () => {
    const style = styleOf({
      fontSize: 100,
      lineHeight: 1,
      backgroundPaddingY: 50,
      strokeWidth: 5,
    });
    // verticalInset = 50 + 5×2 = 60；内容区 = 500 - 120 = 380；内容高 = 100。
    const layouts = (["top", "middle", "bottom"] as const).map((verticalAlign) =>
      layoutTimelineText({
        text: "abc",
        style: { ...style, verticalAlign },
        ...DOC,
        boxHeight: 500,
      }));
    for (const layout of layouts) {
      expect(layout.top).toBe(450);
      expect(layout.originY).toBe(200 + layout.margin);
      expect(layout.bitmap.y).toBe(250 - layout.margin);
      expect(layout.bitmap.height).toBe(Math.ceil(500 + layout.margin * 2));
    }
  });

  it("显式盒高小于内容时盒随内容增高，高于文档时允许出画", () => {
    const style = styleOf({ fontSize: 100, lineHeight: 1 });
    const overflow = layoutTimelineText({
      text: "abc",
      style,
      ...DOC,
      boxHeight: 40,
    });
    expect(overflow.contentHeight).toBe(100);
    expect(overflow.top).toBe(450);
    expect(overflow.bitmap.height).toBe(Math.ceil(100 + overflow.margin * 2));

    const tall = layoutTimelineText({
      text: "abc",
      style,
      ...DOC,
      boxHeight: 1500,
    });
    expect(tall.bitmap.y).toBe(-250 - tall.margin);
    expect(tall.bitmap.height).toBe(Math.ceil(1500 + tall.margin * 2));
    // middle 对齐以文档中心为不动点：文本仍居中。
    expect(tall.top).toBe(450);
  });

  it("布局缓存按输入复用，boxWidth 与 boxHeight 参与缓存键", () => {
    clearTimelineTextLayoutCache();
    const input = { text: "缓存", style: styleOf(), ...DOC };
    const first = cachedTimelineTextLayout(input);
    expect(cachedTimelineTextLayout(input)).toBe(first);

    const explicit = cachedTimelineTextLayout({ ...input, boxWidth: 600 });
    expect(explicit).not.toBe(first);
    expect(cachedTimelineTextLayout({ ...input, boxWidth: 600 })).toBe(explicit);
    expect(explicit.columnWidth).toBe(600);

    const tall = cachedTimelineTextLayout({ ...input, boxHeight: 600 });
    expect(tall).not.toBe(first);
    expect(tall.bitmap.height).toBeGreaterThan(first.bitmap.height);
    expect(cachedTimelineTextLayout({ ...input, boxHeight: 600 })).toBe(tall);

    clearTimelineTextLayoutCache();
    expect(cachedTimelineTextLayout(input)).not.toBe(first);
  });
});

describe("时间线竖排文本排版", () => {
  function verticalStyle(overrides: Partial<ReturnType<typeof createTimelineTextStyle>> = {}) {
    return styleOf({ fontSize: 100, lineHeight: 1, writingMode: "vertical", ...overrides });
  }

  it("CJK 逐字向下排成列，列从右到左；自动盒高取文档高度 90%、盒宽贴合列总宽", () => {
    const layout = layoutTimelineText({ text: "中".repeat(10), style: verticalStyle(), ...DOC });

    expect(layout.writingMode).toBe("vertical");
    expect(layout.lines).toEqual([]);
    expect(layout.columns).toHaveLength(2);
    const [first, second] = layout.columns;
    expect(first!.runs.map((run) => run.text)).toEqual(["中".repeat(9)]);
    expect(first!.runs[0]!.upright).toBe(true);
    expect(first!.runs[0]!.clusters).toHaveLength(9);
    expect(first!.length).toBe(900);
    expect(first!.width).toBe(100);
    expect(first!.left).toBe(100);
    expect(second!.runs.map((run) => run.text)).toEqual(["中"]);
    expect(second!.length).toBe(100);
    expect(second!.left).toBe(0);

    expect(layout.contentWidth).toBe(200);
    expect(layout.contentHeight).toBe(900);
    // 自动盒宽贴合列总宽；自动盒高为 900，块垂直居中且列正好排满。
    expect(layout.blockWidth).toBe(200);
    expect(layout.blockHeight).toBe(900);
    expect(layout.left).toBe(400);
    expect(layout.top).toBe(50);
    expect(layout.bitmap).toEqual({
      x: 398,
      y: 48,
      width: 204,
      height: 904,
    });
  });

  it("CJK 直立、拉丁整段旋转；run 偏移沿列连续", () => {
    const layout = layoutTimelineText({
      text: "中abc中",
      style: verticalStyle({ verticalAlign: "top" }),
      ...DOC,
    });
    expect(layout.columns).toHaveLength(1);
    const column = layout.columns[0]!;
    expect(column.runs.map((run) => ({ text: run.text, upright: run.upright }))).toEqual([
      { text: "中", upright: true },
      { text: "abc", upright: false },
      { text: "中", upright: true },
    ]);
    expect(column.runs[0]!.from).toBe(0);
    expect(column.runs[1]!.from).toBeCloseTo(100, 9);
    expect(column.runs[2]!.from).toBeCloseTo(265, 9);
    expect(column.runs[0]!.length).toBe(100);
    expect(column.runs[1]!.length).toBeCloseTo(165, 9);
    expect(column.runs[2]!.length).toBe(100);
    expect(column.length).toBeCloseTo(365, 9);
    expect(column.width).toBe(100);
    expect(layout.blockHeight).toBeCloseTo(365, 9);
    expect(layout.bitmap.height).toBe(Math.ceil(layout.blockHeight + layout.margin * 2));
  });

  it("显式盒高下竖排上/中/下在盒内容区定位；盒高小于列长时随内容增长", () => {
    const positions = (["top", "middle", "bottom"] as const).map((verticalAlign) =>
      layoutTimelineText({
        text: "中",
        style: verticalStyle({ verticalAlign }),
        ...DOC,
        boxHeight: 500,
      }));
    const [top, middle, bottom] = positions;
    expect(top!.top).toBe(250);
    expect(middle!.top).toBe(450);
    expect(bottom!.top).toBe(650);
    for (const layout of positions) {
      expect(layout.blockHeight).toBe(500);
      expect(layout.bitmap.y).toBe(248);
      expect(layout.bitmap.height).toBe(504);
    }

    const overflow = layoutTimelineText({
      text: "中",
      style: verticalStyle({ verticalAlign: "top" }),
      ...DOC,
      boxHeight: 40,
    });
    expect(overflow.contentHeight).toBe(100);
    expect(overflow.blockHeight).toBe(100);
    expect(overflow.top).toBe(450);
    expect(overflow.bitmap.height).toBe(104);
  });

  it("自动盒高下竖排上/中/下在 90% 文档高度内即可见", () => {
    const positions = (["top", "middle", "bottom"] as const).map((verticalAlign) =>
      layoutTimelineText({
        text: "中",
        style: verticalStyle({ verticalAlign }),
        ...DOC,
      }));
    expect(positions.map((layout) => layout.top)).toEqual([50, 450, 850]);
    for (const layout of positions) {
      // 自动盒高时位图贴合列长，位置由块顶决定。
      expect(layout.blockHeight).toBe(100);
      expect(layout.bitmap.height).toBe(104);
    }
  });

  it("显式换行生成新列并保留空列宽度", () => {
    const layout = layoutTimelineText({
      text: "中\n\n中",
      style: verticalStyle(),
      ...DOC,
    });
    expect(layout.columns.map((column) => column.length)).toEqual([100, 0, 100]);
    expect(layout.columns.map((column) => column.runs.map((run) => run.text)))
      .toEqual([["中"], [], ["中"]]);
    expect(layout.columns.map((column) => column.left)).toEqual([200, 100, 0]);
    expect(layout.contentWidth).toBe(300);
    expect(layout.blockWidth).toBe(300);
    expect(layout.left).toBe(350);
    expect(layout.top).toBe(450);
  });

  it("超长不可断拉丁 token 按字素换列，不裁剪不报错", () => {
    const layout = layoutTimelineText({
      text: "abcdef",
      style: verticalStyle(),
      ...DOC,
      boxHeight: 100,
    });
    expect(layout.columns).toHaveLength(6);
    for (const [index, column] of layout.columns.entries()) {
      expect(column.runs).toHaveLength(1);
      expect(column.runs[0]!.text).toBe("abcdef"[index]);
      expect(column.runs[0]!.upright).toBe(false);
      expect(column.length).toBeCloseTo(55, 9);
      expect(column.width).toBe(100);
    }
    expect(layout.contentWidth).toBe(600);
    expect(layout.blockWidth).toBe(600);
    expect(layout.left).toBe(200);
  });

  it("缓存键包含 writingMode，横排与竖排布局互不复用", () => {
    clearTimelineTextLayoutCache();
    const base = { text: "中", ...DOC };
    const horizontal = cachedTimelineTextLayout({ ...base, style: styleOf() });
    const vertical = cachedTimelineTextLayout({ ...base, style: verticalStyle() });
    expect(horizontal).not.toBe(vertical);
    expect(cachedTimelineTextLayout({ ...base, style: verticalStyle() })).toBe(vertical);
    expect(cachedTimelineTextLayout({ ...base, style: styleOf() })).toBe(horizontal);
  });
});
