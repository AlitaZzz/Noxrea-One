/**
 * 管理后台生成任务只读查询（specs/platform/admin-console.md 规则 12 / D15）
 * 真实 PostgreSQL 库回归测试：
 * 列表搜索 / 筛选 / 排序 / 分页与摘要截断、UTC 日窗口、状态与失败分类统计口径、
 * 详情 JSON 列降级与 404，以及不泄露用户凭证。
 */
import { newUuidV7 } from "@server/utils/uuid";
import type { PrismaClient } from "@server/core/database/generated/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { databaseTestsEnabled, setupTestDatabase } from "../../helpers/test-database";

import { AdminError } from "@server/services/admin/errors";
import {
  getAdminTaskDetail,
  getAdminTaskSummary,
  listAdminTasks,
  projectAdminTaskUpstreamRequests,
  projectAdminTaskUpstreamResponses,
} from "@server/services/admin/tasks";

let prisma: PrismaClient = null!;
let cleanup: (() => Promise<void>) | null = null;

const DAY = 86_400_000;

function utcTodayStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

interface SeedUser {
  username: string;
  displayName?: string | null;
  email?: string | null;
}

async function seedUser(input: SeedUser) {
  return prisma.user.create({
    data: { id: newUuidV7(),
      username: input.username,
      hashedPassword: "hashed-secret-value",
      role: "user",
      isActive: true,
      displayName: input.displayName ?? null,
      email: input.email ?? null,
    },
  });
}

interface SeedTask {
  id: string;
  userId: string;
  type: string;
  status?: string;
  model?: string | null;
  prompt?: string;
  errorCode?: string | null;
  retryCount?: number;
  createdAt?: Date;
  startedAt?: Date | null;
  completedAt?: Date | null;
  config?: string;
  refImages?: string | null;
  refAudios?: string | null;
  refVideos?: string | null;
  resultUrls?: string | null;
  resultText?: string | null;
  upstreamResultUrls?: string | null;
  error?: string | null;
  protocol?: string | null;
  upstreamTaskId?: string | null;
  nextPollAt?: Date | null;
  asyncPollAttempts?: number;
  optionId?: string | null;
  executionSnapshot?: string | null;
}

async function seedTask(input: SeedTask) {
  return prisma.generationTask.create({
    data: {
      id: input.id,
      userId: input.userId,
      nodeId: `node-${input.id}`,
      type: input.type,
      status: input.status ?? "pending",
      model: input.model ?? null,
      prompt: input.prompt ?? "",
      errorCode: input.errorCode ?? null,
      retryCount: input.retryCount ?? 0,
      ...(input.createdAt ? { createdAt: input.createdAt } : {}),
      ...(input.startedAt !== undefined ? { startedAt: input.startedAt } : {}),
      ...(input.completedAt !== undefined ? { completedAt: input.completedAt } : {}),
      ...(input.config !== undefined ? { config: input.config } : {}),
      ...(input.refImages !== undefined ? { refImages: input.refImages } : {}),
      ...(input.refAudios !== undefined ? { refAudios: input.refAudios } : {}),
      ...(input.refVideos !== undefined ? { refVideos: input.refVideos } : {}),
      ...(input.resultUrls !== undefined ? { resultUrls: input.resultUrls } : {}),
      ...(input.resultText !== undefined ? { resultText: input.resultText } : {}),
      ...(input.upstreamResultUrls !== undefined
        ? { upstreamResultUrls: input.upstreamResultUrls }
        : {}),
      ...(input.error !== undefined ? { error: input.error } : {}),
      ...(input.protocol !== undefined ? { protocol: input.protocol } : {}),
      ...(input.upstreamTaskId !== undefined ? { upstreamTaskId: input.upstreamTaskId } : {}),
      ...(input.nextPollAt !== undefined ? { nextPollAt: input.nextPollAt } : {}),
      ...(input.asyncPollAttempts !== undefined
        ? { asyncPollAttempts: input.asyncPollAttempts }
        : {}),
      ...(input.optionId !== undefined ? { optionId: input.optionId } : {}),
      ...(input.executionSnapshot !== undefined
        ? { executionSnapshot: input.executionSnapshot }
        : {}),
    },
  });
}

function expectAdminError(err: unknown, status: number, code: string) {
  expect(err).toBeInstanceOf(AdminError);
  const adminError = err as AdminError;
  expect(adminError.status).toBe(status);
  expect(adminError.code).toBe(code);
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
  await prisma.channel.deleteMany();
  await prisma.user.deleteMany();
});

async function seedChannel(input: { id: string; name: string }) {
  return prisma.channel.create({
    data: {
      id: input.id,
      name: input.name,
      baseUrl: "https://channel.test/v1",
      apiKey: "sk-channel-secret",
    },
  });
}

function snapshotWithChannel(channelId: string, channelName?: string): string {
  return JSON.stringify({
    version: 1,
    channelId,
    ...(channelName !== undefined ? { channel: { name: channelName } } : {}),
  });
}

describe.skipIf(!databaseTestsEnabled)("listAdminTasks（真实 PostgreSQL 库）", () => {
  it("按 createdAt DESC, id DESC 排序并返回摘要字段（不含全文 / config / refs / 结果）", async () => {
    const alice = await seedUser({ username: "alice", displayName: "Alice Wang" });
    const now = Date.now();
    const createdAtOld = new Date(now - 2 * DAY);
    const createdAtMid = new Date(now - 90 * 60_000);
    const createdAtNew = new Date(now - 30 * 60_000);

    await seedTask({
      id: "t-old",
      userId: alice.id,
      type: "image",
      status: "completed",
      model: "flux-pro",
      prompt: "  Hello   world\n second\tline  ",
      createdAt: createdAtOld,
      startedAt: new Date(now - 2 * DAY),
      completedAt: new Date(now - 2 * DAY + 12_000),
      config: '{"steps":20}',
      resultUrls: '["out/1.png"]',
    });
    await seedTask({
      id: "t-mid",
      userId: alice.id,
      type: "video",
      status: "failed",
      model: "kling",
      prompt: "😀".repeat(121),
      errorCode: "upstream_http_error",
      retryCount: 2,
      createdAt: createdAtMid,
    });
    // 同一 createdAt 的两条任务按 id 降序决定先后
    await seedTask({
      id: "t-a",
      userId: alice.id,
      type: "llm",
      status: "pending",
      createdAt: createdAtNew,
    });
    await seedTask({
      id: "t-z",
      userId: alice.id,
      type: "llm",
      status: "processing",
      createdAt: createdAtNew,
    });

    const page = await listAdminTasks({ page: 1, pageSize: 20, range: "all" });

    expect(page.total).toBe(4);
    expect(page.items.map((item) => item.id)).toEqual(["t-z", "t-a", "t-mid", "t-old"]);

    const old = page.items.find((item) => item.id === "t-old")!;
    expect(old).toEqual({
      id: "t-old",
      username: "alice",
      type: "image",
      model: "flux-pro",
      channelName: null,
      status: "completed",
      retryCount: 0,
      promptPreview: "Hello world second line",
      createdAt: createdAtOld,
      startedAt: new Date(now - 2 * DAY),
      completedAt: new Date(now - 2 * DAY + 12_000),
    });
    expect(Object.keys(old).sort()).toEqual(
      [
        "channelName",
        "completedAt",
        "createdAt",
        "id",
        "model",
        "promptPreview",
        "retryCount",
        "startedAt",
        "status",
        "type",
        "username",
      ].sort(),
    );

    // 121 个码点截断为 120 个码点 + …（Emoji 代理对不拆半）
    const mid = page.items.find((item) => item.id === "t-mid")!;
    expect(mid.promptPreview).toBe(`${"😀".repeat(120)}…`);
    expect(Array.from(mid.promptPreview)).toHaveLength(121);
    expect(mid.retryCount).toBe(2);
  });

  it("channelName 优先取快照冻结渠道名，旧快照回退当前渠道名，缺失或损坏为 null", async () => {
    const user = await seedUser({ username: "alice" });
    await seedChannel({ id: "ch-frozen", name: "改名后的渠道" });
    await seedChannel({ id: "ch-legacy", name: "旧快照当前渠道" });
    const base = Date.now();
    await seedTask({
      id: "t-frozen",
      userId: user.id,
      type: "image",
      createdAt: new Date(base - 5_000),
      executionSnapshot: snapshotWithChannel("ch-frozen", "提交时渠道名"),
    });
    await seedTask({
      id: "t-legacy",
      userId: user.id,
      type: "image",
      createdAt: new Date(base - 4_000),
      executionSnapshot: snapshotWithChannel("ch-legacy"),
    });
    await seedTask({
      id: "t-deleted",
      userId: user.id,
      type: "image",
      createdAt: new Date(base - 3_000),
      executionSnapshot: snapshotWithChannel("ch-missing"),
    });
    await seedTask({
      id: "t-broken",
      userId: user.id,
      type: "image",
      createdAt: new Date(base - 2_000),
      executionSnapshot: "{not json",
    });
    await seedTask({
      id: "t-none",
      userId: user.id,
      type: "image",
      createdAt: new Date(base - 1_000),
    });

    const page = await listAdminTasks({ page: 1, pageSize: 20, range: "all" });
    const names = Object.fromEntries(page.items.map((item) => [item.id, item.channelName]));
    expect(names).toEqual({
      "t-none": null,
      "t-broken": null,
      "t-deleted": null,
      "t-legacy": "旧快照当前渠道",
      "t-frozen": "提交时渠道名",
    });
  });

  it("搜索不区分大小写匹配 ID / 提示词 / 模型 / 用户名 / 显示名", async () => {
    const alice = await seedUser({ username: "alice", displayName: "Alice Wang" });
    const bob = await seedUser({ username: "bob", displayName: "Bob Li" });
    await seedTask({
      id: "11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      userId: alice.id,
      type: "image",
      model: "Flux-Pro",
      prompt: "a Red Fox in snow",
    });
    await seedTask({
      id: "22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      userId: bob.id,
      type: "video",
      model: "kling-v2",
      prompt: "city night drive",
    });

    const ids = async (search: string) =>
      (await listAdminTasks({ page: 1, pageSize: 20, range: "all", search })).items.map(
        (item) => item.id,
      );

    expect(await ids("FLUX-pro")).toEqual(["11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa"]);
    expect(await ids("red fox")).toEqual(["11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa"]);
    expect(await ids("AAAA-4AAA")).toEqual(["11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa"]);
    expect(await ids("BOB")).toEqual(["22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb"]);
    expect(await ids("alice wang")).toEqual(["11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa"]);
    expect(await ids("nomatch")).toEqual([]);
  });

  it("状态 / 类型筛选与分页", async () => {
    const user = await seedUser({ username: "alice" });
    const base = Date.now();
    await seedTask({
      id: "a1",
      userId: user.id,
      type: "image",
      status: "completed",
      createdAt: new Date(base - 3_000),
    });
    await seedTask({
      id: "a2",
      userId: user.id,
      type: "video",
      status: "completed",
      createdAt: new Date(base - 2_000),
    });
    await seedTask({
      id: "a3",
      userId: user.id,
      type: "image",
      status: "failed",
      errorCode: "timeout",
      createdAt: new Date(base - 1_000),
    });

    const failed = await listAdminTasks({ page: 1, pageSize: 20, range: "all", status: "failed" });
    expect(failed.items.map((item) => item.id)).toEqual(["a3"]);
    expect(failed.total).toBe(1);

    const videos = await listAdminTasks({ page: 1, pageSize: 20, range: "all", type: "video" });
    expect(videos.items.map((item) => item.id)).toEqual(["a2"]);

    const combined = await listAdminTasks({
      page: 1,
      pageSize: 20,
      range: "all",
      status: "completed",
      type: "image",
    });
    expect(combined.items.map((item) => item.id)).toEqual(["a1"]);

    const firstPage = await listAdminTasks({ page: 1, pageSize: 2, range: "all" });
    expect(firstPage.total).toBe(3);
    expect(firstPage.items.map((item) => item.id)).toEqual(["a3", "a2"]);

    const secondPage = await listAdminTasks({ page: 2, pageSize: 2, range: "all" });
    expect(secondPage.items.map((item) => item.id)).toEqual(["a1"]);

    const beyond = await listAdminTasks({ page: 3, pageSize: 2, range: "all" });
    expect(beyond.total).toBe(3);
    expect(beyond.items).toEqual([]);
  });

  it("UTC 自然日窗口：today / 7 / 30 / all 按 createdAt 过滤", async () => {
    const user = await seedUser({ username: "alice" });
    const now = new Date();
    const todayStart = utcTodayStart(now);
    const createdAtToday = new Date(todayStart.getTime() + 1_000);
    const createdAtThreeDaysAgo = new Date(todayStart.getTime() - 2 * DAY);
    const createdAtTenDaysAgo = new Date(todayStart.getTime() - 10 * DAY);

    await seedTask({ id: "today", userId: user.id, type: "image", createdAt: createdAtToday });
    await seedTask({
      id: "three-days",
      userId: user.id,
      type: "image",
      createdAt: createdAtThreeDaysAgo,
    });
    await seedTask({
      id: "ten-days",
      userId: user.id,
      type: "image",
      createdAt: createdAtTenDaysAgo,
    });

    const ids = async (range: "all" | "today" | "7" | "30") =>
      (await listAdminTasks({ page: 1, pageSize: 20, range })).items.map((item) => item.id).sort();

    expect(await ids("today")).toEqual(["today"]);
    expect(await ids("7")).toEqual(["three-days", "today"]);
    expect(await ids("30")).toEqual(["ten-days", "three-days", "today"]);
    expect(await ids("all")).toEqual(["ten-days", "three-days", "today"]);
  });
});

describe.skipIf(!databaseTestsEnabled)("getAdminTaskSummary（真实 PostgreSQL 库）", () => {
  it("五种状态计数缺省为 0；失败分类按 count 降序、code 升序、null 在后", async () => {
    const user = await seedUser({ username: "alice" });
    const now = Date.now();
    const seed = (
      id: string,
      status: string,
      errorCode?: string | null,
      type = "image",
      createdAt = new Date(now - 1_000),
    ) => seedTask({ id, userId: user.id, type, status, errorCode, createdAt });

    await seed("c1", "completed");
    await seed("c2", "completed");
    await seed("p1", "processing");
    await seed("q1", "pending");
    await seed("f1", "failed", "e_b");
    await seed("f2", "failed", "e_b");
    await seed("f3", "failed", "e_a");
    await seed("f4", "failed", "e_a");
    await seed("f5", "failed", "e_c");
    await seed("f6", "failed", null);

    const summary = await getAdminTaskSummary({ range: "all" });

    expect(summary.generatedAt).toBeInstanceOf(Date);
    expect(summary.byStatus).toEqual({
      pending: 1,
      processing: 1,
      completed: 2,
      failed: 6,
      cancelled: 0,
    });
    expect(summary.total).toBe(10);
    expect(summary.failureCodes).toEqual([
      { errorCode: "e_a", count: 2 },
      { errorCode: "e_b", count: 2 },
      { errorCode: "e_c", count: 1 },
      { errorCode: null, count: 1 },
    ]);
  });

  it("未登记的未知历史状态计入 total（与列表 total 一致），但不进入 byStatus 状态分解", async () => {
    const user = await seedUser({ username: "alice" });
    await seedTask({ id: "known", userId: user.id, type: "image", status: "completed" });
    await seedTask({ id: "legacy", userId: user.id, type: "image", status: "queued_legacy" });

    const summary = await getAdminTaskSummary({ range: "all" });
    expect(summary.total).toBe(2);
    expect(summary.byStatus).toEqual({
      pending: 0,
      processing: 0,
      completed: 1,
      failed: 0,
      cancelled: 0,
    });

    const list = await listAdminTasks({ page: 1, pageSize: 20, range: "all" });
    expect(list.total).toBe(summary.total);
  });

  it("失败分类最多返回 10 项", async () => {
    const user = await seedUser({ username: "alice" });
    for (let index = 1; index <= 12; index += 1) {
      const code = `e_${String(index).padStart(2, "0")}`;
      await seedTask({
        id: `f-${index}`,
        userId: user.id,
        type: "image",
        status: "failed",
        errorCode: code,
      });
    }
    await seedTask({
      id: "f-hot",
      userId: user.id,
      type: "image",
      status: "failed",
      errorCode: "e_99",
    });
    await seedTask({
      id: "f-hot-2",
      userId: user.id,
      type: "image",
      status: "failed",
      errorCode: "e_99",
    });

    const summary = await getAdminTaskSummary({ range: "all" });

    expect(summary.failureCodes).toHaveLength(10);
    expect(summary.failureCodes[0]).toEqual({ errorCode: "e_99", count: 2 });
    expect(summary.failureCodes.slice(1).map((item) => item.errorCode)).toEqual([
      "e_01",
      "e_02",
      "e_03",
      "e_04",
      "e_05",
      "e_06",
      "e_07",
      "e_08",
      "e_09",
    ]);
  });

  it("统计受 search / type / range 约束，不含 status 维度", async () => {
    const alice = await seedUser({ username: "alice", displayName: "Alice Wang" });
    const bob = await seedUser({ username: "bob" });
    const todayStart = utcTodayStart();
    await seedTask({
      id: "a-today-image",
      userId: alice.id,
      type: "image",
      status: "completed",
      model: "flux",
      createdAt: new Date(todayStart.getTime() + 1_000),
    });
    await seedTask({
      id: "a-today-video-failed",
      userId: alice.id,
      type: "video",
      status: "failed",
      errorCode: "timeout",
      prompt: "ocean waves",
      createdAt: new Date(todayStart.getTime() + 2_000),
    });
    await seedTask({
      id: "a-old",
      userId: alice.id,
      type: "image",
      status: "failed",
      errorCode: "timeout",
      createdAt: new Date(todayStart.getTime() - 10 * DAY),
    });
    await seedTask({
      id: "b-today",
      userId: bob.id,
      type: "image",
      status: "completed",
      prompt: "mountain lake",
      createdAt: new Date(todayStart.getTime() + 1_000),
    });

    const all = await getAdminTaskSummary({ range: "all" });
    expect(all.total).toBe(4);

    const bySearch = await getAdminTaskSummary({ range: "all", search: "alice wang" });
    expect(bySearch.total).toBe(3);
    expect(bySearch.byStatus).toEqual({
      pending: 0,
      processing: 0,
      completed: 1,
      failed: 2,
      cancelled: 0,
    });
    expect(bySearch.failureCodes).toEqual([{ errorCode: "timeout", count: 2 }]);

    const byPrompt = await getAdminTaskSummary({ range: "all", search: "OCEAN" });
    expect(byPrompt.total).toBe(1);
    expect(byPrompt.byStatus.failed).toBe(1);

    const byType = await getAdminTaskSummary({ range: "all", type: "image" });
    expect(byType.total).toBe(3);
    expect(byType.byStatus).toEqual({
      pending: 0,
      processing: 0,
      completed: 2,
      failed: 1,
      cancelled: 0,
    });
    expect(byType.failureCodes).toEqual([{ errorCode: "timeout", count: 1 }]);

    const today = await getAdminTaskSummary({ range: "today" });
    expect(today.total).toBe(3);
    expect(today.byStatus).toEqual({
      pending: 0,
      processing: 0,
      completed: 2,
      failed: 1,
      cancelled: 0,
    });

    const last7 = await getAdminTaskSummary({ range: "7" });
    expect(last7.total).toBe(3);
    expect(last7.failureCodes).toEqual([{ errorCode: "timeout", count: 1 }]);
  });

  it("空库返回全 0 与空失败列表", async () => {
    const summary = await getAdminTaskSummary({ range: "all" });
    expect(summary.total).toBe(0);
    expect(summary.byStatus).toEqual({
      pending: 0,
      processing: 0,
      completed: 0,
      failed: 0,
      cancelled: 0,
    });
    expect(summary.failureCodes).toEqual([]);
  });
});

describe.skipIf(!databaseTestsEnabled)("getAdminTaskDetail（真实 PostgreSQL 库）", () => {
  it("返回完整只读快照并解析 JSON 列，不含用户邮箱 / 密码哈希", async () => {
    const user = await seedUser({
      username: "alice",
      displayName: "Alice Wang",
      email: "alice@example.com",
    });
    const createdAt = new Date("2026-12-10T08:00:00.000Z");
    const startedAt = new Date("2026-12-10T08:00:01.000Z");
    const completedAt = new Date("2026-12-10T08:00:13.000Z");
    const nextPollAt = new Date("2026-12-10T08:00:30.000Z");
    await seedTask({
      id: "task-rich",
      userId: user.id,
      type: "video",
      status: "failed",
      model: "kling-v2",
      protocol: "kling",
      prompt: "a cat surfing",
      config: '{"duration":5,"ratio":"16:9","nested":{"a":1}}',
      refImages: '["u/1/a.png","u/1/b.png"]',
      refAudios: "[]",
      refVideos: '["u/1/v.mp4"]',
      resultUrls: '["u/1/out.mp4"]',
      resultText: "partial text",
      error: "upstream returned 502",
      errorCode: "upstream_http_error",
      retryCount: 3,
      upstreamTaskId: "up-123",
      asyncPollAttempts: 4,
      nextPollAt,
      startedAt,
      completedAt,
      createdAt,
    });

    const detail = await getAdminTaskDetail("task-rich");

    expect(detail).toEqual({
      id: "task-rich",
      username: "alice",
      displayName: "Alice Wang",
      nodeId: "node-task-rich",
      type: "video",
      model: "kling-v2",
      channelName: null,
      protocol: "kling",
      prompt: "a cat surfing",
      config: { duration: 5, ratio: "16:9", nested: { a: 1 } },
      refImages: ["u/1/a.png", "u/1/b.png"],
      refAudios: [],
      refVideos: ["u/1/v.mp4"],
      resultUrls: ["u/1/out.mp4"],
      resultText: "partial text",
      upstreamResultUrls: [],
      upstreamResponses: [],
      status: "failed",
      error: "upstream returned 502",
      errorCode: "upstream_http_error",
      retryCount: 3,
      upstreamMode: "async",
      upstreamTaskId: "up-123",
      nextPollAt,
      asyncPollRoundAttempts: 4,
      startedAt,
      completedAt,
      createdAt,
      updatedAt: detail.updatedAt,
      upstreamRequests: [],
    });
    expect(detail.updatedAt).toBeInstanceOf(Date);
    const serialized = JSON.stringify(detail);
    expect(serialized).not.toContain("alice@example.com");
    expect(serialized).not.toContain("hashed-secret-value");
    expect(serialized).not.toContain("hashedPassword");
    expect(serialized).not.toContain("email");
  });

  it("不返回执行快照原文与渠道凭据，config 仅投影用户参数", async () => {
    const user = await seedUser({ username: "carol" });
    await seedTask({
      id: "task-platform",
      userId: user.id,
      type: "image",
      status: "processing",
      model: "img-public",
      protocol: "openai-image",
      optionId: "opt-fast",
      prompt: "a lighthouse",
      config: JSON.stringify({
        videoMode: "image_to_video",
        ratio: "16:9",
        providerId: "legacy-provider",
        model: "legacy-model",
      }),
      executionSnapshot: JSON.stringify({
        version: 1,
        publicModel: { id: "pm_1", code: "img-public", name: "Public" },
        option: { id: "opt-fast", name: "Fast" },
        capability: "image",
        protocol: "openai-image",
        upstreamModelKey: "upstream-secret-model",
        executionConfig: { endpoints: { "image.generations": "/secret-endpoint" } },
        route: { id: "rt_1", priority: 10, weight: 1 },
        channelModelId: "cm_1",
        channelId: "ch_1",
        channel: {
          baseUrl: "https://internal-channel.invalid/v1",
          apiKey: "sk-super-secret",
          headers: [{ name: "X-Custom-Auth", value: "header-secret" }],
          proxyUrl: "http://user:proxy-secret@proxy.invalid:8080",
        },
        refDelivery: { image: "inherit", video: "inherit", audio: "inherit" },
        attempts: [],
      }),
    });

    const detail = await getAdminTaskDetail("task-platform");

    expect(detail.model).toBe("img-public");
    expect(detail.protocol).toBe("openai-image");
    expect(detail.config).toEqual({ videoMode: "image_to_video", ratio: "16:9" });
    const serialized = JSON.stringify(detail);
    for (const secret of [
      "executionSnapshot",
      "execution_snapshot",
      "sk-super-secret",
      "header-secret",
      "proxy-secret",
      "internal-channel.invalid",
      "X-Custom-Auth",
      "upstream-secret-model",
      "secret-endpoint",
      "legacy-provider",
      "legacy-model",
      "cm_1",
      "ch_1",
    ]) {
      expect(serialized, secret).not.toContain(secret);
    }
  });

  it("channelName 取快照冻结名，旧快照回退当前渠道名，缺失为 null，不泄露 channelId", async () => {
    const user = await seedUser({ username: "dora" });
    await seedChannel({ id: "ch-frozen", name: "改名后的渠道" });
    await seedChannel({ id: "ch-legacy", name: "旧快照当前渠道" });
    await seedTask({
      id: "task-frozen",
      userId: user.id,
      type: "image",
      executionSnapshot: snapshotWithChannel("ch-frozen", "提交时渠道名"),
    });
    await seedTask({
      id: "task-legacy",
      userId: user.id,
      type: "image",
      executionSnapshot: snapshotWithChannel("ch-legacy"),
    });
    await seedTask({
      id: "task-missing",
      userId: user.id,
      type: "image",
      executionSnapshot: snapshotWithChannel("ch-deleted"),
    });

    const frozen = await getAdminTaskDetail("task-frozen");
    expect(frozen.channelName).toBe("提交时渠道名");
    expect(JSON.stringify(frozen)).not.toContain("ch-frozen");
    expect(JSON.stringify(frozen)).not.toContain("channelId");

    expect((await getAdminTaskDetail("task-legacy")).channelName).toBe("旧快照当前渠道");
    expect((await getAdminTaskDetail("task-missing")).channelName).toBeNull();
  });

  it("displayName 为空时回退 username；JSON 列损坏或为空时降级为空对象 / 空数组", async () => {
    const user = await seedUser({ username: "bob" });
    await seedTask({
      id: "task-broken-json",
      userId: user.id,
      type: "image",
      status: "pending",
      config: "{not json",
      refImages: "not-json",
      refAudios: "oops",
      refVideos: null,
      resultUrls: '{"not":"array"}',
      upstreamResultUrls: '{"not":"array"}',
    });

    const detail = await getAdminTaskDetail("task-broken-json");

    expect(detail.username).toBe("bob");
    expect(detail.displayName).toBe("bob");
    expect(detail.config).toEqual({});
    expect(detail.refImages).toEqual([]);
    expect(detail.refAudios).toEqual([]);
    expect(detail.refVideos).toEqual([]);
    expect(detail.resultUrls).toEqual([]);
    expect(detail.upstreamResultUrls).toEqual([]);
    expect(detail.upstreamResponses).toEqual([]);
  });

  it("upstreamMode 按 upstreamTaskId 与 status 派生", async () => {
    const user = await seedUser({ username: "carol" });
    await seedTask({
      id: "task-sync",
      userId: user.id,
      type: "image",
      status: "completed",
    });
    await seedTask({
      id: "task-pending",
      userId: user.id,
      type: "video",
      status: "pending",
    });
    await seedTask({
      id: "task-failed-no-upstream",
      userId: user.id,
      type: "video",
      status: "failed",
    });
    await seedTask({
      id: "task-cancelled-async",
      userId: user.id,
      type: "video",
      status: "cancelled",
      upstreamTaskId: "up-cancel",
    });

    expect((await getAdminTaskDetail("task-sync")).upstreamMode).toBe("sync");
    expect((await getAdminTaskDetail("task-pending")).upstreamMode).toBe("unknown");
    expect((await getAdminTaskDetail("task-failed-no-upstream")).upstreamMode).toBe("unknown");
    expect((await getAdminTaskDetail("task-cancelled-async")).upstreamMode).toBe("async");
  });

  it("返回按 attemptIndex 升序的 upstreamRequests，仅含白名单字段且不含 created_at", async () => {
    const user = await seedUser({ username: "up-user" });
    await seedTask({ id: "task-upstream", userId: user.id, type: "image", status: "failed" });
    await prisma.generationTaskUpstreamRequest.create({
      data: {
        taskId: "task-upstream",
        attemptIndex: 2,
        method: "POST",
        url: "https://fallback.test/v1/images/generations?region=cn",
        body: { model: "img-b", prompt: "a cat", size: "2048x1152" },
      },
    });
    await prisma.generationTaskUpstreamRequest.create({
      data: {
        taskId: "task-upstream",
        attemptIndex: 0,
        method: "POST",
        url: "https://first.test/v1/images/generations",
        body: {
          model: "img-a",
          prompt: "a cat",
          image_urls: ["[storage-ref image #1: signed-url omitted]"],
        },
      },
    });

    const detail = await getAdminTaskDetail("task-upstream");

    expect(detail.upstreamRequests).toEqual([
      {
        attemptIndex: 0,
        method: "POST",
        url: "https://first.test/v1/images/generations",
        body: {
          model: "img-a",
          prompt: "a cat",
          image_urls: ["[storage-ref image #1: signed-url omitted]"],
        },
      },
      {
        attemptIndex: 2,
        method: "POST",
        url: "https://fallback.test/v1/images/generations?region=cn",
        body: { model: "img-b", prompt: "a cat", size: "2048x1152" },
      },
    ]);
    for (const item of detail.upstreamRequests) {
      expect(Object.keys(item).sort()).toEqual(["attemptIndex", "body", "method", "url"]);
      expect(item).not.toHaveProperty("createdAt");
    }
  });

  it("返回上游结果链接与按时间排序的上游响应记录（同时间 submit 先于 poll）", async () => {
    const user = await seedUser({ username: "resp-user" });
    await seedTask({
      id: "task-responses",
      userId: user.id,
      type: "video",
      status: "failed",
      errorCode: "generation.download_timeout",
      error: "生成结果下载超时",
      upstreamResultUrls: JSON.stringify(["https://cdn.test/v.mp4?sign=abc"]),
    });
    const t1 = new Date("2026-12-20T10:00:00.000Z");
    const t2 = new Date("2026-12-20T10:01:00.000Z");
    await prisma.generationTaskUpstreamResponse.createMany({
      data: [
        { taskId: "task-responses", kind: "poll", attemptIndex: 0, statusCode: 200, body: { status: "succeeded" }, createdAt: t2 },
        { taskId: "task-responses", kind: "submit", attemptIndex: 0, statusCode: 200, body: { task_id: "up-1" }, createdAt: t1 },
      ],
    });

    const detail = await getAdminTaskDetail("task-responses");

    expect(detail.upstreamResultUrls).toEqual(["https://cdn.test/v.mp4?sign=abc"]);
    expect(detail.upstreamResponses).toEqual([
      {
        kind: "submit",
        attemptIndex: 0,
        statusCode: 200,
        body: { task_id: "up-1" },
        createdAt: t1.toISOString(),
      },
      {
        kind: "poll",
        attemptIndex: 0,
        statusCode: 200,
        body: { status: "succeeded" },
        createdAt: t2.toISOString(),
      },
    ]);
  });

  it("任务不存在返回 404 admin.task_not_found", async () => {
    let caught: unknown;
    try {
      await getAdminTaskDetail("00000000-0000-4000-8000-000000000000");
    } catch (err) {
      caught = err;
    }
    expectAdminError(caught, 404, "admin.task_not_found");
  });
});

describe("projectAdminTaskUpstreamRequests（读取侧白名单投影）", () => {
  it("跳过缺失 / 类型不符 / 非对象条目，按 attemptIndex 升序且丢弃未知字段", () => {
    const updatedAt = new Date("2026-12-10T08:00:13.000Z");
    const projected = projectAdminTaskUpstreamRequests([
      { attemptIndex: 1, method: "POST", url: "https://up.test/1", body: { ok: true }, extra: "leak", createdAt: updatedAt },
      { attemptIndex: -1, method: "POST", url: "https://up.test/negative", body: {} },
      { attemptIndex: 2, method: 42, url: "https://up.test/bad-method", body: {} },
      { attemptIndex: 3, method: "POST", url: "", body: {} },
      { attemptIndex: 4, method: "POST", url: "https://up.test/no-body" },
      { attemptIndex: 1.5, method: "POST", url: "https://up.test/fraction", body: {} },
      null,
      "garbage",
      [],
      { attemptIndex: 0, method: "POST", url: "https://up.test/0", body: null, taskId: "task-weird" },
    ]);

    expect(projected).toEqual([
      { attemptIndex: 0, method: "POST", url: "https://up.test/0", body: null },
      { attemptIndex: 1, method: "POST", url: "https://up.test/1", body: { ok: true } },
    ]);
    expect(JSON.stringify(projected)).not.toContain("leak");
    expect(JSON.stringify(projected)).not.toContain("task-weird");
    expect(projectAdminTaskUpstreamRequests(null)).toEqual([]);
    expect(projectAdminTaskUpstreamRequests("not-array" as unknown as unknown[])).toEqual([]);
  });
});

describe("projectAdminTaskUpstreamResponses（读取侧白名单投影）", () => {
  it("跳过异常条目，按时间升序、同时间 submit 先于 poll 排序，并丢弃未知字段", () => {
    const t1 = new Date("2026-12-10T08:00:01.000Z");
    const t2 = new Date("2026-12-10T08:00:02.000Z");
    const projected = projectAdminTaskUpstreamResponses([
      { kind: "poll", attemptIndex: 0, statusCode: 200, body: { status: "ok" }, createdAt: t2, extra: "leak" },
      { kind: "submit", attemptIndex: 1, statusCode: 202, body: { task_id: "up-2" }, createdAt: t1 },
      { kind: "submit", attemptIndex: 0, statusCode: 200, body: { task_id: "up-1" }, createdAt: t1 },
      { kind: "other", attemptIndex: 0, statusCode: 200, body: {}, createdAt: t1 },
      { kind: "submit", attemptIndex: -1, statusCode: 200, body: {}, createdAt: t1 },
      { kind: "submit", attemptIndex: 0, statusCode: "200", body: {}, createdAt: t1 },
      { kind: "submit", attemptIndex: 0, statusCode: 200, createdAt: t1 },
      { kind: "submit", attemptIndex: 0, statusCode: 200, body: {}, createdAt: "not-date" },
      null,
      "garbage",
    ]);

    expect(projected).toEqual([
      {
        kind: "submit",
        attemptIndex: 0,
        statusCode: 200,
        body: { task_id: "up-1" },
        createdAt: t1.toISOString(),
      },
      {
        kind: "submit",
        attemptIndex: 1,
        statusCode: 202,
        body: { task_id: "up-2" },
        createdAt: t1.toISOString(),
      },
      {
        kind: "poll",
        attemptIndex: 0,
        statusCode: 200,
        body: { status: "ok" },
        createdAt: t2.toISOString(),
      },
    ]);
    expect(JSON.stringify(projected)).not.toContain("leak");
    expect(projectAdminTaskUpstreamResponses(null)).toEqual([]);
    expect(projectAdminTaskUpstreamResponses("not-array" as unknown as unknown[])).toEqual([]);
  });
});
