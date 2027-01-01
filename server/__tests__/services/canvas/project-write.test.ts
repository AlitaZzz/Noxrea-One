/**
 * 画布写用例测试（specs/canvas/canvas-operations-convergence.md；
 * specs/platform/server-crud-service-boundary.md 第 2 节）。
 * 锁定：元数据写免门禁、operations 写租约 / 行锁 / 回执 / 目标值收敛、
 * 内容实际变化才写行与账本、无变化批次只写回执、封面严格解析与 crud 原语边界。
 */
import { testUid } from "../../helpers/test-ids";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasOperation } from "@leosa/shared/canvas-document-ops";

const mocks = vi.hoisted(() => ({
  withTransaction: vi.fn(),
  getProjectRowForWriteTx: vi.fn(),
  lockProjectRowForContentWriteTx: vi.fn(),
  updateProjectRowTx: vi.fn(),
  getProjectRevision: vi.fn(),
  findCanvasMutationReceiptTx: vi.fn(),
  createCanvasMutationReceiptTx: vi.fn(),
  replaceSourceFileRefsTx: vi.fn(),
  replaceSourceFileRefTx: vi.fn(),
}));

vi.mock("@server/core/database/transaction", () => ({
  withTransaction: mocks.withTransaction,
}));
vi.mock("@server/crud/canvas", () => ({
  getProjectRowForWriteTx: mocks.getProjectRowForWriteTx,
  lockProjectRowForContentWriteTx: mocks.lockProjectRowForContentWriteTx,
  updateProjectRowTx: mocks.updateProjectRowTx,
  getProjectRevision: mocks.getProjectRevision,
  findCanvasMutationReceiptTx: mocks.findCanvasMutationReceiptTx,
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
  CanvasFieldConflictError,
  CanvasLeaseLostError,
  CanvasMutationIdReusedError,
} from "@server/services/canvas/project-write";
import { CanvasOperationRejectedError } from "@leosa/shared/canvas-document-ops";
import { canvasOperationsDigest } from "@server/utils/canvas-operations";
import { canvasSnapshotHash } from "@leosa/shared/canvas-snapshot";
import { canonicalizeCanvasDocumentValue } from "@leosa/shared/canvas-document";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const USER_ID = testUid(1);
const key = (hash: string) => `${USER_ID}/${hash.slice(0, 2)}/${hash}.png`;
const TX = { name: "tx", $queryRaw: vi.fn(async () => []) };
const MUTATION_ID = "mutation-0001";

const baseCanvas = {
  nodes: [{ id: "n1", type: "image-node", position: { x: 0, y: 0 }, data: { src: key(HASH_A) } }],
  edges: [] as unknown[],
  viewport: { x: 0, y: 0, zoom: 1 },
  minimapVisible: true,
  snapEnabled: true,
  agentModel: null,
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

const baseSnapshotHash = canvasSnapshotHash(canonicalizeCanvasDocumentValue(baseCanvas));

function opsInput(operations: CanvasOperation[], overrides: { lease?: number; mutationId?: string; baseRevision?: number; snapshotHash?: string } = {}) {
  return {
    mutationId: overrides.mutationId ?? MUTATION_ID,
    operations,
    lease: overrides.lease ?? joinAs(),
    baseRevision: overrides.baseRevision ?? row.revision,
    snapshotHash: overrides.snapshotHash ?? baseSnapshotHash,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  resetCanvasPresence();
  mocks.withTransaction.mockImplementation((fn: (tx: unknown) => Promise<unknown>) => fn(TX));
  mocks.getProjectRowForWriteTx.mockResolvedValue({ ...row, canvasData: structuredClone(row.canvasData) });
  mocks.lockProjectRowForContentWriteTx.mockResolvedValue({ ...row, canvasData: structuredClone(row.canvasData) });
  mocks.updateProjectRowTx.mockImplementation(
    async (_tx: unknown, _current: typeof row, patch: Parameters<typeof updatedRow>[0]) => updatedRow(patch),
  );
  mocks.getProjectRevision.mockResolvedValue(row.revision);
  mocks.findCanvasMutationReceiptTx.mockResolvedValue(null);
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

describe("operations 写（租约 + 行锁 + 回执 + 目标值收敛）", () => {
  const changeSrc: CanvasOperation = {
    type: "patch_node",
    id: "n1",
    set: [{ path: ["data", "src"], before: key(HASH_A), value: key(HASH_B) }],
  };
  const changePosition: CanvasOperation = {
    type: "patch_node",
    id: "n1",
    set: [{ path: ["position"], before: { x: 0, y: 0 }, value: { x: 9, y: 9 } }],
  };

  it("合法提交：锁行 → 应用 operations → 写行 → 引用集合变化时重算账本 → 写回执，revision + 1", async () => {
    const operations = [changeSrc];

    const result = await applyCanvasProjectOperations("p1", USER_ID, opsInput(operations));

    expect(result).toEqual({ revision: 4, mutationId: MUTATION_ID });
    expect(mocks.lockProjectRowForContentWriteTx).toHaveBeenCalledWith(TX, "p1", USER_ID);
    expect(mocks.findCanvasMutationReceiptTx).toHaveBeenCalledWith(TX, "p1", MUTATION_ID);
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
      viewport: { x: 0, y: 0, zoom: 1 },
      minimapVisible: true,
      snapEnabled: true,
      agentModel: null,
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
      payloadDigest: canvasOperationsDigest({ baseRevision: row.revision, snapshotHash: baseSnapshotHash, operations }),
      revision: 4,
    });
  });

  it("仅布局 / 位置变化（引用集合一致）不写内容账本", async () => {
    await applyCanvasProjectOperations("p1", USER_ID, opsInput([changePosition]));

    expect(mocks.updateProjectRowTx).toHaveBeenCalled();
    expect(mocks.replaceSourceFileRefsTx).not.toHaveBeenCalled();
    expect(mocks.replaceSourceFileRefTx).not.toHaveBeenCalled();
  });

  it("新增节点与连线：同一事务内更新内容与账本", async () => {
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

  it("历史空文档 {} 上 set_field 省略 before：按原始缺失键语义应用并补齐规范字段落库", async () => {
    mocks.lockProjectRowForContentWriteTx.mockResolvedValueOnce({ ...row, canvasData: {} });
    const operations: CanvasOperation[] = [
      { type: "set_field", field: "minimapVisible", value: false },
    ];

    const result = await applyCanvasProjectOperations("p1", USER_ID, opsInput(operations, {
      snapshotHash: canvasSnapshotHash(canonicalizeCanvasDocumentValue({})),
    }));

    expect(result).toEqual({ revision: 4, mutationId: MUTATION_ID });
    const patch = mocks.updateProjectRowTx.mock.calls[0]![2] as { canvasData?: Record<string, unknown> };
    expect(patch.canvasData).toEqual({
      nodes: [],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      minimapVisible: false,
      snapEnabled: true,
      agentModel: null,
    });
  });

  it("存储文档含运行态字段 / 顶层杂项：应用后按共享规范形态落库", async () => {
    mocks.lockProjectRowForContentWriteTx.mockResolvedValueOnce({
      ...row,
      canvasData: {
        nodes: [{ ...baseCanvas.nodes[0]!, selected: true, className: "rf-node" }],
        edges: [],
        legacyTop: true,
      },
    });

    await applyCanvasProjectOperations("p1", USER_ID, opsInput([changeSrc], {
      snapshotHash: canvasSnapshotHash(canonicalizeCanvasDocumentValue({
        nodes: [{ ...baseCanvas.nodes[0]!, selected: true, className: "rf-node" }],
        edges: [],
        legacyTop: true,
      })),
    }));

    const patch = mocks.updateProjectRowTx.mock.calls[0]![2] as { canvasData?: Record<string, unknown> };
    expect(patch.canvasData).toEqual({
      nodes: [{ id: "n1", type: "image-node", position: { x: 0, y: 0 }, data: { src: key(HASH_B) } }],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      minimapVisible: true,
      snapEnabled: true,
      agentModel: null,
    });
  });

  it("全部操作已满足（no-op）：不写项目行 / 摘要 / 账本，不递增 revision，只写回执", async () => {
    const operations: CanvasOperation[] = [
      { type: "patch_node", id: "n1", set: [{ path: ["data", "src"], before: "stale", value: key(HASH_A) }] },
      { type: "remove_node", id: "ghost", expected: { id: "ghost" } },
    ];

    const result = await applyCanvasProjectOperations("p1", USER_ID, opsInput(operations));

    expect(result).toEqual({ revision: 3, mutationId: MUTATION_ID });
    expect(mocks.updateProjectRowTx).not.toHaveBeenCalled();
    expect(mocks.replaceSourceFileRefsTx).not.toHaveBeenCalled();
    expect(mocks.createCanvasMutationReceiptTx).toHaveBeenCalledWith(TX, {
      projectId: "p1",
      mutationId: MUTATION_ID,
      payloadDigest: canvasOperationsDigest({ baseRevision: row.revision, snapshotHash: baseSnapshotHash, operations }),
      revision: 3,
    });
  });

  it("应用结果不符合客户端文档最小结构：整批拒绝且不写行 / 账本 / 回执", async () => {
    await expect(
      applyCanvasProjectOperations("p1", USER_ID, opsInput([
        { type: "patch_node", id: "n1", set: [{ path: ["data"], before: baseCanvas.nodes[0]!.data, value: 1 }] },
      ])),
    ).rejects.toMatchObject({ reason: "canvas.invalid_operation" });
    expect(mocks.updateProjectRowTx).not.toHaveBeenCalled();
    expect(mocks.replaceSourceFileRefsTx).not.toHaveBeenCalled();
    expect(mocks.createCanvasMutationReceiptTx).not.toHaveBeenCalled();
  });

  it("操作写入空组或连接能力非法边：整批拒绝且不写行 / 回执", async () => {
    await expect(
      applyCanvasProjectOperations("p1", USER_ID, opsInput([
        {
          type: "create_node",
          node: { id: "g1", type: "group-node", position: { x: 0, y: 0 }, data: { label: "empty" } },
        },
      ])),
    ).rejects.toMatchObject({ reason: "canvas.invalid_operation" });
    await expect(
      applyCanvasProjectOperations("p1", USER_ID, opsInput([
        {
          type: "create_node",
          node: { id: "u1", type: "image-node", position: { x: 0, y: 0 }, data: { src: "k", source: "upload" } },
        },
        { type: "create_edge", edge: { id: "e1", source: "n1", target: "u1" } },
      ])),
    ).rejects.toMatchObject({ reason: "canvas.invalid_operation" });
    expect(mocks.updateProjectRowTx).not.toHaveBeenCalled();
    expect(mocks.createCanvasMutationReceiptTx).not.toHaveBeenCalled();
  });

  it("删除组的批次：remove_node 连带成员与关联边，规范化校验通过并落库", async () => {
    const groupCanvas = {
      ...baseCanvas,
      nodes: [
        { id: "g1", type: "group-node", position: { x: 0, y: 0 }, data: { label: "g1" } },
        { id: "m1", type: "image-node", parentId: "g1", position: { x: 0, y: 0 }, data: { src: key(HASH_A) } },
      ],
      edges: [] as unknown[],
    };
    mocks.lockProjectRowForContentWriteTx.mockResolvedValue({
      ...row,
      canvasData: structuredClone(groupCanvas),
    });
    const result = await applyCanvasProjectOperations("p1", USER_ID, opsInput([
      { type: "remove_node", id: "g1", expected: groupCanvas.nodes[0] },
      { type: "remove_node", id: "m1", expected: groupCanvas.nodes[1] },
    ], { snapshotHash: canvasSnapshotHash(canonicalizeCanvasDocumentValue(groupCanvas)) }));
    expect(result?.revision).toBe(row.revision + 1);
    expect(mocks.updateProjectRowTx).toHaveBeenCalledWith(
      TX,
      expect.objectContaining({ id: "p1" }),
      expect.objectContaining({
        canvasData: expect.objectContaining({ nodes: [], edges: [] }),
      }),
    );
    expect(mocks.createCanvasMutationReceiptTx).toHaveBeenCalled();
  });

  it("缺租约令牌：拒绝落库，错误携带当前版本，事务不进入", async () => {
    mocks.getProjectRevision.mockResolvedValue(5);

    await expect(
      applyCanvasProjectOperations("p1", USER_ID, {
        mutationId: MUTATION_ID,
        operations: [changePosition],
        lease: 0,
        baseRevision: row.revision,
        snapshotHash: baseSnapshotHash,
      }),
    ).rejects.toMatchObject({ currentRevision: 5 });

    expect(mocks.getProjectRevision).toHaveBeenCalledWith("p1", USER_ID);
    expect(mocks.lockProjectRowForContentWriteTx).not.toHaveBeenCalled();
    expect(mocks.updateProjectRowTx).not.toHaveBeenCalled();
  });

  it("被接管的旧令牌：拒绝落库，错误携带当前版本", async () => {
    const staleToken = joinAs("A");
    joinAs("B");
    mocks.getProjectRevision.mockResolvedValue(7);

    await expect(
      applyCanvasProjectOperations("p1", USER_ID, opsInput([changePosition], { lease: staleToken })),
    ).rejects.toBeInstanceOf(CanvasLeaseLostError);

    expect(mocks.updateProjectRowTx).not.toHaveBeenCalled();
    expect(mocks.createCanvasMutationReceiptTx).not.toHaveBeenCalled();
  });

  it("基线既非当前值也非目标值：抛 CanvasFieldConflictError（携带当前 revision 与 detail），整批回滚", async () => {
    await expect(
      applyCanvasProjectOperations("p1", USER_ID, opsInput([{
        type: "patch_node",
        id: "n1",
        set: [{ path: ["data", "src"], before: "other", value: key(HASH_B) }],
      }])),
    ).rejects.toMatchObject({
      currentRevision: 3,
      detail: { id: "n1", path: ["data", "src"] },
    });

    expect(mocks.updateProjectRowTx).not.toHaveBeenCalled();
    expect(mocks.replaceSourceFileRefsTx).not.toHaveBeenCalled();
    expect(mocks.createCanvasMutationReceiptTx).not.toHaveBeenCalled();
  });

  it("幂等重放：同 mutationId 同摘要直接返回首次结果，不重复应用、不写行与回执", async () => {
    const operations = [changePosition];
    mocks.findCanvasMutationReceiptTx.mockResolvedValue({
      payloadDigest: canvasOperationsDigest({ baseRevision: row.revision, snapshotHash: baseSnapshotHash, operations }),
      revision: 4,
    });

    const result = await applyCanvasProjectOperations("p1", USER_ID, opsInput(operations));

    expect(result).toEqual({ revision: 4, mutationId: MUTATION_ID });
    expect(mocks.findCanvasMutationReceiptTx).toHaveBeenCalledWith(TX, "p1", MUTATION_ID);
    expect(mocks.updateProjectRowTx).not.toHaveBeenCalled();
    expect(mocks.createCanvasMutationReceiptTx).not.toHaveBeenCalled();
    expect(mocks.replaceSourceFileRefsTx).not.toHaveBeenCalled();
  });

  it("同 mutationId 不同请求内容：抛 CanvasMutationIdReusedError", async () => {
    mocks.findCanvasMutationReceiptTx.mockResolvedValue({ payloadDigest: "other-digest", revision: 4 });

    await expect(applyCanvasProjectOperations("p1", USER_ID, opsInput([changePosition])))
      .rejects.toBeInstanceOf(CanvasMutationIdReusedError);

    expect(mocks.updateProjectRowTx).not.toHaveBeenCalled();
    expect(mocks.createCanvasMutationReceiptTx).not.toHaveBeenCalled();
  });

  it("对象缺失 / 已存在 / 非法操作：整批拒绝，不写行、不写账本、不写回执", async () => {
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

  it("项目不存在：锁行返回 null，返回 null，不写账本与回执", async () => {
    mocks.lockProjectRowForContentWriteTx.mockResolvedValue(null);

    await expect(applyCanvasProjectOperations("p1", USER_ID, opsInput([changePosition]))).resolves.toBeNull();
    expect(mocks.findCanvasMutationReceiptTx).not.toHaveBeenCalled();
    expect(mocks.replaceSourceFileRefsTx).not.toHaveBeenCalled();
    expect(mocks.createCanvasMutationReceiptTx).not.toHaveBeenCalled();
  });

  it("行在事务内被并发删除（update 返回 null）：返回 null 并跳过账本与回执", async () => {
    mocks.updateProjectRowTx.mockResolvedValue(null);

    await expect(
      applyCanvasProjectOperations("p1", USER_ID, opsInput([changeSrc])),
    ).resolves.toBeNull();

    expect(mocks.replaceSourceFileRefsTx).not.toHaveBeenCalled();
    expect(mocks.createCanvasMutationReceiptTx).not.toHaveBeenCalled();
  });

  it("CanvasFieldConflictError 可由服务层构造（类型导出）", () => {
    const error = new CanvasFieldConflictError(5, { field: "viewport" });
    expect(error).toMatchObject({ currentRevision: 5, detail: { field: "viewport" } });
  });
});
