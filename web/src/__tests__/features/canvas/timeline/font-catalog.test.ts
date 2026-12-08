import { describe, expect, it } from "vitest";

import {
  DEFAULT_TIMELINE_TEXT_FONT_FAMILY,
  EXCLUDED_TIMELINE_TEXT_FONT_FAMILIES,
  isTimelineTextFontFamily,
  TIMELINE_TEXT_FONT_FAMILIES,
  TIMELINE_TEXT_FONT_GROUP_LABEL_KEYS,
  TIMELINE_TEXT_FONT_GROUP_ORDER,
  type TimelineTextFontEntry,
  timelineTextFontEntry,
  timelineTextFontGroups,
  timelineTextFontNearestWeight,
  timelineTextFontStack,
  timelineTextFontSupportsStyle,
  timelineTextFontWeights,
  validateTimelineTextFontCatalog,
} from "@/features/canvas/timeline/text/font-catalog";

function mutableEntries(): TimelineTextFontEntry[] {
  return TIMELINE_TEXT_FONT_FAMILIES.map((entry) => ({
    ...entry,
    styles: [...entry.styles],
    cssFiles: [...entry.cssFiles],
    source: { ...entry.source },
  }));
}

describe("时间线字体目录", () => {
  it("40 个 token：12 个中文 + 28 个非中文，全部唯一", () => {
    expect(TIMELINE_TEXT_FONT_FAMILIES).toHaveLength(40);
    const chinese = TIMELINE_TEXT_FONT_FAMILIES.filter((entry) =>
      entry.category.startsWith("chinese-"),
    );
    expect(chinese).toHaveLength(12);
    expect(TIMELINE_TEXT_FONT_FAMILIES).toHaveLength(chinese.length + 28);
    expect(new Set(TIMELINE_TEXT_FONT_FAMILIES.map((entry) => entry.id)).size).toBe(40);
  });

  it("目录校验通过且默认字体为 inter", () => {
    expect(validateTimelineTextFontCatalog()).toEqual([]);
    expect(DEFAULT_TIMELINE_TEXT_FONT_FAMILY).toBe("inter");
    expect(isTimelineTextFontFamily("inter")).toBe(true);
    expect(isTimelineTextFontFamily("comic-sans")).toBe(false);
    expect(timelineTextFontEntry("inter").family).toBe("Inter Variable");
  });

  it("选择器按 9 个分组排序，中文优先", () => {
    const groups = timelineTextFontGroups();
    expect(groups.map((group) => group.category)).toEqual([
      "chinese-sans",
      "chinese-serif",
      "chinese-handwriting",
      "chinese-display",
      "sans-serif",
      "serif",
      "display",
      "handwriting",
      "monospace",
    ]);
    expect(groups.map((group) => group.fonts.length)).toEqual([3, 2, 5, 2, 9, 6, 6, 4, 3]);
    expect(new Set(groups.map((group) => group.labelKey)).size).toBe(9);
    for (const category of TIMELINE_TEXT_FONT_GROUP_ORDER) {
      expect(TIMELINE_TEXT_FONT_GROUP_LABEL_KEYS[category]).toBeTruthy();
    }
  });

  it("授权核验排除的 5 个 token 不得出现", () => {
    for (const token of EXCLUDED_TIMELINE_TEXT_FONT_FAMILIES) {
      expect(isTimelineTextFontFamily(token)).toBe(false);
    }
    expect(EXCLUDED_TIMELINE_TEXT_FONT_FAMILIES).toHaveLength(5);
  });

  it("字重助手只返回目录声明的真实字重", () => {
    expect(timelineTextFontWeights("inter")).toEqual([
      100, 200, 300, 400, 500, 600, 700, 800, 900,
    ]);
    expect(timelineTextFontWeights("dm-sans")).toEqual([
      100, 200, 300, 400, 500, 600, 700, 800, 900,
    ]);
    expect(timelineTextFontWeights("space-mono")).toEqual([400, 700]);
    expect(timelineTextFontWeights("lxgw-wenkai")).toEqual([300, 400, 700]);
    expect(timelineTextFontNearestWeight("lato", 600)).toBe(700);
    expect(timelineTextFontNearestWeight("lato", 450)).toBe(400);
  });

  it("斜体支持按目录声明返回", () => {
    expect(timelineTextFontSupportsStyle("inter", "italic")).toBe(true);
    expect(timelineTextFontSupportsStyle("smiley-sans", "italic")).toBe(true);
    expect(timelineTextFontSupportsStyle("noto-sans-sc", "italic")).toBe(false);
    expect(timelineTextFontSupportsStyle("lxgw-wenkai", "normal")).toBe(true);
  });

  it("字体栈包含目录 family 与回退字体", () => {
    const stack = timelineTextFontStack("noto-sans-sc");
    expect(stack).toContain('"Noto Sans SC Variable"');
    expect(stack).toContain("PingFang SC");
  });

  it("目录校验能发现重复、数量、排除 token 与非法字重", () => {
    const duplicate = mutableEntries();
    duplicate[1] = { ...duplicate[0] };
    expect(validateTimelineTextFontCatalog(duplicate)).toContain("重复 token: noto-sans-sc");

    const missing = mutableEntries().slice(0, 39);
    expect(validateTimelineTextFontCatalog(missing)).toContain("字体数量应为 40，实际 39");

    const excluded = mutableEntries();
    excluded[0] = { ...excluded[0], id: "misans" };
    expect(validateTimelineTextFontCatalog(excluded)).toContain(
      "授权核验排除的 token 不得进入目录: misans",
    );

    const badWeight = mutableEntries();
    badWeight[0] = { ...badWeight[0], weights: "400 450" };
    expect(validateTimelineTextFontCatalog(badWeight).join("\n")).toContain("非法字重: noto-sans-sc");

    const missingLabel = mutableEntries();
    missingLabel[0] = { ...missingLabel[0], labelKey: "" };
    expect(validateTimelineTextFontCatalog(missingLabel)).toContain(
      "缺少标签 key: noto-sans-sc",
    );
  });
});
