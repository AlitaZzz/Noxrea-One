/**
 * 前台重试下载用例（specs/platform/generation-download-recovery.md 规则 5）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  retryTaskDownload: vi.fn(),
  reactivateBestEffort: vi.fn(),
}));

vi.mock("@server/crud/task", () => ({
  retryTaskDownload: mocks.retryTaskDownload,
}));
vi.mock("@server/services/worker/queue", () => ({
  reactivateBestEffort: mocks.reactivateBestEffort,
}));

import { retryDownloadTask } from "@server/services/tasks/download-retry";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.retryTaskDownload.mockResolvedValue(true);
  mocks.reactivateBestEffort.mockResolvedValue("added");
});

describe("retryDownloadTask", () => {
  it("切换成功 → 重新入队并返回 true", async () => {
    await expect(retryDownloadTask("task-1")).resolves.toBe(true);
    expect(mocks.retryTaskDownload).toHaveBeenCalledWith("task-1");
    expect(mocks.reactivateBestEffort).toHaveBeenCalledWith("task-1", {
      channel: "http.generate",
      stage: "retry_download_enqueue_failed",
    });
  });

  it("切换未命中（并发 / 状态已变）→ 不入队并返回 false", async () => {
    mocks.retryTaskDownload.mockResolvedValue(false);
    await expect(retryDownloadTask("task-1")).resolves.toBe(false);
    expect(mocks.reactivateBestEffort).not.toHaveBeenCalled();
  });

  it("入队失败不影响切换结果（由对账清扫自愈）", async () => {
    mocks.reactivateBestEffort.mockResolvedValue(null);
    await expect(retryDownloadTask("task-1")).resolves.toBe(true);
  });
});
