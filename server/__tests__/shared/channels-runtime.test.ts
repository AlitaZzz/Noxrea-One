/**
 * shared/channels 平台运行时纯函数测试（specs/platform/admin-channels-models.md 规则 12/01900000-0000-7000-8000-00000000000d/15/17）：
 * 用户可用线路过滤、端点 / 轮询地址解析、运行时请求体构建、视频模式与素材判定、
 * 参数 schema 严格规范化（默认值 / 越界 / 未知键 / 非法选项与布尔）。
 */
import { describe, expect, it } from "vitest";

import {
  buildChannelModelRequestBody,
  buildExecutionTemplate,
  defaultChannelSchema,
  defaultTextCapabilities,
  liveVideoModeKeys,
  normalizeSchemaParams,
  parameterFieldsOf,
  resolveChannelModelEndpoint,
  resolveChannelModelPollUrl,
  resolveDisplayVideoMode,
  resolveVideoSubmissionMode,
  schemaAllowsRefImages,
  userAvailableRoutesOfOption,
  videoMaterialCounts,
  videoModeMatchesMaterials,
  videoModeSelectableForMaterials,
  type ChannelModelRecord,
  type ChannelRecord,
  type ExecutionConfig,
  type ExecutionRouteRecord,
  type ModelOptionRecord,
  type ParamSchema,
  type VideoModes,
} from "@leosa/shared/channels";

function channel(id: string, enabled = true): ChannelRecord {
  return {
    id,
    name: id,
    baseUrl: `https://${id}.test/v1`,
    apiKeyMask: "***",
    hasApiKey: true,
    enabled,
    proxyUrl: "",
    headers: [],
    catalog: [],
    catalogSyncedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function channelModel(input: {
  id: string;
  channelId: string;
  capability: ChannelModelRecord["capability"];
  protocol: string;
  enabled?: boolean;
}): ChannelModelRecord {
  return {
    id: input.id,
    channelId: input.channelId,
    upstreamModelKey: `upstream-${input.id}`,
    capability: input.capability,
    protocol: input.protocol,
    enabled: input.enabled ?? true,
    paramSchema: defaultChannelSchema(input.capability, `upstream-${input.id}`),
    videoModes: input.capability === "video" ? { supported: ["text_to_video"], default: "text_to_video", limits: {} } : null,
    textCapabilities: input.capability === "text" ? defaultTextCapabilities() : null,
    executionConfig: buildExecutionTemplate(input.protocol, input.capability, `upstream-${input.id}`),
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function route(id: string, channelModelId: string, enabled = true): ExecutionRouteRecord {
  return { id, channelModelId, priority: 1, weight: 1, enabled };
}

function option(routes: ExecutionRouteRecord[], enabled = true): Pick<ModelOptionRecord, "enabled" | "routes"> {
  return { enabled, routes };
}

const FULL_VIDEO_MODES: VideoModes = {
  supported: ["text_to_video", "image_to_video", "first_last_frame", "omni_reference"],
  default: "image_to_video",
  limits: { omni_reference: { maxImages: 3 } },
};

describe("userAvailableRoutesOfOption", () => {
  const graph = {
    channels: [channel("ch-1"), channel("ch-off", false)],
    channelModels: [
      channelModel({ id: "cm-live", channelId: "ch-1", capability: "image", protocol: "openai-image" }),
      channelModel({ id: "cm-planned", channelId: "ch-1", capability: "image", protocol: "ark-image" }),
      channelModel({ id: "cm-off", channelId: "ch-1", capability: "image", protocol: "openai-image", enabled: false }),
      channelModel({ id: "cm-video", channelId: "ch-1", capability: "video", protocol: "openai-video" }),
      channelModel({ id: "cm-disabled-channel", channelId: "ch-off", capability: "image", protocol: "openai-image" }),
    ],
  };

  it("仅保留生效且协议为 live 的线路", () => {
    const result = userAvailableRoutesOfOption(
      option([
        route("r-live", "cm-live"),
        route("r-planned", "cm-planned"),
        route("r-cm-off", "cm-off"),
        route("r-video", "cm-video"),
        route("r-route-off", "cm-live", false),
        route("r-channel-off", "cm-disabled-channel"),
      ]),
      "image",
      graph,
    );
    expect(result.map((r) => r.id)).toEqual(["r-live"]);
  });

  it("选项停用或缺少线路时返回空", () => {
    expect(userAvailableRoutesOfOption(option([route("r-live", "cm-live")], false), "image", graph)).toEqual([]);
    expect(userAvailableRoutesOfOption(option([]), "image", graph)).toEqual([]);
  });
});

describe("resolveChannelModelEndpoint", () => {
  const endpoints: ExecutionConfig["endpoints"] = {
    "image.generations": "/images/generations",
    "image.edits": "/images/edits",
    "video.generations": "https://upstream.test/v2/videos",
    "text.completions": "chat/completions",
  };

  it("image 仅在带参考图且配置了 image.edits 时选择 edits", () => {
    expect(
      resolveChannelModelEndpoint({ capability: "image", executionConfig: { endpoints }, baseUrl: "https://api.test/v1/", hasRefImages: false }),
    ).toMatchObject({ endpointKey: "image.generations", url: "https://api.test/v1/images/generations" });
    expect(
      resolveChannelModelEndpoint({ capability: "image", executionConfig: { endpoints }, baseUrl: "https://api.test/v1", hasRefImages: true }),
    ).toMatchObject({ endpointKey: "image.edits", url: "https://api.test/v1/images/edits" });
    expect(
      resolveChannelModelEndpoint({
        capability: "image",
        executionConfig: { endpoints: { "image.generations": "/images/generations", "image.edits": "" } },
        baseUrl: "https://api.test/v1",
        hasRefImages: true,
      }),
    ).toMatchObject({ endpointKey: "image.generations", url: "https://api.test/v1/images/generations" });
  });

  it("video / text 使用固定端点键；绝对地址原样保留，相对路径补斜杠拼接", () => {
    expect(
      resolveChannelModelEndpoint({ capability: "video", executionConfig: { endpoints }, baseUrl: "https://api.test/v1" }),
    ).toMatchObject({ endpointKey: "video.generations", url: "https://upstream.test/v2/videos" });
    expect(
      resolveChannelModelEndpoint({ capability: "text", executionConfig: { endpoints }, baseUrl: "https://api.test/v1/" }),
    ).toMatchObject({ endpointKey: "text.completions", url: "https://api.test/v1/chat/completions" });
  });

  it("端点缺失或为空时返回空 url 与 endpointKey", () => {
    expect(
      resolveChannelModelEndpoint({ capability: "video", executionConfig: { endpoints: {} }, baseUrl: "https://api.test/v1" }),
    ).toEqual({ endpointKey: "video.generations", endpointPath: "", url: "" });
    expect(
      resolveChannelModelEndpoint({
        capability: "text",
        executionConfig: { endpoints: { "text.completions": "   " } },
        baseUrl: "https://api.test/v1",
      }).url,
    ).toBe("");
  });
});

describe("resolveChannelModelPollUrl", () => {
  it("绝对地址替换占位符且不改写 baseUrl", () => {
    expect(
      resolveChannelModelPollUrl({
        baseUrl: "https://api.test/v1",
        upstreamTaskId: "task-9",
        upstreamModelKey: "sora-2",
        protocol: "openai-video",
        endpointValue: "https://poll.test/jobs/{task_id}?model={model}",
      }),
    ).toBe("https://poll.test/jobs/task-9?model=sora-2");
  });

  it("含占位符的相对路径拼 baseUrl 并填充", () => {
    expect(
      resolveChannelModelPollUrl({
        baseUrl: "https://api.test/v1/",
        upstreamTaskId: "t-1",
        upstreamModelKey: "m",
        protocol: "openai-image",
        endpointValue: "/tasks/{task_id}",
      }),
    ).toBe("https://api.test/v1/tasks/t-1");
  });

  it("纯路径补 /<upstreamTaskId>", () => {
    expect(
      resolveChannelModelPollUrl({
        baseUrl: "https://api.test/v1",
        upstreamTaskId: "t-2",
        protocol: "openai-video",
        endpointValue: "poll/jobs",
      }),
    ).toBe("https://api.test/v1/poll/jobs/t-2");
  });

  it("配置为空时回落协议默认 /tasks/{task_id}", () => {
    expect(
      resolveChannelModelPollUrl({ baseUrl: "https://api.test/v1", upstreamTaskId: "t-3", protocol: "openai-video", endpointValue: "" }),
    ).toBe("https://api.test/v1/tasks/t-3");
    expect(
      resolveChannelModelPollUrl({ baseUrl: "https://api.test/v1", upstreamTaskId: "t-4", protocol: "openai-image", endpointValue: null }),
    ).toBe("https://api.test/v1/tasks/t-4");
  });
});

describe("buildChannelModelRequestBody（运行时输入）", () => {
  it("text openai-chat：固定字段、模型、提示词与常量写入，旧文本参数不再由前台 schema 映射", () => {
    const executionConfig = buildExecutionTemplate("openai-chat", "text", "gpt-4o");
    executionConfig.constants = { temperature: 0.1, custom: "keep" };
    const result = buildChannelModelRequestBody({
      capability: "text",
      protocol: "openai-chat",
      upstreamModelKey: "gpt-4o",
      executionConfig,
      prompt: "你好",
      values: { temperature: 0.5, maxTokens: 512, stream: true },
    });
    expect(result.videoMode).toBeNull();
    expect(result.body).toEqual({
      temperature: 0.1,
      custom: "keep",
      model: "gpt-4o",
      messages: [{ role: "user", content: "你好" }],
      max_tokens: 16384,
    });
    expect(result.warnings).toEqual([]);
  });

  it("text openai-chat：带参考图时用户消息内容为 text + image_url 数组", () => {
    const executionConfig = buildExecutionTemplate("openai-chat", "text", "gpt-4o");
    const result = buildChannelModelRequestBody({
      capability: "text",
      protocol: "openai-chat",
      upstreamModelKey: "gpt-4o",
      executionConfig,
      prompt: "看图",
      values: { stream: false, refImages: ["https://cdn.test/a.png", "https://cdn.test/b.png"] },
    });
    expect(result.body.messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "看图" },
          { type: "image_url", image_url: { url: "https://cdn.test/a.png" } },
          { type: "image_url", image_url: { url: "https://cdn.test/b.png" } },
        ],
      },
    ]);
  });

  it("缺少 upstreamModelKey 时 model 回落 upstream-model", () => {
    const executionConfig = buildExecutionTemplate("openai-chat", "text", "");
    const result = buildChannelModelRequestBody({
      capability: "text",
      protocol: "openai-chat",
      upstreamModelKey: "",
      executionConfig,
      prompt: "p",
      values: {},
    });
    expect(result.body.model).toBe("upstream-model");
  });

  it("image：auto 自动尺寸在 ratio / pixels 两种模式下跳过像素表与 valueMap，原样写入映射目标", () => {
    const schema: ParamSchema = {
      version: 1,
      fields: [
        { key: "resolution", label: "清晰度", type: "select", options: ["1k"], default: "1k" },
        { key: "ratio", label: "画幅比例", type: "select", options: ["1:1", "auto"], default: "auto" },
        { key: "quality", label: "质量", type: "select", options: ["auto", "high"], default: "auto" },
        { key: "n", label: "数量", type: "segmented", options: [1], default: 1 },
        { key: "refImages", label: "参考图", type: "refImages" },
      ],
    };
    const values = { resolution: "1k", ratio: "auto", quality: "auto", n: 1, refImages: [] };

    const pixelsConfig: ExecutionConfig = buildExecutionTemplate("openai-image", "image", "gpt-image-1");
    pixelsConfig.mappings = pixelsConfig.mappings.map((m) =>
      m.source === "ratio"
        ? {
            ...m,
            sizeTable: { "1k": { "1:1": { width: 1024, height: 1024 } } },
            valueMap: { auto: "1024x1024" },
          }
        : m,
    );
    const pixels = buildChannelModelRequestBody({
      capability: "image",
      protocol: "openai-image",
      upstreamModelKey: "gpt-image-1",
      paramSchema: schema,
      executionConfig: pixelsConfig,
      prompt: "画一只猫",
      values,
    });
    expect(pixels.body.size).toBe("auto");
    expect(pixels.warnings).toEqual([]);

    // 像素表含残留 auto 单元格也不报不完整警告
    const staleAutoConfig: ExecutionConfig = {
      ...pixelsConfig,
      mappings: pixelsConfig.mappings.map((m) =>
        m.source === "ratio"
          ? { ...m, sizeTable: { "1k": { "1:1": { width: 1024, height: 1024 }, auto: { width: 0, height: 0 } } } }
          : m,
      ),
    };
    expect(
      buildChannelModelRequestBody({
        capability: "image",
        protocol: "openai-image",
        upstreamModelKey: "gpt-image-1",
        paramSchema: schema,
        executionConfig: staleAutoConfig,
        prompt: "画一只猫",
        values,
      }).warnings,
    ).toEqual([]);

    const ratioConfig: ExecutionConfig = buildExecutionTemplate("openai-image", "image", "seedream-4");
    ratioConfig.mappings = ratioConfig.mappings.map((m) =>
      m.source === "ratio" ? { ...m, target: "aspect_ratio", valueMap: { auto: "1:1" } } : m,
    );
    const ratio = buildChannelModelRequestBody({
      capability: "image",
      protocol: "openai-image",
      upstreamModelKey: "seedream-4",
      paramSchema: schema,
      executionConfig: ratioConfig,
      prompt: "画一只猫",
      values,
    });
    expect(ratio.body.aspect_ratio).toBe("auto");
    expect(ratio.body).not.toHaveProperty("size");
    expect(ratio.warnings).toEqual([]);

    // 映射 target 为空时按既有规则不下发并给出未映射警告
    const unmappedConfig: ExecutionConfig = {
      ...ratioConfig,
      mappings: ratioConfig.mappings.map((m) => (m.source === "ratio" ? { ...m, target: "" } : m)),
    };
    const unmapped = buildChannelModelRequestBody({
      capability: "image",
      protocol: "openai-image",
      upstreamModelKey: "seedream-4",
      paramSchema: schema,
      executionConfig: unmappedConfig,
      prompt: "画一只猫",
      values,
    });
    expect(unmapped.body).not.toHaveProperty("aspect_ratio");
    expect(unmapped.body).not.toHaveProperty("size");
    expect(unmapped.warnings.some((w) => w.includes("ratio") && w.includes("未配置映射"))).toBe(true);
  });

  it("image：pixels 模式仅按实际提交的 ratio / resolution 换算，缺失字段不回落规范默认值也不发未覆盖警告", () => {
    const executionConfig = buildExecutionTemplate("openai-image", "image", "gpt-image-1");
    const pixelsConfig: ExecutionConfig = {
      ...executionConfig,
      mappings: executionConfig.mappings.map((m) =>
        m.source === "ratio"
          ? { ...m, sizeTable: { "1k": { "1:1": { width: 1024, height: 1024 } } } }
          : m,
      ),
    };

    // schema 仅开放 ratio（没有 resolution 字段 / 值）：不下发 size，也不因规范化默认 1k 报未覆盖 16:9
    const ratioOnlySchema: ParamSchema = {
      version: 1,
      fields: [{ key: "ratio", label: "画幅比例", type: "select", options: ["1:1", "16:9"], default: "1:1" }],
    };
    const noResolution = buildChannelModelRequestBody({
      capability: "image",
      protocol: "openai-image",
      upstreamModelKey: "gpt-image-1",
      paramSchema: ratioOnlySchema,
      executionConfig: pixelsConfig,
      prompt: "画一只猫",
      values: { ratio: "1:1" },
    });
    expect(noResolution.body).not.toHaveProperty("size");
    expect(noResolution.warnings).toEqual([]);

    // schema 仅开放 resolution（没有 ratio 字段 / 值）：同样不下发 size
    const resolutionOnlySchema: ParamSchema = {
      version: 1,
      fields: [{ key: "resolution", label: "清晰度", type: "select", options: ["1k"], default: "1k" }],
    };
    const noRatio = buildChannelModelRequestBody({
      capability: "image",
      protocol: "openai-image",
      upstreamModelKey: "gpt-image-1",
      paramSchema: resolutionOnlySchema,
      executionConfig: pixelsConfig,
      prompt: "画一只猫",
      values: { resolution: "1k" },
    });
    expect(noRatio.body).not.toHaveProperty("size");
    expect(noRatio.body.resolution).toBe("1k");
    expect(noRatio.warnings).toEqual([]);
  });

  it("video openai-video：按视频模式分派素材并改写模式令牌", () => {
    const executionConfig = buildExecutionTemplate("openai-video", "video", "sora-2");
    const base = {
      capability: "video" as const,
      protocol: "openai-video",
      upstreamModelKey: "sora-2",
      videoModes: FULL_VIDEO_MODES,
      executionConfig,
      prompt: "动起来",
      values: { ratio: "16:9", resolution: "720p", seconds: 5, generateAudio: false, videoMode: "ignored" },
    };

    const single = buildChannelModelRequestBody({
      ...base,
      videoMode: "image_to_video",
      values: { ...base.values, refImages: ["https://cdn.test/1.png"] },
    });
    expect(single.videoMode).toBe("image_to_video");
    expect(single.body).toMatchObject({
      model: "sora-2",
      size: "16:9",
      resolution: "720p",
      duration: 5,
      generate_audio: false,
      mode: "image_to_video",
      first_frame_image: "https://cdn.test/1.png",
    });
    expect(single.body).not.toHaveProperty("last_frame_image");
    expect(single.warnings).toEqual([]);

    const pair = buildChannelModelRequestBody({
      ...base,
      videoMode: "first_last_frame",
      values: { ...base.values, refImages: ["https://cdn.test/f.png", "https://cdn.test/l.png"] },
    });
    expect(pair.videoMode).toBe("first_last_frame");
    expect(pair.body.mode).toBe("first_last");
    expect(pair.body.first_frame_image).toBe("https://cdn.test/f.png");
    expect(pair.body.last_frame_image).toBe("https://cdn.test/l.png");

    const omni = buildChannelModelRequestBody({
      ...base,
      videoMode: "omni_reference",
      values: { ...base.values, refImages: ["https://cdn.test/1.png", "https://cdn.test/2.png"] },
    });
    expect(omni.body.image_urls).toEqual(["https://cdn.test/1.png", "https://cdn.test/2.png"]);

    const textToVideo = buildChannelModelRequestBody({
      ...base,
      videoMode: "text_to_video",
      values: { ...base.values, refImages: ["https://cdn.test/unused.png"] },
    });
    expect(textToVideo.videoMode).toBe("text_to_video");
    expect(textToVideo.body).not.toHaveProperty("first_frame_image");
    expect(textToVideo.body).not.toHaveProperty("image_urls");
    expect(textToVideo.warnings).toEqual([]);
  });

  it("video 非法 videoMode 回落交集默认模式；省略 videoMode 同样使用默认", () => {
    const executionConfig = buildExecutionTemplate("openai-video", "video", "sora-2");
    const result = buildChannelModelRequestBody({
      capability: "video",
      protocol: "openai-video",
      upstreamModelKey: "sora-2",
      videoModes: { supported: ["text_to_video", "image_to_video"], default: "text_to_video", limits: {} },
      executionConfig,
      videoMode: "first_last_frame",
      prompt: "",
      values: {},
    });
    expect(result.videoMode).toBe("text_to_video");
    expect(result.body.mode).toBe("text_to_video");
  });

  it("video content[] 协议：提示词与素材写入 content 数组，omitFalse 生效", () => {
    const executionConfig = buildExecutionTemplate("ark-video", "video", "doubao-seedance");
    const result = buildChannelModelRequestBody({
      capability: "video",
      protocol: "ark-video",
      upstreamModelKey: "doubao-seedance",
      videoModes: { supported: ["first_last_frame"], default: "first_last_frame", limits: {} },
      executionConfig,
      videoMode: "first_last_frame",
      prompt: "镜头",
      values: {
        ratio: "16:9",
        resolution: "1080p",
        seconds: 5,
        generateAudio: false,
        refImages: ["https://cdn.test/a.png", "https://cdn.test/b.png"],
      },
    });
    expect(result.body).toMatchObject({
      model: "doubao-seedance",
      ratio: "16:9",
      resolution: "1080p",
      duration: 5,
    });
    expect(result.body).not.toHaveProperty("generate_audio");
    expect(result.body.content).toEqual([
      { type: "text", text: "镜头" },
      { type: "image_url", image_url: { url: "https://cdn.test/a.png" }, role: "first_frame" },
      { type: "image_url", image_url: { url: "https://cdn.test/b.png" }, role: "last_frame" },
    ]);

    const audioOn = buildChannelModelRequestBody({
      capability: "video",
      protocol: "ark-video",
      upstreamModelKey: "doubao-seedance",
      videoModes: { supported: ["text_to_video"], default: "text_to_video", limits: {} },
      executionConfig,
      videoMode: "text_to_video",
      prompt: "p",
      values: { seconds: 4, generateAudio: true },
    });
    expect(audioOn.body.generate_audio).toBe(true);
  });
});

describe("视频模式与素材判定（规则 13/17）", () => {
  it("liveVideoModeKeys 只保留 live 模式并保持顺序", () => {
    expect(
      liveVideoModeKeys({ supported: ["text_to_video", "video_edit", "omni_reference", "unknown"], default: "text_to_video", limits: {} }),
    ).toEqual(["text_to_video", "omni_reference"]);
    expect(liveVideoModeKeys(null)).toEqual([]);
  });

  it("videoMaterialCounts 统计各类参考数量", () => {
    expect(videoMaterialCounts({ refImages: ["a", "b"], refVideos: ["v"], refAudios: null })).toEqual({
      images: 2,
      videos: 1,
      audios: 0,
    });
    expect(videoMaterialCounts({})).toEqual({ images: 0, videos: 0, audios: 0 });
  });

  it("videoModeMatchesMaterials 校验各 live 模式的素材数量", () => {
    const none = { images: 0, videos: 0, audios: 0 };
    expect(videoModeMatchesMaterials("text_to_video", FULL_VIDEO_MODES, none)).toBe(true);
    expect(videoModeMatchesMaterials("text_to_video", FULL_VIDEO_MODES, { images: 1, videos: 0, audios: 0 })).toBe(false);

    expect(videoModeMatchesMaterials("image_to_video", FULL_VIDEO_MODES, { images: 1, videos: 0, audios: 0 })).toBe(true);
    expect(videoModeMatchesMaterials("image_to_video", FULL_VIDEO_MODES, none)).toBe(false);
    expect(videoModeMatchesMaterials("image_to_video", FULL_VIDEO_MODES, { images: 2, videos: 0, audios: 0 })).toBe(false);
    expect(videoModeMatchesMaterials("image_to_video", FULL_VIDEO_MODES, { images: 1, videos: 1, audios: 0 })).toBe(false);

    expect(videoModeMatchesMaterials("first_last_frame", FULL_VIDEO_MODES, { images: 2, videos: 0, audios: 0 })).toBe(true);
    expect(videoModeMatchesMaterials("first_last_frame", FULL_VIDEO_MODES, { images: 1, videos: 0, audios: 0 })).toBe(false);
    expect(videoModeMatchesMaterials("first_last_frame", FULL_VIDEO_MODES, { images: 3, videos: 0, audios: 0 })).toBe(false);

    expect(videoModeMatchesMaterials("omni_reference", FULL_VIDEO_MODES, none)).toBe(true);
    expect(videoModeMatchesMaterials("omni_reference", FULL_VIDEO_MODES, { images: 3, videos: 1, audios: 1 })).toBe(true);
    expect(videoModeMatchesMaterials("omni_reference", FULL_VIDEO_MODES, { images: 4, videos: 0, audios: 0 })).toBe(false);
    // 未配置上限时使用默认 10 张
    expect(videoModeMatchesMaterials("omni_reference", null, { images: 10, videos: 0, audios: 0 })).toBe(true);
    expect(videoModeMatchesMaterials("omni_reference", null, { images: 11, videos: 0, audios: 0 })).toBe(false);
  });

  it("规划中或未知模式一律不匹配", () => {
    expect(videoModeMatchesMaterials("video_edit", FULL_VIDEO_MODES, { images: 1, videos: 1, audios: 0 })).toBe(false);
    expect(videoModeMatchesMaterials("nope", FULL_VIDEO_MODES, { images: 1, videos: 0, audios: 0 })).toBe(false);
  });

  it("videoModeSelectableForMaterials 要求全能参考至少一项素材", () => {
    const none = { images: 0, videos: 0, audios: 0 };
    expect(videoModeSelectableForMaterials("omni_reference", FULL_VIDEO_MODES, none)).toBe(false);
    expect(videoModeSelectableForMaterials("omni_reference", FULL_VIDEO_MODES, { images: 0, videos: 1, audios: 0 })).toBe(true);
    expect(videoModeSelectableForMaterials("text_to_video", FULL_VIDEO_MODES, none)).toBe(true);
    expect(videoModeSelectableForMaterials("image_to_video", FULL_VIDEO_MODES, none)).toBe(false);
  });

  it("resolveDisplayVideoMode 按 期望值 → 默认 → 文生视频 → 首个可选 回退", () => {
    const none = { images: 0, videos: 0, audios: 0 };
    const oneImage = { images: 1, videos: 0, audios: 0 };
    expect(resolveDisplayVideoMode(FULL_VIDEO_MODES, "omni_reference", oneImage)).toBe("omni_reference");
    expect(resolveDisplayVideoMode(FULL_VIDEO_MODES, "omni_reference", none)).toBe("text_to_video");
    expect(resolveDisplayVideoMode(FULL_VIDEO_MODES, "video_edit", oneImage)).toBe("image_to_video");
    expect(resolveDisplayVideoMode(FULL_VIDEO_MODES, null, oneImage)).toBe("image_to_video");
    expect(resolveDisplayVideoMode({ supported: ["text_to_video"], default: "text_to_video", limits: {} }, null, none)).toBe("text_to_video");
    expect(resolveDisplayVideoMode({ supported: ["video_edit"], default: "video_edit", limits: {} }, null, oneImage)).toBeNull();
    expect(resolveDisplayVideoMode({ supported: ["image_to_video"], default: "image_to_video", limits: {} }, null, none)).toBeNull();
    expect(resolveDisplayVideoMode(null, null, none)).toBeNull();
  });

  it("resolveVideoSubmissionMode 校验 live 交集、默认值与素材", () => {
    const none = { images: 0, videos: 0, audios: 0 };
    const oneImage = { images: 1, videos: 0, audios: 0 };
    const twoImages = { images: 2, videos: 0, audios: 0 };

    expect(resolveVideoSubmissionMode(null, undefined, none)).toEqual({ ok: false, reason: "modes_empty" });
    expect(
      resolveVideoSubmissionMode({ supported: ["video_edit"], default: "video_edit", limits: {} }, undefined, none),
    ).toEqual({ ok: false, reason: "modes_empty" });

    expect(resolveVideoSubmissionMode(FULL_VIDEO_MODES, "video_edit", none)).toEqual({ ok: false, reason: "invalid_mode" });
    expect(resolveVideoSubmissionMode(FULL_VIDEO_MODES, "text_to_video", none)).toEqual({ ok: true, videoMode: "text_to_video" });
    expect(resolveVideoSubmissionMode(FULL_VIDEO_MODES, undefined, oneImage)).toEqual({ ok: true, videoMode: "image_to_video" });
    expect(resolveVideoSubmissionMode(FULL_VIDEO_MODES, undefined, none)).toEqual({ ok: false, reason: "materials" });
    expect(resolveVideoSubmissionMode(FULL_VIDEO_MODES, "first_last_frame", twoImages)).toEqual({ ok: true, videoMode: "first_last_frame" });
    expect(resolveVideoSubmissionMode(FULL_VIDEO_MODES, "first_last_frame", oneImage)).toEqual({ ok: false, reason: "materials" });
    // omni_reference 省略素材可用（提交端不强制素材）
    expect(resolveVideoSubmissionMode(FULL_VIDEO_MODES, "omni_reference", none)).toEqual({ ok: true, videoMode: "omni_reference" });
    // 交集默认模式不是 live 时，省略 videoMode 失败
    expect(
      resolveVideoSubmissionMode(
        { supported: ["text_to_video", "video_edit"], default: "video_edit", limits: {} },
        undefined,
        none,
      ),
    ).toEqual({ ok: false, reason: "modes_empty" });
  });
});

describe("参数 schema 规范化（规则 13）", () => {
  const schema: ParamSchema = {
    version: 1,
    fields: [
      { key: "quality", label: "质量", type: "select", options: ["auto", "high"], default: "auto" },
      { key: "n", label: "数量", type: "segmented", options: [1, 2, 4], default: 1 },
      { key: "seconds", label: "时长", type: "slider", min: 4, max: 30, default: 5 },
      { key: "generateAudio", label: "音频", type: "switch", default: false },
      { key: "free", label: "自由", type: "number", min: 0, max: 10 },
      { key: "refImages", label: "参考图", type: "refImages" },
      { key: "videoMode", label: "模式", type: "select", options: ["text_to_video"], managedByModes: true },
    ],
  };

  it("parameterFieldsOf 排除由模式管理的字段与素材字段", () => {
    expect(parameterFieldsOf(schema).map((f) => f.key)).toEqual(["quality", "n", "seconds", "generateAudio", "free"]);
    expect(parameterFieldsOf(null)).toEqual([]);
  });

  it("schemaAllowsRefImages 仅在 schema 显式包含 refImages 字段时为真", () => {
    expect(schemaAllowsRefImages(schema)).toBe(true);
    expect(schemaAllowsRefImages({ version: 1, fields: [{ key: "quality", label: "质量", type: "select" }] })).toBe(false);
    expect(schemaAllowsRefImages(null)).toBe(false);
  });

  it("缺省字段填入默认值，未定义默认值的无值字段被跳过", () => {
    expect(normalizeSchemaParams(schema, {})).toEqual({
      ok: true,
      values: { quality: "auto", n: 1, seconds: 5, generateAudio: false },
    });
  });

  it("接受合法显式参数并覆盖默认值", () => {
    expect(normalizeSchemaParams(schema, { quality: "high", n: 4, seconds: 30, generateAudio: true, free: 3.5 })).toEqual({
      ok: true,
      values: { quality: "high", n: 4, seconds: 30, generateAudio: true, free: 3.5 },
    });
  });

  it("未知键、由模式管理字段或素材字段出现在 params 中一律拒绝", () => {
    expect(normalizeSchemaParams(schema, { unknown: 1 })).toMatchObject({ ok: false, field: "unknown" });
    expect(normalizeSchemaParams(schema, { refImages: ["https://a/b.png"] })).toMatchObject({ ok: false, field: "refImages" });
    expect(normalizeSchemaParams(schema, { videoMode: "text_to_video" })).toMatchObject({ ok: false, field: "videoMode" });
  });

  it("类型不符、越界、非法选项与非法布尔均拒绝", () => {
    expect(normalizeSchemaParams(schema, { seconds: 31 })).toMatchObject({ ok: false, field: "seconds" });
    expect(normalizeSchemaParams(schema, { seconds: 3 })).toMatchObject({ ok: false, field: "seconds" });
    expect(normalizeSchemaParams(schema, { seconds: "10" })).toMatchObject({ ok: false, field: "seconds" });
    expect(normalizeSchemaParams(schema, { seconds: Number.NaN })).toMatchObject({ ok: false, field: "seconds" });
    expect(normalizeSchemaParams(schema, { quality: "ultra" })).toMatchObject({ ok: false, field: "quality" });
    expect(normalizeSchemaParams(schema, { quality: 1 })).toMatchObject({ ok: false, field: "quality" });
    expect(normalizeSchemaParams(schema, { n: 3 })).toMatchObject({ ok: false, field: "n" });
    expect(normalizeSchemaParams(schema, { n: "2" })).toMatchObject({ ok: false, field: "n" });
    expect(normalizeSchemaParams(schema, { generateAudio: "true" })).toMatchObject({ ok: false, field: "generateAudio" });
    expect(normalizeSchemaParams(schema, { free: 11 })).toMatchObject({ ok: false, field: "free" });
    expect(normalizeSchemaParams(schema, { free: Number.POSITIVE_INFINITY })).toMatchObject({ ok: false, field: "free" });
  });

  it("无 options 的 select 接受字符串或有限数字，拒绝布尔", () => {
    const freeSelect: ParamSchema = {
      version: 1,
      fields: [{ key: "mode", label: "模式", type: "select" }],
    };
    expect(normalizeSchemaParams(freeSelect, { mode: "x" })).toEqual({ ok: true, values: { mode: "x" } });
    expect(normalizeSchemaParams(freeSelect, { mode: 2 })).toEqual({ ok: true, values: { mode: 2 } });
    expect(normalizeSchemaParams(freeSelect, { mode: true })).toMatchObject({ ok: false, field: "mode" });
  });

  it("图片 ratio 的 auto 仅在 schema 声明时被接受，且可作默认值", () => {
    const withAuto: ParamSchema = {
      version: 1,
      fields: [{ key: "ratio", label: "画幅比例", type: "select", options: ["1:1", "auto"], default: "auto" }],
    };
    const withoutAuto: ParamSchema = {
      version: 1,
      fields: [{ key: "ratio", label: "画幅比例", type: "select", options: ["1:1"], default: "1:1" }],
    };
    expect(normalizeSchemaParams(withAuto, {})).toEqual({ ok: true, values: { ratio: "auto" } });
    expect(normalizeSchemaParams(withAuto, { ratio: "auto" })).toEqual({ ok: true, values: { ratio: "auto" } });
    expect(normalizeSchemaParams(withAuto, { ratio: "Auto" })).toMatchObject({ ok: false, field: "ratio" });
    expect(normalizeSchemaParams(withoutAuto, { ratio: "auto" })).toMatchObject({ ok: false, field: "ratio" });
  });
});
