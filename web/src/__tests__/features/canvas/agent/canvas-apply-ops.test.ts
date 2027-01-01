import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { executeCanvasToolCall } from "@/features/canvas/agent/tools/executors";
import { getCanvasSnapshotHash } from "@/features/canvas/commands/snapshot";
import { createImageNode, createTextNode } from "@/features/canvas/node-defaults";
import { saveManager } from "@/features/canvas/persistence/save-manager";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";

beforeEach(() => {
  vi.spyOn(saveManager, "markDirty").mockImplementation(() => {});
  vi.spyOn(saveManager, "markDirtyImmediate").mockImplementation(() => {});
  vi.spyOn(saveManager, "markDirtyUndo").mockImplementation(() => {});
  vi.spyOn(saveManager, "resetForProjectSwitch").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("canvas_apply_ops 快照与字段校验", () => {
  it("过期 snapshotHash 拒绝执行且不产生写入", () => {
    const node = createTextNode({ x: 0, y: 0 });
    useCanvasStore.setState({ nodes: [node], edges: [] });
    const result = executeCanvasToolCall({
      id: "c1",
      name: "canvas_apply_ops",
      args: {
        snapshotHash: "stale-hash",
        ops: [{ op: "update_node", nodeId: node.id, title: "新标题" }],
      },
    });
    expect(result.failed).toBe(true);
    expect(result.content).toContain("canvas.snapshot_stale");
    expect((useCanvasStore.getState().nodes[0]!.data as { label?: string }).label ?? "").toBe("");
  });

  it("未声明的可写字段整批拒绝", () => {
    const node = createImageNode({ x: 0, y: 0 });
    useCanvasStore.setState({ nodes: [node], edges: [] });
    const result = executeCanvasToolCall({
      id: "c2",
      name: "canvas_apply_ops",
      args: {
        snapshotHash: getCanvasSnapshotHash(),
        ops: [{ op: "update_node", nodeId: node.id, content: "图片节点不能写正文" }],
      },
    });
    expect(result.failed).toBe(true);
    expect((useCanvasStore.getState().nodes[0]!.data as { plainText?: string }).plainText).toBeUndefined();
  });

  it("合法批次在快照匹配时执行", () => {
    const node = createTextNode({ x: 0, y: 0 });
    useCanvasStore.setState({ nodes: [node], edges: [] });
    const result = executeCanvasToolCall({
      id: "c3",
      name: "canvas_apply_ops",
      args: {
        snapshotHash: getCanvasSnapshotHash(),
        ops: [{ op: "update_node", nodeId: node.id, title: "更新后的标题" }],
      },
    });
    expect(result.failed).toBeFalsy();
    expect((useCanvasStore.getState().nodes[0]!.data as { label?: string }).label).toBe("更新后的标题");
  });
});

describe("canvas_apply_ops 连线方向", () => {
  it("connect_nodes 按 fromNodeId → toNodeId 显式方向建边，不反转端点", () => {
    const ref = createImageNode({ x: 0, y: 0 }, "https://cdn.example/ref.png");
    const target = createImageNode({ x: 0, y: 0 });
    useCanvasStore.setState({ nodes: [ref, target], edges: [] });
    const result = executeCanvasToolCall({
      id: "e1",
      name: "canvas_apply_ops",
      args: {
        snapshotHash: getCanvasSnapshotHash(),
        intent: "连接参考图到新节点",
        ops: [{ op: "connect_nodes", fromNodeId: ref.id, toNodeId: target.id }],
      },
    });
    expect(result.failed).toBeFalsy();
    const edges = useCanvasStore.getState().edges;
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ source: ref.id, target: target.id });
  });

});

describe("canvas_apply_ops 批量原子性", () => {
  it("批次内任一 connect_nodes 非法时整批失败，不创建任何合法边", () => {
    const a = createTextNode({ x: 0, y: 0 });
    const b = createTextNode({ x: 0, y: 0 });
    useCanvasStore.setState({ nodes: [a, b], edges: [] });
    const result = executeCanvasToolCall({
      id: "atomic-1",
      name: "canvas_apply_ops",
      args: {
        snapshotHash: getCanvasSnapshotHash(),
        intent: "批量连线含非法项",
        ops: [
          { op: "connect_nodes", fromNodeId: a.id, toNodeId: b.id },
          { op: "connect_nodes", fromNodeId: a.id, toNodeId: "missing-node" },
        ],
      },
    });
    expect(result.failed).toBe(true);
    expect(result.content).toContain("整批操作未执行");
    expect(useCanvasStore.getState().edges).toHaveLength(0);
  });
});

describe("canvas_node_action 暴露校验", () => {
  it("已暴露的 read 动作可执行", () => {
    const node = createTextNode({ x: 0, y: 0 });
    (node.data as { plainText?: string }).plainText = "正文内容";
    useCanvasStore.setState({ nodes: [node], edges: [] });
    const result = executeCanvasToolCall({
      id: "a1",
      name: "canvas_node_action",
      args: { snapshotHash: getCanvasSnapshotHash(), nodeId: node.id, action: "text.copy" },
    });
    expect(result.failed).toBeFalsy();
    expect(JSON.parse(result.content)).toMatchObject({ nodeId: node.id, text: "正文内容" });
  });

  it("未暴露动作被拒绝", () => {
    const node = createImageNode({ x: 0, y: 0 });
    useCanvasStore.setState({ nodes: [node], edges: [] });
    const result = executeCanvasToolCall({
      id: "a2",
      name: "canvas_node_action",
      args: { snapshotHash: getCanvasSnapshotHash(), nodeId: node.id, action: "image.crop" },
    });
    expect(result.failed).toBe(true);
    expect(result.content).toContain("未向 Agent 暴露");
  });
});
