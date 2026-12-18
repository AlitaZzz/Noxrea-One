/**
 * 令牌展开与替换回归测试（specs/canvas/prompt-template-catalog.md 规则 5）：
 * - expandPresetTokens 每次直连最新目录，按 ID 展开，与 placements / outputType 无关；
 * - 未知 ID 或空正文拒绝提交；
 * - replacePresetToken 保留原有替换与插入行为。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { apiMock } = vi.hoisted(() => ({ apiMock: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: apiMock }));

import {
  expandPresetTokens,
  type PromptPreset,
  type PromptTemplateCatalog,
  replacePresetToken,
} from "@/features/canvas/shared/prompt-presets";

function preset(overrides: Partial<PromptPreset> & Pick<PromptPreset, "id">): PromptPreset {
  return {
    outputType: "image",
    group: "g",
    label: { zh: overrides.id, en: overrides.id },
    description: { zh: "", en: "" },
    order: 1,
    template: `body-${overrides.id}`,
    iconKey: "wand",
    placements: ["image-preset-menu"],
    ...overrides,
  };
}

const CATALOG: PromptTemplateCatalog = {
  groups: [{ id: "g", label: { zh: "分组", en: "Group" }, column: 1, order: 1 }],
  entries: [
    preset({ id: "unplaced", template: "UNPLACED {{view}}", placements: [] }),
    preset({ id: "txt", outputType: "text", template: "TEXT BODY", placements: [] }),
    preset({ id: "literal", template: "$& $1 $$ $` literal" }),
    preset({ id: "empty", template: "   \n  " }),
  ],
};

beforeEach(() => {
  apiMock.mockReset().mockResolvedValue(CATALOG);
});

describe("expandPresetTokens", () => {
  it("没有令牌时原样返回且不请求目录", async () => {
    const text = "普通提示词 @[preset] @[image:1]";
    await expect(expandPresetTokens(text)).resolves.toBe(text);
    expect(apiMock).not.toHaveBeenCalled();
  });

  it("按 ID 展开未投放与跨产物模板，保留字面替换串，且每次调用重新拉取目录", async () => {
    await expect(
      expandPresetTokens("A @[preset:unplaced] B @[preset:txt] C @[preset:unplaced]"),
    ).resolves.toBe("A UNPLACED {{view}} B TEXT BODY C UNPLACED {{view}}");
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect(apiMock).toHaveBeenCalledWith("/api/canvas/prompt-templates");

    await expect(expandPresetTokens("@[preset:literal]")).resolves.toBe(
      "$& $1 $$ $` literal",
    );
    expect(apiMock).toHaveBeenCalledTimes(2);
  });

  it("未知模板拒绝提交，不把令牌发给模型", async () => {
    await expect(expandPresetTokens("前缀 @[preset:missing] 后缀")).rejects.toThrow(
      'Preset "missing" is unavailable or disabled',
    );
    expect(apiMock).toHaveBeenCalledTimes(1);
  });

  it("模板正文为空时拒绝提交", async () => {
    await expect(expandPresetTokens("@[preset:empty]")).rejects.toThrow(
      'Preset "empty" has an empty template',
    );
  });
});

describe("replacePresetToken", () => {
  it("空文本直接写入令牌，非空文本追加到末尾", () => {
    expect(replacePresetToken("", "sample")).toBe("@[preset:sample]");
    expect(replacePresetToken("已有提示词", "sample")).toBe("已有提示词\n@[preset:sample]");
  });

  it("已有令牌时原位替换第一个并删除其余", () => {
    expect(replacePresetToken("前 @[preset:a] 中 @[preset:b] 后", "sample")).toBe(
      "前 @[preset:sample] 中  后",
    );
    expect(replacePresetToken("@[preset:a]@[preset:b]", "sample")).toBe("@[preset:sample]");
  });
});
