/**
 * 系统设置运行期热刷新与兜底对账（specs/platform/system-settings-db.md 规则 4/5/7/8，
 * specs/platform/admin-console.md 规则 6）真实库回归测试：
 * - 热更新键 reloadSettings 后立即生效；重启键保持进程内旧值，模块重启后才生效
 * - 非法值与 S3 跨项校验失败保留上次快照并记 reload_rejected
 * - reconcileSettings 仅在 updatedAt 前进时刷新；校验失败也推进观察标记，避免周期刷日志
 */
import type { PrismaClient } from "@server/core/database/generated/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { databaseTestsEnabled, setupTestDatabase } from "../../helpers/test-database";

const mocks = vi.hoisted(() => ({
  logEvent: vi.fn(),
}));

vi.mock("@server/core/logger/utils", () => ({
  logEvent: mocks.logEvent,
  errText: (e: unknown) => String(e),
}));

let prisma: PrismaClient = null!;
let cleanup: (() => Promise<void>) | null = null;

/** 模拟一次进程重启：丢弃模块缓存（含内存快照），重新加载设置模块。 */
async function restart() {
  vi.resetModules();
  return import("@server/core/settings");
}

async function setValue(key: string, value: string, updatedAt?: Date): Promise<void> {
  await prisma.systemSetting.update({
    where: { key },
    data: { value, ...(updatedAt ? { updatedAt } : {}) },
  });
}

function stagesOf(): string[] {
  return mocks.logEvent.mock.calls
    .filter(([scope]) => scope === "settings")
    .map(([, payload]) => (payload as { stage?: string }).stage ?? "");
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
  mocks.logEvent.mockReset();
  await prisma.systemSetting.deleteMany();
});

describe.skipIf(!databaseTestsEnabled)("系统设置热刷新（真实 PostgreSQL 库）", () => {
  it("热更新键：reloadSettings 后新值立即进入快照并记录 reloaded", async () => {
    const settings = await restart();
    await settings.initSettings();
    await setValue("worker.max_concurrency", "3");

    await expect(settings.reloadSettings()).resolves.toBe(true);

    expect(settings.getSetting("worker.max_concurrency")).toBe(3);
    expect(stagesOf()).toContain("reloaded");
  });

  it("重启键：reloadSettings 不改变进程内旧值，模块重启后 initSettings 读到新值", async () => {
    const settings = await restart();
    await settings.initSettings();
    await setValue("storage.s3.prefix", "leosa/");
    await setValue("storage.backend", "local");

    await expect(settings.reloadSettings()).resolves.toBe(true);
    expect(settings.getSetting("storage.s3.prefix")).toBe("");

    const restarted = await restart();
    await restarted.initSettings();
    expect(restarted.getSetting("storage.s3.prefix")).toBe("leosa/");
  });

  it("非法值：reloadSettings 返回 false，保留上次有效快照并记录 reload_rejected", async () => {
    const settings = await restart();
    await settings.initSettings();
    await setValue("worker.max_concurrency", "abc");

    await expect(settings.reloadSettings()).resolves.toBe(false);

    expect(settings.getSetting("worker.max_concurrency")).toBe(10);
    const rejected = mocks.logEvent.mock.calls.find(
      ([scope, payload]) =>
        scope === "settings" && (payload as { stage?: string }).stage === "reload_rejected",
    );
    expect(rejected).toBeDefined();
    expect((rejected![1] as { issues: string[] }).issues).toEqual(
      expect.arrayContaining([expect.stringContaining("worker.max_concurrency")]),
    );
  });

  it("S3 跨项校验：backend=s3 缺连接键时拒收，补齐后热刷新仍不切换 backend，重启后才生效", async () => {
    const settings = await restart();
    await settings.initSettings();
    await setValue("storage.backend", "s3");
    await setValue("storage.s3.prefix", "p/");

    await expect(settings.reloadSettings()).resolves.toBe(false);
    expect(settings.getSetting("storage.backend")).toBe("local");
    const rejected = mocks.logEvent.mock.calls.find(
      ([scope, payload]) =>
        scope === "settings" && (payload as { stage?: string }).stage === "reload_rejected",
    );
    const issues = (rejected![1] as { issues: string[] }).issues.join("\n");
    for (const key of [
      "storage.s3.endpoint",
      "storage.s3.bucket",
      "storage.s3.region",
      "storage.s3.access_key_id",
      "storage.s3.secret_access_key",
    ]) {
      expect(issues).toContain(key);
    }

    await setValue("storage.s3.endpoint", "https://s3.example.com");
    await setValue("storage.s3.bucket", "bucket");
    await setValue("storage.s3.region", "us-east-1");
    await setValue("storage.s3.access_key_id", "ak");
    await setValue("storage.s3.secret_access_key", "sk");

    await expect(settings.reloadSettings()).resolves.toBe(true);
    // 重启键不参与热刷新
    expect(settings.getSetting("storage.backend")).toBe("local");

    const restarted = await restart();
    await restarted.initSettings();
    expect(restarted.getSetting("storage.backend")).toBe("s3");
    expect(restarted.getSetting("storage.s3.bucket")).toBe("bucket");
  });

  it("initSettings 前 reloadSettings / reconcileSettings 的行为：未初始化时 reload 拒绝、reconcile 返回 false", async () => {
    const settings = await restart();

    await expect(settings.reloadSettings()).rejects.toThrow(/not initialized/);
    await expect(settings.reconcileSettings()).resolves.toBe(false);
  });

  it("reconcileSettings：库未变化返回 false；updatedAt 前进后刷新快照返回 true", async () => {
    const settings = await restart();
    await settings.initSettings();
    mocks.logEvent.mockClear();

    await expect(settings.reconcileSettings()).resolves.toBe(false);
    expect(stagesOf()).not.toContain("reloaded");

    const future = new Date(Date.now() + 60_000);
    await setValue("worker.max_concurrency", "4", future);

    await expect(settings.reconcileSettings()).resolves.toBe(true);
    expect(settings.getSetting("worker.max_concurrency")).toBe(4);
  });

  it("reconcileSettings：非法值被拒收也推进观察标记，下轮不再重复读库与刷日志", async () => {
    const settings = await restart();
    await settings.initSettings();
    mocks.logEvent.mockClear();
    const future = new Date(Date.now() + 60_000);
    await setValue("worker.max_concurrency", "abc", future);

    await expect(settings.reconcileSettings()).resolves.toBe(false);
    expect(stagesOf().filter((stage) => stage === "reload_rejected")).toHaveLength(1);

    mocks.logEvent.mockClear();
    await expect(settings.reconcileSettings()).resolves.toBe(false);
    expect(stagesOf().filter((stage) => stage === "reload_rejected")).toHaveLength(0);
    expect(settings.getSetting("worker.max_concurrency")).toBe(10);
  });
});
