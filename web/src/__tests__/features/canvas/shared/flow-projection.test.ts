/**
 * React Flow 投影：运行态上传预览尺寸覆盖节点样式，不写回文档实体。
 */
import { describe, expect, it } from "vitest";

import { projectFlowNodes } from "@/features/canvas/shared/flow-projection";
import type { AnyNode } from "@/features/canvas/types";

function node(): AnyNode {
  return {
    id: "n1",
    type: "image-node",
    position: { x: 0, y: 0 },
    style: { width: 300, height: 240 },
    data: { src: "old" },
  } as unknown as AnyNode;
}

describe("projectFlowNodes 运行态上传预览", () => {
  it("上传中 previewSize 覆盖投影样式，结束后恢复文档样式且不修改原节点", () => {
    const source = node();
    const uploading = new Map([["n1", {
      uploading: true,
      version: 1,
      previewSize: { width: 120, height: 118 },
    }]]);
    const measured = new Map([["n1", { width: 300, height: 240 }]]);
    const [projected] = projectFlowNodes([source], new Set(), measured, uploading);
    expect(projected?.style).toEqual({ width: 120, height: 118 });
    // React Flow 优先采用 measured：预览尺寸必须同时覆盖投影 measured
    expect(projected?.measured).toEqual({ width: 120, height: 118 });
    expect(source.style).toEqual({ width: 300, height: 240 });

    const failed = new Map([["n1", {
      uploading: false,
      version: 1,
      previewSize: { width: 120, height: 118 },
    }]]);
    const [after] = projectFlowNodes([source], new Set(), measured, failed);
    expect(after?.measured).toEqual({ width: 300, height: 240 });
  });
});
