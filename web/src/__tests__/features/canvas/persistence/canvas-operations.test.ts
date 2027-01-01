import type { CanvasOperation } from "@leosa/shared/canvas-document-ops";
import { describe, expect, it } from "vitest";

import {
  diffCanvasDocuments,
  normalizeCanvasDocument,
  splitCanvasOperations,
} from "@/features/canvas/persistence/canvas-operations";
import type { AnyEdge, AnyNode, CanvasData } from "@/features/canvas/types";

function doc(nodes: unknown[] = [], edges: unknown[] = [], extra: Partial<CanvasData> = {}): CanvasData {
  return {
    nodes: nodes as AnyNode[],
    edges: edges as AnyEdge[],
    viewport: { x: 0, y: 0, zoom: 1 },
    minimapVisible: true,
    snapEnabled: false,
    ...extra,
  };
}

describe("diffCanvasDocuments", () => {
  it("无差异返回空数组（对象键序无关）", () => {
    const before = doc([{ id: "n1", type: "text-node", position: { x: 1, y: 2 }, data: { label: "a", b: 1 } }]);
    const after = normalizeCanvasDocument({
      ...before,
      nodes: [{ id: "n1", type: "text-node", data: { b: 1, label: "a" }, position: { y: 2, x: 1 } }] as unknown as AnyNode[],
    });
    expect(diffCanvasDocuments(before, after)).toEqual([]);
  });

  it("节点新增 / 叶子字段修改 / 删除，条目携带 before / expected，顺序为新增修改→删除→顶层字段", () => {
    const before = doc(
      [{ id: "n1", type: "image-node", position: { x: 0, y: 0 }, data: { src: "a", genSettings: { prompt: "p", ratio: "1:1" } } }],
      [{ id: "e1", source: "n1", target: "n2" }, { id: "e-old", source: "n1", target: "n2" }],
    );
    const after = doc(
      [
        {
          id: "n1",
          type: "image-node",
          position: { x: 10, y: 0 },
          data: { src: "b", genSettings: { prompt: "p2" } },
        },
        { id: "n2", type: "text-node", position: { x: 0, y: 0 }, data: { label: "new" } },
      ],
      [],
      { minimapVisible: false },
    );

    const ops = diffCanvasDocuments(before, after);
    expect(ops).toEqual([
      {
        type: "patch_node",
        id: "n1",
        set: [
          { path: ["data", "genSettings", "prompt"], before: "p", value: "p2" },
          { path: ["data", "src"], before: "a", value: "b" },
          { path: ["position", "x"], before: 0, value: 10 },
        ],
        unset: [{ path: ["data", "genSettings", "ratio"], before: "1:1" }],
      },
      { type: "create_node", node: { id: "n2", type: "text-node", position: { x: 0, y: 0 }, data: { label: "new" } } },
      { type: "remove_edge", id: "e1", expected: { id: "e1", source: "n1", target: "n2" } },
      { type: "remove_edge", id: "e-old", expected: { id: "e-old", source: "n1", target: "n2" } },
      { type: "set_field", field: "minimapVisible", before: true, value: false },
    ]);
  });

  it("数组按叶子整值替换（不进入数组内部）；对象新增整值 set（基线不存在省略 before）", () => {
    const before = doc([{ id: "n1", type: "timeline-node", data: { clips: [{ id: "a" }], nested: { x: 1 } } }]);
    const after = doc([{ id: "n1", type: "timeline-node", data: { clips: [{ id: "a" }, { id: "b" }], nested: { x: 1, y: 2 } } }]);
    expect(diffCanvasDocuments(before, after)).toEqual([
      {
        type: "patch_node",
        id: "n1",
        set: [
          { path: ["data", "clips"], before: [{ id: "a" }], value: [{ id: "a" }, { id: "b" }] },
          { path: ["data", "nested", "y"], value: 2 },
        ],
      },
    ]);
  });

  it("删除组与成员：成员 remove_node 先于组，保证成员 expected 冲突校验不被组级联绕过", () => {
    const group = { id: "g1", type: "group-node", position: { x: 0, y: 0 }, data: {} };
    const member = { id: "m1", type: "image-node", parentId: "g1", position: { x: 0, y: 0 }, data: {} };
    const ops = diffCanvasDocuments(doc([group, member]), doc([]));
    expect(ops).toEqual([
      { type: "remove_node", id: "m1", expected: member },
      { type: "remove_node", id: "g1", expected: group },
    ]);
  });

  it("边新增 / 替换 / 删除", () => {
    const before = doc(
      [{ id: "n1" }, { id: "n2" }, { id: "n3" }],
      [{ id: "e1", source: "n1", target: "n2" }, { id: "e2", source: "n1", target: "n2" }],
    );
    const after = doc(
      [{ id: "n1" }, { id: "n2" }, { id: "n3" }],
      [
        { id: "e1", source: "n1", target: "n3" },
        { id: "e3", source: "n2", target: "n3" },
      ],
    );
    expect(diffCanvasDocuments(before, after)).toEqual([
      {
        type: "replace_edge",
        id: "e1",
        edge: { id: "e1", source: "n1", target: "n3" },
        expected: { id: "e1", source: "n1", target: "n2" },
      },
      { type: "create_edge", edge: { id: "e3", source: "n2", target: "n3" } },
      { type: "remove_edge", id: "e2", expected: { id: "e2", source: "n1", target: "n2" } },
    ]);
  });

  it("删除节点不生成其关联边的 remove_edge（由 remove_node 级联删除）", () => {
    const before = doc([{ id: "n1" }, { id: "n2" }], [{ id: "e1", source: "n1", target: "n2" }]);
    const after = doc([{ id: "n1" }], []);
    expect(diffCanvasDocuments(before, after)).toEqual([
      { type: "remove_node", id: "n2", expected: { id: "n2" } },
    ]);
  });

  it("顶层字段：viewport / snapEnabled / agentModel（缺失按 null 比较）携带 before", () => {
    const before = doc([], [], { agentModel: "m1" });
    const after = normalizeCanvasDocument({
      ...doc([], [], { viewport: { x: 5, y: 6, zoom: 2 }, snapEnabled: true }),
    });
    expect(diffCanvasDocuments(before, after)).toEqual([
      { type: "set_field", field: "viewport", before: { x: 0, y: 0, zoom: 1 }, value: { x: 5, y: 6, zoom: 2 } },
      { type: "set_field", field: "snapEnabled", before: false, value: true },
      { type: "set_field", field: "agentModel", before: "m1", value: null },
    ]);
  });

  it("undefined 与缺失键等价：规范化后不产生差异", () => {
    const before = normalizeCanvasDocument(doc([{ id: "n1", data: {} }]));
    const after = normalizeCanvasDocument({ ...doc([{ id: "n1", data: { maybe: undefined } }]) });
    expect(diffCanvasDocuments(before, after)).toEqual([]);
  });
});

describe("splitCanvasOperations", () => {
  const ops = Array.from({ length: 501 }, (_, index) => ({ type: "create_node" as const, node: { id: `n${index}` } }));

  it("超过 500 条按原顺序分批", () => {
    const batches = splitCanvasOperations(ops);
    expect(batches).toHaveLength(2);
    expect(batches[0]).toHaveLength(500);
    expect(batches[1]).toEqual([ops[500]]);
  });

  it("按字节预算分批；单条超限仍单独成批", () => {
    const large = [
      { type: "create_node" as const, node: { id: "a", data: { blob: "x".repeat(120) } } },
      { type: "create_node" as const, node: { id: "b", data: { blob: "y".repeat(120) } } },
      { type: "create_node" as const, node: { id: "c", data: { blob: "z".repeat(400) } } },
    ];
    const batches = splitCanvasOperations(large, 500, 300);
    expect(batches.map((batch) => batch.length)).toEqual([1, 1, 1]);
    expect(batches.flat()).toEqual(large);
  });

  it("组创建与成员挂入、成员解绑与空组移除的依赖操作不被拆到不同批次", () => {
    const createOps: CanvasOperation[] = [
      { type: "create_node", node: { id: "g1", type: "group-node", data: {} } },
      { type: "create_node", node: { id: "x", type: "text-node", data: {} } },
      {
        type: "patch_node",
        id: "m1",
        set: [{ path: ["parentId"], value: "g1" }],
      },
    ];
    const createBatches = splitCanvasOperations(createOps, 2);
    const createBatchWithGroup = createBatches.find((batch) =>
      batch.some((op) => op.type === "create_node" && op.node.id === "g1"),
    );
    expect(createBatchWithGroup?.some((op) => op.type === "patch_node" && op.id === "m1")).toBe(true);

    const ungroupOps: CanvasOperation[] = [
      {
        type: "patch_node",
        id: "m1",
        unset: [{ path: ["parentId"], before: "g1" }],
      },
      { type: "create_node", node: { id: "x", type: "text-node", data: {} } },
      {
        type: "remove_node",
        id: "g1",
        expected: { id: "g1", type: "group-node", data: {} },
      },
    ];
    const ungroupBatches = splitCanvasOperations(ungroupOps, 2);
    const removeBatch = ungroupBatches.find((batch) =>
      batch.some((op) => op.type === "remove_node" && op.id === "g1"),
    );
    expect(removeBatch?.some((op) => op.type === "patch_node" && op.id === "m1")).toBe(true);

    // 大量成员不强行聚成超过协议上限的批次：只有第一个挂入 / 最后一个解绑需要同批
    const manyCreates: CanvasOperation[] = [
      { type: "create_node", node: { id: "g2", type: "group-node", data: {} } },
      ...["m1", "m2", "m3"].map((id): CanvasOperation => ({
        type: "create_node",
        node: { id, type: "image-node", parentId: "g2", data: {} },
      })),
    ];
    const manyCreateBatches = splitCanvasOperations(manyCreates, 2);
    expect(manyCreateBatches.every((batch) => batch.length <= 2)).toBe(true);
    expect(manyCreateBatches).toHaveLength(2);
    expect(
      manyCreateBatches[0]?.some((op) => op.type === "create_node" && op.node.id === "g2"),
    ).toBe(true);
    expect(
      manyCreateBatches[0]?.some((op) => op.type === "create_node" && op.node.id === "m1"),
    ).toBe(true);

    const manyDetaches: CanvasOperation[] = [
      ...["m1", "m2", "m3"].map((id): CanvasOperation => ({
        type: "patch_node",
        id,
        unset: [{ path: ["parentId"], before: "g3" }],
      })),
      {
        type: "remove_node",
        id: "g3",
        expected: { id: "g3", type: "group-node", data: {} },
      },
    ];
    const removeMemberOps: CanvasOperation[] = [
      {
        type: "remove_node",
        id: "m1",
        expected: { id: "m1", type: "image-node", parentId: "g4", data: {} },
      },
      { type: "create_node", node: { id: "x", type: "text-node", data: {} } },
      {
        type: "remove_node",
        id: "g4",
        expected: { id: "g4", type: "group-node", data: {} },
      },
    ];
    const removeMemberBatches = splitCanvasOperations(removeMemberOps, 2);
    const removeGroupBatch = removeMemberBatches.find((batch) =>
      batch.some((op) => op.type === "remove_node" && op.id === "g4"),
    );
    expect(
      removeGroupBatch?.some((op) => op.type === "remove_node" && op.id === "m1"),
    ).toBe(true);

    const manyDetachBatches = splitCanvasOperations(manyDetaches, 2);
    expect(manyDetachBatches.every((batch) => batch.length <= 2)).toBe(true);
    const lastRemoveBatch = manyDetachBatches.find((batch) =>
      batch.some((op) => op.type === "remove_node" && op.id === "g3"),
    );
    expect(lastRemoveBatch?.some((op) => op.type === "patch_node" && op.id === "m3")).toBe(true);
  });
});
