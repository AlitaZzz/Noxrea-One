/**
 * adjustFileRefCountTx 直测（R3-6：file-ref-ledger.test 中该函数被 mock，
 * 这是账本事实来源组件本身的回归锁定）。
 * 锁定：差值语义（正增/负减/零短路）、upsert 兜底形状、
 * P2025（聚合行已被外部清理）吞掉不阻塞账本删除、其他错误原样抛出。
 */
import { Prisma } from "@server/core/database/generated/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@server/core/database/client", () => ({ prisma: {} }));

import { adjustFileRefCountTx } from "@server/crud/file";

function makeTx() {
  return {
    fileObject: {
      upsert: vi.fn().mockResolvedValue({}),
      update: vi.fn().mockResolvedValue({}),
    },
  };
}

describe("adjustFileRefCountTx", () => {
  let tx: ReturnType<typeof makeTx>;
  beforeEach(() => {
    tx = makeTx();
  });

  it("delta=0 直接返回，不触库", async () => {
    await adjustFileRefCountTx(tx as never, "01900000-0000-7000-8000-000000000001", "h1", 0);
    expect(tx.fileObject.upsert).not.toHaveBeenCalled();
    expect(tx.fileObject.update).not.toHaveBeenCalled();
  });

  it("delta>0 → upsert：已有行增量，无行以 delta 为初始 refCount", async () => {
    await adjustFileRefCountTx(tx as never, "01900000-0000-7000-8000-000000000001", "h1", 3);
    expect(tx.fileObject.upsert).toHaveBeenCalledWith({
      where: { userId_hash: { userId: "01900000-0000-7000-8000-000000000001", hash: "h1" } },
      update: { refCount: { increment: 3 } },
      create: { userId: "01900000-0000-7000-8000-000000000001", hash: "h1", refCount: 3, size: 0, mimeType: "", ext: "" },
    });
    expect(tx.fileObject.update).not.toHaveBeenCalled();
  });

  it("delta<0 → update decrement（-delta）", async () => {
    await adjustFileRefCountTx(tx as never, "01900000-0000-7000-8000-000000000001", "h1", -2);
    expect(tx.fileObject.update).toHaveBeenCalledWith({
      where: { userId_hash: { userId: "01900000-0000-7000-8000-000000000001", hash: "h1" } },
      data: { refCount: { decrement: 2 } },
    });
    expect(tx.fileObject.upsert).not.toHaveBeenCalled();
  });

  it("delta<0 遇 P2025（聚合行已被外部清理）→ 吞掉不抛", async () => {
    tx.fileObject.update.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError("not found", { code: "P2025", clientVersion: "test" })
    );
    await expect(adjustFileRefCountTx(tx as never, "01900000-0000-7000-8000-000000000001", "h1", -1)).resolves.toBeUndefined();
  });

  it("delta<0 遇其他错误 → 原样抛出（不吞）", async () => {
    tx.fileObject.update.mockRejectedValueOnce(new Error("boom"));
    await expect(adjustFileRefCountTx(tx as never, "01900000-0000-7000-8000-000000000001", "h1", -1)).rejects.toThrow("boom");
  });
});
