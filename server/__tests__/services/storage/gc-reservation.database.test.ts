/**
 * 文件对象写入预留与 GC 终检的真实 PostgreSQL 用例：
 * 锁定 raw SQL 与事务形态在本项目真实 schema 上可执行——
 * 预留插入/冲突刷新/条件清理，GC 候选排除、FOR UPDATE 锁行终检、对象与行同事务删除、
 * 删除失败保留行并计 failed。
 */
import { testUid } from "../../helpers/test-ids";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { databaseTestsEnabled, setupTestDatabase } from "../../helpers/test-database";

const mocks = vi.hoisted(() => ({
  delete: vi.fn(),
  stat: vi.fn(),
}));

vi.mock("@server/core/settings", async () => (await import("../../helpers/settings")).settingsModuleMock());
vi.mock("@server/core/logger/utils", () => ({ logEvent: vi.fn() }));
vi.mock("@server/services/storage/service", async () => ({
  ...(await vi.importActual("@server/services/storage/service")),
  getStorageBackend: () => ({ delete: mocks.delete, stat: mocks.stat }),
}));

type PrismaClient = import("@server/core/database/generated/client").PrismaClient;
type ReservationModule = typeof import("@server/services/storage/file-object-reservation");
type GcModule = typeof import("@server/services/storage/gc");

let prisma: PrismaClient;
let reservation: ReservationModule;
let gc: GcModule;
let resetSettings: (overrides?: Record<string, unknown>) => void;
let cleanup: (() => Promise<void>) | null = null;

const hashOf = (n: number): string => n.toString(16).padStart(64, "0");

beforeAll(async () => {
  if (!databaseTestsEnabled) return;
  cleanup = await setupTestDatabase();
  prisma = (await import("@server/core/database/client")).prisma;
  reservation = await import("@server/services/storage/file-object-reservation");
  gc = await import("@server/services/storage/gc");
  resetSettings = (await import("../../helpers/settings")).resetTestSettings as never;
  resetSettings({
    "storage.gc_dry_run": false,
    "storage.gc_grace_hours": 24,
    "storage.gc_batch_size": 500,
  });
}, 90_000);

afterAll(async () => {
  await cleanup?.();
});

beforeEach(async () => {
  vi.clearAllMocks();
  mocks.delete.mockResolvedValue(undefined);
  mocks.stat.mockResolvedValue(null);
  if (!prisma) return;
  await prisma.agentMessage.deleteMany();
  await prisma.agentSession.deleteMany();
  await prisma.fileRef.deleteMany();
  await prisma.fileObject.deleteMany();
  await prisma.user.deleteMany();
});

describe.skipIf(!databaseTestsEnabled)("文件对象写入预留（真实数据库）", () => {
  it("首次预留插入新建行；再次预留刷新 updated_at 并返回 created=false", async () => {
    const hash = hashOf(1);
    const input = {
      userId: "01900000-0000-7000-8000-000000002329",
      hash,
      size: 123,
      mimeType: "image/png",
      ext: ".png",
      source: "upload",
    };
    const first = await reservation.reserveFileObject(input);
    expect(first.created).toBe(true);
    const row = await prisma.fileObject.findUnique({
      where: { userId_hash: { userId: input.userId, hash } },
    });
    expect(row).toMatchObject({
      size: 123n,
      mimeType: "image/png",
      ext: ".png",
      source: "upload",
      refCount: 0,
      width: null,
      height: null,
      duration: null,
    });

    await new Promise((resolve) => setTimeout(resolve, 10));
    const second = await reservation.reserveFileObject(input);
    expect(second.created).toBe(false);
    const refreshed = await prisma.fileObject.findUnique({
      where: { userId_hash: { userId: input.userId, hash } },
    });
    expect(refreshed?.updatedAt.getTime()).toBe(second.reservedAt.getTime());
    expect(second.reservedAt.getTime()).toBeGreaterThan(first.reservedAt.getTime());
  });

  it("清理只删除本次新建且未被刷新/引用的行；账本引用存在时保留", async () => {
    const userId = testUid(9002);
    const deletable = {
      userId,
      hash: hashOf(2),
      size: 10,
      mimeType: "image/png",
      ext: ".png",
      source: "upload",
    };
    const created = await reservation.reserveFileObject(deletable);
    expect(created.created).toBe(true);
    await reservation.abandonFileObjectReservation(deletable, created);
    expect(
      await prisma.fileObject.findUnique({
        where: { userId_hash: { userId, hash: deletable.hash } },
      }),
    ).toBeNull();

    // 已被其他写入者刷新 updated_at：条件清理不匹配，保留行
    const refreshed = { ...deletable, hash: hashOf(3) };
    const first = await reservation.reserveFileObject(refreshed);
    await new Promise((resolve) => setTimeout(resolve, 10));
    const second = await reservation.reserveFileObject(refreshed);
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    await reservation.abandonFileObjectReservation(refreshed, first);
    expect(
      await prisma.fileObject.findUnique({
        where: { userId_hash: { userId, hash: refreshed.hash } },
      }),
    ).not.toBeNull();

    // 账本引用存在：即使本次新建也不删除
    const referenced = { ...deletable, hash: hashOf(4) };
    const createdRef = await reservation.reserveFileObject(referenced);
    await prisma.fileRef.create({
      data: { userId, sourceType: "canvas", sourceId: "c1", hash: referenced.hash, count: 1 },
    });
    await reservation.abandonFileObjectReservation(referenced, createdRef);
    expect(
      await prisma.fileObject.findUnique({
        where: { userId_hash: { userId, hash: referenced.hash } },
      }),
    ).not.toBeNull();
    await prisma.fileRef.deleteMany({ where: { userId } });
  });
});

describe.skipIf(!databaseTestsEnabled)("GC 终检与对象行同事务删除（真实数据库）", () => {
  async function createOldObject(userId: string, hash: string, ext = ".png"): Promise<void> {
    const old = new Date(Date.now() - 48 * 3600_000);
    await prisma.fileObject.create({
      data: {
        userId,
        hash,
        size: 100,
        mimeType: "image/png",
        ext,
        source: "upload",
        refCount: 0,
        createdAt: old,
        updatedAt: old,
      },
    });
  }

  it("锁行终检后在同一事务删对象与行，并清理关联登记产物", async () => {
    const userId = testUid(9003);
    const hash = hashOf(5);
    await createOldObject(userId, hash);

    const report = await gc.runStorageGc();
    const key = `${userId}/${hash.slice(0, 2)}/${hash}.png`;
    expect(report.failed).toBe(0);
    expect(report.skipped).toBe(0);
    expect(report.reclaimed).toContainEqual({ userId, hash, key, size: 100 });
    expect(mocks.delete).toHaveBeenCalledWith(key);
    expect(
      await prisma.fileObject.findUnique({
        where: { userId_hash: { userId, hash } },
      }),
    ).toBeNull();
  });

  it("对象删除失败回滚保留行并计入 failed", async () => {
    const userId = testUid(9004);
    const hash = hashOf(6);
    await createOldObject(userId, hash);
    mocks.delete.mockRejectedValueOnce(new Error("s3 down"));

    const report = await gc.runStorageGc();
    expect(report.failed).toBe(1);
    expect(report.reclaimed).toHaveLength(0);
    expect(
      await prisma.fileObject.findUnique({
        where: { userId_hash: { userId, hash } },
      }),
    ).not.toBeNull();
  });

  it("候选池排除账本引用与 Agent 引用行，并正确统计受保护数量", async () => {
    const userId = testUid(9005);
    const ledgerHash = hashOf(7);
    const agentHash = hashOf(8);
    await createOldObject(userId, ledgerHash);
    await createOldObject(userId, agentHash);
    await prisma.fileRef.create({
      data: { userId, sourceType: "canvas", sourceId: "c1", hash: ledgerHash, count: 1 },
    });
    await prisma.user.create({
      data: { id: userId, username: "gc-agent-ref-user", hashedPassword: "x" },
    });
    const session = await prisma.agentSession.create({
      data: { userId, title: "gc test" },
    });
    await prisma.agentMessage.create({
      data: {
        sessionId: session.id,
        role: "user",
        content: "hi",
        refImages: JSON.stringify([`${userId}/${agentHash.slice(0, 2)}/${agentHash}.png`]),
      },
    });

    const report = await gc.runStorageGc();
    expect(report.reclaimed).toEqual([]);
    expect(report.ledgerProtected).toBeGreaterThanOrEqual(1);
    expect(report.agentProtected).toBeGreaterThanOrEqual(1);
    expect(mocks.delete).not.toHaveBeenCalled();
  });
});
