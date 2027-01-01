import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PublicModelCatalogEntry } from "@/lib/types/models";

const mocks = vi.hoisted(() => ({
  fetchModelCatalog: vi.fn(),
}));

vi.mock("@/lib/api/model-catalog-api", () => ({
  fetchModelCatalog: mocks.fetchModelCatalog,
}));

import { useModelCatalogStore } from "@/lib/model-catalog-store";
import { changeSession } from "@/lib/session-lifecycle";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

const MODEL: PublicModelCatalogEntry = {
  code: "text-model",
  name: "Text Model",
  capability: "text",
  description: "",
  options: [{
    id: "opt-1",
    name: "默认",
    description: "",
    tags: [],
    schema: { version: 1, fields: [] },
    videoModes: null,
    textCapabilities: {
      input: {
        images: { maxImages: 0, maxImageBytes: 0 },
        videos: { maxVideos: 0, maxVideoBytes: 0 },
        audios: { maxAudios: 0, maxAudioBytes: 0 },
      },
      limits: { contextWindowTokens: 128000, maxOutputTokens: 16384 },
      thinking: { levels: [], default: "" },
    },
  }],
};

beforeEach(() => {
  vi.resetAllMocks();
  changeSession(null);
});

afterEach(() => {
  changeSession(null);
});

describe("model-catalog-store", () => {
  it("loads the catalog once and marks initialized", async () => {
    mocks.fetchModelCatalog.mockResolvedValue({ models: [MODEL] });
    await useModelCatalogStore.getState().initialize();
    expect(useModelCatalogStore.getState()).toMatchObject({
      models: [MODEL],
      initialized: true,
      initializeFailed: false,
    });

    await useModelCatalogStore.getState().initialize();
    expect(mocks.fetchModelCatalog).toHaveBeenCalledTimes(1);
  });

  it("shares a single in-flight request", async () => {
    const pending = deferred<{ models: PublicModelCatalogEntry[] }>();
    mocks.fetchModelCatalog.mockReturnValue(pending.promise);

    const first = useModelCatalogStore.getState().initialize();
    const second = useModelCatalogStore.getState().initialize();
    expect(second).toBe(first);
    expect(mocks.fetchModelCatalog).toHaveBeenCalledTimes(1);

    pending.resolve({ models: [MODEL] });
    await first;
    expect(useModelCatalogStore.getState().models).toEqual([MODEL]);
  });

  it("keeps initialized=false after a failure so callers can retry", async () => {
    mocks.fetchModelCatalog.mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce({ models: [MODEL] });

    await useModelCatalogStore.getState().initialize();
    expect(useModelCatalogStore.getState()).toMatchObject({
      models: [],
      initialized: false,
      initializeFailed: true,
    });

    await useModelCatalogStore.getState().initialize();
    expect(useModelCatalogStore.getState()).toMatchObject({
      models: [MODEL],
      initialized: true,
      initializeFailed: false,
    });
    expect(mocks.fetchModelCatalog).toHaveBeenCalledTimes(2);
  });

  it("rejects an unexpected payload without marking initialized", async () => {
    mocks.fetchModelCatalog.mockResolvedValue({});
    await useModelCatalogStore.getState().initialize();
    expect(useModelCatalogStore.getState()).toMatchObject({
      models: [],
      initialized: false,
      initializeFailed: true,
    });
  });

  it("clears state on session change and ignores a late old-session success", async () => {
    const slowSuccess = deferred<{ models: PublicModelCatalogEntry[] }>();
    mocks.fetchModelCatalog
      .mockReturnValueOnce(slowSuccess.promise)
      .mockResolvedValueOnce({ models: [] });

    const pendingA = useModelCatalogStore.getState().initialize();
    changeSession("user-b");
    expect(useModelCatalogStore.getState()).toMatchObject({
      models: [],
      initialized: false,
      initializeFailed: false,
    });
    await useModelCatalogStore.getState().initialize();
    expect(useModelCatalogStore.getState()).toMatchObject({
      models: [],
      initialized: true,
      initializeFailed: false,
    });

    slowSuccess.resolve({ models: [MODEL] });
    await pendingA;
    expect(useModelCatalogStore.getState().models).toEqual([]);
  });

  it("ignores a late old-session failure and keeps the new session state intact", async () => {
    const slowFailure = deferred<{ models: PublicModelCatalogEntry[] }>();
    mocks.fetchModelCatalog
      .mockReturnValueOnce(slowFailure.promise)
      .mockResolvedValueOnce({ models: [MODEL] });

    const pendingA = useModelCatalogStore.getState().initialize();
    changeSession("user-b");
    await useModelCatalogStore.getState().initialize();
    expect(useModelCatalogStore.getState()).toMatchObject({
      models: [MODEL],
      initialized: true,
      initializeFailed: false,
    });

    slowFailure.reject(new Error("old failure"));
    await pendingA;
    expect(useModelCatalogStore.getState()).toMatchObject({
      models: [MODEL],
      initialized: true,
      initializeFailed: false,
    });
  });
});
