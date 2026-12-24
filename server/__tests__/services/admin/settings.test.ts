/**
 * 管理后台系统设置读写服务（specs/platform/admin-console.md 规则 6 / D3）
 * 真实 PostgreSQL 库回归测试：
 * - 列表：注册表顺序 65 项、热/重启计数、密钥返回原值、枚举 options
 * - 保存：未知键 / 非法值 / S3 跨项必填 / 空变更的 422 错误码与键名 ctx；
 *   仅实际变更键写库与审计；密钥空串忽略不可清空；审计密钥脱敏不落明文；
 *   重启键标记 restartRequired；保存后通知刷新快照
 */
import { MAX_QUOTA_MB } from "@leosa/shared/quota";
import type { PrismaClient } from "@server/core/database/generated/client";
import { SETTING_DEFS, settingValueText, type SettingKey } from "@server/core/settings/registry";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { databaseTestsEnabled, setupTestDatabase } from "../../helpers/test-database";

const mocks = vi.hoisted(() => ({
  notifySettingsChanged: vi.fn(async () => undefined),
  logEvent: vi.fn(),
}));

vi.mock("@server/services/settings/runtime", () => ({
  notifySettingsChanged: mocks.notifySettingsChanged,
}));
vi.mock("@server/core/logger/utils", () => ({
  logEvent: mocks.logEvent,
  errText: (e: unknown) => String(e),
}));

import { AUDIT_REDACTED } from "@server/services/admin/audit";
import { AdminError } from "@server/services/admin/errors";
import { listAdminSettings, saveAdminSettings } from "@server/services/admin/settings";

let prisma: PrismaClient = null!;
let cleanup: (() => Promise<void>) | null = null;

const IP = "198.51.100.9";
const ALL_KEYS = Object.keys(SETTING_DEFS) as SettingKey[];

async function seed(key: string, value: string) {
  await prisma.systemSetting.upsert({
    where: { key },
    create: { key, value },
    update: { value },
  });
}

/** 模拟 bootstrap 播种：全部键以默认值写入（保存服务对已存在行做 update） */
async function seedAllDefaults(): Promise<void> {
  await prisma.systemSetting.createMany({
    data: ALL_KEYS.map((key) => ({ key, value: settingValueText(SETTING_DEFS[key].default) })),
  });
}

async function valueOf(key: string): Promise<string | undefined> {
  return (await prisma.systemSetting.findUnique({ where: { key } }))?.value;
}

function expectAdminError(err: unknown, status: number, code: string, ctx?: Record<string, unknown>) {
  expect(err).toBeInstanceOf(AdminError);
  const adminError = err as AdminError;
  expect(adminError.status).toBe(status);
  expect(adminError.code).toBe(code);
  if (ctx) expect(adminError.ctx).toEqual(ctx);
}

async function audits() {
  return prisma.adminAuditLog.findMany({ orderBy: { id: "asc" } });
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
  vi.clearAllMocks();
  await prisma.adminAuditLog.deleteMany();
  await prisma.systemSetting.deleteMany();
});

describe.skipIf(!databaseTestsEnabled)("listAdminSettings（真实 PostgreSQL 库）", () => {
  it("按注册表顺序返回 65 项与热/重启计数；密钥返回库中原值", async () => {
    await seed("worker.max_concurrency", "5");
    await seed("storage.s3.secret_access_key", "super-secret-value");
    await seed("storage.s3.access_key_id", "ak-test");

    const result = await listAdminSettings();

    expect(result.items.map((item) => item.key)).toEqual(ALL_KEYS);
    expect(result.items).toHaveLength(65);
    expect(result.hotCount).toBe(56);
    expect(result.restartCount).toBe(9);

    const worker = result.items.find((item) => item.key === "worker.max_concurrency")!;
    expect(worker).toMatchObject({
      value: "5",
      configured: true,
      default: "10",
      apply: "hot",
      secret: false,
      kind: "number",
      numeric: { integer: true, min: 1, max: Number.MAX_SAFE_INTEGER },
    });

    const pollDelay = result.items.find(
      (item) => item.key === "worker.async_poll_initial_delay_seconds",
    )!;
    expect(pollDelay.numeric).toEqual({
      integer: false,
      min: 0,
      minExclusive: true,
      max: 86_400,
    });

    // 密钥：返回库中当前原值，configured 反映库中是否非空
    const secret = result.items.find((item) => item.key === "storage.s3.secret_access_key")!;
    expect(secret).toMatchObject({
      value: "super-secret-value",
      configured: true,
      default: "",
      apply: "restart",
      secret: true,
      kind: "text",
    });
    const accessKey = result.items.find((item) => item.key === "storage.s3.access_key_id")!;
    expect(accessKey).toMatchObject({ value: "ak-test", configured: true, secret: true });
    const unconfiguredSecret = result.items.find(
      (item) => item.key === "network.outbound_proxy_url",
    )!;
    expect(unconfiguredSecret).toMatchObject({ value: "", configured: false, secret: true });

    // 未写入库的键按注册表默认值展示
    const registration = result.items.find((item) => item.key === "auth.registration_enabled")!;
    expect(registration).toMatchObject({
      value: "true",
      configured: true,
      default: "true",
      kind: "boolean",
      apply: "hot",
    });

    const backend = result.items.find((item) => item.key === "storage.backend")!;
    expect(backend).toMatchObject({
      kind: "enum",
      options: ["local", "s3"],
      default: "local",
      apply: "restart",
    });
    expect(backend.numeric).toBeUndefined();

    const emptyText = result.items.find((item) => item.key === "storage.s3.prefix")!;
    expect(emptyText).toMatchObject({ value: "", configured: false, default: "" });
  });
});

describe.skipIf(!databaseTestsEnabled)("saveAdminSettings（真实 PostgreSQL 库）", () => {
  beforeEach(async () => {
    await seedAllDefaults();
  });

  it("空变更 / 仅密钥空串 → 422 common.invalid_request，不写库不通知", async () => {
    const empty = await saveAdminSettings({ operatorId: "01900000-0000-7000-8000-000000000001", changes: {}, ip: IP }).catch(
      (e: unknown) => e,
    );
    expectAdminError(empty, 422, "common.invalid_request");

    const secretEmpty = await saveAdminSettings({
      operatorId: "01900000-0000-7000-8000-000000000001",
      changes: { "network.outbound_proxy_url": "" },
      ip: IP,
    }).catch((e: unknown) => e);
    expectAdminError(secretEmpty, 422, "common.invalid_request");

    expect(await valueOf("worker.max_concurrency")).toBe("10");
    expect(await audits()).toHaveLength(0);
    expect(mocks.notifySettingsChanged).not.toHaveBeenCalled();
  });

  it("未知键 → 422 admin.settings_invalid，ctx.keys 列出全部未知键", async () => {
    const err = await saveAdminSettings({
      operatorId: "01900000-0000-7000-8000-000000000001",
      changes: { "nope.one": "1", "nope.two": "2" },
      ip: IP,
    }).catch((e: unknown) => e);

    expectAdminError(err, 422, "admin.settings_invalid", {
      keys: ["nope.one", "nope.two"],
    });
    expect(await audits()).toHaveLength(0);
    expect(mocks.notifySettingsChanged).not.toHaveBeenCalled();
  });

  it("非法值 → 422 admin.settings_invalid，ctx.keys 只列非法键，不写库不通知", async () => {
    const err = await saveAdminSettings({
      operatorId: "01900000-0000-7000-8000-000000000001",
      changes: {
        "worker.max_concurrency": "0",
        "worker.max_retries": "3",
        "storage.gc_dry_run": "yes",
      },
      ip: IP,
    }).catch((e: unknown) => e);

    expectAdminError(err, 422, "admin.settings_invalid", {
      keys: ["worker.max_concurrency", "storage.gc_dry_run"],
    });
    expect(await valueOf("worker.max_concurrency")).toBe("10");
    expect(await valueOf("worker.max_retries")).toBe("2");
    expect(await valueOf("storage.gc_dry_run")).toBe("true");
    expect(await audits()).toHaveLength(0);
    expect(mocks.notifySettingsChanged).not.toHaveBeenCalled();
  });

  it("配额 MB 超过上限被注册表 schema 拒绝", async () => {
    const err = await saveAdminSettings({
      operatorId: "01900000-0000-7000-8000-000000000001",
      changes: { "storage.quota.default_mb": String(MAX_QUOTA_MB + 1) },
      ip: IP,
    }).catch((e: unknown) => e);

    expectAdminError(err, 422, "admin.settings_invalid", {
      keys: ["storage.quota.default_mb"],
    });
  });

  it("规范小数按十进制文本入库：科学计数法输入被拒绝，极小值保存后仍为规范文本", async () => {
    const rejected = await saveAdminSettings({
      operatorId: "01900000-0000-7000-8000-000000000001",
      changes: { "worker.async_poll_initial_delay_seconds": "1e-7" },
      ip: IP,
    }).catch((e: unknown) => e);
    expectAdminError(rejected, 422, "admin.settings_invalid", {
      keys: ["worker.async_poll_initial_delay_seconds"],
    });

    const saved = await saveAdminSettings({
      operatorId: "01900000-0000-7000-8000-000000000001",
      changes: { "worker.async_poll_initial_delay_seconds": "0.0000001" },
      ip: IP,
    });
    expect(saved).toEqual({
      saved: ["worker.async_poll_initial_delay_seconds"],
      restartRequired: false,
    });
    // String(1e-7) 会变成 "1e-7" 而无法被注册表重新解析；入库必须是十进制展开文本
    expect(await valueOf("worker.async_poll_initial_delay_seconds")).toBe("0.0000001");
    const listed = await listAdminSettings();
    expect(
      listed.items.find((item) => item.key === "worker.async_poll_initial_delay_seconds")?.value,
    ).toBe("0.0000001");
  });

  it("并发保存由事务级 advisory 锁串行化：审计前后值首尾相接，最终库值等于后提交者", async () => {
    const results = await Promise.allSettled([
      saveAdminSettings({
        operatorId: "01900000-0000-7000-8000-000000000001",
        changes: { "worker.max_concurrency": "11" },
        ip: IP,
      }),
      saveAdminSettings({
        operatorId: "01900000-0000-7000-8000-000000000002",
        changes: { "worker.max_concurrency": "12" },
        ip: IP,
      }),
    ]);
    for (const result of results) expect(result.status).toBe("fulfilled");

    const log = await audits();
    expect(log).toHaveLength(2);
    const [first, second] = log as Array<{
      before: Record<string, string>;
      after: Record<string, string>;
    }>;
    expect(first!.before["worker.max_concurrency"]).toBe("10");
    expect(["11", "12"]).toContain(first!.after["worker.max_concurrency"]);
    // 后提交事务读到的基线必须是先提交事务写入的值，而不是并行读到的初始值 10
    expect(second!.before["worker.max_concurrency"]).toBe(first!.after["worker.max_concurrency"]);
    expect(second!.after["worker.max_concurrency"]).not.toBe(first!.after["worker.max_concurrency"]);
    expect(await valueOf("worker.max_concurrency")).toBe(second!.after["worker.max_concurrency"]);
    expect(mocks.notifySettingsChanged).toHaveBeenCalledTimes(2);
  });

  it("S3 跨项校验：backend=s3 缺连接键 → 422 admin.s3_settings_missing 并列出缺失键", async () => {
    const err = await saveAdminSettings({
      operatorId: "01900000-0000-7000-8000-000000000001",
      changes: { "storage.backend": "s3", "storage.s3.prefix": "p/" },
      ip: IP,
    }).catch((e: unknown) => e);

    expectAdminError(err, 422, "admin.s3_settings_missing", {
      keys: [
        "storage.s3.endpoint",
        "storage.s3.bucket",
        "storage.s3.region",
        "storage.s3.access_key_id",
        "storage.s3.secret_access_key",
      ],
    });
    expect(await valueOf("storage.backend")).toBe("local");
    expect(await valueOf("storage.s3.prefix")).toBe("");
    expect(await audits()).toHaveLength(0);
    expect(mocks.notifySettingsChanged).not.toHaveBeenCalled();
  });

  it("S3 候选值 = 本次提交覆盖库中现值：补齐剩余连接键后保存成功并标记 restartRequired", async () => {
    await seed("storage.s3.endpoint", "https://s3.example.com");
    await seed("storage.s3.bucket", "bucket");
    await seed("storage.s3.region", "us-east-1");
    await seed("storage.s3.access_key_id", "ak1");

    const result = await saveAdminSettings({
      operatorId: "01900000-0000-7000-8000-000000000009",
      changes: {
        "storage.backend": "s3",
        "storage.s3.secret_access_key": "sk-new-secret",
      },
      ip: IP,
    });

    expect(result).toEqual({
      saved: ["storage.backend", "storage.s3.secret_access_key"],
      restartRequired: true,
    });
    expect(
      (await prisma.systemSetting.findUnique({ where: { key: "storage.backend" } }))?.value,
    ).toBe("s3");
    expect(
      (await prisma.systemSetting.findUnique({ where: { key: "storage.s3.secret_access_key" } }))
        ?.value,
    ).toBe("sk-new-secret");

    const log = await audits();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      operatorId: "01900000-0000-7000-8000-000000000009",
      action: "settings.save",
      targetType: "settings",
      targetId: "system_settings",
      before: {
        "storage.backend": "local",
        "storage.s3.secret_access_key": AUDIT_REDACTED,
      },
      after: {
        "storage.backend": "s3",
        "storage.s3.secret_access_key": AUDIT_REDACTED,
      },
      ip: IP,
    });
    expect(JSON.stringify(log[0])).not.toContain("sk-new-secret");
    expect(mocks.notifySettingsChanged).toHaveBeenCalledTimes(1);
    expect(mocks.logEvent).toHaveBeenCalledWith("settings", {
      stage: "admin_saved",
      keys: ["storage.backend", "storage.s3.secret_access_key"],
      restartRequired: true,
    });
  });

  it("仅保存实际变更的键：同值提交跳过、不写审计；全部同值 → 422 common.invalid_request", async () => {
    await seed("worker.max_concurrency", "3");

    const result = await saveAdminSettings({
      operatorId: "01900000-0000-7000-8000-000000000004",
      changes: {
        "worker.max_concurrency": "3",
        "worker.max_retries": "5",
        "storage.gc_dry_run": "false",
      },
      ip: IP,
    });

    expect(result).toEqual({ saved: ["worker.max_retries", "storage.gc_dry_run"], restartRequired: false });
    expect(
      (await prisma.systemSetting.findUnique({ where: { key: "worker.max_concurrency" } }))?.value,
    ).toBe("3");
    expect(
      (await prisma.systemSetting.findUnique({ where: { key: "worker.max_retries" } }))?.value,
    ).toBe("5");
    expect(
      (await prisma.systemSetting.findUnique({ where: { key: "storage.gc_dry_run" } }))?.value,
    ).toBe("false");

    const log = await audits();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      before: { "worker.max_retries": "2", "storage.gc_dry_run": "true" },
      after: { "worker.max_retries": "5", "storage.gc_dry_run": "false" },
    });
    expect(mocks.notifySettingsChanged).toHaveBeenCalledTimes(1);

    const noop = await saveAdminSettings({
      operatorId: "01900000-0000-7000-8000-000000000004",
      changes: { "worker.max_retries": "5" },
      ip: IP,
    }).catch((e: unknown) => e);
    expectAdminError(noop, 422, "common.invalid_request");
    expect(await audits()).toHaveLength(1);
    expect(mocks.notifySettingsChanged).toHaveBeenCalledTimes(1);
  });

  it("密钥键空串 = 保持原值：与热更新键同批提交时忽略空串且不清空库中密钥", async () => {
    await seed("network.outbound_proxy_url", "http://127.0.0.1:7897");

    const result = await saveAdminSettings({
      operatorId: "01900000-0000-7000-8000-000000000002",
      changes: {
        "network.outbound_proxy_url": "",
        "worker.max_concurrency": "6",
      },
      ip: IP,
    });

    expect(result).toEqual({ saved: ["worker.max_concurrency"], restartRequired: false });
    expect(
      (await prisma.systemSetting.findUnique({ where: { key: "network.outbound_proxy_url" } }))
        ?.value,
    ).toBe("http://127.0.0.1:7897");
    const log = await audits();
    expect(log[0]).toMatchObject({
      before: { "worker.max_concurrency": "10" },
      after: { "worker.max_concurrency": "6" },
    });
  });

  it("审计对密钥键 before / after 均脱敏，明文不出现在任何审计字段与日志中", async () => {
    await seed("network.outbound_proxy_url", "http://old-proxy:8080");

    await saveAdminSettings({
      operatorId: "01900000-0000-7000-8000-000000000003",
      changes: {
        "network.outbound_proxy_url": "http://new-proxy:9090",
        "network.outbound_proxy_enabled": "true",
      },
      ip: IP,
    });

    expect(
      (await prisma.systemSetting.findUnique({ where: { key: "network.outbound_proxy_url" } }))
        ?.value,
    ).toBe("http://new-proxy:9090");
    const log = await audits();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      before: {
        "network.outbound_proxy_url": AUDIT_REDACTED,
        "network.outbound_proxy_enabled": "false",
      },
      after: {
        "network.outbound_proxy_url": AUDIT_REDACTED,
        "network.outbound_proxy_enabled": "true",
      },
    });
    const serialized = JSON.stringify(log[0]);
    expect(serialized).not.toContain("old-proxy");
    expect(serialized).not.toContain("new-proxy");
    // 日志事件只含键名，不含值
    expect(JSON.stringify(mocks.logEvent.mock.calls)).not.toContain("new-proxy");
    expect(mocks.notifySettingsChanged).toHaveBeenCalledTimes(1);
  });

  it("库中已是 s3 且连接键齐全时，保存无关热更新键不触发缺失错误", async () => {
    await seed("storage.backend", "s3");
    await seed("storage.s3.endpoint", "https://s3.example.com");
    await seed("storage.s3.bucket", "bucket");
    await seed("storage.s3.region", "us-east-1");
    await seed("storage.s3.access_key_id", "ak1");
    await seed("storage.s3.secret_access_key", "sk1");

    const result = await saveAdminSettings({
      operatorId: "01900000-0000-7000-8000-000000000001",
      changes: { "worker.max_concurrency": "8" },
      ip: IP,
    });

    expect(result).toEqual({ saved: ["worker.max_concurrency"], restartRequired: false });
  });

  it("重启键与热更新键同批：restartRequired = true，日志记录键集合", async () => {
    const result = await saveAdminSettings({
      operatorId: "01900000-0000-7000-8000-000000000005",
      changes: {
        "storage.gc_startup_delay_seconds": "120",
        "storage.gc_dry_run": "false",
      },
      ip: IP,
    });

    expect(result).toEqual({
      saved: ["storage.gc_startup_delay_seconds", "storage.gc_dry_run"],
      restartRequired: true,
    });
    expect(mocks.logEvent).toHaveBeenCalledWith("settings", {
      stage: "admin_saved",
      keys: ["storage.gc_startup_delay_seconds", "storage.gc_dry_run"],
      restartRequired: true,
    });
    expect(mocks.notifySettingsChanged).toHaveBeenCalledTimes(1);
  });
});
