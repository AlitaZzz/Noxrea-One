// @vitest-environment jsdom
/**
 * 渲染控制器渐进升级回归：shell 节点先挂载 preview，下一批才允许 full；
 * 同批不能把 full 覆盖到 preview 上直接跳过预览层。
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getNodeRenderLevel, resetRenderStore } from "@/features/canvas/rendering/render-store";
import { useCanvasRendering } from "@/features/canvas/rendering/use-canvas-rendering";
import { useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";
import { useCanvasStore } from "@/features/canvas/stores/canvas-store";
import type { AnyNode } from "@/features/canvas/types";

function timelineNode(id: string): AnyNode {
  return {
    id,
    type: "timeline-node",
    position: { x: 100, y: 100 },
    style: { width: 480, height: 300 },
    data: { label: id },
  } as unknown as AnyNode;
}

describe("useCanvasRendering 渐进升级", () => {
  let frames: FrameRequestCallback[] = [];

  beforeEach(() => {
    frames = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    resetRenderStore();
    useCanvasStore.setState({ nodes: [], edges: [] });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetRenderStore();
  });

  function flushFrame(): void {
    const pending = frames;
    frames = [];
    for (const callback of pending) callback(performance.now());
  }

  it("新加入视口内的节点保持默认 full，不先降 preview 再重挂 full", () => {
    const rf = {
      getState: () => ({ transform: [0, 0, 1] as [number, number, number], width: 1000, height: 800 }),
      subscribe: () => () => {},
    };
    const { unmount } = renderHook(() =>
      useCanvasRendering(rf, { isActive: () => false }),
    );

    act(() => {
      useCanvasStore.setState({ nodes: [timelineNode("new")], edges: [] });
    });
    act(() => flushFrame());
    expect(getNodeRenderLevel("new")).toBe("full");
    act(() => flushFrame());
    expect(getNodeRenderLevel("new")).toBe("full");

    act(() => {
      unmount();
    });
  });

  it("批量新节点在文档变化时同步种子：离屏节点首帧即 shell，不先挂 full", () => {
    const rf = {
      getState: () => ({ transform: [0, 0, 1] as [number, number, number], width: 1000, height: 800 }),
      subscribe: () => () => {},
    };
    const { unmount } = renderHook(() =>
      useCanvasRendering(rf, { isActive: () => false }),
    );
    act(() => {
      useCanvasStore.setState({
        nodes: [
          { ...timelineNode("near"), type: "image-node", data: {} },
          { ...timelineNode("far"), type: "image-node", data: {}, position: { x: 5000, y: 5000 } },
        ] as unknown as AnyNode[],
        edges: [],
      });
    });
    // 尚未执行 rAF evaluate，新节点层级已同步写入
    expect(getNodeRenderLevel("near")).toBe("full");
    expect(getNodeRenderLevel("far")).toBe("shell");

    act(() => {
      unmount();
    });
  });

  it("离开视口的降级走队列：evaluate 帧保持原层级，下一批再落 shell", () => {
    const rf = {
      getState: () => ({ transform: [0, 0, 1] as [number, number, number], width: 1000, height: 800 }),
      subscribe: () => () => {},
    };
    const { unmount } = renderHook(() =>
      useCanvasRendering(rf, { isActive: () => false }),
    );
    act(() => {
      useCanvasStore.setState({ nodes: [timelineNode("t1")], edges: [] });
    });
    act(() => flushFrame());
    expect(getNodeRenderLevel("t1")).toBe("full");

    act(() => {
      useCanvasStore.setState({
        nodes: [{ ...timelineNode("t1"), position: { x: 5000, y: 5000 } }],
        edges: [],
      });
    });
    act(() => flushFrame());
    expect(getNodeRenderLevel("t1")).toBe("full");
    act(() => flushFrame());
    expect(getNodeRenderLevel("t1")).toBe("shell");

    act(() => {
      unmount();
    });
  });

  it("首帧 prime 受 previewBudget 约束：超出预算的可见节点落 shell 而非全量 preview", () => {
    const nodes = Array.from({ length: 500 }, (_, index) => ({
      ...timelineNode(`n${index}`),
      type: "image-node",
      position: { x: (index % 25) * 30, y: Math.floor(index / 25) * 30 },
      style: { width: 20, height: 20 },
    })) as AnyNode[];
    useCanvasStore.setState({ nodes, edges: [] });
    const rf = {
      getState: () => ({ transform: [0, 0, 1] as [number, number, number], width: 1000, height: 800 }),
      subscribe: () => () => {},
    };
    const { unmount } = renderHook(() =>
      useCanvasRendering(rf, { isActive: () => false }),
    );
    const levels = nodes.map((node) => getNodeRenderLevel(node.id));
    expect(levels.every((level) => level !== "full")).toBe(true);
    expect(levels.filter((level) => level === "preview").length).toBeLessThan(500);
    expect(levels.some((level) => level === "shell")).toBe(true);

    act(() => {
      unmount();
    });
  });

  it("shell 节点进入视口后先 preview，下一批再 full", () => {
    const rf = {
      getState: () => ({ transform: [0, 0, 1] as [number, number, number], width: 1000, height: 800 }),
      subscribe: () => () => {},
    };
    const { unmount } = renderHook(() =>
      useCanvasRendering(rf, { isActive: () => false }),
    );

    act(() => {
      useCanvasStore.setState({
        nodes: [{ ...timelineNode("t1"), position: { x: 5000, y: 5000 } }],
        edges: [],
      });
    });
    act(() => flushFrame());
    expect(getNodeRenderLevel("t1")).toBe("shell");

    act(() => {
      useCanvasStore.setState({ nodes: [timelineNode("t1")], edges: [] });
    });
    // evaluate 帧：生成 preview + full 队列
    act(() => flushFrame());
    // 第一批：只应用 preview
    act(() => flushFrame());
    expect(getNodeRenderLevel("t1")).toBe("preview");

    // 下一批：preview 已提交后才升级 full
    act(() => flushFrame());
    expect(getNodeRenderLevel("t1")).toBe("full");

    act(() => {
      unmount();
    });
  });

  it("新加入视口外的节点显式落 shell，不停留在未评估默认 full", () => {
    const rf = {
      getState: () => ({ transform: [0, 0, 1] as [number, number, number], width: 1000, height: 800 }),
      subscribe: () => () => {},
    };
    const { unmount } = renderHook(() =>
      useCanvasRendering(rf, { isActive: () => false }),
    );

    act(() => {
      useCanvasStore.setState({
        nodes: [{ ...timelineNode("far"), position: { x: 5000, y: 5000 } }],
        edges: [],
      });
    });
    act(() => flushFrame());
    expect(getNodeRenderLevel("far")).toBe("shell");

    act(() => {
      unmount();
    });
  });

  it("待评估变化优先于旧队列挂载：快速移动离开视口不再先挂 preview", () => {
    const rf = {
      getState: () => ({ transform: [0, 0, 1] as [number, number, number], width: 1000, height: 800 }),
      subscribe: () => () => {},
    };
    const { unmount } = renderHook(() =>
      useCanvasRendering(rf, { isActive: () => false }),
    );
    act(() => {
      useCanvasStore.setState({
        nodes: [{ ...timelineNode("t1"), position: { x: 5000, y: 5000 } }],
        edges: [],
      });
    });
    act(() => flushFrame());
    expect(getNodeRenderLevel("t1")).toBe("shell");

    // 进入视口：evaluate 帧生成 preview/full 队列并预约 pump
    act(() => {
      useCanvasStore.setState({ nodes: [timelineNode("t1")], edges: [] });
    });
    act(() => flushFrame());
    // pump 尚未执行时节点又移出视口：下一帧必须先重算计划，不能按旧队列先挂 preview
    act(() => {
      useCanvasStore.setState({
        nodes: [{ ...timelineNode("t1"), position: { x: 5000, y: 5000 } }],
        edges: [],
      });
    });
    act(() => flushFrame());
    expect(getNodeRenderLevel("t1")).toBe("shell");

    act(() => {
      unmount();
    });
  });

  it("手势期间新增节点先同步落 shell，preview 仍由手势队列按批预算挂载", () => {
    useCanvasStore.getState().dispatchInteraction({ type: "selection-start" });
    const rf = {
      getState: () => ({ transform: [0, 0, 1] as [number, number, number], width: 1000, height: 800 }),
      subscribe: () => () => {},
    };
    const { unmount } = renderHook(() =>
      useCanvasRendering(rf, { isActive: () => false }),
    );
    act(() => {
      useCanvasStore.setState({
        nodes: [
          { ...timelineNode("g1"), type: "image-node", data: {} },
          { ...timelineNode("g2"), type: "image-node", data: {}, position: { x: 200, y: 100 } },
        ] as unknown as AnyNode[],
        edges: [],
      });
    });
    // 手势期同步种子不能直接挂 preview
    expect(getNodeRenderLevel("g1")).toBe("shell");
    expect(getNodeRenderLevel("g2")).toBe("shell");
    act(() => flushFrame());
    act(() => flushFrame());
    expect(getNodeRenderLevel("g1")).toBe("preview");
    expect(getNodeRenderLevel("g2")).toBe("preview");

    act(() => {
      unmount();
    });
  });

  it("整理动画手势开始后，已排队的保留区 preview 不继续挂载", () => {
    const rf = {
      getState: () => ({ transform: [0, 0, 1] as [number, number, number], width: 1000, height: 800 }),
      subscribe: () => () => {},
    };
    const { unmount } = renderHook(() =>
      useCanvasRendering(rf, { isActive: () => false }),
    );
    // 节点位于升级边距外、保留区内：非手势计划会为其排 preview
    act(() => {
      useCanvasStore.setState({
        nodes: [{ ...timelineNode("retain"), position: { x: 1220, y: 100 } }],
        edges: [],
      });
    });
    act(() => flushFrame());
    expect(getNodeRenderLevel("retain")).toBe("shell");

    // 队列已排好、pump 尚未执行时进入整理动画手势
    act(() => {
      useCanvasRuntimeStore.getState().setTidyAnimating(true);
    });
    act(() => flushFrame());
    act(() => flushFrame());
    expect(getNodeRenderLevel("retain")).toBe("shell");

    act(() => {
      useCanvasRuntimeStore.getState().setTidyAnimating(false);
    });
    act(() => {
      unmount();
    });
  });

  it("视频节点删除后撤销恢复：hover 强制重新登记，不因本地 hover 镜像相同而失效", () => {
    const rf = {
      getState: () => ({ transform: [0, 0, 1] as [number, number, number], width: 1000, height: 800 }),
      subscribe: () => () => {},
    };
    const video = { ...timelineNode("v1"), type: "video-node", data: {}, position: { x: 5000, y: 5000 } } as AnyNode;
    useCanvasStore.getState().setNodes([video]);
    const { unmount } = renderHook(() =>
      useCanvasRendering(rf, { isActive: () => false }),
    );
    const el = document.createElement("div");
    el.className = "react-flow__node";
    el.dataset.id = "v1";
    document.body.appendChild(el);

    act(() => {
      el.dispatchEvent(new MouseEvent("pointermove", { bubbles: true }));
    });
    expect(useCanvasRuntimeStore.getState().forcedFullReasons.get("v1")?.has("video-hover")).toBe(true);

    act(() => {
      useCanvasStore.getState().setNodes([]);
    });
    expect(useCanvasRuntimeStore.getState().forcedFullReasons.has("v1")).toBe(false);

    act(() => {
      useCanvasStore.getState().setNodes([video]);
    });
    expect(useCanvasRuntimeStore.getState().forcedFullReasons.get("v1")?.has("video-hover")).toBe(true);
    expect(getNodeRenderLevel("v1")).toBe("full");

    el.remove();
    act(() => {
      unmount();
    });
  });

  it("低缩放 preview 节点：pointerdown 不强制 full，click 后才登记最近交互并升级", () => {
    const rf = {
      getState: () => ({ transform: [0, 0, 0.2] as [number, number, number], width: 1000, height: 800 }),
      subscribe: () => () => {},
    };
    useCanvasStore.setState({
      nodes: [{ ...timelineNode("p1"), position: { x: 100, y: 100 } }],
      edges: [],
    });
    const { unmount } = renderHook(() =>
      useCanvasRendering(rf, { isActive: () => false }),
    );
    expect(getNodeRenderLevel("p1")).toBe("preview");

    const el = document.createElement("div");
    el.className = "react-flow__node";
    el.dataset.id = "p1";
    document.body.appendChild(el);

    // pointerdown 只记录按下，不改变内容层级：否则 preview → full 的 DOM 切换
    // 会发生在 mousedown 与 mouseup 之间，浏览器不再派发 click。
    act(() => {
      el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    });
    expect(useCanvasRuntimeStore.getState().forcedFullReasons.has("p1")).toBe(false);
    expect(getNodeRenderLevel("p1")).toBe("preview");

    act(() => {
      el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(useCanvasRuntimeStore.getState().forcedFullReasons.get("p1")?.has("recent-interaction")).toBe(true);
    expect(getNodeRenderLevel("p1")).toBe("full");

    el.remove();
    act(() => {
      unmount();
    });
  });

  it("强制集变化同步落 full（选中 shell 节点不等 rAF）", () => {
    const rf = {
      getState: () => ({ transform: [0, 0, 1] as [number, number, number], width: 1000, height: 800 }),
      subscribe: () => () => {},
    };
    const { unmount } = renderHook(() =>
      useCanvasRendering(rf, { isActive: () => false }),
    );
    act(() => {
      useCanvasStore.setState({
        nodes: [{ ...timelineNode("far"), position: { x: 5000, y: 5000 } }],
        edges: [],
      });
    });
    expect(getNodeRenderLevel("far")).toBe("shell");
    act(() => {
      useCanvasRuntimeStore.getState().setSelectedNodeIds(["far"]);
    });
    expect(getNodeRenderLevel("far")).toBe("full");

    act(() => {
      unmount();
    });
  });

  it("手势期间进入视口的 shell 节点只挂 preview，不做 full 升级", () => {
    const rf = {
      getState: () => ({ transform: [0, 0, 1] as [number, number, number], width: 1000, height: 800 }),
      subscribe: () => () => {},
    };
    const { unmount } = renderHook(() =>
      useCanvasRendering(rf, { isActive: () => false }),
    );
    act(() => {
      useCanvasStore.setState({
        nodes: [{ ...timelineNode("g1"), position: { x: 5000, y: 5000 } }],
        edges: [],
      });
    });
    act(() => flushFrame());
    expect(getNodeRenderLevel("g1")).toBe("shell");

    useCanvasStore.getState().dispatchInteraction({ type: "selection-start" });
    act(() => {
      useCanvasStore.setState({ nodes: [timelineNode("g1")], edges: [] });
    });
    // evaluate 帧：生成仅含 preview 的队列
    act(() => flushFrame());
    // pump 帧：按批预算挂载 preview
    act(() => flushFrame());
    expect(getNodeRenderLevel("g1")).toBe("preview");

    // 手势仍在进行：后续帧不升级 full
    act(() => flushFrame());
    expect(getNodeRenderLevel("g1")).toBe("preview");

    act(() => {
      unmount();
    });
  });
});
