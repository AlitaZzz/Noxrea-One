/**
 * 用户模型目录与提交目标解析（specs/platform/admin-channels-models.md 规则 12/13/16）：
 * 仅启用模型与启用且 ≥1 条用户可用线路的选项进入目录；schema / videoModes 取交集；
 * 不泄露线路 / 渠道 / 上游模型 / 协议；提交目标与 Agent 选择解析。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildExecutionTemplate,
  defaultChannelSchema,
  defaultTextCapabilities,
  publicTextCapabilitiesOf,
  type ChannelModelRecord,
  type ChannelRecord,
  type ExecutionRouteRecord,
  type ModelOptionRecord,
  type ParamSchema,
  type PublicModelRecord,
} from "@leosa/shared/channels";
import type { RuntimeCatalogGraph } from "@server/crud/platform-config";

const mocks = vi.hoisted(() => ({
  loadRuntimeCatalogGraph: vi.fn(),
}));

vi.mock("@server/crud/platform-config", () => ({
  loadRuntimeCatalogGraph: mocks.loadRuntimeCatalogGraph,
}));

import {
  buildCatalogEntries,
  listPublicCatalogModels,
  optionCapabilitySummary,
  resolveAgentSelection,
  resolveSubmitTarget,
  resolveSubmitTargetFromGraph,
  submissionCapabilityOf,
} from "@server/services/platform/catalog";

function channel(id: string): ChannelRecord {
  return {
    id,
    name: id,
    baseUrl: `https://${id}.test/v1`,
    apiKeyMask: "***",
    hasApiKey: true,
    enabled: true,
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
  upstreamModelKey?: string;
  enabled?: boolean;
  paramSchema?: ParamSchema;
  videoModes?: ChannelModelRecord["videoModes"];
  textCapabilities?: ChannelModelRecord["textCapabilities"];
}): ChannelModelRecord {
  const key = input.upstreamModelKey ?? `upstream-${input.id}`;
  return {
    id: input.id,
    channelId: input.channelId,
    upstreamModelKey: key,
    capability: input.capability,
    protocol: input.protocol,
    enabled: input.enabled ?? true,
    paramSchema: input.paramSchema ?? defaultChannelSchema(input.capability, key),
    videoModes:
      input.videoModes !== undefined
        ? input.videoModes
        : input.capability === "video"
          ? { supported: ["text_to_video", "image_to_video"], default: "image_to_video", limits: {} }
          : null,
    executionConfig: buildExecutionTemplate(input.protocol, input.capability, key),
    textCapabilities:
      input.textCapabilities !== undefined
        ? input.textCapabilities
        : input.capability === "text"
          ? defaultTextCapabilities()
          : null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function route(id: string, channelModelId: string, enabled = true): ExecutionRouteRecord {
  return { id, channelModelId, priority: 1, weight: 1, enabled };
}

function option(id: string, routes: ExecutionRouteRecord[], extra: Partial<ModelOptionRecord> = {}): ModelOptionRecord {
  return {
    id,
    name: `选项-${id}`,
    description: `说明-${id}`,
    tags: ["快速"],
    sortOrder: 1,
    enabled: true,
    routes,
    ...extra,
  };
}

function model(code: string, capability: PublicModelRecord["capability"], options: ModelOptionRecord[], extra: Partial<PublicModelRecord> = {}): PublicModelRecord {
  return {
    id: `pm-${code}`,
    code,
    name: `模型-${code}`,
    capability,
    enabled: true,
    sortOrder: 1,
    description: `描述-${code}`,
    options,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...extra,
  };
}

const IMAGE_SCHEMA_A: ParamSchema = {
  version: 1,
  fields: [
    { key: "quality", label: "质量", type: "segmented", options: ["auto", "high"], default: "auto" },
    { key: "n", label: "数量", type: "segmented", options: [1, 2], default: 1 },
  ],
};
const IMAGE_SCHEMA_B: ParamSchema = {
  version: 1,
  fields: [
    { key: "quality", label: "质量", type: "segmented", options: ["high", "low"], default: "high" },
    { key: "n", label: "数量", type: "segmented", options: [1, 4], default: 1 },
  ],
};

function makeGraph(): RuntimeCatalogGraph {
  return {
    channels: [channel("ch-1"), channel("ch-2")],
    channelModels: [
      channelModel({ id: "cm-img-a", channelId: "ch-1", capability: "image", protocol: "openai-image", paramSchema: IMAGE_SCHEMA_A }),
      channelModel({ id: "cm-img-b", channelId: "ch-2", capability: "image", protocol: "openai-image", paramSchema: IMAGE_SCHEMA_B }),
      channelModel({ id: "cm-img-planned", channelId: "ch-1", capability: "image", protocol: "ark-image" }),
      channelModel({ id: "cm-img-off", channelId: "ch-1", capability: "image", protocol: "openai-image", enabled: false }),
      channelModel({
        id: "cm-vid-a",
        channelId: "ch-1",
        capability: "video",
        protocol: "openai-video",
        videoModes: { supported: ["text_to_video", "image_to_video", "first_last_frame"], default: "image_to_video", limits: {} },
      }),
      channelModel({
        id: "cm-vid-b",
        channelId: "ch-2",
        capability: "video",
        protocol: "openai-video",
        videoModes: { supported: ["image_to_video", "text_to_video"], default: "text_to_video", limits: {} },
      }),
      channelModel({ id: "cm-chat-a", channelId: "ch-1", capability: "text", protocol: "openai-chat" }),
      channelModel({ id: "cm-chat-b", channelId: "ch-2", capability: "text", protocol: "openai-chat" }),
    ],
    models: [
      model(
        "image-public",
        "image",
        [
          option("opt-ok", [route("r-a", "cm-img-a"), route("r-b", "cm-img-b")], { sortOrder: 1 }),
          option("opt-planned-only", [route("r-planned", "cm-img-planned")], { sortOrder: 2 }),
          option("opt-off-route", [route("r-off", "cm-img-off")], { sortOrder: 3 }),
          option("opt-disabled", [route("r-disabled-opt", "cm-img-a")], { sortOrder: 4, enabled: false }),
          option("opt-no-route", [], { sortOrder: 5 }),
        ],
      ),
      model("image-disabled", "image", [option("opt-hidden", [route("r-hidden", "cm-img-a")])], { enabled: false, sortOrder: 2 }),
      model(
        "video-public",
        "video",
        [option("opt-video", [route("r-vid-a", "cm-vid-a"), route("r-vid-b", "cm-vid-b")])],
        { sortOrder: 3 },
      ),
      model("text-public", "text", [option("opt-text-1", [route("r-chat-1", "cm-chat-a")]), option("opt-text-2", [route("r-chat-2", "cm-chat-b")])], {
        sortOrder: 4,
      }),
      model("text-empty", "text", [option("opt-text-planned", [route("r-chat-off", "cm-img-off")])], { sortOrder: 5 }),
    ],
    connections: {},
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("submissionCapabilityOf", () => {
  it("llm 映射为 text，其余同名", () => {
    expect(submissionCapabilityOf("image")).toBe("image");
    expect(submissionCapabilityOf("video")).toBe("video");
    expect(submissionCapabilityOf("llm")).toBe("text");
  });
});

describe("optionCapabilitySummary", () => {
  it("仅统计用户可用线路并返回交集 schema / videoModes", () => {
    const graph = makeGraph();
    const imageOption = graph.models[0]!.options[0]!;
    const summary = optionCapabilitySummary(imageOption, "image", graph);
    expect(summary.routes.map((r) => r.id)).toEqual(["r-a", "r-b"]);
    expect(summary.videoModes).toBeNull();
    const quality = summary.schema.fields.find((f) => f.key === "quality");
    expect(quality?.options).toEqual(["high"]);
    expect(quality?.default).toBe("high");
    const n = summary.schema.fields.find((f) => f.key === "n");
    expect(n?.options).toEqual([1]);
  });
});

describe("buildCatalogEntries", () => {
  it("只输出启用且有用户可用线路的模型与选项，并取能力交集", () => {
    const entries = buildCatalogEntries(makeGraph());
    expect(entries.map((e) => e.code)).toEqual(["image-public", "video-public", "text-public"]);

    const image = entries[0]!;
    expect(image).toMatchObject({ code: "image-public", name: "模型-image-public", capability: "image", description: "描述-image-public" });
    expect(image.options.map((o) => o.id)).toEqual(["opt-ok"]);
    const imageOption = image.options[0]!;
    expect(Object.keys(imageOption).sort()).toEqual([
      "description",
      "id",
      "name",
      "schema",
      "tags",
      "textCapabilities",
      "videoModes",
    ]);
    expect(imageOption).toEqual({
      id: "opt-ok",
      name: "选项-opt-ok",
      description: "说明-opt-ok",
      tags: ["快速"],
      schema: imageOption.schema,
      videoModes: null,
      textCapabilities: null,
    });
    expect(imageOption.schema.fields.map((f) => f.key)).toEqual(["quality", "n"]);

    const video = entries[1]!;
    expect(video.options[0]!.videoModes).toEqual({
      supported: ["text_to_video", "image_to_video"],
      default: "image_to_video",
      limits: {},
    });
  });

  it("文本选项的 textCapabilities 取可用线路最保守交集，混合不支持线路则关闭", () => {
    const capsA = defaultTextCapabilities();
    capsA.input.images = { maxImages: 4, maxImageBytes: 8 * 1024 * 1024 };
    const capsB = defaultTextCapabilities();
    capsB.input.images = { maxImages: 2, maxImageBytes: 5 * 1024 * 1024 };
    const closed = defaultTextCapabilities();
    const graph: RuntimeCatalogGraph = {
      channels: [channel("ch-1"), channel("ch-2"), channel("ch-3")],
      channelModels: [
        channelModel({ id: "cm-a", channelId: "ch-1", capability: "text", protocol: "openai-chat", textCapabilities: capsA }),
        channelModel({ id: "cm-b", channelId: "ch-2", capability: "text", protocol: "openai-chat", textCapabilities: capsB }),
        channelModel({ id: "cm-c", channelId: "ch-3", capability: "text", protocol: "openai-chat", textCapabilities: closed }),
      ],
      models: [
        model("text-cap", "text", [
          option("opt-intersect", [route("r-a", "cm-a"), route("r-b", "cm-b")]),
          option("opt-mixed", [route("r-a2", "cm-a"), route("r-c", "cm-c")]),
        ]),
      ],
      connections: {},
    };
    const entry = buildCatalogEntries(graph).find((item) => item.code === "text-cap")!;
    const expected = defaultTextCapabilities();
    expected.input.images = { maxImages: 2, maxImageBytes: 5 * 1024 * 1024 };
    expect(entry.options.find((o) => o.id === "opt-intersect")?.textCapabilities).toEqual(publicTextCapabilitiesOf(expected));
    expect(entry.options.find((o) => o.id === "opt-mixed")?.textCapabilities).toEqual(publicTextCapabilitiesOf(closed));
  });

  it("模型下无任何可用选项或模型停用时整体不出现（text-empty / image-disabled）", () => {
    const entries = buildCatalogEntries(makeGraph());
    expect(entries.find((e) => e.code === "text-empty")).toBeUndefined();
    expect(entries.find((e) => e.code === "image-disabled")).toBeUndefined();
  });

  it("响应不含渠道 / 线路 / 上游模型 / 协议 / 凭据等内部字段", () => {
    const serialized = JSON.stringify(buildCatalogEntries(makeGraph()));
    for (const secret of ["cm-img-a", "r-a", "upstream-cm-img-a", "openai-image", "ch-1", "apiKey", "route", "routes", "protocol"]) {
      expect(serialized).not.toContain(secret);
    }
  });
});

describe("listPublicCatalogModels", () => {
  it("从运行时目录图构建用户目录", async () => {
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(makeGraph());
    const entries = await listPublicCatalogModels();
    expect(entries.map((e) => e.code)).toEqual(["image-public", "video-public", "text-public"]);
  });
});

describe("resolveSubmitTargetFromGraph / resolveSubmitTarget", () => {
  it("匹配启用模型与启用且可用线路的选项，返回交集摘要", () => {
    const graph = makeGraph();
    const target = resolveSubmitTargetFromGraph(graph, { type: "image", model: "image-public", optionId: "opt-ok" });
    expect(target?.model.code).toBe("image-public");
    expect(target?.option.id).toBe("opt-ok");
    expect(target?.capability).toBe("image");
    expect(target?.summary.routes.map((r) => r.id)).toEqual(["r-a", "r-b"]);

    const textTarget = resolveSubmitTargetFromGraph(graph, { type: "llm", model: "text-public", optionId: "opt-text-2" });
    expect(textTarget?.capability).toBe("text");
    expect(textTarget?.option.id).toBe("opt-text-2");
  });

  it("能力不匹配、模型 / 选项不存在、停用、无可用线路或旧字段均返回 null", () => {
    const graph = makeGraph();
    expect(resolveSubmitTargetFromGraph(graph, { type: "video", model: "image-public", optionId: "opt-ok" })).toBeNull();
    expect(resolveSubmitTargetFromGraph(graph, { type: "llm", model: "image-public", optionId: "opt-ok" })).toBeNull();
    expect(resolveSubmitTargetFromGraph(graph, { type: "image", model: "missing", optionId: "opt-ok" })).toBeNull();
    expect(resolveSubmitTargetFromGraph(graph, { type: "image", model: "image-public", optionId: "missing" })).toBeNull();
    expect(resolveSubmitTargetFromGraph(graph, { type: "image", model: "image-disabled", optionId: "opt-hidden" })).toBeNull();
    expect(resolveSubmitTargetFromGraph(graph, { type: "image", model: "image-public", optionId: "opt-disabled" })).toBeNull();
    expect(resolveSubmitTargetFromGraph(graph, { type: "image", model: "image-public", optionId: "opt-planned-only" })).toBeNull();
    expect(resolveSubmitTargetFromGraph(graph, { type: "image", model: "image-public", optionId: "opt-off-route" })).toBeNull();
    expect(resolveSubmitTargetFromGraph(graph, { type: "image", model: "image-public", optionId: "opt-no-route" })).toBeNull();
  });

  it("resolveSubmitTarget 经运行时目录图解析", async () => {
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(makeGraph());
    await expect(resolveSubmitTarget({ type: "video", model: "video-public", optionId: "opt-video" })).resolves.toMatchObject({
      option: { id: "opt-video" },
    });
    await expect(resolveSubmitTarget({ type: "video", model: "video-public", optionId: "opt-ok" })).resolves.toBeNull();
  });
});

describe("resolveAgentSelection", () => {
  it("均省略时返回排序最前的可用 text 选项", async () => {
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(makeGraph());
    await expect(resolveAgentSelection({})).resolves.toEqual({ model: "text-public", optionId: "opt-text-1" });
  });

  it("同时提供时须命中可用 text 模型与选项", async () => {
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(makeGraph());
    await expect(resolveAgentSelection({ model: "text-public", optionId: "opt-text-2" })).resolves.toEqual({
      model: "text-public",
      optionId: "opt-text-2",
    });
    await expect(resolveAgentSelection({ model: "text-public", optionId: "missing" })).resolves.toBeNull();
    await expect(resolveAgentSelection({ model: "missing", optionId: "opt-text-1" })).resolves.toBeNull();
    // 非 text 模型选项不可用于 Agent
    await expect(resolveAgentSelection({ model: "image-public", optionId: "opt-ok" })).resolves.toBeNull();
  });

  it("只提供其一或提供空串时返回 null", async () => {
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(makeGraph());
    await expect(resolveAgentSelection({ model: "text-public" })).resolves.toBeNull();
    await expect(resolveAgentSelection({ optionId: "opt-text-1" })).resolves.toBeNull();
    await expect(resolveAgentSelection({ model: "", optionId: "opt-text-1" })).resolves.toBeNull();
    await expect(resolveAgentSelection({ model: "text-public", optionId: "" })).resolves.toBeNull();
  });

  it("无可用 text 选项时返回 null", async () => {
    const graph = makeGraph();
    graph.models = graph.models.filter((m) => m.capability !== "text");
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(graph);
    await expect(resolveAgentSelection({})).resolves.toBeNull();
  });
});
