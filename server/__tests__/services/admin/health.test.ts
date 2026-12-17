/**
 * 管理后台系统健康（specs/platform/admin-console.md 规则 11 / D13）：
 * 合并就绪读数、进程内指标快照与只读运行统计（主机 / PostgreSQL / Redis / 后台处理 / 存储）；
 * 附加统计失败只置空对应字段，不影响就绪结论与接口整体返回。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  readReadiness: vi.fn(),
  readRuntimeSnapshot: vi.fn(),
  prismaQueryRaw: vi.fn(),
  databasePoolMax: vi.fn(),
  getRequestPathRedis: vi.fn(),
  storageRuntimeInfo: vi.fn(),
  getMediaPoolSnapshots: vi.fn(),
  getStorageGcLastRun: vi.fn(),
  statfs: vi.fn(),
}));

vi.mock("@server/services/health/readiness", () => ({
  readReadiness: mocks.readReadiness,
}));
vi.mock("@server/core/metrics", () => ({
  metrics: { readRuntimeSnapshot: mocks.readRuntimeSnapshot },
}));
vi.mock("@server/core/database/client", () => ({
  prisma: { $queryRaw: mocks.prismaQueryRaw },
}));
vi.mock("@server/core/database/pool", () => ({
  databasePoolMax: mocks.databasePoolMax,
}));
vi.mock("@server/core/redis/client", () => ({
  getRequestPathRedis: mocks.getRequestPathRedis,
}));
vi.mock("@server/services/storage/service", () => ({
  storageRuntimeInfo: mocks.storageRuntimeInfo,
}));
vi.mock("@server/services/storage/media-pool", () => ({
  getMediaPoolSnapshots: mocks.getMediaPoolSnapshots,
}));
vi.mock("@server/services/storage/gc", () => ({
  getStorageGcLastRun: mocks.getStorageGcLastRun,
}));
vi.mock("node:fs/promises", () => ({
  default: { statfs: mocks.statfs },
}));

import { getAdminHealth } from "@server/services/admin/health";

const CHECKS = {
  database: true,
  redis: true,
  worker: true,
  queueDepth: 12,
  mediaWorker: true,
  mediaQueueDepth: 3,
  storage: true,
};

const READINESS = {
  ready: true,
  checks: CHECKS,
  latencies: { databaseMs: 4, redisMs: 1 },
  queues: {
    task: { waiting: 5, active: 4, delayed: 3, failed: 2, completed: 10 },
    media: { waiting: 1, active: 1, delayed: 1, failed: 0, completed: 4 },
  },
};

const RUNTIME = {
  process: {
    startedAt: "2026-12-14T07:31:00.000Z",
    uptimeSeconds: 271_200,
    rssBytes: 412 * 1024 * 1024,
  },
  storageProbe: {
    ok: true,
    addressing: "path",
    responseOverrides: true,
    browserCors: false,
    clockSkewSeconds: 0.25,
  },
  processing: {
    mediaRejectedTotal: 7,
    storageGc: { runsOk: 2, runsPartial: 1, runsFailed: 0, reclaimedBytes: 12_345 },
  },
};

const REDIS_INFO = [
  "# Server",
  "redis_version:7.2.5",
  "uptime_in_seconds:3600",
  "# Memory",
  "used_memory:1048576",
  "used_memory_peak:2097152",
  "maxmemory:0",
  "maxmemory_policy:noeviction",
  "# Clients",
  "connected_clients:5",
  "blocked_clients:1",
  "# Stats",
  "instantaneous_ops_per_sec:42",
  "keyspace_hits:3",
  "keyspace_misses:1",
  "expired_keys:9",
  "evicted_keys:2",
  "# Keyspace",
  "db0:keys=10,expires=1,avg_ttl=0",
  "db1:keys=5,expires=0,avg_ttl=0",
].join("\r\n");

function mockDbQueries() {
  mocks.prismaQueryRaw.mockImplementation((strings: TemplateStringsArray) => {
    const sql = strings.join("");
    if (sql.includes("pg_stat_database")) {
      return Promise.resolve([
        {
          version: "16.3",
          size_bytes: BigInt(4096),
          xact_commit: BigInt(100),
          xact_rollback: BigInt(2),
          deadlocks: BigInt(1),
        },
      ]);
    }
    return Promise.resolve([
      { total: 6, active: 2, idle: 3, idle_in_transaction: 1 },
    ]);
  });
}

function mockHappyPath() {
  mocks.readReadiness.mockResolvedValue(READINESS);
  mocks.readRuntimeSnapshot.mockResolvedValue(RUNTIME);
  mockDbQueries();
  mocks.databasePoolMax.mockReturnValue(10);
  mocks.getRequestPathRedis.mockReturnValue({ info: vi.fn().mockResolvedValue(REDIS_INFO) });
  mocks.storageRuntimeInfo.mockReturnValue({ backend: "local", diskRoot: "/data/uploads" });
  mocks.statfs.mockResolvedValue({ bsize: 4096, blocks: 1000, bfree: 250, bavail: 200 });
  mocks.getMediaPoolSnapshots.mockReturnValue([
    { pool: "ffmpeg_heavy", active: 1, pending: 2, capacity: 2 },
    { pool: "ffmpeg_light", active: 0, pending: 0, capacity: 2 },
    { pool: "sharp", active: 2, pending: 0, capacity: 4 },
  ]);
  mocks.getStorageGcLastRun.mockReturnValue({
    completedAt: "2026-12-17T04:00:00.000Z",
    result: "partial",
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockHappyPath();
});

describe("getAdminHealth", () => {
  it("合并就绪读数、延迟、运行统计与存储探测", async () => {
    const result = await getAdminHealth();

    expect(mocks.readReadiness).toHaveBeenCalledTimes(1);
    expect(mocks.readRuntimeSnapshot).toHaveBeenCalledTimes(1);
    expect(result.ready).toBe(true);
    expect(result.checks).toEqual(CHECKS);
    expect(result.latencies).toEqual({ databaseMs: 4, redisMs: 1 });
    expect(result.process).toEqual({
      ...RUNTIME.process,
      nodeVersion: process.version,
    });
    expect(result.host).toMatchObject({
      pid: process.pid,
      platform: process.platform,
      arch: process.arch,
    });
    expect(result.host.heapUsedBytes).toBeGreaterThan(0);
    expect(result.host.memoryTotalBytes).toBeGreaterThan(0);
    if (process.platform === "win32") expect(result.host.loadAverage).toBeNull();
    expect(result.database).toEqual({
      version: "16.3",
      sizeBytes: 4096,
      connectionsTotal: 6,
      connectionsActive: 2,
      connectionsIdle: 3,
      connectionsIdleInTransaction: 1,
      poolMax: 10,
      transactions: 100,
      rollbacks: 2,
      deadlocks: 1,
    });
    expect(result.redis).toEqual({
      version: "7.2.5",
      uptimeSeconds: 3600,
      usedMemoryBytes: 1_048_576,
      peakMemoryBytes: 2_097_152,
      maxMemoryBytes: null,
      maxMemoryPolicy: "noeviction",
      connectedClients: 5,
      blockedClients: 1,
      keys: 15,
      opsPerSecond: 42,
      hitRate: 0.75,
      expiredKeys: 9,
      evictedKeys: 2,
    });
    expect(result.processing).toEqual({
      taskQueue: READINESS.queues.task,
      mediaQueue: READINESS.queues.media,
      mediaPools: [
        { pool: "ffmpeg_heavy", active: 1, pending: 2, capacity: 2 },
        { pool: "ffmpeg_light", active: 0, pending: 0, capacity: 2 },
        { pool: "sharp", active: 2, pending: 0, capacity: 4 },
      ],
      mediaRejectedTotal: 7,
      storageGc: {
        runsOk: 2,
        runsPartial: 1,
        runsFailed: 0,
        reclaimedBytes: 12_345,
        lastRunAt: "2026-12-17T04:00:00.000Z",
        lastResult: "partial",
      },
    });
    expect(result.storage).toEqual({
      backend: "local",
      disk: {
        totalBytes: 4_096_000,
        usedBytes: 3_072_000,
        availableBytes: 819_200,
        usagePercent: 75,
      },
    });
    expect(result.storageProbe).toEqual(RUNTIME.storageProbe);
    expect(Number.isNaN(Date.parse(result.generatedAt))).toBe(false);
  });

  it("未就绪与附加统计失败时逐项置空，不冒充 0、不改变就绪结论", async () => {
    const checks = {
      database: false,
      redis: false,
      worker: false,
      queueDepth: null,
      mediaWorker: false,
      mediaQueueDepth: null,
      storage: false,
    };
    mocks.readReadiness.mockResolvedValue({
      ready: false,
      checks,
      latencies: { databaseMs: 2_000, redisMs: 1_000 },
      queues: { task: null, media: null },
    });
    mocks.readRuntimeSnapshot.mockRejectedValue(new Error("metrics unavailable"));
    mocks.prismaQueryRaw.mockRejectedValue(new Error("db down"));
    mocks.databasePoolMax.mockImplementation(() => {
      throw new Error("bad env");
    });
    mocks.getRequestPathRedis.mockReturnValue({
      info: vi.fn().mockRejectedValue(new Error("INFO disabled")),
    });
    mocks.storageRuntimeInfo.mockReturnValue({ backend: "s3", diskRoot: null });
    mocks.getMediaPoolSnapshots.mockImplementation(() => {
      throw new Error("pool unavailable");
    });
    mocks.getStorageGcLastRun.mockReturnValue(null);

    const result = await getAdminHealth();

    expect(result.ready).toBe(false);
    expect(result.checks).toEqual(checks);
    expect(result.latencies).toEqual({ databaseMs: 2000, redisMs: 1000 });
    expect(result.process).toMatchObject({
      startedAt: null,
      uptimeSeconds: null,
      rssBytes: null,
    });
    expect(result.storageProbe).toEqual({
      ok: null,
      addressing: null,
      responseOverrides: null,
      browserCors: null,
      clockSkewSeconds: null,
    });
    expect(result.database).toEqual({
      version: null,
      sizeBytes: null,
      connectionsTotal: null,
      connectionsActive: null,
      connectionsIdle: null,
      connectionsIdleInTransaction: null,
      poolMax: null,
      transactions: null,
      rollbacks: null,
      deadlocks: null,
    });
    expect(result.redis).toEqual({
      version: null,
      uptimeSeconds: null,
      usedMemoryBytes: null,
      peakMemoryBytes: null,
      maxMemoryBytes: null,
      maxMemoryPolicy: null,
      connectedClients: null,
      blockedClients: null,
      keys: null,
      opsPerSecond: null,
      hitRate: null,
      expiredKeys: null,
      evictedKeys: null,
    });
    expect(result.processing).toEqual({
      taskQueue: null,
      mediaQueue: null,
      mediaPools: [],
      mediaRejectedTotal: null,
      storageGc: {
        runsOk: 0,
        runsPartial: 0,
        runsFailed: 0,
        reclaimedBytes: 0,
        lastRunAt: null,
        lastResult: null,
      },
    });
    expect(result.storage).toEqual({ backend: "s3", disk: null });
    expect(mocks.statfs).not.toHaveBeenCalled();
  });

  it("Redis 未初始化时返回空统计；maxmemory=0 视为未设上限", async () => {
    mocks.getRequestPathRedis.mockReturnValue(null);
    const withoutRedis = await getAdminHealth();
    expect(withoutRedis.redis.connectedClients).toBeNull();
    expect(withoutRedis.redis.version).toBeNull();

    mocks.getRequestPathRedis.mockReturnValue({ info: vi.fn().mockResolvedValue(REDIS_INFO) });
    const result = await getAdminHealth();
    expect(result.redis.maxMemoryBytes).toBeNull();

    mocks.getRequestPathRedis.mockReturnValue({
      info: vi.fn().mockResolvedValue(REDIS_INFO.replace("maxmemory:0", "maxmemory:4194304")),
    });
    const limited = await getAdminHealth();
    expect(limited.redis.maxMemoryBytes).toBe(4_194_304);
  });
});
