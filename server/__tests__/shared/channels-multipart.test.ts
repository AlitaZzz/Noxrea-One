/**
 * 渠道模型发送端 multipart/form-data 共享契约测试
 * （specs/platform/admin-channels-multipart-request.md 规则 1–3、验收 1–3）。
 */
import { describe, expect, it } from "vitest";

import {
  buildChannelModelPreview,
  buildChannelModelRequestBody,
  buildExecutionTemplate,
  convertReferenceMappingsForFormat,
  defaultChannelSchema,
  defaultReferenceMappingForFormat,
  endpointBodyFormat,
  type ExecutionConfig,
  type ExecutionMapping,
  mappingKindOptionsFor,
  multipartFileSources,
  normalizeExecutionConfig,
  normalizeMapping,
  normalizeRequestFormats,
  referenceEndpointKey,
  referenceMappingConflictSources,
  resolveReferenceEndpoint,
  validateChannelModelFields,
  type ChannelModelRecord,
} from "@leosa/shared/channels";

const BASE_URL = "https://api.example.com/v1/";

function makeConfig(overrides: Partial<ExecutionConfig> = {}): ExecutionConfig {
  const base = buildExecutionTemplate("openai-image", "image", "gpt-image-1");
  return { ...base, ...overrides };
}

function makeModel(overrides: Partial<ChannelModelRecord> = {}): ChannelModelRecord {
  const capability = overrides.capability ?? "image";
  const protocol = overrides.protocol ?? (capability === "video" ? "openai-video" : "openai-image");
  const upstreamModelKey = overrides.upstreamModelKey ?? "gpt-image-1";
  return {
    id: "cm_1",
    channelId: "ch_1",
    upstreamModelKey,
    capability,
    protocol,
    enabled: true,
    paramSchema: defaultChannelSchema(capability, upstreamModelKey),
    videoModes: null,
    executionConfig: buildExecutionTemplate(protocol, capability, upstreamModelKey),
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
    ...overrides,
  };
}

function previewOf(cm: ChannelModelRecord, extra: { baseUrl?: string; constantsText?: string } = {}) {
  return buildChannelModelPreview({
    systemRefDelivery: "signed-url",
    channelId: cm.channelId,
    baseUrl: extra.baseUrl ?? BASE_URL,
    upstreamModelKey: cm.upstreamModelKey,
    capability: cm.capability,
    protocol: cm.protocol,
    paramSchema: cm.paramSchema,
    videoModes: cm.videoModes,
    executionConfig: cm.executionConfig,
    constantsText: extra.constantsText,
  });
}

describe("端点格式标记与归一化（规则 1）", () => {
  it("仅 allowMultipart 端点保留 multipart 覆盖；json 与非法项清理", () => {
    const formats = normalizeRequestFormats(
      {
        "image.edits": "multipart",
        "image.generations": "multipart",
        "video.content": "multipart",
        "text.completions": "multipart",
      },
      "openai-image",
    );
    expect(formats).toEqual({ "image.edits": "multipart", "image.generations": "multipart" });
    expect(
      normalizeRequestFormats({ "image.generations": "json", "image.edits": "xml", bogus: "multipart" }, "openai-image"),
    ).toBeUndefined();
    expect(normalizeRequestFormats({ "video.generations": "multipart" }, "openai-image")).toBeUndefined();
    expect(normalizeRequestFormats({ "video.generations": "multipart" }, "openai-video")).toEqual({
      "video.generations": "multipart",
    });
  });

  it("normalizeExecutionConfig 与 endpointBodyFormat 保留格式并默认 JSON", () => {
    const cfg = normalizeExecutionConfig(
      { ...makeConfig({ requestFormats: { "image.edits": "multipart", "image.generations": "json" } }) },
      "image",
      "openai-image",
      "gpt-image-1",
    );
    expect(cfg.requestFormats).toEqual({ "image.edits": "multipart" });
    expect(endpointBodyFormat(cfg, "image.edits")).toBe("multipart");
    expect(endpointBodyFormat(cfg, "image.generations")).toBe("json");
    expect(endpointBodyFormat(undefined, "image.edits")).toBe("json");
    expect(resolveReferenceEndpoint("image", cfg, true)).toEqual({
      endpointKey: "image.edits",
      format: "multipart",
      referenceFormat: "multipart",
    });
    expect(resolveReferenceEndpoint("image", cfg, false)).toEqual({
      endpointKey: "image.generations",
      format: "json",
      referenceFormat: "multipart",
    });
    expect(resolveReferenceEndpoint("video", makeConfig({ requestFormats: { "video.generations": "multipart" } }))).toEqual({
      endpointKey: "video.generations",
      format: "multipart",
      referenceFormat: "multipart",
    });
  });

  it("保存校验拒绝非法 requestFormats 与 JSON 引用端点上的文件类映射", () => {
    const invalidFormat = makeModel({
      executionConfig: makeConfig({ requestFormats: { "video.generations": "multipart" } as never }),
    });
    expect(validateChannelModelFields(invalidFormat)).toMatchObject({ code: "exec.request_formats_invalid" });

    const fileMapping: ExecutionMapping = {
      source: "refImages",
      kind: "file[]",
      target: "image[]",
      singleTarget: "image",
    };
    const jsonConflict = makeModel({
      executionConfig: makeConfig({ mappings: [fileMapping] }),
    });
    expect(validateChannelModelFields(jsonConflict)).toMatchObject({ code: "exec.mapping_kind_invalid" });

    const multipartOk = makeModel({
      executionConfig: makeConfig({
        requestFormats: { "image.edits": "multipart" },
        mappings: [fileMapping],
      }),
    });
    expect(validateChannelModelFields(multipartOk)).toBeNull();

    const textMapping = makeModel({
      executionConfig: makeConfig({
        requestFormats: { "image.edits": "multipart" },
        mappings: [{ source: "refImages", kind: "array", target: "image_urls" }],
      }),
    });
    expect(validateChannelModelFields(textMapping)).toMatchObject({ code: "exec.mapping_kind_invalid" });

    const removedFileKind = makeModel({
      executionConfig: makeConfig({
        requestFormats: { "image.edits": "multipart" },
        mappings: [{ source: "refImages", kind: "file" as never, target: "image" }],
      }),
    });
    expect(validateChannelModelFields(removedFileKind)).toMatchObject({ code: "exec.mapping_kind_invalid" });
  });
});

describe("文件类映射与校验（规则 2）", () => {
  it("normalizeMapping 仅对 file[] 保留 singleTarget，file-pair 默认 pair", () => {
    expect(normalizeMapping({ source: "refImages", kind: "file[]", target: "image[]", singleTarget: " image " })).toEqual({
      source: "refImages",
      kind: "file[]",
      target: "image[]",
      singleTarget: "image",
    });
    expect(normalizeMapping({ source: "refImages", kind: "file-pair", target: "", singleTarget: "image" }).singleTarget)
      .toBeUndefined();
    expect(normalizeMapping({ source: "refImages", kind: "file-pair", target: "" }).pair).toEqual(["", ""]);
  });

  it("normalizeMapping 容忍非法 byVideoMode 与分支结构", () => {
    const normalized = normalizeMapping({
      source: "refImages",
      kind: "byVideoMode",
      target: "",
      byVideoMode: {
        broken: null,
        bad: "x",
        list: [],
        single: { target: "image[]", kind: "file[]", singleTarget: " image " },
        pair: { target: "", kind: "file-pair" },
      },
    } as unknown as ExecutionMapping);
    expect(normalized.byVideoMode?.single).toMatchObject({ singleTarget: "image" });
    expect(normalized.byVideoMode?.pair?.pair).toEqual(["", ""]);
    expect(normalized.byVideoMode?.broken).toBeNull();
    const notObject = normalizeMapping({
      source: "refImages",
      kind: "byVideoMode",
      target: "",
      byVideoMode: [] as never,
    });
    expect(notObject.kind).toBe("byVideoMode");
    expect(notObject.byVideoMode).toEqual([]);
  });

  it("multipart 引用端点只提供文件类选项，JSON 端点使用收窄后的文本类选项", () => {
    expect(mappingKindOptionsFor("image", "refImages", "field", "json")).toEqual(["array", "array[].image_url", "slot:first"]);
    expect(mappingKindOptionsFor("image", "refImages", "field", "multipart")).toEqual(["file[]"]);
    expect(mappingKindOptionsFor("video", "refImages", "field", "json")).toEqual(["array", "array[].image_url", "slot:first", "pair", "byVideoMode"]);
    expect(mappingKindOptionsFor("video", "refImages", "field", "multipart")).toEqual(["byVideoMode", "file[]", "file-pair"]);
    expect(mappingKindOptionsFor("video", "refVideos", "field", "json")).toEqual(["byVideoMode", "array"]);
    expect(mappingKindOptionsFor("video", "refVideos", "field", "multipart")).toEqual(["byVideoMode", "file[]"]);
    expect(mappingKindOptionsFor("video", "refAudios", "field", "json")).toEqual(["byVideoMode", "array"]);
    expect(mappingKindOptionsFor("video", "refAudios", "field", "multipart")).toEqual(["byVideoMode", "file[]"]);
    expect(mappingKindOptionsFor("image", "prompt", "field", "multipart")).toEqual(["single"]);
  });

  it("拒绝 CR/LF 与超长 Part 名，校验 singleTarget 与 byVideoMode 分支", () => {
    const base = makeConfig({ requestFormats: { "image.edits": "multipart" } });
    const bad = makeModel({
      executionConfig: {
        ...base,
        mappings: [{ source: "refImages", kind: "file[]", target: "image\r\nX-Evil: 1" }],
      },
    });
    expect(validateChannelModelFields(bad)).toMatchObject({ code: "exec.mapping_target_invalid" });

    const badSingle = makeModel({
      executionConfig: {
        ...base,
        mappings: [{ source: "refImages", kind: "file[]", target: "image[]", singleTarget: "a\nb" }],
      },
    });
    expect(validateChannelModelFields(badSingle)).toMatchObject({ code: "exec.mapping_target_invalid" });

    const validSingle = makeModel({
      executionConfig: {
        ...base,
        mappings: [{ source: "refImages", kind: "file[]", target: "image[]", singleTarget: "image" }],
      },
    });
    expect(validateChannelModelFields(validSingle)).toBeNull();

    const videoTemplate = buildExecutionTemplate("openai-video", "video", "sora-2");
    const videoModel = (mapping: ExecutionMapping) => makeModel({
      capability: "video",
      protocol: "openai-video",
      upstreamModelKey: "sora-2",
      videoModes: { supported: ["first_last_frame", "image_to_video"], default: "first_last_frame", limits: {} },
      executionConfig: {
        ...videoTemplate,
        requestFormats: { "video.generations": "multipart" },
        mappings: [mapping],
      },
    });
    expect(validateChannelModelFields(videoModel({
      source: "refImages",
      kind: "file-pair",
      target: "",
      pair: ["first_frame", "last\r\nX: 1"],
    }))).toMatchObject({ code: "exec.mapping_target_invalid" });
    expect(validateChannelModelFields(videoModel({
      source: "refImages",
      kind: "byVideoMode",
      target: "",
      byVideoMode: {
        image_to_video: { target: "image", kind: "file[]", singleTarget: "bad\nname" },
      },
    }))).toMatchObject({ code: "exec.mapping_branch_invalid" });
    expect(validateChannelModelFields(videoModel({
      source: "refImages",
      kind: "byVideoMode",
      target: "",
      byVideoMode: {
        first_last_frame: { target: "", kind: "file-pair", pair: ["first_frame", "last\nframe"] },
      },
    }))).toMatchObject({ code: "exec.mapping_target_invalid" });
    expect(validateChannelModelFields(videoModel({
      source: "refImages",
      kind: "byVideoMode",
      target: "",
      byVideoMode: {
        first_last_frame: { target: "", kind: "file-pair", pair: ["first_frame", "last_frame"] },
      },
    }))).toBeNull();
    expect(validateChannelModelFields(videoModel({
      source: "refImages",
      kind: "byVideoMode",
      target: "",
      byVideoMode: {
        image_to_video: { target: "image_urls", kind: "array" },
      },
    }))).toMatchObject({ code: "exec.mapping_branch_invalid" });
  });

  it("multipartFileSources 仅收集文件类素材源且遵循视频模式分支", () => {
    const config = makeConfig({
      requestFormats: { "image.edits": "multipart" },
      mappings: [
        { source: "refImages", kind: "file[]", target: "image[]", singleTarget: "image" },
      ],
    });
    expect([...multipartFileSources("openai-image", "image", config, true)]).toEqual(["refImages"]);
    expect([...multipartFileSources("openai-image", "image", makeConfig(), true)]).toEqual([]);
    const textOnly = makeConfig({ requestFormats: { "image.edits": "multipart" } });
    expect([...multipartFileSources("openai-image", "image", textOnly, true)]).toEqual([]);
    expect([...multipartFileSources("openai-chat", "image", config, true)]).toEqual([]);
  });
});

describe("multipart Part 计划与预览（规则 3）", () => {
  it("字段顺序、文本编码、单文件字段名与重复文件 Part 与 JSON 行为同源", () => {
    const config = makeConfig({
      requestFormats: { "image.edits": "multipart" },
      mappings: [
        { source: "ratio", kind: "single", target: "size", sizeMode: "ratio", valueMap: { "1:1": "1024x1024" } },
        { source: "n", kind: "single", target: "n" },
        { source: "refImages", kind: "file[]", target: "image[]", singleTarget: "image" },
      ],
      constants: { fixed: "yes", model: "overridden-by-model" },
      endpoints: { "image.edits": "/images/edits" },
    });
    const schema = defaultChannelSchema("image", "gpt-image-1");
    const values = {
      prompt: "a cat",
      size: "1024x1024",
      ratio: "1:1",
      resolution: "1k",
      n: 2,
      refImages: ["https://cdn.example.com/a.png"],
      customText: "hello",
    };
    const built = buildChannelModelRequestBody({
      capability: "image",
      protocol: "openai-image",
      upstreamModelKey: "gpt-image-1",
      paramSchema: schema,
      executionConfig: config,
      values,
      prompt: "a cat",
      constants: config.constants,
      endpointKey: "image.edits",
      hasRefImages: true,
    });
    expect(built.format).toBe("multipart");
    expect(built.parts).toEqual([
      { type: "text", name: "fixed", value: "yes" },
      { type: "text", name: "model", value: "gpt-image-1" },
      { type: "text", name: "prompt", value: "a cat" },
      { type: "text", name: "size", value: "1024x1024" },
      { type: "text", name: "n", value: "2" },
      { type: "file", name: "image", source: "refImages", index: 0 },
    ]);
    expect(built.body).toEqual({});

    const many = buildChannelModelRequestBody({
      capability: "image",
      protocol: "openai-image",
      upstreamModelKey: "gpt-image-1",
      paramSchema: schema,
      executionConfig: config,
      values: { ...values, refImages: ["a", "b"] },
      prompt: "a cat",
      constants: config.constants,
      endpointKey: "image.edits",
      hasRefImages: true,
    });
    expect(many.parts.filter((p) => p.type === "file")).toEqual([
      { type: "file", name: "image[]", source: "refImages", index: 0 },
      { type: "file", name: "image[]", source: "refImages", index: 1 },
    ]);
  });

  it("file-pair 仅输出已填写名称且有对应素材的 Part，并给出不完整警告", () => {
    const config = makeConfig({
      ...buildExecutionTemplate("openai-video", "video", "sora-2"),
      requestFormats: { "video.generations": "multipart" },
      mappings: [
        {
          source: "refImages",
          kind: "file-pair",
          target: "",
          pair: ["first_frame", ""],
        },
      ],
    });
    const built = buildChannelModelRequestBody({
      capability: "video",
      protocol: "openai-video",
      upstreamModelKey: "sora-2",
      paramSchema: defaultChannelSchema("video", "sora-2"),
      executionConfig: config,
      values: { prompt: "p", refImages: ["a", "b"] },
      prompt: "p",
      endpointKey: "video.generations",
    });
    expect(built.parts.filter((p) => p.type === "file")).toEqual([
      { type: "file", name: "first_frame", source: "refImages", index: 0 },
    ]);
    expect(built.warnings.some((w) => w.includes("首尾帧文件字段名未填写完整"))).toBe(true);
  });

  it("byVideoMode 分支的 file-pair 与 file[] 单文件字段名按当前模式输出文件 Part", () => {
    const template = buildExecutionTemplate("openai-video", "video", "sora-2");
    const videoModes = { supported: ["first_last_frame", "image_to_video"], default: "first_last_frame", limits: {} };
    const branchConfig: ExecutionConfig = {
      ...template,
      requestFormats: { "video.generations": "multipart" },
      mappings: [{
        source: "refImages",
        kind: "byVideoMode",
        target: "",
        byVideoMode: {
          first_last_frame: { target: "", kind: "file-pair", pair: ["first_frame", "last_frame"] },
          image_to_video: { target: "image[]", kind: "file[]", singleTarget: "image" },
        },
      }],
    };
    const build = (mode: string, refImages: string[]) => buildChannelModelRequestBody({
      capability: "video",
      protocol: "openai-video",
      upstreamModelKey: "sora-2",
      paramSchema: defaultChannelSchema("video", "sora-2"),
      videoModes,
      executionConfig: branchConfig,
      videoMode: mode,
      values: { prompt: "p", refImages },
      prompt: "p",
      endpointKey: "video.generations",
    });
    expect(build("first_last_frame", ["a", "b"]).parts.filter((p) => p.type === "file")).toEqual([
      { type: "file", name: "first_frame", source: "refImages", index: 0 },
      { type: "file", name: "last_frame", source: "refImages", index: 1 },
    ]);
    expect(build("image_to_video", ["a"]).parts.filter((p) => p.type === "file")).toEqual([
      { type: "file", name: "image", source: "refImages", index: 0 },
    ]);
  });

  it("multipart 下非文件类参考映射被忽略并给出警告，不生成文本 Part", () => {
    const config = makeConfig({
      requestFormats: { "image.edits": "multipart" },
      mappings: [{ source: "refImages", kind: "array", target: "image_urls" }],
    });
    const built = buildChannelModelRequestBody({
      capability: "image",
      protocol: "openai-image",
      upstreamModelKey: "gpt-image-1",
      paramSchema: defaultChannelSchema("image", "gpt-image-1"),
      executionConfig: config,
      values: { prompt: "p", refImages: ["https://cdn.example.com/a.png"] },
      prompt: "p",
      endpointKey: "image.edits",
      hasRefImages: true,
    });
    expect(built.parts.some((part) => part.name === "image_urls")).toBe(false);
    expect(built.parts.some((part) => part.type === "file")).toBe(false);
    expect(built.warnings.some((w) => w.includes("不适用于 multipart"))).toBe(true);
  });

  it("预览输出 format 与 parts，JSON 预览维持既有 body 且 parts 为空", () => {
    const multipartModel = makeModel({
      executionConfig: makeConfig({
        requestFormats: { "image.edits": "multipart" },
        mappings: [{ source: "refImages", kind: "file[]", target: "image" }],
        endpoints: { "image.edits": "/images/edits" },
      }),
    });
    const preview = previewOf(multipartModel);
    expect(preview.format).toBe("multipart");
    expect(preview.url).toBe("https://api.example.com/v1/images/edits");
    expect(preview.parts).toEqual(
      expect.arrayContaining([
        { type: "text", name: "model", value: "gpt-image-1" },
        { type: "file", name: "image", source: "refImages", index: 0 },
      ]),
    );
    expect(preview.refDeliverySummary).toContain("multipart/form-data");

    const jsonPreview = previewOf(makeModel());
    expect(jsonPreview.format).toBe("json");
    expect(jsonPreview.parts).toEqual([]);
    expect(jsonPreview.body).toHaveProperty("model", "gpt-image-1");
  });

  it("文本 Part 原样保留空字符串与对象 JSON，过滤含 CR/LF 的名称；非 allowMultipart 端点回落 JSON", () => {
    const constants = { empty: "", nested: { a: 1 }, "bad\r\nX-Evil": "1" };
    const config = makeConfig({
      requestFormats: { "image.edits": "multipart" },
      mappings: [{ source: "refImages", kind: "file[]", target: "image" }],
      constants,
    });
    const built = buildChannelModelRequestBody({
      capability: "image",
      protocol: "openai-image",
      upstreamModelKey: "gpt-image-1",
      paramSchema: defaultChannelSchema("image", "gpt-image-1"),
      executionConfig: config,
      values: { prompt: "" },
      prompt: "",
      constants,
      endpointKey: "image.edits",
      hasRefImages: true,
    });
    expect(built.parts).toEqual(expect.arrayContaining([
      { type: "text", name: "empty", value: "" },
      { type: "text", name: "nested", value: '{"a":1}' },
      { type: "text", name: "prompt", value: "" },
    ]));
    expect(built.parts.some((part) => /[\r\n]/.test(part.name))).toBe(false);

    const notAllowed = buildChannelModelRequestBody({
      capability: "image",
      protocol: "openai-image",
      upstreamModelKey: "gpt-image-1",
      paramSchema: defaultChannelSchema("image", "gpt-image-1"),
      executionConfig: makeConfig({ requestFormats: { "image.poll": "multipart" } as never }),
      values: {},
      prompt: "p",
      constants: {},
      endpointKey: "image.poll",
    });
    expect(notAllowed.format).toBe("json");
    expect(notAllowed.parts).toEqual([]);
    expect(notAllowed.body).toMatchObject({ model: "gpt-image-1", prompt: "p" });
  });

  it("文本 Part 按后写覆盖语义替换同名 Part（custom → constants → 权威字段 → 映射）", () => {
    const schema = defaultChannelSchema("image", "gpt-image-1");
    schema.fields.push({
      key: "output_format",
      label: "输出格式",
      labels: { zh: "输出格式", en: "Output format" },
      type: "segmented",
      options: ["png", "jpg"],
      default: "png",
    });
    const config = makeConfig({
      requestFormats: { "image.edits": "multipart" },
      constants: { output_format: "jpg", fixed: "const", model: "ignored" },
      mappings: [
        { source: "quality", kind: "single", target: "fixed", valueMap: { auto: "mapped-quality" } },
        { source: "n", kind: "single", target: "model" },
        { source: "n", kind: "array", target: "batch" },
        { source: "ratio", kind: "single", target: "prompt" },
      ],
    });
    const built = buildChannelModelRequestBody({
      capability: "image",
      protocol: "openai-image",
      upstreamModelKey: "gpt-image-1",
      paramSchema: schema,
      executionConfig: config,
      values: { prompt: "a cat", quality: "auto", n: 2, ratio: "1:1", output_format: "png" },
      prompt: "a cat",
      constants: config.constants,
      endpointKey: "image.edits",
      hasRefImages: true,
    });
    expect(built.parts).toEqual([
      { type: "text", name: "output_format", value: "jpg" },
      { type: "text", name: "fixed", value: "mapped-quality" },
      { type: "text", name: "model", value: "2" },
      { type: "text", name: "batch", value: "2" },
      { type: "text", name: "prompt", value: "1:1" },
    ]);
  });

  it("file[] 0 项素材不下发且不警告目标名缺失；file-pair 非法字段名视为未填写", () => {
    const config = makeConfig({
      requestFormats: { "image.edits": "multipart" },
      mappings: [{ source: "refImages", kind: "file[]", target: "", singleTarget: "" }],
    });
    const built = buildChannelModelRequestBody({
      capability: "image",
      protocol: "openai-image",
      upstreamModelKey: "gpt-image-1",
      paramSchema: defaultChannelSchema("image", "gpt-image-1"),
      executionConfig: config,
      values: { prompt: "p" },
      prompt: "p",
      endpointKey: "image.edits",
      hasRefImages: true,
    });
    expect(built.parts.some((part) => part.type === "file")).toBe(false);
    expect(built.warnings.some((warning) => warning.includes("多文件字段名未填写"))).toBe(false);

    const videoTemplate = buildExecutionTemplate("openai-video", "video", "sora-2");
    const pairBuilt = buildChannelModelRequestBody({
      capability: "video",
      protocol: "openai-video",
      upstreamModelKey: "sora-2",
      paramSchema: defaultChannelSchema("video", "sora-2"),
      executionConfig: {
        ...videoTemplate,
        requestFormats: { "video.generations": "multipart" },
        mappings: [{ source: "refImages", kind: "file-pair", target: "", pair: ["first_frame\r\nX-Evil: 1", "last_frame"] }],
      },
      values: { prompt: "p", refImages: ["a", "b"] },
      prompt: "p",
      endpointKey: "video.generations",
    });
    expect(pairBuilt.parts.filter((part) => part.type === "file")).toEqual([
      { type: "file", name: "last_frame", source: "refImages", index: 1 },
    ]);
    expect(pairBuilt.warnings.some((warning) => warning.includes("首尾帧文件字段名未填写完整"))).toBe(true);
  });

  it("引用端点有效格式为 multipart 时，即使暂无文件 Part 预览也显示 multipart 参考素材说明", () => {
    const model = makeModel({
      executionConfig: makeConfig({
        requestFormats: { "image.edits": "multipart" },
        mappings: [{ source: "refImages", kind: "file[]", target: "", singleTarget: "" }],
      }),
    });
    const preview = previewOf(model);
    expect(preview.format).toBe("multipart");
    expect(preview.parts.some((part) => part.type === "file")).toBe(false);
    expect(preview.refDeliverySummary).toContain("multipart/form-data");
  });
});

describe("请求体格式切换的参考素材映射转换（规则 4.1）", () => {
  it("协议默认模板单一来源：JSON 模板与默认参考映射一致，openai-image multipart 默认 file[] / image[] / image", () => {
    const imageTemplate = buildExecutionTemplate("openai-image", "image", "flux-pro");
    expect(imageTemplate.mappings.find((mapping) => mapping.source === "refImages")).toEqual(
      defaultReferenceMappingForFormat("openai-image", "image", "refImages", "json"),
    );
    expect(defaultReferenceMappingForFormat("openai-image", "image", "refImages", "multipart")).toEqual({
      source: "refImages",
      target: "image[]",
      kind: "file[]",
      singleTarget: "image",
    });

    const videoTemplate = buildExecutionTemplate("openai-video", "video", "sora-2");
    for (const source of ["refImages", "refVideos", "refAudios"] as const) {
      expect(videoTemplate.mappings.find((mapping) => mapping.source === source)).toEqual(
        defaultReferenceMappingForFormat("openai-video", "video", source, "json"),
      );
    }
    const videoMultipartImages = defaultReferenceMappingForFormat("openai-video", "video", "refImages", "multipart");
    expect(videoMultipartImages).toMatchObject({
      kind: "byVideoMode",
      byVideoMode: {
        image_to_video: { target: "first_frame", kind: "file[]" },
        first_last_frame: { target: "", kind: "file-pair", pair: ["first_frame", "last_frame"] },
        omni_reference: { target: "image[]", kind: "file[]" },
      },
    });
    expect(
      defaultReferenceMappingForFormat("openai-video", "video", "refVideos", "multipart")?.byVideoMode?.video_extend,
    ).toEqual({ target: "video[]", kind: "file[]" });
    expect(
      defaultReferenceMappingForFormat("openai-video", "video", "refAudios", "multipart")?.byVideoMode?.omni_reference,
    ).toEqual({ target: "audio[]", kind: "file[]" });
  });

  it("默认参考映射可传入视频模式列表过滤并补齐 byVideoMode 分支", () => {
    const mapping = defaultReferenceMappingForFormat(
      "openai-video",
      "video",
      "refImages",
      "multipart",
      ["first_last_frame", "image_to_video", "text_to_video"],
    );
    expect(mapping?.kind).toBe("byVideoMode");
    expect(Object.keys(mapping?.byVideoMode ?? {})).toEqual(["image_to_video", "first_last_frame"]);
    expect(mapping?.byVideoMode?.first_last_frame).toEqual({
      target: "",
      kind: "file-pair",
      pair: ["first_frame", "last_frame"],
    });
  });

  it("referenceMappingConflictSources 检测 JSON / multipart 双向冲突（含 byVideoMode 分支）", () => {
    const jsonMappings: ExecutionMapping[] = [
      { source: "ratio", target: "size", kind: "single" },
      { source: "refImages", target: "image_urls", kind: "array" },
    ];
    expect(referenceMappingConflictSources(jsonMappings, "json")).toEqual([]);
    expect(referenceMappingConflictSources(jsonMappings, "multipart")).toEqual(["refImages"]);

    const mixedVideo: ExecutionMapping[] = [
      {
        source: "refImages",
        target: "",
        kind: "byVideoMode",
        byVideoMode: {
          image_to_video: { target: "first_frame", kind: "file[]" },
          first_last_frame: { target: "frame", kind: "array" },
        },
      },
    ];
    expect(referenceMappingConflictSources(mixedVideo, "json")).toEqual(["refImages"]);
    expect(referenceMappingConflictSources(mixedVideo, "multipart")).toEqual(["refImages"]);
    expect(
      referenceEndpointKey("image", { endpoints: { "image.edits": "/images/edits" } }),
    ).toBe("image.edits");
    expect(referenceEndpointKey("image", { endpoints: {} })).toBe("image.generations");
    expect(referenceEndpointKey("video", { endpoints: {} })).toBe("video.generations");
  });

  it("JSON → multipart 仅重写参考素材映射、清空不适用字段并保持非参考映射与行顺序", () => {
    const beforeRef: ExecutionMapping = {
      source: "refImages",
      target: "image_urls",
      kind: "array",
      pair: ["stale_first", "stale_second"],
      valueMap: { a: "b" },
      sizeMode: "ratio",
      singleTarget: "old_single",
    };
    const ratio: ExecutionMapping = { source: "ratio", target: "size", kind: "single", sizeMode: "ratio" };
    const quality: ExecutionMapping = { source: "quality", target: "quality", kind: "single" };
    const result = convertReferenceMappingsForFormat({
      protocol: "openai-image",
      capability: "image",
      format: "multipart",
      mappings: [ratio, beforeRef, quality],
    });
    expect(result.mappings.map((mapping) => mapping.source)).toEqual(["ratio", "refImages", "quality"]);
    expect(result.mappings[0]).toEqual(ratio);
    expect(result.mappings[2]).toEqual(quality);
    expect(result.mappings[1]).toEqual({
      source: "refImages",
      target: "image[]",
      kind: "file[]",
      singleTarget: "image",
    });
    expect(result.changes).toHaveLength(1);
    expect(result.changes[0]?.source).toBe("refImages");
    expect(result.changes[0]?.before).toEqual(beforeRef);
    expect(result.changes[0]?.after).toEqual(result.mappings[1]);
  });

  it("openai-video JSON → multipart 按开放模式重写 byVideoMode 分支；multipart → JSON 清除 singleTarget / file 结构", () => {
    const videoTemplate = buildExecutionTemplate("openai-video", "video", "sora-2");
    const videoModes = ["image_to_video", "first_last_frame", "omni_reference", "video_edit", "video_extend"];
    const toMultipart = convertReferenceMappingsForFormat({
      protocol: "openai-video",
      capability: "video",
      format: "multipart",
      videoModes,
      mappings: videoTemplate.mappings,
    });
    const multipartImages = toMultipart.mappings.find((mapping) => mapping.source === "refImages");
    expect(multipartImages).toMatchObject({
      kind: "byVideoMode",
      byVideoMode: {
        image_to_video: { target: "first_frame", kind: "file[]" },
        first_last_frame: { target: "", kind: "file-pair", pair: ["first_frame", "last_frame"] },
        omni_reference: { target: "image[]", kind: "file[]" },
        video_edit: { target: "image[]", kind: "file[]" },
      },
    });
    expect(multipartImages?.byVideoMode?.video_to_video).toBeUndefined();
    const multipartVideos = toMultipart.mappings.find((mapping) => mapping.source === "refVideos");
    expect(multipartVideos?.byVideoMode?.video_extend).toEqual({ target: "video[]", kind: "file[]" });
    const multipartAudios = toMultipart.mappings.find((mapping) => mapping.source === "refAudios");
    expect(multipartAudios?.byVideoMode?.omni_reference).toEqual({ target: "audio[]", kind: "file[]" });
    expect(multipartAudios?.byVideoMode?.video_edit).toBeUndefined();
    expect(toMultipart.changes.map((change) => change.source)).toEqual(["refImages", "refVideos", "refAudios"]);

    const fromMultipart = convertReferenceMappingsForFormat({
      protocol: "openai-video",
      capability: "video",
      format: "json",
      videoModes: ["first_last_frame", "omni_reference"],
      mappings: [
        {
          source: "refImages",
          target: "",
          kind: "byVideoMode",
          byVideoMode: {
            first_last_frame: { target: "", kind: "file-pair", pair: ["first", "last"], singleTarget: "stale" },
            omni_reference: { target: "image[]", kind: "file[]", singleTarget: "image" },
          },
        },
        { source: "ratio", target: "size", kind: "single" },
      ],
    });
    const jsonImages = fromMultipart.mappings.find((mapping) => mapping.source === "refImages");
    expect(jsonImages).toEqual(defaultReferenceMappingForFormat("openai-video", "video", "refImages", "json"));
    expect(Object.keys(jsonImages?.byVideoMode ?? {})).toEqual([
      "image_to_video",
      "first_last_frame",
      "omni_reference",
      "video_edit",
      "video_to_video",
    ]);
    expect(JSON.stringify(jsonImages)).not.toContain("singleTarget");
    expect(fromMultipart.mappings[1]).toEqual({ source: "ratio", target: "size", kind: "single" });
  });

  it("multipart → JSON（openai-image）恢复默认 array → image_urls 并移除 singleTarget", () => {
    const result = convertReferenceMappingsForFormat({
      protocol: "openai-image",
      capability: "image",
      format: "json",
      mappings: [
        { source: "ratio", target: "size", kind: "single", sizeMode: "ratio" },
        { source: "refImages", target: "image[]", kind: "file[]", singleTarget: "image", pair: ["stale", "pair"] },
      ],
    });
    expect(result.mappings[1]).toEqual({ source: "refImages", target: "image_urls", kind: "array" });
    expect(result.mappings[0]).toEqual({ source: "ratio", target: "size", kind: "single", sizeMode: "ratio" });
  });

  it("协议没有对应格式默认字段名时目标名 / pair 留空，不沿用旧 JSON 字段", () => {
    const imageFallback = convertReferenceMappingsForFormat({
      protocol: "ark-image",
      capability: "image",
      format: "multipart",
      mappings: [{ source: "refImages", target: "image", kind: "array" }],
    });
    expect(imageFallback.mappings[0]).toEqual({ source: "refImages", target: "", kind: "file[]" });

    const videoFallback = convertReferenceMappingsForFormat({
      protocol: "ark-video",
      capability: "video",
      format: "multipart",
      videoModes: ["image_to_video", "first_last_frame"],
      mappings: [
        {
          source: "refImages",
          target: "",
          kind: "byVideoMode",
          byVideoMode: {
            image_to_video: { target: "image_url", kind: "slot:first" },
            first_last_frame: { target: "", kind: "pair", pair: ["first_frame_image", "last_frame_image"] },
          },
        },
      ],
    });
    expect(videoFallback.mappings[0]).toEqual({
      source: "refImages",
      target: "",
      kind: "byVideoMode",
      byVideoMode: {
        image_to_video: { target: "", kind: "file[]" },
        first_last_frame: { target: "", kind: "file-pair", pair: ["", ""] },
      },
    });
  });
});
