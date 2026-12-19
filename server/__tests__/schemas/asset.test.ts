/**
 * 资产请求校验与共享上限契约：前后端共用的名称 / 文件夹名 / 标签 / 提示词上限。
 */
import {
  ASSET_FOLDER_NAME_MAX_LENGTH,
  ASSET_MAX_TAGS,
  ASSET_NAME_MAX_LENGTH,
  ASSET_PROMPT_MAX_LENGTH,
  ASSET_TAG_MAX_LENGTH,
} from "@leosa/shared/asset";
import { describe, expect, it } from "vitest";

import {
  assetCreateSchema,
  assetUpdateSchema,
  folderCreateSchema,
  folderUpdateSchema,
} from "@server/schemas/asset";

describe("文件夹名校验", () => {
  it("允许上限长度，拒绝超出上限", () => {
    const maxName = "a".repeat(ASSET_FOLDER_NAME_MAX_LENGTH);
    const tooLong = "a".repeat(ASSET_FOLDER_NAME_MAX_LENGTH + 1);
    expect(folderCreateSchema.safeParse({ name: maxName }).success).toBe(true);
    expect(folderCreateSchema.safeParse({ name: tooLong }).success).toBe(false);
    expect(folderUpdateSchema.safeParse({ name: maxName }).success).toBe(true);
    expect(folderUpdateSchema.safeParse({ name: tooLong }).success).toBe(false);
  });
});

describe("素材字段校验", () => {
  it("名称上限与服务端一致", () => {
    const maxName = "a".repeat(ASSET_NAME_MAX_LENGTH);
    const tooLong = "a".repeat(ASSET_NAME_MAX_LENGTH + 1);
    expect(assetCreateSchema.safeParse({ name: maxName }).success).toBe(true);
    expect(assetCreateSchema.safeParse({ name: tooLong }).success).toBe(false);
    expect(assetUpdateSchema.safeParse({ name: maxName }).success).toBe(true);
    expect(assetUpdateSchema.safeParse({ name: tooLong }).success).toBe(false);
  });

  it("标签单个长度与数量按共享上限校验", () => {
    const maxTag = "t".repeat(ASSET_TAG_MAX_LENGTH);
    const tooLongTag = "t".repeat(ASSET_TAG_MAX_LENGTH + 1);
    const maxTags = Array.from({ length: ASSET_MAX_TAGS }, (_, i) => `tag${i}`);
    expect(assetCreateSchema.safeParse({ name: "n", tags: maxTags }).success).toBe(true);
    expect(assetCreateSchema.safeParse({ name: "n", tags: [...maxTags, "extra"] }).success).toBe(false);
    expect(assetCreateSchema.safeParse({ name: "n", tags: [maxTag] }).success).toBe(true);
    expect(assetCreateSchema.safeParse({ name: "n", tags: [tooLongTag] }).success).toBe(false);
    expect(assetUpdateSchema.safeParse({ tags: maxTags }).success).toBe(true);
    expect(assetUpdateSchema.safeParse({ tags: [...maxTags, "extra"] }).success).toBe(false);
  });

  it("提示词上限与服务端一致", () => {
    const maxPrompt = "p".repeat(ASSET_PROMPT_MAX_LENGTH);
    const tooLongPrompt = "p".repeat(ASSET_PROMPT_MAX_LENGTH + 1);
    expect(assetCreateSchema.safeParse({ name: "n", prompt: maxPrompt }).success).toBe(true);
    expect(assetCreateSchema.safeParse({ name: "n", prompt: tooLongPrompt }).success).toBe(false);
    expect(assetUpdateSchema.safeParse({ prompt: maxPrompt }).success).toBe(true);
    expect(assetUpdateSchema.safeParse({ prompt: tooLongPrompt }).success).toBe(false);
  });
});

describe("素材创建必填与类型白名单", () => {
  it("name 必填且去除首尾空白后非空", () => {
    expect(assetCreateSchema.safeParse({}).success).toBe(false);
    expect(assetCreateSchema.safeParse({ name: "   " }).success).toBe(false);
    expect(assetCreateSchema.safeParse({ name: "  a  " })).toMatchObject({
      success: true,
      data: { name: "a" },
    });
  });

  it("type 只接受共享词表枚举", () => {
    expect(assetCreateSchema.safeParse({ name: "n", type: "character" }).success).toBe(true);
    expect(assetCreateSchema.safeParse({ name: "n", type: "text" }).success).toBe(false);
    expect(assetUpdateSchema.safeParse({ type: "unknown" }).success).toBe(false);
  });
});
