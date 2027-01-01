import { describe, expect, it } from "vitest";

import {
  canvasOperationsEnvelopeSchema,
  canvasOperationsListSchema,
  canvasUpdateSchema,
} from "@server/schemas/canvas";

/** coverKey 入库值域（存储 key 严格形态）——与 fileKey/avatarKey 同一 schema 层 refine 原则。 */
describe("画布更新请求契约", () => {
  // hash 段 64 位 hex：前 2 位 "ab" 与目录段一致
  const KEY = `01900000-0000-7000-8000-000000000001/ab/ab${"a".repeat(62)}.png`;

  it("coverKey 接受存储 key、null（清除）与缺省", () => {
    expect(canvasUpdateSchema.safeParse({ coverKey: KEY }).success).toBe(true);
    expect(canvasUpdateSchema.safeParse({ coverKey: null }).success).toBe(true);
    expect(canvasUpdateSchema.safeParse({}).success).toBe(true);
  });

  it("coverKey 拒绝 URL / 托管路径 / 非法 hash 段", () => {
    expect(canvasUpdateSchema.safeParse({ coverKey: "https://evil.example/x.png" }).success).toBe(false);
    expect(canvasUpdateSchema.safeParse({ coverKey: `/api/files/${KEY}` }).success).toBe(false);
    expect(canvasUpdateSchema.safeParse({ coverKey: `01900000-0000-7000-8000-000000000001/zz/${"z".repeat(64)}.png` }).success).toBe(false);
  });
});

describe("operations 保存请求契约", () => {
  const node = { id: "n1", type: "image-node", data: { src: "key" } };
  const edge = { id: "e1", source: "n1", target: "n2" };
  const base = {
    mutationId: "mutation-0001",
    lease: 42,
    baseRevision: 3,
    snapshotHash: "snap-abc",
    operations: [{ type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "a", value: "x" }] }],
  };

  // 与路由同序：先校验信封，再逐条校验 operations
  function parseOperationsRequest(value: unknown) {
    const envelope = canvasOperationsEnvelopeSchema.safeParse(value);
    if (!envelope.success) return envelope;
    return canvasOperationsListSchema.safeParse(envelope.data.operations);
  }

  it("合法请求通过：全部七类操作与可选 baseline 字段", () => {
    expect(parseOperationsRequest(base).success).toBe(true);
    expect(parseOperationsRequest({
      ...base,
      operations: [
        { type: "create_node", node },
        { type: "patch_node", id: "n1", unset: [{ path: ["data", "taskBinding"] }, { path: ["data", "x"], before: null }] },
        { type: "patch_node", id: "n1", set: [{ path: ["data", "new"], value: null }] },
        { type: "remove_node", id: "n1", expected: node },
        { type: "create_edge", edge },
        { type: "replace_edge", id: "e1", edge: { ...edge, source: "n2", target: "n1" }, expected: edge },
        { type: "remove_edge", id: "e1", expected: edge },
        { type: "set_field", field: "viewport", value: { x: 0, y: 0, zoom: 1 } },
        { type: "set_field", field: "agentModel", value: null, before: "old" },
      ],
    }).success).toBe(true);
  });

  it("拒绝越界、旧协议字段与结构非法请求", () => {
    expect(parseOperationsRequest({ ...base, operations: [] }).success).toBe(false);
    expect(parseOperationsRequest({ ...base, operations: Array.from({ length: 501 }, () => base.operations[0]) }).success).toBe(false);
    expect(parseOperationsRequest({ ...base, mutationId: "short" }).success).toBe(false);
    expect(parseOperationsRequest({ ...base, mutationId: "m".repeat(129) }).success).toBe(false);
    expect(parseOperationsRequest({ ...base, baseRevision: -1 }).success).toBe(false);
    expect(parseOperationsRequest({ ...base, snapshotHash: "" }).success).toBe(false);
    expect(parseOperationsRequest({ ...base, lease: 0 }).success).toBe(false);
    const withoutLease = { mutationId: base.mutationId, baseRevision: base.baseRevision, snapshotHash: base.snapshotHash, operations: base.operations };
    expect(parseOperationsRequest(withoutLease).success).toBe(false);
    expect(parseOperationsRequest({ ...base, extra: 1 }).success).toBe(false);
    expect(parseOperationsRequest({ ...base, operations: [{ type: "unknown" }] }).success).toBe(false);
    expect(parseOperationsRequest({ ...base, operations: [{ type: "patch_node", id: "n1", set: [{ path: [], value: 1 }] }] }).success).toBe(false);
    // unset 旧字符串数组形状不再接受
    expect(parseOperationsRequest({ ...base, operations: [{ type: "patch_node", id: "n1", unset: [["data", "x"]] }] }).success).toBe(false);
    expect(parseOperationsRequest({ ...base, operations: [{ type: "remove_node", id: "n1" }] }).success).toBe(false);
    expect(parseOperationsRequest({ ...base, operations: [{ type: "replace_edge", id: "e1", edge }] }).success).toBe(false);
    expect(parseOperationsRequest({ ...base, operations: [{ type: "remove_edge", id: "e1" }] }).success).toBe(false);
    expect(parseOperationsRequest({ ...base, operations: [{ type: "set_field", field: "title", value: 1 }] }).success).toBe(false);
  });

  it("元数据更新严格拒绝 canvasData / lease", () => {
    expect(canvasUpdateSchema.safeParse({ canvasData: { nodes: [] } }).success).toBe(false);
    expect(canvasUpdateSchema.safeParse({ name: "x", baseRevision: 3 }).success).toBe(false);
    expect(canvasUpdateSchema.safeParse({ name: "x", lease: 42 }).success).toBe(false);
    expect(canvasUpdateSchema.safeParse({ name: "x" }).success).toBe(true);
  });
});
