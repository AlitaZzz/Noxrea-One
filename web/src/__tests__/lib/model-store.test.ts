/**
 * 模型配置写操作回归测试：写请求失败时不得修改本地状态（fail-throw 契约）。
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/client";
import { globalFeedback } from "@/lib/feedback";

const mocks = vi.hoisted(() => ({
  updateProvider: vi.fn(),
  deleteProvider: vi.fn(),
  setModelCapability: vi.fn(),
  addModel: vi.fn(),
  createProvider: vi.fn(),
  setProviderModels: vi.fn(),
  fetchModelsList: vi.fn(),
  fetchProviders: vi.fn(),
}));

vi.mock("@/lib/api/model-api", () => ({
  modelApi: {
    updateProvider: (...args: unknown[]) => mocks.updateProvider(...args),
    deleteProvider: (...args: unknown[]) => mocks.deleteProvider(...args),
    setModelCapability: (...args: unknown[]) => mocks.setModelCapability(...args),
    addModel: (...args: unknown[]) => mocks.addModel(...args),
    createProvider: (...args: unknown[]) => mocks.createProvider(...args),
    setProviderModels: (...args: unknown[]) => mocks.setProviderModels(...args),
    fetchProviders: (...args: unknown[]) => mocks.fetchProviders(...args),
    fetchProviderApiKey: vi.fn(),
    fetchModelsList: (...args: unknown[]) => mocks.fetchModelsList(...args),
    fetchPresets: vi.fn(async () => []),
    fetchModelParams: vi.fn(async () => ({})),
  },
}));

vi.mock("@/lib/i18n/config", () => ({
  default: { t: (k: string) => k, exists: () => false },
}));

import { useModelStore } from "@/lib/model-store";

const notifyError = vi.spyOn(globalFeedback.notification, "error").mockImplementation(() => {});

const PROVIDER = {
  id: "p1",
  name: "旧名称",
  baseUrl: "https://api.example.com/v1",
  apiKey: "sk-test",
  models: [{ id: "m1", name: "gpt-x", capabilities: [] as ("image")[] }],
};

describe("model-store 写操作", () => {
  beforeEach(() => {
    mocks.updateProvider.mockReset();
    mocks.deleteProvider.mockReset();
    mocks.setModelCapability.mockReset();
    mocks.addModel.mockReset();
    mocks.createProvider.mockReset();
    mocks.setProviderModels.mockReset();
    mocks.fetchProviders.mockReset();
    mocks.fetchProviders.mockResolvedValue([structuredClone(PROVIDER)]);
    notifyError.mockClear();
    useModelStore.setState({ providers: [structuredClone(PROVIDER)] });
  });

  it("更新供应商失败时不改本地状态并提示", async () => {
    mocks.updateProvider.mockRejectedValue(new ApiError(500, "服务内部错误"));

    const ok = await useModelStore.getState().updateProvider("p1", { name: "新名称" });

    expect(ok).toBe(false);
    expect(useModelStore.getState().providers[0].name).toBe("旧名称");
    expect(notifyError).toHaveBeenCalled();
  });

  it("更新供应商成功时合并本地状态", async () => {
    mocks.updateProvider.mockResolvedValue(undefined);

    const ok = await useModelStore.getState().updateProvider("p1", { name: "新名称" });

    expect(ok).toBe(true);
    expect(useModelStore.getState().providers[0].name).toBe("新名称");
    expect(notifyError).not.toHaveBeenCalled();
  });

  it("删除供应商失败时保留该供应商", async () => {
    mocks.deleteProvider.mockRejectedValue(new ApiError(403, "无权访问"));

    const ok = await useModelStore.getState().deleteProvider("p1");

    expect(ok).toBe(false);
    expect(useModelStore.getState().providers).toHaveLength(1);
    expect(notifyError).toHaveBeenCalled();
  });

  it("能力勾选失败时不写入本地", async () => {
    mocks.setModelCapability.mockRejectedValue(new ApiError(500, "服务内部错误"));

    const ok = await useModelStore.getState().toggleModelCapability("p1", "m1", "image");

    expect(ok).toBe(false);
    expect(useModelStore.getState().providers[0].models[0].capabilities).toEqual([]);
    expect(notifyError).toHaveBeenCalled();
  });

  it("能力勾选成功时写入本地", async () => {
    mocks.setModelCapability.mockResolvedValue(undefined);

    const ok = await useModelStore.getState().toggleModelCapability("p1", "m1", "image");

    expect(ok).toBe(true);
    expect(useModelStore.getState().providers[0].models[0].capabilities).toEqual(["image"]);
  });

  it("新增模型失败时不写入本地", async () => {
    mocks.addModel.mockRejectedValue(new ApiError(400, "模型名重复"));

    const ok = await useModelStore.getState().addModel("p1", "gpt-y");

    expect(ok).toBe(false);
    expect(useModelStore.getState().providers[0].models).toHaveLength(1);
    expect(notifyError).toHaveBeenCalled();
  });

  it("批量写入失败时不改本地能力", async () => {
    mocks.setProviderModels.mockRejectedValue(new ApiError(500, "服务内部错误"));

    const ok = await useModelStore.getState().setProviderModels("p1", [
      { name: "gpt-x", capabilities: ["image"] },
    ]);

    expect(ok).toBe(false);
    expect(useModelStore.getState().providers[0].models[0].capabilities).toEqual([]);
    expect(notifyError).toHaveBeenCalled();
  });

  it("写入成功但重新拉取失败时仍算成功，并按入参就地更新本地", async () => {
    mocks.setProviderModels.mockResolvedValue(undefined);
    mocks.fetchProviders.mockRejectedValue(new ApiError(500, "服务内部错误"));

    const ok = await useModelStore.getState().setProviderModels("p1", [
      { name: "gpt-x", capabilities: ["image"] },
    ]);

    // 服务端已写入，不能因刷新列表失败就提示「批量更新失败」
    expect(ok).toBe(true);
    expect(useModelStore.getState().providers[0].models[0].capabilities).toEqual(["image"]);
  });

  it("新增供应商失败时不写入本地", async () => {
    mocks.createProvider.mockRejectedValue(new ApiError(0, "无法连接服务器"));

    const ok = await useModelStore.getState().addProvider("p2", "https://x.com/v1", "sk");

    expect(ok).toBe(false);
    expect(useModelStore.getState().providers).toHaveLength(1);
    expect(notifyError).toHaveBeenCalled();
  });
});

describe("findModelParams 能力归一化", () => {
  const llmConfig = {
    fields: [{ name: "messages", type: "number" as const, order: 1 }],
    allowedFields: ["messages", "stream"],
  };
  const imageConfig = {
    fields: [{ name: "ratio", type: "select" as const, order: 1, options: ["1:1"] }],
  };

  beforeEach(() => {
    useModelStore.setState({
      providers: [
        {
          id: "p1",
          name: "供应商",
          baseUrl: "https://api.example.com/v1",
          apiKey: "sk-test",
          models: [],
        },
      ],
      modelParamsCache: {
        "*example*": {
          "gpt-x": { llm: llmConfig, image: imageConfig },
        },
        _default: { llm: llmConfig, image: imageConfig },
      } as never,
    });
  });

  it("text 归一化为 llm 后命中模型级配置", () => {
    const params = useModelStore.getState().findModelParams("p1", "gpt-x", "text");
    expect(params).toEqual(llmConfig);
  });

  it("非 text 能力原样匹配（image）", () => {
    const params = useModelStore.getState().findModelParams("p1", "gpt-x", "image");
    expect(params).toEqual(imageConfig);
  });

  it("未命中模型回退 _default，text 同样归一化为 llm", () => {
    const params = useModelStore.getState().findModelParams("p1", "unknown", "text");
    expect(params).toEqual(llmConfig);
  });
});

describe("model-store initialize 并发去重", () => {
  beforeEach(() => {
    mocks.fetchProviders.mockReset();
    useModelStore.setState({
      providers: [],
      initialized: false,
      initializeFailed: false,
    });
  });

  it("并发 initialize 共享同一次拉取（StrictMode 双挂载不双发请求）", async () => {
    let resolveFetch!: (v: unknown) => void;
    mocks.fetchProviders.mockImplementation(
      () => new Promise((resolve) => { resolveFetch = resolve; }),
    );

    const a = useModelStore.getState().initialize();
    const b = useModelStore.getState().initialize();
    expect(mocks.fetchProviders).toHaveBeenCalledTimes(1);

    resolveFetch([structuredClone(PROVIDER)]);
    await Promise.all([a, b]);

    expect(mocks.fetchProviders).toHaveBeenCalledTimes(1);
    expect(useModelStore.getState().initialized).toBe(true);
  });

  it("失败后在途标记清空，后续 initialize 可重试", async () => {
    mocks.fetchProviders.mockRejectedValueOnce(new ApiError(500, "服务内部错误"));

    await useModelStore.getState().initialize();
    expect(useModelStore.getState().initializeFailed).toBe(true);

    mocks.fetchProviders.mockResolvedValue([structuredClone(PROVIDER)]);
    await useModelStore.getState().initialize();
    expect(useModelStore.getState().initialized).toBe(true);
    expect(mocks.fetchProviders).toHaveBeenCalledTimes(2);
  });

  it("已初始化后再次 initialize 不再发请求", async () => {
    mocks.fetchProviders.mockResolvedValue([structuredClone(PROVIDER)]);

    await useModelStore.getState().initialize();
    await useModelStore.getState().initialize();

    expect(mocks.fetchProviders).toHaveBeenCalledTimes(1);
  });
});

describe("findModelParams 共享匹配器回归", () => {
  const hostLlm = {
    fields: [{ name: "host_field", type: "number" as const, order: 1 }],
    allowedFields: ["host_field"],
  };
  const defaultLlm = {
    fields: [{ name: "default_field", type: "number" as const, order: 1 }],
    allowedFields: ["default_field"],
  };
  const exactLlm = {
    fields: [{ name: "exact_field", type: "number" as const, order: 1 }],
    allowedFields: ["exact_field"],
  };
  const wildcardLlm = {
    fields: [{ name: "wild_field", type: "number" as const, order: 1 }],
    allowedFields: ["wild_field"],
  };
  const defaultImage = {
    fields: [{ name: "default_ratio", type: "select" as const, order: 1, options: ["1:1"] }],
  };
  const wildcardImage = {
    fields: [{ name: "wild_ratio", type: "select" as const, order: 1, options: ["16:9"] }],
  };

  const provider = (id: string, baseUrl: string) => ({
    id,
    name: id,
    baseUrl,
    apiKey: "sk-test",
    models: [],
  });

  it("模型命中但缺少目标能力时回落 _default，不再匹配同 host 其他通配模型", () => {
    useModelStore.setState({
      providers: [provider("p1", "https://api.example.com/v1")],
      modelParamsCache: {
        "*example*": {
          "gpt-4": { llm: hostLlm },
          "gpt-*": { image: wildcardImage },
        },
        _default: { llm: hostLlm, image: defaultImage },
      } as never,
    });

    expect(useModelStore.getState().findModelParams("p1", "gpt-4", "image")).toEqual(defaultImage);
    expect(useModelStore.getState().findModelParams("p1", "gpt-5", "image")).toEqual(wildcardImage);
  });

  it("精确模型名优先于通配模型（与键的书写顺序无关）", () => {
    useModelStore.setState({
      providers: [provider("p1", "https://api.example.com/v1")],
      modelParamsCache: {
        "*example*": {
          "gpt-*": { llm: wildcardLlm },
          "gpt-4": { llm: exactLlm },
        },
        _default: { llm: defaultLlm },
      } as never,
    });

    expect(useModelStore.getState().findModelParams("p1", "gpt-4", "text")).toEqual(exactLlm);
    expect(useModelStore.getState().findModelParams("p1", "gpt-5", "text")).toEqual(wildcardLlm);
  });

  it("供应商不存在或 baseUrl 为空时 host 为 null，直接走 _default 而非 host 配置", () => {
    useModelStore.setState({
      providers: [
        provider("p1", "https://api.example.com/v1"),
        provider("p2", ""),
      ],
      modelParamsCache: {
        "*example*": { "gpt-x": { llm: hostLlm } },
        _default: { llm: defaultLlm },
      } as never,
    });

    expect(useModelStore.getState().findModelParams("p1", "gpt-x", "text")).toEqual(hostLlm);
    expect(useModelStore.getState().findModelParams("missing", "gpt-x", "text")).toEqual(defaultLlm);
    expect(useModelStore.getState().findModelParams("p2", "gpt-x", "text")).toEqual(defaultLlm);
  });

  it("模型级条目缺少 fields 时回退 _default 的有效字段配置", () => {
    useModelStore.setState({
      providers: [provider("p1", "https://api.example.com/v1")],
      modelParamsCache: {
        "*example*": { "gpt-x": { llm: { allowedFields: ["messages"] } } },
        _default: { llm: defaultLlm },
      } as never,
    });

    expect(useModelStore.getState().findModelParams("p1", "gpt-x", "text")).toEqual(defaultLlm);
  });
});

describe("model-store 写操作串行队列", () => {
  beforeEach(() => {
    mocks.setModelCapability.mockReset();
    mocks.setProviderModels.mockReset();
    mocks.fetchProviders.mockReset();
    mocks.fetchProviders.mockResolvedValue([structuredClone(PROVIDER)]);
    mocks.fetchModelsList.mockReset();
    notifyError.mockClear();
    useModelStore.setState({ providers: [structuredClone(PROVIDER)] });
  });

  it("并发勾选同一模型的不同能力依次基于最新状态累加，不丢改动", async () => {
    mocks.setModelCapability.mockResolvedValue(undefined);

    const [first, second] = await Promise.all([
      useModelStore.getState().toggleModelCapability("p1", "m1", "image"),
      useModelStore.getState().toggleModelCapability("p1", "m1", "video"),
    ]);

    expect(first).toBe(true);
    expect(second).toBe(true);
    expect(mocks.setModelCapability.mock.calls.map((call) => call[2])).toEqual([
      ["image"],
      ["image", "video"],
    ]);
    expect(useModelStore.getState().providers[0].models[0].capabilities).toEqual([
      "image",
      "video",
    ]);
  });

  it("队列中前一项失败不阻塞后续项，后续项仍基于最新成功状态计算", async () => {
    mocks.setModelCapability
      .mockRejectedValueOnce(new ApiError(500, "服务内部错误"))
      .mockResolvedValueOnce(undefined);

    const [first, second] = await Promise.all([
      useModelStore.getState().toggleModelCapability("p1", "m1", "image"),
      useModelStore.getState().toggleModelCapability("p1", "m1", "video"),
    ]);

    expect(first).toBe(false);
    expect(second).toBe(true);
    expect(useModelStore.getState().providers[0].models[0].capabilities).toEqual(["video"]);
  });

  it("fetchModels 上游 data 非数组时按失败处理，不清空已有模型与能力", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.fetchModelsList.mockResolvedValueOnce({
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({ code: 200, data: { unexpected: true } }),
    });

    const result = await useModelStore.getState().fetchModels("p1");

    expect(result.success).toBe(false);
    expect(mocks.setProviderModels).not.toHaveBeenCalled();
    expect(useModelStore.getState().providers[0].models).toEqual(PROVIDER.models);
    expect(notifyError).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();
  });

  it("fetchModels 成功时合并保留已有能力，并把新模型能力置空", async () => {
    useModelStore.setState({
      providers: [
        {
          ...structuredClone(PROVIDER),
          models: [{ id: "m1", name: "gpt-x", capabilities: ["image"] }],
        },
      ],
    });
    mocks.fetchModelsList.mockResolvedValueOnce({
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({
        code: 200,
        data: [{ id: "gpt-x" }, { id: "new-y" }, { id: "gpt-x" }],
      }),
    });
    mocks.setProviderModels.mockResolvedValue(undefined);
    mocks.fetchProviders.mockResolvedValueOnce([
      {
        ...structuredClone(PROVIDER),
        models: [
          { id: "m1", name: "gpt-x", capabilities: ["image"] },
          { id: "m2", name: "new-y", capabilities: [] },
        ],
      },
    ]);

    const result = await useModelStore.getState().fetchModels("p1");

    expect(result).toEqual({ success: true });
    expect(mocks.setProviderModels).toHaveBeenCalledWith("p1", [
      { name: "gpt-x", capabilities: ["image"] },
      { name: "new-y", capabilities: [] },
    ]);
    expect(useModelStore.getState().providers[0].models).toHaveLength(2);
    expect(notifyError).not.toHaveBeenCalled();
  });

  it("fetchModels 写入失败只提示一次，返回失败且不改本地状态", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.fetchModelsList.mockResolvedValueOnce({
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({ code: 200, data: [{ id: "gpt-x" }] }),
    });
    mocks.setProviderModels.mockRejectedValueOnce(new ApiError(500, "写入失败"));

    const result = await useModelStore.getState().fetchModels("p1");

    expect(result.success).toBe(false);
    expect(notifyError).toHaveBeenCalledTimes(1);
    expect(useModelStore.getState().providers[0].models).toEqual(PROVIDER.models);
    errorSpy.mockRestore();
  });

  it("批量写入的迟到列表重拉不会覆盖期间新增的供应商（全局队列串行化）", async () => {
    let resolveReload!: (v: unknown) => void;
    let resolveCreate!: (v: unknown) => void;
    mocks.createProvider.mockReset();
    mocks.setProviderModels.mockReset();
    mocks.fetchProviders.mockReset();
    mocks.setProviderModels.mockResolvedValue(undefined);
    mocks.fetchProviders.mockImplementationOnce(
      () => new Promise((resolve) => { resolveReload = resolve; }),
    );
    mocks.createProvider.mockImplementationOnce(
      () => new Promise((resolve) => { resolveCreate = resolve; }),
    );
    useModelStore.setState({
      providers: [
        structuredClone(PROVIDER),
        { id: "p2", name: "供应商二", baseUrl: "https://p2.example.com/v1", apiKey: "sk-2", models: [] },
      ],
    });

    const save = useModelStore.getState().setProviderModels("p1", [
      { name: "gpt-x", capabilities: ["image"] },
    ]);
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.fetchProviders).toHaveBeenCalledTimes(1);

    // 重拉在途时新增另一供应商：必须排在队列后，不能先落本地再被迟到的旧快照覆盖
    const add = useModelStore.getState().addProvider("p3", "https://p3.example.com/v1", "sk-3");
    await Promise.resolve();
    expect(mocks.createProvider).not.toHaveBeenCalled();

    resolveReload([
      {
        ...structuredClone(PROVIDER),
        models: [{ id: "m1", name: "gpt-x", capabilities: ["image"] }],
      },
      { id: "p2", name: "供应商二", baseUrl: "https://p2.example.com/v1", apiKey: "sk-2", models: [] },
    ]);
    await save;

    await vi.waitFor(() => expect(mocks.createProvider).toHaveBeenCalledTimes(1));
    resolveCreate({ id: "p3" });
    expect(await add).toBe(true);

    expect(useModelStore.getState().providers.map((c) => c.id)).toEqual(["p1", "p2", "p3"]);
    expect(useModelStore.getState().providers[0].models[0].capabilities).toEqual(["image"]);
  });

  it("写入成功但重拉返回非数组时按入参就地更新本地，仍算成功", async () => {
    mocks.setProviderModels.mockResolvedValue(undefined);
    mocks.fetchProviders.mockResolvedValueOnce({ unexpected: true });

    const ok = await useModelStore.getState().setProviderModels("p1", [
      { name: "gpt-x", capabilities: ["image"] },
    ]);

    expect(ok).toBe(true);
    expect(useModelStore.getState().providers[0].models[0]).toMatchObject({
      id: "m1",
      name: "gpt-x",
      capabilities: ["image"],
    });
  });
});
