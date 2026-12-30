import { describe, expect, it } from "vitest";

import {
  canonicalizeCanvasDocument,
  canonicalizeCanvasDocumentValue,
  isValidCanvasDocument,
} from "@leosa/shared/canvas-document";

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


describe("canonicalizeCanvasDocument（共享规范文档唯一形态）", () => {
  it("补齐默认值、剥离运行态与上传瞬态、清理空组 / 排序 / 边能力", () => {
    const canonical = canonicalizeCanvasDocument({
      nodes: [
        {
          id: "m1",
          type: "text-node",
          parentId: "g1",
          position: { x: 1, y: 2 },
          selected: true,
          measured: { width: 10, height: 10 },
          className: "rf-node",
          data: { label: "member" },
        },
        {
          id: "m2",
          type: "text-node",
          parentId: "missing-group",
          position: { x: 2, y: 3 },
          data: { label: "orphan-member" },
        },
        {
          id: "g1",
          type: "group-node",
          parentId: "outer-group",
          position: { x: 0, y: 0 },
          data: { label: "group" },
        },
        {
          id: "g-empty",
          type: "group-node",
          position: { x: 100, y: 0 },
          data: { label: "empty" },
        },
        {
          id: "uploading",
          type: "image-node",
          position: { x: 0, y: 0 },
          data: { label: "pending", upload: { uploading: true } },
        },
        {
          id: "with-src",
          type: "image-node",
          position: { x: 0, y: 0 },
          data: { label: "kept", src: "key", upload: { uploading: false } },
        },
        {
          id: "timeline",
          type: "timeline-node",
          position: { x: 0, y: 0 },
          data: {},
        },
        {
          id: "director",
          type: "director-node",
          position: { x: 0, y: 0 },
          data: {},
        },
      ],
      edges: [
        { id: "keep", source: "m1", target: "m2", selected: true, style: { stroke: "red" } },
        { id: "drop-upload", source: "uploading", target: "g1" },
        { id: "drop-empty-group", source: "m1", target: "g-empty" },
        { id: "drop-group-target", source: "m1", target: "g1" },
        { id: "drop-group-source", source: "g1", target: "m1" },
        { id: "drop-target", source: "m1", target: "director" },
        { id: "drop-source", source: "timeline", target: "m1" },
      ],
      viewport: { x: 5, y: 6, zoom: 2, extra: true },
      legacyTopLevel: { drop: true },
    });

    expect(canonical).toEqual({
      nodes: [
        { id: "g1", type: "group-node", position: { x: 0, y: 0 }, data: { label: "group" } },
        { id: "m1", type: "text-node", parentId: "g1", position: { x: 1, y: 2 }, data: { label: "member" } },
        { id: "m2", type: "text-node", position: { x: 2, y: 3 }, data: { label: "orphan-member" } },
        { id: "with-src", type: "image-node", position: { x: 0, y: 0 }, data: { label: "kept", src: "key" } },
        { id: "timeline", type: "timeline-node", position: { x: 0, y: 0 }, data: {} },
        { id: "director", type: "director-node", position: { x: 0, y: 0 }, data: {} },
      ],
      edges: [{ id: "keep", source: "m1", target: "m2" }],
      viewport: { x: 5, y: 6, zoom: 2 },
      minimapVisible: true,
      snapEnabled: true,
      agentModel: null,
    });
  });

  it("非法文档返回 null；未校验值归一化仍可幂等应用", () => {
    expect(canonicalizeCanvasDocument({ nodes: [{ ...node }, { ...node }] })).toBeNull();
    const once = canonicalizeCanvasDocumentValue({ nodes: [node], edges: [] });
    expect(canonicalizeCanvasDocumentValue(once)).toEqual(once);
  });

  it("剥离 style.transition 动画瞬态；非法 viewport 回落默认值", () => {
    const canonical = canonicalizeCanvasDocumentValue({
      nodes: [{
        ...node,
        style: { width: 300, height: 200, transition: "width 200ms ease" },
      }],
      viewport: { x: 5 },
    });
    expect((canonical.nodes as Array<{ style?: unknown }>)[0]?.style).toEqual({ width: 300, height: 200 });
    expect(canonical.viewport).toEqual({ x: 0, y: 0, zoom: 1 });
  });
});
