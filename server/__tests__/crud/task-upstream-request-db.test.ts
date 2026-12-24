/**
 * 提交闸门与上游请求记录事务（specs/platform/admin-task-upstream-request.md 规则 3）。
 * 真实 PostgreSQL 库回归测试：并发 / 重复闸门只有赢家插入一行、失权不插入、
 * 插入失败整事务回滚、换路保留前一条并新增 attempt_index、主键唯一约束与任务级联删除。
 */
import { newUuidV7 } from "@server/utils/uuid";
import type { PrismaClient } from "@server/core/database/generated/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { databaseTestsEnabled, setupTestDatabase } from "../helpers/test-database";
import {
  advanceTaskRoute,
  createTaskUpstreamRequestTx,
  takeSubmissionGate,
} from "@server/crud/task";
import { withTransaction } from "@server/core/database/transaction";

let prisma: PrismaClient = null!;
let cleanup: (() => Promise<void>) | null = null;

async function seedProcessingTask(): Promise<{ id: string; startedAt: Date }> {
  const user = await prisma.user.create({
    data: { id: newUuidV7(), username: `gate-user-${Date.now()}-${Math.random()}`, hashedPassword: "h" },
  });
  const startedAt = new Date("2026-12-21T00:00:00.000Z");
  const task = await prisma.generationTask.create({
    data: {
      id: crypto.randomUUID(),
      userId: user.id,
      nodeId: "",
      type: "image",
      status: "processing",
      startedAt,
      submissionState: "not_sent",
    },
  });
  return { id: task.id, startedAt };
}

function request(attemptIndex: number, url = "https://up.test/v1/images/generations") {
  return {
    attemptIndex,
    method: "POST",
    url,
    body: { model: "img-a", prompt: "a cat", size: "2048x1152" },
  };
}

beforeAll(async () => {
  cleanup = await setupTestDatabase();
  const client = await import("@server/core/database/client");
  prisma = client.prisma;
}, 60_000);

afterAll(async () => {
  await cleanup?.();
});

beforeEach(async () => {
  await prisma.generationTask.deleteMany();
  await prisma.user.deleteMany();
});

describe.skipIf(!databaseTestsEnabled)("takeSubmissionGate 事务（真实 PostgreSQL 库）", () => {
  it("并发调用仅一个赢家通过并插入一行，其余返回 false 且不插入", async () => {
    const { id, startedAt } = await seedProcessingTask();

    const results = await Promise.all([
      takeSubmissionGate(id, startedAt, request(0)),
      takeSubmissionGate(id, startedAt, request(0)),
      takeSubmissionGate(id, startedAt, request(0)),
    ]);

    expect(results.filter(Boolean)).toHaveLength(1);
    const task = await prisma.generationTask.findUniqueOrThrow({ where: { id } });
    expect(task.submissionState).toBe("in_flight");
    const rows = await prisma.generationTaskUpstreamRequest.findMany({ where: { taskId: id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      taskId: id,
      attemptIndex: 0,
      method: "POST",
      url: "https://up.test/v1/images/generations",
      body: { model: "img-a", prompt: "a cat", size: "2048x1152" },
    });
  });

  it("重复调用（已占闸门）与失权（startedAt 不匹配）返回 false 且不插入", async () => {
    const { id, startedAt } = await seedProcessingTask();
    await expect(takeSubmissionGate(id, startedAt, request(0))).resolves.toBe(true);

    await expect(takeSubmissionGate(id, startedAt, request(1))).resolves.toBe(false);
    await expect(
      takeSubmissionGate(id, new Date(startedAt.getTime() + 1000), request(2))
    ).resolves.toBe(false);
    expect(await prisma.generationTaskUpstreamRequest.count({ where: { taskId: id } })).toBe(1);
  });

  it("请求记录插入失败（主键冲突）时闸门更新整体回滚，不产生半写入", async () => {
    const { id, startedAt } = await seedProcessingTask();
    await prisma.generationTaskUpstreamRequest.create({
      data: { taskId: id, ...request(0, "https://existing.test/submit"), body: { existing: true } },
    });

    await expect(takeSubmissionGate(id, startedAt, request(0))).rejects.toThrow();

    const task = await prisma.generationTask.findUniqueOrThrow({ where: { id } });
    expect(task.submissionState).toBe("not_sent");
    const rows = await prisma.generationTaskUpstreamRequest.findMany({ where: { taskId: id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.url).toBe("https://existing.test/submit");
  });

  it("换路（advanceTaskRoute）保留前一条记录，下一次闸门为新 attempt_index 插入新行", async () => {
    const { id, startedAt } = await seedProcessingTask();
    await expect(takeSubmissionGate(id, startedAt, request(0, "https://first.test/submit"))).resolves.toBe(true);

    const advanced = await advanceTaskRoute(id, startedAt, '{"next":true}', "openai-image");
    expect(advanced).toBe(true);
    const afterAdvance = await prisma.generationTask.findUniqueOrThrow({ where: { id } });
    expect(afterAdvance.submissionState).toBe("not_sent");

    await expect(takeSubmissionGate(id, startedAt, request(1, "https://second.test/submit"))).resolves.toBe(true);

    const rows = await prisma.generationTaskUpstreamRequest.findMany({
      where: { taskId: id },
      orderBy: { attemptIndex: "asc" },
    });
    expect(rows.map((row) => ({ attemptIndex: row.attemptIndex, url: row.url }))).toEqual([
      { attemptIndex: 0, url: "https://first.test/submit" },
      { attemptIndex: 1, url: "https://second.test/submit" },
    ]);
  });

  it("复合主键拒绝同一任务的重复 attempt_index 记录，允许不同任务使用同一序号", async () => {
    const first = await seedProcessingTask();
    const second = await seedProcessingTask();
    await expect(takeSubmissionGate(first.id, first.startedAt, request(0))).resolves.toBe(true);

    await expect(
      withTransaction((tx) => createTaskUpstreamRequestTx(tx, first.id, request(0)))
    ).rejects.toThrow();
    await expect(
      takeSubmissionGate(second.id, second.startedAt, request(0))
    ).resolves.toBe(true);
  });

  it("删除任务级联删除其上游请求记录", async () => {
    const { id, startedAt } = await seedProcessingTask();
    await expect(takeSubmissionGate(id, startedAt, request(0))).resolves.toBe(true);
    expect(await prisma.generationTaskUpstreamRequest.count({ where: { taskId: id } })).toBe(1);

    await prisma.generationTask.delete({ where: { id } });

    expect(await prisma.generationTaskUpstreamRequest.count({ where: { taskId: id } })).toBe(0);
  });
});
