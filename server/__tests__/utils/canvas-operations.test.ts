/**
 * 画布 operations 目标值收敛应用与摘要（specs/canvas/canvas-operations-convergence.md）。
 */
import { describe, expect, it } from "vitest";

import { applyCanvasOperations, type CanvasOperation } from "@leosa/shared/canvas-document-ops";
import { canvasOperationsDigest } from "@server/utils/canvas-operations";

function doc() {
  return {
    nodes: [
      { id: "n1", type: "text-node", position: { x: 0, y: 0 }, data: { label: "a", genSettings: { prompt: "p" } } },
      { id: "n2", type: "image-node", data: { src: "key", nested: { keep: 1, drop: 2 } } },
    ],
    edges: [{ id: "e1", source: "n1", target: "n2" }],
  };
}

function apply(document: Record<string, unknown>, operations: CanvasOperation[]) {
  return applyCanvasOperations(document, operations);
}

function rejection(fn: () => unknown): { reason?: string; detail?: unknown } {
  try {
    fn();
  } catch (error) {
    return error as { reason?: string; detail?: unknown };
  }
  throw new Error("expected operation to be rejected");
}

function expectRejected(fn: () => unknown, reason: string) {
  expect(rejection(fn)).toMatchObject({ reason });
}

describe("applyCanvasOperations（目标值收敛）", () => {
  it("缺失 nodes / edges 视为空数组，未知顶层字段原样保留，create 追加并标记 changed", () => {
    const result = apply({ legacyField: true }, [
      { type: "create_node", node: { id: "n1" } },
    ]);
    expect(result.changed).toBe(true);
    expect(result.document).toEqual({
      legacyField: true,
      nodes: [{ id: "n1" }],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      minimapVisible: true,
      snapEnabled: true,
      agentModel: null,
    });
  });

  it("patch_node set 下钻 / unset 删除键，条目携带 before（省略表示基线不存在）", () => {
    const result = apply(doc(), [
      { type: "create_node", node: { id: "n3" } },
      {
        type: "patch_node",
        id: "n1",
        set: [
          { path: ["data", "label"], before: "a", value: "b" },
          { path: ["data", "genSettings", "ratio"], value: "16:9" },
          { path: ["data", "brand", "new"], value: null },
        ],
        unset: [
          { path: ["data", "nested", "missing"] },
          { path: ["data", "genSettings", "prompt"], before: "p" },
        ],
      },
    ]);
    expect(result.changed).toBe(true);
    const document = result.document as {
      nodes: Array<{ id: string; data: { label: string; genSettings: Record<string, unknown>; brand: unknown } }>;
    };
    expect(document.nodes.map((n) => n.id)).toEqual(["n1", "n2", "n3"]);
    expect(document.nodes[0]).toMatchObject({
      data: { label: "b", genSettings: { ratio: "16:9" }, brand: { new: null } },
    });
    expect(document.nodes[0]!.data.genSettings).not.toHaveProperty("prompt");
  });

  it("目标值已生效时 no-op（即使 before 不匹配）；基线匹配写入；第三值 field_conflict 带 detail", () => {
    const satisfied = apply(doc(), [
      { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "stale", value: "a" }] },
      { type: "patch_node", id: "n1", unset: [{ path: ["data", "nested", "missing"], before: "stale" }] },
    ]);
    expect(satisfied.changed).toBe(false);

    const applied = apply(doc(), [
      { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "a", value: "b" }] },
    ]);
    expect(applied.changed).toBe(true);

    const conflict = rejection(() =>
      apply(doc(), [
        { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "a", value: "b" }] },
        { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "a", value: "c" }] },
      ]),
    );
    // 第二条当前值 "b" 既非目标 "c" 也非基线 "a"
    expect(conflict).toMatchObject({ reason: "canvas.field_conflict", detail: { id: "n1", path: ["data", "label"] } });
  });

  it("patch_node 不得修改或删除节点 id；祖先 / 后代重叠与重复路径拒绝", () => {
    expectRejected(
      () => apply(doc(), [{ type: "patch_node", id: "n1", set: [{ path: ["id"], value: "other" }] }]),
      "canvas.invalid_operation",
    );
    expectRejected(
      () => apply(doc(), [{ type: "patch_node", id: "n1", unset: [{ path: ["id"] }] }]),
      "canvas.invalid_operation",
    );
    expectRejected(
      () => apply(doc(), [
        { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "a", value: "b" }, { path: ["data", "label"], before: "a", value: "c" }] },
      ]),
      "canvas.invalid_operation",
    );
    expectRejected(
      () => apply(doc(), [
        { type: "patch_node", id: "n1", set: [{ path: ["data"], value: {} }], unset: [{ path: ["data", "label"], before: "a" }] },
      ]),
      "canvas.invalid_operation",
    );
  });

  it("patch_node 必须至少包含一个 set 或 unset 条目；路径穿数组 / 保留字段名拒绝", () => {
    expectRejected(() => apply(doc(), [{ type: "patch_node", id: "n1" }]), "canvas.invalid_operation");
    expectRejected(
      () => apply(doc(), [{ type: "patch_node", id: "n1", set: [], unset: [] }]),
      "canvas.invalid_operation",
    );
    expect(() => apply(
      { nodes: [{ id: "n1", data: { list: [1, 2] } }], edges: [] },
      [{ type: "patch_node", id: "n1", set: [{ path: ["data", "list", "x"], value: 1 }] }],
    )).toThrowError(/穿过非对象/);
    expect(() => apply(doc(), [
      { type: "patch_node", id: "n1", set: [{ path: ["__proto__", "polluted"], value: 1 }] },
    ])).toThrow();
  });

  it("remove_node：缺失幂等 no-op；expected 匹配级联删除关联边；不匹配 field_conflict", () => {
    const missing = apply(doc(), [{ type: "remove_node", id: "ghost", expected: { id: "ghost" } }]);
    expect(missing.changed).toBe(false);

    const removed = apply(doc(), [{ type: "remove_node", id: "n2", expected: doc().nodes[1] }]);
    expect(removed.changed).toBe(true);
    const document = removed.document as { nodes: Array<{ id: string }>; edges: unknown[] };
    expect(document.nodes.map((n) => n.id)).toEqual(["n1"]);
    expect(document.edges).toEqual([]);

    const conflict = rejection(() =>
      apply(doc(), [{ type: "remove_node", id: "n2", expected: { id: "n2", stale: true } }]),
    );
    expect(conflict).toMatchObject({ reason: "canvas.field_conflict", detail: { id: "n2" } });
  });

  it("remove_node 容器语义：删组连带成员与关联边；删成员使组变空时一并清理空组", () => {
    const groupDoc = {
      nodes: [
        { id: "g1", type: "group-node", position: { x: 0, y: 0 }, data: { label: "g1" } },
        { id: "m1", type: "image-node", parentId: "g1", position: { x: 0, y: 0 }, data: { src: "a" } },
        { id: "g2", type: "group-node", position: { x: 400, y: 0 }, data: { label: "g2" } },
        { id: "m2", type: "image-node", parentId: "g2", position: { x: 0, y: 0 }, data: { src: "b" } },
        { id: "m3", type: "image-node", parentId: "g2", position: { x: 0, y: 0 }, data: { src: "c" } },
      ],
      edges: [
        { id: "e1", source: "m1", target: "m2" },
        { id: "e2", source: "m2", target: "m3" },
      ],
    };
    const removedGroup = apply(structuredClone(groupDoc), [
      { type: "remove_node", id: "g1", expected: structuredClone(groupDoc.nodes[0]) },
    ]);
    const afterGroup = removedGroup.document as { nodes: Array<{ id: string }>; edges: Array<{ id: string }> };
    expect(afterGroup.nodes.map((n) => n.id)).toEqual(["g2", "m2", "m3"]);
    expect(afterGroup.edges.map((e) => e.id)).toEqual(["e2"]);

    const emptied = apply(
      { nodes: [structuredClone(groupDoc.nodes[2]), structuredClone(groupDoc.nodes[3])], edges: [] },
      [{ type: "remove_node", id: "m2", expected: structuredClone(groupDoc.nodes[3]) }],
    );
    const afterMember = emptied.document as { nodes: Array<{ id: string }>; edges: unknown[] };
    expect(afterMember.nodes).toEqual([]);
    expect(afterMember.edges).toEqual([]);

    const stillPopulated = apply(structuredClone(groupDoc), [
      { type: "remove_node", id: "m2", expected: structuredClone(groupDoc.nodes[3]) },
    ]);
    const afterPartial = stillPopulated.document as { nodes: Array<{ id: string }> };
    expect(afterPartial.nodes.map((n) => n.id)).toEqual(["g1", "m1", "g2", "m3"]);

    // 成员先删、组后删：空组清理延迟到批末，组 remove_node 仍校验 expected
    const groupAndMember = {
      nodes: [
        { id: "g4", type: "group-node", position: { x: 0, y: 0 }, data: { label: "old" } },
        { id: "m5", type: "image-node", parentId: "g4", position: { x: 0, y: 0 }, data: { src: "a" } },
      ],
      edges: [] as unknown[],
    };
    const groupConflict = rejection(() => apply(structuredClone(groupAndMember), [
      { type: "remove_node", id: "m5", expected: structuredClone(groupAndMember.nodes[1]) },
      {
        type: "remove_node",
        id: "g4",
        expected: { id: "g4", type: "group-node", position: { x: 0, y: 0 }, data: { label: "stale" } },
      },
    ]));
    expect(groupConflict).toMatchObject({ reason: "canvas.field_conflict", detail: { id: "g4" } });
    const groupRemoved = apply(structuredClone(groupAndMember), [
      { type: "remove_node", id: "m5", expected: structuredClone(groupAndMember.nodes[1]) },
      { type: "remove_node", id: "g4", expected: structuredClone(groupAndMember.nodes[0]) },
    ]);
    expect((groupRemoved.document as { nodes: unknown[] }).nodes).toEqual([]);

    // 同批中先建的空组（后续才补成员）不属于本次删除影响，不能被 remove_node 误清理
    const transient = apply(
      { nodes: [{ id: "x", type: "text-node", position: { x: 0, y: 0 }, data: {} }], edges: [] },
      [
        { type: "create_node", node: { id: "g3", type: "group-node", position: { x: 0, y: 0 }, data: {} } },
        { type: "remove_node", id: "x", expected: { id: "x", type: "text-node", position: { x: 0, y: 0 }, data: {} } },
        { type: "create_node", node: { id: "m4", type: "image-node", parentId: "g3", position: { x: 0, y: 0 }, data: {} } },
      ],
    );
    const afterTransient = transient.document as { nodes: Array<{ id: string; parentId?: string }> };
    expect(afterTransient.nodes.map((n) => n.id)).toEqual(["g3", "m4"]);
    expect(afterTransient.nodes[1]?.parentId).toBe("g3");
  });

  it("同批先删后建同一 id 允许；被删节点的关联边已级联，重建后需重新建立新边", () => {
    const recreated = apply(doc(), [
      { type: "remove_node", id: "n2", expected: doc().nodes[1] },
      { type: "create_node", node: { id: "n2", type: "image-node", data: {} } },
      { type: "create_edge", edge: { id: "e2", source: "n1", target: "n2" } },
    ]);
    const document = recreated.document as { nodes: Array<{ id: string }>; edges: unknown[] };
    expect(document.nodes.map((n) => n.id)).toEqual(["n1", "n2"]);
    expect(document.edges).toEqual([{ id: "e2", source: "n1", target: "n2" }]);
  });

  it("create_node / create_edge：同 id 且对象相等幂等，内容不同 object_conflict", () => {
    const same = apply(doc(), [
      { type: "create_node", node: doc().nodes[0] },
      { type: "create_edge", edge: doc().edges[0] },
    ]);
    expect(same.changed).toBe(false);

    expectRejected(() => apply(doc(), [{ type: "create_node", node: { id: "n1" } }]), "canvas.object_conflict");
    expectRejected(
      () => apply(doc(), [{ type: "create_edge", edge: { id: "e1", source: "n1", target: "n2", extra: 1 } }]),
      "canvas.object_conflict",
    );
  });

  it("create_edge 端点必须存在；幂等 create_edge 仍参与最终端点校验；replace_edge id 必须一致", () => {
    expect(() => apply(doc(), [
      { type: "create_edge", edge: { id: "e2", source: "n1", target: "ghost" } },
    ])).toThrowError(/终点节点不存在/);

    expectRejected(() => apply(
      { nodes: [{ id: "n1" }], edges: [{ id: "old", source: "n1", target: "gone" }] },
      [{ type: "create_edge", edge: { id: "old", source: "n1", target: "gone" } }],
    ), "canvas.invalid_operation");

    expect(() => apply(doc(), [
      { type: "replace_edge", id: "e1", expected: doc().edges[0], edge: { id: "e2", source: "n1", target: "n2" } },
    ])).toThrowError(/edge.id 必须等于 id/);
  });

  it("replace_edge：目标相等 no-op；expected 匹配替换；不匹配 field_conflict；缺失 object_missing；不触碰存量悬空边", () => {
    const legacy = {
      nodes: [{ id: "n1" }, { id: "n2" }],
      edges: [
        { id: "old-dangling", source: "n1", target: "gone" },
        { id: "e1", source: "n1", target: "n2" },
      ],
    };
    const result = apply(legacy, [
      { type: "replace_edge", id: "e1", expected: { id: "e1", source: "n1", target: "n2" }, edge: { id: "e1", source: "n2", target: "n1" } },
    ]);
    expect((result.document as { edges: unknown[] }).edges).toEqual([
      { id: "old-dangling", source: "n1", target: "gone" },
      { id: "e1", source: "n2", target: "n1" },
    ]);

    const same = apply(doc(), [
      { type: "replace_edge", id: "e1", expected: { id: "e1", source: "stale", target: "stale" }, edge: doc().edges[0] },
    ]);
    expect(same.changed).toBe(false);

    expect(rejection(() =>
      apply(doc(), [
        { type: "replace_edge", id: "e1", expected: { id: "e1", source: "stale", target: "stale" }, edge: { id: "e1", source: "n2", target: "n1" } },
      ]),
    )).toMatchObject({ reason: "canvas.field_conflict", detail: { id: "e1" } });

    expectRejected(
      () => apply(doc(), [
        { type: "replace_edge", id: "ghost", expected: {}, edge: { id: "ghost", source: "n1", target: "n2" } },
      ]),
      "canvas.object_missing",
    );
  });

  it("remove_edge：缺失幂等；expected 匹配删除；不匹配 field_conflict", () => {
    const missing = apply(doc(), [{ type: "remove_edge", id: "ghost", expected: { id: "ghost" } }]);
    expect(missing.changed).toBe(false);

    const removed = apply(doc(), [{ type: "remove_edge", id: "e1", expected: doc().edges[0] }]);
    expect(removed.changed).toBe(true);
    expect((removed.document as { edges: unknown[] }).edges).toEqual([]);

    expect(rejection(() =>
      apply(doc(), [{ type: "remove_edge", id: "e1", expected: { id: "e1", source: "x", target: "y" } }]),
    )).toMatchObject({ reason: "canvas.field_conflict", detail: { id: "e1" } });
  });

  it("set_field：目标相等 no-op；before 匹配写入；第三值 field_conflict；agentModel 缺失与 null 等价", () => {
    const noop = apply({ ...doc(), agentModel: null }, [
      { type: "set_field", field: "agentModel", value: null },
    ]);
    expect(noop.changed).toBe(false);

    const fromMissing = apply(doc(), [
      { type: "set_field", field: "agentModel", value: "m" },
    ]);
    expect(fromMissing.changed).toBe(true);
    expect((fromMissing.document as { agentModel: string }).agentModel).toBe("m");

    const applied = apply(doc(), [
      { type: "set_field", field: "viewport", value: { x: 1, y: 2, zoom: 1.5 } },
      { type: "set_field", field: "minimapVisible", value: false },
      { type: "set_field", field: "snapEnabled", value: true },
    ]);
    expect(applied.document).toMatchObject({
      viewport: { x: 1, y: 2, zoom: 1.5 },
      minimapVisible: false,
      snapEnabled: true,
    });

    expect(rejection(() =>
      apply({ ...doc(), minimapVisible: true }, [
        { type: "set_field", field: "minimapVisible", value: false }, // 基线缺失，实际 true
      ]),
    )).toMatchObject({ reason: "canvas.field_conflict", detail: { field: "minimapVisible" } });
  });

  it("默认顶层字段补齐：新建项目空文档的 set_field 按默认基线收敛，不误报冲突", () => {
    const result = apply({}, [
      { type: "set_field", field: "viewport", before: { x: 0, y: 0, zoom: 1 }, value: { x: 1, y: 2, zoom: 1.5 } },
      { type: "set_field", field: "minimapVisible", before: true, value: false },
      { type: "set_field", field: "snapEnabled", before: true, value: false },
    ]);
    expect(result.changed).toBe(true);
    expect(result.document).toEqual({
      nodes: [],
      edges: [],
      viewport: { x: 1, y: 2, zoom: 1.5 },
      minimapVisible: false,
      snapEnabled: false,
      agentModel: null,
    });
  });

  it("同一批内重复 set_field 省略 before：首次实际写入后后续写入按 field_conflict 拒绝", () => {
    expect(rejection(() =>
      apply({}, [
        { type: "set_field", field: "viewport", value: { x: 1, y: 2, zoom: 1.5 } },
        { type: "set_field", field: "viewport", value: { x: 3, y: 4, zoom: 2 } },
      ]),
    )).toMatchObject({ reason: "canvas.field_conflict", detail: { field: "viewport" } });

    // 首次写回规范化默认值属于目标已满足 no-op，未实际写入，不消费缺失基线标记
    const noopThenWrite = apply({}, [
      { type: "set_field", field: "viewport", value: { x: 0, y: 0, zoom: 1 } },
      { type: "set_field", field: "viewport", value: { x: 3, y: 4, zoom: 2 } },
    ]);
    expect(noopThenWrite.document.viewport).toEqual({ x: 3, y: 4, zoom: 2 });
  });

  it("同批内相互抵消的写入（create_edge 后 remove_edge）changed=false", () => {
    const result = apply(doc(), [
      { type: "create_edge", edge: { id: "e2", source: "n1", target: "n2" } },
      { type: "remove_edge", id: "e2", expected: { id: "e2", source: "n1", target: "n2" } },
    ]);
    expect(result.changed).toBe(false);
    expect((result.document as { edges: unknown[] }).edges).toEqual(doc().edges);
  });

  it("set_field 白名单与值校验", () => {
    expect(() => apply(doc(), [
      { type: "set_field", field: "viewport", value: { x: 0, y: 0, zoom: 0 } },
    ])).toThrowError(/zoom > 0/);
    expect(() => apply(doc(), [
      { type: "set_field", field: "viewport", value: { x: "0", y: 0, zoom: 1 } },
    ])).toThrow();
    expect(() => apply(doc(), [
      { type: "set_field", field: "minimapVisible", value: "yes" as unknown as boolean },
    ])).toThrow();
    expect(() => apply(doc(), [
      { type: "set_field", field: "viewport", value: { x: 0, y: 0, zoom: 1, extra: true } },
    ])).toThrowError(/仅允许 x \/ y \/ zoom/);
  });

  it("按数组顺序应用，遇冲突抛出（调用方负责事务回滚 / 丢弃克隆）", () => {
    const target = doc();
    expect(() => apply(target, [
      { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "a", value: "changed" }] },
      { type: "patch_node", id: "ghost", set: [{ path: ["data"], value: 1 }] },
    ])).toThrow();
  });
});

describe("canvasOperationsDigest", () => {
  it("同一 operations 得到同一摘要（对象键序无关），不同 operations 得到不同摘要", () => {
    const operations: CanvasOperation[] = [
      { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "a", value: "x" }] },
    ];
    const envelope = { baseRevision: 1, snapshotHash: "abc", operations };
    const a = canvasOperationsDigest(envelope);
    const b = canvasOperationsDigest({
      ...envelope,
      operations: [
        { type: "patch_node", set: [{ value: "x", before: "a", path: ["data", "label"] }], id: "n1" } as never,
      ],
    });
    const d = canvasOperationsDigest({
      ...envelope,
      operations: [
        { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], before: "a", value: "y" }] },
      ],
    });
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(b);
    expect(a).not.toBe(d);
  });
});
