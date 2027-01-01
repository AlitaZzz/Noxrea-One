/**
 * 任务执行快照（specs/platform/admin-channels-models.md 规则 14/15）：
 * refDelivery 解析（inherit 跟随系统、显式覆盖）、快照固化字段与凭据深拷贝、
 * 非 video 清空 videoMode、序列化 / 解析结构校验、尝试结果更新（不可变）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildExecutionTemplate,
  defaultChannelSchema,
  defaultTextCapabilities,
  materializeParamSchema,
  type ChannelModelRecord,
  type ChannelRecord,
  type ExecutionRouteRecord,
  type ExecutionConfig,
  type ModelOptionRecord,
  type PublicModelRecord,
} from "@leosa/shared/channels";
import type { RuntimeCatalogGraph } from "@server/crud/platform-config";

const mocks = vi.hoisted(() => ({
  getSetting: vi.fn(),
}));

vi.mock("@server/core/settings", () => ({
  getSetting: mocks.getSetting,
}));

import {
  buildExecutionSnapshot,
  parseExecutionSnapshot,
  parseExecutionSnapshotResult,
  projectExecutionSnapshotChannel,
  resolveRefDeliveryForSnapshot,
  serializeExecutionSnapshot,
  withAttemptOutcome,
  type ExecutionSnapshot,
} from "@server/services/platform/snapshot";

const CHANNEL_ROW: ChannelRecord = {
  id: "ch-1",
  name: "渠道一",
  baseUrl: "https://api.test/v1",
  apiKeyMask: "sk-***",
  hasApiKey: true,
  enabled: true,
  proxyUrl: "",
  headers: [],
  catalog: [],
  catalogSyncedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const EXECUTION_CONFIG: ExecutionConfig = {
  ...buildExecutionTemplate("openai-video", "video", "sora-2"),
  refDelivery: { image: "inherit", video: "url", audio: "inherit" },
  constants: { seed: 7 },
};

const CHANNEL_MODEL: ChannelModelRecord = {
  id: "cm-1",
  channelId: "ch-1",
  upstreamModelKey: "sora-2",
  capability: "video",
  protocol: "openai-video",
  enabled: true,
  paramSchema: defaultChannelSchema("video", "sora-2"),
  videoModes: { supported: ["text_to_video", "image_to_video"], default: "image_to_video", limits: {} },
  textCapabilities: null,
  executionConfig: EXECUTION_CONFIG,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const ROUTE: ExecutionRouteRecord = {
  id: "route-1",
  channelModelId: "cm-1",
  priority: 10,
  weight: 3,
  enabled: true,
};

const OPTION: ModelOptionRecord = {
  id: "opt-1",
  name: "标准",
  description: "",
  tags: [],
  sortOrder: 1,
  enabled: true,
  routes: [ROUTE],
};

const MODEL: PublicModelRecord = {
  id: "pm-1",
  code: "video-public",
  name: "视频模型",
  capability: "video",
  enabled: true,
  sortOrder: 1,
  description: "",
  options: [OPTION],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function makeGraph(): RuntimeCatalogGraph {
  return {
    channels: [CHANNEL_ROW],
    channelModels: [CHANNEL_MODEL],
    models: [MODEL],
    connections: {
      "ch-1": {
        id: "ch-1",
        baseUrl: "https://api.test/v1",
        apiKey: "sk-secret",
        headers: [{ name: "X-Custom", value: "trace-1" }],
        proxyUrl: "http://proxy.test:8080",
      },
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSetting.mockReturnValue("signed-url");
});

describe("resolveRefDeliveryForSnapshot", () => {
  it("inherit 跟随系统设置，显式覆盖优先", () => {
    expect(resolveRefDeliveryForSnapshot({ refDelivery: { image: "inherit", video: "inherit", audio: "inherit" } }, "signed-url")).toEqual({
      image: "url",
      video: "url",
      audio: "url",
    });
    expect(resolveRefDeliveryForSnapshot({ refDelivery: { image: "inherit", video: "inherit", audio: "inherit" } }, "base64")).toEqual({
      image: "base64",
      video: "base64",
      audio: "base64",
    });
    expect(resolveRefDeliveryForSnapshot({ refDelivery: { image: "url", video: "base64", audio: "inherit" } }, "base64")).toEqual({
      image: "url",
      video: "base64",
      audio: "base64",
    });
  });
});

describe("buildExecutionSnapshot", () => {
  it("固化全部执行字段并深拷贝渠道连接凭据与配置", () => {
    mocks.getSetting.mockImplementation((key: string) => (key === "storage.upstream_ref_delivery" ? "base64" : undefined));
    const graph = makeGraph();
    const snapshot = buildExecutionSnapshot({
      graph,
      model: MODEL,
      option: OPTION,
      route: ROUTE,
      capability: "video",
      videoMode: "image_to_video",
      attempts: [{ index: 0, routeId: "route-1", channelModelId: "cm-1", channelId: "ch-1", outcome: "pending" }],
    });
    expect(snapshot).toEqual({
      version: 1,
      publicModel: { id: "pm-1", code: "video-public", name: "视频模型" },
      option: { id: "opt-1", name: "标准" },
      capability: "video",
      protocol: "openai-video",
      upstreamModelKey: "sora-2",
      videoMode: "image_to_video",
      executionConfig: EXECUTION_CONFIG,
      paramSchema: materializeParamSchema("video", CHANNEL_MODEL.paramSchema),
      textCapabilities: null,
      route: { id: "route-1", priority: 10, weight: 3 },
      channelModelId: "cm-1",
      channelId: "ch-1",
      channel: {
        name: "渠道一",
        baseUrl: "https://api.test/v1",
        apiKey: "sk-secret",
        headers: [{ name: "X-Custom", value: "trace-1" }],
        proxyUrl: "http://proxy.test:8080",
      },
      refDelivery: { image: "base64", video: "url", audio: "base64" },
      attempts: [{ index: 0, routeId: "route-1", channelModelId: "cm-1", channelId: "ch-1", outcome: "pending" }],
    });
    // 深拷贝：修改原连接 / 配置不影响快照
    graph.connections["ch-1"]!.headers[0]!.value = "changed";
    graph.connections["ch-1"]!.apiKey = "rotated";
    CHANNEL_MODEL.executionConfig.constants.seed = 99;
    expect(snapshot!.channel.apiKey).toBe("sk-secret");
    expect(snapshot!.channel.headers).toEqual([{ name: "X-Custom", value: "trace-1" }]);
    expect(snapshot!.executionConfig.constants).toEqual({ seed: 7 });
    CHANNEL_MODEL.executionConfig.constants.seed = 7;
  });

  it("非 video 能力不保留 videoMode", () => {
    const snapshot = buildExecutionSnapshot({
      graph: makeGraph(),
      model: { ...MODEL, capability: "image" },
      option: OPTION,
      route: ROUTE,
      capability: "image",
      videoMode: "image_to_video",
      attempts: [],
    });
    expect(snapshot?.videoMode).toBeNull();
  });

  it("冻结生效 paramSchema（本地自定义字段物化并深拷贝），缺少 paramSchema 的旧快照识别为 legacy", () => {
    const graph = makeGraph();
    graph.channelModels[0] = {
      ...CHANNEL_MODEL,
      paramSchema: {
        ...CHANNEL_MODEL.paramSchema,
        customFields: [
          {
            key: "output_format",
            labelZh: "输出格式",
            labelEn: "Output format",
            type: "segmented",
            options: [
              { value: "png", labelZh: "PNG", labelEn: "PNG" },
              { value: "jpg", labelZh: "JPG", labelEn: "JPG" },
            ],
            default: "png",
          },
        ],
      },
    };
    const snapshot = buildExecutionSnapshot({
      graph,
      model: MODEL,
      option: OPTION,
      route: ROUTE,
      capability: "video",
      videoMode: "image_to_video",
      attempts: [],
    })!;
    expect(snapshot.paramSchema.fields.find((field) => field.key === "output_format")).toEqual({
      key: "output_format",
      label: "输出格式",
      labels: { zh: "输出格式", en: "Output format" },
      type: "segmented",
      options: ["png", "jpg"],
      default: "png",
      optionLabels: {
        png: { zh: "PNG", en: "PNG" },
        jpg: { zh: "JPG", en: "JPG" },
      },
    });
    expect("customFields" in snapshot.paramSchema).toBe(false);
    // 深拷贝：修改原模型自定义字段不影响快照
    graph.channelModels[0]!.paramSchema.customFields![0]!.default = "jpg";
    expect(snapshot.paramSchema.fields.find((field) => field.key === "output_format")?.default).toBe("png");

    const legacy: Record<string, unknown> = { ...snapshot };
    delete legacy.paramSchema;
    expect(parseExecutionSnapshotResult(JSON.stringify(legacy))).toEqual({
      ok: false,
      reason: "legacy_missing_param_schema",
    });
    expect(parseExecutionSnapshotResult(JSON.stringify({ ...snapshot, paramSchema: { version: 1, fields: "x" } }))).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("渠道模型、渠道或原始连接缺失时返回 null", () => {
    const graph = makeGraph();
    expect(
      buildExecutionSnapshot({ graph, model: MODEL, option: OPTION, route: { ...ROUTE, channelModelId: "missing" }, capability: "video", videoMode: null, attempts: [] }),
    ).toBeNull();

    const noChannel = makeGraph();
    noChannel.channels = [];
    expect(
      buildExecutionSnapshot({ graph: noChannel, model: MODEL, option: OPTION, route: ROUTE, capability: "video", videoMode: null, attempts: [] }),
    ).toBeNull();

    const noConnection = makeGraph();
    noConnection.connections = {};
    expect(
      buildExecutionSnapshot({ graph: noConnection, model: MODEL, option: OPTION, route: ROUTE, capability: "video", videoMode: null, attempts: [] }),
    ).toBeNull();
  });
});

function sampleSnapshot(): ExecutionSnapshot {
  return buildExecutionSnapshot({
    graph: makeGraph(),
    model: MODEL,
    option: OPTION,
    route: ROUTE,
    capability: "video",
    videoMode: "image_to_video",
    attempts: [{ index: 0, routeId: "route-1", channelModelId: "cm-1", channelId: "ch-1", outcome: "pending" }],
  })!;
}

describe("serializeExecutionSnapshot / parseExecutionSnapshot", () => {
  it("序列化后可完整解析", () => {
    const snapshot = sampleSnapshot();
    expect(parseExecutionSnapshot(serializeExecutionSnapshot(snapshot))).toEqual(snapshot);
  });

  it("空值、非法 JSON、版本不符或结构缺失返回 null", () => {
    expect(parseExecutionSnapshot(null)).toBeNull();
    expect(parseExecutionSnapshot("")).toBeNull();
    expect(parseExecutionSnapshot("{not json")).toBeNull();
    expect(parseExecutionSnapshot("{}")).toBeNull();
    expect(parseExecutionSnapshot(JSON.stringify({ ...sampleSnapshot(), version: 2 }))).toBeNull();

    const base = sampleSnapshot();
    const broken = [
      { ...base, publicModel: { id: "pm-1", code: "c" } },
      { ...base, option: undefined },
      { ...base, capability: "audio" },
      { ...base, protocol: 1 },
      { ...base, protocol: "" },
      { ...base, videoMode: "" },
      { ...base, capability: "image", videoMode: "image_to_video" },
      { ...base, executionConfig: [] },
      { ...base, paramSchema: undefined },
      { ...base, paramSchema: { ...base.paramSchema, version: 2 } },
      { ...base, paramSchema: { ...base.paramSchema, fields: "x" } },
      { ...base, paramSchema: { ...base.paramSchema, fields: [{ key: "x" }] } },
      { ...base, executionConfig: { ...base.executionConfig, version: 2 } },
      { ...base, executionConfig: { ...base.executionConfig, endpoints: { poll: 1 } } },
      { ...base, executionConfig: { ...base.executionConfig, mappings: "x" } },
      { ...base, executionConfig: { ...base.executionConfig, constants: [] } },
      { ...base, executionConfig: { ...base.executionConfig, refDelivery: { image: "ftp", video: "url", audio: "url" } } },
      { ...base, route: { id: "route-1", priority: "10", weight: 3 } },
      { ...base, route: { id: "route-1", priority: 10, weight: Number.NaN } },
      { ...base, channel: { ...base.channel, headers: "x" } },
      { ...base, channel: { ...base.channel, headers: [{ name: "X-A" }] } },
      { ...base, channel: { ...base.channel, apiKey: undefined } },
      { ...base, channel: { ...base.channel, name: "" } },
      { ...base, channel: { ...base.channel, name: 1 } },
      { ...base, refDelivery: null },
      { ...base, refDelivery: { image: "inherit", video: "url", audio: "url" } },
      { ...base, attempts: {} },
      { ...base, attempts: [{ index: 0, routeId: "r", channelModelId: "cm", channelId: "ch", outcome: "unknown" }] },
      { ...base, attempts: [{ index: -1, routeId: "r", channelModelId: "cm", channelId: "ch", outcome: "pending" }] },
      { ...base, attempts: [{ index: 1.5, routeId: "r", channelModelId: "cm", channelId: "ch", outcome: "pending" }] },
    ];
    for (const value of broken) {
      expect(parseExecutionSnapshot(JSON.stringify(value))).toBeNull();
    }
  });
});

describe("旧快照兼容与渠道名投影", () => {
  it("缺少 channel.name 的旧快照仍可解析，新快照冻结渠道名", () => {
    const snapshot = sampleSnapshot();
    expect(snapshot.channel.name).toBe("渠道一");
    const legacy = { ...snapshot, channel: { ...snapshot.channel, name: undefined } };
    const parsed = parseExecutionSnapshot(JSON.stringify(legacy));
    expect(parsed).not.toBeNull();
    expect(parsed?.channel.name).toBeUndefined();
  });

  it("旧快照忽略 inputCapabilities：文本按 textCapabilities 缺失保守默认，非文本保持 null", () => {
    const legacyText = {
      ...sampleSnapshot(),
      capability: "text",
      protocol: "openai-chat",
      videoMode: null,
      textCapabilities: null,
      inputCapabilities: { version: 99, broken: true },
    };
    const parsedText = parseExecutionSnapshot(JSON.stringify(legacyText));
    expect(parsedText).not.toBeNull();
    expect(parsedText?.textCapabilities).toEqual(defaultTextCapabilities());
    expect(parsedText && "inputCapabilities" in parsedText).toBe(false);

    const legacyVideo = {
      ...sampleSnapshot(),
      inputCapabilities: { version: 1, images: { maxImages: 2, maxImageBytes: 1024 } },
    };
    const parsedVideo = parseExecutionSnapshot(JSON.stringify(legacyVideo));
    expect(parsedVideo?.textCapabilities).toBeNull();
    expect(parsedVideo && "inputCapabilities" in parsedVideo).toBe(false);
  });

  it("projectExecutionSnapshotChannel 仅投影 channelId 与冻结渠道名", () => {
    const snapshot = sampleSnapshot();
    expect(projectExecutionSnapshotChannel(serializeExecutionSnapshot(snapshot))).toEqual({
      channelId: "ch-1",
      channelName: "渠道一",
    });
    const legacy = { ...snapshot, channel: { ...snapshot.channel, name: undefined } };
    expect(projectExecutionSnapshotChannel(JSON.stringify(legacy))).toEqual({
      channelId: "ch-1",
      channelName: null,
    });
    expect(projectExecutionSnapshotChannel(JSON.stringify({ version: 1, channelId: "ch-2" }))).toEqual({
      channelId: "ch-2",
      channelName: null,
    });
    expect(projectExecutionSnapshotChannel("{not json")).toEqual({
      channelId: null,
      channelName: null,
    });
    expect(projectExecutionSnapshotChannel(JSON.stringify({ ...snapshot, version: 2 }))).toEqual({
      channelId: null,
      channelName: null,
    });
    expect(projectExecutionSnapshotChannel(null)).toEqual({ channelId: null, channelName: null });
  });
});

describe("withAttemptOutcome", () => {
  it("仅更新匹配 index 的尝试结果且不修改原快照", () => {
    const snapshot: ExecutionSnapshot = {
      ...sampleSnapshot(),
      attempts: [
        { index: 0, routeId: "r1", channelModelId: "cm1", channelId: "ch1", outcome: "rejected" },
        { index: 1, routeId: "r2", channelModelId: "cm2", channelId: "ch2", outcome: "pending" },
      ],
    };
    const next = withAttemptOutcome(snapshot, 1, "accepted");
    expect(next.attempts.map((a) => a.outcome)).toEqual(["rejected", "accepted"]);
    expect(snapshot.attempts.map((a) => a.outcome)).toEqual(["rejected", "pending"]);
    expect(next).not.toBe(snapshot);
    expect(next.attempts).not.toBe(snapshot.attempts);

    const noop = withAttemptOutcome(snapshot, 9, "failed");
    expect(noop.attempts.map((a) => a.outcome)).toEqual(["rejected", "pending"]);
  });
});
