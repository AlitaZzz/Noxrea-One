/**
 * 管理后台「灵感来源」服务（specs/platform/inspiration-hub.md 规则 1 / 3 / 5 / 6 / 7）。
 *
 * - 来源 CRUD、启停、手动同步、只读试抓取、运行记录与只读条目视图；
 * - 所有写操作与审计同事务（审计失败业务回滚）；审计摘要只含脱敏 URL（主机 + 路径），
 *   不记录抓取正文、凭据、查询串或堆栈；
 * - 手动同步先取来源行锁再检查活跃运行，数据库部分唯一索引兜底并发争用；
 * - 新建启用立即创建 create 运行并入队；停用置 next_sync_at = null；重新启用置 next_sync_at = now
 *   由调度器下一 tick 认领（不立即入队）；删除先级联删 DB 提交后回收封面对象。
 */
import {
  INSPIRATION_DEFAULT_INTERVAL_MINUTES,
  INSPIRATION_TEST_FETCH_PREVIEW_COUNT,
  inspirationCoverUrl,
  isInspirationCoverStatus,
  isInspirationMode,
  isInspirationRunStatus,
  isInspirationRunTrigger,
  isInspirationSourceKind,
  normalizeInspirationSourceConfig,
  normalizeInspirationSourceDefaults,
  validateInspirationSourceInput,
  type InspirationAdminEntryListResponse,
  type InspirationAdminEntryRecord,
  type InspirationCoverStatus,
  type InspirationIntervalMinutes,
  type InspirationMode,
  type InspirationNormalizedEntry,
  type InspirationRunStatus,
  type InspirationRunTrigger,
  type InspirationSourceConfig,
  type InspirationSourceDefaults,
  type InspirationSourceDeleteResponse,
  type InspirationSourceKind,
  type InspirationSourceListResponse,
  type InspirationSourceRecord,
  type InspirationSourceWriteInput,
  type InspirationSyncRunListResponse,
  type InspirationSyncRunRecord,
  type InspirationSyncStartResponse,
  type InspirationTestFetchPreview,
  type InspirationTestFetchResult,
} from "@leosa/shared/inspirations";

import { prisma } from "@server/core/database/client";
import { INSPIRATION_SYNC_RUNS_ACTIVE_SOURCE_KEY } from "@server/core/database/constraint-names";
import { isUniqueConstraintViolation } from "@server/core/database/errors";
import { withTransaction } from "@server/core/database/transaction";
import type {
  AdminInspirationEntriesQuery,
  AdminInspirationSourceWriteBody,
} from "@server/schemas/inspirations";
import { createInspirationAdapterDeps } from "@server/services/inspiration/adapter-deps";
import { runInspirationAdapter } from "@server/services/inspiration/adapters";
import { INSPIRATION_RUN_TIMEOUT_MS } from "@server/services/inspiration/constants";
import {
  coverKeyVersion,
  deleteSourceCoverObjectsBestEffort,
} from "@server/services/inspiration/cover";
import {
  InspirationFetchError,
  inspirationErrorCodeOf,
  type InspirationFetchErrorCode,
} from "@server/services/inspiration/errors";
import { summarizeUrlForAudit } from "@server/services/inspiration/http";
import { newInspirationRunId, newInspirationSourceId } from "@server/services/inspiration/ids";
import { ensureInspirationSyncJobBestEffort } from "@server/services/inspiration/queue";
import {
  parseEntryTags,
  parseLastError,
  parseSourceConfig,
  parseSourceDefaults,
  serializeSourceConfig,
  serializeSourceDefaults,
} from "@server/services/inspiration/source-data";
import { checkInspirationTestFetchLimit } from "@server/services/inspiration/test-fetch-limiter";

import { writeAdminAuditTx } from "./audit";
import type { AdminWriteContext } from "./context";
import { AdminError } from "./errors";

const RUN_ORDER = [{ createdAt: "desc" as const }, { id: "desc" as const }];

const SOURCE_INCLUDE = {
  _count: { select: { entries: true } },
  syncRuns: { take: 1, orderBy: RUN_ORDER },
} as const;

interface SourceRow {
  id: string;
  name: string;
  kind: string;
  config: string;
  enabled: boolean;
  intervalMinutes: number;
  defaults: string;
  lastAttemptAt: Date | null;
  lastSuccessAt: Date | null;
  nextSyncAt: Date | null;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface RunRow {
  id: string;
  sourceId: string;
  trigger: string;
  status: string;
  startedAt: Date | null;
  finishedAt: Date | null;
  durationMs: number | null;
  created: number;
  updated: number;
  skipped: number;
  absent: number;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: Date;
}

interface AuditableSource {
  name: string;
  kind: InspirationSourceKind;
  enabled: boolean;
  intervalMinutes: number;
  defaults: InspirationSourceDefaults;
  config: InspirationSourceConfig;
}

function normalizedKind(raw: string): InspirationSourceKind {
  return isInspirationSourceKind(raw) ? raw : "json_feed";
}

function normalizedTrigger(raw: string): InspirationRunTrigger {
  return isInspirationRunTrigger(raw) ? raw : "manual";
}

function normalizedRunStatus(raw: string): InspirationRunStatus {
  return isInspirationRunStatus(raw) ? raw : "failed";
}

function normalizedMode(raw: string): InspirationMode {
  return isInspirationMode(raw) ? raw : "image";
}

function normalizedCoverStatus(raw: string): InspirationCoverStatus {
  return isInspirationCoverStatus(raw) ? raw : "none";
}

function isoDate(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function toRunRecord(row: RunRow): InspirationSyncRunRecord {
  return {
    id: row.id,
    sourceId: row.sourceId,
    trigger: normalizedTrigger(row.trigger),
    status: normalizedRunStatus(row.status),
    startedAt: isoDate(row.startedAt),
    finishedAt: isoDate(row.finishedAt),
    durationMs: row.durationMs,
    created: row.created,
    updated: row.updated,
    skipped: row.skipped,
    absent: row.absent,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt.toISOString(),
  };
}

function toSourceRecord(
  row: SourceRow,
  entryCount: number,
  lastRun: RunRow | null,
): InspirationSourceRecord {
  const kind = normalizedKind(row.kind);
  return {
    id: row.id,
    name: row.name,
    kind,
    config: parseSourceConfig(row.config, kind),
    enabled: row.enabled,
    intervalMinutes: row.intervalMinutes,
    defaults: parseSourceDefaults(row.defaults),
    lastAttemptAt: isoDate(row.lastAttemptAt),
    lastSuccessAt: isoDate(row.lastSuccessAt),
    nextSyncAt: isoDate(row.nextSyncAt),
    lastError: parseLastError(row.lastError),
    entryCount,
    lastRun: lastRun ? toRunRecord(lastRun) : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function auditableFromRow(row: SourceRow): AuditableSource {
  const kind = normalizedKind(row.kind);
  return {
    name: row.name,
    kind,
    enabled: row.enabled,
    intervalMinutes: row.intervalMinutes,
    defaults: parseSourceDefaults(row.defaults),
    config: parseSourceConfig(row.config, kind),
  };
}

/** 审计摘要：名称 / 类型 / 启用 / 间隔 / 默认值 + 当前类型配置 URL 的主机与路径（去凭据与查询串） */
function sourceAuditSummary(source: AuditableSource): Record<string, unknown> {
  const config: Record<string, string | null | Array<string | null>> = {};
  if (source.kind === "seedance_cases") {
    config.casesUrl = summarizeUrlForAudit(source.config.casesUrl);
    config.taxonomyUrl = summarizeUrlForAudit(source.config.taxonomyUrl);
  } else if (source.kind === "haohaoxue_prompts") {
    config.pageUrl = summarizeUrlForAudit(source.config.pageUrl);
  } else if (source.kind === "youmind_readmes") {
    config.readmeUrls = (source.config.readmeUrls ?? []).map((url) => summarizeUrlForAudit(url));
  } else {
    config.feedUrl = summarizeUrlForAudit(source.config.feedUrl);
  }
  return {
    name: source.name,
    kind: source.kind,
    enabled: source.enabled,
    intervalMinutes: source.intervalMinutes,
    defaults: source.defaults,
    config,
  };
}

interface NormalizedWrite {
  name: string;
  kind: InspirationSourceKind;
  config: InspirationSourceConfig;
  enabled: boolean;
  intervalMinutes: InspirationIntervalMinutes;
  defaults: InspirationSourceDefaults;
}

/** 将传输体归一为校验输入 → 共享校验产出字段级错误 → 规范化保存值 */
function validateAndNormalizeWrite(body: AdminInspirationSourceWriteBody): NormalizedWrite {
  const defaultsRaw = body.defaults ?? {};
  const input: InspirationSourceWriteInput = {
    name: body.name ?? "",
    kind: (body.kind ?? "") as InspirationSourceKind,
    config: body.config ?? {},
    enabled: body.enabled ?? true,
    intervalMinutes: (body.intervalMinutes === undefined
      ? INSPIRATION_DEFAULT_INTERVAL_MINUTES
      : body.intervalMinutes) as number,
    defaults: {
      mode: (defaultsRaw.mode === undefined ? "image" : defaultsRaw.mode) as InspirationMode,
      category: defaultsRaw.category ?? "",
      tags: defaultsRaw.tags ?? [],
      credit: defaultsRaw.credit ?? "",
      license: defaultsRaw.license ?? "",
    },
  };

  const issues = validateInspirationSourceInput(input);
  if (issues.length > 0) {
    throw new AdminError(422, "inspiration.validation_failed", {
      fields: issues.map((issue) => `${issue.field}:${issue.code}`),
    });
  }

  const kind = input.kind;
  return {
    name: input.name.trim(),
    kind,
    config: normalizeInspirationSourceConfig(kind, input.config),
    enabled: input.enabled,
    intervalMinutes: input.intervalMinutes as InspirationIntervalMinutes,
    defaults: normalizeInspirationSourceDefaults(input.defaults),
  };
}

async function getSourceRecordById(id: string): Promise<InspirationSourceRecord> {
  const row = await prisma.inspirationSource.findUnique({
    where: { id },
    include: SOURCE_INCLUDE,
  });
  if (!row) throw new AdminError(404, "inspiration.source_not_found");
  return toSourceRecord(row, row._count.entries, row.syncRuns[0] ?? null);
}

// ── 来源列表 / 新建 / 编辑启停 / 删除 ──

export async function listAdminInspirationSources(): Promise<InspirationSourceListResponse> {
  const rows = await prisma.inspirationSource.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    include: SOURCE_INCLUDE,
  });
  return {
    sources: rows.map((row) =>
      toSourceRecord(row, row._count.entries, row.syncRuns[0] ?? null),
    ),
  };
}

export async function createAdminInspirationSource(
  ctx: AdminWriteContext,
  body: AdminInspirationSourceWriteBody,
): Promise<InspirationSourceRecord> {
  const input = validateAndNormalizeWrite(body);
  const summary = sourceAuditSummary(input);

  const { id, runId } = await withTransaction(async (tx) => {
    const sourceId = newInspirationSourceId();
    const now = new Date();
    // 新建启用立即创建 create 运行；同时把下次常规周期排在触发时刻 + interval，
    // 成功后 Tx2 仍按 finished_at + interval 推进（晚于当前值）。
    const nextSyncAt = input.enabled
      ? new Date(now.getTime() + input.intervalMinutes * 60_000)
      : null;
    await tx.inspirationSource.create({
      data: {
        id: sourceId,
        name: input.name,
        kind: input.kind,
        config: serializeSourceConfig(input.config),
        enabled: input.enabled,
        intervalMinutes: input.intervalMinutes,
        defaults: serializeSourceDefaults(input.defaults),
        nextSyncAt,
      },
    });
    let createdRunId: string | null = null;
    if (input.enabled) {
      createdRunId = newInspirationRunId();
      await tx.inspirationSyncRun.create({
        data: {
          id: createdRunId,
          sourceId,
          trigger: "create",
          status: "queued",
        },
      });
    }
    await writeAdminAuditTx(tx, {
      operatorId: ctx.operatorId,
      action: "inspiration_source.create",
      targetType: "inspiration_source",
      targetId: sourceId,
      before: null,
      after: summary,
      ip: ctx.ip,
    });
    return { id: sourceId, runId: createdRunId };
  });

  if (runId) await ensureInspirationSyncJobBestEffort(runId);
  return getSourceRecordById(id);
}

export async function updateAdminInspirationSource(
  ctx: AdminWriteContext,
  id: string,
  body: AdminInspirationSourceWriteBody,
): Promise<InspirationSourceRecord> {
  const input = validateAndNormalizeWrite(body);
  const afterSummary = sourceAuditSummary(input);

  await withTransaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM inspiration_sources WHERE id = ${id} FOR UPDATE
    `;
    if (locked.length === 0) throw new AdminError(404, "inspiration.source_not_found");
    const prev = await tx.inspirationSource.findUnique({ where: { id } });
    if (!prev) throw new AdminError(404, "inspiration.source_not_found");

    const beforeSummary = sourceAuditSummary(auditableFromRow(prev));
    const now = new Date();
    let nextSyncAt: Date | null;
    if (!input.enabled) {
      // 停用：立即隐藏前台并取消待执行调度（排队 / 运行中的运行由 Worker 复查后标 skipped）
      nextSyncAt = null;
    } else if (!prev.enabled) {
      // 停用 → 启用：不立即入队，置 now 由调度器下一 tick 认领
      nextSyncAt = now;
    } else {
      nextSyncAt = prev.nextSyncAt ?? now;
    }

    let action: "inspiration_source.update" | "inspiration_source.enable" | "inspiration_source.disable";
    if (!prev.enabled && input.enabled) action = "inspiration_source.enable";
    else if (prev.enabled && !input.enabled) action = "inspiration_source.disable";
    else action = "inspiration_source.update";

    await tx.inspirationSource.update({
      where: { id },
      data: {
        name: input.name,
        kind: input.kind,
        config: serializeSourceConfig(input.config),
        enabled: input.enabled,
        intervalMinutes: input.intervalMinutes,
        defaults: serializeSourceDefaults(input.defaults),
        nextSyncAt,
      },
    });
    await writeAdminAuditTx(tx, {
      operatorId: ctx.operatorId,
      action,
      targetType: "inspiration_source",
      targetId: id,
      before: beforeSummary,
      after: afterSummary,
      ip: ctx.ip,
    });
  });

  return getSourceRecordById(id);
}

export async function deleteAdminInspirationSource(
  ctx: AdminWriteContext,
  id: string,
): Promise<InspirationSourceDeleteResponse> {
  const result = await withTransaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM inspiration_sources WHERE id = ${id} FOR UPDATE
    `;
    if (locked.length === 0) throw new AdminError(404, "inspiration.source_not_found");
    const prev = await tx.inspirationSource.findUnique({ where: { id } });
    if (!prev) throw new AdminError(404, "inspiration.source_not_found");

    const removedEntries = await tx.inspirationEntry.count({ where: { sourceId: id } });
    await tx.inspirationSource.delete({ where: { id } });
    await writeAdminAuditTx(tx, {
      operatorId: ctx.operatorId,
      action: "inspiration_source.delete",
      targetType: "inspiration_source",
      targetId: id,
      before: sourceAuditSummary(auditableFromRow(prev)),
      after: null,
      ip: ctx.ip,
    });
    return { id, removedEntries };
  });

  // 先删 DB（已提交），提交后回收该来源前缀封面对象；失败由 24h 孤立封面清理兜底
  await deleteSourceCoverObjectsBestEffort(id);
  return result;
}

// ── 手动同步 ──

export async function startAdminInspirationSourceSync(
  ctx: AdminWriteContext,
  id: string,
): Promise<InspirationSyncStartResponse> {
  const runId = await withTransaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM inspiration_sources WHERE id = ${id} FOR UPDATE
    `;
    if (locked.length === 0) throw new AdminError(404, "inspiration.source_not_found");
    const source = await tx.inspirationSource.findUnique({ where: { id } });
    if (!source) throw new AdminError(404, "inspiration.source_not_found");

    const active = await tx.inspirationSyncRun.findFirst({
      where: { sourceId: id, status: { in: ["queued", "running"] } },
      select: { id: true },
    });
    if (active) throw new AdminError(409, "inspiration.source_busy");

    // 手动同步重置并重试 failed 封面（尝试计数清零；地址变化 / 手动在 Worker decideCover 同样清零）
    await tx.inspirationEntry.updateMany({
      where: { sourceId: id, coverStatus: "failed" },
      data: { coverAttempts: 0 },
    });

    const createdRunId = newInspirationRunId();
    try {
      await tx.inspirationSyncRun.create({
        data: {
          id: createdRunId,
          sourceId: id,
          trigger: "manual",
          status: "queued",
        },
      });
    } catch (err) {
      if (isUniqueConstraintViolation(err, INSPIRATION_SYNC_RUNS_ACTIVE_SOURCE_KEY)) {
        throw new AdminError(409, "inspiration.source_busy");
      }
      throw err;
    }

    const summary = sourceAuditSummary(auditableFromRow(source));
    await writeAdminAuditTx(tx, {
      operatorId: ctx.operatorId,
      action: "inspiration_source.sync",
      targetType: "inspiration_source",
      targetId: id,
      before: summary,
      after: { ...summary, runId: createdRunId },
      ip: ctx.ip,
    });
    return createdRunId;
  });

  await ensureInspirationSyncJobBestEffort(runId);
  return { runId };
}

// ── 只读试抓取 ──

function testFetchErrorStatus(code: InspirationFetchErrorCode): number {
  switch (code) {
    case "fetch_timeout":
      return 504;
    case "fetch_failed":
    case "response_too_large":
    case "too_many_redirects":
      return 502;
    default:
      return 422;
  }
}

function toPreview(entry: InspirationNormalizedEntry): InspirationTestFetchPreview {
  return {
    externalId: entry.externalId,
    title: entry.title,
    mode: entry.mode,
    category: entry.category,
    tags: entry.tags,
    credit: entry.credit,
    sourceUrl: entry.sourceUrl,
    hasCover: !!entry.originalImageUrl,
  };
}

export async function testFetchAdminInspirationSource(
  ctx: AdminWriteContext,
  body: AdminInspirationSourceWriteBody,
): Promise<InspirationTestFetchResult> {
  const input = validateAndNormalizeWrite(body);

  const limit = await checkInspirationTestFetchLimit(ctx.operatorId);
  if (!limit.allowed) {
    throw new AdminError(429, "inspiration.test_fetch_rate_limited", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error("Test fetch timed out"));
  }, INSPIRATION_RUN_TIMEOUT_MS);
  timer.unref?.();

  try {
    const result = await runInspirationAdapter({
      kind: input.kind,
      sourceName: input.name,
      config: input.config,
      defaults: input.defaults,
      deps: createInspirationAdapterDeps(controller.signal),
    });

    return {
      kind: input.kind,
      total: result.total,
      accepted: result.accepted,
      skipped: result.skipped,
      truncated: result.truncated,
      previews: result.entries.slice(0, INSPIRATION_TEST_FETCH_PREVIEW_COUNT).map(toPreview),
      first: result.entries[0] ?? null,
    };
  } catch (err: unknown) {
    if (timedOut) throw new AdminError(504, "inspiration.fetch_timeout");
    if (err instanceof InspirationFetchError) {
      throw new AdminError(testFetchErrorStatus(err.code), inspirationErrorCodeOf(err.code));
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// ── 运行记录 / 只读条目视图 ──

export async function listAdminInspirationSourceRuns(
  id: string,
  pagination: { page: number; pageSize: number },
): Promise<InspirationSyncRunListResponse> {
  const source = await prisma.inspirationSource.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!source) throw new AdminError(404, "inspiration.source_not_found");

  const { page, pageSize } = pagination;
  const [total, rows] = await Promise.all([
    prisma.inspirationSyncRun.count({ where: { sourceId: id } }),
    prisma.inspirationSyncRun.findMany({
      where: { sourceId: id },
      orderBy: RUN_ORDER,
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);
  return {
    items: rows.map(toRunRecord),
    total,
    page,
    pageSize,
  };
}

export async function listAdminInspirationEntries(
  query: AdminInspirationEntriesQuery,
): Promise<InspirationAdminEntryListResponse> {
  const where = {
    ...(query.source ? { sourceId: query.source } : {}),
    ...(query.mode ? { mode: query.mode } : {}),
    ...(query.coverStatus ? { coverStatus: query.coverStatus } : {}),
  };
  const { page, pageSize } = query;
  const [total, rows] = await Promise.all([
    prisma.inspirationEntry.count({ where }),
    prisma.inspirationEntry.findMany({
      where,
      orderBy: [{ firstSeenAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        sourceId: true,
        source: { select: { name: true } },
        mode: true,
        title: true,
        category: true,
        tags: true,
        ratio: true,
        credit: true,
        license: true,
        sourceUrl: true,
        coverStatus: true,
        coverAttempts: true,
        coverKey: true,
        publishedAt: true,
        firstSeenAt: true,
        lastSeenAt: true,
      },
    }),
  ]);

  const items: InspirationAdminEntryRecord[] = rows.map((row) => {
    const coverStatus = normalizedCoverStatus(row.coverStatus);
    return {
      id: row.id,
      sourceId: row.sourceId,
      sourceName: row.source.name,
      mode: normalizedMode(row.mode),
      title: row.title,
      category: row.category,
      tags: parseEntryTags(row.tags),
      ratio: row.ratio,
      credit: row.credit,
      license: row.license,
      sourceUrl: row.sourceUrl,
      coverStatus,
      coverAttempts: row.coverAttempts,
      coverUrl:
        coverStatus === "ready" && row.coverKey
          ? inspirationCoverUrl(row.id, coverKeyVersion(row.coverKey))
          : null,
      publishedAt: isoDate(row.publishedAt),
      firstSeenAt: row.firstSeenAt.toISOString(),
      lastSeenAt: row.lastSeenAt.toISOString(),
    };
  });

  return { items, total, page, pageSize };
}
