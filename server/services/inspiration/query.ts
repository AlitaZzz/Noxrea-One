/**
 * 前台灵感大厅查询（specs/platform/inspiration-hub.md 规则 8 / 9）：
 * - 仅启用来源的条目可见；搜索 ILIKE 不区分大小写匹配标题 / 描述 / 提示词 / 标签 / 署名 / 来源名 / 分类；
 * - 分面计数应用除自身维度外的其余筛选（来源分面 = q + category + mode，分类分面 = q + source + mode，
 *   类型分面 = q + source + category）；当前选中项即使计数为 0 也始终可见；
 * - 固定排序 COALESCE(published_at, first_seen_at) DESC, id DESC；服务端分页；
 * - 列表不下发 prompt 全文，详情接口返回；不暴露配置 / cover_key / content_hash / originalImageUrl / 错误。
 */
import { Prisma } from "@server/core/database/generated/client";
import { prisma } from "@server/core/database/client";
import {
  inspirationCoverUrl,
  isInspirationMode,
  type InspirationCategoryFacet,
  type InspirationEntriesResponse,
  type InspirationMode,
  type InspirationModeFacets,
  type InspirationPublicEntry,
  type InspirationPublicEntryDetail,
  type InspirationSourceFacet,
} from "@leosa/shared/inspirations";

import { coverKeyVersion } from "./cover";
import { parseEntryTags } from "./source-data";

export interface InspirationFilter {
  q?: string;
  source?: string;
  category?: string;
  mode?: InspirationMode;
}

export interface ListInspirationEntriesInput extends InspirationFilter {
  page: number;
  pageSize: number;
}

const FROM_ENTRIES = Prisma.sql`FROM inspiration_entries e JOIN inspiration_sources s ON s.id = e.source_id`;

function escapeLikePattern(value: string): string {
  return value.replace(/[!%_]/g, (match) => `!${match}`);
}

function andSql(conditions: Prisma.Sql[]): Prisma.Sql {
  let result = Prisma.sql`TRUE`;
  for (const condition of conditions) {
    result = Prisma.sql`${result} AND ${condition}`;
  }
  return result;
}

type FacetDimension = "source" | "category" | "mode";

function trimmed(value: string | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * 构造筛选条件；exclude 指定不应用哪个维度（用于该维度的分面统计）。
 * 来源启用条件始终生效。
 */
function buildWhereSql(filter: InspirationFilter, exclude: FacetDimension | null): Prisma.Sql {
  const conditions: Prisma.Sql[] = [Prisma.sql`s.enabled = true`];

  const q = trimmed(filter.q);
  if (q) {
    const pattern = `%${escapeLikePattern(q)}%`;
    conditions.push(Prisma.sql`(
      e.title ILIKE ${pattern} ESCAPE '!'
      OR e.description ILIKE ${pattern} ESCAPE '!'
      OR e.prompt ILIKE ${pattern} ESCAPE '!'
      OR e.tags ILIKE ${pattern} ESCAPE '!'
      OR COALESCE(e.credit, '') ILIKE ${pattern} ESCAPE '!'
      OR s.name ILIKE ${pattern} ESCAPE '!'
      OR e.category ILIKE ${pattern} ESCAPE '!'
    )`);
  }

  const source = trimmed(filter.source);
  if (exclude !== "source" && source) {
    conditions.push(Prisma.sql`e.source_id = ${source}`);
  }
  const category = trimmed(filter.category);
  if (exclude !== "category" && category) {
    conditions.push(Prisma.sql`e.category = ${category}`);
  }
  if (exclude !== "mode" && filter.mode) {
    conditions.push(Prisma.sql`e.mode = ${filter.mode}`);
  }
  return andSql(conditions);
}

function hasReadyCover(entry: {
  coverKey: string | null;
  coverStatus: string;
}): entry is { coverKey: string; coverStatus: string } {
  return entry.coverStatus === "ready" && entry.coverKey !== null && entry.coverKey !== "";
}

interface PublicEntryRow {
  id: string;
  mode: string;
  title: string;
  description: string;
  category: string;
  tags: string;
  ratio: string | null;
  credit: string | null;
  license: string | null;
  sourceId: string;
  source: { name: string };
  sourceUrl: string | null;
  publishedAt: Date | null;
  firstSeenAt: Date;
  coverKey: string | null;
  coverStatus: string;
  coverWidth: number | null;
  coverHeight: number | null;
}

function toPublicEntry(row: PublicEntryRow): InspirationPublicEntry {
  const readyCover = hasReadyCover(row);
  return {
    id: row.id,
    mode: isInspirationMode(row.mode) ? row.mode : "image",
    title: row.title,
    description: row.description,
    category: row.category,
    tags: parseEntryTags(row.tags),
    ratio: row.ratio,
    credit: row.credit,
    license: row.license,
    sourceId: row.sourceId,
    sourceName: row.source.name,
    sourceUrl: row.sourceUrl,
    publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
    firstSeenAt: row.firstSeenAt.toISOString(),
    coverUrl: readyCover ? inspirationCoverUrl(row.id, coverKeyVersion(row.coverKey)) : null,
    coverWidth: readyCover ? row.coverWidth : null,
    coverHeight: readyCover ? row.coverHeight : null,
  };
}

const PUBLIC_ENTRY_SELECT = {
  id: true,
  mode: true,
  title: true,
  description: true,
  category: true,
  tags: true,
  ratio: true,
  credit: true,
  license: true,
  sourceId: true,
  source: { select: { name: true } },
  sourceUrl: true,
  publishedAt: true,
  firstSeenAt: true,
  coverKey: true,
  coverStatus: true,
  coverWidth: true,
  coverHeight: true,
} as const;

async function querySourceFacets(filter: InspirationFilter): Promise<InspirationSourceFacet[]> {
  const where = buildWhereSql(filter, "source");
  const [rows, enabledSources] = await Promise.all([
    prisma.$queryRaw<Array<{ id: string; name: string; count: number }>>(Prisma.sql`
      SELECT s.id AS id, s.name AS name, COUNT(e.id)::int AS count
      ${FROM_ENTRIES}
      WHERE ${where}
      GROUP BY s.id, s.name
    `),
    prisma.inspirationSource.findMany({
      where: { enabled: true },
      select: { id: true, name: true },
    }),
  ]);
  const countById = new Map(rows.map((row) => [row.id, Number(row.count)]));
  // 包含 0 条目来源：前台据此区分「无启用来源」与「已启用但暂无内容」空态
  const facets: InspirationSourceFacet[] = enabledSources.map((source) => ({
    id: source.id,
    name: source.name,
    count: countById.get(source.id) ?? 0,
  }));
  facets.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return facets;
}

async function queryCategoryFacets(filter: InspirationFilter): Promise<InspirationCategoryFacet[]> {
  const where = buildWhereSql(filter, "category");
  const rows = await prisma.$queryRaw<Array<{ name: string; count: number }>>(Prisma.sql`
    SELECT e.category AS name, COUNT(e.id)::int AS count
    ${FROM_ENTRIES}
    WHERE ${where}
    GROUP BY e.category
  `);
  const facets: InspirationCategoryFacet[] = rows.map((row) => ({
    name: row.name,
    count: Number(row.count),
  }));

  const selectedCategory = trimmed(filter.category);
  if (selectedCategory && !facets.some((facet) => facet.name === selectedCategory)) {
    facets.push({ name: selectedCategory, count: 0 });
  }
  facets.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return facets;
}

async function queryModeFacets(filter: InspirationFilter): Promise<InspirationModeFacets> {
  const where = buildWhereSql(filter, "mode");
  const rows = await prisma.$queryRaw<Array<{ mode: string; count: number }>>(Prisma.sql`
    SELECT e.mode AS mode, COUNT(e.id)::int AS count
    ${FROM_ENTRIES}
    WHERE ${where}
    GROUP BY e.mode
  `);
  const facets: InspirationModeFacets = { image: 0, video: 0, text: 0 };
  for (const row of rows) {
    if (isInspirationMode(row.mode)) {
      facets[row.mode] = Number(row.count);
    }
  }
  return facets;
}

export async function listInspirationEntries(
  input: ListInspirationEntriesInput,
): Promise<InspirationEntriesResponse> {
  const page = Math.max(1, Math.floor(input.page));
  const pageSize = Math.min(100, Math.max(1, Math.floor(input.pageSize)));
  const where = buildWhereSql(input, null);
  const offset = (page - 1) * pageSize;

  const [countRows, idRows, sources, categories, modes] = await Promise.all([
    prisma.$queryRaw<Array<{ total: number; source_count: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS total, COUNT(DISTINCT e.source_id)::int AS source_count
      ${FROM_ENTRIES}
      WHERE ${where}
    `),
    prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT e.id AS id
      ${FROM_ENTRIES}
      WHERE ${where}
      ORDER BY COALESCE(e.published_at, e.first_seen_at) DESC, e.id DESC
      LIMIT ${pageSize} OFFSET ${offset}
    `),
    querySourceFacets(input),
    queryCategoryFacets(input),
    queryModeFacets(input),
  ]);

  const total = Number(countRows[0]?.total ?? 0);
  const sourceCount = Number(countRows[0]?.source_count ?? 0);
  const ids = idRows.map((row) => row.id);

  let items: InspirationPublicEntry[] = [];
  if (ids.length > 0) {
    const rows = await prisma.inspirationEntry.findMany({
      where: { id: { in: ids } },
      select: PUBLIC_ENTRY_SELECT,
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    items = [];
    for (const id of ids) {
      const row = byId.get(id);
      if (row) items.push(toPublicEntry(row));
    }
  }

  return {
    items,
    total,
    sourceCount,
    page,
    pageSize,
    facets: { sources, categories, modes },
  };
}

export async function getInspirationEntryDetail(
  entryId: string,
): Promise<InspirationPublicEntryDetail | null> {
  const row = await prisma.inspirationEntry.findFirst({
    where: { id: entryId, source: { enabled: true } },
    select: { ...PUBLIC_ENTRY_SELECT, prompt: true },
  });
  if (!row) return null;
  return { ...toPublicEntry(row), prompt: row.prompt };
}

/** 前台封面读取：仅所属来源启用且封面就绪时返回当前 cover_key */
export async function getReadyInspirationCoverKey(entryId: string): Promise<string | null> {
  const row = await prisma.inspirationEntry.findFirst({
    where: {
      id: entryId,
      coverStatus: "ready",
      coverKey: { not: null },
      source: { enabled: true },
    },
    select: { coverKey: true },
  });
  return row?.coverKey ?? null;
}
