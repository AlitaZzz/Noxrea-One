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
import { getLiveViewport, useCanvasStore } from "@/features/canvas/stores/canvas-store";
import { NODE_UI_STATE_KEYS } from "@/features/canvas/stores/canvas-store";
import type { MediaGenFields } from "@/features/canvas/types";
import { isGenerating, NODE_TYPE } from "@/lib/constants";

import {
  computeRenderPlan,
  nextOverviewState,
  nodeLevelCost,
  type NodeRenderLevel,
  projectVisibleEdges,
  type RenderBudget,
  type RenderPlan,
  type ViewportLike,
} from "./render-model";
import {
  applyRenderLevels,
  getNodeRenderLevel,
  hasNodeRenderLevel,
  isRenderControllerActive,
  pruneRenderLevels,
  replaceRenderLevels,
  resetRenderStore,
  seedRenderLevels,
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

/**
 * 帧预算档位（2026-12-30 按 scripts/perf/canvas-render-benchmark.mjs 开发环境实测校准：
 * 权重单位约 1.5ms 主线程提交成本，sliceMs 取对应档位批量成本目标）。
 */
const RENDER_TIERS = [
  { sliceMs: 4, batchUnits: 2, budget: { previewBudget: 210, fullBudget: 280 } },
  { sliceMs: 6, batchUnits: 4, budget: { previewBudget: 280, fullBudget: 420 } },
  { sliceMs: 10, batchUnits: 6, budget: { previewBudget: 420, fullBudget: 720 } },
  { sliceMs: 14, batchUnits: 8, budget: { previewBudget: 560, fullBudget: 960 } },
] as const;

/** 低端设备 / 2 线程仅限制初始档位上限，之后完全由实测帧耗时决定。 */
function initialTierIndex(): number {
  if (typeof navigator === "undefined") return 2;
  const cores = navigator.hardwareConcurrency ?? 0;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 0;
  if ((cores > 0 && cores <= 2) || (memory > 0 && memory <= 2)) return 1;
  return 2;
}

function viewportOf(rf: ReactFlowStoreLike): ViewportLike {
  const transform = rf.getState().transform;
  return { x: transform[0], y: transform[1], zoom: transform[2] };
}

function viewportSizeOf(rf: ReactFlowStoreLike): { width: number; height: number } {
  const state = rf.getState();
  return { width: state.width ?? 0, height: state.height ?? 0 };
}

/**
 * 取当前视口与尺寸。首次渲染时 React Flow 的宽高要等挂载后的 ResizeObserver
 * 才写入 store；此时用画布实时视口 + 窗口尺寸做保守首帧计划（视口内 preview /
 * 视口外 shell），避免首帧把全部重型节点按 full 挂载。
 */
function resolveViewport(rf: ReactFlowStoreLike): {
  viewport: ViewportLike;
  size: { width: number; height: number };
} {
  const size = viewportSizeOf(rf);
  if (size.width > 0 && size.height > 0) {
    return { viewport: viewportOf(rf), size };
  }
  if (typeof window !== "undefined" && window.innerWidth > 0 && window.innerHeight > 0) {
    return {
      viewport: getLiveViewport(),
      size: { width: window.innerWidth, height: window.innerHeight },
    };
  }
  return { viewport: viewportOf(rf), size };
}

function forcedNodeIdsOf(): Set<string> {
  const state = useCanvasStore.getState();
  const runtime = useCanvasRuntimeStore.getState();
  const nodeIds = new Set(state.nodes.map((node) => node.id));
  const forced = new Set<string>();
  const addExisting = (id: string | null | undefined) => {
    if (id && nodeIds.has(id)) forced.add(id);
  };
  for (const node of state.nodes) {
    if (runtime.selectedNodeIds.has(node.id)) forced.add(node.id);
    if (runtime.uploadsByNodeId.has(node.id)) forced.add(node.id);
    const binding = (node.data as MediaGenFields | undefined)?.taskBinding;
    if (isGenerating(binding)) forced.add(node.id);
  }
  for (const id of runtime.forcedFullReasons.keys()) addExisting(id);
  for (const key of NODE_UI_STATE_KEYS) addExisting(state[key]);
  // Agent 提议-确认的幻影蒙层宿主
  for (const id of state.agentPreviewNodeIds) addExisting(id);
  // 焦点在节点内容内（输入框 / 编辑器）时强制完整内容
  if (typeof document !== "undefined") {
    const active = document.activeElement;
    const nodeElement = active instanceof Element ? active.closest(".react-flow__node[data-id]") : null;
    addExisting(nodeElement?.getAttribute("data-id"));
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
  const { viewport, size } = resolveViewport(rf);
  const forced = forcedNodeIdsOf();
  const overview = nextOverviewState(false, viewport.zoom);
  const tier = RENDER_TIERS[initialTierIndex()];
  const hidden = typeof document !== "undefined" && document.hidden;
  // 首帧只分配 preview 预算（fullBudget=0）：强制集 / 无 preview 类型 full，其余按
  // previewBudget 分配 preview，超出预算落 shell 进入后续升级队列；页面隐藏时预算为 0，
  // 只挂强制集，避免后台标签页发起媒体加载
  const plan = planWithForced(
    state.nodes,
    viewport,
    size,
    forced,
    new Map(),
    overview,
    hidden ? { previewBudget: 0, fullBudget: 0 } : { previewBudget: tier.budget.previewBudget, fullBudget: 0 },
  );
  const initial = new Map<string, NodeRenderLevel>();
  const viewportReady = size.width > 0 && size.height > 0;
  for (const node of state.nodes) {
    initial.set(node.id, viewportReady ? (plan.levels.get(node.id) ?? "shell") : "full");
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

interface RenderQueueItem {
  id: string;
  level: NodeRenderLevel;
  /** true = 降级（full→preview / full|preview→shell），排在所有升级项之后 */
  downgrade: boolean;
  cost: number;
  distance: number;
  insideViewport: boolean;
  prevRank: number;
}

function compareQueueItems(a: RenderQueueItem, b: RenderQueueItem): number {
  if (a.downgrade !== b.downgrade) return a.downgrade ? 1 : -1;
  if (a.downgrade) {
    // 降级低优先级：先释放更远的离屏内容；同级 shell 优先于 preview
    return (
      b.distance - a.distance ||
      (a.level === b.level ? 0 : a.level === "shell" ? -1 : 1) ||
      a.id.localeCompare(b.id)
    );
  }
  return (
    Number(a.level === "full") - Number(b.level === "full") ||
    Number(b.insideViewport) - Number(a.insideViewport) ||
    a.distance - b.distance ||
    a.prevRank - b.prevRank ||
    a.id.localeCompare(b.id)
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
    let evaluatePending = false;
    let disposed = false;
    let prevOverview = nextOverviewState(false, resolveViewport(rf).viewport.zoom);
    let tierIndex = initialTierIndex();
    let batchCap: number = RENDER_TIERS[tierIndex]!.batchUnits;
    let queue: RenderQueueItem[] = [];
    // 当前队列是否由手势期 evaluate 生成：手势期间只允许消费手势计划内的 preview 项，
    // 已排队的非手势（含保留区预热）队列不得在手势期继续挂载
    let queueIsGesturePlan = false;
    let batchCosts: number[] = [];
    let windowStartedAt = performance.now();
    let windowLastSampleAt = windowStartedAt;
    let goodWindows = 0;
    // 初始档位不设驻留门槛：首窗慢帧可立即降档；之后每次档位变化至少驻留 2s
    let lastTierChangeAt = performance.now() - 2000;

    /**
     * 单一帧调度器：每帧最多一个任务。待评估的视口 / 文档变化优先于挂载批次，
     * 避免先按旧队列挂载、同一帧再被新视口降级的无效挂载。
     */
    const scheduleFrame = () => {
      if (disposed || raf !== 0) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (evaluatePending) {
          evaluatePending = false;
          evaluate();
        } else {
          pump();
        }
      });
    };

    const scheduleEvaluate = () => {
      if (disposed) return;
      evaluatePending = true;
      scheduleFrame();
    };

    const schedulePump = () => {
      if (disposed || queue.length === 0) return;
      // 评估已排队时由 evaluate 在帧内重算队列并重新调度 pump
      scheduleFrame();
    };

    /**
     * 记录一批实际提交成本（apply 后的微任务读取，包含同步 React 渲染 / 挂载）：
     * 1) 超过档位 sliceMs 时批成本上限减半（不低于 1 个最轻节点），低于半目标逐步回升；
     * 2) 滚动窗口按 12ms / 33ms 统计并驱动档位升降（降档 2s 驻留，升档需连续两个良好窗口且队列清空）。
     */
    /**
     * 收口一个 governor 窗口。`at` 是该窗口样本时间（用于窗口统计）；
     * `now` 是实际收口时刻（用于 2s 驻留锚点）——空闲间隙后收口旧窗口时二者不同，
     * 驻留必须从真实改档时刻起算，否则同一批内可连续改档两次绕过驻留。
     */
    const closeGovernorWindow = (at: number, now: number) => {
      if (batchCosts.length === 0) return;
      const slowRatio = batchCosts.filter((d) => d > 33).length / batchCosts.length;
      const mediumRatio = batchCosts.filter((d) => d > 12).length / batchCosts.length;
      if (
        (slowRatio > 0.1 || mediumRatio > 0.3) &&
        tierIndex > 0 &&
        now - lastTierChangeAt >= 2000
      ) {
        tierIndex -= 1;
        batchCap = RENDER_TIERS[tierIndex]!.batchUnits;
        lastTierChangeAt = now;
        goodWindows = 0;
        // 档位预算变小后立即重算分配（超出新预算的节点按规则 2.4 降级）
        scheduleEvaluate();
      } else if (slowRatio <= 0.05 && mediumRatio <= 0.15) {
        goodWindows += 1;
        if (
          goodWindows >= 2 &&
          queue.length === 0 &&
          tierIndex < RENDER_TIERS.length - 1 &&
          now - lastTierChangeAt >= 2000
        ) {
          tierIndex += 1;
          batchCap = RENDER_TIERS[tierIndex]!.batchUnits;
          lastTierChangeAt = now;
          goodWindows = 0;
          scheduleEvaluate();
        }
      } else {
        goodWindows = 0;
      }
      batchCosts = [];
      windowStartedAt = at;
    };

    const recordBatch = (costMs: number) => {
      const tier = RENDER_TIERS[tierIndex]!;
      if (costMs > tier.sliceMs) {
        batchCap = Math.max(1, batchCap / 2);
      } else if (costMs < tier.sliceMs / 2) {
        batchCap = Math.min(tier.batchUnits, batchCap + 0.5);
      }
      const at = performance.now();
      // 距上一个样本超过窗口时长（手势阻塞 / 页面隐藏等无批次间隙）：先按旧样本收口旧窗口，
      // 避免陈旧样本与新突发批次混进同一窗口。旧窗口收口后新样本留在新窗口里等下一次
      // 收口，同一批最多收口/改档一次。
      let closedStaleWindow = false;
      if (batchCosts.length > 0 && at - windowLastSampleAt >= 2000) {
        closeGovernorWindow(windowLastSampleAt, at);
        closedStaleWindow = true;
        // 超过窗口时长的空闲间隙打断连续性：旧窗口的良好计数不再与间隙后的新窗口拼接升档
        goodWindows = 0;
      }
      // 窗口时间从首个样本起算，不能把空闲时长计入下一次突发窗口
      if (batchCosts.length === 0) windowStartedAt = at;
      batchCosts.push(costMs);
      windowLastSampleAt = at;
      if (batchCosts.length > 30) batchCosts.shift();
      const windowElapsed = at - windowStartedAt;
      if (batchCosts.length >= 30 || windowElapsed >= 2000) {
        closeGovernorWindow(at, at);
      } else if (!closedStaleWindow && queue.length === 0) {
        // 当前队列已排空：及时收敛窗口，避免升档永远等不到下一次批次
        closeGovernorWindow(at, at);
      }
    };

    const pump = () => {
      if (disposed) return;
      if (typeof document !== "undefined" && document.hidden) return;
      const state = useCanvasStore.getState();
      const gesture = isGestureActive(resizeSession);
      const tier = RENDER_TIERS[tierIndex]!;
      const cap = Math.min(tier.batchUnits, batchCap);
      let spent = 0;
      const changes = new Map<string, NodeRenderLevel>();
      const deferred: RenderQueueItem[] = [];
      const nodeById = new Map(state.nodes.map((item) => [item.id, item] as const));
      while (queue.length > 0) {
        const next = queue[0]!;
        // 手势期间只放行 preview 升级项（仍受批预算约束），full 升级 / 降级留给手势结束后处理。
        if (gesture && (!queueIsGesturePlan || next.downgrade || next.level !== "preview")) break;
        // 同一节点每批只提升一级：preview 项与 full 项相邻时，full 必须等 preview
        // 真正提交后的下一批再挂载，不能在同批 changes 中覆盖 preview 直接跳 full。
        // 延后该项而不是截断整批，其余节点仍可使用本批剩余预算。
        if (changes.has(next.id)) {
          deferred.push(queue.shift()!);
          continue;
        }
        if (spent > 0 && spent + next.cost > cap) break;
        queue.shift();
        const node = nodeById.get(next.id);
        if (!node) continue;
        const profile = getNodeRenderProfile(node.type ?? "");
        if (!next.downgrade && (isAlwaysFull(node.type ?? "") || !profile)) continue;
        const currentLevel = getNodeRenderLevel(next.id);
        if (currentLevel === next.level) continue;
        if (next.downgrade) {
          // 只降不升：当前已是 shell 或比目标更低则跳过
          if (currentLevel === "shell") continue;
          if (next.level === "preview" && currentLevel !== "full") continue;
        } else if (currentLevel === "full") {
          // full 已挂载不重复升级；降级只走 downgrade 项
          continue;
        }
        changes.set(next.id, next.level);
        spent += next.cost;
      }
      if (deferred.length > 0) queue = [...deferred, ...queue];
      if (changes.size > 0) {
        const startedAt = performance.now();
        applyRenderLevels(changes);
        // React 外部 store 同步渲染在本微任务队列内完成；排在其后读取实际提交成本
        queueMicrotask(() => {
          if (disposed) return;
          recordBatch(Math.max(0, performance.now() - startedAt));
        });
      }
      if (
        queue.length > 0 &&
        (!gesture || (queueIsGesturePlan && !queue[0]?.downgrade && queue[0]?.level === "preview"))
      ) {
        schedulePump();
      }
    };

    const evaluate = () => {
      if (disposed) return;
      const state = useCanvasStore.getState();
      const { viewport, size } = resolveViewport(rf);
      const forced = forcedNodeIdsOf();
      projectCurrentEdges(state.nodes, state.edges, viewport, size, forced);

      // 页面隐藏：暂停非强制批次（强制集变化仍同步；可见后 visibilitychange 触发重建）
      if (typeof document !== "undefined" && document.hidden) {
        applyForcedOnly(forced);
        queue = [];
        queueIsGesturePlan = false;
        return;
      }

      if (size.width <= 0 || size.height <= 0) {
        const all = new Map<string, NodeRenderLevel>();
        for (const node of state.nodes) all.set(node.id, "full");
        replaceRenderLevels(all);
        queue = [];
        queueIsGesturePlan = false;
        return;
      }

      prevOverview = nextOverviewState(prevOverview, viewport.zoom);
      const tier = RENDER_TIERS[tierIndex]!;
      if (isGestureActive(resizeSession)) {
        applyForcedOnly(forced);
        // 手势期只允许进入升级区的 shell 节点在 preview 预算内先挂载 preview，
        // 不做 full 升级，也不预热保留区；预算复用 overview 计划（fullBudget=0），
        // 仍走同一 rAF 队列与批预算（由 pump 的 gesture 分支逐帧放行 preview）。
        const current = new Map<string, NodeRenderLevel>();
        for (const node of state.nodes) {
          current.set(node.id, getNodeRenderLevel(node.id));
        }
        const plan = computeRenderPlan({
          nodes: state.nodes,
          viewport,
          viewportWidth: size.width,
          viewportHeight: size.height,
          forcedIds: forced,
          prevLevels: current,
          overview: true,
          allowRetainPreview: false,
          gesturePreviewOnly: true,
          budget: { previewBudget: tier.budget.previewBudget, fullBudget: 0 },
        });
        const previewQueue: RenderQueueItem[] = [];
        for (const node of state.nodes) {
          if (forced.has(node.id)) continue;
          if (getNodeRenderLevel(node.id) !== "shell") continue;
          if (plan.levels.get(node.id) !== "preview") continue;
          const profile = getNodeRenderProfile(node.type ?? "");
          const meta = plan.meta.get(node.id);
          previewQueue.push({
            id: node.id,
            level: "preview",
            downgrade: false,
            cost: profile?.previewWeight ?? 1,
            distance: meta?.distance ?? Number.MAX_SAFE_INTEGER,
            insideViewport: meta?.insideViewport ?? false,
            prevRank: meta?.prevRank ?? 2,
          });
        }
        queue = previewQueue.sort(compareQueueItems);
        queueIsGesturePlan = true;
        if (queue.length > 0) schedulePump();
        return;
      }

      const nodeIds = new Set(state.nodes.map((node) => node.id));
      pruneRenderLevels(nodeIds);
      const current = new Map<string, NodeRenderLevel>();
      for (const node of state.nodes) {
        current.set(node.id, getNodeRenderLevel(node.id));
      }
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
      const upgradeQueue: RenderQueueItem[] = [];
      const downgradeQueue: RenderQueueItem[] = [];
      for (const node of state.nodes) {
        const target = plan.levels.get(node.id) ?? "shell";
        const currentLevel = getNodeRenderLevel(node.id);
        const meta = plan.meta.get(node.id);
        const distance = meta?.distance ?? Number.MAX_SAFE_INTEGER;
        const insideViewport = meta?.insideViewport ?? false;
        const prevRank = meta?.prevRank ?? 2;
        const type = node.type ?? "";
        if (forced.has(node.id)) {
          if (currentLevel !== "full") immediate.set(node.id, "full");
          continue;
        }
        if (target === "shell") {
          if (currentLevel !== "shell") {
            downgradeQueue.push({
              id: node.id,
              level: "shell",
              downgrade: true,
              cost: nodeLevelCost(type, currentLevel === "full" ? "full" : "preview"),
              distance,
              insideViewport,
              prevRank,
            });
          }
          continue;
        }
        if (target === "preview") {
          if (currentLevel === "full") {
            downgradeQueue.push({
              id: node.id,
              level: "preview",
              downgrade: true,
              cost: nodeLevelCost(type, "full"),
              distance,
              insideViewport,
              prevRank,
            });
          } else if (currentLevel === "shell") {
            const profile = getNodeRenderProfile(type);
            upgradeQueue.push({
              id: node.id,
              level: "preview",
              downgrade: false,
              cost: profile?.previewWeight ?? 1,
              distance,
              insideViewport,
              prevRank,
            });
          }
          continue;
        }
        // target === "full" 且非强制
        if (isAlwaysFull(type)) {
          if (currentLevel !== "full") immediate.set(node.id, "full");
          continue;
        }
        const profile = getNodeRenderProfile(type);
        if (!profile?.previewKey) {
          if (currentLevel !== "full") immediate.set(node.id, "full");
          continue;
        }
        if (currentLevel === "full") continue;
        // 预览先行：shell 节点先入队 preview，再按优先级升级 full；已 preview 直接入队 full
        if (currentLevel === "shell") {
          upgradeQueue.push({
            id: node.id,
            level: "preview",
            downgrade: false,
            cost: profile.previewWeight,
            distance,
            insideViewport,
            prevRank,
          });
        }
        upgradeQueue.push({
          id: node.id,
          level: "full",
          downgrade: false,
          cost: profile.fullWeight,
          distance,
          insideViewport,
          prevRank,
        });
      }
      if (immediate.size > 0) applyRenderLevels(immediate);
      queue = [
        ...upgradeQueue.sort(compareQueueItems),
        ...downgradeQueue.sort(compareQueueItems),
      ];
      queueIsGesturePlan = false;
      if (queue.length > 0) schedulePump();
    };

    // 视口外渲染器只负责包装层交互：视频 hover / 最近交互目标在 wrapper 级跟踪，
    // 保证 preview/shell 节点也能因悬停或刚点击升级 full（不依赖节点组件自身挂载）。
    let hoverNodeId: string | null = null;
    let recentNodeId: string | null = null;
    let recentTimer: ReturnType<typeof setTimeout> | null = null;
    let nodeTypesSource = useCanvasStore.getState().nodes;
    let nodeTypeById = new Map<string, string | undefined>();
    const syncNodeTypes = (nodes = useCanvasStore.getState().nodes) => {
      if (nodes === nodeTypesSource) return;
      nodeTypesSource = nodes;
      const next = new Map<string, string | undefined>();
      for (const node of nodes) next.set(node.id, node.type);
      nodeTypeById = next;
    };
    for (const node of nodeTypesSource) nodeTypeById.set(node.id, node.type);
    const setHoverNode = (nextId: string | null) => {
      const runtime = useCanvasRuntimeStore.getState();
      if (hoverNodeId === nextId) {
        if (nextId === null) return;
        // 节点删除会由运行态清理释放 reason，但本地 hover 镜像仍指向同 id：
        // 节点恢复后再次移动到它时必须重新登记，不能因 id 相等直接 return
        if (runtime.forcedFullReasons.get(nextId)?.has("video-hover")) return;
        runtime.setForcedFullReason(nextId, "video-hover", true);
        return;
      }
      if (hoverNodeId) runtime.setForcedFullReason(hoverNodeId, "video-hover", false);
      hoverNodeId = nextId;
      if (nextId) runtime.setForcedFullReason(nextId, "video-hover", true);
    };
    const nodeIdFromEvent = (event: Event): string | null => {
      // click 在 React 完成选中后会同步触发 preview/shell → full 内容切换，
      // 旧 target 可能已从 DOM 脱离；composedPath 保留派发时的原始路径，
      // 仍能定位到 React Flow 节点 wrapper。
      for (const entry of event.composedPath()) {
        if (entry instanceof Element && entry.matches(".react-flow__node[data-id]")) {
          return entry.getAttribute("data-id");
        }
      }
      return null;
    };
    const handlePointerMove = (event: PointerEvent) => {
      const nodeId = nodeIdFromEvent(event);
      if (!nodeId) {
        setHoverNode(null);
        return;
      }
      const nodeType = nodeTypeById.get(nodeId);
      setHoverNode(nodeType === NODE_TYPE.VIDEO ? nodeId : null);
    };
    const handlePointerOut = (event: PointerEvent) => {
      // 指针移出窗口（无 relatedTarget）时清除悬停强制，避免 reason 残留到下次移动
      if (event.relatedTarget === null) setHoverNode(null);
    };
    const clearHoverOnBlur = () => setHoverNode(null);
    // 最近交互目标只能在 click 完成后登记。若在 pointerdown 就强制 full，
    // preview/shell 节点会在 pointerdown → click 之间替换内容 DOM，浏览器
    // 因 mousedown / mouseup 目标不一致而不再派发 click，节点点击无法选中。
    const handleRecentInteraction = (event: MouseEvent) => {
      const nodeId = nodeIdFromEvent(event);
      if (!nodeId) return;
      const runtime = useCanvasRuntimeStore.getState();
      if (recentNodeId && recentNodeId !== nodeId) {
        runtime.setForcedFullReason(recentNodeId, "recent-interaction", false);
      }
      if (recentTimer) clearTimeout(recentTimer);
      recentNodeId = nodeId;
      runtime.setForcedFullReason(nodeId, "recent-interaction", true);
      recentTimer = setTimeout(() => {
        recentTimer = null;
        if (recentNodeId === nodeId) {
          useCanvasRuntimeStore.getState().setForcedFullReason(nodeId, "recent-interaction", false);
          recentNodeId = null;
        }
      }, 600);
    };
    if (typeof document !== "undefined") {
      document.addEventListener("pointermove", handlePointerMove, true);
      document.addEventListener("pointerout", handlePointerOut, true);
      // 冒泡阶段注册：确保 React 的节点 click 选中处理已先执行。
      document.addEventListener("click", handleRecentInteraction);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("blur", clearHoverOnBlur);
    }

    /**
     * 新节点同步种子：在文档变化回调里先按当前视口 / 手势 / 预算把新节点写入初始层级，
     * 让 React 首次挂载就按计划渲染（视口内预算内 full、超预算 preview、离屏 shell），
     * 避免批量 / 离屏新节点先全量挂载 full 再在下一帧降级。
     */
    const seedNewNodes = (nodes: ReturnType<typeof useCanvasStore.getState>["nodes"]) => {
      const { viewport, size } = resolveViewport(rf);
      const forced = forcedNodeIdsOf();
      const current = new Map<string, NodeRenderLevel>();
      for (const node of nodes) {
        if (hasNodeRenderLevel(node.id)) current.set(node.id, getNodeRenderLevel(node.id));
      }
      let plan: RenderPlan;
      if (size.width <= 0 || size.height <= 0) {
        const levels = new Map<string, NodeRenderLevel>();
        for (const node of nodes) levels.set(node.id, "full");
        plan = { levels, meta: new Map() };
      } else if (typeof document !== "undefined" && document.hidden) {
        plan = computeRenderPlan({
          nodes,
          viewport,
          viewportWidth: size.width,
          viewportHeight: size.height,
          forcedIds: forced,
          prevLevels: current,
          overview: true,
          allowRetainPreview: false,
          budget: { previewBudget: 0, fullBudget: 0 },
        });
      } else if (isGestureActive(resizeSession)) {
        // 手势期新节点只同步强制 / 无 preview 类型为 full；其余先落 shell，
        // 由手势 evaluate 的 preview 队列按批预算逐帧挂载，不能同步绕过队列
        const seeds = new Map<string, NodeRenderLevel>();
        for (const node of nodes) {
          if (hasNodeRenderLevel(node.id)) continue;
          const profile = getNodeRenderProfile(node.type ?? "");
          const supportsShell = profile?.supportsShell ?? true;
          seeds.set(
            node.id,
            forced.has(node.id) || isAlwaysFull(node.type ?? "") || !supportsShell ? "full" : "shell",
          );
        }
        if (seeds.size > 0) seedRenderLevels(seeds);
        return;
      } else {
        const overview = nextOverviewState(prevOverview, viewport.zoom);
        plan = planWithForced(
          nodes,
          viewport,
          size,
          forced,
          current,
          overview,
          RENDER_TIERS[tierIndex]!.budget,
        );
      }
      const seeds = new Map<string, NodeRenderLevel>();
      for (const node of nodes) {
        if (hasNodeRenderLevel(node.id)) continue;
        seeds.set(node.id, plan.levels.get(node.id) ?? "shell");
      }
      if (seeds.size > 0) seedRenderLevels(seeds);
    };

    /** 强制集同步挂载：订阅回调里立即落 full，不等下一帧（隐藏页面 rAF 不跑也生效） */
    const syncForcedNow = () => {
      applyForcedOnly(forcedNodeIdsOf());
    };

    // 首帧布局测量完成后（width/height 可用）立即重算一次
    evaluate();
    const unsubRf = rf.subscribe(scheduleEvaluate);
    const unsubStore = useCanvasStore.subscribe((state, previous) => {
      syncNodeTypes(state.nodes);
      if (state.nodes !== previous.nodes) {
        pruneRenderLevels(new Set(state.nodes.map((node) => node.id)));
        if (state.nodes.some((node) => !hasNodeRenderLevel(node.id))) seedNewNodes(state.nodes);
      }
      // 删除后撤销恢复同一视频节点：指针未移动也要重新登记 video-hover，
      // 否则 hover 强制只存在于本地镜像，节点停在 preview / shell
      if (hoverNodeId && nodeTypeById.get(hoverNodeId) === NODE_TYPE.VIDEO) {
        const runtime = useCanvasRuntimeStore.getState();
        if (!runtime.forcedFullReasons.get(hoverNodeId)?.has("video-hover")) {
          runtime.setForcedFullReason(hoverNodeId, "video-hover", true);
        }
      }
      syncForcedNow();
      scheduleEvaluate();
    });
    const unsubRuntime = useCanvasRuntimeStore.subscribe((state, previous) => {
      if (
        state.selectedNodeIds !== previous.selectedNodeIds ||
        state.uploadsByNodeId !== previous.uploadsByNodeId ||
        state.forcedFullReasons !== previous.forcedFullReasons
      ) {
        syncForcedNow();
      }
      scheduleEvaluate();
    });
    const handleFocusChange = () => {
      syncForcedNow();
      scheduleEvaluate();
    };
    if (typeof document !== "undefined") {
      document.addEventListener("focusin", handleFocusChange, true);
      document.addEventListener("focusout", handleFocusChange, true);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("resize", scheduleEvaluate);
      document.addEventListener("visibilitychange", scheduleEvaluate);
    }

    return () => {
      disposed = true;
      if (raf !== 0) cancelAnimationFrame(raf);
      unsubRuntime();
      unsubRf();
      unsubStore();
      if (typeof document !== "undefined") {
        document.removeEventListener("focusin", handleFocusChange, true);
        document.removeEventListener("focusout", handleFocusChange, true);
        document.removeEventListener("visibilitychange", scheduleEvaluate);
      }
      if (typeof window !== "undefined") window.removeEventListener("resize", scheduleEvaluate);
      if (typeof document !== "undefined") {
        document.removeEventListener("pointermove", handlePointerMove, true);
        document.removeEventListener("pointerout", handlePointerOut, true);
        document.removeEventListener("click", handleRecentInteraction);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("blur", clearHoverOnBlur);
      }
      if (recentTimer) clearTimeout(recentTimer);
      const runtime = useCanvasRuntimeStore.getState();
      if (hoverNodeId) runtime.setForcedFullReason(hoverNodeId, "video-hover", false);
      if (recentNodeId) runtime.setForcedFullReason(recentNodeId, "recent-interaction", false);
      resetRenderStore();
    };
  }, [rf, resizeSession]);

  return projectedEdges;
}

