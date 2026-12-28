/**
 * 画布 operations 应用与摘要（specs/canvas/canvas-save-operations-sync.md 规则 4、5）。
 */
import { describe, expect, it } from "vitest";

import { applyCanvasOperations } from "@leosa/shared/canvas-operations";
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

function expectRejected(fn: () => unknown, reason: string) {
  let thrown: unknown = null;
  try {
    fn();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toMatchObject({ reason });
}

describe("applyCanvasOperations", () => {
  it("缺失 nodes / edges 视为空数组，未知顶层字段原样保留", () => {
    const result = applyCanvasOperations({ legacyField: true }, [
      { type: "create_node", node: { id: "n1" } },
    ]);
    expect(result).toEqual({ legacyField: true, nodes: [{ id: "n1" }], edges: [] });
  });

  it("create_node 追加；patch_node set 下钻并逐级创建对象、unset 删除键", () => {
    const result = applyCanvasOperations(doc(), [
      { type: "create_node", node: { id: "n3" } },
      {
        type: "patch_node",
        id: "n1",
        set: [
          { path: ["data", "label"], value: "b" },
          { path: ["data", "genSettings", "ratio"], value: "16:9" },
          { path: ["data", "brand", "new"], value: null },
        ],
        unset: [["data", "nested", "missing"], ["data", "genSettings", "prompt"]],
      },
    ]);
    expect((result.nodes as Array<{ id: string }>).map((n) => n.id)).toEqual(["n1", "n2", "n3"]);
    expect((result.nodes as Array<Record<string, unknown>>)[0]).toMatchObject({
      data: { label: "b", genSettings: { ratio: "16:9" }, brand: { new: null } },
    });
    expect((result.nodes as Array<{ data: { genSettings: Record<string, unknown> } }>)[0]!.data.genSettings)
      .not.toHaveProperty("prompt");
  });

  it("patch_node 不得修改或删除节点 id；同批先删后建同一 id 时边引用不被误判", () => {
    expectRejected(
      () => applyCanvasOperations(doc(), [{ type: "patch_node", id: "n1", set: [{ path: ["id"], value: "other" }] }]),
      "canvas.invalid_operation",
    );
    expectRejected(
      () => applyCanvasOperations(doc(), [{ type: "patch_node", id: "n1", unset: [["id"]] }]),
      "canvas.invalid_operation",
    );

    const recreated = applyCanvasOperations(doc(), [
      { type: "remove_edge", id: "e1" },
      { type: "remove_node", id: "n2" },
      { type: "create_edge", edge: { id: "e2", source: "n1", target: "n2" } },
      { type: "create_node", node: { id: "n2", type: "image-node", data: {} } },
    ]);
    expect((recreated.nodes as Array<{ id: string }>).map((n) => n.id)).toEqual(["n1", "n2"]);
    expect(recreated.edges).toEqual([{ id: "e2", source: "n1", target: "n2" }]);
  });

  it("patch_node 必须至少包含一个 set 或 unset 条目", () => {
    expectRejected(
      () => applyCanvasOperations(doc(), [{ type: "patch_node", id: "n1" }]),
      "canvas.invalid_operation",
    );
    expectRejected(
      () => applyCanvasOperations(doc(), [{ type: "patch_node", id: "n1", set: [], unset: [] }]),
      "canvas.invalid_operation",
    );
  });

  it("patch_node unset 路径不存在视为无操作；路径穿数组 / 保留字段名拒绝", () => {
    expect(applyCanvasOperations(doc(), [
      { type: "patch_node", id: "n1", unset: [["data", "missing", "deep"]] },
    ])).toBeTruthy();

    expect(() => applyCanvasOperations(
      { nodes: [{ id: "n1", data: { list: [1, 2] } }], edges: [] },
      [{ type: "patch_node", id: "n1", set: [{ path: ["data", "list", "x"], value: 1 }] }],
    )).toThrowError(/穿过非对象/);

    expect(() => applyCanvasOperations(doc(), [
      { type: "patch_node", id: "n1", set: [{ path: ["__proto__", "polluted"], value: 1 }] },
    ])).toThrow();
  });

  it("remove_node 要求同一批移除引用它的边（否则整批拒绝）；先删边后删节点通过", () => {
    expect(() => applyCanvasOperations(doc(), [{ type: "remove_node", id: "n2" }]))
      .toThrowError(/仍有连线引用被删除的节点/);

    const result = applyCanvasOperations(doc(), [
      { type: "remove_edge", id: "e1" },
      { type: "remove_node", id: "n2" },
    ]);
    expect((result.nodes as Array<{ id: string }>).map((n) => n.id)).toEqual(["n1"]);
    expect(result.edges).toEqual([]);
  });

  it("create_edge 端点必须存在；replace_edge 要求 id 一致；remove_* 缺失目标报 object_missing", () => {
    expect(() => applyCanvasOperations(doc(), [
      { type: "create_edge", edge: { id: "e2", source: "n1", target: "ghost" } },
    ])).toThrowError(/终点节点不存在/);

    expect(() => applyCanvasOperations(doc(), [
      { type: "replace_edge", id: "e1", edge: { id: "e2", source: "n1", target: "n2" } },
    ])).toThrowError(/edge.id 必须等于 id/);

    expectRejected(() => applyCanvasOperations(doc(), [{ type: "remove_node", id: "ghost" }]), "canvas.object_missing");
    expectRejected(() => applyCanvasOperations(doc(), [{ type: "remove_edge", id: "ghost" }]), "canvas.object_missing");
    expectRejected(() => applyCanvasOperations(doc(), [{ type: "patch_node", id: "ghost", set: [{ path: ["data"], value: 1 }] }]), "canvas.object_missing");
  });

  it("create_node / create_edge 已存在同 id 报 object_conflict", () => {
    expectRejected(() => applyCanvasOperations(doc(), [{ type: "create_node", node: { id: "n1" } }]), "canvas.object_conflict");
    expectRejected(
      () => applyCanvasOperations(doc(), [{ type: "create_edge", edge: { id: "e1", source: "n1", target: "n2" } }]),
      "canvas.object_conflict",
    );
  });

  it("replace_edge 原位替换并校验端点；不触碰存量悬空边", () => {
    const legacy = {
      nodes: [{ id: "n1" }, { id: "n2" }],
      edges: [
        { id: "old-dangling", source: "n1", target: "gone" },
        { id: "e1", source: "n1", target: "n2" },
      ],
    };
    const result = applyCanvasOperations(legacy, [
      { type: "replace_edge", id: "e1", edge: { id: "e1", source: "n2", target: "n1" } },
    ]);
    expect(result.edges).toEqual([
      { id: "old-dangling", source: "n1", target: "gone" },
      { id: "e1", source: "n2", target: "n1" },
    ]);
    expect(() => applyCanvasOperations(doc(), [
      { type: "replace_edge", id: "e1", edge: { id: "e1", source: "n1", target: "ghost" } },
    ])).toThrowError(/终点节点不存在/);
  });

  it("set_field 白名单与值校验", () => {
    const result = applyCanvasOperations(doc(), [
      { type: "set_field", field: "viewport", value: { x: 1, y: 2, zoom: 1.5 } },
      { type: "set_field", field: "minimapVisible", value: false },
      { type: "set_field", field: "snapEnabled", value: true },
      { type: "set_field", field: "agentModel", value: "test-model" },
      { type: "set_field", field: "agentModel", value: null },
    ]);
    expect(result).toMatchObject({
      viewport: { x: 1, y: 2, zoom: 1.5 },
      minimapVisible: false,
      snapEnabled: true,
      agentModel: null,
    });

    expect(() => applyCanvasOperations(doc(), [
      { type: "set_field", field: "viewport", value: { x: 0, y: 0, zoom: 0 } },
    ])).toThrowError(/zoom > 0/);
    expect(() => applyCanvasOperations(doc(), [
      { type: "set_field", field: "viewport", value: { x: "0", y: 0, zoom: 1 } },
    ])).toThrow();
    expect(() => applyCanvasOperations(doc(), [
      { type: "set_field", field: "minimapVisible", value: "yes" as unknown as boolean },
    ])).toThrow();
  });

  it("纯函数按数组顺序应用，遇失败即抛出（事务回滚由服务端写用例负责）", () => {
    const target = doc();
    expect(() => applyCanvasOperations(target, [
      { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], value: "changed" }] },
      { type: "remove_node", id: "ghost" },
    ])).toThrow();
  });
});

describe("canvasOperationsDigest", () => {
  it("同一请求内容得到同一摘要（对象键序无关），不同 baseRevision / 操作得到不同摘要", () => {
    const a = canvasOperationsDigest(3, [
      { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], value: "x" }] },
    ]);
    const b = canvasOperationsDigest(3, [
      { type: "patch_node", set: [{ value: "x", path: ["data", "label"] }], id: "n1" } as never,
    ]);
    const c = canvasOperationsDigest(4, [
      { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], value: "x" }] },
    ]);
    const d = canvasOperationsDigest(3, [
      { type: "patch_node", id: "n1", set: [{ path: ["data", "label"], value: "y" }] },
    ]);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).not.toBe(d);
  });
});
