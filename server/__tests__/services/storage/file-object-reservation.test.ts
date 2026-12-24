/**
 * 文件对象写入预留（GC 并发护栏）单测：
 * 插入新建 / 冲突刷新 updated_at / GC 删行后重试插入；
 * 失败清理仅针对本次新建行、带 updated_at 与引用条件；清理异常不掩盖原始写入错误。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  executeRaw: vi.fn(),
}));

vi.mock("@server/core/database/client", () => ({
  prisma: {
    $queryRaw: mocks.queryRaw,
    $executeRaw: mocks.executeRaw,
  },
}));
vi.mock("@server/core/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import {
  abandonFileObjectReservation,
  reserveAndWriteFileObject,
  reserveFileObject,
} from "@server/services/storage/file-object-reservation";

const INPUT = {
  userId: "01900000-0000-7000-8000-000000000003",
  hash: "a".repeat(64),
  size: 123,
  mimeType: "image/png",
  ext: ".png",
  source: "upload",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.executeRaw.mockResolvedValue(1);
});

describe("reserveFileObject", () => {
  it("插入成功返回 created=true，写全落库元数据并置 updated_at", async () => {
    mocks.queryRaw.mockResolvedValueOnce([{ hash: INPUT.hash }]);
    const reservation = await reserveFileObject(INPUT);
    expect(reservation.created).toBe(true);
    expect(reservation.reservedAt).toBeInstanceOf(Date);
    expect(mocks.queryRaw).toHaveBeenCalledTimes(1);
    const sql = mocks.queryRaw.mock.calls[0][0] as { text: string; values: unknown[] };
    expect(sql.text).toContain("INSERT INTO file_objects");
    expect(sql.text).toContain("ON CONFLICT (user_id, hash) DO NOTHING");
    expect(sql.values).toEqual(expect.arrayContaining([
      INPUT.userId,
      INPUT.hash,
      BigInt(INPUT.size),
      INPUT.mimeType,
      INPUT.ext,
      INPUT.source,
      reservation.reservedAt,
    ]));
  });

  it("行已存在则刷新 updated_at，返回 created=false", async () => {
    mocks.queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ hash: INPUT.hash }]);
    const reservation = await reserveFileObject(INPUT);
    expect(reservation.created).toBe(false);
    expect(mocks.queryRaw).toHaveBeenCalledTimes(2);
    const updateSql = mocks.queryRaw.mock.calls[1][0] as { text: string; values: unknown[] };
    expect(updateSql.text).toContain("UPDATE file_objects");
    expect(updateSql.text).toContain("SET updated_at =");
    expect(updateSql.values).toEqual(expect.arrayContaining([reservation.reservedAt, INPUT.userId, INPUT.hash]));
  });

  it("插入冲突后行被并发 GC 删除（UPDATE 影响 0 行）：重试插入成功", async () => {
    mocks.queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ hash: INPUT.hash }]);
    const reservation = await reserveFileObject(INPUT);
    expect(reservation.created).toBe(true);
    expect(mocks.queryRaw).toHaveBeenCalledTimes(3);
  });

  it("连续竞争失败超过重试上限时抛错", async () => {
    mocks.queryRaw.mockResolvedValue([]);
    await expect(reserveFileObject(INPUT)).rejects.toThrow("Failed to reserve file object");
    expect(mocks.queryRaw).toHaveBeenCalledTimes(6);
  });
});

describe("abandonFileObjectReservation", () => {
  const reservation = { created: true, reservedAt: new Date("2026-12-19T00:00:00Z") };

  it("仅本次新建行执行条件删除：绑定 updated_at、无引用计数、无账本与 Agent 引用", async () => {
    await abandonFileObjectReservation(INPUT, reservation);
    expect(mocks.executeRaw).toHaveBeenCalledTimes(1);
    const sql = mocks.executeRaw.mock.calls[0][0] as { text: string; values: unknown[] };
    expect(sql.text).toContain("DELETE FROM file_objects");
    expect(sql.text).toContain("fo.updated_at =");
    expect(sql.text).toContain("fo.ref_count <= 0");
    expect(sql.text).toContain("file_refs");
    expect(sql.text).toContain("agent_messages");
    expect(sql.values).toEqual(expect.arrayContaining([INPUT.userId, INPUT.hash, reservation.reservedAt]));
  });

  it("非新建预留不做删除（既有行由原持有者/GC 管理）", async () => {
    await abandonFileObjectReservation(INPUT, { ...reservation, created: false });
    expect(mocks.executeRaw).not.toHaveBeenCalled();
  });

  it("清理失败留痕不抛错（不掩盖调用方的原始写入失败）", async () => {
    mocks.executeRaw.mockRejectedValueOnce(new Error("db down"));
    await expect(abandonFileObjectReservation(INPUT, reservation)).resolves.toBeUndefined();
  });
});

describe("reserveAndWriteFileObject", () => {
  it("写内容失败时撤销本次新建预留并原样上抛", async () => {
    mocks.queryRaw.mockResolvedValueOnce([{ hash: INPUT.hash }]);
    await expect(
      reserveAndWriteFileObject(INPUT, async () => {
        throw new Error("put failed");
      }),
    ).rejects.toThrow("put failed");
    expect(mocks.executeRaw).toHaveBeenCalledTimes(1);
  });

  it("写内容成功时不清理预留行", async () => {
    mocks.queryRaw.mockResolvedValueOnce([{ hash: INPUT.hash }]);
    await reserveAndWriteFileObject(INPUT, async () => {});
    expect(mocks.executeRaw).not.toHaveBeenCalled();
  });
});
