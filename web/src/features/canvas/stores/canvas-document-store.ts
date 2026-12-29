/**
 * 画布文档 store（叶子模块）。
 *
 * 持有节点 / 连线 / 视口等文档状态与各类浮层开关，提供节点增删改与快照能力。
 * 写入完成后只发出有界保存意图，不导入保存器、不决定保存时机；React 适配与
 * `flushAndWait` 位于 canvas-store。视口高频变更走模块级变量以避免重渲染循环。
 */
import type { Edge } from "@xyflow/react";
import { createStore } from "zustand/vanilla";

import { emitCanvasSaveIntent } from "@/features/canvas/persistence/save-intent";
import { pruneEdgesToCapability } from "@/features/canvas/shared/connection-rules";
import { buildNodeIndex, nodeAbsolutePosition } from "@/features/canvas/shared/group-bounds";
import {
  isGroupNode,
  memberParentId,
  orderGroupsBeforeMembers,
  pruneEmptyGroups,
} from "@/features/canvas/shared/group-membership";
import { assertUniqueNodeIds } from "@/features/canvas/shared/node-identity";
import { useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";
import { useHistoryStore } from "@/features/canvas/stores/history-store";
import type { AnyEdge, AnyNode, CanvasSaveSnapshot } from "@/features/canvas/types";
import { useUploadProgressStore } from "@/features/canvas/upload/upload-progress-store";
import { DEFAULT_SNAP_ENABLED, DEFAULT_SNAP_GRID_SIZE, DEFAULT_VIEWPORT } from "@/lib/constants";
import type { ViewportState } from "@/lib/types/canvas";
import { nodeRectOf } from "@/lib/utils/image-utils";

import {
  beginHistorySessionBatch,
  beginSyncHistoryBatch,
  endHistorySessionBatch,
  endSyncHistoryBatch,
  type HistorySessionOwner,
  recordDocumentTransition,
  resetHistoryRecorder,
  setHistoryDocumentSource,
} from "./history-recorder";

/**
 * 同步批量守卫：同一原子操作内多步写入只占一条历史。
 * try/finally 保证 fn 抛错也配对退出，批量深度不会泄漏。
 */
export function withHistoryBatch<T>(fn: () => T): T {
  beginSyncHistoryBatch();
  try {
    return fn();
  } finally {
    endSyncHistoryBatch();
  }
}

/** 会话级历史合并守卫：同一编辑器会话内跨多次用户操作的写回合并为一条。 */
export type { HistorySessionOwner };

export function beginSessionHistoryBatch(scope: string): HistorySessionOwner {
  return beginHistorySessionBatch(scope);
}

export function endSessionHistoryBatch(owner: HistorySessionOwner, scope: string): void {
  endHistorySessionBatch(owner, scope);
}

/** 时间线编辑器会话内所有合法写回共用此 scope，一次撤销回到打开前状态。 */
export const TIMELINE_SYNC_HISTORY_SCOPE = "timeline-editor-sync";

/**
 * 模块级 viewport 跟踪变量。
 * onViewportChange 高频触发时只更新此变量（不触发 Zustand set），
 * 避免 useSyncExternalStore 同步重渲染 -> React Flow 再次 emit onViewportChange 的无限循环。
 * 保存/快照/undo 时从此变量读取最新值。
 */
let _liveViewport: ViewportState = DEFAULT_VIEWPORT;

/**
 * 内容所有者：当前画布内容所属的项目 ID，未加载为 null。
 * 保存一律以此寻址，与 UI 激活态（activeProjectId）解耦，
 * 项目切换窗口期内编辑仍能正确存回原项目。
 */
let _canvasProjectId: string | null = null;

/** 当前画布内容所属项目 ID（未加载为 null） */
export function getCanvasProjectId(): string | null {
  return _canvasProjectId;
}

/** 当前画布的 agent 模型选择（未选择为 undefined） */
export function getCanvasAgentModel(): string | undefined {
  return canvasDocumentStore.getState().agentModel ?? undefined;
}

/**
 * Mark canvas as modified — 发出有界保存意图，由 SaveManager 负责 trailing save。
 */
export function markDirty() {
  emitCanvasSaveIntent({ kind: "debounced" });
}

/** 立即保存（离散操作，100ms 合并） */
export function markDirtyImmediate() {
  emitCanvasSaveIntent({ kind: "immediate" });
}

export function markDirtyUndo() {
  emitCanvasSaveIntent({ kind: "undo" });
}

/**
 * 高频 viewport 变更入口（onViewportChange 调用）。
 * 只更新模块级变量 + markDirty，不触发 Zustand set()，避免渲染循环。
 * 与当前值相同的同步（React Flow 挂载/程序化 setRfViewport 后的回声）不标脏——
 * 否则零编辑进画布也会被标脏，造成「刚进画布就触发保存」的误报。
 */
export function syncLiveViewport(vp: ViewportState): boolean {
  const prev = _liveViewport;
  _liveViewport = vp;
  if (prev.x === vp.x && prev.y === vp.y && prev.zoom === vp.zoom) return false;
  emitCanvasSaveIntent({ kind: "debounced" });
  return true;
}

/** 读取最新 viewport（供 save / snapshot / getViewportCenter 使用） */
export function getLiveViewport(): ViewportState {
  return _liveViewport;
}

/** 压栈选项：skipHistory 跳过；forceHistory 离散操作绕过节流必定压栈 */
export interface HistoryPushOptions {
  skipHistory?: boolean;
  forceHistory?: boolean;
  /** 批量合并归属；只有同 scope 的首次压栈生效。 */
  historyScope?: string;
}

/** 节点写入的保存意图；默认 debounced（连续编辑），离散提交显式传 immediate */
export type NodeSaveIntent = "debounced" | "immediate";

interface NodeWriteOptions extends HistoryPushOptions {
  /**
   * 写入后的保存意图。默认 debounced（2s trailing，连续编辑）；
   * 失焦 / 提交 / 离散操作等停止交互写回传 immediate（100ms），
   * 由写入与意图同一次提交，避免调用方先写 debounced 再补发 immediate。
   */
  saveIntent?: NodeSaveIntent;
}

interface NodeVisualPatch extends NodeWriteOptions {
  data?: Record<string, unknown>;
  style?: Record<string, unknown>;
  position?: { x: number; y: number };
}

export interface CanvasState {
  /**
   * 最近一次从服务端快照 / 本地记录恢复出的视口（仅用于挂载与恢复同步）。
   * 用户平移缩放只更新模块级 live viewport，不写回此字段，避免逐帧渲染。
   */
  viewport: ViewportState;

  // Nodes and edges (controlled mode)
  nodes: AnyNode[];
  edges: Edge[];
  setNodes: (nodes: AnyNode[], options?: HistoryPushOptions) => void;
  /** 读取当前最新节点列表。异步回调中应通过它取数，避免持有过期快照 */
  getNodes: () => AnyNode[];
  setEdges: (edges: Edge[], options?: HistoryPushOptions) => void;
  addNodes: (nodes: AnyNode[], options?: HistoryPushOptions) => void;
  /** 追加连线并保留现有连线；由 store 在写入时读取最新 edges，调用方无需持有快照 */
  addEdges: (edges: Edge[], options?: HistoryPushOptions) => void;
  updateNodeData: (nodeId: string, data: Record<string, unknown>, style?: Record<string, unknown>, options?: NodeWriteOptions) => void;
  /**
   * 节点视觉态单写通道（position/style/data 一次性合并写入）。position 存在时
   * 单次 setNodes 合并（分两次 set 触发两轮全画布重渲染，缩放逐帧操作下掉帧），
   * 否则走 updateNodeData（含历史压栈与保存意图语义）。
   */
  updateNodeVisual: (nodeId: string, patch: NodeVisualPatch) => void;
  removeNodes: (nodeIds: string[], options?: HistoryPushOptions) => void;
  removeEdges: (edgeIds: string[], options?: HistoryPushOptions) => void;

  // Minimap visibility
  minimapVisible: boolean;
  toggleMinimap: () => void;

  // Modal open (blocks canvas keyboard shortcuts)
  modalOpen: boolean;
  setModalOpen: (v: boolean) => void;

  // Annotation mode (hides node toolbar for the annotating node)
  annotatingNodeId: string | null;
  setAnnotatingNodeId: (id: string | null) => void;
  croppingNodeId: string | null;
  setCroppingNodeId: (id: string | null) => void;
  // Text node rich-text editing mode (hides node toolbar while editing)
  editingTextNodeId: string | null;
  setEditingTextNodeId: (id: string | null) => void;
  // 帧序列选帧模式（hides node toolbar for the capturing node，并让生成面板让位）
  frameCaptureNodeId: string | null;
  setFrameCaptureNodeId: (id: string | null) => void;
  // 片段截取模式（与选帧互斥：同一节点同一时刻只允许一个编辑条浮层）
  clipCaptureNodeId: string | null;
  setClipCaptureNodeId: (id: string | null) => void;
  // 音频片段截取模式（与选帧/片段截取互斥：同一节点同一时刻只允许一个编辑条浮层）
  audioClipNodeId: string | null;
  setAudioClipNodeId: (id: string | null) => void;
  // 图片节点多图展开态（hides node toolbar；展开网格自带下载/设主图/收起入口）
  multiExpandedNodeId: string | null;
  setMultiExpandedNodeId: (id: string | null) => void;
  // 图片打光模式（hides node toolbar；面板经 RfNodeToolbar 悬浮于节点下方）
  lightingNodeId: string | null;
  setLightingNodeId: (id: string | null) => void;
  // 多视角编辑模式（hides node toolbar；面板经 RfNodeToolbar 悬浮于节点下方，形态同打光面板）
  angleEditorNodeId: string | null;
  setAngleEditorNodeId: (id: string | null) => void;
  // 全景查看模式（hides node toolbar；与其余编辑态互斥，点空白/他节点即退出；
  // 查看态不属于节点内容——不落库、不进撤销历史，刷新后不自动恢复）
  panoramaNodeId: string | null;
  setPanoramaNodeId: (id: string | null) => void;
  // 时间线全屏编辑器宿主（与其余编辑态互斥；打开期间画布快捷键让权）
  timelineNodeId: string | null;
  /** 时间线编辑器当前草稿是否已同步到节点；仅编辑器会话内有效。 */
  timelineSyncState: { status: "unknown" | "synced" | "unsynced"; nodeId: string | null };
  setTimelineSyncState: (state: CanvasState["timelineSyncState"]) => void;
  setTimelineNodeId: (id: string | null) => void;

  /** 关闭不属于 nodeId 的编辑态（nodeId 传 null 即全部关闭） */
  closeForeignNodeEditors: (nodeId: string | null) => void;

  // Agent model (persisted to canvasData, project-level)
  agentModel: string | null;
  setAgentModel: (model: string) => void;

  // Agent 提议-确认的幻影预览：待确认操作的目标节点 id（红蒙层；不入持久化）
  agentPreviewNodeIds: string[];
  setAgentPreview: (ids: string[]) => void;
  clearAgentPreview: () => void;

  // 拖入组高亮：节点拖拽中「松手将加入的组」id（组边框高亮的宿主），
  // 瞬态交互反馈，不落库、不进撤销历史，拖拽结束即清空
  dragOverGroupId: string | null;
  setDragOverGroup: (id: string | null) => void;

  // 画布交互状态机（瞬态）：不落库、不进撤销历史，事件派发见 dispatchInteraction
  interaction: CanvasInteraction;
  dispatchInteraction: (action: InteractionAction) => void;

  // 吸附总开关（对齐 + 网格）
  snapEnabled: boolean;
  toggleSnapEnabled: () => void;
  snapGridSize: number;

  // Persistence
  /**
   * restoreFromProject 的应用次数：作为视口同步信号。
   * React Flow 的内部视口只在挂载与 activeProjectId 变化时同步，
   * 同项目的内容恢复不换项目 ID，靠订阅此计数把恢复出的视口应用到 React Flow。
   */
  viewportSyncCount: number;
  restoreFromProject: (projectId: string, data: CanvasDocumentPayload) => void;
}

/**
 * 节点级 UI 态字段名（值为节点 id 或 null）：
 * - 目标节点被删除时需在 removeNodes 中同步清空——
 *   残留 id 本身无害（uid 会话内永不复用），但撤销会以同一 id 复活节点，
 *   不清空就会带着对应模式（展开/标注/裁剪/文本编辑/选帧）回来。
 * - 全部编辑态全局互斥（同一时刻只允许一个编辑浮层），由 applyNodeUiState
 *   统一收口，调用方不再各自手工罗列关闭清单。
 */
export const NODE_UI_STATE_KEYS = [
  "multiExpandedNodeId",
  "annotatingNodeId",
  "croppingNodeId",
  "editingTextNodeId",
  "frameCaptureNodeId",
  "clipCaptureNodeId",
  "lightingNodeId",
  "audioClipNodeId",
  "angleEditorNodeId",
  "panoramaNodeId",
  "timelineNodeId",
] as const;

type NodeUiStateKey = (typeof NODE_UI_STATE_KEYS)[number];

/**
 * 删除节点时同步清空的编辑态。
 *
 * 时间线编辑器是唯一例外：`TimelineEditorHost` 需要在节点消失后观察到
 * 「节点已被删除」，按规则 7.7 提示并丢弃草稿；若 removeNodes 在同一批
 * 原子更新里清空 `timelineNodeId`，宿主会直接卸载，提示路径永远不会执行。
 * 其余编辑浮层没有删除提示语义，仍随节点删除同步清空。
 */
const NODE_UI_STATE_KEYS_CLEARED_ON_REMOVE = NODE_UI_STATE_KEYS.filter(
  (key) => key !== "timelineNodeId",
);

/**
 * 媒体编辑面板宿主键（NODE_UI_STATE_KEYS 子集）。
 * 文本编辑与多选展开不参与画布键盘让权：文本编辑态 Ctrl+Z 必须路由到画布级撤销，
 * 多选展开不是编辑浮层。画布让权与右键菜单 disabled 派生共用此清单。
 */
export const MEDIA_EDITOR_NODE_ID_KEYS = NODE_UI_STATE_KEYS.filter(
  (key) => key !== "editingTextNodeId" && key !== "multiExpandedNodeId",
);

// ── 画布交互状态机（瞬态；真相源在 store，节点组件可按需读取）──
// 把「画布当前处于哪种交互」建模为一组互斥状态：状态互斥、不存在未定义组合，
// 与交互相关的 UI 可见性（handle、节点工具栏、生成面板、光标）全部从状态派生。
// 状态放在 store（而非组件内 reducer）：节点组件（如 VideoNode 在连线 / 拖动
// 期间抑制 hover 预览）与 CanvasSurface 共用同一状态，无需再逐层传递。

/** 非瞬时交互状态：空闲/点击选中、框选手势、框选已提交。拖动中会记住进入前的状态 */
type StableInteractionMode = "idle" | "box-selecting" | "box-selected";

/** 画布交互状态（互斥） */
export type CanvasInteraction =
  /** 空闲或点击选中：正常显示选中态 UI（工具栏 / 生成面板 / 选中 handle） */
  | { mode: "idle" }
  /** 框选手势进行中：只做高亮，不显示选中态 UI */
  | { mode: "box-selecting" }
  /**
   * 框选已提交：手势结束、选区已写入。节点工具栏（per-node / 聚合）在此态显示，
   * 满足 spec 7.2「松手后出现」；生成面板等重装饰仍按框选语义让位，避免松手瞬间弹出。
   */
  | { mode: "box-selected" }
  /** 拖动节点中：隐藏 handle / 工具栏 / 生成面板，避免跟随节点飘动；prev 用于松手后恢复 */
  | { mode: "dragging-nodes"; prev: StableInteractionMode }
  /** 拖拽连线中：画布保持十字准星光标 */
  | { mode: "connecting" };

export type InteractionAction =
  | { type: "selection-start" }
  | { type: "selection-commit" }
  | { type: "click" }
  | { type: "node-drag-start" }
  | { type: "node-drag-stop" }
  | { type: "connect-start" }
  | { type: "connect-end" };

function interactionReducer(state: CanvasInteraction, action: InteractionAction): CanvasInteraction {
  switch (action.type) {
    case "selection-start":
      return state.mode === "box-selecting" ? state : { mode: "box-selecting" };

    // 框选手势结束、选区已写入：进入「框选已提交」，聚合工具条从此刻开始显示
    case "selection-commit":
      return state.mode === "box-selecting" ? { mode: "box-selected" } : state;

    // 单击节点或点击空白：视为「点击选中」，恢复正常显示
    case "click":
      return state.mode === "idle" ? state : { mode: "idle" };

    // 记录进入拖动前的状态，松手后原样恢复：
    // 框选一批节点后再拖动，松手仍属于批量选中态；单击选中后拖动则恢复空闲态
    case "node-drag-start": {
      if (state.mode === "dragging-nodes") return state;
      const prev: StableInteractionMode =
        state.mode === "box-selecting" || state.mode === "box-selected" ? state.mode : "idle";
      return { mode: "dragging-nodes", prev };
    }

    case "node-drag-stop":
      return state.mode === "dragging-nodes" ? { mode: state.prev } : state;

    case "connect-start":
      return state.mode === "connecting" ? state : { mode: "connecting" };

    case "connect-end":
      return state.mode === "connecting" ? { mode: "idle" } : state;

    default:
      return state;
  }
}

/** 节点级 UI 态快照形状（各键值为宿主节点 id 或 null） */
export type NodeUiStateSnapshot = { [K in NodeUiStateKey]: string | null };

/**
 * 节点是否担任任一编辑态浮层的宿主。
 * 工具栏隐藏条件与宿主校验共用此清单，新增编辑态只改 NODE_UI_STATE_KEYS 一处。
 */
export function isNodeInUiState(ui: NodeUiStateSnapshot, nodeId: string): boolean {
  return NODE_UI_STATE_KEYS.some((k) => ui[k] === nodeId);
}

/**
 * 互斥写入口：id 非空时清空其余编辑态；id 为空时仅清自身（避免误关别处刚打开的面板）。
 * `timelineSyncState` 与 `timelineNodeId` 同生共死：宿主被清空或被其他编辑态挤出时，
 * 同步状态必须一并复位，否则残留的旧 nodeId 会让生成守卫永久阻断。
 */
function applyNodeUiState(key: NodeUiStateKey, id: string | null): Partial<CanvasState> {
  if (id === null) {
    if (key === "timelineNodeId") {
      return {
        timelineNodeId: null,
        timelineSyncState: { status: "unknown", nodeId: null },
      };
    }
    return { [key]: null } as Partial<CanvasState>;
  }
  const patch: Partial<CanvasState> = {};
  for (const k of NODE_UI_STATE_KEYS) {
    (patch as Record<string, unknown>)[k] = k === key ? id : null;
  }
  patch.timelineSyncState = {
    status: "unknown",
    nodeId: key === "timelineNodeId" ? id : null,
  };
  return patch;
}

/** 清空全部编辑态宿主：项目切换后旧文档的节点 id 一律失效 */
function clearedNodeUiState(): Partial<CanvasState> {
  const patch: Partial<CanvasState> = {};
  for (const k of NODE_UI_STATE_KEYS) {
    (patch as Record<string, unknown>)[k] = null;
  }
  patch.timelineSyncState = { status: "unknown", nodeId: null };
  return patch;
}

export const canvasDocumentStore = createStore<CanvasState>()((set, get) => ({
  viewport: DEFAULT_VIEWPORT,

  nodes: [],
  edges: [],
  viewportSyncCount: 0,
  setNodes: (nodes, options) => {
    assertUniqueNodeIds(nodes);
    const before = { nodes: get().nodes, edges: get().edges };
    // 顺序不变量（组先于成员）在此统一保证：任何归属写入路径都不会把
    // React Flow 无法解析的父子顺序留在 store 里（见 orderGroupsBeforeMembers）
    set({ nodes: orderGroupsBeforeMembers(nodes) });
    // 文档写入边界同步清理被移除实体的运行态，调用方无需各自维护
    useCanvasRuntimeStore.getState().pruneEntities(
      new Set(get().nodes.map((n) => n.id)),
      new Set(get().edges.map((e) => e.id)),
    );
    recordDocumentTransition(before, { nodes: get().nodes, edges: get().edges }, options);
  },
  getNodes: () => get().nodes,
  setEdges: (edges, options) => {
    const before = { nodes: get().nodes, edges: get().edges };
    set({ edges });
    useCanvasRuntimeStore.getState().pruneEntities(
      new Set(get().nodes.map((n) => n.id)),
      new Set(get().edges.map((e) => e.id)),
    );
    recordDocumentTransition(before, { nodes: get().nodes, edges: get().edges }, options);
  },
  addNodes: (nodes, options) => {
    const before = { nodes: get().nodes, edges: get().edges };
    const currentNodes = get().nodes;
    const nextNodes = [...currentNodes, ...nodes];
    assertUniqueNodeIds(nextNodes);
    set((s) => {
      const latestNodes = [...s.nodes, ...nodes];
      assertUniqueNodeIds(latestNodes);
      // 追加同样走顺序归一化：批量加入可能带入组成员（如跨标签页粘贴），
      // 不能依赖调用方先按合法顺序组织数组
      return { nodes: orderGroupsBeforeMembers(latestNodes) };
    });
    recordDocumentTransition(before, { nodes: get().nodes, edges: get().edges }, options);
    emitCanvasSaveIntent({ kind: "immediate" });
  },
  addEdges: (edges, options) => {
    const before = { nodes: get().nodes, edges: get().edges };
    set((s) => ({ edges: [...s.edges, ...edges] }));
    recordDocumentTransition(before, { nodes: get().nodes, edges: get().edges }, options);
    emitCanvasSaveIntent({ kind: "immediate" });
  },
  updateNodeData: (nodeId, data, style, options) => {
    const before = { nodes: get().nodes, edges: get().edges };
    set((s) => ({
      nodes: s.nodes.map((n) =>
        n.id === nodeId
          ? ({ ...n, data: { ...n.data, ...data }, style: style ?? n.style } as AnyNode)
          : n
      ),
    }));
    recordDocumentTransition(before, { nodes: get().nodes, edges: get().edges }, options);
    emitCanvasSaveIntent({ kind: options?.saveIntent ?? "debounced" });
  },
  updateNodeVisual: (nodeId, patch) => {
    const { data, style, position, skipHistory, forceHistory, historyScope, saveIntent } = patch;
    if (position) {
      // 位置、尺寸、数据同批写入一次：分两次 set 会触发两轮全画布重渲染，
      // 缩放这类逐帧操作下掉帧会直接表现为「框不跟手」（原事件总线合并写语义）
      const hasData = !!data && Object.keys(data).length > 0;
      const before = { nodes: get().nodes, edges: get().edges };
      set((s) => ({
        nodes: s.nodes.map((n) =>
          n.id === nodeId
            ? ({
                ...n,
                position,
                ...(style ? { style: { ...n.style, ...style } } : {}),
                ...(hasData ? { data: { ...n.data, ...data } } : {}),
              } as AnyNode)
            : n,
        ),
      }));
      recordDocumentTransition(before, { nodes: get().nodes, edges: get().edges }, {
        skipHistory,
        forceHistory,
        historyScope,
      });
      emitCanvasSaveIntent({ kind: saveIntent ?? "debounced" });
      return;
    }
    get().updateNodeData(nodeId, data ?? {}, style, { skipHistory, forceHistory, historyScope, saveIntent });
  },
  removeNodes: (nodeIds, options) => {
    const before = { nodes: get().nodes, edges: get().edges };
    let removedProgressIds = new Set(nodeIds);
    set((s) => {
      const toDelete = new Set(nodeIds);
      // 容器型语义：删父连带子（组是唯一有子节点的容器——组不嵌套组，单遍即可；
      // 想保留内容只拆壳走「取消编组」，不在此处）
      for (const n of s.nodes) {
        const parentId = memberParentId(n);
        if (parentId && toDelete.has(parentId)) {
          toDelete.add(n.id);
        }
      }
      // 空组即删：先移除待删节点再判空——待删成员不能给自己的组续命
      const stripped = s.nodes.filter((n) => !toDelete.has(n.id));
      // 成员全部被删除的组也随之移除（空组即删，唯一口径见 pruneEmptyGroups）
      const nodes = pruneEmptyGroups(stripped);
      // 级联删除的空组也要参与边清理与编辑态清理（组不连边、不承载编辑态，
      // 属于防御性一致，不会误删成员相关状态）
      const removedIds = new Set(toDelete);
      for (const n of stripped) {
        if (isGroupNode(n) && !nodes.includes(n)) removedIds.add(n.id);
      }
      removedProgressIds = removedIds;
      const patch: Partial<CanvasState> = {
        nodes,
        edges: s.edges.filter(
          (e) => !removedIds.has(e.source) && !removedIds.has(e.target)
        ),
      };
      for (const key of NODE_UI_STATE_KEYS_CLEARED_ON_REMOVE) {
        const id = s[key];
        if (id && removedIds.has(id)) patch[key] = null;
      }
      // 高亮宿主组被删（如拖拽中的异步删除）：一并清空，避免残留高亮
      if (s.dragOverGroupId && removedIds.has(s.dragOverGroupId)) patch.dragOverGroupId = null;
      return patch;
    });
    for (const nodeId of removedProgressIds) useUploadProgressStore.getState().clear(nodeId);
    useCanvasRuntimeStore.getState().pruneEntities(
      new Set(get().nodes.map((n) => n.id)),
      new Set(get().edges.map((e) => e.id)),
    );
    recordDocumentTransition(before, { nodes: get().nodes, edges: get().edges }, options);
    emitCanvasSaveIntent({ kind: "immediate" });
  },
  removeEdges: (edgeIds, options) => {
    const before = { nodes: get().nodes, edges: get().edges };
    const idSet = new Set(edgeIds);
    set((s) => ({
      edges: s.edges.filter((e) => !idSet.has(e.id)),
    }));
    useCanvasRuntimeStore.getState().pruneEntities(
      new Set(get().nodes.map((n) => n.id)),
      new Set(get().edges.map((e) => e.id)),
    );
    recordDocumentTransition(before, { nodes: get().nodes, edges: get().edges }, options);
    emitCanvasSaveIntent({ kind: "immediate" });
  },
  minimapVisible: true,
  toggleMinimap: () => {
    set((s) => ({ minimapVisible: !s.minimapVisible }));
    emitCanvasSaveIntent({ kind: "immediate" });
  },

  modalOpen: false,
  setModalOpen: (v) => set({ modalOpen: v }),

  annotatingNodeId: null,
  setAnnotatingNodeId: (id) => set(() => applyNodeUiState("annotatingNodeId", id)),
  croppingNodeId: null,
  setCroppingNodeId: (id) => set(() => applyNodeUiState("croppingNodeId", id)),
  editingTextNodeId: null,
  setEditingTextNodeId: (id) => set(() => applyNodeUiState("editingTextNodeId", id)),
  frameCaptureNodeId: null,
  setFrameCaptureNodeId: (id) => set(() => applyNodeUiState("frameCaptureNodeId", id)),
  clipCaptureNodeId: null,
  setClipCaptureNodeId: (id) => set(() => applyNodeUiState("clipCaptureNodeId", id)),
  audioClipNodeId: null,
  setAudioClipNodeId: (id) => set(() => applyNodeUiState("audioClipNodeId", id)),
  multiExpandedNodeId: null,
  setMultiExpandedNodeId: (id) => set(() => applyNodeUiState("multiExpandedNodeId", id)),
  lightingNodeId: null,
  setLightingNodeId: (id) => set(() => applyNodeUiState("lightingNodeId", id)),
  angleEditorNodeId: null,
  setAngleEditorNodeId: (id) => set(() => applyNodeUiState("angleEditorNodeId", id)),
  panoramaNodeId: null,
  setPanoramaNodeId: (id) => set(() => applyNodeUiState("panoramaNodeId", id)),
  timelineNodeId: null,
  timelineSyncState: { status: "unknown", nodeId: null },
  setTimelineSyncState: (state) => set({ timelineSyncState: state }),
  setTimelineNodeId: (id) => set(() => applyNodeUiState("timelineNodeId", id)),

  closeForeignNodeEditors: (nodeId) => {
    set((s) => {
      const patch: Partial<CanvasState> = {};
      let changed = false;
      for (const k of NODE_UI_STATE_KEYS) {
        const id = s[k];
        if (id && id !== nodeId) {
          (patch as Record<string, unknown>)[k] = null;
          changed = true;
        }
      }
      return changed ? patch : s;
    });
  },

  agentModel: null,
  setAgentModel: (model) => {
    set({ agentModel: model });
    emitCanvasSaveIntent({ kind: "immediate" });
  },

  agentPreviewNodeIds: [],
  setAgentPreview: (ids) => {
    set({ agentPreviewNodeIds: ids });
  },
  clearAgentPreview: () => {
    set((s) => (s.agentPreviewNodeIds.length ? { agentPreviewNodeIds: [] } : s));
  },

  dragOverGroupId: null,
  setDragOverGroup: (id) => {
    set((s) => (s.dragOverGroupId === id ? s : { dragOverGroupId: id }));
  },

  interaction: { mode: "idle" },
  // 无变化的派发返回原状态引用，订阅方选择器相等即不重渲染
  dispatchInteraction: (action) => {
    set((s) => ({ interaction: interactionReducer(s.interaction, action) }));
  },

  snapEnabled: DEFAULT_SNAP_ENABLED,
  toggleSnapEnabled: () => {
    set((s) => ({ snapEnabled: !s.snapEnabled }));
    emitCanvasSaveIntent({ kind: "immediate" });
  },
  snapGridSize: DEFAULT_SNAP_GRID_SIZE,

  /** 从项目恢复画布状态（内容所有者随之切换；未落库的尾部编辑不随新内容派发保存） */
  restoreFromProject: (projectId: string, data: CanvasDocumentPayload) => {
    // 边界归一化：服务端 / 本地记录数据在进画布的唯一入口清洗一次。
    const normalized = normalizeDocumentPayload(data);

    // 过期态只在「真正的项目切换」时随切换清除；同项目 / 首次加载的服务端数据
    // 恢复保留过期态——加载在途时收到的 evict 不能被恢复完成冲掉
    // （过期弹窗唯一出口是刷新，同项目恢复并不重新取得编辑权）。校验通过后再切换
    // 内容所有者，非法快照不会留下“项目已切换但画布仍是旧内容”的半状态。
    const previousOwner = _canvasProjectId;
    const isProjectSwitch = previousOwner !== null && previousOwner !== projectId;
    // 先于内容所有者切换派发：保存器据此清理上一项目的未派发编辑与基线
    emitCanvasSaveIntent({ kind: "project-restored", clearExpired: isProjectSwitch });
    _canvasProjectId = projectId;
    _liveViewport = normalized.viewport;
    useCanvasRuntimeStore.getState().resetRuntime();
    set({
      nodes: normalized.nodes,
      edges: normalized.edges,
      viewport: normalized.viewport,
      minimapVisible: normalized.minimapVisible,
      snapEnabled: normalized.snapEnabled,
      agentModel: normalized.agentModel,
      viewportSyncCount: get().viewportSyncCount + 1,
      // 真正切换项目时旧文档的编辑态宿主全部失效；同项目恢复保留，避免
      // 加载在途时的 evict/恢复冲掉已有过期态（时间线宿主也不得误报节点删除）
      ...(isProjectSwitch ? clearedNodeUiState() : {}),
    });
  },
}));

setHistoryDocumentSource(() => {
  const s = canvasDocumentStore.getState();
  return { nodes: s.nodes, edges: s.edges };
});

/** 画布文档载荷（服务端快照 / 本地保存记录共用结构）。 */
interface CanvasDocumentPayload {
  nodes?: AnyNode[];
  edges?: Edge[];
  viewport?: ViewportState;
  minimapVisible?: boolean;
  snapEnabled?: boolean;
  agentModel?: string | null;
}

interface NormalizedDocumentPayload {
  nodes: AnyNode[];
  edges: Edge[];
  viewport: ViewportState;
  minimapVisible: boolean;
  snapEnabled: boolean;
  agentModel: string | null;
}

const NODE_RUNTIME_KEYS = [
  "selected",
  "dragging",
  "resizing",
  "measured",
  "positionAbsolute",
  "className",
] as const;
const EDGE_RUNTIME_KEYS = ["selected", "style", "markerEnd", "className"] as const;

function stripKeys(raw: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  let copy: Record<string, unknown> | null = null;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue;
    if (!copy) copy = { ...raw };
    delete copy[key];
  }
  return copy ?? raw;
}

function stripNodeRuntime(raw: Record<string, unknown>): Record<string, unknown> {
  const stripped = stripKeys(raw, NODE_RUNTIME_KEYS);
  const data = stripped.data;
  if (typeof data !== "object" || data === null || Array.isArray(data)) return stripped;
  if (!Object.prototype.hasOwnProperty.call(data, "upload")) {
    // 边界归一化同时断开与入参对象的共享（重复加载不得复用/污染调用方载荷）
    return { ...stripped, data: { ...(data as Record<string, unknown>) } };
  }
  const { upload: _upload, ...cleanData } = data as Record<string, unknown>;
  return { ...stripped, data: cleanData };
}

function stripEdgeRuntime(raw: Record<string, unknown>): Record<string, unknown> {
  return stripKeys(raw, EDGE_RUNTIME_KEYS);
}

/**
 * 文档载荷归一化（纯函数，先校验后落位）：
 * 1. 未解决上传占位（无有效 src 的上传中/失败占位）及其连线丢弃；
 * 2. 空组清洗：保证组必有成员；
 * 3. className 与 data.upload 瞬时态剥离：渲染挂钩类随 type 由 React Flow 自动派生，
 *    上传会话状态（blob 预览 / 进度版本 / 失败上下文）不跨刷新存在；
 * 4. 组先于成员排序与节点 id 唯一断言；
 * 5. 边能力清洗：保证 target 可接受输入，避免 xyflow 找不到 Handle（error #008）。
 */
function normalizeDocumentPayload(data: CanvasDocumentPayload): NormalizedDocumentPayload {
  const viewport = data.viewport || DEFAULT_VIEWPORT;
  const rawNodes = (data.nodes || []) as unknown as Record<string, unknown>[];
  const rawEdges = (data.edges || []) as unknown as Record<string, unknown>[];
  // 文档边界归一化：旧快照可能夹带运行态键（选中/测量/拖拽/上传瞬态），
  // 一律在进 store 前剥离；文档 store 的实体恒为规范实体。
  // 未解决上传占位只属于当前页面会话：带上传标记且无有效 src 的节点不得进入文档
  const removedUploadIds = new Set<string>();
  for (const raw of rawNodes) {
    const data = raw.data as Record<string, unknown> | undefined;
    const upload = data?.upload;
    const src = data?.src;
    const hasSrc = typeof src === "string" && src.length > 0;
    if (upload !== undefined && upload !== null && !hasSrc && typeof raw.id === "string") {
      removedUploadIds.add(raw.id);
    }
  }
  const nodes = orderGroupsBeforeMembers(
    pruneEmptyGroups(
      rawNodes
        .filter((raw) => !(typeof raw.id === "string" && removedUploadIds.has(raw.id)))
        .map((raw) => stripNodeRuntime(raw) as unknown as AnyNode),
    ),
  );
  assertUniqueNodeIds(nodes);
  const edges = pruneEdgesToCapability(
    nodes,
    rawEdges
      .filter(
        (raw) => !removedUploadIds.has(raw.source as string) && !removedUploadIds.has(raw.target as string),
      )
      .map((raw) => stripEdgeRuntime(raw) as unknown as AnyEdge),
  );
  return {
    nodes,
    edges,
    viewport,
    minimapVisible: data.minimapVisible !== false,
    snapEnabled: data.snapEnabled ?? DEFAULT_SNAP_ENABLED,
    agentModel: data.agentModel ?? null,
  };
}

/**
 * 以本地保存记录中的文档替换当前画布内容（保存器握手恢复 / 放弃恢复时使用）。
 *
 * 与 restoreFromProject 使用同一套归一化，但不切换内容所有者、不派发 project-restored
 * （不重置保存器自身状态）、不清除过期态；调用方负责租约、历史清空与保存状态。
 * 返回 false 表示所有者不匹配（已切换项目），未改动任何状态；归一化失败会抛错且不落位。
 */
export function replaceDocumentFromLocalRecord(
  projectId: string,
  data: CanvasDocumentPayload,
): boolean {
  if (_canvasProjectId !== projectId) return false;
  const normalized = normalizeDocumentPayload(data);
  _liveViewport = normalized.viewport;
  // 会话恢复 / 放弃恢复后的文档不允许跨状态撤销（撤销历史保持清空）
  useHistoryStore.getState().clear();
  useCanvasRuntimeStore.getState().resetRuntime();
  canvasDocumentStore.setState({
    nodes: normalized.nodes,
    edges: normalized.edges,
    viewport: normalized.viewport,
    minimapVisible: normalized.minimapVisible,
    snapEnabled: normalized.snapEnabled,
    agentModel: normalized.agentModel,
    viewportSyncCount: canvasDocumentStore.getState().viewportSyncCount + 1,
    // 整份文档已被替换：旧文档节点 id 对应的编辑态宿主全部失效
    ...clearedNodeUiState(),
  });
  resetHistoryRecorder();
  return true;
}

/** 获取当前画布保存快照（只含规范文档实体与文档级状态） */
export function takeCanvasSnapshot(): CanvasSaveSnapshot {
  const s = canvasDocumentStore.getState();
  return {
    // 文档 store 实体为规范实体且不可变：未修改实体保持原引用，保存器按值规范化。
    nodes: s.nodes,
    edges: s.edges,
    viewport: { ..._liveViewport },
    minimapVisible: s.minimapVisible,
    snapEnabled: s.snapEnabled,
  };
}

/** 获取视口中心的世界坐标 */
export function getViewportCenter(): { x: number; y: number } {
  const vp = _liveViewport;
  return {
    x: -vp.x / vp.zoom + (window.innerWidth / 2) / vp.zoom,
    y: -vp.y / vp.zoom + (window.innerHeight / 2) / vp.zoom,
  };
}

/**
 * 在指定锚点中心附近为新节点寻找位置。
 *
 * 仅统计与锚点区域重叠的节点数来决定偏移量，避免远处节点累积偏移把新节点推出锚点。
 * 从锚点开始每次固定偏移一小段距离（默认 30px），允许部分重叠，仅保证用户能识别新节点。
 * 类似 Figma 连续粘贴行为。
 *
 * @param nodeSize 新节点的尺寸
 * @param center 锚定中心点（世界坐标），必填
 * @param offset 每次偏移量（默认 30px）
 * @returns 节点左上角坐标
 */
export function findFreePosition(
  nodeSize: { width: number; height: number },
  center: { x: number; y: number },
  offset = 30,
): { x: number; y: number } {
  const { x: cx, y: cy } = center;
  const nodes = canvasDocumentStore.getState().nodes;

  // 偏移次数 = 与锚点区域重叠的节点数（忽略远处节点，避免把新节点推出锚点）。
  // 重叠判定在绝对坐标空间：组成员的 position 是组内相对坐标，先换算。
  const nodeById = buildNodeIndex(nodes);
  const overlapCount = nodes.filter((n) => {
    const abs = nodeAbsolutePosition(n, nodeById);
    const r = nodeRectOf({ ...n, position: abs }, { width: 200, height: 120 });
    return (
      r.x < cx + nodeSize.width / 2 &&
      r.x + r.width > cx - nodeSize.width / 2 &&
      r.y < cy + nodeSize.height / 2 &&
      r.y + r.height > cy - nodeSize.height / 2
    );
  }).length;

  return {
    x: cx - nodeSize.width / 2 + overlapCount * offset,
    y: cy - nodeSize.height / 2 + overlapCount * offset,
  };
}
