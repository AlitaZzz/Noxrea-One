/**
 * 画布渲染控制器（specs/canvas/canvas-progressive-node-mounting.md 规则 3、4、5）。
 * 订阅 React Flow 视口 / 文档 store，rAF 合并计算渲染计划并按帧预算渐进升级；
 * 节点层级通过外部 store 通知内容叶组件，边投影通过稳定快照传给 React Flow。
 */
"use client";

import type { Edge } from "@xyflow/react";
import { useEffect } from "react";

import { isTidyAnimating } from "@/features/canvas/hooks/use-tidy-animation";
import { getNodeRenderProfile } from "@/features/canvas/registry/node-registry";
import { useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import { NODE_UI_STATE_KEYS } from "@/features/canvas/stores/canvas-store";
import type { MediaGenFields } from "@/features/canvas/types";
import { isGenerating } from "@/lib/constants";

import {
  computeRenderPlan,
  nextOverviewState,
  type NodeRenderLevel,
  projectVisibleEdges,
  type RenderBudget,
  type RenderPlan,
  type RenderPriorityItem,
  type ViewportLike,
} from "./render-model";
import {
  applyRenderLevels,
  getNodeRenderLevel,
  isRenderControllerActive,
  pruneRenderLevels,
  replaceRenderLevels,
  setProjectedEdges,
  setRenderControllerActive,
  useProjectedEdges,
} from "./render-store";

interface ReactFlowStoreLike {
  getState(): {
    transform: [number, number, number];
    width: number;
    height: number;
  };
  subscribe(listener: () => void): () => void;
}

/** 帧预算档位（初值，验收阶段按实测校准） */
const RENDER_TIERS = [
  { name: "pressure", sliceMs: 1, batchUnits: 2, budget: { previewBudget: 210, fullBudget: 280 } },
  { name: "conservative", sliceMs: 1.5, batchUnits: 4, budget: { previewBudget: 280, fullBudget: 420 } },
  { name: "balanced", sliceMs: 2, batchUnits: 6, budget: { previewBudget: 420, fullBudget: 720 } },
  { name: "high", sliceMs: 3, batchUnits: 8, budget: { previewBudget: 560, fullBudget: 960 } },
] as const;

function viewportOf(rf: ReactFlowStoreLike): ViewportLike {
  const transform = rf.getState().transform;
  return { x: transform[0], y: transform[1], zoom: transform[2] };
}

function viewportSizeOf(rf: ReactFlowStoreLike): { width: number; height: number } {
  const state = rf.getState();
  return { width: state.width ?? 0, height: state.height ?? 0 };
}

function forcedNodeIdsOf(): Set<string> {
  const state = useCanvasStore.getState();
  const runtime = useCanvasRuntimeStore.getState();
  const forced = new Set<string>();
  for (const node of state.nodes) {
    if (runtime.selectedNodeIds.has(node.id)) forced.add(node.id);
    if (runtime.uploadsByNodeId.has(node.id)) forced.add(node.id);
    const binding = (node.data as MediaGenFields | undefined)?.taskBinding;
    if (isGenerating(binding)) forced.add(node.id);
  }
  for (const key of NODE_UI_STATE_KEYS) {
    const id = state[key];
    if (id) forced.add(id);
  }
  // Agent 提议-确认的幻影蒙层宿主
  for (const id of state.agentPreviewNodeIds) forced.add(id);
  // 焦点在节点内容内（输入框 / 编辑器）时强制完整内容
  if (typeof document !== "undefined") {
    const active = document.activeElement;
    const nodeElement = active instanceof Element ? active.closest(".react-flow__node[data-id]") : null;
    const nodeId = nodeElement?.getAttribute("data-id");
    if (nodeId && state.nodes.some((node) => node.id === nodeId)) forced.add(nodeId);
  }
  return forced;
}

function isAlwaysFull(type: string): boolean {
  const profile = getNodeRenderProfile(type);
  return Boolean(profile && profile.previewKey === null && !profile.supportsShell);
}

function planWithForced(
  nodes: ReturnType<typeof useCanvasStore.getState>["nodes"],
  viewport: ViewportLike,
  size: { width: number; height: number },
  forced: Set<string>,
  prev: ReadonlyMap<string, NodeRenderLevel>,
  overview: boolean,
  budget: RenderBudget,
): RenderPlan {
  return computeRenderPlan({
    nodes,
    viewport,
    viewportWidth: size.width,
    viewportHeight: size.height,
    forcedIds: forced,
    prevLevels: prev,
    overview,
    budget,
  });
}

function projectCurrentEdges(
  nodes: ReturnType<typeof useCanvasStore.getState>["nodes"],
  edges: Edge[],
  viewport: ViewportLike,
  size: { width: number; height: number },
  forced: Set<string>,
): void {
  setProjectedEdges(
    projectVisibleEdges({
      edges,
      nodes,
      viewport,
      viewportWidth: size.width,
      viewportHeight: size.height,
      forcedNodeIds: forced,
      selectedEdgeIds: useCanvasRuntimeStore.getState().selectedEdgeIds,
    }),
  );
}

function applyForcedOnly(forced: Set<string>): void {
  const changes = new Map<string, NodeRenderLevel>();
  for (const id of forced) {
    if (getNodeRenderLevel(id) !== "full") changes.set(id, "full");
  }
  if (changes.size > 0) applyRenderLevels(changes);
}

/** 首帧同步初始化：强制集 full、视口内先 preview、其余 shell（避免首帧全量挂载）。 */
function primeRenderController(rf: ReactFlowStoreLike): void {
  if (isRenderControllerActive()) return;
  const state = useCanvasStore.getState();
  const viewport = viewportOf(rf);
  const size = viewportSizeOf(rf);
  const forced = forcedNodeIdsOf();
  const overview = nextOverviewState(false, viewport.zoom);
  const plan = planWithForced(
    state.nodes,
    viewport,
    size,
    forced,
    new Map(),
    overview,
    RENDER_TIERS[2].budget,
  );
  const initial = new Map<string, NodeRenderLevel>();
  const viewportReady = size.width > 0 && size.height > 0;
  for (const node of state.nodes) {
    const target = plan.levels.get(node.id) ?? "shell";
    if (!viewportReady) {
      initial.set(node.id, "full");
    } else if (forced.has(node.id) || isAlwaysFull(node.type ?? "") || target === "preview" || target === "shell") {
      initial.set(node.id, target);
    } else {
      // 可见且目标 full：首帧先 preview 挂载，后续 rAF 渐进升级为 full
      const profile = getNodeRenderProfile(node.type ?? "");
      initial.set(node.id, profile?.previewKey ? "preview" : "full");
    }
  }
  setRenderControllerActive(true);
  replaceRenderLevels(initial);
  projectCurrentEdges(state.nodes, state.edges, viewport, size, forced);
}

interface ResizeActivity {
  isActive(): boolean;
}

function isGestureActive(resize: ResizeActivity): boolean {
  const state = useCanvasStore.getState();
  return (
    state.interaction.mode === "dragging-nodes" ||
    state.interaction.mode === "box-selecting" ||
    state.interaction.mode === "connecting" ||
    isTidyAnimating() ||
    resize.isActive()
  );
}

export function useCanvasRendering(
  rf: ReactFlowStoreLike,
  resizeSession: ResizeActivity,
): Edge[] {
  // 首帧同步 prime 在子树渲染前写入层级 / 边投影
  primeRenderController(rf);
  const projectedEdges = useProjectedEdges();

  useEffect(() => {
    primeRenderController(rf);
    let raf = 0;
    let disposed = false;
    let prevOverview = nextOverviewState(false, viewportOf(rf).zoom);
    let tierIndex = 2;
    let queue: RenderPriorityItem[] = [];
    let pumpRaf = 0;
    let downgradePressure = 0;
    let upgradeStability = 0;

    const scheduleEvaluate = () => {
      if (disposed || raf !== 0) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        evaluate();
      });
    };

    const schedulePump = () => {
      if (disposed || pumpRaf !== 0 || queue.length === 0) return;
      pumpRaf = requestAnimationFrame(() => {
        pumpRaf = 0;
        pump();
      });
    };

    const pump = () => {
      if (disposed) return;
      if (typeof document !== "undefined" && document.hidden) return;
      const state = useCanvasStore.getState();
      if (isGestureActive(resizeSession)) return; // 手势期间暂停非强制升级，手势结束 evaluate 会恢复调度
      const tier = RENDER_TIERS[tierIndex]!;
      const startedAt = performance.now();
      let spent = 0;
      const changes = new Map<string, NodeRenderLevel>();
      while (queue.length > 0) {
        const next = queue[0]!;
        if (spent > 0 && spent + next.cost > tier.batchUnits) break;
        queue.shift();
        const node = state.nodes.find((item) => item.id === next.id);
        if (!node) continue;
        const profile = getNodeRenderProfile(node.type ?? "");
        if (isAlwaysFull(node.type ?? "") || !profile) continue;
        if (getNodeRenderLevel(next.id) === "full") continue;
        changes.set(next.id, "full");
        spent += next.cost;
      }
      if (changes.size > 0) applyRenderLevels(changes);
      const elapsed = performance.now() - startedAt;
      // 轻量 governor：批次显著超时累计降档，持续充裕累计升档
      if (elapsed > tier.sliceMs * 2) {
        downgradePressure += 1;
        upgradeStability = 0;
        if (downgradePressure >= 3 && tierIndex > 0) {
          tierIndex -= 1;
          downgradePressure = 0;
        }
      } else if (elapsed < tier.sliceMs * 0.5) {
        downgradePressure = 0;
        upgradeStability += 1;
        if (upgradeStability >= 12 && tierIndex < RENDER_TIERS.length - 1) {
          tierIndex += 1;
          upgradeStability = 0;
        }
      }
      if (queue.length > 0) schedulePump();
    };

    const evaluate = () => {
      if (disposed) return;
      const state = useCanvasStore.getState();
      const viewport = viewportOf(rf);
      const size = viewportSizeOf(rf);
      const forced = forcedNodeIdsOf();
      projectCurrentEdges(state.nodes, state.edges, viewport, size, forced);

      // 页面隐藏：暂停非强制批次（强制集变化仍同步；可见后 visibilitychange 触发重建）
      if (typeof document !== "undefined" && document.hidden) {
        applyForcedOnly(forced);
        queue = [];
        return;
      }

      if (size.width <= 0 || size.height <= 0) {
        const all = new Map<string, NodeRenderLevel>();
        for (const node of state.nodes) all.set(node.id, "full");
        replaceRenderLevels(all);
        queue = [];
        return;
      }

      if (isGestureActive(resizeSession)) {
        applyForcedOnly(forced);
        return;
      }

      prevOverview = nextOverviewState(prevOverview, viewport.zoom);
      const tier = RENDER_TIERS[tierIndex]!;
      const nodeIds = new Set(state.nodes.map((node) => node.id));
      pruneRenderLevels(nodeIds);
      const current = new Map<string, NodeRenderLevel>();
      for (const node of state.nodes) current.set(node.id, getNodeRenderLevel(node.id));
      const plan = planWithForced(
        state.nodes,
        viewport,
        size,
        forced,
        current,
        prevOverview,
        tier.budget,
      );

      const immediate = new Map<string, NodeRenderLevel>();
      const fullQueue: RenderPriorityItem[] = [];
      const planPriorities = new Map(plan.priorities.map((item) => [item.id, item]));
      for (const node of state.nodes) {
        const target = plan.levels.get(node.id) ?? "shell";
        const currentLevel = current.get(node.id) ?? "shell";
        if (forced.has(node.id) || target === "shell" || target === "preview") {
          if (target !== currentLevel) immediate.set(node.id, target);
          continue;
        }
        // target === "full" 且非强制
        if (isAlwaysFull(node.type ?? "")) {
          if (currentLevel !== "full") immediate.set(node.id, "full");
          continue;
        }
        const profile = getNodeRenderProfile(node.type ?? "");
        if (!profile?.previewKey) {
          if (currentLevel !== "full") immediate.set(node.id, "full");
          continue;
        }
        if (currentLevel === "full") continue;
        // 预览先行：当前仍是 shell 的可见节点先升到 preview，full 进入渐进队列
        if (currentLevel === "shell" && getNodeRenderLevel(node.id) !== "preview") {
          immediate.set(node.id, "preview");
        }
        const item = planPriorities.get(node.id);
        fullQueue.push(
          item && item.level === "full"
            ? item
            : {
                id: node.id,
                level: "full",
                cost: profile.fullWeight,
                distance: Number.MAX_SAFE_INTEGER,
              },
        );
      }
      // 若当前层级已是 preview（首帧 prime），不会进入 immediate，但 full 队列会继续升级
      if (immediate.size > 0) applyRenderLevels(immediate);
      // 计划中 preview 目标的节点若当前是 full（降级）已由 immediate 处理
      queue = fullQueue.sort((a, b) => a.distance - b.distance);
      if (queue.length > 0) schedulePump();
    };

    // 首帧布局测量完成后（width/height 可用）立即重算一次
    evaluate();
    const unsubRf = rf.subscribe(scheduleEvaluate);
    const unsubStore = useCanvasStore.subscribe(scheduleEvaluate);
    const unsubRuntime = useCanvasRuntimeStore.subscribe(scheduleEvaluate);
    if (typeof document !== "undefined") {
      document.addEventListener("focusin", scheduleEvaluate, true);
      document.addEventListener("focusout", scheduleEvaluate, true);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("resize", scheduleEvaluate);
      document.addEventListener("visibilitychange", scheduleEvaluate);
    }

    return () => {
      disposed = true;
      if (raf !== 0) cancelAnimationFrame(raf);
      if (pumpRaf !== 0) cancelAnimationFrame(pumpRaf);
      unsubRuntime();
      unsubRf();
      unsubStore();
      if (typeof document !== "undefined") {
        document.removeEventListener("focusin", scheduleEvaluate, true);
        document.removeEventListener("focusout", scheduleEvaluate, true);
        document.removeEventListener("visibilitychange", scheduleEvaluate);
      }
      if (typeof window !== "undefined") window.removeEventListener("resize", scheduleEvaluate);
      setRenderControllerActive(false);
    };
  }, [rf, resizeSession]);

  return projectedEdges;
}

