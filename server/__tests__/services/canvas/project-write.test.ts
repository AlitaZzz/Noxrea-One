/**
 * 画布写用例测试（specs/canvas/canvas-save-operations-sync.md 规则 1、4、5；
 * specs/platform/server-crud-service-boundary.md 第 2 节）。
 * 用真实租约临界区与纯函数，锁定：元数据写免门禁、operations 写租约/回执/版本三闸、
 * 回执幂等与重用拒绝、封面严格解析、内容与封面账本的条件写入，以及行读写只经 crud 原语。
 */
import { testUid } from "../../helpers/test-ids";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasOperation } from "@leosa/shared/canvas-operations";

const mocks = vi.hoisted(() => ({
  withTransaction: vi.fn(),
  getProjectRowForWriteTx: vi.fn(),
  updateProjectRowTx: vi.fn(),
  getProjectRevision: vi.fn(),
  findCanvasMutationReceiptTx: vi.fn(),
  findCanvasMutationReceipt: vi.fn(),
  createCanvasMutationReceiptTx: vi.fn(),
  replaceSourceFileRefsTx: vi.fn(),
  replaceSourceFileRefTx: vi.fn(),
}));

vi.mock("@server/core/database/transaction", () => ({
  withTransaction: mocks.withTransaction,
}));
vi.mock("@server/crud/canvas", () => ({
  getProjectRowForWriteTx: mocks.getProjectRowForWriteTx,
  updateProjectRowTx: mocks.updateProjectRowTx,
  getProjectRevision: mocks.getProjectRevision,
  findCanvasMutationReceiptTx: mocks.findCanvasMutationReceiptTx,
  findCanvasMutationReceipt: mocks.findCanvasMutationReceipt,
  createCanvasMutationReceiptTx: mocks.createCanvasMutationReceiptTx,
}));
vi.mock("@server/crud/file-ref-ledger", () => ({
  replaceSourceFileRefsTx: mocks.replaceSourceFileRefsTx,
  replaceSourceFileRefTx: mocks.replaceSourceFileRefTx,
}));

import { joinCanvasRoom, resetCanvasPresence } from "@server/services/canvas/editor-lease";
import {
  applyCanvasProjectOperations,
  updateProject,
  CanvasCoverKeyError,
  CanvasLeaseLostError,
  CanvasMutationIdReusedError,
} from "@server/services/canvas/project-write";
import { Prisma } from "@server/core/database/generated/client";
import { CanvasOperationRejectedError } from "@leosa/shared/canvas-operations";
import { canvasOperationsDigest } from "@server/utils/canvas-operations";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const USER_ID = testUid(1);
const key = (hash: string) => `${USER_ID}/${hash.slice(0, 2)}/${hash}.png`;
const TX = { name: "tx", $queryRaw: vi.fn(async () => []) };
const MUTATION_ID = "mutation-0001";

const baseCanvas = {
  nodes: [{ id: "n1", type: "image-node", position: { x: 0, y: 0 }, data: { src: key(HASH_A) } }],
  edges: [] as unknown[],
};

const row = {
  id: "p1",
  revision: 3,
  canvasData: baseCanvas as Record<string, unknown>,
  coverKey: null as string | null,
};

function updatedRow(patch: { name?: string; canvasData?: Record<string, unknown>; coverKey?: string | null }) {
  return {
    id: row.id,
    userId: "01900000-0000-7000-8000-000000000001",
    name: patch.name ?? "Demo",
    revision: patch.canvasData !== undefined ? row.revision + 1 : row.revision,
    canvasData: patch.canvasData ?? row.canvasData,
    nodeCount: 0,
    thumbnailSrc: null,
    coverKey: patch.coverKey !== undefined ? patch.coverKey : row.coverKey,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
}

/** 在项目 p1 的房间内取得真实租约令牌 */
function joinAs(sid = "A"): number {
  return joinCanvasRoom("p1", sid, () => {}).leaseToken;
}

function opsInput(operations: CanvasOperation[], overrides: { baseRevision?: number; lease?: number; mutationId?: string } = {}) {
  return {
    mutationId: overrides.mutationId ?? MUTATION_ID,
    baseRevision: overrides.baseRevision ?? 3,
    operations,
    lease: overrides.lease ?? joinAs(),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  resetCanvasPresence();
  mocks.withTransaction.mockImplementation((fn: (tx: unknown) => Promise<unknown>) => fn(TX));
  mocks.getProjectRowForWriteTx.mockResolvedValue({ ...row, canvasData: structuredClone(row.canvasData) });
  mocks.updateProjectRowTx.mockImplementation(
    async (_tx: unknown, _current: typeof row, patch: Parameters<typeof updatedRow>[0]) => updatedRow(patch),
  );
  mocks.getProjectRevision.mockResolvedValue(row.revision);
  mocks.findCanvasMutationReceiptTx.mockResolvedValue(null);
  mocks.findCanvasMutationReceipt.mockResolvedValue(null);
  mocks.createCanvasMutationReceiptTx.mockResolvedValue(undefined);
});

describe("元数据写（改名 / 封面，免租约）", () => {
  it("纯改名：不进租约校验，只写 name 且不触碰账本", async () => {
    const result = await updateProject("p1", USER_ID, { name: "renamed" });

    expect(mocks.getProjectRevision).not.toHaveBeenCalled();
    expect(mocks.getProjectRowForWriteTx).toHaveBeenCalledWith(TX, "p1", USER_ID);
    expect(mocks.updateProjectRowTx).toHaveBeenCalledWith(TX, expect.objectContaining({ id: "p1" }), {
      name: "renamed",
      coverKey: undefined,
    });
    expect(mocks.replaceSourceFileRefsTx).not.toHaveBeenCalled();
    expect(mocks.replaceSourceFileRefTx).not.toHaveBeenCalled();
    expect(result).toMatchObject({ id: "p1", name: "renamed" });
  });

  it("设置封面：按 canvas_cover 来源登记，不写内容账本", async () => {
    await updateProject("p1", USER_ID, { coverKey: key(HASH_B) });

    expect(mocks.updateProjectRowTx.mock.calls[0]![2]).toEqual({
      name: undefined,
      coverKey: key(HASH_B),
    });
    expect(mocks.replaceSourceFileRefsTx).not.toHaveBeenCalled();
    expect(mocks.replaceSourceFileRefTx).toHaveBeenCalledWith(
      TX,
      { userId: "01900000-0000-7000-8000-000000000001", sourceType: "canvas_cover", sourceId: "p1" },
      key(HASH_B),
    );
  });

  it("清除封面（null）：登记空引用，不解析 key", async () => {
    await updateProject("p1", USER_ID, { coverKey: null });

    expect(mocks.replaceSourceFileRefTx).toHaveBeenCalledWith(
      TX,
      { userId: "01900000-0000-7000-8000-000000000001", sourceType: "canvas_cover", sourceId: "p1" },
      null,
    );
  });

  it("封面不是存储 key：写行前抛 CanvasCoverKeyError，零写入", async () => {
    await expect(updateProject("p1", USER_ID, { coverKey: "https://evil.example/x.png" }))
      .rejects.toBeInstanceOf(CanvasCoverKeyError);

    expect(mocks.updateProjectRowTx).not.toHaveBeenCalled();
    expect(mocks.replaceSourceFileRefTx).not.toHaveBeenCalled();
  });

  it("项目不存在：返回 null，不写账本", async () => {
    mocks.getProjectRowForWriteTx.mockResolvedValue(null);

    await expect(updateProject("p1", USER_ID, { coverKey: key(HASH_B) })).resolves.toBeNull();
    expect(mocks.updateProjectRowTx).not.toHaveBeenCalled();
    expect(mocks.replaceSourceFileRefTx).not.toHaveBeenCalled();
  });
});

describe("operations 写（租约 + 回执 + 版本三闸）", () => {
  it("合法提交：应用 operations、写行、引用集合变化时重算账本并写回执，返回 revision", async () => {
    const operations: CanvasOperation[] = [
      { type: "patch_node", id: "n1", set: [{ path: ["data", "src"], value: key(HASH_B) }] },
    ];

    const result = await applyCanvasProjectOperations("p1", USER_ID, opsInput(operations));

    expect(result).toEqual({ revision: 4, mutationId: MUTATION_ID });
    const patch = mocks.updateProjectRowTx.mock.calls[0]![2] as {
      canvasData?: Record<string, unknown>;
      name?: unknown;
      coverKey?: unknown;
    };
    expect(patch.name).toBeUndefined();
    expect(patch.coverKey).toBeUndefined();
    expect(patch.canvasData).toEqual({
      nodes: [{ id: "n1", type: "image-node", position: { x: 0, y: 0 }, data: { src: key(HASH_B) } }],
      edges: [],
    });
    expect(mocks.replaceSourceFileRefsTx).toHaveBeenCalledTimes(1);
    const [, source, counts] = mocks.replaceSourceFileRefsTx.mock.calls[0] as unknown as [
      unknown,
      { sourceType: string; sourceId: string },
      Map<string, number>,
    ];
    expect(source).toMatchObject({ sourceType: "canvas", sourceId: "p1" });
    expect(Object.fromEntries(counts)).toEqual({ [HASH_B]: 1 });
    expect(mocks.createCanvasMutationReceiptTx).toHaveBeenCalledWith(TX, {
      projectId: "p1",
      mutationId: MUTATION_ID,
      payloadDigest: canvasOperationsDigest(3, operations),
      revision: 4,
    });
  });

  it("仅布局/位置变化（引用集合一致）不写内容账本", async () => {
    await applyCanvasProjectOperations(
      "p1",
      USER_ID,
      opsInput([{ type: "patch_node", id: "n1", set: [{ path: ["position"], value: { x: 9, y: 9 } }] }]),
    );

    expect(mocks.updateProjectRowTx).toHaveBeenCalled();
    expect(mocks.replaceSourceFileRefsTx).not.toHaveBeenCalled();
    expect(mocks.replaceSourceFileRefTx).not.toHaveBeenCalled();
  });

  it("新增/删除节点与连线：同一事务内更新内容与账本", async () => {
    await applyCanvasProjectOperations(
      "p1",
      USER_ID,
      opsInput([
        { type: "create_node", node: { id: "n2", type: "text-node", position: { x: 10, y: 20 }, data: {} } },
        { type: "create_edge", edge: { id: "e1", source: "n1", target: "n2" } },
      ]),
    );

    const patch = mocks.updateProjectRowTx.mock.calls[0]![2] as { canvasData: Record<string, unknown> };
    expect((patch.canvasData.nodes as Array<{ id: string }>).map((n) => n.id)).toEqual(["n1", "n2"]);
    expect(patch.canvasData.edges).toEqual([{ id: "e1", source: "n1", target: "n2" }]);
    expect(mocks.createCanvasMutationReceiptTx).toHaveBeenCalledTimes(1);
  });

  it("应用结果不符合客户端文档最小结构：整批拒绝且不写行/账本/回执", async () => {
    await expect(
      applyCanvasProjectOperations("p1", USER_ID, opsInput([
        { type: "patch_node", id: "n1", set: [{ path: ["data"], value: 1 }] },
      ])),
    ).rejects.toMatchObject({ reason: "canvas.invalid_operation" });
    await expect(
      applyCanvasProjectOperations("p1", USER_ID, opsInput([
        { type: "create_node", node: { id: "n2", type: "text-node", data: {} } },
      ])),
    ).rejects.toMatchObject({ reason: "canvas.invalid_operation" });
    expect(mocks.updateProjectRowTx).not.toHaveBeenCalled();
    expect(mocks.replaceSourceFileRefsTx).not.toHaveBeenCalled();
    expect(mocks.createCanvasMutationReceiptTx).not.toHaveBeenCalled();
  });

  it("缺租约令牌：拒绝落库，错误携带当前版本，事务不进入", async () => {
    mocks.getProjectRevision.mockResolvedValue(5);

    await expect(
      applyCanvasProjectOperations("p1", USER_ID, {
        mutationId: MUTATION_ID,
        baseRevision: 3,
        operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data"], value: {} }] }],
        lease: 0,
      }),
    ).rejects.toMatchObject({ currentRevision: 5 });

    expect(mocks.getProjectRevision).toHaveBeenCalledWith("p1", USER_ID);
    expect(mocks.getProjectRowForWriteTx).not.toHaveBeenCalled();
    expect(mocks.updateProjectRowTx).not.toHaveBeenCalled();
  });

  it("被接管的旧令牌：拒绝落库，错误携带当前版本", async () => {
    const staleToken = joinAs("A");
    joinAs("B");
    mocks.getProjectRevision.mockResolvedValue(7);

    await expect(
      applyCanvasProjectOperations("p1", USER_ID, opsInput(
        [{ type: "patch_node", id: "n1", set: [{ path: ["data"], value: {} }] }],
        { lease: staleToken },
      )),
    ).rejects.toBeInstanceOf(CanvasLeaseLostError);

    expect(mocks.updateProjectRowTx).not.toHaveBeenCalled();
    expect(mocks.createCanvasMutationReceiptTx).not.toHaveBeenCalled();
  });

  it("baseRevision 与行版本不一致：抛 CanvasRevisionConflictError 并携带当前版本", async () => {
    await expect(
      applyCanvasProjectOperations("p1", USER_ID, opsInput(
        [{ type: "patch_node", id: "n1", set: [{ path: ["data"], value: {} }] }],
        { baseRevision: 2 },
      )),
    ).rejects.toMatchObject({ currentRevision: 3 });

    expect(mocks.updateProjectRowTx).not.toHaveBeenCalled();
    expect(mocks.replaceSourceFileRefsTx).not.toHaveBeenCalled();
    expect(mocks.createCanvasMutationReceiptTx).not.toHaveBeenCalled();
  });

  it("幂等重放：同 mutationId 同摘要直接返回首次结果，不重复应用、不写行与回执", async () => {
    const operations: CanvasOperation[] = [
      { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], value: "x" }] },
    ];
    mocks.findCanvasMutationReceiptTx.mockResolvedValue({
      payloadDigest: canvasOperationsDigest(2, operations),
      revision: 4,
    });

    const result = await applyCanvasProjectOperations("p1", USER_ID, opsInput(operations, { baseRevision: 2 }));

    expect(result).toEqual({ revision: 4, mutationId: MUTATION_ID });
    expect(mocks.findCanvasMutationReceiptTx).toHaveBeenCalledWith(TX, "p1", MUTATION_ID);
    expect(mocks.updateProjectRowTx).not.toHaveBeenCalled();
    expect(mocks.createCanvasMutationReceiptTx).not.toHaveBeenCalled();
    expect(mocks.replaceSourceFileRefsTx).not.toHaveBeenCalled();
  });

  it("同 mutationId 不同请求内容：抛 CanvasMutationIdReusedError", async () => {
    mocks.findCanvasMutationReceiptTx.mockResolvedValue({ payloadDigest: "other-digest", revision: 4 });

    await expect(
      applyCanvasProjectOperations("p1", USER_ID, opsInput([
        { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], value: "x" }] },
      ])),
    ).rejects.toBeInstanceOf(CanvasMutationIdReusedError);

    expect(mocks.updateProjectRowTx).not.toHaveBeenCalled();
    expect(mocks.createCanvasMutationReceiptTx).not.toHaveBeenCalled();
  });

  it("并发同 mutationId 唯一约束冲突：回滚后按已提交回执返回首次结果或拒绝重用", async () => {
    const operations: CanvasOperation[] = [
      { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], value: "x" }] },
    ];
    const digest = canvasOperationsDigest(3, operations);
    const uniqueError = new Prisma.PrismaClientKnownRequestError("unique constraint", {
      code: "P2002",
      clientVersion: "test",
    });

    mocks.createCanvasMutationReceiptTx.mockRejectedValueOnce(uniqueError);
    mocks.findCanvasMutationReceipt.mockResolvedValueOnce({ payloadDigest: digest, revision: 4 });
    await expect(applyCanvasProjectOperations("p1", USER_ID, opsInput(operations))).resolves.toEqual({
      revision: 4,
      mutationId: MUTATION_ID,
    });

    mocks.createCanvasMutationReceiptTx.mockRejectedValueOnce(uniqueError);
    mocks.findCanvasMutationReceipt.mockResolvedValueOnce({ payloadDigest: "other-digest", revision: 4 });
    await expect(applyCanvasProjectOperations("p1", USER_ID, opsInput(operations)))
      .rejects.toBeInstanceOf(CanvasMutationIdReusedError);

    mocks.createCanvasMutationReceiptTx.mockRejectedValueOnce(uniqueError);
    mocks.findCanvasMutationReceipt.mockResolvedValueOnce(null);
    await expect(applyCanvasProjectOperations("p1", USER_ID, opsInput(operations)))
      .rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
  });

  it("对象缺失/已存在/非法操作：整批拒绝，不写行、不写账本、不写回执", async () => {
    await expect(
      applyCanvasProjectOperations("p1", USER_ID, opsInput([
        { type: "patch_node", id: "missing", set: [{ path: ["data"], value: 1 }] },
      ])),
    ).rejects.toMatchObject({ reason: "canvas.object_missing" });

    await expect(
      applyCanvasProjectOperations("p1", USER_ID, opsInput([
        { type: "create_node", node: { id: "n1", type: "x", data: {} } },
      ])),
    ).rejects.toMatchObject({ reason: "canvas.object_conflict" });

    await expect(
      applyCanvasProjectOperations("p1", USER_ID, opsInput([
        { type: "create_edge", edge: { id: "e1", source: "n1", target: "ghost" } },
      ])),
    ).rejects.toBeInstanceOf(CanvasOperationRejectedError);

    expect(mocks.updateProjectRowTx).not.toHaveBeenCalled();
    expect(mocks.replaceSourceFileRefsTx).not.toHaveBeenCalled();
    expect(mocks.createCanvasMutationReceiptTx).not.toHaveBeenCalled();
  });

  it("项目不存在：返回 null，不写账本与回执", async () => {
    mocks.getProjectRowForWriteTx.mockResolvedValue(null);

    await expect(
      applyCanvasProjectOperations("p1", USER_ID, opsInput([
        { type: "patch_node", id: "n1", set: [{ path: ["data"], value: {} }] },
      ])),
    ).resolves.toBeNull();
    expect(mocks.replaceSourceFileRefsTx).not.toHaveBeenCalled();
    expect(mocks.createCanvasMutationReceiptTx).not.toHaveBeenCalled();
  });

  it("行在事务内被并发删除（update 返回 null 且重读不存在）：返回 null 并跳过账本与回执", async () => {
    mocks.updateProjectRowTx.mockResolvedValue(null);
    mocks.getProjectRowForWriteTx
      .mockResolvedValueOnce({ ...row, canvasData: structuredClone(row.canvasData) })
      .mockResolvedValueOnce(null);

    await expect(
      applyCanvasProjectOperations("p1", USER_ID, opsInput([
        { type: "patch_node", id: "n1", set: [{ path: ["data", "src"], value: key(HASH_B) }] },
      ])),
    ).resolves.toBeNull();

    expect(mocks.replaceSourceFileRefsTx).not.toHaveBeenCalled();
    expect(mocks.createCanvasMutationReceiptTx).not.toHaveBeenCalled();
  });

  it("update 因 revision CAS 不匹配失败（行仍存在）：抛 CanvasRevisionConflictError 并携带最新版本", async () => {
    mocks.updateProjectRowTx.mockResolvedValue(null);
    mocks.getProjectRowForWriteTx
      .mockResolvedValueOnce({ ...row, canvasData: structuredClone(row.canvasData) })
      .mockResolvedValueOnce({ ...row, revision: 5, canvasData: structuredClone(row.canvasData) });

    await expect(
      applyCanvasProjectOperations("p1", USER_ID, opsInput([
        { type: "patch_node", id: "n1", set: [{ path: ["data", "src"], value: key(HASH_B) }] },
      ])),
    ).rejects.toMatchObject({ currentRevision: 5 });

    expect(mocks.createCanvasMutationReceiptTx).not.toHaveBeenCalled();
  });
});
