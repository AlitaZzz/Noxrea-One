import { describe, expect, it } from "vitest";

import {
  fontEntry,
  fontGroups,
  fontNearestWeight,
  fontStack,
  fontSupportsStyle,
  fontWeights,
  isFontFamily,
  validateFontCatalog,
} from "@/lib/fonts";
import {
  EXCLUDED_FONT_FAMILIES,
  FONT_FAMILIES,
  FONT_GROUP_LABEL_KEYS,
  FONT_GROUP_ORDER,
  type FontCatalogEntry,
  validateFontCatalogEntries,
} from "@/lib/fonts/catalog";

function mutableEntries(): FontCatalogEntry[] {
  return FONT_FAMILIES.map((entry) => ({
    ...entry,
    styles: [...entry.styles],
    cssFiles: [...entry.cssFiles],
    source: { ...entry.source },
  }));
}

describe("共享字体目录", () => {
  it("40 个 token：12 个中文 + 28 个非中文，id/token 全部唯一", () => {
    expect(FONT_FAMILIES).toHaveLength(40);
    const chinese = FONT_FAMILIES.filter((entry) =>
      entry.category.startsWith("chinese-"),
    );
    expect(chinese).toHaveLength(12);
    expect(FONT_FAMILIES).toHaveLength(chinese.length + 28);
    expect(new Set(FONT_FAMILIES.map((entry) => entry.id)).size).toBe(40);
    expect(new Set(FONT_FAMILIES.map((entry) => entry.token)).size).toBe(40);
    for (const entry of FONT_FAMILIES) {
      expect(fontEntry(entry.id).token).toBe(entry.id);
    }
  });

  it("目录校验通过，未知 id 被拒绝", () => {
    expect(validateFontCatalogEntries()).toEqual([]);
    expect(() => validateFontCatalog()).not.toThrow();
    expect(isFontFamily("inter")).toBe(true);
    expect(isFontFamily("comic-sans")).toBe(false);
    expect(fontEntry("inter").family).toBe("Inter Variable");
    expect(() => fontEntry("comic-sans" as never)).toThrow("未知字体");
  });

  it("选择器按 9 个分组排序，中文优先", () => {
    const groups = fontGroups();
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
    for (const category of FONT_GROUP_ORDER) {
      expect(FONT_GROUP_LABEL_KEYS[category]).toBe(`fonts.group.${category}`);
    }
  });

  it("授权核验排除的 5 个 token 不得出现", () => {
    for (const token of EXCLUDED_FONT_FAMILIES) {
      expect(isFontFamily(token)).toBe(false);
    }
    expect(EXCLUDED_FONT_FAMILIES).toHaveLength(5);
  });

  it("字重助手只返回目录声明的真实字重", () => {
    expect(fontWeights("inter")).toEqual([
      100, 200, 300, 400, 500, 600, 700, 800, 900,
    ]);
    expect(fontWeights("dm-sans")).toEqual([
      100, 200, 300, 400, 500, 600, 700, 800, 900,
    ]);
    expect(fontWeights("space-mono")).toEqual([400, 700]);
    expect(fontWeights("lxgw-wenkai")).toEqual([300, 400, 700]);
    expect(fontNearestWeight("lato", 600)).toBe(700);
    expect(fontNearestWeight("lato", 450)).toBe(400);
  });

  it("斜体支持按目录声明返回", () => {
    expect(fontSupportsStyle("inter", "italic")).toBe(true);
    expect(fontSupportsStyle("smiley-sans", "italic")).toBe(true);
    expect(fontSupportsStyle("noto-sans-sc", "italic")).toBe(false);
    expect(fontSupportsStyle("lxgw-wenkai", "normal")).toBe(true);
  });

  it("字体栈包含目录 family 与回退字体", () => {
    const stack = fontStack("noto-sans-sc");
    expect(stack).toContain('"Noto Sans SC Variable"');
    expect(stack).toContain("PingFang SC");
    expect(fontEntry("noto-sans-sc").stack).toBe(stack);
  });

  it("目录校验能发现重复、数量、排除 token 与非法字重", () => {
    const duplicate = mutableEntries();
    duplicate[1] = { ...duplicate[0] };
    expect(validateFontCatalogEntries(duplicate)).toContain("重复字体 id: noto-sans-sc");

    const missing = mutableEntries().slice(0, 39);
    expect(validateFontCatalogEntries(missing)).toContain("字体数量应为 40，实际 39");

    const excluded = mutableEntries();
    excluded[0] = { ...excluded[0], id: "misans" };
    expect(validateFontCatalogEntries(excluded)).toContain(
      "授权核验排除的 token 不得进入目录: misans",
    );

    const badWeight = mutableEntries();
    badWeight[0] = { ...badWeight[0], weights: "400 450" };
    expect(validateFontCatalogEntries(badWeight).join("\n")).toContain("非法字重: noto-sans-sc");

    const missingLabel = mutableEntries();
    missingLabel[0] = { ...missingLabel[0], labelKey: "" };
    expect(validateFontCatalogEntries(missingLabel)).toContain(
      "缺少标签 key: noto-sans-sc",
    );
  });
});
