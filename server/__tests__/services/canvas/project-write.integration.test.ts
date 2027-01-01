/**
 * 画布 operations 写入的真实 PostgreSQL 集成测试（specs/canvas/canvas-operations-convergence.md）。
 *
 * 锁定：成功写入与回执 / revision / 摘要列同事务；批内部分操作失败整体回滚；
 * 目标值收敛 no-op 不写项目行只写回执；mutationId 幂等重放与重用拒绝；
 * 字段冲突；租约失效；过期回执不再命中；行锁串行化；删除项目级联删除回执。
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { PrismaClient } from "@server/core/database/generated/client";
import { joinCanvasRoom, resetCanvasPresence } from "@server/services/canvas/editor-lease";
import {
  applyCanvasProjectOperations,
  CanvasLeaseLostError,
  CanvasMutationIdReusedError,
  CanvasSnapshotStaleError,
} from "@server/services/canvas/project-write";
import { CanvasOperationRejectedError } from "@leosa/shared/canvas-document-ops";
import { canvasSnapshotHash } from "@leosa/shared/canvas-snapshot";
import { canonicalizeCanvasDocumentValue } from "@leosa/shared/canvas-document";
import { databaseTestsEnabled, setupTestDatabase } from "../../helpers/test-database";
import { testUid } from "../../helpers/test-ids";

let prisma: PrismaClient = null!;
let cleanup: (() => Promise<void>) | null = null;

const USER_ID = testUid(9);
const PROJECT_ID = "p_integration_1";
const MUTATION_ID = "mutation-integration-0001";
const LEASE_SID = "test-sid";

beforeAll(async () => {
  if (!databaseTestsEnabled) return;
  cleanup = await setupTestDatabase();
  prisma = (await import("@server/core/database/client")).prisma;
}, 60_000);

afterAll(async () => {
  if (cleanup) await cleanup();
});

beforeEach(async () => {
  resetCanvasPresence();
  if (!databaseTestsEnabled) return;
  await prisma.user.deleteMany();
  await prisma.user.create({
    data: { id: USER_ID, username: "canvas-writer", hashedPassword: "x" },
  });
  await prisma.canvasProject.create({
    data: {
      id: PROJECT_ID,
      userId: USER_ID,
      name: "Integration",
      canvasData: JSON.stringify(INITIAL_CANVAS),
      nodeCount: 1,
    },
  });
});

function leaseToken(sid = LEASE_SID): number {
  return joinCanvasRoom(PROJECT_ID, sid, () => {}).leaseToken;
}

const INITIAL_CANVAS = {
  nodes: [{ id: "n1", type: "text-node", position: { x: 0, y: 0 }, data: { label: "a" } }],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 1 },
  minimapVisible: true,
  snapEnabled: true,
  agentModel: null,
};
const initialSnapshotHash = canvasSnapshotHash(canonicalizeCanvasDocumentValue(INITIAL_CANVAS));

async function currentEnvelope() {
  const row = await prisma.canvasProject.findUniqueOrThrow({ where: { id: PROJECT_ID } });
  return {
    baseRevision: row.revision,
    snapshotHash: canvasSnapshotHash(
      canonicalizeCanvasDocumentValue(JSON.parse(row.canvasData) as Record<string, unknown>),
    ),
  };
}

function input(overrides: {
  mutationId?: string;
  lease?: number;
  operations?: Array<Record<string, unknown>>;
  baseRevision?: number;
  snapshotHash?: string;
} = {}) {
  return {
    mutationId: overrides.mutationId ?? MUTATION_ID,
    lease: overrides.lease ?? leaseToken(),
    baseRevision: overrides.baseRevision ?? 1,
    snapshotHash: overrides.snapshotHash ?? initialSnapshotHash,
    operations: (overrides.operations ?? [
      { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "a", value: "b" }] },
    ]) as never,
  };
}

describe.skipIf(!databaseTestsEnabled)("applyCanvasProjectOperations（真实 PostgreSQL）", () => {
  it("成功写入：内容 / revision / 摘要列 / 回执同事务落库", async () => {
    const result = await applyCanvasProjectOperations(PROJECT_ID, USER_ID, input());

    expect(result).toEqual({ revision: 2, mutationId: MUTATION_ID });
    const row = await prisma.canvasProject.findUniqueOrThrow({ where: { id: PROJECT_ID } });
    expect(row.revision).toBe(2);
    expect(row.nodeCount).toBe(1);
    expect(JSON.parse(row.canvasData)).toMatchObject({
      nodes: [{ id: "n1", data: { label: "b" } }],
    });
    const receipts = await prisma.canvasMutationReceipt.findMany({ where: { projectId: PROJECT_ID } });
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({ mutationId: MUTATION_ID, revision: 2 });
    expect(receipts[0]!.payloadDigest).toMatch(/^[0-9a-f]{64}$/);
  });

  it("批内后续操作失败：整批回滚（含前序成功操作），内容 / revision / 回执均不变", async () => {
    await expect(
      applyCanvasProjectOperations(PROJECT_ID, USER_ID, input({
        operations: [
          { type: "create_node", node: { id: "n2", type: "text-node", data: {} } },
          { type: "patch_node", id: "ghost", set: [{ path: ["data"], value: 1 }] },
        ],
      })),
    ).rejects.toBeInstanceOf(CanvasOperationRejectedError);

    const row = await prisma.canvasProject.findUniqueOrThrow({ where: { id: PROJECT_ID } });
    expect(row.revision).toBe(1);
    expect((JSON.parse(row.canvasData) as { nodes: Array<{ id: string }> }).nodes.map((n) => n.id)).toEqual(["n1"]);
    expect(await prisma.canvasMutationReceipt.count()).toBe(0);
  });

  it("目标已满足（no-op）：不写项目行、不递增 revision、不写账本，只登记回执", async () => {
    const before = await prisma.canvasProject.findUniqueOrThrow({ where: { id: PROJECT_ID } });
    const result = await applyCanvasProjectOperations(PROJECT_ID, USER_ID, input({
      operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "stale", value: "a" }] }],
    }));
    expect(result).toEqual({ revision: 1, mutationId: MUTATION_ID });
    const after = await prisma.canvasProject.findUniqueOrThrow({ where: { id: PROJECT_ID } });
    expect(after.revision).toBe(1);
    expect(after.canvasData).toBe(before.canvasData);
    const receipts = await prisma.canvasMutationReceipt.findMany({ where: { projectId: PROJECT_ID } });
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({ mutationId: MUTATION_ID, revision: 1 });
  });

  it("同 mutationId 同请求重放：返回首次结果，不重复应用、revision 与回执不增加", async () => {
    const first = await applyCanvasProjectOperations(PROJECT_ID, USER_ID, input({ lease: leaseToken() }));
    const secondTurn = input({
      ...(await currentEnvelope()),
      mutationId: "mutation-integration-0002",
      operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "b", value: "c" }] }],
    });
    await applyCanvasProjectOperations(PROJECT_ID, USER_ID, secondTurn);

    const replay = await applyCanvasProjectOperations(PROJECT_ID, USER_ID, { ...secondTurn, lease: leaseToken() });
    expect(replay).toEqual({ revision: 3, mutationId: "mutation-integration-0002" });
    const row = await prisma.canvasProject.findUniqueOrThrow({ where: { id: PROJECT_ID } });
    expect(row.revision).toBe(3);
    expect(await prisma.canvasMutationReceipt.count()).toBe(2);
    expect(first).toEqual({ revision: 2, mutationId: MUTATION_ID });
  });

  it("同 mutationId 不同请求内容：拒绝重用", async () => {
    await applyCanvasProjectOperations(PROJECT_ID, USER_ID, input());
    await expect(
      applyCanvasProjectOperations(PROJECT_ID, USER_ID, input({
        operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "a", value: "other" }] }],
      })),
    ).rejects.toBeInstanceOf(CanvasMutationIdReusedError);
  });

  it("基线不匹配且目标未生效：抛 CanvasFieldConflictError 并携带当前 revision 与 detail，不写回执", async () => {
    await expect(
      applyCanvasProjectOperations(PROJECT_ID, USER_ID, input({
        mutationId: "mutation-integration-0003",
        operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "stale", value: "b" }] }],
      })),
    ).rejects.toMatchObject({ currentRevision: 1, detail: { id: "n1", path: ["data", "label"] } });
    const row = await prisma.canvasProject.findUniqueOrThrow({ where: { id: PROJECT_ID } });
    expect(row.revision).toBe(1);
    expect(await prisma.canvasMutationReceipt.count()).toBe(0);
  });

  it("同一项目并发内容写由行锁串行：后到事务看到已提交的新值并返回快照过期", async () => {
    const results = await Promise.allSettled([
      applyCanvasProjectOperations(PROJECT_ID, USER_ID, input({
        mutationId: "mutation-concurrent-a",
        operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "a", value: "b" }] }],
      })),
      applyCanvasProjectOperations(PROJECT_ID, USER_ID, input({
        mutationId: "mutation-concurrent-b",
        operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "a", value: "c" }] }],
      })),
    ]);
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const failure = (rejected[0] as PromiseRejectedResult).reason;
    expect(failure).toBeInstanceOf(CanvasSnapshotStaleError);
    expect(failure).toMatchObject({ currentRevision: 2 });
    const row = await prisma.canvasProject.findUniqueOrThrow({ where: { id: PROJECT_ID } });
    expect(row.revision).toBe(2);
    expect(JSON.parse(row.canvasData)).toMatchObject({ nodes: [{ id: "n1", data: { label: expect.stringMatching(/^[bc]$/) } }] });
    expect(await prisma.canvasMutationReceipt.count()).toBe(1);
  });

  it("租约被接管后旧令牌写入被拒绝", async () => {
    const stale = leaseToken("sid-A");
    leaseToken("sid-B");
    await expect(
      applyCanvasProjectOperations(PROJECT_ID, USER_ID, input({ lease: stale })),
    ).rejects.toBeInstanceOf(CanvasLeaseLostError);
    const row = await prisma.canvasProject.findUniqueOrThrow({ where: { id: PROJECT_ID } });
    expect(row.revision).toBe(1);
  });

  it("超过 7 天的回执不再命中：原操作目标已满足时按收敛成功并复用 mutationId 重登回执", async () => {
    await applyCanvasProjectOperations(PROJECT_ID, USER_ID, input());
    await prisma.canvasMutationReceipt.updateMany({
      where: { projectId: PROJECT_ID },
      data: { createdAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) },
    });

    const result = await applyCanvasProjectOperations(PROJECT_ID, USER_ID, input());
    expect(result).toEqual({ revision: 2, mutationId: MUTATION_ID });
    const row = await prisma.canvasProject.findUniqueOrThrow({ where: { id: PROJECT_ID } });
    expect(row.revision).toBe(2);
    const receipts = await prisma.canvasMutationReceipt.findMany({ where: { projectId: PROJECT_ID } });
    expect(receipts).toHaveLength(1);
    expect(receipts[0]?.revision).toBe(2);
    expect(receipts[0]?.createdAt.getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it("过期回执被新批次复用 mutationId 时在事务内清除，不因唯一约束失败", async () => {
    await applyCanvasProjectOperations(PROJECT_ID, USER_ID, input());
    await prisma.canvasMutationReceipt.updateMany({
      where: { projectId: PROJECT_ID },
      data: { createdAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) },
    });

    const result = await applyCanvasProjectOperations(
      PROJECT_ID,
      USER_ID,
      input({
        ...(await currentEnvelope()),
        operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "b", value: "c" }] }],
      }),
    );
    expect(result).toEqual({ revision: 3, mutationId: MUTATION_ID });
    const row = await prisma.canvasProject.findUniqueOrThrow({ where: { id: PROJECT_ID } });
    expect(row.revision).toBe(3);
    const receipts = await prisma.canvasMutationReceipt.findMany({
      where: { projectId: PROJECT_ID },
    });
    expect(receipts).toHaveLength(1);
    expect(receipts[0]?.revision).toBe(3);
    expect(receipts[0]?.createdAt.getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it("删除项目级联删除回执", async () => {
    await applyCanvasProjectOperations(PROJECT_ID, USER_ID, input());
    expect(await prisma.canvasMutationReceipt.count()).toBe(1);

    await prisma.canvasProject.delete({ where: { id: PROJECT_ID } });
    expect(await prisma.canvasMutationReceipt.count()).toBe(0);
  });
});
