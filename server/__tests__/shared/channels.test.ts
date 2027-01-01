/**
 * shared/channels 纯函数契约测试（specs/platform/admin-channels-models.md 验收标准 8）：
 * 协议目录与模板、规范化、预设与默认 schema、视频模式、能力交集、映射覆盖、请求预览与校验。
 */
import { describe, expect, it } from "vitest";

import {
  CANONICAL_FIELDS,
  PROTOCOL_CATALOG,
  SCHEMA_PRESETS,
  VIDEO_MODES,
  appendContentItems,
  buildChannelModelPreview,
  buildExecutionTemplate,
  channelCapabilityOf,
  contentRoleTokensFor,
  coverageForChannelModel,
  defaultChannelSchema,
  defaultProtocolForCapability,
  defaultRefDelivery,
  defaultTextCapabilities,
  defaultVideoBranchKind,
  defaultVideoModes,
  executionTemplateLabel,
  inferCapabilityFromModelKey,
  intersectCapabilitySchema,
  intersectTextCapabilities,
  intersectVideoModes,
  buildTextRequestBody,
  minTextInputBudget,
  resolveTextThinkingLevel,
  textInputBudget,
  textReservedKeys,
  TEXT_THINKING_PRESETS,
  mappingCoverage,
  mappingKindOptionsFor,
  normalizeExecutionConfig,
  normalizeMapping,
  normalizeProtocolId,
  normalizeRatioKey,
  normalizeRefDelivery,
  normalizeTags,
  normalizeTextCapabilities,
  normalizeVideoModes,
  optionCapabilityReport,
  optionDescriptionOf,
  optionTagsOf,
  optionTiers,
  optionValueForSchema,
  parseChannelHeadersText,
  pixelTableModelRatios,
  pixelTableResolutions,
  protocolEndpointDefaults,
  pruneExecutionConfigForSchema,
  prunePixelTableForSchema,
  protocolReferenceLayout,
  refDeliveryKindsFor,
  resolveChannelModelEndpoint,
  schemaCanonicalFields,
  schemaFieldByKey,
  schemaFromPreset,
  schemaOptionSuggestions,
  schemaFieldSeed,
  sortSchemaOptionValues,
  suggestPixelDimensions,
  suggestPublicModelCodeFromName,
  textCapabilitiesSatisfyInput,
  validateChannelFields,
  validateChannelModelFields,
  validatePublicModelCode,
  validatePublicModelFields,
  validatePublicModelFieldsWithLocation,
  validateVideoModesInput,
  videoModeLabel,
  videoModeMaxImages,
  videoModeRoles,
  videoModeSources,
  type ChannelModelRecord,
  type ChannelRecord,
  type ExecutionConfig,
  type ExecutionMapping,
  type ExecutionRouteRecord,
  type ModelOptionRecord,
  type ParamSchema,
  type VideoModes,
} from "@leosa/shared/channels";

// ── 测试夹具 ──

function makeChannel(overrides: Partial<ChannelRecord> = {}): ChannelRecord {
  return {
    id: "ch_1",
    name: "渠道一",
    baseUrl: "https://api.example.com/v1",
    apiKeyMask: "sk-1****7890",
    hasApiKey: true,
    enabled: true,
    proxyUrl: "",
    headers: [],
    catalog: [],
    catalogSyncedAt: null,
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
    ...overrides,
  };
}

function makeChannelModel(overrides: Partial<ChannelModelRecord> & { channelId?: string } = {}): ChannelModelRecord {
  const capability = overrides.capability ?? "image";
  const upstreamModelKey = overrides.upstreamModelKey ?? "gpt-image-1";
  const protocol = overrides.protocol ?? normalizeProtocolId(null, capability);
  return {
    id: "cm_1",
    channelId: overrides.channelId ?? "ch_1",
    upstreamModelKey,
    capability,
    protocol,
    enabled: true,
    paramSchema: defaultChannelSchema(capability, upstreamModelKey),
    videoModes: capability === "video" ? defaultVideoModes() : null,
    textCapabilities: capability === "text" ? defaultTextCapabilities() : null,
    executionConfig: buildExecutionTemplate(protocol, capability, upstreamModelKey),
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
    ...overrides,
  };
}

function makeRoute(overrides: Partial<ExecutionRouteRecord> = {}): ExecutionRouteRecord {
  return { id: "rt_1", channelModelId: "cm_1", priority: 2, weight: 100, enabled: true, ...overrides };
}

function makeOption(overrides: Partial<ModelOptionRecord> = {}): ModelOptionRecord {
  return {
    id: "opt_1",
    name: "默认",
    description: "",
    tags: [],
    sortOrder: 1,
    enabled: true,
    routes: [makeRoute()],
    ...overrides,
  };
}

function makeImageSchema(ratioOptions: (string | number)[], resolutionOptions: (string | number)[] = ["1k"]): ParamSchema {
  return schemaFromPreset("image_standard", {
    ratio: { options: ratioOptions, default: ratioOptions[0] },
    resolution: { options: resolutionOptions, default: resolutionOptions[0] },
  });
}

// ── 协议目录与模板 ──

describe("PROTOCOL_CATALOG 与协议辅助函数", () => {
  it("目录包含 5 个内置协议，各自能力、状态、执行形态与素材布局与规则 3 一致", () => {
    expect(PROTOCOL_CATALOG.map((p) => p.id)).toEqual(["openai-image", "openai-video", "openai-chat", "ark-image", "ark-video"]);
    const byId = Object.fromEntries(PROTOCOL_CATALOG.map((p) => [p.id, p]));
    expect(byId["openai-image"]).toMatchObject({ capability: "image", status: "live", execution: "auto", referenceLayout: "field" });
    expect(byId["openai-video"]).toMatchObject({ capability: "video", status: "live", execution: "auto", referenceLayout: "field" });
    expect(byId["openai-chat"]).toMatchObject({ capability: "text", status: "live", execution: "sync", referenceLayout: "field" });
    expect(byId["ark-image"]).toMatchObject({ capability: "image", status: "planned", execution: "sync", referenceLayout: "field" });
    expect(byId["ark-video"]).toMatchObject({ capability: "video", status: "planned", execution: "async", referenceLayout: "content" });
  });

  it("normalizeProtocolId：缺失、未知或能力不匹配时回落该能力的默认已接入协议", () => {
    expect(normalizeProtocolId(null, "image")).toBe("openai-image");
    expect(normalizeProtocolId("unknown", "video")).toBe("openai-video");
    expect(normalizeProtocolId("openai-image", "video")).toBe("openai-video");
    expect(normalizeProtocolId(null, "text")).toBe("openai-chat");
    expect(normalizeProtocolId(undefined)).toBe("openai-image");
    // 规划中协议是合法的已声明协议，不回落
    expect(normalizeProtocolId("ark-video", "video")).toBe("ark-video");
    expect(normalizeProtocolId("ark-image", "image")).toBe("ark-image");
    expect(defaultProtocolForCapability("image")).toBe("openai-image");
  });

  it("protocolEndpointDefaults 只取 fill=true 的端点；protocolReferenceLayout 返回引用布局", () => {
    expect(protocolEndpointDefaults("openai-image")).toEqual({
      "image.generations": "/images/generations",
      "image.edits": "/images/edits",
    });
    expect(protocolEndpointDefaults("openai-video")).toEqual({ "video.generations": "/videos/generations" });
    expect(protocolEndpointDefaults("openai-chat")).toEqual({ "text.completions": "/chat/completions" });
    expect(protocolEndpointDefaults("ark-video")).toEqual({
      "video.generations": "/contents/generations/tasks",
      "video.poll": "/contents/generations/tasks/{task_id}",
    });
    expect(protocolEndpointDefaults("ark-image")).toEqual({ "image.generations": "/images/generations" });
    expect(protocolReferenceLayout("ark-video")).toBe("content");
    expect(protocolReferenceLayout("openai-video")).toBe("field");
    expect(protocolReferenceLayout("missing")).toBe("field");
  });

  it("buildExecutionTemplate：openai-image 按上游模型区分像素尺寸与比例模式", () => {
    const gpt = buildExecutionTemplate("openai-image", "image", "gpt-image-1");
    expect(gpt.version).toBe(1);
    expect(gpt.endpoints).toEqual({ "image.generations": "/images/generations", "image.edits": "/images/edits" });
    expect(gpt.constants).toEqual({});
    expect(gpt.refDelivery).toEqual(defaultRefDelivery());
    expect(gpt.mappings).toEqual([
      { source: "ratio", target: "size", kind: "single", sizeMode: "pixels", sizeTable: {} },
      { source: "resolution", target: "resolution", kind: "single" },
      { source: "quality", target: "quality", kind: "single" },
      { source: "n", target: "n", kind: "single" },
      { source: "refImages", target: "image_urls", kind: "array" },
    ]);
    const generic = buildExecutionTemplate("openai-image", "image", "seedream-4");
    expect(generic.mappings[0]).toEqual({ source: "ratio", target: "size", kind: "single", sizeMode: "ratio" });
    expect(generic.mappings[1]).toEqual({ source: "resolution", target: "resolution", kind: "single" });
  });

  it("buildExecutionTemplate：ark-image / ark-video / openai-chat 模板", () => {
    const arkImage = buildExecutionTemplate("ark-image", "image", "doubao-seedream");
    expect(arkImage.endpoints).toEqual({ "image.generations": "/images/generations" });
    expect(arkImage.mappings.map((m) => [m.source, m.target, m.kind])).toEqual([
      ["ratio", "size", "single"],
      ["resolution", "", "single"],
      ["quality", "", "single"],
      ["n", "", "single"],
      ["refImages", "image", "array"],
    ]);
    expect(arkImage.mappings[0]).toMatchObject({ sizeMode: "pixels", sizeTable: {} });

    const arkVideo = buildExecutionTemplate("ark-video", "video", "doubao-seedance");
    expect(arkVideo.endpoints).toEqual({
      "video.generations": "/contents/generations/tasks",
      "video.poll": "/contents/generations/tasks/{task_id}",
    });
    expect(arkVideo.mappings.find((m) => m.source === "generateAudio")).toEqual({
      source: "generateAudio",
      target: "generate_audio",
      kind: "single",
      omitFalse: true,
    });
    expect(arkVideo.mappings.find((m) => m.source === "videoMode")).toEqual({ source: "videoMode", target: "", kind: "single" });
    for (const [source, target] of [["refImages", "image_url"], ["refVideos", "video_url"], ["refAudios", "audio_url"]] as const) {
      expect(arkVideo.mappings.find((m) => m.source === source)).toEqual({ source, target, kind: "content[]" });
    }

    const chat = buildExecutionTemplate("openai-chat", "text", "gpt-4o");
    expect(chat.endpoints).toEqual({ "text.completions": "/chat/completions" });
    expect(chat.mappings).toEqual([]);
  });

  it("buildExecutionTemplate：openai-video 模式分派模板与默认分支结构", () => {
    const tpl = buildExecutionTemplate("openai-video", "video", "sora-2");
    const bySource = Object.fromEntries(tpl.mappings.map((m) => [m.source, m]));
    expect(bySource.ratio).toEqual({ source: "ratio", target: "size", kind: "single", sizeMode: "ratio" });
    expect(bySource.videoMode).toMatchObject({ target: "mode", valueMap: { first_last_frame: "first_last" } });
    expect(bySource.refImages?.kind).toBe("byVideoMode");
    expect(bySource.refImages?.byVideoMode).toEqual({
      image_to_video: { target: "first_frame_image", kind: "slot:first" },
      first_last_frame: { target: "", kind: "pair", pair: ["first_frame_image", "last_frame_image"] },
      omni_reference: { target: "image_urls", kind: "array" },
      video_edit: { target: "image_urls", kind: "array" },
      video_to_video: { target: "image_urls", kind: "array" },
    });
    expect(bySource.refVideos?.byVideoMode).toEqual({
      omni_reference: { target: "video_urls", kind: "array" },
      video_extend: { target: "video_urls", kind: "array" },
      video_edit: { target: "video_urls", kind: "array" },
      video_to_video: { target: "video_urls", kind: "array" },
    });
    expect(bySource.refAudios?.byVideoMode).toEqual({ omni_reference: { target: "audio_urls", kind: "array" } });
    expect(defaultVideoBranchKind("image_to_video", "refImages")).toBe("slot:first");
    expect(defaultVideoBranchKind("first_last_frame", "refImages")).toBe("pair");
    expect(defaultVideoBranchKind("omni_reference", "refImages")).toBe("array");
    expect(defaultVideoBranchKind("omni_reference", "refVideos")).toBe("array");
    expect(defaultVideoBranchKind("video_extend", "refVideos")).toBe("array");
    expect(defaultVideoBranchKind("omni_reference", "refAudios")).toBe("array");
  });

  it("normalizeMapping / normalizeExecutionConfig：补齐缺省结构并合并端点", () => {
    const normalized = normalizeMapping({ source: "ratio", target: "size", kind: "single" });
    expect(normalized.sizeMode).toBe("ratio");
    expect(normalizeMapping({ source: "ratio", target: "size", kind: "single", sizeMode: "pixels", sizeTable: [] as never }).sizeTable).toEqual({});
    const badMap = normalizeMapping({ source: "quality", target: "q", kind: "single", valueMap: ["x"] as never });
    expect(badMap.valueMap).toBeUndefined();

    const merged = normalizeExecutionConfig(
      { version: 1, endpoints: { "image.poll": "/poll/{task_id}" }, constants: { seed: 1 }, refDelivery: { image: "base64", video: "inherit", audio: "inherit" } },
      "image",
      "openai-image",
      "m",
    );
    expect(merged.endpoints).toEqual({
      "image.generations": "/images/generations",
      "image.edits": "/images/edits",
      "image.poll": "/poll/{task_id}",
    });
    expect(merged.constants).toEqual({ seed: 1 });
    expect(merged.refDelivery.image).toBe("base64");
    // 未提供 config 时回落模板
    expect(normalizeExecutionConfig(null, "text", "openai-chat", "m").mappings).toEqual([]);
  });

  it("executionTemplateLabel 区分各协议模板", () => {
    expect(executionTemplateLabel("openai-chat", "text", "gpt-4o")).toBe("OpenAI 文本 · 对话模板");
    expect(executionTemplateLabel("ark-video", "video", "m")).toBe("火山方舟视频 · content[] 模式分派模板");
    expect(executionTemplateLabel("ark-image", "image", "m")).toBe("火山方舟图片 · 像素尺寸模板");
    expect(executionTemplateLabel("openai-video", "video", "m")).toBe("OpenAI 视频 · 模式分派模板");
    expect(executionTemplateLabel("openai-image", "image", "gpt-image-1")).toBe("OpenAI 图片 · 像素尺寸模板");
    expect(executionTemplateLabel("openai-image", "image", "flux-1")).toBe("OpenAI 图片 · 标准参数模板");
  });
});

// ── 预设与默认 schema ──

describe("字段 schema 预设与默认 schema", () => {
  it("schemaCanonicalFields(video) 不含由视频模式管理的字段", () => {
    expect(schemaCanonicalFields("video").map((f) => f.key)).toEqual(["ratio", "resolution", "seconds", "generateAudio"]);
    expect(schemaCanonicalFields("image").map((f) => f.key)).toEqual(["quality", "resolution", "ratio", "n", "refImages"]);
    expect(CANONICAL_FIELDS.video.map((f) => f.key)).toEqual([
      "ratio", "resolution", "seconds", "generateAudio", "videoMode", "refImages", "refVideos", "refAudios",
    ]);
    expect(CANONICAL_FIELDS.video.find((f) => f.key === "resolution")?.options).toEqual(["480p", "720p", "1080p", "2k"]);
  });

  it("schemaFromPreset：image / video 的 ratio 与 resolution 种子清空选项且无默认值", () => {
    const schema = schemaFromPreset("image_standard");
    expect(schema.version).toBe(1);
    expect(schema.fields.map((f) => f.key)).toEqual(["resolution", "ratio", "n", "refImages"]);
    const ratio = schemaFieldByKey(schema, "ratio")!;
    expect(ratio.options).toEqual([]);
    expect("default" in ratio).toBe(false);
    expect(schemaFieldByKey(schema, "resolution")).toMatchObject({ options: [] });
    expect(schemaFieldByKey(schema, "n")).toMatchObject({ default: 1, options: [1, 2, 4] });
    expect(schemaFromPreset("no_such_preset").fields.map((f) => f.key)).toEqual(SCHEMA_PRESETS.image_standard!.keys);
    expect(schemaFieldSeed("image", "ratio")).toMatchObject({ options: [] });
    expect(schemaFieldSeed("text", "temperature")).toBeNull();
    expect(CANONICAL_FIELDS.text).toEqual([]);
    expect(SCHEMA_PRESETS.text_chat).toBeUndefined();
  });

  it("schemaFromPreset 应用 overrides", () => {
    const schema = schemaFromPreset("video_standard", {
      ratio: { options: ["16:9", "9:16"], default: "16:9" },
      resolution: { options: ["720p", "1080p"], default: "720p" },
    });
    expect(schemaFieldByKey(schema, "ratio")).toMatchObject({ options: ["16:9", "9:16"], default: "16:9" });
  });

  it("schemaOptionSuggestions / sortSchemaOptionValues 按候选池顺序输出，auto 排图片比例首位", () => {
    const ratio = CANONICAL_FIELDS.image.find((f) => f.key === "ratio")!;
    const suggestions = schemaOptionSuggestions(ratio, "image");
    expect(suggestions[0]).toBe("auto");
    expect(suggestions.slice(1, 8)).toEqual(["1:1", "3:2", "2:3", "4:3", "3:4", "16:9", "9:16"]);
    expect(suggestions).toContain("21:9");
    expect(sortSchemaOptionValues(ratio, ["auto", "9:16", "custom-x", "1:1", "16:9"], "image")).toEqual([
      "auto", "1:1", "16:9", "9:16", "custom-x",
    ]);
    const videoRatio = CANONICAL_FIELDS.video.find((f) => f.key === "ratio")!;
    expect(schemaOptionSuggestions(videoRatio, "video")).toEqual(["16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "adaptive"]);
    expect(sortSchemaOptionValues(videoRatio, ["adaptive", "9:16", "16:9"], "video")).toEqual(["16:9", "9:16", "adaptive"]);
  });

  it("defaultChannelSchema 按能力给出默认前台能力，图片默认覆盖完整比例与分辨率候选池", () => {
    const text = defaultChannelSchema("text", "gpt-4o");
    expect(text.fields).toEqual([]);

    const video = defaultChannelSchema("video", "seedance-2");
    expect(schemaFieldByKey(video, "ratio")).toMatchObject({
      options: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
      default: "16:9",
    });
    expect(schemaFieldByKey(video, "resolution")).toMatchObject({ options: ["480p", "720p", "1080p", "2k"], default: "720p" });
    expect(schemaFieldByKey(video, "seconds")).toMatchObject({ min: 4, max: 30, step: 1, default: 5 });

    const fullImageRatios = [
      "1:1", "3:2", "2:3", "4:3", "3:4", "16:9", "9:16",
      "5:4", "4:5", "2:1", "1:2", "3:1", "1:3", "21:9", "9:21",
    ];
    const canonicalRatio = CANONICAL_FIELDS.image.find((f) => f.key === "ratio")!;
    expect(canonicalRatio.options?.[0]).toBe("auto");
    expect(schemaOptionSuggestions(canonicalRatio, "image")).toEqual(["auto", ...fullImageRatios]);

    const gpt = defaultChannelSchema("image", "gpt-image-1");
    expect(gpt.fields.map((f) => f.key)).toEqual(["quality", "resolution", "ratio", "n", "refImages"]);
    expect(schemaFieldByKey(gpt, "ratio")).toMatchObject({ options: fullImageRatios, default: "1:1" });
    expect(schemaFieldByKey(gpt, "resolution")).toMatchObject({ options: ["1k", "2k", "4k"], default: "1k" });

    const seedream = defaultChannelSchema("image", "Seedream-4.0");
    expect(seedream.fields.map((f) => f.key)).toEqual(["resolution", "ratio", "n", "refImages"]);
    expect(schemaFieldByKey(seedream, "ratio")).toMatchObject({ options: fullImageRatios, default: "1:1" });
    expect(schemaFieldByKey(seedream, "resolution")).toMatchObject({ options: ["1k", "2k", "4k"], default: "1k" });

    const generic = defaultChannelSchema("image", "flux-pro");
    expect(generic.fields.map((f) => f.key)).toEqual(["resolution", "ratio", "n", "refImages"]);
    expect(schemaFieldByKey(generic, "ratio")).toMatchObject({ options: fullImageRatios, default: "1:1" });
    expect(schemaFieldByKey(generic, "resolution")).toMatchObject({ options: ["1k", "2k", "4k"], default: "1k" });
  });
});

// ── 像素尺寸与选项顺序 ──

describe("像素尺寸换算与选项值归一", () => {
  it("suggestPixelDimensions：查表、未知比例按长边取整、未知分辨率档位估算", () => {
    expect(suggestPixelDimensions("1k", "16:9")).toEqual({ width: 1536, height: 864 });
    expect(suggestPixelDimensions("2k", "16:9")).toEqual({ width: 2048, height: 1152 });
    expect(suggestPixelDimensions("4k", "9:16")).toEqual({ width: 2160, height: 3840 });
    expect(suggestPixelDimensions("1k", "1:4")).toEqual({ width: 384, height: 1536 });
    expect(suggestPixelDimensions("1080p", "16:9")).toEqual({ width: 1920, height: 1088 });
    expect(suggestPixelDimensions("2k", "bad")).toEqual({ width: 0, height: 0 });
    expect(suggestPixelDimensions("1k", "auto")).toEqual({ width: 0, height: 0 });
  });

  it("normalizeRatioKey / optionValueForSchema", () => {
    expect(normalizeRatioKey(" 16：9 ")).toBe("16:9");
    expect(normalizeRatioKey("016:09")).toBe("16:9");
    expect(normalizeRatioKey("4:2")).toBe("2:1");
    expect(normalizeRatioKey("010:05")).toBe("2:1");
    expect(normalizeRatioKey("21:9")).toBe("21:9");
    expect(normalizeRatioKey("42:18")).toBe("21:9");
    expect(normalizeRatioKey("7:3")).toBe("21:9");
    expect(normalizeRatioKey("9:21")).toBe("9:21");
    expect(normalizeRatioKey("9007199254740993:1")).toBe("");
    expect(normalizeRatioKey("0:1")).toBe("");
    expect(normalizeRatioKey("abc")).toBe("");
    expect(normalizeRatioKey("auto")).toBe("");
    expect(optionValueForSchema({ key: "ratio", options: [] }, null, " 3：2 ")).toBe("3:2");
    expect(optionValueForSchema({ key: "ratio", options: ["auto"] }, null, "auto")).toBe("");
    expect(optionValueForSchema({ key: "ratio", options: ["auto"] }, null, "AUTO")).toBe("");
    expect(optionValueForSchema({ key: "resolution", options: [] }, null, "2K")).toBe("2k");
    expect(optionValueForSchema({ key: "resolution", options: [] }, null, "1080P")).toBe("1080p");
    expect(optionValueForSchema({ key: "n", options: [1, 2, 4] }, { options: [] }, "4")).toBe(4);
    expect(optionValueForSchema({ key: "quality", options: ["auto", "high"] }, { options: [] }, " high ")).toBe("high");
  });
});

describe("像素尺寸对照作用域与保存裁剪", () => {
  const schema = (resolution: string[], ratio: string[]) =>
    schemaFromPreset("image_gpt", {
      resolution: { options: resolution, default: resolution[0] },
      ratio: { options: ratio, default: ratio[0] },
    });

  it("档位与比例只取当前前台能力开放的选项（auto 等非数字比例不参与）", () => {
    const draft = { paramSchema: schema(["1k"], ["auto", "1:1", "16:9"]) };
    expect(pixelTableResolutions(draft)).toEqual(["1k"]);
    expect(pixelTableModelRatios(draft)).toEqual(["1:1", "16:9"]);
    expect(pixelTableResolutions({ paramSchema: { version: 1, fields: [] } })).toEqual([]);
    expect(pixelTableModelRatios({ paramSchema: { version: 1, fields: [] } })).toEqual([]);
  });

  it("按当前前台能力裁剪像素尺寸对照：移除未开放档位行与比例列，保留开放组合", () => {
    const draft = { paramSchema: schema(["1k"], ["1:1", "16:9"]) };
    const mapping: ExecutionMapping = {
      source: "ratio",
      target: "size",
      kind: "single",
      sizeMode: "pixels",
      sizeTable: {
        "1k": {
          "1:1": { width: 1024, height: 1024 },
          "16:9": { width: 1536, height: 864 },
          "3:2": { width: 1536, height: 1024 },
        },
        "2k": { "1:1": { width: 2048, height: 2048 } },
        "4k": { "1:1": { width: 4096, height: 4096 } },
      },
    };
    prunePixelTableForSchema(mapping, draft);
    expect(mapping.sizeTable).toEqual({
      "1k": {
        "1:1": { width: 1024, height: 1024 },
        "16:9": { width: 1536, height: 864 },
      },
    });
    // 非 pixels 映射不受影响
    const ratioMapping: ExecutionMapping = {
      source: "ratio",
      target: "size",
      kind: "single",
      sizeMode: "ratio",
      sizeTable: { "2k": { "1:1": { width: 1, height: 1 } } },
    };
    prunePixelTableForSchema(ratioMapping, draft);
    expect(ratioMapping.sizeTable).toEqual({ "2k": { "1:1": { width: 1, height: 1 } } });
  });

  it("pruneExecutionConfigForSchema 不修改入参，按 schema 裁剪 pixels 映射并保留其它映射", () => {
    const paramSchema = schema(["1k"], ["1:1"]);
    const config: ExecutionConfig = {
      version: 1,
      endpoints: {},
      constants: {},
      refDelivery: defaultRefDelivery(),
      mappings: [
        {
          source: "ratio",
          target: "size",
          kind: "single",
          sizeMode: "pixels",
          sizeTable: {
            "1k": { "1:1": { width: 1024, height: 1024 } },
            "2k": { "1:1": { width: 2048, height: 2048 } },
          },
        },
        { source: "resolution", target: "resolution", kind: "single" },
      ],
    };
    const pruned = pruneExecutionConfigForSchema(config, paramSchema);
    expect(pruned).not.toBe(config);
    expect(pruned.mappings[0]?.sizeTable).toEqual({ "1k": { "1:1": { width: 1024, height: 1024 } } });
    expect(config.mappings[0]?.sizeTable).toHaveProperty("2k");
    expect(pruned.mappings[1]).toBe(config.mappings[1]);
    // 非法 schema 原样返回，交由字段校验报错
    expect(pruneExecutionConfigForSchema(config, null)).toBe(config);
  });

  it("请求预览的像素警告只检查当前前台能力内的组合，未开放档位的残留单元格不产生警告", () => {
    const cm = makeChannelModel({ capability: "image", upstreamModelKey: "gpt-image-1" });
    const preview = buildChannelModelPreview({
      systemRefDelivery: "signed-url",
      channelId: cm.channelId,
      baseUrl: "https://api.example.com/v1",
      upstreamModelKey: cm.upstreamModelKey,
      capability: cm.capability,
      protocol: cm.protocol,
      paramSchema: schema(["1k"], ["1:1"]),
      videoModes: null,
      executionConfig: {
        ...cm.executionConfig,
        mappings: cm.executionConfig.mappings.map((m) =>
          m.source === "ratio"
            ? {
                ...m,
                sizeTable: {
                  "1k": { "1:1": { width: 1024, height: 1024 }, "3:2": { width: 0, height: 0 } },
                  "2k": { "1:1": { width: 0, height: 0 } },
                },
              }
            : m,
        ),
      },
    });
    expect(preview.warnings).toEqual([]);
  });
});

// ── 视频模式 ──

describe("视频模式注册表与归一化", () => {
  it("VIDEO_MODES 7 种固定顺序，角色与上限声明符合规则 4", () => {
    expect(VIDEO_MODES.map((m) => m.key)).toEqual([
      "text_to_video", "image_to_video", "first_last_frame", "omni_reference", "video_extend", "video_edit", "video_to_video",
    ]);
    expect(videoModeLabel("unknown")).toBe("unknown");
    expect(videoModeLabel("")).toBe("未知模式");
    expect(videoModeRoles("first_last_frame").map((r) => [r.key, r.source, r.required])).toEqual([
      ["first_frame", "refImages", true],
      ["last_frame", "refImages", true],
    ]);
    expect(videoModeRoles("omni_reference").map((r) => r.key)).toEqual(["reference_image", "reference_video", "reference_audio"]);
    expect(videoModeSources("video_edit")).toEqual(["refVideos", "refImages"]);
    expect(videoModeMaxImages(null, "image_to_video")).toBe(1);
    expect(videoModeMaxImages(null, "omni_reference")).toBe(10);
    expect(videoModeMaxImages({ supported: ["omni_reference"], default: "omni_reference", limits: { omni_reference: { maxImages: 16 } } }, "omni_reference")).toBe(16);
    expect(videoModeMaxImages(null, "text_to_video")).toBe(0);
  });

  it("normalizeVideoModes：过滤未知、去重、按内置顺序排列、默认兜底与上限范围校验", () => {
    expect(defaultVideoModes()).toEqual({ supported: ["text_to_video", "image_to_video"], default: "image_to_video", limits: {} });
    expect(normalizeVideoModes(null)).toEqual(defaultVideoModes());
    expect(normalizeVideoModes({ supported: [] })).toEqual(defaultVideoModes());

    const normalized = normalizeVideoModes({
      supported: ["video_to_video", "image_to_video", "nope", "omni_reference", "image_to_video", "text_to_video"],
      default: "video_to_video",
      limits: {
        omni_reference: { maxImages: 30 },
        video_to_video: { maxImages: 11 },
        video_edit: { maxImages: 3 },
        image_to_video: { maxImages: 5 },
        text_to_video: { maxImages: 1 },
      },
    });
    expect(normalized.supported).toEqual(["text_to_video", "image_to_video", "omni_reference", "video_to_video"]);
    expect(normalized.default).toBe("video_to_video");
    // 仅保留已选、可配置且在范围内的模式：video_to_video 上限 11 超出 1–10 丢弃；video_edit 未选丢弃
    expect(normalized.limits).toEqual({ omni_reference: { maxImages: 30 } });

    expect(normalizeVideoModes({ supported: ["text_to_video"], default: "omni_reference" }).default).toBe("text_to_video");
  });
});

// ── 交集与差异 ──

describe("intersectCapabilitySchema / intersectVideoModes / optionCapabilityReport", () => {
  it("select 选项取交集（按基准顺序），默认值按一致 → 基准 → 交集首项回落", () => {
    const a = makeImageSchema(["1:1", "16:9", "9:16"], ["1k", "2k"]);
    const b = makeImageSchema(["9:16", "1:1", "4:3"], ["2k", "1k"]);
    const result = intersectCapabilitySchema([{ schema: a, videoModes: null }, { schema: b, videoModes: null }]);
    const ratio = schemaFieldByKey(result, "ratio")!;
    expect(ratio.options).toEqual(["1:1", "9:16"]);
    // 两者默认分别是 1:1 与 9:16（不一致）→ 取基准默认 1:1（在交集内）
    expect(ratio.default).toBe("1:1");
    expect(schemaFieldByKey(result, "resolution")).toMatchObject({ options: ["1k", "2k"], default: "1k" });
    // n 与 refImages 两条来源一致，保留
    expect(schemaFieldByKey(result, "n")).toMatchObject({ options: [1, 2, 4], default: 1 });
    expect(schemaFieldByKey(result, "refImages")).toBeTruthy();

    // 图片 auto 作为普通选项参与交集：全部来源声明才保留，仅一方声明时过滤
    const withAuto = schemaFromPreset("image_standard", {
      ratio: { options: ["1:1", "auto"], default: "auto" },
      resolution: { options: ["1k"], default: "1k" },
    });
    const sharedAuto = intersectCapabilitySchema([
      { schema: withAuto, videoModes: null },
      { schema: withAuto, videoModes: null },
    ]);
    expect(schemaFieldByKey(sharedAuto, "ratio")).toMatchObject({ options: ["1:1", "auto"], default: "auto" });
    const droppedAuto = intersectCapabilitySchema([
      { schema: withAuto, videoModes: null },
      { schema: makeImageSchema(["1:1"], ["1k"]), videoModes: null },
    ]);
    expect(schemaFieldByKey(droppedAuto, "ratio")).toMatchObject({ options: ["1:1"], default: "1:1" });
  });

  it("字段须每条来源都开放，空交集弃用字段", () => {
    const a = schemaFromPreset("image_standard", { ratio: { options: ["1:1"], default: "1:1" }, resolution: { options: ["1k"], default: "1k" } });
    const b = schemaFromPreset("image_gpt", { ratio: { options: ["16:9"], default: "16:9" }, resolution: { options: ["1k"], default: "1k" } });
    const result = intersectCapabilitySchema([{ schema: a, videoModes: null }, { schema: b, videoModes: null }]);
    // ratio 空交集弃用；quality 仅 b 开放弃用；resolution / n / refImages 保留
    expect(result.fields.map((f) => f.key)).toEqual(["resolution", "n", "refImages"]);
    expect(intersectCapabilitySchema([])).toEqual({ version: 1, fields: [] });
  });

  it("slider / number：取窄范围与最大步长，默认值回落、clamp 并步长对齐（toFixed(6)）", () => {
    const mk = (min: number, max: number, step: number, def: number) => ({
      version: 1 as const,
      fields: [{ key: "temperature", label: "温度", type: "slider" as const, min, max, step, default: def }],
    });
    const same = intersectCapabilitySchema([
      { schema: mk(0, 2, 0.1, 0.7), videoModes: null },
      { schema: mk(0, 2, 0.1, 0.7), videoModes: null },
    ]);
    expect(schemaFieldByKey(same, "temperature")).toMatchObject({ min: 0, max: 2, step: 0.1, default: 0.7 });

    const narrowed = intersectCapabilitySchema([
      { schema: mk(0, 2, 0.1, 0.7), videoModes: null },
      { schema: mk(0, 1.5, 0.1, 0.3), videoModes: null },
    ]);
    expect(schemaFieldByKey(narrowed, "temperature")).toMatchObject({ min: 0, max: 1.5, step: 0.1, default: 0.7 });

    // 缺省值都不相同且 A 的默认值不在交集范围 → 取首个落在范围内的来源默认值
    const pick = intersectCapabilitySchema([
      { schema: mk(4, 30, 1, 4), videoModes: null },
      { schema: mk(10, 20, 1, 12), videoModes: null },
    ]);
    expect(schemaFieldByKey(pick, "temperature")).toMatchObject({ min: 10, max: 20, step: 1, default: 12 });

    // 对齐后超过 max 时回退到 floor
    const floor = intersectCapabilitySchema([
      { schema: mk(0, 10, 1, 10), videoModes: null },
      { schema: mk(0, 9.5, 1, 9.5), videoModes: null },
    ]);
    expect(schemaFieldByKey(floor, "temperature")?.default).toBe(9);

    // min > max 弃用字段
    const dropped = intersectCapabilitySchema([
      { schema: mk(4, 5, 1, 5), videoModes: null },
      { schema: mk(6, 10, 1, 6), videoModes: null },
    ]);
    expect(schemaFieldByKey(dropped, "temperature")).toBeNull();

    // number 字段同样处理；非有限值弃用
    const numberSchema = (max: number) => ({
      version: 1 as const,
      fields: [{ key: "maxTokens", label: "最大输出", type: "number" as const, min: 1, max, step: 1, default: 1 }],
    });
    const bad = intersectCapabilitySchema([
      { schema: numberSchema(100), videoModes: null },
      { schema: numberSchema(Number.NaN), videoModes: null },
    ]);
    expect(schemaFieldByKey(bad, "maxTokens")).toBeNull();
  });

  it("switch：默认值一致沿用，否则为 false", () => {
    const switchSchema = (def: boolean) => ({
      version: 1 as const,
      fields: [{ key: "stream", label: "流式", type: "switch" as const, default: def }],
    });
    const same = intersectCapabilitySchema([
      { schema: switchSchema(true), videoModes: null },
      { schema: switchSchema(true), videoModes: null },
    ]);
    expect(schemaFieldByKey(same, "stream")?.default).toBe(true);
    const diff = intersectCapabilitySchema([
      { schema: switchSchema(true), videoModes: null },
      { schema: switchSchema(false), videoModes: null },
    ]);
    expect(schemaFieldByKey(diff, "stream")?.default).toBe(false);
  });

  it("intersectVideoModes：共同支持的顺序、默认回落与上限取最小", () => {
    const empty = intersectVideoModes([]);
    expect(empty).toEqual({ supported: [], default: "", limits: {} });

    const a: VideoModes = { supported: ["text_to_video", "image_to_video", "omni_reference"], default: "omni_reference", limits: { omni_reference: { maxImages: 10 } } };
    const b: VideoModes = { supported: ["omni_reference", "text_to_video", "image_to_video", "first_last_frame"], default: "image_to_video", limits: { omni_reference: { maxImages: 6 } } };
    const result = intersectVideoModes([
      { schema: { version: 1, fields: [] }, videoModes: a },
      { schema: { version: 1, fields: [] }, videoModes: b },
    ]);
    expect(result.supported).toEqual(["text_to_video", "image_to_video", "omni_reference"]);
    // 来源默认值不一致 → 取首个落在交集内的来源默认模式（a 的 omni_reference）
    expect(result.default).toBe("omni_reference");
    expect(result.limits).toEqual({ omni_reference: { maxImages: 6 } });

    // 首个来源的默认模式不在交集内 → 继续向后取首个落在交集内的来源默认模式
    const firstOutside = intersectVideoModes([
      { schema: { version: 1, fields: [] }, videoModes: a },
      { schema: { version: 1, fields: [] }, videoModes: { supported: ["image_to_video", "text_to_video"], default: "image_to_video", limits: {} } },
    ]);
    expect(firstOutside.supported).toEqual(["text_to_video", "image_to_video"]);
    expect(firstOutside.default).toBe("image_to_video");

    expect(
      intersectVideoModes([
        { schema: { version: 1, fields: [] }, videoModes: { supported: ["text_to_video"], default: "text_to_video", limits: {} } },
        { schema: { version: 1, fields: [] }, videoModes: { supported: ["image_to_video"], default: "image_to_video", limits: {} } },
      ]),
    ).toEqual({ supported: [], default: "", limits: {} });
  });

  it("optionCapabilityReport：多来源给出差异说明；单来源无差异", () => {
    const ch = makeChannel();
    const schema1 = schemaFromPreset("video_standard", {
      ratio: { options: ["16:9", "9:16"], default: "16:9" },
      resolution: { options: ["720p", "1080p"], default: "720p" },
      seconds: { min: 4, max: 15, step: 1, default: 5 },
    });
    const schema2 = schemaFromPreset("video_standard", {
      ratio: { options: ["16:9", "1:1"], default: "16:9" },
      resolution: { options: ["720p"], default: "720p" },
      seconds: { min: 5, max: 30, step: 1, default: 5 },
    });
    const cm1 = makeChannelModel({
      id: "cm_1", capability: "video", protocol: "openai-video", upstreamModelKey: "v1",
      paramSchema: schema1, videoModes: { supported: ["text_to_video", "image_to_video"], default: "image_to_video", limits: {} },
    });
    const cm2 = makeChannelModel({
      id: "cm_2", capability: "video", protocol: "openai-video", upstreamModelKey: "v2",
      paramSchema: schema2, videoModes: { supported: ["text_to_video", "image_to_video", "first_last_frame"], default: "image_to_video", limits: {} },
    });
    const graph = { channels: [ch], channelModels: [cm1, cm2] };
    const routes = [makeRoute({ id: "rt_1", channelModelId: "cm_1" }), makeRoute({ id: "rt_2", channelModelId: "cm_2", priority: 1 })];
    const report = optionCapabilityReport("video", routes, graph);
    expect(report.sources).toHaveLength(2);
    expect(report.schema.fields.find((f) => f.key === "ratio")?.options).toEqual(["16:9"]);
    expect(report.schema.fields.find((f) => f.key === "resolution")?.options).toEqual(["720p"]);
    expect(report.schema.fields.find((f) => f.key === "seconds")).toMatchObject({ min: 5, max: 15, step: 1, default: 5 });
    expect(report.videoModes?.supported).toEqual(["text_to_video", "image_to_video"]);

    const diff1 = report.diffs.find((d) => d.cm.id === "cm_1");
    const diff2 = report.diffs.find((d) => d.cm.id === "cm_2");
    expect(diff1?.notes).toEqual([
      "画幅比例未勾选 1:1",
      "时长上限 15（其他线路 30）",
      "未开放视频模式 首尾帧",
    ]);
    expect(diff2?.notes).toEqual([
      "画幅比例未勾选 9:16",
      "清晰度未勾选 1080p",
      "时长下限 5（其他线路 4）",
    ]);
    expect(diff2?.notes.join("|")).not.toContain("未开放视频模式");

    // 缺少字段的来源给出「未开放字段」
    const cm3 = makeChannelModel({
      id: "cm_3", capability: "image", upstreamModelKey: "i1",
      paramSchema: schemaFromPreset("image_standard", { ratio: { options: ["1:1"], default: "1:1" }, resolution: { options: ["1k"], default: "1k" } }),
      videoModes: null,
    });
    const cm4 = makeChannelModel({
      id: "cm_4", capability: "image", upstreamModelKey: "i2",
      paramSchema: schemaFromPreset("image_gpt", { ratio: { options: ["1:1"], default: "1:1" }, resolution: { options: ["1k"], default: "1k" } }),
      videoModes: null,
    });
    const imageReport = optionCapabilityReport("image", [makeRoute({ id: "rt_3", channelModelId: "cm_3" }), makeRoute({ id: "rt_4", channelModelId: "cm_4" })], {
      channels: [ch],
      channelModels: [cm3, cm4],
    });
    expect(imageReport.diffs.find((d) => d.cm.id === "cm_3")?.notes).toEqual(["未开放字段「质量」"]);
    expect(imageReport.diffs.find((d) => d.cm.id === "cm_4")).toBeUndefined();

    // 单来源无差异
    const single = optionCapabilityReport("video", [routes[0]!], graph);
    expect(single.diffs).toEqual([]);
  });
});

// ── 规则与覆盖 ──

describe("生效判定、分档与映射覆盖", () => {
  it("routeEffective / optionTiers / 权重占比 / 默认线路", () => {
    const channel = makeChannel();
    const cm = makeChannelModel({ id: "cm_1" });
    const graph = { channels: [channel], channelModels: [cm] };
    const option = makeOption({
      routes: [
        makeRoute({ id: "rt_a", priority: 2, weight: 300 }),
        makeRoute({ id: "rt_b", priority: 2, weight: 100 }),
        makeRoute({ id: "rt_c", priority: 1, weight: 50 }),
        makeRoute({ id: "rt_off", priority: 5, weight: 10, enabled: false }),
      ],
    });
    const { effective, tiers } = optionTiers(option.routes, "image", option, graph);
    expect(effective.map((r) => r.id)).toEqual(["rt_a", "rt_b", "rt_c"]);
    expect(tiers.map((t) => t.priority)).toEqual([2, 1]);
    expect(tiers[0]!.items.map((it) => it.percent)).toEqual([75, 25]);
    expect(tiers[1]!.items[0]!.percent).toBe(100);

    // 能力不匹配或渠道停用 → 不生效
    expect(optionTiers(option.routes, "video", option, graph).effective).toEqual([]);
    expect(optionTiers(option.routes, "image", { ...option, enabled: false }, graph).effective).toEqual([]);
    expect(optionTiers(option.routes, "image", option, { channels: [{ ...channel, enabled: false }], channelModels: [cm] }).effective).toEqual([]);
  });

  it("coverageForChannelModel：按自身开放字段与视频模式检查映射覆盖", () => {
    // gpt-image 默认：pixels 模式消费 resolution；quality / n / refImages 均有目标 → 完整
    const gpt = makeChannelModel({ capability: "image", upstreamModelKey: "gpt-image-1" });
    expect(coverageForChannelModel(gpt).complete).toBe(true);

    const brokenImage: ChannelModelRecord = {
      ...gpt,
      executionConfig: {
        ...gpt.executionConfig,
        mappings: gpt.executionConfig.mappings.map((m) => (m.source === "quality" || m.source === "refImages" ? { ...m, target: "" } : m)),
      },
    };
    const cov = coverageForChannelModel(brokenImage);
    expect(cov.complete).toBe(false);
    expect(cov.missing.map((m) => m.key)).toEqual(["quality", "refImages"]);
    expect(cov.missing.map((m) => m.label)).toEqual(["质量 (quality)", "参考图 (refImages)"]);

    // video 模式素材缺项：label 为「模式 · 素材源」
    const baseVideoCm = makeChannelModel({
      capability: "video",
      protocol: "openai-video",
      upstreamModelKey: "sora-2",
      videoModes: { supported: ["text_to_video", "image_to_video", "omni_reference", "first_last_frame"], default: "image_to_video", limits: {} },
    });
    const videoCm: ChannelModelRecord = {
      ...baseVideoCm,
      executionConfig: {
        ...baseVideoCm.executionConfig,
        mappings: baseVideoCm.executionConfig.mappings
          .filter((m) => m.source !== "refVideos" && m.source !== "refAudios")
          .map((m) =>
            m.source === "refImages" && m.kind === "byVideoMode"
              ? { ...m, byVideoMode: { image_to_video: { target: "first_frame_image", kind: "slot:first" } } }
              : m,
          ),
      },
    };
    expect(coverageForChannelModel(videoCm).missing.map((m) => m.label)).toEqual([
      "首尾帧 · 参考图",
      "全能参考 · 参考图",
      "全能参考 · 参考视频",
      "全能参考 · 参考音频",
    ]);
    const keys = coverageForChannelModel(videoCm).missing.map((m) => m.key);
    expect(keys).toEqual(["first_last_frame:refImages", "omni_reference:refImages", "omni_reference:refVideos", "omni_reference:refAudios"]);

    // mappingCoverage 直接调用：byVideoMode 仅看对应模式分支；非视频不检查模式
    const cov2 = mappingCoverage(
      {
        capability: "video",
        executionConfig: {
          ...videoCm.executionConfig,
          mappings: [
            { source: "refImages", target: "", kind: "byVideoMode", byVideoMode: { image_to_video: { target: "first_frame_image", kind: "slot:first" } } },
          ],
        },
      },
      schemaCanonicalFields("video"),
      ["image_to_video", "omni_reference"],
    );
    expect(cov2.missing.map((m) => m.key)).toEqual([
      "ratio", "resolution", "seconds", "generateAudio",
      "omni_reference:refImages", "omni_reference:refVideos", "omni_reference:refAudios",
    ]);
    expect(mappingCoverage(null, [], undefined)).toEqual({ missing: [], complete: true });
  });

  it("optionTagsOf / optionDescriptionOf / normalizeTags", () => {
    expect(normalizeTags("高清, 快速，高清、Fast ,, fast")).toEqual(["高清", "快速", "Fast"]);
    expect(normalizeTags([" a ", "A", "", "b"])).toEqual(["a", "b"]);
    expect(optionTagsOf({ tags: ["x", "y"] } as ModelOptionRecord)).toEqual(["x", "y"]);
    expect(optionDescriptionOf({ description: "  说明  " } as ModelOptionRecord)).toBe("说明");
    expect(optionDescriptionOf(null)).toBe("");
  });

  it("inferCapabilityFromModelKey：分隔符归一，先 video 再 image 否则 text", () => {
    expect(inferCapabilityFromModelKey("sora-2")).toBe("video");
    expect(inferCapabilityFromModelKey("veo-3.0-generate")).toBe("video");
    expect(inferCapabilityFromModelKey("doubao-seedance-1.5-pro")).toBe("video");
    expect(inferCapabilityFromModelKey("intro-video-01")).toBe("video");
    expect(inferCapabilityFromModelKey("gpt-image-1")).toBe("image");
    expect(inferCapabilityFromModelKey("doubao-seedream-4-0")).toBe("image");
    expect(inferCapabilityFromModelKey("SD-XL")).toBe("image");
    expect(inferCapabilityFromModelKey("nano-banana")).toBe("image");
    expect(inferCapabilityFromModelKey("Nano Banana 3 1k")).toBe("image");
    expect(inferCapabilityFromModelKey("Nano_Banana_Pro")).toBe("image");
    expect(inferCapabilityFromModelKey("dalle-3")).toBe("image");
    expect(inferCapabilityFromModelKey("gpt-4o")).toBe("text");
    expect(inferCapabilityFromModelKey("deepseek-chat")).toBe("text");
    // video 优先于 image
    expect(inferCapabilityFromModelKey("grok-imagine-video")).toBe("video");
    expect(inferCapabilityFromModelKey("")).toBe("text");
  });

  it("contentRoleTokensFor：输入视频按 reference_video，仅统计开放模式", () => {
    expect(contentRoleTokensFor("refVideos")).toEqual(["reference_video"]);
    expect(contentRoleTokensFor("refVideos", { capability: "video", videoModes: { supported: ["text_to_video", "image_to_video"], default: "image_to_video", limits: {} } })).toEqual([]);
    expect(contentRoleTokensFor("refVideos", { capability: "video", videoModes: { supported: ["video_extend"], default: "video_extend", limits: {} } })).toEqual(["reference_video"]);
    expect(contentRoleTokensFor("refImages", { capability: "video", videoModes: { supported: ["first_last_frame"], default: "first_last_frame", limits: {} } })).toEqual(["first_frame", "last_frame"]);
  });

  it("channelCapabilityOf：缺失 schema 回落默认，非 video 无 videoModes", () => {
    const cm = makeChannelModel({ capability: "image", upstreamModelKey: "seedream-3", paramSchema: undefined as unknown as ParamSchema });
    expect(schemaFieldByKey(channelCapabilityOf(cm).schema, "ratio")?.default).toBe("1:1");
    expect(channelCapabilityOf(cm).videoModes).toBeNull();
    const text = makeChannelModel({ capability: "text", upstreamModelKey: "gpt-4o" });
    expect(channelCapabilityOf(text).videoModes).toBeNull();
    const video = makeChannelModel({ capability: "video", protocol: "openai-video", upstreamModelKey: "seedance" });
    expect(channelCapabilityOf(video).videoModes).toEqual(defaultVideoModes());
  });
});

// ── 请求预览 ──

describe("buildChannelModelPreview", () => {
  const baseUrl = "https://api.example.com/v1/";

  it("text：默认模板下生成 chat completions 请求，无警告", () => {
    const cm = makeChannelModel({ capability: "text", protocol: "openai-chat", upstreamModelKey: "gpt-4o" });
    const preview = buildChannelModelPreview({
      systemRefDelivery: "signed-url",
      channelId: cm.channelId,
      baseUrl,
      upstreamModelKey: cm.upstreamModelKey,
      capability: cm.capability,
      protocol: cm.protocol,
      paramSchema: cm.paramSchema,
      videoModes: null,
      executionConfig: cm.executionConfig,
    });
    expect(preview.endpointKey).toBe("text.completions");
    expect(preview.url).toBe("https://api.example.com/v1/chat/completions");
    expect(preview.method).toBe("POST");
    expect(preview.videoMode).toBeNull();
    expect(preview.body).toEqual({
      model: "gpt-4o",
      messages: [{ role: "user", content: "用三句话介绍杭州的秋天。" }],
      max_tokens: 16384,
    });
    expect(preview.warnings).toEqual([]);
    expect(preview.sampleSummary).toBe("");
    expect(preview.refDeliverySummary).toBe(
      "参考图片：跟随系统（URL） · 参考视频：跟随系统（URL） · 参考音频：不生效（音频理解未开启）",
    );
    expect(preview.modelName).toBe("gpt-4o");
  });

  it("image：比例模式按字段映射写入，带参考图时走 image.edits", () => {
    const cm = makeChannelModel({ capability: "image", upstreamModelKey: "seedream-4" });
    const preview = buildChannelModelPreview({
      systemRefDelivery: "signed-url",
      channelId: cm.channelId,
      baseUrl,
      upstreamModelKey: cm.upstreamModelKey,
      capability: cm.capability,
      protocol: cm.protocol,
      paramSchema: schemaFromPreset("image_standard", {
        ratio: { options: ["1:1", "16:9"], default: "9:16" },
        resolution: { options: ["1k", "2k"], default: "1k" },
      }),
      videoModes: null,
      executionConfig: cm.executionConfig,
    });
    expect(preview.endpointKey).toBe("image.edits");
    expect(preview.url).toBe("https://api.example.com/v1/images/edits");
    expect(preview.videoMode).toBeNull();
    expect(preview.body).toEqual({
      model: "seedream-4",
      prompt: "一只在窗边打盹的橘猫，电影感光线",
      size: "9:16",
      resolution: "1k",
      n: 1,
      image_urls: ["https://cdn.example.com/ref-1.png", "https://cdn.example.com/ref-2.png"],
    });
    expect(preview.warnings).toEqual([]);
    expect(preview.refDeliverySummary).toBe("参考图片：跟随系统（URL）");
    expect(preview.sampleSummary).toBe(
      "resolution=1k · ratio=9:16 · n=1 · refImages=[2 项]",
    );
  });

  it("image：无 refImages 字段时走 image.generations；端点覆盖为绝对地址时原样输出", () => {
    const cm = makeChannelModel({ capability: "image", upstreamModelKey: "flux-pro" });
    const schema = schemaFromPreset("image_standard", {
      ratio: { options: ["1:1"], default: "1:1" },
      resolution: { options: ["1k"], default: "1k" },
    });
    const withoutRef = { ...schema, fields: schema.fields.filter((f) => f.key !== "refImages") };
    const preview = buildChannelModelPreview({
      systemRefDelivery: "signed-url",
      channelId: cm.channelId,
      baseUrl,
      upstreamModelKey: cm.upstreamModelKey,
      capability: cm.capability,
      protocol: cm.protocol,
      paramSchema: withoutRef,
      videoModes: null,
      executionConfig: cm.executionConfig,
    });
    expect(preview.endpointKey).toBe("image.generations");
    expect(preview.url).toBe("https://api.example.com/v1/images/generations");
    // refImages 字段不在 schema 中，不影响已消费判定
    expect(preview.warnings).toEqual([]);

    const absolute = buildChannelModelPreview({
      systemRefDelivery: "signed-url",
      channelId: cm.channelId,
      baseUrl,
      upstreamModelKey: cm.upstreamModelKey,
      capability: cm.capability,
      protocol: cm.protocol,
      paramSchema: withoutRef,
      videoModes: null,
      executionConfig: { ...cm.executionConfig, endpoints: { ...cm.executionConfig.endpoints, "image.generations": "https://other.example.com/gen" } },
    });
    expect(absolute.url).toBe("https://other.example.com/gen");
    const empty = buildChannelModelPreview({
      systemRefDelivery: "signed-url",
      channelId: cm.channelId,
      baseUrl,
      upstreamModelKey: cm.upstreamModelKey,
      capability: cm.capability,
      protocol: cm.protocol,
      paramSchema: withoutRef,
      videoModes: null,
      executionConfig: { ...cm.executionConfig, endpoints: { "image.generations": "" } },
    });
    expect(empty.url).toBe("（未配置端点）");
  });

  it("image：pixels 模式查 sizeTable，缺单元格与未覆盖组合给出警告", () => {
    const cm = makeChannelModel({ capability: "image", upstreamModelKey: "gpt-image-1" });
    const schema = schemaFromPreset("image_gpt", {
      ratio: { options: ["1:1", "3:2"], default: "1:1" },
      resolution: { options: ["1k"], default: "1k" },
    });
    const emptyPreview = buildChannelModelPreview({
      systemRefDelivery: "signed-url",
      channelId: cm.channelId,
      baseUrl,
      upstreamModelKey: cm.upstreamModelKey,
      capability: cm.capability,
      protocol: cm.protocol,
      paramSchema: schema,
      videoModes: null,
      executionConfig: cm.executionConfig,
    });
    expect(emptyPreview.body).not.toHaveProperty("size");
    expect(emptyPreview.endpointKey).toBe("image.edits");
    expect(emptyPreview.warnings).toEqual([
      "像素尺寸对照未覆盖当前模型配置的 2 个「分辨率 × 比例」组合：1K 1:1、1K 3:2。",
    ]);
    expect(emptyPreview.refDeliverySummary).toBe("参考图片：跟随系统（URL）");

    const filledConfig: ExecutionConfig = {
      ...cm.executionConfig,
      mappings: cm.executionConfig.mappings.map((m) =>
        m.source === "ratio"
          ? {
              ...m,
              sizeTable: {
                "1k": {
                  "1:1": suggestPixelDimensions("1k", "1:1"),
                  "3:2": suggestPixelDimensions("1k", "3:2"),
                },
              },
            }
          : m,
      ),
    };
    const okPreview = buildChannelModelPreview({
      systemRefDelivery: "signed-url",
      channelId: cm.channelId,
      baseUrl,
      upstreamModelKey: cm.upstreamModelKey,
      capability: cm.capability,
      protocol: cm.protocol,
      paramSchema: schema,
      videoModes: null,
      executionConfig: filledConfig,
    });
    expect(okPreview.body.size).toBe("1024x1024");
    expect(okPreview.body.resolution).toBe("1k");
    expect(okPreview.body.quality).toBe("auto");
    expect(okPreview.warnings).toEqual([]);

    // 单元格不完整：给出两段警告（不完整 + 未覆盖跳过已存在但不完整的键）
    const brokenConfig: ExecutionConfig = {
      ...filledConfig,
      mappings: filledConfig.mappings.map((m) =>
        m.source === "ratio" ? { ...m, sizeTable: { "1k": { "1:1": { width: 1024, height: 1024 }, "3:2": { width: 0, height: 0 } } } } : m,
      ),
    };
    const brokenPreview = buildChannelModelPreview({
      systemRefDelivery: "signed-url",
      channelId: cm.channelId,
      baseUrl,
      upstreamModelKey: cm.upstreamModelKey,
      capability: cm.capability,
      protocol: cm.protocol,
      paramSchema: schema,
      videoModes: null,
      executionConfig: brokenConfig,
    });
    expect(brokenPreview.body.size).toBe("1024x1024");
    expect(brokenPreview.warnings).toEqual(["像素尺寸对照宽高未填写完整：1K 3:2。"]);
  });

  it("image：auto 自动尺寸跳过像素表与 valueMap，原样写入映射目标且不产生像素缺失警告", () => {
    const cm = makeChannelModel({ capability: "image", upstreamModelKey: "gpt-image-1" });
    const schema = schemaFromPreset("image_gpt", {
      ratio: { options: ["1:1", "auto"], default: "auto" },
      resolution: { options: ["1k"], default: "1k" },
    });
    const preview = (executionConfig: ExecutionConfig) =>
      buildChannelModelPreview({
        systemRefDelivery: "signed-url",
        channelId: cm.channelId,
        baseUrl,
        upstreamModelKey: cm.upstreamModelKey,
        capability: cm.capability,
        protocol: cm.protocol,
        paramSchema: schema,
        videoModes: null,
        executionConfig,
      });

    // pixels 模式：sizeTable 仅填数字比例，auto 不走查表与 valueMap
    const pixelsConfig: ExecutionConfig = {
      ...cm.executionConfig,
      mappings: cm.executionConfig.mappings.map((m) =>
        m.source === "ratio"
          ? {
              ...m,
              sizeTable: { "1k": { "1:1": { width: 1024, height: 1024 } } },
              valueMap: { auto: "1024x1024" },
            }
          : m,
      ),
    };
    const pixelsPreview = preview(pixelsConfig);
    expect(pixelsPreview.body.size).toBe("auto");
    expect(pixelsPreview.warnings).toEqual([]);

    // 像素表残留 auto 单元格（旧数据 / 手工构造）不参与缺失警告
    const staleAutoConfig: ExecutionConfig = {
      ...pixelsConfig,
      mappings: pixelsConfig.mappings.map((m) =>
        m.source === "ratio"
          ? { ...m, sizeTable: { "1k": { "1:1": { width: 1024, height: 1024 }, auto: { width: 0, height: 0 } } } }
          : m,
      ),
    };
    expect(preview(staleAutoConfig).warnings).toEqual([]);

    // ratio 模式：同样原样写入映射目标字段
    const ratioConfig: ExecutionConfig = {
      ...cm.executionConfig,
      mappings: cm.executionConfig.mappings.map((m) => {
        if (m.source === "ratio") return { ...m, sizeMode: "ratio", target: "aspect_ratio", valueMap: { auto: "1:1" } };
        if (m.source === "resolution") return { ...m, target: "resolution" };
        return m;
      }),
    };
    const ratioPreview = preview(ratioConfig);
    expect(ratioPreview.body.aspect_ratio).toBe("auto");
    expect(ratioPreview.body.resolution).toBe("1k");
    expect(ratioPreview.body).not.toHaveProperty("size");
    expect(ratioPreview.warnings).toEqual([]);
  });

  it("video（openai-video）：按预览模式选择 byVideoMode 分支并套用 valueMap", () => {
    const cm = makeChannelModel({
      capability: "video",
      protocol: "openai-video",
      upstreamModelKey: "sora-2",
      videoModes: {
        supported: ["text_to_video", "image_to_video", "first_last_frame", "omni_reference"],
        default: "image_to_video",
        limits: { omni_reference: { maxImages: 3 } },
      },
    });
    const make = (previewVideoMode?: string) =>
      buildChannelModelPreview({
        systemRefDelivery: "signed-url",
        channelId: cm.channelId,
        baseUrl,
        upstreamModelKey: cm.upstreamModelKey,
        capability: cm.capability,
        protocol: cm.protocol,
        paramSchema: cm.paramSchema,
        videoModes: cm.videoModes,
        executionConfig: cm.executionConfig,
        previewVideoMode,
      });

    const i2v = make();
    expect(i2v.videoMode).toBe("image_to_video");
    expect(i2v.endpointKey).toBe("video.generations");
    expect(i2v.url).toBe("https://api.example.com/v1/videos/generations");
    expect(i2v.body).toEqual({
      model: "sora-2",
      prompt: "一只在窗边打盹的橘猫，电影感光线",
      size: "16:9",
      resolution: "720p",
      duration: 5,
      generate_audio: false,
      mode: "image_to_video",
      first_frame_image: "https://cdn.example.com/ref-1.png",
    });
    expect(i2v.warnings).toEqual([]);
    expect(i2v.sampleSummary).toBe("videoMode=image_to_video（图生视频） · ratio=16:9 · resolution=720p · seconds=5 · generateAudio=false · refImages=[1 项]");
    expect(i2v.refDeliverySummary).toBe("参考图片：跟随系统（URL） · 参考视频：跟随系统（URL） · 参考音频：跟随系统（URL）");

    const flf = make("first_last_frame");
    expect(flf.body.mode).toBe("first_last");
    expect(flf.body.first_frame_image).toBe("https://cdn.example.com/ref-1.png");
    expect(flf.body.last_frame_image).toBe("https://cdn.example.com/ref-2.png");
    expect(flf.warnings).toEqual([]);

    const omni = make("omni_reference");
    expect(omni.body.mode).toBe("omni_reference");
    expect(omni.body.image_urls).toEqual(["https://cdn.example.com/ref-1.png", "https://cdn.example.com/ref-2.png"]);
    expect(omni.body.video_urls).toEqual(["https://cdn.example.com/ref-1.mp4"]);
    expect(omni.body.audio_urls).toEqual(["https://cdn.example.com/ref-1.mp3"]);
    expect(omni.warnings).toEqual([]);

    const t2v = make("text_to_video");
    expect(t2v.body).not.toHaveProperty("first_frame_image");
    expect(t2v.body).not.toHaveProperty("image_urls");
    expect(t2v.warnings).toEqual([]);

    // 不可选的模式回落默认
    expect(make("video_to_video").videoMode).toBe("image_to_video");
  });

  it("video（ark-video content[]）：按模式角色追加 content 项，role 可被 valueMap 覆盖，omitFalse 跳过 false", () => {
    const baseCm = makeChannelModel({
      capability: "video",
      protocol: "ark-video",
      upstreamModelKey: "doubao-seedance-1-5-pro",
      videoModes: { supported: ["omni_reference", "video_extend"], default: "omni_reference", limits: { omni_reference: { maxImages: 4 } } },
    });
    const preview = buildChannelModelPreview({
      systemRefDelivery: "signed-url",
      channelId: baseCm.channelId,
      baseUrl,
      upstreamModelKey: baseCm.upstreamModelKey,
      capability: baseCm.capability,
      protocol: baseCm.protocol,
      paramSchema: baseCm.paramSchema,
      videoModes: baseCm.videoModes,
      executionConfig: baseCm.executionConfig,
      previewVideoMode: "omni_reference",
    });
    expect(preview.endpointKey).toBe("video.generations");
    expect(preview.url).toBe("https://api.example.com/v1/contents/generations/tasks");
    expect(preview.body).toEqual({
      model: "doubao-seedance-1-5-pro",
      ratio: "16:9",
      resolution: "720p",
      duration: 5,
      content: [
        { type: "text", text: "一只在窗边打盹的橘猫，电影感光线" },
        { type: "image_url", image_url: { url: "https://cdn.example.com/ref-1.png" }, role: "reference_image" },
        { type: "image_url", image_url: { url: "https://cdn.example.com/ref-2.png" }, role: "reference_image" },
        { type: "video_url", video_url: { url: "https://cdn.example.com/ref-1.mp4" }, role: "reference_video" },
        { type: "audio_url", audio_url: { url: "https://cdn.example.com/ref-1.mp3" }, role: "reference_audio" },
      ],
    });
    expect(preview.body).not.toHaveProperty("prompt");
    expect(preview.body).not.toHaveProperty("generate_audio");
    expect(preview.warnings).toEqual([]);

    // 待处理视频按 reference_video 发送，且 role 可由 valueMap 覆盖
    const overrideConfig: ExecutionConfig = {
      ...baseCm.executionConfig,
      mappings: baseCm.executionConfig.mappings.map((m) =>
        m.source === "refVideos" ? { ...m, valueMap: { reference_video: "video_ref" } } : m,
      ),
    };
    const extend = buildChannelModelPreview({
      systemRefDelivery: "signed-url",
      channelId: baseCm.channelId,
      baseUrl,
      upstreamModelKey: baseCm.upstreamModelKey,
      capability: baseCm.capability,
      protocol: baseCm.protocol,
      paramSchema: baseCm.paramSchema,
      videoModes: baseCm.videoModes,
      executionConfig: overrideConfig,
      previewVideoMode: "video_extend",
    });
    expect(extend.body.content).toEqual([
      { type: "text", text: "一只在窗边打盹的橘猫，电影感光线" },
      { type: "video_url", video_url: { url: "https://cdn.example.com/ref-1.mp4" }, role: "video_ref" },
    ]);
    expect(extend.warnings).toEqual([]);

    // generateAudio 为 true 时下发
    const schemaWithAudio = schemaFromPreset("video_standard", {
      ratio: { options: ["16:9"], default: "16:9" },
      resolution: { options: ["720p"], default: "720p" },
      generateAudio: { default: true },
    });
    const withAudio = buildChannelModelPreview({
      systemRefDelivery: "signed-url",
      channelId: baseCm.channelId,
      baseUrl,
      upstreamModelKey: baseCm.upstreamModelKey,
      capability: baseCm.capability,
      protocol: baseCm.protocol,
      paramSchema: schemaWithAudio,
      videoModes: baseCm.videoModes,
      executionConfig: baseCm.executionConfig,
      previewVideoMode: "video_extend",
    });
    expect(withAudio.body.generate_audio).toBe(true);
  });

  it("常量（constants）合并规则与非法 JSON 警告", () => {
    const cm = makeChannelModel({ capability: "text", protocol: "openai-chat", upstreamModelKey: "gpt-4o" });
    const make = (constantsText: string) =>
      buildChannelModelPreview({
        systemRefDelivery: "signed-url",
        channelId: cm.channelId,
        baseUrl,
        upstreamModelKey: cm.upstreamModelKey,
        capability: cm.capability,
        protocol: cm.protocol,
        paramSchema: cm.paramSchema,
        videoModes: null,
        executionConfig: cm.executionConfig,
        constantsText,
      });
    const merged = make('{"top_p": 0.9, "seed": 7}');
    expect(merged.body.top_p).toBe(0.9);
    expect(merged.body.seed).toBe(7);
    expect(merged.body.model).toBe("gpt-4o");
    expect(merged.warnings).toEqual([]);

    expect(make("{bad").warnings).toEqual(["固定字段 JSON 无法解析，预览已忽略。"]);
    expect(make("[1,2]").warnings).toEqual(["固定字段必须是 JSON 对象。"]);
    expect(make("   ").warnings).toEqual([]);
  });

  it("警告：素材源缺映射 / 分支、pair 字段名不完整", () => {
    // byVideoMode 分支目标为空 → 警告；素材源缺映射 → 警告
    const videoCm = makeChannelModel({
      capability: "video",
      protocol: "openai-video",
      upstreamModelKey: "sora-2",
      videoModes: { supported: ["omni_reference"], default: "omni_reference", limits: { omni_reference: { maxImages: 2 } } },
    });
    const config: ExecutionConfig = {
      ...videoCm.executionConfig,
      mappings: videoCm.executionConfig.mappings
        .filter((m) => m.source !== "refVideos" && m.source !== "refAudios")
        .map((m) =>
          m.source === "refImages" && m.kind === "byVideoMode"
            ? { ...m, byVideoMode: { ...(m.byVideoMode ?? {}), omni_reference: { target: "", kind: "array" } } }
            : m,
        ),
    };
    const preview = buildChannelModelPreview({
      systemRefDelivery: "signed-url",
      channelId: videoCm.channelId,
      baseUrl,
      upstreamModelKey: videoCm.upstreamModelKey,
      capability: videoCm.capability,
      protocol: videoCm.protocol,
      paramSchema: videoCm.paramSchema,
      videoModes: videoCm.videoModes,
      executionConfig: config,
      previewVideoMode: "omni_reference",
    });
    expect(preview.warnings).toEqual([
      "视频模式「全能参考」未配置「参考图」的分派分支（或上游字段为空），不会下发。",
      "视频模式「全能参考」需要「参考视频」，但该字段未配置映射，不会下发。",
      "视频模式「全能参考」需要「参考音频」，但该字段未配置映射，不会下发。",
    ]);

    // 三个素材源映射均缺失 → 逐项提示需要但未配置映射
    const noRefs = buildChannelModelPreview({
      systemRefDelivery: "signed-url",
      channelId: videoCm.channelId,
      baseUrl,
      upstreamModelKey: videoCm.upstreamModelKey,
      capability: videoCm.capability,
      protocol: videoCm.protocol,
      paramSchema: videoCm.paramSchema,
      videoModes: videoCm.videoModes,
      executionConfig: {
        ...videoCm.executionConfig,
        mappings: videoCm.executionConfig.mappings.filter((m) => !["refImages", "refVideos", "refAudios"].includes(m.source)),
      },
      previewVideoMode: "omni_reference",
    });
    expect(noRefs.warnings).toEqual([
      "视频模式「全能参考」需要「参考图」，但该字段未配置映射，不会下发。",
      "视频模式「全能参考」需要「参考视频」，但该字段未配置映射，不会下发。",
      "视频模式「全能参考」需要「参考音频」，但该字段未配置映射，不会下发。",
    ]);

    // 顶层 pair 字段名不完整
    const pairCm = makeChannelModel({
      capability: "video",
      protocol: "openai-video",
      upstreamModelKey: "sora-2",
      videoModes: { supported: ["first_last_frame"], default: "first_last_frame", limits: {} },
    });
    const pairMapping: ExecutionMapping = { source: "refImages", target: "", kind: "pair", pair: ["first_frame_image", ""] };
    const pairPreview = buildChannelModelPreview({
      systemRefDelivery: "signed-url",
      channelId: pairCm.channelId,
      baseUrl,
      upstreamModelKey: pairCm.upstreamModelKey,
      capability: pairCm.capability,
      protocol: pairCm.protocol,
      paramSchema: pairCm.paramSchema,
      videoModes: pairCm.videoModes,
      executionConfig: {
        ...pairCm.executionConfig,
        endpoints: { ...pairCm.executionConfig.endpoints },
        constants: {},
        refDelivery: defaultRefDelivery(),
        mappings: [pairMapping],
      },
    });
    expect(pairPreview.body.first_frame_image).toBe("https://cdn.example.com/ref-1.png");
    expect(pairPreview.body).not.toHaveProperty("last_frame_image");
    expect(pairPreview.warnings).toContain("「refImages」的首尾帧字段名未填写完整，不会完整下发。");
    expect(pairPreview.warnings).toContain("前台字段「画幅比例 (ratio)」未配置映射，不会下发到上游。");
  });

  it("参考素材发送方式摘要：覆盖为 Base64 时按类别展示", () => {
    const cm = makeChannelModel({ capability: "image", upstreamModelKey: "seedream-4" });
    const preview = buildChannelModelPreview({
      systemRefDelivery: "signed-url",
      channelId: cm.channelId,
      baseUrl,
      upstreamModelKey: cm.upstreamModelKey,
      capability: cm.capability,
      protocol: cm.protocol,
      paramSchema: cm.paramSchema,
      videoModes: null,
      executionConfig: { ...cm.executionConfig, refDelivery: { image: "base64", video: "inherit", audio: "inherit" } },
    });
    expect(preview.refDeliverySummary).toBe("参考图片：覆盖为 Base64");
    expect(refDeliveryKindsFor("image")).toEqual(["image"]);
    expect(refDeliveryKindsFor("video")).toEqual(["image", "video", "audio"]);
    expect(refDeliveryKindsFor("text")).toEqual(["image", "video", "audio"]);
    expect(normalizeRefDelivery({ image: "url", video: "bogus" })).toEqual({ image: "url", video: "inherit", audio: "inherit" });
  });

  it("参考素材发送方式摘要：inherit 跟随传入的系统默认值", () => {
    const cm = makeChannelModel({ capability: "image", upstreamModelKey: "seedream-4" });
    const base = {
      channelId: cm.channelId,
      baseUrl,
      upstreamModelKey: cm.upstreamModelKey,
      capability: cm.capability,
      protocol: cm.protocol,
      paramSchema: cm.paramSchema,
      videoModes: null,
    };
    const inherited = buildChannelModelPreview({
      ...base,
      executionConfig: cm.executionConfig,
      systemRefDelivery: "base64",
    });
    expect(inherited.refDeliverySummary).toBe("参考图片：跟随系统（Base64）");
    const overridden = buildChannelModelPreview({
      ...base,
      executionConfig: { ...cm.executionConfig, refDelivery: { image: "url", video: "inherit", audio: "inherit" } },
      systemRefDelivery: "base64",
    });
    expect(overridden.refDeliverySummary).toBe("参考图片：覆盖为 URL");
  });

  it("appendContentItems：按模式角色匹配并支持 valueMap 覆盖 role", () => {
    const body: Record<string, unknown> = { content: [] };
    appendContentItems(body, { source: "refImages", target: "image_url", kind: "content[]", valueMap: { last_frame: "end_frame" } }, ["a.png", "b.png"], "first_last_frame");
    expect(body.content).toEqual([
      { type: "image_url", image_url: { url: "a.png" }, role: "first_frame" },
      { type: "image_url", image_url: { url: "b.png" }, role: "end_frame" },
    ]);
    // 目标为空不下发
    const body2: Record<string, unknown> = { content: [] };
    appendContentItems(body2, { source: "refImages", target: "", kind: "content[]" }, ["a.png"], "image_to_video");
    expect(body2.content).toEqual([]);
  });
});

// ── 校验 ──

describe("validateChannelFields / parseChannelHeadersText", () => {
  const valid = { name: " 渠道 ", baseUrl: "https://api.example.com/v1", apiKey: "sk-test-1234567890", proxyUrl: "", headers: [] };

  it("合法输入通过；新建必填 API Key，编辑可留空", () => {
    expect(validateChannelFields(valid, "create")).toBeNull();
    expect(validateChannelFields({ ...valid, apiKey: "" }, "create")).toEqual({ code: "api_key.required" });
    expect(validateChannelFields({ ...valid, apiKey: "" }, "update")).toBeNull();
    expect(validateChannelFields({ ...valid, apiKey: "   " }, "update")).toBeNull();
    expect(validateChannelFields({ ...valid, proxyUrl: "http://127.0.0.1:7890" }, "create")).toBeNull();
  });

  it("名称、地址、代理与请求头约束", () => {
    expect(validateChannelFields({ ...valid, name: "  " }, "create")).toEqual({ code: "name.required" });
    expect(validateChannelFields({ ...valid, name: "x".repeat(65) }, "create")).toEqual({ code: "name.too_long", params: { max: 64 } });
    expect(validateChannelFields({ ...valid, baseUrl: "ftp://a.com" }, "create")).toEqual({ code: "base_url.invalid" });
    expect(validateChannelFields({ ...valid, baseUrl: "https://" }, "create")).toEqual({ code: "base_url.invalid" });
    expect(validateChannelFields({ ...valid, baseUrl: "https://a.com/" + "x".repeat(520) }, "create")).toEqual({ code: "base_url.too_long", params: { max: 512 } });
    expect(validateChannelFields({ ...valid, proxyUrl: "socks5://127.0.0.1:1080" }, "create")).toEqual({ code: "proxy_url.invalid" });
    expect(validateChannelFields({ ...valid, apiKey: "k".repeat(4097) }, "create")).toEqual({ code: "api_key.too_long" });
    expect(validateChannelFields({ ...valid, headers: [{ name: "Host", value: "evil" }] }, "create")).toEqual({ code: "headers.name_forbidden", params: { name: "Host" } });
    expect(validateChannelFields({ ...valid, headers: [{ name: "content-length", value: "1" }] }, "create")).toEqual({ code: "headers.name_forbidden", params: { name: "content-length" } });
    expect(validateChannelFields({ ...valid, headers: [{ name: "X Bad", value: "1" }] }, "create")?.code).toBe("headers.name_invalid");
    expect(validateChannelFields({ ...valid, headers: [{ name: "X-Ok", value: "a\r\nb" }] }, "create")).toEqual({ code: "headers.value_invalid", params: { name: "X-Ok" } });
    expect(validateChannelFields({ ...valid, headers: Array.from({ length: 33 }, (_, i) => ({ name: `X-H${i}`, value: "1" })) }, "create")).toEqual({ code: "headers.too_many", params: { max: 32 } });
    expect(validateChannelFields({ ...valid, headers: [{ name: "X-Ok", value: "Bearer 1" }] }, "create")).toBeNull();
  });

  it("parseChannelHeadersText 解析 JSON 数组文本，形状不符返回 headers.format", () => {
    expect(parseChannelHeadersText("  ")).toEqual({ headers: [] });
    expect(parseChannelHeadersText('[{"name":"X-A","value":"1"}]')).toEqual({ headers: [{ name: "X-A", value: "1" }] });
    expect(parseChannelHeadersText("[oops")).toEqual({ error: { code: "headers.format" } });
    expect(parseChannelHeadersText('{"name":"X-A","value":"1"}')).toEqual({ error: { code: "headers.format" } });
    expect(parseChannelHeadersText('[{"name":"X-A"}]')).toEqual({ error: { code: "headers.format" } });
  });
});

describe("validateChannelModelFields / validateVideoModesInput", () => {
  const textModel = () => {
    const template = buildExecutionTemplate("openai-chat", "text", "gpt-4o");
    return {
      upstreamModelKey: "gpt-4o",
      capability: "text" as const,
      protocol: "openai-chat",
      enabled: true,
      paramSchema: defaultChannelSchema("text", "gpt-4o"),
      videoModes: null,
      textCapabilities: defaultTextCapabilities(),
      executionConfig: template,
    };
  };
  const videoModel = () => ({
    upstreamModelKey: "sora-2",
    capability: "video" as const,
    protocol: "openai-video",
    enabled: true,
    paramSchema: defaultChannelSchema("video", "sora-2"),
    videoModes: defaultVideoModes(),
    executionConfig: buildExecutionTemplate("openai-video", "video", "sora-2"),
  });

  it("合法 text / video 模型通过；协议与能力不匹配、字段非法被拒", () => {
    expect(validateChannelModelFields(textModel())).toBeNull();
    expect(validateChannelModelFields({ ...textModel(), upstreamModelKey: "  " })).toEqual({ code: "channel_model.key_required" });
    expect(validateChannelModelFields({ ...textModel(), upstreamModelKey: "k".repeat(129) })).toEqual({ code: "channel_model.key_too_long", params: { max: 128 } });
    expect(validateChannelModelFields({ ...textModel(), protocol: "openai-image" })).toEqual({ code: "channel_model.protocol_invalid" });
    expect(validateChannelModelFields({ ...textModel(), textCapabilities: null })).toEqual({
      code: "text_capabilities.invalid",
      params: { path: "textCapabilities" },
    });
    expect(validateChannelModelFields({ ...textModel(), videoModes: defaultVideoModes() })).toEqual({ code: "video.modes_not_allowed" });

    const withManaged = { version: 1 as const, fields: [{ key: "videoMode", label: "视频模式", type: "select" as const, options: ["text_to_video"], default: "text_to_video" }] };
    expect(validateChannelModelFields({ ...textModel(), capability: "video", textCapabilities: null, protocol: "openai-video", paramSchema: withManaged, videoModes: defaultVideoModes(), executionConfig: buildExecutionTemplate("openai-video", "video", "m") })?.code).toBe("param.field_invalid");
  });

  it("paramSchema：类型一致性、选项、默认值、范围、步长与重复字段", () => {
    const imageModel = {
      upstreamModelKey: "gpt-image-1",
      capability: "image" as const,
      protocol: "openai-image",
      enabled: true,
      paramSchema: schemaFromPreset("image_standard", {
        ratio: { options: ["1:1"], default: "1:1" },
        resolution: { options: ["1k"], default: "1k" },
      }),
      videoModes: null,
      executionConfig: buildExecutionTemplate("openai-image", "image", "gpt-image-1"),
    };
    const badSelect = schemaFromPreset("image_standard");
    badSelect.fields = [{ key: "ratio", label: "画幅比例", type: "select", options: [], default: "1:1" }];
    expect(validateChannelModelFields({ ...imageModel, paramSchema: badSelect })?.code).toBe("param.options_empty");

    const badDefault = schemaFromPreset("image_standard");
    badDefault.fields = [{ key: "ratio", label: "画幅比例", type: "select", options: ["1:1", "16:9"], default: "3:2" }];
    expect(validateChannelModelFields({ ...imageModel, paramSchema: badDefault })?.code).toBe("param.default_invalid");

    const dupOptions = schemaFromPreset("image_standard");
    dupOptions.fields = [{ key: "quality", label: "质量", type: "segmented", options: ["auto", "auto"], default: "auto" }];
    expect(validateChannelModelFields({ ...imageModel, paramSchema: dupOptions })?.code).toBe("param.options_duplicate");

    const badOptions = schemaFromPreset("image_standard");
    badOptions.fields = [{ key: "quality", label: "质量", type: "segmented", options: ["", "auto"], default: "auto" }];
    expect(validateChannelModelFields({ ...imageModel, paramSchema: badOptions })?.code).toBe("param.options_invalid");

    const video = videoModel();
    const badRange = defaultChannelSchema("video", "sora-2");
    badRange.fields = badRange.fields.map((field) =>
      field.key === "seconds" ? { ...field, min: 2, max: 1, default: 1.5 } : field,
    );
    expect(validateChannelModelFields({ ...video, paramSchema: badRange })?.code).toBe("param.range_invalid");

    const badStep = defaultChannelSchema("video", "sora-2");
    badStep.fields = badStep.fields.map((field) =>
      field.key === "seconds" ? { ...field, step: 0 } : field,
    );
    expect(validateChannelModelFields({ ...video, paramSchema: badStep })?.code).toBe("param.step_invalid");

    const badUnit = defaultChannelSchema("video", "sora-2");
    badUnit.fields = badUnit.fields.map((field) =>
      field.key === "seconds" ? { ...field, unit: 5 as unknown as string } : field,
    );
    expect(validateChannelModelFields({ ...video, paramSchema: badUnit })?.code).toBe("param.schema_invalid");

    const badSwitch = defaultChannelSchema("video", "sora-2");
    badSwitch.fields = badSwitch.fields.map((field) =>
      field.key === "generateAudio" ? { ...field, default: "yes" as unknown as boolean } : field,
    );
    expect(validateChannelModelFields({ ...video, paramSchema: badSwitch })?.code).toBe("param.default_invalid");

    const dupField = defaultChannelSchema("video", "sora-2");
    dupField.fields = [
      ...dupField.fields,
      { key: "generateAudio", label: "生成音频", type: "switch", default: false },
    ];
    expect(validateChannelModelFields({ ...video, paramSchema: dupField })?.code).toBe("param.field_duplicate");

    // 字段 type 必须与规范字段声明一致
    const wrongType = defaultChannelSchema("video", "sora-2");
    wrongType.fields = wrongType.fields.map((field) =>
      field.key === "generateAudio"
        ? { key: "generateAudio", label: "生成音频", type: "select", options: ["a"], default: "a" }
        : field,
    );
    expect(validateChannelModelFields({ ...video, paramSchema: wrongType })).toEqual({
      code: "param.type_invalid",
      params: { field: "生成音频" },
    });
    const wrongImageType = schemaFromPreset("image_standard");
    wrongImageType.fields = [{ key: "ratio", label: "画幅比例", type: "switch", default: false }];
    expect(validateChannelModelFields({ ...imageModel, paramSchema: wrongImageType })).toEqual({
      code: "param.type_invalid",
      params: { field: "画幅比例" },
    });
  });

  it("paramSchema：图片 ratio 仅接受合法数字比例或小写 auto，其他字段 auto / 视频 adaptive 不受影响", () => {
    const imageModelWithRatio = (options: unknown[], def: unknown) => {
      const paramSchema = schemaFromPreset("image_standard");
      paramSchema.fields = [
        { key: "ratio", label: "画幅比例", type: "select", options: options as (string | number)[], default: def as string },
      ];
      return {
        upstreamModelKey: "flux-pro",
        capability: "image" as const,
        protocol: "openai-image",
        enabled: true,
        paramSchema,
        videoModes: null,
        executionConfig: buildExecutionTemplate("openai-image", "image", "flux-pro"),
      };
    };
    expect(validateChannelModelFields(imageModelWithRatio(["1:1", "auto"], "auto"))).toBeNull();
    expect(validateChannelModelFields(imageModelWithRatio(["auto"], "auto"))).toBeNull();
    expect(validateChannelModelFields(imageModelWithRatio(["21:9", "9:21", "1:1"], "21:9"))).toBeNull();
    for (const bad of ["foo", "Auto", "AUTO", "0:1", "16:0", "adaptive", "", "auto ", "4:2", "01:01", " 1:1", "1:1 ", "1：1"]) {
      expect(validateChannelModelFields(imageModelWithRatio(["1:1", bad], "1:1"))).toEqual({
        code: "param.options_invalid",
        params: { field: "画幅比例" },
      });
    }
    expect(validateChannelModelFields(imageModelWithRatio(["1:1", 16], "1:1"))).toEqual({
      code: "param.options_invalid",
      params: { field: "画幅比例" },
    });

    // 非图片 ratio（视频 adaptive）与图片其他字段（quality auto）仍按通用规则合法
    const video = {
      upstreamModelKey: "seedance-2",
      capability: "video" as const,
      protocol: "openai-video",
      enabled: true,
      paramSchema: schemaFromPreset("video_standard", {
        ratio: { options: ["16:9", "adaptive"], default: "adaptive" },
        resolution: { options: ["720p"], default: "720p" },
      }),
      videoModes: defaultVideoModes(),
      executionConfig: buildExecutionTemplate("openai-video", "video", "seedance-2"),
    };
    expect(validateChannelModelFields(video)).toBeNull();
    const quality = schemaFromPreset("image_standard", {
      ratio: { options: ["1:1"], default: "1:1" },
      resolution: { options: ["1k"], default: "1k" },
      quality: { options: ["auto", "high"], default: "auto" },
    });
    expect(
      validateChannelModelFields({
        ...imageModelWithRatio(["1:1"], "1:1"),
        paramSchema: quality,
      }),
    ).toBeNull();
  });

  it("videoModes：video 必填、supported 非空、default ∈ supported、上限范围整数", () => {
    expect(validateVideoModesInput("video", null)).toEqual({ code: "video.modes_required" });
    expect(validateVideoModesInput("video", { supported: [], default: "x" })).toEqual({ code: "video.modes_required" });
    expect(validateVideoModesInput("video", { supported: ["text_to_video"], default: "image_to_video" })).toEqual({ code: "video.default_invalid" });
    expect(validateVideoModesInput("video", { supported: ["omni_reference"], default: "omni_reference", limits: {} })).toBeNull();
    expect(validateVideoModesInput("video", { supported: ["omni_reference"], default: "omni_reference", limits: { omni_reference: { maxImages: 1 } } })).toBeNull();
    expect(validateVideoModesInput("video", { supported: ["omni_reference"], default: "omni_reference", limits: { omni_reference: { maxImages: 31 } } })).toEqual({ code: "video.limit_invalid", params: { mode: "全能参考", min: 1, max: 30 } });
    expect(validateVideoModesInput("video", { supported: ["omni_reference"], default: "omni_reference", limits: { omni_reference: { maxImages: 2.5 } } })?.code).toBe("video.limit_invalid");
    expect(validateVideoModesInput("text", null)).toBeNull();
    expect(validateVideoModesInput("text", defaultVideoModes())).toEqual({ code: "video.modes_not_allowed" });
  });

  it("executionConfig：端点键与取值、常量、重复 source 与未知字段", () => {
    const base = buildExecutionTemplate("openai-chat", "text", "gpt-4o");
    const model = { ...textModel(), executionConfig: base };
    expect(validateChannelModelFields({ ...model, executionConfig: { ...base, endpoints: { "bad.key": "/x" } } })?.code).toBe("exec.endpoint_key_invalid");
    expect(validateChannelModelFields({ ...model, executionConfig: { ...base, endpoints: { "text.completions": "relative/path" } } })?.code).toBe("exec.endpoint_value_invalid");
    expect(validateChannelModelFields({ ...model, executionConfig: { ...base, endpoints: { "text.completions": "https://other.example.com/chat" } } })).toBeNull();
    expect(validateChannelModelFields({ ...model, executionConfig: { ...base, constants: [] as never } })?.code).toBe("exec.constants_invalid");
    expect(validateChannelModelFields({ ...model, executionConfig: { ...base, constants: null as never } })?.code).toBe("exec.constants_invalid");
    expect(validateChannelModelFields({ ...model, executionConfig: { ...base, endpoints: { "text.completions": "/" + "x".repeat(512) } } })?.code).toBe("exec.endpoint_value_invalid");

    const image = makeChannelModel({ capability: "image", upstreamModelKey: "flux-pro" });
    const imageInput = {
      upstreamModelKey: image.upstreamModelKey,
      capability: image.capability,
      protocol: image.protocol,
      enabled: true,
      paramSchema: image.paramSchema,
      videoModes: null,
      executionConfig: image.executionConfig,
    };
    expect(validateChannelModelFields({
      ...imageInput,
      executionConfig: {
        ...image.executionConfig,
        mappings: [...image.executionConfig.mappings, image.executionConfig.mappings[0]!],
      },
    })?.code).toBe("exec.mapping_source_duplicate");
    expect(validateChannelModelFields({ ...imageInput, executionConfig: { ...image.executionConfig, mappings: [{ source: "nope", target: "x", kind: "single" }] } })?.code).toBe("exec.mapping_source_invalid");
    expect(validateChannelModelFields({ ...imageInput, executionConfig: { ...image.executionConfig, mappings: [{ source: "quality", target: "q", kind: "pair", pair: ["a", "b"] }] } })?.code).toBe("exec.mapping_kind_invalid");
    expect(validateChannelModelFields({ ...imageInput, executionConfig: { ...image.executionConfig, mappings: [{ source: "quality", target: "q", kind: "single", valueMap: { a: 1 as unknown as string } }] } })?.code).toBe("exec.mapping_value_map_invalid");
  });

  it("映射结构：图片 / 视频素材类型限制、content[] 布局、pair 与 byVideoMode 分支", () => {
    strictEqual(mappingKindOptionsFor("image", "refImages", "field"), ["array", "array[].image_url", "slot:first"]);
    strictEqual(mappingKindOptionsFor("image", "refImages", "content"), ["array", "array[].image_url", "slot:first"]);
    strictEqual(mappingKindOptionsFor("video", "refImages", "field"), ["array", "array[].image_url", "slot:first", "pair", "byVideoMode"]);
    strictEqual(mappingKindOptionsFor("video", "refImages", "content"), ["content[]"]);
    strictEqual(mappingKindOptionsFor("video", "refVideos", "field"), ["byVideoMode", "array"]);
    strictEqual(mappingKindOptionsFor("video", "refAudios", "field"), ["byVideoMode", "array"]);
    strictEqual(mappingKindOptionsFor("video", "refAudios", "content"), ["content[]"]);
    strictEqual(mappingKindOptionsFor("video", "ratio", "content"), ["single"]);

    // image 的 refImages 使用 content[] → 非法（非 content 布局）
    const imageCm = makeChannelModel({ capability: "image", upstreamModelKey: "seedream-4" });
    strictEqual(
      validateChannelModelFields({
        upstreamModelKey: imageCm.upstreamModelKey,
        capability: "image",
        protocol: "openai-image",
        enabled: true,
        paramSchema: imageCm.paramSchema,
        videoModes: null,
        executionConfig: {
          ...imageCm.executionConfig,
          mappings: imageCm.executionConfig.mappings.map((m) => (m.source === "refImages" ? { ...m, kind: "content[]" } : m)),
        },
      })?.code,
      "exec.content_layout_invalid",
    );

    // ark-video（content 布局）三个素材源必须为 content[]
    const arkCm = makeChannelModel({
      capability: "video",
      protocol: "ark-video",
      upstreamModelKey: "seedance",
      videoModes: defaultVideoModes(),
    });
    const toWrite = (cm: ChannelModelRecord) => ({
      upstreamModelKey: cm.upstreamModelKey,
      capability: cm.capability,
      protocol: cm.protocol,
      enabled: cm.enabled,
      paramSchema: cm.paramSchema,
      videoModes: cm.videoModes,
      executionConfig: cm.executionConfig,
    });
    expect(validateChannelModelFields(toWrite(arkCm))).toBeNull();
    strictEqual(
      validateChannelModelFields({
        ...toWrite(arkCm),
        executionConfig: {
          ...arkCm.executionConfig,
          mappings: arkCm.executionConfig.mappings.map((m) => (m.source === "refImages" ? { ...m, kind: "array" } : m)),
        },
      })?.code,
      "exec.mapping_kind_invalid",
    );

    // 字段布局（openai-video）不得使用 content[]
    const openaiVideo = makeChannelModel({ capability: "video", protocol: "openai-video", upstreamModelKey: "sora", videoModes: defaultVideoModes() });
    expect(validateChannelModelFields(toWrite(openaiVideo))).toBeNull();
    strictEqual(
      validateChannelModelFields({
        ...toWrite(openaiVideo),
        executionConfig: {
          ...openaiVideo.executionConfig,
          mappings: openaiVideo.executionConfig.mappings.map((m) => (m.source === "refImages" ? { ...m, kind: "content[]", byVideoMode: undefined } : m)),
        },
      })?.code,
      "exec.content_layout_invalid",
    );
    // byVideoMode 分支 kind 非法
    strictEqual(
      validateChannelModelFields({
        ...toWrite(openaiVideo),
        executionConfig: {
          ...openaiVideo.executionConfig,
          mappings: openaiVideo.executionConfig.mappings.map((m) =>
            m.source === "refImages" ? { ...m, byVideoMode: { image_to_video: { target: "x", kind: "content[]" } } } : m,
          ),
        },
      })?.code,
      "exec.mapping_branch_invalid",
    );
    // JSON 映射收窄后不再接受 slot:last / role:first-last / refVideos 的 slot:first 与 single / 对象数组 / refAudios 的 single 与对象数组
    const withMapping = (source: string, mapping: ExecutionMapping) => ({
      ...toWrite(openaiVideo),
      executionConfig: {
        ...openaiVideo.executionConfig,
        mappings: openaiVideo.executionConfig.mappings.map((m) => (m.source === source ? mapping : m)),
      },
    });
    strictEqual(
      validateChannelModelFields(withMapping("refImages", { source: "refImages", target: "end_image", kind: "slot:last" }))?.code,
      "exec.mapping_kind_invalid",
    );
    strictEqual(
      validateChannelModelFields(withMapping("refImages", { source: "refImages", target: "frames", kind: "role:first-last" }))?.code,
      "exec.mapping_kind_invalid",
    );
    strictEqual(
      validateChannelModelFields(withMapping("refVideos", { source: "refVideos", target: "video", kind: "single" }))?.code,
      "exec.mapping_kind_invalid",
    );
    strictEqual(
      validateChannelModelFields(withMapping("refVideos", { source: "refVideos", target: "video", kind: "slot:first" }))?.code,
      "exec.mapping_kind_invalid",
    );
    strictEqual(
      validateChannelModelFields(withMapping("refVideos", { source: "refVideos", target: "videos", kind: "array[].video_url" }))?.code,
      "exec.mapping_kind_invalid",
    );
    strictEqual(
      validateChannelModelFields(withMapping("refAudios", { source: "refAudios", target: "audio", kind: "single" }))?.code,
      "exec.mapping_kind_invalid",
    );
    strictEqual(
      validateChannelModelFields(withMapping("refAudios", { source: "refAudios", target: "audios", kind: "array[].audio_url" }))?.code,
      "exec.mapping_kind_invalid",
    );
    // 顶层 pair 长度必须为 2
    strictEqual(
      validateChannelModelFields({
        ...toWrite(openaiVideo),
        executionConfig: {
          ...openaiVideo.executionConfig,
          mappings: openaiVideo.executionConfig.mappings.map((m) =>
            m.source === "refImages" ? { source: "refImages", target: "", kind: "pair", pair: ["only"] } : m,
          ),
        },
      })?.code,
      "exec.mapping_pair_invalid",
    );
  });

  it("映射校验拒绝原型污染路径、非字符串 target 与未知视频模式分支", () => {
    const openaiVideo = makeChannelModel({ capability: "video", protocol: "openai-video", upstreamModelKey: "sora", videoModes: defaultVideoModes() });
    const withRefImagesMapping = (mapping: ExecutionMapping) => ({
      upstreamModelKey: openaiVideo.upstreamModelKey,
      capability: openaiVideo.capability,
      protocol: openaiVideo.protocol,
      enabled: openaiVideo.enabled,
      paramSchema: openaiVideo.paramSchema,
      videoModes: openaiVideo.videoModes,
      executionConfig: {
        ...openaiVideo.executionConfig,
        mappings: openaiVideo.executionConfig.mappings.map((m) => (m.source === "refImages" ? mapping : m)),
      },
    });
    expect(validateChannelModelFields(withRefImagesMapping({ source: "refImages", target: "__proto__.polluted", kind: "array" }))?.code).toBe("exec.mapping_target_invalid");
    expect(validateChannelModelFields(withRefImagesMapping({ source: "refImages", target: "constructor.prototype.polluted", kind: "array" }))?.code).toBe("exec.mapping_target_invalid");
    expect(validateChannelModelFields(withRefImagesMapping({ source: "refImages", target: 123, kind: "array" } as unknown as ExecutionMapping))?.code).toBe("exec.mapping_target_invalid");
    expect(validateChannelModelFields(withRefImagesMapping({ source: "refImages", target: "", kind: "pair", pair: ["__proto__.x", "ok"] }))?.code).toBe("exec.mapping_target_invalid");
    expect(validateChannelModelFields(withRefImagesMapping({
      source: "refImages",
      target: "",
      kind: "byVideoMode",
      byVideoMode: { unknown_mode: { target: "x", kind: "array" } },
    }))?.code).toBe("exec.mapping_branch_invalid");
    expect(validateChannelModelFields(withRefImagesMapping({
      source: "refImages",
      target: "",
      kind: "byVideoMode",
      byVideoMode: { image_to_video: { target: "prototype.polluted", kind: "slot:first" } },
    }))?.code).toBe("exec.mapping_target_invalid");
  });

  it("危险映射路径在请求预览中不会污染 Object.prototype", () => {
    const cm = makeChannelModel({ capability: "image", upstreamModelKey: "seedream-4" });
    const preview = buildChannelModelPreview({
      systemRefDelivery: "signed-url",
      channelId: cm.channelId,
      baseUrl: "https://api.example.com/v1/",
      upstreamModelKey: cm.upstreamModelKey,
      capability: cm.capability,
      protocol: cm.protocol,
      paramSchema: cm.paramSchema,
      videoModes: null,
      executionConfig: {
        ...cm.executionConfig,
        mappings: cm.executionConfig.mappings.map((m) => (m.source === "ratio" ? { ...m, target: "__proto__.polluted" } : m)),
      },
    });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(preview.body).not.toHaveProperty("polluted");
    expect(preview.body.size).toBeUndefined();
  });

  it("resolveChannelModelEndpoint：image.edits 为空白时回落 image.generations", () => {
    const resolved = resolveChannelModelEndpoint({
      capability: "image",
      executionConfig: { endpoints: { "image.generations": "/images/generations", "image.edits": "   " } },
      baseUrl: "https://api.example.com/v1/",
      hasRefImages: true,
    });
    expect(resolved.endpointKey).toBe("image.generations");
    expect(resolved.url).toBe("https://api.example.com/v1/images/generations");
  });

  it("像素尺寸对照：有目标时至少一个有效单元格且所有单元格宽高合法", () => {
    const gpt = makeChannelModel({ capability: "image", upstreamModelKey: "gpt-image-1" });
    const input = {
      upstreamModelKey: gpt.upstreamModelKey,
      capability: "image" as const,
      protocol: "openai-image",
      enabled: true,
      paramSchema: gpt.paramSchema,
      videoModes: null,
    };
    expect(validateChannelModelFields({ ...input, executionConfig: gpt.executionConfig })?.code).toBe("exec.size_table_empty");
    // 无目标时不要求单元格
    expect(
      validateChannelModelFields({
        ...input,
        executionConfig: {
          ...gpt.executionConfig,
          mappings: gpt.executionConfig.mappings.map((m) => (m.source === "ratio" ? { ...m, target: "" } : m)),
        },
      }),
    ).toBeNull();
    // 合法单元格
    expect(
      validateChannelModelFields({
        ...input,
        executionConfig: {
          ...gpt.executionConfig,
          mappings: gpt.executionConfig.mappings.map((m) =>
            m.source === "ratio" ? { ...m, sizeTable: { "1k": { "1:1": { width: 1024, height: 1024 } } } } : m,
          ),
        },
      }),
    ).toBeNull();
    // 宽高越界 / 非整数
    for (const cell of [{ width: 0, height: 1024 }, { width: 1024, height: 16385 }, { width: 10.5, height: 10 }]) {
      strictEqual(
        validateChannelModelFields({
          ...input,
          executionConfig: {
            ...gpt.executionConfig,
            mappings: gpt.executionConfig.mappings.map((m) =>
              m.source === "ratio" ? { ...m, sizeTable: { "1k": { "1:1": cell } } } : m,
            ),
          },
        })?.code,
        "exec.size_cell_invalid",
      );
    }
    // 图片像素表不接受 auto 或未约分 / 非规范比例 key 的单元格
    for (const key of ["auto", "4:2", "01:01", "2:2", "", " 1:1", "1：1"]) {
      strictEqual(
        validateChannelModelFields({
          ...input,
          executionConfig: {
            ...gpt.executionConfig,
            mappings: gpt.executionConfig.mappings.map((m) =>
              m.source === "ratio" ? { ...m, sizeTable: { "1k": { [key]: { width: 1024, height: 1024 } } } } : m,
            ),
          },
        })?.code,
        "exec.size_cell_invalid",
      );
    }
  });
});

describe("validatePublicModelFields / validatePublicModelCode", () => {
  const baseModel = () => ({
    name: "GPT Image 1",
    capability: "image" as const,
    enabled: true,
    description: "说明",
    options: [
      {
        name: "默认",
        description: "",
        tags: ["高清"],
        sortOrder: 1,
        enabled: true,
        routes: [{ channelModelId: "cm_1", priority: 2, weight: 100, enabled: true }],
      },
    ],
  });

  it("合法模型通过；名称、说明与编码校验", () => {
    expect(validatePublicModelFields(baseModel())).toBeNull();
    expect(validatePublicModelFields({ ...baseModel(), options: [] })).toBeNull();
    expect(validatePublicModelFields({ ...baseModel(), name: " " })).toEqual({ code: "public.name_required" });
    expect(validatePublicModelFields({ ...baseModel(), name: "x".repeat(65) })).toEqual({ code: "public.name_too_long", params: { max: 64 } });
    expect(validatePublicModelFields({ ...baseModel(), description: "x".repeat(201) })).toEqual({ code: "public.description_too_long", params: { max: 200 } });
    expect(validatePublicModelCode(" GPT-Image.1 ")).toBeNull();
    expect(validatePublicModelCode("Bad Code")).toEqual({ code: "public.code_invalid" });
    expect(validatePublicModelCode("-start")).toEqual({ code: "public.code_invalid" });
    expect(validatePublicModelCode("")).toEqual({ code: "public.code_invalid" });
    expect(validatePublicModelCode("a".repeat(65))).toEqual({ code: "public.code_invalid" });
  });

  it("按 ASCII 名称推导建议编码，非 ASCII 与无法成码的名称返回 null", () => {
    expect(suggestPublicModelCodeFromName("Seedance 2.0")).toBe("seedance-2.0");
    expect(suggestPublicModelCodeFromName("  GPT Image 1.5  ")).toBe("gpt-image-1.5");
    expect(suggestPublicModelCodeFromName("Sora 2 Pro!")).toBe("sora-2-pro");
    expect(suggestPublicModelCodeFromName("(Pro) Model")).toBe("pro-model");
    expect(suggestPublicModelCodeFromName("Seedance-2.0")).toBe("seedance-2.0");
    expect(suggestPublicModelCodeFromName("v1.2_beta")).toBe("v1.2_beta");
    expect(suggestPublicModelCodeFromName("2.0 model")).toBe("2.0-model");
    expect(suggestPublicModelCodeFromName("视频模型")).toBeNull();
    expect(suggestPublicModelCodeFromName("Seedance 2.0（视频）")).toBeNull();
    expect(suggestPublicModelCodeFromName("   ")).toBeNull();
    expect(suggestPublicModelCodeFromName("!!!")).toBeNull();
    const truncated = suggestPublicModelCodeFromName(`${"a".repeat(63)} b`);
    expect(truncated).toBe("a".repeat(63));
    expect(truncated && validatePublicModelCode(truncated)).toBeNull();
  });

  it("选项与线路校验", () => {
    const withOption = (patch: Record<string, unknown>) => {
      const m = baseModel();
      return { ...m, options: [{ ...m.options[0]!, ...patch }] };
    };
    expect(validatePublicModelFields(withOption({ name: "" }))?.code).toBe("option.name_required");
    expect(validatePublicModelFields(withOption({ name: "x".repeat(41) }))?.code).toBe("option.name_too_long");
    expect(validatePublicModelFields(withOption({ description: "x".repeat(81) }))?.code).toBe("option.description_too_long");
    expect(validatePublicModelFields(withOption({ tags: ["a", "b", "c", "d", "e"] }))?.code).toBe("option.tags_too_many");
    expect(validatePublicModelFields(withOption({ tags: ["123456789"] }))?.code).toBe("option.tag_too_long");
    expect(validatePublicModelFields(withOption({ sortOrder: 0 }))?.code).toBe("option.sort_invalid");
    expect(validatePublicModelFields(withOption({ sortOrder: 10000 }))?.code).toBe("option.sort_invalid");
    expect(validatePublicModelFields(withOption({ sortOrder: 1.5 }))?.code).toBe("option.sort_invalid");
    expect(validatePublicModelFields(withOption({ routes: [] }))?.code).toBe("route.required");

    const dupNames = baseModel();
    dupNames.options = [dupNames.options[0]!, { ...dupNames.options[0]!, name: " 默认 ", routes: [{ channelModelId: "cm_2", priority: 1, weight: 1, enabled: true }] }];
    expect(validatePublicModelFields(dupNames)).toEqual({ code: "option.name_duplicate", params: { name: "默认" } });

    const dupModel = baseModel();
    dupModel.options = [dupModel.options[0]!, { name: "备用", description: "", tags: [], sortOrder: 2, enabled: true, routes: [{ channelModelId: "cm_1", priority: 1, weight: 1, enabled: true }] }];
    expect(validatePublicModelFields(dupModel)).toEqual({ code: "route.duplicate_model" });

    expect(validatePublicModelFields(withOption({ routes: [{ channelModelId: "cm_1", priority: 0, weight: 1, enabled: true }] }))?.code).toBe("route.priority_invalid");
    expect(validatePublicModelFields(withOption({ routes: [{ channelModelId: "cm_1", priority: 1, weight: 0, enabled: true }] }))?.code).toBe("route.weight_invalid");
    expect(validatePublicModelFields(withOption({ routes: [{ channelModelId: "cm_1", priority: 1, weight: 1000001, enabled: true }] }))?.code).toBe("route.weight_invalid");
  });

  it("validatePublicModelFieldsWithLocation 返回首个问题的模型 / 选项 / 线路定位", () => {
    const base = baseModel();
    expect(validatePublicModelFieldsWithLocation(base)).toBeNull();
    expect(validatePublicModelFieldsWithLocation({ ...base, name: " " })).toEqual({
      issue: { code: "public.name_required" },
      optionIndex: null,
      routeIndex: null,
    });
    expect(validatePublicModelFieldsWithLocation({ ...base, description: "x".repeat(201) })).toEqual({
      issue: { code: "public.description_too_long", params: { max: 200 } },
      optionIndex: null,
      routeIndex: null,
    });

    const optionError = baseModel();
    optionError.options = [
      optionError.options[0]!,
      { name: "  ", description: "", tags: [], sortOrder: 2, enabled: true, routes: [{ channelModelId: "cm_2", priority: 1, weight: 100, enabled: true }] },
    ];
    expect(validatePublicModelFieldsWithLocation(optionError)).toEqual({
      issue: { code: "option.name_required" },
      optionIndex: 1,
      routeIndex: null,
    });

    const routeRequired = baseModel();
    routeRequired.options = [
      routeRequired.options[0]!,
      { name: "备用", description: "", tags: [], sortOrder: 2, enabled: true, routes: [] },
    ];
    expect(validatePublicModelFieldsWithLocation(routeRequired)).toEqual({
      issue: { code: "route.required", params: { option: "备用" } },
      optionIndex: 1,
      routeIndex: null,
    });

    const priorityError = baseModel();
    priorityError.options = [
      priorityError.options[0]!,
      {
        name: "备用",
        description: "",
        tags: [],
        sortOrder: 2,
        enabled: true,
        routes: [
          { channelModelId: "cm_2", priority: 1, weight: 100, enabled: true },
          { channelModelId: "cm_3", priority: 0, weight: 100, enabled: true },
        ],
      },
    ];
    expect(validatePublicModelFieldsWithLocation(priorityError)).toEqual({
      issue: { code: "route.priority_invalid" },
      optionIndex: 1,
      routeIndex: 1,
    });

    const weightError = baseModel();
    weightError.options = [
      weightError.options[0]!,
      {
        name: "备用",
        description: "",
        tags: [],
        sortOrder: 2,
        enabled: true,
        routes: [
          { channelModelId: "cm_2", priority: 1, weight: 100, enabled: true },
          { channelModelId: "cm_3", priority: 1, weight: 0, enabled: true },
        ],
      },
    ];
    expect(validatePublicModelFieldsWithLocation(weightError)).toEqual({
      issue: { code: "route.weight_invalid" },
      optionIndex: 1,
      routeIndex: 1,
    });

    const duplicateError = baseModel();
    duplicateError.options = [
      duplicateError.options[0]!,
      {
        name: "备用",
        description: "",
        tags: [],
        sortOrder: 2,
        enabled: true,
        routes: [{ channelModelId: "cm_1", priority: 1, weight: 100, enabled: true }],
      },
    ];
    expect(validatePublicModelFieldsWithLocation(duplicateError)).toEqual({
      issue: { code: "route.duplicate_model" },
      optionIndex: 1,
      routeIndex: 0,
    });
  });
});

function strictEqual<T>(actual: T, expected: T): void {
  expect(actual).toEqual(expected);
}

describe("文本模型能力契约", () => {
  const capsWith = (patch: Partial<ReturnType<typeof defaultTextCapabilities>> = {}) => ({
    ...defaultTextCapabilities(),
    ...patch,
  });
  const enabledAll = () => {
    const caps = defaultTextCapabilities();
    caps.input.images = { maxImages: 4, maxImageBytes: 8 * 1024 * 1024 };
    caps.input.videos = { maxVideos: 2, maxVideoBytes: 100 * 1024 * 1024 };
    caps.input.audios = { maxAudios: 2, maxAudioBytes: 8 * 1024 * 1024 };
    caps.thinking = {
      adapter: "openai-effort",
      levels: ["off", "low", "medium", "high"],
      default: "medium",
      options: { field: "reasoning_effort", off: "omit", values: { high: "high" } },
    };
    return caps;
  };

  it("默认值；严格解析接受完整对象并拒绝未知字段、越界、互斥与非法版本", () => {
    expect(defaultTextCapabilities()).toEqual({
      version: 1,
      input: {
        images: { maxImages: 0, maxImageBytes: 0 },
        videos: { maxVideos: 0, maxVideoBytes: 0 },
        audios: { maxAudios: 0, maxAudioBytes: 0 },
      },
      limits: { contextWindowTokens: 128000, maxOutputTokens: 16384 },
      thinking: { adapter: "none", levels: [], default: "" },
      request: { audioInput: "input_audio" },
    });
    const caps = enabledAll();
    expect(normalizeTextCapabilities(caps, { protocol: "openai-chat" })).toEqual(caps);
    expect(normalizeTextCapabilities({ ...caps, request: undefined })).toMatchObject({
      request: { audioInput: "input_audio" },
    });
    expect(
      normalizeTextCapabilities({ ...caps, thinking: { adapter: "none", levels: [], default: "", preset: "" } })?.thinking,
    ).toEqual({ adapter: "none", levels: [], default: "" });
    const bads: unknown[] = [
      null,
      undefined,
      {},
      { ...caps, version: 2 },
      { ...caps, extra: true },
      { ...caps, input: { ...caps.input, images: { maxImages: 0, maxImageBytes: 1 } } },
      { ...caps, input: { ...caps.input, images: { maxImages: 1, maxImageBytes: 0 } } },
      { ...caps, input: { ...caps.input, images: { maxImages: 17, maxImageBytes: 1024 } } },
      { ...caps, input: { ...caps.input, videos: { maxVideos: 5, maxVideoBytes: 1024 } } },
      { ...caps, input: { ...caps.input, audios: { maxAudios: 1, maxAudioBytes: 30 * 1024 * 1024 + 1 } } },
      { ...caps, limits: { contextWindowTokens: 4096, maxOutputTokens: 4096 } },
      { ...caps, limits: { contextWindowTokens: 128000, maxOutputTokens: 127000 } },
      { ...caps, request: { audioInput: "bad" } },
      { ...caps, request: { audioInput: "input_audio", extra: true } },
      { ...caps, thinking: { adapter: "none", levels: ["off"], default: "" } },
      { ...caps, thinking: { adapter: "openai-effort", levels: ["off"], default: "" } },
      { ...caps, thinking: { adapter: "openai-effort", levels: ["off", "medium"], default: "medium" } },
      { ...caps, thinking: { adapter: "openai-effort", levels: ["off", "medium"], default: "", options: { field: "bad", off: "omit" } } },
      { ...caps, thinking: { adapter: "openai-effort", levels: ["off", "medium"], default: "", options: { field: "reasoning_effort", off: "omit", values: { high: "x" } } } },
      { ...caps, thinking: { adapter: "model-suffix", levels: ["off", "medium"], default: "", options: { suffixes: {} } } },
      { ...caps, thinking: { adapter: "openai-effort", levels: ["off", "medium"], default: "", preset: "unknown", options: { field: "reasoning_effort", off: "omit" } } },
      { ...caps, thinking: { adapter: "openai-effort", levels: ["off", "medium"], default: "", preset: "", options: { field: "reasoning_effort", off: "omit" } } },
    ];
    for (const bad of bads) expect(normalizeTextCapabilities(bad, { protocol: "openai-chat" })).toBeNull();
  });

  it("预设均可解析；协议不支持适配器时校验失败", () => {
    for (const preset of TEXT_THINKING_PRESETS) {
      const caps = capsWith({
        thinking: {
          preset: preset.id,
          adapter: preset.adapter,
          levels: [...preset.levels],
          default: preset.default,
          ...(preset.options ? { options: JSON.parse(JSON.stringify(preset.options)) } : {}),
        },
      });
      expect(normalizeTextCapabilities(caps, { protocol: "openai-chat" })?.thinking.adapter).toBe(preset.adapter);
      expect(normalizeTextCapabilities(caps, { protocol: "other" })).toBeNull();
    }
  });

  it("交集逐模态取最小、limits 取最小、thinking 取档位交集；只剩 off 视为不支持", () => {
    const a = enabledAll();
    const b = enabledAll();
    b.input.images = { maxImages: 2, maxImageBytes: 4 * 1024 * 1024 };
    b.limits = { contextWindowTokens: 64000, maxOutputTokens: 8000 };
    b.thinking = { adapter: "openai-effort", levels: ["off", "high", "max"], default: "high", options: { field: "reasoning_effort", off: "omit" } };
    const intersection = intersectTextCapabilities([a, b]);
    expect(intersection.input.images).toEqual({ maxImages: 2, maxImageBytes: 4 * 1024 * 1024 });
    expect(intersection.input.videos).toEqual(a.input.videos);
    expect(intersection.limits).toEqual({ contextWindowTokens: 64000, maxOutputTokens: 8000 });
    expect(intersection.thinking).toEqual({ levels: ["off", "high"], default: "" });

    const onlyOffA = capsWith({ thinking: { adapter: "openai-effort", levels: ["off", "low"], default: "", options: { field: "reasoning_effort", off: "omit" } } });
    const onlyOffB = capsWith({ thinking: { adapter: "openai-effort", levels: ["off", "high"], default: "", options: { field: "reasoning_effort", off: "omit" } } });
    expect(intersectTextCapabilities([onlyOffA, onlyOffB]).thinking).toEqual({ levels: [], default: "" });
    expect(intersectTextCapabilities([a, null])).toEqual({
      input: {
        images: { maxImages: 0, maxImageBytes: 0 },
        videos: { maxVideos: 0, maxVideoBytes: 0 },
        audios: { maxAudios: 0, maxAudioBytes: 0 },
      },
      limits: { contextWindowTokens: 128000, maxOutputTokens: 16384 },
      thinking: { levels: [], default: "" },
    });
    expect(minTextInputBudget([a, b])).toBe(51904);
    expect(textInputBudget({ contextWindowTokens: 128000, maxOutputTokens: 16384 })).toBe(106496);
  });

  it("三类素材数量门控：0 不限制，超出 / 关闭拒绝", () => {
    const caps = enabledAll();
    expect(textCapabilitiesSatisfyInput(caps, {})).toBe(true);
    expect(textCapabilitiesSatisfyInput(null, { images: 0 })).toBe(true);
    expect(textCapabilitiesSatisfyInput(null, { images: 1 })).toBe(false);
    expect(textCapabilitiesSatisfyInput(caps, { images: 4, videos: 2, audios: 2 })).toBe(true);
    expect(textCapabilitiesSatisfyInput(caps, { videos: 3 })).toBe(false);
    expect(textCapabilitiesSatisfyInput(caps, { audios: 1 })).toBe(true);
    expect(textCapabilitiesSatisfyInput(
      { ...caps, input: { ...caps.input, images: { maxImages: Number.NaN, maxImageBytes: 1 } } },
      { images: 1 },
    )).toBe(false);
  });

  it("渠道模型校验：text 必填合法对象；非 text 只接受 null/缺省；保留键冲突被拒", () => {
    const validText = {
      upstreamModelKey: "gpt-4o",
      capability: "text" as const,
      protocol: "openai-chat",
      enabled: true,
      paramSchema: defaultChannelSchema("text", "gpt-4o"),
      videoModes: null,
      textCapabilities: defaultTextCapabilities(),
      executionConfig: buildExecutionTemplate("openai-chat", "text", "gpt-4o"),
    };
    expect(validateChannelModelFields(validText)).toBeNull();
    expect(validateChannelModelFields({ ...validText, textCapabilities: undefined })).toEqual({
      code: "text_capabilities.invalid",
      params: { path: "textCapabilities" },
    });
    expect(validateChannelModelFields({ ...validText, textCapabilities: enabledAll() })).toBeNull();
    expect(validateChannelModelFields({
      ...validText,
      paramSchema: {
        version: 1,
        fields: [{ key: "temperature", label: "温度", type: "slider", min: 0, max: 2, step: 0.1, default: 0.7 }],
      },
    })).toEqual({ code: "param.field_invalid", params: { key: "temperature" } });

    const withCustom = (key: string) => ({
      version: 1 as const,
      fields: [],
      customFields: [{ key, labelZh: "参数", labelEn: "Param", type: "text" as const, default: "", maxLength: 16 }],
    });
    expect(validateChannelModelFields({ ...validText, paramSchema: withCustom("max_tokens") })).toEqual({
      code: "custom_param.key_reserved",
      params: { key: "max_tokens" },
    });
    expect(validateChannelModelFields({
      ...validText,
      textCapabilities: enabledAll(),
      paramSchema: withCustom("reasoning_effort"),
    })).toEqual({ code: "custom_param.key_reserved", params: { key: "reasoning_effort" } });
    expect(validateChannelModelFields({
      ...validText,
      textCapabilities: enabledAll(),
      executionConfig: { ...validText.executionConfig, constants: { reasoning_effort: "high" } },
    })).toEqual({ code: "exec.constants_reserved", params: { key: "reasoning_effort" } });

    const imageModel = makeChannelModel({ capability: "image", upstreamModelKey: "flux-pro" });
    const imageWrite = {
      upstreamModelKey: imageModel.upstreamModelKey,
      capability: imageModel.capability,
      protocol: imageModel.protocol,
      enabled: true,
      paramSchema: imageModel.paramSchema,
      videoModes: null,
      executionConfig: imageModel.executionConfig,
    };
    expect(validateChannelModelFields({ ...imageWrite, textCapabilities: defaultTextCapabilities() })).toEqual({
      code: "text_capabilities.invalid",
      params: { path: "textCapabilities" },
    });
    expect(validateChannelModelFields({ ...imageWrite, textCapabilities: null })).toBeNull();
  });

  it("思考档位解析：auto / deep / 不支持档位 / off / 必须思考模型", () => {
    const caps = enabledAll();
    expect(resolveTextThinkingLevel(caps.thinking, "auto")).toBe("medium");
    expect(resolveTextThinkingLevel(caps.thinking, "deep")).toBe("high");
    expect(resolveTextThinkingLevel(caps.thinking, "off")).toBe("off");
    expect(resolveTextThinkingLevel(caps.thinking, "max")).toBe("high");
    expect(resolveTextThinkingLevel(caps.thinking, "minimal")).toBe("low");
    expect(resolveTextThinkingLevel({ ...caps.thinking, default: "" }, "auto")).toBe("");
    expect(resolveTextThinkingLevel({ ...caps.thinking, levels: ["low", "medium", "high"], default: "medium" }, "off")).toBe("low");
    expect(resolveTextThinkingLevel({ ...caps.thinking, levels: ["off", "max"], default: "" }, "deep")).toBe("max");
    expect(textReservedKeys(caps.thinking)).toEqual(expect.arrayContaining(["max_tokens", "max_completion_tokens", "reasoning_effort"]));
  });

  it("统一文本构建器：内容段顺序、音频方言、max_tokens、思考写入与保留键跳过", () => {
    const caps = enabledAll();
    caps.thinking = { adapter: "openai-effort", levels: ["off", "low", "high"], default: "", options: { field: "reasoning_effort", off: "none", values: { high: "xhigh" } } };
    const executionConfig = buildExecutionTemplate("openai-chat", "text", "gpt-4o");
    executionConfig.constants = { max_tokens: 1, reasoning_effort: "stale", foo: "bar" };
    const body = buildTextRequestBody({
      textCapabilities: caps,
      executionConfig,
      protocol: "openai-chat",
      upstreamModelKey: "gpt-4o",
      prompt: "hello",
      refs: {
        images: ["https://example.test/a.png"],
        videos: ["https://example.test/v.mp4"],
        audios: [{ data: "UklGRg==", format: "wav" }],
      },
      thinkingLevel: "high",
    });
    const messages = body.messages as Array<{ content: Array<{ type: string }> }>;
    expect(messages[0]!.content.map((part) => part.type)).toEqual(["text", "image_url", "video_url", "input_audio"]);
    expect(body.max_tokens).toBe(16384);
    expect(body.reasoning_effort).toBe("xhigh");
    expect(body.foo).toBe("bar");
    expect(body.constants).toBeUndefined();
    expect(body).not.toHaveProperty("stream");

    const audioUrlBody = buildTextRequestBody({
      textCapabilities: { ...caps, request: { audioInput: "audio_url" } },
      executionConfig: buildExecutionTemplate("openai-chat", "text", "gpt-4o"),
      protocol: "openai-chat",
      upstreamModelKey: "gpt-4o",
      prompt: "hi",
      refs: { audios: ["https://example.test/a.mp3"] },
      thinkingLevel: "off",
    });
    const audioParts = (audioUrlBody.messages as Array<{ content: Array<Record<string, unknown>> }>)[0]!.content;
    expect(audioParts[1]).toEqual({ type: "audio_url", audio_url: { url: "https://example.test/a.mp3" } });
    expect(audioUrlBody.reasoning_effort).toBe("none");

    const suffixCaps = capsWith({ thinking: { adapter: "model-suffix", levels: ["off", "medium"], default: "off", options: { suffixes: { medium: "-thinking" } } } });
    const suffixBody = buildTextRequestBody({
      textCapabilities: suffixCaps,
      executionConfig: buildExecutionTemplate("openai-chat", "text", "gpt-4o"),
      protocol: "openai-chat",
      upstreamModelKey: "gpt-4o",
      prompt: "hi",
      thinkingLevel: "medium",
    });
    expect(suffixBody.model).toBe("gpt-4o-thinking");
  });
});
