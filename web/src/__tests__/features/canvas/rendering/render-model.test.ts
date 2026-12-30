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
import { useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";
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
      budget: { previewBudget: 10, fullBudget: 6 },
    });
    expect(plan.levels.get("near")).toBe("full");
    expect(plan.levels.get("far")).toBe("shell");
    // 保留区维持上一帧非 shell 层级
    expect(plan.levels.get("retain")).toBe("preview");
    expect(plan.meta.get("near")?.insideViewport).toBe(true);
  });

  it("上传 previewSize 参与渲染几何与视口判定（与 React Flow 投影同口径）", () => {
    const uploading = node("uploading", "image-node", -1500, 100, 100, 100);
    useCanvasRuntimeStore.getState().setUpload("uploading", {
      uploading: true,
      version: 1,
      previewSize: { width: 2000, height: 500 },
    });
    try {
      const plan = computeRenderPlan({
        nodes: [uploading],
        viewport,
        ...viewportSize,
        forcedIds: new Set(),
        overview: false,
      });
      expect(plan.meta.get("uploading")?.insideViewport).toBe(true);
      expect(plan.levels.get("uploading")).not.toBe("shell");
    } finally {
      useCanvasRuntimeStore.getState().resetRuntime();
    }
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
      budget: { previewBudget: 100, fullBudget: 2 },
    });
    expect(plan.levels.get("center")).toBe("full");
    expect(plan.levels.get("edge")).toBe("preview");
    expect(nodeLevelCost("image-node", "full")).toBe(2);
  });

  it("预览预算按节点权重计算；轻量节点比重型节点占用更少预算", () => {
    const textCost = nodeLevelCost("text-node", "preview");
    const timelineCost = nodeLevelCost("timeline-node", "preview");
    expect(textCost).toBeGreaterThan(timelineCost);

    const plan = computeRenderPlan({
      nodes: [node("t", "timeline-node", 100, 100), node("txt", "text-node", 300, 100)],
      viewport,
      ...viewportSize,
      forcedIds: new Set(),
      overview: true,
      budget: { previewBudget: timelineCost, fullBudget: 0 },
    });
    // 时间线 preview 成本更低，优先占用预算；文本预算不足降为 shell
    expect(plan.levels.get("t")).toBe("preview");
    expect(plan.levels.get("txt")).toBe("shell");
  });

  it("保留区节点计入同一份预算：full 预算耗尽时降级 preview", () => {
    const plan = computeRenderPlan({
      nodes: [
        node("visible", "image-node", 100, 100),
        node("retain", "image-node", 1250, 100),
      ],
      viewport,
      ...viewportSize,
      forcedIds: new Set(),
      prevLevels: new Map([["retain", "full"]]),
      overview: false,
      budget: { previewBudget: 1, fullBudget: 2 },
    });
    expect(plan.levels.get("visible")).toBe("full");
    expect(plan.levels.get("retain")).toBe("preview");
  });

  it("概览态保留区的旧 full 节点最多降为 preview", () => {
    const plan = computeRenderPlan({
      nodes: [node("retain", "image-node", 1250, 100)],
      viewport,
      ...viewportSize,
      forcedIds: new Set(),
      prevLevels: new Map([["retain", "full"]]),
      overview: true,
      budget: { previewBudget: 10, fullBudget: 100 },
    });
    expect(plan.levels.get("retain")).toBe("preview");
  });

  it("概览态保留区未评估节点也按预算预热 preview", () => {
    const plan = computeRenderPlan({
      nodes: [node("retain-new", "image-node", 1250, 100)],
      viewport,
      ...viewportSize,
      forcedIds: new Set(),
      prevLevels: new Map(),
      overview: true,
      budget: { previewBudget: 1, fullBudget: 100 },
    });
    expect(plan.levels.get("retain-new")).toBe("preview");
  });

  it("手势预览预算不把已 full 节点计入 previewBudget", () => {
    const plan = computeRenderPlan({
      nodes: [
        node("full", "image-node", 100, 100),
        node("new-shell", "image-node", 300, 100),
      ],
      viewport,
      ...viewportSize,
      forcedIds: new Set(),
      prevLevels: new Map([
        ["full", "full"],
        ["new-shell", "shell"],
      ]),
      overview: true,
      allowRetainPreview: false,
      gesturePreviewOnly: true,
      budget: { previewBudget: 1, fullBudget: 0 },
    });
    expect(plan.levels.get("full")).toBe("full");
    expect(plan.levels.get("new-shell")).toBe("preview");
  });

  it("手势期关闭保留区预热：保留区节点落 shell，即使预算充足", () => {
    const plan = computeRenderPlan({
      nodes: [node("retain", "image-node", 1250, 100)],
      viewport,
      ...viewportSize,
      forcedIds: new Set(),
      prevLevels: new Map([["retain", "preview"]]),
      overview: true,
      allowRetainPreview: false,
      budget: { previewBudget: 100, fullBudget: 0 },
    });
    expect(plan.levels.get("retain")).toBe("shell");
  });

  it("非概览态保留区也不保持 full：旧 full 节点降为 preview（预算不足降 shell）", () => {
    const plan = computeRenderPlan({
      nodes: [node("retain", "image-node", 1250, 100)],
      viewport,
      ...viewportSize,
      forcedIds: new Set(),
      prevLevels: new Map([["retain", "full"]]),
      overview: false,
      budget: { previewBudget: 10, fullBudget: 100 },
    });
    expect(plan.levels.get("retain")).toBe("preview");

    const noBudget = computeRenderPlan({
      nodes: [node("retain", "image-node", 1250, 100)],
      viewport,
      ...viewportSize,
      forcedIds: new Set(),
      prevLevels: new Map([["retain", "full"]]),
      overview: false,
      budget: { previewBudget: 0, fullBudget: 100 },
    });
    expect(noBudget.levels.get("retain")).toBe("shell");
  });

  it("升级优先级先看距离再看保留层级：更近的 shell 节点先获 full 预算", () => {
    const plan = computeRenderPlan({
      nodes: [
        node("near-shell", "image-node", 450, 350),
        node("far-preview", "image-node", 950, 750),
      ],
      viewport,
      ...viewportSize,
      forcedIds: new Set(),
      prevLevels: new Map([
        ["near-shell", "shell"],
        ["far-preview", "preview"],
      ]),
      overview: false,
      budget: { previewBudget: 10, fullBudget: 2 },
    });
    expect(plan.levels.get("near-shell")).toBe("full");
    expect(plan.levels.get("far-preview")).toBe("preview");
  });

  it("升级优先级：视口内节点优先于视口外邻近节点（即使距离中心更远）", () => {
    const plan = computeRenderPlan({
      nodes: [
        node("inside", "text-node", 950, 750),
        node("margin", "text-node", 1060, 350),
      ],
      viewport,
      ...viewportSize,
      forcedIds: new Set(),
      prevLevels: new Map([
        ["inside", "preview"],
        ["margin", "preview"],
      ]),
      overview: false,
      budget: { previewBudget: 10, fullBudget: 6 },
    });
    expect(plan.levels.get("inside")).toBe("full");
    expect(plan.levels.get("margin")).toBe("preview");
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

  it("超过预算时优先保留与视口相交的跨视口长边，而不是仅与边距相交的边", () => {
    const tierNodes = [
      node("a", "image-node", 100, 100),
      node("far", "image-node", 10000, 100),
      node("c", "image-node", 1100, 300),
      node("d", "image-node", 1150, 300),
    ];
    const tierEdges = [
      { id: "long", source: "a", target: "far" },
      { id: "margin", source: "c", target: "d" },
    ] as unknown as Edge[];
    const kept = projectVisibleEdges({
      edges: tierEdges,
      nodes: tierNodes,
      viewport,
      ...viewportSize,
      edgeBudget: 1,
    });
    expect(kept.map((edge) => edge.id)).toEqual(["long"]);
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
