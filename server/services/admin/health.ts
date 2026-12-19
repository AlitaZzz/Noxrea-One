/**
 * 管理后台系统健康页（specs/platform/admin-console.md 规则 11 / D12，展示范围按 D13 修订）。
 *
 * 复用 `readReadiness()`（口径见 observability-baseline 规则 1）与进程内指标快照，
 * 并补充只读运行统计：主机与进程、PostgreSQL、Redis、队列分解 / 媒体池 / GC、存储启动探测。
 * 不依赖 `/metrics` 的启停与 token，不新增指标，不新增数据库表；附加统计失败只置空
 * 对应字段，不影响就绪结论与接口整体返回。
 */
import os from "node:os";

import type { AdminStorageBackend } from "@leosa/shared/admin";

import { prisma } from "@server/core/database/client";
import { databasePoolMax } from "@server/core/database/pool";
import { metrics, type GcResult, type RuntimeMetricsSnapshot } from "@server/core/metrics";
import { getRequestPathRedis } from "@server/core/redis/client";
import { readReadiness, type ReadyChecks } from "@server/services/health/readiness";
import {
  getMediaPoolSnapshots,
  type MediaPoolName,
  type MediaPoolSnapshot,
} from "@server/services/storage/media-pool";

import { toNumber, withTimeout } from "./stats-util";
import {
  readAdminGcLastRun,
  readAdminStorageRuntime,
  type AdminStorageDisk,
} from "./storage-runtime";

/** 附加只读统计的短超时：单项超时置空，不拖慢健康检查 */
const STAT_QUERY_TIMEOUT_MS = 1_500;
const REDIS_INFO_TIMEOUT_MS = 1_000;

export interface AdminHealthLatencies {
  databaseMs: number | null;
  redisMs: number | null;
}

export interface AdminHealthHost {
  hostname: string;
  pid: number;
  platform: string;
  arch: string;
  cpuCount: number;
  /** 进程启动以来平均 CPU 占用（单核百分比，多核可超过 100） */
  cpuPercent: number | null;
  /** 平台不支持时为 null（如 Windows） */
  loadAverage: [number, number, number] | null;
  memoryTotalBytes: number | null;
  memoryAvailableBytes: number | null;
  heapUsedBytes: number | null;
  heapTotalBytes: number | null;
  externalBytes: number | null;
}

export interface AdminHealthDatabase {
  version: string | null;
  sizeBytes: number | null;
  /** pg_stat_activity 全库口径（含其他实例与运维连接） */
  connectionsTotal: number | null;
  connectionsActive: number | null;
  connectionsIdle: number | null;
  connectionsIdleInTransaction: number | null;
  /** 本实例连接池上限（DATABASE_POOL_MAX） */
  poolMax: number | null;
  /** pg_stat_database 累计口径 */
  transactions: number | null;
  rollbacks: number | null;
  deadlocks: number | null;
}

export interface AdminHealthRedis {
  version: string | null;
  uptimeSeconds: number | null;
  usedMemoryBytes: number | null;
  peakMemoryBytes: number | null;
  /** INFO maxmemory 为 0 时表示未设上限，按 null 返回 */
  maxMemoryBytes: number | null;
  maxMemoryPolicy: string | null;
  connectedClients: number | null;
  blockedClients: number | null;
  keys: number | null;
  opsPerSecond: number | null;
  /** keyspace_hits / (keyspace_hits + keyspace_misses)；无访问样本时为 null */
  hitRate: number | null;
  expiredKeys: number | null;
  evictedKeys: number | null;
}

export interface AdminHealthQueueBreakdown {
  waiting: number | null;
  active: number | null;
  delayed: number | null;
  failed: number | null;
  completed: number | null;
}

export interface AdminHealthMediaPool extends MediaPoolSnapshot {
  pool: MediaPoolName;
}

export interface AdminHealthStorageGc {
  runsOk: number;
  runsPartial: number;
  runsFailed: number;
  reclaimedBytes: number;
  /** 进程内最近一次 GC 周期；重启后为 null */
  lastRunAt: string | null;
  lastResult: GcResult | null;
}

export interface AdminHealthProcessing {
  taskQueue: AdminHealthQueueBreakdown | null;
  mediaQueue: AdminHealthQueueBreakdown | null;
  mediaPools: AdminHealthMediaPool[];
  mediaRejectedTotal: number | null;
  storageGc: AdminHealthStorageGc;
}

export interface AdminHealthStorage {
  backend: AdminStorageBackend | null;
  /** 仅 local 后端提供（数据目录所在磁盘）；s3 后端或读取失败时为 null */
  disk: AdminStorageDisk | null;
}

export interface AdminHealthResponse {
  generatedAt: string;
  ready: boolean;
  checks: ReadyChecks;
  latencies: AdminHealthLatencies;
  process: {
    startedAt: string | null;
    uptimeSeconds: number | null;
    rssBytes: number | null;
    nodeVersion: string;
  };
  host: AdminHealthHost;
  database: AdminHealthDatabase;
  redis: AdminHealthRedis;
  processing: AdminHealthProcessing;
  storage: AdminHealthStorage;
  storageProbe: {
    ok: boolean | null;
    addressing: string | null;
    responseOverrides: boolean | null;
    browserCors: boolean | null;
    clockSkewSeconds: number | null;
  };
}

function emptyRuntimeSnapshot(): RuntimeMetricsSnapshot {
  return {
    process: { startedAt: null, uptimeSeconds: null, rssBytes: null },
    storageProbe: {
      ok: null,
      addressing: null,
      responseOverrides: null,
      browserCors: null,
      clockSkewSeconds: null,
    },
    processing: {
      mediaRejectedTotal: null,
      storageGc: { runsOk: 0, runsPartial: 0, runsFailed: 0, reclaimedBytes: 0 },
    },
  };
}

function toText(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

// ── 主机与进程 ──

function safeHostname(): string {
  try {
    return os.hostname();
  } catch {
    return "";
  }
}

function safeCpuCount(): number {
  try {
    return os.cpus().length;
  } catch {
    return 0;
  }
}

function collectHostStats(): AdminHealthHost {
  const fallback: AdminHealthHost = {
    hostname: safeHostname(),
    pid: process.pid,
    platform: process.platform,
    arch: process.arch,
    cpuCount: safeCpuCount(),
    cpuPercent: null,
    loadAverage: null,
    memoryTotalBytes: null,
    memoryAvailableBytes: null,
    heapUsedBytes: null,
    heapTotalBytes: null,
    externalBytes: null,
  };

  try {
    const memory = process.memoryUsage();
    const cpu = process.cpuUsage();
    const uptimeSeconds = process.uptime();
    const cpuPercent =
      uptimeSeconds > 0
        ? Math.round(((cpu.user + cpu.system) / (uptimeSeconds * 1_000_000)) * 1000) / 10
        : null;

    let loadAverage: [number, number, number] | null = null;
    if (process.platform !== "win32") {
      const [one, five, fifteen] = os.loadavg();
      if ([one, five, fifteen].every(Number.isFinite)) loadAverage = [one, five, fifteen];
    }

    return {
      ...fallback,
      cpuPercent: cpuPercent !== null && Number.isFinite(cpuPercent) ? cpuPercent : null,
      loadAverage,
      memoryTotalBytes: os.totalmem(),
      memoryAvailableBytes: os.freemem(),
      heapUsedBytes: memory.heapUsed,
      heapTotalBytes: memory.heapTotal,
      externalBytes: memory.external,
    };
  } catch {
    return fallback;
  }
}

// ── PostgreSQL ──

interface DatabaseMetaRow {
  version: unknown;
  size_bytes: unknown;
  xact_commit: unknown;
  xact_rollback: unknown;
  deadlocks: unknown;
}

interface DatabaseConnectionsRow {
  total: unknown;
  active: unknown;
  idle: unknown;
  idle_in_transaction: unknown;
}

async function collectDatabaseStats(): Promise<AdminHealthDatabase> {
  const [metaRows, connectionRows, poolMax] = await Promise.all([
    withTimeout(
      Promise.resolve(
        prisma.$queryRaw<DatabaseMetaRow[]>`
          SELECT current_setting('server_version') AS version,
                 pg_database_size(current_database()) AS size_bytes,
                 s.xact_commit, s.xact_rollback, s.deadlocks
          FROM pg_stat_database s
          WHERE s.datname = current_database()
        `,
      ),
      STAT_QUERY_TIMEOUT_MS,
    ).catch(() => [] as DatabaseMetaRow[]),
    withTimeout(
      Promise.resolve(
        prisma.$queryRaw<DatabaseConnectionsRow[]>`
          SELECT count(*)::int AS total,
                 count(*) FILTER (WHERE state = 'active')::int AS active,
                 count(*) FILTER (WHERE state = 'idle')::int AS idle,
                 count(*) FILTER (WHERE state = 'idle in transaction')::int AS idle_in_transaction
          FROM pg_stat_activity
          WHERE datname = current_database()
        `,
      ),
      STAT_QUERY_TIMEOUT_MS,
    ).catch(() => [] as DatabaseConnectionsRow[]),
    Promise.resolve()
      .then(() => databasePoolMax())
      .catch(() => null),
  ]);

  const meta = metaRows[0];
  const connections = connectionRows[0];
  return {
    version: toText(meta?.version),
    sizeBytes: toNumber(meta?.size_bytes),
    connectionsTotal: toNumber(connections?.total),
    connectionsActive: toNumber(connections?.active),
    connectionsIdle: toNumber(connections?.idle),
    connectionsIdleInTransaction: toNumber(connections?.idle_in_transaction),
    poolMax,
    transactions: toNumber(meta?.xact_commit),
    rollbacks: toNumber(meta?.xact_rollback),
    deadlocks: toNumber(meta?.deadlocks),
  };
}

// ── Redis ──

function emptyRedisStats(): AdminHealthRedis {
  return {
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
  };
}

function parseRedisInfo(raw: string): Map<string, string> {
  const fields = new Map<string, string>();
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf(":");
    if (separator <= 0) continue;
    fields.set(trimmed.slice(0, separator), trimmed.slice(separator + 1));
  }
  return fields;
}

function infoNumber(fields: Map<string, string>, key: string): number | null {
  const raw = fields.get(key);
  if (raw === undefined) return null;
  return toNumber(raw);
}

function infoText(fields: Map<string, string>, key: string): string | null {
  const raw = fields.get(key);
  return raw !== undefined && raw !== "" ? raw : null;
}

function infoKeys(fields: Map<string, string>): number | null {
  let keys: number | null = null;
  for (const [field, value] of fields) {
    if (!/^db\d+$/.test(field)) continue;
    const matched = /(?:^|,)keys=(\d+)/.exec(value);
    if (!matched) continue;
    keys = (keys ?? 0) + Number(matched[1]);
  }
  return keys;
}

async function collectRedisStats(): Promise<AdminHealthRedis> {
  const client = getRequestPathRedis();
  if (!client) return emptyRedisStats();
  try {
    const raw = await withTimeout(client.info(), REDIS_INFO_TIMEOUT_MS);
    const fields = parseRedisInfo(raw);
    const hits = infoNumber(fields, "keyspace_hits");
    const misses = infoNumber(fields, "keyspace_misses");
    const accesses = hits !== null && misses !== null ? hits + misses : null;
    const maxMemory = infoNumber(fields, "maxmemory");

    return {
      version: infoText(fields, "redis_version"),
      uptimeSeconds: infoNumber(fields, "uptime_in_seconds"),
      usedMemoryBytes: infoNumber(fields, "used_memory"),
      peakMemoryBytes: infoNumber(fields, "used_memory_peak"),
      maxMemoryBytes: maxMemory !== null && maxMemory > 0 ? maxMemory : null,
      maxMemoryPolicy: infoText(fields, "maxmemory_policy"),
      connectedClients: infoNumber(fields, "connected_clients"),
      blockedClients: infoNumber(fields, "blocked_clients"),
      keys: infoKeys(fields),
      opsPerSecond: infoNumber(fields, "instantaneous_ops_per_sec"),
      hitRate: hits !== null && accesses !== null && accesses > 0 ? hits / accesses : null,
      expiredKeys: infoNumber(fields, "expired_keys"),
      evictedKeys: infoNumber(fields, "evicted_keys"),
    };
  } catch {
    return emptyRedisStats();
  }
}

// ── 汇总 ──

function collectMediaPools(): AdminHealthMediaPool[] {
  try {
    return getMediaPoolSnapshots().map((pool) => ({ ...pool }));
  } catch {
    return [];
  }
}

export async function getAdminHealth(): Promise<AdminHealthResponse> {
  const [readiness, runtimeResult, database, redis, storage] = await Promise.all([
    readReadiness(),
    metrics.readRuntimeSnapshot().catch(() => null),
    collectDatabaseStats(),
    collectRedisStats(),
    readAdminStorageRuntime(),
  ]);
  const runtime = runtimeResult ?? emptyRuntimeSnapshot();
  const lastRun = readAdminGcLastRun();

  return {
    generatedAt: new Date().toISOString(),
    ready: readiness.ready,
    checks: readiness.checks,
    latencies: {
      databaseMs: readiness.latencies.databaseMs,
      redisMs: readiness.latencies.redisMs,
    },
    process: {
      startedAt: runtime.process.startedAt,
      uptimeSeconds: runtime.process.uptimeSeconds,
      rssBytes: runtime.process.rssBytes,
      nodeVersion: process.version,
    },
    host: collectHostStats(),
    database,
    redis,
    processing: {
      taskQueue: readiness.queues.task,
      mediaQueue: readiness.queues.media,
      mediaPools: collectMediaPools(),
      mediaRejectedTotal: runtime.processing.mediaRejectedTotal,
      storageGc: {
        ...runtime.processing.storageGc,
        lastRunAt: lastRun?.completedAt ?? null,
        lastResult: lastRun?.result ?? null,
      },
    },
    storage,
    storageProbe: runtime.storageProbe,
  };
}
