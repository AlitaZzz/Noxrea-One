/**
 * 上游取消 best-effort 语义测试（specs/platform/admin-channels-models.md 规则 13/15）：
 * 当前 live 协议均未声明取消能力；缺 upstreamTaskId 或协议无取消能力时仅记录跳过日志，不抛错。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  logEvent: vi.fn(),
}));

vi.mock("@server/core/logger/utils", () => ({
  logEvent: mocks.logEvent,
  errText: (e: unknown) => String(e),
}));

import { cancelUpstreamTask } from "@server/services/tasks/upstream-cancel";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("cancelUpstreamTask", () => {
  it("缺 upstreamTaskId（上游未受理）→ 跳过并记录原因", async () => {
    await cancelUpstreamTask({ taskId: "t-1" });
    expect(mocks.logEvent).toHaveBeenCalledWith("taskmgr", expect.objectContaining({
      stage: "upstream_cancel_skipped",
      reason: "no_upstream_task_id",
    }));
  });

  it("协议未声明取消能力 → 跳过并记录原因", async () => {
    await cancelUpstreamTask({ taskId: "t-1", upstreamTaskId: "u-1" });
    expect(mocks.logEvent).toHaveBeenCalledWith("taskmgr", expect.objectContaining({
      stage: "upstream_cancel_skipped",
      reason: "protocol_no_cancel",
    }));
  });
});
