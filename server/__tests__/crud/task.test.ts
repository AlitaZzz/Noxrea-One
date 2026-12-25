/**
 * 任务 CRUD 原语测试（specs/platform/task-queue-bullmq.md）。
 * 锁定各 CAS 原语的谓词与写入形态：单任务认领、受理落库（含首 tick）、
 * 提交闸门、中断接管（预算分类）、轮询 tick 落点、清扫候选窗口、
 * 心跳与轮询预算重入队。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  updateMany: vi.fn(),
  update: vi.fn(),
  findMany: vi.fn(),
  findUnique: vi.fn(),
  createUpstreamRequest: vi.fn(),
  deleteManyUpstreamRequests: vi.fn(),
  upsertResponse: vi.fn(),
  withTransaction: vi.fn(),
  logEvent: vi.fn(),
}));

vi.mock("@server/core/database/client", () => ({
  prisma: {
    generationTask: {
      updateMany: mocks.updateMany,
      update: mocks.update,
      findMany: mocks.findMany,
      findUnique: mocks.findUnique,
    },
    generationTaskUpstreamResponse: {
      upsert: mocks.upsertResponse,
    },
  },
}));
vi.mock("@server/core/database/transaction", () => ({
  withTransaction: mocks.withTransaction,
}));
vi.mock("@server/core/logger/utils", () => ({
  logEvent: mocks.logEvent,
  errText: (err: unknown) => String(err),
}));
vi.mock("@server/core/settings", async () =>
  (await import("../helpers/settings")).settingsModuleMock()
);

import {
  claimPendingTask,
  acceptUpstreamTask,
  takeSubmissionGate,
  releaseUnsentSubmission,
  takeOverInterruptedTask,
  deferPollTick,
  findReconcileCandidates,
  touchTaskHeartbeat,
  requeueProcessingAsyncTask,
  stuckLeaseCutoff,
  writeTaskTerminal,
  beginTaskDownload,
  upsertTaskUpstreamResponse,
  retryTaskDownload,
} from "@server/crud/task";
import { Prisma } from "@server/core/database/generated/client";
import { resetTestSettings } from "../helpers/settings";

const STARTED_AT = new Date("2026-01-01T00:00:00.000Z");

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "task-1",
    userId: "01900000-0000-7000-8000-000000000001",
    type: "image",
    protocol: null,
    model: null,
    prompt: "p",
    config: '{"providerId":1}',
    refImages: null,
    refAudios: null,
    refVideos: null,
    resultUrls: "[]",
    resultText: null,
    upstreamResultUrls: null,
    downloadRetryPending: false,
    error: null,
    errorCode: null,
    status: "processing",
    nodeId: "",
    upstreamTaskId: null,
    submissionState: "not_sent",
    nextPollAt: null,
    asyncPollAttempts: 0,
    retryCount: 0,
    startedAt: STARTED_AT,
    completedAt: null,
    createdAt: STARTED_AT,
    updatedAt: STARTED_AT,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.updateMany.mockResolvedValue({ count: 0 });
  mocks.update.mockResolvedValue(makeRow());
  mocks.findMany.mockResolvedValue([]);
  mocks.findUnique.mockResolvedValue(null);
  mocks.createUpstreamRequest.mockResolvedValue({});
  mocks.deleteManyUpstreamRequests.mockResolvedValue({ count: 1 });
  mocks.upsertResponse.mockResolvedValue({});
  mocks.withTransaction.mockImplementation((fn: (tx: unknown) => Promise<unknown>) =>
    fn({
      generationTask: { updateMany: mocks.updateMany },
      generationTaskUpstreamRequest: {
        create: mocks.createUpstreamRequest,
        deleteMany: mocks.deleteManyUpstreamRequests,
      },
    })
  );
});

describe("touchTaskHeartbeat", () => {
  it("守卫命中时返回所有权仍存在", async () => {
    mocks.updateMany.mockResolvedValue({ count: 1 });

    await expect(touchTaskHeartbeat("task-1", STARTED_AT)).resolves.toBe(true);
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: "task-1", status: "processing", startedAt: STARTED_AT },
      data: { updatedAt: expect.any(Date) },
    });
  });

  it("守卫未命中时返回所有权丢失", async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });

    await expect(touchTaskHeartbeat("task-1", STARTED_AT)).resolves.toBe(false);
  });

  it("数据库错误不误判为所有权丢失，记录日志后继续轮询", async () => {
    mocks.updateMany.mockRejectedValue(new Error("db unavailable"));

    await expect(touchTaskHeartbeat("task-1", STARTED_AT)).resolves.toBe(true);
    expect(mocks.logEvent).toHaveBeenCalledWith(
      "task",
      expect.objectContaining({ stage: "heartbeat_write_failed", taskId: "task-1" }),
    );
  });
});

describe("claimPendingTask（单任务 CAS 认领）", () => {
  it("CAS 命中 → 写入 processing + 新 startedAt 令牌，复读返回含水合 config 的任务", async () => {
    mocks.updateMany.mockResolvedValue({ count: 1 });
    mocks.findUnique.mockResolvedValue(makeRow({ status: "processing", config: '{"providerId":1}' }));

    const claimed = await claimPendingTask("task-1");

    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: "task-1", status: "pending" },
      data: { status: "processing", startedAt: expect.any(Date), updatedAt: expect.any(Date) },
    });
    expect(claimed).not.toBeNull();
    expect(claimed!.config).toEqual({ providerId: 1 });
  });

  it("CAS 未命中（已被他实例认领）→ null，不复读", async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });

    await expect(claimPendingTask("task-1")).resolves.toBeNull();
    expect(mocks.findUnique).not.toHaveBeenCalled();
  });
});

describe("acceptUpstreamTask（异步受理落库）", () => {
  const nextPollAt = new Date("2026-01-01T00:00:01.000Z");

  it("守卫命中 → 写入 upstreamTaskId + 首个 nextPollAt + 尝试计数归零", async () => {
    mocks.updateMany.mockResolvedValue({ count: 1 });

    await expect(acceptUpstreamTask("task-1", "up-1", STARTED_AT, nextPollAt)).resolves.toBe(true);
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: "task-1", status: "processing", startedAt: STARTED_AT },
      data: {
        upstreamTaskId: "up-1",
        nextPollAt,
        asyncPollAttempts: 0,
        updatedAt: expect.any(Date),
      },
    });
  });

  it("守卫未命中（已取消/重置/重新认领）→ 写入被丢弃，返回 false", async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });

    await expect(acceptUpstreamTask("task-1", "up-1", STARTED_AT, nextPollAt)).resolves.toBe(false);
  });
});

describe("takeSubmissionGate（提交闸门）", () => {
  const UPSTREAM_REQUEST = {
    attemptIndex: 0,
    method: "POST",
    url: "https://up.test/v1/images/generations",
    body: { model: "img-a", prompt: "a cat", size: "1024x1024" },
  };

  it("命中 → 同一事务内 not_sent 置 in_flight 并插入请求记录，谓词含所有权令牌与闸门状态", async () => {
    mocks.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      takeSubmissionGate("task-1", STARTED_AT, UPSTREAM_REQUEST)
    ).resolves.toBe(true);
    expect(mocks.withTransaction).toHaveBeenCalledTimes(1);
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: {
        id: "task-1",
        status: "processing",
        startedAt: STARTED_AT,
        submissionState: "not_sent",
      },
      data: { submissionState: "in_flight", updatedAt: expect.any(Date) },
    });
    expect(mocks.createUpstreamRequest).toHaveBeenCalledWith({
      data: { taskId: "task-1", ...UPSTREAM_REQUEST },
    });
    expect(mocks.updateMany.mock.invocationCallOrder[0]!).toBeLessThan(
      mocks.createUpstreamRequest.mock.invocationCallOrder[0]!
    );
  });

  it("未命中（已失权或闸门已被占）→ false，不插入请求记录", async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      takeSubmissionGate("task-1", STARTED_AT, UPSTREAM_REQUEST)
    ).resolves.toBe(false);
    expect(mocks.createUpstreamRequest).not.toHaveBeenCalled();
  });

  it("请求记录插入失败时错误上抛（事务回滚由真实库测试覆盖）", async () => {
    mocks.updateMany.mockResolvedValue({ count: 1 });
    mocks.createUpstreamRequest.mockRejectedValue(new Error("insert failed"));

    await expect(
      takeSubmissionGate("task-1", STARTED_AT, UPSTREAM_REQUEST)
    ).rejects.toThrow("insert failed");
  });
});

describe("releaseUnsentSubmission（闸门后未发送回退）", () => {
  it("命中 → in_flight 回退 not_sent 并删除同尝试请求记录", async () => {
    mocks.updateMany.mockResolvedValue({ count: 1 });

    await expect(releaseUnsentSubmission("task-1", STARTED_AT, 2)).resolves.toBe(true);
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: {
        id: "task-1",
        status: "processing",
        startedAt: STARTED_AT,
        submissionState: "in_flight",
        upstreamTaskId: null,
      },
      data: { submissionState: "not_sent", updatedAt: expect.any(Date) },
    });
    expect(mocks.deleteManyUpstreamRequests).toHaveBeenCalledWith({
      where: { taskId: "task-1", attemptIndex: 2 },
    });
    expect(mocks.updateMany.mock.invocationCallOrder[0]!).toBeLessThan(
      mocks.deleteManyUpstreamRequests.mock.invocationCallOrder[0]!,
    );
  });

  it("所有权丢失 / 状态不匹配（count 为 0）→ false 且不删除请求记录", async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });

    await expect(releaseUnsentSubmission("task-1", STARTED_AT, 0)).resolves.toBe(false);
    expect(mocks.deleteManyUpstreamRequests).not.toHaveBeenCalled();
  });
});

describe("takeOverInterruptedTask（中断接管 CAS）", () => {
  const leaseCutoff = new Date("2026-01-01T00:15:00.000Z");

  it("CAS 命中 → 新令牌 + retryCount+1，复读返回 taken 与任务", async () => {
    mocks.updateMany.mockResolvedValue({ count: 1 });
    mocks.findUnique.mockResolvedValue(makeRow({ retryCount: 1 }));

    const result = await takeOverInterruptedTask("task-1", leaseCutoff, 2);

    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: {
        id: "task-1",
        status: "processing",
        submissionState: "not_sent",
        updatedAt: { lt: leaseCutoff },
        retryCount: { lt: 2 },
      },
      data: { startedAt: expect.any(Date), retryCount: { increment: 1 }, updatedAt: expect.any(Date) },
    });
    expect(result).toMatchObject({ kind: "taken", task: { id: "task-1", retryCount: 1 } });
  });

  it("CAS 未命中且复读确认预算烧完 → budget_exhausted", async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });
    mocks.findUnique.mockResolvedValue(
      makeRow({ submissionState: "not_sent", updatedAt: new Date("2026-01-01T00:00:00.000Z"), retryCount: 2 })
    );

    await expect(takeOverInterruptedTask("task-1", leaseCutoff, 2)).resolves.toEqual({
      kind: "budget_exhausted",
    });
  });

  it("CAS 未命中且复读发现行已被他方改动 → lost", async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });
    mocks.findUnique.mockResolvedValue(makeRow({ status: "pending" }));

    await expect(takeOverInterruptedTask("task-1", leaseCutoff, 2)).resolves.toEqual({ kind: "lost" });
  });
});

describe("deferPollTick（轮询 tick 落点）", () => {
  const nextPollAt = new Date("2026-01-01T00:00:03.000Z");

  it("命中 → 写入 nextPollAt 与累计尝试数", async () => {
    mocks.updateMany.mockResolvedValue({ count: 1 });

    await expect(deferPollTick("task-1", STARTED_AT, nextPollAt, 7)).resolves.toBe(true);
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: "task-1", status: "processing", startedAt: STARTED_AT },
      data: { nextPollAt, asyncPollAttempts: 7, updatedAt: expect.any(Date) },
    });
  });

  it("未命中（失权执行者迟写）→ false，调用方不调度下一次 tick", async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });

    await expect(deferPollTick("task-1", STARTED_AT, nextPollAt, 7)).resolves.toBe(false);
  });
});

describe("findReconcileCandidates（清扫候选窗口）", () => {
  const pendingCutoff = new Date("2026-01-01T00:01:00.000Z");
  const leaseCutoff = new Date("2026-01-01T00:15:00.000Z");
  const now = new Date("2026-01-01T00:20:00.000Z");

  it("四类窗口分别查询并映射 ID", async () => {
    mocks.findMany
      .mockResolvedValueOnce([{ id: "p-1" }])
      .mockResolvedValueOnce([{ id: "e-1" }])
      .mockResolvedValueOnce([{ id: "o-1" }])
      .mockResolvedValueOnce([{ id: "d-1" }]);

    const result = await findReconcileCandidates(pendingCutoff, leaseCutoff, now);

    expect(result).toEqual({
      pendingStaleIds: ["p-1"],
      executionExpiredIds: ["e-1"],
      pollOverdueIds: ["o-1"],
      downloadRetryIds: ["d-1"],
    });
    const [pendingWhere, leaseWhere, pollWhere, downloadRetryWhere] = mocks.findMany.mock.calls.map(
      (c) => (c[0] as { where: Record<string, unknown> }).where
    );
    expect(pendingWhere).toEqual({ status: "pending", updatedAt: { lt: pendingCutoff } });
    expect(leaseWhere).toEqual({
      status: "processing",
      upstreamTaskId: null,
      updatedAt: { lt: leaseCutoff },
    });
    expect(pollWhere).toEqual({
      status: "processing",
      upstreamTaskId: { not: null },
      OR: [{ nextPollAt: { lte: now } }, { nextPollAt: null }],
    });
    expect(downloadRetryWhere).toEqual({ status: "processing", downloadRetryPending: true });
  });
});

describe("stuckLeaseCutoff（租约截止统一口径）", () => {
  it("= 当前时刻 - stuck_timeout_minutes（handler 接管/判失败与清扫共用同一实现）", () => {
    resetTestSettings({ "worker.stuck_timeout_minutes": 15 });
    const before = Date.now();
    const cutoff = stuckLeaseCutoff();
    const after = Date.now();
    expect(cutoff.getTime()).toBeGreaterThanOrEqual(before - 15 * 60_000 - 100);
    expect(cutoff.getTime()).toBeLessThanOrEqual(after - 15 * 60_000 + 100);
  });

  it("显式传入 now 时按该时刻换算（清扫携带扫描时刻调用）", () => {
    resetTestSettings({ "worker.stuck_timeout_minutes": 15 });
    const now = new Date("2026-01-01T12:00:00.000Z");
    expect(stuckLeaseCutoff(now).getTime()).toBe(now.getTime() - 15 * 60_000);
  });
});

describe("requeueProcessingAsyncTask（轮询预算耗尽重入队）", () => {
  it("守卫命中 → 重置 pending、retryCount+1、轮询计数归零并清空当轮执行态，返回 true", async () => {
    mocks.updateMany.mockResolvedValue({ count: 1 });

    await expect(requeueProcessingAsyncTask("task-1", STARTED_AT, 2)).resolves.toBe(true);
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: {
        id: "task-1",
        status: "processing",
        startedAt: STARTED_AT,
        retryCount: { lt: 2 },
      },
      data: {
        status: "pending",
        error: null,
        retryCount: { increment: 1 },
        startedAt: null,
        nextPollAt: null,
        asyncPollAttempts: 0,
        downloadRetryPending: false,
        updatedAt: expect.any(Date),
      },
    });
  });

  it("retryCount 预算烧完或所有权丢失（守卫未命中）→ 返回 false", async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });

    await expect(requeueProcessingAsyncTask("task-1", STARTED_AT, 2)).resolves.toBe(false);
  });
});

describe("writeTaskTerminal（单条守卫写库原语）", () => {
  it("守卫命中：只执行一条带扩展 where 的 update，返回本次写入行并反序列化", async () => {
    mocks.update.mockResolvedValue(
      makeRow({ status: "completed", resultUrls: '["k1","k2"]', config: '{"providerId":1}' })
    );

    const task = await writeTaskTerminal(
      "task-1",
      "completed",
      { resultUrls: ["k1", "k2"], resultText: "done" },
      STARTED_AT
    );

    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: "task-1", status: "processing", startedAt: STARTED_AT },
      data: {
        status: "completed",
        completedAt: expect.any(Date),
        nextPollAt: null,
        downloadRetryPending: false,
        updatedAt: expect.any(Date),
        resultUrls: '["k1","k2"]',
        resultText: "done",
      },
      select: expect.objectContaining({ id: true, status: true, resultUrls: true, config: true }),
    });
    expect(mocks.findUnique).not.toHaveBeenCalled();
    expect(task).toMatchObject({
      id: "task-1",
      status: "completed",
      resultUrls: ["k1", "k2"],
      config: { providerId: 1 },
    });
  });

  it("守卫未命中（P2025）→ null；不重读、不伪造终态行", async () => {
    mocks.update.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("record not found", {
        code: "P2025",
        clientVersion: "test",
      })
    );

    await expect(
      writeTaskTerminal("task-1", "failed", { error: "x" }, STARTED_AT)
    ).resolves.toBeNull();
    expect(mocks.findUnique).not.toHaveBeenCalled();
  });

  it("cancelled 只匹配 pending|processing，不使用 startedAt 过滤", async () => {
    mocks.update.mockResolvedValue(makeRow({ status: "cancelled" }));

    await writeTaskTerminal("task-1", "cancelled", {
      error: "Task cancelled by user",
      errorCode: "generation.cancelled",
    }, null);

    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "task-1", status: { in: ["pending", "processing"] } },
      })
    );
  });

  it("非 P2025 数据库错误向上抛出（由 service 的 safe 变体兜底记日志）", async () => {
    mocks.update.mockRejectedValue(new Error("db unavailable"));

    await expect(
      writeTaskTerminal("task-1", "completed", {}, STARTED_AT)
    ).rejects.toThrow("db unavailable");
  });
});

describe("上游结果链接与响应记录 / 重试下载原语", () => {
  it("beginTaskDownload 带所有权守卫写入 JSON 数组并置仅下载阶段标记；无链接也置标记", async () => {
    mocks.updateMany.mockResolvedValue({ count: 1 });
    await expect(
      beginTaskDownload("task-1", STARTED_AT, ["https://cdn.test/a.mp4"])
    ).resolves.toBe(true);
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: "task-1", status: "processing", startedAt: STARTED_AT },
      data: {
        downloadRetryPending: true,
        upstreamResultUrls: '["https://cdn.test/a.mp4"]',
        updatedAt: expect.any(Date),
      },
    });

    mocks.updateMany.mockClear();
    await expect(beginTaskDownload("task-1", STARTED_AT, [])).resolves.toBe(true);
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: "task-1", status: "processing", startedAt: STARTED_AT },
      data: { downloadRetryPending: true, updatedAt: expect.any(Date) },
    });

    mocks.updateMany.mockResolvedValue({ count: 0 });
    await expect(beginTaskDownload("task-1", STARTED_AT, ["https://cdn.test/a.mp4"])).resolves.toBe(false);
  });

  it("upsertTaskUpstreamResponse 按复合主键幂等写入（null 正文转 JsonNull）", async () => {
    await upsertTaskUpstreamResponse({
      taskId: "task-1",
      kind: "submit",
      attemptIndex: 0,
      statusCode: 200,
      body: { task_id: "up-1" },
    });
    expect(mocks.upsertResponse).toHaveBeenCalledWith({
      where: { taskId_kind_attemptIndex: { taskId: "task-1", kind: "submit", attemptIndex: 0 } },
      create: {
        taskId: "task-1",
        kind: "submit",
        attemptIndex: 0,
        statusCode: 200,
        body: { task_id: "up-1" },
      },
      update: { statusCode: 200, body: { task_id: "up-1" } },
    });

    mocks.upsertResponse.mockClear();
    await upsertTaskUpstreamResponse({
      taskId: "task-1",
      kind: "poll",
      attemptIndex: 0,
      statusCode: 200,
      body: null,
    });
    expect(mocks.upsertResponse.mock.calls[0]![0].create.body).toBe(Prisma.JsonNull);
  });

  it("retryTaskDownload 只允许下载失败三码之一且存在上游链接的 failed 行", async () => {
    mocks.updateMany.mockResolvedValue({ count: 1 });
    await expect(retryTaskDownload("task-1")).resolves.toBe(true);
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: {
        id: "task-1",
        status: "failed",
        errorCode: {
          in: [
            "generation.download_failed",
            "generation.download_timeout",
            "generation.download_expired",
          ],
        },
        upstreamResultUrls: { not: null, notIn: ["", "[]"] },
      },
      data: {
        status: "processing",
        startedAt: expect.any(Date),
        completedAt: null,
        error: null,
        errorCode: null,
        nextPollAt: null,
        downloadRetryPending: true,
        updatedAt: expect.any(Date),
      },
    });

    mocks.updateMany.mockResolvedValue({ count: 0 });
    await expect(retryTaskDownload("task-1")).resolves.toBe(false);
  });
});
