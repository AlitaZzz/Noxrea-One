/**
 * 目录 CRUD 业务规则回归测试（mock prisma + 事务直通）：
 * 同级目录重名大小写不敏感（含服务端冲突分支）、最多两层目录深度、系统目录保护。
 */
import { testUid } from "../helpers/test-ids";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    assetFolder: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    $executeRaw: vi.fn(),
  };
  return {
    tx,
    withUserWriteTx: vi.fn(async (_userId: string, fn: (tx: unknown) => Promise<unknown>) => fn(tx)),
  };
});

vi.mock("@server/core/database/client", () => ({
  prisma: {
    assetFolder: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
    $transaction: vi.fn((fn: (tx: unknown) => Promise<unknown>) => fn(mocks.tx)),
  },
}));

vi.mock("@server/crud/user-write-lock", () => ({
  withUserWriteTx: mocks.withUserWriteTx,
}));

import {
  AssetOperationError,
  createFolder,
  updateFolder,
} from "@server/crud/asset";

const UNCATEGORIZED = { id: 1, kind: "uncategorized", parentId: null, scope: "personal" };

beforeEach(() => {
  vi.clearAllMocks();
});

async function expectCode(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toSatisfy(
    (error: unknown) => error instanceof AssetOperationError && error.code === code,
  );
}

describe("createFolder 规则", () => {
  it("父目录已有父级（将形成第三层）返回 folder_depth_exceeded", async () => {
    mocks.tx.assetFolder.findFirst.mockImplementation(async (args: { where: { kind?: string } }) => {
      if (args.where.kind === "uncategorized") return UNCATEGORIZED;
      return { id: 10, kind: "normal", parentId: 5, scope: "personal" };
    });

    await expectCode(createFolder(testUid(1), { name: "L3", parentId: 10 }), "folder_depth_exceeded");
    expect(mocks.tx.assetFolder.create).not.toHaveBeenCalled();
  });

  it("父目录是系统未分类目录返回 uncategorized_folder_protected", async () => {
    mocks.tx.assetFolder.findFirst.mockImplementation(async (args: { where: { kind?: string; id?: number } }) => {
      if (args.where.kind === "uncategorized" && args.where.id === undefined) return UNCATEGORIZED;
      return UNCATEGORIZED;
    });

    await expectCode(createFolder(testUid(1), { name: "Child", parentId: 1 }), "uncategorized_folder_protected");
    expect(mocks.tx.assetFolder.create).not.toHaveBeenCalled();
  });

  it("同级目录重名（大小写不敏感查询）返回 folder_name_conflict", async () => {
    mocks.tx.assetFolder.findFirst
      .mockResolvedValueOnce(UNCATEGORIZED)
      .mockResolvedValueOnce({ id: 9 });

    await expectCode(createFolder(testUid(1), { name: "design", parentId: null }), "folder_name_conflict");

    expect(mocks.tx.assetFolder.findFirst).toHaveBeenLastCalledWith({
      where: {
        userId: "01900000-0000-7000-8000-000000000001",
        scope: "personal",
        parentId: null,
        name: { equals: "design", mode: "insensitive" },
      },
      select: { id: true },
    });
    expect(mocks.tx.assetFolder.create).not.toHaveBeenCalled();
  });

  it("合法创建写入目录并返回直属计数序列化结果", async () => {
    mocks.tx.assetFolder.findFirst
      .mockResolvedValueOnce(UNCATEGORIZED)
      .mockResolvedValueOnce(null);
    mocks.tx.assetFolder.create.mockResolvedValue({
      id: 12,
      userId: "01900000-0000-7000-8000-000000000001",
      name: "Design",
      scope: "personal",
      kind: "normal",
      parentId: null,
      directCount: 0,
    });

    const folder = await createFolder(testUid(1), { name: "Design", parentId: null });

    expect(mocks.tx.assetFolder.create).toHaveBeenCalledWith({
      data: {
        userId: "01900000-0000-7000-8000-000000000001",
        name: "Design",
        scope: "personal",
        kind: "normal",
        parentId: null,
      },
    });
    expect(folder).toMatchObject({ id: 12, name: "Design", count: 0 });
  });
});

describe("updateFolder 规则", () => {
  const normalFolder = {
    id: 2,
    userId: "01900000-0000-7000-8000-000000000001",
    name: "Other",
    scope: "personal",
    kind: "normal",
    parentId: null,
  };

  it("目录不存在返回 folder_not_found", async () => {
    mocks.tx.assetFolder.findFirst.mockResolvedValueOnce(null);

    await expectCode(updateFolder(testUid(1), 2, "New"), "folder_not_found");
    expect(mocks.tx.assetFolder.update).not.toHaveBeenCalled();
  });

  it("系统未分类目录不可重命名", async () => {
    mocks.tx.assetFolder.findFirst.mockResolvedValueOnce(UNCATEGORIZED);

    await expectCode(updateFolder(testUid(1), 1, "Renamed"), "uncategorized_folder_protected");
    expect(mocks.tx.assetFolder.update).not.toHaveBeenCalled();
  });

  it("同级重名返回 folder_name_conflict（排除自身 id）", async () => {
    mocks.tx.assetFolder.findFirst
      .mockResolvedValueOnce(normalFolder)
      .mockResolvedValueOnce({ id: 3 });

    await expectCode(updateFolder(testUid(1), 2, "design"), "folder_name_conflict");

    expect(mocks.tx.assetFolder.findFirst).toHaveBeenLastCalledWith({
      where: {
        userId: "01900000-0000-7000-8000-000000000001",
        scope: "personal",
        parentId: null,
        name: { equals: "design", mode: "insensitive" },
        id: { not: 2 },
      },
      select: { id: true },
    });
    expect(mocks.tx.assetFolder.update).not.toHaveBeenCalled();
  });

  it("合法重命名更新并返回序列化结果", async () => {
    mocks.tx.assetFolder.findFirst
      .mockResolvedValueOnce(normalFolder)
      .mockResolvedValueOnce(null);
    mocks.tx.assetFolder.update.mockResolvedValue({
      ...normalFolder,
      name: "Renamed",
      directCount: 3,
    });

    const updated = await updateFolder(testUid(1), 2, "Renamed");

    expect(mocks.tx.assetFolder.update).toHaveBeenCalledWith({
      where: { id: 2 },
      data: { name: "Renamed" },
    });
    expect(updated).toMatchObject({ id: 2, name: "Renamed", count: 3 });
  });
});
