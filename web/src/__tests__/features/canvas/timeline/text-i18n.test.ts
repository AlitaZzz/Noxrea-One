import { describe, expect, it } from "vitest";

import {
  TIMELINE_TEXT_FONT_FAMILIES,
  TIMELINE_TEXT_FONT_GROUP_LABEL_KEYS,
} from "@/features/canvas/timeline/text/font-catalog";
import enUS from "@/lib/i18n/en-US.json";
import zhCN from "@/lib/i18n/zh-CN.json";

function flatten(value: unknown, prefix = ""): Map<string, string> {
  const result = new Map<string, string>();
  if (typeof value !== "object" || value === null) return result;
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof child === "string") result.set(path, child);
    else for (const [nested, text] of flatten(child, path)) result.set(nested, text);
  }
  return result;
}

const zh = flatten(zhCN);
const en = flatten(enUS);

describe("时间线文本 i18n", () => {
  it("中英文案 key 集合完全一致", () => {
    expect([...zh.keys()].sort()).toEqual([...en.keys()].sort());
  });

  it("字体标签覆盖完整 40 个目录字体与 9 个分组", () => {
    const fontKeys = [...zh.keys()].filter((key) => key.startsWith("timeline.text.font."));
    expect(fontKeys).toHaveLength(40);
    expect(new Set(TIMELINE_TEXT_FONT_FAMILIES.map((font) => font.labelKey)).size).toBe(40);
    for (const font of TIMELINE_TEXT_FONT_FAMILIES) {
      expect(zh.get(font.labelKey), `zh-CN:${font.labelKey}`).toBeTruthy();
      expect(en.get(font.labelKey), `en-US:${font.labelKey}`).toBeTruthy();
      expect(zh.get(font.labelKey)).not.toBe(font.id);
    }
    expect(zh.get("timeline.text.font.notoSansSc")).toBe("思源黑体");
    expect(zh.get("timeline.text.font.smileySans")).toBe("得意黑");
    expect(en.get("timeline.text.font.notoSansSc")).toBe("Noto Sans SC");
    expect(zh.get("timeline.text.fontGroup.chineseSans")).toBe("中文黑体");
    expect(en.get("timeline.text.fontGroup.chineseSans")).toBe("Chinese Sans");
  });

  it("文本页、轨道与检查器新增 key 均存在且非空", () => {
    const required = [
      "timeline.text.defaultContent",
      "timeline.text.mixed",
      "timeline.text.content",
      "timeline.text.fontFamily",
      "timeline.text.fontSize",
      "timeline.text.fontWeight",
      "timeline.text.italic",
      "timeline.text.color",
      "timeline.text.alignLabel",
      "timeline.text.verticalAlignLabel",
      "timeline.text.lineHeight",
      "timeline.text.letterSpacing",
      "timeline.text.background",
      "timeline.text.backgroundColor",
      "timeline.text.backgroundRadius",
      "timeline.text.backgroundPaddingX",
      "timeline.text.backgroundPaddingY",
      "timeline.text.backgroundOffsetX",
      "timeline.text.backgroundOffsetY",
      "timeline.text.stroke",
      "timeline.text.strokeWidth",
      "timeline.text.shadow",
      "timeline.text.shadowBlur",
      "timeline.text.shadowOffsetX",
      "timeline.text.shadowOffsetY",
      "timeline.text.reset",
      "timeline.text.align.left",
      "timeline.text.align.center",
      "timeline.text.align.right",
      "timeline.text.align.justify",
      "timeline.text.verticalAlign.top",
      "timeline.text.verticalAlign.middle",
      "timeline.text.verticalAlign.bottom",
      "timeline.text.decoration.none",
      "timeline.text.decoration.underline",
      "timeline.text.decoration.lineThrough",
      ...TIMELINE_TEXT_FONT_FAMILIES.map((font) => font.labelKey),
      ...Object.values(TIMELINE_TEXT_FONT_GROUP_LABEL_KEYS),
      "timeline.track.text",
      "timeline.inspector.text",
      "timeline.inspector.textHiddenHint",
      "timeline.inspector.dangerZone",
      "timeline.inspector.deleteTrack",
      "timeline.inspector.deleteTrackTitle",
      "timeline.inspector.deleteTrackContent",
      "timeline.bin.rail.label",
      "timeline.bin.rail.media",
      "timeline.bin.rail.text",
      "timeline.bin.text.add",
      "timeline.preview.textEditor",
      "timeline.textClip.untitled",
    ];
    for (const key of required) {
      for (const [locale, messages] of [["zh-CN", zh], ["en-US", en]] as const) {
        expect(messages.get(key), `${locale}:${key}`).toBeTruthy();
      }
    }
  });
});
