// @vitest-environment jsdom
/**
 * 整理动画取消语义回归：动画被撤销/拖拽/重新整理打断时恢复起点且不产生历史条目。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/canvas/persistence/save-manager", () => ({
  saveManager: { markDirty: vi.fn(), markDirtyImmediate: vi.fn() },
}));

import { animateNodesTo, applyTidyLayout, cancelTidyAnimation } from "@/features/canvas/hooks/use-tidy-animation";
import { subscribeCanvasSaveIntent } from "@/features/canvas/persistence/save-intent";
import { nudgeSelectedNodes, redoAction, undoAction } from "@/features/canvas/shared/canvas-edit-actions";
import { useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import {
  beginHistoryTransaction,
  commitHistoryTransaction,
  resetHistoryRecorderForTests,
} from "@/features/canvas/stores/history-recorder";
import { useHistoryStore } from "@/features/canvas/stores/history-store";
import type { AnyNode } from "@/features/canvas/types";

function node(id: string, x: number, y: number): AnyNode {
  return {
    id,
    type: "text-node",
    position: { x, y },
    style: { width: 200, height: 120 },
    data: { label: id },
  } as unknown as AnyNode;
}

function positionOf(id: string) {
  return useCanvasStore.getState().nodes.find((n) => n.id === id)!.position;
}

describe("整理动画取消", () => {
  let frameCallback: FrameRequestCallback | null = null;

  beforeEach(() => {
    useCanvasStore.setState({ nodes: [node("a", 0, 0), node("b", 200, 0)], edges: [] });
    resetHistoryRecorderForTests({
      nodes: useCanvasStore.getState().nodes,
      edges: useCanvasStore.getState().edges,
    });
    frameCallback = null;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frameCallback = callback;
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
  });

  afterEach(() => {
    cancelTidyAnimation();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("动画中途取消：节点恢复到动画起点，不留下插值位置或历史条目", () => {
    const intents: string[] = [];
    const unsubscribe = subscribeCanvasSaveIntent((intent) => intents.push(intent.kind));
    try {
      const nowSpy = vi.spyOn(performance, "now").mockReturnValue(1000);
      const token = beginHistoryTransaction();
      animateNodesTo(new Map([["a", { x: 100, y: 0 }]]), { duration: 1000, historyToken: token });
      expect(frameCallback).not.toBeNull();

      frameCallback!(1500);
      expect(positionOf("a").x).toBeGreaterThan(0);
      expect(positionOf("a").x).toBeLessThan(100);

      cancelTidyAnimation();
      expect(positionOf("a")).toEqual({ x: 0, y: 0 });
      expect(useHistoryStore.getState().undoStack).toHaveLength(0);
      // 取消恢复起点后必须重新标脏保存，覆盖动画期间旧保存定时器可能落盘的插值位置
      expect(intents).toContain("immediate");
      nowSpy.mockRestore();
    } finally {
      unsubscribe();
    }
  });

  it("整理动画期间的用户微调：撤销先取消动画并丢弃已无净变化的微调条目", () => {
    useCanvasRuntimeStore.getState().setSelectedNodeIds(["a"]);
    const nowSpy = vi.spyOn(performance, "now").mockReturnValue(1000);
    const token = beginHistoryTransaction({ reserve: true });
    animateNodesTo(new Map([["a", { x: 100, y: 0 }]]), { duration: 1000, historyToken: token });
    frameCallback!(1500);
    const mid = positionOf("a").x;
    expect(mid).toBeGreaterThan(0);
    expect(nudgeSelectedNodes({ x: 1, y: 0 }, 1)).toBe(true);
    const nudged = positionOf("a").x;
    expect(nudged).toBeGreaterThan(mid);

    // 取消动画已把位置收敛回起点；微调条目 before/after 变为等价，应被清理而非留下空步
    expect(undoAction()).toBe(false);
    expect(positionOf("a")).toEqual({ x: 0, y: 0 });
    expect(redoAction()).toBe(false);
    expect(useHistoryStore.getState().undoStack).toHaveLength(0);
    expect(useHistoryStore.getState().redoStack).toHaveLength(0);
    nowSpy.mockRestore();
  });

  it("动画期间删除节点后取消：强制释放预留事务且删除步骤快照恢复动画起点", () => {
    const nowSpy = vi.spyOn(performance, "now").mockReturnValue(1000);
    const token = beginHistoryTransaction({ reserve: true });
    animateNodesTo(new Map([["a", { x: 100, y: 0 }]]), { duration: 1000, historyToken: token });
    frameCallback!(1500);
    expect(positionOf("a").x).toBeGreaterThan(0);
    useCanvasStore.getState().removeNodes(["a"], { history: { kind: "step" } });
    cancelTidyAnimation();

    expect(useHistoryStore.getState().undoStack.some((entry) => entry.pending)).toBe(false);
    expect(undoAction()).toBe(true);
    const restored = useCanvasStore.getState().nodes.find((node) => node.id === "a");
    expect(restored?.position).toEqual({ x: 0, y: 0 });
    nowSpy.mockRestore();
  });

  it("动画期间删除节点并让动画完成：删除步骤快照与事务都推进到目标位置", () => {
    useCanvasStore.setState({ nodes: [node("a", 0, 0), node("b", 200, 0)], edges: [] });
    resetHistoryRecorderForTests({
      nodes: useCanvasStore.getState().nodes,
      edges: useCanvasStore.getState().edges,
    });
    const nowSpy = vi.spyOn(performance, "now").mockReturnValue(1000);
    const token = beginHistoryTransaction({ reserve: true });
    animateNodesTo(
      new Map([["a", { x: 100, y: 0 }], ["b", { x: 200, y: 100 }]]),
      { duration: 1000, historyToken: token },
    );
    frameCallback!(1500);
    useCanvasStore.getState().removeNodes(["b"], { history: { kind: "step" } });
    frameCallback!(2000);

    expect(undoAction()).toBe(true);
    expect(positionOf("b")).toEqual({ x: 200, y: 100 });
    expect(undoAction()).toBe(true);
    expect(positionOf("a")).toEqual({ x: 0, y: 0 });
    expect(positionOf("b")).toEqual({ x: 200, y: 0 });
    expect(redoAction()).toBe(true);
    expect(positionOf("b")).toEqual({ x: 200, y: 100 });
    nowSpy.mockRestore();
  });

  it("动画期间并发事务删除节点：动画完成同步并发事务快照，撤销删除恢复目标位置", () => {
    useCanvasStore.setState({ nodes: [node("a", 0, 0), node("b", 200, 0)], edges: [] });
    resetHistoryRecorderForTests({
      nodes: useCanvasStore.getState().nodes,
      edges: useCanvasStore.getState().edges,
    });
    const nowSpy = vi.spyOn(performance, "now").mockReturnValue(1000);
    const tidyToken = beginHistoryTransaction({ reserve: true });
    animateNodesTo(
      new Map([["a", { x: 100, y: 0 }], ["b", { x: 200, y: 100 }]]),
      { duration: 1000, historyToken: tidyToken },
    );
    frameCallback!(1500);
    const concurrentToken = beginHistoryTransaction({ reserve: true });
    useCanvasStore.getState().removeNodes(["b"], {
      history: { kind: "transaction", token: concurrentToken },
    });
    frameCallback!(2000);
    commitHistoryTransaction(concurrentToken);

    expect(undoAction()).toBe(true);
    expect(positionOf("b")).toEqual({ x: 200, y: 100 });
    nowSpy.mockRestore();
  });

  it("调用方持有外层事务时同步落位：不启动异步动画，事务补丁捕获最终位置", () => {
    const token = beginHistoryTransaction();
    const fitView = vi.fn();
    const moved = applyTidyLayout({ fitView }, {
      history: { kind: "transaction", token },
      suppressTracking: true,
    });

    expect(moved).toBe(true);
    expect(frameCallback).toBeNull();
    expect(positionOf("b")).not.toEqual({ x: 200, y: 0 });
    expect(fitView).toHaveBeenCalled();

    expect(commitHistoryTransaction(token)).toBe(true);
    const entry = useHistoryStore.getState().undoStack.at(-1);
    expect(entry?.patch.nodes?.changes.length ?? 0).toBeGreaterThan(0);
  });
});
