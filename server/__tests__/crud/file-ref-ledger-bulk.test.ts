/**
 * 文件引用账本移除类操作的真实库回归测试。
 *
 * removeSourceFileRefsBatchTx 已改为集合运算 SQL（聚合 UPDATE ... FROM + 分片 DELETE），
 * removeSourceFileRefsTx（单来源）委托同一实现。$executeRaw 无法在内存 mock 上验证，
 * 语义与规模必须在真实 PostgreSQL 库上锁定（Gate 2 性能判定基座）；各用例使用独立 userId，互不干扰：
 * - 语义：同 hash 多来源合并递减、跨分片累加、缺失 file_objects 行跳过、归零保留、账本行清空。
 * - 规模：5 万来源在 Prisma 默认 5s 交互式事务预算内完成（曾实测逐 hash 循环在此规模 P2028 回滚）。
 */
import type { Prisma, PrismaClient } from "@server/core/database/generated/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { databaseTestsEnabled, setupTestDatabase } from "../helpers/test-database";

let prisma: PrismaClient | null = null;
let removeSourceFileRefsBatchTx: typeof import("@server/crud/file-ref-ledger").removeSourceFileRefsBatchTx = null!;
let removeSourceFileRefsTx: typeof import("@server/crud/file-ref-ledger").removeSourceFileRefsTx = null!;
let cleanup: (() => Promise<void>) | null = null;

beforeAll(async () => {
  cleanup = await setupTestDatabase();
  // 环境变量就位后才能实例化客户端（连接串在构造时读取）
  const client = await import("@server/core/database/client");
  const ledger = await import("@server/crud/file-ref-ledger");
  prisma = client.prisma;
  removeSourceFileRefsBatchTx = ledger.removeSourceFileRefsBatchTx;
  removeSourceFileRefsTx = ledger.removeSourceFileRefsTx;
}, 60_000);

afterAll(async () => {
  await cleanup?.();
});

describe.skipIf(!databaseTestsEnabled)("removeSourceFileRefsBatchTx（真实 PostgreSQL 库）", () => {
  it("多来源同 hash 合并递减、缺失聚合行跳过、账本行清空", async () => {
    // hash a：两个来源共 3 个引用，file_objects 行存在 → 递减到 0（归零保留）
    // hash b：来源行存在但 file_objects 缺失 → 跳过不报错
    await prisma!.fileObject.createMany({ data: [{ userId: "01900000-0000-7000-8000-000000000001", hash: "a", refCount: 3, size: 1 }] });
    await prisma!.fileRef.createMany({ data: [
      { userId: "01900000-0000-7000-8000-000000000001", sourceType: "canvas", sourceId: "p1", hash: "a", count: 2 },
      { userId: "01900000-0000-7000-8000-000000000001", sourceType: "canvas", sourceId: "p2", hash: "a", count: 1 },
      { userId: "01900000-0000-7000-8000-000000000001", sourceType: "canvas", sourceId: "p1", hash: "b", count: 1 },
    ] });

    await prisma!.$transaction((tx: Prisma.TransactionClient) =>
      removeSourceFileRefsBatchTx(tx, { userId: "01900000-0000-7000-8000-000000000001", sourceType: "canvas", sourceIds: ["p1", "p2"] }),
    );

    expect(await prisma!.fileRef.count({ where: { userId: "01900000-0000-7000-8000-000000000001" } })).toBe(0);
    expect(await prisma!.fileObject.findUnique({ where: { userId_hash: { userId: "01900000-0000-7000-8000-000000000001", hash: "a" } } }))
      .toMatchObject({ refCount: 0 });
    expect(await prisma!.fileObject.count({ where: { userId: "01900000-0000-7000-8000-000000000001", refCount: { lt: 0 } } })).toBe(0);
  });

  it("空来源列表无操作", async () => {
    await prisma!.$transaction((tx: Prisma.TransactionClient) =>
      removeSourceFileRefsBatchTx(tx, { userId: "01900000-0000-7000-8000-000000000001", sourceType: "canvas", sourceIds: [] }),
    );
    expect(await prisma!.fileRef.count({ where: { userId: "01900000-0000-7000-8000-000000000001" } })).toBe(0);
  });

  it("跨分片的同一 hash 按片累加递减", async () => {
    // 5001 个来源各引用同一 hash：落在两个分片（5000 + 1），聚合递减必须累加而非覆盖
    const total = 5001;
    await prisma!.fileObject.create({ data: { userId: "01900000-0000-7000-8000-000000000002", hash: "shared", refCount: total, size: 1 } });
    await prisma!.fileRef.createMany({
      data: Array.from({ length: total }, (_, i) => ({
        userId: "01900000-0000-7000-8000-000000000002", sourceType: "asset_item", sourceId: String(i + 1), hash: "shared",
      })),
    });

    await prisma!.$transaction((tx: Prisma.TransactionClient) =>
      removeSourceFileRefsBatchTx(tx, {
        userId: "01900000-0000-7000-8000-000000000002",
        sourceType: "asset_item",
        sourceIds: Array.from({ length: total }, (_, i) => String(i + 1)),
      }),
    );

    expect(await prisma!.fileRef.count({ where: { userId: "01900000-0000-7000-8000-000000000002" } })).toBe(0);
    expect(await prisma!.fileObject.findUnique({ where: { userId_hash: { userId: "01900000-0000-7000-8000-000000000002", hash: "shared" } } }))
      .toMatchObject({ refCount: 0 });
  });

  it("sourceIds 含跨分片的重复 id 时只递减一次，不产生负计数", async () => {
    await prisma!.fileObject.create({ data: { userId: "01900000-0000-7000-8000-000000000005", hash: "dup", refCount: 1, size: 1 } });
    await prisma!.fileRef.create({
      data: { userId: "01900000-0000-7000-8000-000000000005", sourceType: "asset_item", sourceId: "dup-src", hash: "dup", count: 1 },
    });
    // "dup-src" 出现在第一片与第二片（5000 个填充 id 把它挤到分片边界之后）
    const sourceIds = ["dup-src", ...Array.from({ length: 5000 }, (_, i) => `filler-${i}`), "dup-src"];

    await prisma!.$transaction((tx: Prisma.TransactionClient) =>
      removeSourceFileRefsBatchTx(tx, { userId: "01900000-0000-7000-8000-000000000005", sourceType: "asset_item", sourceIds }),
    );

    expect(await prisma!.fileRef.count({ where: { userId: "01900000-0000-7000-8000-000000000005" } })).toBe(0);
    expect(await prisma!.fileObject.findUnique({ where: { userId_hash: { userId: "01900000-0000-7000-8000-000000000005", hash: "dup" } } }))
      .toMatchObject({ refCount: 0 });
  });

  it("5 万来源在默认 5s 事务预算内完成（逐 hash 循环在此规模曾 P2028 回滚）", async () => {
    const N = 50_000;
    for (let offset = 0; offset < N; offset += 5000) {
      const pairs = Array.from({ length: 5000 }, (_, i) => {
        const hash = String(offset + i).padStart(6, "0").padEnd(64, "a");
        return { hash };
      });
      await prisma!.fileObject.createMany({
        data: pairs.map((p) => ({ userId: "01900000-0000-7000-8000-000000000001", hash: p.hash, refCount: 1, size: 1 })),
      });
      await prisma!.fileRef.createMany({
        data: pairs.map((p, i) => ({
          userId: "01900000-0000-7000-8000-000000000001", sourceType: "asset_item",
          sourceId: String(offset + i + 1), hash: p.hash,
        })),
      });
    }
    const sourceIds = Array.from({ length: N }, (_, i) => String(i + 1));

    // 完成本身即断言：事务用 Prisma 默认 5s 预算，超时会抛 P2028 使本用例失败
    await prisma!.$transaction((tx: Prisma.TransactionClient) =>
      removeSourceFileRefsBatchTx(tx, { userId: "01900000-0000-7000-8000-000000000001", sourceType: "asset_item", sourceIds }),
    );

    expect(await prisma!.fileRef.count({ where: { userId: "01900000-0000-7000-8000-000000000001", sourceType: "asset_item" } })).toBe(0);
    expect(await prisma!.fileObject.count({ where: { userId: "01900000-0000-7000-8000-000000000001", refCount: { not: 0 } } })).toBe(0);
    expect(await prisma!.fileObject.count({ where: { userId: "01900000-0000-7000-8000-000000000001", refCount: { lt: 0 } } })).toBe(0);
  // 数据准备本身约 20s；单 worker 全量运行叠加其他用例后 30s 上限会被环境抖动击穿。
  // 测试库连接统一带 90s 服务端 statement_timeout（helpers/test-database.ts）：
  // 即使本用例超时，PostgreSQL 也会取消在途语句并释放锁，不再连锁卡死后续文件。
  }, 120_000);
});

describe.skipIf(!databaseTestsEnabled)("removeSourceFileRefsTx（真实 PostgreSQL 库，单来源委托批量实现）", () => {
  it("按行数量递减聚合并清空该来源账本，其他来源与其他类型不受影响", async () => {
    await prisma!.fileObject.createMany({ data: [
      { userId: "01900000-0000-7000-8000-000000000003", hash: "a", refCount: 4, size: 1 },
      { userId: "01900000-0000-7000-8000-000000000003", hash: "b", refCount: 1, size: 1 },
    ] });
    await prisma!.fileRef.createMany({ data: [
      { userId: "01900000-0000-7000-8000-000000000003", sourceType: "canvas", sourceId: "p1", hash: "a", count: 2 },
      { userId: "01900000-0000-7000-8000-000000000003", sourceType: "canvas", sourceId: "p1", hash: "b", count: 1 },
      { userId: "01900000-0000-7000-8000-000000000003", sourceType: "canvas", sourceId: "p2", hash: "a", count: 1 },
      { userId: "01900000-0000-7000-8000-000000000003", sourceType: "canvas_cover", sourceId: "p1", hash: "a", count: 1 },
    ] });

    await prisma!.$transaction((tx: Prisma.TransactionClient) =>
      removeSourceFileRefsTx(tx, { userId: "01900000-0000-7000-8000-000000000003", sourceType: "canvas", sourceId: "p1" }),
    );

    const remaining = await prisma!.fileRef.findMany({ where: { userId: "01900000-0000-7000-8000-000000000003" }, orderBy: [{ sourceType: "asc" }, { sourceId: "asc" }] });
    expect(remaining.map((r) => `${r.sourceType}:${r.sourceId}:${r.hash}`)).toEqual([
      "canvas:p2:a",
      "canvas_cover:p1:a",
    ]);
    expect(await prisma!.fileObject.findUnique({ where: { userId_hash: { userId: "01900000-0000-7000-8000-000000000003", hash: "a" } } }))
      .toMatchObject({ refCount: 2 });
    expect(await prisma!.fileObject.findUnique({ where: { userId_hash: { userId: "01900000-0000-7000-8000-000000000003", hash: "b" } } }))
      .toMatchObject({ refCount: 0 });
  });

  it("空来源（无账本行）无操作", async () => {
    await prisma!.fileObject.create({ data: { userId: "01900000-0000-7000-8000-000000000004", hash: "x", refCount: 1, size: 1 } });

    await prisma!.$transaction((tx: Prisma.TransactionClient) =>
      removeSourceFileRefsTx(tx, { userId: "01900000-0000-7000-8000-000000000004", sourceType: "canvas", sourceId: "none" }),
    );

    expect(await prisma!.fileObject.findUnique({ where: { userId_hash: { userId: "01900000-0000-7000-8000-000000000004", hash: "x" } } }))
      .toMatchObject({ refCount: 1 });
  });
});
