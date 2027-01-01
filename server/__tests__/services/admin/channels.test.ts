/**
 * 管理后台渠道与模型服务（specs/platform/admin-channels-models.md 规则 1–10）
 * 真实 PostgreSQL 库测试：快照排序与凭据脱敏、渠道 CRUD、目录刷新（模拟上游响应与失败分类）、
 * 渠道模型批量应用 / 整对象保存 / 删除、对外模型聚合同事务保存（含选项改名两阶段与行锁串行化）、
 * 审计摘要与同事务回滚。
 */
import { Client } from "pg";
import { ProxyAgent } from "undici";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveAndValidate: vi.fn(),
  fetchWithTimeout: vi.fn(),
  clearCooldownsForChannel: vi.fn(),
  clearCooldownForChannelModel: vi.fn(),
  auditCallCount: 0,
  auditFailAtCall: null as number | null,
}));

vi.mock("@server/core/ssrf", () => ({
  resolveAndValidate: mocks.resolveAndValidate,
}));
vi.mock("@server/services/platform/cooldown", () => ({
  clearCooldownsForChannel: mocks.clearCooldownsForChannel,
  clearCooldownForChannelModel: mocks.clearCooldownForChannelModel,
}));
vi.mock("@server/core/http-client", () => ({
  fetchWithTimeout: mocks.fetchWithTimeout,
}));
vi.mock("@server/core/settings", async () => (await import("../../helpers/settings")).settingsModuleMock());
vi.mock("@server/services/admin/audit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@server/services/admin/audit")>();
  return {
    ...actual,
    writeAdminAuditTx: async (tx: unknown, input: unknown) => {
      mocks.auditCallCount += 1;
      if (mocks.auditFailAtCall !== null && mocks.auditCallCount === mocks.auditFailAtCall) {
        throw new Error("audit write failed");
      }
      return actual.writeAdminAuditTx(tx as never, input as never);
    },
  };
});

import {
  buildExecutionTemplate,
  CHANNEL_CATALOG_MAX_ENTRIES,
  defaultChannelSchema,
  defaultTextCapabilities,
  defaultVideoModes,
  type ChannelCapability,
  type ChannelModelRecord,
  type PublicModelWriteInput,
} from "@leosa/shared/channels";
import type { PrismaClient } from "@server/core/database/generated/client";
import { logger } from "@server/core/logger";
import {
  applyAdminChannelCatalogSelection,
  createAdminChannel,
  createAdminPublicModel,
  deleteAdminChannel,
  deleteAdminChannelModel,
  deleteAdminPublicModel,
  getAdminChannelsSnapshot,
  refreshAdminChannelCatalog,
  updateAdminChannel,
  updateAdminChannelModel,
  updateAdminPublicModel,
  type AdminChannelCreateInput,
  type AdminChannelModelSaveInput,
  type AdminPublicModelCreateInput,
} from "@server/services/admin/channels";
import { AdminError } from "@server/services/admin/errors";
import { currentXid, waitForXidLock, type Settled } from "../../helpers/pg-locks";
import { resetTestSettings } from "../../helpers/settings";
import { databaseTestsEnabled, setupTestDatabase, testDatabaseUrl } from "../../helpers/test-database";

const CTX = { operatorId: "01900000-0000-7000-8000-000000000007", ip: "198.51.100.7" };
const SECRET_KEY = "sk-live-secret-0123456789";
const PROXY_SECRET = "http://user:pass@127.0.0.1:7890";
const SECRET_MASK = `sk-l${"*".repeat(SECRET_KEY.length - 8)}6789`;

let prisma: PrismaClient = null!;
let cleanup: (() => Promise<void>) | null = null;
let warnSpy: ReturnType<typeof vi.spyOn>;

beforeAll(async () => {
  cleanup = await setupTestDatabase();
  prisma = (await import("@server/core/database/client")).prisma;
}, 60_000);

beforeEach(async () => {
  resetTestSettings();
  await prisma.publicModel.deleteMany();
  await prisma.channelModel.deleteMany();
  await prisma.channel.deleteMany();
  await prisma.adminAuditLog.deleteMany();
  mocks.resolveAndValidate.mockReset().mockResolvedValue(undefined);
  mocks.fetchWithTimeout.mockReset();
  mocks.clearCooldownsForChannel.mockReset().mockResolvedValue(undefined);
  mocks.clearCooldownForChannelModel.mockReset().mockResolvedValue(undefined);
  mocks.auditCallCount = 0;
  mocks.auditFailAtCall = null;
  warnSpy = vi.spyOn(logger, "warn").mockImplementation((() => undefined) as never);
});

afterEach(() => {
  warnSpy?.mockRestore();
});

afterAll(async () => {
  await cleanup?.();
});

// ── 辅助 ──

function channelInput(overrides: Partial<AdminChannelCreateInput> = {}): AdminChannelCreateInput {
  return {
    name: "API Mark",
    baseUrl: "https://api.mark.example/v1/",
    apiKey: SECRET_KEY,
    ...overrides,
  };
}

async function seedChannel(overrides: Partial<AdminChannelCreateInput> = {}) {
  const { channel } = await createAdminChannel(CTX, channelInput(overrides));
  return channel;
}

async function clearAudits() {
  await prisma.adminAuditLog.deleteMany();
  mocks.auditCallCount = 0;
}

async function audits() {
  return prisma.adminAuditLog.findMany({ orderBy: { id: "asc" } });
}

async function expectAdminError(promise: Promise<unknown>, status: number, code: string) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AdminError);
  expect(error).toMatchObject({ status, code });
  return error as AdminError;
}

async function addChannelModel(channelId: string, key: string, capability: ChannelCapability) {
  await clearAudits();
  const result = await applyAdminChannelCatalogSelection(CTX, channelId, {
    add: [{ key, capability }],
    remove: [],
  });
  return result.added[0]!;
}

function savePayload(
  record: ChannelModelRecord,
  overrides: Partial<AdminChannelModelSaveInput> = {},
): AdminChannelModelSaveInput {
  return {
    upstreamModelKey: record.upstreamModelKey,
    capability: record.capability,
    protocol: record.protocol,
    enabled: record.enabled,
    paramSchema: record.paramSchema,
    videoModes: record.videoModes,
    textCapabilities: record.textCapabilities,
    executionConfig: record.executionConfig,
    ...overrides,
  };
}

function channelModelAudit(record: ChannelModelRecord) {
  return {
    upstreamModelKey: record.upstreamModelKey,
    capability: record.capability,
    protocol: record.protocol,
    enabled: record.enabled,
    paramSchema: record.paramSchema,
    videoModes: record.videoModes,
    textCapabilities: record.textCapabilities,
    executionConfig: record.executionConfig,
  };
}

/** 建图：渠道 + 同能力渠道模型 + 对外模型（含 1 个前台选项与 1 条线路），清空审计后返回 */
async function seedBoundGraph(options: { capability?: ChannelCapability } = {}) {
  const capability = options.capability ?? "image";
  const key = capability === "image" ? "gpt-image-1" : capability === "video" ? "sora-2" : "deepseek-chat";
  const channel = await seedChannel();
  const channelModel = await addChannelModel(channel.id, key, capability);
  const { publicModel: created } = await createAdminPublicModel(CTX, {
    code: `pub-${capability}`,
    name: `Public ${capability}`,
    capability,
  });
  const { publicModel: model } = await updateAdminPublicModel(CTX, created.id, {
    name: created.name,
    capability,
    enabled: true,
    description: "",
    options: [
      {
        name: "Option A",
        description: "",
        tags: [],
        sortOrder: 1,
        enabled: true,
        routes: [{ channelModelId: channelModel.id, priority: 1, weight: 100, enabled: true }],
      },
    ],
  });
  await clearAudits();
  const option = model.options[0]!;
  const route = option.routes[0]!;
  return { channel, channelModel, model, option, route };
}

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

// ── 快照 ──

describe.skipIf(!databaseTestsEnabled)("渠道快照（真实 PostgreSQL 库）", () => {
  it("排序规则、渠道不含 apiKey、选项与线路嵌套有序", async () => {
    const chA = await seedChannel({ name: "A" });
    const chB = await seedChannel({ name: "B" });
    await prisma.channel.update({ where: { id: chA.id }, data: { createdAt: new Date("2026-01-02T00:00:00.000Z") } });
    await prisma.channel.update({ where: { id: chB.id }, data: { createdAt: new Date("2026-01-01T00:00:00.000Z") } });

    const cmB = await addChannelModel(chB.id, "img-1", "image");
    const cmA = await addChannelModel(chA.id, "img-2", "image");
    await prisma.channelModel.update({ where: { id: cmA.id }, data: { createdAt: new Date("2026-01-02T00:00:00.000Z") } });
    await prisma.channelModel.update({ where: { id: cmB.id }, data: { createdAt: new Date("2026-01-01T00:00:00.000Z") } });
    const cmC = await addChannelModel(chA.id, "img-3", "image");

    const { publicModel: m1 } = await createAdminPublicModel(CTX, { code: "m1", name: "M1", capability: "image" });
    expect(m1.sortOrder).toBe(1);
    const { publicModel: m2 } = await createAdminPublicModel(CTX, { code: "m2", name: "M2", capability: "image" });
    expect(m2.sortOrder).toBe(2);
    await updateAdminPublicModel(CTX, m2.id, {
      name: "M2",
      capability: "image",
      enabled: true,
      description: "",
      options: [
        {
          name: "Low",
          description: "",
          tags: [],
          sortOrder: 2,
          enabled: true,
          routes: [{ channelModelId: cmA.id, priority: 1, weight: 1, enabled: true }],
        },
        {
          name: "High",
          description: "",
          tags: [],
          sortOrder: 1,
          enabled: true,
          routes: [
            { channelModelId: cmB.id, priority: 1, weight: 1, enabled: true },
            { channelModelId: cmC.id, priority: 5, weight: 1, enabled: true },
          ],
        },
      ],
    });

    const snapshot = await getAdminChannelsSnapshot();

    expect(snapshot.systemRefDelivery).toBe("signed-url");
    expect(snapshot.channels.map((c) => c.id)).toEqual([chB.id, chA.id]);
    for (const c of snapshot.channels) {
      expect(c).not.toHaveProperty("apiKey");
      expect(c.hasApiKey).toBe(true);
      expect(c.apiKeyMask).toBe(SECRET_MASK);
      expect(JSON.stringify(c)).not.toContain(SECRET_KEY);
    }

    // 渠道模型 createdAt ASC：cmB(01-01) → cmA(01-02) → cmC(当前)
    expect(snapshot.channelModels.map((m) => m.id)).toEqual([cmB.id, cmA.id, cmC.id]);
    expect(snapshot.channelModels[0]).toMatchObject({
      channelId: chB.id,
      upstreamModelKey: "img-1",
      capability: "image",
      protocol: "openai-image",
      enabled: true,
    });

    // 对外模型 sortOrder ASC：m1(1) → m2(2)；选项 sortOrder ASC；线路 priority DESC
    expect(snapshot.publicModels.map((m) => m.code)).toEqual(["m1", "m2"]);
    expect(snapshot.publicModels[0]!.options).toEqual([]);
    const m2Snap = snapshot.publicModels[1]!;
    expect(m2Snap.options.map((o) => o.name)).toEqual(["High", "Low"]);
    expect(m2Snap.options[0]!.routes.map((r) => r.channelModelId)).toEqual([cmC.id, cmB.id]);
  });

  it("快照 systemRefDelivery 取当前生效的系统设置（base64）", async () => {
    resetTestSettings({ "storage.upstream_ref_delivery": "base64" });
    const snapshot = await getAdminChannelsSnapshot();
    expect(snapshot.systemRefDelivery).toBe("base64");
  });
});

// ── 渠道 ──

describe.skipIf(!databaseTestsEnabled)("渠道 CRUD（真实 PostgreSQL 库）", () => {
  it("新建渠道：归一字段、默认启用、写审计（before=null，after 不含凭据明文）", async () => {
    const { channel } = await createAdminChannel(CTX, {
      name: "  API Mark  ",
      baseUrl: " https://api.mark.example/v1/ ",
      apiKey: `  ${SECRET_KEY}  `,
      proxyUrl: "  http://127.0.0.1:7890  ",
      headers: [{ name: " X-Trace ", value: "trace-value-123" }],
    });

    expect(channel.id).toMatch(/^ch_[A-Za-z0-9_-]{16}$/);
    expect(channel.name).toBe("API Mark");
    expect(channel.baseUrl).toBe("https://api.mark.example/v1/");
    expect(channel.enabled).toBe(true);
    expect(channel.proxyUrl).toBe("http://127.0.0.1:7890");
    expect(channel.headers).toEqual([{ name: "X-Trace", value: "trace-value-123" }]);
    expect(channel.catalog).toEqual([]);
    expect(channel.catalogSyncedAt).toBeNull();
    expect(channel.hasApiKey).toBe(true);
    expect(channel.apiKeyMask).toBe(SECRET_MASK);
    expect(channel).not.toHaveProperty("apiKey");

    const row = await prisma.channel.findUniqueOrThrow({ where: { id: channel.id } });
    expect(row.apiKey).toBe(SECRET_KEY);
    expect(row.catalog).toBe("[]");

    const logs = await audits();
    expect(logs).toHaveLength(1);
    const log = logs[0]!;
    expect(log).toMatchObject({
      operatorId: "01900000-0000-7000-8000-000000000007",
      action: "channel.create",
      targetType: "channel",
      targetId: channel.id,
      ip: CTX.ip,
      before: null,
    });
    expect(log.after).toEqual({
      name: "API Mark",
      baseUrl: "https://api.mark.example/v1/",
      enabled: true,
      proxyUrlSet: true,
      headerNames: ["X-Trace"],
      apiKeyMask: SECRET_MASK,
      hasApiKey: true,
      catalogCount: 0,
      catalogSyncedAt: null,
    });
    const serialized = JSON.stringify(log);
    expect(serialized).not.toContain(SECRET_KEY);
    expect(serialized).not.toContain("trace-value-123");
    expect(serialized).not.toContain("127.0.0.1:7890");
  });

  it("短 API Key（≤ 8 位）整体掩码为 ********", async () => {
    const channel = await seedChannel({ apiKey: "abc12345" });
    expect(channel.apiKeyMask).toBe("********");
    expect(channel.hasApiKey).toBe(true);
  });

  it.each<[string, Partial<AdminChannelCreateInput>]>([
    ["空名称", { name: "   " }],
    ["名称超长", { name: "a".repeat(65) }],
    ["baseUrl 非 http", { baseUrl: "ftp://x.example" }],
    ["baseUrl 非法", { baseUrl: "not a url" }],
    ["缺 apiKey", { apiKey: "" }],
    ["缺 apiKey 字段", { apiKey: undefined }],
    ["apiKey 超长", { apiKey: "k".repeat(4097) }],
    ["proxyUrl 非法", { proxyUrl: "socks5://127.0.0.1:1080" }],
    ["请求头禁用 host", { headers: [{ name: "Host", value: "evil" }] }],
    ["请求头禁用 content-length", { headers: [{ name: "content-length", value: "1" }] }],
    ["请求头名非法", { headers: [{ name: "Bad Name", value: "v" }] }],
    ["请求头值含 CRLF", { headers: [{ name: "X-A", value: "a\r\nb" }] }],
    [
      "请求头超过 32 项",
      { headers: Array.from({ length: 33 }, (_, i) => ({ name: `X-H${i}`, value: "v" })) },
    ],
  ])("新建渠道校验失败（%s）→ 422 且不落库不写审计", async (_label, overrides) => {
    await expectAdminError(
      createAdminChannel(CTX, { ...channelInput(), ...overrides }),
      422,
      "common.invalid_request",
    );
    expect(await prisma.channel.count()).toBe(0);
    expect(await audits()).toHaveLength(0);
  });

  it("编辑渠道：apiKey 留空保持原值，非空轮换；不改动目录缓存；审计记录前后摘要", async () => {
    const channel = await seedChannel();
    const syncedAt = new Date("2026-12-01T00:00:00.000Z");
    await prisma.channel.update({
      where: { id: channel.id },
      data: { catalog: JSON.stringify([{ key: "m1", capability: "image" }]), catalogSyncedAt: syncedAt },
    });
    await clearAudits();

    const kept = await updateAdminChannel(CTX, channel.id, {
      name: "Renamed",
      baseUrl: "https://new.example/v2",
      enabled: false,
      proxyUrl: "",
      headers: [],
    });
    expect(kept.channel.name).toBe("Renamed");
    expect(kept.channel.enabled).toBe(false);
    expect(kept.channel.hasApiKey).toBe(true);
    expect(kept.channel.apiKeyMask).toBe(SECRET_MASK);
    expect(kept.channel.catalog).toEqual([{ key: "m1", capability: "image" }]);
    expect(kept.channel.catalogSyncedAt).toBe(syncedAt.toISOString());
    expect((await prisma.channel.findUniqueOrThrow({ where: { id: channel.id } })).apiKey).toBe(SECRET_KEY);

    const rotatedKey = "sk-rotated-abcdefgh";
    const rotated = await updateAdminChannel(CTX, channel.id, {
      name: "Renamed",
      baseUrl: "https://new.example/v2",
      apiKey: `  ${rotatedKey}  `,
      enabled: true,
      proxyUrl: "http://127.0.0.1:7890",
      headers: [{ name: "X-A", value: "header-secret-value" }],
    });
    expect(rotated.channel.apiKeyMask).toBe(`sk-r${"*".repeat(rotatedKey.length - 8)}efgh`);
    expect((await prisma.channel.findUniqueOrThrow({ where: { id: channel.id } })).apiKey).toBe(rotatedKey);
    expect(rotated.channel.catalogSyncedAt).toBe(syncedAt.toISOString());
    expect(rotated.channel.catalog).toEqual([{ key: "m1", capability: "image" }]);

    const again = await updateAdminChannel(CTX, channel.id, {
      name: "Renamed",
      baseUrl: "https://new.example/v2",
      apiKey: "   ",
      enabled: true,
      proxyUrl: "",
      headers: [],
    });
    expect(again.channel.hasApiKey).toBe(true);
    expect((await prisma.channel.findUniqueOrThrow({ where: { id: channel.id } })).apiKey).toBe(rotatedKey);
    expect(again.channel.proxyUrl).toBe("");

    const logs = await audits();
    expect(logs.map((l) => l.action)).toEqual(["channel.update", "channel.update", "channel.update"]);
    expect(logs[0]!.before).toMatchObject({
      name: "API Mark",
      enabled: true,
      hasApiKey: true,
      catalogCount: 1,
      catalogSyncedAt: syncedAt.toISOString(),
    });
    expect(logs[0]!.after).toMatchObject({
      name: "Renamed",
      enabled: false,
      proxyUrlSet: false,
      headerNames: [],
      apiKeyMask: SECRET_MASK,
      catalogCount: 1,
      catalogSyncedAt: syncedAt.toISOString(),
    });
    expect(logs[1]!.before).toMatchObject({ name: "Renamed", hasApiKey: true, apiKeyMask: SECRET_MASK });
    expect(logs[1]!.after).toMatchObject({
      proxyUrlSet: true,
      headerNames: ["X-A"],
      hasApiKey: true,
      apiKeyMask: rotated.channel.apiKeyMask,
    });
    expect(logs[2]!.before).toMatchObject({ proxyUrlSet: true, apiKeyMask: rotated.channel.apiKeyMask });
    expect(logs[2]!.after).toMatchObject({ proxyUrlSet: false, apiKeyMask: rotated.channel.apiKeyMask });
    const serialized = JSON.stringify(logs);
    expect(serialized).not.toContain(SECRET_KEY);
    expect(serialized).not.toContain(rotatedKey);
    expect(serialized).not.toContain("header-secret-value");
    expect(serialized).not.toContain("127.0.0.1:7890");
  });

  it("保存渠道后清除该渠道及其下属渠道模型的冷却；保存失败不清除", async () => {
    const channel = await seedChannel();
    const imageModel = await addChannelModel(channel.id, "gpt-image-1", "image");
    const videoModel = await addChannelModel(channel.id, "sora-2", "video");
    mocks.clearCooldownsForChannel.mockClear();

    await updateAdminChannel(CTX, channel.id, {
      name: "Repaired",
      baseUrl: "https://repaired.example/v1",
      enabled: true,
      proxyUrl: "",
      headers: [],
    });
    expect(mocks.clearCooldownsForChannel).toHaveBeenCalledTimes(1);
    const [clearedChannelId, clearedModelIds] = mocks.clearCooldownsForChannel.mock.calls[0] as [
      string,
      string[],
    ];
    expect(clearedChannelId).toBe(channel.id);
    expect([...clearedModelIds].sort()).toEqual([imageModel.id, videoModel.id].sort());

    mocks.clearCooldownsForChannel.mockClear();
    await expectAdminError(
      updateAdminChannel(CTX, channel.id, {
        name: "A",
        baseUrl: "javascript:alert(1)",
        enabled: true,
        proxyUrl: "",
        headers: [],
      }),
      422,
      "common.invalid_request",
    );
    await expectAdminError(
      updateAdminChannel(CTX, "ch_missing", {
        name: "A",
        baseUrl: "https://a.example",
        enabled: true,
        proxyUrl: "",
        headers: [],
      }),
      404,
      "admin.channel_not_found",
    );
    mocks.auditFailAtCall = mocks.auditCallCount + 1;
    await expect(
      updateAdminChannel(CTX, channel.id, {
        name: "Repaired",
        baseUrl: "https://repaired.example/v1",
        enabled: true,
        proxyUrl: "",
        headers: [],
      }),
    ).rejects.toThrow("audit write failed");
    mocks.auditFailAtCall = null;
    expect(mocks.clearCooldownsForChannel).not.toHaveBeenCalled();
  });

  it("编辑渠道：不存在 404、非法字段 422 且不改动原记录", async () => {
    await expectAdminError(
      updateAdminChannel(CTX, "ch_missing", {
        name: "A",
        baseUrl: "https://a.example",
        enabled: true,
        proxyUrl: "",
        headers: [],
      }),
      404,
      "admin.channel_not_found",
    );
    const channel = await seedChannel();
    await clearAudits();
    await expectAdminError(
      updateAdminChannel(CTX, channel.id, {
        name: "A",
        baseUrl: "javascript:alert(1)",
        enabled: true,
        proxyUrl: "",
        headers: [],
      }),
      422,
      "common.invalid_request",
    );
    expect((await prisma.channel.findUniqueOrThrow({ where: { id: channel.id } })).name).toBe("API Mark");
    expect(await audits()).toHaveLength(0);
  });

  it("删除渠道：不存在 404；未引用时级联删除渠道模型并写审计（after=null）", async () => {
    await expectAdminError(deleteAdminChannel(CTX, "ch_missing"), 404, "admin.channel_not_found");
    const channel = await seedChannel();
    await addChannelModel(channel.id, "gpt-image-1", "image");
    await addChannelModel(channel.id, "sora-2", "video");
    await clearAudits();

    const result = await deleteAdminChannel(CTX, channel.id);
    expect(result).toEqual({ id: channel.id });
    expect(await prisma.channel.count()).toBe(0);
    expect(await prisma.channelModel.count()).toBe(0);

    const logs = await audits();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      action: "channel.delete",
      targetType: "channel",
      targetId: channel.id,
      after: null,
    });
    expect(logs[0]!.before).toMatchObject({
      name: "API Mark",
      hasApiKey: true,
      apiKeyMask: SECRET_MASK,
      headerNames: [],
      catalogCount: 0,
      catalogSyncedAt: null,
    });
    expect(JSON.stringify(logs)).not.toContain(SECRET_KEY);
  });

  it("删除渠道：所属渠道模型被线路引用 → 409 且不删除、不写审计", async () => {
    const { channel } = await seedBoundGraph();
    await expectAdminError(deleteAdminChannel(CTX, channel.id), 409, "admin.channel_in_use");
    expect(await prisma.channel.count()).toBe(1);
    expect(await prisma.channelModel.count()).toBe(1);
    expect(await audits()).toHaveLength(0);
  });
});

// ── 目录刷新 ──

describe.skipIf(!databaseTestsEnabled)("上游目录刷新（真实 PostgreSQL 库）", () => {
  it("接受顶层数组：去重保序、跳过非法项、启发式能力并持久化（不写审计）", async () => {
    const channel = await seedChannel();
    await clearAudits();
    mocks.fetchWithTimeout.mockResolvedValueOnce(
      jsonResponse([
        { id: "gpt-image-1" },
        { id: "  sora-2  " },
        { id: "gpt-image-1" },
        { id: 5 },
        { name: "no-id" },
        { id: "   " },
        null,
        { id: "deepseek-chat" },
        "x",
        { id: "sora-2" },
      ]),
    );

    const result = await refreshAdminChannelCatalog(channel.id);

    expect(result.catalog).toEqual([
      { key: "gpt-image-1", capability: "image" },
      { key: "sora-2", capability: "video" },
      { key: "deepseek-chat", capability: "text" },
    ]);
    expect(Number.isNaN(Date.parse(result.catalogSyncedAt))).toBe(false);
    expect(mocks.resolveAndValidate).toHaveBeenCalledWith("api.mark.example");
    expect(mocks.fetchWithTimeout).toHaveBeenCalledTimes(1);
    const [url, init] = mocks.fetchWithTimeout.mock.calls[0]!;
    expect(url).toBe("https://api.mark.example/v1/models");
    expect(init.method).toBe("GET");
    expect(init.scene).toBe("api");
    expect(init.headers).toEqual({
      Accept: "application/json",
      Authorization: `Bearer ${SECRET_KEY}`,
    });
    expect(init).not.toHaveProperty("dispatcher");

    const row = await prisma.channel.findUniqueOrThrow({ where: { id: channel.id } });
    expect(JSON.parse(row.catalog)).toEqual(result.catalog);
    expect(row.catalogSyncedAt?.toISOString()).toBe(result.catalogSyncedAt);
    expect(await audits()).toHaveLength(0);
  });

  it("接受 { data } 响应；渠道自定义头在默认头之后应用（大小写不敏感覆盖）；去除 Base URL 末尾斜杠", async () => {
    const channel = await seedChannel({
      baseUrl: "https://api.other.example",
      headers: [
        { name: "authorization", value: "Token custom-token" },
        { name: "accept", value: "application/vnd.custom+json" },
        { name: "X-Custom", value: "trace-1" },
      ],
    });
    mocks.fetchWithTimeout.mockResolvedValueOnce(jsonResponse({ data: [{ id: "flux-pro" }] }));

    const result = await refreshAdminChannelCatalog(channel.id);

    expect(result.catalog).toEqual([{ key: "flux-pro", capability: "image" }]);
    const [url, init] = mocks.fetchWithTimeout.mock.calls[0]!;
    expect(url).toBe("https://api.other.example/models");
    expect(init.headers).toEqual({
      accept: "application/vnd.custom+json",
      authorization: "Token custom-token",
      "X-Custom": "trace-1",
    });
  });

  it("能力优先取上游 model_type，缺失或无效时回落名称启发式", async () => {
    const channel = await seedChannel();
    mocks.fetchWithTimeout.mockResolvedValueOnce(
      jsonResponse({
        data: [
          { id: "Mystery-1", model_type: " Image " },
          { id: "gpt-image-1", model_type: "VIDEO" },
          { id: "mystery-2", model_type: "text" },
          { id: "Nano Banana 3 1k" },
          { id: "intro-video-01" },
          { id: "audio-only", model_type: "audio" },
          { id: "numeric-type", model_type: 5 },
        ],
      }),
    );

    const result = await refreshAdminChannelCatalog(channel.id);

    expect(result.catalog).toEqual([
      { key: "Mystery-1", capability: "image" },
      { key: "gpt-image-1", capability: "video" },
      { key: "mystery-2", capability: "text" },
      { key: "Nano Banana 3 1k", capability: "image" },
      { key: "intro-video-01", capability: "video" },
      { key: "audio-only", capability: "text" },
      { key: "numeric-type", capability: "text" },
    ]);
  });

  it("超过 2000 条按上游顺序截断并保存 2000 条", async () => {
    const channel = await seedChannel();
    mocks.fetchWithTimeout.mockResolvedValueOnce(
      jsonResponse(Array.from({ length: CHANNEL_CATALOG_MAX_ENTRIES + 5 }, (_, i) => ({ id: `model-${i}` }))),
    );

    const result = await refreshAdminChannelCatalog(channel.id);

    expect(result.catalog).toHaveLength(CHANNEL_CATALOG_MAX_ENTRIES);
    expect(result.catalog[0]).toEqual({ key: "model-0", capability: "text" });
    expect(result.catalog[CHANNEL_CATALOG_MAX_ENTRIES - 1]).toEqual({
      key: `model-${CHANNEL_CATALOG_MAX_ENTRIES - 1}`,
      capability: "text",
    });
    const row = await prisma.channel.findUniqueOrThrow({ where: { id: channel.id } });
    expect(JSON.parse(row.catalog)).toHaveLength(CHANNEL_CATALOG_MAX_ENTRIES);
  });

  it("失败统一 502，保留旧缓存与 catalogSyncedAt；日志不含凭据、代理地址与上游正文/错误信息", async () => {
    const channel = await seedChannel({ proxyUrl: PROXY_SECRET });
    const oldSynced = new Date("2026-11-01T00:00:00.000Z");
    const oldCatalog = [{ key: "old-model", capability: "text" }];
    await prisma.channel.update({
      where: { id: channel.id },
      data: { catalog: JSON.stringify(oldCatalog), catalogSyncedAt: oldSynced },
    });
    await clearAudits();

    const scenarios: Array<[string, () => void]> = [
      [
        "非 2xx（401，上游正文含敏感标记）",
        () => {
          mocks.fetchWithTimeout.mockResolvedValueOnce(
            new Response("UPSTREAM_BODY_MARKER unauthorized", { status: 401 }),
          );
        },
      ],
      [
        "非 JSON",
        () => {
          mocks.fetchWithTimeout.mockResolvedValueOnce(new Response("not json BODY_MARKER", { status: 200 }));
        },
      ],
      [
        "结构非法（对象缺 data）",
        () => {
          mocks.fetchWithTimeout.mockResolvedValueOnce(jsonResponse({ items: [] }));
        },
      ],
      [
        "结构非法（data 非数组）",
        () => {
          mocks.fetchWithTimeout.mockResolvedValueOnce(jsonResponse({ data: "nope" }));
        },
      ],
      [
        "结构非法（顶层 JSON 字符串）",
        () => {
          mocks.fetchWithTimeout.mockResolvedValueOnce(jsonResponse("hello"));
        },
      ],
      [
        "响应体超过 2 MiB",
        () => {
          mocks.fetchWithTimeout.mockResolvedValueOnce(
            new Response(`["${"a".repeat(2 * 1024 * 1024)}"]`, { status: 200 }),
          );
        },
      ],
      [
        "网络失败 / 超时（错误信息含敏感标记）",
        () => {
          mocks.fetchWithTimeout.mockRejectedValueOnce(
            Object.assign(new Error("boom SECRET_ERROR_MARKER"), { name: "TimeoutError" }),
          );
        },
      ],
      [
        "SSRF 拒绝",
        () => {
          mocks.resolveAndValidate.mockRejectedValueOnce(new Error("blocked SECRET_ERROR_MARKER"));
        },
      ],
    ];

    for (const [label, arrange] of scenarios) {
      warnSpy.mockClear();
      arrange();
      const err = await expectAdminError(refreshAdminChannelCatalog(channel.id), 502, "admin.channel_catalog_failed");
      expect(err.ctx, label).toBeUndefined();

      const row = await prisma.channel.findUniqueOrThrow({ where: { id: channel.id } });
      expect(JSON.parse(row.catalog), label).toEqual(oldCatalog);
      expect(row.catalogSyncedAt?.toISOString(), label).toBe(oldSynced.toISOString());

      expect(warnSpy.mock.calls.length, label).toBeGreaterThanOrEqual(1);
      const logged = JSON.stringify(warnSpy.mock.calls);
      expect(logged, label).not.toContain(SECRET_KEY);
      expect(logged, label).not.toContain("SECRET_ERROR_MARKER");
      expect(logged, label).not.toContain("UPSTREAM_BODY_MARKER");
      expect(logged, label).not.toContain("BODY_MARKER");
      expect(logged, label).not.toContain("127.0.0.1:7890");
      expect(logged, label).not.toContain("user:pass");
    }
    expect(await audits()).toHaveLength(0);
  });

  it("配置代理 URL 时以 ProxyAgent 作为 dispatcher 并在请求结束后关闭", async () => {
    const closeSpy = vi.spyOn(ProxyAgent.prototype, "close").mockResolvedValue(undefined as never);
    try {
      const channel = await seedChannel({ proxyUrl: PROXY_SECRET });
      mocks.fetchWithTimeout.mockResolvedValueOnce(jsonResponse([{ id: "m" }]));

      await refreshAdminChannelCatalog(channel.id);

      const [, init] = mocks.fetchWithTimeout.mock.calls[0]!;
      expect(init.dispatcher).toBeInstanceOf(ProxyAgent);
      expect(closeSpy).toHaveBeenCalledTimes(1);
    } finally {
      closeSpy.mockRestore();
    }
  });

  it("渠道不存在 → 404，不发起网络请求", async () => {
    await expectAdminError(refreshAdminChannelCatalog("ch_missing"), 404, "admin.channel_not_found");
    expect(mocks.resolveAndValidate).not.toHaveBeenCalled();
    expect(mocks.fetchWithTimeout).not.toHaveBeenCalled();
  });
});

// ── 渠道模型：批量应用 ──

describe.skipIf(!databaseTestsEnabled)("渠道模型批量应用（真实 PostgreSQL 库）", () => {
  it("加入：套用默认 schema、各能力默认协议模板与默认视频模式，逐个写审计（before=null）", async () => {
    const channel = await seedChannel();
    await clearAudits();

    const result = await applyAdminChannelCatalogSelection(CTX, channel.id, {
      add: [
        { key: "  gpt-image-1  ", capability: "image" },
        { key: "seedance-1", capability: "video" },
        { key: "deepseek-chat", capability: "text" },
      ],
      remove: [],
    });

    expect(result.removedIds).toEqual([]);
    expect(result.added).toHaveLength(3);
    const byCapability = new Map(result.added.map((m) => [m.capability, m]));

    const image = byCapability.get("image")!;
    expect(image.id).toMatch(/^cm_[A-Za-z0-9_-]{16}$/);
    expect(image.channelId).toBe(channel.id);
    expect(image.upstreamModelKey).toBe("gpt-image-1");
    expect(image.protocol).toBe("openai-image");
    expect(image.enabled).toBe(true);
    expect(image.paramSchema).toEqual(defaultChannelSchema("image", "gpt-image-1"));
    expect(image.executionConfig).toEqual(buildExecutionTemplate("openai-image", "image", "gpt-image-1"));
    expect(image.videoModes).toBeNull();

    const video = byCapability.get("video")!;
    expect(video.protocol).toBe("openai-video");
    expect(video.videoModes).toEqual(defaultVideoModes());
    expect(video.executionConfig).toEqual(buildExecutionTemplate("openai-video", "video", "seedance-1"));
    expect(video.paramSchema).toEqual(defaultChannelSchema("video", "seedance-1"));

    const text = byCapability.get("text")!;
    expect(text.protocol).toBe("openai-chat");
    expect(text.videoModes).toBeNull();
    expect(text.textCapabilities).toEqual(defaultTextCapabilities());
    expect(text.executionConfig).toEqual(buildExecutionTemplate("openai-chat", "text", "deepseek-chat"));

    const snapshot = await getAdminChannelsSnapshot();
    expect(snapshot.channelModels).toHaveLength(3);
    const persistedImage = snapshot.channelModels.find((m) => m.id === image.id)!;
    expect(persistedImage.executionConfig).toEqual(image.executionConfig);
    expect(persistedImage.paramSchema).toEqual(image.paramSchema);
    const persistedVideo = snapshot.channelModels.find((m) => m.id === video.id)!;
    expect(persistedVideo.videoModes).toEqual(defaultVideoModes());

    const logs = await audits();
    expect(logs).toHaveLength(3);
    for (const log of logs) {
      expect(log).toMatchObject({
        operatorId: "01900000-0000-7000-8000-000000000007",
        action: "channel_model.create",
        targetType: "channel_model",
        before: null,
        ip: CTX.ip,
      });
      const added = result.added.find((m) => m.id === log.targetId)!;
      expect(added).toBeTruthy();
      expect(log.after).toEqual(channelModelAudit(added));
      expect(log.after).not.toHaveProperty("channelId");
    }
  });

  it("同渠道已存在相同上游模型 ID（区分大小写）跳过；新模型使用各能力默认协议", async () => {
    const channel = await seedChannel();
    await applyAdminChannelCatalogSelection(CTX, channel.id, {
      add: [{ key: "gpt-image-1", capability: "image" }],
      remove: [],
    });
    await clearAudits();

    const result = await applyAdminChannelCatalogSelection(CTX, channel.id, {
      add: [
        { key: "gpt-image-1", capability: "image" },
        { key: "GPT-Image-1", capability: "image" },
        { key: "chat-x", capability: "text" },
      ],
      remove: [],
    });

    expect(result.added.map((m) => [m.upstreamModelKey, m.protocol])).toEqual([
      ["GPT-Image-1", "openai-image"],
      ["chat-x", "openai-chat"],
    ]);
    expect((await audits()).map((l) => l.action)).toEqual(["channel_model.create", "channel_model.create"]);
  });

  it.each<[string, unknown]>([
    ["key 为空", { add: [{ key: "  ", capability: "image" }], remove: [] }],
    ["key 超长", { add: [{ key: "k".repeat(129), capability: "image" }], remove: [] }],
    ["capability 非法", { add: [{ key: "k", capability: "audio" }], remove: [] }],
    ["remove 空串", { add: [], remove: ["  "] }],
    ["remove 超长", { add: [], remove: ["c".repeat(65)] }],
  ])("参数非法（%s）→ 422 且不落库", async (_label, input) => {
    const channel = await seedChannel();
    await clearAudits();
    await expectAdminError(
      applyAdminChannelCatalogSelection(CTX, channel.id, input as never),
      422,
      "common.invalid_request",
    );
    expect(await prisma.channelModel.count()).toBe(0);
    expect(await audits()).toHaveLength(0);
  });

  it("同批次先移出后加入：返回 removedIds / added 并各写审计", async () => {
    const channel = await seedChannel();
    const keep = await addChannelModel(channel.id, "model-a", "image");
    const drop = await addChannelModel(channel.id, "model-b", "image");
    await clearAudits();

    const result = await applyAdminChannelCatalogSelection(CTX, channel.id, {
      add: [{ key: "model-b", capability: "image" }],
      remove: [drop.id],
    });

    expect(result.removedIds).toEqual([drop.id]);
    expect(result.added).toHaveLength(1);
    expect(result.added[0]!.upstreamModelKey).toBe("model-b");
    expect(result.added[0]!.id).not.toBe(drop.id);

    const remaining = await prisma.channelModel.findMany({ where: { channelId: channel.id } });
    expect(remaining.map((r) => r.id).sort()).toEqual([keep.id, result.added[0]!.id].sort());

    const logs = await audits();
    expect(logs.map((l) => [l.action, l.targetId, l.before === null, l.after === null])).toEqual([
      ["channel_model.delete", drop.id, false, true],
      ["channel_model.create", result.added[0]!.id, true, false],
    ]);
    expect(logs[0]!.before).toEqual(channelModelAudit(drop));
  });

  it("移出不存在的渠道模型 → 404，整批回滚（先前删除与审计一并撤销）", async () => {
    const channel = await seedChannel();
    const keep = await addChannelModel(channel.id, "model-a", "image");
    await clearAudits();

    await expectAdminError(
      applyAdminChannelCatalogSelection(CTX, channel.id, {
        add: [{ key: "model-new", capability: "image" }],
        remove: [keep.id, "cm_missing"],
      }),
      404,
      "admin.channel_model_not_found",
    );

    const rows = await prisma.channelModel.findMany({ where: { channelId: channel.id } });
    expect(rows.map((r) => r.id)).toEqual([keep.id]);
    expect(await audits()).toHaveLength(0);
  });

  it("移出被线路引用的渠道模型 → 409，整批回滚", async () => {
    const { channel, channelModel } = await seedBoundGraph();
    const free = await addChannelModel(channel.id, "free-model", "image");
    await clearAudits();

    await expectAdminError(
      applyAdminChannelCatalogSelection(CTX, channel.id, {
        add: [{ key: "new-model", capability: "image" }],
        remove: [free.id, channelModel.id],
      }),
      409,
      "admin.channel_model_in_use",
    );

    const rows = await prisma.channelModel.findMany({ where: { channelId: channel.id } });
    expect(rows.map((r) => r.id).sort()).toEqual([channelModel.id, free.id].sort());
    expect(await audits()).toHaveLength(0);
  });

  it("渠道不存在 → 404", async () => {
    await expectAdminError(
      applyAdminChannelCatalogSelection(CTX, "ch_missing", {
        add: [{ key: "k", capability: "image" }],
        remove: [],
      }),
      404,
      "admin.channel_not_found",
    );
    expect(await prisma.channelModel.count()).toBe(0);
  });
});

// ── 渠道模型：保存 / 删除 ──

describe.skipIf(!databaseTestsEnabled)("渠道模型保存与删除（真实 PostgreSQL 库）", () => {
  it("保存：文本模型 textCapabilities 校验、落库与审计；非文本拒绝对象", async () => {
    const channel = await seedChannel();
    const textCm = await addChannelModel(channel.id, "deepseek-chat", "text");
    const imageCm = await addChannelModel(channel.id, "flux-pro", "image");
    await clearAudits();

    const caps = defaultTextCapabilities();
    caps.input.images = { maxImages: 4, maxImageBytes: 5 * 1024 * 1024 };
    const { channelModel } = await updateAdminChannelModel(
      CTX,
      textCm.id,
      savePayload(textCm, { textCapabilities: caps }),
    );
    expect(channelModel.textCapabilities).toEqual(caps);
    const row = await prisma.channelModel.findUniqueOrThrow({ where: { id: textCm.id } });
    expect(JSON.parse(row.textCapabilities!)).toEqual(caps);
    const logs = await audits();
    expect(logs).toHaveLength(1);
    expect(logs[0]!.after).toMatchObject({ textCapabilities: caps });

    for (const invalid of [
      undefined,
      { ...defaultTextCapabilities(), input: { ...defaultTextCapabilities().input, images: { maxImages: 0, maxImageBytes: 1 } } },
      { ...defaultTextCapabilities(), input: { ...defaultTextCapabilities().input, images: { maxImages: 17, maxImageBytes: 1024 } } },
    ]) {
      await expectAdminError(
        updateAdminChannelModel(CTX, textCm.id, savePayload(textCm, { textCapabilities: invalid })),
        422,
        "common.invalid_request",
      );
    }
    await expectAdminError(
      updateAdminChannelModel(CTX, imageCm.id, savePayload(imageCm, { textCapabilities: caps })),
      422,
      "common.invalid_request",
    );
    expect(await audits()).toHaveLength(1);
  });

  it("保存渠道模型后清除该渠道模型冷却；保存失败不清除", async () => {
    const channel = await seedChannel();
    const cm = await addChannelModel(channel.id, "deepseek-chat", "text");
    mocks.clearCooldownForChannelModel.mockClear();

    await updateAdminChannelModel(CTX, cm.id, savePayload(cm, { enabled: false }));
    expect(mocks.clearCooldownForChannelModel).toHaveBeenCalledTimes(1);
    expect(mocks.clearCooldownForChannelModel).toHaveBeenCalledWith(cm.id);

    mocks.clearCooldownForChannelModel.mockClear();
    await expectAdminError(
      updateAdminChannelModel(CTX, cm.id, savePayload(cm, { protocol: "unknown-protocol" })),
      422,
      "common.invalid_request",
    );
    await expectAdminError(
      updateAdminChannelModel(CTX, "cm_missing", savePayload(cm)),
      404,
      "admin.channel_model_not_found",
    );
    mocks.auditFailAtCall = mocks.auditCallCount + 1;
    await expect(updateAdminChannelModel(CTX, cm.id, savePayload(cm))).rejects.toThrow(
      "audit write failed",
    );
    mocks.auditFailAtCall = null;
    expect(mocks.clearCooldownForChannelModel).not.toHaveBeenCalled();
  });

  it("整对象替换：归一化 paramSchema / executionConfig、非 video 存 NULL、审计前后完整配置", async () => {
    const channel = await seedChannel();
    const cm = await addChannelModel(channel.id, "gpt-image-1", "image");
    await clearAudits();

    const paramSchema = {
      version: 1,
      fields: [
        { key: "ratio", label: "", type: "select", options: ["16:9", "9:16"], default: "16:9", extra: "drop" },
        { key: "resolution", label: "清晰度", type: "select", options: ["1k", "2k"], default: "1k" },
        { key: "refImages", label: "参考图", type: "refImages" },
      ],
    };
    const executionConfig = {
      version: 1,
      endpoints: { "image.generations": "  /images/generations  ", "image.edits": "" },
      mappings: [
        {
          source: "ratio",
          target: " size ",
          kind: "single",
          sizeMode: "pixels",
          sizeTable: { "1k": { "16:9": { width: 1536, height: 864 }, "9:16": { width: 864, height: 1536 } } },
          unknownKey: "drop",
        },
        { source: "resolution", target: "", kind: "single" },
        { source: "quality", target: " quality ", kind: "single", valueMap: { high: "hd", low: "sd" }, omitFalse: true },
        {
          source: "n",
          target: "n",
          kind: "single",
          sizeMode: "pixels",
          sizeTable: { "1k": { "1:1": { width: 1, height: 1 } } },
          pair: ["x", "y"],
        },
        { source: "refImages", target: " image ", kind: "array", valueMap: { "1": "one" } },
      ],
      constants: { seed: 42, nested: { a: [1, 2] } },
      refDelivery: { image: "url", video: "base64", audio: "bogus" },
    };

    const { channelModel } = await updateAdminChannelModel(CTX, cm.id, {
      upstreamModelKey: "  gpt-image-1-v2  ",
      capability: "image",
      protocol: "openai-image",
      enabled: false,
      paramSchema,
      videoModes: null,
      executionConfig,
    });

    expect(channelModel.upstreamModelKey).toBe("gpt-image-1-v2");
    expect(channelModel.enabled).toBe(false);
    expect(channelModel.videoModes).toBeNull();
    expect(channelModel.paramSchema).toEqual({
      version: 1,
      fields: [
        { key: "resolution", label: "清晰度", type: "select", options: ["1k", "2k"], default: "1k" },
        { key: "ratio", label: "ratio", type: "select", options: ["16:9", "9:16"], default: "16:9" },
        { key: "refImages", label: "参考图", type: "refImages" },
      ],
      fieldOrder: ["ratio", "resolution", "refImages"],
    });
    expect(channelModel.executionConfig).toEqual({
      version: 1,
      endpoints: { "image.generations": "/images/generations", "image.edits": "" },
      mappings: [
        {
          source: "ratio",
          target: "size",
          kind: "single",
          sizeMode: "pixels",
          sizeTable: { "1k": { "16:9": { width: 1536, height: 864 }, "9:16": { width: 864, height: 1536 } } },
        },
        { source: "resolution", target: "", kind: "single" },
        { source: "quality", target: "quality", kind: "single", valueMap: { high: "hd", low: "sd" }, omitFalse: true },
        { source: "n", target: "n", kind: "single" },
        { source: "refImages", target: "image", kind: "array", valueMap: { "1": "one" } },
      ],
      constants: { seed: 42, nested: { a: [1, 2] } },
      refDelivery: { image: "url", video: "base64", audio: "inherit" },
    });

    const row = await prisma.channelModel.findUniqueOrThrow({ where: { id: cm.id } });
    expect(row.videoModes).toBeNull();
    expect(JSON.parse(row.executionConfig)).toEqual(channelModel.executionConfig);
    expect(JSON.parse(row.paramSchema)).toEqual(channelModel.paramSchema);

    const logs = await audits();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      action: "channel_model.update",
      targetType: "channel_model",
      targetId: cm.id,
      operatorId: "01900000-0000-7000-8000-000000000007",
      ip: CTX.ip,
    });
    expect(logs[0]!.before).toEqual(channelModelAudit(cm));
    expect(logs[0]!.after).toEqual(channelModelAudit(channelModel));
  });

  it("保存：paramSchema 归一化仅保留字段类型适用属性；类型不一致或 unit 非字符串 → 422 不落库", async () => {
    const channel = await seedChannel();
    const cm = await addChannelModel(channel.id, "sora-2", "video");
    await clearAudits();

    const { channelModel } = await updateAdminChannelModel(
      CTX,
      cm.id,
      savePayload(cm, {
        paramSchema: {
          version: 1,
          fields: [
            {
              key: "seconds",
              label: "时长",
              type: "slider",
              min: 4,
              max: 30,
              step: 1,
              default: 5,
              unit: "秒",
              options: 5,
            },
            {
              key: "generateAudio",
              label: "生成音频",
              type: "switch",
              default: false,
              options: 5,
              min: "bad",
              unit: { bad: true },
            },
          ],
        },
      }),
    );
    expect(channelModel.paramSchema).toEqual({
      version: 1,
      fields: [
        { key: "seconds", label: "时长", type: "slider", min: 4, max: 30, step: 1, default: 5, unit: "秒" },
        { key: "generateAudio", label: "生成音频", type: "switch", default: false },
      ],
      fieldOrder: ["seconds", "generateAudio"],
    });
    expect(await audits()).toHaveLength(1);
    await clearAudits();

    // 字段 type 与规范字段声明不一致
    await expectAdminError(
      updateAdminChannelModel(
        CTX,
        cm.id,
        savePayload(cm, {
          paramSchema: {
            version: 1,
            fields: [{ key: "generateAudio", label: "生成音频", type: "select", options: ["a"], default: "a" }],
          },
        }),
      ),
      422,
      "common.invalid_request",
    );
    // 非字符串 unit
    await expectAdminError(
      updateAdminChannelModel(
        CTX,
        cm.id,
        savePayload(cm, {
          paramSchema: {
            version: 1,
            fields: [{ key: "seconds", label: "时长", type: "slider", min: 4, max: 30, step: 1, default: 5, unit: 7 }],
          },
        }),
      ),
      422,
      "common.invalid_request",
    );
    const row = await prisma.channelModel.findUniqueOrThrow({ where: { id: cm.id } });
    expect(JSON.parse(row.paramSchema)).toEqual(channelModel.paramSchema);
    expect(await audits()).toHaveLength(0);
  });

  it("保存：select / segmented 默认值与选项按 sameOption 跨类型匹配时规范为选项的实际值", async () => {
    const channel = await seedChannel();
    const cm = await addChannelModel(channel.id, "flux-pro", "image");
    await clearAudits();

    const { channelModel } = await updateAdminChannelModel(
      CTX,
      cm.id,
      savePayload(cm, {
        paramSchema: {
          version: 1,
          fields: [{ key: "n", label: "数量", type: "segmented", options: ["1", "2"], default: 1 }],
        },
      }),
    );
    expect(channelModel.paramSchema).toEqual({
      version: 1,
      fields: [{ key: "n", label: "数量", type: "segmented", options: ["1", "2"], default: "1" }],
      fieldOrder: ["n"],
    });
  });

  it("视频渠道模型：videoModes 规范化存储（内置顺序、丢弃未知、limits 仅保留可配置模式）", async () => {
    const channel = await seedChannel();
    const cm = await addChannelModel(channel.id, "sora-2", "video");
    await clearAudits();

    const { channelModel } = await updateAdminChannelModel(
      CTX,
      cm.id,
      savePayload(cm, {
        videoModes: {
          supported: ["omni_reference", "text_to_video", "text_to_video", "unknown_mode"],
          default: "text_to_video",
          limits: {
            omni_reference: { maxImages: 12 },
            text_to_video: { maxImages: 3 },
            unknown_mode: { maxImages: 2 },
          },
        },
      }),
    );

    expect(channelModel.videoModes).toEqual({
      supported: ["text_to_video", "omni_reference"],
      default: "text_to_video",
      limits: { omni_reference: { maxImages: 12 } },
    });
    const row = await prisma.channelModel.findUniqueOrThrow({ where: { id: cm.id } });
    expect(JSON.parse(row.videoModes!)).toEqual(channelModel.videoModes);
    expect((await audits()).map((l) => l.action)).toEqual(["channel_model.update"]);
  });

  it("content[] 素材布局协议（ark-video）：素材源必须为 content[]，target 去空白保留 content[]", async () => {
    const channel = await seedChannel();
    const base = await addChannelModel(channel.id, "doubao-seedance-1", "video");
    const { channelModel: cm } = await updateAdminChannelModel(
      CTX,
      base.id,
      savePayload(base, {
        protocol: "ark-video",
        executionConfig: buildExecutionTemplate("ark-video", "video", "doubao-seedance-1"),
      }),
    );
    expect(cm.protocol).toBe("ark-video");
    expect(
      cm.executionConfig.mappings.filter((m) => m.source.startsWith("ref")).every((m) => m.kind === "content[]"),
    ).toBe(true);
    await clearAudits();

    const bad = savePayload(cm, {
      executionConfig: {
        ...cm.executionConfig,
        mappings: cm.executionConfig.mappings.map((m) => (m.source === "refImages" ? { ...m, kind: "array" } : m)),
      },
    });
    await expectAdminError(updateAdminChannelModel(CTX, cm.id, bad), 422, "common.invalid_request");

    const good = savePayload(cm, {
      executionConfig: {
        ...cm.executionConfig,
        mappings: cm.executionConfig.mappings.map((m) => (m.source === "refImages" ? { ...m, target: " image_url " } : m)),
      },
    });
    const saved = await updateAdminChannelModel(CTX, cm.id, good);
    expect(saved.channelModel.executionConfig.mappings.find((m) => m.source === "refImages")).toEqual({
      source: "refImages",
      target: "image_url",
      kind: "content[]",
    });
  });

  it("byVideoMode 分支归一：缺省 kind=array、trim target/pair、非 pair 分支移除 pair", async () => {
    const channel = await seedChannel();
    const cm = await addChannelModel(channel.id, "sora-2", "video");
    await clearAudits();

    const mappings = cm.executionConfig.mappings.map((m) =>
      m.source === "refImages"
        ? {
            source: "refImages",
            target: "",
            kind: "byVideoMode",
            byVideoMode: {
              image_to_video: { target: "  first_frame_image  ", kind: "slot:first" },
              first_last_frame: { target: "", kind: "pair", pair: [" first ", " last "] },
              omni_reference: { target: " image_urls ", pair: ["ignored", "pair"] },
            },
          }
        : m,
    );

    const { channelModel } = await updateAdminChannelModel(
      CTX,
      cm.id,
      savePayload(cm, { executionConfig: { ...cm.executionConfig, mappings } }),
    );

    expect(channelModel.executionConfig.mappings.find((m) => m.source === "refImages")).toEqual({
      source: "refImages",
      target: "",
      kind: "byVideoMode",
      byVideoMode: {
        image_to_video: { target: "first_frame_image", kind: "slot:first" },
        first_last_frame: { target: "", kind: "pair", pair: ["first", "last"] },
        omni_reference: { target: "image_urls", kind: "array" },
      },
    });
  });

  it("保存校验失败统一 422 且不落库不写审计", async () => {
    const channel = await seedChannel();
    // 非 gpt-image 的 openai-image 模板为 ratio 模式，基线本身可通过校验，各用例失败原因互不掩盖
    const cm = await addChannelModel(channel.id, "flux-pro", "image");
    const videoCm = await addChannelModel(channel.id, "sora-2", "video");
    await clearAudits();
    const dbBefore = await prisma.channelModel.findMany({ orderBy: { id: "asc" } });

    const quality = cm.executionConfig.mappings.find((m) => m.source === "quality")!;
    const ratioPixels = (patch: Record<string, unknown>) => ({
      ...cm.executionConfig,
      mappings: cm.executionConfig.mappings.map((m) =>
        m.source === "ratio"
          ? {
              ...m,
              sizeMode: "pixels",
              sizeTable: { "1k": { "1:1": { width: 1024, height: 1024 } } },
              ...patch,
            }
          : m,
      ),
    });

    const cases: Array<[string, string, AdminChannelModelSaveInput]> = [
      ["空 upstreamModelKey", cm.id, savePayload(cm, { upstreamModelKey: "  " })],
      ["upstreamModelKey 超长", cm.id, savePayload(cm, { upstreamModelKey: "k".repeat(129) })],
      ["未知协议", cm.id, savePayload(cm, { protocol: "nope" })],
      ["协议能力不匹配", cm.id, savePayload(cm, { protocol: "openai-video" })],
      ["paramSchema 版本错误", cm.id, savePayload(cm, { paramSchema: { version: 2, fields: [] } })],
      [
        "paramSchema 非规范字段",
        cm.id,
        savePayload(cm, {
          paramSchema: { version: 1, fields: [{ key: "bogus", label: "x", type: "select", options: ["a"], default: "a" }] },
        }),
      ],
      [
        "paramSchema 字段重复",
        cm.id,
        savePayload(cm, { paramSchema: { version: 1, fields: [cm.paramSchema.fields[0]!, cm.paramSchema.fields[0]!] } }),
      ],
      [
        "select 选项为空",
        cm.id,
        savePayload(cm, {
          paramSchema: { version: 1, fields: [{ key: "ratio", label: "比例", type: "select", options: [], default: "1:1" }] },
        }),
      ],
      [
        "select 默认值不在选项内",
        cm.id,
        savePayload(cm, {
          paramSchema: { version: 1, fields: [{ key: "ratio", label: "比例", type: "select", options: ["1:1"], default: "2:1" }] },
        }),
      ],
      [
        "slider 取值越界",
        videoCm.id,
        savePayload(videoCm, {
          paramSchema: {
            ...videoCm.paramSchema,
            fields: videoCm.paramSchema.fields.map((field) =>
              field.key === "seconds" ? { ...field, default: 999 } : field,
            ),
          },
        }),
      ],
      ["non-video 带 videoModes", cm.id, savePayload(cm, { videoModes: defaultVideoModes() })],
      ["video 缺 videoModes", videoCm.id, savePayload(videoCm, { videoModes: undefined })],
      [
        "video 默认模式不在 supported",
        videoCm.id,
        savePayload(videoCm, {
          videoModes: { supported: ["text_to_video"], default: "image_to_video", limits: {} },
        }),
      ],
      [
        "video 可配置上限越界",
        videoCm.id,
        savePayload(videoCm, {
          videoModes: {
            supported: ["omni_reference"],
            default: "omni_reference",
            limits: { omni_reference: { maxImages: 31 } },
          },
        }),
      ],
      [
        "未知端点键",
        cm.id,
        savePayload(cm, {
          executionConfig: { ...cm.executionConfig, endpoints: { ...cm.executionConfig.endpoints, "bogus.endpoint": "/x" } },
        }),
      ],
      [
        "端点值非法",
        cm.id,
        savePayload(cm, {
          executionConfig: {
            ...cm.executionConfig,
            endpoints: { ...cm.executionConfig.endpoints, "image.generations": "ftp://x" },
          },
        }),
      ],
      [
        "端点值超长",
        cm.id,
        savePayload(cm, {
          executionConfig: {
            ...cm.executionConfig,
            endpoints: { ...cm.executionConfig.endpoints, "image.generations": `/${"a".repeat(512)}` },
          },
        }),
      ],
      [
        "constants 非对象",
        cm.id,
        savePayload(cm, { executionConfig: { ...cm.executionConfig, constants: [] } }),
      ],
      [
        "executionConfig 版本错误",
        cm.id,
        savePayload(cm, { executionConfig: { ...cm.executionConfig, version: 2 } }),
      ],
      [
        "mapping source 不属于能力",
        cm.id,
        savePayload(cm, {
          executionConfig: {
            ...cm.executionConfig,
            mappings: [...cm.executionConfig.mappings, { source: "bogus", target: "", kind: "single" }],
          },
        }),
      ],
      [
        "mapping source 重复",
        cm.id,
        savePayload(cm, { executionConfig: { ...cm.executionConfig, mappings: [...cm.executionConfig.mappings, quality] } }),
      ],
      [
        "image refImages 不允许 pair",
        cm.id,
        savePayload(cm, {
          executionConfig: {
            ...cm.executionConfig,
            mappings: cm.executionConfig.mappings.map((m) =>
              m.source === "refImages" ? { source: "refImages", target: "a", kind: "pair", pair: ["a", "b"] } : m,
            ),
          },
        }),
      ],
      [
        "image 不允许 content[]",
        cm.id,
        savePayload(cm, {
          executionConfig: {
            ...cm.executionConfig,
            mappings: cm.executionConfig.mappings.map((m) =>
              m.source === "refImages" ? { source: "refImages", target: "a", kind: "content[]" } : m,
            ),
          },
        }),
      ],
      [
        "openai-video（field 布局）不允许 content[]",
        videoCm.id,
        savePayload(videoCm, {
          executionConfig: {
            ...videoCm.executionConfig,
            mappings: videoCm.executionConfig.mappings.map((m) =>
              m.source === "refImages" ? { source: "refImages", target: "a", kind: "content[]" } : m,
            ),
          },
        }),
      ],
      [
        "pixels 模式缺像素表",
        cm.id,
        savePayload(cm, { executionConfig: ratioPixels({ target: "size", sizeTable: {} }) }),
      ],
      [
        "pixels 模式宽高非整数",
        cm.id,
        savePayload(cm, {
          executionConfig: ratioPixels({ target: "size", sizeTable: { "1k": { "1:1": { width: 1024.5, height: 1024 } } } }),
        }),
      ],
      [
        "pixels 模式宽高超上限",
        cm.id,
        savePayload(cm, {
          executionConfig: ratioPixels({ target: "size", sizeTable: { "1k": { "1:1": { width: 16385, height: 1024 } } } }),
        }),
      ],
      [
        "pixels 模式宽高为 0",
        cm.id,
        savePayload(cm, {
          executionConfig: ratioPixels({ target: "size", sizeTable: { "1k": { "1:1": { width: 0, height: 1024 } } } }),
        }),
      ],
      [
        "byVideoMode 分支类型不合法",
        videoCm.id,
        savePayload(videoCm, {
          executionConfig: {
            ...videoCm.executionConfig,
            mappings: videoCm.executionConfig.mappings.map((m) =>
              m.source === "refImages"
                ? { ...m, byVideoMode: { image_to_video: { target: "x", kind: "content[]" } } }
                : m,
            ),
          },
        }),
      ],
    ];

    for (const [label, targetId, input] of cases) {
      await expectAdminError(updateAdminChannelModel(CTX, targetId, input), 422, "common.invalid_request");
      void label;
    }

    expect(await prisma.channelModel.findMany({ orderBy: { id: "asc" } })).toEqual(dbBefore);
    expect(await audits()).toHaveLength(0);
  });

  it("图片 ratio 自动尺寸：保存 auto 选项与默认值；非法选项返回 422 param.options_invalid；像素表 auto 单元格保存时裁剪", async () => {
    const channel = await seedChannel();
    const cm = await addChannelModel(channel.id, "flux-pro", "image");
    await clearAudits();
    const ratioOptions = (cm.paramSchema.fields.find((f) => f.key === "ratio")?.options ?? []) as string[];
    const withRatio = (patch: { options: unknown[]; default: unknown }) => ({
      ...cm.paramSchema,
      fields: cm.paramSchema.fields.map((f) =>
        f.key === "ratio" ? ({ ...f, options: patch.options, default: patch.default } as typeof f) : f,
      ),
    });

    // 合法：追加 auto 并设为默认值
    const saved = await updateAdminChannelModel(
      CTX,
      cm.id,
      savePayload(cm, { paramSchema: withRatio({ options: [...ratioOptions, "auto"], default: "auto" }) }),
    );
    expect(saved.channelModel.paramSchema.fields.find((f) => f.key === "ratio")).toMatchObject({
      options: [...ratioOptions, "auto"],
      default: "auto",
    });
    expect(await audits()).toHaveLength(1);
    await clearAudits();

    // 非法非比例字符串 → 422 param.options_invalid，不落库不写审计
    for (const bad of ["foo", "Auto", "0:1", "adaptive"]) {
      await expectAdminError(
        updateAdminChannelModel(
          CTX,
          cm.id,
          savePayload(saved.channelModel, {
            paramSchema: withRatio({ options: [...ratioOptions, "auto", bad], default: "auto" }),
          }),
        ),
        422,
        "param.options_invalid",
      );
    }
    expect(
      (await prisma.channelModel.findUniqueOrThrow({ where: { id: cm.id } })).paramSchema,
    ).not.toContain("foo");
    expect(await audits()).toHaveLength(0);

    // 像素表含 auto 单元格（旧数据 / 手工构造）：保存时按当前前台能力裁剪，仅保留数字比例单元格
    const pruned = await updateAdminChannelModel(
      CTX,
      cm.id,
      savePayload(saved.channelModel, {
        executionConfig: {
          ...saved.channelModel.executionConfig,
          mappings: saved.channelModel.executionConfig.mappings.map((m) =>
            m.source === "ratio"
              ? {
                  ...m,
                  sizeMode: "pixels",
                  sizeTable: { "1k": { "1:1": { width: 1024, height: 1024 }, auto: { width: 1024, height: 1024 } } },
                }
              : m,
          ),
        },
      }),
    );
    expect(
      pruned.channelModel.executionConfig.mappings.find((m) => m.source === "ratio")?.sizeTable,
    ).toEqual({ "1k": { "1:1": { width: 1024, height: 1024 } } });
  });

  it("保存渠道模型时按当前前台能力裁剪像素尺寸对照：移除未开放档位与比例的残留单元格", async () => {
    const channel = await seedChannel();
    const cm = await addChannelModel(channel.id, "gpt-image-1", "image");
    await clearAudits();
    const schema = {
      ...cm.paramSchema,
      fields: cm.paramSchema.fields.map((f) =>
        f.key === "resolution"
          ? ({ ...f, options: ["1k"], default: "1k" } as typeof f)
          : f.key === "ratio"
            ? ({ ...f, options: ["1:1"], default: "1:1" } as typeof f)
            : f,
      ),
    };
    const ratioPixelsWith = (sizeTable: Record<string, Record<string, { width: number; height: number }>>) => ({
      ...cm.executionConfig,
      mappings: cm.executionConfig.mappings.map((m) =>
        m.source === "ratio" ? { ...m, sizeMode: "pixels" as const, sizeTable } : m,
      ),
    });

    const saved = await updateAdminChannelModel(
      CTX,
      cm.id,
      savePayload(cm, {
        paramSchema: schema,
        executionConfig: ratioPixelsWith({
          "1k": { "1:1": { width: 1024, height: 1024 }, "3:2": { width: 1536, height: 1024 } },
          "2k": { "1:1": { width: 0, height: 0 } },
          "4k": { "1:1": { width: 4096, height: 4096 } },
        }),
      }),
    );
    const savedRatio = saved.channelModel.executionConfig.mappings.find((m) => m.source === "ratio");
    expect(savedRatio?.sizeMode).toBe("pixels");
    expect(savedRatio?.sizeTable).toEqual({ "1k": { "1:1": { width: 1024, height: 1024 } } });
    await clearAudits();

    // 裁剪后没有任何当前能力内的单元格：按缺像素表校验失败，不落库不写审计
    await expectAdminError(
      updateAdminChannelModel(
        CTX,
        cm.id,
        savePayload(cm, {
          paramSchema: schema,
          executionConfig: ratioPixelsWith({ "2k": { "1:1": { width: 2048, height: 2048 } } }),
        }),
      ),
      422,
      "common.invalid_request",
    );
    expect(await audits()).toHaveLength(0);
  });

  it("同渠道上游模型 ID 冲突 → 409（区分大小写，排除自身）；不同渠道可同名", async () => {
    const channel = await seedChannel();
    await addChannelModel(channel.id, "model-a", "image");
    const b = await addChannelModel(channel.id, "model-b", "image");
    await clearAudits();

    await expectAdminError(
      updateAdminChannelModel(CTX, b.id, savePayload(b, { upstreamModelKey: "model-a" })),
      409,
      "admin.channel_model_key_conflict",
    );
    expect(await audits()).toHaveLength(0);
    expect((await prisma.channelModel.findUniqueOrThrow({ where: { id: b.id } })).upstreamModelKey).toBe("model-b");

    const self = await updateAdminChannelModel(CTX, b.id, savePayload(b, { upstreamModelKey: " model-b " }));
    expect(self.channelModel.upstreamModelKey).toBe("model-b");

    const upper = await updateAdminChannelModel(CTX, b.id, savePayload(b, { upstreamModelKey: "Model-A" }));
    expect(upper.channelModel.upstreamModelKey).toBe("Model-A");

    const otherChannel = await seedChannel({ name: "Other" });
    const other = await addChannelModel(otherChannel.id, "model-a", "image");
    expect(other.upstreamModelKey).toBe("model-a");
  });

  it("已绑定线路时能力变更 → 409；未被引用的渠道模型可变更能力", async () => {
    const { channel, channelModel } = await seedBoundGraph({ capability: "image" });
    const free = await addChannelModel(channel.id, "free-image", "image");
    await clearAudits();

    const videoPayload = (cm: ChannelModelRecord): AdminChannelModelSaveInput => ({
      upstreamModelKey: cm.upstreamModelKey,
      capability: "video",
      protocol: "openai-video",
      enabled: cm.enabled,
      paramSchema: defaultChannelSchema("video", cm.upstreamModelKey),
      videoModes: defaultVideoModes(),
      executionConfig: buildExecutionTemplate("openai-video", "video", cm.upstreamModelKey),
    });

    await expectAdminError(
      updateAdminChannelModel(CTX, channelModel.id, videoPayload(channelModel)),
      409,
      "admin.channel_model_capability_locked",
    );
    expect((await prisma.channelModel.findUniqueOrThrow({ where: { id: channelModel.id } })).capability).toBe("image");
    expect(await audits()).toHaveLength(0);

    const changed = await updateAdminChannelModel(CTX, free.id, videoPayload(free));
    expect(changed.channelModel.capability).toBe("video");
    expect(changed.channelModel.protocol).toBe("openai-video");
    expect(changed.channelModel.videoModes).toEqual(defaultVideoModes());
    expect(changed.channelModel.executionConfig).toEqual(
      buildExecutionTemplate("openai-video", "video", free.upstreamModelKey),
    );
    expect((await audits()).map((l) => l.action)).toEqual(["channel_model.update"]);
  });

  it("并发保存对外模型绑定线路时，渠道模型改能力被行锁串行化，拿锁后重新校验 → 409", async () => {
    const channel = await seedChannel();
    const cm = await addChannelModel(channel.id, "gpt-image-1", "image");
    const { publicModel: model } = await createAdminPublicModel(CTX, {
      code: "race-cm",
      name: "Race",
      capability: "image",
    });
    const option = await prisma.modelOption.create({
      data: {
        id: "opt_race",
        modelId: model.id,
        name: "待绑定选项",
        description: "",
        tags: "[]",
        sortOrder: 1,
        enabled: true,
      },
    });
    await clearAudits();

    const payload: AdminChannelModelSaveInput = {
      upstreamModelKey: cm.upstreamModelKey,
      capability: "video",
      protocol: "openai-video",
      enabled: cm.enabled,
      paramSchema: defaultChannelSchema("video", cm.upstreamModelKey),
      videoModes: defaultVideoModes(),
      executionConfig: buildExecutionTemplate("openai-video", "video", cm.upstreamModelKey),
    };

    const client = new Client({ connectionString: testDatabaseUrl });
    await client.connect();
    try {
      // 模拟并发中的对外模型保存：持 public_models 行锁与 channel_models FOR SHARE，尚未提交新线路
      await client.query("BEGIN");
      await client.query("SELECT id FROM public_models WHERE id = $1 FOR UPDATE", [model.id]);
      await client.query("SELECT id FROM channel_models WHERE id = $1 FOR SHARE", [cm.id]);
      await client.query(
        `INSERT INTO execution_routes (id, option_id, channel_model_id, priority, weight, enabled, created_at, updated_at)
         VALUES ($1, $2, $3, 1, 100, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
        ["rt_race", option.id, cm.id],
      );
      const xid = await currentXid(client);
      const selfPid = (await client.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!.pid;

      let outcome: Settled | null = null;
      const pending: Promise<Settled> = updateAdminChannelModel(CTX, cm.id, payload).then(
        () => {
          outcome = { ok: true };
          return outcome;
        },
        (error: unknown) => {
          outcome = { ok: false, error };
          return outcome;
        },
      );

      await waitForXidLock(client, {
        xid,
        excludePid: selfPid,
        outcome: () => outcome,
        label: "updateAdminChannelModel",
      });
      await client.query("COMMIT");

      const settled = await pending;
      expect(settled.ok).toBe(false);
      if (!settled.ok) {
        expect(settled.error).toBeInstanceOf(AdminError);
        expect(settled.error).toMatchObject({ status: 409, code: "admin.channel_model_capability_locked" });
      }
      expect((await prisma.channelModel.findUniqueOrThrow({ where: { id: cm.id } })).capability).toBe("image");
      expect(await prisma.executionRoute.count()).toBe(1);
      expect(await audits()).toHaveLength(0);
    } finally {
      await client.end().catch(() => {});
    }
  });

  it("保存渠道模型：不存在 → 404，不写审计", async () => {
    const channel = await seedChannel();
    const cm = await addChannelModel(channel.id, "flux-pro", "image");
    await clearAudits();
    await expectAdminError(
      updateAdminChannelModel(CTX, "cm_missing", savePayload(cm)),
      404,
      "admin.channel_model_not_found",
    );
    expect(await audits()).toHaveLength(0);
  });

  it("删除渠道模型：不存在 404；未引用删除并写审计（after=null），渠道保留", async () => {
    const channel = await seedChannel();
    const cm = await addChannelModel(channel.id, "gpt-image-1", "image");
    await clearAudits();

    await expectAdminError(deleteAdminChannelModel(CTX, "cm_missing"), 404, "admin.channel_model_not_found");
    const result = await deleteAdminChannelModel(CTX, cm.id);
    expect(result).toEqual({ id: cm.id });
    expect(await prisma.channelModel.count()).toBe(0);
    expect(await prisma.channel.count()).toBe(1);

    const logs = await audits();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      action: "channel_model.delete",
      targetType: "channel_model",
      targetId: cm.id,
      after: null,
    });
    expect(logs[0]!.before).toEqual(channelModelAudit(cm));
  });

  it("删除渠道模型：被线路引用 → 409 且不删除", async () => {
    const { channelModel } = await seedBoundGraph();
    await expectAdminError(deleteAdminChannelModel(CTX, channelModel.id), 409, "admin.channel_model_in_use");
    expect(await prisma.channelModel.count()).toBe(1);
    expect(await audits()).toHaveLength(0);
  });
});

// ── 对外模型 ──

describe.skipIf(!databaseTestsEnabled)("对外模型与执行线路（真实 PostgreSQL 库）", () => {
  it("新建对外模型：编码去空白转小写、sortOrder 取最大值 + 1、写审计（before=null）", async () => {
    const first = await createAdminPublicModel(CTX, {
      code: "  GPT-Image.2  ",
      name: "  GPT Image 2  ",
      capability: "image",
      description: "  desc  ",
    });
    expect(first.publicModel.id).toMatch(/^mdl_[A-Za-z0-9_-]{16}$/);
    expect(first.publicModel).toMatchObject({
      code: "gpt-image.2",
      name: "GPT Image 2",
      capability: "image",
      enabled: true,
      sortOrder: 1,
      description: "desc",
      options: [],
    });

    const second = await createAdminPublicModel(CTX, {
      code: "video-x",
      name: "Video X",
      capability: "video",
      enabled: false,
    });
    expect(second.publicModel.sortOrder).toBe(2);
    expect(second.publicModel.enabled).toBe(false);
    expect(second.publicModel.description).toBe("");
    expect(second.publicModel.options).toEqual([]);

    const logs = await audits();
    expect(logs.map((l) => l.action)).toEqual(["public_model.create", "public_model.create"]);
    expect(logs[0]).toMatchObject({
      targetType: "public_model",
      targetId: first.publicModel.id,
      operatorId: "01900000-0000-7000-8000-000000000007",
      ip: CTX.ip,
      before: null,
    });
    expect(logs[0]!.after).toEqual({
      code: "gpt-image.2",
      name: "GPT Image 2",
      capability: "image",
      enabled: true,
      sortOrder: 1,
      description: "desc",
      options: [],
    });
  });

  it.each<[string, Partial<AdminPublicModelCreateInput>]>([
    ["空编码", { code: "  " }],
    ["编码含非法字符", { code: "bad code" }],
    ["编码以符号开头", { code: "-abc" }],
    ["编码超长", { code: "a".repeat(65) }],
    ["空名称", { name: "   " }],
    ["名称超长", { name: "名".repeat(65) }],
    ["说明超长", { description: "d".repeat(201) }],
  ])("新建对外模型校验失败（%s）→ 422 不落库不写审计", async (_label, overrides) => {
    await expectAdminError(
      createAdminPublicModel(CTX, { code: "valid-code", name: "Name", capability: "image", ...overrides }),
      422,
      "common.invalid_request",
    );
    expect(await prisma.publicModel.count()).toBe(0);
    expect(await audits()).toHaveLength(0);
  });

  it("新建对外模型：编码不区分大小写唯一 → 409，不写审计", async () => {
    await createAdminPublicModel(CTX, { code: "gpt-image", name: "GPT Image", capability: "image" });
    await clearAudits();

    await expectAdminError(
      createAdminPublicModel(CTX, { code: " GPT-IMAGE ", name: "Other", capability: "image" }),
      409,
      "admin.public_model_code_conflict",
    );
    expect(await prisma.publicModel.count()).toBe(1);
    expect(await audits()).toHaveLength(0);
  });

  it("保存：新增选项与线路生成 id、排序（选项 sortOrder ASC、线路 priority DESC）、审计前后完整聚合", async () => {
    const channel = await seedChannel();
    const cmA = await addChannelModel(channel.id, "img-a", "image");
    const cmB = await addChannelModel(channel.id, "img-b", "image");
    const cmC = await addChannelModel(channel.id, "img-c", "image");
    const cmD = await addChannelModel(channel.id, "img-d", "image");
    const { publicModel: model } = await createAdminPublicModel(CTX, {
      code: "gpt-image",
      name: "GPT Image",
      capability: "image",
    });
    await clearAudits();

    const input: PublicModelWriteInput = {
      name: "  GPT Image  ",
      capability: "image",
      enabled: true,
      description: "  model desc  ",
      options: [
        {
          name: "  API Mark  ",
          description: "  fast  ",
          tags: [" Fast ", "fast", "HD"],
          sortOrder: 2,
          enabled: true,
          routes: [
            { channelModelId: cmA.id, priority: 1, weight: 100, enabled: true },
            { channelModelId: cmB.id, priority: 5, weight: 50, enabled: false },
            { channelModelId: cmC.id, priority: 5, weight: 0 + 1, enabled: true },
          ],
        },
        {
          name: "HL",
          description: "",
          tags: [],
          sortOrder: 1,
          enabled: false,
          routes: [{ channelModelId: cmD.id, priority: 3, weight: 10, enabled: true }],
        },
      ],
    };

    const { publicModel: updated } = await updateAdminPublicModel(CTX, model.id, input);

    expect(updated).toMatchObject({ name: "GPT Image", enabled: true, description: "model desc" });
    expect(updated.options.map((o) => o.name)).toEqual(["HL", "API Mark"]);
    const apiMark = updated.options[1]!;
    expect(apiMark.id).toMatch(/^opt_[A-Za-z0-9_-]{16}$/);
    expect(apiMark).toMatchObject({ name: "API Mark", description: "fast", tags: ["Fast", "HD"], sortOrder: 2, enabled: true });
    expect(apiMark.routes.every((r) => /^rt_[A-Za-z0-9_-]{16}$/.test(r.id))).toBe(true);
    expect(apiMark.routes.map((r) => r.priority)).toEqual([5, 5, 1]);
    expect(apiMark.routes.slice(0, 2).map((r) => r.id)).toEqual(
      apiMark.routes.slice(0, 2).map((r) => r.id).sort(),
    );
    const routeByModel = new Map(apiMark.routes.map((r) => [r.channelModelId, r]));
    expect(routeByModel.get(cmA.id)).toMatchObject({ priority: 1, weight: 100, enabled: true });
    expect(routeByModel.get(cmB.id)).toMatchObject({ priority: 5, weight: 50, enabled: false });
    expect(routeByModel.get(cmC.id)).toMatchObject({ priority: 5, weight: 1, enabled: true });
    const hl = updated.options[0]!;
    expect(hl).toMatchObject({ name: "HL", enabled: false, sortOrder: 1, tags: [] });
    expect(hl.routes).toHaveLength(1);
    expect(hl.routes[0]).toMatchObject({ channelModelId: cmD.id, priority: 3, weight: 10, enabled: true });

    expect(await prisma.modelOption.count({ where: { modelId: model.id } })).toBe(2);
    expect(await prisma.executionRoute.count()).toBe(4);

    const logs = await audits();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      action: "public_model.update",
      targetType: "public_model",
      targetId: model.id,
    });
    expect(logs[0]!.before).toEqual({
      code: "gpt-image",
      name: "GPT Image",
      capability: "image",
      enabled: true,
      sortOrder: 1,
      description: "",
      options: [],
    });
    const snapshotOf = (record: typeof updated) => ({
      code: record.code,
      name: record.name,
      capability: record.capability,
      enabled: record.enabled,
      sortOrder: record.sortOrder,
      description: record.description,
      options: record.options.map((o) => ({
        id: o.id,
        name: o.name,
        description: o.description,
        tags: o.tags,
        sortOrder: o.sortOrder,
        enabled: o.enabled,
        routes: o.routes.map((r) => ({
          id: r.id,
          channelModelId: r.channelModelId,
          priority: r.priority,
          weight: r.weight,
          enabled: r.enabled,
        })),
      })),
    });
    expect(logs[0]!.after).toEqual(snapshotOf(updated));
  });

  it("保存：按 id 保留更新、未出现的旧选项与旧线路删除、新增项生成 id", async () => {
    const channel = await seedChannel();
    const cmA = await addChannelModel(channel.id, "img-a", "image");
    const cmB = await addChannelModel(channel.id, "img-b", "image");
    const cmC = await addChannelModel(channel.id, "img-c", "image");
    const cmD = await addChannelModel(channel.id, "img-d", "image");
    const { publicModel: created } = await createAdminPublicModel(CTX, {
      code: "mdl",
      name: "M",
      capability: "image",
    });
    const first = (
      await updateAdminPublicModel(CTX, created.id, {
        name: "M",
        capability: "image",
        enabled: true,
        description: "",
        options: [
          {
            name: "Keep",
            description: "old",
            tags: [],
            sortOrder: 1,
            enabled: true,
            routes: [
              { channelModelId: cmA.id, priority: 1, weight: 10, enabled: true },
              { channelModelId: cmB.id, priority: 2, weight: 20, enabled: true },
            ],
          },
          {
            name: "Drop",
            description: "",
            tags: [],
            sortOrder: 2,
            enabled: true,
            routes: [{ channelModelId: cmC.id, priority: 1, weight: 10, enabled: true }],
          },
        ],
      })
    ).publicModel;
    const keep = first.options[0]!;
    const drop = first.options[1]!;
    const keepRouteA = keep.routes.find((r) => r.channelModelId === cmA.id)!;
    const keepRouteB = keep.routes.find((r) => r.channelModelId === cmB.id)!;
    await clearAudits();

    const updated = (
      await updateAdminPublicModel(CTX, created.id, {
        name: "M2",
        capability: "image",
        enabled: false,
        description: "d2",
        options: [
          {
            id: keep.id,
            name: "Kept",
            description: "new",
            tags: ["Tag1"],
            sortOrder: 5,
            enabled: false,
            routes: [
              { id: keepRouteA.id, channelModelId: cmA.id, priority: 9, weight: 900, enabled: false },
              { channelModelId: cmB.id, priority: 3, weight: 30, enabled: true },
            ],
          },
          {
            name: "Fresh",
            description: "",
            tags: [],
            sortOrder: 1,
            enabled: true,
            routes: [{ channelModelId: cmD.id, priority: 1, weight: 1, enabled: true }],
          },
        ],
      })
    ).publicModel;

    expect(updated).toMatchObject({ name: "M2", enabled: false, description: "d2" });
    expect(updated.options.map((o) => o.name)).toEqual(["Fresh", "Kept"]);
    const kept = updated.options.find((o) => o.id === keep.id)!;
    expect(kept).toMatchObject({ name: "Kept", description: "new", tags: ["Tag1"], sortOrder: 5, enabled: false });
    const keptRouteA = kept.routes.find((r) => r.channelModelId === cmA.id)!;
    expect(keptRouteA).toEqual({
      id: keepRouteA.id,
      channelModelId: cmA.id,
      priority: 9,
      weight: 900,
      enabled: false,
    });
    const keptNewRoute = kept.routes.find((r) => r.channelModelId === cmB.id)!;
    expect(keptNewRoute.id).not.toBe(keepRouteB.id);
    expect(keptNewRoute.id).toMatch(/^rt_[A-Za-z0-9_-]{16}$/);
    expect(kept.routes.some((r) => r.id === keepRouteB.id)).toBe(false);
    expect(kept.routes).toHaveLength(2);

    expect(await prisma.modelOption.findUnique({ where: { id: drop.id } })).toBeNull();
    expect(await prisma.executionRoute.findUnique({ where: { id: keepRouteB.id } })).toBeNull();
    expect(await prisma.modelOption.count({ where: { modelId: created.id } })).toBe(2);
    expect(await prisma.executionRoute.count()).toBe(3);

    const logs = await audits();
    expect(logs).toHaveLength(1);
    expect(logs[0]!.action).toBe("public_model.update");
    expect(logs[0]!.before).toMatchObject({ name: "M", enabled: true, description: "" });
    expect((logs[0]!.before as { options: Array<{ name: string }> }).options.map((o) => o.name)).toEqual([
      "Keep",
      "Drop",
    ]);
    expect(logs[0]!.after).toMatchObject({ name: "M2", enabled: false, description: "d2" });
    // 被释放的渠道模型现在可以删除
    await deleteAdminChannelModel(CTX, cmC.id);
  });

  it("保存：选项名互换与复用被删选项旧名不触发 lower(name) 唯一索引（两阶段重命名）", async () => {
    const channel = await seedChannel();
    const cmA = await addChannelModel(channel.id, "img-a", "image");
    const cmB = await addChannelModel(channel.id, "img-b", "image");
    const { publicModel: created } = await createAdminPublicModel(CTX, {
      code: "swap",
      name: "Swap",
      capability: "image",
    });
    const first = (
      await updateAdminPublicModel(CTX, created.id, {
        name: "Swap",
        capability: "image",
        enabled: true,
        description: "",
        options: [
          {
            name: "Alpha",
            description: "",
            tags: [],
            sortOrder: 1,
            enabled: true,
            routes: [{ channelModelId: cmA.id, priority: 1, weight: 1, enabled: true }],
          },
          {
            name: "Beta",
            description: "",
            tags: [],
            sortOrder: 2,
            enabled: true,
            routes: [{ channelModelId: cmB.id, priority: 1, weight: 1, enabled: true }],
          },
        ],
      })
    ).publicModel;
    const alpha = first.options[0]!;
    const beta = first.options[1]!;
    await clearAudits();

    const swapped = (
      await updateAdminPublicModel(CTX, created.id, {
        name: "Swap",
        capability: "image",
        enabled: true,
        description: "",
        options: [
          {
            id: alpha.id,
            name: "BETA",
            description: "",
            tags: [],
            sortOrder: 1,
            enabled: true,
            routes: [{ channelModelId: cmA.id, priority: 1, weight: 1, enabled: true }],
          },
          {
            name: "alpha",
            description: "",
            tags: [],
            sortOrder: 2,
            enabled: true,
            routes: [{ channelModelId: cmB.id, priority: 1, weight: 1, enabled: true }],
          },
        ],
      })
    ).publicModel;

    expect(swapped.options.map((o) => o.name)).toContain("BETA");
    expect(swapped.options.map((o) => o.name)).toContain("alpha");
    const kept = swapped.options.find((o) => o.id === alpha.id)!;
    expect(kept.name).toBe("BETA");
    expect(kept.routes[0]!.channelModelId).toBe(cmA.id);
    expect(await prisma.modelOption.findUnique({ where: { id: beta.id } })).toBeNull();
    expect(await prisma.modelOption.count({ where: { modelId: created.id } })).toBe(2);
    // 两个标题方向（大小写不敏感唯一索引）都成功落库
    expect(await prisma.modelOption.count({ where: { modelId: created.id } })).toBe(2);
  });

  it("保存：新选项名等于保留选项旧占位格式时不被误判重名（占位名随机并避开请求名称）", async () => {
    const channel = await seedChannel();
    const cmA = await addChannelModel(channel.id, "img-a", "image");
    const cmB = await addChannelModel(channel.id, "img-b", "image");
    const { publicModel: created } = await createAdminPublicModel(CTX, {
      code: "placeholder",
      name: "Placeholder",
      capability: "image",
    });
    const first = (
      await updateAdminPublicModel(CTX, created.id, {
        name: "Placeholder",
        capability: "image",
        enabled: true,
        description: "",
        options: [
          {
            name: "Alpha",
            description: "",
            tags: [],
            sortOrder: 1,
            enabled: true,
            routes: [{ channelModelId: cmA.id, priority: 1, weight: 1, enabled: true }],
          },
        ],
      })
    ).publicModel;
    const alpha = first.options[0]!;
    const trickyName = `__pending_${alpha.id}`;
    await clearAudits();

    const saved = (
      await updateAdminPublicModel(CTX, created.id, {
        name: "Placeholder",
        capability: "image",
        enabled: true,
        description: "",
        options: [
          {
            name: trickyName,
            description: "",
            tags: [],
            sortOrder: 1,
            enabled: true,
            routes: [{ channelModelId: cmB.id, priority: 1, weight: 1, enabled: true }],
          },
          {
            id: alpha.id,
            name: "Alpha",
            description: "",
            tags: [],
            sortOrder: 2,
            enabled: true,
            routes: [{ channelModelId: cmA.id, priority: 1, weight: 1, enabled: true }],
          },
        ],
      })
    ).publicModel;

    expect(saved.options.map((o) => o.name)).toEqual([trickyName, "Alpha"]);
    const kept = saved.options.find((o) => o.id === alpha.id)!;
    expect(kept.name).toBe("Alpha");
    expect(kept.routes[0]!.channelModelId).toBe(cmA.id);
    const added = saved.options.find((o) => o.id !== alpha.id)!;
    expect(added.routes[0]!.channelModelId).toBe(cmB.id);
    expect(await prisma.modelOption.count({ where: { modelId: created.id } })).toBe(2);
  });

  it("保存：请求内选项名重复（不区分大小写）→ 409", async () => {
    const channel = await seedChannel();
    const cmA = await addChannelModel(channel.id, "img-a", "image");
    const cmB = await addChannelModel(channel.id, "img-b", "image");
    const { publicModel: model } = await createAdminPublicModel(CTX, {
      code: "dup",
      name: "Dup",
      capability: "image",
    });
    await clearAudits();

    await expectAdminError(
      updateAdminPublicModel(CTX, model.id, {
        name: "Dup",
        capability: "image",
        enabled: true,
        description: "",
        options: [
          {
            name: "Fast",
            description: "",
            tags: [],
            sortOrder: 1,
            enabled: true,
            routes: [{ channelModelId: cmA.id, priority: 1, weight: 1, enabled: true }],
          },
          {
            name: " fast ",
            description: "",
            tags: [],
            sortOrder: 2,
            enabled: true,
            routes: [{ channelModelId: cmB.id, priority: 1, weight: 1, enabled: true }],
          },
        ],
      }),
      409,
      "admin.public_model_option_conflict",
    );
    expect(await prisma.modelOption.count()).toBe(0);
    expect(await prisma.executionRoute.count()).toBe(0);
    expect(await audits()).toHaveLength(0);
  });

  it("保存字段校验失败统一 422 且不落库不写审计", async () => {
    const channel = await seedChannel();
    const cm = await addChannelModel(channel.id, "img-a", "image");
    const { publicModel: model } = await createAdminPublicModel(CTX, {
      code: "val",
      name: "Val",
      capability: "image",
    });
    await clearAudits();
    const validOption = {
      name: "Opt",
      description: "",
      tags: [],
      sortOrder: 1,
      enabled: true,
      routes: [{ channelModelId: cm.id, priority: 1, weight: 1, enabled: true }],
    };
    const make = (patch: Partial<PublicModelWriteInput> = {}): PublicModelWriteInput => ({
      name: "Val",
      capability: "image",
      enabled: true,
      description: "",
      options: [validOption],
      ...patch,
    });
    const withOption = (patch: Record<string, unknown>): PublicModelWriteInput =>
      make({ options: [{ ...validOption, ...patch } as never] });
    const withRoute = (patch: Record<string, unknown>): PublicModelWriteInput =>
      make({
        options: [{ ...validOption, routes: [{ ...validOption.routes[0]!, ...patch }] } as never],
      });

    const cases: Array<[string, PublicModelWriteInput]> = [
      ["空 name", make({ name: "  " })],
      ["name 超长", make({ name: "n".repeat(65) })],
      ["description 超长", make({ description: "d".repeat(201) })],
      ["选项名称为空", withOption({ name: " " })],
      ["选项名称超长", withOption({ name: "o".repeat(41) })],
      ["选项说明超长", withOption({ description: "d".repeat(81) })],
      ["标签超过 4 个", withOption({ tags: ["a", "b", "c", "d", "e"] })],
      ["标签超长", withOption({ tags: ["123456789"] })],
      ["sortOrder 为 0", withOption({ sortOrder: 0 })],
      ["sortOrder 为 10000", withOption({ sortOrder: 10000 })],
      ["sortOrder 非整数", withOption({ sortOrder: 1.5 })],
      ["路由为空", withOption({ routes: [] })],
      ["priority 为 0", withRoute({ priority: 0 })],
      ["priority 超上限", withRoute({ priority: 10000 })],
      ["weight 为 0", withRoute({ weight: 0 })],
      ["weight 超上限", withRoute({ weight: 1_000_001 })],
    ];

    for (const [_label, input] of cases) {
      await expectAdminError(updateAdminPublicModel(CTX, model.id, input), 422, "common.invalid_request");
      void _label;
    }
    expect(await prisma.modelOption.count()).toBe(0);
    expect(await prisma.executionRoute.count()).toBe(0);
    expect(await audits()).toHaveLength(0);
  });

  it("保存：同模型重复绑定渠道模型 → 409；渠道模型不存在或能力不一致 → 422", async () => {
    const channel = await seedChannel();
    const cmA = await addChannelModel(channel.id, "img-a", "image");
    const cmVideo = await addChannelModel(channel.id, "video-a", "video");
    const { publicModel: model } = await createAdminPublicModel(CTX, {
      code: "routes",
      name: "Routes",
      capability: "image",
    });
    await clearAudits();
    const base = { name: "Routes", capability: "image" as const, enabled: true, description: "" };

    await expectAdminError(
      updateAdminPublicModel(CTX, model.id, {
        ...base,
        options: [
          {
            name: "A",
            description: "",
            tags: [],
            sortOrder: 1,
            enabled: true,
            routes: [
              { channelModelId: cmA.id, priority: 1, weight: 1, enabled: true },
              { channelModelId: cmA.id, priority: 2, weight: 1, enabled: true },
            ],
          },
        ],
      }),
      409,
      "admin.route_model_conflict",
    );

    await expectAdminError(
      updateAdminPublicModel(CTX, model.id, {
        ...base,
        options: [
          {
            name: "A",
            description: "",
            tags: [],
            sortOrder: 1,
            enabled: true,
            routes: [{ channelModelId: cmA.id, priority: 1, weight: 1, enabled: true }],
          },
          {
            name: "B",
            description: "",
            tags: [],
            sortOrder: 2,
            enabled: true,
            routes: [{ channelModelId: cmA.id, priority: 1, weight: 1, enabled: true }],
          },
        ],
      }),
      409,
      "admin.route_model_conflict",
    );

    await expectAdminError(
      updateAdminPublicModel(CTX, model.id, {
        ...base,
        options: [
          {
            name: "A",
            description: "",
            tags: [],
            sortOrder: 1,
            enabled: true,
            routes: [{ channelModelId: "cm_missing", priority: 1, weight: 1, enabled: true }],
          },
        ],
      }),
      422,
      "admin.route_capability_mismatch",
    );

    await expectAdminError(
      updateAdminPublicModel(CTX, model.id, {
        ...base,
        options: [
          {
            name: "A",
            description: "",
            tags: [],
            sortOrder: 1,
            enabled: true,
            routes: [{ channelModelId: cmVideo.id, priority: 1, weight: 1, enabled: true }],
          },
        ],
      }),
      422,
      "admin.route_capability_mismatch",
    );

    expect(await prisma.modelOption.count()).toBe(0);
    expect(await prisma.executionRoute.count()).toBe(0);
    expect(await audits()).toHaveLength(0);
  });

  it("保存：选项 / 线路 id 不属于本模型、所属选项或重复出现 → 422 不落库", async () => {
    const channel = await seedChannel();
    const cmA = await addChannelModel(channel.id, "img-a", "image");
    const cmB = await addChannelModel(channel.id, "img-b", "image");
    const cmC = await addChannelModel(channel.id, "img-c", "image");
    const { publicModel: model } = await createAdminPublicModel(CTX, {
      code: "own",
      name: "Own",
      capability: "image",
    });
    const saved = (
      await updateAdminPublicModel(CTX, model.id, {
        name: "Own",
        capability: "image",
        enabled: true,
        description: "",
        options: [
          {
            name: "A",
            description: "",
            tags: [],
            sortOrder: 1,
            enabled: true,
            routes: [{ channelModelId: cmA.id, priority: 1, weight: 1, enabled: true }],
          },
          {
            name: "B",
            description: "",
            tags: [],
            sortOrder: 2,
            enabled: true,
            routes: [{ channelModelId: cmB.id, priority: 1, weight: 1, enabled: true }],
          },
        ],
      })
    ).publicModel;
    const optA = saved.options[0]!;
    const optB = saved.options[1]!;
    const routeA = optA.routes[0]!;
    const routeB = optB.routes[0]!;

    const other = (
      await createAdminPublicModel(CTX, { code: "other", name: "Other", capability: "image" })
    ).publicModel;
    const otherSaved = (
      await updateAdminPublicModel(CTX, other.id, {
        name: "Other",
        capability: "image",
        enabled: true,
        description: "",
        options: [
          {
            name: "O",
            description: "",
            tags: [],
            sortOrder: 1,
            enabled: true,
            routes: [{ channelModelId: cmC.id, priority: 1, weight: 1, enabled: true }],
          },
        ],
      })
    ).publicModel;
    const otherOption = otherSaved.options[0]!;
    const otherRoute = otherOption.routes[0]!;
    await clearAudits();
    const dbBefore = await prisma.publicModel.findMany({
      orderBy: { id: "asc" },
      include: { options: { include: { executionRoutes: true } } },
    });

    const base = { name: "Own", capability: "image" as const, enabled: true, description: "" };
    const option = (patch: Record<string, unknown>) => ({
      name: "X",
      description: "",
      tags: [],
      sortOrder: 1,
      enabled: true,
      routes: [{ channelModelId: cmA.id, priority: 1, weight: 1, enabled: true }],
      ...patch,
    });
    const cases: Array<[string, PublicModelWriteInput["options"]]> = [
      ["选项 id 不属于本模型", [option({ id: otherOption.id })] as never],
      [
        "选项 id 重复出现",
        [
          option({ id: optA.id, name: "X" }),
          option({ id: optA.id, name: "Y", routes: [{ channelModelId: cmC.id, priority: 1, weight: 1, enabled: true }] }),
        ] as never,
      ],
      [
        "线路 id 属于其他选项",
        [option({ id: optA.id, routes: [{ id: routeB.id, channelModelId: cmA.id, priority: 1, weight: 1, enabled: true }] })] as never,
      ],
      [
        "新选项携带线路 id",
        [
          option({ id: optA.id }),
          option({
            name: "New",
            sortOrder: 2,
            routes: [{ id: otherRoute.id, channelModelId: cmC.id, priority: 1, weight: 1, enabled: true }],
          }),
        ] as never,
      ],
      [
        "线路 id 属于其他模型",
        [option({ id: optA.id, routes: [{ id: otherRoute.id, channelModelId: cmA.id, priority: 1, weight: 1, enabled: true }] })] as never,
      ],
      [
        "线路 id 重复出现",
        [
          option({
            id: optA.id,
            sortOrder: 2,
            routes: [
              { id: routeA.id, channelModelId: cmA.id, priority: 1, weight: 1, enabled: true },
              { id: routeA.id, channelModelId: cmC.id, priority: 1, weight: 1, enabled: true },
            ],
          }),
        ] as never,
      ],
    ];

    for (const [_label, options] of cases) {
      await expectAdminError(
        updateAdminPublicModel(CTX, model.id, { ...base, options }),
        422,
        "common.invalid_request",
      );
      void _label;
    }

    const dbAfter = await prisma.publicModel.findMany({
      orderBy: { id: "asc" },
      include: { options: { include: { executionRoutes: true } } },
    });
    expect(dbAfter).toEqual(dbBefore);
    expect(await audits()).toHaveLength(0);
  });

  it("保存：存在线路时不能变更能力（即使请求清空选项）→ 409；无线路可变更", async () => {
    const { model } = await seedBoundGraph({ capability: "image" });
    await clearAudits();

    await expectAdminError(
      updateAdminPublicModel(CTX, model.id, {
        name: model.name,
        capability: "video",
        enabled: true,
        description: "",
        options: [],
      }),
      409,
      "admin.public_model_capability_locked",
    );
    expect((await prisma.publicModel.findUniqueOrThrow({ where: { id: model.id } })).capability).toBe("image");
    expect(await prisma.modelOption.count()).toBe(1);
    expect(await prisma.executionRoute.count()).toBe(1);
    expect(await audits()).toHaveLength(0);

    const { publicModel: free } = await createAdminPublicModel(CTX, {
      code: "free",
      name: "Free",
      capability: "image",
    });
    const changed = (
      await updateAdminPublicModel(CTX, free.id, {
        name: "Free",
        capability: "text",
        enabled: true,
        description: "",
        options: [],
      })
    ).publicModel;
    expect(changed.capability).toBe("text");
  });

  it("保存：不存在 → 404，不写审计", async () => {
    await expectAdminError(
      updateAdminPublicModel(CTX, "mdl_missing", {
        name: "A",
        capability: "text",
        enabled: true,
        description: "",
        options: [],
      }),
      404,
      "admin.public_model_not_found",
    );
    expect(await audits()).toHaveLength(0);
  });

  it("并发新建对外模型由事务级 advisory 锁串行化：两个新建得到不同 sortOrder", async () => {
    await clearAudits();
    const client = new Client({ connectionString: testDatabaseUrl });
    await client.connect();
    try {
      // 外部事务锁住 public_models 写入（SHARE 与 INSERT 的 ROW EXCLUSIVE 冲突），两个新建都停在
      // 「已读取 max 之后、插入之前」，稳定复现并发窗口；串行化后后到者应阻塞在 advisory 锁上
      await client.query("BEGIN");
      await client.query("LOCK TABLE public_models IN SHARE MODE");
      const selfPid = (await client.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!.pid;

      let outcomeA: Settled | null = null;
      let outcomeB: Settled | null = null;
      const first = createAdminPublicModel(CTX, { code: "race-a", name: "Race A", capability: "image" }).then(
        (value) => {
          outcomeA = { ok: true };
          return { value, error: null as unknown };
        },
        (error: unknown) => {
          outcomeA = { ok: false, error };
          return { value: null, error };
        },
      );
      const second = createAdminPublicModel(CTX, { code: "race-b", name: "Race B", capability: "image" }).then(
        (value) => {
          outcomeB = { ok: true };
          return { value, error: null as unknown };
        },
        (error: unknown) => {
          outcomeB = { ok: false, error };
          return { value: null, error };
        },
      );

      const deadline = Date.now() + 2_000;
      let windowReady = false;
      while (Date.now() < deadline) {
        const { rows } = await client.query<{ insert_waiters: string; advisory_waiters: string }>(
          `SELECT
             (SELECT count(*) FROM pg_locks
               WHERE NOT granted AND pid <> $1
                 AND locktype = 'relation' AND relation = 'public_models'::regclass AND mode = 'RowExclusiveLock') AS insert_waiters,
             (SELECT count(*) FROM pg_locks
               WHERE NOT granted AND pid <> $1 AND locktype = 'advisory') AS advisory_waiters`,
          [selfPid],
        );
        const insertWaiters = Number(rows[0]!.insert_waiters);
        const advisoryWaiters = Number(rows[0]!.advisory_waiters);
        if ((insertWaiters >= 1 && outcomeA) || outcomeB) {
          throw new Error("并发新建在释放写锁前提前完成");
        }
        // 未串行化：两个事务都阻塞在表写锁上；已串行化：先到者阻塞在表写锁上，后到者阻塞在 advisory 锁上
        if (insertWaiters >= 2 || (insertWaiters >= 1 && advisoryWaiters >= 1)) {
          windowReady = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      if (!windowReady) throw new Error("并发新建未进入预期的锁等待窗口");
      await client.query("COMMIT");

      const [a, b] = await Promise.all([first, second]);
      expect(a.error).toBeNull();
      expect(b.error).toBeNull();
      expect(a.value!.publicModel.code).toBe("race-a");
      expect(b.value!.publicModel.code).toBe("race-b");
      expect([a.value!.publicModel.sortOrder, b.value!.publicModel.sortOrder].sort((x, y) => x - y)).toEqual([1, 2]);
      const rows = await prisma.publicModel.findMany({ orderBy: [{ sortOrder: "asc" }, { id: "asc" }] });
      expect(rows.map((row) => row.sortOrder)).toEqual([1, 2]);
      expect(await audits()).toHaveLength(2);
    } finally {
      await client.end().catch(() => {});
    }
  });

  it("并发保存由 public_models 行锁串行化：后到者持锁后重新读取最新数据再校验", async () => {
    const { model, option } = await seedBoundGraph({ capability: "image" });
    await clearAudits();
    const channelModelId = option.routes[0]!.channelModelId;
    const client = new Client({ connectionString: testDatabaseUrl });
    await client.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT id FROM public_models WHERE id = $1 FOR UPDATE", [model.id]);
      // 持锁期间删除选项；服务层事务将阻塞在行锁上，拿到锁后必须读到这个最新状态
      await client.query("DELETE FROM model_options WHERE id = $1", [option.id]);
      const xid = await currentXid(client);
      const selfPid = (await client.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!.pid;

      let outcome: Settled | null = null;
      const pending: Promise<Settled> = updateAdminPublicModel(CTX, model.id, {
        name: model.name,
        capability: "image",
        enabled: true,
        description: "",
        options: [
          {
            id: option.id,
            name: option.name,
            description: "",
            tags: [],
            sortOrder: 1,
            enabled: true,
            routes: [{ channelModelId, priority: 1, weight: 1, enabled: true }],
          },
        ],
      }).then(
        () => {
          outcome = { ok: true };
          return outcome;
        },
        (error: unknown) => {
          outcome = { ok: false, error };
          return outcome;
        },
      );

      await waitForXidLock(client, {
        xid,
        excludePid: selfPid,
        outcome: () => outcome,
        label: "updateAdminPublicModel",
      });
      await client.query("COMMIT");

      const settled = await pending;
      expect(settled.ok).toBe(false);
      if (!settled.ok) {
        expect(settled.error).toBeInstanceOf(AdminError);
        expect(settled.error).toMatchObject({ status: 422, code: "common.invalid_request" });
      }
      expect(await prisma.modelOption.count()).toBe(0);
      expect(await audits()).toHaveLength(0);
    } finally {
      await client.end().catch(() => {});
    }
  });

  it("删除对外模型：级联删除选项与线路并写审计（after=null）；删除后渠道模型与渠道可删；不存在 404", async () => {
    const { channel, channelModel, model, option, route } = await seedBoundGraph();
    await clearAudits();

    await expectAdminError(deleteAdminPublicModel(CTX, "mdl_missing"), 404, "admin.public_model_not_found");
    const result = await deleteAdminPublicModel(CTX, model.id);
    expect(result).toEqual({ id: model.id });
    expect(await prisma.publicModel.count()).toBe(0);
    expect(await prisma.modelOption.count()).toBe(0);
    expect(await prisma.executionRoute.count()).toBe(0);
    expect(await prisma.channelModel.count()).toBe(1);

    const logs = await audits();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      action: "public_model.delete",
      targetType: "public_model",
      targetId: model.id,
      after: null,
    });
    expect(logs[0]!.before).toEqual({
      code: model.code,
      name: model.name,
      capability: model.capability,
      enabled: model.enabled,
      sortOrder: model.sortOrder,
      description: model.description,
      options: [
        {
          id: option.id,
          name: option.name,
          description: option.description,
          tags: option.tags,
          sortOrder: option.sortOrder,
          enabled: option.enabled,
          routes: [
            {
              id: route.id,
              channelModelId: channelModel.id,
              priority: route.priority,
              weight: route.weight,
              enabled: route.enabled,
            },
          ],
        },
      ],
    });

    await deleteAdminChannelModel(CTX, channelModel.id);
    await deleteAdminChannel(CTX, channel.id);
    expect(await prisma.channel.count()).toBe(0);
  });
});

// ── 审计失败回滚 ──

describe.skipIf(!databaseTestsEnabled)("审计写入失败回滚（真实 PostgreSQL 库）", () => {
  it("新建渠道：审计失败时渠道不落库", async () => {
    mocks.auditFailAtCall = 1;
    await expect(createAdminChannel(CTX, channelInput())).rejects.toThrow("audit write failed");
    expect(await prisma.channel.count()).toBe(0);
    expect(await audits()).toHaveLength(0);
  });

  it("保存对外模型：审计失败时选项与线路变更整体回滚", async () => {
    const channel = await seedChannel();
    const cmA = await addChannelModel(channel.id, "img-a", "image");
    const cmB = await addChannelModel(channel.id, "img-b", "image");
    const { publicModel: model } = await createAdminPublicModel(CTX, {
      code: "rb",
      name: "RB",
      capability: "image",
    });
    const saved = (
      await updateAdminPublicModel(CTX, model.id, {
        name: "RB",
        capability: "image",
        enabled: true,
        description: "",
        options: [
          {
            name: "Old",
            description: "",
            tags: [],
            sortOrder: 1,
            enabled: true,
            routes: [{ channelModelId: cmA.id, priority: 1, weight: 1, enabled: true }],
          },
        ],
      })
    ).publicModel;
    await clearAudits();
    mocks.auditFailAtCall = 1;

    await expect(
      updateAdminPublicModel(CTX, model.id, {
        name: "RB2",
        capability: "image",
        enabled: true,
        description: "",
        options: [
          {
            name: "New",
            description: "",
            tags: [],
            sortOrder: 1,
            enabled: true,
            routes: [{ channelModelId: cmB.id, priority: 1, weight: 1, enabled: true }],
          },
        ],
      }),
    ).rejects.toThrow("audit write failed");

    const row = await prisma.publicModel.findUniqueOrThrow({
      where: { id: model.id },
      include: { options: { include: { executionRoutes: true } } },
    });
    expect(row.name).toBe("RB");
    expect(row.options).toHaveLength(1);
    expect(row.options[0]!.name).toBe("Old");
    expect(row.options[0]!.id).toBe(saved.options[0]!.id);
    expect(row.options[0]!.executionRoutes[0]!.channelModelId).toBe(cmA.id);
  });
});
