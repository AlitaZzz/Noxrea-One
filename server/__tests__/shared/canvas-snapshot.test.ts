import { describe, expect, it } from "vitest";

import { canvasSnapshotHash, stableStringify } from "@leosa/shared/canvas-snapshot";

describe("画布快照哈希", () => {
  it("同一内容不同对象键顺序得到同一哈希", () => {
    const a = { nodes: [{ id: "n1", data: { x: 1, y: 2 } }], edges: [] };
    const b = { edges: [], nodes: [{ data: { y: 2, x: 1 }, id: "n1" }] };
    expect(canvasSnapshotHash(a)).toBe(canvasSnapshotHash(b));
  });

  it("节点 / 连线变化会改变哈希", () => {
    const base = { nodes: [{ id: "n1" }], edges: [] };
    expect(canvasSnapshotHash(base)).not.toBe(canvasSnapshotHash({ nodes: [{ id: "n2" }], edges: [] }));
    expect(canvasSnapshotHash(base)).not.toBe(
      canvasSnapshotHash({ nodes: [{ id: "n1" }], edges: [{ source: "n1", target: "n2" }] }),
    );
  });

  it("stableStringify 忽略 undefined 属性", () => {
    expect(stableStringify({ a: 1, b: undefined })).toBe('{"a":1}');
  });
});
