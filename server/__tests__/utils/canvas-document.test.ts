import { describe, expect, it } from "vitest";

import { isValidCanvasDocument } from "@leosa/shared/canvas-document";

const node = { id: "n1", type: "text-node", position: { x: 0, y: 0 }, data: { label: "a" } };
const edge = { id: "e1", source: "n1", target: "n2" };

describe("isValidCanvasDocument（客户端与服务端共用文档信任边界）", () => {
  it("接受合法文档与缺省字段（空画布 / 缺省顶层字段 / 额外扩展字段）", () => {
    expect(isValidCanvasDocument({})).toBe(true);
    expect(isValidCanvasDocument({ nodes: [node], edges: [edge] })).toBe(true);
    expect(isValidCanvasDocument({
      nodes: [{ ...node, selected: true, data: { label: "a", nested: { ok: true } } }],
      edges: [],
      viewport: { x: 1, y: 2, zoom: 1.5, extra: "ignored" },
      minimapVisible: false,
      snapEnabled: true,
      agentModel: null,
      legacyTopLevel: { keep: true },
    })).toBe(true);
    expect(isValidCanvasDocument({ agentModel: "model-x" })).toBe(true);
  });

  it("拒绝非法节点 / 边 / 视口 / 顶层字段", () => {
    expect(isValidCanvasDocument(null)).toBe(false);
    expect(isValidCanvasDocument({ nodes: "bad" })).toBe(false);
    expect(isValidCanvasDocument({ nodes: [{ ...node, position: { x: 0 } }] })).toBe(false);
    expect(isValidCanvasDocument({ nodes: [{ ...node, data: null }] })).toBe(false);
    expect(isValidCanvasDocument({ nodes: [{ ...node, parentId: 1 }] })).toBe(false);
    expect(isValidCanvasDocument({ nodes: [node, { ...node }] })).toBe(false);
    expect(isValidCanvasDocument({ edges: [{ id: "e1", source: "n1", target: "" }] })).toBe(false);
    expect(isValidCanvasDocument({ edges: [edge, { ...edge }] })).toBe(false);
    expect(isValidCanvasDocument({ viewport: { x: 0, y: 0, zoom: 0 } })).toBe(false);
    expect(isValidCanvasDocument({ minimapVisible: "yes" })).toBe(false);
    expect(isValidCanvasDocument({ snapEnabled: 1 })).toBe(false);
    expect(isValidCanvasDocument({ agentModel: 1 })).toBe(false);
  });
});
