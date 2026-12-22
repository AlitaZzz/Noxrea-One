/**
 * 用户模型目录状态仓库（specs/platform/admin-channels-models.md 规则 13、17）。
 *
 * 全局唯一数据源：目录只读，由 GET /api/models 下发；初始化单飞去重、
 * 受会话围栏保护（旧会话响应与失败一律丢弃）、失败后保持 initialized=false
 * 以允许调用方重试。会话切换时同步清空，避免跨账号串扰。
 */
import { create } from "zustand";

import { fetchModelCatalog } from "@/lib/api/model-catalog-api";
import { captureSession, onSessionChange, SessionChangedError } from "@/lib/session-lifecycle";
import type { PublicModelCatalogEntry } from "@/lib/types/models";

interface ModelCatalogState {
  models: PublicModelCatalogEntry[];
  initialized: boolean;
  initializeFailed: boolean;
  initialize: () => Promise<void>;
}

let initInFlight: Promise<void> | null = null;

export const useModelCatalogStore = create<ModelCatalogState>((set, get) => ({
  models: [],
  initialized: false,
  initializeFailed: false,

  initialize: () => {
    if (get().initialized) return Promise.resolve();
    if (initInFlight) return initInFlight;
    const session = captureSession();
    const pending = (async () => {
      try {
        const data = await session.run(() => fetchModelCatalog());
        session.assertCurrent();
        if (!Array.isArray(data?.models)) throw new Error("unexpected model catalog payload");
        set({ models: data.models, initialized: true, initializeFailed: false });
      } catch (e) {
        if (e instanceof SessionChangedError) return;
        // 失败不置 initialized：与「已初始化（空目录）」区分，后续调用 initialize() 可重试
        set({ initializeFailed: true });
      }
    })().finally(() => {
      if (initInFlight === pending) initInFlight = null;
    });
    initInFlight = pending;
    return pending;
  },
}));

onSessionChange(() => {
  initInFlight = null;
  useModelCatalogStore.setState({ models: [], initialized: false, initializeFailed: false });
});
