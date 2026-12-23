import {
  buildExecutionTemplate,
  type ChannelModelRecord,
  type CustomParamField,
  defaultChannelSchema,
} from "@leosa/shared/channels";
import { describe, expect, it } from "vitest";

import {
  addCustomParamField,
  channelModelDraftOf,
  draftReferenceFormat,
  filterMappingsForDraft,
  mappingFormatConflict,
  moveSchemaField,
  moveSchemaFieldBy,
  removeCustomParamField,
  replaceSchemaForCapability,
  schemaFieldOrderOf,
  toggleCanonicalField,
  updateCustomParamField,
} from "@/features/admin/channels/channels-drafts";

const TS = "2026-12-22T00:00:00.000Z";

const OUTPUT_FORMAT: CustomParamField = {
  key: "outputFormat",
  labelZh: "输出格式",
  labelEn: "Output format",
  type: "segmented",
  options: [
    { value: "png", labelZh: "PNG", labelEn: "PNG" },
    { value: "jpg", labelZh: "JPG", labelEn: "JPG" },
  ],
  default: "png",
};

const ENABLE_CACHE: CustomParamField = {
  key: "enableCache",
  labelZh: "启用缓存",
  labelEn: "Enable cache",
  type: "switch",
  default: false,
};

function channelModelRecord(overrides: Partial<ChannelModelRecord> = {}): ChannelModelRecord {
  return {
    id: "cm_1",
    channelId: "ch_1",
    upstreamModelKey: "flux-pro",
    capability: "image",
    protocol: "openai-image",
    enabled: true,
    paramSchema: defaultChannelSchema("image", "flux-pro"),
    videoModes: null,
    executionConfig: buildExecutionTemplate("openai-image", "image", "flux-pro"),
    createdAt: TS,
    updatedAt: TS,
    ...overrides,
  };
}

describe("渠道模型本地自定义参数草稿", () => {
  it("新增自定义参数时完整定义追加到 customFields 与 fieldOrder 末尾，重复 key 返回原草稿", () => {
    const base = channelModelDraftOf(channelModelRecord());
    expect(schemaFieldOrderOf(base)).toEqual(["resolution", "ratio", "n", "refImages"]);

    const withOutput = addCustomParamField(base, OUTPUT_FORMAT);
    expect(withOutput.paramSchema.customFields).toEqual([OUTPUT_FORMAT]);
    expect(schemaFieldOrderOf(withOutput)).toEqual([
      "resolution",
      "ratio",
      "n",
      "refImages",
      "outputFormat",
    ]);
    expect(base.paramSchema.customFields).toBeUndefined();
    expect(base.paramSchema.fieldOrder).toBeUndefined();

    const withCache = addCustomParamField(withOutput, ENABLE_CACHE);
    expect(withCache.paramSchema.customFields).toEqual([OUTPUT_FORMAT, ENABLE_CACHE]);
    expect(schemaFieldOrderOf(withCache)).toEqual([
      "resolution",
      "ratio",
      "n",
      "refImages",
      "outputFormat",
      "enableCache",
    ]);

    expect(addCustomParamField(withCache, { ...OUTPUT_FORMAT, labelZh: "重复" })).toBe(withCache);
  });

  it("编辑自定义参数保留 customFields 位置，修改 key 时同步替换 fieldOrder 中的位置", () => {
    let draft = addCustomParamField(
      addCustomParamField(channelModelDraftOf(channelModelRecord()), OUTPUT_FORMAT),
      ENABLE_CACHE,
    );

    const renamed = updateCustomParamField(draft, "outputFormat", {
      ...OUTPUT_FORMAT,
      key: "imageFormat",
      labelZh: "图片格式",
    });
    expect(renamed.paramSchema.customFields).toEqual([
      { ...OUTPUT_FORMAT, key: "imageFormat", labelZh: "图片格式" },
      ENABLE_CACHE,
    ]);
    expect(schemaFieldOrderOf(renamed)).toEqual([
      "resolution",
      "ratio",
      "n",
      "refImages",
      "imageFormat",
      "enableCache",
    ]);

    // 改为另一个已存在的自定义字段 key 时拒绝修改
    expect(
      updateCustomParamField(renamed, "imageFormat", { ...OUTPUT_FORMAT, key: "enableCache" }),
    ).toBe(renamed);
    // 原 key 不存在时返回原草稿
    expect(updateCustomParamField(renamed, "missing", OUTPUT_FORMAT)).toBe(renamed);

    // 同 key 编辑类型与默认值，位置不变
    const changed = updateCustomParamField(renamed, "enableCache", {
      ...ENABLE_CACHE,
      default: true,
    });
    expect(changed.paramSchema.customFields).toEqual([
      { ...OUTPUT_FORMAT, key: "imageFormat", labelZh: "图片格式" },
      { ...ENABLE_CACHE, default: true },
    ]);
    expect(schemaFieldOrderOf(changed)).toEqual(schemaFieldOrderOf(renamed));
    draft = changed;
    expect(draft).not.toBe(renamed);
  });

  it("删除自定义参数时从 customFields 与 fieldOrder 移除，最后一个删除后清理 customFields", () => {
    const added = addCustomParamField(
      addCustomParamField(channelModelDraftOf(channelModelRecord()), OUTPUT_FORMAT),
      ENABLE_CACHE,
    );

    const removedFirst = removeCustomParamField(added, "outputFormat");
    expect(removedFirst.paramSchema.customFields).toEqual([ENABLE_CACHE]);
    expect(schemaFieldOrderOf(removedFirst)).toEqual([
      "resolution",
      "ratio",
      "n",
      "refImages",
      "enableCache",
    ]);

    const removedAll = removeCustomParamField(removedFirst, "enableCache");
    expect(removedAll.paramSchema.customFields).toBeUndefined();
    expect(schemaFieldOrderOf(removedAll)).toEqual(["resolution", "ratio", "n", "refImages"]);
    expect(removedAll.paramSchema.fieldOrder).toEqual([
      "resolution",
      "ratio",
      "n",
      "refImages",
    ]);
  });

  it("切换能力时重建内置字段与顺序，同时保留本地自定义字段定义及其相对顺序", () => {
    const previous = addCustomParamField(
      addCustomParamField(channelModelDraftOf(channelModelRecord()), OUTPUT_FORMAT),
      ENABLE_CACHE,
    );
    // 把 enableCache 移到内置字段前面，验证自定义字段相对顺序按生效顺序保留
    const reordered = moveSchemaField(previous, "enableCache", 0);
    const next = replaceSchemaForCapability(
      reordered.paramSchema,
      "image",
      "video",
      "seedance-2.0",
    );
    expect(next.fields.map((field) => field.key)).toEqual([
      "ratio",
      "resolution",
      "seconds",
      "generateAudio",
    ]);
    expect(next.customFields).toEqual([OUTPUT_FORMAT, ENABLE_CACHE]);
    expect(next.fieldOrder).toEqual([
      "ratio",
      "resolution",
      "seconds",
      "generateAudio",
      "enableCache",
      "outputFormat",
    ]);

    const plain = defaultChannelSchema("image", "flux-pro");
    const converted = replaceSchemaForCapability(plain, "image", "text", "gpt-4o-mini");
    expect(converted).toEqual(defaultChannelSchema("text", "gpt-4o-mini"));
    expect(converted.customFields).toBeUndefined();
  });

  it("内置字段启停与排序维护 fieldOrder，越界移动或顺序不变时返回原草稿", () => {
    const base = channelModelDraftOf(channelModelRecord());
    expect(schemaFieldOrderOf(base)).toEqual(["resolution", "ratio", "n", "refImages"]);

    const withQuality = toggleCanonicalField(base, "quality", true);
    expect(schemaFieldOrderOf(withQuality)).toEqual([
      "resolution",
      "ratio",
      "n",
      "refImages",
      "quality",
    ]);
    expect(withQuality.paramSchema.fields.map((field) => field.key)).toEqual([
      "quality",
      "resolution",
      "ratio",
      "n",
      "refImages",
    ]);
    expect(base.paramSchema.fieldOrder).toBeUndefined();
    expect(toggleCanonicalField(withQuality, "quality", true)).toBe(withQuality);

    const withCustom = addCustomParamField(withQuality, OUTPUT_FORMAT);
    expect(schemaFieldOrderOf(withCustom)).toEqual([
      "resolution",
      "ratio",
      "n",
      "refImages",
      "quality",
      "outputFormat",
    ]);
    const moved = moveSchemaField(withCustom, "outputFormat", 1);
    expect(schemaFieldOrderOf(moved)).toEqual([
      "resolution",
      "outputFormat",
      "ratio",
      "n",
      "refImages",
      "quality",
    ]);
    expect(moved.paramSchema.fields.map((field) => field.key)).toEqual([
      "quality",
      "resolution",
      "ratio",
      "n",
      "refImages",
    ]);
    expect(moved.paramSchema.customFields).toEqual([OUTPUT_FORMAT]);

    expect(schemaFieldOrderOf(moveSchemaField(moved, "outputFormat", 1))).toEqual(
      schemaFieldOrderOf(moved),
    );
    expect(moveSchemaField(moved, "outputFormat", 1)).toBe(moved);
    expect(moveSchemaFieldBy(moved, "quality", 1)).toBe(moved);
    expect(schemaFieldOrderOf(moveSchemaFieldBy(moved, "outputFormat", -1))).toEqual([
      "outputFormat",
      "resolution",
      "ratio",
      "n",
      "refImages",
      "quality",
    ]);
    expect(schemaFieldOrderOf(moveSchemaField(moved, "resolution", 99))).toEqual([
      "outputFormat",
      "ratio",
      "n",
      "refImages",
      "quality",
      "resolution",
    ]);
    expect(moveSchemaField(moved, "missing", 0)).toBe(moved);

    const removed = toggleCanonicalField(moved, "ratio", false);
    expect(schemaFieldOrderOf(removed)).toEqual([
      "resolution",
      "outputFormat",
      "n",
      "refImages",
      "quality",
    ]);
  });

  it("复制执行配置时只保留内置规范字段映射，丢弃自定义与未知来源", () => {
    const base = buildExecutionTemplate("openai-image", "image", "flux-pro");
    const draft = channelModelDraftOf(
      channelModelRecord({
        paramSchema: {
          ...defaultChannelSchema("image", "flux-pro"),
          customFields: [OUTPUT_FORMAT],
        },
        executionConfig: {
          ...base,
          mappings: [
            ...base.mappings,
            { source: "outputFormat", target: "output_format", kind: "single" },
            { source: "enableCache", target: "enable_cache", kind: "single" },
          ],
        },
      }),
    );

    const filtered = filterMappingsForDraft(draft);
    expect(filtered.some((mapping) => mapping.source === "outputFormat")).toBe(false);
    expect(filtered.some((mapping) => mapping.source === "enableCache")).toBe(false);
    expect(filtered.some((mapping) => mapping.source === "ratio")).toBe(true);
    expect(filtered.every((mapping) => mapping.source !== "outputFormat")).toBe(true);
  });

  it("引用端点格式取 image.edits 配置与 requestFormats，映射冲突按端点格式双向判定", () => {
    const template = buildExecutionTemplate("openai-image", "image", "flux-pro");
    const multipartConfig = { ...template, requestFormats: { "image.edits": "multipart" as const } };
    const openDraft = channelModelDraftOf(channelModelRecord({ executionConfig: multipartConfig }));
    expect(draftReferenceFormat(openDraft)).toBe("multipart");
    expect(mappingFormatConflict(openDraft)).toEqual({ referenceFormat: "multipart", sources: ["refImages"] });

    // refImages 字段未开放时引用端点格式仍由 image.edits 配置决定
    const schema = defaultChannelSchema("image", "flux-pro");
    const closedDraft = channelModelDraftOf(channelModelRecord({
      executionConfig: multipartConfig,
      paramSchema: { ...schema, fields: schema.fields.filter((field) => field.key !== "refImages") },
    }));
    expect(draftReferenceFormat(closedDraft)).toBe("multipart");
    expect(mappingFormatConflict(closedDraft)).toEqual({ referenceFormat: "multipart", sources: ["refImages"] });

    const fileMappingDraft = channelModelDraftOf(channelModelRecord({
      executionConfig: {
        ...multipartConfig,
        mappings: [{ source: "refImages", kind: "file[]", target: "image[]", singleTarget: "image" }],
      },
    }));
    expect(mappingFormatConflict(fileMappingDraft)).toEqual({ referenceFormat: "multipart", sources: [] });

    const jsonDraft = channelModelDraftOf(channelModelRecord({
      executionConfig: {
        ...template,
        mappings: [{ source: "refImages", kind: "file[]", target: "image[]", singleTarget: "image" }],
      },
    }));
    expect(draftReferenceFormat(jsonDraft)).toBe("json");
    expect(mappingFormatConflict(jsonDraft)).toEqual({ referenceFormat: "json", sources: ["refImages"] });

    const malformedBranchDraft = channelModelDraftOf(channelModelRecord({
      executionConfig: {
        ...multipartConfig,
        mappings: [{
          source: "refImages",
          kind: "byVideoMode",
          target: "",
          byVideoMode: { broken: null },
        } as never],
      },
    }));
    expect(() => mappingFormatConflict(malformedBranchDraft)).not.toThrow();
    expect(mappingFormatConflict(malformedBranchDraft)).toEqual({ referenceFormat: "multipart", sources: ["refImages"] });
  });
});
