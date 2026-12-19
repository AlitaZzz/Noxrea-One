/**
 * 模型与供应商状态仓库。
 * 管理供应商及其模型清单的增删改、能力标记，
 * 支持从供应商远端拉取模型列表、读取服务商预设与模型参数配置缓存。
 */
import {
  hostFromBaseUrl,
  normalizeCapability,
  type ProviderProtocol,
  resolveModelUiRaw,
} from "@leosa/shared/model-config";
import { isRecord } from "@leosa/shared/object";
import { stripTrailingSlash } from "@leosa/shared/url";
import { create } from "zustand";

import { ApiError } from "@/lib/api/client";
import { parseErrorBody, resolveApiError } from "@/lib/api/error-message";
import { modelApi } from "@/lib/api/model-api";
import { notifyFailure, notifyFailureMessage } from "@/lib/global-notification";
import i18n from "@/lib/i18n/config";
import { captureSession, onSessionChange, SessionChangedError } from "@/lib/session-lifecycle";
import type { ModelCapability, ModelInfo, ModelParamConfig, ModelProvider, ProviderPreset } from "@/lib/types/models";

/** 拉取远端模型列表失败：toast 统一在此弹出，调用方只处理成功分支 */
function fetchModelsFailure(msg: string): { success: false; error: string } {
  notifyFailureMessage(msg);
  return { success: false, error: msg };
}

interface ProviderModelInput {
  name: string;
  capabilities: ModelCapability[];
}

/** 远端模型列表与本地已有模型合并：保留仍存在的已有能力配置，新模型能力为空（重名去重）。 */
function mergeFetchedModels(
  existing: readonly ModelInfo[],
  fetchedNames: readonly string[],
): ProviderModelInput[] {
  const fetchedSet = new Set(fetchedNames);
  const merged: ProviderModelInput[] = [];
  const seen = new Set<string>();
  for (const ex of existing) {
    if (fetchedSet.has(ex.name) && !seen.has(ex.name)) {
      seen.add(ex.name);
      merged.push({ name: ex.name, capabilities: ex.capabilities || [] });
    }
  }
  for (const name of fetchedNames) {
    if (!seen.has(name)) {
      seen.add(name);
      merged.push({ name, capabilities: [] });
    }
  }
  return merged;
}

/**
 * model-ui.json v2 结构：
 *   - `_default`：capability → 配置（两层）
 *   - host 通配条目：模型名 → capability → 配置（三层），另有 `_endpoints` 路由键
 */
type ModelParamsMap = Record<string, Record<string, ModelParamConfig> | Record<string, Record<string, ModelParamConfig>>>;

interface ModelState {
  providers: ModelProvider[];
  presets: ProviderPreset[];
  modelParamsCache: ModelParamsMap;
  /** 拉取成功（含空列表）为 true；失败保持 false 以允许后续调用重试 */
  initialized: boolean;
  /** 首次拉取失败标记，供 UI 展示重试入口 */
  initializeFailed: boolean;
  initialize: () => Promise<void>;
  findModelParams: (providerId: string, modelName: string, capability: string) => ModelParamConfig | null;

  addProvider: (name: string, baseUrl: string, apiKey: string, protocol?: ProviderProtocol) => Promise<boolean>;
  updateProvider: (id: string, patch: Partial<Pick<ModelProvider, "name" | "baseUrl" | "apiKey" | "protocol">>) => Promise<boolean>;
  fetchProviderApiKey: (id: string) => Promise<string>;
  deleteProvider: (id: string) => Promise<boolean>;

  addModel: (providerId: string, name: string) => Promise<boolean>;
  deleteModel: (providerId: string, modelId: string) => Promise<boolean>;
  toggleModelCapability: (providerId: string, modelId: string, cap: ModelCapability) => Promise<boolean>;
  setProviderModels: (providerId: string, models: { name: string; capabilities: ModelCapability[] }[]) => Promise<boolean>;
  fetchModels: (providerId: string) => Promise<{ success: boolean; error?: string }>;
  fetchPresets: () => Promise<void>;
}

/**
 * initialize 的在途 promise：并发调用（StrictMode 双挂载 / 多调用方）共享同一次拉取。
 * 在途引用随会话重置；失败后允许重试。
 */
let modelInitInFlight: Promise<void> | null = null;

/**
 * 供应商 / 模型写操作全局串行队列。
 * 所有针对 providers 列表的读写提交（initialize 首次拉取、供应商增删改、
 * 模型增删改与能力勾选、fetchModels 合并、commitProviderModels 重拉）共用同一条
 * 队列：服务端往返后再基于最新本地状态提交，避免跨供应商 / 跨操作并发时
 * 迟到的响应把已完成的改动整体覆盖。队列空时立即开始执行，保持首次请求的
 * 同步发起语义；有在途任务时按入队顺序串行，单个任务失败不阻塞后续任务。
 */
let modelMutationTail: Promise<void> | null = null;

function enqueueModelMutation<T>(run: () => Promise<T>): Promise<T> {
  const start = (): Promise<T> => {
    try {
      return run();
    } catch (e) {
      return Promise.reject(e);
    }
  };
  if (!modelMutationTail) {
    const result = start();
    const tail = result.then(() => undefined, () => undefined);
    modelMutationTail = tail;
    void tail.then(() => {
      if (modelMutationTail === tail) modelMutationTail = null;
    });
    return result;
  }
  const result = modelMutationTail.then(start);
  const tail = result.then(() => undefined, () => undefined);
  modelMutationTail = tail;
  void tail.then(() => {
    if (modelMutationTail === tail) modelMutationTail = null;
  });
  return result;
}

export const useModelStore = create<ModelState>((set, get) => ({
  providers: [],
  presets: [],
  modelParamsCache: {},
  initialized: false,
  initializeFailed: false,

  initialize: () => {
    if (get().initialized) return Promise.resolve();
    if (modelInitInFlight) return modelInitInFlight;
    const session = captureSession();
    const pending = (async () => {
      try {
        await enqueueModelMutation(async () => {
          const providers = await session.run(() => modelApi.fetchProviders<ModelProvider[]>());
          session.assertCurrent();
          if (!Array.isArray(providers)) throw new Error("unexpected providers payload");
          // API 返回 camelCase，与前端 ModelProvider 类型一致，直接使用
          set({ providers, initialized: true, initializeFailed: false });
        });
        await session.run(() => get().fetchPresets());
        session.assertCurrent();
        // 拉取模型参数配置（fields 为唯一数据源）
        try {
          const params = await session.run(() => modelApi.fetchModelParams<ModelParamsMap>());
          session.assertCurrent();
          if (isRecord(params)) set({ modelParamsCache: params });
        } catch {
          // 模型参数拉取失败不阻塞
        }
      } catch (e) {
        if (e instanceof SessionChangedError) return;
        // 失败不置 initialized：与「已初始化（空列表）」区分，后续调用 initialize() 可重试
        set({ initializeFailed: true });
      }
    })().finally(() => {
      if (modelInitInFlight === pending) modelInitInFlight = null;
    });
    modelInitInFlight = pending;
    return pending;
  },

  findModelParams: (providerId: string, modelName: string, capability: string) => {
    // 与后端 getModelParams 共用 shared 匹配器，保证生成面板参数与服务端实际行为不分叉。
    // 前端/DB 能力词表为 "text"，model-ui 配置为 "llm"；入口统一归一化。
    const normalized = normalizeCapability(capability);
    const provider = get().providers.find((c) => c.id === providerId);
    const host = provider?.baseUrl ? hostFromBaseUrl(provider.baseUrl) : null;
    const { specific, fallback } = resolveModelUiRaw<ModelParamConfig>(
      get().modelParamsCache as unknown as Record<string, unknown>,
      host,
      modelName,
      normalized,
    );
    // 后端下发前已把各条目与 _default 按字段合并（fields 必完整），此处
    // Array.isArray 校验仅作防御：下发链路异常时宁可回退 _default 也不渲染空字段。
    if (specific && Array.isArray(specific.fields)) return specific;
    if (fallback && Array.isArray(fallback.fields)) return fallback;
    return null;
  },

  fetchPresets: async () => {
    const session = captureSession();
    try {
      const presets = await session.run(() => modelApi.fetchPresets<ProviderPreset[]>());
      session.assertCurrent();
      if (Array.isArray(presets)) set({ presets });
    } catch {
      // 预设拉取失败不阻塞：下拉为空，用户手敲 base_url
    }
  },

  addProvider: (name, baseUrl, apiKey, protocol) => {
    const session = captureSession();
    return enqueueModelMutation(async () => {
      let data: { id: string };
      try {
        data = await session.run(() => modelApi.createProvider(name, baseUrl, apiKey, protocol));
        session.assertCurrent();
      } catch (e) {
        notifyFailure(e, "model_config.provider_add_failed");
        return false;
      }
      const provider: ModelProvider = { id: data.id, name, baseUrl: stripTrailingSlash(baseUrl), apiKey: apiKey, models: [] };
      if (protocol) provider.protocol = protocol;
      set((s) => ({ providers: [...s.providers, provider] }));
      return true;
    });
  },

  updateProvider: (id, patch) => {
    const session = captureSession();
    const body: Partial<Pick<ModelProvider, "name" | "baseUrl" | "apiKey" | "protocol">> = {};
    if (patch.name !== undefined) body.name = patch.name;
    if (patch.baseUrl !== undefined) body.baseUrl = patch.baseUrl;
    if (patch.apiKey !== undefined) body.apiKey = patch.apiKey;
    if (patch.protocol !== undefined) body.protocol = patch.protocol;
    return enqueueModelMutation(async () => {
      // 校验业务结果：此前无论成败都合并本地状态，UI 还提示「已更新」
      try {
        await session.run(() => modelApi.updateProvider(id, body));
        session.assertCurrent();
      } catch (e) {
        notifyFailure(e, "model_config.provider_update_failed");
        return false;
      }
      // 只合并非 undefined 的字段，避免 undefined 覆盖原有值
      set((s) => ({
        providers: s.providers.map((c) => {
          if (c.id !== id) return c;
          const merged = { ...c };
          for (const [k, v] of Object.entries(patch)) {
            if (v !== undefined) (merged as Record<string, unknown>)[k] = v;
          }
          return merged;
        }),
      }));
      return true;
    });
  },

  fetchProviderApiKey: async (id) => {
    const session = captureSession();
    try {
      const data = await session.run(() => modelApi.fetchProviderApiKey(id));
      session.assertCurrent();
      return data.apiKey;
    } catch (e) {
      if (e instanceof SessionChangedError) throw e;
      throw new Error(
        e instanceof ApiError
          ? e.message
          : resolveApiError(null, undefined, "model_config.api_key_fetch_failed")
      );
    }
  },

  deleteProvider: (id) => {
    const session = captureSession();
    return enqueueModelMutation(async () => {
      try {
        await session.run(() => modelApi.deleteProvider(id));
        session.assertCurrent();
      } catch (e) {
        notifyFailure(e, "model_config.provider_delete_failed");
        return false;
      }
      set((s) => ({ providers: s.providers.filter((c) => c.id !== id) }));
      return true;
    });
  },

  addModel: (providerId, name) => {
    const session = captureSession();
    return enqueueModelMutation(async () => {
      let data: { id: string };
      try {
        data = await session.run(() => modelApi.addModel(providerId, name));
        session.assertCurrent();
      } catch (e) {
        notifyFailure(e, "model_config.model_add_failed");
        return false;
      }
      set((s) => ({
        providers: s.providers.map((c) =>
          c.id === providerId ? { ...c, models: [...c.models, { id: data.id, name, capabilities: [] }] } : c
        ),
      }));
      return true;
    });
  },

  deleteModel: (providerId, modelId) => {
    const session = captureSession();
    return enqueueModelMutation(async () => {
      // 失败不动本地：行还在列表里，用户可重试（失败原因由 store 统一提示）
      try {
        await session.run(() => modelApi.deleteModel(providerId, modelId));
        session.assertCurrent();
      } catch (e) {
        notifyFailure(e, "model_config.model_delete_failed");
        return false;
      }
      set((s) => ({
        providers: s.providers.map((c) =>
          c.id === providerId ? { ...c, models: c.models.filter((m) => m.id !== modelId) } : c
        ),
      }));
      return true;
    });
  },

  toggleModelCapability: (providerId, modelId, cap) => {
    const session = captureSession();
    return enqueueModelMutation(async () => {
      // 在队列执行时读取最新状态：并发勾选同一模型的不同能力会依次累加，不丢改动
      const ch = get().providers.find((c) => c.id === providerId);
      if (!ch) return false;
      const model = ch.models.find((m) => m.id === modelId);
      if (!model) return false;
      const has = model.capabilities?.includes(cap);
      const caps = has
        ? (model.capabilities || []).filter((x) => x !== cap)
        : [...(model.capabilities || []), cap];

      // 失败不动本地：此前先写后忘，勾选看起来生效、刷新就回滚
      try {
        await session.run(() => modelApi.setModelCapability(providerId, modelId, caps));
        session.assertCurrent();
      } catch (e) {
        notifyFailure(e, "model_config.model_capability_failed");
        return false;
      }
      set((s) => ({
        providers: s.providers.map((c) =>
          c.id === providerId ? {
            ...c,
            models: c.models.map((m) => (m.id === modelId ? { ...m, capabilities: caps } : m)),
          } : c
        ),
      }));
      return true;
    });
  },

  setProviderModels: (providerId, models) => {
    const session = captureSession();
    return enqueueModelMutation(() => commitProviderModels(providerId, models, session));
  },

  fetchModels: async (providerId) => {
    const session = captureSession();
    const ch = get().providers.find((c) => c.id === providerId);
    if (!ch) {
      return fetchModelsFailure(i18n.t("error.models.provider_not_found_in_store"));
    }
    if (!ch.baseUrl) {
      return fetchModelsFailure(i18n.t("error.models.provider_no_base_url"));
    }
    try {
      const res = await session.run(() => modelApi.fetchModelsList(providerId));
      session.assertCurrent();

      // 先尝试解析响应体——网关异常时可能是 HTML 而非 JSON，需兜底
      let json: unknown = null;
      try {
        json = await session.run(() => res.json());
        session.assertCurrent();
      } catch (e) {
        if (e instanceof SessionChangedError) throw e;
        json = null;
      }
      const errorBody = parseErrorBody(json);

      // ① HTTP 非 2xx：按服务端错误码取本地化文案，拿不到再退回状态码
      if (!res.ok) {
        // 文案附带请求 ID，便于报障时定位服务端日志
        const msg = resolveApiError(errorBody, res.status, "models.fetch_failed", {
          withRequestId: true,
        });
        console.error("Fetch models failed:", {
          status: res.status,
          statusText: res.statusText,
          body: json,
          msg,
        });
        return fetchModelsFailure(msg);
      }

      // ② 空响应
      if (json === null) {
        return fetchModelsFailure(i18n.t("error.common.empty_response"));
      }

      // ③ 结构异常或业务码非 200
      if (!isRecord(json) || (json as { code?: number }).code !== 200) {
        const msg = resolveApiError(errorBody, undefined, "common.unexpected_response");
        console.error("Fetch models failed:", { status: res.status, body: json, msg });
        return fetchModelsFailure(msg);
      }

      // ④ data 必须是数组：异常结构按失败处理，不能当空列表继续合并，
      // 否则会把供应商下已有模型与能力配置全部清空
      const data = (json as { data?: unknown }).data;
      if (!Array.isArray(data)) {
        const msg = resolveApiError(null, undefined, "common.unexpected_response");
        console.error("Fetch models failed:", { status: res.status, body: json, msg });
        return fetchModelsFailure(msg);
      }
      const fetchedNames: string[] = [];
      const seenNames = new Set<string>();
      for (const entry of data) {
        if (!isRecord(entry)) continue;
        const raw = entry.id ?? entry.name;
        const name = typeof raw === "string" ? raw.trim() : "";
        if (!name || seenNames.has(name)) continue;
        seenNames.add(name);
        fetchedNames.push(name);
      }

      // 合并与写入放在同一队列任务：若等待期间有勾选等写操作排队，
      // 这里读取的是其落盘后的最新模型列表，不会用旧快照覆盖并发改动
      const applied = await enqueueModelMutation(async () => {
        const current = get().providers.find((c) => c.id === providerId);
        if (!current) {
          notifyFailureMessage(i18n.t("error.models.provider_not_found_in_store"));
          return false;
        }
        const merged = mergeFetchedModels(current.models, fetchedNames);
        return commitProviderModels(providerId, merged, session);
      });
      session.assertCurrent();
      // 失败原因已由 commitProviderModels / 上方分支提示，这里不重复弹通知
      if (!applied) {
        return { success: false, error: i18n.t("error.model_config.models_set_failed") };
      }
      return { success: true };
    } catch (e: unknown) {
      if (e instanceof SessionChangedError) return { success: false };
      console.error("Fetch models failed:", e);
      return fetchModelsFailure(e instanceof ApiError ? e.message : i18n.t("error.unknown"));
    }
  },
}));

/**
 * 提交批量模型列表并同步本地：写入成功但重拉列表失败时就地应用入参，
 * 不能把已成功的写操作报成失败（UI 提示会与事实相反）。
 */
async function commitProviderModels(
  providerId: string,
  models: ProviderModelInput[],
  session: ReturnType<typeof captureSession>,
): Promise<boolean> {
  try {
    await session.run(() => modelApi.setProviderModels(providerId, models));
    session.assertCurrent();
  } catch (e) {
    notifyFailure(e, "model_config.models_set_failed");
    return false;
  }
  // 就地更新本地：写入成功但重拉列表失败时，保证勾选结果与服务端一致
  const applyLocally = () => {
    useModelStore.setState((s) => ({
      providers: s.providers.map((c) => {
        if (c.id !== providerId) return c;
        const idByName = new Map(c.models.map((m) => [m.name, m.id]));
        return {
          ...c,
          models: models.map((m) => ({
            id: idByName.get(m.name) ?? m.name,
            name: m.name,
            capabilities: m.capabilities,
          })),
        };
      }),
    }));
  };
  let reload: ModelProvider[];
  try {
    reload = await session.run(() => modelApi.fetchProviders<ModelProvider[]>());
    session.assertCurrent();
  } catch (e) {
    if (e instanceof SessionChangedError) return false;
    // 写入已成功，只是重新拉取列表失败：不能算写失败（那会让 UI 提示与事实相反）
    applyLocally();
    return true;
  }
  if (Array.isArray(reload)) {
    useModelStore.setState({ providers: reload });
    return true;
  }
  applyLocally();
  return true;
}

onSessionChange(() => {
  modelInitInFlight = null;
  // 旧会话的在途请求全部被 session 围栏拦截；重置队列尾避免旧请求拖住新会话初始化
  modelMutationTail = null;
  useModelStore.setState({ providers: [], presets: [], modelParamsCache: {}, initialized: false, initializeFailed: false });
});
