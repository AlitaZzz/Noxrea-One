// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  CONNECTIONS_HIDDEN_STORAGE_KEY,
  filterVisibleConnections,
  resetHideConnectionsForTests,
  setConnectionsHidden,
  useHideConnections,
} from "@/features/canvas/shared/connection-visibility";

const edges = [
  { id: "e1", source: "a", target: "b" },
  { id: "e2", source: "b", target: "c" },
  { id: "e3", source: "c", target: "d" },
];

describe("canvas connection visibility", () => {
  beforeEach(() => {
    localStorage.clear();
    resetHideConnectionsForTests(false);
    vi.restoreAllMocks();
  });

  it("默认关闭；切换后持久化到 localStorage 并通知订阅者", () => {
    const { result } = renderHook(() => useHideConnections());
    expect(result.current).toBe(false);
    expect(localStorage.getItem(CONNECTIONS_HIDDEN_STORAGE_KEY)).toBeNull();

    act(() => setConnectionsHidden(true));
    expect(result.current).toBe(true);
    expect(localStorage.getItem(CONNECTIONS_HIDDEN_STORAGE_KEY)).toBe("true");

    act(() => setConnectionsHidden(false));
    expect(result.current).toBe(false);
    expect(localStorage.getItem(CONNECTIONS_HIDDEN_STORAGE_KEY)).toBe("false");
  });

  it("localStorage 写入失败时保留当前会话内的选择", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    const { result } = renderHook(() => useHideConnections());
    act(() => setConnectionsHidden(true));
    expect(result.current).toBe(true);
  });

  it("关闭隐藏时原样返回输入集合", () => {
    const result = filterVisibleConnections(edges, {
      hideConnections: false,
      focusedNodeIds: new Set(["a"]),
      selectedEdgeIds: new Set(["e3"]),
    });
    expect(result).toBe(edges);
  });

  it("隐藏模式只保留聚焦节点关联连线与已选连线", () => {
    const result = filterVisibleConnections(edges, {
      hideConnections: true,
      focusedNodeIds: new Set(["a"]),
      selectedEdgeIds: new Set(["e3"]),
    });
    expect(result.map((edge) => edge.id)).toEqual(["e1", "e3"]);
  });

  it("隐藏模式无聚焦节点且无已选连线时全部隐藏", () => {
    expect(
      filterVisibleConnections(edges, {
        hideConnections: true,
        focusedNodeIds: new Set(),
        selectedEdgeIds: new Set(),
      }),
    ).toEqual([]);
  });
});
