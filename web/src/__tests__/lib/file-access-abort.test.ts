// @vitest-environment jsdom
/** 取消等待辅助（lib/file-access/abort）：立即结束等待、丢弃晚到结果与异常。 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api/client", () => ({
  api: vi.fn(),
  ApiError: class ApiError extends Error {
    readonly status: number;
    constructor(status: number, message = "api error") {
      super(message);
      this.name = "ApiError";
      this.status = status;
    }
  },
}));
vi.mock("@/lib/file-access-store", () => ({
  readPersistedDescriptors: vi.fn(),
  writePersistedDescriptors: vi.fn(),
  deletePersistedDescriptors: vi.fn(),
  clearPersistedDescriptors: vi.fn(),
}));

import { isAbortError, raceAbort } from "@/lib/file-access";

describe("raceAbort", () => {
  it("未取消时返回原任务结果与拒绝", async () => {
    const controller = new AbortController();
    await expect(raceAbort(Promise.resolve("ok"), controller.signal)).resolves.toBe("ok");
    const failure = new Error("probe failed");
    await expect(raceAbort(Promise.reject(failure), controller.signal)).rejects.toBe(failure);
    await expect(raceAbort(Promise.resolve("plain"))).resolves.toBe("plain");
  });

  it("中止立即以中止原因拒绝并丢弃任务晚到结果", async () => {
    const controller = new AbortController();
    let resolveTask!: (value: string) => void;
    const task = new Promise<string>((resolve) => { resolveTask = resolve; });
    const waiting = raceAbort(task, controller.signal);
    const reason = new Error("cancelled");
    controller.abort(reason);

    await expect(waiting).rejects.toBe(reason);
    resolveTask("late");
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it("中止后任务晚到异常被丢弃而非成为未处理拒绝", async () => {
    const controller = new AbortController();
    let rejectTask!: (error: unknown) => void;
    const task = new Promise<string>((_resolve, reject) => { rejectTask = reject; });
    const waiting = raceAbort(task, controller.signal);
    const reason = new Error("cancelled");
    controller.abort(reason);

    await expect(waiting).rejects.toBe(reason);
    rejectTask(new Error("late failure"));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it("已中止信号立即拒绝并忽略任务晚到异常", async () => {
    const controller = new AbortController();
    controller.abort();
    let rejectTask!: (error: unknown) => void;
    const task = new Promise<string>((_resolve, reject) => { rejectTask = reject; });

    const error = await raceAbort(task, controller.signal).catch((caught: unknown) => caught);
    expect(isAbortError(error)).toBe(true);
    rejectTask(new Error("late failure"));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});
