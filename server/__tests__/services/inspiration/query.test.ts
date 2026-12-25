/**
 * 前台灵感大厅查询（真实 PostgreSQL）：启用来源过滤、搜索转义、分面语义（含 0 条目来源）、
 * 固定排序、服务端分页、列表不下发 prompt、详情与封面读取。
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { PrismaClient } from "@server/core/database/generated/client";
import {
  getInspirationEntryDetail,
  getReadyInspirationCoverKey,
  listInspirationEntries,
} from "@server/services/inspiration/query";
import { databaseTestsEnabled, setupTestDatabase } from "../../helpers/test-database";

const SOURCE_A = { id: "src_a", name: "来源甲" };
const SOURCE_B = { id: "src_b", name: "来源乙" };
const SOURCE_DISABLED = { id: "src_disabled", name: "来源丙" };
const SOURCE_EMPTY = { id: "src_empty", name: "空来源" };

let prisma: PrismaClient = null!;
let cleanup: (() => Promise<void>) | null = null;

beforeAll(async () => {
  if (!databaseTestsEnabled) return;
  cleanup = await setupTestDatabase();
  prisma = (await import("@server/core/database/client")).prisma;
}, 60_000);

afterAll(async () => {
  if (cleanup) await cleanup();
});

async function seed() {
  await prisma.inspirationSource.createMany({
    data: [
      { ...SOURCE_A, kind: "json_feed", config: "{}", enabled: true, intervalMinutes: 360, defaults: "{}" },
      { ...SOURCE_B, kind: "rss_atom", config: "{}", enabled: true, intervalMinutes: 360, defaults: "{}" },
      { ...SOURCE_DISABLED, kind: "json_feed", config: "{}", enabled: false, intervalMinutes: 360, defaults: "{}" },
      { ...SOURCE_EMPTY, kind: "json_feed", config: "{}", enabled: true, intervalMinutes: 360, defaults: "{}" },
    ],
  });
  const base = {
    mode: "image",
    description: "描述",
    prompt: "prompt",
    category: "动漫",
    tags: "[]",
    contentHash: "h",
    coverStatus: "none",
    coverAttempts: 0,
    sourceUrl: null,
  };
  const day = (d: number) => new Date(Date.UTC(2026, 0, d));
  await prisma.inspirationEntry.createMany({
    data: [
      {
        ...base,
        id: "ent_a1",
        sourceId: SOURCE_A.id,
        externalId: "a1",
        title: "赛博猫",
        prompt: "secret prompt\nSecond line",
        tags: JSON.stringify(["Cat"]),
        credit: "作者A",
        category: "动漫",
        coverStatus: "ready",
        coverKey: "inspirations/covers/src_a/abcdef1234567890.webp",
        coverWidth: 640,
        coverHeight: 360,
        publishedAt: day(1),
        firstSeenAt: day(5),
        lastSeenAt: day(5),
      },
      {
        ...base,
        id: "ent_a2",
        sourceId: SOURCE_A.id,
        externalId: "a2",
        mode: "video",
        title: "Game UI",
        prompt: "alpha",
        tags: JSON.stringify(["UI"]),
        category: "游戏",
        publishedAt: null,
        firstSeenAt: day(10),
        lastSeenAt: day(10),
      },
      {
        ...base,
        id: "ent_b1",
        sourceId: SOURCE_B.id,
        externalId: "b1",
        mode: "text",
        title: "文本",
        prompt: "cyber prompt",
        coverStatus: "failed",
        coverAttempts: 2,
        category: "动漫",
        publishedAt: day(8),
        firstSeenAt: day(3),
        lastSeenAt: day(3),
      },
      {
        ...base,
        id: "ent_b2",
        sourceId: SOURCE_B.id,
        externalId: "b2",
        title: "100% match",
        prompt: "wildcard",
        tags: JSON.stringify(["special_100%"]),
        category: "游戏",
        publishedAt: day(2),
        firstSeenAt: day(4),
        lastSeenAt: day(4),
      },
      {
        ...base,
        id: "ent_disabled",
        sourceId: SOURCE_DISABLED.id,
        externalId: "d1",
        title: "隐藏条目",
        prompt: "hidden prompt",
        coverStatus: "ready",
        coverKey: "inspirations/covers/src_disabled/aaaaaaaaaaaaaaaa.webp",
        publishedAt: day(9),
        firstSeenAt: day(9),
        lastSeenAt: day(9),
      },
    ],
  });
}

beforeEach(async () => {
  if (!databaseTestsEnabled) return;
  await prisma.inspirationEntry.deleteMany();
  await prisma.inspirationSource.deleteMany();
  await seed();
});

describe.skipIf(!databaseTestsEnabled)("灵感大厅查询（真实库）", () => {
  it("仅返回启用来源条目：固定排序、公开字段、分面含 0 条目启用来源", async () => {
    const result = await listInspirationEntries({ page: 1, pageSize: 20 });
    expect(result.total).toBe(4);
    expect(result.sourceCount).toBe(2);
    expect(result.items.map((item) => item.id)).toEqual([
      "ent_a2",
      "ent_b1",
      "ent_b2",
      "ent_a1",
    ]);

    const first = result.items.find((item) => item.id === "ent_a1");
    expect(first).toMatchObject({
      id: "ent_a1",
      sourceId: SOURCE_A.id,
      sourceName: "来源甲",
      title: "赛博猫",
      mode: "image",
      category: "动漫",
      tags: ["Cat"],
      credit: "作者A",
      coverUrl: "/api/inspirations/covers/ent_a1?v=abcdef1234567890",
      coverWidth: 640,
      coverHeight: 360,
      publishedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(first && "prompt" in first).toBe(false);
    expect(first && "coverKey" in first).toBe(false);
    expect(first && "originalImageUrl" in first).toBe(false);
    expect(first && "contentHash" in first).toBe(false);

    const failedCover = result.items.find((item) => item.id === "ent_b1");
    expect(failedCover?.coverUrl).toBeNull();
    // 未就绪封面不下发宽高；已就绪但缺少宽高的历史数据保持 null，由前端按 4:3 占位
    expect(failedCover?.coverWidth).toBeNull();
    expect(failedCover?.coverHeight).toBeNull();
    const noCover = result.items.find((item) => item.id === "ent_b2");
    expect(noCover).toMatchObject({ coverUrl: null, coverWidth: null, coverHeight: null });

    expect(result.facets.sources).toEqual([
      { id: SOURCE_A.id, name: "来源甲", count: 2 },
      { id: SOURCE_B.id, name: "来源乙", count: 2 },
      { id: SOURCE_EMPTY.id, name: "空来源", count: 0 },
    ]);
    expect(result.facets.categories).toEqual([
      { name: "动漫", count: 2 },
      { name: "游戏", count: 2 },
    ]);
    expect(result.facets.modes).toEqual({ image: 2, video: 1, text: 1 });
  });

  it("搜索匹配标题/描述/提示词/标签/署名/来源名/分类，大小写不敏感并转义 LIKE 通配符", async () => {
    const byPrompt = await listInspirationEntries({ q: "CYBER", page: 1, pageSize: 20 });
    expect(byPrompt.items.map((item) => item.id)).toEqual(["ent_b1"]);

    const byTag = await listInspirationEntries({ q: "cat", page: 1, pageSize: 20 });
    expect(byTag.items.map((item) => item.id)).toEqual(["ent_a1"]);

    const byCredit = await listInspirationEntries({ q: "作者A", page: 1, pageSize: 20 });
    expect(byCredit.items.map((item) => item.id)).toEqual(["ent_a1"]);

    const bySourceName = await listInspirationEntries({ q: "来源甲", page: 1, pageSize: 20 });
    expect(bySourceName.items.map((item) => item.id)).toEqual(["ent_a2", "ent_a1"]);
    // 0 条目启用来源仍出现在来源分面，供前端区分空态
    expect(bySourceName.facets.sources.find((s) => s.id === SOURCE_EMPTY.id)).toEqual({
      id: SOURCE_EMPTY.id,
      name: "空来源",
      count: 0,
    });

    // "%" 作为字面量：仅匹配标题含 100% 的条目，不应匹配全部
    const wildcard = await listInspirationEntries({ q: "100%", page: 1, pageSize: 20 });
    expect(wildcard.items.map((item) => item.id)).toEqual(["ent_b2"]);
    const underscore = await listInspirationEntries({ q: "special_100%", page: 1, pageSize: 20 });
    expect(underscore.items.map((item) => item.id)).toEqual(["ent_b2"]);
  });

  it("分面计数应用除自身维度外的其余筛选，选中零计数分类仍可见", async () => {
    const bySource = await listInspirationEntries({ source: SOURCE_A.id, page: 1, pageSize: 20 });
    expect(bySource.total).toBe(2);
    expect(bySource.sourceCount).toBe(1);
    expect(bySource.items.every((item) => item.sourceId === SOURCE_A.id)).toBe(true);
    expect(bySource.facets.sources).toEqual([
      { id: SOURCE_A.id, name: "来源甲", count: 2 },
      { id: SOURCE_B.id, name: "来源乙", count: 2 },
      { id: SOURCE_EMPTY.id, name: "空来源", count: 0 },
    ]);
    expect(bySource.facets.categories).toEqual([
      { name: "动漫", count: 1 },
      { name: "游戏", count: 1 },
    ]);
    expect(bySource.facets.modes).toEqual({ image: 1, video: 1, text: 0 });

    const byCategory = await listInspirationEntries({ category: "动漫", page: 1, pageSize: 20 });
    expect(byCategory.total).toBe(2);
    expect(byCategory.facets.sources).toEqual([
      { id: SOURCE_A.id, name: "来源甲", count: 1 },
      { id: SOURCE_B.id, name: "来源乙", count: 1 },
      { id: SOURCE_EMPTY.id, name: "空来源", count: 0 },
    ]);
    // 分类分面不受自身分类筛选影响
    expect(byCategory.facets.categories).toEqual([
      { name: "动漫", count: 2 },
      { name: "游戏", count: 2 },
    ]);
    expect(byCategory.facets.modes).toEqual({ image: 1, video: 0, text: 1 });

    const byMode = await listInspirationEntries({
      source: SOURCE_A.id,
      mode: "image",
      page: 1,
      pageSize: 20,
    });
    expect(byMode.items.map((item) => item.id)).toEqual(["ent_a1"]);
    expect(byMode.facets.categories).toEqual([{ name: "动漫", count: 1 }]);

    const emptyCategory = await listInspirationEntries({
      category: "不存在的分类",
      page: 1,
      pageSize: 20,
    });
    expect(emptyCategory.total).toBe(0);
    expect(emptyCategory.items).toEqual([]);
    expect(emptyCategory.facets.categories).toContainEqual({ name: "不存在的分类", count: 0 });
  });

  it("服务端分页按固定排序切片", async () => {
    const page1 = await listInspirationEntries({ page: 1, pageSize: 2 });
    expect(page1.items.map((item) => item.id)).toEqual(["ent_a2", "ent_b1"]);
    expect(page1.total).toBe(4);
    const page2 = await listInspirationEntries({ page: 2, pageSize: 2 });
    expect(page2.items.map((item) => item.id)).toEqual(["ent_b2", "ent_a1"]);
    const page3 = await listInspirationEntries({ page: 3, pageSize: 2 });
    expect(page3.items).toEqual([]);
    expect(page3.total).toBe(4);
  });

  it("详情返回 prompt；停用来源或不存在条目不可见；来源停用后列表/分面/详情/封面同时隐藏", async () => {
    const detail = await getInspirationEntryDetail("ent_a1");
    expect(detail?.prompt).toBe("secret prompt\nSecond line");
    expect(detail?.sourceName).toBe("来源甲");
    expect(detail).toMatchObject({ coverWidth: 640, coverHeight: 360 });
    expect(await getInspirationEntryDetail("ent_disabled")).toBeNull();
    expect(await getInspirationEntryDetail("missing")).toBeNull();

    expect(await getReadyInspirationCoverKey("ent_a1")).toBe(
      "inspirations/covers/src_a/abcdef1234567890.webp",
    );
    expect(await getReadyInspirationCoverKey("ent_b1")).toBeNull(); // failed
    expect(await getReadyInspirationCoverKey("ent_b2")).toBeNull(); // none
    expect(await getReadyInspirationCoverKey("ent_disabled")).toBeNull(); // 来源停用

    await prisma.inspirationSource.update({
      where: { id: SOURCE_A.id },
      data: { enabled: false },
    });
    const afterDisable = await listInspirationEntries({ page: 1, pageSize: 20 });
    expect(afterDisable.items.map((item) => item.id)).toEqual(["ent_b1", "ent_b2"]);
    expect(afterDisable.facets.sources.map((s) => s.id)).toEqual([SOURCE_B.id, SOURCE_EMPTY.id]);
    expect(await getInspirationEntryDetail("ent_a1")).toBeNull();
    expect(await getReadyInspirationCoverKey("ent_a1")).toBeNull();
  });
});
