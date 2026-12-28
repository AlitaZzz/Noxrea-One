/**
 * 画布 operations 幂等回执清理（specs/canvas/canvas-save-operations-sync.md 规则 5.5）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  deleteMany: vi.fn(),
}));

vi.mock("@server/core/database/client", () => ({
  prisma: {
    canvasMutationReceipt: {
      findMany: (...args: unknown[]) => mocks.findMany(...args),
      deleteMany: (...args: unknown[]) => mocks.deleteMany(...args),
    },
  },
}));

import { cleanupCanvasMutationReceipts } from "@server/services/canvas/receipt-cleanup";

const DAY = 24 * 60 * 60 * 1000;

interface Receipt {
  id: string;
  createdAt: Date;
}

let store: Receipt[];

beforeEach(() => {
  vi.clearAllMocks();
  store = [];
  mocks.findMany.mockImplementation(async (args: {
    where: { createdAt: { lt: Date } };
    take: number;
  }) => {
    const cutoff = args.where.createdAt.lt;
    return store
      .filter((row) => row.createdAt < cutoff)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .slice(0, args.take)
      .map((row) => ({ id: row.id }));
  });
  mocks.deleteMany.mockImplementation(async (args: { where: { id: { in: string[] } } }) => {
    const ids = new Set(args.where.id.in);
    const before = store.length;
    store = store.filter((row) => !ids.has(row.id));
    return { count: before - store.length };
  });
});

describe("cleanupCanvasMutationReceipts", () => {
  it("只删除创建超过 7 天的回执，未超期回执保留", async () => {
    const now = Date.now();
    store = [
      { id: "old-1", createdAt: new Date(now - 8 * DAY) },
      { id: "old-2", createdAt: new Date(now - 7 * DAY - 1) },
      { id: "fresh", createdAt: new Date(now - 6 * DAY) },
    ];

    const deleted = await cleanupCanvasMutationReceipts(now);

    expect(deleted).toBe(2);
    expect(store.map((row) => row.id)).toEqual(["fresh"]);
    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { createdAt: { lt: new Date(now - 7 * DAY) } },
        take: 1000,
        orderBy: { createdAt: "asc" },
      }),
    );
    expect(mocks.findMany.mock.calls[0]![0]).toMatchObject({ select: { id: true } });
  });

  it("超过单批上限时分批删除，直至清理完毕", async () => {
    const now = Date.now();
    store = Array.from({ length: 2500 }, (_, index) => ({
      id: `old-${index}`,
      createdAt: new Date(now - 8 * DAY + index),
    }));

    const deleted = await cleanupCanvasMutationReceipts(now);

    expect(deleted).toBe(2500);
    expect(store).toHaveLength(0);
    expect(mocks.deleteMany).toHaveBeenCalledTimes(3);
  });

  it("无过期回执：不调用删除", async () => {
    const now = Date.now();
    store = [{ id: "fresh", createdAt: new Date(now - DAY) }];

    await expect(cleanupCanvasMutationReceipts(now)).resolves.toBe(0);
    expect(mocks.deleteMany).not.toHaveBeenCalled();
  });
});
