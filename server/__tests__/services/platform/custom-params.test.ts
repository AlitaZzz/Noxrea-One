/**
 * 模型本地自定义参数：目录交集、提交校验、执行快照与运行时顶层透传
 * （specs/platform/admin-custom-param-fields.md 规则 5–6、样例 A / B）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadRuntimeCatalogGraph: vi.fn(),
  getSetting: vi.fn(),
}));

vi.mock("@server/crud/platform-config", () => ({
  loadRuntimeCatalogGraph: mocks.loadRuntimeCatalogGraph,
}));
vi.mock("@server/core/settings", () => ({
  getSetting: mocks.getSetting,
}));

import {
  buildExecutionTemplate,
  defaultChannelSchema,
  defaultTextCapabilities,
  type ChannelCapability,
  type ChannelModelRecord,
  type ChannelRecord,
  type CustomParamField,
  type ExecutionConfig,
  type ExecutionRouteRecord,
  type ModelOptionRecord,
  type ParamSchema,
  type PublicModelRecord,
} from "@leosa/shared/channels";
import type { RuntimeCatalogGraph } from "@server/crud/platform-config";
import { validateGenerateSubmission } from "@server/services/platform/submission";
import { buildTaskUpstreamRequest } from "@server/services/platform/protocols";
import {
  buildExecutionSnapshot,
  parseExecutionSnapshot,
  parseExecutionSnapshotResult,
  serializeExecutionSnapshot,
  type ExecutionSnapshot,
} from "@server/services/platform/snapshot";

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
  capability: ChannelCapability;
  protocol: string;
  upstreamModelKey?: string;
  paramSchema?: ParamSchema;
  executionConfig?: ExecutionConfig;
}): ChannelModelRecord {
  const key = input.upstreamModelKey ?? `upstream-${input.id}`;
  return {
    id: input.id,
    channelId: input.channelId,
    upstreamModelKey: key,
    capability: input.capability,
    protocol: input.protocol,
    enabled: true,
    paramSchema: input.paramSchema ?? defaultChannelSchema(input.capability, key),
    videoModes: null,
    textCapabilities: input.capability === "text" ? defaultTextCapabilities() : null,
    executionConfig: input.executionConfig ?? buildExecutionTemplate(input.protocol, input.capability, key),
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function route(id: string, channelModelId: string): ExecutionRouteRecord {
  return { id, channelModelId, priority: 1, weight: 1, enabled: true };
}

function option(id: string, routes: ExecutionRouteRecord[]): ModelOptionRecord {
  return {
    id,
    name: `选项-${id}`,
    description: "",
    tags: [],
    sortOrder: 1,
    enabled: true,
    routes,
  };
}

function publicModel(code: string, capability: ChannelCapability, options: ModelOptionRecord[]): PublicModelRecord {
  return {
    id: `pm-${code}`,
    code,
    name: `模型-${code}`,
    capability,
    enabled: true,
    sortOrder: 1,
    description: "",
    options,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

const OUTPUT_FORMAT_A: CustomParamField = {
  key: "output_format",
  labelZh: "输出格式",
  labelEn: "Output format",
  type: "segmented",
  options: [
    { value: "png", labelZh: "PNG 图片", labelEn: "PNG image" },
    { value: "jpg", labelZh: "JPG 图片", labelEn: "JPG image" },
    { value: "webp", labelZh: "WebP", labelEn: "WebP" },
  ],
  default: "png",
};

const OUTPUT_FORMAT_B: CustomParamField = {
  key: "output_format",
  labelZh: "输出格式",
  labelEn: "Output format",
  type: "segmented",
  options: [{ value: "png" }, { value: "jpg" }],
  default: "png",
};

const OUTPUT_FORMAT_NARROW: CustomParamField = {
  key: "output_format",
  labelZh: "输出格式",
  labelEn: "Output format",
  type: "segmented",
  options: [{ value: "png" }],
  default: "png",
};

const REASONING_C: CustomParamField = {
  key: "reasoning_effort",
  labelZh: "思考级别",
  labelEn: "Thinking level",
  type: "segmented",
  options: [
    { value: "low", labelZh: "低", labelEn: "Low" },
    { value: "medium", labelZh: "中", labelEn: "Medium" },
    { value: "high", labelZh: "高", labelEn: "High" },
  ],
  default: "medium",
};

const REASONING_D: CustomParamField = {
  key: "reasoning_effort",
  labelZh: "思考级别",
  labelEn: "Thinking level",
  type: "segmented",
  options: [
    { value: "medium", labelZh: "中", labelEn: "Medium" },
    { value: "high", labelZh: "高", labelEn: "High" },
  ],
  default: "high",
};

function imageSchema(customFields: CustomParamField[]): ParamSchema {
  return { ...defaultChannelSchema("image", "flux-pro"), customFields };
}

function textSchema(customFields: CustomParamField[]): ParamSchema {
  return { ...defaultChannelSchema("text", "deepseek-chat"), customFields };
}

function customGraph(): RuntimeCatalogGraph {
  return {
    channels: [channel("ch-1"), channel("ch-2")],
    channelModels: [
      channelModel({
        id: "cm-a",
        channelId: "ch-1",
        capability: "image",
        protocol: "openai-image",
        upstreamModelKey: "flux-pro",
        paramSchema: imageSchema([OUTPUT_FORMAT_A]),
      }),
      channelModel({
        id: "cm-b",
        channelId: "ch-2",
        capability: "image",
        protocol: "openai-image",
        upstreamModelKey: "flux-pro",
        paramSchema: imageSchema([OUTPUT_FORMAT_B]),
      }),
      channelModel({
        id: "cm-narrow",
        channelId: "ch-2",
        capability: "image",
        protocol: "openai-image",
        upstreamModelKey: "flux-pro",
        paramSchema: imageSchema([OUTPUT_FORMAT_NARROW]),
      }),
      channelModel({
        id: "cm-c",
        channelId: "ch-1",
        capability: "text",
        protocol: "openai-chat",
        upstreamModelKey: "deepseek-chat",
        paramSchema: textSchema([
          REASONING_C,
          { key: "output_format", labelZh: "输出格式", labelEn: "Output format", type: "text", maxLength: 10, default: "" },
        ]),
      }),
      channelModel({
        id: "cm-d",
        channelId: "ch-2",
        capability: "text",
        protocol: "openai-chat",
        upstreamModelKey: "deepseek-chat",
        paramSchema: textSchema([
          REASONING_D,
          { key: "output_format", labelZh: "输出格式", labelEn: "Output format", type: "switch", default: false },
        ]),
      }),
    ],
    models: [
      publicModel("image-public", "image", [
        option("opt-img", [route("r-a", "cm-a"), route("r-b", "cm-b")]),
      ]),
      publicModel("image-narrow", "image", [
        option("opt-narrow", [route("r-a", "cm-a"), route("r-narrow", "cm-narrow")]),
      ]),
      publicModel("text-public", "text", [
        option("opt-text", [route("r-c", "cm-c"), route("r-d", "cm-d")]),
      ]),
    ],
    connections: {
      "ch-1": { id: "ch-1", baseUrl: "https://ch-1.test/v1", apiKey: "sk-secret-1", headers: [], proxyUrl: "" },
      "ch-2": { id: "ch-2", baseUrl: "https://ch-2.test/v1", apiKey: "sk-secret-2", headers: [], proxyUrl: "" },
    },
  };
}

function snapshotOf(
  graph: RuntimeCatalogGraph,
  input: { modelCode: string; optionId: string; routeId: string; capability: ChannelCapability },
): ExecutionSnapshot {
  const model = graph.models.find((item) => item.code === input.modelCode)!;
  const optionRow = model.options.find((item) => item.id === input.optionId)!;
  const routeRow = optionRow.routes.find((item) => item.id === input.routeId)!;
  const snapshot = buildExecutionSnapshot({
    graph,
    model,
    option: optionRow,
    route: routeRow,
    capability: input.capability,
    videoMode: null,
    attempts: [{ index: 0, routeId: routeRow.id, channelModelId: routeRow.channelModelId, channelId: "ch-1", outcome: "pending" }],
  });
  expect(snapshot).not.toBeNull();
  return snapshot!;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSetting.mockReturnValue("signed-url");
});

describe("自定义参数目录交集（规则 6 / 样例 A、B）", () => {
  it("目录按来源交集暴露本地自定义字段，标签取基准来源并裁剪 optionLabels；类型不一致弃用", async () => {
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(customGraph());
    const { listPublicCatalogModels } = await import("@server/services/platform/catalog");
    const entries = await listPublicCatalogModels();

    const image = entries.find((entry) => entry.code === "image-public")!;
    const imageOption = image.options[0]!;
    expect(imageOption.schema.fields.find((f) => f.key === "output_format")).toEqual({
      key: "output_format",
      label: "输出格式",
      labels: { zh: "输出格式", en: "Output format" },
      type: "segmented",
      options: ["png", "jpg"],
      default: "png",
      optionLabels: {
        png: { zh: "PNG 图片", en: "PNG image" },
        jpg: { zh: "JPG 图片", en: "JPG image" },
      },
    });
    expect("customFields" in imageOption.schema).toBe(false);
    expect("fieldOrder" in imageOption.schema).toBe(false);

    const narrow = entries.find((entry) => entry.code === "image-narrow")!;
    expect(narrow.options[0]!.schema.fields.find((f) => f.key === "output_format")).toMatchObject({
      options: ["png"],
      default: "png",
      optionLabels: { png: { zh: "PNG 图片", en: "PNG image" } },
    });

    const text = entries.find((entry) => entry.code === "text-public")!;
    const textFields = text.options[0]!.schema.fields;
    expect(textFields.find((f) => f.key === "reasoning_effort")).toMatchObject({
      type: "segmented",
      options: ["medium", "high"],
      default: "medium",
      labels: { zh: "思考级别", en: "Thinking level" },
      optionLabels: {
        medium: { zh: "中", en: "Medium" },
        high: { zh: "高", en: "High" },
      },
    });
    // C 为 text、D 为 switch：类型不一致弃用该字段
    expect(textFields.some((f) => f.key === "output_format")).toBe(false);

    // 目录不泄露渠道 / 上游模型 / 执行配置 / 凭据
    const serialized = JSON.stringify(entries);
    expect(serialized).not.toContain("sk-secret");
    expect(serialized).not.toContain("flux-pro");
    expect(serialized).not.toContain("ch-1.test");
    expect(serialized).not.toContain("executionConfig");
  });
});

describe("自定义参数生成提交（规则 6）", () => {
  it("缺省写入默认值；选项交集内接受；超出交集 / 未知键 / 未启用字段返回 422", async () => {
    mocks.loadRuntimeCatalogGraph.mockResolvedValue(customGraph());

    const imageDefault = await validateGenerateSubmission({
      type: "image",
      model: "image-public",
      optionId: "opt-img",
      prompt: "cat",
      params: {},
    });
    expect(imageDefault).toMatchObject({
      ok: true,
      modelCode: "image-public",
      optionId: "opt-img",
      config: expect.objectContaining({ output_format: "png" }),
    });

    const imageJpg = await validateGenerateSubmission({
      type: "image",
      model: "image-public",
      optionId: "opt-img",
      prompt: "cat",
      params: { output_format: "jpg" },
    });
    expect(imageJpg).toMatchObject({ ok: true, config: expect.objectContaining({ output_format: "jpg" }) });

    for (const params of [{ output_format: "webp" }, { output_format: "gif" }, { unknown_field: true }]) {
      expect(
        await validateGenerateSubmission({
          type: "image",
          model: "image-public",
          optionId: "opt-img",
          prompt: "cat",
          params,
        }),
      ).toEqual({ ok: false, status: 422, errorCode: "generate.invalid_params" });
    }

    expect(
      await validateGenerateSubmission({
        type: "image",
        model: "image-narrow",
        optionId: "opt-narrow",
        prompt: "cat",
        params: { output_format: "jpg" },
      }),
    ).toEqual({ ok: false, status: 422, errorCode: "generate.invalid_params" });

    const textDefault = await validateGenerateSubmission({
      type: "llm",
      model: "text-public",
      optionId: "opt-text",
      prompt: "hello",
      params: {},
    });
    expect(textDefault).toMatchObject({ ok: true, config: expect.objectContaining({ reasoning_effort: "medium" }) });

    const textHigh = await validateGenerateSubmission({
      type: "llm",
      model: "text-public",
      optionId: "opt-text",
      prompt: "hello",
      params: { reasoning_effort: "high" },
    });
    expect(textHigh).toMatchObject({ ok: true, config: expect.objectContaining({ reasoning_effort: "high" }) });

    for (const params of [{ reasoning_effort: "low" }, { output_format: "png" }]) {
      expect(
        await validateGenerateSubmission({
          type: "llm",
          model: "text-public",
          optionId: "opt-text",
          prompt: "hello",
          params,
        }),
      ).toEqual({ ok: false, status: 422, errorCode: "generate.invalid_params" });
    }
  });
});

describe("执行快照冻结与运行时顶层透传（规则 5）", () => {
  it("buildExecutionSnapshot 冻结生效 paramSchema（本地定义物化为完整字段，修改原模型不影响快照）", () => {
    const graph = customGraph();
    const snapshot = snapshotOf(graph, {
      modelCode: "image-public",
      optionId: "opt-img",
      routeId: "r-a",
      capability: "image",
    });
    const custom = snapshot.paramSchema.fields.find((f) => f.key === "output_format");
    expect(custom).toEqual({
      key: "output_format",
      label: "输出格式",
      labels: { zh: "输出格式", en: "Output format" },
      type: "segmented",
      options: ["png", "jpg", "webp"],
      default: "png",
      optionLabels: {
        png: { zh: "PNG 图片", en: "PNG image" },
        jpg: { zh: "JPG 图片", en: "JPG image" },
        webp: { zh: "WebP", en: "WebP" },
      },
    });
    expect("customFields" in snapshot.paramSchema).toBe(false);

    // 序列化 / 解析往返；修改原模型定义后快照保持不变并继续按冻结定义透传
    expect(parseExecutionSnapshot(serializeExecutionSnapshot(snapshot))).toEqual(snapshot);
    const source = graph.channelModels[0]!.paramSchema;
    source.customFields = [];
    expect(snapshot.paramSchema.fields.some((f) => f.key === "output_format")).toBe(true);

    const imageReq = buildTaskUpstreamRequest(snapshot, {
      prompt: "cat",
      config: { output_format: "jpg", ratio: "1:1", resolution: "1k" },
      refs: { images: [], videos: [], audios: [] },
    });
    expect(imageReq.body).toMatchObject({ model: "flux-pro", prompt: "cat", output_format: "jpg" });
    expect(imageReq.body).not.toHaveProperty("format");
    expect(imageReq.body).not.toHaveProperty("output");
  });

  it("文本快照按冻结定义顶层透传 reasoning_effort，无嵌套对象", () => {
    const graph = customGraph();
    const snapshot = snapshotOf(graph, {
      modelCode: "text-public",
      optionId: "opt-text",
      routeId: "r-c",
      capability: "text",
    });
    const textReq = buildTaskUpstreamRequest(snapshot, {
      prompt: "hello",
      config: { reasoning_effort: "high" },
      refs: { images: [], videos: [], audios: [] },
    });
    expect(textReq.body).toMatchObject({
      model: "deepseek-chat",
      messages: [{ role: "user", content: "hello" }],
      reasoning_effort: "high",
    });
    expect(textReq.body).not.toHaveProperty("reasoning");
  });

  it("缺少 paramSchema 的旧快照解析为 null，并区分旧快照与普通损坏", () => {
    const graph = customGraph();
    const snapshot = snapshotOf(graph, {
      modelCode: "text-public",
      optionId: "opt-text",
      routeId: "r-c",
      capability: "text",
    });
    const legacy = { ...snapshot, paramSchema: undefined };
    expect(parseExecutionSnapshot(JSON.stringify(legacy))).toBeNull();
    expect(parseExecutionSnapshotResult(JSON.stringify(legacy))).toEqual({
      ok: false,
      reason: "legacy_missing_param_schema",
    });
    expect(parseExecutionSnapshotResult("{bad json")).toEqual({ ok: false, reason: "invalid" });
    expect(parseExecutionSnapshotResult(JSON.stringify({ ...snapshot, paramSchema: { version: 1, fields: "x" } }))).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(parseExecutionSnapshotResult(serializeExecutionSnapshot(snapshot))).toEqual({ ok: true, snapshot });
  });
});
