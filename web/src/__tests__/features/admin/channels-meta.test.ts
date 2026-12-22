import "@/lib/i18n/config";

import i18n from "i18next";
import { describe, expect, it } from "vitest";

import { schemaOptionLabel } from "@/features/admin/channels/channels-meta";

describe("schemaOptionLabel", () => {
  it("仅图片 ratio 的 auto 本地化为自动，其余字段与能力原样显示", () => {
    expect(schemaOptionLabel(i18n.t, "image", "ratio", "auto")).toBe("自动");
    expect(schemaOptionLabel(i18n.t, "image", "ratio", "16:9")).toBe("16:9");
    expect(schemaOptionLabel(i18n.t, "image", "quality", "auto")).toBe("auto");
    expect(schemaOptionLabel(i18n.t, "video", "ratio", "auto")).toBe("auto");
    expect(schemaOptionLabel(i18n.t, "text", "ratio", "auto")).toBe("auto");
    expect(schemaOptionLabel(i18n.getFixedT("en"), "image", "ratio", "auto")).toBe("Auto");
  });
});
