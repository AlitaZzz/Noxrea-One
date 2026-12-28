/**
 * 项目元数据 API：写请求超时契约。
 * 元数据写与画布保存共用同一条串行写通道，请求必须带超时中止信号，避免挂起阻塞保存。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ api: vi.fn() }));

vi.mock("@/lib/api/client", () => ({
  api: (...args: unknown[]) => mocks.api(...args),
}));

import { updateProject } from "@/entities/project/api";

describe("项目元数据 API", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("元数据写请求携带 30s 超时中止信号", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    let resolveApi!: (value: unknown) => void;
    mocks.api.mockImplementation((_path: unknown, options: { signal?: AbortSignal }) => {
      signal = options.signal;
      return new Promise((resolve) => {
        resolveApi = resolve;
      });
    });

    const pending = updateProject("p1", { name: "A2" });
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(signal?.aborted).toBe(true);

    resolveApi({ revision: 1 });
    await expect(pending).resolves.toEqual({ revision: 1 });
  });
});
