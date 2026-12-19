/**
 * useProviderApiKey 回归测试：明文密钥按需拉取、单飞并发去重、成功后缓存、
 * 失败统一提示并可重试，以及复制反馈。
 */
// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchProviderApiKey: vi.fn(),
  copyText: vi.fn(),
  message: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

vi.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: () => undefined },
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "zh" },
  }),
}));
vi.mock("@/components/ui/use-app-feedback", () => ({
  useAppFeedback: () => ({ message: mocks.message, notification: {} }),
}));
vi.mock("@/lib/utils/text-export", () => ({ copyText: mocks.copyText }));
vi.mock("@/lib/model-store", () => ({
  useModelStore: (selector: (s: { fetchProviderApiKey: unknown }) => unknown) =>
    selector({ fetchProviderApiKey: mocks.fetchProviderApiKey }),
}));

import { useProviderApiKey } from "@/features/settings/use-provider-api-key";

beforeEach(() => {
  mocks.fetchProviderApiKey.mockReset();
  mocks.copyText.mockReset();
  mocks.message.success.mockReset();
  mocks.message.error.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("useProviderApiKey", () => {
  it("无 providerId 时不发起拉取", async () => {
    const { result } = renderHook(() => useProviderApiKey(undefined));

    await expect(result.current.ensurePlain()).resolves.toBeNull();
    expect(mocks.fetchProviderApiKey).not.toHaveBeenCalled();
  });

  it("并发 ensurePlain 共享同一次拉取，成功后缓存明文", async () => {
    let resolveKey!: (value: string) => void;
    mocks.fetchProviderApiKey.mockImplementation(
      () => new Promise<string>((resolve) => { resolveKey = resolve; }),
    );
    const { result } = renderHook(() => useProviderApiKey("p1"));

    let first!: Promise<string | null>;
    let second!: Promise<string | null>;
    await act(async () => {
      first = result.current.ensurePlain();
      second = result.current.ensurePlain();
    });

    expect(mocks.fetchProviderApiKey).toHaveBeenCalledTimes(1);
    expect(mocks.fetchProviderApiKey).toHaveBeenCalledWith("p1");
    expect(result.current.loading).toBe(true);

    await act(async () => {
      resolveKey("sk-secret");
      await Promise.all([first, second]);
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.plain).toBe("sk-secret");
    await expect(first).resolves.toBe("sk-secret");
    await expect(second).resolves.toBe("sk-secret");

    let cached!: string | null;
    await act(async () => {
      cached = await result.current.ensurePlain();
    });
    expect(cached).toBe("sk-secret");
    expect(mocks.fetchProviderApiKey).toHaveBeenCalledTimes(1);
  });

  it("拉取失败提示错误并返回 null，后续调用可重试", async () => {
    mocks.fetchProviderApiKey.mockRejectedValueOnce(new Error("401"));
    const { result } = renderHook(() => useProviderApiKey("p1"));

    let failed!: string | null;
    await act(async () => {
      failed = await result.current.ensurePlain();
    });

    expect(failed).toBeNull();
    expect(mocks.message.error).toHaveBeenCalledWith("modelConfig.apiKeyFetchFailed");
    expect(result.current.loading).toBe(false);
    expect(result.current.plain).toBe("");

    mocks.fetchProviderApiKey.mockResolvedValueOnce("sk-retry");
    let retried!: string | null;
    await act(async () => {
      retried = await result.current.ensurePlain();
    });
    expect(retried).toBe("sk-retry");
    expect(mocks.fetchProviderApiKey).toHaveBeenCalledTimes(2);
  });

  it("copyWithFeedback 按复制结果给出成功/失败提示", async () => {
    mocks.copyText.mockResolvedValueOnce(true);
    mocks.copyText.mockResolvedValueOnce(false);
    const { result } = renderHook(() => useProviderApiKey("p1"));

    await act(async () => {
      await result.current.copyWithFeedback("hello");
    });
    expect(mocks.copyText).toHaveBeenCalledWith("hello");
    expect(mocks.message.success).toHaveBeenCalledWith("modelConfig.apiKeyCopied");

    await act(async () => {
      await result.current.copyWithFeedback("again");
    });
    expect(mocks.message.error).toHaveBeenCalledWith("modelConfig.apiKeyCopyFailed");
  });

  it("copyKey 拉取明文后复制并提示", async () => {
    mocks.fetchProviderApiKey.mockResolvedValueOnce("sk-copy");
    mocks.copyText.mockResolvedValueOnce(true);
    const { result } = renderHook(() => useProviderApiKey("p1"));

    await act(async () => {
      await result.current.copyKey();
    });

    expect(mocks.fetchProviderApiKey).toHaveBeenCalledWith("p1");
    expect(mocks.copyText).toHaveBeenCalledWith("sk-copy");
    expect(mocks.message.success).toHaveBeenCalledWith("modelConfig.apiKeyCopied");
  });

  it("copyKey 拉取失败时不尝试复制", async () => {
    mocks.fetchProviderApiKey.mockRejectedValueOnce(new Error("401"));
    const { result } = renderHook(() => useProviderApiKey("p1"));

    await act(async () => {
      await result.current.copyKey();
    });

    expect(mocks.message.error).toHaveBeenCalledWith("modelConfig.apiKeyFetchFailed");
    expect(mocks.copyText).not.toHaveBeenCalled();
  });
  it("切换 providerId 清空明文且不复用旧缓存", async () => {
    mocks.fetchProviderApiKey.mockResolvedValueOnce("sk-p1");
    const { result, rerender } = renderHook(
      ({ id }: { id: string }) => useProviderApiKey(id),
      { initialProps: { id: "p1" } },
    );
    await act(async () => {
      await result.current.ensurePlain();
    });
    expect(result.current.plain).toBe("sk-p1");

    rerender({ id: "p2" });
    expect(result.current.plain).toBe("");
    expect(result.current.loading).toBe(false);

    mocks.fetchProviderApiKey.mockResolvedValueOnce("sk-p1-again");
    let key!: string | null;
    await act(async () => {
      key = await result.current.ensurePlain();
    });
    expect(key).toBe("sk-p1-again");
    expect(mocks.fetchProviderApiKey).toHaveBeenCalledTimes(2);
    expect(mocks.fetchProviderApiKey).toHaveBeenLastCalledWith("p2");
  });

  it("切换 providerId 后旧在途请求成功结果作废、不回写明文", async () => {
    let resolveOld!: (value: string) => void;
    mocks.fetchProviderApiKey.mockImplementationOnce(
      () => new Promise<string>((resolve) => { resolveOld = resolve; }),
    );
    const { result, rerender } = renderHook(
      ({ id }: { id: string }) => useProviderApiKey(id),
      { initialProps: { id: "p1" } },
    );
    let old!: Promise<string | null>;
    await act(async () => {
      old = result.current.ensurePlain();
    });
    expect(result.current.loading).toBe(true);

    rerender({ id: "p2" });
    expect(result.current.loading).toBe(false);
    await act(async () => {
      resolveOld("sk-p1-late");
      await expect(old).resolves.toBeNull();
    });
    expect(result.current.plain).toBe("");
    expect(result.current.loading).toBe(false);

    mocks.fetchProviderApiKey.mockResolvedValueOnce("sk-p2");
    let fresh!: string | null;
    await act(async () => {
      fresh = await result.current.ensurePlain();
    });
    expect(fresh).toBe("sk-p2");
    expect(result.current.plain).toBe("sk-p2");
  });

  it("切换 providerId 后旧在途请求失败不提示错误", async () => {
    let rejectOld!: (reason: unknown) => void;
    mocks.fetchProviderApiKey.mockImplementationOnce(
      () => new Promise<string>((_resolve, reject) => { rejectOld = reject; }),
    );
    const { result, rerender } = renderHook(
      ({ id }: { id: string }) => useProviderApiKey(id),
      { initialProps: { id: "p1" } },
    );
    let old!: Promise<string | null>;
    await act(async () => {
      old = result.current.ensurePlain();
    });
    rerender({ id: "p2" });
    await act(async () => {
      rejectOld(new Error("401"));
      await expect(old).resolves.toBeNull();
    });
    expect(mocks.message.error).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(false);
  });

});
