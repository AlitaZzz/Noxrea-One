/**
 * 运行态仓库强制 full 原因登记表。
 *
 * 每个原因独立登记 / 释放；同节点多原因互不覆盖；节点删除与重置时清理。
 */
import { beforeEach, describe, expect, it } from "vitest";

import { useCanvasRuntimeStore } from "@/features/canvas/stores/canvas-runtime-store";

function reasonsOf(nodeId: string): string[] {
  return [...(useCanvasRuntimeStore.getState().forcedFullReasons.get(nodeId) ?? [])].sort();
}

beforeEach(() => {
  useCanvasRuntimeStore.getState().resetRuntime();
});

describe("forcedFullReasons", () => {
  it("同原因重复登记与重复释放幂等且不产生空状态", () => {
    const store = useCanvasRuntimeStore.getState();
    store.setForcedFullReason("n0", "dragging", true);
    store.setForcedFullReason("n0", "dragging", true);
    expect(reasonsOf("n0")).toEqual(["dragging"]);

    store.setForcedFullReason("n0", "dragging", false);
    store.setForcedFullReason("n0", "dragging", false);
    expect(useCanvasRuntimeStore.getState().forcedFullReasons.size).toBe(0);
  });

  it("同节点多原因独立释放，全部释放后才移除节点条目", () => {
    const store = useCanvasRuntimeStore.getState();
    store.setForcedFullReason("n0", "resizing", true);
    store.setForcedFullReason("n0", "recent-interaction", true);
    expect(reasonsOf("n0")).toEqual(["recent-interaction", "resizing"]);

    store.setForcedFullReason("n0", "resizing", false);
    expect(reasonsOf("n0")).toEqual(["recent-interaction"]);

    store.setForcedFullReason("n0", "recent-interaction", false);
    expect(useCanvasRuntimeStore.getState().forcedFullReasons.has("n0")).toBe(false);
  });

  it("pruneEntities 只清理已删除节点的强制原因", () => {
    const store = useCanvasRuntimeStore.getState();
    store.setForcedFullReason("n0", "marquee-hover", true);
    store.setForcedFullReason("n1", "video-hover", true);

    useCanvasRuntimeStore.getState().pruneEntities(new Set(["n1"]), new Set());

    expect(useCanvasRuntimeStore.getState().forcedFullReasons.has("n0")).toBe(false);
    expect(reasonsOf("n1")).toEqual(["video-hover"]);
  });

  it("resetRuntime 清空全部强制原因", () => {
    const store = useCanvasRuntimeStore.getState();
    store.setForcedFullReason("n0", "connecting", true);
    store.setForcedFullReason("n1", "connection-target", true);

    useCanvasRuntimeStore.getState().resetRuntime();

    expect(useCanvasRuntimeStore.getState().forcedFullReasons.size).toBe(0);
  });
});
