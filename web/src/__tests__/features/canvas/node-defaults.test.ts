/**
 * duplicateNode 回归测试：副本不得继承「进行中」的瞬时状态。
 */

import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/i18n/config", () => ({
  default: { t: (k: string) => k, exists: () => false },
}));

import { createEdge, createGroupNode, createImageNode, duplicateNode } from "@/features/canvas/node-defaults";
import type { GroupNode, ImageNode } from "@/features/canvas/types";

describe("createEdge", () => {
  it("creates connections without persisted appearance", () => {
    const edge = createEdge("source-node", "target-node");

    expect(edge).toMatchObject({ source: "source-node", target: "target-node", type: "deletable" });
    expect(edge.id).toBeTruthy();
    expect(edge).not.toHaveProperty("style");
    expect(edge).not.toHaveProperty("selected");
  });
});

describe("duplicateNode", () => {
  it("清除生成中瞬时状态，保留已完成的静态内容", () => {
    const node = createImageNode({ x: 0, y: 0 }, "/api/files/abc.png");
    node.data.taskBinding = { taskId: "task-1", status: "pending", startedAt: Date.now() };

    const copy = duplicateNode(node, { x: 20, y: 20 }) as ImageNode;

    // 任务归属原节点：副本继承会永远停在「生成中」遮罩
    expect(copy.data.taskBinding).toBeUndefined();
    // 已落定的内容必须保留
    expect(copy.data.src).toBe("/api/files/abc.png");
    expect(copy.data.genSettings).toBeDefined();
  });

  it("新副本有独立 id 与偏移位置，且文档实体不携带运行态字段", () => {
    const node = createImageNode({ x: 10, y: 10 });

    const copy = duplicateNode(node, { x: 20, y: 30 });

    expect(copy.id).not.toBe(node.id);
    expect(copy.position).toEqual({ x: 30, y: 40 });
    expect(copy).not.toHaveProperty("selected");
    expect(copy).not.toHaveProperty("measured");
  });

  it("组节点复制安全", () => {
    const group = createGroupNode({ x: 0, y: 0 }, { width: 200, height: 120 }, "我的组");

    const copy = duplicateNode(group, { x: 5, y: 5 }) as GroupNode;

    expect(copy.data.label).toBe("我的组");
    expect(copy.id).not.toBe(group.id);
    expect(copy.position).toEqual({ x: 5, y: 5 });
  });

  it("深拷贝：修改副本 data 不影响原节点", () => {
    const node = createImageNode({ x: 0, y: 0 }, "/a.png");
    const copy = duplicateNode(node, { x: 0, y: 0 }) as ImageNode;
    copy.data.src = "/b.png";
    expect(node.data.src).toBe("/a.png");
  });
});
