/**
 * 选项内调度（specs/platform/admin-channels-models.md 规则 12）：
 * 优先级档降序、档内权重随机、冷却跳过与降档、已尝试线路不重试、
 * 规划中协议 / 停用实体不进入候选、无候选与全冷却的区分。
 */
import { describe, expect, it, vi } from "vitest";

import {
  buildExecutionTemplate,
  defaultChannelSchema,
  defaultTextCapabilities,
  type ChannelModelRecord,
  type ChannelRecord,
  type ExecutionRouteRecord,
} from "@leosa/shared/channels";

import { selectRouteForOption, weightedPickRoute } from "@server/services/platform/scheduler";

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

function channelModel(id: string, channelId: string, protocol = "openai-image"): ChannelModelRecord {
  return {
    id,
    channelId,
    upstreamModelKey: `upstream-${id}`,
    capability: "image",
    protocol,
    enabled: true,
    paramSchema: defaultChannelSchema("image", `upstream-${id}`),
    videoModes: null,
    textCapabilities: null,
    executionConfig: buildExecutionTemplate(protocol, "image", `upstream-${id}`),
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function route(
  id: string,
  channelModelId: string,
  priority: number,
  weight: number,
  enabled = true,
): ExecutionRouteRecord {
  return { id, channelModelId, priority, weight, enabled };
}

describe("weightedPickRoute", () => {
  const routes = [route("r1", "cm1", 1, 1), route("r2", "cm2", 1, 3)];

  it("空列表返回 null", () => {
    expect(weightedPickRoute([], () => 0)).toBeNull();
  });

  it("按权重区间抽取", () => {
    expect(weightedPickRoute(routes, () => 0)?.id).toBe("r1");
    expect(weightedPickRoute(routes, () => 0.249)?.id).toBe("r1");
    expect(weightedPickRoute(routes, () => 0.25)?.id).toBe("r2");
    expect(weightedPickRoute(routes, () => 0.999)?.id).toBe("r2");
  });

  it("权重非正或非法按 1 处理", () => {
    const invalid = [route("r1", "cm1", 1, 0), route("r2", "cm2", 1, 2)];
    expect(weightedPickRoute(invalid, () => 0.2)?.id).toBe("r1");
    expect(weightedPickRoute(invalid, () => 0.4)?.id).toBe("r2");
    const nan = [route("r1", "cm1", 1, Number.NaN), route("r2", "cm2", 1, Number.NaN)];
    expect(weightedPickRoute(nan, () => 0.6)?.id).toBe("r2");
  });

  it("rng 返回非法值时兜底取首条", () => {
    expect(weightedPickRoute(routes, () => Number.NaN)?.id).toBe("r1");
    expect(weightedPickRoute(routes, () => -1)?.id).toBe("r1");
  });
});

describe("selectRouteForOption", () => {
  const graph = {
    channels: [channel("ch-1"), channel("ch-2")],
    channelModels: [
      channelModel("cm-a1", "ch-1"),
      channelModel("cm-a2", "ch-1"),
      channelModel("cm-b1", "ch-2"),
      channelModel("cm-planned", "ch-1", "ark-image"),
    ],
  };

  const option = {
    enabled: true,
    routes: [
      route("r-a1", "cm-a1", 10, 1),
      route("r-a2", "cm-a2", 10, 3),
      route("r-b1", "cm-b1", 5, 1),
      route("r-planned", "cm-planned", 99, 1),
      route("r-disabled", "cm-a1", 99, 1, false),
    ],
  };

  it("先取最高优先级档，档内按权重随机，冷却检查使用渠道与渠道模型 id", async () => {
    const isCooling = vi.fn(async () => false);
    const low = await selectRouteForOption({ graph, option, capability: "image", isCooling, rng: () => 0 });
    expect(low.route?.id).toBe("r-a1");
    expect(low.hadCandidates).toBe(true);

    const high = await selectRouteForOption({ graph, option, capability: "image", isCooling, rng: () => 0.5 });
    expect(high.route?.id).toBe("r-a2");
    expect(isCooling).toHaveBeenCalledWith("ch-1", "cm-a1");
    expect(isCooling).toHaveBeenCalledWith("ch-1", "cm-a2");
    expect(isCooling).not.toHaveBeenCalledWith("ch-1", "cm-planned");
  });

  it("当前档全部冷却时降档到下一优先级", async () => {
    const isCooling = vi.fn(async (channelId: string, channelModelId: string) => channelModelId === "cm-a1" || channelModelId === "cm-a2");
    const result = await selectRouteForOption({ graph, option, capability: "image", isCooling, rng: () => 0 });
    expect(result.route?.id).toBe("r-b1");
    expect(result.hadCandidates).toBe(true);
    expect(channelIdCheck(isCooling)).toBe(true);
  });

  it("全部候选冷却时返回 route=null 且 hadCandidates=true", async () => {
    const isCooling = vi.fn(async () => true);
    const result = await selectRouteForOption({ graph, option, capability: "image", isCooling });
    expect(result).toEqual({ route: null, hadCandidates: true });
  });

  it("已尝试线路不再重试；排除后无候选时 hadCandidates=false", async () => {
    const isCooling = vi.fn(async () => false);
    const partial = await selectRouteForOption({
      graph,
      option,
      capability: "image",
      excludedRouteIds: new Set(["r-a1", "r-a2"]),
      isCooling,
      rng: () => 0,
    });
    expect(partial.route?.id).toBe("r-b1");

    isCooling.mockClear();
    const none = await selectRouteForOption({
      graph,
      option,
      capability: "image",
      excludedRouteIds: new Set(["r-a1", "r-a2", "r-b1"]),
      isCooling,
    });
    expect(none).toEqual({ route: null, hadCandidates: false });
    expect(isCooling).not.toHaveBeenCalled();
  });

  it("能力不匹配或选项停用时无候选", async () => {
    const isCooling = vi.fn(async () => false);
    expect(await selectRouteForOption({ graph, option, capability: "video", isCooling })).toEqual({
      route: null,
      hadCandidates: false,
    });
    expect(
      await selectRouteForOption({ graph, option: { ...option, enabled: false }, capability: "image", isCooling }),
    ).toEqual({ route: null, hadCandidates: false });
  });

  it("文本素材数量按 requiredMediaCounts 过滤线路能力；0 不限制能力", async () => {
    const textModel = (id: string, maxImages: number, maxVideos = 0, maxAudios = 0): ChannelModelRecord => {
      const caps = defaultTextCapabilities();
      caps.input.images = { maxImages, maxImageBytes: maxImages > 0 ? 1024 : 0 };
      caps.input.videos = { maxVideos, maxVideoBytes: maxVideos > 0 ? 1024 : 0 };
      caps.input.audios = { maxAudios, maxAudioBytes: maxAudios > 0 ? 1024 : 0 };
      return {
        ...channelModel(id, "ch-1", "openai-chat"),
        capability: "text",
        paramSchema: defaultChannelSchema("text", `upstream-${id}`),
        executionConfig: buildExecutionTemplate("openai-chat", "text", `upstream-${id}`),
        textCapabilities: caps,
      };
    };
    const textGraph = {
      channels: [channel("ch-1")],
      channelModels: [
        textModel("cm-no", 0),
        textModel("cm-two", 2),
        textModel("cm-four", 4, 1, 1),
      ],
    };
    const textOption = {
      enabled: true,
      routes: [
        route("r-no", "cm-no", 10, 1),
        route("r-two", "cm-two", 5, 1),
        route("r-four", "cm-four", 1, 1),
      ],
    };
    const isCooling = vi.fn(async () => false);
    expect((await selectRouteForOption({
      graph: textGraph,
      option: textOption,
      capability: "text",
      requiredMediaCounts: { images: 0, videos: 0, audios: 0 },
      isCooling,
    })).route?.id).toBe("r-no");
    expect((await selectRouteForOption({
      graph: textGraph,
      option: textOption,
      capability: "text",
      requiredMediaCounts: { images: 1 },
      isCooling,
    })).route?.id).toBe("r-two");
    expect((await selectRouteForOption({
      graph: textGraph,
      option: textOption,
      capability: "text",
      requiredMediaCounts: { images: 3 },
      isCooling,
    })).route?.id).toBe("r-four");
    expect((await selectRouteForOption({
      graph: textGraph,
      option: textOption,
      capability: "text",
      requiredMediaCounts: { videos: 1, audios: 1 },
      isCooling,
    })).route?.id).toBe("r-four");
    expect(await selectRouteForOption({
      graph: textGraph,
      option: textOption,
      capability: "text",
      requiredMediaCounts: { images: 5 },
      isCooling,
    })).toEqual({ route: null, hadCandidates: false });
  });
});

function channelIdCheck(isCooling: ReturnType<typeof vi.fn>): boolean {
  return isCooling.mock.calls.every(([channelId]) => channelId === "ch-1" || channelId === "ch-2");
}
