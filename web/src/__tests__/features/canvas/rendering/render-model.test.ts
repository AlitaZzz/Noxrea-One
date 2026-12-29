/**
 * 渐进挂载渲染模型纯函数测试（specs/canvas/canvas-progressive-node-mounting.md）。
 */
import type { Edge } from "@xyflow/react";
import { describe, expect, it } from "vitest";

import {
  computeRenderPlan,
  nextOverviewState,
  nodeLevelCost,
  projectVisibleEdges,
  type ViewportLike,
} from "@/features/canvas/rendering/render-model";
import {
  applyRenderLevels,
  getNodeRenderLevel,
  resetRenderStore,
  setRenderControllerActive,
} from "@/features/canvas/rendering/render-store";
import type { AnyNode } from "@/features/canvas/types";

function node(id: string, type: string, x: number, y: number, width = 100, height = 100): AnyNode {
  return {
    id,
    type,
    position: { x, y },
    style: { width, height },
    data: {},
  } as unknown as AnyNode;
}

const viewport: ViewportLike = { x: 0, y: 0, zoom: 1 };
const viewportSize = { viewportWidth: 1000, viewportHeight: 800 };

describe("computeRenderPlan", () => {
  it("视口尺寸未就绪时全部 full（避免 jsdom / 首帧误降级）", () => {
    const plan = computeRenderPlan({
      nodes: [node("a", "image-node", 0, 0), node("b", "image-node", 5000, 5000)],
      viewport,
      viewportWidth: 0,
      viewportHeight: 0,
      forcedIds: new Set(),
      overview: false,
    });
    expect(plan.levels.get("a")).toBe("full");
    expect(plan.levels.get("b")).toBe("full");
  });

  it("视口内非强制节点按预算取 full，超出内容预算的降级 preview / shell；视口外只保留邻域", () => {
    const nodes = [
      node("near", "text-node", 100, 100),
      node("far", "text-node", 4000, 4000),
      node("retain", "image-node", 1150, 100),
    ];
    const plan = computeRenderPlan({
      nodes,
      viewport,
      ...viewportSize,
      forcedIds: new Set(),
      prevLevels: new Map([["retain", "preview"]]),
      overview: false,
      budget: { previewBudget: 10, fullBudget: 1 },
    });
    expect(plan.levels.get("near")).toBe("full");
    expect(plan.levels.get("far")).toBe("shell");
    // 保留区维持上一帧非 shell 层级
    expect(plan.levels.get("retain")).toBe("preview");
    expect(plan.priorities.some((item) => item.id === "near" && item.level === "full")).toBe(true);
  });

  it("强制集始终 full，不计入预算且不受概览缩放影响", () => {
    const plan = computeRenderPlan({
      nodes: [node("forced", "video-node", 5000, 5000), node("normal", "video-node", 100, 100)],
      viewport,
      ...viewportSize,
      forcedIds: new Set(["forced"]),
      prevLevels: new Map([["normal", "shell"]]),
      overview: true,
      budget: { previewBudget: 0.5, fullBudget: 0 },
    });
    expect(plan.levels.get("forced")).toBe("full");
    // 概览态非强制只分配 preview；预算耗尽则为 shell
    expect(plan.levels.get("normal")).toBe("shell");
  });

  it("非概览：目标 full 且此前非 full 的节点进入升序优先级队列（距视口中心近者优先）", () => {
    const nodes = [
      node("center", "image-node", 450, 350),
      node("edge", "image-node", 900, 700),
    ];
    const plan = computeRenderPlan({
      nodes,
      viewport,
      ...viewportSize,
      forcedIds: new Set(),
      prevLevels: new Map([
        ["center", "preview"],
        ["edge", "preview"],
      ]),
      overview: false,
      budget: { previewBudget: 100, fullBudget: 100 },
    });
    expect(plan.levels.get("center")).toBe("full");
    expect(plan.levels.get("edge")).toBe("full");
    expect(plan.priorities.map((item) => item.id)).toEqual(["center", "edge"]);
    expect(plan.priorities[0]!.cost).toBe(nodeLevelCost("image-node", "full"));
  });

  it("预览预算按节点权重计算；轻量节点比重型节点占用更少预算", () => {
    const textCost = nodeLevelCost("text-node", "preview");
    const timelineCost = nodeLevelCost("timeline-node", "preview");
    expect(timelineCost).toBeGreaterThan(textCost);

    const plan = computeRenderPlan({
      nodes: [node("t", "timeline-node", 100, 100), node("txt", "text-node", 300, 100)],
      viewport,
      ...viewportSize,
      forcedIds: new Set(),
      overview: true,
      budget: { previewBudget: textCost, fullBudget: 0 },
    });
    // 文本按距离优先占用 preview 预算，时间线预算不足降为 shell
    expect(plan.levels.get("txt")).toBe("preview");
    expect(plan.levels.get("t")).toBe("shell");
  });

  it("组节点等 previewKey=null 的轻量容器始终 full", () => {
    const plan = computeRenderPlan({
      nodes: [node("g", "group-node", 5000, 5000)],
      viewport,
      ...viewportSize,
      forcedIds: new Set(),
      overview: true,
      budget: { previewBudget: 0, fullBudget: 0 },
    });
    expect(plan.levels.get("g")).toBe("full");
  });
});

describe("nextOverviewState 滞回", () => {
  it("0.23 以下进入、0.27 以上退出、带内维持", () => {
    expect(nextOverviewState(false, 0.22)).toBe(true);
    expect(nextOverviewState(true, 0.25)).toBe(true);
    expect(nextOverviewState(true, 0.28)).toBe(false);
    expect(nextOverviewState(false, 0.25)).toBe(false);
  });
});

describe("projectVisibleEdges", () => {
  const nodes = [
    node("a", "image-node", 100, 100),
    node("b", "image-node", 400, 100),
    node("far1", "image-node", 5000, 5000),
    node("far2", "image-node", 5300, 5000),
  ];
  const edges = [
    { id: "near", source: "a", target: "b" },
    { id: "far", source: "far1", target: "far2" },
    { id: "long", source: "a", target: "far2" },
    { id: "selected-far", source: "far1", target: "far2" },
  ] as unknown as Edge[];
  const selectedEdgeIds = new Set(["selected-far"]);

  it("只保留与视口 + 边距相交、端点强制或选中的边，并保持原数组顺序", () => {
    const visible = projectVisibleEdges({
      edges,
      nodes,
      viewport,
      ...viewportSize,
      forcedNodeIds: new Set(),
      selectedEdgeIds,
    });
    expect(visible.map((edge) => edge.id)).toEqual(["near", "long", "selected-far"]);

    const forced = projectVisibleEdges({
      edges,
      nodes,
      viewport,
      ...viewportSize,
      forcedNodeIds: new Set(["far2"]),
      selectedEdgeIds,
    });
    expect(forced.map((edge) => edge.id)).toEqual(["near", "far", "long", "selected-far"]);
  });

  it("视口尺寸未就绪时返回全部边；超出预算优先保留选中边", () => {
    expect(
      projectVisibleEdges({
        edges,
        nodes,
        viewport,
        viewportWidth: 0,
        viewportHeight: 0,
      }).map((edge) => edge.id),
    ).toEqual(["near", "far", "long", "selected-far"]);

    const budgeted = projectVisibleEdges({
      edges,
      nodes,
      viewport,
      ...viewportSize,
      edgeBudget: 1,
      forcedNodeIds: new Set(["far2"]),
      selectedEdgeIds,
    });
    expect(budgeted.map((edge) => edge.id)).toEqual(["selected-far"]);
  });
});

describe("render-store 通知", () => {
  it("控制器未启用时恒为 full；启用后按节点通知真实变化", () => {
    resetRenderStore();
    expect(getNodeRenderLevel("n1")).toBe("full");
    setRenderControllerActive(true);
    // 未评估的新节点默认 full，避免创建瞬间闪外壳
    expect(getNodeRenderLevel("n1")).toBe("full");
    applyRenderLevels(new Map([["n1", "shell"]]));
    expect(getNodeRenderLevel("n1")).toBe("shell");
    applyRenderLevels(new Map([["n1", "preview"]]));
    expect(getNodeRenderLevel("n1")).toBe("preview");
    applyRenderLevels(new Map([["n1", "full"]]));
    expect(getNodeRenderLevel("n1")).toBe("full");
    resetRenderStore();
  });
});
